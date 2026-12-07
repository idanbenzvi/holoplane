import { LAYERS } from '../../lib/demo.ts';
import type { Topology, TopoNode } from '../../lib/topology.ts';

export const LIFT = 4; // floor spacing in structure mode
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
export const DOMAIN_STEP = 5;
export const domainX = (d: number, domains: number) => (d - (domains - 1) / 2) * DOMAIN_STEP;
export const layerOf = (n: TopoNode) => LAYERS.findIndex((l) => l.kind === n.kind);

export interface Slot { l: number; d: number; s: number; domains: number }

// up to five per cell: a row of three and a staggered row of two
const CELL: [number, number][] = [[-1.45, -0.9], [0, -0.9], [1.45, -0.9], [-0.72, 0.9], [0.72, 0.9]];

export function slots(topo: Topology) {
  const count = new Map<string, number>();
  return new Map<string, Slot>(
    topo.nodes.map((n) => {
      const l = layerOf(n);
      const d = topo.domains.indexOf(n.domain);
      const s = count.get(`${l}.${d}`) ?? 0;
      count.set(`${l}.${d}`, s + 1);
      return [n.id, { l, d, s, domains: topo.domains.length }];
    }),
  );
}

/** x never changes between modes. The layer axis tips from height (mix 0) to depth (mix 1). */
export function place({ l, d, s, domains }: Slot, mix: number): [number, number, number] {
  const [dx, dz] = CELL[s % CELL.length];
  return [domainX(d, domains) + dx, lerp(l * LIFT, 0, mix), lerp(dz, (l - 1.5) * 3.6 + dz * 0.75, mix)];
}

/** Shared morph value, damped once per frame by the camera rig. */
export const morph = { mix: 0 };
/** Pixels travelled since the last pointer down, to tell a rotate from a click. */
export const drag = { moved: 0 };
