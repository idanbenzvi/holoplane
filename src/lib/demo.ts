// Invented demo estate and one scripted incident. Nothing here is measured.
// `npm run demo:topology` writes the estate to public/demo/topology.json, which is what the viewer loads.
import type { Alert, Pods, Signal, SignalKey, Snapshot, Symptom } from './health.ts';
import { LAYERS, isAsync, lagKey, linkKey, schemeOf, type Evidence, type LinkKind, type Topology, type TopoLink, type TopoNode } from './topology.ts';

const DOMAINS = ['Identity', 'Billing', 'Fulfilment', 'Catalog', 'Support', 'Analytics'];

// per layer (same order as LAYERS), per domain (same order as DOMAINS)
const NAMES = [
  [
    'users-db session-cache audit-store consent-db keys-vault', 'ledger-db invoice-store rates-cache tax-db payouts-db',
    'orders-db stock-db carrier-cache returns-db route-store', 'product-db search-index media-store price-cache reviews-db',
    'tickets-db kb-index chat-store crm-db attachments', 'warehouse metrics-db lake feature-store reports-cache',
  ],
  [
    'auth.events user.signups audit.log consent.changes session.revoked', 'billing.events payment.requests invoice.ready refunds.requested tax.calculated',
    'order.placed stock.changes shipment.planned shipment.status returns.opened', 'catalog.changes index.updates media-uploads price.changes review.posted',
    'ticket.events chat.messages email-outbound csat.responses escalations', 'clickstream etl-jobs export-requests model.scores alerts.raw',
  ],
  [
    'auth-svc profile-svc mailer consent-svc session-reaper', 'billing-svc checkout-svc invoicer refund-svc tax-svc fraud-svc dunning-svc ledger-writer stripe',
    'order-svc stock-svc shipment-planner tracking-svc returns-svc', 'product-svc search-indexer media-svc pricing-svc review-svc',
    'ticket-svc chat-svc notifier crm-sync escalator', 'ingest-svc report-svc etl-worker scoring-svc anomaly-svc',
  ],
  [
    'auth-gw login-edge sso-edge account-edge scim-api', 'pay-gw checkout-edge webhook-gw billing-portal refund-api',
    'orders-edge tracking-edge carrier-hooks warehouse-api returns-edge', 'api-gw web-edge cdn search-edge partner-api',
    'help-edge chat-gw inbound-mail agent-console status-page', 'collect-gw dash-edge export-api bi-gateway admin-edge',
  ],
];

