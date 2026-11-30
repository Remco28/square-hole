import { afterEach, describe, expect, it, vi } from 'vitest';
import { CARRY_Y, LID_BOTTOM_Y, LID_TOP_Y } from '../src/config';
import { holeCentres } from '../src/geometry/bodies';
import { Grabber } from '../src/sim/grab';
import { createSim } from '../src/sim/world';

afterEach(() => vi.unstubAllGlobals());

describe('touch pickup and recovery', () => {
  it('slides a grabbed piece under the pointer instead of keeping its world xz', async () => {
    const sim = await createSim();
    const piece = sim.pieces.find(p => p.spec.kind === 'square')!;
    const pos = piece.body.translation();
    const start = { x: pos.x, z: pos.z };
    const underPointer = { x: start.x + 0.4, z: start.z + 0.05 };
    vi.stubGlobal('window', new EventTarget());
    const element = new EventTarget();
    // Perspective: the same click hits the piece at its centre and the carry
    // plane further along the ray.
    const grabber = new Grabber({
      element: element as HTMLElement,
      pick: () => piece,
      atY: (_x: number, _y: number, height: number) => height > 1 ? underPointer : { x: start.x, z: start.z },
    });
    const event = new Event('pointerdown');
    Object.assign(event, { pointerId: 1, clientX: 0, clientY: 0, button: 0, pointerType: 'mouse' });
    element.dispatchEvent(event);
    expect(grabber.holding).toBe(piece);
    const target = (grabber as unknown as { target: { x: number; z: number } }).target;
    expect(target.x, 'piece should ride the pointer ray, not stay at the click xz').toBeCloseTo(underPointer.x, 5);
    expect(target.z).toBeCloseTo(underPointer.z, 5);
    sim.world.free();
  });

  it('lifts a rectangle rejected by the circle, keeps it through a twist, and drops it when the last finger lifts', async () => {
    const sim = await createSim();
    const piece = sim.pieces.find(p => p.spec.kind === 'rectangle')!;
    const hole = holeCentres.find(h => h.kind === 'circle')!;
    piece.body.setTranslation({ x: hole.x, y: CARRY_Y, z: hole.z }, true);
    for (let i = 0; i < 480; i++) sim.step(1 / 120);
    expect(piece.body.translation().y).toBeGreaterThan(LID_BOTTOM_Y);
    vi.stubGlobal('window', new EventTarget());
    const element = new EventTarget();
    const grabber = new Grabber({ element: element as HTMLElement, pick: () => piece, atY: () => hole });
    const send = (type: string, pointerId = 1, x = 0, y = 0) => {
      const event = new Event(type);
      Object.assign(event, { pointerId, clientX: x, clientY: y, button: 0, pointerType: 'touch' });
      element.dispatchEvent(event);
    };
    send('pointerdown');
    expect(grabber.holding).toBe(piece);
    for (let i = 0; i < 120; i++) sim.step(1 / 120, grabber);
    expect(piece.body.translation().y).toBeGreaterThan(LID_TOP_Y + 0.18);
    expect(piece.body.translation().y).toBeCloseTo(CARRY_Y, 3);
    // A second finger turns the piece.
    send('pointerdown', 2, 50, 0);
    send('pointermove', 2, 0, 50);
    sim.step(1 / 60, grabber);
    expect(Math.abs(piece.body.rotation().y)).toBeGreaterThan(0.5);
    // Lifting the first finger hands the piece to the second; it is still held.
    send('pointerup');
    expect(grabber.holding).toBe(piece);
    // Lifting the last finger drops it.
    send('pointerup', 2);
    for (let i = 0; i < 120 && grabber.holding; i++) sim.step(1 / 120, grabber);
    expect(grabber.holding).toBeNull();
    expect(piece.body.isDynamic()).toBe(true);
    expect(piece.body.gravityScale()).toBe(1);
    sim.world.free();
  });

  it('drops a touch-dragged piece on its outline when the finger lifts', async () => {
    const sim = await createSim();
    const piece = sim.pieces[0]!;
    vi.stubGlobal('window', new EventTarget());
    const element = new EventTarget();
    const home = { x: piece.home.x, z: piece.home.z };
    const over = { x: 0.3, z: -0.2 };
    const grabber = new Grabber({
      element: element as HTMLElement,
      pick: () => piece,
      atY: (x: number) => (x === 99 ? over : home),
    });
    const send = (type: string, x = 0) => {
      const event = new Event(type);
      Object.assign(event, { pointerId: 1, clientX: x, clientY: 0, button: 0, pointerType: 'touch' });
      element.dispatchEvent(event);
    };
    send('pointerdown');
    send('pointermove', 99);
    send('pointerup', 99);
    // It lets go once it has reached where the finger took it.
    for (let i = 0; i < 120 && grabber.holding; i++) sim.step(1 / 120, grabber);
    expect(grabber.holding).toBeNull();
    const at = piece.body.translation();
    expect(Math.hypot(at.x - over.x, at.z - over.z)).toBeLessThan(0.01);
    sim.world.free();
  });

  it('puts a tapped piece back down exactly where it was, rather than holding on to it', async () => {
    const sim = await createSim();
    const piece = sim.pieces[0]!;
    vi.stubGlobal('window', new EventTarget());
    const element = new EventTarget();
    const start = { x: piece.home.x, z: piece.home.z };
    // Aimed at the lid's height, the same press sits a few centimetres nearer
    // the camera than the piece does; a tap must not move it there.
    const grabber = new Grabber({
      element: element as HTMLElement,
      pick: () => piece,
      atY: (_x: number, _y: number, height: number) => (height > 1 ? { x: start.x - 0.5, z: start.z + 0.5 } : start),
    });
    const send = (type: string) => {
      const event = new Event(type);
      Object.assign(event, { pointerId: 1, clientX: 0, clientY: 0, button: 0, pointerType: 'touch' });
      element.dispatchEvent(event);
    };
    send('pointerdown');
    send('pointerup');
    for (let i = 0; i < 120 && grabber.holding; i++) sim.step(1 / 120, grabber);
    expect(grabber.holding).toBeNull();
    const at = piece.body.translation();
    expect(Math.hypot(at.x - start.x, at.z - start.z)).toBeLessThan(0.01);
    sim.world.free();
  });

  it('drops a mouse-dragged piece on release', async () => {
    const sim = await createSim();
    const piece = sim.pieces[0]!;
    vi.stubGlobal('window', new EventTarget());
    const element = new EventTarget();
    const grabber = new Grabber({ element: element as HTMLElement, pick: () => piece, atY: () => ({ x: 0, z: 0 }) });
    const send = (type: string, x = 0, y = 0) => {
      const event = new Event(type);
      Object.assign(event, { pointerId: 1, clientX: x, clientY: y, button: 0, pointerType: 'mouse' });
      element.dispatchEvent(event);
    };
    send('pointerdown');
    send('pointermove', 40, 0);
    send('pointerup');
    // It lets go once it has caught up with the pointer, not before.
    expect(grabber.holding).toBe(piece);
    for (let i = 0; i < 120 && grabber.holding; i++) sim.step(1 / 120, grabber);
    expect(grabber.holding).toBeNull();
    sim.world.free();
  });

  it('carries a quickly released piece all the way to the pointer before dropping it', async () => {
    const sim = await createSim();
    const piece = sim.pieces[0]!;
    vi.stubGlobal('window', new EventTarget());
    const element = new EventTarget();
    const home = { x: piece.home.x, z: piece.home.z };
    const far = { x: 0.5, z: -0.6 };
    const grabber = new Grabber({ element: element as HTMLElement, pick: () => piece, atY: (x: number) => (x === 99 ? far : home) });
    const send = (type: string, x = 0) => {
      const event = new Event(type);
      Object.assign(event, { pointerId: 1, clientX: x, clientY: 0, button: 0, pointerType: 'mouse' });
      element.dispatchEvent(event);
    };
    // Press, flick far away, and let go with no time in between.
    send('pointerdown');
    send('pointermove', 99);
    send('pointerup', 99);
    for (let i = 0; i < 120 && grabber.holding; i++) sim.step(1 / 120, grabber);
    expect(grabber.holding).toBeNull();
    const at = piece.body.translation();
    expect(Math.hypot(at.x - far.x, at.z - far.z)).toBeLessThan(0.01);
    sim.world.free();
  });

  it('aims a touch carry above the finger', async () => {
    const sim = await createSim();
    const piece = sim.pieces[0]!;
    vi.stubGlobal('window', new EventTarget());
    const element = new EventTarget();
    const carryY: number[] = [];
    const grabber = new Grabber({
      element: element as HTMLElement,
      pick: () => piece,
      atY: (_x: number, y: number, height: number) => {
        if (height > 1) carryY.push(y);
        return { x: 0, z: 0 };
      },
    });
    const event = new Event('pointerdown');
    Object.assign(event, { pointerId: 1, clientX: 10, clientY: 200, button: 0, pointerType: 'touch' });
    element.dispatchEvent(event);
    expect(grabber.holding).toBe(piece);
    expect(carryY[0]).toBe(200 - 64);
    sim.world.free();
  });
});
