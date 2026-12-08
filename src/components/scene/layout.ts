import { LAYERS, type Topology } from '../../lib/topology.ts';
import { DATA, blockId, engineBlockId, engineOf, groupNames, groupOf, onDataFloor, type GroupBy } from '../../lib/view.ts';

export const LIFT = 4; // floor spacing in structure mode
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
export const smoothstep = (a: number, b: number, v: number) => {
  const k = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

export const PITCH_X = 1.45; // node spacing across a group
const PITCH_FLOOR = 1.8; // row spacing on a structure floor
const PITCH_BAND = 1.35; // row spacing in an incident band
const BAND_GAP = 0.9;
const GROUP_GAP = 0.4;
const MARGIN = 0.125;
const FOLDED_COLS = 2; // a folded group keeps room for its block and its title
const ENGINE_PITCH = 3.1; // a folded data floor: one block per engine, up to 2.6 wide
/** How far a store may sit from what uses it before the data floor takes another row. */
export const DATA_DRIFT = 1.5 * PITCH_X;
const DATA_ROWS = 6;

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
  /** nodes, and one block per group and layer, or per engine on the data floor */
  slots: Map<string, Slot>;
  /** the columns */
  groups: { name: string; x: number; width: number; count: number }[];
  /** the data floor under every column, when there are stores */
  data: { x: number; width: number; count: number } | null;
  /** per layer, back (stores) to front (edge): centre and depth of the band in incident mode */
  bands: { z: number; depth: number }[];
  floorDepth: number;
  groundDepth: number;
  width: number;
}

/**
 * Put each item as near its wanted x as it can go, at least `pitch` from its neighbours, in as few rows as keep every
 * item within `drift` of where it wants to be. A crowded run is then centred on what it wants, so a cluster of
 * stores sits under its services rather than trailing off to the right.
 */
export function pack(items: { id: string; want: number }[], pitch: number, drift: number, maxRows: number) {
  const sorted = [...items].sort((a, b) => a.want - b.want || (a.id < b.id ? -1 : 1));
  for (let rows = 1; ; rows++) {
    const ends = new Array<number>(rows).fill(-Infinity);
    const placed = new Map<string, { x: number; row: number; want: number }>();
    let worst = 0;
    for (const it of sorted) {
      let row = 0, x = Infinity;
      ends.forEach((end, r) => {
        const at = Math.max(it.want, end + pitch);
        if (at < x - 1e-9) { x = at; row = r; }
      });
      ends[row] = x;
      placed.set(it.id, { x, row, want: it.want });
      worst = Math.max(worst, x - it.want);
    }
    if (worst <= drift || rows >= maxRows) {
      for (let r = 0; r < rows; r++) {
        const line = [...placed.values()].filter((p) => p.row === r).sort((a, b) => a.x - b.x);
        let floor = -Infinity;
        for (let i = 0; i < line.length; ) {
          let j = i + 1;
          while (j < line.length && line[j].x > line[j].want + 1e-9) j++; // pushed along by the one before
          const run = line.slice(i, j);
          const shift = Math.max(floor - run[0].x, run.reduce((a, p) => a + p.want - p.x, 0) / run.length);
          for (const p of run) p.x += shift;
          floor = run.at(-1)!.x + pitch;
          i = j;
        }
      }
      return { placed, rows };
    }
  }
}

/**
 * Pack each group into a block of columns wide enough that its fullest layer stays short and wide. Every floor of a
 * group gets the same width, and every layer's band is as deep as its deepest group needs. A folded group narrows to
 * its blocks, and its nodes sit on them, so they slide in as they fold. Stores go on the data floor instead, under
 * what uses them (see `pack`); folded, it is one block per engine.
 */