// "a>b": a calls b over HTTP, or queries a store. "a~b": a publishes to topic b, or consumes into b when a is the topic. The last line
// reads databases across domains, as real estates do: reporting off the orders database, support looking users up.
const LINKS = `
auth-gw>auth-svc login-edge>auth-svc login-edge>profile-svc sso-edge>auth-svc account-edge>profile-svc account-edge>consent-svc scim-api>profile-svc
auth-svc>users-db auth-svc>session-cache auth-svc>keys-vault profile-svc>users-db consent-svc>consent-db session-reaper>session-cache mailer>audit-store
auth-svc~auth.events auth.events~mailer profile-svc~user.signups user.signups~mailer mailer~audit.log audit.log~etl-worker
consent-svc~consent.changes consent.changes~crm-sync auth-svc~session.revoked session.revoked~session-reaper

pay-gw>billing-svc checkout-edge>checkout-svc webhook-gw>billing-svc billing-portal>invoicer billing-portal>billing-svc refund-api>refund-svc
billing-svc>ledger-db billing-svc>rates-cache billing-svc>tax-svc checkout-svc>billing-svc checkout-svc>auth-svc invoicer>invoice-store invoicer>ledger-db
refund-svc>payouts-db tax-svc>tax-db
billing-svc~billing.events billing.events~invoicer checkout-svc~payment.requests payment.requests~billing-svc invoicer~invoice.ready invoice.ready~mailer
refund-svc~refunds.requested refunds.requested~billing-svc tax-svc~tax.calculated tax.calculated~report-svc
checkout-svc>fraud-svc fraud-svc>rates-cache dunning-svc>invoice-store dunning-svc~email-outbound billing.events~ledger-writer ledger-writer>ledger-db
billing-svc>stripe refund-svc>stripe

orders-edge>order-svc tracking-edge>tracking-svc carrier-hooks>tracking-svc warehouse-api>stock-svc returns-edge>returns-svc
order-svc>orders-db order-svc>billing-svc order-svc>stock-svc stock-svc>stock-db shipment-planner>route-store shipment-planner>carrier-cache returns-svc>returns-db tracking-svc>carrier-cache
order-svc~order.placed order.placed~shipment-planner invoice.ready~shipment-planner stock-svc~stock.changes stock.changes~product-svc
shipment-planner~shipment.planned shipment.planned~tracking-svc tracking-svc~shipment.status shipment.status~notifier returns-svc~returns.opened returns.opened~refund-svc

api-gw>product-svc api-gw>checkout-svc web-edge>product-svc cdn>media-svc search-edge>product-svc partner-api>pricing-svc partner-api>product-svc
product-svc>product-db product-svc>pricing-svc search-indexer>search-index media-svc>media-store pricing-svc>price-cache review-svc>reviews-db web-edge>review-svc
product-svc~catalog.changes catalog.changes~search-indexer search-indexer~index.updates index.updates~product-svc media-svc~media-uploads media-uploads~search-indexer
pricing-svc~price.changes price.changes~search-indexer review-svc~review.posted review.posted~scoring-svc

help-edge>ticket-svc chat-gw>chat-svc inbound-mail>ticket-svc agent-console>ticket-svc agent-console>crm-sync status-page>escalator
ticket-svc>tickets-db ticket-svc>kb-index chat-svc>chat-store crm-sync>crm-db notifier>attachments escalator>tickets-db
ticket-svc~ticket.events ticket.events~escalator chat-svc~chat.messages chat.messages~ticket-svc notifier~email-outbound email-outbound~crm-sync
ticket-svc~csat.responses csat.responses~report-svc escalator~escalations escalations~notifier

collect-gw>ingest-svc dash-edge>report-svc export-api>report-svc bi-gateway>report-svc admin-edge>anomaly-svc
report-svc>warehouse report-svc>metrics-db report-svc>reports-cache etl-worker>lake etl-worker>warehouse scoring-svc>feature-store anomaly-svc>metrics-db
ingest-svc~clickstream clickstream~etl-worker report-svc~export-requests export-requests~etl-worker etl-worker~etl-jobs etl-jobs~scoring-svc
scoring-svc~model.scores model.scores~product-svc ingest-svc~alerts.raw alerts.raw~anomaly-svc

report-svc>orders-db ticket-svc>users-db pricing-svc>rates-cache
`;

const CLUSTER = 'prod-eu';
const EXTERNAL = new Set(['stripe']);
// Most channels are Kafka topics, run in the cluster. Some are queues: SQS, run by AWS, and RabbitMQ in the cluster.
const QUEUES: Record<string, string> = {
  'email-outbound': 'sqs', 'media-uploads': 'sqs', 'export-requests': 'sqs', escalations: 'rabbitmq', 'etl-jobs': 'rabbitmq',
};
const CHANNEL_ID: Record<string, (name: string, namespace: string) => string> = {
  kafka: (name) => `kafka:main/${name}`,
  sqs: (name) => `sqs:eu-west-1/${name}`,
  rabbitmq: (name, namespace) => `rabbitmq:${CLUSTER}/${namespace}/${name}`,
};
// Stores AWS runs for us; the rest run in the cluster. Every S3 bucket is AWS's.
const MANAGED: Record<string, string> = {
  'users-db': 'AWS RDS', 'ledger-db': 'AWS RDS', 'payouts-db': 'AWS RDS', 'orders-db': 'AWS RDS', 'product-db': 'AWS RDS',
  'tickets-db': 'AWS RDS', 'session-cache': 'AWS ElastiCache', 'rates-cache': 'AWS ElastiCache', 'search-index': 'AWS OpenSearch',
};
const CRONJOBS = new Set(['session-reaper', 'dunning-svc']);
const TECH = [['go'], ['kotlin', 'spring'], ['node'], ['python']];

