export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.move = { x: 0, y: 0 };      // -1..1, от джойстика/клавиш
    this.keys = new Set();
    this.lookDX = 0;
    this.lookDY = 0;
    this.zoom = 0;
    this.actionHeld = false;
    this.actionTaps = 0;             // «спам»-нажатия за кадр
    this.interactPressed = false;
    this.enabled = true;
    this.sens = 1;
    this.hasTouch = false;
    this.hasHover = false;
    this.hoverX = 0;
    this.hoverY = 0;

    this._pointers = new Map();
    this._rotPointer = null;
    this._dragged = 0;
    this._pinchDist = 0;

    this._bind();
  }

  _bind() {
    const c = this.canvas;
    const opt = { passive: false };

    window.addEventListener('keydown', (e) => {
      if (!this.enabled || document.hidden) return;
      const k = e.code;
      this.keys.add(k);
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(k)) e.preventDefault();
      // Restore a held key after blur/reset, without repeating one-shot actions.
      if (e.repeat) return;
      if (k === 'KeyE') this.interactPressed = true;
      if (k === 'Space') this.actionTaps++;
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.reset());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.reset();
    });

    c.addEventListener('pointerdown', (e) => {
      if (!this.enabled || document.hidden) return;
      // preventDefault below suppresses the browser's default focus transfer.
      // Explicitly focus the game, including inside a portal iframe.
      try { c.focus({ preventScroll: true }); } catch (_) {}
      // захват указателя не критичен, но умеет бросать исключение — а оно
      // оборвало бы регистрацию касания, и палец бы «не нажимался»
      try { c.setPointerCapture?.(e.pointerId); } catch (_) { /* не важно */ }
      this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), btn: e.button });
      if (e.pointerType === 'touch') this.hasTouch = true;
      if (e.button === 2 || this._pointers.size === 1) {
        this._rotPointer = e.pointerId;
        this._dragged = 0;
      }
      if (e.button === 0 && e.pointerType !== 'touch') this.actionHeld = true;
      e.preventDefault();
    }, opt);

    c.addEventListener('pointermove', (e) => {
      if (!this.enabled || document.hidden) return;
      // позиция указателя нужна и без зажатой кнопки — по ней целится мойка
      this.hoverX = e.clientX;
      this.hoverY = e.clientY;
      this.hasHover = true;
      const p = this._pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (this._pointers.size === 2) { this._pinch(); return; }
      if (e.pointerId === this._rotPointer) {
        this._dragged += Math.abs(dx) + Math.abs(dy);
        this.lookDX += dx * 0.0042 * this.sens;
        this.lookDY += dy * 0.0034 * this.sens;
      }
      e.preventDefault();
    }, opt);

    const up = (e) => {
      const p = this._pointers.get(e.pointerId);
      this._pointers.delete(e.pointerId);
      if (e.pointerId === this._rotPointer) this._rotPointer = null;
      if (e.button === 0 && e.pointerType !== 'touch') this.actionHeld = false;
      if (p && this.enabled && e.type === 'pointerup') {
        const moved = Math.abs(e.clientX - p.sx) + Math.abs(e.clientY - p.sy);
        const dt = performance.now() - p.t;
        if (moved < 12 && dt < 420 && p.btn !== 2) this.actionTaps++;
      }
      // pointercancel приходит с button = -1, и проверка выше не снимала
      // удержание: лопата продолжала махать сама по себе до следующего клика.
      if (!this._pointers.size) this.actionHeld = false;
      if (this._pointers.size < 2) this._pinchDist = 0;
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('lostpointercapture', up);

    c.addEventListener('wheel', (e) => {
      if (!this.enabled || document.hidden) return;
      this.zoom += Math.sign(e.deltaY) * 0.9;
      e.preventDefault();
    }, opt);
  }

  _pinch() {
    const arr = [...this._pointers.values()];
    const d = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
    if (this._pinchDist > 0) this.zoom += (this._pinchDist - d) * 0.035;
    this._pinchDist = d;
  }

  /** Направление движения с клавиатуры (перекрывается джойстиком) */
  keyboardMove() {
    let x = 0, y = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) y -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) y += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    return { x, y };
  }

  endFrame() {
    this.lookDX = 0;
    this.lookDY = 0;
    this.zoom = 0;
    this.actionTaps = 0;
    this.interactPressed = false;
  }

  reset() {
    const pointerIds = [...this._pointers.keys()];
    this.move.x = this.move.y = 0;
    this.keys.clear();
    this.actionHeld = false;
    this._pointers.clear();
    this._rotPointer = null;
    this._pinchDist = 0;
    this._dragged = 0;
    this.hasHover = false;
    this.endFrame();
    for (const id of pointerIds) {
      try { this.canvas.releasePointerCapture(id); } catch (_) {}
    }
    this.onReset?.();
  }
}
