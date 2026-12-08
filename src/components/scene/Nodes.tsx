import { Html } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { memo, useMemo, useRef } from 'react';
import { AdditiveBlending, Color, Mesh, type Group, type MeshBasicMaterial, type MeshStandardMaterial } from 'three';
import { COLOR, ICON, type Level, type Symptom } from '../../lib/health.ts';
import { transportOf, type TopoNode } from '../../lib/topology.ts';
import { lerp, morph, place, slotNow } from './layout.ts';
import { DECAL, KITS, MANAGED_RING, QUEUE, SOFT } from './shapes.ts';

// Shape encodes kind; height and the state colour encode state. A healthy node is dark machined steel with cyan line
// work; an alerting one is painted in its state colour, its roof lit, and it throws a pool of that colour on the floor.
// No data is grey and unlit. The colours mean state only.
//
// The composer renders without tone mapping, so anything brighter than 1 clips, and amber clipped turns yellow. State
// surfaces therefore stay below 1, and the glow comes from bloom and the floor pools.
export const SHAPES = KITS;
export const FILL: Partial<Record<Level, string>> = { ok: '#1c2734', unknown: '#2e343d' };
/** Incident height: a sliver at the mean, full height at eight times worse. */
export const riseOf = (deviation: number) => 0.16 + deviation * 3.4;
export const NO_HIT = () => null;
export const STEEL_DARK = '#0a1018';

const shades = new Map<string, string>();
/** The same hue, darker: a state colour in shadow. */
const shade = (color: string, k: number) => {
  const key = `${color}${k}`;
  if (!shades.has(key)) shades.set(key, `#${new Color(color).multiplyScalar(k).getHexString()}`);
  return shades.get(key)!;
};

