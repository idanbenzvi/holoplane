// Where each number on the map comes from: the Grafana dashboard that shows it, with its variables set, and the query
// behind it. Every number the viewer shows can be opened where it came from; the agent cites the same queries.
import { lagKey, linkTransport, schemeOf, transportOf, type TopoLink, type TopoNode } from './topology.ts';

export const DASHBOARD_KEYS = ['workload', 'pod', 'service', 'database', 'jvm', 'go', 'nodejs', 'kafka', 'sqs', 'rabbitmq'] as const;
export type DashboardKey = (typeof DASHBOARD_KEYS)[number];
export interface Dashboard {
  title: string;
  /** without one, a link searches Grafana for the title */
  uid?: string;
}

/**
 * The dashboards each number opens, unless the config file says otherwise (`sources.grafana.dashboards`). The two
 * Kubernetes ones ship with kube-prometheus-stack under fixed uids. The others differ from one Grafana to another,
 * so until the file gives their uid a link searches for the title.
 */
export const DEFAULT_DASHBOARDS: Record<DashboardKey, Dashboard> = {
  workload: { title: 'Kubernetes / Compute Resources / Workload', uid: 'a164a7f0339f99e89cea5cb47e9be617' },
  pod: { title: 'Kubernetes / Compute Resources / Pod', uid: '6581e46e4e5c7ba40a07646395ef7b23' },
  service: { title: 'HTTP service overview' },
  database: { title: 'Database overview' },
  jvm: { title: 'JVM (Micrometer)' },
  go: { title: 'Go Processes' },
  nodejs: { title: 'NodeJS Application Dashboard' },
  kafka: { title: 'Kafka Exporter Overview' },
  sqs: { title: 'AWS SQS' },
  rabbitmq: { title: 'RabbitMQ-Overview' },
};

/** A number's origin: the dashboard that shows it, the dashboard's variables, and the query. */
export interface MetricSource {
  dashboard: DashboardKey;
  vars: Record<string, string>;
  query: string;
}

/** Runtimes that export a heap, and the dashboard that shows it. Python exports none. */
export type Runtime = 'jvm' | 'go' | 'nodejs';
export const RUNTIME_NAME: Record<Runtime, string> = { jvm: 'JVM', go: 'Go', nodejs: 'Node.js' };
export const runtimeOf = (n: TopoNode): Runtime | null => {
  const tech = n.tech ?? [];
  if (tech.some((t) => ['kotlin', 'java', 'spring', 'scala'].includes(t))) return 'jvm';
  if (tech.includes('go')) return 'go';
  if (tech.includes('node')) return 'nodejs';
  return null;
};

const workloadVars = (n: TopoNode) => ({ namespace: n.namespace ?? '', workload: n.name, type: n.workload ?? 'deployment' });
const podsOf = (n: TopoNode) => `namespace="${n.namespace ?? ''}", pod=~"${n.name}-.*"`;

/** The workload as a whole: how many pods, and their CPU and memory added up. */
export const workloadSource = (n: TopoNode, what: 'pods' | 'cpu' | 'memory'): MetricSource => ({
  dashboard: 'workload',
  vars: workloadVars(n),
  query: {
    pods: `sum(kube_pod_status_ready{condition="true", ${podsOf(n)}})`,
    cpu: `sum(rate(container_cpu_usage_seconds_total{${podsOf(n)}, container!=""}[5m]))`,
    memory: `sum(container_memory_working_set_bytes{${podsOf(n)}, container!=""})`,
  }[what],
});

/** One pod's CPU or memory. */
export const podSource = (n: TopoNode, pod: string, what: 'cpu' | 'memory'): MetricSource => ({
  dashboard: 'pod',
  vars: { namespace: n.namespace ?? '', pod },
  query: what === 'cpu'
    ? `sum(rate(container_cpu_usage_seconds_total{namespace="${n.namespace ?? ''}", pod="${pod}", container!=""}[5m]))`
    : `sum(container_memory_working_set_bytes{namespace="${n.namespace ?? ''}", pod="${pod}", container!=""})`,
});

/** Heap in use, from the runtime's own metrics: one pod's, or all of them (`pod` null). */
export const heapSource = (n: TopoNode, runtime: Runtime, pod: string | null): MetricSource => {
  const where = pod ? `namespace="${n.namespace ?? ''}", pod="${pod}"` : podsOf(n);
  const query = {
    jvm: `sum(jvm_memory_used_bytes{area="heap", ${where}})`,
    go: `sum(go_memstats_heap_inuse_bytes{${where}})`,
    nodejs: `sum(nodejs_heap_size_used_bytes{${where}})`,
  }[runtime];
  return { dashboard: runtime, vars: { application: n.name, ...(pod ? { instance: pod } : {}) }, query };
};

/** What a channel's own numbers come from: Kafka's exporter, CloudWatch for SQS, RabbitMQ's exporter. */
const channel = (transport: string): DashboardKey => (transport === 'sqs' ? 'sqs' : transport === 'rabbitmq' ? 'rabbitmq' : 'kafka');

/** How far behind a reader is: its Kafka group's lag, or the age of its queue's oldest message. */
export function lagSource(l: TopoLink, channelName: string): MetricSource {
  const t = linkTransport(l) ?? 'kafka';
  const key = lagKey(l);
  if (t === 'kafka') return { dashboard: 'kafka', vars: { consumergroup: key, topic: channelName }, query: `max(kafka_consumergroup_lag_seconds{consumergroup="${key}"})` };
  if (t === 'sqs') return { dashboard: 'sqs', vars: { queue: channelName }, query: `max(aws_sqs_approximate_age_of_oldest_message_maximum{queue_name="${channelName}"})` };
  return { dashboard: channel(t), vars: { queue: channelName }, query: `max(rabbitmq_queue_head_message_timestamp{queue="${channelName}"}) - time()` };
}

