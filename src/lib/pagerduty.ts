// Who is being paged: PagerDuty's open incidents, read every `sources.pagerduty.refreshSeconds`. An alert does not
// always come from a dashboard that names a service (a business metric, a synthetic check, a log alert), so a page is
// tied to a node only when its labels or the config file say which; otherwise it stays unattributed, and an
// investigation can be asked where it comes from. Pages never change a node's colour: the same alert often reaches
// both Grafana and PagerDuty, and colouring from both would count it twice.
import type { Topology, TopoNode } from './topology.ts';

export interface Page {
  /** PagerDuty's incident id */
  id: string;
  /** the incident number people say out loud */
  number: number;
  title: string;
  /** the PagerDuty service it was raised on */
  service: string;
  /** what sent the alert: Grafana, Alertmanager, Coralogix, a synthetic check */
  source: string;
  urgency: 'high' | 'low';
  status: 'triggered' | 'acknowledged';
  /** minute it was raised */
  since: number;
  /** who has it, once acknowledged */
  assignee?: string;
  /** the alert's labels, as its source sent them */
  labels: Record<string, string>;
}

/** A page placed on the map: the node it is about and how that was decided, or null when nothing says. */
export interface Placed extends Page {
  node: string | null;
  via: string | null;
}

/** Label keys that name a workload, a store or an application, in the order they are trusted. */
const NAMING = ['k8s_workload', 'workload', 'deployment', 'service', 'app', 'application', 'db_name', 'queue', 'topic'];

/**
 * The node a page is about. The config file's mapping from PagerDuty service to node comes first; then the alert's
 * own labels: a pod in a namespace, then a label naming exactly one node (in its namespace, when one is given).
 * Never a guess from the title: a page nothing ties to a node stays unattributed.
 */
export function attribute(topo: Topology, page: Page, services: Record<string, string> = {}): Placed {
  const mapped = services[page.service];
  if (mapped && topo.nodes.some((n) => n.id === mapped)) return { ...page, node: mapped, via: `PagerDuty service ${page.service}, in the config file` };
  const l = page.labels;
  const inNs = (n: TopoNode) => !l.namespace || n.namespace === l.namespace;
  if (l.pod && l.namespace) {
    // the longest workload name the pod's name starts with: invoicer-7d9f-x2 belongs to invoicer, not to invoice
    const owner = topo.nodes
      .filter((n) => n.workload && n.namespace === l.namespace && l.pod.startsWith(`${n.name}-`))
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (owner) return { ...page, node: owner.id, via: `pod ${l.pod} in ${l.namespace}` };
  }
  for (const key of NAMING) {
    const v = l[key];
    if (!v) continue;
    const named = topo.nodes.filter((n) => n.name === v && inNs(n));
    if (named.length === 1) return { ...page, node: named[0].id, via: `label ${key}=${v}` };
  }
  return { ...page, node: null, via: null };
}

/** The incident's page in PagerDuty, once the config file gives PagerDuty's address. Only http and https. */
export function pageUrl(base: string, id: string): string | null {
  const root = base.trim().replace(/\/+$/, '');
  return /^https?:\/\/[^\s]+$/i.test(root) ? `${root}/incidents/${encodeURIComponent(id)}` : null;
}

/** Most pressing first: triggered before acknowledged, high urgency before low, newest first. */
export const byPressing = (a: Page, b: Page) =>
  Number(a.status === 'acknowledged') - Number(b.status === 'acknowledged') ||
  Number(a.urgency === 'low') - Number(b.urgency === 'low') ||
  b.since - a.since;
