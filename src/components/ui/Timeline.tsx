import { DURATION, minuteAt } from '../../lib/demo.ts';
import type { TimelineEntry } from '../../lib/findings.ts';
import { clockText, type Snapshot } from '../../lib/health.ts';

/** The investigation's own lane: its window, the moment asked about, and the timeline the agent pieced together. */
export interface Lane {
  agent: string;
  from: number;
  to: number;
  entries: TimelineEntry[];
}

interface Props {
  /** abnormal nodes, minute by minute */
  history: number[];
  events: Snapshot['events'];
  /** the moment shown */
  t: number;
  now: number;
  live: boolean;
  playing: boolean;
  lane: Lane | null;
  onTime: (t: number) => void;
  onLive: () => void;
  onPlay: () => void;
  onEntry: (e: TimelineEntry) => void;
}

export function Timeline({ history, events, t, now, live, playing, lane, onTime, onLive, onPlay, onEntry }: Props) {
  const max = Math.max(...history, 1);
  const at = (m: number) => `${(m / DURATION) * 100}%`;
  const x = (m: number) => (m / DURATION) * 1000;
  const y = (v: number) => 30 - (v / max) * 26;
  // only what has happened: the future has no history
  const past = history.slice(0, Math.floor(now) + 1);
  const area = `M0,30 ${past.map((v, m) => `L${x(m)},${y(v)}`).join(' ')} L${x(now)},${y(past.at(-1) ?? 0)} L${x(now)},30 Z`;
  return (
    <footer className="plate plate-frame timeline deploy" style={{ '--delay': '180ms' } as React.CSSProperties}>
      <button className="btn play" onClick={onPlay} aria-label={playing ? 'Pause' : live ? 'Replay from 14:00' : 'Play'}>{playing ? '❚❚' : '▶'}</button>
      <div className="track">
        <svg viewBox="0 0 1000 30" preserveAspectRatio="none" aria-hidden="true"><path d={area} /></svg>
        <span className="trend-label">abnormal nodes, peak {max}</span>
        {now < DURATION && <span className="future" style={{ left: at(now) }} aria-hidden="true" />}
        <div className="ruler" aria-hidden="true">
          {Array.from({ length: DURATION + 1 }, (_, m) => (
            <i key={m} className={m % 5 === 0 ? 'major' : ''} style={{ left: at(m) }}>{m % 5 === 0 && <b>{clockText(m)}</b>}</i>
          ))}
        </div>
        {events.filter((e) => e.at <= now).map((e) => (
          <span key={`${e.at}-${e.node}`} className="change-mark" style={{ left: at(e.at) }}><i>◆ {e.text}</i></span>
        ))}
        {!live && <span className="now-mark" style={{ left: at(now) }} aria-hidden="true" />}
        <span className={`playhead ${live ? 'playhead-live' : ''}`} style={{ left: at(t) }} aria-hidden="true" />
        <input
          type="range" min={0} max={DURATION} step={0.1} value={t}
          aria-label="Time shown" aria-valuetext={live ? `${clockText(t)}, live` : `${clockText(t)}, replay`}
          onChange={(e) => (+e.target.value >= now - 0.05 ? onLive() : onTime(+e.target.value))}
        />
        {lane && (
          <div className="lane" aria-label={`Timeline pieced together by ${lane.agent}`}>
            <span className="lane-window" style={{ left: at(lane.from), width: `calc(${at(lane.to)} - ${at(lane.from)})` }} />
            <span className="lane-asked" style={{ left: at(lane.to) }} title="the moment asked about" />
            {lane.entries.map((e, i) => (
              <button key={i} className="lane-entry" style={{ left: at(minuteAt(e.at)) }} onClick={() => onEntry(e)} aria-label={`${clockText(minuteAt(e.at))} ${e.text}`}>
                <i>{clockText(minuteAt(e.at))} {e.text}</i>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="when">
        <span className="clock">{clockText(t)}</span>
        {live ? (
          <span className="live" role="status"><i aria-hidden="true" />Live</span>
        ) : (
          <button className="btn btn-small" onClick={onLive}>Back to live <kbd>l</kbd></button>
        )}
      </div>
    </footer>
  );
}
