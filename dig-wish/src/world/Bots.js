import * as THREE from '../../lib/three.module.min.js';
import { Builder, mergeParts, disposeObject, shade } from '../render/Build.js';
import { faceAtlas, faceUV, FACE_COUNT } from '../render/Materials.js';
import { texelsFor } from '../render/Renderer.js';
import { CH, BACK_SLOT, HAND_TOOL, fitTool } from './Character.js';
import { buildDetector, buildShovel, buildClump } from './Tools.js';
import { DETECTORS, SHOVELS } from '../data/gear.js';
import { makeNicks } from '../data/nicknames.js';
import { getLang } from '../i18n/ru.js';
import { ITEMS } from '../data/items.js';
import { EVENT_BOT_AFTER } from '../data/treasure.js';

/**
 * СОСЕДИ ПО ПЛЯЖУ
 *
 * Боты, которые ведут себя как другие игроки: ходят с детектором, копают,
 * несут находку на мойку, поднимаются на свой участок и ставят её на подиум,
 * изредка бегают в магазин за апгрейдом. У кого участка ещё нет — сдаёт
 * находки скупщику. Над каждым — ник и уровень.
 *
 * Три вещи, ради которых всё сделано именно так:
 *
 * 1. НЕ ЗАСТРЕВАЮТ. Через торговый ряд ведут четыре заранее размеченных
 *    прохода (GATES) — маршрут строится как «выйти к проходу, пройти его,
 *    дойти до цели», а не напролом. Сверху три предохранителя: обход построек
 *    по касательной, сторож на буксование (полсекунды без движения — отходим
 *    и перестраиваем маршрут) и жёсткий таймаут на состояние.
 *
 * 2. НЕ ЛЕЗУТ В КАДР. Боты отталкиваются и от игрока, и ОТ КАМЕРЫ (она висит
 *    сзади, и без этого сосед регулярно оказывался бы вплотную к объективу).
 *    Если всё же подошёл близко — плавно растворяется вместо того, чтобы
 *    закрыть собой пол-экрана.
 *
 * 3. ДЁШЕВО. Тело склеено в три геометрии на внешность (корпус, рука, нога) и
 *    делит материал с туристами — один атлас лиц на всех. На бота выходит пять
 *    мешей плюс детектор в руке и лопата за спиной (как у игрока: она видна
 *    всегда, а в кулак перекладывается только на время копки); всё остальное
 *    отсекает штатный frustum culling.
 */

const UV_PLAIN = faceUV(0);

const FADE_NEAR = 4.5;    // ближе этого к камере бот невидим
const FADE_FAR = 8.5;     // дальше — полностью непрозрачен
const PUSH_PLAYER = 4.2;  // радиус личного пространства игрока
const PUSH_CAMERA = 7.2;
const PUSH_BOT = 2.2;

const SKINS = [0xf7dcb4, 0xf0c99a, 0xe0ab78, 0xc98a58, 0xa8703f, 0x7d5030];
const SHIRTS = [0x2f6fb0, 0xe8483c, 0x4fc95f, 0xf0a83a, 0x7a5fd0, 0x2fd0e0, 0xf7f5ee, 0x2a3f6a];
const PANTS = [0x2c3a52, 0x3a4658, 0x6a7f9a, 0xd8c9a0, 0x2a2f3a, 0x4a3a2a];
const SHOES = [0xd4562a, 0x2a2f3a, 0xf4f4f0, 0x3fa9f5, 0x8a5f34];
const HAIRS = [0x2a1f16, 0x6b2f1f, 0xffd84a, 0x8a4a22, 0x1a1410, 0xc9a227, 0xff8fae];
const HAIR_STYLES = ['short', 'bob', 'spike', 'bun'];
const HATS = [0, 0, 'cap', 'straw', 'beanie'];

function mulberry(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeLook(rnd) {
  const pick = (arr) => arr[(rnd() * arr.length) | 0];
  return {
    skin: pick(SKINS), shirt: pick(SHIRTS), pants: pick(PANTS), shoes: pick(SHOES),
    hair: pick(HAIRS), hairStyle: pick(HAIR_STYLES), hat: pick(HATS),
    hatColor: pick([0xe8483c, 0x3fa9f5, 0xffd84a, 0xf0f4f8, 0x4fc95f]),
    face: (rnd() * FACE_COUNT) | 0,
    size: 0.94 + rnd() * 0.12,
  };
}

/**
 * Внешность жителя слота i — у КАЖДОГО СВОЙ поток случайных чисел.
 *
 * Раньше внешности тянулись из общего потока подряд, и восстановить их вне
 * spawn() было невозможно: рядом из того же потока берутся уровень, скорость и
 * фазы. А знать их надо снаружи — портрет на метке участка рисуется по той же
 * внешности, и рисуется он даже там, где самого соседа сейчас нет: на низком
 * качестве соседей меньше, чем настилов.
 */
export function lookForSlot(seed, i) {
  return makeLook(mulberry((seed | 0) + i * 7919));
}

// ── геометрия ───────────────────────────────────────────────────────────────

function hairShape(b, look, hy) {
  const c = look.hair, s = CH.headS;
  if (look.hairStyle === 'bob') {
    b.box(c, 0, hy + s * 0.40, -s * 0.03, s * 1.10, s * 0.36, s * 1.10);
    b.box(c, 0, hy + s * 0.02, -s * 0.40, s * 1.08, s * 0.82, s * 0.30);
  } else if (look.hairStyle === 'spike') {
    b.box(c, 0, hy + s * 0.38, -s * 0.02, s * 1.08, s * 0.30, s * 1.08);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * 6.283;
      b.cone(c, Math.cos(a) * s * 0.26, hy + s * 0.58, Math.sin(a) * s * 0.24 - s * 0.04,
        s * 0.15, s * 0.30, 4, 0.26 * Math.cos(a + 1), a, 0.26 * Math.sin(a));
    }
  } else if (look.hairStyle === 'bun') {
    b.box(c, 0, hy + s * 0.38, -s * 0.02, s * 1.08, s * 0.32, s * 1.08);
    b.sph(c, 0, hy + s * 0.58, -s * 0.36, s * 0.24, 8);
  } else {
    b.box(c, 0, hy + s * 0.38, -s * 0.02, s * 1.07, s * 0.32, s * 1.07);
    b.box(c, 0, hy + s * 0.05, -s * 0.44, s * 1.02, s * 0.62, s * 0.22);
  }
}

function hatShape(b, look, hy) {
  const s = CH.headS, c = look.hatColor;
  if (look.hat === 'cap') {
    b.box(c, 0, hy + s * 0.48, -s * 0.02, s * 1.10, s * 0.38, s * 1.10);
    b.box(shade(c, 0.85), 0, hy + s * 0.32, s * 0.72, s * 1.00, s * 0.09, s * 0.56);
  } else if (look.hat === 'straw') {
    b.cyl(0xf0dda4, 0, hy + s * 0.52, 0, s * 0.50, s * 0.34, 10);
    b.cyl(0xe4cf93, 0, hy + s * 0.40, 0, s * 1.05, s * 0.07, 12);
  } else if (look.hat === 'beanie') {
    b.box(c, 0, hy + s * 0.46, 0, s * 1.12, s * 0.50, s * 1.12);
    b.box(shade(c, 0.86), 0, hy + s * 0.24, 0, s * 1.18, s * 0.16, s * 1.18);
  }
}

