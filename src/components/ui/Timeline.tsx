import { useMemo } from 'react';
import { DEPLOY, DURATION, clockText } from '../../lib/demo.ts';
import { isBad } from '../../lib/health.ts';
import type { Topology } from '../../lib/topology.ts';

interface Props { topo: Topology; t: number; playing: boolean; onTime: (t: number) => void; onPlay: () => void }

export function Timeline({ topo, t, playing, onTime, onPlay }: Props) {
  // how many nodes were abnormal, minute by minute
  const history = useMemo(
    () => Array.from({ length: DURATION + 1 }, (_, m) => topo.nodes.filter((n) => isBad(n.id, m)).length),
    [topo],
  );
  const max = Math.max(...history, 1);
  const area = `M0,30 ${history.map((v, m) => `L${(m / DURATION) * 1000},${30 - (v / max) * 28}`).join(' ')} L1000,30 Z`;
  return (
    <footer className="glass timeline">
      <button className="btn play" onClick={onPlay} aria-label={playing ? 'Pause' : 'Play'}>{playing ? '❚❚' : '▶'}</button>
      <div className="track">
        <svg viewBox="0 0 1000 30" preserveAspectRatio="none" aria-hidden="true"><path d={area} /></svg>
        <span className="deploy-mark" style={{ left: `${(DEPLOY.at / DURATION) * 100}%` }}><i>◆ deploy</i></span>
        <input type="range" min={0} max={DURATION} step={0.1} value={t} aria-label="Incident time" aria-valuetext={clockText(t)} onChange={(e) => onTime(+e.target.value)} />
      </div>
      <span className="clock">{clockText(t)}</span>
    </footer>
  );
}
