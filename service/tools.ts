// Holoplane's MCP server for one running investigation, over streamable HTTP at /api/mcp. The agent's bearer token
// names the investigation. Read tools give the map's facts at the moment asked about; report tools take the agent's
// steps, claims, timeline and summary, and answer each call with whether the line was taken, so the agent can fix a
// refused one. Stateless: each request gets a fresh server, and the investigation is the only state.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { isoAt, minuteAt } from '../src/lib/demo.ts';
import { CONFIDENCE, Evidence, ROLES, type Investigation } from '../src/lib/findings.ts';
import { isAbnormal, origins, SIGNAL, type HealthMap, type Snapshot } from '../src/lib/health.ts';
import type { Placed } from '../src/lib/pagerduty.ts';
import { lagKey, linkKey, linkTransport, linkWords, neighbours, reach, transportName, type Topology } from '../src/lib/topology.ts';

export interface Scope {
  investigation: Investigation;
  topology: Topology;
  /** the facts the map shows at a minute */
  facts: (minute: number) => { snap: Snapshot; health: HealthMap };
  /** PagerDuty's open incidents at a minute, each tied to its node when its labels or the config file say which */
  pages: (minute: number) => Placed[];
  /** take a report; the reason it was refused, or null */
  report: (line: Record<string, unknown>) => string | null;
}

const INSTRUCTIONS = `Holoplane is a live map of a microservice estate: HTTP between services, Kafka topics and queues (SQS, RabbitMQ), and stores. These tools belong to one investigation.
Read tools (get_state, get_node, get_map, get_pages) give the facts the map shows: Grafana alert rules firing, k8s state, how far
each signal is from its Grafana mean, consumer lag, deploys and other changes. They say what is firing, not why.
Report tools (report_step, report_claim, report_event, finish) put your work in front of the person reading the map.`;

const text = (data: unknown) => ({ content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data, null, 1) }] });
const refuse = (why: string) => ({ content: [{ type: 'text' as const, text: why }], isError: true });
const when = (m: number | null | undefined) => (m === null || m === undefined ? null : isoAt(m));

/** A node by id, or by its name when that names exactly one. */
export function resolve(topo: Topology, ref: string): { id: string } | { problem: string } {
  if (topo.nodes.some((n) => n.id === ref)) return { id: ref };
  const named = topo.nodes.filter((n) => n.name.toLowerCase() === ref.trim().toLowerCase());
  if (named.length === 1) return { id: named[0].id };
  const like = topo.nodes.filter((n) => n.name.includes(ref.trim().toLowerCase()) || n.id.includes(ref.trim())).slice(0, 5);
  return { problem: `No node ${ref} on the map.${like.length ? ` Close: ${like.map((n) => `${n.name} (${n.id})`).join(', ')}.` : ' get_map lists every node.'}` };
}

