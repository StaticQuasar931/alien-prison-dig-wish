import * as THREE from '../../lib/three.module.min.js';
import { Builder, buildObject, trs, shade, mix } from '../render/Build.js';

/**
 * Все инструменты собираются в ЛОКАЛЬНЫЕ Builder'ы, а не сразу в меш.
 * Один и тот же набор деталей нужен в трёх местах: в руках игрока (отдельный
 * объект), на витрине магазина (внутри общей смерженной геометрии острова) и
 * в иконке товара (офскрин-рендер). Раньше для каждого места была своя
 * упрощённая копия — оттого лопата в руках и лопата на стойке выглядели как
 * два разных предмета.
 */

// ── ЛОПАТЫ ──────────────────────────────────────────────────────────────────

const BLADES = {
  spade: [
    [-1, 0], [-0.97, -0.42], [-0.72, -0.78], [-0.30, -0.97], [0, -1],
    [0.30, -0.97], [0.72, -0.78], [0.97, -0.42], [1, 0],
  ],
  square: [
    [-1, 0], [-1, -0.86], [-0.80, -1], [0.80, -1], [1, -0.86], [1, 0],
  ],
  leaf: [
    [-0.62, 0], [-1, -0.34], [-0.86, -0.72], [-0.34, -0.95], [0, -1],
    [0.34, -0.95], [0.86, -0.72], [1, -0.34], [0.62, 0],
  ],
  fang: [
    [-0.55, 0], [-1, -0.36], [-0.70, -0.80], [0, -1],
    [0.70, -0.80], [1, -0.36], [0.55, 0],
  ],
};

function scalePoly(pts, w, h) {
  return pts.map((p) => [p[0] * w * 0.5, p[1] * h]);
}

const SHAFT_TOP = 0.0;
const SHAFT_BOT = -1.22;
const BLADE_TOP = -1.32;
const BLADE_SIZE = {
  spade: [0.50, 0.72], square: [0.48, 0.64], fang: [0.52, 0.78], leaf: [0.50, 0.72],
};

/**
 * Лопата в локальных координатах: держится за верх черенка (y ≈ 0),
 * остриё смотрит вниз (y ≈ -2.0).
 */
