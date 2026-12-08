// The Holoplane service: settings, investigations and the clock, over HTTP, with server-sent events to the viewer.
// In development it runs inside the Astro dev server (astro.config.mjs); `npm start` runs it alone and serves the
// built viewer too.
//
// Facts still come from the demo simulation: the service reads them to tell an agent what is alerting, and to
// apply the notification rule when the settings start investigations on a critical notification.
//
// No sign-in yet: keep the service on localhost. Writes must be JSON, so a page on another site cannot send them
// without a CORS preflight, which this service never grants.
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { DEMO_NOW, DURATION, demoPages, demoSnapshot, isoAt, minuteAt } from '../src/lib/demo.ts';
import type { CanUseTool, PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import { apply, parseLine, readLine, type Ask, type Investigation, type InvestigationRequest, type Review, type RunnerLine } from '../src/lib/findings.ts';
import { assess, clockText, isAbnormal, notifiable, origins } from '../src/lib/health.ts';
import { attribute, byPressing, type Placed } from '../src/lib/pagerduty.ts';
import { edit, parseSettings, type Settings } from '../src/lib/settings.ts';
import { parseTopology, type Topology } from '../src/lib/topology.ts';
import { SERVER, claudeArgs, claudePrompt, mcpConfig, readEvent, readMessage, stopReason, summaryOf, type ClaudeRunner, type News } from './claude.ts';
import { runClaude, runCommand, runWebhook, type Run } from './runner.ts';
import { findExecutable, runSdk, sdkVersion, versionNote } from './sdk.ts';
import { holoplaneServer, resolve, serveMcp, type Scope } from './tools.ts';

const KEEP = 50; // investigations kept on disk
const TICK_MS = 5000;

const slash = (base: string) => (base.endsWith('/') ? base : `${base}/`);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** the address a connection came in on, as a base URL */
const local = (req: IncomingMessage) => {
  const address = req.socket.localAddress?.replace(/^::ffff:/, '');
  const port = req.socket.localPort;
  return address && port ? `http://${address.includes(':') ? `[${address}]` : address}:${port}/` : null;
};

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function createService({ root }: { root: string }) {
  const configPath = process.env.HOLOPLANE_CONFIG ?? join(root, 'holoplane.config.json');
  const dataDir = process.env.HOLOPLANE_DATA ?? join(root, 'data');
  const storePath = join(dataDir, 'investigations.json');
  const lockPath = join(dataDir, 'service.lock');
  const topologyPath = join(root, 'public', 'demo', 'topology.json');

  // One service per data folder. A second one still runs, but keeps investigations in memory, saves nothing and
  // starts nothing by rule, so two services never overwrite each other's files or both start an investigation.
  mkdirSync(dataDir, { recursive: true });
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const owner = (() => {
    try {
      writeFileSync(lockPath, String(process.pid), { flag: 'wx' });
      return true;
    } catch {
      const pid = Number(readFileSync(lockPath, 'utf8'));
      if (pid !== process.pid && alive(pid)) return false;
      writeFileSync(lockPath, String(process.pid)); // stale, or ours from before a dev-server restart
      return true;
    }
  })();
  const readOnly = owner ? null : `Another Holoplane service (pid ${readFileSync(lockPath, 'utf8')}) owns ${dataDir}. This one saves nothing and starts no investigation by rule; stop the other, or set HOLOPLANE_DATA and HOLOPLANE_CONFIG.`;
  if (readOnly) console.warn(`[holoplane] ${readOnly}`);

  // ---------- settings ----------
  let settings: Settings;
  let settingsProblem: string | null = null;
  try {
    settings = parseSettings(existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')) : {});
  } catch (e) {
    settings = parseSettings({});
    settingsProblem = `${configPath} could not be used, so the defaults apply until it is fixed. ${(e as Error).message}`;
  }
  settingsProblem ??= readOnly;
  const saveSettings = (next: Settings) => {
    const tmp = `${configPath}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
    renameSync(tmp, configPath);
  };

  // ---------- the demo clock: real time from 14:20 when the service starts, until 14:30 ----------
  const boot = Date.now();
  const now = () => Math.min(DURATION, DEMO_NOW + (Date.now() - boot) / 60000);
  const topology = (): Topology => parseTopology(JSON.parse(readFileSync(topologyPath, 'utf8')));

  // ---------- investigations ----------
  const store = new Map<string, Investigation>();
  try {
    for (const inv of JSON.parse(readFileSync(storePath, 'utf8')) as Investigation[]) {
      store.set(inv.id, inv.status === 'running' ? {
        ...inv,
        status: 'failed',
        problems: [...inv.problems, 'The service restarted while this was running.'],
        ...(inv.asks ? { asks: inv.asks.map((a) => (a.status === 'waiting' ? { ...a, status: 'withdrawn' as const } : a)) } : {}),
      } : inv);
    }
  } catch { /* nothing kept yet */ }
  const runs = new Map<string, Run>();
  /** each running investigation's token, for the callback and Holoplane's MCP tools */
  const tokens = new Map<string, string>();
  /** the map each running investigation is about */
  const maps = new Map<string, { topo: Topology; ids: Set<string> }>();
  /** permission requests waiting on a person, by `investigation/ask`: settle one with the answer */
  const waiting = new Map<string, (status: 'allowed' | 'denied' | 'withdrawn') => void>();
  /** how a local agent reaches this service: the address the viewer's requests came in on */
  let origin: string | null = null;
  const agentDir = join(dataDir, 'agent');
  const runsDir = join(dataDir, 'runs');
  let saving: ReturnType<typeof setTimeout> | null = null;
  const persist = () => {
    if (!owner) return;
    saving ??= setTimeout(() => {
      saving = null;
      const kept = [...store.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, KEEP);
      writeFileSync(`${storePath}.tmp`, JSON.stringify(kept));
      renameSync(`${storePath}.tmp`, storePath);
    }, 300);
  };
  const running = () => [...store.values()].find((i) => i.status === 'running');
  const changed = (id: string) => {
    broadcast('investigation', store.get(id));
    persist();
  };

  /** PagerDuty's open incidents at a minute, each tied to its node where its labels or the config file say which */
  const pagesAt = (topo: Topology, minute: number): Placed[] =>
    demoPages(topo, minute).map((p) => attribute(topo, p, settings.sources.pagerduty.services)).sort(byPressing);

  /** What a person asked about: nodes on the map, and a page as PagerDuty has it now, not as a browser sent it. */
  interface Asked { question?: string; nodes?: string[]; page?: Placed }

  function start(minute: number, trigger: InvestigationRequest['trigger'], asked: Asked = {}) {
    if (running()) throw new HttpError(409, 'An investigation is already running. Wait for it, or stop it.');
    const topo = topology();
    const health = assess(topo, demoSnapshot(topo, minute));
    const { nodes = [], page } = asked;
    const named = (id: string) => topo.nodes.find((n) => n.id === id)?.name ?? id;
    // the page's own words reach the agent through `focus`, quoted as data; the question stays short
    const fallback = page
      ? page.node ? `What is behind PagerDuty #${page.number} on ${named(page.node)}?` : `Where does PagerDuty #${page.number} come from?`
      : `What is going wrong at ${clockText(minute)}?`;
    const name = settings.investigations.runner;
    const runner = settings.runners[name];
    const id = `inv-${randomUUID().slice(0, 8)}`;
    const request: InvestigationRequest = {
      version: 1,
      id,
      question: asked.question?.trim() || fallback,
      at: isoAt(minute),
      window: { from: isoAt(Math.max(0, minute - 30)), to: isoAt(minute) },
      trigger,
      alerting: topo.nodes.flatMap((n) => {
        const h = health.get(n.id)!;
        return isAbnormal(h) ? [{ node: n.id, level: h.level as 'warn' | 'crit', cause: h.cause ?? '', since: h.since === null ? null : isoAt(h.since) }] : [];
      }),
      chainTops: origins(topo, health).map((o) => o.id),
      ...(nodes.length || page ? { focus: { nodes, ...(page ? { page: { ...page, since: isoAt(page.since) } } : {}) } } : {}),
      topology: { path: topologyPath },
    };
    store.set(id, {
      id, request, runner: name, agent: runner.label ?? (runner.kind === 'claude' ? 'Claude Code' : name), status: 'running',
      startedAt: new Date().toISOString(), finishedAt: null, steps: [], claims: [], timeline: [], summary: null, problems: [],
    });
    const token = randomUUID();
    tokens.set(id, token);
    maps.set(id, { topo, ids: new Set(topo.nodes.map((n) => n.id)) });
    changed(id);
    const limit = settings.investigations.timeoutMinutes * 60000;
    // where the agent posts lines and finds Holoplane's tools, when it can reach this service
    const access = (base: string | null) =>
      base ? { callback: { url: new URL(`api/investigations/${id}/lines`, slash(base)).href, token }, mcp: { url: new URL('api/mcp', slash(base)).href } } : {};
    try {
      if (runner.kind === 'command') {
        runs.set(id, runCommand(runner.command, { ...request, ...access(origin) }, root, limit, (text) => feed(id, text), (error) => end(id, error)));
      } else if (runner.kind === 'webhook') {
        const sent = { ...request, topology: { url: new URL('demo/topology.json', slash(runner.callbackBase)).href }, ...access(runner.callbackBase) };
        runs.set(id, runWebhook(runner.url, sent, limit, (error) => end(id, error)));
      } else {
        runs.set(id, startClaude(id, runner, request, topo, token, limit));
      }
    } catch (e) {
      end(id, (e as Error).message);
    }
    return store.get(id)!;
  }

  /** What Holoplane's tools see of one investigation: the map it is about, the facts, the pages, and where reports go. */
  const scopeFor = (id: string, topo: Topology): Scope => ({
    investigation: store.get(id)!,
    topology: topo,
    facts: (minute) => {
      const snap = demoSnapshot(topo, minute);
      return { snap, health: assess(topo, snap) };
    },
    pages: (minute) => pagesAt(topo, minute),
    report: (line) => take(id, readLine(line), false),
  });

  /** Claude Code, with the request as its prompt and Holoplane's tools: through the CLI or the Agent SDK */
  function startClaude(id: string, runner: ClaudeRunner, request: InvestigationRequest, topo: Topology, token: string, limit: number): Run {
    if (runner.engine === 'sdk') return startSdk(id, runner, request, topo, limit);
    const base = runner.serviceUrl ?? origin;
    if (!base) throw new Error("Holoplane does not know its own address yet, so Claude Code could not reach its tools. Open the viewer once, or set serviceUrl on the runner.");
    mkdirSync(runsDir, { recursive: true, mode: 0o700 });
    const config = join(runsDir, `${id}.mcp.json`);
    writeFileSync(config, JSON.stringify(mcpConfig(new URL('api/mcp', slash(base)).href, token)), { mode: 0o600 });
    const cwd = runner.cwd ?? agentDir;
    mkdirSync(cwd, { recursive: true });
    const o = { label: runner.label ?? 'Claude Code', skill: runner.skill, resolve: (ref: string) => { const r = resolve(topo, ref); return 'id' in r ? r.id : undefined; } };
    return runClaude(
      runner.command, claudeArgs(runner, config), claudePrompt(request, topo, runner.skill), cwd, limit,
      (line) => { for (const news of readEvent(line, o)) hear(id, news); },
      (error) => {
        rmSync(config, { force: true });
        end(id, error ?? 'Claude Code ended without a result.');
      },
    );
  }

  /**
   * Claude Code through the Agent SDK. It runs the `claude` the runner names, Holoplane's tools are served in this
   * process (no token, no MCP file), and anything the runner does not allow is asked of a person in the viewer.
   */
  function startSdk(id: string, runner: ClaudeRunner, request: InvestigationRequest, topo: Topology, limit: number): Run {
    const cwd = runner.cwd ?? agentDir;
    mkdirSync(cwd, { recursive: true });
    const executable = findExecutable(runner.command, cwd);
    if (!executable) throw new Error(`Claude Code was not found: ${runner.command} is not ${runner.command.includes('/') ? 'an executable file' : 'on the PATH'}. Install it, or set the runner's command to its path.`);
    const sdk = sdkVersion();
    const o = { label: runner.label ?? 'Claude Code', skill: runner.skill, resolve: (ref: string) => { const r = resolve(topo, ref); return 'id' in r ? r.id : undefined; } };
    return runSdk({
      runner,
      executable,
      cwd,
      timeoutMs: limit,
      prompt: claudePrompt(request, topo, runner.skill),
      tools: holoplaneServer(scopeFor(id, topo)),
      onMessage: (m) => {
        if (m.type === 'system' && m.subtype === 'init') {
          const note = versionNote(m.claude_code_version, sdk);
          if (note) hear(id, { problem: note });
        }
        for (const news of readMessage(m, o)) hear(id, news);
      },
      ask: (tool, input, opts) => ask(id, tool, input, opts),
      onEnd: (error) => end(id, error ?? 'Claude Code ended without a result.'),
    });
  }

  /**
   * Claude Code wants something its runner does not allow: ask a person, and wait. Holoplane's own tools are allowed
   * without asking; they are known by where they come from (served in this process), never by their name.
   */
  function ask(id: string, tool: string, input: Record<string, unknown>, opts: Parameters<CanUseTool>[2]): Promise<PermissionResult> {
    if (opts.mcpServer?.source === 'sdk' && opts.mcpServer.name === SERVER && tool.startsWith(`mcp__${SERVER}__`)) {
      return Promise.resolve({ behavior: 'allow', updatedInput: input });
    }
    if (store.get(id)?.status !== 'running') return Promise.resolve({ behavior: 'deny', message: 'The investigation has ended.' });
    const key = randomUUID().slice(0, 8);
    const said = typeof input.command === 'string' ? input.command : typeof input.file_path === 'string' ? input.file_path : JSON.stringify(input);
    const entry: Ask = {
      id: key,
      tool,
      title: clip(opts.title ?? `Claude Code wants to use ${opts.displayName ?? tool}`, 200),
      detail: clip(said, 600),
      ...(opts.decisionReason ? { reason: clip(opts.decisionReason, 300) } : {}),
      at: new Date().toISOString(),
      status: 'waiting',
    };
    update(id, (inv) => ({ asks: [...(inv.asks ?? []), entry] }));
    return new Promise((answer) => {
      const settle = (status: 'allowed' | 'denied' | 'withdrawn') => {
        if (!waiting.delete(`${id}/${key}`)) return;
        opts.signal.removeEventListener('abort', withdraw);
        update(id, (inv) => ({ asks: (inv.asks ?? []).map((a) => (a.id === key ? { ...a, status, answeredAt: new Date().toISOString() } : a)) }));
        answer(status === 'allowed'
          ? { behavior: 'allow', updatedInput: input }
          : { behavior: 'deny', message: status === 'denied' ? 'A person denied this in Holoplane. Go on without it, and say in your summary what you could not check.' : 'Nobody answered in time.' });
      };
      const withdraw = () => settle('withdrawn');
      waiting.set(`${id}/${key}`, settle);
      opts.signal.addEventListener('abort', withdraw, { once: true });
    });
  }

  const update = (id: string, patch: (inv: Investigation) => Partial<Investigation>) => {
    const inv = store.get(id);
    if (!inv) return;
    store.set(id, { ...inv, ...patch(inv) });
    changed(id);
  };

  /** What Claude Code's stream told: steps, who it is, its session and cost, problems, and how it ended. */
  function hear(id: string, n: News) {
    if (n.step) take(id, { line: { type: 'step', ...n.step } }, true);
    if (n.agent) update(id, () => ({ agent: n.agent }));
    if (n.session) update(id, (inv) => ({ run: { ...inv.run, session: n.session } }));
    if (n.problem) update(id, (inv) => ({ problems: [...inv.problems, n.problem!] }));
    if (n.fatal) {
      const run = runs.get(id);
      end(id, n.fatal);
      run?.stop();
    }
    if (n.result) {
      const r = n.result;
      update(id, (inv) => ({ run: { ...inv.run, costUsd: r.costUsd, turns: r.turns } }));
      if (store.get(id)?.status !== 'running') return;
      if (r.ok) take(id, { line: { type: 'done', summary: summaryOf(r.text) || 'The agent ended without a summary.' } }, true);
      else end(id, stopReason(r));
    }
  }

  /**
   * Take one line into an investigation. A refused line is kept as a problem when `record` is set (stdout and the
   * callback, where nobody else hears of it); over MCP the agent is told instead, and can send it again.
   */
  function take(id: string, read: { line: RunnerLine } | { problem: string }, record: boolean): string | null {
    const inv = store.get(id);
    if (!inv) return `No investigation ${id}.`;
    const next = 'line' in read ? apply(inv, read.line, (x) => maps.get(id)?.ids.has(x) ?? false) : { ...inv, problems: [...inv.problems, read.problem] };
    const refused = next.problems.length > inv.problems.length ? next.problems.at(-1)! : null;
    if (refused && !record) return refused;
    store.set(id, next);
    changed(id);
    if (inv.status === 'running' && next.status === 'done') runs.get(id)?.done();
    return refused;
  }
  const feed = (id: string, text: string) => take(id, parseLine(text), true);

  function end(id: string, error: string | null) {
    for (const [key, settle] of [...waiting]) if (key.startsWith(`${id}/`)) settle('withdrawn');
    runs.delete(id);
    tokens.delete(id);
    maps.delete(id);
    const inv = store.get(id);
    if (!inv || inv.status !== 'running') return;
    store.set(id, { ...inv, status: 'failed', finishedAt: new Date().toISOString(), problems: [...inv.problems, error ?? 'The runner ended without a done line.'] });
    changed(id);
  }

  // ---------- the rule that may start an investigation by itself ----------
  const tick = setInterval(() => {
    if (!owner || settings.investigations.start !== 'on-critical' || running()) return;
    try {
      const topo = topology();
      const t = now();
      const health = assess(topo, demoSnapshot(topo, t));
      const covered = (top: string) => [...store.values()].some((i) => i.request.chainTops.includes(top) && minuteAt(i.request.at) > t - 30);
      if (notifiable(origins(topo, health), health).some((o) => !covered(o.id))) start(t, 'rule');
    } catch (e) {
      console.error('[holoplane] could not start an investigation:', (e as Error).message);
    }
  }, TICK_MS);
  tick.unref?.();

  // ---------- events to the viewer ----------
  const clients = new Set<ServerResponse>();
  const state = () => ({
    now: isoAt(now()),
    settings,
    configPath,
    settingsProblem,
    investigations: [...store.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
  });
  function broadcast(event: string, data: unknown) {
    const message = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of clients) c.write(message);
  }

  // ---------- HTTP ----------
  const json = (res: ServerResponse, status: number, data: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(data));
  };
  const read = (req: IncomingMessage) =>
    new Promise<string>((resolve, reject) => {
      let text = '';
      req.setEncoding('utf8');
      req.on('data', (c: string) => {
        text += c;
        if (text.length > 1_000_000) reject(new HttpError(413, 'The body is over 1 MB.'));
      });
      req.on('end', () => resolve(text));
      req.on('error', reject);
    });
  const body = async (req: IncomingMessage) => {
    if (!(req.headers['content-type'] ?? '').startsWith('application/json')) throw new HttpError(415, 'Send JSON, with content-type application/json.');
    try {
      return JSON.parse((await read(req)) || '{}') as Record<string, unknown>;
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(400, 'The body is not valid JSON.');
    }
  };
  const investigation = (id: string) => {
    const inv = store.get(id);
    if (!inv) throw new HttpError(404, `No investigation ${id}.`);
    return inv;
  };
  const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

  /** the running investigation a bearer token belongs to */
  const holder = (authorization: string | undefined) => {
    for (const [id, token] of tokens) if (same(authorization ?? '', `Bearer ${token}`)) return id;
    return null;
  };

  async function route(req: IncomingMessage, res: ServerResponse, path: string) {
    const method = req.method ?? 'GET';
    if (path === '/api/mcp') {
      // Holoplane's MCP tools for the investigation the token belongs to. Stateless: POST only, no session stream.
      if (method !== 'POST') {
        res.writeHead(405, { allow: 'POST', 'content-type': 'application/json' });
        return res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'POST only: this MCP server keeps no sessions.' }, id: null }));
      }
      const id = holder(req.headers.authorization);
      if (!id || !maps.has(id)) throw new HttpError(401, "Wrong or expired token: Holoplane's tools last as long as one investigation.");
      const b = await body(req);
      return serveMcp(req, res, b, scopeFor(id, maps.get(id)!.topo));
    }
    if (method === 'GET' && path === '/api/state') return json(res, 200, state());
    if (method === 'GET' && path === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`retry: 3000\n\nevent: state\ndata: ${JSON.stringify(state())}\n\n`);
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 20000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return;
    }
    if (method === 'PUT' && path === '/api/settings') {
      const patch = await body(req);
      if (readOnly) throw new HttpError(409, readOnly);
      if (settingsProblem) throw new HttpError(409, `Fix ${configPath} by hand first; saving now would overwrite it.`);
      try {
        settings = edit(settings, patch);
      } catch (e) {
        throw new HttpError(400, (e as Error).message);
      }
      saveSettings(settings);
      broadcast('settings', { settings, configPath, settingsProblem });
      return json(res, 200, { settings, configPath, settingsProblem });
    }
    if (method === 'POST' && path === '/api/investigations') {
      const b = await body(req);
      const asked = typeof b.at === 'string' ? minuteAt(b.at) : now();
      if (!Number.isFinite(asked)) throw new HttpError(400, '`at` must be an ISO 8601 time.');
      const minute = Math.min(now(), Math.max(0, asked));
      const question = typeof b.question === 'string' ? b.question : undefined;
      if (question && question.length > 2000) throw new HttpError(400, 'A question is at most 2000 characters.');
      const topo = topology();
      const nodes = Array.isArray(b.nodes) ? b.nodes : [];
      if (nodes.length > 20 || nodes.some((id) => typeof id !== 'string' || !topo.nodes.some((n) => n.id === id))) {
        throw new HttpError(400, '`nodes` must be up to 20 node ids from the map.');
      }
      let page: Placed | undefined;
      if (b.page !== undefined) {
        page = pagesAt(topo, minute).find((p) => p.id === b.page);
        if (!page) throw new HttpError(400, `PagerDuty has no open incident ${String(b.page)} at ${clockText(minute)}.`);
      }
      return json(res, 201, start(minute, 'person', { question, nodes: [...new Set(nodes as string[])], page }));
    }
    const asked = path.match(/^\/api\/investigations\/([\w-]+)\/asks\/([\w-]+)$/);
    if (method === 'POST' && asked) {
      // a person's answer to the agent's permission request
      const [, id, key] = asked;
      const inv = investigation(id);
      const b = await body(req);
      if (b.answer !== 'allow' && b.answer !== 'deny') throw new HttpError(400, '`answer` must be allow or deny.');
      const settle = waiting.get(`${id}/${key}`);
      if (!settle) {
        if (!inv.asks?.some((a) => a.id === key)) throw new HttpError(404, `No request ${key}.`);
        throw new HttpError(409, 'It was already answered, or the run moved on.');
      }
      settle(b.answer === 'allow' ? 'allowed' : 'denied');
      return json(res, 200, store.get(id));
    }
    const m = path.match(/^\/api\/investigations\/([\w-]+)\/(stop|reviews|lines)$/);
    if (method === 'POST' && m) {
      const [, id, action] = m;
      const inv = investigation(id);
      if (action === 'lines') {
        if (holder(req.headers.authorization) !== id) throw new HttpError(401, 'Wrong or expired callback token.');
        const text = await read(req);
        const lines = text.trim().startsWith('[') ? (JSON.parse(text) as unknown[]).map((x) => JSON.stringify(x)) : text.split('\n');
        for (const line of lines) if (line.trim()) feed(id, line.trim());
        return json(res, 202, { status: store.get(id)!.status });
      }
      const b = await body(req);
      if (action === 'stop') {
        if (inv.status !== 'running') throw new HttpError(409, 'It is not running.');
        const run = runs.get(id);
        if (run) run.stop();
        else end(id, 'stopped by a person');
        return json(res, 200, store.get(id));
      }
      const review = b.review === 'accepted' || b.review === 'rejected' ? b.review : null;
      if (!inv.claims.some((c) => c.node === b.node)) throw new HttpError(400, `No claim about ${String(b.node)}.`);
      store.set(id, { ...inv, claims: inv.claims.map((c) => (c.node === b.node ? { ...c, review: review as Review } : c)) });
      changed(id);
      return json(res, 200, store.get(id));
    }
    throw new HttpError(404, `No route ${method} ${path}.`);
  }

  return {
    /** Connect-style middleware: anything outside /api/ goes to `next`. */
    handle(req: IncomingMessage, res: ServerResponse, next: () => void) {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (!path.startsWith('/api/')) return next();
      if (path !== '/api/mcp') origin = local(req) ?? origin;
      route(req, res, path).catch((e: Error) => {
        if (res.headersSent) return res.end();
        json(res, e instanceof HttpError ? e.status : 500, { error: e.message });
      });
    },
    close() {
      clearInterval(tick);
      if (owner) try { if (readFileSync(lockPath, 'utf8') === String(process.pid)) unlinkSync(lockPath); } catch { /* already gone */ }
      for (const run of runs.values()) run.stop();
      for (const c of clients) c.end();
    },
  };
}
