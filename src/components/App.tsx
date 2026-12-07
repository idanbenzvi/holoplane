import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { DURATION, demoEvents, demoSnapshot } from '../lib/demo.ts';
import { assess, isAbnormal, origins, type Level } from '../lib/health.ts';
import { nameOf, nodeById, parseTopology, type Topology } from '../lib/topology.ts';
import { groupNames, groupOf, project, type GroupBy, type View } from '../lib/view.ts';
import Radar from './reactbits/Radar.tsx';
import type { Shot } from './scene/Rig.tsx';
import { Scene } from './scene/Scene.tsx';
import { Inspector } from './ui/Inspector.tsx';
import { LeftPanel } from './ui/LeftPanel.tsx';
import { Search } from './ui/Search.tsx';
import { Timeline } from './ui/Timeline.tsx';
import { TopBar, type Mode } from './ui/TopBar.tsx';

const SOURCE = `${import.meta.env.BASE_URL}demo/topology.json`;
const STILL = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Loads and validates the topology file, then shows the console. The radar stays up until the map is ready. */
export default function App() {
  const [topo, setTopo] = useState<Topology | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);
  useEffect(() => {
    fetch(SOURCE)
      .then((r) => {
        if (!r.ok) throw new Error(`${SOURCE}: ${r.status} ${r.statusText}`);
        return r.json();
      })
      .then((json) => setTopo(parseTopology(json)))
      .catch((e: Error) => setFailure(e.message));
  }, []);
  useEffect(() => {
    if (!topo) return;
    const id = setTimeout(() => setBooting(false), STILL ? 0 : 700);
    return () => clearTimeout(id);
  }, [topo]);

  return (
    <main className="app">
      {topo && <Console topo={topo} />}
      <AnimatePresence>
        {booting && !failure && (
          <motion.div key="boot" className={`boot ${topo ? 'boot-done' : ''}`} exit={{ opacity: 0 }} transition={{ duration: STILL ? 0 : 0.7 }}>
            <Radar color="#9fb3c8" backgroundColor="#07090d" targets={0} ringCount={6} spokeCount={12} mouseInteraction={false} intro={false} speed={1.6} />
            <p role="status">{topo ? `${topo.nodes.length} nodes in ${topo.environment}` : 'Loading topology'}</p>
          </motion.div>
        )}
      </AnimatePresence>
      {failure && (
        <div className="plate notice notice-error" role="alert">
          <h2>The topology file was not loaded</h2>
          <p className="quiet">Fix these problems in the file, or run discovery again, then reload.</p>
          <pre>{failure}</pre>
        </div>
      )}
    </main>
  );
}

const TEAM_PARAM: Record<GroupBy, string> = { domain: 'domain', owner: 'team' };

/** Everything the address keeps, so a link opens the same view. */
function readHash(topo: Topology) {
  const p = new URLSearchParams(location.hash.slice(1));
  const by: GroupBy = p.get('by') === TEAM_PARAM.owner ? 'owner' : 'domain';
  const names = new Set(groupNames(topo, by));
  return {
    mode: (p.get('mode') === 'incident' ? 'incident' : 'structure') as Mode,
    t: Math.min(DURATION, Math.max(0, Number(p.get('t') ?? 18) || 0)),
    selected: topo.nodes.find((n) => n.id === p.get('sel'))?.id ?? null,
    view: {
      by,
      folded: { domain: [], owner: [], [by]: (p.get('fold') ?? '').split(',').filter((g) => names.has(g)) },
      incidentOnly: p.get('only') === 'incident',
    } as View,
  };
}

