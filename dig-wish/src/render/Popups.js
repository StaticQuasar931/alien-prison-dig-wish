import * as THREE from '../../lib/three.module.min.js';
import { texelsFor } from './Renderer.js';

const POOL = 20;
// Расклад цифр всегда считается в этих координатах, а плотность холста под ними
// берётся из мира: спрайт ростом метр с небольшим (в конце всплытия он ещё и
// подрастает на четверть) с обычных десяти метров занимает под сто двадцать
// точек кадра, и восьмидесяти на них не хватало — цифры «+58¢» размывались.
const CW = 256, CH = 80;
const POPUP_H = 1.15;   // высота спрайта в мире, метры (см. show(): scale.y)

/** Всплывающие цифры «+58¢» в мире */
export class Popups {
  constructor(scene) {
    this.scene = scene;
    this.items = [];
    this.k = texelsFor(POPUP_H, 10) / CH;
    for (let i = 0; i < POOL; i++) {
      const c = document.createElement('canvas');
      c.width = Math.round(CW * this.k); c.height = Math.round(CH * this.k);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const s = new THREE.Sprite(new THREE.SpriteMaterial({
        map: tex, transparent: true, depthWrite: false, depthTest: false,
      }));
      s.renderOrder = 950;
      s.visible = false;
      scene.add(s);
      this.items.push({ s, c, tex, life: 0, max: 1, x: 0, y: 0, z: 0 });
    }
    this.next = 0;
  }

  show(text, x, y, z, color = '#ffd84a', size = 46) {
    const it = this.items[this.next];
    this.next = (this.next + 1) % POOL;
    const g = it.c.getContext('2d');
    g.setTransform(this.k, 0, 0, this.k, 0, 0);
    g.clearRect(0, 0, CW, CH);
    g.font = `900 ${size}px 'Trebuchet MS', Verdana, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = size * 0.22;
    g.strokeStyle = '#12212e';
    // Страховка по ширине: холст 256 точек, а «+1 240 000¢» набирается в 270 и
    // обрезался бы по краю. Сейчас все суммы приходят через fmtGold() и выше
    // десяти тысяч сокращаются до «+1.2M¢», так что предел не достаётся, — но
    // он и стоит здесь ровно на случай, если сумму однажды покажут как есть.
    const room = CW - 10;
    g.strokeText(text, CW / 2, CH / 2, room);
    g.fillStyle = color;
    g.fillText(text, CW / 2, CH / 2, room);
    it.tex.needsUpdate = true;
    it.life = 0;
    it.max = 1.35;
    it.x = x; it.y = y; it.z = z;
    it.s.visible = true;
    it.s.position.set(x, y, z);
    it.s.scale.set(3.2, 1.0, 1);
  }

  update(dt) {
    for (const it of this.items) {
      if (!it.s.visible) continue;
      it.life += dt;
      const k = it.life / it.max;
      if (k >= 1) { it.s.visible = false; continue; }
      it.s.position.set(it.x, it.y + k * 1.9, it.z);
      it.s.material.opacity = k < 0.75 ? 1 : 1 - (k - 0.75) / 0.25;
      const sc = 1 + Math.min(0.25, k * 1.2);
      it.s.scale.set(3.2 * sc, 1.0 * sc, 1);
    }
  }

  /** Спрятать всё летящее — при переезде на другой остров цифры старого пляжа
   *  не должны долетать над новым */
  clear() {
    for (const it of this.items) it.s.visible = false;
  }

  dispose() {
    for (const it of this.items) {
      this.scene.remove(it.s);
      it.tex.dispose();
      it.s.material.dispose();
    }
  }
}
