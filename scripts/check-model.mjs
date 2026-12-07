import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { layout } from '../src/components/scene/layout.ts';
import { demoSnapshot, demoTopology, FAULTS } from '../src/lib/demo.ts';
import { assess, assessNode, isAbnormal, origins } from '../src/lib/health.ts';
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

// health: colour comes only from Grafana alerts and k8s facts; height is distance from the Grafana mean
const sig = (value, mean, worse = 'higher') => ({ key: 'latency', value, mean, worse });
assert.equal(assessNode(undefined).level, 'unknown', 'no data is unknown, never healthy');
const drifting = assessNode({ signals: [sig(800, 100)], alerts: [] });
assert.equal(drifting.level, 'ok', 'drift alone raises nothing');
assert.equal(drifting.deviation, 1, 'eight times the mean is full height');
assert.equal(assessNode({ signals: [sig(5, 40, 'lower')], alerts: [] }).deviation, 1, 'a drop is trouble when lower is worse');
assert.equal(assessNode({ signals: [sig(50, 100)], alerts: [] }).deviation, 0, 'better than the mean stays flat');
assert.equal(assessNode({ signals: [], alerts: [{ rule: 'R', severity: 'warning', since: 1 }] }).level, 'warn');
assert.equal(assessNode({ signals: [], alerts: [{ rule: 'R', severity: 'critical', since: 1 }] }).level, 'crit');
const looping = assessNode({ signals: [], alerts: [], pods: { ready: 1, desired: 3, restarts: 40, crashLoop: true, since: 2 } });
assert.deepEqual([looping.level, looping.symptom, looping.since], ['crit', 'crashloop', 2], 'a restart loop needs no rule');
assert.equal(assessNode({ signals: [], alerts: [], pods: { ready: 0, desired: 3, restarts: 0, crashLoop: false } }).level, 'crit');
assert.equal(assessNode({ signals: [], alerts: [], pods: { ready: 2, desired: 3, restarts: 0, crashLoop: false } }).level, 'ok', 'a rollout is not an incident without its rule');

// the demo incident, read through the same rules the real service will use
const name = (id) => topo.nodes.find((n) => n.id === id).name;
const at = (t) => assess(topo, demoSnapshot(topo, t));
assert.deepEqual(origins(topo, at(2)), []);
const h20 = at(20);
assert.deepEqual(origins(topo, h20).map((o) => name(o.id)), ['ledger-db', 'etl-worker']);
assert.deepEqual(origins(topo, at(25)).map((o) => name(o.id)), ['ledger-db', 'search-indexer', 'etl-worker']);
assert.equal(h20.get(topo.nodes.find((n) => n.name === 'invoicer').id).symptom, 'crashloop');
const writer = h20.get(topo.nodes.find((n) => n.name === 'ledger-writer').id);
assert(writer.level === 'ok' && writer.deviation > 0.3, 'an unwatched node drifts without turning abnormal');
for (const n of ['stripe', 'crm-sync', 'status-page']) assert.equal(h20.get(topo.nodes.find((x) => x.name === n).id).level, 'unknown');
for (const [id, h] of at(2)) assert(h.level === 'unknown' || h.deviation < 0.05, `${name(id)} drifts before the incident`);
// every abnormal node is explained by one of the origins
const bad = (id) => isAbnormal(h20.get(id));
const explained = new Set(origins(topo, h20).flatMap((o) => [o.id, ...reach(topo, o.id, 'effects', bad)]));
for (const id of topo.nodes.map((n) => n.id).filter(bad)) assert(explained.has(id), `${name(id)} has no path from an origin`);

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
console.log('model ok:', topo.nodes.length, 'nodes,', topo.links.length, 'links; origins at 14:20:', origins(topo, h20).map((o) => `${name(o.id)} (${o.affected} affected)`).join(', '));
