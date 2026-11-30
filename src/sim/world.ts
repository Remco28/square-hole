import RAPIER from '@dimforge/rapier3d-compat';
import type { BufferGeometry, Mesh } from 'three';
import {
  COUNTER_HALF,
  FIXED_DT,
  GRAVITY_Y,
  LID_BOTTOM_Y,
  LID_FRICTION,
  LID_TOP_Y,
  PAIL_FLOOR_T,
  PAIL_OUTER_R,
  PAIL_WALL,
  PIECE_T,
  SETTLE_SPEED,
  SETTLE_SPIN,
  U,
} from '../config';
import { lidGeometry, lidRimGeometry, pailGeometry, pieceHulls } from '../geometry/bodies';
import { SHAPES, scatter, type ShapeSpec } from '../geometry/profiles';

/**
 * The physics world. Geometry comes from `geometry/bodies.ts` and is handed to
 * both the renderer and Rapier, so what you see is exactly what collides: the
 * lid's triangle mesh really does have the flared holes you can look at.
 */

export interface Piece {
  index: number;
  spec: ShapeSpec;
  body: RAPIER.RigidBody;
  /** Where this piece started this round; Reset picks new ones. */
  home: { x: number; y: number; z: number };
  mesh: Mesh;
}

export interface Substep {
  /** Runs before every fixed step, so anything driving a body stays stiff at 120 Hz. */
  before(dt: number): void;
}

export interface Sim {
  world: RAPIER.World;
  pieces: Piece[];
  /**
   * The lid and the pail, both nailed down. They used to be kinematic for the
   * end-of-round pour; with that gone they are fixed like the counter, and the
   * pieces are the only moving bodies in the scene.
   */
  lid: RAPIER.RigidBody;
  pail: RAPIER.RigidBody;
  /** Where the lid rests. */
  lidHome: { x: number; y: number; z: number };
  /** Steps the world in fixed slices, calling `hook` before each one. */
  step(elapsed: number, hook?: Substep): void;
  /** True when nothing is moving, so the caller can skip the step entirely. */
  asleep(): boolean;
  /**
   * True when every piece has stopped moving.
   *
   * A different question from `asleep`, asked by the settle sound: a piece can
   * be briefly still-eyed between bounces while the solver still has it awake.
   */
  settled(): boolean;
  /** True when every piece has gone through a hole and is sitting in the pail. */
  allBuried(): boolean;
  /** Scatters every piece across the front of the counter again, at random. */
  reset(): void;
}

/** Cells across the counter's heightfield. It is flat, so this barely matters. */
const COUNTER_TILES = 24;

function trimesh(geometry: BufferGeometry): { vertices: Float32Array; indices: Uint32Array } {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  if (!index) throw new Error('a collider needs an indexed geometry');
  return {
    vertices: new Float32Array(position.array),
    indices: new Uint32Array(index.array),
  };
}

/**
 * Flags for every mesh in this scene, and they are load-bearing.
 *
 * These meshes are closed solids, built with duplicated vertices so that sharp
 * edges keep their own shading. That means Rapier has to be told two things:
 *
 * - `ORIENTED` so it knows which side of the surface is solid. Without it the
 *   narrow phase cannot reason about a piece that is inside a hole at all.
 * - `FIX_INTERNAL_EDGES` because the lid is mostly flat surfaces meeting at
 *   right angles. Its own documentation says that without it contact normals
 *   around shared edges produce "incorrect bumps in physics simulation
 *   (especially on flat surfaces)" — which is exactly the phantom contact that
 *   held pieces hovering inside a hole they had clearance to fall through. The
 *   flag also merges the duplicated vertices, which the edge fix needs in order
 *   to see the mesh as connected at all.
 */
const SOLID_MESH_FLAGS = RAPIER.TriMeshFlags.ORIENTED | RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES;

/**
 * @param random where the pieces start is random; tests pass a seeded one.
 */
