# Holoplane design

An axonometric monitoring tool for a Kafka-based microservice estate: HUD precision, a game-like map you learn, and
infographic clarity. Status: the viewer runs on invented data. Everything else here is design, not built.

## Parts

```
 SKILL (run on demand)          SERVICE (always running)         WHO USES IT
 discover → review → write ──▶  topology file                ──▶ viewer (Structure / Incident)
                                + metric queries             ──▶ screen and Slack notifications
                                + incoming alerts            ──▶ MCP ──▶ any agent
```

## Discovery skill

| Source | Good for | Misses |
|---|---|---|
| k8s (read-only) | deployments, versions, config | who talks to whom |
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
  `kafka:main/billing.events`, `pg:prod-eu/ledger-db`, `ext:stripe`. `name` is the short label on the map.
- **Nodes**: `gateway | service | topic | store`, a domain, and optionally cluster, namespace, workload (deployment,
  statefulset, daemonset, cronjob, job), `external` (seen only from the caller's side), owner, repo, tech.
- **Links** point the way data moves: `call | query | publish | consume`, with protocol, the consumer group (required
  on consume links), and the evidence (`code | runtime | person`, at least one).
- **Checked**: unique ids and links, link ends exist, publish ends at a topic, consume starts at one, every domain
  is listed.

Still to add: metric query bindings, rescan history, a person's overrides.

## Failure propagation

- `call`, `query`: a slow target affects its callers.
- `publish`, `consume`: trouble moves with the data (lag, stale output), not back to the producer.
- Not modelled yet: a failing broker holding up producers; loops of synchronous calls (they would hide the origin).
- An origin is an abnormal node with no abnormal possible cause. It is a suggestion, not proof.
- Lag is shown as time behind, against each group's usual pattern.

## Viewer

- Each node keeps its left-to-right position in both modes.
- **Structure**: height is the layer. **Incident**: layers run back to front, height is distance from normal.
- Shape is kind, colour plus icon is state, dashed lines go through Kafka.
- Missing data shows as unknown, never green.
- Zoomed out, only origins, the selection and its neighbours are named; other abnormal nodes show an icon.

## Notifications

- Take existing Grafana, Alertmanager or Coralogix alerts; do not add a second set of thresholds.
- The map's job is grouping: one message per origin with the number affected.
- Rules decide when to notify. A model explains on request.

## MCP tools

`get_state(service)`, `get_dependencies(service, direction)`, `what_changed(since)`, `explain_incident(time)`,
`propose_correction(link)` (queued for a person).

## Build order

1. Topology file schema (first draft done)
2. Discovery skill on one domain
3. Viewer on real metrics (shell done, mock data)
4. MCP server
5. Notifications

## Open questions

- Which sources can be read: repos, cluster, Kafka, Grafana, Coralogix?
- One company's system, or a product for other teams?
