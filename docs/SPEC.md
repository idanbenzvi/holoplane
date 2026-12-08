# Holoplane design

An axonometric monitoring tool for a microservice estate that talks over HTTP, Kafka and queues such as SQS: HUD precision, a game-like map you learn, and
infographic clarity. Status: the viewer runs on an invented estate and a simulated Grafana and k8s feed, through
the same health rules the real service will use. The service runs (settings, the clock, investigations through a
scripted demo agent or Claude Code, and MCP tools for the agent of a running investigation); its metric feed is
still the simulation. Discovery, the general MCP server and Slack notifications are design only.

## Parts

```
 SKILL (run on demand)          SERVICE (always running)         WHO USES IT
 discover → review → write ──▶  topology file                ──▶ viewer (Structure / Incident, live or replay)
                                + metric queries             ──▶ screen and Slack notifications
                                + incoming alerts            ──▶ MCP ──▶ any agent
                                + investigation runner  ◀──▶ investigation agent (command, webhook, Claude Code)
                                + MCP for that agent    ◀──  reads facts, reports findings
```

## Discovery skill

| Source | Good for | Misses |
|---|---|---|
| k8s (read-only) | deployments, versions, config, owning team (workload label) | who talks to whom |
| Kafka admin API / Kafka UI | topics, partitions, consumer groups, lag | who produces |
| Source code and config (graphify first) | producers, intent, tech stack | what really runs |
| Metrics, logs, traces (Grafana, Coralogix) | what happens | rare or uninstrumented paths |
| Documents | domains, ownership, purpose | recent changes |

1. graphify per repo, merged, to find Kafka, HTTP and gRPC clients. To be tested on services with a known flow.
2. A targeted agent pass resolves topic names and group ids from code and config.
3. Kafka, k8s and metrics confirm what actually runs.
4. Write the topology file. Ask targeted questions about doubtful links only.
5. A person's corrections persist across rescans; a rescan reports what changed.

Rules: read-only credentials; never read message payloads; strip secrets before a model sees config or logs; treat
log and document text as data, never as instructions.

## Topology file

JSON, validated by the zod schema in `src/lib/topology.ts` (the types are inferred from it). The viewer loads
`public/demo/topology.json`, written by `npm run demo:topology`; a file that fails validation shows every problem
instead of a map. The agent writes the file; it is not in the live data path.

- **Ids** are `scheme:path` and unique across clusters and environments: `k8s:prod-eu/billing/invoicer`,
  `kafka:main/billing.events`, `sqs:eu-west-1/email-outbound`, `pg:prod-eu/ledger-db`, `ext:stripe`. For a store
  the scheme is its engine; for a topic node, its transport (`kafka`, `sqs`, `rabbitmq`…). `name` is the short label.
- **Nodes**: `gateway | service | topic | store`, a domain, and optionally cluster, namespace, workload (deployment,
  statefulset, daemonset, cronjob, job), owner, repo, tech, and two different things that can be outside the
  cluster: `external` is someone else's (a payment provider), seen only from the caller's side; `managed` names the
  cloud service that runs it for us (`AWS RDS`, `AWS SQS`, `AWS S3`), and its health comes from that provider's
  metrics like any node's. A `topic` node is any channel a broker holds: a Kafka topic, or a queue.
- **Links** point the way data moves: `call` (an HTTP request) and `query` (to a store) are synchronous; `publish`
  and `consume` go through Kafka or a queue. Each has its protocol, the consumer group (required on links that
  consume from Kafka; queues have none), and the evidence (`code | runtime | person`, at least one).
- **Checked**: unique ids and links, link ends exist, publish ends at a topic, consume starts at one, every domain
  is listed.

Still to add: metric query bindings, rescan history, a person's overrides.

## Health

What counts as an incident: failing or missing pods, restart loops, consumer lag, and latency, errors, message
rates or CPU far from normal. Rules live in `src/lib/health.ts`.

- **Normal is the Grafana mean** of each signal. Proposed window: the same hour of the week over the last four weeks,
  so daily and weekly cycles are normal.
- **Height is distance from that mean**, on a log scale: twice the mean is a third of full height, eight times is
  full. Direction is per signal (latency up is bad, message rate down is bad). Height alone never raises anything.
