// Invented demo estate and one scripted incident. Nothing here is measured.
import type { Evidence, LinkKind, Topology, NodeKind } from './topology.ts';

export const LAYERS: { kind: NodeKind; name: string; hint: string }[] = [
  { kind: 'store', name: 'Stores', hint: 'drum' },
  { kind: 'topic', name: 'Topics', hint: 'bar' },
  { kind: 'service', name: 'Services', hint: 'block' },
  { kind: 'gateway', name: 'Edge', hint: 'octagon pad' },
];

const DOMAINS = ['Identity', 'Billing', 'Fulfilment', 'Catalog', 'Support', 'Analytics'];

// per layer (same order as LAYERS), per domain (same order as DOMAINS), five nodes
const NAMES = [
  [
    'users-db session-cache audit-store consent-db keys-vault', 'ledger-db invoice-store rates-cache tax-db payouts-db',
    'orders-db stock-db carrier-cache returns-db route-store', 'product-db search-index media-store price-cache reviews-db',
    'tickets-db kb-index chat-store crm-db attachments', 'warehouse metrics-db lake feature-store reports-cache',
  ],
  [
    'auth.events user.signups audit.log consent.changes session.revoked', 'billing.events payment.requests invoice.ready refunds.requested tax.calculated',
    'order.placed stock.changes shipment.planned shipment.status returns.opened', 'catalog.changes index.updates media.uploads price.changes review.posted',
    'ticket.events chat.messages email.outbound csat.responses escalations', 'clickstream etl.jobs export.requests model.scores alerts.raw',
  ],
  [
    'auth-svc profile-svc mailer consent-svc session-reaper', 'billing-svc checkout-svc invoicer refund-svc tax-svc',
    'order-svc stock-svc shipment-planner tracking-svc returns-svc', 'product-svc search-indexer media-svc pricing-svc review-svc',
    'ticket-svc chat-svc notifier crm-sync escalator', 'ingest-svc report-svc etl-worker scoring-svc anomaly-svc',
  ],
  [
    'auth-gw login-edge sso-edge account-edge scim-api', 'pay-gw checkout-edge webhook-gw billing-portal refund-api',
    'orders-edge tracking-edge carrier-hooks warehouse-api returns-edge', 'api-gw web-edge cdn search-edge partner-api',
    'help-edge chat-gw inbound-mail agent-console status-page', 'collect-gw dash-edge export-api bi-gateway admin-edge',
  ],
];

// "a>b": a calls or queries b. "a~b": a publishes to topic b, or consumes into b when a is the topic.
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

orders-edge>order-svc tracking-edge>tracking-svc carrier-hooks>tracking-svc warehouse-api>stock-svc returns-edge>returns-svc
order-svc>orders-db order-svc>billing-svc order-svc>stock-svc stock-svc>stock-db shipment-planner>route-store shipment-planner>carrier-cache returns-svc>returns-db tracking-svc>carrier-cache
order-svc~order.placed order.placed~shipment-planner invoice.ready~shipment-planner stock-svc~stock.changes stock.changes~product-svc
shipment-planner~shipment.planned shipment.planned~tracking-svc tracking-svc~shipment.status shipment.status~notifier returns-svc~returns.opened returns.opened~refund-svc

api-gw>product-svc api-gw>checkout-svc web-edge>product-svc cdn>media-svc search-edge>product-svc partner-api>pricing-svc partner-api>product-svc
product-svc>product-db product-svc>pricing-svc search-indexer>search-index media-svc>media-store pricing-svc>price-cache review-svc>reviews-db web-edge>review-svc
product-svc~catalog.changes catalog.changes~search-indexer search-indexer~index.updates index.updates~product-svc media-svc~media.uploads media.uploads~search-indexer
pricing-svc~price.changes price.changes~search-indexer review-svc~review.posted review.posted~scoring-svc

