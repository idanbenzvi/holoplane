import { DEPLOY, FAULTS, type Symptom } from './demo.ts';
import { reach, type Topology, type TopoLink } from './topology.ts';

export const severity = (id: string, t: number) => {
  const f = FAULTS[id];
  return f ? f.peak * Math.min(1, Math.max(0, (t - f.onset) / 3)) : 0;
};
export const isBad = (id: string, t: number) => severity(id, t) > 0.12;
export type Level = 'ok' | 'warn' | 'crit';
export const level = (id: string, t: number): Level => (!isBad(id, t) ? 'ok' : severity(id, t) > 0.6 ? 'crit' : 'warn');

export const COLOR: Record<Level, string> = { ok: '#3fd8ee', warn: '#ffb547', crit: '#ff4d6d' };
export const ICON: Record<Symptom, string> = { latency: '◷', errors: '✖', lag: '⇶', saturation: '▲', stale: '◌' };

/** Abnormal nodes with no abnormal possible cause, most affected first. A suggestion, not proof. */
export function origins(topo: Topology, t: number) {
  const bad = (id: string) => isBad(id, t);
  return topo.nodes
    .filter((n) => bad(n.id) && ![...reach(topo, n.id, 'causes', bad)].length)
    .map((n) => ({ id: n.id, affected: reach(topo, n.id, 'effects', bad).size }))
    .sort((a, b) => b.affected - a.affected);
}

/** Seconds the consumer group is behind (mock). Time behind says more than a message count. */
export const lagSeconds = (l: TopoLink, t: number) => {
  const slow = FAULTS[l.to]?.symptom === 'lag' || FAULTS[l.to]?.symptom === 'saturation';
  return Math.round(2 + (slow ? severity(l.to, t) * 540 : 0));
};

export const deployedBy = (id: string, t: number) => (id === DEPLOY.node && t >= DEPLOY.at ? DEPLOY : null);
