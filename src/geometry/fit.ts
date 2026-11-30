import type { Vec2 } from './profiles';

/**
 * Can this silhouette be rotated into that hole?
 *
 * For a thin plate the question is exactly two-dimensional: a convex prism
 * passes through a hole when its cross-section can be rotated and translated
 * inside the hole's outline. Tilting a flat piece can only make its projection
 * bigger, so yaw is the only degree of freedom that matters — which is what
 * makes this game a rotation puzzle and nothing else.
 *
 * A convex polygon A fits inside a convex polygon B when some translation t
 * satisfies `A + t ⊆ B`. Writing B as a set of half-planes `n·x ≤ d`, that
 * becomes a set of half-planes on t alone:
 *
 *     n·t ≤ d − h_A(n)
 *
 * where h_A is A's support function. So the legal translations form a convex
 * region, and A fits iff that region has any area at all. `slack` goes further
 * and reports the radius of the largest disc of legal translations, which is how
 * much room a piece has left over — the snugness number the tests assert on.
 *
 * If the shape of that invariant changes, the joke stops being true.
 */

interface HalfPlane {
  nx: number;
  ny: number;
  d: number;
}

export const rotate = (points: Vec2[], radians: number): Vec2[] => {
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  return points.map((p) => ({ x: p.x * c - p.y * s, y: p.x * s + p.y * c }));
};

export const signedArea = (points: Vec2[]): number => {
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    total += p.x * q.y - q.x * p.y;
  }
  return total / 2;
};

/** Outward half-planes of a counter-clockwise convex polygon. */
function halfPlanes(poly: Vec2[]): HalfPlane[] {
  const planes: HalfPlane[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-12) continue;
    // Wound counter-clockwise, the interior lies to the left of each edge, so
    // the outward normal is the edge direction turned a quarter turn clockwise.
    const nx = dy / length;
    const ny = -dx / length;
    planes.push({ nx, ny, d: nx * p.x + ny * p.y });
  }
  return planes;
}

function support(poly: Vec2[], nx: number, ny: number): number {
  let best = -Infinity;
  for (const p of poly) best = Math.max(best, nx * p.x + ny * p.y);
  return best;
}

/**
 * The largest radius the piece can be nudged in any direction and still pass.
 * Positive means it fits, non-positive means it jams. Both polygons must be
 * convex; every silhouette in this toy is.
 */
export function slack(piece: Vec2[], hole: Vec2[]): number {
  const planes = halfPlanes(hole);
  if (planes.length < 3 || piece.length < 3) return -Infinity;

  // Shift each half-plane inwards by how far the piece reaches that way.
  const limits = planes.map((plane) => ({
    nx: plane.nx,
    ny: plane.ny,
    c: plane.d - support(piece, plane.nx, plane.ny),
  }));

  // Maximising r subject to `n·t + r ≤ c` is a three-unknown linear program, so
  // the optimum sits on three active constraints. Try every triple.
  let best = -Infinity;
  const n = limits.length;
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      for (let c = b + 1; c < n; c++) {
        const p = limits[a];
        const q = limits[b];
        const r = limits[c];
        const m11 = p.nx - q.nx;
        const m12 = p.ny - q.ny;
        const m21 = p.nx - r.nx;
        const m22 = p.ny - r.ny;
        const det = m11 * m22 - m12 * m21;
        if (Math.abs(det) < 1e-12) continue;
        const b1 = p.c - q.c;
        const b2 = p.c - r.c;
        const tx = (b1 * m22 - b2 * m12) / det;
        const ty = (m11 * b2 - m21 * b1) / det;
        const radius = p.c - p.nx * tx - p.ny * ty;
        if (!Number.isFinite(radius)) continue;
        let ok = true;
        for (const limit of limits) {
          if (limit.nx * tx + limit.ny * ty + radius > limit.c + 1e-9) {
            ok = false;
            break;
          }
        }
        if (ok) best = Math.max(best, radius);
      }
    }
  }
  return best;
}

export interface Fit {
  /** Best-observed slack across the sweep. */
  slack: number;
  /** Rotation that achieved it, in degrees. */
  angle: number;
}

/** Sweep a piece through a full turn and report its best fit. */
export function bestFit(piece: Vec2[], hole: Vec2[], stepDeg = 0.25): Fit {
  let best: Fit = { slack: -Infinity, angle: 0 };
  for (let deg = 0; deg < 360; deg += stepDeg) {
    const s = slack(rotate(piece, (deg * Math.PI) / 180), hole);
    // A shape rotated by half a turn has the same bounding box, so ties are common
    // and the smallest angle should win. The epsilon keeps rounding noise from
    // handing the answer to whichever equivalent angle came out a bit-flip ahead.
    if (s > best.slack + 1e-9) best = { slack: s, angle: deg > 180 ? deg - 360 : deg };
  }
  return best;
}

/** All rotations, in degrees, at which the piece squeezes through. */
export function fitWindow(piece: Vec2[], hole: Vec2[], stepDeg = 0.25): number[] {
  const angles: number[] = [];
  for (let deg = -90; deg < 90; deg += stepDeg) {
    if (slack(rotate(piece, (deg * Math.PI) / 180), hole) > 0) angles.push(deg);
  }
  return angles;
}

/** The convex hull of a point set, counter-clockwise (Andrew's monotone chain). */
export function convexHull(points: Vec2[]): Vec2[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (sorted.length < 3) return sorted;
  const cross = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: Vec2[]) => {
    const out: Vec2[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 1e-12) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

function inside(point: Vec2, poly: Vec2[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) {
      hit = !hit;
    }
  }
  return hit;
}

function segmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length < 1e-18 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function crosses(a: Vec2[], b: Vec2[]): boolean {
  const side = (o: Vec2, p: Vec2, q: Vec2) => Math.sign((p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x));
  for (let i = 0; i < a.length; i++) {
    const p1 = a[i];
    const p2 = a[(i + 1) % a.length];
    for (let j = 0; j < b.length; j++) {
      const q1 = b[j];
      const q2 = b[(j + 1) % b.length];
      if (side(p1, p2, q1) * side(p1, p2, q2) < 0 && side(q1, q2, p1) * side(q1, q2, p2) < 0) return true;
    }
  }
  return false;
}

function boundaryDistance(p: Vec2, poly: Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) best = Math.min(best, segmentDistance(p, poly[i], poly[(i + 1) % poly.length]));
  return best;
}

/**
 * How much room a piece has in a hole as placed, for holes that are not
 * convex — the arch's, with its tongue — where `slack` does not apply.
 *
 * Positive is the narrowest gap between the two outlines with the piece wholly
 * inside the hole; negative means some part of the piece is outside it. For
 * two simple polygons whose boundaries do not cross, the narrowest gap is
 * always from a vertex of one to an edge of the other, which is all this
 * measures.
 */
export function clearance(piece: Vec2[], hole: Vec2[]): number {
  for (const p of piece) if (!inside(p, hole)) return -boundaryDistance(p, hole);
  for (const q of hole) if (inside(q, piece)) return -boundaryDistance(q, piece);
  if (crosses(piece, hole)) return 0;
  let best = Infinity;
  for (const p of piece) best = Math.min(best, boundaryDistance(p, hole));
  for (const q of hole) best = Math.min(best, boundaryDistance(q, piece));
  return best;
}
