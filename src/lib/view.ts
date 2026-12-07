// Views sit on top of the topology file: how the map is grouped, which groups are folded into blocks, and whether
// only the current incident is shown. A view never changes what discovery found, and it never hides trouble: a
// folded group shows its worst state and names any origin inside it, and nodes left out of an incident view are
// counted.
import { isAbnormal, type HealthMap, type Level, type Symptom } from './health.ts';
import { LAYERS, isAsync, reach, type Topology, type TopoLink, type TopoNode } from './topology.ts';

export type GroupBy = 'domain' | 'owner';

export interface View {
  by: GroupBy;
  /** folded groups, kept per grouping so switching back restores them */
  folded: Record<GroupBy, string[]>;
  /** show only what the chosen incident touches */
  incidentOnly: boolean;
}

export const NO_OWNER = 'no owner';
export const groupOf = (n: TopoNode, by: GroupBy) => (by === 'domain' ? n.domain : (n.owner ?? NO_OWNER));

/** Map order: domains as the file lists them; teams in the order their nodes first appear by domain, unowned last. */
export function groupNames(t: Topology, by: GroupBy): string[] {
  if (by === 'domain') return t.domains;
  const byDomain = [...t.nodes].sort((a, b) => t.domains.indexOf(a.domain) - t.domains.indexOf(b.domain));
  const names = [...new Set(byDomain.map((n) => groupOf(n, by)))];
  return [...names.filter((g) => g !== NO_OWNER), ...names.filter((g) => g === NO_OWNER)];
}

/** Block ids are not valid node ids (no `scheme:`), so they can never collide with one. */
export const blockId = (group: string, layer: number) => `@${group}/${LAYERS[layer].kind}`;

/**
 * What an incident touches: each origin, everything it affects (reached through abnormal nodes only, so the path
 * between them is included), and any node with no data upstream of it, which could be the real cause.
 */
export function incidentNodes(t: Topology, health: HealthMap, origins: string[]) {
  const bad = (id: string) => isAbnormal(health.get(id));
  const dark = (id: string) => health.get(id)?.level === 'unknown';
  const out = new Set<string>();
  for (const o of origins) {
    out.add(o);
    for (const id of reach(t, o, 'effects', bad)) out.add(id);
    for (const id of reach(t, o, 'causes', dark)) out.add(id);
  }
  return out;
}

const RANK: Record<Level, number> = { ok: 0, unknown: 1, warn: 2, crit: 3 };

export interface Block {
  id: string;
  group: string;
  layer: number;
  members: string[];
  /** the worst member's state; no data outranks ok, so a block never claims health it cannot see */
  level: Level;
  /** the worst member's distance from its mean, so one failing node cannot hide in a healthy group */
  deviation: number;
  symptom: Symptom | null;
  /** origins inside, always named on the block */
  origins: string[];
  abnormal: number;
  dark: number;
}

export interface Bundle {
  id: string;
  /** drawn ends: a node id or a block id */
  from: string;
  to: string;
  async: boolean;
  links: TopoLink[];
}

export interface Projection {
  /** what each node is drawn as: itself, its group's block, or nothing */
  drawnAs: Map<string, string | null>;
  blocks: Block[];
  bundles: Bundle[];
  /** groups folded only because the incident does not touch them */
  autoFolded: Set<string>;
  /** nodes the incident touches, when showing the incident only */
  focus: Set<string> | null;
  /** abnormal nodes outside the incident view's incident: folded into a block, or not drawn */
  outside: string[];
}

/**
 * Project the topology through a view. `origins` are all current chain tops, `chosen` the ones the incident view
 * follows, and `keep` is always in it: the selection, and nodes an investigation's standing claims name.
 */
export function project(t: Topology, view: View, health: HealthMap, origins: string[], chosen: string[], keep: string[] = []): Projection {
  const focus = view.incidentOnly ? incidentNodes(t, health, chosen) : null;
  if (focus) for (const id of keep) focus.add(id);
  const touched = new Set(focus ? t.nodes.filter((n) => focus.has(n.id)).map((n) => groupOf(n, view.by)) : []);
  const explicit = new Set(view.folded[view.by]);
  const autoFolded = new Set(focus ? groupNames(t, view.by).filter((g) => !touched.has(g) && !explicit.has(g)) : []);
  const folded = (g: string) => explicit.has(g) || autoFolded.has(g);
  const layer = (n: TopoNode) => LAYERS.findIndex((l) => l.kind === n.kind);

  const drawnAs = new Map<string, string | null>();
  const members = new Map<string, { group: string; layer: number; ids: string[] }>();
  for (const n of t.nodes) {
    const g = groupOf(n, view.by);
    if (folded(g)) {
      const id = blockId(g, layer(n));
      if (!members.has(id)) members.set(id, { group: g, layer: layer(n), ids: [] });
      members.get(id)!.ids.push(n.id);
      drawnAs.set(n.id, id);
    } else drawnAs.set(n.id, focus && !focus.has(n.id) ? null : n.id);
  }

  const roots = new Set(origins);
  const blocks: Block[] = [...members].map(([id, m]) => {
    const hs = m.ids.map((x) => health.get(x)!);
    const worst = hs.reduce((a, b) => (RANK[b.level] > RANK[a.level] || (RANK[b.level] === RANK[a.level] && b.deviation > a.deviation) ? b : a));
    return {
      id,
      group: m.group,
      layer: m.layer,
      members: m.ids,
      level: worst.level,
      deviation: Math.max(...hs.map((h) => h.deviation)),
      symptom: worst.symptom,
      origins: m.ids.filter((x) => roots.has(x)),
      abnormal: hs.filter(isAbnormal).length,
      dark: hs.filter((h) => h.level === 'unknown').length,
    };
  });

  const bundles = new Map<string, Bundle>();
  for (const l of t.links) {
    const a = drawnAs.get(l.from), b = drawnAs.get(l.to);
    if (!a || !b || a === b) continue;
    const id = `${a}>${b}${isAsync(l) ? '~' : ''}`;
    if (!bundles.has(id)) bundles.set(id, { id, from: a, to: b, async: isAsync(l), links: [] });
    bundles.get(id)!.links.push(l);
  }

  const outside = focus ? t.nodes.filter((n) => !focus.has(n.id) && isAbnormal(health.get(n.id))).map((n) => n.id) : [];
  return { drawnAs, blocks, bundles: [...bundles.values()], autoFolded, focus, outside };
}
