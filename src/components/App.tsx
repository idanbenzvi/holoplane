import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { DURATION, FAULTS } from '../lib/demo.ts';
import { isBad, lagSeconds, origins } from '../lib/health.ts';
import { nameOf, parseTopology, type Topology } from '../lib/topology.ts';
import type { View } from './scene/Rig.tsx';
import { Scene } from './scene/Scene.tsx';
import { Inspector } from './ui/Inspector.tsx';
import { LeftPanel } from './ui/LeftPanel.tsx';
import { Search } from './ui/Search.tsx';
import { Timeline } from './ui/Timeline.tsx';
import { TopBar, type Mode } from './ui/TopBar.tsx';

const NOTIFY_AT = 3; // affected nodes before a notification is raised

const SOURCE = `${import.meta.env.BASE_URL}demo/topology.json`;

/** Loads and validates the topology file, then shows the console. */
export default function App() {
  const [topo, setTopo] = useState<Topology | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    fetch(SOURCE)
      .then((r) => {
        if (!r.ok) throw new Error(`${SOURCE}: ${r.status} ${r.statusText}`);
        return r.json();
      })
      .then((json) => setTopo(parseTopology(json)))
      .catch((e: Error) => setFailure(e.message));
  }, []);
  if (topo) return <Console topo={topo} />;
  return (
    <main className="app">
      <div className={`glass notice ${failure ? 'notice-error' : ''}`} role={failure ? 'alert' : 'status'}>
        <h2>{failure ? 'Could not load the topology' : 'Loading topology'}</h2>
        {failure && <pre>{failure}</pre>}
      </div>
    </main>
  );
}

function Console({ topo }: { topo: Topology }) {
  const initial = useMemo(() => new URLSearchParams(location.hash.slice(1)), []);
  const [mode, setMode] = useState<Mode>(initial.get('mode') === 'incident' ? 'incident' : 'structure');
  const [t, setT] = useState(Number(initial.get('t') ?? 18));
  const [selected, setSelected] = useState<string | null>(topo.nodes.find((n) => n.id === initial.get('sel'))?.id ?? null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [hidden, setHidden] = useState(new Set<number>());
  const [view, setView] = useState<View>({ preset: 'iso', nonce: 0 });
  const [playing, setPlaying] = useState(false);
  const [searching, setSearching] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setT((v) => Math.min(DURATION, v + 0.15)), 100);
    return () => clearInterval(id);
  }, [playing]);
  useEffect(() => { if (t >= DURATION) setPlaying(false); }, [t]);

  useEffect(() => {
    const p = new URLSearchParams({ mode, t: t.toFixed(0), ...(selected ? { sel: selected } : {}) });
    history.replaceState(null, '', `#${p}`);
  }, [mode, Math.floor(t), selected]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).matches('input[type=text], input:not([type])')) return;
      if (e.key === 'm') setMode((m) => (m === 'structure' ? 'incident' : 'structure'));
      if (e.key === '/') { e.preventDefault(); setSearching(true); }
      if (e.key === 'Escape') { setSearching(false); setSelected(null); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  const abnormal = topo.nodes.filter((n) => isBad(n.id, t)).length;
  const maxLag = Math.max(...topo.links.filter((l) => l.kind === 'consume').map((l) => lagSeconds(l, t)));
  // One grouped notification per origin, raised by a rule, never by a model.
  const alert = origins(topo, t).find((o) => o.affected >= NOTIFY_AT && o.id !== dismissed);

  return (
    <main className="app">
      <Scene
        topo={topo}
        incident={mode === 'incident'}
        t={t}
        selected={selected}
        hovered={hovered}
        hidden={hidden}
        view={view}
        insets={[268, selected ? 340 : 12]}
        onSelect={setSelected}
        onHover={setHovered}
      />
      <TopBar mode={mode} abnormal={abnormal} maxLag={maxLag} onMode={setMode} onView={(preset) => setView((v) => ({ preset, nonce: v.nonce + 1 }))} onSearch={() => setSearching(true)} />
      <LeftPanel
        topo={topo}
        mode={mode}
        t={t}
        hidden={hidden}
        selected={selected}
        onSelect={setSelected}
        onLayer={(l) => setHidden((h) => { const next = new Set(h); next.delete(l) || next.add(l); return next; })}
      />
      <AnimatePresence>
        {selected && <Inspector topo={topo} id={selected} t={t} onSelect={setSelected} onClose={() => setSelected(null)} />}
      </AnimatePresence>
      <AnimatePresence>
        {alert && (
          <motion.div role="alert" className="glass toast" initial={{ y: 24, opacity: 0, x: '-50%' }} animate={{ y: 0, opacity: 1, x: '-50%' }} exit={{ y: 24, opacity: 0, x: '-50%' }}>
            <span className="pulse pulse-crit" />
            <span><b>{nameOf(topo, alert.id)}</b> {FAULTS[alert.id].symptom}, {alert.affected} affected</span>
            <button className="btn" onClick={() => { setMode('incident'); setSelected(alert.id); setDismissed(alert.id); }}>Show</button>
            <button className="close" aria-label="Dismiss" onClick={() => setDismissed(alert.id)}>×</button>
          </motion.div>
        )}
      </AnimatePresence>
      <Timeline topo={topo} t={t} playing={playing} onTime={(v) => { setT(v); setPlaying(false); }} onPlay={() => { if (t >= DURATION) setT(0); setPlaying((p) => !p); }} />
      {searching && <Search topo={topo} t={t} onClose={() => setSearching(false)} onPick={(id) => { setSelected(id); setSearching(false); }} />}
    </main>
  );
}
