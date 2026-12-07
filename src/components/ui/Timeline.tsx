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
  const area = `M0,30 ${history.map((v, m) => `L${(m / DURATION) * 1000},${30 - (v / max) * 26}`).join(' ')} L1000,30 Z`;
  const at = (m: number) => `${(m / DURATION) * 100}%`;
  return (
    <footer className="plate plate-frame timeline deploy" style={{ '--delay': '180ms' } as React.CSSProperties}>
      <button className="btn play" onClick={onPlay} aria-label={playing ? 'Pause' : 'Play'}>{playing ? '❚❚' : '▶'}</button>
      <div className="track">
        <svg viewBox="0 0 1000 30" preserveAspectRatio="none" aria-hidden="true"><path d={area} /></svg>
        <span className="trend-label">abnormal nodes, peak {max}</span>
        <div className="ruler" aria-hidden="true">
          {Array.from({ length: DURATION + 1 }, (_, m) => (
            <i key={m} className={m % 5 === 0 ? 'major' : ''} style={{ left: at(m) }}>{m % 5 === 0 && <b>{clockText(m)}</b>}</i>
          ))}
        </div>
        {events.map((e) => (
          <span key={`${e.at}-${e.node}`} className="change-mark" style={{ left: at(e.at) }}><i>◆ {e.text}</i></span>
        ))}
        <span className="playhead" style={{ left: at(t) }} aria-hidden="true" />
        <input type="range" min={0} max={DURATION} step={0.1} value={t} aria-label="Incident time" aria-valuetext={clockText(t)} onChange={(e) => onTime(+e.target.value)} />
      </div>
      <span className="clock">{clockText(t)}</span>
    </footer>
  );
}