export function shovelBuilder(s) {
  const b = new Builder();
  const st = s.st || {};
  const wood = st.shaft === 'wood';
  const crystal = st.shaft === 'crystal';
  const shaftC = s.c1;
  const metal = s.c2;
  const band = st.band ?? shade(shaftC, 0.75);
  const rivet = st.rivet ?? 0xdfe5ea;
  const glow = st.glow || 0;
  const GK = glow ? 'glow' : 'v';

  // ── черенок ───────────────────────────────────────────────────────────────
  const seg = wood ? 8 : crystal ? 6 : 10;
  const r = wood ? 0.053 : 0.047;
  const len = SHAFT_TOP - SHAFT_BOT;
  b.cyl(shaftC, 0, (SHAFT_TOP + SHAFT_BOT) / 2, 0, r, len, seg);
  // продольная фаска, чтобы черенок не читался голым цилиндром
  b.box(shade(shaftC, wood ? 1.12 : 1.16), 0, (SHAFT_TOP + SHAFT_BOT) / 2, r * 0.86,
    r * 0.9, len * 0.98, r * 0.5);
  if (wood) {
    // сучки
    for (let i = 0; i < 3; i++) {
      const y = SHAFT_BOT + len * (0.22 + i * 0.27);
      b.box(shade(shaftC, 0.78), Math.cos(i * 2.1) * r * 0.82, y, Math.sin(i * 2.1) * r * 0.82,
        r * 0.5, 0.05, r * 0.5);
    }
  }
  if (crystal) {
    for (let i = 0; i < 4; i++) {
      const y = SHAFT_BOT + len * (0.14 + i * 0.24);
      b.box(st.gem || metal, 0, y, 0, r * 2.3, 0.055, r * 2.3, 0, i * 0.7, 0, GK);
    }
  }
  // муфты
  b.cyl(band, 0, SHAFT_TOP - 0.10, 0, r * 1.28, 0.11, seg);
  b.cyl(band, 0, SHAFT_BOT + 0.13, 0, r * 1.34, 0.15, seg);

  // ── рукоять ───────────────────────────────────────────────────────────────
  const grip = st.grip || 't';
  if (grip === 't') {
    b.box(shade(shaftC, 1.06), 0, SHAFT_TOP + 0.035, 0, 0.34, 0.075, 0.075);
    b.cyl(band, -0.17, SHAFT_TOP + 0.035, 0, 0.048, 0.05, 8, 0, 0, Math.PI / 2);
    b.cyl(band, 0.17, SHAFT_TOP + 0.035, 0, 0.048, 0.05, 8, 0, 0, Math.PI / 2);
  } else if (grip === 'd') {
    // две стойки + перекладина = «D»-хват настоящей штыковой лопаты
    for (const sx of [-1, 1]) {
      b.box(metal, sx * 0.062, SHAFT_TOP + 0.10, 0, 0.042, 0.24, 0.05, 0, 0, sx * 0.30);
      b.box(metal, sx * 0.108, SHAFT_TOP + 0.215, 0, 0.05, 0.07, 0.05);
    }
    b.box(shade(shaftC, 1.1), 0, SHAFT_TOP + 0.255, 0, 0.28, 0.062, 0.07);
    b.cyl(band, 0, SHAFT_TOP + 0.255, 0, 0.04, 0.30, 8, 0, 0, Math.PI / 2);
  } else { // loop
    b.torus(metal, 0, SHAFT_TOP + 0.145, 0, 0.135, 0.036, 0, 0, 0, 14, 6);
    b.box(band, 0, SHAFT_TOP + 0.02, 0, 0.09, 0.09, 0.06);
    if (st.gem) b.sph(st.gem, 0, SHAFT_TOP + 0.145, 0, 0.045, 8, GK);
  }

  // ── переход черенок → штык ────────────────────────────────────────────────
  b.box(metal, 0, SHAFT_BOT - 0.045, 0, 0.115, 0.16, 0.085);
  b.box(metal, 0, BLADE_TOP + 0.035, 0, 0.20, 0.10, 0.075);
  for (const sx of [-1, 1]) {
    b.cyl(rivet, sx * 0.045, SHAFT_BOT + 0.13, 0.045, 0.017, 0.02, 6, Math.PI / 2);
  }

  // ── штык ──────────────────────────────────────────────────────────────────
  const shape = BLADES[st.blade] || BLADES.spade;
  const [bw, bh] = BLADE_SIZE[st.blade] || BLADE_SIZE.spade;
  const pts = scalePoly(shape, bw, bh);
  const bladeC = glow ? mix(metal, glow, 0.25) : metal;
  b.poly(bladeC, pts, 0.055, 0, BLADE_TOP, 0, 0, 0, 0, 1);
  if (glow) {
    // светящаяся гравировка вместо «залитого» неосвещаемого штыка: так лопата
    // остаётся объёмной, а магия всё равно читается
    b.poly(glow, scalePoly(shape, bw * 0.58, bh * 0.58), 0.012,
      0, BLADE_TOP - bh * 0.16, 0.032, 0, 0, 0, 1, 'glow');
    b.box(glow, 0, BLADE_TOP - bh * 0.40, 0.03, 0.045, bh * 0.5, 0.012, 0, 0, 0, 'glow');
  }
  // рёбра жёсткости и подвёрнутые борта — без них штык плоская доска
  b.box(shade(bladeC, 0.84), 0, BLADE_TOP - bh * 0.40, -0.05, 0.085, bh * 0.68, 0.05);
  for (const sx of [-1, 1]) {
    b.box(shade(bladeC, 1.12), sx * bw * 0.45, BLADE_TOP - bh * 0.28, -0.036,
      0.036, bh * 0.54, 0.085, 0, 0, sx * 0.10);
  }
  // упоры для ноги
  for (const sx of [-1, 1]) {
    b.box(shade(bladeC, 0.76), sx * bw * 0.33, BLADE_TOP + 0.03, -0.032, bw * 0.30, 0.055, 0.11);
  }
  if (st.worn) {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * 6.283;
      b.box(shade(bladeC, 0.62), Math.cos(a) * bw * 0.28, BLADE_TOP - bh * (0.3 + 0.4 * ((i * 7) % 5) / 5),
        0.027, 0.06, 0.05, 0.012, 0, 0, a);
    }
  }
  if (st.shards) {
    for (const sx of [-1, 1]) {
      b.cone(st.gem || glow, sx * bw * 0.5, BLADE_TOP - bh * 0.52, 0, 0.05, 0.20, 4,
        0, Math.PI / 4, sx * 1.15, 'glow');
    }
  }
  if (st.orbit) {
    b.torus(glow, 0, BLADE_TOP - bh * 0.5, 0, bw * 0.72, 0.018, 0.5, 0.3, 0, 18, 5, 'glow');
  }
  return b;
}

export function buildShovel(s) {
  return buildObject(shovelBuilder(s));
}

// ── МЕТАЛЛОИСКАТЕЛИ ─────────────────────────────────────────────────────────

