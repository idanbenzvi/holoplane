// The topology file: the contract between discovery (writes it) and the viewer and MCP server (read it).
// The schema is the source of truth; the types are inferred from it.
import { z } from 'zod';

export const NODE_KINDS = ['gateway', 'service', 'topic', 'store'] as const;

/** Layers, bottom (and back) first. Every node kind is exactly one layer. */
export const LAYERS: { kind: (typeof NODE_KINDS)[number]; name: string; hint: string }[] = [
  { kind: 'store', name: 'Stores', hint: 'drum' },
  { kind: 'topic', name: 'Topics', hint: 'bar' },
  { kind: 'service', name: 'Services', hint: 'block' },
  { kind: 'gateway', name: 'Edge', hint: 'octagon pad' },
];

/**
 * `scheme:path`, unique across clusters and environments. Examples: `k8s:prod-eu/billing/invoicer`,
 * `kafka:main/billing.events`, `pg:prod-eu/ledger-db`, `ext:stripe`.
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
  owner: z.string().optional(),
  repo: z.string().optional(),
  tech: z.array(z.string()).optional(),
});

const Link = z.object({
  /** `from` to `to` is the direction data or requests move */
  from: Id,
  to: Id,
  /** call and query are synchronous: the source waits for the target. publish and consume go through Kafka. */
  kind: z.enum(['call', 'query', 'publish', 'consume']),
  /** consumer group, required on consume links */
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
      if (l.kind === 'consume' && !l.group) issue('a consume link needs its consumer group', ['links', i, 'group']);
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

/**
 * Which way trouble travels along a link. A slow target holds up whoever calls or queries it. Through Kafka a slow
 * consumer does not hold up the producer: trouble moves with the data (lag, stale output), on publish and consume
 * links alike. Not modelled yet: a failing broker does hold up producers. Loops of synchronous calls are not
 * handled either, and would leave `origins` with nothing to report.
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