function register(server: McpServer, s: Scope) {
  const topo = s.topology;
  const req = s.investigation.request;
  const asked = minuteAt(req.at);
  const earliest = minuteAt(req.window.from);
  const name = (id: string) => topo.nodes.find((n) => n.id === id)?.name ?? id;
  /** a time in the window, defaulting to the moment asked about: nothing after it */
  const moment = (iso?: string) => {
    if (!iso) return asked;
    const m = minuteAt(iso);
    return Number.isFinite(m) ? Math.min(asked, Math.max(earliest, m)) : asked;
  };

  server.registerTool('get_state', {
    title: 'What is alerting',
    description: `What the map shows at a moment, by default the one asked about (${req.at}): every node alerting or in a k8s failure, with the rule or k8s state behind it and when it started; nodes with no data; chain tops (alerting, with nothing alerting upstream: a topology fact, not a cause); and changes such as deploys and migrations up to then. Times outside ${req.window.from} to ${req.at} are moved to the nearest end.`,
    inputSchema: { at: z.string().optional().describe('ISO 8601 time; default: the moment asked about') },
    annotations: { readOnlyHint: true },
  }, ({ at }) => {
    const m = moment(at);
    const { snap, health } = s.facts(m);
    return text({
      at: isoAt(m),
      alerting: topo.nodes.flatMap((n) => {
        const h = health.get(n.id)!;
        return isAbnormal(h) ? [{ id: n.id, name: n.name, level: h.level, cause: h.cause, since: when(h.since) }] : [];
      }),
      noData: topo.nodes.filter((n) => health.get(n.id)?.level === 'unknown').map((n) => ({ id: n.id, name: n.name })),
      chainTops: origins(topo, health).map((o) => ({ id: o.id, name: name(o.id), alertingDownstream: o.affected, somethingUpstreamHasNoData: o.uncertain })),
      changes: snap.events.filter((e) => e.at <= m).map((e) => ({ at: isoAt(e.at), node: e.node, name: name(e.node), text: e.text })),
    });
  });

  server.registerTool('get_node', {
    title: 'One node',
    description: 'One node at a moment (by default the one asked about): what it is, its state and the alert or k8s fact behind it, each signal against its Grafana mean, pods, what it reads from Kafka or a queue and how far behind it is, its changes, each link\'s rate a minute against its mean, and its neighbours with their state. Upstream is where trouble reaching this node can come from; downstream is where trouble here can travel. An HTTP call or a query holds up the caller when the target is slow; through Kafka or a queue a slow consumer does not hold up the producer, and trouble moves with the data as lag and stale output. managed names the cloud service that runs a node for us (AWS RDS, SQS): its health comes from the provider\'s metrics.',
    inputSchema: { node: z.string().describe('node id, or its name on the map'), at: z.string().optional().describe('ISO 8601 time; default: the moment asked about') },
    annotations: { readOnlyHint: true },
  }, ({ node, at }) => {
    const r = resolve(topo, node);
    if ('problem' in r) return refuse(r.problem);
    const m = moment(at);
    const { snap, health } = s.facts(m);
    const n = topo.nodes.find((x) => x.id === r.id)!;
    const h = health.get(n.id)!;
    const st = h.state;
    const near = (id: string, via: string) => ({ id, name: name(id), via, level: health.get(id)?.level ?? 'unknown' });
    const via = (a: string, b: string) => topo.links.find((l) => (l.from === a && l.to === b) || (l.from === b && l.to === a))?.kind ?? 'link';
    return text({
      ...n,
      at: isoAt(m),
      level: h.level,
      cause: h.cause,
      since: when(h.since),
      signals: (st?.signals ?? []).map((g) => ({
        signal: SIGNAL[g.key].label, value: SIGNAL[g.key].format(g.value), mean: SIGNAL[g.key].format(g.mean),
        timesWorse: +(g.worse === 'higher' ? g.value / Math.max(g.mean, 1e-9) : g.mean / Math.max(g.value, 1e-9)).toFixed(2),
      })),
      alerts: (st?.alerts ?? []).map((a) => ({ rule: a.rule, severity: a.severity, since: isoAt(a.since) })),
      pods: st?.pods ? { ...st.pods, since: when(st.pods.since) } : null,
      // Kafka lag is per consumer group; a queue's is the queue's own, shared by its readers
      reads: topo.links
        .filter((l) => l.kind === 'consume' && (l.to === n.id || l.from === n.id))
        .map((l) => {
          const lag = snap.lag[lagKey(l)];
          return {
            from: name(l.from), consumer: name(l.to), via: transportName(linkTransport(l)!), ...(l.group ? { group: l.group } : {}),
            lag: lag ? { seconds: Math.round(lag.seconds), meanSeconds: Math.round(lag.mean), messagesWaiting: lag.messages } : null,
          };
        }),
      links: topo.links
        .filter((l) => l.from === n.id || l.to === n.id)
        .map((l) => {
          const flow = snap.flows[linkKey(l)];
          return { from: name(l.from), to: name(l.to), link: linkWords(l), perMinute: flow ? Math.round(flow.perMinute) : null, meanPerMinute: flow ? Math.round(flow.mean) : null };
        }),
      changes: snap.events.filter((e) => e.node === n.id && e.at <= m).map((e) => ({ at: isoAt(e.at), text: e.text })),
      upstream: neighbours(topo, n.id, 'causes').map((id) => near(id, via(id, n.id))),
      downstream: neighbours(topo, n.id, 'effects').map((id) => near(id, via(id, n.id))),
      alertingDownstream: [...reach(topo, n.id, 'effects', (id) => isAbnormal(health.get(id)))].map(name),
    });
  });

  server.registerTool('get_map', {
    title: 'The map',
    description: 'Every node on the map (gateways, services, Kafka topics and queues, stores) with its id, name, kind, domain and owner, and every link: call (HTTP) and query are synchronous, publish and consume go through Kafka or a queue, named by the channel id\'s scheme (kafka:, sqs:, rabbitmq:); consume links from Kafka carry the consumer group. A managed node runs at a cloud provider (AWS RDS, SQS). Report about nodes by these ids.',
    inputSchema: { domain: z.string().optional().describe('only nodes in this domain, and links touching them') },
    annotations: { readOnlyHint: true },
  }, ({ domain }) => {
    const nodes = topo.nodes.filter((n) => !domain || n.domain.toLowerCase() === domain.toLowerCase());
    const ids = new Set(nodes.map((n) => n.id));
    return text({
      environment: topo.environment,
      domains: topo.domains,
      nodes: nodes.map((n) => ({ id: n.id, name: n.name, kind: n.kind, domain: n.domain, owner: n.owner, ...(n.external ? { external: true } : {}), ...(n.managed ? { managed: n.managed } : {}) })),
      links: topo.links.filter((l) => ids.has(l.from) || ids.has(l.to)).map((l) => ({ from: l.from, to: l.to, kind: l.kind, ...(l.group ? { group: l.group } : {}) })),
    });
  });

  server.registerTool('get_pages', {
    title: 'Who is being paged',
    description: `PagerDuty's open incidents at a moment (by default the one asked about, ${req.at}), most pressing first: title, service, where the alert came from, urgency, triggered or acknowledged and by whom, its labels, and the node it pages for. node is null when neither its labels nor Holoplane's config tie it to anything on the map: business metrics and synthetic checks often name no service. A page is an alert that fired, not a cause.`,
    inputSchema: { at: z.string().optional().describe('ISO 8601 time; default: the moment asked about') },
    annotations: { readOnlyHint: true },
  }, ({ at }) => {
    const m = moment(at);
    return text({
      at: isoAt(m),
      pages: s.pages(m).map((p) => ({ ...p, since: isoAt(p.since), ...(p.node ? { name: name(p.node) } : {}) })),
    });
  });

  /** report a line about a node named by id or name */
  const send = (line: Record<string, unknown>, ok: string) => {
    if (typeof line.node === 'string') {
      const r = resolve(topo, line.node);
      if ('problem' in r) return refuse(r.problem);
      line.node = r.id;
    }
    const problem = s.report(line);
    return problem ? refuse(`Not taken: ${problem}`) : text(ok);
  };

  server.registerTool('report_step', {
    title: 'Say what you are checking',
    description: 'Tell the person what you are checking now, in a short sentence. Name the node when there is one: the map marks it while you work.',
    inputSchema: { text: z.string().min(1), node: z.string().optional().describe('node id or name') },
  }, ({ text: t, node }) => send({ type: 'step', text: t, ...(node ? { node } : {}) }, 'Shown.'));

  server.registerTool('report_claim', {
    title: 'Claim something about a node',
    description: 'One claim per node: cause, contributing, effect, or ruled-out (you looked and it is not part of the problem). A later claim about the same node replaces the earlier one. At least one piece of evidence a person can check again: the query you ran, a link to the dashboard or log search, or the k8s, Kafka or queue fact, with the time it refers to. Say low confidence when the evidence is thin.',
    inputSchema: {
      node: z.string().describe('node id or name'),
      role: z.enum(ROLES),
      confidence: z.enum(CONFIDENCE),
      summary: z.string().min(1).describe('one or two sentences'),
      evidence: z.array(Evidence).min(1),
    },
  }, (claim) => send({ type: 'claim', ...claim }, 'Claim shown on the map, waiting for a person to accept or reject it.'));

  server.registerTool('report_event', {
    title: 'Add to the timeline',
    description: 'A moment in the timeline you pieced together: a deploy, a migration, the first error, a restart, lag starting to grow.',
    inputSchema: { at: z.string().describe('ISO 8601 time'), text: z.string().min(1), node: z.string().optional().describe('node id or name') },
  }, ({ at, text: t, node }) => send({ type: 'event', at, text: t, ...(node ? { node } : {}) }, 'Added to the timeline.'));

  server.registerTool('finish', {
    title: 'Finish the investigation',
    description: 'End the investigation with a short summary, two or three sentences: what went wrong, how sure you are, and what is still open. Nothing can be reported after this.',
    inputSchema: { summary: z.string().min(1) },
  }, ({ summary }) => send({ type: 'done', summary }, 'The investigation is done. Thank you; nothing more is needed.'));
}

/** Holoplane's tools for one investigation, as an MCP server: served over HTTP, or handed to the Agent SDK in-process. */
export function holoplaneServer(scope: Scope) {
  const server = new McpServer({ name: 'holoplane', version: '1.0.0' }, { instructions: INSTRUCTIONS });
  register(server, scope);
  return server;
}

/** Answer one MCP request for an investigation. */
export async function serveMcp(req: IncomingMessage, res: ServerResponse, body: unknown, scope: Scope) {
  const server = holoplaneServer(scope);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}