/** Держится за верх ручки (y ≈ 0), катушка внизу-впереди. */
export function detectorBuilder(d) {
  const b = new Builder();
  const st = d.st || {};
  const body = d.c1;
  const trim = d.c2;
  const coilC = d.coil;
  const glow = st.glow || 0;

  // рукоять с манжетой предплечья
  b.cyl(trim, 0, -0.14, 0.04, 0.036, 0.30, 8);
  b.box(shade(trim, 0.8), 0, 0.05, 0.04, 0.085, 0.20, 0.085);
  b.torus(body, 0, 0.15, 0.02, 0.115, 0.032, Math.PI / 2, 0, 0, 12, 5);
  b.box(body, 0, 0.15, -0.09, 0.24, 0.05, 0.14);
  // пистолетная рукоять
  b.box(shade(trim, 0.9), 0, -0.05, 0.02, 0.075, 0.26, 0.075, 0.18, 0, 0);

  // блок управления
  b.box(body, 0, -0.14, 0.19, 0.22, 0.26, 0.16);
  b.box(shade(body, 0.82), 0, -0.27, 0.19, 0.24, 0.05, 0.18);
  b.box(st.screen || 0x2fe0a8, 0, -0.10, 0.275, 0.15, 0.10, 0.02, 0, 0, 0, glow ? 'glow' : 'v');
  for (const sx of [-1, 1]) {
    b.cyl(trim, sx * 0.062, -0.22, 0.27, 0.024, 0.03, 8, Math.PI / 2);
  }
  if (st.gem) b.sph(st.gem, 0, -0.005, 0.20, 0.028, 8, 'glow');

  // штанга к катушке
  const cz = 0.30, cy = -1.28;
  b.cyl(trim, 0, -0.62, 0.10, 0.032, 0.72, 8, -0.16, 0, 0);
  b.cyl(trim, 0, -1.06, 0.22, 0.030, 0.36, 8, -0.55, 0, 0);
  b.box(shade(trim, 0.8), 0, -1.20, 0.28, 0.075, 0.11, 0.075, -0.3, 0, 0);
  // кабель вдоль штанги
  for (let i = 0; i < 7; i++) {
    const k = i / 6;
    b.box(0x2a2f36, 0.045, -0.35 - k * 0.85, 0.06 + k * 0.22, 0.016, 0.13, 0.016, -0.2 - k * 0.3, 0, 0);
  }

  // катушка
  const R = 0.30;
  b.torus(coilC, 0, cy, cz, R, 0.045, Math.PI / 2, 0, 0, 18, 6);
  if (st.coil === 'solid' || st.coil === 'ring') {
    b.cyl(shade(coilC, 1.05), 0, cy, cz, R * 0.93, 0.035, 18, Math.PI / 2);
    b.cyl(shade(coilC, 0.82), 0, cy - 0.02, cz, R * 0.7, 0.02, 16, Math.PI / 2);
  } else {
    for (let i = 0; i < 3; i++) {
      b.box(coilC, 0, cy, cz, R * 1.9, 0.03, 0.05, 0, (i / 3) * Math.PI, 0);
    }
  }
  b.cyl(trim, 0, cy, cz + 0.015, 0.07, 0.07, 10, Math.PI / 2);
  if (st.coil === 'ring') {
    b.torus(glow || coilC, 0, cy, cz + 0.03, R * 0.72, 0.02, Math.PI / 2, 0, 0, 18, 5, glow ? 'glow' : 'v');
  }
  if (st.orbit) {
    b.torus(glow, 0, cy, cz, R * 1.24, 0.016, Math.PI / 2 + 0.35, 0.4, 0, 20, 5, 'glow');
  }
  return b;
}

export function buildDetector(d) {
  return buildObject(detectorBuilder(d));
}

// ── МОЙКА ВЫСОКОГО ДАВЛЕНИЯ ─────────────────────────────────────────────────

