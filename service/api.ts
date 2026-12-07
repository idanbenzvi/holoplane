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
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { DEMO_NOW, DURATION, demoSnapshot, isoAt, minuteAt } from '../src/lib/demo.ts';
import { apply, parseLine, type Investigation, type InvestigationRequest, type Review } from '../src/lib/findings.ts';
import { assess, clockText, isAbnormal, notifiable, origins } from '../src/lib/health.ts';
import { edit, parseSettings, type Settings } from '../src/lib/settings.ts';
import { parseTopology, type Topology } from '../src/lib/topology.ts';
import { runCommand, runWebhook, type Run } from './runner.ts';

const KEEP = 50; // investigations kept on disk
const TICK_MS = 5000;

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
      store.set(inv.id, inv.status === 'running' ? { ...inv, status: 'failed', problems: [...inv.problems, 'The service restarted while this was running.'] } : inv);
    }
  } catch { /* nothing kept yet */ }
  const runs = new Map<string, Run>();
  const tokens = new Map<string, string>();
  const known = new Map<string, Set<string>>();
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

  function start(minute: number, trigger: InvestigationRequest['trigger'], question?: string) {
    if (running()) throw new HttpError(409, 'An investigation is already running. Wait for it, or stop it.');
    const topo = topology();
    const health = assess(topo, demoSnapshot(topo, minute));
    const name = settings.investigations.runner;
    const runner = settings.runners[name];
    const id = `inv-${randomUUID().slice(0, 8)}`;
    const request: InvestigationRequest = {
      version: 1,
      id,
      question: question?.trim() || `What is going wrong at ${clockText(minute)}?`,
      at: isoAt(minute),
      window: { from: isoAt(Math.max(0, minute - 30)), to: isoAt(minute) },
      trigger,
      alerting: topo.nodes.flatMap((n) => {
        const h = health.get(n.id)!;
        return isAbnormal(h) ? [{ node: n.id, level: h.level as 'warn' | 'crit', cause: h.cause ?? '', since: h.since === null ? null : isoAt(h.since) }] : [];
      }),
      chainTops: origins(topo, health).map((o) => o.id),
      topology: { path: topologyPath },
    };
    store.set(id, {
      id, request, runner: name, agent: runner.label ?? name, status: 'running', startedAt: new Date().toISOString(),
      finishedAt: null, steps: [], claims: [], timeline: [], summary: null, problems: [],
    });
    known.set(id, new Set(topo.nodes.map((n) => n.id)));
    changed(id);
    const limit = settings.investigations.timeoutMinutes * 60000;
    if (runner.kind === 'command') {
      runs.set(id, runCommand(runner.command, request, root, limit, (text) => feed(id, text), (error) => end(id, error)));
    } else {
      const token = randomUUID();
      tokens.set(id, token);
      const base = runner.callbackBase.endsWith('/') ? runner.callbackBase : `${runner.callbackBase}/`;
      const sent = { ...request, topology: { url: new URL('demo/topology.json', base).href }, callback: { url: new URL(`api/investigations/${id}/lines`, base).href, token } };
      runs.set(id, runWebhook(runner.url, sent, limit, (error) => end(id, error)));
    }
    return store.get(id)!;
  }

  function feed(id: string, text: string) {
    const inv = store.get(id);
    if (!inv) return;
    const r = parseLine(text);
    const next = 'line' in r ? apply(inv, r.line, (x) => known.get(id)?.has(x) ?? false) : { ...inv, problems: [...inv.problems, r.problem] };
    store.set(id, next);
    changed(id);
    if (next.status === 'done') runs.get(id)?.stop(); // a webhook's wait ends here; a command is already exiting
  }

  function end(id: string, error: string | null) {
    runs.delete(id);
    tokens.delete(id);
    known.delete(id);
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

  async function route(req: IncomingMessage, res: ServerResponse, path: string) {
    const method = req.method ?? 'GET';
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
      return json(res, 201, start(Math.min(now(), Math.max(0, asked)), 'person', typeof b.question === 'string' ? b.question : undefined));
    }
    const m = path.match(/^\/api\/investigations\/([\w-]+)\/(stop|reviews|lines)$/);
    if (method === 'POST' && m) {
      const [, id, action] = m;
      const inv = investigation(id);
      if (action === 'lines') {
        const token = tokens.get(id);
        if (!token || !same(req.headers.authorization ?? '', `Bearer ${token}`)) throw new HttpError(401, 'Wrong or expired callback token.');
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
