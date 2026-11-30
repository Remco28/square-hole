import {
  CARRY_Y,
  GRAB_GRAVITY_SCALE,
  LID_TOP_Y,
  GRAB_OMEGA,
  PLAY_RADIUS,
  ROTATE_STEP_DEG,
  U,
} from '../config';
import type { Piece, Substep } from './world';
import { RigidBodyType } from '@dimforge/rapier3d-compat';

/**
 * The hand.
 *
 * A carried piece behaves like something held rather than something thrown. A
 * kinematic hand lifts it out of contact and toward the pointer on the horizontal
 * carry plane. It is held flat with
 * only its yaw under the player's control — which is how a real hand carries a
 * block, and it makes the puzzle about rotation and placement rather than about
 * fighting a wobbling box.
 *
 * Press, drag, let go. Pressing a piece picks it up, dragging carries it (its
 * outline on the lid shows where it will land, so you can tease the hole
 * before committing), and letting go drops it. Gravity and collision then
 * decide whether it goes through, and nothing here ever helps it along.
 * There is no "tap to pick up, tap again to drop": players expected the
 * second tap to drop it at its outline and it went to the tap instead.
 *
 * Aiming is done at the lid's face, not at the height the piece rides. The
 * camera looks down at a slant, so a piece held 20 mm up and drawn under the
 * pointer would land 10 to 13 mm short of where it appeared to be: further
 * than any hole forgives. Aimed at the lid, the spot you point at is the spot
 * it lands on, and the held piece floats just above it, like a block held over
 * a hole. The renderer draws its outline on the lid to show exactly where.
 */
const AIM_Y = LID_TOP_Y;

/**
 * A released piece lets go once it has caught up with the pointer: the hand
 * trails it by a tenth of a second, and a quick flick would otherwise drop it
 * short of its outline. It waits until this close, or this long at most.
 */
const PLACE_SNAP = U(0.5);
const PLACE_TIMEOUT = 0.6;

export interface GrabDeps {
  element: HTMLElement;
  /** The piece under the pointer, or null. */
  pick(clientX: number, clientY: number): Piece | null;
  /** Where the pointer ray meets a horizontal plane at world Y. */
  atY(clientX: number, clientY: number, y: number): { x: number; z: number } | null;
  onChange?(piece: Piece | null): void;
}

const yawQuaternion = (yaw: number) => ({
  x: 0,
  y: Math.sin(yaw / 2),
  z: 0,
  w: Math.cos(yaw / 2),
});

/** How far above a finger the piece rides, so the fingertip does not hide it. */
const TOUCH_AIM_PX = 64;

const isTouch = (type: string): boolean => type === 'touch' || type === 'pen';

export class Grabber implements Substep {
  /**
   * Master switch for the hand. Currently always on during play; the flag stays
   * so some future mode (a replay, a cutscene) can own the toy for a while.
   */
  enabled = true;
  private readonly deps: GrabDeps;
  private held: Piece | null = null;
  private yaw = 0;
  /** From the pointer's carry-plane point to the piece's centre, so it never jumps. */
  private offset = { x: 0, z: 0 };
  private target = { x: 0, z: 0 };
  private carrier: number | null = null;
  private rotator: number | null = null;
  private lastX = 0;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private twist: { angle: number; yaw: number } | null = null;
  /** Seconds left for a released piece to reach its outline, or null while held. */
  private placing: number | null = null;
  /** Where the piece was picked up from, and whether it has been moved or turned since. */
  private pickedFrom = { x: 0, z: 0 };
  private press = { x: 0, y: 0 };
  private moved = false;
  private pointerType = 'mouse';

  constructor(deps: GrabDeps) {
    this.deps = deps;
    const element = deps.element;
    element.addEventListener('pointerdown', this.onDown);
    element.addEventListener('pointermove', this.onMove);
    element.addEventListener('pointerup', this.onUp);
    element.addEventListener('pointercancel', this.onUp);
    element.addEventListener('lostpointercapture', this.onUp);
    element.addEventListener('contextmenu', (event) => event.preventDefault());
    element.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('blur', () => this.drop());
  }

  get holding(): Piece | null {
    return this.held;
  }

  /** Turn the held piece. Positive is clockwise as seen on screen. */
  rotate(radians: number): void {
    if (!this.held) return;
    this.moved = true;
    this.yaw -= radians;
  }

  rotateSteps(steps: number): void {
    this.rotate((steps * ROTATE_STEP_DEG * Math.PI) / 180);
  }

  /** Puts the carried piece down. */
  drop(): void {
    const held = this.held;
    if (!held) return;
    held.body.setBodyType(RigidBodyType.Dynamic, true);
    held.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    held.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    held.body.setGravityScale(1, true);
    held.body.wakeUp();
    this.held = null;
    this.carrier = null;
    this.rotator = null;
    this.twist = null;
    this.placing = null;
    this.pointers.clear();
    this.deps.onChange?.(null);
  }

  private aim(event: { clientX: number; clientY: number; pointerType?: string }): { x: number; y: number } {
    const type = event.pointerType ?? this.pointerType;
    const lift = isTouch(type) ? TOUCH_AIM_PX : 0;
    return { x: event.clientX, y: event.clientY - lift };
  }

