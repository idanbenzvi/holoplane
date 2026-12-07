import { motion } from 'motion/react';
import CountUp from '../reactbits/CountUp.tsx';
import ShinyText from '../reactbits/ShinyText.tsx';

export type Mode = 'structure' | 'incident';

interface Props {
  mode: Mode;
  abnormal: number;
  dark: number;
  maxLag: number;
  onMode: (m: Mode) => void;
  onView: (p: 'iso' | 'top') => void;
  onSearch: () => void;
}

export function TopBar({ mode, abnormal, dark, maxLag, onMode, onView, onSearch }: Props) {
  return (
    <header className="glass topbar">
      <div className="brand">
        <span className={`pulse ${abnormal ? 'pulse-warn' : ''}`} />
        <ShinyText text="HOLOPLANE" speed={4} color="#9fc4ee" shineColor="#ffffff" />
      </div>
      <div className="seg" role="group" aria-label="Mode">
        {(['structure', 'incident'] as const).map((m) => (
          <button key={m} aria-pressed={mode === m} onClick={() => onMode(m)}>
            {mode === m && <motion.span layoutId="seg-pill" className="seg-pill" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
            <span>{m}</span>
          </button>
        ))}
      </div>
      <div className="stat">
        <small>abnormal</small>
        <b className={abnormal ? 'warn' : 'ok'}><CountUp to={abnormal} duration={0.5} trigger="load" /></b>
      </div>
      <div className="stat">
        <small>no data</small>
        <b className={dark ? 'muted' : 'ok'}><CountUp to={dark} duration={0.5} trigger="load" /></b>
      </div>
      <div className="stat">
        <small>worst lag</small>
        <b className={maxLag > 60 ? 'warn' : 'ok'}><CountUp to={Math.round(maxLag)} duration={0.5} trigger="load" suffix="s" /></b>
      </div>
      <span className="spacer" />
      <span className="badge">demo data</span>
      <span className="hint">shift-drag to pan</span>
      <button className="btn" onClick={onSearch}>Find <kbd>/</kbd></button>
      <button className="btn" onClick={() => onView('iso')}>Iso</button>
      <button className="btn" onClick={() => onView('top')}>Top</button>
    </header>
  );
}
