import { AnimatePresence, motion } from 'motion/react';
import { COLOR, ICON, SYMPTOM, clockText, isAbnormal, type HealthMap } from '../../lib/health.ts';
import { LAYERS, nameOf, transportName, transportOf, type Topology } from '../../lib/topology.ts';
import type { GroupBy, View } from '../../lib/view.ts';
import type { Mode } from './TopBar.tsx';

interface Props {
  topo: Topology;
  mode: Mode;
  health: HealthMap;
  roots: { id: string; affected: number; uncertain: boolean }[];
  view: View;
  /** groups folded by hand, and how many groups there are */
  folded: number;
  groups: number;
  hidden: Set<number>;
  selected: string | null;
  onLayer: (l: number) => void;
  onSelect: (id: string) => void;
  onRegroup: (by: GroupBy) => void;
  onFoldAll: (all: boolean) => void;
  onIncidentOnly: (on: boolean) => void;
}

export function LeftPanel({ topo, mode, health, roots, view, folded, groups, hidden, selected, onLayer, onSelect, onRegroup, onFoldAll, onIncidentOnly }: Props) {
  const rootIds = new Set(roots.map((r) => r.id));
  const effects = topo.nodes
    .filter((n) => isAbnormal(health.get(n.id)) && !rootIds.has(n.id))
    .sort((a, b) => (health.get(a.id)!.since ?? 0) - (health.get(b.id)!.since ?? 0));
  const dark = topo.nodes.filter((n) => health.get(n.id)?.level === 'unknown');
  const alone = view.incidentOnly && selected && rootIds.has(selected) ? selected : null;
  // the key names only what this map has: its queues, and who runs things for it
  const channels = new Set(topo.nodes.filter((n) => n.kind === 'topic').map(transportOf));
  const queues = [...channels].filter((c) => c !== 'kafka').map(transportName);
  const providers = [...new Set(topo.nodes.flatMap((n) => (n.managed ? [n.managed.split(' ')[0]] : [])))];

  const row = (id: string, note: string) => {
    const h = health.get(id)!;
    return (
      <motion.button
        layout
        key={id}
        className={`row ${selected === id ? 'row-on' : ''}`}
        style={{ '--tone': COLOR[h.level] } as React.CSSProperties}
        initial={{ opacity: 0, x: -16 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: -16 }}
        onClick={() => onSelect(id)}
      >
        <span className="row-icon">{h.symptom ? ICON[h.symptom] : ICON.unknown}</span>
        <span>
          {nameOf(topo, id)}
          <small>
            {h.symptom ? SYMPTOM[h.symptom] : 'no data'}
            {h.since !== null && ` since ${clockText(h.since)}`}
            {note}
          </small>
        </span>
      </motion.button>
    );
  };

  return (
    <aside className="plate left deploy" style={{ '--delay': '90ms' } as React.CSSProperties}>
      <div className="plate-scroll">
        <h2>View</h2>
        <div className="field">
          <span>Group by</span>
          <div className="seg seg-small" role="group" aria-label="Group by">
            {(['domain', 'owner'] as const).map((by) => (
              <button key={by} aria-pressed={view.by === by} onClick={() => onRegroup(by)}>
                {view.by === by && <motion.span layoutId="group-pill" className="seg-pill" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
                <span>{by === 'domain' ? 'Domain' : 'Team'}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span>Folded <em className="num">{folded}/{groups}</em></span>
          <div className="btn-pair">
            <button className="btn btn-small" disabled={folded === groups} onClick={() => onFoldAll(true)}>Fold all</button>
            <button className="btn btn-small" disabled={folded === 0} onClick={() => onFoldAll(false)}>Unfold all</button>
          </div>
        </div>
        <button className="field switch" role="switch" aria-checked={view.incidentOnly} onClick={() => onIncidentOnly(!view.incidentOnly)}>
          <span>
            Incident only
            <small>{!view.incidentOnly ? 'Show everything' : alone ? `Only ${nameOf(topo, alone)} and what alerts downstream of it` : roots.length ? `Every incident (${roots.length})` : 'No incident right now'}</small>
          </span>
          <i aria-hidden="true"><u /></i>
        </button>

        {mode === 'structure' ? (
          <>
            <h2>Layers</h2>
            {[3, 2, 1, 0].map((l) => (
              <button key={l} className={`row ${hidden.has(l) ? 'row-muted' : ''}`} aria-pressed={!hidden.has(l)} onClick={() => onLayer(l)}>
                <span className={`glyph glyph-${LAYERS[l].kind}`} />
                <span>{LAYERS[l].name}<small>{hidden.has(l) ? 'muted' : LAYERS[l].hint}</small></span>
              </button>
            ))}
            <h2>Key</h2>
            <p className="legend"><i className="solid" /> HTTP request, or a query to a store</p>
            {channels.has('kafka') && <p className="legend"><i className="dashed" /> through a Kafka topic</p>}
            {queues.length > 0 && <p className="legend"><i className="dotted" /> through a queue: {queues.join(', ')}</p>}
            {providers.length > 0 && <p className="legend"><i className="managed-key" /> run by {providers.join(', ')}, outside the cluster</p>}
            <p className="legend"><i className="block-key" /> folded group</p>
            {(['ok', 'warn', 'crit', 'unknown'] as const).map((lv) => (
              <p key={lv} className="legend">
                <b className="dot" style={{ background: COLOR[lv] }} />
                {{ ok: 'no alert firing', warn: 'warning alert', crit: 'critical alert or k8s failure', unknown: 'no data' }[lv]}
              </p>
            ))}
            <p className="quiet key-hint">Point at a link for its rate and lag.</p>
          </>
        ) : (
          <>
            <h2>Nothing alerting upstream <em className="num">{roots.length}</em></h2>
            {!roots.length && <p className="quiet">No alert firing.</p>}
            {view.incidentOnly && roots.length > 1 && <p className="quiet hint-line">Select one to show its incident alone.</p>}
            <AnimatePresence>
              {roots.map((r) => row(r.id, ` · ${r.affected} alerting downstream${r.uncertain ? ' · data missing upstream' : ''}`))}
            </AnimatePresence>
            {effects.length > 0 && <h2>Alerting downstream <em className="num">{effects.length}</em></h2>}
            <AnimatePresence>{effects.map((n) => row(n.id, ''))}</AnimatePresence>
            {dark.length > 0 && (
              <>
                <h2>No data <em className="num">{dark.length}</em></h2>
                {dark.map((n) => row(n.id, ''))}
              </>
            )}
          </>
        )}
        <p className="keys">
          <kbd>m</kbd> mode <kbd>g</kbd> group <kbd>i</kbd> incident <kbd>l</kbd> live <kbd>/</kbd> find <kbd>a</kbd> ask <kbd>p</kbd> paging <kbd>shift</kbd> drag to pan
        </p>
      </div>
    </aside>
  );
}
