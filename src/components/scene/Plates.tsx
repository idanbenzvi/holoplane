import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import { EdgesGeometry, PlaneGeometry, type Group, type LineBasicMaterial, type MeshBasicMaterial } from 'three';
import { LAYERS } from '../../lib/demo.ts';
import { DOMAIN_STEP, LIFT, domainX, lerp, morph } from './layout.ts';

function Plate({ position, depth, show }: { position: [number, number, number]; depth: number; show: (mix: number) => number }) {
  const fill = useRef<MeshBasicMaterial>(null);
  const edge = useRef<LineBasicMaterial>(null);
  const geo = useMemo(() => {
    const plane = new PlaneGeometry(4.6, depth).rotateX(-Math.PI / 2);
    return { plane, edges: new EdgesGeometry(plane) };
  }, [depth]);
  useFrame(() => {
    const k = show(morph.mix);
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

function Title({ children, at, className }: { children: string; at: (mix: number) => [number, number, number]; className: string }) {
  const ref = useRef<Group>(null);
  useFrame(() => ref.current?.position.set(...at(morph.mix)));
  return (
    <group ref={ref}>
      <Html center zIndexRange={[4, 0]} style={{ pointerEvents: 'none' }}>
        <div className={className}>{children}</div>
      </Html>
    </group>
  );
}

const floors = (mix: number) => Math.max(0, 1 - mix * 2);
const ground = (mix: number) => Math.max(0, mix * 2 - 1);

export function Plates({ domains, hidden }: { domains: string[]; hidden: Set<number> }) {
  return (
    <>
      {domains.map((name, d) => (
        <group key={name}>
          {LAYERS.map((layer, l) => (
            <Plate key={layer.kind} position={[domainX(d, domains.length), l * LIFT - 0.02, 0]} depth={4.2} show={(m) => floors(m) * (hidden.has(l) ? 0.2 : 1)} />
          ))}
          <Plate position={[domainX(d, domains.length), -0.03, 0]} depth={14.6} show={ground} />
          <Title className="title-domain" at={(m) => [domainX(d, domains.length), 0, lerp(3.2, 8.2, m)]}>{name}</Title>
        </group>
      ))}
      {LAYERS.map((layer, l) => (
        <Title key={layer.kind} className="title-layer" at={(m) => [-(domains.length * DOMAIN_STEP) / 2 - 0.7, lerp(l * LIFT, 0, m), lerp(0, (l - 1.5) * 3.6, m)]}>
          {layer.name}
        </Title>
      ))}
    </>
  );
}