/** Пистолет-мойка. Ствол смотрит в +Z, рукоять вниз. */
export function washerBuilder(s) {
  const b = new Builder();
  const st = s.st || {};
  const body = s.c1;
  const trim = s.c2;
  const glow = st.glow || 0;

  // корпус
  b.box(body, 0, 0, 0.02, 0.17, 0.17, 0.44);
  b.box(shade(body, 1.12), 0, 0.085, 0.02, 0.15, 0.03, 0.42);
  b.box(shade(body, 0.8), 0, -0.06, -0.16, 0.19, 0.10, 0.16);
  // рукоять и спусковой крючок
  b.box(trim, 0, -0.20, -0.10, 0.13, 0.30, 0.15, 0.22, 0, 0);
  b.box(shade(trim, 0.7), 0, -0.32, -0.14, 0.135, 0.07, 0.16, 0.22, 0, 0);
  b.box(0x3a4048, 0, -0.10, 0.02, 0.05, 0.11, 0.05, -0.35, 0, 0);
  // манометр
  b.cyl(0xf0f4f8, 0, 0.10, -0.06, 0.045, 0.03, 10, 0, 0, 0);
  b.cyl(trim, 0, 0.12, -0.06, 0.05, 0.02, 10, 0, 0, 0);
  // ствол
  b.cyl(0xdfe6ec, 0, 0.005, 0.42, 0.033, 0.42, 10, Math.PI / 2, 0, 0);
  b.cyl(trim, 0, 0.005, 0.30, 0.05, 0.06, 10, Math.PI / 2, 0, 0);
  // сопло
  b.cone(glow || 0x8fd8f0, 0, 0.005, 0.64, 0.042, 0.10, 10, -Math.PI / 2, 0, 0,
    glow ? 'glow' : 'v');
  b.torus(trim, 0, 0.005, 0.60, 0.045, 0.014, 0, 0, 0, 12, 5);
  // шланг
  for (let i = 0; i < 5; i++) {
    const k = i / 4;
    b.cyl(0x2a3038, 0, -0.16 - k * 0.10, -0.30 - k * 0.16, 0.028, 0.14, 6, 1.0 - k * 0.4, 0, 0);
  }
  return b;
}

export function buildWasher(s) {
  return buildObject(washerBuilder(s));
}

// ── РЮКЗАК (для иконок магазина) ────────────────────────────────────────────

export function bagBuilder(g) {
  const b = new Builder();
  const c1 = g.c1 ?? 0x8a5f34;
  const c2 = g.c2 ?? 0x6b4520;
  b.box(c1, 0, 0, 0, 0.72, 0.86, 0.42);
  b.box(shade(c1, 1.12), 0, 0.40, 0.02, 0.74, 0.14, 0.44);
  b.box(c2, 0, 0.02, 0.24, 0.52, 0.34, 0.06);
  b.box(shade(c2, 1.2), 0, -0.10, 0.26, 0.16, 0.08, 0.05);
  b.box(c2, 0, -0.30, 0.20, 0.60, 0.22, 0.10);
  for (const sx of [-1, 1]) {
    b.box(c2, sx * 0.22, 0.10, -0.26, 0.10, 0.66, 0.08, 0.12, 0, 0);
  }
  b.box(shade(c1, 0.8), 0, 0.50, -0.06, 0.16, 0.10, 0.16);
  return b;
}

export function buildBag(g) {
  return buildObject(bagBuilder(g));
}

// ── КОМОК ПЕСКА ─────────────────────────────────────────────────────────────

/** Комок песка с находкой внутри */
export function buildClump(seed = 1) {
  const b = new Builder();
  const r = mulberry(seed);
  const base = 0xe6dcae;
  b.add(new THREE.IcosahedronGeometry(0.5, 1), trs(0, 0, 0, 0, 0, 0, 1, 0.92, 0.96), base);
  for (let i = 0; i < 11; i++) {
    const a = r() * Math.PI * 2;
    const e = (r() - 0.5) * 1.6;
    const rad = 0.20 + r() * 0.17;
    b.box(i % 3 === 0 ? 0xcfc290 : i % 2 ? 0xdfd4a2 : 0xeee5bb,
      Math.cos(a) * 0.25, e * 0.2, Math.sin(a) * 0.25,
      rad, rad * 0.78, rad, r() * 3, r() * 3, r() * 3);
  }
  // «намёк» на находку — тёмный проблеск в трещине
  for (let i = 0; i < 3; i++) {
    const a = r() * 6.283;
    b.box(0x6b6244, Math.cos(a) * 0.36, (r() - 0.5) * 0.4, Math.sin(a) * 0.36,
      0.14, 0.045, 0.05, r() * 3, r() * 3, r() * 3);
  }
  return buildObject(b, { flatShading: true });
}

function mulberry(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── ВИТРИННЫЙ ПОДИУМ ────────────────────────────────────────────────────────

export function buildPodium(color = 0x6b4324, top = 0xd2a45c) {
  const b = new Builder();
  b.box(color, 0, 0.13, 0, 2.1, 0.26, 2.1);
  b.box(shade(color, 1.12), 0, 0.36, 0, 1.85, 0.22, 1.85);
  b.box(top, 0, 0.53, 0, 2.0, 0.14, 2.0);
  return buildObject(b);
}
