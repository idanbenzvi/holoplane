import { Grid } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { Bloom, EffectComposer, Vignette } from '@react-three/postprocessing';
import { useMemo, useState } from 'react';
import { origins } from '../../lib/health.ts';
import { reach, type Topology } from '../../lib/topology.ts';
import { Links, type LinkState } from './Links.tsx';
import { Node } from './Nodes.tsx';
import { Plates } from './Plates.tsx';
import { Rig, type View } from './Rig.tsx';
import { DOMAIN_STEP, drag, morph, slots } from './layout.ts';

interface Props {
  topo: Topology;
  incident: boolean;
  t: number;
  selected: string | null;
  hovered: string | null;
  hidden: Set<number>;
  view: View;
  insets: [number, number];
  onSelect: (id: string | null) => void;
  onHover: (id: string | null) => void;
}

export function Scene({ topo, incident, t, selected, hovered, hidden, view, insets, onSelect, onHover }: Props) {
  // <Html> labels mounted before the canvas connects its events are lost, so wait for it
  const [ready, setReady] = useState(false);
  const [close, setClose] = useState(false);
  const roots = new Set(origins(topo, t).map((o) => o.id));
  const slot = useMemo(() => slots(topo), [topo]);
  const family = useMemo(
    () => (selected ? new Set([selected, ...reach(topo, selected, 'causes'), ...reach(topo, selected, 'effects')]) : null),
    [topo, selected],
  );
  const muted = (id: string) => !incident && hidden.has(slot.get(id)!.l);
  const dim = (id: string) => muted(id) || (family !== null && !family.has(id));
  const states = useMemo<LinkState[]>(
    () => topo.links.map((link) => ({
      link,
      lit: family !== null && family.has(link.from) && family.has(link.to),
      dim: dim(link.from) || dim(link.to),
    })),
    [topo, family, hidden, incident],
  );

  return (
    <Canvas
      orthographic
      dpr={[1, 2]}
      camera={{ near: 0.1, far: 300, position: [0, 40, 70] }}
      onCreated={() => { morph.mix = incident ? 1 : 0; setReady(true); }}
      onPointerMissed={(e) => { if (e.type === 'click' && drag.moved < 5) onSelect(null); }}
    >
      <color attach="background" args={['#060a12']} />
      <fog attach="fog" args={['#060a12', 75, 125]} />
      <ambientLight intensity={0.7} />
      <directionalLight position={[8, 20, 12]} intensity={1.6} color="#cfe6ff" />
      {/* seen from above, stacked floors hide each other, so Top always unfolds the map */}
      <Rig incident={incident || view.preset === 'top'} view={view} insets={insets} width={topo.domains.length * DOMAIN_STEP + 6} onClose={setClose} />
      <Grid position={[0, -0.8, 0]} args={[60, 60]} cellSize={1} sectionSize={5} cellColor="#0f1d33" sectionColor="#1a3052" fadeDistance={130} fadeStrength={2} infiniteGrid />
      {ready && <Plates domains={topo.domains} hidden={hidden} />}
      <Links states={states} slot={slot} t={t} incident={incident} />
      {ready && topo.nodes.map((n) => (
        <Node
          key={n.id}
          node={n}
          slot={slot.get(n.id)!}
          t={t}
          dim={dim(n.id)}
          focus={n.id === selected || n.id === hovered}
          tagged={selected !== null && topo.links.some((l) => (l.from === selected && l.to === n.id) || (l.to === selected && l.from === n.id))}
          onSelect={onSelect}
          onHover={onHover}
          named={close || roots.has(n.id)}
        />
      ))}
      <EffectComposer>
        <Bloom mipmapBlur intensity={0.75} luminanceThreshold={0.38} luminanceSmoothing={0.2} />
        <Vignette offset={0.25} darkness={0.55} />
      </EffectComposer>
    </Canvas>
  );
}