help-edge>ticket-svc chat-gw>chat-svc inbound-mail>ticket-svc agent-console>ticket-svc agent-console>crm-sync status-page>escalator
ticket-svc>tickets-db ticket-svc>kb-index chat-svc>chat-store crm-sync>crm-db notifier>attachments escalator>tickets-db
ticket-svc~ticket.events ticket.events~escalator chat-svc~chat.messages chat.messages~ticket-svc notifier~email.outbound email.outbound~crm-sync
ticket-svc~csat.responses csat.responses~report-svc escalator~escalations escalations~notifier

collect-gw>ingest-svc dash-edge>report-svc export-api>report-svc bi-gateway>report-svc admin-edge>anomaly-svc
report-svc>warehouse report-svc>metrics-db report-svc>reports-cache etl-worker>lake etl-worker>warehouse scoring-svc>feature-store anomaly-svc>metrics-db
ingest-svc~clickstream clickstream~etl-worker report-svc~export.requests export.requests~etl-worker etl-worker~etl.jobs etl.jobs~scoring-svc
scoring-svc~model.scores model.scores~product-svc ingest-svc~alerts.raw alerts.raw~anomaly-svc
`;

export function demoTopology(): Topology {
  const nodes = NAMES.flatMap((row, l) =>
    row.flatMap((cell, d) => cell.split(' ').map((id) => ({ id, kind: LAYERS[l].kind, domain: DOMAINS[d] }))),
  );
  const kindOf = new Map(nodes.map((n) => [n.id, n.kind]));
  const links = LINKS.trim()
    .split(/\s+/)
    .map((pair, i) => {
      const [from, to] = pair.split(/[>~]/);
      const kind: LinkKind = pair.includes('>')
        ? kindOf.get(to) === 'store' ? 'query' : 'call'
        : kindOf.get(from) === 'topic' ? 'consume' : 'publish';
      const evidence: Evidence[] = i % 7 === 3 ? ['code'] : ['code', 'runtime'];
      return { from, to, kind, evidence, ...(kind === 'consume' ? { group: `${to}.${from}` } : {}) };
    });
  return { version: 1, domains: DOMAINS, nodes, links };
}

export type Symptom = 'latency' | 'errors' | 'lag' | 'saturation' | 'stale';
export interface Fault {
  onset: number; // minute
  peak: number; // 0..1, distance from the node's normal
  symptom: Symptom;
}

export const FAULTS: Record<string, Fault> = {
  'ledger-db': { onset: 8, peak: 1, symptom: 'latency' },
  'billing-svc': { onset: 10, peak: 0.85, symptom: 'latency' },
  invoicer: { onset: 10.5, peak: 0.8, symptom: 'lag' },
  'checkout-svc': { onset: 12, peak: 0.8, symptom: 'errors' },
  'invoice.ready': { onset: 13, peak: 0.4, symptom: 'stale' },
  'pay-gw': { onset: 13.5, peak: 0.65, symptom: 'errors' },
  'checkout-edge': { onset: 14, peak: 0.6, symptom: 'errors' },
  mailer: { onset: 15, peak: 0.35, symptom: 'stale' },
  'order-svc': { onset: 12.5, peak: 0.7, symptom: 'latency' },
  'orders-edge': { onset: 14.5, peak: 0.55, symptom: 'errors' },
  'shipment-planner': { onset: 16, peak: 0.4, symptom: 'stale' },
  'billing-portal': { onset: 13, peak: 0.5, symptom: 'latency' },
  'api-gw': { onset: 15.5, peak: 0.45, symptom: 'errors' },
  // unrelated: starts first, causes nothing
  'etl-worker': { onset: 4, peak: 0.5, symptom: 'saturation' },
};

export const DEPLOY = { at: 6, node: 'ledger-db', text: 'schema migration' };
export const DURATION = 30;
export const clockText = (t: number) => `14:${String(Math.floor(t)).padStart(2, '0')}`;
