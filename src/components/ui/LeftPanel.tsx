import { AnimatePresence, motion } from 'motion/react';
import { COLOR, ICON, SYMPTOM, clockText, isAbnormal, type HealthMap } from '../../lib/health.ts';
import { LAYERS, nameOf, type Topology } from '../../lib/topology.ts';
import type { Mode } from './TopBar.tsx';

interface Props {
  topo: Topology;
  mode: Mode;
  health: HealthMap;
  roots: { id: string; affected: number; uncertain: boolean }[];
  hidden: Set<number>;
  selected: string | null;
  onLayer: (l: number) => void;
  onSelect: (id: string) => void;
}

export function LeftPanel({ topo, mode, health, roots, hidden, selected, onLayer, onSelect }: Props) {
  const rootIds = new Set(roots.map((r) => r.id));
  const effects = topo.nodes
    .filter((n) => isAbnormal(health.get(n.id)) && !rootIds.has(n.id))
    .sort((a, b) => (health.get(a.id)!.since ?? 0) - (health.get(b.id)!.since ?? 0));
  const dark = topo.nodes.filter((n) => health.get(n.id)?.level === 'unknown');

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
    <aside className="glass left">
      {mode === 'structure' ? (
        <>
          <h2>Layers</h2>
          {[3, 2, 1, 0].map((l) => (
            <button key={l} className={`row ${hidden.has(l) ? 'row-muted' : ''}`} aria-pressed={!hidden.has(l)} onClick={() => onLayer(l)}>
              <span className={`glyph glyph-${LAYERS[l].kind}`} />
              <span>{LAYERS[l].name}<small>{LAYERS[l].hint}</small></span>
            </button>
          ))}
          <h2>Links</h2>
          <p className="legend"><i className="solid" /> synchronous call</p>
          <p className="legend"><i className="dashed" /> through Kafka</p>
          <h2>State</h2>
          {(['ok', 'warn', 'crit', 'unknown'] as const).map((lv) => (
            <p key={lv} className="legend">
              <b className="dot" style={{ background: COLOR[lv] }} />
              {{ ok: 'no alert firing', warn: 'warning alert', crit: 'critical alert or k8s failure', unknown: 'no data' }[lv]}
            </p>
          ))}
        </>
      ) : (
        <>
          <h2>Possible origins</h2>
          {!roots.length && <p className="quiet">No alert firing.</p>}
          <AnimatePresence>
            {roots.map((r) => row(r.id, ` · ${r.affected} affected${r.uncertain ? ' · data missing upstream' : ''}`))}
          </AnimatePresence>
          {effects.length > 0 && <h2>Effects</h2>}
          <AnimatePresence>{effects.map((n) => row(n.id, ''))}</AnimatePresence>
          {dark.length > 0 && (
            <>
              <h2>No data</h2>
              {dark.map((n) => row(n.id, ''))}
            </>
          )}
        </>
      )}
    </aside>
  );
}
