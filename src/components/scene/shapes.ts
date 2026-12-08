// Machined shapes for the map, shared by every node and block. Each kind is a body (unit high, scaled to its height),
// a lid that rides on top at a fixed size, a plinth that seats it in the floor, and line work. Bodies have straight
// sides, so scaling them in height never stretches a bevel; bevels live on the lid and the plinth.
import {
  BufferGeometry, CanvasTexture, CylinderGeometry, EdgesGeometry, ExtrudeGeometry, Float32BufferAttribute, PlaneGeometry,
  Shape, SRGBColorSpace, TorusGeometry, type Texture,
} from 'three';
import type { NodeKind } from '../../lib/topology.ts';

/** Extrusions run along z; stand them up so they run from y = 0 upwards. */
const upright = <T extends BufferGeometry>(g: T) => g.rotateX(-Math.PI / 2);

export function roundRect(w: number, d: number, r: number) {
  const s = new Shape();
  const [x0, x1, y0, y1] = [-w / 2, w / 2, -d / 2, d / 2];
  s.moveTo(x0 + r, y0);
  s.lineTo(x1 - r, y0);
  s.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x1, y1 - r);
  s.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
  s.lineTo(x0 + r, y1);
  s.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x0, y0 + r);
  s.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}
function polygon(sides: number, r: number) {
  const s = new Shape();
  for (let i = 0; i <= sides; i++) {
    const a = ((i + 0.5) / sides) * Math.PI * 2;
    if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  return s;
}

/** Straight sides, unit high. */
const prism = (shape: Shape, depth = 1) => upright(new ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 10 }));
/** A thin plate with softened edges, standing on y = 0 and no wider than its shape. */
function lid(shape: Shape, thickness: number, bevel: number) {
  const g = upright(new ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3, curveSegments: 10 }));
  return g.translate(0, bevel, 0);
}
/** Horizontal rings for line work, at heights given as fractions of the body. */
function rings(r: number, at: number[], n = 72) {
  const p: number[] = [];
  for (const y of at) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2;
      p.push(Math.cos(a) * r, y, Math.sin(a) * r, Math.cos(b) * r, y, Math.sin(b) * r);
    }
  }
  return new BufferGeometry().setAttribute('position', new Float32BufferAttribute(p, 3));
}
const segments = (pairs: number[][]) => new BufferGeometry().setAttribute('position', new Float32BufferAttribute(pairs.flat(), 3));

export interface Kit {
  body: BufferGeometry;
  /** outlines of the body, scaled with it */
  edges: BufferGeometry;
  lid: BufferGeometry;
  lidHeight: number;
  /** marks on the lid: a landing pad, partitions, a rim */
  mark: BufferGeometry | null;
  /** a solid trim on the lid, for the drum's rim */
  trim: BufferGeometry | null;
  plinth: BufferGeometry;
  /** structure-mode height and footprint */
  h: number;
  foot: [number, number];
}

const PLINTH = 0.045;
const drum = (() => {
  const body = new CylinderGeometry(0.52, 0.52, 1, 72, 1, true).translate(0, 0.5, 0);
  return {
    body,
    edges: rings(0.522, [0, 0.36, 0.68, 1]), // platters
    lid: new CylinderGeometry(0.47, 0.5, 0.05, 72).translate(0, 0.025, 0),
    lidHeight: 0.05,
    mark: rings(0.3, [0.052], 64),
    trim: new TorusGeometry(0.5, 0.018, 8, 72).rotateX(Math.PI / 2).translate(0, 0.05, 0),
    plinth: new CylinderGeometry(0.62, 0.64, PLINTH, 72).translate(0, PLINTH / 2, 0),
    h: 0.75,
    foot: [1.04, 1.04] as [number, number],
  };
})();