function storeScheme(name: string) {
  if (name.endsWith('-cache')) return 'redis';
  if (/index$/.test(name)) return 'es';
  if (/store$|^lake$|attachments/.test(name)) return 's3';
  return 'pg';
}

// Who owns what, as a k8s team label or CODEOWNERS would say. Teams cut across domains, and some things carry no
// owner label at all.
const DOMAIN_TEAM: Record<string, string> = {
  Identity: 'identity', Billing: 'payments', Fulfilment: 'logistics', Catalog: 'catalog', Support: 'support', Analytics: 'data',
};
const TEAMS: Record<string, string> = {
  platform: 'api-gw cdn web-edge auth-gw collect-gw session-cache rates-cache carrier-cache price-cache reports-cache keys-vault',
  invoicing: 'invoicer tax-svc dunning-svc billing-portal invoice-store tax-db invoice.ready tax.calculated',
  search: 'search-indexer search-index search-edge index.updates',
  messaging: 'mailer notifier email-outbound audit.log audit-store',
};
const UNOWNED = new Set(['stripe', 'crm-sync', 'status-page', 'lake', 'clickstream']);
const ownerOf = (name: string, domain: string) =>
  UNOWNED.has(name) ? {} : { owner: Object.keys(TEAMS).find((t) => TEAMS[t].split(' ').includes(name)) ?? DOMAIN_TEAM[domain] };

function demoNode(name: string, kind: TopoNode['kind'], domain: string, n: number): TopoNode {
  const namespace = domain.toLowerCase();
  if (EXTERNAL.has(name)) return { id: `ext:${name}`, name, kind, domain, external: true };
  if (kind === 'topic') {
    const transport = QUEUES[name] ?? 'kafka';
    return { id: CHANNEL_ID[transport](name, namespace), name, kind, domain, ...ownerOf(name, domain), ...(transport === 'sqs' ? { managed: 'AWS SQS' } : {}) };
  }
  if (kind === 'store') {
    const scheme = storeScheme(name);
    const managed = scheme === 's3' ? 'AWS S3' : MANAGED[name];
    return { id: `${scheme}:${CLUSTER}/${name}`, name, kind, domain, ...ownerOf(name, domain), tech: [scheme], ...(managed ? { managed } : {}) };
  }
  return {
    id: `k8s:${CLUSTER}/${namespace}/${name}`,
    name,
    kind,
    domain,
    cluster: CLUSTER,
    namespace,
    workload: CRONJOBS.has(name) ? 'cronjob' : 'deployment',
    ...ownerOf(name, domain),
    tech: TECH[n % TECH.length],
  };
}

const PROTOCOL: Record<string, string> = { pg: 'sql', redis: 'redis', es: 'http', s3: 's3' };

export function demoTopology(): Topology {
  let n = 0;
  const nodes = NAMES.flatMap((row, l) =>
    row.flatMap((cell, d) => cell.split(' ').map((name) => demoNode(name, LAYERS[l].kind, DOMAINS[d], n++))),
  );
  const byName = new Map(nodes.map((node) => [node.name, node]));
  const links = LINKS.trim()
    .split(/\s+/)
    .map((pair, i) => {
      const [a, b] = pair.split(/[>~]/).map((name) => {
        const node = byName.get(name);
        if (!node) throw new Error(`demo link names an unknown node: ${name}`);
        return node;
      });
      const kind: LinkKind = pair.includes('>')
        ? b.kind === 'store' ? 'query' : 'call'
        : a.kind === 'topic' ? 'consume' : 'publish';
      const protocol = kind === 'publish' ? schemeOf(b.id) : kind === 'consume' ? schemeOf(a.id)
        : kind === 'query' ? PROTOCOL[schemeOf(b.id)]
        : b.external ? 'https' : 'http';
      const evidence: Evidence[] = b.external ? ['code', 'person'] : i % 7 === 3 ? ['code'] : ['code', 'runtime'];
      // one consumer group per service consuming from Kafka; queues have none
      return { from: a.id, to: b.id, kind, protocol, evidence, ...(kind === 'consume' && protocol === 'kafka' ? { group: b.name } : {}) };
    });
  return {
    version: 1,
    generatedAt: '2026-12-07T14:00:00Z',
    source: 'demo',
    environment: 'prod-eu (invented)',
    domains: DOMAINS,
    nodes,
    links,
  };
}

