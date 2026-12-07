// The topology file: the contract between discovery (writes it) and the viewer and MCP server (read it).

export type NodeKind = 'gateway' | 'service' | 'topic' | 'store';
export type Evidence = 'code' | 'runtime' | 'person';
/** call and query are synchronous: the source waits for the target. publish and consume go through Kafka. */
export type LinkKind = 'call' | 'query' | 'publish' | 'consume';

export interface TopoNode {
  id: string;
  kind: NodeKind;
  domain: string;
}

/** `from` to `to` is the direction data or requests move. */
export interface TopoLink {
  from: string;
  to: string;
  kind: LinkKind;
  /** consumer group, on consume links */
  group?: string;
  evidence: Evidence[];
}

export interface Topology {
  version: 1;
  domains: string[];
  nodes: TopoNode[];
  links: TopoLink[];
}

export const isAsync = (l: TopoLink) => l.kind === 'publish' || l.kind === 'consume';

/**
 * Which way trouble travels along a link. A slow target holds up whoever calls or queries it. Through Kafka a slow
 * consumer does not hold up the producer: trouble moves with the data (lag, stale output), on publish and consume
 * links alike. Not modelled yet: a failing broker does hold up producers. Loops of synchronous calls are not
 * handled either, and would leave `origins` with nothing to report.
 */
function spread(t: Topology, id: string, dir: 'effects' | 'causes'): string[] {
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
    for (const next of spread(t, queue.pop()!, dir)) {
      if (next !== id && !seen.has(next) && through(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}