- **Colour comes from facts and existing rules only**: a firing Grafana alert (its severity label gives warning or
  critical), or k8s reporting a restart loop (CrashLoopBackOff) or no pod ready. Holoplane adds no thresholds. A
  rollout with fewer pods ready than desired is not an incident unless a rule says so.
- **No data is unknown**, grey with a `?`, listed separately, never green.
- **Drifting without an alert** (tall but cyan) is shown as such: a node that may need an alert rule.
- **Consumer lag** is seconds behind and messages waiting, against the mean. Kafka keeps it per consumer group; a
  queue (SQS, RabbitMQ) has one backlog its readers share, so its lag is the queue's: the age of its oldest message.
- **Link rates**: per link, requests or messages a minute against the mean, from the callers' and brokers' metrics.
  A link to a node Grafana does not scrape has no data, shown as such, never as zero.

What the service pushes is the `Snapshot` type: per node its signals with their means, the alerts firing, and its
pods; per consumer group or queue its lag; per link its rate; and recent deploys, migrations and config changes.
The service reads Grafana every `sources.grafana.refreshSeconds` (30 by default, set in the config file); live, the
map shows the last read and says when it was taken. A replay shows the moment picked.

## Failure propagation

- `call`, `query`: a slow target affects its callers.
- `publish`, `consume`, through Kafka or a queue alike: trouble moves with the data (lag, stale output), not back
  to the producer.