  before(dt: number): void {
    const held = this.held;
    if (!held) return;
    const body = held.body;
    const position = body.translation();
    const target = this.clampedTarget();
    if (this.placing !== null) {
      this.placing -= dt;
      const gap = Math.hypot(target.x - position.x, target.z - position.z);
      if (gap < PLACE_SNAP || this.placing <= 0) {
        this.drop();
        return;
      }
    }
    const blend = 1 - Math.exp(-GRAB_OMEGA * dt);
    body.setNextKinematicTranslation({
      x: position.x + (target.x - position.x) * blend,
      y: position.y + (CARRY_Y - position.y) * blend,
      z: position.z + (target.z - position.z) * blend,
    });
    body.setNextKinematicRotation(yawQuaternion(this.yaw));
  }

  /** Keeps a carried piece inside the play area so it can never be lost off-screen. */
  private clampedTarget(): { x: number; z: number } {
    // PLAY_RADIUS is toy millimetres; the target rides in world metres.
    const limit = U(PLAY_RADIUS);
    const radius = Math.hypot(this.target.x, this.target.z);
    if (radius <= limit) return this.target;
    const scale = limit / radius;
    return { x: this.target.x * scale, z: this.target.z * scale };
  }

  private onDown = (event: PointerEvent): void => {
    if (!this.enabled || this.placing !== null) return;
    this.pointerType = event.pointerType || this.pointerType;
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    // Capture keeps a drag alive past the canvas edge. It is a nicety, so a
    // browser refusing it must not stop a pick-up or a twist.
    try {
      this.deps.element.setPointerCapture?.(event.pointerId);
    } catch {
      /* not capturable; the drag still works inside the canvas */
    }

    // A second finger on a held piece twists it. The angle between the two
    // fingers sets the piece's turn.
    if (this.pointers.size >= 2 && this.held) {
      const [a, b] = [...this.pointers.values()];
      this.twist = { angle: Math.atan2(b.y - a.y, b.x - a.x), yaw: this.yaw };
      this.moved = true;
      return;
    }
    if (event.button === 2) {
      if (this.held) {
        this.rotator = event.pointerId;
        this.lastX = event.clientX;
      }
      return;
    }
    if (this.held) return;
    if (event.button !== 0 && event.pointerType !== 'touch') return;

    const piece = this.deps.pick(event.clientX, event.clientY);
    if (!piece) return;
    const position = piece.body.translation();
    const grabAt = this.deps.atY(event.clientX, event.clientY, position.y);
    const aim = this.aim(event);
    const point = this.deps.atY(aim.x, aim.y, AIM_Y);
    if (!grabAt || !point) return;
    this.held = piece;
    this.carrier = event.pointerId;
    this.pickedFrom = { x: position.x, z: position.z };
    this.press = { x: event.clientX, y: event.clientY };
    this.moved = false;
    const q = piece.body.rotation();
    this.yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z));
    // Offset is measured at the piece's current height so a click on the block
    // stays on the block. Measuring it on the carry plane (higher, along the
    // same ray) baked in perspective and parked the piece beside the pointer.
    this.offset = { x: position.x - grabAt.x, z: position.z - grabAt.z };
    this.target = { x: point.x + this.offset.x, z: point.z + this.offset.z };
    piece.body.setGravityScale(GRAB_GRAVITY_SCALE, true);
    piece.body.setBodyType(RigidBodyType.KinematicPositionBased, true);
    piece.body.wakeUp();
    this.deps.onChange?.(piece);
  };

  private onMove = (event: PointerEvent): void => {
    if (this.pointers.has(event.pointerId)) {
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    }
    if (!this.held || this.placing !== null) return;

    if (this.twist && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      this.yaw = this.twist.yaw - (Math.atan2(b.y - a.y, b.x - a.x) - this.twist.angle);
      return;
    }
    if (event.pointerId === this.rotator) {
      this.moved = true;
      this.yaw += (event.clientX - this.lastX) * 0.012;
      this.lastX = event.clientX;
      return;
    }
    if (event.pointerId !== this.carrier) return;
    if (Math.hypot(event.clientX - this.press.x, event.clientY - this.press.y) > 6) this.moved = true;
    const aim = this.aim(event);
    const point = this.deps.atY(aim.x, aim.y, AIM_Y);
    if (point) this.target = { x: point.x + this.offset.x, z: point.z + this.offset.z };
  };

  private onUp = (event: PointerEvent): void => {
    if (event.type === 'lostpointercapture') return;
    this.pointers.delete(event.pointerId);
    if (this.pointers.size < 2) this.twist = null;
    if (event.pointerId === this.rotator) this.rotator = null;
    if (event.pointerId !== this.carrier || !this.held) return;
    if (this.pointers.size > 0) {
      // The carrying finger lifted while another is still down (after a
      // twist): that finger carries on, from where the piece already is.
      const [id, pointer] = [...this.pointers.entries()][0];
      this.carrier = id;
      const aim = this.aim({ clientX: pointer.x, clientY: pointer.y, pointerType: this.pointerType });
      const point = this.deps.atY(aim.x, aim.y, AIM_Y);
      if (point) this.offset = { x: this.target.x - point.x, z: this.target.z - point.z };
      return;
    }
    // Letting go is the drop, at the outline. A piece pressed and let go
    // without being moved or turned goes back down exactly where it was:
    // carried at the lid's height it sits a few centimetres nearer the camera,
    // and a piece at the back would otherwise drop against the tub.
    if (!this.moved) this.target = { ...this.pickedFrom };
    this.carrier = null;
    this.placing = PLACE_TIMEOUT;
  };

  private onWheel = (event: WheelEvent): void => {
    if (!this.held) return;
    event.preventDefault();
    this.rotateSteps(event.deltaY < 0 ? 1 : -1);
  };
}
