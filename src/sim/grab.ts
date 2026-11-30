import {
  CARRY_Y,
  GRAB_GRAVITY_SCALE,
  LID_TOP_Y,
  GRAB_OMEGA,
  LID_R,
  LID_RIM_H,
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
 * Releasing is the drop. Gravity and collision then decide whether the piece
 * goes through the hole, and nothing here ever helps it along.
 *
 * Aiming is done at the lid's face, not at the height the piece rides. The
 * camera looks down at a slant, so a piece held 20 mm up and drawn under the
 * pointer would land 10 to 13 mm short of where it appeared to be: further
 * than any hole forgives. Aimed at the lid, the spot you point at is the spot
 * it lands on, and the held piece floats just above it, like a block held over
 * a hole. The renderer draws its outline on the lid to show exactly where.
 */
const AIM_Y = LID_TOP_Y;

/** A tapped drop waits until the piece has travelled this close to the tap. */
const PLACE_SNAP = U(0.5);
/** And gives up waiting after this long, dropping wherever it got to. */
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
  private press = { x: 0, y: 0 };
  private dragged = false;
  private latched = false;
  private dropOnTap = false;
  /** Seconds left for a tapped drop to reach its spot, or null when not placing. */
  private placing: number | null = null;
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
    this.latched = false;
    this.dropOnTap = false;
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
    if (this.held && this.latched && event.button === 0 && this.pointers.size === 0) {
      this.dropOnTap = true;
      this.latched = false;
      this.carrier = event.pointerId;
      this.press = { x: event.clientX, y: event.clientY };
      this.dragged = false;
      // The click that drops also says where: without this a click straight
      // onto a hole dropped the piece where the pointer had last moved.
      if (!isTouch(event.pointerType || this.pointerType)) {
        const point = this.deps.atY(event.clientX, event.clientY, AIM_Y);
        if (point) this.target = { x: point.x + this.offset.x, z: point.z + this.offset.z };
      }
    }
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    this.deps.element.setPointerCapture?.(event.pointerId);

    // Two fingers twist. The distance between them sets the piece's angle.
    if (this.pointers.size >= 2 && this.held) {
      this.dragged = true;
      const [a, b] = [...this.pointers.values()];
      this.twist = { angle: Math.atan2(b.y - a.y, b.x - a.x), yaw: this.yaw };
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
    this.press = { x: event.clientX, y: event.clientY };
    this.dragged = false;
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
    if (!this.held) return;
    if (event.pointerId === this.carrier && Math.hypot(event.clientX - this.press.x, event.clientY - this.press.y) > 5) this.dragged = true;

    if (this.twist && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      this.yaw = this.twist.yaw - (Math.atan2(b.y - a.y, b.x - a.x) - this.twist.angle);
      return;
    }
    if (event.pointerId === this.rotator) {
      this.yaw += (event.clientX - this.lastX) * 0.012;
      this.lastX = event.clientX;
      return;
    }
    // A second tap to drop must not nudge the piece before we know it is a tap.
    if (this.dropOnTap && !this.dragged) return;
    if (event.pointerId !== this.carrier && !this.latched) return;
    const aim = this.aim(event);
    const point = this.deps.atY(aim.x, aim.y, AIM_Y);
    if (point) this.target = { x: point.x + this.offset.x, z: point.z + this.offset.z };
  };

  private onUp = (event: PointerEvent): void => {
    if (event.type === 'lostpointercapture') return;
    this.pointers.delete(event.pointerId);
    if (this.pointers.size < 2) this.twist = null;
    if (event.pointerId === this.rotator) this.rotator = null;
    if (event.pointerId === this.carrier) {
      if (event.type === 'pointerup' && this.pointers.size > 0) {
        const [id, pointer] = [...this.pointers.entries()][0];
        this.carrier = id;
        const aim = this.aim({ clientX: pointer.x, clientY: pointer.y, pointerType: this.pointerType });
        const point = this.deps.atY(aim.x, aim.y, AIM_Y);
        if (point) this.offset = { x: this.target.x - point.x, z: this.target.z - point.z };
      }
      else if (event.type === 'pointercancel') this.drop();
      else if (event.type === 'pointerup') {
        const touch = isTouch(event.pointerType || this.pointerType);
        if (this.dropOnTap && !this.dragged && touch) this.placeAt(event.clientX, event.clientY);
        // A click or a drag lets go once the piece has caught up with the
        // pointer: the hand trails it by a tenth of a second, and a quick
        // click used to drop the piece wherever it had got to.
        else if (this.dropOnTap && !this.dragged) this.settle();
        else if (!touch && this.dragged) this.settle();
        else {
          this.latched = true;
          this.carrier = null;
          this.dropOnTap = false;
        }
      }
    }
  };

  /**
   * A finger has no hover, so on a touch screen the second tap says where the
   * piece goes: it travels there, centred on the tap, and drops on arrival.
   * The finger is lifted by then, so there is nothing to aim above.
   */
  private placeAt(clientX: number, clientY: number): void {
    // On the lid, the tap means the lid's face; anywhere else, the counter. A
    // tap on the raised rim counts as the lid too: judged at the face's height
    // alone, the far rim sat just outside the cutoff.
    const onLid = this.deps.atY(clientX, clientY, AIM_Y);
    const onRim = this.deps.atY(clientX, clientY, AIM_Y + U(LID_RIM_H));
    const inside = (p: { x: number; z: number } | null) => p !== null && Math.hypot(p.x, p.z) <= U(LID_R);
    const point = onLid && (inside(onLid) || inside(onRim)) ? onLid : this.deps.atY(clientX, clientY, 0);
    if (!point) {
      this.drop();
      return;
    }
    this.target = point;
    this.offset = { x: 0, z: 0 };
    this.settle();
  }

  /** Stops following the pointer, and drops once the piece reaches its target. */
  private settle(): void {
    this.latched = false;
    this.dropOnTap = false;
    this.carrier = null;
    this.placing = PLACE_TIMEOUT;
  }

  private onWheel = (event: WheelEvent): void => {
    if (!this.held) return;
    event.preventDefault();
    this.rotateSteps(event.deltaY < 0 ? 1 : -1);
  };
}