- Not modelled yet: a failing broker holding up producers; loops of synchronous calls (they would hide the origin).
- A chain top is an abnormal node with nothing abnormal upstream. It is a topology fact, not a conclusion: the map
  never says what went wrong, only an investigation does. The viewer words it that way ("nothing alerting
  upstream", "12 alerting downstream"). When a node with no data sits upstream, the chain top is marked uncertain.

## Viewer

- Each node keeps its left-to-right position in both modes.
- **Structure**: height is the layer. **Incident**: layers run back to front, height is distance from normal.
- Shape is kind, colour plus icon is state. Line work is the kind of link: solid for an HTTP request or a query,
  dashed through Kafka, dotted through any other queue. A Kafka topic's lid shows partitions, a queue's shows arrows.
  A node a cloud provider runs for us stands in a dashed steel ring. The key names only the queues and providers the
  map has. None of these is a colour: colour is state.
- **Every number opens where it came from**: its Grafana dashboard, variables set, around the moment shown, with
  the query in its title (`src/lib/sources.ts`, which the agent's evidence cites too). The two Kubernetes dashboards
  are kube-prometheus-stack's, under their fixed uids (Compute Resources / Pod and / Workload); the rest differ per
  Grafana, so until `sources.grafana.dashboards` in the config file gives a uid, a link searches for the title.
  Without `sources.grafana.url` nothing links, and each number says so. Only http and https addresses become links.
- **A selected workload's pods** are read from Grafana when it is selected, and with each read after: ready of
  desired and restarts, then CPU, memory and the runtime's heap (JVM, Go or Node.js; Python exports none), added up
  and per pod. Bars run to each limit with a tick at the request, in steel: closeness to a limit is read, not
  signalled, because Holoplane adds no thresholds. A restart loop is the one state colour here (a k8s fact). A
  pending pod has no metrics, shown as no data. A cronjob has pods only while a job runs.
- **Pointing at a link** shows what flows along it, as Grafana last said: requests or messages a minute against the
  mean, and for a consumer how far behind it is and how many messages wait. Numbers are white; the lag takes a
  state colour only when an alert fires on it. On a folded bundle it lists the links inside, busiest first. The
  footer says when Grafana was read and how often. A click pins it, so its numbers can be opened; Escape or a
  click elsewhere lets it go.
- Missing data shows as unknown, never green.
- Zoomed out, only origins, the selection and its neighbours are named; other abnormal nodes show an icon.
- The chassis (panels, plates, normal links and traffic) is steel and white. Cyan, amber, rose and grey appear only
  for state, and hazard stripes only for critical. A deploy or a drift is never drawn in a state colour.
- A healthy node is dark steel with cyan line work; an alerting one is painted in its state colour, with a lit roof
  and a pool of that colour on its floor; no data is flat grey. The renderer has no tone mapping, so a state surface
  is never brighter than its colour: amber pushed past 1 clips to yellow. The steel's reflections come from light
  panels built in the scene, not a downloaded image.
- The selection is marked by corner brackets that close in on it, and its name decodes in the inspector (ReactBits
  DecryptedText). The radar (ReactBits) shows while the file loads.

## Time: live and replay

- The view is live by default: it shows the service's current state and follows its clock.
- Picking a moment on the timeline, or opening a link with `t=`, is a replay. It is marked so it cannot pass for
  live: corner brackets frame the map, a tag says "Replay of 14:12, 8 min before now", the timeline marks now, and
  `l` or "Back to live" returns. Play replays towards now and rejoins live when it gets there.
- The timeline draws only what has happened; the time after now is hatched.
- History for a real replay: Grafana range queries for metrics; kube-state-metrics for pods and restarts (the k8s
  API keeps events for about an hour); Grafana's alert state history; and the topology file as it was, so each
  discovery run must keep its version. The demo's clock starts at 14:20 when the service starts and runs in real
  time to 14:30.

## Investigations

Facts are what the service reads: alerts firing, k8s state, distance from the mean, deploys. Findings are what an
agent concludes. They never mix: findings are drawn in their own colour (violet, which never means state) and never
change a node's colour, height or label. Contract: `src/lib/findings.ts`.

- **Starting one**: on request (Investigate, about the moment shown), or also by rule when the settings say so: a
  critical notification whose chain top no investigation from the last 30 minutes covers. A rule decides when; the
  agent only explains. One runs at a time.
- **Asking**: the orb (bottom right, or `a`) takes any question about the moment shown, through the same runner. It
  offers the selected node and the picked PagerDuty page as what the question is about, each of which can be left
  out, and suggests questions from what is on screen. A page can also be investigated from the paging panel: "Ask
  where it comes from" when nothing on the map matches it. Answers come back as findings, like any investigation.
  The orb is violet because what it starts comes back as claims; it brightens while an agent works.
- **Request** (to the agent): id, question, the moment and a 30-minute window, who asked (a person or the rule),
  what is alerting at that moment, the chain tops, where the topology file is, and `focus`: the nodes the person
  pointed at, and a PagerDuty page as the service read it (a browser sends only the page's id). The page's title and
  labels reach Claude Code quoted as data. A question is at most 2000 characters.
- **Answer**: JSON lines. `step` (what it is checking, optionally a node), `claim` (a node, a role of cause,
  contributing, effect or ruled-out, a confidence, a summary, and at least one piece of evidence: source, text,
  and the query or link that shows it), `event` (its timeline), and `done` with a summary. A claim without evidence,
  or about a node that is not on the map, is refused and listed as a problem, not dropped silently. Evidence links
  must be http or https.
- **Runners**: a command, spawned without a shell, reading the request on stdin and writing lines to stdout; a
  webhook, which gets the request and posts its lines back; or Claude Code (below). Every run gets a token that
  lasts as long as the investigation, a callback URL for lines, and the address of Holoplane's MCP tools (below),
  whichever way it prefers to answer. The demo runner is `scripts/demo-investigator.mjs`. A run past the time limit
  is stopped; a process that reported `done` gets a minute to exit by itself.
- **Claude Code** (`service/claude.ts`): the person's own Claude Code, headless (`claude -p`), with its installed
  plugins and skills, so an investigation skill in a plugin runs as it would in a terminal. The request becomes the
  prompt (question, moment, what is alerting, chain tops, and the skill to use); Holoplane's contract for the agent
  is appended to the system prompt; the MCP config gives it Holoplane's tools with the run's token (in a file only
  the owner can read, deleted when the run ends). Claude Code's own tool calls show as steps, by name and
  description only, never commands or contents. The init event is checked: no Holoplane tools stops the run (the
  agent could not report); a plugin that failed to load, or a missing skill, is listed as a problem. The result
  gives the cost estimate and turns; if the agent never called `finish`, its last message becomes the summary. Its
  session id is shown, to continue the conversation with `claude --resume`.
- **Permissions for Claude Code**: dontAsk mode. The agent may use Holoplane's tools, the skill, what Claude Code
  allows anyway (reads in its folder, read-only commands), and the rules in the runner's `allowedTools`; anything
  else that would ask is denied, and each denied tool is listed as a problem with where to allow it. Edits are
  denied outright (`disallowedTools`). Never bypassed. It runs in an empty folder in the data folder unless `cwd`
  says otherwise, because a folder's project settings, hooks and MCP servers load in `-p` mode without a trust
  prompt. Runner fields: `command`, `engine`, `skill`, `pluginDirs`, `allowedTools`, `disallowedTools`, `cwd`,
  `model`, `maxBudgetUsd`, `serviceUrl` (how Claude Code reaches the service; by default the address the viewer
  uses), `extraArgs`. Example: `holoplane.config.example.json`.
- **Engines** (`engine`): `cli` (the default) is all of the above. `sdk` (`service/sdk.ts`) drives the same Claude Code
  through the Agent SDK (`@anthropic-ai/claude-agent-sdk`, 5 MB). Differences:
  - It runs the `claude` the runner's `command` names. The SDK's bundled copy (about 430 MB) is never installed:
    `package.json` overrides its eight platform packages with an empty one (`vendor/no-claude-binary`).
  - The SDK and Claude Code speak a protocol of their own, so they are a pair: SDK 0.3.N goes with Claude Code
    2.1.N. `package.json` pins the SDK; a run whose Claude Code differs lists it as a problem. Upgrade them together.
  - Holoplane's tools are served in-process: no token, no MCP file, no `serviceUrl`. They are allowed by where they
    come from (Claude Code marks them `source: sdk`), never by their name, which a plugin's server could copy.
  - **Permission requests**: anything the runner does not allow is asked of a person instead of denied (default
    mode, `canUseTool`). The request shows Claude Code's own sentence, the exact command or input (cut at 600
    characters) and why it asked; the run waits. Allow covers that one use; deny tells the agent to go on without it.
    A request still open when the run ends, is stopped, or the service restarts is marked not answered.
    `disallowedTools` still wins. The orb reads "Needs you" while a request waits. Answers: `POST
    /api/investigations/:id/asks/:ask` with `{"answer": "allow" | "deny"}`.
  - `extraArgs` is CLI-only. Tested against `scripts/fake-claude.mjs`, a stand-in that speaks the SDK's protocol
    (in `npm run check:model`), never the real `claude`.
- **On the map**: while it runs, a sweeping ring shows the node being checked. Each claim gets a ring (double for
  the cause, dashed for effects); cause, contributing and ruled-out also get a label over the node's own. A folded
  block shows its strongest claim. Claimed nodes stay in the incident-only view; ruled-out ones do not join it.
- **Elsewhere**: the right panel lists the claims by role with their evidence; the inspector shows the claim about
  the selected node; the agent's timeline gets its own lane under the facts, and clicking an entry replays that
  moment. A person accepts or rejects each claim; a rejected claim leaves the map. Investigations are kept in
  `data/investigations.json`.

## Service and settings

- `npm run dev` runs the service inside the dev server; `npm run build && npm start` runs it alone and serves the
  built viewer. Without a service the viewer still runs, with its own clock and no investigations.
- Settings live in `holoplane.config.json` (or `HOLOPLANE_CONFIG`). The dialog changes only when investigations
  start, which configured runner they use, and the time limit. Runners and sources change in the file by hand, so a
  browser cannot make the service run a command or send a token elsewhere. Tokens are never in the file: it names
  the environment variable that holds each.
- One service per data folder (`data/`, or `HOLOPLANE_DATA`): a second one runs read-only.
- No sign-in yet, so keep the service on localhost. Writes must be JSON, which a page on another site cannot send
  without a CORS preflight the service never grants.

## Views

A view sits on top of the topology file and never changes it (`src/lib/view.ts`). The address keeps it, so a link
opens the same view.

- **Group by** domain or team. Domain is the default map. Team comes from the `owner` field, which discovery fills
  from the workloads' team label in k8s; nodes without one (topics, stores, external services) can fall back to
  CODEOWNERS or form a "no owner" group. Switching regroups with an animated reflow.
- **The data floor.** Stores are in no group's column: they share one floor under every column (one band, in
  incident mode), each placed under the mean of what uses it, so a database read by two domains sits between them
  and links stay short. A database is shared infrastructure, often run apart from the services and by another team,
  but Holoplane reads its health like any node's; it is not `external`, which means seen only from the calling side.
  The floor's title is its layer's, on the left; column titles head the columns from behind the top floor. Folded,
  the data floor is one block per engine (from the id's scheme: Postgres, Redis, S3, Elasticsearch).
- **Fold** a group by clicking its title: it becomes one block per layer and narrows, so a map of hundreds stays
  legible. A block shows its member count and its worst member: worst state (no data outranks ok, so a block never
  claims health it cannot see) and greatest distance from normal. It names any origin inside it. Links between
  blocks are bundled. Selecting something inside a folded group unfolds it.
- **Incident only** shows each origin, everything it affects, and any node with no data upstream of it. Selecting an
  origin narrows the view to its incident; otherwise every incident shows. Groups the incident does not touch fold
  into blocks for context, and so does the data floor when no store is in it, and the top bar counts alerts outside the incident. The camera frames what is shown.
- Not built: a person's position overrides, saved named views.

## Paging (PagerDuty)

- The service lists PagerDuty's open incidents every `sources.pagerduty.refreshSeconds` (60 by default): title,
  PagerDuty service, what sent the alert, urgency, triggered or acknowledged and by whom, and the alert's labels.
  Simulated in the demo (`demoPages`), with the PagerDuty REST API (`GET /incidents`, statuses triggered and
  acknowledged, read-only token from `tokenEnv`) as the real source. In a replay, the pages open at that moment.
- **Placing a page** (`src/lib/pagerduty.ts`): the config file's `sources.pagerduty.services` (PagerDuty service to
  node) first, then the labels: a pod in a namespace, then a label naming exactly one node (k8s_workload, service,
  app, application, db_name and the like). Never a guess from the title. A page nothing places stays unplaced: a
  business metric or a synthetic check often names no service, and finding where it comes from is a question for
  an investigation.
- **Pages never colour the map.** The same alert often reaches Grafana and PagerDuty; colouring from both would
  count it twice. The top bar counts what is paging (rose when anything is high urgency) and how many are unplaced;
  the panel (`p`) lists them most pressing first; a placed page selects its node, and the inspector lists the pages
  for the selected node. Each opens in PagerDuty once `sources.pagerduty.url` is set.
- The agent's `get_pages` tool gives the same list. An investigation skill with its own PagerDuty access can read
  more: incident notes, timelines, who was paged.

## Notifications

- Take existing Grafana, Alertmanager or Coralogix alerts; do not add a second set of thresholds.
- The map's job is grouping: one message per origin with the number affected, raised when what makes the origin
  abnormal is critical (a critical alert or a k8s failure). Warnings stay on the map.
- Rules decide when to notify. A model explains on request.

## MCP tools

Built, for the agent of a running investigation (`service/tools.ts`, streamable HTTP at `/api/mcp`, stateless, the
run's bearer token): `get_state(at)` (what is alerting, no data, chain tops, changes), `get_node(node, at)` (state,
signals against the mean, alerts, pods, consumer lag, changes, neighbours upstream and downstream), `get_map(domain)`,
`get_pages(at)` (PagerDuty's open incidents and the node each pages for, or none);
and `report_step`, `report_claim`, `report_event`, `finish`, which take the same lines as the protocol and answer
whether each was taken, so the agent can fix a refused one. Times are limited to the request's window; nodes go by
id or name. The token ends with the investigation.

Not built: the same tools for any agent outside an investigation, with `what_changed(since)`,
`get_investigation(id)` and `propose_correction(link)` (queued for a person). Starting an investigation goes the
other way, through a runner: MCP lets an agent call Holoplane, not Holoplane start an agent.

## Build order

1. Topology file schema (done: validated JSON, namespaced ids)
2. Discovery skill on one domain
3. Viewer on real metrics (health rules, views, live and replay done, fed by a simulation)
4. Investigations (contract, runners, settings, the overlay, a scripted demo agent and the Claude Code runner done;
   next: the person's investigation skill, once the map shows a real estate)
5. MCP server (done for an investigation's agent; next: for any agent)
6. Notifications

## Open questions

- Which sources can be read: repos, cluster, Kafka, Grafana, Coralogix?
- One company's system, or a product for other teams?
- Mean alone treats ordinary variation as drift. Next step: the standard deviation over the same window.
- The investigation skill is in a Claude Code plugin. Where Claude Code runs on the service's machine, the Claude
  Code runner fits. On another system, a webhook there can start Claude Code with the request's MCP address and
  token, if that system can reach the service.
