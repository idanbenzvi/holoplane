// What the always-running service pushes to the viewer, and how the viewer reads it.
//
// - Normal is each signal's Grafana mean (same hour of the week, over the baseline window). Height on the map is how
//   far a node is from that mean. Height alone never raises anything: it shows what is drifting.
// - Abnormal means a Grafana alert rule is firing, or k8s reports a hard fact: a restart loop, or no pod ready.
//   Holoplane adds no thresholds of its own.
// - A node with no data is unknown, never healthy.
import { reach, type Topology } from './topology.ts';

export type SignalKey = 'latency' | 'errors' | 'rps' | 'cpu' | 'lag' | 'inflow';
export type Symptom = SignalKey | 'pods' | 'crashloop';

export interface Signal {
  key: SignalKey;
  value: number;
  /** the Grafana mean: this node's normal */
  mean: number;
  /** which way is trouble: up for latency, down for message rate */
  worse: 'higher' | 'lower';
}
export interface Alert {
  /** the Grafana alert rule */
  rule: string;
  severity: 'warning' | 'critical';
  /** minute it started firing */
  since: number;
  /** what it is about, from the rule's labels */
  symptom?: Symptom;
}
export interface Pods {
  ready: number;
  desired: number;
  restarts: number;
  /** a container in CrashLoopBackOff */
  crashLoop: boolean;
  /** minute the pods went wrong */
  since?: number;
}
export interface NodeState {
  signals: Signal[];
  alerts: Alert[];
  pods?: Pods;
}
export interface Snapshot {
  at: number;
  /** a node missing here has no data */
  nodes: Record<string, NodeState>;
  /**
   * How far behind, per Kafka consumer group, or per queue for SQS and other queues (see `lagKey`): seconds behind
   * (for a queue, the age of its oldest message), messages waiting, and the Grafana mean of the seconds.
   */
  lag: Record<string, Lag>;
  /** per link (`linkKey`): requests or messages a minute, and its Grafana mean. A link missing here has no data. */
  flows: Record<string, Flow>;
  /** deploys, migrations and config changes */
  events: { at: number; node: string; text: string }[];
}

export interface Lag { seconds: number; mean: number; messages: number }

/**
 * One workload's pods, read from Grafana when the node is selected: the kube-prometheus pod and workload dashboards
 * for CPU and memory, the runtime's own metrics for its heap. Requests and limits come from kube-state-metrics; a
 * limit may be unset. A pod with no metrics (pending, or not scraped) has null there: no data, never zero.
 */
export interface PodMetrics {
  name: string;
  phase: 'Running' | 'Pending' | 'CrashLoopBackOff';
  ready: boolean;
  restarts: number;
  /** cores */
  cpu: { used: number; request: number; limit: number | null } | null;
  /** bytes, the working set */
  memory: { used: number; request: number; limit: number | null } | null;
  /** bytes; max is the runtime's ceiling (the JVM's -Xmx, Go's GOMEMLIMIT, V8's heap limit) */
  heap: { used: number; max: number | null } | null;
}
export interface WorkloadReport {
  node: string;
  /** demo minute it was read at */
  at: number;
  desired: number;
  /** the runtime whose heap is read; null when it exports none (Python) */
  runtime: 'jvm' | 'go' | 'nodejs' | null;
  pods: PodMetrics[];
}
export interface Flow { perMinute: number; mean: number }

export type Level = 'unknown' | 'ok' | 'warn' | 'crit';
export interface Health {
  level: Level;
  /** 0 at or better than the mean, 1 at eight times worse or more */
  deviation: number;
  symptom: Symptom | null;
  /** the alert rule or k8s state that made it abnormal */
  cause: string | null;
  since: number | null;
  state?: NodeState;
}

