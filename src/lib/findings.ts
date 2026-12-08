// Investigations: what an agent concluded, kept apart from facts.
//
// Facts (alerts firing, k8s state, distance from the Grafana mean, deploys) come from the service and are drawn in
// the state colours. Findings are claims by an agent: each names a node, a role, a confidence and the evidence for
// it. They are drawn in their own colour and never change a node's state. A person accepts or rejects each one.
//
// The runner protocol. Holoplane hands an `InvestigationRequest` to a runner: a command it spawns (the request as
// JSON on stdin), a webhook it posts to, or Claude Code (the request as a prompt). The agent answers with
// `RunnerLine`s: what it is checking, its claims, the timeline it pieced together, and a summary when done. It sends
// them as JSON lines on stdout, posts them to the callback, or calls the matching tools of Holoplane's MCP server,
// which answers each call with whether the line was taken. All times are ISO 8601.
import { z } from 'zod';

const When = z.iso.datetime();
const NodeId = z.string().regex(/^[a-z][a-z0-9+.-]*:\S+$/, 'node ids look like scheme:path, as in the topology file');

export const ROLES = ['cause', 'contributing', 'effect', 'ruled-out'] as const;
export const CONFIDENCE = ['high', 'medium', 'low'] as const;
export type Role = (typeof ROLES)[number];
export type Confidence = (typeof CONFIDENCE)[number];

export const InvestigationRequest = z.object({
  version: z.literal(1),
  id: z.string(),
  question: z.string(),
  /** the moment asked about */
  at: When,
  /** how far back the agent should look */
  window: z.object({ from: When, to: When }),
  /** a person asked, or a rule started it (a critical notification, when the settings allow) */
  trigger: z.enum(['person', 'rule']),
  /** the facts the map shows at `at`: where the agent starts */
  alerting: z.array(z.object({ node: NodeId, level: z.enum(['warn', 'crit']), cause: z.string(), since: When.nullable() })),
  /** alerting nodes with nothing alerting upstream: a topology fact, not a conclusion */
  chainTops: z.array(NodeId),
  /**
   * What the person pointed at when asking: nodes on the map, or a PagerDuty incident. The service fills the page in
   * from PagerDuty itself, never from the browser. A page with `node` null is tied to nothing on the map: finding
   * where it comes from is the question.
   */
  focus: z
    .object({
      nodes: z.array(NodeId).default([]),
      page: z
        .object({
          id: z.string(),
          number: z.number(),
          title: z.string(),
          service: z.string(),
          source: z.string(),
          urgency: z.enum(['high', 'low']),
          status: z.enum(['triggered', 'acknowledged']),
          since: When,
          labels: z.record(z.string(), z.string()),
          node: NodeId.nullable(),
          /** how it was tied to its node: a label, or the config file */
          via: z.string().nullable(),
        })
        .optional(),
    })
    .optional(),
  topology: z.object({ path: z.string().optional(), url: z.string().optional() }),
  /** where to post lines, with `Authorization: Bearer <token>`. The token lasts as long as the investigation. */
  callback: z.object({ url: z.string(), token: z.string() }).optional(),
  /** Holoplane's MCP server for this investigation (streamable HTTP), with the same bearer token */
  mcp: z.object({ url: z.string() }).optional(),
});
export type InvestigationRequest = z.infer<typeof InvestigationRequest>;

export const Evidence = z.object({
  source: z.enum(['grafana', 'coralogix', 'k8s', 'kafka', 'pagerduty', 'change', 'trace', 'code', 'topology']),
  text: z.string().min(1),
  /** the query that shows it, so a person can run it again */
  query: z.string().optional(),
  /** http or https only: it becomes a link in the viewer */
  url: z.url({ protocol: /^https?$/ }).optional(),
  at: When.optional(),
});
export type Evidence = z.infer<typeof Evidence>;

const Step = z.object({ type: z.literal('step'), text: z.string().min(1), node: NodeId.optional() });
const ClaimLine = z.object({
  type: z.literal('claim'),
  node: NodeId,
  role: z.enum(ROLES),
  confidence: z.enum(CONFIDENCE),
  summary: z.string().min(1),
  /** a claim without evidence is refused */
  evidence: z.array(Evidence).min(1),
});
const EventLine = z.object({ type: z.literal('event'), at: When, text: z.string().min(1), node: NodeId.optional() });
const Done = z.object({ type: z.literal('done'), summary: z.string().min(1) });
export const RunnerLine = z.discriminatedUnion('type', [Step, ClaimLine, EventLine, Done]);
export type RunnerLine = z.infer<typeof RunnerLine>;

