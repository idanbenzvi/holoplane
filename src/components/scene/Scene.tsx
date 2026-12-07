import { Grid } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { Bloom, EffectComposer, Vignette } from '@react-three/postprocessing';
import { useLayoutEffect, useMemo, useState } from 'react';
import { ROLE_RANK, type Claim } from '../../lib/findings.ts';
import { isAbnormal, type HealthMap } from '../../lib/health.ts';
import { LAYERS, nameOf, nodeById, reach, type Topology } from '../../lib/topology.ts';
import type { GroupBy, Projection } from '../../lib/view.ts';
import { Block, Reticle, blockFoot } from './Blocks.tsx';
import { Mark, Scan, type MarkProps } from './Claims.tsx';
import { Links, type WireState } from './Links.tsx';
import { Node, SHAPES } from './Nodes.tsx';
import { Plates } from './Plates.tsx';
import { Rig, type Frame, type Shot } from './Rig.tsx';
import { aim, drag, layout, morph } from './layout.ts';

interface Props {
  topo: Topology;
  incident: boolean;
  health: HealthMap;
  by: GroupBy;
  /** groups folded by hand: they narrow to their blocks */
  folded: Set<string>;
  view: Projection;
  /** origins of the current trouble: always named */
  roots: Set<string>;
  /** node id → latest deploy or migration */
  changes: Map<string, string>;
  selected: string | null;
  hovered: string | null;
  hidden: Set<number>;
  /** standing claims of the investigation shown, and the node it is checking while it runs */
  claims: Claim[];
  checking: string | null;
  shot: Shot;
  insets: [number, number];
  onSelect: (id: string | null) => void;
  onHover: (id: string | null) => void;
  onFold: (group: string) => void;
}

