import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { DURATION, demoEvents, demoPages, demoSnapshot, demoWorkload, isoAt, minuteAt } from '../lib/demo.ts';
import { attribute, byPressing } from '../lib/pagerduty.ts';
import { DEFAULT_DASHBOARDS, grafanaUrl } from '../lib/sources.ts';
import { claimedNodes, standing, type TimelineEntry } from '../lib/findings.ts';
import { assess, clockText, isAbnormal, notifiable, origins, type Level } from '../lib/health.ts';
import { nameOf, nodeById, parseTopology, type Topology } from '../lib/topology.ts';
import { foldable, placeOf, project, type GroupBy, type View } from '../lib/view.ts';
import Radar from './reactbits/Radar.tsx';
import type { Shot } from './scene/Rig.tsx';
import { Scene } from './scene/Scene.tsx';
import { Ask } from './ui/Ask.tsx';
import { InvestigationPanel } from './ui/Findings.tsx';
import { Inspector } from './ui/Inspector.tsx';
import { LeftPanel } from './ui/LeftPanel.tsx';
import { PagesPanel } from './ui/Pages.tsx';
import { Search } from './ui/Search.tsx';
import type { Opener } from './ui/Source.tsx';
import { SettingsDialog } from './ui/Settings.tsx';
import { Timeline } from './ui/Timeline.tsx';
import { TopBar, type Mode } from './ui/TopBar.tsx';
import { useService } from './useService.ts';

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
  const names = new Set(foldable(topo, by));
  return {
    mode: (p.get('mode') === 'incident' ? 'incident' : 'structure') as Mode,
    /** a moment in the address is a replay; without one the view is live */
    replay: p.has('t') ? Math.min(DURATION, Math.max(0, Number(p.get('t')) || 0)) : null,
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
  const service = useService();
  const [mode, setMode] = useState<Mode>(initial.mode);
  // Live by default: the clock follows the service's. A moment picked on the timeline is a replay, marked as one.
  const clockNow = () => Math.min(DURATION, service.clock.current.minute + (performance.now() - service.clock.current.at) / 60000);
  const [now, setNow] = useState(clockNow);
  const [replay, setReplay] = useState<number | null>(initial.replay !== null && initial.replay < clockNow() ? initial.replay : null);
  const live = replay === null;
  const t = replay ?? now;
  const [selected, setSelected] = useState<string | null>(initial.selected);
  const [view, setView] = useState<View>(initial.view);
  const [hovered, setHovered] = useState<string | null>(null);
  const [hidden, setHidden] = useState(new Set<number>());
  const [shot, setShot] = useState<Shot>({ preset: 'iso', nonce: 0 });
  const [playing, setPlaying] = useState(false);
  const [searching, setSearching] = useState(false);
  const [dismissed, setDismissed] = useState(new Set<string>());
  const [shownId, setShownId] = useState<string | null>(null);
  const [findingsShown, setFindingsShown] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pagesOpen, setPagesOpen] = useState(false);
  const [pickedPage, setPickedPage] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setNow(clockNow()), 1000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), 7000);
    return () => clearTimeout(id);
  }, [notice]);

  // the investigation shown: the one picked, else the newest; hiding findings hides it everywhere
  const investigation = service.investigations.find((i) => i.id === shownId) ?? service.investigations[0] ?? null;
  const findings = findingsShown ? investigation : null;
  const claims = useMemo(() => standing(findings), [findings]);
  const running = service.investigations.find((i) => i.status === 'running') ?? null;
  const checking = findings?.status === 'running' ? (findings.steps.at(-1)?.node ?? null) : null;

  // The demo stands in for the service: one snapshot of Grafana and k8s per moment. Live, the map shows the last read
  // of Grafana, taken every `every` seconds; a replay shows the moment picked.
  const every = service.settings?.sources.grafana.refreshSeconds ?? 30;
  const sampled = live ? Math.floor((now * 60) / every + 1e-6) * (every / 60) : t;
  const sample = useMemo(() => ({ live, at: sampled, every }), [live, sampled, every]);
  const snap = useMemo(() => demoSnapshot(topo, sampled), [topo, sampled]);
  // a selected workload's pods, read on selection and with every Grafana read after
  const workload = useMemo(() => (selected ? demoWorkload(topo, selected, sampled) : null), [topo, selected, sampled]);
  // every number opens its Grafana dashboard around the moment shown, once the config file gives Grafana's address
  const grafana = service.settings?.sources.grafana;
  const open = useMemo<Opener>(() => (src) => ({
    href: grafanaUrl(grafana?.url ?? '', grafana?.dashboards ?? {}, src, isoAt(sampled)),
    dashboard: grafana?.dashboards?.[src.dashboard]?.title ?? DEFAULT_DASHBOARDS[src.dashboard].title,
  }), [grafana, sampled]);
  // who is being paged: PagerDuty read every `refreshSeconds`, each page tied to its node where its labels say which
  const pd = service.settings?.sources.pagerduty;
  const pdEvery = pd?.refreshSeconds ?? 60;
  const pagedAt = live ? Math.floor((now * 60) / pdEvery + 1e-6) * (pdEvery / 60) : t;
  const pages = useMemo(
    () => demoPages(topo, pagedAt).map((p) => attribute(topo, p, pd?.services ?? {})).sort(byPressing),
    [topo, pagedAt, pd],
  );
  const picked = pages.find((p) => p.id === pickedPage) ?? null;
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
  const keep = useMemo(() => [...(selected ? [selected] : []), ...claimedNodes(findings)], [selected, findings]);
  const projection = useMemo(
    () => project(topo, view, health, [...rootIds], chosen, keep),
    [topo, view, health, rootIds, keep],
  );
  const folded = useMemo(() => new Set(view.folded[view.by]), [view]);

  // a selection is always visible: selecting inside a folded group unfolds it
  const select = useCallback(
    (id: string | null) => {
      setSelected(id);
      if (!id) return;
      setView((v) => {
        const g = placeOf(nodeById(topo, id), v.by);
        return v.folded[v.by].includes(g) ? { ...v, folded: { ...v.folded, [v.by]: v.folded[v.by].filter((x) => x !== g) } } : v;
      });
    },
    [topo],
  );
  const fold = (g: string) => {
    const folding = !folded.has(g);
    setView((v) => ({ ...v, folded: { ...v.folded, [v.by]: folding ? [...v.folded[v.by], g] : v.folded[v.by].filter((x) => x !== g) } }));
    if (folding && selected && placeOf(nodeById(topo, selected), view.by) === g) setSelected(null);
  };
  const foldAll = (all: boolean) => {
    setView((v) => ({ ...v, folded: { ...v.folded, [v.by]: all ? foldable(topo, v.by) : [] } }));
    if (all) setSelected(null);
  };
  const regroup = (by: GroupBy) => setView((v) => ({ ...v, by }));
  const incidentOnly = (on: boolean) => setView((v) => ({ ...v, incidentOnly: on }));

  // playing replays towards now, and joins live when it gets there
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setReplay((v) => (v === null || v + 0.15 >= clockNow() ? null : v + 0.15)), 100);
    return () => clearInterval(id);
  }, [playing]);
  useEffect(() => { if (live) setPlaying(false); }, [live]);
  const goLive = () => { setReplay(null); setPlaying(false); };

  /** start an investigation about the moment shown: a question, the nodes or the page it is about */
  const investigate = (ask: { question?: string; nodes?: string[]; page?: string } = {}) =>
    service
      .investigate(t, ask)
      .then((inv) => { setShownId(inv.id); setFindingsShown(true); setSelected(null); return true; })
      .catch((e: Error) => { setNotice(`The investigation did not start. ${e.message}`); return false; });
  const runner = service.settings?.runners[service.settings.investigations.runner];
  const agent = runner?.label ?? (runner?.kind === 'claude' ? 'Claude Code' : (service.settings?.investigations.runner ?? 'The agent'));
  const offline = service.status === 'down' ? 'Needs the Holoplane service, which is not running.' : service.status === 'connecting' ? 'Connecting to the Holoplane service.' : undefined;
  const act = (p: Promise<unknown>) => p.catch((e: Error) => setNotice(e.message));

  useEffect(() => {
    const p = new URLSearchParams({ mode });
    if (replay !== null) p.set('t', replay.toFixed(1));
    if (selected) p.set('sel', selected);
    if (view.by !== 'domain') p.set('by', TEAM_PARAM[view.by]);
    if (view.folded[view.by].length) p.set('fold', view.folded[view.by].join(','));
    if (view.incidentOnly) p.set('only', 'incident');
    history.replaceState(null, '', `#${p}`);
  }, [mode, replay === null ? null : Math.round(replay * 10), selected, view]);

  // an edited or pasted address in an open tab
  useEffect(() => {
    const apply = () => {
      const h = readHash(topo);
      setMode(h.mode);
      setReplay(h.replay !== null && h.replay < clockNow() ? h.replay : null);
      setSelected(h.selected);
      setView(h.view);
    };
    window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
  }, [topo]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).matches('input[type=text], input:not([type]), textarea')) return;
      if (e.key === 'a') { e.preventDefault(); setAsking(true); }
      if (e.key === 'p') setPagesOpen((o) => !o);
      if (e.key === 'm') setMode((m) => (m === 'structure' ? 'incident' : 'structure'));
      if (e.key === 'g') setView((v) => ({ ...v, by: v.by === 'domain' ? 'owner' : 'domain' }));
      if (e.key === 'i') setView((v) => ({ ...v, incidentOnly: !v.incidentOnly }));
      if (e.key === 'l') { setReplay(null); setPlaying(false); }
      if (e.key === '/') { e.preventDefault(); setSearching(true); }
      if (e.key === 'Escape') { setSearching(false); setAsking(false); setPagesOpen(false); setSelected(null); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  const insets: [number, number] = [280, selected || findings ? 352 : 12];
  const levels = [...health.values()];
  const abnormal = levels.filter(isAbnormal).length;
  const dark = levels.filter((h) => h.level === 'unknown').length;
  const maxLag = Math.max(0, ...Object.values(snap.lag).map((l) => l.seconds));
  // the lag figure takes its colour from the Grafana lag rule, never from a threshold of ours
  const lagAlerts = levels.flatMap((h) => h.state?.alerts.filter((a) => a.symptom === 'lag') ?? []);
  const lagLevel: Level = lagAlerts.some((a) => a.severity === 'critical') ? 'crit' : lagAlerts.length ? 'warn' : 'ok';
  // One message per origin, when what makes it abnormal is critical: a critical Grafana alert or a k8s failure.
  // A rule decides, never a model. Warnings stay on the map.
  const notify = notifiable(roots, health).filter((o) => !dismissed.has(o.id));
  const alert = notify[0];
  const top = roots[0];
  const suggestions = [
    picked && !picked.node && `Where does PagerDuty #${picked.number} come from?`,
    selected && `What does ${nameOf(topo, selected)} depend on, and is any of it alerting?`,
    top && top.id !== selected && `Why is ${nameOf(topo, top.id)} alerting?`,
    `What changed in the 30 minutes before ${clockText(t)}?`,
  ].filter((s): s is string => !!s).slice(0, 3);
  const dismiss = (id: string) => setDismissed((d) => new Set(d).add(id));

  return (
    <div className="console" style={{ '--timeline-h': findings ? '88px' : '70px' } as React.CSSProperties}>
      <Scene
        topo={topo}
        incident={mode === 'incident'}
        health={health}
        snap={snap}
        sample={sample}
        open={open}
        by={view.by}
        folded={folded}
        view={projection}
        roots={rootIds}
        changes={changes}
        selected={selected}
        hovered={hovered}
        hidden={hidden}
        claims={claims}
        checking={checking}
        shot={shot}
        insets={insets}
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
        clock={clockText(t)}
        service={service.status}
        investigating={!!running}
        investigations={service.investigations.length}
        findingsShown={findingsShown}
        onShowAll={() => setSelected(null)}
        onMode={setMode}
        onShot={(preset) => setShot((s) => ({ preset, nonce: s.nonce + 1 }))}
        onSearch={() => setSearching(true)}
        onInvestigate={() => investigate()}
        paging={pages}
        pagesOpen={pagesOpen}
        onPages={() => setPagesOpen((o) => !o)}
        onFindings={() => { setFindingsShown((s) => !s); if (!findingsShown) setSelected(null); }}
        onSettings={() => setSettingsOpen(true)}
      />
      <LeftPanel
        topo={topo}
        mode={mode}
        health={health}
        roots={roots}
        view={view}
        folded={folded.size}
        groups={foldable(topo, view.by).length}
        hidden={hidden}
        selected={selected}
        onSelect={select}
        onRegroup={regroup}
        onFoldAll={foldAll}
        onIncidentOnly={incidentOnly}
        onLayer={(l) => setHidden((h) => { const next = new Set(h); next.delete(l) || next.add(l); return next; })}
      />
      <AnimatePresence mode="wait">
        {selected ? (
          <Inspector
            key="inspector"
            topo={topo}
            id={selected}
            health={health}
            snap={snap}
            workload={workload}
            open={open}
            pages={pages.filter((p) => p.node === selected)}
            pagerduty={pd?.url ?? ''}
            finding={findings ? { agent: findings.agent, claim: findings.claims.find((c) => c.node === selected) ?? null } : null}
            onReview={(node, r) => findings && act(service.review(findings.id, node, r))}
            onSelect={select}
            onClose={() => setSelected(null)}
          />
        ) : (
          findings && (
            <InvestigationPanel
              key="findings"
              topo={topo}
              investigations={service.investigations}
              shown={findings}
              onShow={setShownId}
              onSelect={select}
              onReview={(node, r) => act(service.review(findings.id, node, r))}
              onStop={() => act(service.stop(findings.id))}
              onAnswer={(ask, answer) => act(service.answer(findings.id, ask, answer))}
              onClose={() => setFindingsShown(false)}
            />
          )
        )}
      </AnimatePresence>
      {replay !== null && (
        <>
          <div className="replay-frame" style={{ left: insets[0] + 4, right: insets[1] + 4 }} aria-hidden="true"><i /><i /><i /><i /></div>
          <div className="plate replay-tag" role="status" style={{ left: `calc(${insets[0]}px + (100% - ${insets[0] + insets[1]}px) / 2)` }}>
            <span>
              Replay of {clockText(replay)}, {Math.max(1, Math.round(now - replay))} min before now
              {findings && Math.abs(minuteAt(findings.request.at) - replay) >= 1 && <em className="replay-note">findings are about {clockText(minuteAt(findings.request.at))}</em>}
            </span>
            <button className="btn btn-small" onClick={goLive}>Back to live</button>
          </div>
        </>
      )}
      {notice && <p className="plate notice-line" role="alert">{notice}</p>}
      <AnimatePresence>
        {pagesOpen && (
          <PagesPanel
            key="pages"
            topo={topo}
            pages={pages}
            base={pd?.url ?? ''}
            read={{ live, at: pagedAt, every: pdEvery }}
            picked={pickedPage}
            canAsk={!offline && !running}
            why={offline ?? (running ? `${running.agent} is still investigating. One at a time.` : undefined)}
            onPick={(p) => { setPickedPage((id) => (id === p.id ? null : p.id)); if (p.node) select(p.node); }}
            onInvestigate={(p) => investigate({ page: p.id })}
            onSelect={select}
            onClose={() => setPagesOpen(false)}
          />
        )}
      </AnimatePresence>
      <Ask
        open={asking}
        onOpen={setAsking}
        running={running}
        why={offline}
        agent={agent}
        clock={clockText(t)}
        live={live}
        node={selected ? { id: selected, name: nameOf(topo, selected) } : null}
        page={picked}
        suggestions={suggestions}
        right={insets[1] + 16}
        onAsk={(question, nodes, page) => investigate({ question, nodes, page })}
        onShowRunning={() => { setShownId(running!.id); setFindingsShown(true); setSelected(null); setAsking(false); }}
      />
      {settingsOpen && service.settings && (
        <SettingsDialog
          settings={service.settings}
          configPath={service.configPath}
          problem={service.settingsProblem}
          onSave={service.saveSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      <AnimatePresence>
        {alert && (
          <motion.div key={alert.id} role="alert" className="plate toast" initial={{ y: 24, opacity: 0, x: '-50%' }} animate={{ y: 0, opacity: 1, x: '-50%' }} exit={{ y: 24, opacity: 0, x: '-50%' }}>
            <span className="hazard" aria-hidden="true" />
            <span>
              <b>{nameOf(topo, alert.id)}</b> {health.get(alert.id)!.cause}, {alert.affected} alerting downstream
              {notify.length > 1 && <small className="toast-more">and {notify.length - 1} more</small>}
            </span>
            <button className="btn" onClick={() => { setMode('incident'); select(alert.id); dismiss(alert.id); }}>Show</button>
            {service.status === 'up' && (
              <button className="btn btn-claim" disabled={!!running} onClick={() => { investigate({ nodes: [alert.id] }); dismiss(alert.id); }}>{running ? 'Investigating…' : 'Investigate'}</button>
            )}
            <button className="close" aria-label="Dismiss" onClick={() => dismiss(alert.id)}>×</button>
          </motion.div>
        )}
      </AnimatePresence>
      <Timeline
        history={trend}
        events={events}
        t={t}
        now={now}
        live={live}
        playing={playing}
        lane={findings ? { agent: findings.agent, from: minuteAt(findings.request.window.from), to: minuteAt(findings.request.window.to), entries: findings.timeline } : null}
        onTime={(v) => { setReplay(v); setPlaying(false); }}
        onLive={goLive}
        onPlay={() => { if (live) setReplay(0); setPlaying((p) => !p); }}
        onEntry={(e: TimelineEntry) => { const m = minuteAt(e.at); setReplay(m < now ? m : null); setPlaying(false); if (e.node) select(e.node); }}
      />
      {searching && <Search topo={topo} health={health} onClose={() => setSearching(false)} onPick={(id) => { select(id); setSearching(false); }} />}
    </div>
  );
}