/** How a node looks in each state: body, roof light, outline and roof marks. */
export function look(level: Level) {
  const color = COLOR[level];
  if (level === 'warn' || level === 'crit') {
    return { body: shade(color, 0.62), bodyGlow: 0.16, metal: 0.3, rough: 0.46, lid: '#000000', lidGlow: 0.9, edge: color, edgeOpacity: 0.9, mark: '#fff4ea', markOpacity: 0.55 };
  }
  if (level === 'unknown') {
    return { body: FILL.unknown!, bodyGlow: 0, metal: 0.2, rough: 0.72, lid: '#3a414b', lidGlow: 0, edge: color, edgeOpacity: 0.6, mark: color, markOpacity: 0.55 };
  }
  return { body: FILL.ok!, bodyGlow: 0, metal: 0.55, rough: 0.36, lid: '#16212c', lidGlow: 0.07, edge: color, edgeOpacity: 0.4, mark: color, markOpacity: 0.85 };
}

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
  const cap = useRef<Group>(null);
  const tag = useRef<Group>(null);
  const bodyMat = useRef<MeshStandardMaterial>(null);
  const lidMat = useRef<MeshStandardMaterial>(null);
  const pool = useRef<MeshBasicMaterial>(null);
  const kit = node.kind === 'topic' && transportOf(node) !== 'kafka' ? QUEUE : KITS[node.kind];
  const height = useRef(kit.h);
  const shown = useRef(present ? 1 : 0);
  const color = COLOR[level];
  const alarm = level === 'warn' || level === 'crit';
  const l = look(level);
  const phase = useMemo(() => Math.random() * 6, []);
  const fade = (dim ? 0.1 : 1) * (node.external ? 0.3 : 1);
  const poolSize = Math.max(...kit.foot) * (alarm ? 3.1 : 1.75);

  useFrame(({ clock }, dt) => {
    const g = group.current, m = body.current, s = slotNow(node.id);
    if (!g || !m || !s) return;
    shown.current = lerp(shown.current, present ? 1 : 0, 1 - Math.exp(-dt * 9));
    g.visible = shown.current > 0.01;
    if (!g.visible) return;
    g.position.set(...place(s, morph.spread));
    g.scale.setScalar(shown.current);
    const want = lerp(kit.h, riseOf(deviation), morph.rise);
    height.current = lerp(height.current, want, 1 - Math.exp(-dt * 8));
    m.scale.y = height.current;
    cap.current?.position.set(0, height.current, 0);
    tag.current?.position.set(0, height.current + kit.lidHeight + 0.38, 0);
    // a critical node breathes; a warning holds steady. Never above 1: see the note at the top.
    const beat = level === 'crit' ? 0.5 + 0.5 * Math.sin(clock.elapsedTime * 3 + phase) : 1;
    if (bodyMat.current) bodyMat.current.emissiveIntensity = l.bodyGlow * (alarm ? 0.6 + beat * 0.4 : 1);
    if (lidMat.current) lidMat.current.emissiveIntensity = l.lidGlow * (alarm ? 0.72 + beat * 0.28 : 1);
    if (pool.current) pool.current.opacity = fade * (alarm ? 0.3 + beat * 0.22 : 0.55);
  });

  const over = (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); onHover(node.id); document.body.style.cursor = 'pointer'; };
  const out = () => { onHover(null); document.body.style.cursor = ''; };
  const show = present && !dim && (tagged || focus || level !== 'ok');
  const full = named || tagged || focus;
  const icon = level === 'unknown' ? ICON.unknown : alarm && symptom ? ICON[symptom] : null;
  const hit = present ? Mesh.prototype.raycast : NO_HIT;
  const click = (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); if (e.delta < 5) onSelect(node.id); };
  const edge = focus ? '#ffffff' : l.edge;

  return (
    <group ref={group}>
      {/* a contact shadow, or the light an alerting node throws on its floor */}
      <mesh geometry={DECAL} scale={[poolSize, 1, poolSize * (node.kind === 'topic' ? 0.7 : 1)]} position={[0, 0.012, 0]} raycast={NO_HIT} renderOrder={-1}>
        <meshBasicMaterial
          key={alarm ? 'light' : 'shadow'}
          ref={pool}
          map={SOFT}
          color={alarm ? color : '#000000'}
          transparent
          depthWrite={false}
          blending={alarm ? AdditiveBlending : undefined}
          toneMapped={false}
          polygonOffset
          polygonOffsetFactor={-2}
        />
      </mesh>
      {node.managed && (
        <lineSegments geometry={MANAGED_RING[node.kind]} raycast={NO_HIT}>
          <lineBasicMaterial color="#c9d3de" transparent opacity={dim ? 0.06 : 0.62} toneMapped={false} depthWrite={false} />
        </lineSegments>
      )}
      <mesh geometry={kit.plinth} raycast={NO_HIT}>
        <meshStandardMaterial color={STEEL_DARK} metalness={0.7} roughness={0.42} transparent opacity={fade} depthWrite={!dim} />
      </mesh>
      <mesh ref={body} geometry={kit.body} raycast={hit} onPointerOver={over} onPointerOut={out} onClick={click}>
        <meshStandardMaterial
          ref={bodyMat}
          color={l.body}
          emissive={color}
          emissiveIntensity={l.bodyGlow}
          metalness={l.metal}
          roughness={l.rough}
          transparent
          opacity={fade}
          depthWrite={!dim}
        />
        <lineSegments geometry={kit.edges} raycast={NO_HIT}>
          <lineBasicMaterial color={edge} transparent opacity={(dim ? 0.12 : focus ? 0.95 : l.edgeOpacity) * (node.external ? 0.5 : 1)} toneMapped={false} />
        </lineSegments>
      </mesh>
      <group ref={cap}>
        <mesh geometry={kit.lid} raycast={hit} onPointerOver={over} onPointerOut={out} onClick={click}>
          <meshStandardMaterial ref={lidMat} color={l.lid} emissive={color} emissiveIntensity={l.lidGlow} metalness={alarm ? 0 : 0.6} roughness={alarm ? 0.9 : 0.3} transparent opacity={fade} depthWrite={!dim} />
        </mesh>
        {kit.trim && (
          <mesh geometry={kit.trim} raycast={NO_HIT}>
            <meshStandardMaterial color="#9fb0c4" metalness={0.9} roughness={0.25} transparent opacity={fade} />
          </mesh>
        )}
        {kit.mark && (
          <lineSegments geometry={kit.mark} raycast={NO_HIT}>
            <lineBasicMaterial color={focus ? '#ffffff' : l.mark} transparent opacity={(dim ? 0.1 : l.markOpacity) * (node.external ? 0.5 : 1)} toneMapped={false} />
          </lineSegments>
        )}
      </group>
      <group ref={tag}>
        {show && (
          <Html center zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
            <div className={`tag tag-${level}`}>
              {change && full && <span className="tag-deploy">◆ {change}</span>}
              {node.managed && focus && <span className="tag-managed">{node.managed}</span>}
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
