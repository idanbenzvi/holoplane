// The demo's investigation agent, run by Holoplane like any command runner: the request arrives as JSON on stdin,
// and the answer goes to stdout as JSON lines, paced like an agent at work. DEMO_STEP_MS sets the pace.
import { readFileSync } from 'node:fs';
import { demoInvestigation } from '../src/lib/demo-investigation.ts';
import { InvestigationRequest } from '../src/lib/findings.ts';
import { parseTopology } from '../src/lib/topology.ts';

const request = InvestigationRequest.parse(JSON.parse(readFileSync(0, 'utf8')));
const topo = parseTopology(JSON.parse(readFileSync(request.topology.path ?? 'public/demo/topology.json', 'utf8')));
const pause = Number(process.env.DEMO_STEP_MS ?? 600);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

for (const line of demoInvestigation(topo, request)) {
  process.stdout.write(`${JSON.stringify(line)}\n`);
  await wait(line.type === 'step' ? pause * 1.5 : pause / 3);
}
