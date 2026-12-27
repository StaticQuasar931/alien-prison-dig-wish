import * as THREE from '../../lib/three.module.min.js';
import { rasterScale, texelsFor, rasterLimit } from './Renderer.js';

const cache = new Map();

/** Плоский материал в стиле Roblox (без бликов) */
export function mat(color, opts = {}) {
  const key = color + '|' + JSON.stringify(opts);
  let m = cache.get(key);
  if (!m) {
    m = new THREE.MeshLambertMaterial({ color, ...opts });
    // кэш живёт всю игру: этими материалами одновременно пользуются игрок,
    // продавцы и декор острова — уничтожать их вместе с одним владельцем нельзя
    m.userData.shared = true;
    cache.set(key, m);
  }
  return m;
}

// ── Процедурные текстуры ────────────────────────────────────────────────────

const texCache = new Map();

function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

function finishTex(c, repeat) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 4;
  t.colorSpace = THREE.SRGBColorSpace;
  t.userData.shared = true;   // кэшируется — не удалять при смене зоны
  return t;
}

export function sandTexture(baseHex, darkHex) {
  const key = 's' + baseHex + darkHex;
  if (texCache.has(key)) return texCache.get(key);
  const S = 256;
  const c = makeCanvas(S);
  const g = c.getContext('2d');
  g.fillStyle = '#' + baseHex.toString(16).padStart(6, '0');
  g.fillRect(0, 0, S, S);

  // зерно
  const img = g.getImageData(0, 0, S, S);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 16;
    d[i] += n; d[i + 1] += n; d[i + 2] += n * 0.7;
  }
  g.putImageData(img, 0, 0);

  // волнистая рябь
  g.globalAlpha = 0.10;
  g.strokeStyle = '#' + darkHex.toString(16).padStart(6, '0');
  g.lineWidth = 2;
  for (let i = 0; i < 26; i++) {
    g.beginPath();
    const y0 = Math.random() * S;
    const amp = 3 + Math.random() * 7;
    const len = 40 + Math.random() * 120;
    const x0 = Math.random() * S;
    for (let x = 0; x <= len; x += 6) {
      const y = y0 + Math.sin((x + x0) * 0.08) * amp;
      if (x === 0) g.moveTo(x0 + x, y); else g.lineTo(x0 + x, y);
    }
    g.stroke();
  }
  g.globalAlpha = 1;
  const t = finishTex(c, 26);
  texCache.set(key, t);
  return t;
}

export function woodTexture(baseHex, lineHex, planks = 5) {
  const key = 'w' + baseHex + lineHex + planks;
  if (texCache.has(key)) return texCache.get(key);
  const S = 128;
  const c = makeCanvas(S);
  const g = c.getContext('2d');
  g.fillStyle = '#' + baseHex.toString(16).padStart(6, '0');
  g.fillRect(0, 0, S, S);
  const step = S / planks;
  // тонировка досок
  for (let i = 0; i < planks; i++) {
    g.globalAlpha = 0.07 + Math.random() * 0.09;
    g.fillStyle = i % 2 ? '#000' : '#fff';
    g.fillRect(0, i * step, S, step);
  }
  g.globalAlpha = 1;
  // швы
  g.strokeStyle = '#' + lineHex.toString(16).padStart(6, '0');
  g.lineWidth = 2;
  for (let i = 0; i <= planks; i++) {
    g.beginPath(); g.moveTo(0, i * step); g.lineTo(S, i * step); g.stroke();
  }
  // волокна
  g.globalAlpha = 0.13;
  g.strokeStyle = '#' + lineHex.toString(16).padStart(6, '0');
  g.lineWidth = 1;
  for (let i = 0; i < 40; i++) {
    const y = Math.random() * S;
    g.beginPath();
    g.moveTo(0, y);
    g.bezierCurveTo(S * 0.3, y + (Math.random() - 0.5) * 6, S * 0.6, y + (Math.random() - 0.5) * 6, S, y);
    g.stroke();
  }
  g.globalAlpha = 1;
  const t = finishTex(c, 1);
  texCache.set(key, t);
  return t;
}