export type Review = 'accepted' | 'rejected' | null;
export interface Claim extends Omit<z.infer<typeof ClaimLine>, 'type'> {
  review: Review;
}
export type TimelineEntry = Omit<z.infer<typeof EventLine>, 'type'>;

/**
 * The agent asked to use something its runner does not allow: a person answers in the viewer. Asked only through the
 * Agent SDK engine; the CLI engine denies instead. What is shown is Claude Code's own description and the input.
 */
export interface Ask {
  id: string;
  tool: string;
  /** Claude Code's sentence for the request, such as "Claude wants to run kubectl get pods" */
  title: string;
  /** the command or input, cut short */
  detail: string;
  /** why it was asked: no rule allows it */
  reason?: string;
  at: string;
  /** withdrawn: the run ended or moved on before anyone answered */
  status: 'waiting' | 'allowed' | 'denied' | 'withdrawn';
  answeredAt?: string;
}

export interface Investigation {
  id: string;
  /** without the callback and MCP address: the token stays on the server */
  request: Omit<InvestigationRequest, 'callback' | 'mcp'>;
  /** the runner's name in the settings, and how it describes itself */
  runner: string;
  agent: string;
  status: 'running' | 'done' | 'failed';
  startedAt: string;
  finishedAt: string | null;
  steps: { text: string; node?: string; at: string }[];
  /** one per node: a later claim about the same node replaces the earlier one */
  claims: Claim[];
  timeline: TimelineEntry[];
  summary: string | null;
  /** lines refused, and runner errors, shown to the person rather than dropped */
  problems: string[];
  /** what the runner told about itself: Claude Code's session (to continue it by hand), its cost estimate and turns */
  run?: { session?: string; costUsd?: number; turns?: number };
  /** what the agent asked a person to allow (the Agent SDK engine); absent on older investigations */
  asks?: Ask[];
}

/** Check one runner line, already parsed from JSON. */
export function readLine(json: unknown): { line: RunnerLine } | { problem: string } {
  const r = RunnerLine.safeParse(json);
  return r.success ? { line: r.data } : { problem: `refused a line: ${z.prettifyError(r.error).split('\n').slice(0, 2).join(' ')}` };
}

/** Parse one line of runner output. */
export function parseLine(text: string): { line: RunnerLine } | { problem: string } {
  try {
    return readLine(JSON.parse(text));
  } catch {
    return { problem: `not JSON: ${text.slice(0, 120)}` };
  }
}

/** Fold one line into an investigation. `known` says whether a node is on the map. */
export function apply(inv: Investigation, line: RunnerLine, known: (id: string) => boolean, now = new Date().toISOString()): Investigation {
  if (inv.status !== 'running') return { ...inv, problems: [...inv.problems, `a ${line.type} line arrived after the investigation ended`] };
  const off = (id: string | undefined) => id !== undefined && !known(id);
  const node = 'node' in line ? line.node : undefined;
  if (off(node)) return { ...inv, problems: [...inv.problems, `a ${line.type} named ${node}, which is not on the map`] };
  switch (line.type) {
    case 'step':
      return { ...inv, steps: [...inv.steps, { text: line.text, node: line.node, at: now }] };
    case 'claim': {
      const { type: _, ...claim } = line;
      return { ...inv, claims: [...inv.claims.filter((c) => c.node !== line.node), { ...claim, review: null }] };
    }
    case 'event': {
      const { type: _, ...entry } = line;
      return { ...inv, timeline: [...inv.timeline, entry].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)) };
    }
    case 'done':
      return { ...inv, status: 'done', summary: line.summary, finishedAt: now };
  }
}

export const ROLE_LABEL: Record<Role, string> = { cause: 'cause', contributing: 'contributing', effect: 'effect', 'ruled-out': 'ruled out' };
/** Which claim speaks for a block holding several. */
export const ROLE_RANK: Record<Role, number> = { cause: 3, contributing: 2, effect: 1, 'ruled-out': 0 };
export const SOURCE_LABEL: Record<Evidence['source'], string> = {
  grafana: 'Grafana', coralogix: 'Coralogix', k8s: 'k8s', kafka: 'Kafka', pagerduty: 'PagerDuty', change: 'Change', trace: 'Trace', code: 'Code', topology: 'Map',
};

/** Claims still standing: not rejected by a person. */
export const standing = (inv: Investigation | null) => inv?.claims.filter((c) => c.review !== 'rejected') ?? [];

/** Nodes an incident view keeps because a standing claim puts them in the incident. */
export const claimedNodes = (inv: Investigation | null) => standing(inv).filter((c) => c.role !== 'ruled-out').map((c) => c.node);