/** What flows along a link a minute: the caller's client metrics for HTTP and queries, the broker's for messages. */
export function flowSource(l: TopoLink, from: TopoNode, to: TopoNode): MetricSource {
  const t = linkTransport(l);
  if (t === null) {
    const query = l.kind === 'query'
      ? `sum(rate(db_client_operation_duration_seconds_count{service="${from.name}", db_name="${to.name}"}[5m])) * 60`
      : `sum(rate(http_client_request_duration_seconds_count{service="${from.name}", server_address="${to.name}"}[5m])) * 60`;
    return { dashboard: l.kind === 'query' ? 'database' : 'service', vars: { service: from.name }, query };
  }
  const ch = l.kind === 'publish' ? to : from;
  if (t === 'kafka') {
    return l.kind === 'publish'
      ? { dashboard: 'kafka', vars: { topic: ch.name }, query: `sum(rate(kafka_topic_partition_current_offset{topic="${ch.name}"}[5m])) * 60` }
      : { dashboard: 'kafka', vars: { topic: ch.name, consumergroup: lagKey(l) }, query: `sum(rate(kafka_consumergroup_current_offset{consumergroup="${lagKey(l)}", topic="${ch.name}"}[5m])) * 60` };
  }
  if (t === 'sqs') {
    const metric = l.kind === 'publish' ? 'aws_sqs_number_of_messages_sent_sum' : 'aws_sqs_number_of_messages_deleted_sum';
    return { dashboard: 'sqs', vars: { queue: ch.name }, query: `sum(${metric}{queue_name="${ch.name}"}) / 5` };
  }
  const metric = l.kind === 'publish' ? 'rabbitmq_global_messages_received_total' : 'rabbitmq_global_messages_acknowledged_total';
  return { dashboard: channel(t), vars: { queue: ch.name }, query: `sum(rate(${metric}{queue="${ch.name}"}[5m])) * 60` };
}

/**
 * A node's own signal: what the inspector's cards show. `reads` is what its lag and inflow refer to: the link it
 * reads through, and the topic or queue at the other end.
 */
export function signalSource(n: TopoNode, key: string, reads: { link: TopoLink; channel: TopoNode } | null): MetricSource {
  if (key === 'cpu') return workloadSource(n, 'cpu');
  if (key === 'lag' && reads) return lagSource(reads.link, reads.channel.name);
  if (key === 'inflow' && n.kind === 'topic') {
    const t = transportOf(n);
    if (t === 'kafka') return { dashboard: 'kafka', vars: { topic: n.name }, query: `sum(rate(kafka_topic_partition_current_offset{topic="${n.name}"}[5m]))` };
    if (t === 'sqs') return { dashboard: 'sqs', vars: { queue: n.name }, query: `sum(aws_sqs_number_of_messages_sent_sum{queue_name="${n.name}"}) / 300` };
    return { dashboard: channel(t), vars: { queue: n.name }, query: `sum(rate(rabbitmq_global_messages_received_total{queue="${n.name}"}[5m]))` };
  }
  if (key === 'inflow' && reads) return flowSource(reads.link, reads.channel, n);
  if (n.kind === 'store') {
    const engine = schemeOf(n.id);
    return {
      dashboard: 'database',
      vars: { instance: n.name },
      query: key === 'latency'
        ? `histogram_quantile(0.99, sum by (le) (rate(db_client_operation_duration_seconds_bucket{db_name="${n.name}"}[5m])))`
        : `sum(rate(db_client_errors_total{db_name="${n.name}", db_system="${engine}"}[5m]))`,
    };
  }
  const svc = `service="${n.name}"`;
  return {
    dashboard: 'service',
    vars: { service: n.name },
    query: key === 'latency'
      ? `histogram_quantile(0.99, sum by (le) (rate(http_server_request_duration_seconds_bucket{${svc}}[5m])))`
      : key === 'errors'
        ? `sum(rate(http_server_request_duration_seconds_count{${svc}, http_response_status_code=~"5.."}[5m])) / sum(rate(http_server_request_duration_seconds_count{${svc}}[5m]))`
        : `sum(rate(http_server_request_duration_seconds_count{${svc}}[5m]))`,
  };
}

/**
 * The address of a number's dashboard, its variables set and the time range around the moment shown, or null when
 * Grafana's address is not set. Only http and https addresses: a config value never becomes a script link.
 */
export function grafanaUrl(base: string, dashboards: Partial<Record<DashboardKey, Partial<Dashboard>>>, src: MetricSource, at: string): string | null {
  const root = base.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s]+$/i.test(root)) return null;
  const d = { ...DEFAULT_DASHBOARDS[src.dashboard], ...dashboards[src.dashboard] };
  if (!d.uid) return `${root}/dashboards?query=${encodeURIComponent(d.title)}`;
  const t = Date.parse(at);
  const q = new URLSearchParams({ from: String(t - 30 * 60000), to: String(t + 5 * 60000) });
  for (const [k, v] of Object.entries(src.vars)) q.set(`var-${k}`, v);
  return `${root}/d/${encodeURIComponent(d.uid)}?${q}`;
}