export function Scene({ topo, incident, health, by, folded, view, roots, changes, selected, hovered, hidden, claims, checking, shot, insets, onSelect, onHover, onFold }: Props) {
  // <Html> labels mounted before the canvas connects its events are lost, so wait for it
  const [ready, setReady] = useState(false);
  const [close, setClose] = useState(false);
  const foldKey = [...folded].sort().join('|');
  const lay = useMemo(() => layout(topo, by, folded), [topo, by, foldKey]);
  useLayoutEffect(() => aim(lay), [lay]);

  const family = useMemo(
    () => (selected ? new Set([selected, ...reach(topo, selected, 'causes'), ...reach(topo, selected, 'effects')]) : null),
    [topo, selected],
  );
  const neighbours = useMemo(
    () => new Set(selected ? topo.links.flatMap((l) => (l.from === selected ? [l.to] : l.to === selected ? [l.from] : [])) : []),
    [topo, selected],
  );
  const layerOf = (id: string) => lay.slots.get(id)!.l;
  const muted = (id: string) => !incident && hidden.has(layerOf(id));
  const dim = (id: string) => muted(id) || (family !== null && !family.has(id));
  const blockDim = (members: string[], id: string) => muted(id) || (family !== null && !members.some((m) => family.has(m)));

  const wires = useMemo<WireState[]>(
    () =>
      view.bundles.map((b) => {
        const hot = b.links.filter((l) => isAbnormal(health.get(l.from)) && isAbnormal(health.get(l.to)));
        const lit = family !== null && b.links.some((l) => family.has(l.from) && family.has(l.to));
        return {
          id: b.id,
          from: b.from,
          to: b.to,
          async: b.async,
          count: b.links.length,
          lit,
          dim: muted(b.from) || muted(b.to) || (family !== null && !lit),
          hot: hot.length > 0,
          crit: hot.some((l) => health.get(l.from)!.level === 'crit' || health.get(l.to)!.level === 'crit'),
        };
      }),
    [view, family, hidden, incident, health, lay],
  );

  // the incident view frames what it shows
  const frame = useMemo<Frame>(() => {
    if (!view.focus) return null;
    const xs = [...view.drawnAs.values()].filter((d): d is string => !!d && !d.startsWith('@')).map((id) => lay.slots.get(id)!.x);
    if (!xs.length) return null;
    const [lo, hi] = [Math.min(...xs), Math.max(...xs)];
    return { cx: (lo + hi) / 2, width: Math.max(12, hi - lo + 3) };
  }, [view, lay]);

  // where a node or block stands, for what marks it
  const footing = (target: string) => {
    const b = view.blocks.find((x) => x.id === target);
    const kind = b ? LAYERS[b.layer].kind : nodeById(topo, target).kind;
    const foot = b ? blockFoot(kind, b.members.length) : SHAPES[kind].foot;
    const deviation = b ? b.deviation : health.get(target)!.deviation;
    return { base: SHAPES[kind].h * (b ? 1.25 : 1), deviation: Math.round(deviation * 50) / 50, radius: Math.max(...foot) / 2 + 0.38, dim: b ? blockDim(b.members, b.id) : dim(target) };
  };
  // one mark per drawn thing: in a folded block, the strongest claim speaks for the rest
  const marks = useMemo<MarkProps[]>(() => {
    const at = new Map<string, Claim[]>();
    for (const c of claims) {
      const d = view.drawnAs.get(c.node);
      if (d) at.set(d, [...(at.get(d) ?? []), c]);
    }
    return [...at].map(([target, cs]) => {
      const top = cs.reduce((a, b) => (ROLE_RANK[b.role] > ROLE_RANK[a.role] ? b : a));
      return { target, role: top.role, confidence: top.confidence, label: nameOf(topo, top.node) + (cs.length > 1 ? ` +${cs.length - 1}` : ''), ...footing(target) };
    });
  }, [claims, view, health, topo, family, hidden, incident]);
  const scanning = checking ? view.drawnAs.get(checking) : null;

  const pick = selected ? view.drawnAs.get(selected) : null;
  const foot = useMemo<[number, number]>(() => {
    if (!pick) return [1, 1];
    const b = view.blocks.find((x) => x.id === pick);
    return b ? blockFoot(LAYERS[b.layer].kind, b.members.length) : SHAPES[nodeById(topo, pick).kind].foot;
  }, [pick, view, topo]);

  return (
    <Canvas
      orthographic
      dpr={[1, 2]}
      camera={{ near: 0.1, far: 300, position: [0, 40, 70] }}
      onCreated={() => { morph.spread = morph.rise = incident ? 1 : 0; setReady(true); }}
      onPointerMissed={(e) => { if (e.type === 'click' && drag.moved < 5) onSelect(null); }}
    >
      <color attach="background" args={['#07090d']} />
      <fog attach="fog" args={['#07090d', 75, 125]} />
      <ambientLight intensity={0.7} />
      <directionalLight position={[8, 20, 12]} intensity={1.6} color="#e6eef8" />
      <Rig incident={incident} shot={shot} frame={frame} insets={insets} onClose={setClose} />
      <Grid position={[0, -0.8, 0]} args={[60, 60]} cellSize={1} sectionSize={5} cellColor="#10161f" sectionColor="#1d2733" fadeDistance={130} fadeStrength={2} infiniteGrid />
      {ready && <Plates lay={lay} hidden={hidden} folded={folded} autoFolded={view.autoFolded} onFold={onFold} />}
      <Links wires={wires} incident={incident} />
      {ready &&
        topo.nodes.map((n) => {
          const h = health.get(n.id)!;
          return (
            <Node
              key={n.id}
              node={n}
              level={h.level}
              deviation={Math.round(h.deviation * 50) / 50}
              symptom={h.symptom}
              change={changes.get(n.id) ?? null}
              present={view.drawnAs.get(n.id) === n.id}
              dim={dim(n.id)}
              focus={n.id === selected || n.id === hovered}
              tagged={neighbours.has(n.id)}
              named={close || roots.has(n.id)}
              onSelect={onSelect}
              onHover={onHover}
            />
          );
        })}
      {ready &&
        view.blocks.map((b) => (
          <Block
            key={b.id}
            id={b.id}
            group={b.group}
            kind={LAYERS[b.layer].kind}
            count={b.members.length}
            level={b.level}
            deviation={Math.round(b.deviation * 50) / 50}
            symptom={b.symptom}
            origins={b.origins.map((o) => nameOf(topo, o)).join(', ')}
            abnormal={b.abnormal}
            dark={b.dark}
            dim={blockDim(b.members, b.id)}
            openable={!view.autoFolded.has(b.group)}
            onOpen={onFold}
          />
        ))}
      {ready && marks.map((m) => <Mark key={m.target} {...m} />)}
      {ready && scanning && <Scan key={scanning} target={scanning} {...footing(scanning)} />}
      {ready && pick && <Reticle key={pick} id={pick} foot={foot} />}
      <EffectComposer>
        <Bloom mipmapBlur intensity={0.75} luminanceThreshold={0.38} luminanceSmoothing={0.2} />
        <Vignette offset={0.25} darkness={0.55} />
      </EffectComposer>
    </Canvas>
  );
}
