import { BufferAttribute, BufferGeometry, ShapeUtils, Vector2 } from 'three';
import type { Vec2 } from './profiles';

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Builds the platonic solids this toy is made of: a prism whose cross-section is
 * one outline, or a plate punctuated by hole outlines.
 *
 * Everything visible and everything collidable comes out of this one function,
 * so a piece's mesh and its convex hull, and the lid's mesh and its triangle
 * mesh, are the same vertices. Nothing can drift out of sync, which is the only
 * way the fit tests can mean anything about what happens on screen.
 *
 * Rings are stacked top to bottom. Growing a ring outward is how the holes get
 * their countersink: the top ring of a hole is wider than the bore below it, so
 * a piece dropped slightly off-centre slides down the flare and centres itself
 * instead of balancing on the rim.
 */

export interface Ring {
  /** World height of this ring. */
  y: number;
  /** How far this ring's outline grows outward, in world metres. */
  expand: number;
}

export interface Profile {
  /** Outline in the parent's (x, z) plane, centred on its own origin. */
  points: Vec2[];
  /** Where this outline sits in the parent's plane. */
  centre: Vec2;
  /** Stacked rings, top first. Two or more. */
  rings: Ring[];
  /**
   * An exact outline for a ring's `expand`, in world metres, with the same
   * vertex count as `points`. Without it a ring is `points` scaled about the
   * centre, which only reads as an offset for convex outlines.
   */
  offset?: (expand: number) => Vec2[];
  /**
   * Share normals between stacked rings, so a ring of bevels reads as one
   * rounded edge. Around the outline, corners sharper than `CREASE_DEG` always
   * stay crisp and gentler ones are always smoothed, so a circle is round and a
   * semicircle is round with a sharp flat side.
   */
  roundEdges?: boolean;
}

/** A turn sharper than this between two outline edges is a crease, not a curve. */
const CREASE_DEG = 25;

const signedArea = (points: Vec2[]): number => {
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    total += p.x * q.y - q.x * p.y;
  }
  return total / 2;
};

function wind(points: Vec2[], clockwise: boolean): Vec2[] {
  const isCcw = signedArea(points) > 0;
  if (isCcw === !clockwise) return points;
  return [...points].reverse();
}

/** Distance from the outline's centre to its nearest edge. */
function inradius(points: Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    if (length < 1e-12) continue;
    best = Math.min(best, Math.abs(p.x * q.y - q.x * p.y) / length);
  }
  return Math.max(best, 1e-6);
}

/** Which outline vertices are corners rather than samples along a curve. */
function creases(points: Vec2[]): boolean[] {
  const n = points.length;
  const limit = Math.cos((CREASE_DEG * Math.PI) / 180);
  return points.map((p, i) => {
    const a = points[(i + n - 1) % n];
    const b = points[(i + 1) % n];
    const ux = p.x - a.x;
    const uy = p.y - a.y;
    const vx = b.x - p.x;
    const vy = b.y - p.y;
    const lengths = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    if (lengths < 1e-18) return true;
    return (ux * vx + uy * vy) / lengths < limit;
  });
}

export function buildSolid(outer: Profile, holes: Profile[] = []): BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const vertex = (x: number, y: number, z: number): number => {
    positions.push(x, y, z);
    return positions.length / 3 - 1;
  };
  const tri = (a: number, b: number, c: number) => indices.push(a, b, c);
  const quad = (a: number, b: number, c: number, d: number) => {
    tri(a, b, c);
    tri(a, c, d);
  };

  const profiles = [outer, ...holes];
  // three's triangulator expects a counter-clockwise outline with clockwise holes.
  const wound = profiles.map((p, i) => wind(p.points, i > 0));

  /** One ring's outline, placed in the parent's plane. */
  const ringOutline = (index: number, ring: Ring): Vec3[] => {
    const profile = profiles[index];
    let local: Vec2[];
    if (profile.offset) {
      local = wind(profile.offset(ring.expand), index > 0);
    } else {
      const scale = 1 + ring.expand / inradius(wound[index]);
      local = wound[index].map((p) => ({ x: p.x * scale, y: p.y * scale }));
    }
    return local.map((p) => ({ x: profile.centre.x + p.x, y: ring.y, z: profile.centre.y + p.y }));
  };

  // --- end caps ---------------------------------------------------------------
  // Caps get their own vertices so the rim between a wall and a face stays sharp.
  for (const cap of ['top', 'bottom'] as const) {
    const contour: Vector2[] = [];
    const holeContours: Vector2[][] = [];
    const lookup: number[] = [];

    profiles.forEach((profile, index) => {
      const ring = cap === 'top' ? profile.rings[0] : profile.rings[profile.rings.length - 1];
      const face = ringOutline(index, ring).map((p) => {
        lookup.push(vertex(p.x, p.y, p.z));
        return new Vector2(p.x, p.z);
      });
      if (index === 0) contour.push(...face);
      else holeContours.push(face);
    });

    for (const face of ShapeUtils.triangulateShape(contour, holeContours)) {
      // A face wound counter-clockwise in (x, z) points along -y, so the top cap
      // is reversed and the bottom cap is already facing the right way.
      if (cap === 'top') tri(lookup[face[2]], lookup[face[1]], lookup[face[0]]);
      else tri(lookup[face[0]], lookup[face[1]], lookup[face[2]]);
    }
  }

  // --- side walls -------------------------------------------------------------
  // A crease gets a vertex per side, so each flat wall keeps its own normal and
  // the piece reads as a moulded block rather than a blob; a curve shares one.
  // Index ranges of each hole's last band: the straight bore below the flare.
  const bores: [number, number][] = [];
  profiles.forEach((profile, index) => {
    const crease = creases(wound[index]);
    const n = crease.length;
    const rings = profile.rings.map((ring) => ringOutline(index, ring));
    const corners = (ring: Vec3[]) =>
      ring.map((p, i) => {
        const shared = vertex(p.x, p.y, p.z);
        return { into: shared, out: crease[i] ? vertex(p.x, p.y, p.z) : shared };
      });
    const shared = profile.roundEdges ? rings.map(corners) : null;
    for (let r = 0; r < rings.length - 1; r++) {
      const isBore = index > 0 && r === rings.length - 2;
      if (isBore) bores.push([indices.length, 0]);
      // Without rounded edges every band gets its own vertices, so the bevels
      // stay crisp instead of shading the whole wall.
      const top = shared ? shared[r] : corners(rings[r]);
      const bottom = shared ? shared[r + 1] : corners(rings[r + 1]);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        quad(top[i].out, top[j].into, bottom[j].into, bottom[i].out);
      }
      if (isBore) bores[bores.length - 1][1] = indices.length;
    }
  });

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  const uv: number[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    uv.push(positions[i] + positions[i + 1] * 0.7, positions[i + 2] + positions[i + 1] * 0.7);
  }
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geometry.setIndex(indices);
  // Group 1 is the straight bore of each hole, so a renderer can shade the
  // inside of the holes apart from the faces and the countersinks without the
  // collider knowing anything about it.
  if (bores.length) {
    let from = 0;
    for (const [start, end] of bores) {
      if (start > from) geometry.addGroup(from, start - from, 0);
      geometry.addGroup(start, end - start, 1);
      from = end;
    }
    if (from < indices.length) geometry.addGroup(from, indices.length - from, 0);
  }
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Convenience for round profiles. */
export const circlePoints = (radius: number, segments = 64): Vec2[] =>
  Array.from({ length: segments }, (_, i) => {
    const a = (i / segments) * Math.PI * 2;
    return { x: Math.cos(a) * radius, y: Math.sin(a) * radius };
  });
