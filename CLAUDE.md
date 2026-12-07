# Holoplane

Axonometric monitoring viewer for a Kafka microservice estate. Design: `docs/SPEC.md`. Data is invented for now.

## Commands
- `npm install` · `npm run dev` · `npm run build` · `npm run check:model`
- `npm run demo:topology` rewrites `public/demo/topology.json` from `src/lib/demo.ts`; check:model fails if it is stale.
- Type-check with `npx tsc --noEmit -p .`
- Node >= 26. `src/lib/` uses erasable syntax and `.ts` import extensions so the check script can import it.

## Layout
- `src/lib/` — `topology.ts` (the file's zod schema, layers, propagation rules), `demo.ts` (mock estate and incident),
  `health.ts`. The viewer loads the topology from `public/demo/topology.json`, never from `demo.ts` directly.
- `src/components/scene/` — R3F scene; `layout.ts` holds the rule that x is the same in both modes.
- `src/components/ui/` — HUD. `src/components/reactbits/` — copied components, see its LICENSE.md.

## Rules
- Never commit, push or deploy without asking.
- Never add AI attribution lines.