/** Demo ids from the short names used in this file. */
const idOf = (() => {
  const map = new Map(demoTopology().nodes.map((node) => [node.name, node.id]));
  return (name: string) => map.get(name) ?? name;
})();

// ---------- The scripted incident ----------
// A schema migration on ledger-db makes it slow; invoicer, which queries it, falls into a restart loop and its
// consumer group falls behind; checkout and the gateways start failing. etl-worker overloads earlier for unrelated
// reasons, and search-indexer loses pods later: two more origins that explain nothing else. ledger-writer slows
// down too, but no alert rule watches it.

export const DURATION = 30;

/** The demo window starts at 14:00 on the day the topology file was written. Times in the API are ISO 8601. */
const DEMO_START = Date.parse('2026-12-07T14:00:00Z');
export const isoAt = (m: number) => new Date(DEMO_START + Math.round(m * 60000)).toISOString();
export const minuteAt = (iso: string) => (Date.parse(iso) - DEMO_START) / 60000;
/** Where the demo clock stands when the service starts: the incident is under way. It runs in real time to 14:30. */
export const DEMO_NOW = 20;

interface Fault {
  onset: number; // minute
  peak: number; // 0..1, how far from normal at worst
  symptom: Symptom;
}

const FAULTS_BY_NAME: Record<string, Fault> = {
  'ledger-db': { onset: 8, peak: 1, symptom: 'latency' },
  'billing-svc': { onset: 10, peak: 0.85, symptom: 'latency' },
  invoicer: { onset: 10.5, peak: 1, symptom: 'crashloop' },
  'checkout-svc': { onset: 12, peak: 0.8, symptom: 'errors' },
  'invoice.ready': { onset: 12, peak: 0.5, symptom: 'inflow' },
  'order-svc': { onset: 12.5, peak: 0.7, symptom: 'latency' },
  'billing-portal': { onset: 13, peak: 0.5, symptom: 'latency' },
  'pay-gw': { onset: 13.5, peak: 0.65, symptom: 'errors' },
  'checkout-edge': { onset: 14, peak: 0.6, symptom: 'errors' },
  'orders-edge': { onset: 14.5, peak: 0.55, symptom: 'errors' },
  mailer: { onset: 15, peak: 0.4, symptom: 'inflow' },
  'api-gw': { onset: 15.5, peak: 0.45, symptom: 'errors' },
  'shipment-planner': { onset: 16, peak: 0.4, symptom: 'inflow' },
  // unrelated
  'etl-worker': { onset: 4, peak: 0.5, symptom: 'cpu' },
  'search-indexer': { onset: 21, peak: 0.5, symptom: 'pods' },
  // drifts from its mean, but no Grafana rule watches it: it rises without turning amber
  'ledger-writer': { onset: 9, peak: 0.45, symptom: 'latency' },
};

/** No alert rules exist for these. */
const UNWATCHED = new Set(['ledger-writer']);

/** Not scraped by Grafana: these show as unknown. */
const DARK = new Set(['stripe', 'crm-sync', 'status-page']);

const EVENTS = [{ at: 6, name: 'ledger-db', text: 'schema migration' }];