/** Корпус: торс в футболке, шея, голова, причёска, головной убор и лицо */
function buildUpper(look) {
  const b = new Builder();
  const cy = CH.hipY + CH.torsoH / 2;
  const hy = CH.hipY + CH.torsoH + CH.headS / 2;
  b.setUV(UV_PLAIN);
  b.box(look.shirt, 0, cy, 0, CH.torsoW, CH.torsoH, CH.torsoD);
  b.box(shade(look.shirt, 1.14), 0, cy + CH.torsoH * 0.34, CH.torsoD / 2 + 0.005,
    CH.torsoW * 0.62, CH.torsoH * 0.22, 0.02);
  b.box(look.skin, 0, CH.hipY + CH.torsoH - 0.02, 0, 0.22, 0.12, 0.22);
  b.box(look.skin, 0, hy, 0, CH.headS, CH.headS, CH.headS);
  for (const sx of [-1, 1]) {
    b.box(shade(look.skin, 0.94), sx * (CH.headS / 2 + 0.02), hy - 0.02, -0.02, 0.05, 0.16, 0.12);
  }
  hairShape(b, look, hy);
  hatShape(b, look, hy);
  b.setUV(faceUV(1 + (look.face % FACE_COUNT)));
  b.box(0xffffff, 0, hy + 0.01, CH.headS / 2 + 0.006, CH.headS * 0.94, CH.headS * 0.94, 0.008);
  b.setUV(null);
  return mergeParts([...b.groups.values()][0]);
}

/** Рука с осью вращения в плече (свисает по -Y) */
function buildArm(look) {
  const b = new Builder();
  b.setUV(UV_PLAIN);
  b.box(look.shirt, 0, -CH.armH * 0.22, 0, CH.armW * 1.04, CH.armH * 0.44, CH.armD * 1.04);
  b.box(look.skin, 0, -CH.armH * 0.68, 0, CH.armW * 0.92, CH.armH * 0.50, CH.armD * 0.92);
  b.box(shade(look.skin, 1.04), 0, -CH.armH * 0.95, 0.01, CH.armW * 0.98, CH.armH * 0.20, CH.armD * 0.98);
  b.setUV(null);
  return mergeParts([...b.groups.values()][0]);
}

/** Нога с осью вращения в бедре */
function buildLeg(look) {
  const b = new Builder();
  const h = CH.legH;
  b.setUV(UV_PLAIN);
  b.box(look.pants, 0, -h * 0.30, 0, CH.legW * 1.04, h * 0.62, CH.legD * 1.04);
  b.box(look.skin, 0, -h * 0.76, 0, CH.legW * 0.9, h * 0.34, CH.legD * 0.9);
  b.box(look.shoes, 0, -h * 0.955, CH.legD * 0.10, CH.legW * 1.08, h * 0.13, CH.legD * 1.26);
  b.setUV(null);
  return mergeParts([...b.groups.values()][0]);
}

// ── табличка с ником ────────────────────────────────────────────────────────

// Расклад таблички набран в этих координатах, плотность холста считается от
// мира: табличка 3.4×0.85 м висит над соседом, а соседи ходят рядом — восемь
// метров до камеры это уже вплотную.
const PW = 384, PH = 96;
const PLATE_H = 0.85;   // высота таблички в мире, метры (см. plate.scale)

function makePlate() {
  const k = texelsFor(PLATE_H, 8) / PH;
  const c = document.createElement('canvas');
  c.width = Math.round(PW * k); c.height = Math.round(PH * k);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, transparent: true, depthWrite: false,
  }));
  s.renderOrder = 880;
  s.userData = { c, tex };
  return s;
}

function drawPlate(plate, nick, level) {
  const { c, tex } = plate.userData;
  const g = c.getContext('2d');
  const W = PW, H = PH;
  g.setTransform(c.width / PW, 0, 0, c.width / PW, 0, 0);
  g.clearRect(0, 0, W, H);
  const font = "'Trebuchet MS', Verdana, sans-serif";

  const lvl = String(level);
  g.font = `900 40px ${font}`;
  const nameW = g.measureText(nick).width;
  g.font = `900 30px ${font}`;
  const lvlW = g.measureText(lvl).width;
  const chipW = lvlW + 26;
  const boxW = Math.min(W - 12, nameW + chipW + 44);
  const bx = (W - boxW) / 2, by = 16, bh = 62, r = 20;

  g.beginPath();
  g.moveTo(bx + r, by);
  g.arcTo(bx + boxW, by, bx + boxW, by + bh, r);
  g.arcTo(bx + boxW, by + bh, bx, by + bh, r);
  g.arcTo(bx, by + bh, bx, by, r);
  g.arcTo(bx, by, bx + boxW, by, r);
  g.closePath();
  g.fillStyle = 'rgba(8, 24, 36, .70)';
  g.fill();
  g.lineWidth = 4;
  g.strokeStyle = 'rgba(140, 210, 245, .35)';
  g.stroke();

  // значок уровня
  const cx = bx + boxW - chipW - 10;
  g.beginPath();
  g.moveTo(cx + 12, by + 12);
  g.arcTo(cx + chipW, by + 12, cx + chipW, by + bh - 12, 12);
  g.arcTo(cx + chipW, by + bh - 12, cx, by + bh - 12, 12);
  g.arcTo(cx, by + bh - 12, cx, by + 12, 12);
  g.arcTo(cx, by + 12, cx + chipW, by + 12, 12);
  g.closePath();
  g.fillStyle = 'rgba(255, 216, 74, .92)';
  g.fill();

  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.font = `900 30px ${font}`;
  g.fillStyle = '#3a2a00';
  g.fillText(lvl, cx + chipW / 2, by + bh / 2 + 1);

  g.textAlign = 'left';
  g.font = `900 40px ${font}`;
  g.lineJoin = 'round';
  g.lineWidth = 7;
  g.strokeStyle = '#0a1c28';
  g.strokeText(nick, bx + 20, by + bh / 2);
  g.fillStyle = '#eaf6ff';
  g.fillText(nick, bx + 20, by + bh / 2);
  tex.needsUpdate = true;
}

// ── система ─────────────────────────────────────────────────────────────────

export class Bots {
  constructor(scene, models) {
    this.scene = scene;
    this.models = models;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.baseMat = new THREE.MeshLambertMaterial({
      vertexColors: true, map: faceAtlas(), alphaTest: 0.5,
    });
    // Комок песка в руке — один на всех: геометрию и материал берём из готовой
    // модели и раздаём мешам. По нему сразу видно, что сосед что-то откопал и
    // тащит на мойку, а не просто слоняется.
    const clump = buildClump(3);
    const cm = clump.children.find((o) => o.isMesh);
    this.clumpGeo = cm ? cm.geometry : null;
    this.clumpMat = cm ? cm.material : null;
    // одна геометрия и один материал на всех соседей и на все острова: снос
    // соседа не должен уносить комок песка из рук у остальных
    if (this.clumpGeo) this.clumpGeo.userData.shared = true;
    if (this.clumpMat) this.clumpMat.userData.shared = true;
    this.bots = [];
    this.world = null;
    this.seed = 0;
    this.enabled = false;
    this.shadows = true;
    this._tmp = new THREE.Vector3();
  }

  /** Внешность жителя слота i — не зависит от того, заспавнен ли он сейчас */
  lookOf(i) { return lookForSlot(this.seed, i); }