export const COLOR: Record<Level, string> = { unknown: '#8794aa', ok: '#3fd8ee', warn: '#ffb547', crit: '#ff4d6d' };
export const ICON: Record<Symptom | 'unknown', string> = {
  latency: '◷', errors: '✖', rps: '↓', cpu: '▲', lag: '⇶', inflow: '◌', pods: '▽', crashloop: '↻', unknown: '?',
};
export const SYMPTOM: Record<Symptom, string> = {
  latency: 'latency', errors: 'errors', rps: 'traffic drop', cpu: 'CPU', lag: 'consumer lag', inflow: 'message rate drop',
  pods: 'pods not ready', crashloop: 'restart loop',
};
export const SIGNAL: Record<SignalKey, { label: string; format: (v: number) => string }> = {
  latency: { label: 'p99', format: (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}s` : `${Math.round(v)}ms`) },
  errors: { label: 'errors', format: (v) => `${v.toFixed(v < 1 ? 2 : 1)}%` },
  rps: { label: 'req/s', format: (v) => String(Math.round(v)) },
  cpu: { label: 'CPU', format: (v) => `${Math.round(v)}%` },
  lag: { label: 'lag', format: (v) => `${Math.round(v)}s` },
  inflow: { label: 'msg/s', format: (v) => String(Math.round(v)) },
};

/** How far a signal is from its mean, 0..1 on a log scale: 2× is a third, 8× is all the way. */
export function distance(s: Signal) {
  const e = 1e-9; // only keeps a zero from dividing
  const ratio = s.worse === 'higher' ? s.value / Math.max(s.mean, e) : s.mean / Math.max(s.value, e);
  return Math.min(1, Math.log2(Math.max(1, ratio)) / 3);
}

const UNKNOWN: Health = { level: 'unknown', deviation: 0, symptom: null, cause: null, since: null };

export function assessNode(s: NodeState | undefined): Health {
  if (!s) return UNKNOWN;
  let deviation = 0;
  let worst: SignalKey | null = null;
  for (const g of s.signals) {
    const d = distance(g);
    if (d > deviation) [deviation, worst] = [d, g.key];
  }
  const p = s.pods;
  const down = !!p && p.desired > 0 && p.ready === 0;
  if (p?.crashLoop || down) deviation = 1;
  else if (p && p.desired > 0) deviation = Math.max(deviation, 1 - p.ready / p.desired);

  const alerts = [...s.alerts].sort((a, b) => (a.severity === b.severity ? a.since - b.since : a.severity === 'critical' ? -1 : 1));
  const first = Math.min(...s.alerts.map((a) => a.since), p?.crashLoop || down ? (p?.since ?? Infinity) : Infinity);
  const since = Number.isFinite(first) ? first : null;
  // k8s facts first: they need no rule
  if (p?.crashLoop) return { level: 'crit', deviation, symptom: 'crashloop', cause: 'CrashLoopBackOff', since, state: s };
  if (down) return { level: 'crit', deviation, symptom: 'pods', cause: 'no pod ready', since, state: s };
  const top = alerts[0];
  if (top) {
    const level = top.severity === 'critical' ? 'crit' : 'warn';
    return { level, deviation, symptom: top.symptom ?? worst, cause: top.rule, since, state: s };
  }
  return { level: 'ok', deviation, symptom: null, cause: null, since: null, state: s };
}

export function assess(topo: Topology, snap: Snapshot) {
  return new Map(topo.nodes.map((n) => [n.id, assessNode(snap.nodes[n.id])]));
}

export type HealthMap = Map<string, Health>;
export const isAbnormal = (h: Health | undefined) => h?.level === 'warn' || h?.level === 'crit';

/**
 * Chain tops: abnormal nodes with nothing abnormal upstream, most alerting downstream first. A topology fact, not a
 * conclusion: only an investigation says what went wrong. The walk upstream also passes through nodes with no data;
 * a chain top with one of those upstream is marked `uncertain`.
 */
export function origins(topo: Topology, health: HealthMap) {
  const bad = (id: string) => isAbnormal(health.get(id));
  const dark = (id: string) => health.get(id)?.level === 'unknown';
  return topo.nodes
    .filter((n) => bad(n.id))
    .map((n) => ({ id: n.id, upstream: [...reach(topo, n.id, 'causes', (id) => bad(id) || dark(id))] }))
    .filter((o) => !o.upstream.some(bad))
    .map((o) => ({ id: o.id, affected: reach(topo, o.id, 'effects', bad).size, uncertain: o.upstream.some(dark) }))
    .sort((a, b) => b.affected - a.affected);
}

/**
 * The notification rule: one message per chain top whose own state is critical (a critical Grafana alert or a k8s
 * failure). Warnings stay on the map. A rule decides, never a model.
 */
export const notifiable = (tops: ReturnType<typeof origins>, health: HealthMap) => tops.filter((o) => health.get(o.id)?.level === 'crit');

/** Minutes as a wall-clock label for the demo window. */
export const clockText = (t: number) => `14:${String(Math.floor(t)).padStart(2, '0')}`;
/** The same, to the second: when Grafana was read. */
export const clockSeconds = (t: number) => `${clockText(t)}:${String(Math.floor((t % 1) * 60 + 1e-6)).padStart(2, '0')}`;

/** Colour comes from an alert firing on this very signal, never from how far it is from its mean. */
export const alertTone = (alerts: Alert[] | undefined, key: string) => {
  const hit = alerts?.filter((a) => a.symptom === key) ?? [];
  return hit.length ? COLOR[hit.some((a) => a.severity === 'critical') ? 'crit' : 'warn'] : null;
};
/** A count, short: 940, 1.2k, 63k. */
export const count = (n: number) => (n >= 9950 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n)}`);
