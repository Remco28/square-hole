import { HOLE_SPACING, MATCH_CLEARANCE, CLEARANCE, SQUARE_SIDE, SQUARE_HOLE } from '../config';

export interface Vec2 {
  x: number;
  y: number;
}

export type ShapeKind = 'square' | 'rectangle' | 'circle' | 'semicircle' | 'triangle' | 'arch';

export interface ShapeSpec {
  kind: ShapeKind;
  label: string;
  color: string;
  /**
   * Silhouette in toy millimetres, centred on its bounding box, wound
   * counter-clockwise. Lid +y is toward the player at the default view.
   */
  outline: Vec2[];
  /** Where the matching hole sits, in lid millimetres. */
  hole: Vec2;
  /**
   * An exact outward offset of the outline by `grow` millimetres (negative
   * shrinks), always with the same vertex count. The hole, its countersink and
   * the piece's bevels are all cut with it, so every hole leaves the same gap
   * on every side. Scaling about the centre used to stand in for it, and left
   * the rectangle hole only 1.2 mm either side of the bar where it left 1.75 mm
   * at the ends; scaling the arch would also swell the tongue its notch leaves.
   */
  offset: (grow: number) => Vec2[];
  /**
   * Convex pieces whose union is the outline. Only for concave shapes: a
   * convex hull would fill the arch's notch, so its collider is a compound.
   */
  parts?: Vec2[][];
}

const signedArea = (points: Vec2[]): number => {
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    total += p.x * q.y - q.x * p.y;
  }
  return total / 2;
};

/** Counter-clockwise, which the fit solver's half-planes rely on. */
const ccw = (points: Vec2[]): Vec2[] => (signedArea(points) >= 0 ? points : [...points].reverse());

/**
 * An exact outward offset of a convex counter-clockwise outline: every edge
 * moves out by `grow` along its own normal, and each corner goes to where its
 * two moved edges meet.
 */
const convexOffset =
  (points: Vec2[]) =>
  (grow: number): Vec2[] =>
    points.map((p, i) => {
      const before = points[(i + points.length - 1) % points.length];
      const after = points[(i + 1) % points.length];
      const normal = (a: Vec2, b: Vec2) => {
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        return { x: (b.y - a.y) / length, y: -(b.x - a.x) / length };
      };
      const n1 = normal(before, p);
      const n2 = normal(p, after);
      const k = grow / (1 + n1.x * n2.x + n1.y * n2.y);
      return { x: p.x + (n1.x + n2.x) * k, y: p.y + (n1.y + n2.y) * k };
    });

const regular = (sides: number, radius: number, startDeg = 90): Vec2[] =>
  Array.from({ length: sides }, (_, i) => {
    const a = ((startDeg + (i * 360) / sides) * Math.PI) / 180;
    return { x: Math.cos(a) * radius, y: Math.sin(a) * radius };
  });

const rectOutline = (width: number, height: number): Vec2[] => {
  const w = width / 2;
  const h = height / 2;
  return ccw([
    { x: -w, y: -h },
    { x: w, y: -h },
    { x: w, y: h },
    { x: -w, y: h },
  ]);
};

/**
 * A half disc with its flat side toward +y, centred on its bounding box.
 *
 * An odd number of segments puts a flat facet rather than a corner at the
 * bottom of the curve. With an even count, a semicircle that landed standing
 * on its rounded edge balanced on that corner and rocked on the spot forever.
 */
const semicircleOutline = (diameter: number, segments = 41): Vec2[] => {
  const r = diameter / 2;
  const flat = r / 2;
  return ccw(
    Array.from({ length: segments + 1 }, (_, i) => {
      const t = (i / segments) * Math.PI;
      return { x: Math.cos(t) * r, y: flat - Math.sin(t) * r };
    }),
  );
};

/** An isosceles triangle, apex toward -y, centred on its bounding box. */
const triangleOutline = (base: number, height: number): Vec2[] =>
  ccw([
    { x: 0, y: -height / 2 },
    { x: base / 2, y: height / 2 },
    { x: -base / 2, y: height / 2 },
  ]);

const ARCH_SEGMENTS = 20;

/**
 * The bridge block: a rectangle with a half-round notch cut from its +y edge,
 * offset outward by `grow`. The rectangle grows and the notch shrinks, and the
 * notch's ends are always where its circle meets the grown edge, so every
 * offset has the same vertex count.
 *
 * `notchGrow` lets the notch stop shrinking before the rectangle stops
 * growing. The lid needs that: the tongue the notch leaves in the arch hole is
 * only a few millimetres across, and a full countersink would eat it away at
 * the top face.
 */
