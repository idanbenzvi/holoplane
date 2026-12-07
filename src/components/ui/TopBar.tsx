import { motion } from 'motion/react';
import { COLOR, type Level } from '../../lib/health.ts';
import CountUp from '../reactbits/CountUp.tsx';
import ShinyText from '../reactbits/ShinyText.tsx';

export type Mode = 'structure' | 'incident';

interface Props {
  mode: Mode;
  abnormal: number;
  dark: number;
  maxLag: number;
  /** from the Grafana lag rule */
  lagLevel: Level;
  /** abnormal nodes left out of the incident view */
  outside: number;
  onShowAll: () => void;
  onMode: (m: Mode) => void;
  onShot: (p: 'iso' | 'top') => void;
  onSearch: () => void;
}

export function TopBar({ mode, abnormal, dark, maxLag, lagLevel, outside, onShowAll, onMode, onShot, onSearch }: Props) {
  return (
    <header className="plate plate-frame topbar deploy">
      <div className="brand">
        <span className={`pulse ${abnormal ? 'pulse-warn' : ''}`} />
        <ShinyText text="HOLOPLANE" speed={5} color="#aab6c4" shineColor="#ffffff" />
      </div>
      <div className="seg" role="group" aria-label="Mode">
        {(['structure', 'incident'] as const).map((m) => (
          <button key={m} aria-pressed={mode === m} onClick={() => onMode(m)}>
            {mode === m && <motion.span layoutId="mode-pill" className="seg-pill" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
            <span>{m === 'structure' ? 'Structure' : 'Incident'}</span>
          </button>
        ))}
      </div>
      <div className="readouts">
        <div className="stat">
          <b style={{ color: abnormal ? COLOR.warn : COLOR.ok }}><CountUp to={abnormal} duration={0.5} trigger="load" /></b>
          <small>abnormal</small>
        </div>
        <div className="stat">
          <b style={{ color: dark ? COLOR.unknown : COLOR.ok }}><CountUp to={dark} duration={0.5} trigger="load" /></b>
          <small>no data</small>
        </div>
        <div className="stat">
          <b style={{ color: COLOR[lagLevel] }}><CountUp to={Math.round(maxLag)} duration={0.5} trigger="load" suffix="s" /></b>
          <small>worst lag</small>
        </div>
        {outside > 0 && (
          <button className="stat stat-outside" onClick={onShowAll} title="Show every incident">
            <b><CountUp to={outside} duration={0.4} trigger="load" /></b>
            <small>alerts outside this incident</small>
          </button>
        )}
      </div>
      <span className="spacer" />
      <span className="badge">Demo data</span>
      <button className="btn" onClick={onSearch}>Find <kbd>/</kbd></button>
      <div className="btn-pair" role="group" aria-label="Camera">
        <button className="btn" onClick={() => onShot('iso')}>Iso</button>
        <button className="btn" onClick={() => onShot('top')}>Top</button>
      </div>
    </header>
  );
}
