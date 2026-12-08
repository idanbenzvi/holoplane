// The topology file: the contract between discovery (writes it) and the viewer and MCP server (read it).
// The schema is the source of truth; the types are inferred from it.
import { z } from 'zod';

export const NODE_KINDS = ['gateway', 'service', 'topic', 'store'] as const;

/**
 * Layers, bottom (and back) first. Every node kind is exactly one layer. A `topic` node is any channel a broker
 * holds: a Kafka topic, an SQS queue, a RabbitMQ queue. Its transport is its id's scheme (see `transportOf`).
 */
export const LAYERS: { kind: (typeof NODE_KINDS)[number]; name: string; hint: string }[] = [
  { kind: 'store', name: 'Stores', hint: 'drum' },
  { kind: 'topic', name: 'Messaging', hint: 'topic or queue' },
  { kind: 'service', name: 'Services', hint: 'block' },
  { kind: 'gateway', name: 'Edge', hint: 'octagon pad' },
];

/**
 * `scheme:path`, unique across clusters and environments. Examples: `k8s:prod-eu/billing/invoicer`,
 * `kafka:main/billing.events`, `sqs:eu-west-1/email-outbound`, `pg:prod-eu/ledger-db`, `ext:stripe`. For a store the
 * scheme is its engine, for a topic or queue its transport.
 */
const Id = z.string().regex(/^[a-z][a-z0-9+.-]*:\S+$/, 'ids look like scheme:path, e.g. k8s:prod-eu/billing/invoicer');

const Node = z.object({
  id: Id,
  /** short label shown on the map */
  name: z.string().min(1),
  kind: z.enum(NODE_KINDS),
  domain: z.string().min(1),
  cluster: z.string().optional(),
  namespace: z.string().optional(),
  workload: z.enum(['deployment', 'statefulset', 'daemonset', 'cronjob', 'job']).optional(),
  /** run by someone else (a payment provider, a SaaS API): seen only from the calling side */
  external: z.boolean().optional(),
  /**
   * run for us by a cloud provider, outside the cluster: which service, e.g. `AWS RDS`, `AWS SQS`. Unlike an external
   * node it is ours and watched: its health comes from the provider's metrics through Grafana.
   */
  managed: z.string().min(1).optional(),
  owner: z.string().optional(),
  repo: z.string().optional(),
  tech: z.array(z.string()).optional(),
});

const Link = z.object({
  /** `from` to `to` is the direction data or requests move */
  from: Id,
  to: Id,
  /**
   * call (an HTTP request) and query (a database) are synchronous: the source waits for the target. publish and
   * consume go through a broker: Kafka, SQS or another queue.
   */
  kind: z.enum(['call', 'query', 'publish', 'consume']),
  /** consumer group, required on links that consume from Kafka; other queues have none */
  group: z.string().optional(),
  protocol: z.string().optional(),
  /** where the link was seen; a person's word counts as evidence too */
  evidence: z.array(z.enum(['code', 'runtime', 'person'])).min(1),
});

export const TopologySchema = z
  .object({
    version: z.literal(1),
    generatedAt: z.iso.datetime(),
    /** what wrote the file, e.g. demo or discovery */
    source: z.string(),
    environment: z.string(),
    domains: z.array(z.string().min(1)).min(1),
    nodes: z.array(Node),
    links: z.array(Link),
  })
  .superRefine((t, ctx) => {
    const issue = (message: string, path: (string | number)[]) => ctx.addIssue({ code: 'custom', message, path });
    const kinds = new Map<string, string>();
    t.nodes.forEach((n, i) => {
      if (kinds.has(n.id)) issue(`duplicate node id ${n.id}`, ['nodes', i, 'id']);
      kinds.set(n.id, n.kind);
      if (!t.domains.includes(n.domain)) issue(`domain ${n.domain} is not listed in domains`, ['nodes', i, 'domain']);
    });
    const seen = new Set<string>();
    t.links.forEach((l, i) => {
      const key = `${l.from}>${l.to}`;
      if (seen.has(key)) issue(`duplicate link ${key}`, ['links', i]);
      seen.add(key);
      for (const end of ['from', 'to'] as const) if (!kinds.has(l[end])) issue(`unknown node ${l[end]}`, ['links', i, end]);
      if (l.kind === 'publish' && kinds.get(l.to) !== 'topic') issue('a publish link must end at a topic', ['links', i, 'to']);
      if (l.kind === 'consume' && kinds.get(l.from) !== 'topic') issue('a consume link must start at a topic', ['links', i, 'from']);
      if (l.kind === 'consume' && schemeOf(l.from) === 'kafka' && !l.group) issue('a consume link from Kafka needs its consumer group', ['links', i, 'group']);
    });
  });

export type Topology = z.infer<typeof TopologySchema>;
export type TopoNode = Topology['nodes'][number];
export type TopoLink = Topology['links'][number];
export type NodeKind = TopoNode['kind'];
export type LinkKind = TopoLink['kind'];
export type Evidence = TopoLink['evidence'][number];

