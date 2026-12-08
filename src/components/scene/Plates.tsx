import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef, type ReactNode } from 'react';
import { Color, PlaneGeometry, ShaderMaterial, Vector2, type Group } from 'three';
import { LAYERS } from '../../lib/topology.ts';
import { LIFT, bandNow, frameNow, groupNow, lerp, morph, type Layout } from './layout.ts';
import { NO_HIT } from './Nodes.tsx';

// One unit plane, scaled to each plate, so plates can glide and resize with their group.
const PLANE = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

// The plate is drawn in its shader, in world units, so its lines stay one pixel sharp at any zoom: a glass deck with
// a fine grid, a rim, an inset rule, and corner brackets. Steel and white only: plates carry no state.
const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const FRAGMENT = /* glsl */ `
uniform vec2 uSize;
uniform float uOpacity;
uniform vec3 uFill;
uniform vec3 uGrid;
uniform vec3 uRim;
uniform vec3 uMark;
varying vec2 vUv;

// 1 on a line of about one pixel, 0 off it
float rule(float d, float px) { return 1.0 - smoothstep(0.5 * px, 1.5 * px, abs(d)); }
float grid(float c, float spacing) {
  float x = c / spacing;
  return 1.0 - smoothstep(0.0, 1.2 * fwidth(x), abs(fract(x - 0.5) - 0.5));
}

void main() {
  vec2 p = vUv * uSize;
  vec2 e = min(p, uSize - p);                 // distance to the near edges, per axis
  float edge = min(e.x, e.y);
  float px = fwidth(edge);
  float inner = smoothstep(0.0, 1.2, edge);
  float g = max(grid(p.x, 0.5), grid(p.y, 0.5)) * smoothstep(0.16, 0.3, edge);
  float rim = rule(edge, px);
  float inset = rule(edge - 0.14, px);
  // corner brackets: L shapes on the inset rule, near each corner
  float arm = 0.55;
  float near = step(e.x, arm) * step(e.y, arm);
  float bracket = near * max(rule(e.x - 0.14, px * 1.6) * step(0.14, e.y), rule(e.y - 0.14, px * 1.6) * step(0.14, e.x));

  vec3 color = uFill;
  float alpha = mix(0.17, 0.09, inner);       // denser toward the rim, like the edge of a glass deck
  color = mix(color, uGrid, g * 0.6);
  alpha += g * 0.07;
  color = mix(color, uRim, max(rim, inset * 0.6));
  alpha = max(alpha, max(rim * 0.62, inset * 0.24));
  color = mix(color, uMark, bracket);
  alpha = max(alpha, bracket * 0.7);
  gl_FragColor = vec4(color, alpha * uOpacity);
}`;

function deck() {
  return new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      uSize: { value: new Vector2(1, 1) },
      uOpacity: { value: 0 },
      uFill: { value: new Color('#2e3d50') },
      uGrid: { value: new Color('#4f6178') },
      uRim: { value: new Color('#7f93ab') },
      uMark: { value: new Color('#c9d3de') },
    },
    transparent: true,
    depthWrite: false,
  });
}

function Plate({ group, y, floor, show }: { group: string; y: number; floor: boolean; show: (spread: number) => number }) {
  const ref = useRef<Group>(null);
  const material = useMemo(deck, []);
  const shown = useRef(0);
  useFrame((_, dt) => {
    const g = groupNow(group), f = frameNow();
    if (!ref.current || !g || !f) return;
    shown.current = Math.min(1, shown.current + dt * 2.5);
    const depth = floor ? f.floorDepth : f.groundDepth;
    ref.current.position.set(g.x, y, 0);
    ref.current.scale.set(g.width, 1, depth);
    material.uniforms.uSize.value.set(g.width, depth);
    material.uniforms.uOpacity.value = show(morph.spread) * shown.current;
    ref.current.visible = material.uniforms.uOpacity.value > 0.002;
  });
  return (
    <group ref={ref}>
      <mesh geometry={PLANE} material={material} raycast={NO_HIT} renderOrder={-2} />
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
