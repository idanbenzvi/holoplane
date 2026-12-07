import { Grid } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { Bloom, EffectComposer, Vignette } from '@react-three/postprocessing';
import { useMemo, useState } from 'react';
import { isAbnormal, type HealthMap } from '../../lib/health.ts';
import { reach, type Topology } from '../../lib/topology.ts';
import { Links, type LinkState } from './Links.tsx';
import { Node } from './Nodes.tsx';
import { Plates } from './Plates.tsx';
import { Rig, type View } from './Rig.tsx';
import { drag, layout, morph } from './layout.ts';

interface Props {
  topo: Topology;
  incident: boolean;
  health: HealthMap;
  /** origins of the current trouble: always named */
  roots: Set<string>;
  /** node id → latest deploy or migration */
  changes: Map<string, string>;
  selected: string | null;
  hovered: string | null;
  hidden: Set<number>;
  view: View;
  insets: [number, number];
  onSelect: (id: string | null) => void;
  onHover: (id: string | null) => void;
}

export function Scene({ topo, incident, health, roots, changes, selected, hovered, hidden, view, insets, onSelect, onHover }: Props) {
  // <Html> labels mounted before the canvas connects its events are lost, so wait for it
  const [ready, setReady] = useState(false);
  const [close, setClose] = useState(false);
  const lay = useMemo(() => layout(topo), [topo]);
  const slot = lay.slots;
  const family = useMemo(
    () => (selected ? new Set([selected, ...reach(topo, selected, 'causes'), ...reach(topo, selected, 'effects')]) : null),
    [topo, selected],
  );
  const neighbours = useMemo(
    () => new Set(selected ? topo.links.flatMap((l) => (l.from === selected ? [l.to] : l.to === selected ? [l.from] : [])) : []),
    [topo, selected],
  );
  const muted = (id: string) => !incident && hidden.has(slot.get(id)!.l);
  const dim = (id: string) => muted(id) || (family !== null && !family.has(id));
  const states = useMemo<LinkState[]>(
    () =>
      topo.links.map((link) => {
        const hot = isAbnormal(health.get(link.from)) && isAbnormal(health.get(link.to));
        return {
          link,
          lit: family !== null && family.has(link.from) && family.has(link.to),
          dim: dim(link.from) || dim(link.to),
          hot,
          crit: hot && (health.get(link.from)!.level === 'crit' || health.get(link.to)!.level === 'crit'),
        };
      }),
    [topo, family, hidden, incident, health],
  );

  return (
    <Canvas
      orthographic
      dpr={[1, 2]}
      camera={{ near: 0.1, far: 300, position: [0, 40, 70] }}
      onCreated={() => { morph.spread = morph.rise = incident ? 1 : 0; setReady(true); }}
      onPointerMissed={(e) => { if (e.type === 'click' && drag.moved < 5) onSelect(null); }}
    >
      <color attach="background" args={['#060a12']} />
      <fog attach="fog" args={['#060a12', 75, 125]} />
      <ambientLight intensity={0.7} />
      <directionalLight position={[8, 20, 12]} intensity={1.6} color="#cfe6ff" />
      <Rig incident={incident} view={view} insets={insets} lay={lay} onClose={setClose} />
      <Grid position={[0, -0.8, 0]} args={[60, 60]} cellSize={1} sectionSize={5} cellColor="#0f1d33" sectionColor="#1a3052" fadeDistance={130} fadeStrength={2} infiniteGrid />
      {ready && <Plates lay={lay} hidden={hidden} />}
      <Links states={states} slot={slot} incident={incident} />
      {ready &&
        topo.nodes.map((n) => {
          const h = health.get(n.id)!;
          return (
            <Node
              key={n.id}
              node={n}
              slot={slot.get(n.id)!}
              level={h.level}
              deviation={Math.round(h.deviation * 50) / 50}
              symptom={h.symptom}
              change={changes.get(n.id) ?? null}
              dim={dim(n.id)}
              focus={n.id === selected || n.id === hovered}
              tagged={neighbours.has(n.id)}
              named={close || roots.has(n.id)}
              onSelect={onSelect}
              onHover={onHover}
            />
          );
        })}
      <EffectComposer>
        <Bloom mipmapBlur intensity={0.75} luminanceThreshold={0.38} luminanceSmoothing={0.2} />
        <Vignette offset={0.25} darkness={0.55} />
      </EffectComposer>
    </Canvas>
  );
}
