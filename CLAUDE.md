# Holoplane

Axonometric monitoring viewer for a Kafka microservice estate. Design: `docs/SPEC.md`. Data is invented for now.

## Commands
- `npm install` · `npm run dev` · `npm run build` · `npm run check:model`
- `npm run demo:topology` rewrites `public/demo/topology.json` from `src/lib/demo.ts`; check:model fails if it is stale.
- Type-check with `npx tsc --noEmit -p .`
- Node >= 26. `src/lib/` uses erasable syntax and `.ts` import extensions so the check script can import it.

## Layout
- `src/lib/` — `topology.ts` (the file's zod schema, layers, propagation rules), `health.ts` (the snapshot the
  service pushes; level from Grafana alerts and k8s facts, height from distance to the Grafana mean, origins),
  `demo.ts` (invented estate, and `demoSnapshot`, which simulates Grafana and k8s for the scripted incident),
  `view.ts` (grouping by domain or team, folding into blocks, incident only; never hides trouble). The viewer loads the topology from `public/demo/topology.json`, never from `demo.ts` directly.
- `src/components/scene/` — R3F scene; `layout.ts` holds the rule that x is the same in both modes, and the live
  positions everything reads, so regrouping and folding glide.
- `src/components/ui/` — HUD. `src/components/reactbits/` — copied components, see its LICENSE.md.

## Health rules (keep these)
- Colour only from a firing alert rule or a k8s fact. Never add a threshold of Holoplane's own.
- No data is unknown, never healthy.
- State colours (cyan, amber, rose, grey) and hazard stripes mean state only. Chrome is steel and white.

## Rules
- Never commit, push or deploy without asking.
- Never add AI attribution lines.
