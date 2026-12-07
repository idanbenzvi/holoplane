import { LAYERS } from '../../lib/demo.ts';
import type { Topology, TopoNode } from '../../lib/topology.ts';

export const LIFT = 4; // floor spacing in structure mode
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
export const smoothstep = (a: number, b: number, v: number) => {
  const k = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
export const layerOf = (n: TopoNode) => LAYERS.findIndex((l) => l.kind === n.kind);

const PITCH_X = 1.45; // node spacing across a domain
const PITCH_FLOOR = 1.8; // row spacing on a structure floor
const PITCH_BAND = 1.35; // row spacing in an incident band
const BAND_GAP = 0.9;
const DOMAIN_GAP = 0.4;
const MARGIN = 0.125;

/** Where a node sits. x is the same in both modes; only the layer axis moves. */
export interface Slot {
  l: number;
  x: number;
  /** z on its floor, structure mode */
  floorZ: number;
  /** z in its layer's band, incident mode */
  bandZ: number;
}

export interface Layout {
  slots: Map<string, Slot>;
  domains: { name: string; x: number; width: number }[];
  /** per layer, back (stores) to front (edge): centre and depth of the band in incident mode */
  bands: { z: number; depth: number }[];
  floorDepth: number;
  groundDepth: number;
  width: number;
}

/**
 * Pack each domain into a block of columns wide enough that its fullest layer stays short and wide. Every floor of a
 * domain gets the same width, and every layer's band is as deep as its deepest domain needs.
 */
export function layout(topo: Topology): Layout {
  const cells = topo.domains.map((name) => LAYERS.map((layer) => topo.nodes.filter((n) => n.domain === name && n.kind === layer.kind)));
  const cols = cells.map((row) => Math.max(3, Math.ceil(Math.sqrt(Math.max(...row.map((c) => c.length)) * 1.6))));
  const rows = cells.map((row, d) => row.map((c) => Math.max(1, Math.ceil(c.length / cols[d]))));

  const widths = cols.map((c) => c * PITCH_X + 2 * MARGIN);
  const width = widths.reduce((a, b) => a + b, 0) + DOMAIN_GAP * (widths.length - 1);
  let left = -width / 2;
  const domains = topo.domains.map((name, d) => {
    const x = left + widths[d] / 2;
    left += widths[d] + DOMAIN_GAP;
    return { name, x, width: widths[d] };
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
    row.forEach((cell, l) =>
      cell.forEach((n, i) => {
        const r = Math.floor(i / cols[d]);
        const inRow = Math.min(cols[d], cell.length - r * cols[d]);
        const centre = r - (rows[d][l] - 1) / 2;
        slots.set(n.id, {
          l,
          x: domains[d].x + (i - r * cols[d] - (inRow - 1) / 2) * PITCH_X,
          floorZ: centre * PITCH_FLOOR,
          bandZ: bands[l].z + centre * PITCH_BAND,
        });
      }),
    ),
  );
  return { slots, domains, bands, floorDepth, groundDepth: total + 0.2, width };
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