function Console({ topo }: { topo: Topology }) {
  const initial = useMemo(() => readHash(topo), [topo]);
  const [mode, setMode] = useState<Mode>(initial.mode);
  const [t, setT] = useState(initial.t);
  const [selected, setSelected] = useState<string | null>(initial.selected);
  const [view, setView] = useState<View>(initial.view);
  const [hovered, setHovered] = useState<string | null>(null);
  const [hidden, setHidden] = useState(new Set<number>());
  const [shot, setShot] = useState<Shot>({ preset: 'iso', nonce: 0 });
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

  // Selecting an origin narrows the incident view to its incident; anything else shows every incident.
  const chosen = selected && rootIds.has(selected) ? [selected] : [...rootIds];
  const projection = useMemo(
    () => project(topo, view, health, [...rootIds], chosen, selected),
    [topo, view, health, rootIds, selected],
  );
  const folded = useMemo(() => new Set(view.folded[view.by]), [view]);

  // a selection is always visible: selecting inside a folded group unfolds it
  const select = useCallback(
    (id: string | null) => {
      setSelected(id);
      if (!id) return;
      setView((v) => {
        const g = groupOf(nodeById(topo, id), v.by);
        return v.folded[v.by].includes(g) ? { ...v, folded: { ...v.folded, [v.by]: v.folded[v.by].filter((x) => x !== g) } } : v;
      });
    },
    [topo],
  );
  const fold = (g: string) => {
    const folding = !folded.has(g);
    setView((v) => ({ ...v, folded: { ...v.folded, [v.by]: folding ? [...v.folded[v.by], g] : v.folded[v.by].filter((x) => x !== g) } }));
    if (folding && selected && groupOf(nodeById(topo, selected), view.by) === g) setSelected(null);
  };
  const foldAll = (all: boolean) => {
    setView((v) => ({ ...v, folded: { ...v.folded, [v.by]: all ? groupNames(topo, v.by) : [] } }));
    if (all) setSelected(null);
  };
  const regroup = (by: GroupBy) => setView((v) => ({ ...v, by }));
  const incidentOnly = (on: boolean) => setView((v) => ({ ...v, incidentOnly: on }));

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setT((v) => Math.min(DURATION, v + 0.15)), 100);
    return () => clearInterval(id);
  }, [playing]);
  useEffect(() => { if (t >= DURATION) setPlaying(false); }, [t]);

  useEffect(() => {
    const p = new URLSearchParams({ mode, t: t.toFixed(0) });
    if (selected) p.set('sel', selected);
    if (view.by !== 'domain') p.set('by', TEAM_PARAM[view.by]);
    if (view.folded[view.by].length) p.set('fold', view.folded[view.by].join(','));
    if (view.incidentOnly) p.set('only', 'incident');
    history.replaceState(null, '', `#${p}`);
  }, [mode, Math.floor(t), selected, view]);

  // an edited or pasted address in an open tab
  useEffect(() => {
    const apply = () => {
      const h = readHash(topo);
      setMode(h.mode);
      setT(h.t);
      setSelected(h.selected);
      setView(h.view);
    };
    window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
  }, [topo]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).matches('input[type=text], input:not([type])')) return;
      if (e.key === 'm') setMode((m) => (m === 'structure' ? 'incident' : 'structure'));
      if (e.key === 'g') setView((v) => ({ ...v, by: v.by === 'domain' ? 'owner' : 'domain' }));
      if (e.key === 'i') setView((v) => ({ ...v, incidentOnly: !v.incidentOnly }));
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
  // the lag figure takes its colour from the Grafana lag rule, never from a threshold of ours
  const lagAlerts = levels.flatMap((h) => h.state?.alerts.filter((a) => a.symptom === 'lag') ?? []);
  const lagLevel: Level = lagAlerts.some((a) => a.severity === 'critical') ? 'crit' : lagAlerts.length ? 'warn' : 'ok';
  // One message per origin, when what makes it abnormal is critical: a critical Grafana alert or a k8s failure.
  // A rule decides, never a model. Warnings stay on the map.
  const notify = roots.filter((o) => health.get(o.id)!.level === 'crit' && !dismissed.has(o.id));
  const alert = notify[0];
  const dismiss = (id: string) => setDismissed((d) => new Set(d).add(id));

  return (
    <>
      <Scene
        topo={topo}
        incident={mode === 'incident'}
        health={health}
        by={view.by}
        folded={folded}
        view={projection}
        roots={rootIds}
        changes={changes}
        selected={selected}
        hovered={hovered}
        hidden={hidden}
        shot={shot}
        insets={[280, selected ? 352 : 12]}
        onSelect={select}
        onHover={setHovered}
        onFold={fold}
      />
      <TopBar
        mode={mode}
        abnormal={abnormal}
        dark={dark}
        maxLag={maxLag}
        lagLevel={lagLevel}
        outside={projection.outside.length}
        onShowAll={() => setSelected(null)}
        onMode={setMode}
        onShot={(preset) => setShot((s) => ({ preset, nonce: s.nonce + 1 }))}
        onSearch={() => setSearching(true)}
      />
      <LeftPanel
        topo={topo}
        mode={mode}
        health={health}
        roots={roots}
        view={view}
        folded={folded.size}
        groups={groupNames(topo, view.by).length}
        hidden={hidden}
        selected={selected}
        onSelect={select}
        onRegroup={regroup}
        onFoldAll={foldAll}
        onIncidentOnly={incidentOnly}
        onLayer={(l) => setHidden((h) => { const next = new Set(h); next.delete(l) || next.add(l); return next; })}
      />
      <AnimatePresence>
        {selected && <Inspector key="inspector" topo={topo} id={selected} health={health} snap={snap} onSelect={select} onClose={() => setSelected(null)} />}
      </AnimatePresence>
      <AnimatePresence>
        {alert && (
          <motion.div key={alert.id} role="alert" className="plate toast" initial={{ y: 24, opacity: 0, x: '-50%' }} animate={{ y: 0, opacity: 1, x: '-50%' }} exit={{ y: 24, opacity: 0, x: '-50%' }}>
            <span className="hazard" aria-hidden="true" />
            <span>
              <b>{nameOf(topo, alert.id)}</b> {health.get(alert.id)!.cause}, {alert.affected} affected
              {notify.length > 1 && <small className="toast-more">and {notify.length - 1} more</small>}
            </span>
            <button className="btn" onClick={() => { setMode('incident'); select(alert.id); dismiss(alert.id); }}>Show</button>
            <button className="close" aria-label="Dismiss" onClick={() => dismiss(alert.id)}>×</button>
          </motion.div>
        )}
      </AnimatePresence>
      <Timeline history={trend} events={events} t={t} playing={playing} onTime={(v) => { setT(v); setPlaying(false); }} onPlay={() => { if (t >= DURATION) setT(0); setPlaying((p) => !p); }} />
      {searching && <Search topo={topo} health={health} onClose={() => setSearching(false)} onPick={(id) => { select(id); setSearching(false); }} />}
    </>
  );
}