  /** @param w {stands, benches, sell, shop, dig:{x0,x1,z0,z1}, colliders, island} */
  setWorld(w) {
    this.world = w;
    // доля таймера, после которой сосед перестаёт «не замечать» объявленный клад
    this.eventAfter = EVENT_BOT_AFTER;
  }

  /**
   * @param count сколько соседей
   * @param seed постоянный для профиля — чтобы соседи были одни и те же
   * @param roster состав из core/Neighbors.js: [{nick, level, items}].
   *   Уровень больше не выводится из «стажа» игрока на лету: соседи копят
   *   заработок в профиле и растут сами, в том числе пока игра закрыта.
   */
  spawn(count, seed, roster) {
    this.clear();
    this.seed = seed;
    const rnd = mulberry(seed);
    const list = roster && roster.length ? roster : null;
    const nicks = list ? list.map((r) => r.nick) : makeNicks(rnd, count, getLang() === 'ru');
    const w = this.world;
    for (let i = 0; i < count; i++) {
      const look = lookForSlot(seed, i);
      const upperGeo = buildUpper(look);
      const armGeo = buildArm(look);
      const legGeo = buildLeg(look);
      const mat = this.baseMat.clone();

      const g = new THREE.Group();
      const upper = new THREE.Mesh(upperGeo, mat);
      upper.castShadow = true;
      const armL = new THREE.Group(), armR = new THREE.Group();
      const armLm = new THREE.Mesh(armGeo, mat), armRm = new THREE.Mesh(armGeo, mat);
      armL.add(armLm); armR.add(armRm);
      armL.position.set(-(CH.torsoW / 2 + CH.armW / 2), CH.hipY + CH.torsoH - 0.06, 0);
      armR.position.set(CH.torsoW / 2 + CH.armW / 2, CH.hipY + CH.torsoH - 0.06, 0);
      const legL = new THREE.Group(), legR = new THREE.Group();
      legL.add(new THREE.Mesh(legGeo, mat));
      legR.add(new THREE.Mesh(legGeo, mat));
      legL.position.set(-CH.legW / 2 - 0.01, CH.hipY, 0);
      legR.position.set(CH.legW / 2 + 0.01, CH.hipY, 0);
      g.add(upper, armL, armR, legL, legR);
      g.scale.setScalar(look.size);
      this.group.add(g);

      const hand = new THREE.Group();
      hand.position.set(0, -CH.armH * 0.92, 0.02);
      armR.add(hand);

      // Держатель за спиной — тот же, что у игрока. Крепится к корню, а не к
      // корпусу: `upper` — это один смерженный меш всей внешности, и точка
      // отсчёта у него своя.
      const back = new THREE.Group();
      back.position.set(0, BACK_SLOT.y, BACK_SLOT.z);
      g.add(back);

      let clump = null;
      if (this.clumpGeo) {
        clump = new THREE.Mesh(this.clumpGeo, this.clumpMat);
        clump.scale.setScalar(0.7);
        clump.position.set(0, -CH.armH * 0.98, 0.12);
        clump.visible = false;
        clump.castShadow = false;
        armL.add(clump);
      }

      const plate = makePlate();
      plate.scale.set(3.4, 0.85, 1);
      this.group.add(plate);

      // уровень и снаряжение: чем «старше» сосед, тем лучше железо
      const info = list ? list[i % list.length] : null;
      const level = info ? info.level : 2 + ((rnd() * 5) | 0);
      const tier = Math.min(DETECTORS.length - 1, Math.floor(level / 9));

      const bot = {
        g, upper, armL, armR, legL, legR, hand, back, clump, mat, plate,
        geo: [upperGeo, armGeo, legGeo],
        look, nick: nicks[i % nicks.length], level, slot: i, id: 'bot' + i,
        detTier: tier, shvTier: Math.min(SHOVELS.length - 1, tier),
        det: null, shv: null,
        state: 'toDig', t: 0, path: [], pi: 0, target: null, stateT: 0,
        speed: 6.4 + rnd() * 1.6,
        // Живость: своя скорость разгона, свой шаг, свой ритм остановок
        // «осмотреться». Раньше все шестеро трогались с места рывком, шли
        // строго с одной частотой шага и ни разу не сбивались — по этому их и
        // было видно, что они не игроки.
        vel: 0, gait: 0.90 + rnd() * 0.22, hop: 0, lookY: 0,
        pauseT: 0, nextPause: 8 + rnd() * 20, cheerDur: 0,
        phase: rnd() * 6.28, bob: rnd() * 6.28, sway: 0,
        // Участков меньше, чем соседей: последний ещё копит на свой и носит
        // находки скупщику. Делить один участок на двоих нельзя — витрина
        // заполнялась бы вдвое быстрее и оба топтались бы у одних подиумов.
        stand: w && w.stands && i < w.stands.length ? w.stands[i] : null,
        carrying: 0, finds: 0, digHits: 0, avoidSide: 0,
        stuckT: 0, lastX: 0, lastZ: 0, retries: 0,
        fade: 0, rnd,
      };
      this._setGear(bot);
      drawPlate(plate, bot.nick, bot.level);

      // стартовая расстановка: сразу по делам, а не кучей в одной точке
      const spot = this._digSpot(bot, null);
      g.position.set(spot.x + (rnd() - 0.5) * 8, 0, spot.z + (rnd() - 0.5) * 8);
      bot.lastX = g.position.x; bot.lastZ = g.position.z;
      this._goto(bot, this._digSpot(bot, null), 'toDig');
      bot.t = rnd() * 2;
      this.bots.push(bot);

      if (bot.stand) {
        bot.stand.items = bot.stand.items || [];
        bot.stand.owner_ = bot;
      }
    }
    this._prefillStands(list, rnd);
  }

  /**
   * Витрины соседей уже не пустые: пока игрока не было, они тоже что-то
   * находили. Сколько именно — считает core/Neighbors.js по времени отсутствия.
   */
  _prefillStands(list, rnd) {
    for (const bot of this.bots) {
      if (!bot.stand) continue;
      const info = list ? list[bot.slot % list.length] : null;
      const n = info ? Math.min(bot.stand.spots.length, info.items)
        : Math.floor(rnd() * 2);
      for (let k = 0; k < n; k++) this._placeItem(bot);
    }
  }

  /**
   * Подтянуть уровни к состоянию профиля. Зовётся, когда соседи что-то
   * заработали: табличка перерисовывается, а вместе с ростом уровня в руках
   * появляется железо получше.
   */
  syncRoster(roster) {
    if (!roster || !roster.length) return;
    for (const bot of this.bots) {
      const info = roster[bot.slot % roster.length];
      if (!info || info.level === bot.level) continue;
      bot.level = info.level;
      const tier = Math.min(DETECTORS.length - 1, Math.floor(info.level / 9));
      if (tier !== bot.detTier) {
        bot.detTier = tier;
        bot.shvTier = Math.min(SHOVELS.length - 1, tier);
        this._setGear(bot);
        this._tool(bot, bot.state === 'dig' ? 'shv' : 'det');
      }
      drawPlate(bot.plate, bot.nick, bot.level);
    }
  }

  setShadows(on) {
    this.shadows = on;
    for (const b of this.bots) b.upper.castShadow = on;
  }