/** The fault scripts, by demo id. */
export const FAULTS: Record<string, Fault> = Object.fromEntries(Object.entries(FAULTS_BY_NAME).map(([name, f]) => [idOf(name), f]));

const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const strength = (f: Fault | undefined, t: number) => (f ? f.peak * Math.min(1, Math.max(0, (t - f.onset) / 3)) : 0);
/** minute a fault's strength first passes `level` */
const passes = (f: Fault, level: number) => f.onset + (3 * level) / f.peak;

// What the demo's Grafana alert rules are called, by symptom.
const RULE: Record<Symptom, string> = {
  latency: 'HighLatencyP99', errors: 'HighErrorRate', rps: 'TrafficDrop', cpu: 'HighCPU', lag: 'KafkaConsumerLagHigh',
  inflow: 'MessageRateDropped', pods: 'KubeDeploymentReplicasMismatch', crashloop: 'KubePodCrashLooping',
};
/** The lag rule, by what the consumer reads from. */
const LAG_RULE: Record<string, string> = { kafka: RULE.lag, sqs: 'SQSOldestMessageAgeHigh', rabbitmq: 'RabbitMQQueueBacklogHigh' };

/** A link's normal rate: requests or messages a minute. */
const flowMean = (l: TopoLink) => {
  const h = hash(linkKey(l));
  return 60 * (isAsync(l) ? 8 + (h % 240) : 15 + (h % 600));
};
const FIRES = 0.25; // fault strength at which the demo's rules fire
const CRITICAL = 0.6;

