import { motion } from 'motion/react';
import { DURATION, FAULTS, clockText } from '../../lib/demo.ts';
import { COLOR, deployedBy, isBad, lagSeconds, level, severity } from '../../lib/health.ts';
import { isAsync, nameOf, nodeById, reach, type Topology } from '../../lib/topology.ts';
import SpotlightCard from '../reactbits/SpotlightCard.tsx';

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <SpotlightCard className="metric" spotlightColor="#3fd8ee" spotlightSize={140}>
      <small>{label}</small>
      <b>{value}</b>
    </SpotlightCard>
  );
}

export function Inspector({ topo, id, t, onSelect, onClose }: { topo: Topology; id: string; t: number; onSelect: (id: string) => void; onClose: () => void }) {
  const node = nodeById(topo, id);
  const s = severity(id, t);
  const fault = FAULTS[id];
  const seed = [...id].reduce((a, c) => a + c.charCodeAt(0), 0);
  const direct = topo.links.filter((l) => l.from === id || l.to === id);
  const deploy = deployedBy(id, t);
  // walk only through abnormal nodes: trouble that is not connected by trouble is not on this path
  const bad = (x: string) => isBad(x, t);
  const chain = [
    ...[...reach(topo, id, 'causes', bad)].map((x) => ({ x, tag: '↓' })),
    { x: id, tag: '●' },
    ...[...reach(topo, id, 'effects', bad)].map((x) => ({ x, tag: '↑' })),
  ]
    .filter((c, i, all) => all.findIndex((o) => o.x === c.x) === i && (isBad(c.x, t) || c.x === id))
    .sort((a, b) => (FAULTS[a.x]?.onset ?? 99) - (FAULTS[b.x]?.onset ?? 99));

  return (
    <motion.aside className="glass right" initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40, opacity: 0 }}>
      <button className="close" onClick={onClose} aria-label="Close">×</button>
      <h2>{node.domain} · {node.external ? 'external ' : ''}{node.workload ?? node.kind}</h2>
      <h1>{node.name}</h1>
      <small className="node-id">{id}</small>
      {(node.owner || node.tech) && <small>{[node.owner, node.tech?.join(', ')].filter(Boolean).join(' · ')}</small>}
      <span className="chip" style={{ color: COLOR[level(id, t)] }}>{isBad(id, t) ? fault.symptom : 'normal'}</span>
      {deploy && <span className="chip chip-warn">◆ {deploy.text} {clockText(deploy.at)}</span>}

      {node.kind !== 'topic' && (
        <div className="metrics">
          <Metric label="req/s" value={String(Math.round((80 + (seed % 900)) * (1 - s * 0.4)))} />
          <Metric label="p99" value={`${Math.round(30 + (seed % 70) + s * 1900)}ms`} />
          <Metric label="errors" value={`${(0.1 + (fault?.symptom === 'errors' ? s * 14 : s * 2)).toFixed(1)}%`} />
        </div>
      )}

      <h2>Connected trouble, by start time</h2>
      {!chain.some((c) => isBad(c.x, t)) && <p className="quiet">Nothing abnormal on this path.</p>}
      {chain.filter((c) => isBad(c.x, t)).map(({ x, tag }) => (
        <button key={x} className="chain" onClick={() => onSelect(x)}>
          <span style={{ color: COLOR[level(x, t)] }}>{tag} {nameOf(topo, x)}</span>
          <span className="bar">
            <i style={{ left: `${(FAULTS[x].onset / DURATION) * 100}%`, right: `${100 - (t / DURATION) * 100}%`, background: COLOR[level(x, t)] }} />
            <u style={{ left: `${(t / DURATION) * 100}%` }} />
          </span>
        </button>
      ))}

      <h2>Direct links</h2>
      {direct.map((l) => {
        const other = l.from === id ? l.to : l.from;
        return (
          <button key={`${l.from}>${l.to}`} className="link" onClick={() => onSelect(other)}>
            <span>{l.from === id ? '→' : '←'} {nameOf(topo, other)}</span>
            <small>
              {l.kind}{l.protocol ? ` · ${l.protocol}` : ''}{l.group ? ` · group ${l.group}` : ''}{isAsync(l) ? ' · async' : ''}
              {l.kind === 'consume' && <em className={lagSeconds(l, t) > 60 ? 'warn' : ''}> · {lagSeconds(l, t)}s behind</em>}
              {!l.evidence.includes('runtime') && <em className="warn"> · code only, not seen running</em>}
            </small>
          </button>
        );
      })}
    </motion.aside>
  );
}
