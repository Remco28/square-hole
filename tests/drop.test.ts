import { beforeAll, describe, expect, it } from 'vitest';
import { CARRY_LIFT, LID_BOTTOM_Y, LID_TOP_Y, PAIL_OUTER_R, PIECE_T, U } from '../src/config';
import { holeCentres } from '../src/geometry/bodies';
import { SHAPES, type ShapeKind } from '../src/geometry/profiles';
import { createSim, type Piece, type Sim } from '../src/sim/world';

/**
 * The real proof, and the reason the mesh and the collider are the same vertices:
 * build the actual Rapier world, drop an actual piece at an actual hole, and see
 * whether it ends up inside the pail. No rendering, no browser.
 *
 * A piece has reached the pail when it sits below the lid and inside the pail's
 * wall. Jamming in the countersink and clattering off onto the counter both count
 * as not getting through, which is exactly the distinction the game is made of.
 *
 * These drops are the shape of the game, not a stress test: dead centre over the
 * hole, released from the height a carried piece rides at.
 */

let sim: Sim;

beforeAll(async () => {
  sim = await createSim();
});

const yawQuaternion = (degrees: number) => {
  const yaw = (degrees * Math.PI) / 180;
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
};

function insidePail(piece: Piece): boolean {
  const position = piece.body.translation();
  return position.y < LID_BOTTOM_Y && Math.hypot(position.x, position.z) < U(PAIL_OUTER_R);
}

function drop(kind: ShapeKind, holeKind: ShapeKind, yawDeg = 0, offsetMm = 0, offsetZMm = 0): boolean {
  sim.reset();
  const piece = sim.pieces.find((candidate) => candidate.spec.kind === kind);
  const hole = holeCentres.find((candidate) => candidate.kind === holeKind);
  if (!piece || !hole) throw new Error(`no ${kind} piece or ${holeKind} hole`);

  piece.body.setTranslation(
    { x: hole.x + U(offsetMm), y: LID_TOP_Y + U(CARRY_LIFT), z: hole.z + U(offsetZMm) },
    true,
  );
  piece.body.setRotation(yawQuaternion(yawDeg), true);
  piece.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
  piece.body.setAngvel({ x: 0, y: 0, z: 0 }, true);

  // Four seconds at the sim's own fixed step.
  for (let i = 0; i < 480; i++) sim.step(1 / 120);
  return insidePail(piece);
}

/**
 * A player lets go a few millimetres from dead centre. The countersink and the
 * slick lid are there so that still works: a piece that catches one side slides
 * in rather than wedging.
 */
const OFF = 3;
const AROUND = [
  [OFF, 0],
  [0, OFF],
  [-OFF, 0],
  [0, -OFF],
] as const;

describe('the square hole takes everything', () => {
  const kinds = SHAPES.map(spec => spec.kind);
  const permutations = (remaining: ShapeKind[]): ShapeKind[][] => remaining.length === 0
    ? [[]]
    : remaining.flatMap((kind, i) => permutations(remaining.filter((_, j) => i !== j)).map(tail => [kind, ...tail]));
  // Six pieces make 720 orders, too many to drop every one. Taking every
  // twelfth gives each piece ten rounds as the first one in, with a spread of
  // what lands on top of it, while the suite stays quick.
  const orders = permutations(kinds).filter((_, i) => i % 12 === 0);
  it.each(orders.map(order => [order.join(', '), order] as const))(
    'has room for the whole round: %s', (_label, order) => {
      sim.reset();
      const hole = holeCentres.find(h => h.kind === 'square')!;
      for (const kind of order) {
        const piece = sim.pieces.find(p => p.spec.kind === kind)!;
        piece.body.setTranslation({ x: hole.x, y: LID_TOP_Y + U(CARRY_LIFT), z: hole.z }, true);
        for (let i = 0; i < 360; i++) sim.step(1 / 120);
      }
      for (const piece of sim.pieces) {
        expect(insidePail(piece), piece.spec.kind).toBe(true);
        const q = piece.body.rotation();
        const p = piece.body.translation();
        // Highest point of the un-beveled prism, including a tilted stack.
        const maxY = Math.max(...piece.spec.outline.flatMap(v => [-1, 1].map(sign =>
          p.y + 2 * (q.x * q.y + q.w * q.z) * U(v.x)
          + (1 - 2 * (q.x * q.x + q.z * q.z)) * sign * U(PIECE_T) / 2
          + 2 * (q.y * q.z - q.w * q.x) * U(v.y),
        )));
        expect(maxY, `${piece.spec.kind} must clear the underside`).toBeLessThan(LID_BOTTOM_Y);
      }
    },
  );

  it.each(SHAPES.map((spec) => [spec.label, spec.kind] as const))(
    'drops the %s in',
    (_label, kind) => {
      expect(drop(kind, 'square', 0)).toBe(true);
    },
  );

  it.each(SHAPES.map((spec) => [spec.label, spec.kind] as const))(
    'takes the %s when the player is a few millimetres off',
    (_label, kind) => {
      for (const [x, z] of AROUND) expect(drop(kind, 'square', 0, x, z), `off by (${x}, ${z})`).toBe(true);
    },
  );

  it('refuses a square presented corner-first', () => {
    expect(drop('square', 'square', 45)).toBe(false);
  });

  it('refuses an arch turned across the hole', () => {
    expect(drop('arch', 'square', 45)).toBe(false);
  });
});

describe('the other holes still mean something', () => {
  it.each([
    ['square', 'square'],
    ['rectangle', 'rectangle'],
    ['circle', 'circle'],
    ['triangle', 'triangle'],
    ['semicircle', 'semicircle'],
    ['arch', 'arch'],
  ] as const)('takes the %s piece in its own hole, even a few millimetres off', (kind, hole) => {
    expect(drop(kind, hole, 0)).toBe(true);
    for (const [x, z] of AROUND) expect(drop(kind, hole, 0, x, z), `off by (${x}, ${z})`).toBe(true);
  });

  it('refuses the square in the round hole at any angle', () => {
    expect(drop('square', 'circle', 0)).toBe(false);
    expect(drop('square', 'circle', 45)).toBe(false);
  });

  it('refuses pieces in holes they do not belong to', () => {
    expect(drop('square', 'triangle')).toBe(false);
    expect(drop('square', 'rectangle')).toBe(false);
    expect(drop('rectangle', 'circle')).toBe(false);
    expect(drop('circle', 'triangle')).toBe(false);
    expect(drop('triangle', 'circle')).toBe(false);
    expect(drop('arch', 'circle')).toBe(false);
    expect(drop('arch', 'rectangle')).toBe(false);
    expect(drop('square', 'arch')).toBe(false);
  });
});
