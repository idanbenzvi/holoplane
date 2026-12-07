import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useRef, type ReactNode } from 'react';
import { EdgesGeometry, PlaneGeometry, type Group, type LineBasicMaterial, type MeshBasicMaterial } from 'three';
import { LAYERS } from '../../lib/topology.ts';
import { LIFT, bandNow, frameNow, groupNow, lerp, morph, type Layout } from './layout.ts';
import { NO_HIT } from './Nodes.tsx';

// One unit plane, scaled to each plate, so plates can glide and resize with their group.
const PLANE = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const EDGES = new EdgesGeometry(PLANE);

function Plate({ group, y, floor, show }: { group: string; y: number; floor: boolean; show: (spread: number) => number }) {
  const ref = useRef<Group>(null);
  const fill = useRef<MeshBasicMaterial>(null);
  const edge = useRef<LineBasicMaterial>(null);
  const shown = useRef(0);
  useFrame((_, dt) => {
    const g = groupNow(group), f = frameNow();
    if (!ref.current || !g || !f) return;
    shown.current = Math.min(1, shown.current + dt * 2.5);
    ref.current.position.set(g.x, y, 0);
    ref.current.scale.set(g.width, 1, floor ? f.floorDepth : f.groundDepth);
    const k = show(morph.spread) * shown.current;
    if (fill.current) fill.current.opacity = 0.11 * k;
    if (edge.current) edge.current.opacity = 0.5 * k;
  });
  return (
    <group ref={ref}>
      <mesh geometry={PLANE} raycast={NO_HIT}>
        <meshBasicMaterial ref={fill} color="#3d4d63" transparent opacity={0} depthWrite={false} />
      </mesh>
      <lineSegments geometry={EDGES} raycast={NO_HIT}>
        <lineBasicMaterial ref={edge} color="#66788f" transparent opacity={0} />
      </lineSegments>
    </group>
  );
}

function Title({ children, at }: { children: ReactNode; at: (spread: number) => [number, number, number] | null }) {
  const ref = useRef<Group>(null);
  useFrame(() => {
    const p = at(morph.spread);
    if (p) ref.current?.position.set(...p);
  });
  return (
    <group ref={ref}>
      <Html center zIndexRange={[6, 0]}>{children}</Html>
    </group>
  );
}

const floors = (spread: number) => Math.max(0, 1 - spread * 2);
const ground = (spread: number) => Math.max(0, spread * 2 - 1);

interface Props {
  lay: Layout;
  hidden: Set<number>;
  /** folded by hand */
  folded: Set<string>;
  /** folded because the incident view does not touch them */
  autoFolded: Set<string>;
  onFold: (group: string) => void;
}

export function Plates({ lay, hidden, folded, autoFolded, onFold }: Props) {
  return (
    <>
      {lay.groups.map((g) => {
        const auto = autoFolded.has(g.name);
        const open = !folded.has(g.name) && !auto;
        return (
          <group key={g.name}>
            {LAYERS.map((layer, l) => (
              <Plate key={layer.kind} group={g.name} y={l * LIFT - 0.02} floor show={(s) => floors(s) * (hidden.has(l) ? 0.2 : 1)} />
            ))}
            <Plate group={g.name} y={-0.03} floor={false} show={ground} />
            <Title
              at={(s) => {
                const p = groupNow(g.name), f = frameNow();
                return p && f ? [p.x, 0, lerp(f.floorDepth / 2 + 1.1, f.groundDepth / 2 + 0.9, s)] : null;
              }}
            >
              {auto ? (
                <span className="title-group title-auto" title="Not touched by this incident">{g.name}<i>{g.count}</i></span>
              ) : (
                <button className="title-group" aria-expanded={open} title={open ? `Fold ${g.name} into blocks` : `Unfold ${g.name}`} onClick={() => onFold(g.name)}>
                  <b aria-hidden="true">{open ? '−' : '+'}</b>{g.name}<i>{g.count}</i>
                </button>
              )}
            </Title>
          </group>
        );
      })}
      {LAYERS.map((layer, l) => (
        <Title
          key={layer.kind}
          at={(s) => {
            const f = frameNow(), b = bandNow(l);
            return f && b ? [-f.width / 2 - 0.9, lerp(l * LIFT, 0, s), lerp(0, b.z, s)] : null;
          }}
        >
          <span className="title-layer">{layer.name}</span>
        </Title>
      ))}
    </>
  );
}
