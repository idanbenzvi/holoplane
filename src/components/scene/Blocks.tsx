import { Html, Line } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { memo, useMemo, useRef } from 'react';
import { BoxGeometry, BufferGeometry, EdgesGeometry, Float32BufferAttribute, Mesh, type Group } from 'three';
import { COLOR, ICON, type Level, type Symptom } from '../../lib/health.ts';
import type { NodeKind } from '../../lib/topology.ts';
import { lerp, morph, place, slotNow } from './layout.ts';
import { FILL, NO_HIT, SHAPES, riseOf } from './Nodes.tsx';

// A folded group: one block per layer, a stack of slabs so it never reads as a single node.
const BOX = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const SLABS = (() => {
  const edges = new EdgesGeometry(BOX).getAttribute('position').array as Float32Array;
  const rings: number[] = [];
  for (const y of [1 / 3, 2 / 3]) {
    const c = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
    c.forEach(([x, z], i) => rings.push(x, y, z, ...[c[(i + 1) % 4][0], y, c[(i + 1) % 4][1]]));
  }
  return new BufferGeometry().setAttribute('position', new Float32BufferAttribute([...edges, ...rings], 3));
})();

/** Footprint grows with the number of members, up to what a folded group's width holds. */
export const blockFoot = (kind: NodeKind, count: number): [number, number] => [Math.min(2.6, 0.9 + 0.38 * Math.sqrt(count)), kind === 'topic' ? 0.6 : 1];

interface Props {
  id: string;
  group: string;
  kind: NodeKind;
  count: number;
  level: Level;
  deviation: number;
  symptom: Symptom | null;
  /** names of the origins inside, never hidden by a fold */
  origins: string;
  abnormal: number;
  dark: number;
  dim: boolean;
  /** folded by hand, so a click unfolds it; a group folded by the incident view stays folded */
  openable: boolean;
  onOpen: (group: string) => void;
}

export const Block = memo(function Block({ id, group, kind, count, level, deviation, symptom, origins, abnormal, dark, dim, openable, onOpen }: Props) {
  const ref = useRef<Group>(null);
  const body = useRef<Mesh>(null);
  const tag = useRef<Group>(null);
  const height = useRef(SHAPES[kind].h * 1.25);
  const shown = useRef(0);
  const [w, d] = blockFoot(kind, count);
  const color = COLOR[level];
  const alarm = level === 'warn' || level === 'crit';

  useFrame((_, dt) => {
    const g = ref.current, m = body.current, s = slotNow(id);
    if (!g || !m || !s) return;
    shown.current = lerp(shown.current, 1, 1 - Math.exp(-dt * 7));
    g.position.set(...place(s, morph.spread));
    g.scale.setScalar(shown.current);
    height.current = lerp(height.current, lerp(SHAPES[kind].h * 1.25, riseOf(deviation), morph.rise), 1 - Math.exp(-dt * 8));
    m.scale.set(w, height.current, d);
    tag.current?.position.set(0, height.current + 0.4, 0);
  });

  return (
    <group ref={ref}>
      <mesh
        ref={body}
        geometry={BOX}
        raycast={openable ? Mesh.prototype.raycast : NO_HIT}
        onPointerOver={(e) => { e.stopPropagation(); if (openable) document.body.style.cursor = 'pointer'; }}
        onPointerOut={() => { document.body.style.cursor = ''; }}
        onClick={(e) => { e.stopPropagation(); if (e.delta < 5) { document.body.style.cursor = ''; onOpen(group); } }}
      >
        <meshStandardMaterial color={FILL[level] ?? color} emissive={color} emissiveIntensity={alarm ? 0.45 : 0.03} metalness={0.35} roughness={0.45} transparent opacity={dim ? 0.1 : 0.8} depthWrite={!dim} />
        <lineSegments geometry={SLABS} raycast={NO_HIT}>
          <lineBasicMaterial color={color} transparent opacity={dim ? 0.12 : level === 'unknown' ? 0.5 : 0.85} toneMapped={false} />
        </lineSegments>
      </mesh>
      <group ref={tag}>
        {!dim && (
          <Html center zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
            <div className={`tag tag-block tag-${level}`}>
              {origins && <span className="tag-origin"><b style={{ color }}>{symptom ? ICON[symptom] : ''}</b> {origins}</span>}
              <span>
                {count}
                {abnormal > 0 && <em style={{ color }}> · {abnormal} abnormal</em>}
                {dark > 0 && <em className="muted"> · {dark} no data</em>}
              </span>
            </div>
          </Html>
        )}
      </group>
    </group>
  );
});

/** Corner brackets that close in on the selection: the one lock-on moment in the scene. */
export function Reticle({ id, foot }: { id: string; foot: [number, number] }) {
  const ref = useRef<Group>(null);
  const start = useRef<number | null>(null);
  const still = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const points = useMemo(() => {
    const a = foot[0] / 2 + 0.28, b = foot[1] / 2 + 0.28, arm = 0.32;
    const out: [number, number, number][] = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx * a, z = sz * b;
      out.push([x, 0, z], [x - sx * arm, 0, z], [x, 0, z], [x, 0, z - sz * arm]);
    }
    return out;
  }, [foot]);

  useFrame(({ clock }) => {
    const g = ref.current, s = slotNow(id);
    if (!g || !s) return;
    if (start.current === null) start.current = clock.elapsedTime;
    const k = still ? 1 : Math.min(1, (clock.elapsedTime - start.current) / 0.38);
    const e = 1 - (1 - k) ** 3;
    g.position.set(...place(s, morph.spread));
    g.position.y += 0.04;
    g.scale.setScalar(lerp(2.6, 1, e));
    g.rotation.y = lerp(Math.PI / 4, 0, e);
  });

  return (
    <group ref={ref}>
      <Line points={points} segments color="#f4f7fb" lineWidth={1.6} transparent opacity={0.95} depthTest={false} renderOrder={10} />
    </group>
  );
}
