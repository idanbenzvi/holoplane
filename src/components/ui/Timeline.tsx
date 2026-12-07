import { DURATION } from '../../lib/demo.ts';
import { clockText, type Snapshot } from '../../lib/health.ts';

interface Props {
  /** abnormal nodes, minute by minute */
  history: number[];
  events: Snapshot['events'];
  t: number;
  playing: boolean;
  onTime: (t: number) => void;
  onPlay: () => void;
}

export function Timeline({ history, events, t, playing, onTime, onPlay }: Props) {
  const max = Math.max(...history, 1);
  const area = `M0,30 ${history.map((v, m) => `L${(m / DURATION) * 1000},${30 - (v / max) * 28}`).join(' ')} L1000,30 Z`;
  return (
    <footer className="glass timeline">
      <button className="btn play" onClick={onPlay} aria-label={playing ? 'Pause' : 'Play'}>{playing ? '❚❚' : '▶'}</button>
      <div className="track">
        <svg viewBox="0 0 1000 30" preserveAspectRatio="none" aria-hidden="true"><path d={area} /></svg>
        {events.map((e) => (
          <span key={`${e.at}-${e.node}`} className="deploy-mark" style={{ left: `${(e.at / DURATION) * 100}%` }}><i>◆ {e.text}</i></span>
        ))}
        <input type="range" min={0} max={DURATION} step={0.1} value={t} aria-label="Incident time" aria-valuetext={clockText(t)} onChange={(e) => onTime(+e.target.value)} />
      </div>
      <span className="clock">{clockText(t)}</span>
    </footer>
  );
}