  // ── снаряжение ────────────────────────────────────────────────────────────
  _setGear(bot) {
    if (bot.det) { bot.det.parent?.remove(bot.det); disposeObject(bot.det); }
    if (bot.shv) { bot.shv.parent?.remove(bot.shv); disposeObject(bot.shv); }
    bot.det = buildDetector(DETECTORS[bot.detTier]);
    bot.det.position.set(0, -0.02, 0.12);
    bot.det.scale.setScalar(1.0);
    bot.hand.add(bot.det);
    bot.shv = buildShovel(SHOVELS[bot.shvTier]);
    bot.back.add(bot.shv);
    fitTool(bot.shv, BACK_SLOT);
    for (const o of [bot.det, bot.shv]) {
      o.traverse((m) => {
        if (!m.isMesh) return;
        m.castShadow = false;
        m.material.transparent = true;
      });
    }
  }

  /**
   * Переложить лопату: в кулак на время копки, обратно за спину — всё
   * остальное время. Раньше она просто пряталась, и сосед с детектором ходил
   * безоружным, хотя у игрока лопата всегда торчит из-за плеча. Отличать
   * своих от соседей по этой мелочи — ровно то, чего быть не должно.
   */
  _tool(bot, which) {
    const inHand = which === 'shv';
    bot.det.visible = !inHand;
    const want = inHand ? bot.hand : bot.back;
    if (bot.shv.parent === want) return;
    bot.shv.parent?.remove(bot.shv);
    want.add(bot.shv);
    fitTool(bot.shv, inHand ? HAND_TOOL : BACK_SLOT);
  }

  // ── маршруты ──────────────────────────────────────────────────────────────
  /**
   * Через ряды построек — только сквозь проходы.
   *
   * Проходы приходят из world/Structures.js, посчитанные по фактическим
   * коробкам: список в коде успел устареть — два прохода из четырёх оказались
   * внутри переехавших построек, и сосед раз за разом упирался в стену.
   *
   * Рядов может быть несколько (торговый и верстаки), и пересекаются они по
   * очереди — с юга на север или наоборот. Между рядами есть свободная полоса,
   * по ней сосед и переходит от прохода к проходу.
   */
  _route(fromX, fromZ, to) {
    const path = [];
    const rows = (this.world && this.world.lanes) || [];
    let cx = fromX, cz = fromZ;
    // Стоя ВНУТРИ ряда — у прилавка скупщика между стойками и павильонами —
    // сперва выходим на открытое место. Прямая отсюда к соседней лавке идёт
    // вдоль ряда и срезает углы всех прилавков подряд; живой человек так не
    // ходит, он сначала отступает от прилавка.
    for (const r of rows) {
      if (cz >= r.zS || cz <= r.zN) continue;
      if (Math.abs(to.z - cz) < 3.5 && Math.abs(to.x - cx) < 3.5) break;
      cz = cz > (r.zS + r.zN) / 2 ? r.zS + 1.6 : r.zN - 1.6;
      path.push({ x: cx, z: cz });
      break;
    }
    const north = to.z < cz;
    const order = north ? rows : rows.slice().reverse();
    for (const r of order) {
      // Стоя ВНУТРИ ряда (у прилавка скупщика, у верстака), сосед считается на
      // ближней к себе стороне: он выйдет из ряда и обойдёт его как все.
      const sideOf = (z) => (z > r.zS ? 1 : z < r.zN ? -1 : (z > (r.zS + r.zN) / 2 ? 1 : -1));
      const from = sideOf(cz), dest = sideOf(to.z);
      if (from === dest) continue;
      // В каждой щели берём точку, ближайшую к собственной линии маршрута, и
      // выбираем щель с наименьшим крюком. Середина щели была бы крюком сама
      // по себе: свободного места между верстаками и краем пляжа шестьдесят
      // метров, а нужно пройти в двух метрах от верстака.
      const mid = (cx + to.x) / 2;
      let best = cx, bestD = Infinity;
      for (const gap of r.gaps) {
        const gx = Math.min(Math.max(mid, gap[0] + 0.9), gap[1] - 0.9);
        const d = Math.abs(gx - cx) + Math.abs(gx - to.x);
        if (d < bestD) { bestD = d; best = gx; }
      }
      const zA = from > 0 ? r.zS + 1.6 : r.zN - 1.6;
      const zB = from > 0 ? r.zN - 1.6 : r.zS + 1.6;
      path.push({ x: best, z: zA }, { x: best, z: zB });
      cx = best; cz = zB;
    }
    path.push({ x: to.x, z: to.z });
    return path;
  }

  _goto(bot, to, state) {
    bot.target = to;
    // Таймер состояния сбрасываем ТОЛЬКО при смене занятия. Иначе сторож,
    // перестраивая маршрут каждые полсекунды, обнулял его вместе с ним — и
    // жёсткий таймаут, задуманный как последний рубеж, не срабатывал никогда.
    if (bot.state !== state) bot.stateT = 0;
    bot.path = this._route(bot.g.position.x, bot.g.position.z, to);
    bot.pi = 0;
    bot.state = state;
    bot.stuckT = 0;
    bot.pauseT = 0;          // новый маршрут отменяет остановку «осмотреться»
  }

  /**
   * Соседи и объявленный клад.
   *
   * По задумке светящийся клад — приз игрока, и соседи его подчёркнуто НЕ
   * замечают: иначе каждое событие превращалось бы в гонку, которую живой
   * человек почти всегда проигрывает боту, стоящему ближе. Но и полное
   * равнодушие выглядит фальшиво — поэтому на последней трети таймера сосед с
   * подходящей лопатой может сорваться к кладу. Он честно добежит и честно
   * выкопает, если игрок не успел: клад достаётся тому, кто пришёл первым.
   */
  _eventBid(bot) {
    const ev = this.world && this.world.event && this.world.event();
    if (!ev || ev.claimedBy) return null;
    if (ev.age / ev.life < this.eventAfter) return null;
    if (ev.tier && ev.tier.shovel > (bot.shvTier || 0)) return null;
    if (bot.rnd() > 0.4) return null;
    return ev;
  }

  _digSpot(bot, player) {
    const d = this.world ? this.world.dig : { x0: -55, x1: 55, z0: -46, z1: -8 };
    const r = bot.rnd || Math.random;
    const who = player || this._playerPos;
    for (let i = 0; i < 12; i++) {
      const x = d.x0 + r() * (d.x1 - d.x0);
      const z = d.z0 + r() * (d.z1 - d.z0);
      // подальше от игрока: сосед, копающий под ногами, раздражает
      if (who && Math.hypot(x - who.x, z - who.z) < 14) continue;
      if (this._blocked(x, z)) continue;
      return { x, z };
    }
    return { x: d.x0 + (d.x1 - d.x0) * 0.5, z: (d.z0 + d.z1) / 2 };
  }

  _blocked(x, z) {
    const cols = this.world && this.world.colliders;
    if (!cols) return false;
    for (const c of cols) {
      if (c.w !== undefined) {
        if (Math.abs(x - c.x) < c.w / 2 + 1.2 && Math.abs(z - c.z) < c.d / 2 + 1.2) return true;
      } else if (Math.hypot(x - c.x, z - c.z) < c.r + 1.2) return true;
    }
    return false;
  }

  // ── обновление ────────────────────────────────────────────────────────────
  update(dt, player, camera, particles, popups) {
    if (!this.enabled) return;
    this._playerPos = player;
    for (const bot of this.bots) this._step(bot, dt, player, camera, particles, popups);
  }

