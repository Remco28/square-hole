import { beforeAll, describe, expect, it } from 'vitest';
import { U } from '../src/config';
import { createSim, type Sim } from '../src/sim/world';

/**
 * A piece left alone stays where it was left.
 *
 * Both of these once failed in the browser as pieces visibly shivering on the
 * counter and wandering off: the disc and the semicircle on a box-shaped
 * counter, and a semicircle balanced on the corner at the bottom of its curve.
 */

let sim: Sim;

beforeAll(async () => {
  // Seeded, so a layout that fails can be replayed.
  let seed = 11;
  sim = await createSim(() => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646);
});

const run = (seconds: number) => {
  for (let i = 0; i < seconds * 120; i++) sim.step(1 / 120);
};

describe('a piece at rest', () => {
  it('stays put where it starts, and goes to sleep', () => {
    sim.reset();
    run(2);
    for (const piece of sim.pieces) {
      const at = piece.body.translation();
      expect(Math.hypot(at.x - piece.home.x, at.z - piece.home.z), piece.spec.kind).toBeLessThan(U(1));
      expect(piece.body.isSleeping(), `${piece.spec.kind} should be asleep`).toBe(true);
    }
  });

  it('settles after being dropped on the counter, whichever way it lands', () => {
    // A fixed spread of tilts, including ones that stand a piece on its edge.
    const tilts = [0, 0.4, 0.9, 1.3, 1.57];
    for (const tilt of tilts) {
      sim.reset();
      for (const piece of sim.pieces) {
        const yaw = piece.index * 0.7;
        piece.body.setTranslation({ x: piece.home.x, y: U(40), z: piece.home.z }, true);
        // Tilt about x, then yaw about y.
        const sx = Math.sin(tilt / 2);
        const cx = Math.cos(tilt / 2);
        const sy = Math.sin(yaw / 2);
        const cy = Math.cos(yaw / 2);
        piece.body.setRotation({ x: cy * sx, y: sy * cx, z: -sy * sx, w: cy * cx }, true);
      }
      run(4);
      const settled = sim.pieces.map((piece) => ({ ...piece.body.translation() }));
      run(4);
      for (const piece of sim.pieces) {
        const before = settled[piece.index];
        const at = piece.body.translation();
        const label = `${piece.spec.kind} dropped at ${tilt} rad`;
        expect(Math.hypot(at.x - before.x, at.z - before.z), label).toBeLessThan(U(0.5));
        expect(piece.body.isSleeping(), `${label} should be asleep`).toBe(true);
      }
    }
  });
});