export function waterTexture(baseHex, deepHex) {
  const key = 'aq' + baseHex + deepHex;
  if (texCache.has(key)) return texCache.get(key);
  const S = 256;
  const c = makeCanvas(S);
  const g = c.getContext('2d');
  g.fillStyle = '#' + baseHex.toString(16).padStart(6, '0');
  g.fillRect(0, 0, S, S);
  g.strokeStyle = '#' + deepHex.toString(16).padStart(6, '0');
  g.globalAlpha = 0.16;
  g.lineWidth = 3;
  for (let i = 0; i < 40; i++) {
    const y0 = Math.random() * S;
    const x0 = Math.random() * S;
    const len = 30 + Math.random() * 90;
    g.beginPath();
    for (let x = 0; x <= len; x += 8) {
      const y = y0 + Math.sin(x * 0.1 + x0) * 4;
      if (x === 0) g.moveTo(x0 + x, y); else g.lineTo(x0 + x, y);
    }
    g.stroke();
  }
  g.globalAlpha = 0.1;
  g.fillStyle = '#ffffff';
  for (let i = 0; i < 160; i++) {
    g.fillRect(Math.random() * S, Math.random() * S, 2 + Math.random() * 4, 2);
  }
  g.globalAlpha = 1;
  const t = finishTex(c, 40);
  texCache.set(key, t);
  return t;
}

// ── Гавайские рубашки ───────────────────────────────────────────────────────

const hex = (c) => '#' + (c >>> 0).toString(16).padStart(6, '0');

/** Мотив рисуется 9 раз со сдвигом — так плитка получается бесшовной */
function tiled(g, S, draw) {
  for (let ox = -1; ox <= 1; ox++) {
    for (let oy = -1; oy <= 1; oy++) {
      g.save();
      g.translate(ox * S, oy * S);
      draw();
      g.restore();
    }
  }
}

function hibiscus(g, x, y, r, petal, core, edge) {
  g.save();
  g.translate(x, y);
  g.fillStyle = petal;
  g.strokeStyle = edge;
  g.lineWidth = Math.max(1, r * 0.13);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.4;
    g.beginPath();
    g.ellipse(Math.cos(a) * r * 0.56, Math.sin(a) * r * 0.56, r * 0.52, r * 0.42, a, 0, Math.PI * 2);
    g.fill();
    g.stroke();
  }
  g.fillStyle = core;
  g.beginPath(); g.arc(0, 0, r * 0.30, 0, 6.283); g.fill();
  g.fillStyle = edge;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * 6.283 + 0.3;
    g.beginPath(); g.arc(Math.cos(a) * r * 0.16, Math.sin(a) * r * 0.16, r * 0.06, 0, 6.283); g.fill();
  }
  g.restore();
}

