import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import { EdgesGeometry, PlaneGeometry, type Group, type LineBasicMaterial, type MeshBasicMaterial } from 'three';
import { LAYERS } from '../../lib/topology.ts';
import { LIFT, lerp, morph, type Layout } from './layout.ts';

function Plate({ position, width, depth, show }: { position: [number, number, number]; width: number; depth: number; show: (spread: number) => number }) {
  const fill = useRef<MeshBasicMaterial>(null);
  const edge = useRef<LineBasicMaterial>(null);
  const geo = useMemo(() => {
    const plane = new PlaneGeometry(width, depth).rotateX(-Math.PI / 2);
    return { plane, edges: new EdgesGeometry(plane) };
  }, [width, depth]);
  useFrame(() => {
    const k = show(morph.spread);
    if (fill.current) fill.current.opacity = 0.13 * k;
    if (edge.current) edge.current.opacity = 0.55 * k;
  });
  return (
    <group position={position}>
      <mesh geometry={geo.plane} raycast={() => null}>
        <meshBasicMaterial ref={fill} color="#2f63a8" transparent depthWrite={false} />
      </mesh>
      <lineSegments geometry={geo.edges} raycast={() => null}>
        <lineBasicMaterial ref={edge} color="#4f86cf" transparent />
      </lineSegments>
    </group>
  );
}

function Title({ children, at, className }: { children: string; at: (spread: number) => [number, number, number]; className: string }) {
  const ref = useRef<Group>(null);
  useFrame(() => ref.current?.position.set(...at(morph.spread)));
  return (
    <group ref={ref}>
      <Html center zIndexRange={[4, 0]} style={{ pointerEvents: 'none' }}>
        <div className={className}>{children}</div>
      </Html>
    </group>
  );
}

const floors = (spread: number) => Math.max(0, 1 - spread * 2);
const ground = (spread: number) => Math.max(0, spread * 2 - 1);

export function Plates({ lay, hidden }: { lay: Layout; hidden: Set<number> }) {
  return (
    <>
      {lay.domains.map((d) => (
        <group key={d.name}>
          {LAYERS.map((layer, l) => (
            <Plate
              key={layer.kind}
              position={[d.x, l * LIFT - 0.02, 0]}
              width={d.width}
              depth={lay.floorDepth}
              show={(s) => floors(s) * (hidden.has(l) ? 0.2 : 1)}
            />
          ))}
          <Plate position={[d.x, -0.03, 0]} width={d.width} depth={lay.groundDepth} show={ground} />
          <Title className="title-domain" at={(s) => [d.x, 0, lerp(lay.floorDepth / 2 + 1.1, lay.groundDepth / 2 + 0.9, s)]}>
            {d.name}
          </Title>
        </group>
      ))}
      {LAYERS.map((layer, l) => (
        <Title key={layer.kind} className="title-layer" at={(s) => [-lay.width / 2 - 0.7, lerp(l * LIFT, 0, s), lerp(0, lay.bands[l].z, s)]}>
          {layer.name}
        </Title>
      ))}
    </>
  );
}
