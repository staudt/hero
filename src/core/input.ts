/** One frame of player intent. The sim only ever reads this, never the DOM. */
export interface InputFrame {
  moveX: number; // strafe -1..1 (right +)
  moveY: number; // forward -1..1 (forward +)
  yaw: number; // radians, absolute
  pitch: number; // radians, absolute (clamped)
  fire: boolean;
  throwHeld: boolean; // Q: hold to aim dynamite, release edge throws
  alt: boolean; // RMB: secondary attack (Shockwave)
  prop: boolean;
}

export function emptyInput(): InputFrame {
  return { moveX: 0, moveY: 0, yaw: 0, pitch: 0, fire: false, throwHeld: false, alt: false, prop: false };
}

export const PITCH_MIN = -1.35;
export const PITCH_MAX = 1.2;

/** Collects keyboard + mouse into an InputFrame. */
export class BrowserInput {
  readonly frame: InputFrame = emptyInput();
  private keys = new Set<string>();
  private lmb = false;
  private rmb = false;
  sensitivity = 0.0022;
  /** When false (e.g. test API driving), poll() leaves the frame untouched. */
  enabled = true;

  constructor(private el: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (e.code === 'Space') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.lmb = this.rmb = false;
    });
    el.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      if (e.button === 0) this.lmb = true;
      if (e.button === 2) this.rmb = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.lmb = false;
      if (e.button === 2) this.rmb = false;
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('mousemove', (e) => {
      if (!this.locked || !this.enabled) return;
      this.frame.yaw -= e.movementX * this.sensitivity;
      this.frame.pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, this.frame.pitch - e.movementY * this.sensitivity));
    });
  }

  /** Set when pointer lock is unavailable: aim with raw mouse movement over the canvas. */
  unlockedAim = false;

  get locked() {
    return document.pointerLockElement === this.el || this.unlockedAim;
  }

  requestLock() {
    this.el.requestPointerLock?.();
  }

  /** Refresh fields from current device state. Call once per sim step. */
  poll(): InputFrame {
    if (!this.enabled) return this.frame;
    const k = this.keys;
    const f = this.frame;
    f.moveY = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    f.moveX = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    f.prop = k.has('Space');
    f.fire = this.lmb;
    f.throwHeld = k.has('KeyQ');
    f.alt = this.rmb;
    return f;
  }
}