  _step(bot, dt, player, camera, particles, popups) {
    const g = bot.g;
    bot.t -= dt;

    const walking = bot.state === 'toDig' || bot.state === 'toClean'
      || bot.state === 'toStand' || bot.state === 'toSell' || bot.state === 'toShop';
    // Стоя за работой скорость гасим: иначе сосед, простоявший три секунды над
    // ямой, срывался с места на полном ходу — разгон терял смысл.
    if (!walking) bot.vel *= Math.max(0, 1 - dt * 5);

    switch (bot.state) {
      case 'toDig': case 'toClean': case 'toStand': case 'toSell': case 'toShop':
        this._walk(bot, dt, player, camera);
        break;
      case 'scan': this._scan(bot, dt); break;
      case 'dig': this._dig(bot, dt, particles); break;
      case 'clean': this._clean(bot, dt, particles); break;
      case 'cheer': this._cheer(bot, dt); break;
      case 'place': case 'buy': case 'idle': this._stand(bot, dt); break;
      default: break;
    }

    this._settleY(bot, dt);

    // табличка и прозрачность
    const plate = bot.plate;
    plate.position.set(g.position.x, g.position.y + CH.height * bot.look.size + 0.62, g.position.z);
    const camD = camera ? Math.hypot(camera.position.x - g.position.x, camera.position.z - g.position.z) : 99;
    let want = camD < FADE_FAR ? Math.max(0, (camD - FADE_NEAR) / (FADE_FAR - FADE_NEAR)) : 1;
    if (camD > 70) want = 0;                       // далёкие соседи не нужны вовсе
    bot.fade += (want - bot.fade) * Math.min(1, dt * 6);
    const a = bot.fade;
    const vis = a > 0.02;
    g.visible = vis;
    plate.visible = vis && camD < 52 && camD > FADE_NEAR;
    if (vis) {
      const tr = a < 0.995;
      bot.mat.transparent = tr;
      bot.mat.opacity = a;
      bot.mat.depthWrite = !tr;
      // Прозрачность гоним по обоим инструментам, даже если один сейчас скрыт:
      // лопата за спиной видна всегда, а спрятанный детектор иначе всплывал бы
      // при возврате в руку с прозрачностью, оставшейся с прошлого раза.
      for (const o of [bot.det, bot.shv]) {
        o.traverse((m) => { if (m.isMesh) { m.material.opacity = a; m.material.depthWrite = !tr; } });
      }
      plate.material.opacity = Math.min(1, a) * (camD > 42 ? (52 - camD) / 10 : 1);
    }
  }