/** What the service would push at minute `t`. Grafana means, values, firing alerts and pods, all simulated. */
export function demoSnapshot(topo: Topology, t: number): Snapshot {
  const nodes: Snapshot['nodes'] = {};
  const lag: Snapshot['lag'] = {};
  const flows: Snapshot['flows'] = {};
  const wobble = (h: number) => 1 + 0.04 * Math.sin(t * 0.9 + (h % 7));
  const name = new Map(topo.nodes.map((n) => [n.id, n.name]));

  // consumer groups and queues first: lag depends on whether the consumer is running. Messages waiting are the time
  // behind at the usual rate.
  for (const l of topo.links.filter((x) => x.kind === 'consume')) {
    const key = lagKey(l);
    const f = FAULTS[l.to];
    const mean = 1 + (hash(key) % 4);
    const stuck = f && (f.symptom === 'crashloop' || f.symptom === 'lag') ? strength(f, t) : 0;
    const seconds = mean * wobble(hash(key)) + stuck * 540;
    // a queue's consumers share its backlog: it is as far behind as its slowest reader
    if ((lag[key]?.seconds ?? -1) < seconds) lag[key] = { mean, seconds, messages: Math.round((seconds * flowMean(l)) / 60) };
  }

  // what flows along each link, as the callers' and brokers' metrics say. Nothing is known about a link to a node
  // Grafana does not scrape.
  for (const l of topo.links) {
    if (DARK.has(name.get(l.from)!) || DARK.has(name.get(l.to)!)) continue;
    const fa = FAULTS[l.from], fb = FAULTS[l.to];
    const sa = strength(fa, t), sb = strength(fb, t);
    let k = 1;
    // a consumer in a restart loop reads nothing
    if (l.kind === 'consume' && (fb?.symptom === 'crashloop' || fb?.symptom === 'lag')) k *= Math.max(0.02, 1 - sb);
    // less arrives at a topic or consumer whose message rate dropped, and less leaves that topic
    if (fb?.symptom === 'inflow') k *= 2 ** (-3 * sb);
    if (l.kind === 'consume' && fa?.symptom === 'inflow') k *= 2 ** (-3 * sa);
    // fewer requests get through to a target that is down or slow
    if (!isAsync(l) && (fb?.symptom === 'crashloop' || fb?.symptom === 'pods')) k *= 2 ** (-3 * sb);
    if (!isAsync(l) && fb?.symptom === 'latency') k *= 2 ** (-0.6 * sb);
    const mean = flowMean(l);
    flows[linkKey(l)] = { mean, perMinute: mean * wobble(hash(linkKey(l))) * k };
  }

  for (const n of topo.nodes) {
    if (DARK.has(n.name)) continue;
    const h = hash(n.name);
    const f = FAULTS[n.id];
    const s = strength(f, t);
    const signals: Signal[] = [];
    const add = (key: SignalKey, mean: number, worse: Signal['worse'] = 'higher') => {
      const hit = f && (f.symptom === key || (key === 'rps' && f.symptom === 'crashloop')) ? s : 0;
      const value = mean * wobble(h + signals.length) * (worse === 'higher' ? 2 ** (3 * hit) : 2 ** (-3 * hit));
      signals.push({ key, value, mean, worse });
    };
    if (n.kind === 'topic') add('inflow', 20 + (h % 400), 'lower');
    else {
      if (n.kind !== 'store') add('rps', 50 + (h % 900), 'lower');
      add('latency', n.kind === 'store' ? 4 + (h % 20) : n.kind === 'gateway' ? 40 + (h % 60) : 20 + (h % 80));
      add('errors', 0.05 + (h % 40) / 100);
      if (n.kind === 'service') add('cpu', 15 + (h % 35));
    }
    const reads = topo.links.filter((l) => l.kind === 'consume' && l.to === n.id);
    const behind = reads.length ? reads.reduce((a, b) => (lag[lagKey(b)].seconds > lag[lagKey(a)].seconds ? b : a)) : null;
    if (behind) {
      const worst = lag[lagKey(behind)];
      signals.push({ key: 'lag', value: worst.seconds, mean: worst.mean, worse: 'higher' });
      const inflow = 30 + (h % 300);
      const starved = f?.symptom === 'inflow' ? s : 0;
      signals.push({ key: 'inflow', value: inflow * wobble(h + 9) * 2 ** (-3 * starved), mean: inflow, worse: 'lower' });
    }

    const alerts: Alert[] = [];
    if (f && f.symptom !== 'crashloop' && s > FIRES && !UNWATCHED.has(n.name)) {
      alerts.push({ rule: n.kind === 'store' && f.symptom === 'latency' ? 'DatabaseSlowQueries' : RULE[f.symptom], severity: s > CRITICAL ? 'critical' : 'warning', since: passes(f, FIRES), symptom: f.symptom });
    }
    // the demo's lag rules: warning past 60 s, critical past 300 s, for any group or queue
    const lagging = signals.find((g) => g.key === 'lag' && g.value > 60);
    if (lagging) {
      const since = f ? f.onset + (3 * (60 - lagging.mean)) / 540 / f.peak : t;
      alerts.push({ rule: LAG_RULE[schemeOf(behind!.from)] ?? RULE.lag, severity: lagging.value > 300 ? 'critical' : 'warning', since, symptom: 'lag' });
    }

    let pods: Pods | undefined;
    if (n.workload === 'deployment') {
      const desired = 2 + (h % 5);
      pods = { ready: desired, desired, restarts: h % 3, crashLoop: false };
      if (f?.symptom === 'crashloop' && s > 0.3) {
        pods = { ready: 0, desired, restarts: pods.restarts + Math.floor((t - passes(f, 0.3)) * 2.5) + 1, crashLoop: true, since: passes(f, 0.3) };
        alerts.push({ rule: RULE.crashloop, severity: 'critical', since: passes(f, 0.3), symptom: 'crashloop' });
      }
      if (f?.symptom === 'pods') pods = { ...pods, ready: desired - Math.round(desired * s), since: passes(f, FIRES) };
    }
    nodes[n.id] = { signals, alerts, pods };
  }

  const events = EVENTS.filter((e) => e.at <= t).map((e) => ({ at: e.at, node: idOf(e.name), text: e.text }));
  return { at: t, nodes, lag, flows, events };
}

/** Every event in the demo window, for the timeline. */
export const demoEvents = () => EVENTS.map((e) => ({ at: e.at, node: idOf(e.name), text: e.text }));