export async function createSim(random: () => number = Math.random): Promise<Sim> {
  await RAPIER.init();

  const world = new RAPIER.World({ x: 0, y: GRAVITY_Y, z: 0 });
  world.timestep = FIXED_DT;

  // --- the counter: the table top at y = 0, which is also the pail's floor ---
  const counterBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  // A flat heightfield, not a box. A piece resting on a box face far from the
  // box's centre never sits still in Rapier: the 48-sided disc rattled and
  // walked a centimetre or more, and the semicircle rocked on the spot for as
  // long as anyone watched. A heightfield is Rapier's own shape for ground,
  // and on it every piece settles at once and sleeps.
  world.createCollider(
    RAPIER.ColliderDesc.heightfield(
      COUNTER_TILES,
      COUNTER_TILES,
      new Float32Array((COUNTER_TILES + 1) * (COUNTER_TILES + 1)),
      { x: COUNTER_HALF * 2, y: 1, z: COUNTER_HALF * 2 },
    )
      .setFriction(0.8)
      .setRestitution(0.05),
    counterBody,
  );

  // --- the pail: a tub standing on the counter, open at the top ---
  // Fixed: nothing in the game moves it. Its floor collider below is buried so
  // its top face is exactly the counter, and only shows as the dark disc a
  // seated piece rests on.
  const pail = trimesh(pailGeometry());
  const pailBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(
    RAPIER.ColliderDesc.trimesh(pail.vertices, pail.indices, SOLID_MESH_FLAGS)
      .setFriction(0.5)
      .setRestitution(0.1),
    pailBody,
  );
  world.createCollider(
    // The pail's own floor, buried so its top face is the counter the pieces
    // already rest on — a seated piece lands on it, flush and invisible.
    RAPIER.ColliderDesc.cylinder(
      U(PAIL_FLOOR_T) / 2,
      U(PAIL_OUTER_R - PAIL_WALL),
    )
      .setTranslation(0, -U(PAIL_FLOOR_T) / 2, 0)
      .setFriction(0.5)
      .setRestitution(0.1),
    pailBody,
  );

  // --- the lid: the plate everything has to get through ---
  const lid = trimesh(lidGeometry());
  const lidHome = { x: 0, y: LID_TOP_Y, z: 0 };
  const lidBody = world.createRigidBody(
    RAPIER.RigidBodyDesc.fixed().setTranslation(lidHome.x, lidHome.y, lidHome.z),
  );
  world.createCollider(
    // Slick, like moulded plastic: a piece that does catch an edge can slide free
    // instead of wedging. See `LID_FRICTION` for why the lid's own value wins.
    RAPIER.ColliderDesc.trimesh(lid.vertices, lid.indices, SOLID_MESH_FLAGS)
      .setFriction(LID_FRICTION)
      .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
      .setRestitution(0.05),
    lidBody,
  );
  const rim = trimesh(lidRimGeometry());
  world.createCollider(
    RAPIER.ColliderDesc.trimesh(rim.vertices, rim.indices, SOLID_MESH_FLAGS)
      .setFriction(0.3)
      .setRestitution(0.05),
    lidBody,
  );

  // --- the pieces ---
  const homes = () =>
    scatter(random).map((spot) => ({ x: U(spot.x), y: U(PIECE_T) / 2, z: U(spot.y) }));
  const firstHomes = homes();
  const pieces: Piece[] = SHAPES.map((spec: ShapeSpec, index: number) => {
    const home = firstHomes[index];
    // No CCD here, on purpose. A piece is released from 20 mm above the lid and
    // covers about 20 world millimetres per step, while the plate is 160 world
    // millimetres thick, so a piece cannot cross it in one step. Turning CCD on
    // was tried and changed nothing except to add moving parts.
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(home.x, home.y, home.z)
        .setLinearDamping(0.1)
        .setAngularDamping(0.6),
    );
    // One hull for a convex piece; a compound of hulls for the arch, whose
    // notch has to stay open for the tongue in its hole.
    for (const points of pieceHulls(spec)) {
      const hull = RAPIER.ColliderDesc.convexHull(points);
      if (!hull) throw new Error(`could not build a collider for the ${spec.kind}`);
      world.createCollider(hull.setDensity(900).setFriction(0.7).setRestitution(0.08), body);
    }
    return { index, spec, body, home, mesh: null as unknown as Mesh };
  });

  let accumulator = 0;

  const bore = U(PAIL_OUTER_R - PAIL_WALL);

  return {
    world,
    pieces,
    lid: lidBody,
    pail: pailBody,
    lidHome,
    step(elapsed: number, hook?: Substep) {
      accumulator = Math.min(accumulator + elapsed, 0.25);
      while (accumulator >= FIXED_DT) {
        hook?.before(FIXED_DT);
        world.step();
        accumulator -= FIXED_DT;
      }
    },
    asleep: () => pieces.every((piece) => piece.body.isSleeping()),
    settled: () =>
      pieces.every((piece) => {
        const velocity = piece.body.linvel();
        const spin = piece.body.angvel();
        return (
          Math.hypot(velocity.x, velocity.y, velocity.z) < U(SETTLE_SPEED) &&
          Math.hypot(spin.x, spin.y, spin.z) < SETTLE_SPIN
        );
      }),
    // Below the lid and inside the pail's bore. A resting piece sits on the
    // counter, so this is asking whether it got there through a hole rather than
    // by being dropped next to the pail.
    allBuried: () =>
      pieces.every((piece) => {
        const position = piece.body.translation();
        return position.y < LID_BOTTOM_Y && Math.hypot(position.x, position.z) < bore;
      }),
    reset() {
      const next = homes();
      for (const piece of pieces) {
        piece.home = next[piece.index];
        piece.body.setTranslation(piece.home, true);
        piece.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
        piece.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        piece.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        piece.body.setGravityScale(1, true);
      }
      accumulator = 0;
    },
  };
}