  /** Шаг ходьбы: путь, объезд препятствий, расталкивание, анимация ног */
  _walk(bot, dt, player, camera) {
    const g = bot.g;
    const tgt = bot.path[bot.pi];
    if (!tgt) { this._arrive(bot); return; }

    // Предохранитель от «хождения кругами»: чем дольше сосед идёт, тем шире
    // считается «дошёл». Заминка у самой цели (кто-то оттолкнул, обход увёл в
    // сторону) сама рассасывается, а не превращается в вечную петлю.
    bot.stateT += dt;
    if (bot.stateT > 24) {
      const fin2 = bot.path[bot.path.length - 1];
      if (fin2 && Math.hypot(fin2.x - g.position.x, fin2.z - g.position.z) < 9) {
        bot.pi = bot.path.length - 1;
        this._arrive(bot);
      } else this._pickNextGoal(bot, player);
      return;
    }

    let dx = tgt.x - g.position.x;
    let dz = tgt.z - g.position.z;
    const d = Math.hypot(dx, dz);
    const last = bot.pi === bot.path.length - 1;
    const reach = (last ? 0.7 : 1.4) + Math.min(2.2, Math.max(0, bot.stateT - 5) * 0.28);
    if (d < reach) {
      bot.pi++;
      if (bot.pi >= bot.path.length) { this._arrive(bot); return; }
      return;
    }
    dx /= d; dz /= d;

    const fin = bot.path[bot.path.length - 1];
    const toGoal = fin ? Math.hypot(fin.x - g.position.x, fin.z - g.position.z) : 99;

    /**
     * ОСТАНОВКА «ОСМОТРЕТЬСЯ». Человек не идёт от точки к точке ровным маршем:
     * он притормаживает, вертит головой и идёт дальше. Пауза короткая и только
     * вдали от цели — у самой цели она читалась бы как «завис».
     *
     * На это время СТОРОЖ БУКСОВАНИЯ ВЫКЛЮЧЕН явно: он срабатывает на полсекунды
     * без движения, то есть поймал бы ровно эту паузу и начал бы перестраивать
     * маршрут. И за кладом по событию соседи не замирают — там они бегут.
     */
    bot.nextPause -= dt;
    if (bot.nextPause <= 0) {
      bot.nextPause = 16 + bot.rnd() * 24;
      if (!bot.eventTarget && toGoal > 8) bot.pauseT = 0.45 + bot.rnd() * 1.15;
    }
    if (bot.pauseT > 0) {
      bot.pauseT -= dt;
      bot.vel *= Math.max(0, 1 - dt * 7);
      g.rotation.y += Math.sin(bot.pauseT * 3.4) * dt * 1.4;
      bot.armR.rotation.set(-0.86, Math.sin(bot.pauseT * 2.6) * 0.22, -0.16);
      bot.armL.rotation.set(-0.3, 0, 0.4);
      this._idleLegs(bot, dt);
      bot.lastX = g.position.x; bot.lastZ = g.position.z; bot.stuckT = 0;
      return;
    }

    // Расталкивание от игрока, камеры и соседей. Толкать строго ОТ помехи
    // нельзя: если она ровно по курсу, встречный вектор гасит шаг и бот
    // топчется на месте. Поэтому радиальную составляющую дополняем обходом по
    // касательной — сосед огибает препятствие, как это делает живой человек.
    let px = 0, pz = 0;
    const rep = (ox, oz, rad, k) => {
      const ddx = g.position.x - ox, ddz = g.position.z - oz;
      const dd = Math.hypot(ddx, ddz);
      if (dd > rad || dd < 0.001) return;
      const f = (1 - dd / rad) * k;
      px += (ddx / dd) * f; pz += (ddz / dd) * f;
    };
    if (player) rep(player.x, player.z, PUSH_PLAYER, 1.5);
    if (camera) rep(camera.position.x, camera.position.z, PUSH_CAMERA, 1.8);
    for (const o of this.bots) {
      if (o === bot || !o.g.visible) continue;
      rep(o.g.position.x, o.g.position.z, PUSH_BOT, 0.8);
    }
    // Обход построек. Отталкиваемся от БЛИЖАЙШЕЙ ТОЧКИ коробки — вместе с
    // касательной ниже это и есть «обойти стену», а не давить в неё. У самой
    // цели выключаем: точки, куда соседи приходят (своя витрина, верстак,
    // прилавок), стоят вплотную к постройкам, и обход не дал бы дойти.
    if (toGoal > 5) {
      for (const c of this.world.colliders) {
        let qx, qz, rad;
        if (c.w !== undefined) {
          qx = Math.max(c.x - c.w / 2, Math.min(g.position.x, c.x + c.w / 2));
          qz = Math.max(c.z - c.d / 2, Math.min(g.position.z, c.z + c.d / 2));
          rad = 2.8;
        } else { qx = c.x; qz = c.z; rad = c.r + 2.2; }
        // Только то, что ПО КУРСУ. Иначе в проходе между двумя стойками сосед
        // получал толчок с обеих сторон разом и вилял вместо того, чтобы просто
        // пройти насквозь — дорога до участка растягивалась вдвое.
        const ax = qx - g.position.x, az = qz - g.position.z;
        if (ax * dx + az * dz < 0.15 * Math.hypot(ax, az)) continue;
        rep(qx, qz, rad, 1.5);
      }
    }
    // Сторону обхода выбираем ОДИН РАЗ и держим, пока помеха не пройдена.
    // Пересчёт каждый кадр давал дрожь у самой оси препятствия: бот дёргался
    // «слева-справа» и обходил верстак десять секунд вместо одной.
    const pl = Math.hypot(px, pz);
    if (pl > 0.001) {
      if (!bot.avoidSide) bot.avoidSide = (dx * pz - dz * px) >= 0 ? 1 : -1;
      px += -dz * bot.avoidSide * pl * 1.15;
      pz += dx * bot.avoidSide * pl * 1.15;
    } else bot.avoidSide = 0;

    let vx = dx + px, vz = dz + pz;
    const vl = Math.hypot(vx, vz);
    // как бы ни давили, шаг вперёд остаётся: иначе появляется «залипание»
    if (vl < 0.45) {
      const side = bot.avoidSide || 1;
      vx = dx * 0.5 - dz * side * 0.7;
      vz = dz * 0.5 + dx * side * 0.7;
    }

    /**
     * РАЗГОН. Мгновенный старт и мгновенная остановка — самое «ботское», что
     * было в этой ходьбе: живой персонаж трогается за треть секунды. За кладом
     * по событию сосед бежит: скорость в полтора раза выше, шаг длиннее.
     *
     * Порог сторожа буксования — 35 см за 0.6 с; разгон набирает полную
     * скорость за 0.35 с и проходит за то же окно больше метра, так что новый
     * старт сторож не путает с застреванием.
     */
    const wantV = bot.speed * (bot.eventTarget ? 1.45 : 1);
    bot.vel += (wantV - bot.vel) * Math.min(1, dt * 6.5);
    const sp = bot.vel * dt;
    let nx = g.position.x + vx * sp;
    let nz = g.position.z + vz * sp;
    const fixed = this._pushOut(nx, nz);
    nx = fixed.x; nz = fixed.z;
    // Держим на суше — но НЕ на настилах: участки стоят на сваях над водой, и
    // зажим по береговой линии не пускал хозяина к собственным подиумам. Он
    // топтался у кромки, и витрина почти не заполнялась.
    const isl = this.world && this.world.island;
    if (isl && this._groundY(nx, nz) < 0.05) {
      this._tmp.set(nx, 0, nz);
      isl.clampInside(this._tmp, 6);
      nx = this._tmp.x; nz = this._tmp.z;
    }
    g.position.x = nx;
    g.position.z = nz;

    const want = Math.atan2(dx, dz);
    let da = want - g.rotation.y;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    const turn = da * Math.min(1, dt * 8);
    g.rotation.y += turn;

    // Шаг привязан к РЕАЛЬНОЙ скорости, а не к постоянной: на разгоне соседи
    // больше не скользят ногами по песку, а на бегу шаг становится длиннее.
    // Плюс свой множитель у каждого — шестеро больше не шагают в ногу.
    const k = Math.min(1.5, bot.vel / bot.speed);
    bot.phase += dt * (3.4 + 5.6 * k) * bot.gait;
    const s = Math.sin(bot.phase) * (0.22 + 0.44 * k);
    bot.legL.rotation.x = s;
    bot.legR.rotation.x = -s;
    bot.armR.rotation.set(-0.95 + Math.sin(bot.phase * 0.5) * 0.07, 0, -0.16);
    bot.armL.rotation.set(-0.45 + Math.sin(bot.phase) * 0.22 * k, 0, 0.42);
    bot.upper.position.y = Math.abs(Math.cos(bot.phase)) * 0.035 * k;
    // крен: покачивание при ходьбе плюс наклон в поворот, как у бегущего
    bot.upper.rotation.z = -Math.sin(bot.phase) * 0.03 * k - Math.max(-0.18, Math.min(0.18, turn * 6));

    /**
     * ВЗГЛЯД НА ИГРОКА. Проходя мимо, сосед поворачивает корпус в его сторону —
     * так же, как это делает живой человек, заметивший встречного. Поворачиваем
     * ТОЛЬКО корпус: развернуть всю фигуру значило бы сбить курс, и сосед пошёл
     * бы боком.
     */
    let lookWant = 0;
    if (player) {
      const pdx = player.x - g.position.x, pdz = player.z - g.position.z;
      const pd = Math.hypot(pdx, pdz);
      if (pd < 9 && pd > 1.5) {
        let a = Math.atan2(pdx, pdz) - g.rotation.y;
        while (a > Math.PI) a -= Math.PI * 2;
        while (a < -Math.PI) a += Math.PI * 2;
        lookWant = Math.max(-0.45, Math.min(0.45, a)) * (1 - pd / 9);
      }
    }
    bot.lookY += (lookWant - bot.lookY) * Math.min(1, dt * 3.2);
    bot.upper.rotation.y = bot.lookY;

    // сторож: не сдвинулся — меняем цель, а не буксуем на месте.
    // Окно короткое: заминка дольше секунды уже читается как «бот завис».
    const moved = Math.hypot(nx - bot.lastX, nz - bot.lastZ);
    bot.stuckT += dt;
    if (bot.stuckT > 0.6) {
      if (moved < 0.35) {
        bot.retries++;
        // сперва отходим от того, во что упёрлись, и только потом строим
        // маршрут заново: иначе новая цель ведёт в ту же стену
        const esc = this._escapePoint(bot);
        if (bot.retries === 1 && esc) { bot.path = [esc, ...bot.path.slice(bot.pi)]; bot.pi = 0; }
        else if (bot.retries > 2) { this._pickNextGoal(bot, player); }
        // Просто перестраиваем маршрут к ТОЙ ЖЕ цели с нового места. Раньше
        // цель сдвигалась случайно на ±8 м и запросто уезжала с настила в воду
        // — бот потом гонялся за точкой, куда не может встать.
        else this._goto(bot, bot.target, bot.state);
      } else bot.retries = 0;
      bot.stuckT = 0;
      bot.lastX = nx; bot.lastZ = nz;
    }
  }

  /** Куда отойти, чтобы отлипнуть от постройки: наружу от ближайшей коробки */
  _escapePoint(bot) {
    const cols = this.world && this.world.colliders;
    if (!cols) return null;
    const x = bot.g.position.x, z = bot.g.position.z;
    let best = null, bestD = 6;
    for (const c of cols) {
      let qx, qz;
      if (c.w !== undefined) {
        qx = Math.max(c.x - c.w / 2, Math.min(x, c.x + c.w / 2));
        qz = Math.max(c.z - c.d / 2, Math.min(z, c.z + c.d / 2));
      } else { qx = c.x; qz = c.z; }
      const d = Math.hypot(x - qx, z - qz);
      if (d < bestD) { bestD = d; best = { qx, qz, c }; }
    }
    if (!best) return null;
    let nx = x - best.qx, nz = z - best.qz;
    const l = Math.hypot(nx, nz);
    if (l < 0.01) { nx = 0; nz = 1; } else { nx /= l; nz /= l; }
    // отходим наружу и вбок — чистое «назад» упирается в то же место
    const side = bot.rnd() < 0.5 ? 1 : -1;
    return { x: x + nx * 5 - nz * side * 4, z: z + nz * 5 + nx * side * 4 };
  }

