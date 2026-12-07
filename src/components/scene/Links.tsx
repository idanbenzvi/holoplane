import { Line } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { Color, Object3D, Vector3, type InstancedMesh } from 'three';
import { COLOR } from '../../lib/health.ts';
import { flow, morph, place, slotNow } from './layout.ts';

/** Right-angle route between two drawn things (nodes or blocks), with the length of each leg. */
function route(from: string, to: string, spread: number) {
  const a = slotNow(from), b = slotNow(to);
  if (!a || !b) return { pts: [new Vector3(), new Vector3()], legs: [0], total: 0 };
  const [ax, ay, az] = place(a, spread), [bx, by, bz] = place(b, spread);
  const mz = (az + bz) / 2, my = (ay + by) / 2, lift = 0.08;
  const pts = [[ax, ay, az], [ax, ay, mz], [ax, my, mz], [bx, my, mz], [bx, by, mz], [bx, by, bz]].map(([x, y, z]) => new Vector3(x, y + lift, z));
  const legs = pts.slice(1).map((p, i) => p.distanceTo(pts[i]));
  return { pts, legs, total: legs.reduce((x, y) => x + y, 0) };
}

/** One drawn line: every link between the same two drawn ends, sync and async apart. */
export interface WireState {
  id: string;
  from: string;
  to: string;
  async: boolean;
  /** links inside, more than one when a fold bundles them */
  count: number;
  lit: boolean;
  dim: boolean;
  /** some link inside has both ends abnormal */
  hot: boolean;
  crit: boolean;
}

interface LineRef { geometry: { setPositions(p: number[]): void }; computeLineDistances(): void; material: { opacity: number } }

const STEEL = '#55657a';
const Wire = memo(function Wire({ from, to, async, count, lit, dim, hot, crit, incident }: Omit<WireState, 'id'> & { incident: boolean }) {
  const ref = useRef<LineRef>(null);
  const drawn = useRef({ spread: -1, version: -1 });
  const shown = useRef(0);
  const initial = useMemo(() => route(from, to, morph.spread).pts, [from, to]);
  const color = hot ? COLOR[crit ? 'crit' : 'warn'] : lit ? '#eef3f8' : STEEL;
  const opacity = dim ? 0.04 : lit || hot ? 0.95 : incident ? 0.12 : 0.36;

  useFrame((_, dt) => {
    const line = ref.current;
    if (!line) return;
    shown.current = Math.min(1, shown.current + dt * 3);
    line.material.opacity = opacity * shown.current;
    const d = drawn.current;
    if (Math.abs(d.spread - morph.spread) < 0.001 && d.version === flow.version) return;
    Object.assign(d, { spread: morph.spread, version: flow.version });
    line.geometry.setPositions(route(from, to, morph.spread).pts.flatMap((v) => [v.x, v.y, v.z]));
    line.computeLineDistances();
  });

  return (
    <Line
      ref={ref as never}
      points={initial}
      color={color}
      lineWidth={(lit || hot ? 1.8 : 1) * (count > 1 ? 1.6 : 1)}
      dashed={async}
      dashSize={0.28}
      gapSize={0.18}
      transparent
      opacity={0}
      depthWrite={false}
    />
  );
});

const PER_LINK = 2;

/** Packets, all in one instanced mesh. Everywhere in structure mode; only lit or abnormal paths in incident mode. */
function Packets({ wires, incident }: { wires: WireState[]; incident: boolean }) {
  const mesh = useRef<InstancedMesh>(null);
  const dummy = useMemo(() => new Object3D(), []);
  const still = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  // routes are rebuilt only when something moved, not every frame
  const routes = useRef<{ spread: number; version: number; wires: WireState[]; list: ReturnType<typeof route>[] }>({ spread: -1, version: -1, wires: [], list: [] });

  useLayoutEffect(() => {
    const c = new Color();
    // traffic is not a health claim: only trouble gets a state colour
    wires.forEach(({ hot, crit }, i) => {
      c.set(hot ? COLOR[crit ? 'crit' : 'warn'] : '#c9d4e0');
      for (let k = 0; k < PER_LINK; k++) mesh.current?.setColorAt(i * PER_LINK + k, c);
    });
    if (mesh.current?.instanceColor) mesh.current.instanceColor.needsUpdate = true;
  }, [wires]);

  useFrame(({ clock }) => {
    const m = mesh.current;
    if (!m) return;
    const cache = routes.current;
    if (cache.wires !== wires || Math.abs(cache.spread - morph.spread) > 0.001 || cache.version !== flow.version) {
      Object.assign(cache, { wires, spread: morph.spread, version: flow.version });
      cache.list = wires.map((w) => route(w.from, w.to, morph.spread));
    }
    wires.forEach(({ lit, dim, hot }, i) => {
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
    <instancedMesh key={wires.length} ref={mesh} args={[undefined, undefined, Math.max(1, wires.length * PER_LINK)]} frustumCulled={false} raycast={() => null}>
      <boxGeometry args={[0.11, 0.11, 0.11]} />
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  );
}

export function Links({ wires, incident }: { wires: WireState[]; incident: boolean }) {
  return (
    <>
      {wires.map(({ id, ...w }) => <Wire key={id} {...w} incident={incident} />)}
      <Packets wires={wires} incident={incident} />
    </>
  );
}
