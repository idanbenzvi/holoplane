import assert from 'node:assert/strict';
import { demoTopology, FAULTS } from '../src/lib/demo.ts';
import { isBad, origins } from '../src/lib/health.ts';
import { reach } from '../src/lib/topology.ts';

const topo = demoTopology();
const ids = new Set(topo.nodes.map((n) => n.id));
assert.equal(ids.size, topo.nodes.length, 'node ids are unique');
for (const l of topo.links) assert(ids.has(l.from) && ids.has(l.to), `unknown end: ${l.from} → ${l.to}`);
for (const id of Object.keys(FAULTS)) assert(ids.has(id), `fault on unknown node ${id}`);
assert(topo.nodes.length >= 100);
for (const id of ids) assert(topo.links.some((l) => l.from === id || l.to === id), `${id} is not linked`);
assert.equal(new Set(topo.links.map((l) => `${l.from}>${l.to}`)).size, topo.links.length, 'no duplicate links');

// a slow consumer must not be reported as affecting its producer through Kafka
const small = {
  version: 1, domains: ['d'],
  nodes: ['p', 'q', 'c'].map((id) => ({ id, kind: 'service', domain: 'd' })),
  links: [{ from: 'p', to: 'q', kind: 'publish', evidence: [] }, { from: 'q', to: 'c', kind: 'consume', evidence: [] }],
};
assert.deepEqual([...reach(small, 'c', 'effects')], []);
assert.deepEqual([...reach(small, 'p', 'causes')], []); // its own topic is not its cause
assert.deepEqual([...reach(small, 'p', 'effects')].sort(), ['c', 'q']);

assert.deepEqual(origins(topo, 2), []);
assert.deepEqual(origins(topo, 20).map((o) => o.id), ['ledger-db', 'etl-worker']);
// every abnormal node is explained by one of the origins
const explained = new Set(origins(topo, 20).flatMap((o) => [o.id, ...reach(topo, o.id, 'effects', (id) => isBad(id, 20))]));
for (const id of Object.keys(FAULTS)) assert(explained.has(id), `${id} has no path from an origin`);
console.log('model ok:', topo.nodes.length, 'nodes,', topo.links.length, 'links; origins', origins(topo, 20));
