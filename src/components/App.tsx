import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { DURATION, demoEvents, demoSnapshot } from '../lib/demo.ts';
import { assess, isAbnormal, origins } from '../lib/health.ts';
import { nameOf, parseTopology, type Topology } from '../lib/topology.ts';
import type { View } from './scene/Rig.tsx';
import { Scene } from './scene/Scene.tsx';
import { Inspector } from './ui/Inspector.tsx';
import { LeftPanel } from './ui/LeftPanel.tsx';
import { Search } from './ui/Search.tsx';
import { Timeline } from './ui/Timeline.tsx';
import { TopBar, type Mode } from './ui/TopBar.tsx';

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
  const [dismissed, setDismissed] = useState(new Set<string>());

  // the demo stands in for the service: one snapshot of Grafana and k8s per moment
  const snap = useMemo(() => demoSnapshot(topo, t), [topo, t]);
  const health = useMemo(() => assess(topo, snap), [topo, snap]);
  const roots = useMemo(() => origins(topo, health), [topo, health]);
  const rootIds = useMemo(() => new Set(roots.map((r) => r.id)), [roots]);
  const changes = useMemo(() => new Map(snap.events.map((e) => [e.node, e.text])), [snap]);
  const trend = useMemo(
    () => Array.from({ length: DURATION + 1 }, (_, m) => [...assess(topo, demoSnapshot(topo, m)).values()].filter(isAbnormal).length),
    [topo],
  );
  const events = useMemo(demoEvents, []);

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

  const levels = [...health.values()];
  const abnormal = levels.filter(isAbnormal).length;
  const dark = levels.filter((h) => h.level === 'unknown').length;
  const maxLag = Math.max(0, ...Object.values(snap.lag).map((l) => l.seconds));
  // One message per origin, when what makes it abnormal is critical: a critical Grafana alert or a k8s failure.
  // A rule decides, never a model. Warnings stay on the map.
  const notify = roots.filter((o) => health.get(o.id)!.level === 'crit' && !dismissed.has(o.id));
  const alert = notify[0];
  const dismiss = (id: string) => setDismissed((d) => new Set(d).add(id));

  return (
    <main className="app">
      <Scene
        topo={topo}
        incident={mode === 'incident'}
        health={health}
        roots={rootIds}
        changes={changes}
        selected={selected}
        hovered={hovered}
        hidden={hidden}
        view={view}
        insets={[268, selected ? 340 : 12]}
        onSelect={setSelected}
        onHover={setHovered}
      />
      <TopBar mode={mode} abnormal={abnormal} dark={dark} maxLag={maxLag} onMode={setMode} onView={(preset) => setView((v) => ({ preset, nonce: v.nonce + 1 }))} onSearch={() => setSearching(true)} />
      <LeftPanel
        topo={topo}
        mode={mode}
        health={health}
        roots={roots}
        hidden={hidden}
        selected={selected}
        onSelect={setSelected}
        onLayer={(l) => setHidden((h) => { const next = new Set(h); next.delete(l) || next.add(l); return next; })}
      />
      <AnimatePresence>
        {selected && <Inspector topo={topo} id={selected} health={health} snap={snap} onSelect={setSelected} onClose={() => setSelected(null)} />}
      </AnimatePresence>
      <AnimatePresence>
        {alert && (
          <motion.div key={alert.id} role="alert" className="glass toast" initial={{ y: 24, opacity: 0, x: '-50%' }} animate={{ y: 0, opacity: 1, x: '-50%' }} exit={{ y: 24, opacity: 0, x: '-50%' }}>
            <span className="pulse pulse-crit" />
            <span>
              <b>{nameOf(topo, alert.id)}</b> {health.get(alert.id)!.cause}, {alert.affected} affected
              {notify.length > 1 && <small className="toast-more">+{notify.length - 1} more</small>}
            </span>
            <button className="btn" onClick={() => { setMode('incident'); setSelected(alert.id); dismiss(alert.id); }}>Show</button>
            <button className="close" aria-label="Dismiss" onClick={() => dismiss(alert.id)}>×</button>
          </motion.div>
        )}
      </AnimatePresence>
      <Timeline history={trend} events={events} t={t} playing={playing} onTime={(v) => { setT(v); setPlaying(false); }} onPlay={() => { if (t >= DURATION) setT(0); setPlaying((p) => !p); }} />
      {searching && <Search topo={topo} health={health} onClose={() => setSearching(false)} onPick={(id) => { setSelected(id); setSearching(false); }} />}
    </main>
  );
}
