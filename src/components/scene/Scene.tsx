import { Environment, Grid, Lightformer } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { Bloom, EffectComposer, Noise, SMAA, Vignette } from '@react-three/postprocessing';
import { BlendFunction } from 'postprocessing';
import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { ROLE_RANK, type Claim } from '../../lib/findings.ts';
import { isAbnormal, type HealthMap, type Snapshot } from '../../lib/health.ts';
import { LAYERS, nameOf, nodeById, reach, type Topology } from '../../lib/topology.ts';
import type { GroupBy, Projection } from '../../lib/view.ts';
import { Block, Reticle, blockFoot } from './Blocks.tsx';
import { Mark, Scan, type MarkProps } from './Claims.tsx';
import type { Opener } from '../ui/Source.tsx';
import { LinkTip, type Sample } from './LinkTip.tsx';
import { Links, type WireState } from './Links.tsx';
import { Node, SHAPES } from './Nodes.tsx';
import { Plates } from './Plates.tsx';
import { DECAL, SOFT } from './shapes.ts';
import { Rig, type Frame, type Shot } from './Rig.tsx';
import { aim, drag, layout, morph } from './layout.ts';

interface Props {
  topo: Topology;
  incident: boolean;
  health: HealthMap;
  /** what Grafana said, and when it was read: hovering a link shows its rate and lag */
  snap: Snapshot;
  sample: Sample;
  open: Opener;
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

export function Scene({ topo, incident, health, snap, sample, open, by, folded, view, roots, changes, selected, hovered, hidden, claims, checking, shot, insets, onSelect, onHover, onFold }: Props) {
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
          style: b.style,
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

  // a hovered link's numbers; a folded end is named by its group and layer, or its engine
  const tipFor = useCallback((id: string, pinned: boolean) => {
    const bundle = view.bundles.find((b) => b.id === id);
    if (!bundle) return null;
    const endName = (drawn: string) => {
      const block = view.blocks.find((x) => x.id === drawn);
      return block ? (block.label ?? `${block.group} ${LAYERS[block.layer].name.toLowerCase()}`) : nameOf(topo, drawn);
    };
    return <LinkTip bundle={bundle} topo={topo} snap={snap} health={health} sample={sample} endName={endName} open={open} pinned={pinned} />;
  }, [view, topo, snap, health, sample.live, sample.at, sample.every, open]);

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
      gl={{ antialias: false, powerPreference: 'high-performance', stencil: false }}
      camera={{ near: 0.1, far: 300, position: [0, 40, 70] }}
      onCreated={({ raycaster }) => {
        morph.spread = morph.rise = incident ? 1 : 0;
        // links are a pixel or two wide: let the pointer find them from a few pixels away
        (raycaster.params as { Line2?: { threshold: number } }).Line2 = { threshold: 8 };
        setReady(true);
      }}
      onPointerMissed={(e) => { if (e.type === 'click' && drag.moved < 5) onSelect(null); }}
    >
      <color attach="background" args={['#06080c']} />
      <fog attach="fog" args={['#06080c', 80, 135]} />
      {/* reflections for the steel: a studio of soft panels, rendered once, no image to fetch */}
      <Environment resolution={256} frames={1}>
        <Lightformer form="rect" intensity={1.6} color="#e9f0f8" position={[0, 14, 2]} rotation-x={Math.PI / 2} scale={[40, 14, 1]} />
        <Lightformer form="rect" intensity={2.4} color="#cfe0f2" position={[-6, 5, -16]} scale={[46, 2.2, 1]} />
        <Lightformer form="rect" intensity={0.9} color="#9fb4cc" position={[-18, 4, 6]} rotation-y={Math.PI / 2} scale={[30, 5, 1]} />
        <Lightformer form="rect" intensity={0.5} color="#ffffff" position={[18, 3, 8]} rotation-y={-Math.PI / 2} scale={[20, 3, 1]} />
      </Environment>
      <ambientLight intensity={0.22} />
      <hemisphereLight args={['#c6d6ea', '#05070a', 0.5]} />
      <directionalLight position={[10, 24, 14]} intensity={1.35} color="#eef4fb" />
      <directionalLight position={[-16, 8, -12]} intensity={0.5} color="#8fb0d4" />
      <Rig incident={incident} shot={shot} frame={frame} insets={insets} onClose={setClose} />
      {/* a pool of light under the map, so it floats over something */}
      <mesh geometry={DECAL} position={[0, -0.82, 0]} scale={[lay.width * 1.5, 1, lay.width * 0.9]} raycast={() => null} renderOrder={-3}>
        <meshBasicMaterial map={SOFT} color="#1a2738" transparent opacity={0.85} depthWrite={false} toneMapped={false} />
      </mesh>
      <Grid position={[0, -0.8, 0]} args={[60, 60]} cellSize={1} sectionSize={5} cellThickness={0.6} sectionThickness={1} cellColor="#0f151d" sectionColor="#1c2632" fadeDistance={120} fadeStrength={2.4} infiniteGrid />
      {ready && <Plates lay={lay} hidden={hidden} folded={folded} autoFolded={view.autoFolded} onFold={onFold} />}
      <Links wires={wires} incident={incident} tipFor={tipFor} />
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
            label={b.label}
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
      <EffectComposer multisampling={0}>
        <SMAA />
        <Bloom mipmapBlur intensity={0.85} luminanceThreshold={0.3} luminanceSmoothing={0.22} radius={0.7} />
        <Noise premultiply blendFunction={BlendFunction.SCREEN} opacity={0.035} />
        <Vignette offset={0.22} darkness={0.6} />
      </EffectComposer>
    </Canvas>
  );
}
