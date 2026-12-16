export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.mouse = { dx: 0, dy: 0, l: false, r: false };
    this.locked = false;
    this.onLockChange = null;
    this._kd = (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'Space' || e.code === 'Tab') e.preventDefault();
    };
    this._ku = (e) => this.keys.delete(e.code);
    this._mm = (e) => {
      if (!this.locked) return;
      this.mouse.dx += e.movementX || 0;
      this.mouse.dy += e.movementY || 0;
    };
    this._md = (e) => { if (e.button === 0) this.mouse.l = true; if (e.button === 2) this.mouse.r = true; };
    this._mu = (e) => { if (e.button === 0) this.mouse.l = false; if (e.button === 2) this.mouse.r = false; };
    this._ctx = (e) => e.preventDefault();
    this._pl = () => {
      this.locked = document.pointerLockElement === canvas;
      if (this.onLockChange) this.onLockChange(this.locked);
    };
    document.addEventListener('keydown', this._kd);
    document.addEventListener('keyup', this._ku);
    document.addEventListener('mousemove', this._mm);
    document.addEventListener('mousedown', this._md);
    document.addEventListener('mouseup', this._mu);
    canvas.addEventListener('contextmenu', this._ctx);
    document.addEventListener('pointerlockchange', this._pl);
  }
  down(code) { return this.keys.has(code); }
  consumeMouse() {
    const d = { dx: this.mouse.dx, dy: this.mouse.dy };
    this.mouse.dx = 0; this.mouse.dy = 0;
    return d;
  }
  lock() { const p = this.canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }
}
