import { motion } from 'motion/react';
import { DURATION } from '../../lib/demo.ts';
import { COLOR, SIGNAL, SYMPTOM, clockText, distance, isAbnormal, type Alert, type HealthMap, type Signal, type Snapshot } from '../../lib/health.ts';
import type { Claim, Review } from '../../lib/findings.ts';
import { isAsync, nameOf, nodeById, reach, type Topology } from '../../lib/topology.ts';
import { ClaimCard } from './Findings.tsx';
import DecryptedText from '../reactbits/DecryptedText.tsx';
import SpotlightCard from '../reactbits/SpotlightCard.tsx';

const SEGMENTS = 12; // four per doubling: the meter reads 2×, 4×, 8× at its thirds

/** Colour comes from an alert firing on this very signal, never from how far it is from its mean. */
const tone = (alerts: Alert[] | undefined, key: string) => {
  const hit = alerts?.filter((a) => a.symptom === key) ?? [];
  return hit.length ? COLOR[hit.some((a) => a.severity === 'critical') ? 'crit' : 'warn'] : null;
};

function Metric({ signal, color }: { signal: Signal; color: string | null }) {
  const { label, format } = SIGNAL[signal.key];
  const lit = Math.round(distance(signal) * SEGMENTS);
  return (
    <SpotlightCard className={`metric ${lit ? 'metric-far' : ''}`} spotlightColor="rgba(220, 230, 242, 0.18)" spotlightSize={140}>
      <small>{label}</small>
      <b style={color ? { color } : undefined}>{format(signal.value)}</b>
      <span className="meter" role="img" aria-label={`${(signal.worse === 'higher' ? signal.value / signal.mean : signal.mean / signal.value).toFixed(1)} times worse than the mean`}>
        {Array.from({ length: SEGMENTS }, (_, i) => <i key={i} className={i < lit ? 'on' : ''} style={i < lit && color ? { background: color } : undefined} />)}
      </span>
      <small>mean {format(signal.mean)}</small>
    </SpotlightCard>
  );
}

interface Props {
  topo: Topology;
  id: string;
  health: HealthMap;
  snap: Snapshot;
  /** the investigation shown, and its claim about this node if it made one */
  finding: { agent: string; claim: Claim | null } | null;
  onReview: (node: string, review: Review) => void;
  onSelect: (id: string) => void;
  onClose: () => void;
}

export function Inspector({ topo, id, health, snap, finding, onReview, onSelect, onClose }: Props) {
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
  const status = h.level === 'unknown' ? 'no data' : h.symptom ? SYMPTOM[h.symptom] : h.deviation > 0.2 ? 'drifting, no alert' : 'normal';
  const pods = h.state?.pods;

  return (
    <motion.aside className="plate right deploy" exit={{ x: 24, opacity: 0 }} transition={{ duration: 0.2 }}>
      <div className="plate-scroll">
        <button className="close" onClick={onClose} aria-label="Close">×</button>
        <p className="kicker">{node.domain} · {node.external ? 'external ' : ''}{node.workload ?? node.kind}{node.owner ? ` · ${node.owner}` : ''}</p>
        {/* the name decodes as the inspector locks on; the real name is there for screen readers from the start */}
        <h1>
          <DecryptedText
            key={id}
            text={node.name}
            animateOn="view"
            sequential
            speed={26}
            characters="abcdefghijklmnopqrstuvwxyz0123456789-./"
            encryptedClassName="decrypt-hidden"
          />
        </h1>
        <small className="node-id">{id}</small>
        {node.tech && <small>{node.tech.join(', ')}</small>}
        <div className="chips">
          <span className={`chip ${h.level === 'crit' ? 'chip-crit' : ''}`} style={{ color: COLOR[h.level] }}>{status}</span>
          {changes.map((e) => <span key={e.at} className="chip chip-change">◆ {e.text} {clockText(e.at)}</span>)}
        </div>

        {finding?.claim && (
          <section className="finding">
            <h2>Finding by {finding.agent}</h2>
            <ClaimCard topo={topo} claim={finding.claim} onReview={(r) => onReview(id, r)} />
          </section>
        )}

        {h.level === 'unknown' && <p className="quiet">No data from Grafana or k8s. Shown as unknown, not as healthy.</p>}
        {h.level === 'ok' && h.deviation > 0.2 && (
          <p className="quiet">Drifting from its Grafana mean, but no alert rule is firing. If this matters, it needs a rule.</p>
        )}

        {h.state && h.state.signals.length > 0 && (
          <>
            <h2>Signals against their Grafana mean</h2>
            <div className="metrics">{h.state.signals.map((g) => <Metric key={g.key} signal={g} color={tone(h.state?.alerts, g.key)} />)}</div>
          </>
        )}
        {pods && (
          <p className="pods" style={pods.crashLoop || (pods.desired > 0 && pods.ready === 0) ? { color: COLOR.crit } : undefined}>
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

        <h2>Alerting on the same path, by start time</h2>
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
        {chain.length > 0 && <p className="quiet key">↓ alerting upstream · ↑ alerting downstream. Order in time is a hint, not a cause: only an investigation says what went wrong.</p>}

        <h2>Direct links</h2>
        {direct.map((l) => {
          const other = l.from === id ? l.to : l.from;
          const lag = l.group ? snap.lag[l.group] : undefined;
          const lagColor = lag ? tone(health.get(l.to)?.state?.alerts, 'lag') : null;
          return (
            <button key={`${l.from}>${l.to}`} className="link" onClick={() => onSelect(other)}>
              <span>{l.from === id ? '→' : '←'} {nameOf(topo, other)}</span>
              <small>
                {l.kind}{l.protocol ? ` · ${l.protocol}` : ''}{l.group ? ` · group ${l.group}` : ''}{isAsync(l) ? ' · async' : ''}
                {lag && <em style={lagColor ? { color: lagColor } : undefined}> · {Math.round(lag.seconds)}s behind, mean {lag.mean}s</em>}
                {!l.evidence.includes('runtime') && <em className="unseen"> · not seen running ({l.evidence.join(', ')})</em>}
              </small>
            </button>
          );
        })}
      </div>
    </motion.aside>
  );
}
