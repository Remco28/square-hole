import type { BufferGeometry } from 'three';
import {
  COUNTER_HALF,
  LID_FLARE,
  LID_FLARE_DEPTH,
  LID_R,
  LID_RIM_H,
  LID_RIM_INNER_R,
  LID_T,
  PAIL_DEPTH,
  PAIL_OUTER_R,
  PAIL_WALL,
  PIECE_T,
  U,
} from '../config';
import { SHAPES, holeClearance, holeOutline, type ShapeSpec, type Vec2 } from './profiles';
import { buildSolid, circlePoints, type Profile } from './solid';

/**
 * Every solid in the scene, in the (x, z) plane with y as the prism axis.
 *
 * A piece's local origin sits at the centre of its prism, which is where Rapier
 * puts its centre of mass, so a body's translation is genuinely the piece's
 * position and the tests can assert on it directly. The lid's origin is the
 * centre of its top face.
 */

const world = (points: Vec2[]): Vec2[] => points.map((p) => ({ x: U(p.x), y: U(p.y) }));

/** A shape's exact offset, taking and giving world metres. */
const worldOffset = (spec: ShapeSpec, baseMm = 0): Profile['offset'] =>
  (expand) => world(spec.offset(baseMm + expand / U(1)));

/** The lid: a round plate with one hole per shape, each flared at the top face. */
export function lidGeometry(): BufferGeometry {
  const outer: Profile = {
    points: circlePoints(U(LID_R), 128),
    centre: { x: 0, y: 0 },
    rings: [
      // One continuous rounded edge. An overlapping decorative torus caused
      // a dotted seam and unstable self-shadows as the view turned.
      { y: 0, expand: -U(1.5) },
      { y: -U(0.4), expand: -U(0.5) },
      { y: -U(1.5), expand: 0 },
      { y: -U(LID_T - 1.5), expand: 0 },
      { y: -U(LID_T - 0.4), expand: -U(0.5) },
      { y: -U(LID_T), expand: -U(1.5) },
    ],
    roundEdges: true,
  };

  const holes: Profile[] = SHAPES.map((spec) => ({
    points: world(holeOutline(spec)),
    centre: { x: U(spec.hole.x), y: U(spec.hole.y) },
    rings: [
      { y: 0, expand: U(LID_FLARE) },
      { y: -U(LID_FLARE_DEPTH), expand: 0 },
      { y: -U(LID_T), expand: 0 },
    ],
    offset: worldOffset(spec, holeClearance(spec) / 2),
  }));

  return buildSolid(outer, holes);
}

/** One shape sorter piece: a flat prism of the piece's silhouette. */
export function pieceGeometry(spec: ShapeSpec): BufferGeometry {
  const half = U(PIECE_T) / 2;
  return buildSolid({
    points: world(spec.outline),
    centre: { x: 0, y: 0 },
    rings: [
      { y: half, expand: -U(0.25) },
      { y: half - U(0.25), expand: 0 },
      { y: -half + U(0.25), expand: 0 },
      { y: -half, expand: -U(0.25) },
    ],
    offset: worldOffset(spec),
  });
}

/**
 * The point clouds a piece's collider is the convex hull of: a plain prism of
 * the silhouette, or for a concave piece one prism per convex part, so the
 * arch's notch stays open to the lid's tongue instead of being filled in.
 *
 * Not the render mesh: its quarter-millimetre edge bevels hand the hull
 * builder hundreds of near-coplanar facets for no gain, since they are far
 * too small to matter to a collision.
 */
export function pieceHulls(spec: ShapeSpec): Float32Array[] {
  const half = U(PIECE_T) / 2;
  const prism = (outline: Vec2[]) =>
    new Float32Array(outline.flatMap((p) => [U(p.x), half, U(p.y), U(p.x), -half, U(p.y)]));
  return (spec.parts ?? [spec.outline]).map(prism);
}

/**
 * The raised rim around the lid's recessed panel, in lid coordinates. Its foot
 * is buried a millimetre into the plate so the two read as one moulding.
 */
export function lidRimGeometry(): BufferGeometry {
  const top = U(LID_RIM_H);
  const foot = -U(1);
  return buildSolid(
    {
      points: circlePoints(U(LID_R - 1.2), 128),
      centre: { x: 0, y: 0 },
      rings: [
        { y: top, expand: -U(1.6) },
        { y: top - U(0.5), expand: -U(0.5) },
        { y: top - U(1.6), expand: 0 },
        { y: foot, expand: 0 },
      ],
      roundEdges: true,
    },
    [
      {
        points: circlePoints(U(LID_RIM_INNER_R), 128),
        centre: { x: 0, y: 0 },
        rings: [
          { y: top, expand: U(1.6) },
          { y: top - U(0.5), expand: U(0.5) },
          { y: top - U(1.6), expand: 0 },
          { y: foot, expand: 0 },
        ],
        roundEdges: true,
      },
    ],
  );
}

/** The pail: a cylindrical wall with thickness, sitting on the counter. */
export function pailGeometry(): BufferGeometry {
  const outer: Profile = {
    points: circlePoints(U(PAIL_OUTER_R)),
    centre: { x: 0, y: 0 },
    rings: [
      { y: U(PAIL_DEPTH), expand: 0 },
      { y: 0, expand: 0 },
    ],
  };
  const bore: Profile = {
    points: circlePoints(U(PAIL_OUTER_R - PAIL_WALL)),
    centre: { x: 0, y: 0 },
    rings: [
      { y: U(PAIL_DEPTH), expand: 0 },
      { y: 0, expand: 0 },
    ],
  };
  return buildSolid(outer, [bore]);
}

export const counterSize = COUNTER_HALF * 2;

/** Where each piece's matching hole ends up, in world metres. */
export const holeCentres = SHAPES.map((spec) => ({
  kind: spec.kind,
  x: U(spec.hole.x),
  z: U(spec.hole.y),
}));