/** Validate a parsed topology file. Throws an error listing every problem found. */
export function parseTopology(json: unknown): Topology {
  const result = TopologySchema.safeParse(json);
  if (!result.success) throw new Error(`Invalid topology file:\n${z.prettifyError(result.error)}`);
  return result.data;
}

const index = new WeakMap<Topology, Map<string, TopoNode>>();
export function nodeById(t: Topology, id: string): TopoNode {
  let map = index.get(t);
  if (!map) index.set(t, (map = new Map(t.nodes.map((n) => [n.id, n]))));
  const node = map.get(id);
  if (!node) throw new Error(`unknown node ${id}`);
  return node;
}
export const nameOf = (t: Topology, id: string) => nodeById(t, id).name;

export const isAsync = (l: TopoLink) => l.kind === 'publish' || l.kind === 'consume';
/** A link's key in the snapshot's flows: `from>to`. */
export const linkKey = (l: { from: string; to: string }) => `${l.from}>${l.to}`;

/** The scheme of an id: `sqs:eu-west-1/email-outbound` → `sqs`. */
export const schemeOf = (id: string) => id.slice(0, id.indexOf(':'));
/** What carries a topic's or queue's messages, from its id: kafka, sqs, rabbitmq… */
export const transportOf = (n: TopoNode) => schemeOf(n.id);
const TRANSPORTS: Record<string, string> = { kafka: 'Kafka', sqs: 'SQS', sns: 'SNS', rabbitmq: 'RabbitMQ', amqp: 'RabbitMQ', nats: 'NATS', pubsub: 'Pub/Sub' };
export const transportName = (transport: string) => TRANSPORTS[transport] ?? transport;
/** The broker an async link goes through, or null for a call or query. */
export const linkTransport = (l: TopoLink) => (l.kind === 'publish' ? schemeOf(l.to) : l.kind === 'consume' ? schemeOf(l.from) : null);
/**
 * Whose lag a consume link reports. Kafka keeps an offset per consumer group, so each group has its own lag. A queue
 * such as SQS has one backlog that its consumers share, so the lag (the age of the oldest message) is the queue's.
 */
export const lagKey = (l: TopoLink) => (l.group && schemeOf(l.from) === 'kafka' ? l.group : l.from);

/** What a topic or queue node is, in words: Kafka topic, SQS queue. */
export const channelName = (n: TopoNode) => (transportOf(n) === 'kafka' ? 'Kafka topic' : `${transportName(transportOf(n))} queue`);
/** A link in words: HTTP request, query · sql, consume · Kafka · group invoicer, publish · SQS. */
export function linkWords(l: TopoLink) {
  const via = linkTransport(l);
  if (via) return [l.kind, transportName(via), l.group && `group ${l.group}`].filter(Boolean).join(' · ');
  if (l.kind === 'query') return `query${l.protocol ? ` · ${l.protocol}` : ''}`;
  return l.protocol && !/^https?$/.test(l.protocol) ? `${l.protocol} request` : 'HTTP request';
}
/** What a link's rate counts. */
export const flowUnit = (l: TopoLink) => (l.kind === 'call' ? 'requests' : l.kind === 'query' ? 'queries' : 'messages');

/** How a link is drawn: an HTTP request or a query is solid, Kafka dashed, any other queue dotted. */
export type LinkStyle = 'sync' | 'kafka' | 'queue';
export const linkStyle = (l: TopoLink): LinkStyle => {
  const via = linkTransport(l);
  return via === null ? 'sync' : via === 'kafka' ? 'kafka' : 'queue';
};
/**
 * Which way trouble travels along a link. A slow target holds up whoever calls or queries it. Through a broker
 * (Kafka, SQS, any queue) a slow consumer does not hold up the producer: trouble moves with the data (lag, stale
 * output), on publish and consume links alike. Not modelled yet: a failing broker does hold up producers. Loops of
 * synchronous calls are not handled either, and would leave `origins` with nothing to report.
 */
export function neighbours(t: Topology, id: string, dir: 'effects' | 'causes'): string[] {
  const out: string[] = [];
  for (const l of t.links) {
    const [cause, effect] = isAsync(l) ? [l.from, l.to] : [l.to, l.from];
    if (dir === 'effects' && cause === id) out.push(effect);
    if (dir === 'causes' && effect === id) out.push(cause);
  }
  return out;
}

/** Everything reachable from `id` towards its possible causes or its effects. `through` limits the walk. */
export function reach(t: Topology, id: string, dir: 'effects' | 'causes', through: (id: string) => boolean = () => true) {
  const seen = new Set<string>();
  const queue = [id];
  while (queue.length) {
    for (const next of neighbours(t, queue.pop()!, dir)) {
      if (next !== id && !seen.has(next) && through(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}
