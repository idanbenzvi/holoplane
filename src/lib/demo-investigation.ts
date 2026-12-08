// The demo's stand-in for an investigation agent: what a good one might conclude about the scripted incident. It
// reads the same simulated Grafana and k8s the map shows, so its claims agree with the map at the moment asked
// about. Every claim and every piece of evidence is invented, like the rest of the demo.
import { demoSnapshot, isoAt, minuteAt } from './demo.ts';
import type { Evidence, InvestigationRequest, RunnerLine } from './findings.ts';
import { SIGNAL, SYMPTOM, assess, clockText, isAbnormal, type Health, type SignalKey } from './health.ts';
import { lagSource, signalSource } from './sources.ts';
import { linkTransport, neighbours, nodeById, reach, transportName, type Topology } from './topology.ts';

/**
 * The demo's answer key for pages that name no service: the node whose trouble each one follows, as a real agent
 * might work it out from when each started. Anything else it is asked about gets its one investigation.
 */
const PAGE_KEY: Record<string, string> = { Q4CNV8BF: 'checkout-svc', Q5SYN4OR: 'orders-edge' };

/** Signals the agent cites with their query: the same queries the map's numbers open in Grafana. */
const CITED = new Set<SignalKey>(['latency', 'errors', 'inflow', 'cpu', 'lag']);