const archOutline = (width: number, height: number, notch: number, grow = 0, notchGrow = grow): Vec2[] => {
  const w = width / 2 + grow;
  const h = height / 2 + grow;
  // Past `notchGrow` the notch stops shrinking and instead slides down with the
  // grown edge, tightening just enough that it never overhangs the notch below:
  // the tongue's tip is chamfered like the rest of the countersink.
  const base = Math.min(grow, notchGrow);
  const slide = grow - base;
  const rest = notch - base;
  const rho = Math.sqrt(rest * rest - slide * (2 * base - slide));
  const cy = height / 2 + slide;
  const t0 = Math.asin(-base / rho);
  const arc = Array.from({ length: ARCH_SEGMENTS + 1 }, (_, i) => {
    const t = t0 + (i / ARCH_SEGMENTS) * (Math.PI - 2 * t0);
    return { x: Math.cos(t) * rho, y: cy - Math.sin(t) * rho };
  });
  return ccw([{ x: -w, y: -h }, { x: w, y: -h }, { x: w, y: h }, ...arc, { x: -w, y: h }]);
};

/** The arch as convex slices: two legs, and one strip above each notch segment. */
const archParts = (width: number, height: number, notch: number): Vec2[][] => {
  const w = width / 2;
  const h = height / 2;
  const arc = archOutline(width, height, notch).filter((p) => Math.abs(p.x) <= notch + 1e-9 && p.y > -h);
  // Notch points, ordered right to left across the arch.
  arc.sort((a, b) => b.x - a.x);
  const parts: Vec2[][] = [
    rectOutline(w - notch, height).map((p) => ({ x: p.x + (w + notch) / 2, y: p.y })),
    rectOutline(w - notch, height).map((p) => ({ x: p.x - (w + notch) / 2, y: p.y })),
  ];
  for (let i = 0; i < arc.length - 1; i++) {
    const a = arc[i];
    const b = arc[i + 1];
    parts.push(ccw([{ x: a.x, y: -h }, { x: b.x, y: -h }, b, a]));
  }
  return parts;
};

const RECT_W = 15;
const RECT_H = 25.5;
const CIRCLE_D = 25.5;
/**
 * Everything here is sized so its silhouette leaves about a millimetre against
 * the square hole. Under about a millimetre a piece catches its own corner on
 * the way in and jams, which a player experiences as the game being broken
 * rather than as the puzzle being hard.
 *
 * In the video the semicircle and the arch are much bigger than the square and
 * go into the square hole on their edge. Here a piece is only ever turned flat,
 * so they are scaled down until their flat silhouette fits too.
 */
const SEMICIRCLE_D = 26;
/**
 * The video looks down at the lid at an angle, which squashes every hole
 * vertically by about a quarter. Corrected for that, its triangle is close to
 * equilateral; a flatter one would also slip into the round hole.
 */
const TRIANGLE_BASE = 26;
const TRIANGLE_H = (TRIANGLE_BASE * Math.sqrt(3)) / 2;
const ARCH_W = 25;
/** Deep enough that the arch cannot slip into the rectangle hole. */
const ARCH_H = 20;
const ARCH_NOTCH = 8.5;
/** How far the arch hole's tongue shrinks: the hole's own clearance, and no further. */
const ARCH_TONGUE_GROW = MATCH_CLEARANCE / 2;

/** A hole position on the lid, in units of the lid's layout grid. */
const at = (col: number, row: number): Vec2 => ({ x: col * HOLE_SPACING, y: row * HOLE_SPACING });

/**
 * Six shapes, laid out the way the toy in the video is: a square and a
 * semicircle along the far edge, circle, rectangle and triangle across the
 * middle, and the arch nearest the player. Each piece starts in the same
 * orientation as its own hole, so seating it where it belongs needs no turn.
 *
 * Every piece is red, like the video's painted wooden blocks; the silhouette is
 * the only thing that tells them apart, which is the point.
 */
const RED = '#a5120c';

const convex = (outline: Vec2[]) => ({ outline, offset: convexOffset(outline) });

