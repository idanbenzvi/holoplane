import { motion } from 'motion/react';
import { COLOR, type Level } from '../../lib/health.ts';
import type { Placed } from '../../lib/pagerduty.ts';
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
  /** the moment an investigation would ask about */
  clock: string;
  service: 'connecting' | 'up' | 'down';
  investigating: boolean;
  /** investigations so far, and whether their findings are shown */
  investigations: number;
  findingsShown: boolean;
  onShowAll: () => void;
  onMode: (m: Mode) => void;
  onShot: (p: 'iso' | 'top') => void;
  onSearch: () => void;
  onInvestigate: () => void;
  /** PagerDuty's open incidents */
  paging: Placed[];
  pagesOpen: boolean;
  onPages: () => void;
  onFindings: () => void;
  onSettings: () => void;
}

export function TopBar(p: Props) {
  const offline = p.service !== 'up';
  const why = p.service === 'down' ? 'Needs the Holoplane service, which is not running' : p.service === 'connecting' ? 'Connecting to the Holoplane service' : undefined;
  return (
    <header className="plate plate-frame topbar deploy">
      <div className="brand">
        <span className={`pulse ${p.abnormal ? 'pulse-warn' : ''}`} />
        <ShinyText text="HOLOPLANE" speed={5} color="#aab6c4" shineColor="#ffffff" />
      </div>
      <div className="seg" role="group" aria-label="Mode">
        {(['structure', 'incident'] as const).map((m) => (
          <button key={m} aria-pressed={p.mode === m} onClick={() => p.onMode(m)}>
            {p.mode === m && <motion.span layoutId="mode-pill" className="seg-pill" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
            <span>{m === 'structure' ? 'Structure' : 'Incident'}</span>
          </button>
        ))}
      </div>
      <div className="readouts">
        <div className="stat">
          <b style={{ color: p.abnormal ? COLOR.warn : COLOR.ok }}><CountUp to={p.abnormal} duration={0.5} trigger="load" /></b>
          <small>abnormal</small>
        </div>
        <div className="stat">
          <b style={{ color: p.dark ? COLOR.unknown : COLOR.ok }}><CountUp to={p.dark} duration={0.5} trigger="load" /></b>
          <small>no data</small>
        </div>
        <div className="stat">
          <b style={{ color: COLOR[p.lagLevel] }}><CountUp to={Math.round(p.maxLag)} duration={0.5} trigger="load" suffix="s" /></b>
          <small>worst lag</small>
        </div>
        <button className="stat stat-outside" aria-pressed={p.pagesOpen} onClick={p.onPages} title="Who is being paged, from PagerDuty (p)">
          <b style={{ color: p.paging.some((x) => x.urgency === 'high') ? COLOR.crit : p.paging.length ? COLOR.warn : COLOR.ok }}>
            <CountUp to={p.paging.length} duration={0.5} trigger="load" />
          </b>
          <small>paging{p.paging.some((x) => !x.node) ? `, ${p.paging.filter((x) => !x.node).length} unplaced` : ''}</small>
        </button>
        {p.outside > 0 && (
          <button className="stat stat-outside" onClick={p.onShowAll} title="Show every incident">
            <b><CountUp to={p.outside} duration={0.4} trigger="load" /></b>
            <small>alerts outside this incident</small>
          </button>
        )}
      </div>
      <span className="spacer" />
      <span className="badge">Demo data</span>
      <div className="btn-pair" role="group" aria-label="Investigation">
        <button className="btn btn-claim" disabled={offline || p.investigating} title={why} onClick={p.onInvestigate}>
          {p.investigating ? 'Investigating…' : `Investigate ${p.clock}`}
        </button>
        {p.investigations > 0 && (
          <button className="btn" aria-pressed={p.findingsShown} onClick={p.onFindings} title={p.findingsShown ? 'Hide findings' : 'Show findings'}>
            Findings
          </button>
        )}
      </div>
      <button className="btn" onClick={p.onSearch}>Find <kbd>/</kbd></button>
      <div className="btn-pair" role="group" aria-label="Camera">
        <button className="btn" onClick={() => p.onShot('iso')}>Iso</button>
        <button className="btn" onClick={() => p.onShot('top')}>Top</button>
      </div>
      <button className="btn btn-icon" onClick={p.onSettings} disabled={offline} title={why ?? 'Service settings'} aria-label="Service settings">⚙</button>
    </header>
  );
}