export function demoInvestigation(topo: Topology, req: InvestigationRequest): RunnerLine[] {
  const t = minuteAt(req.at);
  const at = clockText(t);
  const byName = new Map(topo.nodes.map((n) => [n.name, n.id]));
  if (!byName.has('ledger-db')) return [{ type: 'done', summary: 'The demo investigator knows only the demo estate.' }];
  const snap = demoSnapshot(topo, t);
  const health = assess(topo, snap);
  const nameOf = new Map(topo.nodes.map((n) => [n.id, n.name]));
  const id = (name: string) => byName.get(name)!;
  const h = (name: string) => health.get(id(name))!;
  const bad = (x: string) => isAbnormal(health.get(x));
  const isBad = (name: string) => bad(id(name));
  const clock = (x: Health) => (x.since === null ? '' : clockText(x.since));
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

  const out: RunnerLine[] = [];
  const step = (text: string, name?: string) => out.push({ type: 'step', text, ...(name ? { node: id(name) } : {}) });
  const claim = (name: string, role: 'cause' | 'contributing' | 'effect' | 'ruled-out', confidence: 'high' | 'medium' | 'low', summary: string, evidence: Evidence[]) =>
    out.push({ type: 'claim', node: id(name), role, confidence, summary, evidence });
  const event = (m: number, text: string, name?: string) => { if (m <= t) out.push({ type: 'event', at: isoAt(m), text, ...(name ? { node: id(name) } : {}) }); };
  const metric = (name: string, key: SignalKey): Evidence => {
    const s = h(name).state!.signals.find((g) => g.key === key)!;
    const times = (s.worse === 'higher' ? s.value / s.mean : s.mean / s.value).toFixed(1);
    const { label, format } = SIGNAL[key];
    const node = nodeById(topo, id(name));
    const read = topo.links.find((l) => l.kind === 'consume' && l.to === node.id);
    const query = signalSource(node, key, read ? { link: read, channel: nodeById(topo, read.from) } : null).query;
    return { source: 'grafana', text: `${label} ${format(s.value)}, ${times}× its mean of ${format(s.mean)}`, query };
  };

  // what the person pointed at, and a free question it cannot read: it says so rather than pretend
  const page = req.focus?.page;
  const scripted = /^What is going wrong at /.test(req.question) || (!!page && /^(What is behind|Where does) PagerDuty #\d+/.test(req.question));
  if (!scripted) step('This scripted demo agent cannot read questions, so it runs its one investigation. A real agent answers what was asked.');
  for (const n of req.focus?.nodes ?? []) if (nameOf.has(n)) step(`Starting with ${nameOf.get(n)}, which you asked about`, nameOf.get(n));
  const paged = page && !page.node && PAGE_KEY[page.id] && byName.has(PAGE_KEY[page.id]) ? PAGE_KEY[page.id] : null;
  if (page) {
    step(page.node
      ? `Reading PagerDuty #${page.number}: it pages for ${nameOf.get(page.node)}`
      : `Reading PagerDuty #${page.number}: its labels name no service, so matching when it started against the map`);
  }

  const alerting = topo.nodes.filter((n) => bad(n.id));
  step(`Listing what is alerting at ${at}: ${alerting.length} node${alerting.length === 1 ? '' : 's'}`);
  if (!alerting.length) return [...out, { type: 'done', summary: `Nothing is alerting at ${at}, so there is nothing to explain.` }];

  const ledger = isBad('ledger-db');
  const etl = isBad('etl-worker');
  const indexer = isBad('search-indexer');
  const writerDrifts = !isBad('ledger-writer') && h('ledger-writer').deviation > 0.2;

  // what it checks, in the order a person would
  if (etl) step('Checking what depends on etl-worker, and what it was running', 'etl-worker');
  if (ledger) {
    if (isBad('checkout-svc')) step("Following checkout-svc's failing calls", 'checkout-svc');
    if (isBad('billing-svc')) step('Reading billing-svc traces: where its time goes', 'billing-svc');
    if (isBad('invoicer')) step("Reading invoicer's pod events and logs", 'invoicer');
    step("Reading ledger-db's slow-query log", 'ledger-db');
    step('Looking for changes on ledger-db before it slowed', 'ledger-db');
    if (writerDrifts) step('Comparing ledger-writer with its mean: no alert rule watches it', 'ledger-writer');
  }
  if (indexer) step("Reading search-indexer's pod events", 'search-indexer');

  if (ledger) {
    claim('ledger-db', 'cause', 'high', 'The 14:06 schema migration locked the ledger tables. Queries have waited on those locks since, so everything that reads the ledger slowed down.', [
      { source: 'change', text: 'Schema migration on ledger-db started at 14:06', at: isoAt(6) },
      metric('ledger-db', 'latency'),
      { source: 'coralogix', text: 'Lock wait timeouts on ledger_entries from 14:07, none in the week before', query: "source logs | filter $l.applicationname == 'ledger-db' && $d.message ~ 'lock timeout'", at: isoAt(7) },
    ]);
    if (isBad('billing-svc')) {
      claim('billing-svc', 'contributing', 'medium', 'Retries each ledger-db query up to three times with no backoff, which adds load to ledger-db while it is slow.', [
        { source: 'trace', text: 'Ledger queries per checkout request rose from 2 to 6 after 14:10', query: 'service.name = "billing-svc" AND db.system = "postgresql"' },
        { source: 'code', text: 'The ledger client in billing-svc retries three times without backoff' },
      ]);
    }
    if (isBad('invoicer')) {
      const pods = h('invoicer').state!.pods!;
      const lag = snap.lag.invoicer;
      claim('invoicer', 'effect', 'high', 'Its liveness probe queries ledger-db and times out, so k8s keeps restarting it. Its consumer group falls behind, and invoice.ready dries up.', [
        { source: 'k8s', text: `CrashLoopBackOff, ${pods.restarts} restarts; liveness probe failed: timeout after 2s`, query: 'kubectl -n billing get events --field-selector involvedObject.name=invoicer' },
        { source: 'kafka', text: `Group invoicer is ${Math.round(lag.seconds)}s behind on billing.events, against a mean of ${lag.mean}s`, query: lagSource(topo.links.find((l) => l.kind === 'consume' && l.to === id('invoicer'))!, 'billing.events').query },
      ]);
    }
    // everything else alerting downstream of ledger-db, each tied to the alerting node it depends on
    const ledgerId = id('ledger-db');
    const chain = reach(topo, ledgerId, 'effects', bad);
    const named = new Set([id('billing-svc'), id('invoicer')]);
    for (const x of [...chain].filter((x) => !named.has(x)).sort((a, b) => (health.get(a)!.since ?? 0) - (health.get(b)!.since ?? 0))) {
      const hx = health.get(x)!;
      const parent = neighbours(topo, x, 'causes').find((p) => p === ledgerId || chain.has(p))!;
      const link = topo.links.find((l) => (l.from === x && l.to === parent) || (l.from === parent && l.to === x))!;
      const name = nameOf.get(x)!;
      const key = hx.symptom && CITED.has(hx.symptom as SignalKey) ? (hx.symptom as SignalKey) : null;
      claim(name, 'effect', named.has(parent) || parent === ledgerId ? 'high' : 'medium', `${cap(SYMPTOM[hx.symptom!])} since ${clock(hx)}, downstream of ${nameOf.get(parent)}.`, [
        ...(key ? [metric(name, key)] : []),
        { source: 'topology', text: link.from === x ? `${cap(link.kind)}s ${nameOf.get(parent)}` : `Fed by ${nameOf.get(parent)} through ${transportName(linkTransport(link) ?? 'kafka')}` },
      ]);
    }
    if (writerDrifts) {
      claim('ledger-writer', 'effect', 'medium', 'Slower than its mean with no alert firing, because no rule watches it. It writes to ledger-db, so the same locks hold it up.', [
        metric('ledger-writer', 'latency'),
        { source: 'topology', text: 'Queries ledger-db' },
      ]);
    }
  }
  if (etl) {
    const evidence: Evidence[] = [metric('etl-worker', 'cpu'), { source: 'k8s', text: 'Job etl-backfill-nightly running since 14:03', query: 'kubectl -n analytics get jobs' }];
    if (ledger) {
      claim('etl-worker', 'ruled-out', 'high', `Not part of the billing incident: nothing alerting depends on it, and it alerted at ${clock(h('etl-worker'))}, before ledger-db changed. Its CPU is high during the nightly backfill, a separate issue.`, [
        { source: 'topology', text: 'No path from etl-worker to any alerting billing or fulfilment node' },
        ...evidence,
      ]);
    } else {
      claim('etl-worker', 'cause', 'medium', `CPU high since ${clock(h('etl-worker'))} while the nightly backfill runs. Nothing downstream is alerting.`, evidence);
    }
  }
  if (indexer) {
    const pods = h('search-indexer').state!.pods!;
    claim('search-indexer', ledger ? 'ruled-out' : 'cause', 'medium', `${pods.ready} of ${pods.desired} pods ready since ${clock(h('search-indexer'))}, after its node was drained. ${ledger ? 'Not connected to the billing chain.' : ''}`.trim(), [
      { source: 'k8s', text: `Pods ${pods.ready}/${pods.desired} ready; node drained for maintenance at 14:21`, query: 'kubectl -n catalog get pods -l app=search-indexer' },
    ]);
  }

  // the timeline it pieced together
  if (ledger) {
    event(6, 'Schema migration starts on ledger-db', 'ledger-db');
    event(7, 'First lock wait timeouts in ledger-db logs', 'ledger-db');
    for (const name of ['ledger-db', 'billing-svc', 'invoicer', 'checkout-svc', 'pay-gw', 'shipment-planner']) {
      const hx = h(name);
      if (isBad(name) && hx.since !== null) event(hx.since, `${name}: ${SYMPTOM[hx.symptom!]} (${hx.cause})`, name);
    }
  }

  // a page that named no service, tied to the node whose trouble it follows
  let pageSentence: string | null = null;
  if (page && paged && isBad(paged)) {
    const started = clockText(minuteAt(page.since));
    const line = out.find((l) => l.type === 'claim' && l.node === id(paged));
    const evidence: Evidence = { source: 'pagerduty', text: `#${page.number} "${page.title}" raised at ${started}, after ${paged} began alerting at ${clock(h(paged))}`, at: page.since };
    if (line && line.type === 'claim') line.evidence.push(evidence);
    else claim(paged, 'effect', 'medium', `PagerDuty #${page.number} follows its trouble.`, [evidence]);
    event(minuteAt(page.since), `PagerDuty #${page.number}: ${page.title}`, paged);
    pageSentence = `PagerDuty #${page.number} names no service, but it started at ${started}, after ${paged} began alerting, and most likely follows it.`;
  } else if (page && !page.node) {
    pageSentence = `PagerDuty #${page.number} names no service, and nothing on the map lines up with it: it needs a person.`;
  }

  const separate = [etl && 'etl-worker', indexer && 'search-indexer'].filter(Boolean) as string[];
  const sentences = ledger
    ? [
        'ledger-db slowed after the 14:06 schema migration locked its ledger tables.',
        isBad('billing-svc') && "billing-svc's retries added to the load.",
        isBad('invoicer') && `invoicer's restart loop stopped invoice.ready${isBad('shipment-planner') ? ', which carried the trouble into fulfilment' : ''}.`,
        `${reach(topo, id('ledger-db'), 'effects', bad).size} alerting nodes sit downstream of ledger-db.`,
        separate.length && `${separate.join(' and ')} ${separate.length > 1 ? 'are separate issues' : 'is a separate issue'}.`,
        writerDrifts && 'ledger-writer is slow too, but no rule watches it: it may need one.',
      ]
    : [
        etl && "etl-worker's CPU is high during the nightly backfill.",
        indexer && 'search-indexer lost pods after its node was drained.',
        'Nothing else is alerting.',
      ];
  out.push({ type: 'done', summary: [pageSentence, ...sentences].filter(Boolean).join(' ') });
  return out;
}