export function layout(topo: Topology, by: GroupBy = 'domain', narrow: Set<string> = new Set()): Layout {
  const names = groupNames(topo, by);
  const cells = names.map((g) => LAYERS.map((layer) => topo.nodes.filter((n) => !onDataFloor(n) && groupOf(n, by) === g && n.kind === layer.kind)));
  const cols = cells.map((row, d) => (narrow.has(names[d]) ? FOLDED_COLS : Math.max(3, Math.ceil(Math.sqrt(Math.max(...row.map((c) => c.length)) * 1.6)))));
  const rows = cells.map((row, d) => row.map((c) => (narrow.has(names[d]) ? 1 : Math.max(1, Math.ceil(c.length / cols[d])))));

  const widths = cols.map((c) => c * PITCH_X + 2 * MARGIN);
  const columns = widths.reduce((a, b) => a + b, 0) + GROUP_GAP * (widths.length - 1);
  let left = -columns / 2;
  const groups = names.map((name, d) => {
    const x = left + widths[d] / 2;
    left += widths[d] + GROUP_GAP;
    return { name, x, width: widths[d], count: cells[d].flat().length };
  });

  // the columns: x, and the row each node takes on its floor or band
  type Spot = { l: number; x: number; centre: number };
  const spots = new Map<string, Spot>();
  cells.forEach((row, d) =>
    row.forEach((cell, l) => {
      const block = { l, x: groups[d].x, centre: 0 };
      if (cell.length) spots.set(blockId(names[d], l), block);
      cell.forEach((n, i) => {
        if (narrow.has(names[d])) return spots.set(n.id, block);
        const r = Math.floor(i / cols[d]);
        const inRow = Math.min(cols[d], cell.length - r * cols[d]);
        spots.set(n.id, { l, x: groups[d].x + (i - r * cols[d] - (inRow - 1) / 2) * PITCH_X, centre: r - (rows[d][l] - 1) / 2 });
      });
    }),
  );

  // the data floor: each store under the mean of what it serves, or under its own group when nothing uses it
  const stores = topo.nodes.filter(onDataFloor);
  const want = new Map(
    stores.map((s) => {
      const users = topo.links.flatMap((k) => (k.to === s.id ? [k.from] : k.from === s.id ? [k.to] : [])).map((id) => spots.get(id)?.x).filter((x) => x !== undefined);
      const home = groups.find((g) => g.name === groupOf(s, by))?.x ?? 0;
      return [s.id, users.length ? users.reduce((a, b) => a + b, 0) / users.length : home];
    }),
  );
  let dataRows = 1, reach = 0;
  const xs: number[] = [];
  if (stores.length && narrow.has(DATA)) {
    const engines = [...new Set(stores.map(engineOf))];
    const mean = (e: string) => {
      const xs = stores.filter((s) => engineOf(s) === e).map((s) => want.get(s.id)!);
      return xs.reduce((a, b) => a + b, 0) / xs.length;
    };
    const { placed } = pack(engines.map((e) => ({ id: e, want: mean(e) })), ENGINE_PITCH, Infinity, 1);
    for (const e of engines) {
      const spot = { l: 0, x: placed.get(e)!.x, centre: 0 };
      spots.set(engineBlockId(e), spot);
      for (const s of stores) if (engineOf(s) === e) spots.set(s.id, spot);
      xs.push(spot.x);
    }
    reach = ENGINE_PITCH / 2;
  } else if (stores.length) {
    const { placed, rows: r } = pack(stores.map((s) => ({ id: s.id, want: want.get(s.id)! })), PITCH_X, DATA_DRIFT, DATA_ROWS);
    dataRows = r;
    for (const [id, p] of placed) {
      spots.set(id, { l: 0, x: p.x, centre: p.row - (r - 1) / 2 });
      xs.push(p.x);
    }
    reach = PITCH_X / 2 + MARGIN;
  }
  const lo = Math.min(-columns / 2, ...xs.map((x) => x - reach));
  const hi = Math.max(columns / 2, ...xs.map((x) => x + reach));
  const data = stores.length ? { x: (lo + hi) / 2, width: hi - lo, count: stores.length } : null;

  const floorDepth = Math.max(dataRows, ...rows.flat()) * PITCH_FLOOR + 0.6;
  const depths = LAYERS.map((_, l) => (l === 0 && data ? dataRows : Math.max(...rows.map((r) => r[l]))) * PITCH_BAND + BAND_GAP);
  const total = depths.reduce((a, b) => a + b, 0);
  let back = -total / 2;
  const bands = depths.map((depth) => {
    const z = back + depth / 2;
    back += depth;
    return { z, depth };
  });

  const slots = new Map<string, Slot>();
  for (const [id, p] of spots) slots.set(id, { l: p.l, x: p.x, floorZ: p.centre * PITCH_FLOOR, bandZ: bands[p.l].z + p.centre * PITCH_BAND });
  return { slots, groups, data, bands, floorDepth, groundDepth: total + 0.2, width: 2 * Math.max(-lo, hi) };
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
  if (lay.data) next.set(`#group:${DATA}`, { x: lay.data.x, width: lay.data.width });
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