export const KITS: Record<NodeKind, Kit> = {
  store: drum,
  topic: (() => {
    const body = prism(roundRect(1.2, 0.5, 0.14));
    // three partitions across the lid: a topic is a log split into partitions
    const ticks = [-0.27, 0, 0.27].map((x) => [x, 0.072, -0.13, x, 0.072, 0.13]);
    return {
      body, edges: new EdgesGeometry(body, 25), lid: lid(roundRect(1.1, 0.4, 0.1), 0.025, 0.02), lidHeight: 0.065,
      mark: segments(ticks), trim: null, plinth: prism(roundRect(1.34, 0.64, 0.18), PLINTH), h: 0.3, foot: [1.2, 0.5],
    };
  })(),
  service: (() => {
    const body = prism(roundRect(0.9, 0.9, 0.09));
    // a hatch on the roof
    const s = 0.2;
    return {
      body, edges: new EdgesGeometry(body, 25), lid: lid(roundRect(0.76, 0.76, 0.07), 0.03, 0.022), lidHeight: 0.074,
      mark: segments([[-s, 0.076, -s, s, 0.076, -s], [s, 0.076, -s, s, 0.076, s], [s, 0.076, s, -s, 0.076, s], [-s, 0.076, s, -s, 0.076, -s]]),
      trim: null, plinth: prism(roundRect(1.06, 1.06, 0.13), PLINTH), h: 0.95, foot: [0.9, 0.9],
    };
  })(),
  gateway: (() => {
    const body = prism(polygon(8, 0.66));
    // a landing pad: an inner octagon and a cross
    const inner = polygon(8, 0.34).getPoints();
    const ring = inner.slice(0, -1).map((p, i) => [p.x, 0.062, -p.y, inner[i + 1].x, 0.062, -inner[i + 1].y]);
    return {
      body, edges: new EdgesGeometry(body, 25), lid: lid(polygon(8, 0.58), 0.025, 0.018), lidHeight: 0.061,
      mark: segments([...ring, [-0.16, 0.062, 0, 0.16, 0.062, 0], [0, 0.062, -0.16, 0, 0.062, 0.16]]),
      trim: null, plinth: prism(polygon(8, 0.76), PLINTH), h: 0.28, foot: [1.32, 1.32],
    };
  })(),
};

/**
 * A queue (SQS, RabbitMQ): the topic's bar, with arrows on the lid where a topic has partitions. A queue hands each
 * message to one reader and forgets it; a topic is a log its readers keep their own place in.
 */
export const QUEUE: Kit = {
  ...KITS.topic,
  mark: segments([-0.27, 0, 0.27].flatMap((x) => [[x - 0.06, 0.072, -0.11, x + 0.06, 0.072, 0], [x + 0.06, 0.072, 0, x - 0.06, 0.072, 0.11]])),
};

/** A dashed outline along a closed shape, flat at height `y`: dashes of `dash`, gaps of `gap`, in world units. */
function dashedOutline(shape: Shape, dash: number, gap: number, y: number) {
  const pts = shape.getSpacedPoints(160);
  const out: number[][] = [];
  let at = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], len = a.distanceTo(b);
    // the point at distance `d` along this edge
    const p = (d: number) => [a.x + ((b.x - a.x) * d) / len, y, -(a.y + ((b.y - a.y) * d) / len)];
    for (let d = 0; d < len; ) {
      const phase = at % (dash + gap);
      // never a step too small to move `d`: floating point can leave a phase a hair short of the period
      const step = Math.min(len - d, Math.max(1e-4, phase < dash ? dash - phase : dash + gap - phase));
      if (phase < dash) out.push([...p(d), ...p(d + step)]);
      d += step;
      at += step;
    }
  }
  return segments(out);
}
function circle(r: number) {
  const s = new Shape();
  s.absarc(0, 0, r, 0, Math.PI * 2, false);
  return s;
}

/**
 * Run for us by a cloud provider (AWS RDS, SQS, S3), outside the cluster: a dashed ring on the floor around the node,
 * steel, like a boundary drawn round it. It says where the thing runs, never how it is.
 */
export const MANAGED_RING: Record<NodeKind, BufferGeometry> = {
  store: dashedOutline(circle(0.8), 0.12, 0.08, 0.02),
  topic: dashedOutline(roundRect(1.62, 0.94, 0.26), 0.12, 0.08, 0.02),
  service: dashedOutline(roundRect(1.34, 1.34, 0.22), 0.12, 0.08, 0.02),
  gateway: dashedOutline(polygon(8, 0.96), 0.12, 0.08, 0.02),
};

/** A folded group's block: unit footprint, scaled to its size. */
export const BLOCK = (() => {
  const body = prism(roundRect(1, 1, 0.08));
  const slabs: number[][] = [];
  const c = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
  for (const y of [1 / 3, 2 / 3]) c.forEach(([x, z], i) => slabs.push([x, y, z, c[(i + 1) % 4][0], y, c[(i + 1) % 4][1]]));
  const outline = new EdgesGeometry(body, 25).getAttribute('position').array as Float32Array;
  return {
    body,
    edges: new BufferGeometry().setAttribute('position', new Float32BufferAttribute([...outline, ...slabs.flat()], 3)),
    lid: lid(roundRect(0.9, 0.86, 0.06), 0.03, 0.02),
    lidHeight: 0.07,
    plinth: prism(roundRect(1.12, 1.12, 0.1), PLINTH),
  };
})();

/** A flat square on the floor, for shadows and light pools. */
export const DECAL = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

/** A soft round falloff, white: tinted per use. */
export const SOFT: Texture = (() => {
  if (typeof document === 'undefined') return new CanvasTexture(undefined as never);
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [at, a] of [[0, 1], [0.25, 0.72], [0.5, 0.32], [0.75, 0.09], [1, 0]]) r.addColorStop(at, `rgba(255,255,255,${a})`);
  g.fillStyle = r;
  g.fillRect(0, 0, 256, 256);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
})();
