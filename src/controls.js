// Restrained dolly controls: the camera only translates along X.
//   A / ←  dolly left      D / →  dolly right
//   Shift  faster           R      back to start
// No orbit, no pan, no rotation — ever.

export class DollyControls {
  constructor(camera, { minX, maxX, startX, speed = 3.2, fastSpeed = 8, accel = 14 } = {}) {
    this.camera = camera;
    Object.assign(this, { minX, maxX, startX, speed, fastSpeed, accel });
    this.velocity = 0;
    this.keys = new Set();
    this.enabled = true;
    camera.position.x = startX;

    this._down = (e) => {
      if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      const k = e.key.toLowerCase();
      if (['a', 'd', 'arrowleft', 'arrowright', 'shift'].includes(k)) { this.keys.add(k); if (k !== 'shift') e.preventDefault(); }
      if (k === 'r' && !e.metaKey && !e.ctrlKey) this.reset();
    };
    this._up = (e) => this.keys.delete(e.key.toLowerCase());
    this._blur = () => this.keys.clear();
    window.addEventListener('keydown', this._down);
    window.addEventListener('keyup', this._up);
    window.addEventListener('blur', this._blur);
  }

  reset() { this.camera.position.x = this.startX; this.velocity = 0; this.pending = 0; }

  /** wheel / trackpad: queue a lateral move, eased out over the next frames */
  scrollBy(meters) { this.pending = (this.pending || 0) + meters; }

  /** drag: move immediately (the street follows the hand) */
  panBy(meters) { this.camera.position.x = Math.min(this.maxX, Math.max(this.minX, this.camera.position.x + meters)); this.pending = 0; }

  /** returns normalized speed 0..1 (used to drive affine wobble) */
  update(dt) {
    let dir = 0;
    if (this.enabled) {
      if (this.keys.has('a') || this.keys.has('arrowleft')) dir -= 1;
      if (this.keys.has('d') || this.keys.has('arrowright')) dir += 1;
    }
    const top = this.keys.has('shift') ? this.fastSpeed : this.speed;
    const target = dir * top;
    const k = 1 - Math.exp(-this.accel * dt);
    this.velocity += (target - this.velocity) * k;
    if (Math.abs(this.velocity) < 0.01 && dir === 0) this.velocity = 0;
    let x = this.camera.position.x + this.velocity * dt;
    let scrollSpeed = 0;
    if (this.pending) {
      const step = this.pending * (1 - Math.exp(-10 * dt));
      x += step; this.pending -= step; scrollSpeed = Math.abs(step / Math.max(dt, 1e-3));
      if (Math.abs(this.pending) < 0.002) this.pending = 0;
      if (x <= this.minX || x >= this.maxX) this.pending = 0;
    }
    this.camera.position.x = Math.min(this.maxX, Math.max(this.minX, x));
    if (this.camera.position.x === this.minX || this.camera.position.x === this.maxX) {
      if (Math.sign(this.velocity) === Math.sign(x - this.camera.position.x)) this.velocity = 0;
    }
    return Math.min(1, Math.max(Math.abs(this.velocity), scrollSpeed) / this.fastSpeed);
  }
}
