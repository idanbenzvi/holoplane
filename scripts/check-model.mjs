import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { layout } from '../src/components/scene/layout.ts';
import { demoTopology, FAULTS } from '../src/lib/demo.ts';
import { isBad, origins } from '../src/lib/health.ts';
import { parseTopology, reach } from '../src/lib/topology.ts';

// the file the viewer loads is valid and matches the generator
const topo = parseTopology(JSON.parse(readFileSync(new URL('../public/demo/topology.json', import.meta.url), 'utf8')));
assert.deepEqual(topo, parseTopology(demoTopology()), 'public/demo/topology.json is stale: run npm run demo:topology');
const ids = new Set(topo.nodes.map((n) => n.id));
for (const id of Object.keys(FAULTS)) assert(ids.has(id), `fault on unknown node ${id}`);
assert(topo.nodes.length >= 100);
for (const id of ids) assert(topo.links.some((l) => l.from === id || l.to === id), `${id} is not linked`);

// the schema rejects what discovery must never write
const rejects = (change, why) => {
  const bad = structuredClone(demoTopology());
  change(bad);
  assert.throws(() => parseTopology(bad), why);
};
rejects((t) => t.nodes.push({ ...t.nodes[0] }), /duplicate node id/);
rejects((t) => (t.nodes[0].id = 'users-db'), /scheme:path/);
rejects((t) => (t.links[0].to = 'k8s:prod-eu/nowhere/ghost'), /unknown node/);
rejects((t) => delete t.links.find((l) => l.kind === 'consume').group, /consumer group/);
rejects((t) => (t.links.find((l) => l.kind === 'publish').kind = 'consume'), /must start at a topic/);
rejects((t) => (t.nodes[0].domain = 'Nowhere'), /not listed in domains/);
rejects((t) => (t.links[0].evidence = []), /evidence|>=1|at least/i);

// a slow consumer must not be reported as affecting its producer through Kafka
const small = parseTopology({
  version: 1, generatedAt: '2026-01-01T00:00:00Z', source: 'test', environment: 'test', domains: ['d'],
  nodes: [['p', 'service'], ['q', 'topic'], ['c', 'service']].map(([n, kind]) => ({ id: `t:${n}`, name: n, kind, domain: 'd' })),
  links: [
    { from: 't:p', to: 't:q', kind: 'publish', evidence: ['code'] },
    { from: 't:q', to: 't:c', kind: 'consume', group: 'c', evidence: ['code'] },
  ],
});
assert.deepEqual([...reach(small, 't:c', 'effects')], []);
assert.deepEqual([...reach(small, 't:p', 'effects')].sort(), ['t:c', 't:q']);
assert.deepEqual([...reach(small, 't:p', 'causes')], []); // its own topic is not its cause

const name = (id) => topo.nodes.find((n) => n.id === id).name;
assert.deepEqual(origins(topo, 2), []);
assert.deepEqual(origins(topo, 20).map((o) => name(o.id)), ['ledger-db', 'etl-worker']);
// every abnormal node is explained by one of the origins
const explained = new Set(origins(topo, 20).flatMap((o) => [o.id, ...reach(topo, o.id, 'effects', (id) => isBad(id, 20))]));
for (const id of Object.keys(FAULTS)) assert(explained.has(id), `${name(id)} has no path from an origin`);

// layout: no two nodes share a spot in either mode, even in a crowded cell
const crowded = {
  ...topo,
  nodes: [...topo.nodes, ...Array.from({ length: 12 }, (_, i) => ({ id: `t:extra-${i}`, name: `extra-${i}`, kind: 'service', domain: topo.domains[1] }))],
};
for (const t of [topo, crowded]) {
  const lay = layout(t);
  for (const mode of ['floorZ', 'bandZ']) {
    const spots = new Set([...lay.slots.values()].map((s) => `${mode === 'floorZ' ? s.l : ''}:${s.x.toFixed(2)}:${s[mode].toFixed(2)}`));
    assert.equal(spots.size, t.nodes.length, `overlapping nodes (${mode})`);
  }
}
console.log('model ok:', topo.nodes.length, 'nodes,', topo.links.length, 'links; origins at 14:20:', origins(topo, 20).map((o) => `${name(o.id)} (${o.affected} affected)`).join(', '));
