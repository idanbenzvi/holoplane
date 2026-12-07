import { Html, Line } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { memo, useMemo, useRef } from 'react';
import type { Group } from 'three';
import type { Line2 } from 'three-stdlib';
import { ROLE_LABEL, type Confidence, type Role } from '../../lib/findings.ts';
import { lerp, morph, place, slotNow } from './layout.ts';
import { riseOf } from './Nodes.tsx';

// Findings are an agent's claims. They get their own colour, which never means state, and never touch the node's
// own colour, height or label: a claim sits around and above what it is about.
export const CLAIM = '#b49cff';

const STILL = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const circle = (r: number, n = 64) =>
  Array.from({ length: n + 1 }, (_, i) => [Math.cos((i / n) * Math.PI * 2) * r, 0, Math.sin((i / n) * Math.PI * 2) * r] as [number, number, number]);

/** Follows what it marks: a node or a block, at its live position and height. */
function useFollow(target: string, base: number, deviation: number) {
  const ref = useRef<Group>(null);
  const top = useRef<Group>(null);
  const height = useRef(base);
  useFrame((_, dt) => {
    const g = ref.current, s = slotNow(target);
    if (!g || !s) return;
    g.position.set(...place(s, morph.spread));
    height.current = lerp(height.current, lerp(base, riseOf(deviation), morph.rise), 1 - Math.exp(-dt * 8));
    top.current?.position.set(0, height.current + 0.35, 0);
  });
  return { ref, top };
}

export interface MarkProps {
  target: string;
  base: number;
  deviation: number;
  radius: number;
  role: Role;
  confidence: Confidence;
  label: string;
  dim: boolean;
}

export const Mark = memo(function Mark({ target, base, deviation, radius, role, confidence, label, dim }: MarkProps) {
  const { ref, top } = useFollow(target, base, deviation);
  const rings = useRef<Group>(null);
  const born = useRef<number | null>(null);
  const inner = useMemo(() => circle(radius), [radius]);
  const outer = useMemo(() => circle(radius + 0.22), [radius]);
  useFrame(({ clock }) => {
    if (!rings.current) return;
    born.current ??= clock.elapsedTime;
    const k = STILL ? 1 : Math.min(1, (clock.elapsedTime - born.current) / 0.45);
    rings.current.scale.setScalar(lerp(1.7, 1, 1 - (1 - k) ** 3)); // the claim lands
  });
  const opacity = dim ? 0.18 : role === 'effect' ? 0.75 : 0.95;
  return (
    <group ref={ref}>
      <group ref={rings} position={[0, 0.04, 0]}>
        {role !== 'ruled-out' && (
          <Line points={inner} color={CLAIM} lineWidth={role === 'effect' ? 1.2 : 1.8} dashed={role === 'effect'} dashSize={0.16} gapSize={0.1} transparent opacity={opacity} toneMapped={false} />
        )}
        {role === 'cause' && <Line points={outer} color={CLAIM} lineWidth={1.2} dashed dashSize={0.16} gapSize={0.1} transparent opacity={opacity} toneMapped={false} />}
      </group>
      <group ref={top}>
        {role !== 'effect' && !dim && (
          <Html center zIndexRange={[6, 0]} style={{ pointerEvents: 'none' }}>
            <div className={`claim-tag claim-tag-${role}`}>
              <span>{role === 'ruled-out' ? '✕' : '◇'} {label}</span>
              <em>{ROLE_LABEL[role]}{role === 'ruled-out' ? '' : `, ${confidence}`}</em>
            </div>
          </Html>
        )}
      </group>
    </group>
  );
});

/** What the agent is checking right now: a ring that sweeps outward while the investigation runs. */
export function Scan({ target, base, deviation, radius }: Omit<MarkProps, 'role' | 'confidence' | 'label' | 'dim'>) {
  const { ref } = useFollow(target, base, deviation);
  const sweep = useRef<Group>(null);
  const line = useRef<Line2>(null);
  const points = useMemo(() => circle(radius), [radius]);
  useFrame(({ clock }) => {
    if (!sweep.current || !line.current) return;
    const k = STILL ? 0.3 : (clock.elapsedTime % 1.1) / 1.1;
    sweep.current.scale.setScalar(1 + k * 1.1);
    line.current.material.opacity = 1 - k;
  });
  return (
    <group ref={ref}>
      <group ref={sweep} position={[0, 0.05, 0]}>
        <Line ref={line} points={points} color={CLAIM} lineWidth={2.2} transparent opacity={1} toneMapped={false} />
      </group>
    </group>
  );
}
