import { Line } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { Color, Object3D, Vector3, type InstancedMesh } from 'three';
import { COLOR } from '../../lib/health.ts';
import { isAsync, type TopoLink } from '../../lib/topology.ts';
import { morph, place, type Slot } from './layout.ts';

/** Right-angle route between two nodes, with the length of each leg. */
function route(a: Slot, b: Slot, spread: number) {
  const [ax, ay, az] = place(a, spread), [bx, by, bz] = place(b, spread);
  const mz = (az + bz) / 2, my = (ay + by) / 2, lift = 0.08;
  const pts = [[ax, ay, az], [ax, ay, mz], [ax, my, mz], [bx, my, mz], [bx, by, mz], [bx, by, bz]].map(([x, y, z]) => new Vector3(x, y + lift, z));
  const legs = pts.slice(1).map((p, i) => p.distanceTo(pts[i]));
  return { pts, legs, total: legs.reduce((x, y) => x + y, 0) };
}

export interface LinkState {
  link: TopoLink;
  lit: boolean;
  dim: boolean;
  /** both ends abnormal */
  hot: boolean;
  crit: boolean;
}

interface LineRef { geometry: { setPositions(p: number[]): void }; computeLineDistances(): void }

interface WireProps { link: TopoLink; a: Slot; b: Slot; lit: boolean; dim: boolean; hot: boolean; crit: boolean; incident: boolean }

const Wire = memo(function Wire({ link, a, b, lit, dim, hot, crit, incident }: WireProps) {
  const ref = useRef<LineRef>(null);
  const drawn = useRef(-1);
  const initial = useMemo(() => route(a, b, morph.spread).pts, [a, b]);
  useFrame(() => {
    if (!ref.current || Math.abs(drawn.current - morph.spread) < 0.001) return;
    drawn.current = morph.spread;
    ref.current.geometry.setPositions(route(a, b, morph.spread).pts.flatMap((v) => [v.x, v.y, v.z]));
    ref.current.computeLineDistances();
  });

  const color = hot ? COLOR[crit ? 'crit' : 'warn'] : lit ? '#dff3ff' : '#4d73a8';
  const opacity = dim ? 0.04 : lit || hot ? 0.95 : incident ? 0.12 : 0.34;
  return (
    <Line
      ref={ref as never}
      points={initial}
      color={color}
      lineWidth={lit || hot ? 1.8 : 1}
      dashed={isAsync(link)}
      dashSize={0.28}
      gapSize={0.18}
      transparent
      opacity={opacity}
      depthWrite={false}
    />
  );
});

const PER_LINK = 2;

/** Packets, all in one instanced mesh. Everywhere in structure mode; only lit or abnormal paths in incident mode. */
function Packets({ states, slot, incident }: { states: LinkState[]; slot: Map<string, Slot>; incident: boolean }) {
  const mesh = useRef<InstancedMesh>(null);
  const dummy = useMemo(() => new Object3D(), []);
  const still = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  // routes are rebuilt only when the layout moves, not every frame
  const routes = useRef<{ spread: number; states: LinkState[]; list: ReturnType<typeof route>[] }>({ spread: -1, states: [], list: [] });

  useLayoutEffect(() => {
    const c = new Color();
    states.forEach(({ hot, crit }, i) => {
      c.set(hot ? COLOR[crit ? 'crit' : 'warn'] : '#8fe9ff');
      for (let k = 0; k < PER_LINK; k++) mesh.current?.setColorAt(i * PER_LINK + k, c);
    });
    if (mesh.current?.instanceColor) mesh.current.instanceColor.needsUpdate = true;
  }, [states]);

  useFrame(({ clock }) => {
    const m = mesh.current;
    if (!m) return;
    const cache = routes.current;
    if (cache.states !== states || Math.abs(cache.spread - morph.spread) > 0.001) {
      cache.states = states;
      cache.spread = morph.spread;
      cache.list = states.map(({ link }) => route(slot.get(link.from)!, slot.get(link.to)!, morph.spread));
    }
    states.forEach(({ lit, dim, hot }, i) => {
      const visible = !dim && (!incident || lit || hot);
      const { pts, legs, total } = cache.list[i];
      for (let k = 0; k < PER_LINK; k++) {
        dummy.scale.setScalar(0);
        if (visible && total > 0) {
          const speed = hot ? 0.6 : 2.2; // world units per second
          let d = ((still ? 0 : clock.elapsedTime * speed) + (k * total) / PER_LINK + i) % total;
          let j = 0;
          while (j < legs.length - 1 && d > legs[j]) d -= legs[j++];
          dummy.position.lerpVectors(pts[j], pts[j + 1], legs[j] ? d / legs[j] : 0);
          dummy.scale.setScalar(1);
        }
        dummy.updateMatrix();
        m.setMatrixAt(i * PER_LINK + k, dummy.matrix);
      }
    });
    m.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={mesh} args={[undefined, undefined, states.length * PER_LINK]} frustumCulled={false} raycast={() => null}>
      <boxGeometry args={[0.11, 0.11, 0.11]} />
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  );
}

export function Links({ states, slot, incident }: { states: LinkState[]; slot: Map<string, Slot>; incident: boolean }) {
  return (
    <>
      {states.map(({ link, lit, dim, hot, crit }) => (
        <Wire
          key={`${link.from}>${link.to}`}
          link={link}
          a={slot.get(link.from)!}
          b={slot.get(link.to)!}
          lit={lit}
          dim={dim}
          hot={hot}
          crit={crit}
          incident={incident}
        />
      ))}
      <Packets states={states} slot={slot} incident={incident} />
    </>
  );
}
