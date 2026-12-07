import { Html } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { memo, useMemo, useRef } from 'react';
import { BoxGeometry, CylinderGeometry, EdgesGeometry, Mesh, type Group } from 'three';
import { COLOR, ICON, type Level, type Symptom } from '../../lib/health.ts';
import type { NodeKind, TopoNode } from '../../lib/topology.ts';
import { lerp, morph, place, slotNow } from './layout.ts';

// Shape encodes kind. Unit height, standing on y = 0.
const unit = <T extends BoxGeometry | CylinderGeometry>(g: T) => {
  g.translate(0, 0.5, 0);
  return { solid: g, edges: new EdgesGeometry(g, 30) };
};
export const SHAPES: Record<NodeKind, { geo: ReturnType<typeof unit>; h: number; foot: [number, number] }> = {
  store: { geo: unit(new CylinderGeometry(0.52, 0.52, 1, 32)), h: 0.75, foot: [1.04, 1.04] },
  topic: { geo: unit(new BoxGeometry(1.2, 1, 0.5)), h: 0.3, foot: [1.2, 0.5] },
  service: { geo: unit(new BoxGeometry(0.9, 1, 0.9)), h: 0.95, foot: [0.9, 0.9] },
  gateway: { geo: unit(new CylinderGeometry(0.66, 0.66, 1, 8)), h: 0.28, foot: [1.32, 1.32] },
};
export const FILL: Partial<Record<Level, string>> = { ok: '#16283d', unknown: '#252b35' };
/** Incident height: a sliver at the mean, full height at eight times worse. */
export const riseOf = (deviation: number) => 0.16 + deviation * 3.4;
export const NO_HIT = () => null;

interface Props {
  node: TopoNode;
  level: Level;
  /** distance from the Grafana mean, 0..1 */
  deviation: number;
  symptom: Symptom | null;
  /** a recent deploy or migration */
  change: string | null;
  /** drawn: not folded into a block, and not left out of an incident view */
  present: boolean;
  dim: boolean;
  focus: boolean;
  tagged: boolean;
  /** zoomed out, an abnormal node that is not named shows its icon only */
  named: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}

/** Props are plain values, so a node whose state did not change skips the re-render while time plays. */
export const Node = memo(function Node({ node, level, deviation, symptom, change, present, dim, focus, tagged, named, onSelect, onHover }: Props) {
  const group = useRef<Group>(null);
  const body = useRef<Mesh>(null);
  const tag = useRef<Group>(null);
  const shape = SHAPES[node.kind];
  const height = useRef(shape.h);
  const shown = useRef(present ? 1 : 0);
  const color = COLOR[level];
  const alarm = level === 'warn' || level === 'crit';
  const phase = useMemo(() => Math.random() * 6, []);

  useFrame(({ clock }, dt) => {
    const g = group.current, m = body.current, s = slotNow(node.id);
    if (!g || !m || !s) return;
    shown.current = lerp(shown.current, present ? 1 : 0, 1 - Math.exp(-dt * 9));
    g.visible = shown.current > 0.01;
    if (!g.visible) return;
    g.position.set(...place(s, morph.spread));
    g.scale.setScalar(shown.current);
    const want = lerp(shape.h, riseOf(deviation), morph.rise);
    height.current = lerp(height.current, want, 1 - Math.exp(-dt * 8));
    m.scale.y = height.current;
    tag.current?.position.set(0, height.current + 0.35, 0);
    const mat = m.material as unknown as { emissiveIntensity: number };
    mat.emissiveIntensity = !alarm ? (level === 'ok' ? 0.04 : 0) : 0.55 + (level === 'crit' ? 0.3 * Math.sin(clock.elapsedTime * 3 + phase) : 0);
  });

  const over = (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); onHover(node.id); document.body.style.cursor = 'pointer'; };
  const out = () => { onHover(null); document.body.style.cursor = ''; };
  const show = present && !dim && (tagged || focus || level !== 'ok');
  const full = named || tagged || focus;
  const icon = level === 'unknown' ? ICON.unknown : alarm && symptom ? ICON[symptom] : null;

  return (
    <group ref={group}>
      <mesh
        ref={body}
        geometry={shape.geo.solid}
        raycast={present ? Mesh.prototype.raycast : NO_HIT}
        onPointerOver={over}
        onPointerOut={out}
        onClick={(e) => { e.stopPropagation(); if (e.delta < 5) onSelect(node.id); }}
      >
        <meshStandardMaterial
          color={FILL[level] ?? color}
          emissive={color}
          metalness={0.35}
          roughness={0.4}
          transparent
          opacity={(dim ? 0.1 : 1) * (node.external ? 0.25 : alarm ? 0.9 : 0.84)}
          depthWrite={!dim}
        />
        <lineSegments geometry={shape.geo.edges} raycast={NO_HIT}>
          <lineBasicMaterial color={focus ? '#ffffff' : color} transparent opacity={dim ? 0.12 : level === 'unknown' ? 0.5 : 0.9} toneMapped={false} />
        </lineSegments>
      </mesh>
      <group ref={tag}>
        {show && (
          <Html center zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
            <div className={`tag tag-${level}`}>
              {change && full && <span className="tag-deploy">◆ {change}</span>}
              <span>
                {icon && <b style={{ color }}>{icon} </b>}
                {full && node.name}
              </span>
            </div>
          </Html>
        )}
      </group>
    </group>
  );
});
