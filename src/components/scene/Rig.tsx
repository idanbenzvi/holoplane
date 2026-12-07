import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { MathUtils, type OrthographicCamera } from 'three';
import { LIFT, drag, lerp, morph, smoothstep, type Layout } from './layout.ts';

export interface View { preset: 'iso' | 'top'; nonce: number }
export const ANGLES = { iso: { yaw: -0.3, pitch: 0.5 }, top: { yaw: 0, pitch: 1.55 } };

interface Props {
  incident: boolean;
  view: View;
  insets: [number, number];
  lay: Layout;
  onClose: (close: boolean) => void;
}

const CLOSE = 1.35; // zoom beyond which every abnormal node is named

export function Rig({ incident, view, insets, lay, onClose }: Props) {
  const { camera, gl, size } = useThree();
  const goal = useRef({ ...ANGLES.iso, zoom: 1, panX: 0, panY: 0 });
  const close = useRef(false);
  const now = useRef({ ...ANGLES.iso, zoom: 1, shift: 0, panX: 0, panY: 0 });
  const still = useRef(window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  useEffect(() => {
    goal.current = { ...ANGLES[view.preset], zoom: 1, panX: 0, panY: 0 };
  }, [view]);

  useEffect(() => {
    const el = gl.domElement;
    let last: [number, number] | null = null;
    const down = (e: PointerEvent) => { last = [e.clientX, e.clientY]; drag.moved = 0; };
    const move = (e: PointerEvent) => {
      if (!last || !e.buttons) return;
      drag.moved += Math.hypot(e.clientX - last[0], e.clientY - last[1]);
      if (e.shiftKey || e.buttons & 6) {
        // shift, right or middle drag pans
        goal.current.panX += e.clientX - last[0];
        goal.current.panY += e.clientY - last[1];
      } else {
        goal.current.yaw += (last[0] - e.clientX) * 0.005;
        goal.current.pitch = MathUtils.clamp(goal.current.pitch + (e.clientY - last[1]) * 0.004, 0.2, 1.55);
      }
      last = [e.clientX, e.clientY];
    };
    const up = () => { last = null; };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const g = goal.current;
      const zoom = MathUtils.clamp(g.zoom * Math.exp(-e.deltaY * 0.001), 0.5, 4);
      // keep what is under the pointer where it is
      const box = el.getBoundingClientRect();
      const x = e.clientX - box.left - box.width / 2 - now.current.shift;
      const y = e.clientY - box.top - box.height / 2;
      g.panX = x - ((x - g.panX) * zoom) / g.zoom;
      g.panY = y - ((y - g.panY) * zoom) / g.zoom;
      g.zoom = zoom;
    };
    const menu = (e: Event) => e.preventDefault();
    el.addEventListener('contextmenu', menu);
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('contextmenu', menu);
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      el.removeEventListener('wheel', wheel);
    };
  }, [gl]);

  useFrame((_, dt) => {
    const k = still.current ? 1 : 1 - Math.exp(-Math.min(dt, 0.05) * 6);
    const c = now.current;
    c.yaw = lerp(c.yaw, goal.current.yaw, k);
    c.pitch = lerp(c.pitch, goal.current.pitch, k);
    // structure mode spreads the floors only while the camera looks (nearly) straight down
    morph.spread = lerp(morph.spread, incident ? 1 : smoothstep(1.15, 1.45, c.pitch), k);
    morph.rise = lerp(morph.rise, incident ? 1 : 0, k);
    c.zoom = lerp(c.zoom, goal.current.zoom, k);
    c.panX = lerp(c.panX, goal.current.panX, k);
    c.panY = lerp(c.panY, goal.current.panY, k);
    if (close.current !== goal.current.zoom > CLOSE) {
      close.current = !close.current;
      onClose(close.current);
    }
    const [left, right] = insets;
    c.shift = lerp(c.shift, (left - right) / 2, k);

    const cam = camera as OrthographicCamera;
    const target = lerp(LIFT * 1.5 - 0.7, 0.8, morph.spread);
    const r = 80;
    cam.position.set(
      Math.sin(c.yaw) * Math.cos(c.pitch) * r,
      target + Math.sin(c.pitch) * r,
      Math.cos(c.yaw) * Math.cos(c.pitch) * r,
    );
    cam.lookAt(0, target, 0);
    const room = Math.max(320, size.width - left - right);
    const tall = lerp(3 * LIFT + lay.floorDepth + 5.3, lay.groundDepth + 0.5, morph.spread);
    cam.zoom = Math.min(room / (lay.width + 6), size.height / tall) * c.zoom;
    cam.setViewOffset(size.width, size.height, -c.shift - c.panX, -c.panY, size.width, size.height);
    cam.updateProjectionMatrix();
  });
  return null;
}
