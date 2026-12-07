import { LAYERS, type Topology } from '../../lib/topology.ts';
import { blockId, groupNames, groupOf, type GroupBy } from '../../lib/view.ts';

export const LIFT = 4; // floor spacing in structure mode
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
export const smoothstep = (a: number, b: number, v: number) => {
  const k = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

const PITCH_X = 1.45; // node spacing across a group
const PITCH_FLOOR = 1.8; // row spacing on a structure floor
const PITCH_BAND = 1.35; // row spacing in an incident band
const BAND_GAP = 0.9;
const GROUP_GAP = 0.4;
const MARGIN = 0.125;
const FOLDED_COLS = 2; // a folded group keeps room for its block and its title

/** Where a node or block sits. x is the same in both modes; only the layer axis moves. */
export type Slot = {
  l: number;
  x: number;
  /** z on its floor, structure mode */
  floorZ: number;
  /** z in its layer's band, incident mode */
  bandZ: number;
};

export interface Layout {
  /** nodes, and one block per group and layer */
  slots: Map<string, Slot>;
  groups: { name: string; x: number; width: number; count: number }[];
  /** per layer, back (stores) to front (edge): centre and depth of the band in incident mode */
  bands: { z: number; depth: number }[];
  floorDepth: number;
  groundDepth: number;
  width: number;
}

/**
 * Pack each group into a block of columns wide enough that its fullest layer stays short and wide. Every floor of a
 * group gets the same width, and every layer's band is as deep as its deepest group needs. A folded group narrows to
 * its blocks, and its nodes sit on them, so they slide in as they fold.
 */
export function layout(topo: Topology, by: GroupBy = 'domain', narrow: Set<string> = new Set()): Layout {
  const names = groupNames(topo, by);
  const cells = names.map((g) => LAYERS.map((layer) => topo.nodes.filter((n) => groupOf(n, by) === g && n.kind === layer.kind)));
  const cols = cells.map((row, d) => (narrow.has(names[d]) ? FOLDED_COLS : Math.max(3, Math.ceil(Math.sqrt(Math.max(...row.map((c) => c.length)) * 1.6)))));
  const rows = cells.map((row, d) => row.map((c) => (narrow.has(names[d]) ? 1 : Math.max(1, Math.ceil(c.length / cols[d])))));

  const widths = cols.map((c) => c * PITCH_X + 2 * MARGIN);
  const width = widths.reduce((a, b) => a + b, 0) + GROUP_GAP * (widths.length - 1);
  let left = -width / 2;
  const groups = names.map((name, d) => {
    const x = left + widths[d] / 2;
    left += widths[d] + GROUP_GAP;
    return { name, x, width: widths[d], count: cells[d].flat().length };
  });

  const floorDepth = Math.max(...rows.flat()) * PITCH_FLOOR + 0.6;
  const depths = LAYERS.map((_, l) => Math.max(...rows.map((r) => r[l])) * PITCH_BAND + BAND_GAP);
  const total = depths.reduce((a, b) => a + b, 0);
  let back = -total / 2;
  const bands = depths.map((depth) => {
    const z = back + depth / 2;
    back += depth;
    return { z, depth };
  });

  const slots = new Map<string, Slot>();
  cells.forEach((row, d) =>
    row.forEach((cell, l) => {
      const block = { l, x: groups[d].x, floorZ: 0, bandZ: bands[l].z };
      if (cell.length) slots.set(blockId(names[d], l), block);
      cell.forEach((n, i) => {
        if (narrow.has(names[d])) return slots.set(n.id, block);
        const r = Math.floor(i / cols[d]);
        const inRow = Math.min(cols[d], cell.length - r * cols[d]);
        const centre = r - (rows[d][l] - 1) / 2;
        slots.set(n.id, {
          l,
          x: groups[d].x + (i - r * cols[d] - (inRow - 1) / 2) * PITCH_X,
          floorZ: centre * PITCH_FLOOR,
          bandZ: bands[l].z + centre * PITCH_BAND,
        });
      });
    }),
  );
  return { slots, groups, bands, floorDepth, groundDepth: total + 0.2, width };
}

/** `spread` 0 stacks the layers as floors, 1 lays them out as bands on the ground. */
export function place(s: Slot, spread: number): [number, number, number] {
  return [s.x, lerp(s.l * LIFT, 0, spread), lerp(s.floorZ, s.bandZ, spread)];
}

/**
 * Shared animation values, damped once per frame by the camera rig.
 * `spread`: where nodes sit (floors or bands). `rise`: what height means (kind or distance from normal).
 * Incident mode sets both. Structure mode keeps `rise` at 0 and spreads only while the camera looks straight down,
 * because stacked floors seen from above hide each other.
 */
export const morph = { spread: 0, rise: 0 };
/** Pixels travelled since the last pointer down, to tell a rotate from a click. */
export const drag = { moved: 0 };

// ---------- Live positions ----------
// Everything drawn reads its position from here, so nodes, blocks, links and plates glide together when the
// layout changes (regrouping, folding). The rig steps it once per frame; `flow.version` changes whenever
// something moved, so routes are rebuilt only then.

type Vals = Record<string, number>;
const live = new Map<string, Vals>();
let goal = new Map<string, Vals>();
export const flow = { version: 0 };

export function aim(lay: Layout) {
  const next = new Map<string, Vals>();
  for (const [id, s] of lay.slots) next.set(id, { ...s });
  for (const g of lay.groups) next.set(`#group:${g.name}`, { x: g.x, width: g.width });
  lay.bands.forEach((b, l) => next.set(`#band:${l}`, { ...b }));
  next.set('#frame', { width: lay.width, floorDepth: lay.floorDepth, groundDepth: lay.groundDepth });
  // something seen for the first time starts where it belongs
  for (const [id, v] of next) if (!live.has(id)) live.set(id, { ...v });
  goal = next;
  flow.version++;
}

export function step(k: number) {
  let moved = false;
  for (const [id, g] of goal) {
    const c = live.get(id)!;
    for (const key in g) {
      const d = g[key] - c[key];
      if (Math.abs(d) < 1e-4) c[key] = g[key];
      else {
        c[key] += d * k;
        moved = true;
      }
    }
  }
  if (moved) flow.version++;
}

export const slotNow = (id: string) => live.get(id) as Slot | undefined;
export const groupNow = (name: string) => live.get(`#group:${name}`) as { x: number; width: number } | undefined;
export const bandNow = (l: number) => live.get(`#band:${l}`) as { z: number; depth: number } | undefined;
export const frameNow = () => live.get('#frame') as { width: number; floorDepth: number; groundDepth: number } | undefined;