export const SHAPES: ShapeSpec[] = [
  {
    kind: 'square',
    label: 'Square',
    color: RED,
    ...convex(rectOutline(SQUARE_SIDE, SQUARE_SIDE)),
    hole: at(-0.15, -1.05),
  },
  {
    kind: 'semicircle',
    label: 'Semicircle',
    color: RED,
    ...convex(semicircleOutline(SEMICIRCLE_D)),
    hole: at(0.95, -0.95),
  },
  {
    kind: 'circle',
    label: 'Circle',
    color: RED,
    ...convex(regular(48, CIRCLE_D / 2)),
    hole: at(-1.15, -0.05),
  },
  {
    kind: 'rectangle',
    label: 'Rectangle',
    color: RED,
    ...convex(rectOutline(RECT_W, RECT_H)),
    hole: at(-0.15, 0),
  },
  {
    kind: 'triangle',
    label: 'Triangle',
    color: RED,
    ...convex(triangleOutline(TRIANGLE_BASE, TRIANGLE_H)),
    hole: at(0.88, 0.05),
  },
  {
    kind: 'arch',
    label: 'Arch',
    color: RED,
    outline: archOutline(ARCH_W, ARCH_H, ARCH_NOTCH),
    hole: at(-0.05, 1.0),
    offset: (grow) => archOutline(ARCH_W, ARCH_H, ARCH_NOTCH, grow, Math.min(grow, ARCH_TONGUE_GROW)),
    parts: archParts(ARCH_W, ARCH_H, ARCH_NOTCH),
  },
];

/**
 * Where the pieces start, in lid millimetres: a fresh random scatter across
 * the half of the counter facing the default camera, every load and every
 * Reset. Nothing starts behind the tub, where a piece could only be reached by
 * turning the view.
 *
 * The camera looks in from 68 degrees round in these coordinates. Pieces land
 * within 105 degrees either side of that, between 125 mm out (clear of the
 * strap lying on the carpet in front, which reaches about 103 mm) and 178 mm
 * (still on screen on a phone), and at least 44 mm apart so none touch.
 */
const SCATTER_FRONT_DEG = 68;
const SCATTER_SPREAD_DEG = 105;
const SCATTER_MIN_R = 125;
const SCATTER_MAX_R = 178;
const SCATTER_GAP = 44;

export const scatter = (random: () => number = Math.random): Vec2[] => {
  for (let attempt = 0; attempt < 200; attempt++) {
    const spots: Vec2[] = [];
    for (let tries = 0; tries < 400 && spots.length < SHAPES.length; tries++) {
      const a = ((SCATTER_FRONT_DEG + (random() * 2 - 1) * SCATTER_SPREAD_DEG) * Math.PI) / 180;
      const r = SCATTER_MIN_R + random() * (SCATTER_MAX_R - SCATTER_MIN_R);
      const spot = { x: Math.cos(a) * r, y: Math.sin(a) * r };
      if (spots.every((other) => Math.hypot(other.x - spot.x, other.y - spot.y) >= SCATTER_GAP)) spots.push(spot);
    }
    if (spots.length === SHAPES.length) return spots;
  }
  // Never reached in practice; an even fan across the same arc.
  return SHAPES.map((_, i) => {
    const a = ((SCATTER_FRONT_DEG - SCATTER_SPREAD_DEG + (i * 2 * SCATTER_SPREAD_DEG) / (SHAPES.length - 1)) * Math.PI) / 180;
    return { x: Math.cos(a) * 160, y: Math.sin(a) * 160 };
  });
};

export const bbox = (points: Vec2[]) => {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  return { width: maxX - minX, height: maxY - minY };
};

/** The piece's widest dimension, which is what its hole is sized from. */
export const extent = (points: Vec2[]): number => {
  const box = bbox(points);
  return Math.max(box.width, box.height);
};

/** Slack every piece gets in its own hole, in total across the hole. */
export const holeClearance = (spec: ShapeSpec): number =>
  spec.kind === 'square' ? CLEARANCE : MATCH_CLEARANCE;

/** Every hole is its piece's outline offset by half the hole's clearance. */
export const holeOutline = (spec: ShapeSpec): Vec2[] => spec.offset(holeClearance(spec) / 2);

export const shapeOf = (kind: ShapeKind): ShapeSpec => {
  const found = SHAPES.find((spec) => spec.kind === kind);
  if (!found) throw new Error(`unknown shape ${kind}`);
  return found;
};

/** The square hole, as a polygon, for the fit checks. */
export const SQUARE_HOLE_POINTS = rectOutline(SQUARE_HOLE, SQUARE_HOLE);
