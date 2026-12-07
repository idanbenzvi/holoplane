import { motion } from 'motion/react';
import { DURATION } from '../../lib/demo.ts';
import { COLOR, SIGNAL, SYMPTOM, clockText, distance, isAbnormal, type HealthMap, type Signal, type Snapshot } from '../../lib/health.ts';
import { isAsync, nameOf, nodeById, reach, type Topology } from '../../lib/topology.ts';
import SpotlightCard from '../reactbits/SpotlightCard.tsx';

function Metric({ signal }: { signal: Signal }) {
  const { label, format } = SIGNAL[signal.key];
  const far = distance(signal) > 0.2;
  return (
    <SpotlightCard className={`metric ${far ? 'metric-far' : ''}`} spotlightColor="#3fd8ee" spotlightSize={140}>
      <small>{label}</small>
      <b>{format(signal.value)}</b>
      <small>mean {format(signal.mean)}</small>
    </SpotlightCard>
  );
}

interface Props {
  topo: Topology;
  id: string;
  health: HealthMap;
  snap: Snapshot;
  onSelect: (id: string) => void;
  onClose: () => void;
}

export function Inspector({ topo, id, health, snap, onSelect, onClose }: Props) {
  const node = nodeById(topo, id);
  const h = health.get(id)!;
  const bad = (x: string) => isAbnormal(health.get(x));
  const changes = snap.events.filter((e) => e.node === id);
  const direct = topo.links.filter((l) => l.from === id || l.to === id);
  // walk only through abnormal nodes: trouble that is not connected by trouble is not on this path
  const chain = [
    ...[...reach(topo, id, 'causes', bad)].map((x) => ({ x, tag: '↓' })),
    { x: id, tag: '●' },
    ...[...reach(topo, id, 'effects', bad)].map((x) => ({ x, tag: '↑' })),
  ]
    .filter((c) => bad(c.x))
    .sort((a, b) => (health.get(a.x)!.since ?? 0) - (health.get(b.x)!.since ?? 0));
  const status = h.level === 'unknown' ? 'no data' : h.symptom ? SYMPTOM[h.symptom] : h.deviation > 0.2 ? 'drifting' : 'normal';
  const pods = h.state?.pods;

  return (
    <motion.aside className="glass right" initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40, opacity: 0 }}>
      <button className="close" onClick={onClose} aria-label="Close">×</button>
      <h2>{node.domain} · {node.external ? 'external ' : ''}{node.workload ?? node.kind}</h2>
      <h1>{node.name}</h1>
      <small className="node-id">{id}</small>
      {(node.owner || node.tech) && <small>{[node.owner, node.tech?.join(', ')].filter(Boolean).join(' · ')}</small>}
      <div className="chips">
        <span className="chip" style={{ color: COLOR[h.level] }}>{status}</span>
        {changes.map((e) => <span key={e.at} className="chip chip-warn">◆ {e.text} {clockText(e.at)}</span>)}
      </div>

      {h.level === 'unknown' && <p className="quiet">No data from Grafana or k8s. Shown as unknown, not as healthy.</p>}
      {h.level === 'ok' && h.deviation > 0.2 && (
        <p className="quiet">Drifting from its Grafana mean, but no alert rule is firing. If this matters, it needs a rule.</p>
      )}

      {h.state && h.state.signals.length > 0 && (
        <>
          <h2>Signals against their Grafana mean</h2>
          <div className="metrics">{h.state.signals.map((g) => <Metric key={g.key} signal={g} />)}</div>
        </>
      )}
      {pods && (
        <p className={`pods ${pods.crashLoop || pods.ready < pods.desired ? 'warn' : ''}`}>
          pods {pods.ready}/{pods.desired} ready · {pods.restarts} restarts{pods.crashLoop ? ' · CrashLoopBackOff' : ''}
        </p>
      )}
      {h.state && h.state.alerts.length > 0 && (
        <>
          <h2>Grafana alerts firing</h2>
          {h.state.alerts.map((a) => (
            <p key={a.rule} className="alert-line">
              <b style={{ color: COLOR[a.severity === 'critical' ? 'crit' : 'warn'] }}>{a.severity}</b> {a.rule}
              <small>since {clockText(a.since)}</small>
            </p>
          ))}
        </>
      )}

      <h2>Connected trouble, by start time</h2>
      {chain.length === 0 && <p className="quiet">Nothing abnormal on this path.</p>}
      {chain.map(({ x, tag }) => {
        const hx = health.get(x)!;
        return (
          <button key={x} className="chain" onClick={() => onSelect(x)}>
            <span style={{ color: COLOR[hx.level] }}>{tag} {nameOf(topo, x)}</span>
            <span className="bar">
              <i style={{ left: `${((hx.since ?? 0) / DURATION) * 100}%`, right: `${100 - (snap.at / DURATION) * 100}%`, background: COLOR[hx.level] }} />
              <u style={{ left: `${(snap.at / DURATION) * 100}%` }} />
            </span>
          </button>
        );
      })}

      {chain.length > 0 && <p className="quiet key">↓ possible cause · ↑ affected</p>}

      <h2>Direct links</h2>
      {direct.map((l) => {
        const other = l.from === id ? l.to : l.from;
        const lag = l.group ? snap.lag[l.group] : undefined;
        return (
          <button key={`${l.from}>${l.to}`} className="link" onClick={() => onSelect(other)}>
            <span>{l.from === id ? '→' : '←'} {nameOf(topo, other)}</span>
            <small>
              {l.kind}{l.protocol ? ` · ${l.protocol}` : ''}{l.group ? ` · group ${l.group}` : ''}{isAsync(l) ? ' · async' : ''}
              {lag && <em className={distance({ key: 'lag', value: lag.seconds, mean: lag.mean, worse: 'higher' }) > 0.2 ? 'warn' : ''}> · {Math.round(lag.seconds)}s behind, mean {lag.mean}s</em>}
              {!l.evidence.includes('runtime') && <em className="warn"> · not seen running ({l.evidence.join(', ')})</em>}
            </small>
          </button>
        );
      })}
    </motion.aside>
  );
}