  /**
   * Высота под ногами. Соседи ходят по тем же настилам, что и игрок, — иначе
   * хозяин участка стоял бы по пояс в собственном помосте, а находка возникала
   * бы на подиуме сама собой.
   */
  _groundY(x, z) {
    const plats = this.world && this.world.platforms;
    if (!plats) return 0;
    for (const p of plats) {
      if (x < p.x0 || x > p.x1 || z < p.z0 || z > p.z1) continue;
      if (p.ry0 === undefined) return p.y;
      const t = Math.max(0, Math.min(1, (z - p.z0) / (p.z1 - p.z0)));
      return p.ry0 + (p.ry1 - p.ry0) * t;
    }
    return 0;
  }

  _settleY(bot, dt) {
    const ground = this._groundY(bot.g.position.x, bot.g.position.z);
    // hop — подскок от радости; к нему притягиваемся мгновенно, иначе
    // сглаживание высоты съест весь прыжок
    if (bot.hop > 0.001) { bot.g.position.y = ground + bot.hop; return; }
    bot.g.position.y += (ground - bot.g.position.y) * Math.min(1, dt * 11);
    if (Math.abs(ground - bot.g.position.y) < 0.01) bot.g.position.y = ground;
  }

  _pushOut(x, z) {
    const cols = this.world && this.world.colliders;
    if (!cols) return { x, z };
    const R = 0.55;
    for (const c of cols) {
      if (c.w !== undefined) {
        const hw = c.w / 2 + R, hd = c.d / 2 + R;
        const dx = x - c.x, dz = z - c.z;
        if (Math.abs(dx) >= hw || Math.abs(dz) >= hd) continue;
        if (hw - Math.abs(dx) < hd - Math.abs(dz)) x = c.x + (dx < 0 ? -hw : hw);
        else z = c.z + (dz < 0 ? -hd : hd);
      } else {
        const dx = x - c.x, dz = z - c.z;
        const dd = Math.hypot(dx, dz);
        const r = c.r + R;
        if (dd < r && dd > 0.001) { x = c.x + (dx / dd) * r; z = c.z + (dz / dd) * r; }
      }
    }
    return { x, z };
  }

  /** Пришёл в точку — начинаем занятие */
  _arrive(bot) {
    bot.stateT = 0;
    bot.legL.rotation.x = 0;
    bot.legR.rotation.x = 0;
    switch (bot.state) {
      case 'toDig':
        // дошёл до объявленного клада — занимаем его, пока не занял другой
        if (bot.eventTarget) {
          // клад мог истечь или смениться по дороге: claim на «оторванном»
          // объекте копал пустоту и лишний раз сбрасывал таймер событий
          const cur = this.world && this.world.event ? this.world.event() : null;
          if (cur !== bot.eventTarget) { bot.eventTarget = null; this._pickNextGoal(bot); return; }
          const ok = this.world && this.world.claim && this.world.claim(bot.eventTarget, bot.id);
          if (!ok) { bot.eventTarget = null; this._pickNextGoal(bot); return; }
          bot.state = 'dig'; bot.t = 1.6 + bot.rnd() * 0.5; bot.digHits = 0;
          this._tool(bot, 'shv');
          break;
        }
        bot.state = 'scan'; bot.t = 0.9 + bot.rnd() * 0.6; bot.sway = 0;
        break;
      case 'toClean':
        bot.state = 'clean'; bot.t = 2.2 + bot.rnd() * 1.0;
        this._tool(bot, 'det');
        break;
      case 'toStand':
        bot.state = 'place'; bot.t = 0.7;
        break;
      case 'toSell':
        bot.state = 'idle'; bot.t = 0.7; bot._sellNow = true;
        break;
      case 'toShop':
        bot.state = 'buy'; bot.t = 1.3;
        break;
      default:
        bot.state = 'idle'; bot.t = 0.6;
    }
  }

  /** Водит детектором из стороны в сторону */
  _scan(bot, dt) {
    bot.sway += dt * 3.1;
    bot.g.rotation.y += Math.sin(bot.sway) * dt * 1.1;
    bot.armR.rotation.set(-0.98, Math.sin(bot.sway) * 0.5, -0.16);
    bot.armL.rotation.set(-0.3, 0, 0.4);
    this._idleLegs(bot, dt);
    if (bot.t <= 0) {
      bot.state = 'dig'; bot.t = 1.9 + bot.rnd() * 0.7; bot.digHits = 0;
      this._tool(bot, 'shv');
    }
  }

  /** Машет лопатой, из-под неё летит песок */
  _dig(bot, dt, particles) {
    const k = (Math.sin(bot.t * 9.5) + 1) / 2;
    bot.armR.rotation.set(-2.0 + k * 1.85, 0, -0.2);
    bot.armL.rotation.set(-1.9 + k * 1.75, 0, 0.2);
    bot.upper.rotation.x = k * 0.22;
    this._idleLegs(bot, dt);
    const hits = Math.floor((bot.t * 9.5) / Math.PI);
    if (hits !== bot.digHits) {
      bot.digHits = hits;
      if (particles) {
        const g = bot.g;
        const fx = g.position.x + Math.sin(g.rotation.y) * 1.1;
        const fz = g.position.z + Math.cos(g.rotation.y) * 1.1;
        particles.burst(4, {
          x: fx, y: 0.15, z: fz, spread: 0.5, speed: 3, up: 2.2,
          size: 0.13, life: 0.5, color: 0xe4d9a6, gravity: -12, floor: 0.05,
        });
      }
    }
    if (bot.t <= 0) {
      bot.upper.rotation.x = 0;
      this._tool(bot, 'det');
      bot.carrying = 1;
      if (bot.clump) bot.clump.visible = true;
      bot.finds++;
      // Радость от находки: руки вверх и подскок. Всегда — за объявленный клад,
      // иначе через раз. Без этого выкопанное «просто появлялось в руках», и
      // соседи выглядели механизмом, а не людьми, которым тоже везёт.
      if (bot.eventTarget || bot.rnd() < 0.45) {
        bot.state = 'cheer';
        bot.cheerDur = 0.75 + bot.rnd() * 0.35;
        bot.t = bot.cheerDur;
      } else this._afterFind(bot);
    }
  }

  /** Короткое «есть!»: руки вверх, подскок, лёгкий прогиб назад */
  _cheer(bot, dt) {
    const s = Math.sin(Math.max(0, Math.min(1, 1 - bot.t / bot.cheerDur)) * Math.PI);
    bot.armR.rotation.set(-2.45, 0, -0.40 - s * 0.5);
    bot.armL.rotation.set(-2.45, 0, 0.40 + s * 0.5);
    bot.upper.rotation.x = -s * 0.15;
    bot.hop = s * 0.26;
    this._idleLegs(bot, dt);
    if (bot.t <= 0) {
      bot.hop = 0;
      bot.upper.rotation.x = 0;
      this._afterFind(bot);
    }
  }

