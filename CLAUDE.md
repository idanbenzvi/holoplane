# Holoplane

Axonometric monitoring viewer for a microservice estate (HTTP, Kafka, SQS and other queues). Design: `docs/SPEC.md`. Data is invented for now.

## Commands
- `npm install` · `npm run dev` (viewer and service) · `npm run build` · `npm start` (service alone, serving dist/) · `npm run check:model`
- Service env: `HOLOPLANE_CONFIG` (settings file), `HOLOPLANE_DATA` (investigations, lock), `PORT`, `HOST`. Test runs
  must use their own `HOLOPLANE_DATA` and `HOLOPLANE_CONFIG`, never the project's: the user's dev server owns those.
  Test the Claude Code runner with a stand-in command, never the real `claude`: a real run uses the user's account.
  `scripts/fake-claude.mjs` stands in for the SDK engine. The Agent SDK is pinned with its Claude Code (SDK 0.3.N,
  Claude Code 2.1.N); its bundled binary is stubbed out in `package.json` overrides, so never remove those.
- `npm run demo:topology` rewrites `public/demo/topology.json` from `src/lib/demo.ts`; check:model fails if it is stale.
- Type-check with `npx tsc --noEmit -p .`
- Node >= 26. `src/lib/` uses erasable syntax and `.ts` import extensions so the check script can import it.

## Layout
- `src/lib/` — `topology.ts` (the file's zod schema, layers, propagation rules), `health.ts` (the snapshot the
  service pushes; level from Grafana alerts and k8s facts, height from distance to the Grafana mean, origins),
  `demo.ts` (invented estate, and `demoSnapshot`, which simulates Grafana and k8s for the scripted incident),
  `view.ts` (grouping by domain or team, the data floor all stores share, folding into blocks, incident only;
  never hides trouble), `sources.ts` (the Grafana dashboard and query behind every number), `pagerduty.ts` (open
  incidents and how a page is tied to a node), `findings.ts` (the
  investigation contract: request, runner lines, claims), `settings.ts`
  (what the dialog may change), `demo-investigation.ts` (the scripted agent). The viewer loads the topology from `public/demo/topology.json`,
  never from `demo.ts` directly.
- `service/` — `api.ts` (settings, clock, investigations, events), `runner.ts` (command, webhook and Claude Code
  runners), `claude.ts` (Claude Code headless: prompt, arguments, reading its stream-json), `sdk.ts` (the Claude Code
  runner's Agent SDK engine: the installed `claude`, in-process tools, permission requests), `tools.ts` (MCP tools for
  the agent of a running investigation, at `/api/mcp`), `server.ts` (standalone). Mounted into the dev server by
  `astro.config.mjs`. `holoplane.config.example.json` shows a Claude Code runner.
- `src/components/scene/` — R3F scene; `layout.ts` holds the rule that x is the same in both modes, and the live
  positions everything reads, so regrouping and folding glide.
- `src/components/ui/` — HUD. `src/components/reactbits/` — copied components, see its LICENSE.md.

## Health rules (keep these)
- Colour only from a firing alert rule or a k8s fact. Never add a threshold of Holoplane's own.
- No data is unknown, never healthy.
- State colours (cyan, amber, rose, grey) and hazard stripes mean state only. Chrome is steel and white.
- Findings (an agent's claims) are violet (`--claim`) and never change a node's colour, height or label. Violet means
  nothing else.
- The map states facts; only an investigation says what went wrong. Words like "cause" or "affected" belong to
  findings, not to the map ("nothing alerting upstream", "alerting downstream").
- The settings dialog never edits runners or sources; service writes are JSON only.

## Rules
- Never commit, push or deploy without asking.
- Never add AI attribution lines.
