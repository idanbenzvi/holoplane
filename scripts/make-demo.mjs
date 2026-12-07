// Writes the invented demo estate to the file the viewer loads.
import { mkdirSync, writeFileSync } from 'node:fs';
import { demoTopology } from '../src/lib/demo.ts';
import { parseTopology } from '../src/lib/topology.ts';

const out = new URL('../public/demo/topology.json', import.meta.url);
const topo = parseTopology(demoTopology());
mkdirSync(new URL('.', out), { recursive: true });
writeFileSync(out, JSON.stringify(topo, null, 2) + '\n');
console.log(`wrote ${out.pathname}: ${topo.nodes.length} nodes, ${topo.links.length} links`);