function frond(g, x, y, len, ang, color, dark) {
  g.save();
  g.translate(x, y);
  g.rotate(ang);
  g.strokeStyle = dark;
  g.lineWidth = Math.max(1, len * 0.05);
  g.beginPath(); g.moveTo(0, 0); g.lineTo(len, 0); g.stroke();
  g.fillStyle = color;
  const n = 7;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const w = len * 0.30 * Math.sin(t * Math.PI) + len * 0.05;
    for (const s of [-1, 1]) {
      g.beginPath();
      g.ellipse(len * t, s * w * 0.5, len * 0.13, w * 0.5, s * 0.5, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.restore();
}

/**
 * Гавайка. Рисунок печатается в цвете (без тонировки вершинами) — иначе
 * бирюзовая рубашка с розовыми цветами превращалась в грязное пятно.
 */
export function shirtTexture(style) {
  const key = 'sh' + style.id;
  if (texCache.has(key)) return texCache.get(key);
  const S = 128;
  const c = makeCanvas(S);
  const g = c.getContext('2d');
  const rnd = mulberry(style.seed || 7);

  g.fillStyle = hex(style.base);
  g.fillRect(0, 0, S, S);

  if (style.kind === 'stripe') {
    g.strokeStyle = hex(style.leaf);
    g.lineWidth = S * 0.09;
    g.globalAlpha = 0.55;
    for (let i = -2; i < 8; i++) {
      g.beginPath();
      g.moveTo(i * S / 4, 0); g.lineTo(i * S / 4 + S, S);
      g.stroke();
    }
    g.globalAlpha = 1;
  } else if (style.kind === 'leaves') {
    for (let i = 0; i < 5; i++) {
      const x = rnd() * S, y = rnd() * S, a = rnd() * 6.283;
      tiled(g, S, () => frond(g, x, y, S * (0.30 + rnd0(i) * 0.12), a, hex(style.leaf), hex(style.dark)));
    }
  } else if (style.kind === 'waves') {
    g.strokeStyle = hex(style.leaf);
    g.lineWidth = S * 0.05;
    g.lineCap = 'round';
    for (let r = 0; r < 5; r++) {
      const y0 = (r + 0.5) * S / 5;
      g.beginPath();
      for (let x = 0; x <= S; x += 4) g.lineTo(x, y0 + Math.sin(x * 0.13 + r) * S * 0.055);
      g.stroke();
    }
  }

  // цветы поверх любого фона
  const count = style.kind === 'leaves' ? 3 : 4;
  for (let i = 0; i < count; i++) {
    const x = ((i * 0.37 + 0.12) % 1) * S;
    const y = ((i * 0.61 + 0.23) % 1) * S;
    const r = S * (0.15 + ((i * 7) % 3) * 0.028);
    tiled(g, S, () => hibiscus(g, x, y, r, hex(style.flower), hex(style.core || 0xfff0a0), hex(style.dark)));
  }
  // мелкие точки
  g.fillStyle = hex(style.dark);
  g.globalAlpha = 0.35;
  for (let i = 0; i < 26; i++) {
    g.beginPath(); g.arc(rnd() * S, rnd() * S, S * 0.012, 0, 6.283); g.fill();
  }
  g.globalAlpha = 1;

  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  t.colorSpace = THREE.SRGBColorSpace;
  t.userData.shared = true;
  texCache.set(key, t);
  return t;
}

function rnd0(i) { return ((i * 37) % 11) / 11; }

function mulberry(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── Атлас лиц ───────────────────────────────────────────────────────────────
//
// Одна текстура на всех гостей: ячейка (0,0) — сплошная непрозрачная белизна
// для обычных деталей тела, остальные — варианты лиц. Мипмапы выключены,
// иначе на дальних дистанциях соседние ячейки перетекают друг в друга и в
// туловище появляются дыры от alphaTest.

const FACE_N = 4;            // сетка 4×4
let faceAtlasTex = null;

const FACE_DRAW = [
  // 1 — обычная улыбка
  (g, S) => { eyes(g, S, 'open'); smile(g, S, 0.16, 0.30); },
  // 2 — широкая улыбка с румянцем
  (g, S) => {
    blush(g, S); eyes(g, S, 'open');
    g.fillStyle = '#2a1f16';
    g.beginPath(); g.ellipse(S * 0.5, S * 0.66, S * 0.17, S * 0.13, 0, 0, Math.PI); g.fill();
    g.fillStyle = '#ff8f9a';
    g.beginPath(); g.ellipse(S * 0.5, S * 0.70, S * 0.10, S * 0.07, 0, 0, Math.PI); g.fill();
  },
  // 3 — в солнечных очках
  (g, S) => {
    g.fillStyle = '#1b2028';
    roundRect(g, S * 0.14, S * 0.32, S * 0.30, S * 0.20, S * 0.06); g.fill();
    roundRect(g, S * 0.56, S * 0.32, S * 0.30, S * 0.20, S * 0.06); g.fill();
    g.fillRect(S * 0.44, S * 0.39, S * 0.12, S * 0.05);
    g.fillStyle = 'rgba(255,255,255,.35)';
    g.beginPath(); g.moveTo(S * 0.18, S * 0.50); g.lineTo(S * 0.30, S * 0.33);
    g.lineTo(S * 0.38, S * 0.33); g.lineTo(S * 0.26, S * 0.50); g.fill();
    smile(g, S, 0.15, 0.28);
  },
  // 4 — довольные зажмуренные глаза
  (g, S) => {
    g.strokeStyle = '#2a1f16'; g.lineWidth = S * 0.045; g.lineCap = 'round';
    for (const x of [0.33, 0.67]) {
      g.beginPath(); g.arc(S * x, S * 0.45, S * 0.11, Math.PI * 1.15, Math.PI * 1.85); g.stroke();
    }
    blush(g, S); smile(g, S, 0.15, 0.30);
  },
  // 5 — удивление
  (g, S) => {
    eyes(g, S, 'wide');
    g.fillStyle = '#2a1f16';
    g.beginPath(); g.ellipse(S * 0.5, S * 0.68, S * 0.08, S * 0.10, 0, 0, 6.283); g.fill();
  },
  // 6 — с усами (пожилой турист)
  (g, S) => {
    eyes(g, S, 'open');
    g.fillStyle = '#5a4433';
    roundRect(g, S * 0.30, S * 0.58, S * 0.40, S * 0.11, S * 0.05); g.fill();
    smile(g, S, 0.13, 0.36);
  },
];

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function eyes(g, S, kind) {
  const ry = kind === 'wide' ? 0.15 : 0.115;
  g.fillStyle = '#2a1f16';
  for (const x of [0.33, 0.67]) {
    g.beginPath(); g.ellipse(S * x, S * 0.44, S * 0.075, S * ry, 0, 0, 6.283); g.fill();
  }
  g.fillStyle = '#ffffff';
  for (const x of [0.305, 0.645]) {
    g.beginPath(); g.ellipse(S * x, S * 0.40, S * 0.026, S * 0.034, 0, 0, 6.283); g.fill();
  }
}

function smile(g, S, r, y) {
  g.strokeStyle = '#2a1f16';
  g.lineWidth = S * 0.042;
  g.lineCap = 'round';
  g.beginPath();
  g.arc(S * 0.5, S * (0.30 + y), S * r, 0.22 * Math.PI, 0.78 * Math.PI);
  g.stroke();
}

function blush(g, S) {
  g.fillStyle = 'rgba(255,140,140,.45)';
  for (const x of [0.20, 0.80]) {
    g.beginPath(); g.ellipse(S * x, S * 0.58, S * 0.085, S * 0.055, 0, 0, 6.283); g.fill();
  }
}

export function faceAtlas() {
  if (faceAtlasTex) return faceAtlasTex;
  const C = 128;
  const size = C * FACE_N;
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  g.clearRect(0, 0, size, size);
  // ячейка (0,0) — белый непрозрачный «холст» для обычных деталей
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, C, C);
  FACE_DRAW.forEach((draw, i) => {
    const col = (i + 1) % FACE_N;
    const row = ((i + 1) / FACE_N) | 0;
    g.save();
    g.translate(col * C, row * C);
    g.beginPath(); g.rect(0, 0, C, C); g.clip();
    draw(g, C);
    g.restore();
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.userData.shared = true;
  faceAtlasTex = t;
  return t;
}

/** UV-прямоугольник ячейки атласа лиц. 0 — белое поле, 1..6 — лица. */
export function faceUV(i) {
  const col = i % FACE_N;
  const row = (i / FACE_N) | 0;
  const s = 1 / FACE_N;
  const pad = i === 0 ? s * 0.3 : s * 0.02;
  const u0 = col * s + pad;
  const u1 = (col + 1) * s - pad;
  // canvas рисует сверху вниз, а v растёт снизу вверх
  const v0 = 1 - (row + 1) * s + pad;
  const v1 = 1 - row * s - pad;
  return [u0, v0, u1, v1];
}

export const FACE_COUNT = FACE_DRAW.length;

/**
 * Нарисовать лицо №i в квадрат S×S от текущего начала координат.
 *
 * Тот же набор, что запекается в атлас для тел: метка участка обязана показать
 * ИМЕННО ТО лицо, с которым сосед ходит по пляжу, иначе портрет над настилом
 * перестаёт быть портретом. Держать вторую копию рисовалок нельзя — разъедутся
 * при первой же правке.
 */
export function drawFace(g, S, i) {
  const n = FACE_DRAW.length;
  FACE_DRAW[((i | 0) % n + n) % n](g, S);
}

// ── Надписи ─────────────────────────────────────────────────────────────────

const FONT = "'Trebuchet MS', Verdana, sans-serif";

/**
 * Вписать текст в прямоугольник: подбирает кегль и переносит по словам.
 * Раньше вывески рисовались фиксированным размером и либо вылезали за доску,
 * либо терялись на ней крошечными буквами.
 */
export function drawFittedText(g, text, W, H, opts = {}) {
  const color = opts.color || '#ffe07e';
  const stroke = opts.stroke || '#0a1c28';
  const weight = opts.weight || 900;
  const italic = opts.italic ? 'italic ' : '';
  const padX = W * (opts.padX ?? 0.07);
  const padY = H * (opts.padY ?? 0.12);
  const maxW = W - padX * 2;
  const maxH = H - padY * 2;
  const words = String(text).split(/\s+/);

  let best = null;
  for (let size = Math.round(H * 0.86); size >= 9; size -= 2) {
    g.font = `${italic}${weight} ${size}px ${FONT}`;
    const lines = [];
    let cur = '';
    let ok = true;
    for (const w of words) {
      const test = cur ? cur + ' ' + w : w;
      if (g.measureText(test).width <= maxW) { cur = test; continue; }
      if (!cur) { ok = false; break; }     // одно слово шире доски — уменьшаем
      lines.push(cur);
      cur = w;
    }
    if (!ok) continue;
    if (cur) lines.push(cur);
    if (lines.length * size * 1.16 <= maxH) { best = { size, lines }; break; }
  }
  if (!best) best = { size: 10, lines: [String(text)] };

  const { size, lines } = best;
  g.font = `${italic}${weight} ${size}px ${FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.miterLimit = 2;
  g.lineWidth = Math.max(4, size * (opts.strokeK ?? 0.22));
  g.strokeStyle = stroke;
  const lh = size * 1.16;
  let y = H / 2 - (lines.length - 1) * lh / 2;
  for (const ln of lines) {
    g.strokeText(ln, W / 2, y);
    g.fillStyle = color;
    g.fillText(ln, W / 2, y);
    y += lh;
  }
  return best;
}

/** Текстура-надпись для вывесок (прозрачный фон). Плотность — rasterScale() */
export function signTexture(text, wpx, hpx, opts = {}) {
  const k = rasterScale();
  const c = document.createElement('canvas');
  c.width = Math.max(32, Math.round(wpx * k));
  c.height = Math.max(32, Math.round(hpx * k));
  const g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  drawFittedText(g, text, c.width, c.height, opts);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * Спрайт-надпись в стиле Roblox (жирный текст с обводкой).
 *
 * Кегль здесь — это РАЗРЕШЕНИЕ ХОЛСТА, а не размер на экране: экранный задаётся
 * миром через scale вызывающей стороны. Раньше он стоял константой 72, и это
 * было самое мыльное место в кадре: подпись «ЗАДАНИЯ» ростом 1.9 м занимает с
 * девяти метров 245 точек кадра, а холст под ней был высотой 108 — растяжка в
 * два с половиной раза на обычном 1080p, ещё до всяких плотных экранов.
 *
 * Теперь вызывающая сторона сообщает РАЗМЕР В МИРЕ (`worldH`, метры) и
 * расстояние, с которого надпись читают, а кегль холста считается из них.
 * Пропорции холста при этом не меняются — значит, не меняется и aspect
 * спрайта, то есть вся раскладка мира остаётся прежней.
 */
// Один холст на все обмеры текста: он нужен только ради measureText, и
// заводить под каждый замер свой — заметная трата на сборке острова.
let measureC = null;
const measureCtx = () => (measureC || (measureC = document.createElement('canvas').getContext('2d')));

export function textSprite(text, {
  color = '#ffffff', stroke = '#0a1c28', size: size0 = 64, weight = 900,
  italic = false, padding: padding0 = 10, maxW: maxW0 = 1024, pill = null, pillEdge = null,
  worldH = 0, dist = 9,
} = {}) {
  // высота холста — это size * (pill ? 1.7 : 1.5), отсюда и обратный пересчёт
  const tall = pill ? 1.7 : 1.5;
  let size = worldH ? texelsFor(worldH, dist) / tall : size0 * rasterScale();
  const measure = (s) => {
    const gm = measureCtx();
    gm.font = `${italic ? 'italic ' : ''}${weight} ${s}px ${FONT}`;
    const kk = s / size0;
    return {
      w: Math.min(maxW0 * kk, Math.ceil(gm.measureText(text).width) + padding0 * kk * 2 + s * (pill ? 0.9 : 0.4)),
      h: Math.ceil(s * tall),
    };
  };
  let box = measure(size);
  // Холст шире экрана бесполезен: длинная вывеска вроде «ОТПРАВИТЬСЯ В ПУТЬ»
  // на телефоне в портрете физически не помещается в кадр целиком, а памяти
  // просила как за 4K. Ужимаем кегль так, чтобы холст влез в кадр — пропорции,
  // а с ними и aspect спрайта, при этом сохраняются.
  const lim = rasterLimit();
  const fit = Math.min(1, lim.w / box.w, lim.h / box.h);
  if (fit < 1) { size *= fit; box = measure(size); }

  const c = document.createElement('canvas');
  const font = `${italic ? 'italic ' : ''}${weight} ${size}px ${FONT}`;
  const w = box.w, h = box.h;
  c.width = w; c.height = h;
  const g2 = c.getContext('2d');
  if (pill) {
    // тёмная плашка под ценником: жёлтые цифры на светлом небе не читались
    const r = h * 0.34;
    const inset = h * 0.14;
    g2.beginPath();
    g2.moveTo(inset + r, inset);
    g2.arcTo(w - inset, inset, w - inset, h - inset, r);
    g2.arcTo(w - inset, h - inset, inset, h - inset, r);
    g2.arcTo(inset, h - inset, inset, inset, r);
    g2.arcTo(inset, inset, w - inset, inset, r);
    g2.closePath();
    g2.fillStyle = pill;
    g2.fill();
    if (pillEdge) {
      g2.lineWidth = Math.max(3, size * 0.09);
      g2.strokeStyle = pillEdge;
      g2.stroke();
    }
  }
  g2.font = font;
  g2.textAlign = 'center';
  g2.textBaseline = 'middle';
  g2.lineJoin = 'round';
  g2.miterLimit = 2;
  g2.lineWidth = Math.max(4, size * 0.18);
  g2.strokeStyle = stroke;
  g2.strokeText(text, w / 2, h / 2);
  g2.fillStyle = color;
  g2.fillText(text, w / 2, h / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const s = new THREE.Sprite(m);
  s.scale.set(w / h, 1, 1);
  s.userData.aspect = w / h;
  return s;
}

/** Многострочная табличка над объектом (имя/состояние/цена) */
export function makeLabelSprite() {
  const k = rasterScale();
  const c = document.createElement('canvas');
  // Холст плотнее, а система координат отрисовки — прежняя, 512×256:
  // весь расклад drawLabel набран в этих числах, и пересчитывать их по одному
  // значило бы завести двадцать мест, где масштаб можно забыть.
  c.width = Math.round(512 * k); c.height = Math.round(256 * k);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
  const s = new THREE.Sprite(m);
  s.renderOrder = 900;
  s.userData.canvas = c;
  s.userData.tex = tex;
  return s;
}

/**
 * Табличка над головой. Текст центрируется по всей высоте холста и лежит на
 * тёмной подложке: жёлтая цена на светлом песке иначе не читалась, а строки
 * жались к верхнему краю и казались вдвое мельче, чем есть.
 */
export function drawLabel(sprite, lines) {
  const c = sprite.userData.canvas;
  const g = c.getContext('2d');
  const k = c.width / 512;                 // плотность холста, см. makeLabelSprite
  const W = 512, H = 256;                  // расклад всегда в этих координатах
  g.setTransform(k, 0, 0, k, 0, 0);
  g.clearRect(0, 0, W, H);

  const gap = 1.14;
  const padX = 26, padY = 14;

  // Кегль подгоняем под ширину холста. Длинные названия («Крышка от бутылки
  // [0.03 кг]») раньше просто уезжали за край: коробка подложки обрезалась по
  // холсту, а текст рисовался как есть и терял хвост.
  const room = W - 8 - padX * 2;
  let fit = 1;
  for (const ln of lines) {
    const size = ln.size || 34;
    g.font = `900 ${size}px ${FONT}`;
    const w = g.measureText(ln.text).width;
    if (w > room) fit = Math.min(fit, room / w);
  }
  const sizeOf = (ln) => Math.max(14, Math.round((ln.size || 34) * fit));

  let total = 0;
  for (const ln of lines) total += sizeOf(ln) * gap;

  // подложка
  let maxW = 0;
  for (const ln of lines) {
    g.font = `900 ${sizeOf(ln)}px ${FONT}`;
    maxW = Math.max(maxW, g.measureText(ln.text).width);
  }
  const bw = Math.min(W - 8, maxW + padX * 2);
  const bh = Math.min(H - 8, total + padY * 2);
  const bx = (W - bw) / 2, by = (H - bh) / 2;
  const r = Math.min(30, bh * 0.28);
  g.beginPath();
  g.moveTo(bx + r, by);
  g.arcTo(bx + bw, by, bx + bw, by + bh, r);
  g.arcTo(bx + bw, by + bh, bx, by + bh, r);
  g.arcTo(bx, by + bh, bx, by, r);
  g.arcTo(bx, by, bx + bw, by, r);
  g.closePath();
  g.fillStyle = 'rgba(8, 24, 36, .74)';
  g.fill();
  g.lineWidth = 6;
  g.strokeStyle = 'rgba(0, 0, 0, .55)';
  g.stroke();

  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.miterLimit = 2;
  let y = by + padY;
  for (const ln of lines) {
    const size = sizeOf(ln);
    g.font = `900 ${size}px ${FONT}`;
    g.lineWidth = Math.max(4, size * 0.22);
    g.strokeStyle = '#0a1c28';
    const cy = y + size * gap / 2;
    g.strokeText(ln.text, W / 2, cy);
    g.fillStyle = ln.color || '#ffffff';
    g.fillText(ln.text, W / 2, cy);
    y += size * gap;
  }
  sprite.userData.tex.needsUpdate = true;
}
