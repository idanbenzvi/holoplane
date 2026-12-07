import { AnimatePresence, motion } from 'motion/react';
import { FAULTS, clockText } from '../../lib/demo.ts';
import { COLOR, ICON, isBad, level, origins } from '../../lib/health.ts';
import { LAYERS, nameOf, type Topology } from '../../lib/topology.ts';
import type { Mode } from './TopBar.tsx';

interface Props {
  topo: Topology;
  mode: Mode;
  t: number;
  hidden: Set<number>;
  selected: string | null;
  onLayer: (l: number) => void;
  onSelect: (id: string) => void;
}

export function LeftPanel({ topo, mode, t, hidden, selected, onLayer, onSelect }: Props) {
  const roots = origins(topo, t);
  const rootIds = new Set(roots.map((r) => r.id));
  const effects = topo.nodes.filter((n) => isBad(n.id, t) && !rootIds.has(n.id)).sort((a, b) => FAULTS[a.id].onset - FAULTS[b.id].onset);

  const row = (id: string, note: string) => (
    <motion.button
      layout
      key={id}
      className={`row ${selected === id ? 'row-on' : ''}`}
      style={{ '--tone': COLOR[level(id, t)] } as React.CSSProperties}
      initial={{ opacity: 0, x: -16 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -16 }}
      onClick={() => onSelect(id)}
    >
      <span className="row-icon">{ICON[FAULTS[id].symptom]}</span>
      <span>
        {nameOf(topo, id)}
        <small>{FAULTS[id].symptom} since {clockText(FAULTS[id].onset)}{note}</small>
      </span>
    </motion.button>
  );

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
        </>
      ) : (
        <>
          <h2>Possible origins</h2>
          {!roots.length && <p className="quiet">Nothing abnormal at this time.</p>}
          <AnimatePresence>{roots.map((r) => row(r.id, ` · ${r.affected} affected`))}</AnimatePresence>
          {effects.length > 0 && <h2>Effects</h2>}
          <AnimatePresence>{effects.map((n) => row(n.id, ''))}</AnimatePresence>
        </>
      )}
    </aside>
  );
}
