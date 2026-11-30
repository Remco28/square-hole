import { describe, expect, it } from 'vitest';
import { scatter } from '../src/geometry/profiles';
import { createSim } from '../src/sim/world';

/** A small seeded generator, so a failure can be replayed. */
const seeded = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

describe('where the pieces start', () => {
  it('always in front of the tub, in reach, clear of the strap and of each other', () => {
    for (let s = 1; s <= 500; s++) {
      const spots = scatter(seeded(s));
      expect(spots).toHaveLength(6);
      for (const spot of spots) {
        const r = Math.hypot(spot.x, spot.y);
        // The camera looks in from 68 degrees; nothing starts behind the tub.
        let off = (Math.atan2(spot.y, spot.x) * 180) / Math.PI - 68;
        off = ((off + 540) % 360) - 180;
        expect(Math.abs(off), `seed ${s}`).toBeLessThanOrEqual(105 + 1e-9);
        expect(r, `seed ${s}`).toBeGreaterThanOrEqual(125);
        expect(r, `seed ${s}`).toBeLessThanOrEqual(178);
      }
      for (let i = 0; i < spots.length; i++)
        for (let j = i + 1; j < spots.length; j++)
          expect(Math.hypot(spots[i].x - spots[j].x, spots[i].y - spots[j].y), `seed ${s}`).toBeGreaterThanOrEqual(44);
    }
  });

  it('is a new scatter every Reset', async () => {
    const sim = await createSim(seeded(7));
    const before = sim.pieces.map((p) => ({ ...p.home }));
    sim.reset();
    const moved = sim.pieces.filter((p, i) => Math.hypot(p.home.x - before[i].x, p.home.z - before[i].z) > 0.01);
    expect(moved.length).toBeGreaterThan(0);
    for (const piece of sim.pieces) {
      const at = piece.body.translation();
      expect(Math.hypot(at.x - piece.home.x, at.z - piece.home.z)).toBeLessThan(1e-6);
    }
    sim.world.free();
  });
});