  /** Моет находку на верстаке */
  _clean(bot, dt, particles) {
    bot.armR.rotation.set(-1.45 + Math.sin(bot.t * 12) * 0.1, 0, -0.3);
    bot.armL.rotation.set(-1.35, 0, 0.3);
    this._idleLegs(bot, dt);
    if (particles && Math.random() < 0.45) {
      const g = bot.g;
      particles.spawn({
        x: g.position.x + Math.sin(g.rotation.y) * 1.0 + (Math.random() - 0.5) * 0.4,
        y: 1.25 + Math.random() * 0.2,
        z: g.position.z + Math.cos(g.rotation.y) * 1.0 + (Math.random() - 0.5) * 0.4,
        vx: (Math.random() - 0.5) * 1.4, vy: 0.6 + Math.random(), vz: (Math.random() - 0.5) * 1.4,
        size: 0.05, life: 0.42, gravity: -5, color: 0xdff4ff, floor: 0.05,
      });
    }
    if (bot.t <= 0) {
      bot.carrying = 2;
      if (bot.clump) bot.clump.visible = false;
      const st = bot.stand;
      if (st && st.items.length < st.spots.length) this._goto(bot, st.owner, 'toStand');
      else this._goto(bot, this.world.sell, 'toSell');
    }
  }

  /** Стоит: короткая пауза с покачиванием */
  _stand(bot, dt) {
    bot.armR.rotation.x += (-0.35 - bot.armR.rotation.x) * Math.min(1, dt * 6);
    bot.armL.rotation.x += (-0.35 - bot.armL.rotation.x) * Math.min(1, dt * 6);
    this._idleLegs(bot, dt);
    if (bot.t <= 0) this._finishStand(bot);
  }

  _idleLegs(bot, dt) {
    bot.legL.rotation.x *= Math.max(0, 1 - dt * 9);
    bot.legR.rotation.x *= Math.max(0, 1 - dt * 9);
    bot.bob += dt * 2.1;
    bot.upper.position.y += (Math.sin(bot.bob) * 0.018 - bot.upper.position.y) * Math.min(1, dt * 5);
    bot.upper.rotation.z *= Math.max(0, 1 - dt * 6);
    // корпус, повёрнутый вслед игроку на ходу, за работой возвращается прямо
    bot.lookY *= Math.max(0, 1 - dt * 4);
    bot.upper.rotation.y = bot.lookY;
  }

  // ── переходы ──────────────────────────────────────────────────────────────
  _afterFind(bot) {
    const w = this.world;
    // выкопанный клад события освобождает поле для следующего
    if (bot.eventTarget) { if (w && w.tookEvent) w.tookEvent(bot); bot.eventTarget = null; }
    if (this._pop) this._pop(bot, '!', '#8dff6a');
    const bench = w && w.benches && w.benches.length
      ? w.benches[(bot.rnd() * w.benches.length) | 0] : null;
    if (bench) this._goto(bot, { x: bench.x + (bot.rnd() - 0.5) * 2, z: bench.z + 2.2 }, 'toClean');
    else this._goto(bot, this._digSpot(bot, null), 'toDig');
  }

  _finishStand(bot) {
    if (bot.state === 'place') {
      this._placeItem(bot);
      bot.carrying = 0;
      if (this._pop) this._pop(bot, '+1', '#ffd84a');
      this._pickNextGoal(bot);
      return;
    }
    if (bot.state === 'buy') {
      // Апгрейд: железо в руках меняется прямо на глазах. Подтягиваем отстающее
      // из двух — так сосед выглядит человеком, который вкладывается по кругу,
      // а не фанатом одной железки. Выше своего уровня не поднимаемся: уровень
      // считается от заработка в профиле, и обгонять его нечем.
      const cap = Math.min(DETECTORS.length - 1, Math.floor(bot.level / 9));
      if (bot.shvTier < bot.detTier && bot.shvTier < cap) bot.shvTier++;
      else if (bot.detTier < cap) bot.detTier++;
      else if (bot.shvTier < Math.min(SHOVELS.length - 1, cap)) bot.shvTier++;
      this._setGear(bot);
      this._tool(bot, 'det');
      if (this._pop) this._pop(bot, '★', '#7fe8ff');
      this._pickNextGoal(bot);
      return;
    }
    if (bot._sellNow) {
      bot._sellNow = false;
      bot.carrying = 0;
      // на витрине освобождается место: одну находку сосед «продал»
      const st = bot.stand;
      if (st && st.items.length) {
        const m = st.items.shift();
        this.group.remove(m);
        this._standChanged(bot);
      }
      if (this._pop) this._pop(bot, '¢', '#ffd84a');
      this._pickNextGoal(bot);
      return;
    }
    this._pickNextGoal(bot);
  }

  _pickNextGoal(bot, player) {
    if (bot.clump && !bot.carrying) bot.clump.visible = false;
    bot.stateT = 0;               // цель настоящая новая — отсчёт с нуля
    bot.retries = 0;
    const w = this.world;
    const r = bot.rnd();
    if (w && w.shop && r < 0.14 && bot.finds > 2) {
      bot.finds = 0;
      this._goto(bot, w.shop, 'toShop');
      return;
    }
    const ev = this._eventBid(bot);
    if (ev) {
      bot.eventTarget = ev;
      this._goto(bot, { x: ev.x, z: ev.z }, 'toDig');
      return;
    }
    bot.eventTarget = null;
    this._goto(bot, this._digSpot(bot, player), 'toDig');
  }

  /** Находка встаёт на свободную тумбу витрины */
  _placeItem(bot) {
    const st = bot.stand;
    if (!st || st.items.length >= st.spots.length) return;
    const spot = st.spots[st.items.length];
    // чем выше уровень соседа, тем ценнее то, что он выставляет
    const span = Math.min(ITEMS.length, 10 + Math.floor(bot.level * 1.1));
    const info = ITEMS[(bot.rnd() * span) | 0] || ITEMS[0];
    const scale = info.scale || 1;
    const m = this.models.make(info.id, scale);
    const bb = this.models.boundsOf(info.id);
    const size = new THREE.Vector3(); bb.getSize(size);
    const center = new THREE.Vector3(); bb.getCenter(center);
    const maxDim = Math.max(size.x, size.y, size.z) * scale || 1;
    const norm = 1.15 / maxDim;
    m.scale.setScalar(scale * norm);
    const lift = (size.y * scale * norm) / 2 - center.y * scale * norm;
    m.position.set(spot.x, spot.y + lift + 0.06, spot.z);
    m.rotation.y = bot.rnd() * 6.28;
    m.castShadow = false;
    this.group.add(m);
    st.items.push(m);
    this._standChanged(bot);
  }

  /** Сколько находок стоит у соседа — это состояние живёт в профиле */
  _standChanged(bot) {
    if (this._onStand && bot.stand) this._onStand(bot.slot, bot.stand.items.length);
  }

  setStandWatcher(fn) { this._onStand = fn; }

  /** Колбэк для всплывашек ставит Game — Bots не знает про попапы напрямую */
  setPopup(fn) {
    this._pop = fn ? (bot, text, color) => {
      if (bot.fade < 0.5) return;
      fn(text, bot.g.position.x, bot.g.position.y + 3.1, bot.g.position.z, color);
    } : null;
  }

  clear() {
    for (const bot of this.bots) {
      this.group.remove(bot.g);
      this.group.remove(bot.plate);
      disposeObject(bot.g);
      bot.plate.material.map.dispose();
      bot.plate.material.dispose();
      bot.geo.forEach((g) => g.dispose());
      bot.mat.dispose();
      if (bot.stand) {
        for (const m of bot.stand.items || []) this.group.remove(m);
        bot.stand.items = [];
      }
    }
    this.bots.length = 0;
  }

  dispose() {
    this.clear();
    this.scene.remove(this.group);
    this.baseMat.dispose();
  }
}
