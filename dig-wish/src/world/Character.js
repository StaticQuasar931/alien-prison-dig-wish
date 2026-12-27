import * as THREE from '../../lib/three.module.min.js';
import { mat } from '../render/Materials.js';
import { shade, mergeParts, vcMaterial } from '../render/Build.js';

// Классические пропорции R6 (в метрах)
export const CH = {
  torsoW: 0.78, torsoH: 0.78, torsoD: 0.40,
  headS: 0.60,
  armW: 0.27, armH: 0.78, armD: 0.30,
  legW: 0.29, legH: 0.78, legD: 0.32,
  hipY: 0.78,          // низ торса
  height: 2.16,
};

let faceTexCache = null;
function faceTex() {
  if (faceTexCache) return faceTexCache;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 128);
  g.fillStyle = '#2a1f16';
  // глаза
  g.beginPath(); g.ellipse(44, 52, 9, 12, 0, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(84, 52, 9, 12, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ffffff';
  g.beginPath(); g.ellipse(41, 48, 3, 4, 0, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.ellipse(81, 48, 3, 4, 0, 0, Math.PI * 2); g.fill();
  // УЛЫБКА. Ниже и крупнее, чем была: у бородатых между усами и подбородком
  // остаётся окно, и в прежнюю тонкую дугу на 74-й строке оно не попадало —
  // рот целиком уходил под бороду. Дуга заодно перестала быть ниточкой: при
  // ширине 5 px на 128 она читалась чёрточкой, а не улыбкой.
  g.strokeStyle = '#2a1f16';
  g.lineWidth = 6;
  g.lineCap = 'round';
  g.beginPath(); g.arc(64, 78, 21, 0.25 * Math.PI, 0.75 * Math.PI); g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.userData.shared = true;
  faceTexCache = t;
  return t;
}

/**
 * ЛОПАТА ЗА СПИНОЙ — одна посадка на всех, кто ходит с детектором: и на
 * игрока, и на соседей. Раньше числа жили в Player.js, и сосед оставался без
 * лопаты вовсе: пока он шёл с детектором, лопата просто пряталась.
 *
 * Наклоны по X и Y должны быть НУЛЕВЫМИ или уводить лопату ОТ спины. Черенок
 * длинный, и безобидные с виду 0.16 и 0.08 рад разворачивают дальний конец на
 * 24 см вперёд — штык уезжает в торс, в плечо и в голову. Поворот только
 * вокруг Z держит лопату в плоскости спины на постоянном отступе, а маленький
 * минус по X отводит верх ещё чуть назад.
 */
export const BACK_SLOT = {
  // куда крепится сам держатель (в системе координат корня персонажа)
  y: CH.hipY + CH.torsoH * 0.55,
  z: -CH.torsoD / 2 - 0.10,
  // как в нём лежит лопата: рукоять у правого бедра, штык над левым плечом
  pos: [0.48, -0.70, -0.07],
  rot: [-0.06, 0, -2.33],
  scale: 0.76,
};

/** Посадка лопаты в кулаке — общая для замаха игрока и соседа */
export const HAND_TOOL = { pos: [0.10, -0.14, 0.18], rot: [0, 0, 0], scale: 1 };

/** Повесить инструмент в держатель по одному из описаний выше */
export function fitTool(obj, slot) {
  obj.position.set(...slot.pos);
  obj.rotation.set(...slot.rot);
  obj.scale.setScalar(slot.scale);
}

const _box = new THREE.BoxGeometry(1, 1, 1);

function part(w, h, d, material) {
  const m = new THREE.Mesh(_box, material);
  m.scale.set(w, h, d);
  m.castShadow = true;
  return m;
}

/**
 * @param {object} p палитра {skin, shirt, pants, shoes, hair, hat, hatStyle}
 */
export function buildCharacter(p) {
  const g = new THREE.Group();
  const skin = mat(p.skin ?? 0xf5d3a0);
  const shirt = mat(p.shirt ?? 0x2a3a52);
  const pants = mat(p.pants ?? 0x2a2f3a);
  const shoes = mat(p.shoes ?? 0xc4522a);

  // торс
  const torso = part(CH.torsoW, CH.torsoH, CH.torsoD, shirt);
  torso.position.y = CH.hipY + CH.torsoH / 2;
  g.add(torso);

  // голова + лицо
  const headG = new THREE.Group();
  headG.position.y = CH.hipY + CH.torsoH + CH.headS / 2;
  const head = part(CH.headS, CH.headS, CH.headS, skin);
  headG.add(head);
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(CH.headS * 0.92, CH.headS * 0.92),
    new THREE.MeshBasicMaterial({ map: faceTex(), transparent: true, depthWrite: false })
  );
  face.position.z = CH.headS / 2 + 0.003;
  headG.add(face);
  g.add(headG);

  // волосы / шапка
  if (p.hair !== undefined) {
    const hair = part(CH.headS * 1.06, CH.headS * 0.34, CH.headS * 1.06, mat(p.hair));
    hair.position.set(0, CH.headS * 0.4, -CH.headS * 0.04);
    headG.add(hair);
    const back = part(CH.headS * 1.02, CH.headS * 0.62, CH.headS * 0.24, mat(p.hair));
    back.position.set(0, CH.headS * 0.02, -CH.headS * 0.44);
    headG.add(back);
  }
  if (p.hat !== undefined) {
    const hm = mat(p.hat);
    if (p.hatStyle === 'cap') {
      const crown = part(CH.headS * 1.1, CH.headS * 0.44, CH.headS * 1.1, hm);
      crown.position.y = CH.headS * 0.5;
      headG.add(crown);
      const brim = part(CH.headS * 1.05, CH.headS * 0.1, CH.headS * 0.6, hm);
      brim.position.set(0, CH.headS * 0.33, CH.headS * 0.72);
      headG.add(brim);
    } else if (p.hatStyle === 'straw') {
      const crown = part(CH.headS * 0.95, CH.headS * 0.42, CH.headS * 0.95, hm);
      crown.position.y = CH.headS * 0.5;
      headG.add(crown);
      const brim = part(CH.headS * 1.9, CH.headS * 0.08, CH.headS * 1.9, hm);
      brim.position.y = CH.headS * 0.32;
      headG.add(brim);
    } else if (p.hatStyle === 'tricorn') {
      // треуголка: тулья и три поля, задранных по углам — силуэт капитана
      const crown = part(CH.headS * 1.0, CH.headS * 0.46, CH.headS * 1.0, hm);
      crown.position.y = CH.headS * 0.52;
      headG.add(crown);
      for (const [ry, dz] of [[0, 0.86], [2.1, -0.5], [-2.1, -0.5]]) {
        const wing = part(CH.headS * 1.5, CH.headS * 0.11, CH.headS * 0.72, hm);
        wing.position.set(Math.sin(ry) * CH.headS * 0.5, CH.headS * 0.42, dz * CH.headS * 0.62);
        wing.rotation.set(0.24, ry, 0);
        headG.add(wing);
      }
      if (p.trim !== undefined) {
        const band = part(CH.headS * 1.04, CH.headS * 0.1, CH.headS * 1.04, mat(p.trim));
        band.position.y = CH.headS * 0.34;
        headG.add(band);
        // золотая кокарда спереди — на неё падает взгляд первой
        const cockade = part(CH.headS * 0.22, CH.headS * 0.22, CH.headS * 0.06, mat(p.trim));
        cockade.position.set(0, CH.headS * 0.48, CH.headS * 0.5);
        cockade.rotation.z = Math.PI / 4;
        headG.add(cockade);
      }
      if (p.feather !== undefined) {
        const f = part(CH.headS * 0.12, CH.headS * 0.62, CH.headS * 0.1, mat(p.feather));
        f.position.set(-CH.headS * 0.42, CH.headS * 0.78, -CH.headS * 0.1);
        f.rotation.z = 0.42;
        headG.add(f);
        const tip = part(CH.headS * 0.1, CH.headS * 0.2, CH.headS * 0.09, mat(p.feather));
        tip.position.set(-CH.headS * 0.66, CH.headS * 1.06, -CH.headS * 0.1);
        tip.rotation.z = 0.8;
        headG.add(tip);
      }
    } else { // beanie
      const crown = part(CH.headS * 1.12, CH.headS * 0.5, CH.headS * 1.12, hm);
      crown.position.y = CH.headS * 0.46;
      headG.add(crown);
      const rim = part(CH.headS * 1.18, CH.headS * 0.16, CH.headS * 1.18, hm);
      rim.position.y = CH.headS * 0.24;
      headG.add(rim);
    }
  }
  /**
   * БОРОДА.
   *
   * Раньше это была ОДНА плоская коробка во всю нижнюю половину лица. Она
   * выступала перед плоскостью с нарисованным лицом и съедала улыбку целиком:
   * от рта оставалась широкая светлая полоса поперёк подбородка — её и читали
   * вместо лица.
   *
   * Теперь борода собрана РАМКОЙ: скулы по бокам, подбородок снизу, усы
   * сверху, — а между усами и подбородком остаётся окно ровно по дуге улыбки
   * из faceTex(). Рот снова видно. Заодно борода получила силуэт: сужается
   * двумя ступенями и свисает на грудь, а не лежит наклейкой на кубе.
   *
   * Все зазоры тут — сантиметры: окно всего 6 см при голове в 60. Двигать усы
   * вниз или подбородок вверх нельзя, рот сразу подрежется краем.
   */
  if (p.beard !== undefined) {
    const S = CH.headS;
    const bm = mat(p.beard);
    const bd = mat(shade(p.beard, 0.9));
    // скулы: внутренние края разведены ШИРЕ улыбки, иначе они подрежут её углы
    for (const sx of [-1, 1]) {
      const cheek = part(S * 0.325, S * 0.433, S * 0.20, bm);
      cheek.position.set(sx * S * 0.353, -S * 0.20, S * 0.483);
      headG.add(cheek);
    }
    // подбородок — нижняя кромка окна
    const chin = part(S * 1.0, S * 0.218, S * 0.233, bm);
    chin.position.set(0, -S * 0.394, S * 0.475);
    headG.add(chin);
    // клин: борода уходит ниже головы и сужается на два шага
    const tuft = part(S * 0.533, S * 0.317, S * 0.367, bd);
    tuft.position.set(0, -S * 0.60, S * 0.417);
    headG.add(tuft);
    const tip = part(S * 0.283, S * 0.233, S * 0.283, bd);
    tip.position.set(0, -S * 0.833, S * 0.358);
    headG.add(tip);
    // усы — верхняя кромка окна, с загнутыми вверх кончиками
    const mus = part(S * 0.72, S * 0.094, S * 0.142, bm);
    mus.position.set(0, -S * 0.127, S * 0.537);
    headG.add(mus);
    for (const sx of [-1, 1]) {
      const curl = part(S * 0.15, S * 0.13, S * 0.13, bm);
      // ниже середины усов: при ротации кончик задирается вверх и на прежней
      // высоте упирался у капитана в нижний угол глазной повязки
      curl.position.set(sx * S * 0.40, -S * 0.17, S * 0.52);
      curl.rotation.z = -sx * 0.55;
      headG.add(curl);
    }
  }
  if (p.patch !== undefined) {
    // Повязка чуть крупнее глаза со всех сторон: при прежних 0.30×0.22 глаз
    // вылезал из-под неё сверху и с краю на пару миллиметров — это прикрывал
    // ремешок, который сам при этом лез на второй, здоровый глаз.
    const patch = part(CH.headS * 0.34, CH.headS * 0.26, CH.headS * 0.08, mat(p.patch));
    patch.position.set(-CH.headS * 0.24, CH.headS * 0.06, CH.headS * 0.5);
    headG.add(patch);
    // Ремешок идёт НАИСКОСЬ и выше: горизонтальная лента на 0.14 проходила
    // ровно по верхней трети здорового глаза, и капитан выглядел не с
    // повязкой, а с полуприкрытым глазом.
    const strap = part(CH.headS * 1.06, CH.headS * 0.06, CH.headS * 1.06, mat(p.patch));
    strap.position.y = CH.headS * 0.21;
    strap.rotation.z = 0.30;
    headG.add(strap);
  }

  /**
   * КАМЗОЛ. Отдельные накладки поверх торса: распахнутые полы с золотой
   * оторочкой, белая манишка, два ряда пуговиц и пояс с пряжкой. Всё коробками
   * и в плоских цветах — силуэт остаётся кубическим, но фигура перестаёт быть
   * «прямоугольником одного цвета» и читается издалека как капитан.
   */
  if (p.coat !== undefined) {
    const coat = mat(p.coat);
    const trimC = mat(p.trim ?? 0xffd84a);
    const cy = CH.hipY + CH.torsoH / 2;
    const fz = CH.torsoD / 2;
    // манишка под камзолом
    const chest = part(CH.torsoW * 0.42, CH.torsoH * 0.96, 0.03, mat(p.chest ?? 0xf4f1e6));
    chest.position.set(0, cy, fz + 0.012);
    g.add(chest);
    // полы камзола по бокам от манишки + золотая кромка на каждой
    for (const sx of [-1, 1]) {
      const flap = part(CH.torsoW * 0.34, CH.torsoH * 0.99, 0.05, coat);
      flap.position.set(sx * CH.torsoW * 0.31, cy, fz + 0.03);
      g.add(flap);
      const edge = part(CH.torsoW * 0.07, CH.torsoH * 0.99, 0.03, trimC);
      edge.position.set(sx * CH.torsoW * 0.15, cy, fz + 0.05);
      g.add(edge);
    }
    // воротник-стойка
    for (const sx of [-1, 1]) {
      const col = part(CH.torsoW * 0.3, CH.torsoH * 0.2, 0.07, coat);
      col.position.set(sx * CH.torsoW * 0.3, cy + CH.torsoH * 0.42, fz + 0.02);
      col.rotation.z = sx * 0.42;
      g.add(col);
    }
    // два ряда пуговиц
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const btn = part(0.07, 0.07, 0.03, trimC);
        btn.position.set(sx * CH.torsoW * 0.28, cy + CH.torsoH * (0.24 - i * 0.24), fz + 0.07);
        g.add(btn);
      }
    }
    // пояс с пряжкой
    const belt = part(CH.torsoW * 1.03, CH.torsoH * 0.16, CH.torsoD * 1.05, mat(p.belt ?? 0x2a1f16));
    belt.position.set(0, CH.hipY + CH.torsoH * 0.1, 0);
    g.add(belt);
    const buckle = part(0.17, 0.14, 0.05, trimC);
    buckle.position.set(0, CH.hipY + CH.torsoH * 0.1, fz + 0.03);
    g.add(buckle);
  }

  // руки — точка вращения у плеча
  const shoulderY = CH.hipY + CH.torsoH - 0.06;
  const armL = new THREE.Group();
  armL.position.set(-(CH.torsoW / 2 + CH.armW / 2), shoulderY, 0);
  const armLm = part(CH.armW, CH.armH, CH.armD, shirt);
  armLm.position.y = -CH.armH / 2;
  armL.add(armLm);
  const handL = part(CH.armW * 1.02, CH.armH * 0.26, CH.armD * 1.02, skin);
  handL.position.y = -CH.armH * 0.87;
  armL.add(handL);
  g.add(armL);

  const armR = new THREE.Group();
  armR.position.set(CH.torsoW / 2 + CH.armW / 2, shoulderY, 0);
  const armRm = part(CH.armW, CH.armH, CH.armD, shirt);
  armRm.position.y = -CH.armH / 2;
  armR.add(armRm);
  const handR = part(CH.armW * 1.02, CH.armH * 0.26, CH.armD * 1.02, skin);
  handR.position.y = -CH.armH * 0.87;
  armR.add(handR);
  g.add(armR);

  // Погоны и обшлага. Висят на самих руках, поэтому едут вместе с замахом, а не
  // остаются в воздухе, как было бы у деталей, привешенных к корню.
  if (p.coat !== undefined) {
    const trimC = mat(p.trim ?? 0xffd84a);
    const cuffC = mat(p.cuff ?? p.coat);
    for (const [arm, sx] of [[armL, -1], [armR, 1]]) {
      const ep = part(CH.armW * 1.3, CH.armH * 0.12, CH.armD * 1.3, trimC);
      ep.position.y = -CH.armH * 0.04;
      arm.add(ep);
      const cuff = part(CH.armW * 1.12, CH.armH * 0.2, CH.armD * 1.12, cuffC);
      cuff.position.y = -CH.armH * 0.7;
      arm.add(cuff);
      const fringe = part(CH.armW * 0.34, CH.armH * 0.16, CH.armD * 0.34, trimC);
      fringe.position.set(sx * CH.armW * 0.5, -CH.armH * 0.14, 0);
      arm.add(fringe);
    }
  }

  // ноги
  const legL = new THREE.Group();
  legL.position.set(-CH.legW / 2 - 0.01, CH.hipY, 0);
  const legLm = part(CH.legW, CH.legH, CH.legD, pants);
  legLm.position.y = -CH.legH / 2;
  legL.add(legLm);
  const shoeL = part(CH.legW * 1.08, CH.legH * 0.17, CH.legD * 1.25, shoes);
  shoeL.position.set(0, -CH.legH * 0.94, CH.legD * 0.1);
  legL.add(shoeL);
  g.add(legL);

  const legR = new THREE.Group();
  legR.position.set(CH.legW / 2 + 0.01, CH.hipY, 0);
  const legRm = part(CH.legW, CH.legH, CH.legD, pants);
  legRm.position.y = -CH.legH / 2;
  legR.add(legRm);
  const shoeR = part(CH.legW * 1.08, CH.legH * 0.17, CH.legD * 1.25, shoes);
  shoeR.position.set(0, -CH.legH * 0.94, CH.legD * 0.1);
  legR.add(shoeR);
  g.add(legR);

  // Ботфорты: высокое голенище с отворотом. Без них капитан в парадном камзоле
  // стоял на тонких голых ногах — силуэт разваливался ровно посередине.
  if (p.boot !== undefined) {
    const bootC = mat(p.boot);
    const cuffC = mat(p.bootCuff ?? p.trim ?? 0xffd84a);
    for (const leg of [legL, legR]) {
      const shaft = part(CH.legW * 1.1, CH.legH * 0.52, CH.legD * 1.1, bootC);
      shaft.position.y = -CH.legH * 0.66;
      leg.add(shaft);
      const cuff = part(CH.legW * 1.28, CH.legH * 0.13, CH.legD * 1.28, cuffC);
      cuff.position.y = -CH.legH * 0.42;
      leg.add(cuff);
    }
  }

  // Крепление за спиной. ВАЖНО: не потомок torso — тот меш отмасштабирован
  // до (0.78, 0.78, 0.40), и всё привешенное к нему сплющивалось по глубине.
  const back = new THREE.Group();
  back.position.set(0, BACK_SLOT.y, BACK_SLOT.z);
  g.add(back);

  g.userData = { torso, headG, armL, armR, legL, legR, phase: 0, handR, handL, back };
  return g;
}

/**
 * СЛИТЬ НЕПОДВИЖНОГО ПЕРСОНАЖА В ОДИН МЕШ.
 *
 * buildCharacter() собирает фигуру из отдельных коробок — иначе её не
 * анимировать. Но продавцы на пляже не анимируются вовсе: они стоят за
 * прилавками и ничем не шевелят. При этом капитан — это 56 мешей, коллекционер
 * 48, и на семь продавцов хаба выходило 181 вызов отрисовки. Столько же ещё
 * раз в проходе теней: каждая коробка отрисовывается дважды за кадр.
 *
 * Здесь та же фигура запекается в ОДНУ геометрию с вершинными цветами — ровно
 * так же, как это давно сделано у соседей и туристов. Отдельным мешем остаётся
 * только лицо: у него своя текстура, в вершинные цвета его не убрать.
 *
 * Сливать так можно только то, что не двигается. Игрок и соседи сюда не
 * попадают — у них суставы.
 */
export function freezeCharacter(g) {
  g.position.set(0, 0, 0);
  g.rotation.set(0, 0, 0);
  g.scale.set(1, 1, 1);
  g.updateMatrixWorld(true);

  const solid = [];
  let face = null;
  g.traverse((o) => {
    if (!o.isMesh) return;
    // лицо узнаём по текстуре: вершинными цветами её не заменить
    if (o.material && o.material.map) { face = o; return; }
    solid.push({ geo: o.geometry, m: o.matrixWorld.clone(), color: o.material.color.getHex() });
  });

  const out = new THREE.Group();
  const body = new THREE.Mesh(mergeParts(solid), vcMaterial());
  // ровно то же, что было у отдельных коробок: тень отбрасывают, но не ловят
  body.castShadow = true;
  out.add(body);
  if (face) {
    face.matrixWorld.decompose(face.position, face.quaternion, face.scale);
    face.rotation.setFromQuaternion(face.quaternion);
    out.add(face);
  }
  out.userData = { body, face };
  return out;
}

/** Анимация ходьбы/покоя. speed01 — 0..1 */
export function animateCharacter(g, dt, speed01, opts = {}) {
  const u = g.userData;
  // Частота и размах шага подобраны под BASE_SPEED игрока: speed01 нормирован
  // по ней, поэтому при разгоне персонажа коэффициенты обязаны подрасти в той
  // же пропорции — иначе ноги перебирают в прежнем темпе, а земля уезжает
  // быстрее, и походка превращается в скольжение по песку.
  u.phase += dt * (2.2 + speed01 * 13.2);
  const amp = 0.12 + speed01 * 0.86;
  const s = Math.sin(u.phase);
  const c = Math.cos(u.phase);

  if (!opts.armOverride) {
    u.armL.rotation.x = s * amp;
    u.armR.rotation.x = -s * amp;
    u.armL.rotation.z = 0.04;
    u.armR.rotation.z = -0.04;
  }
  u.legL.rotation.x = -s * amp * 0.92;
  u.legR.rotation.x = s * amp * 0.92;

  // лёгкое покачивание корпуса
  u.torso.position.y = CH.hipY + CH.torsoH / 2 + Math.abs(c) * 0.02 * speed01;
  u.headG.position.y = CH.hipY + CH.torsoH + CH.headS / 2 + Math.abs(c) * 0.02 * speed01;
  u.torso.rotation.z = -s * 0.02 * speed01;
}

export const PALETTES = {
  player: { skin: 0xf5d3a0, shirt: 0x1f2430, pants: 0x2c3a52, shoes: 0xd4562a, hair: 0x6b2f1f, hat: 0xe33b2e, hatStyle: 'beanie' },
  vendorGear: { skin: 0xf3cf9c, shirt: 0xf4f2ee, pants: 0x2b3340, shoes: 0x3a3f48, hat: 0x2b3340, hatStyle: 'cap', hair: 0x3a2a1c },
  vendorSell: { skin: 0xe8bd8a, shirt: 0xf6f4ef, pants: 0x33455c, shoes: 0x4a3325, hat: 0x2f2a26, hatStyle: 'cap' },
  vendorSpray: { skin: 0xf7d9ae, shirt: 0x3fd0e0, pants: 0xf0f2f4, shoes: 0xe8483c, hair: 0xffd84a },
  // КОЛЛЕКЦИОНЕР. Каталог находок теперь не кнопка в углу, а человек в торговом
  // ряду, и по нему сразу должно быть понятно, чем он занят: полевой археолог —
  // соломенная шляпа, оливковый жилет с латунными пуговицами, льняная манишка,
  // высокие ботинки и седая борода. Ни один другой продавец на пляже не носит
  // ни жилета, ни бороды, так что спутать его не с кем.
  vendorCollector: {
    skin: 0xe8bd8a, shirt: 0xd8cfae, pants: 0x6b5a3c, shoes: 0x4a3325,
    hair: 0xd8d2c4, beard: 0xe2ded2, hat: 0xe8d090, hatStyle: 'straw',
    coat: 0x4c6338, chest: 0xf7f2e2, trim: 0xe8bf62, cuff: 0x3d5230,
    belt: 0x4a3222, boot: 0x4a3222, bootCuff: 0x6b4a2c,
  },
  // СМОТРИТЕЛЬ ЗАДАНИЙ у участков. Красная рубаха и жёлтая кепка — самое яркое
  // пятно на северном берегу: его видно от лестницы своего участка, а именно
  // оттуда игрок к нему и приходит.
  vendorQuests: {
    skin: 0xf3cf9c, shirt: 0xe8483c, pants: 0x2f3a4a, shoes: 0x3a2a1c,
    hat: 0xffd84a, hatStyle: 'cap', beard: 0x3a2a1c,
  },
  // КАПИТАН У КОРАБЛЯ.
  // Он стоит на дальнем конце пляжа, и подойти к нему — отдельное решение,
  // поэтому фигура обязана окупать дорогу: синий парадный камзол с золотой
  // оторочкой и погонами, белая манишка, красный кушак, ботфорты с отворотами,
  // треуголка с золотой лентой, седая борода и повязка на глазу. Тёмный
  // силуэт прежнего «человека в чёрном» на фоне тёмного борта просто пропадал.
  captain: {
    skin: 0xe8bd8a, shirt: 0x1f3f6b, pants: 0x2a2f3f, shoes: 0x2a1c12,
    hair: 0xe4e0d8, hat: 0x17305a, hatStyle: 'tricorn', trim: 0xffd84a,
    beard: 0xeeebe2, patch: 0x11111a, feather: 0xe8483c,
    coat: 0x1f3f6b, chest: 0xf7f3e6, cuff: 0x2a5490,
    belt: 0xc0392b, boot: 0x40281a, bootCuff: 0x6b4a2c,
  },
};

// ── Гости пляжа ─────────────────────────────────────────────────────────────
//
// Печать гавайки хранится отдельно от «скина»: один и тот же рисунок носят
// разные гости, а вариаций причёсок, шляп и мелочей хватает, чтобы толпа не
// выглядела клонами.

export const SHIRT_STYLES = [
  { id: 'aloha',  base: 0x2f6fb0, flower: 0xff4d6d, leaf: 0x7fd6a8, dark: 0x18406b, core: 0xffe08a, kind: 'leaves', seed: 3 },
  { id: 'lagoon', base: 0x2fd0e0, flower: 0xff5fae, leaf: 0x4fe08a, dark: 0x0d7f8c, core: 0xfff2a0, kind: 'leaves', seed: 11 },
  { id: 'linen',  base: 0xf6f1e6, flower: 0xe8483c, leaf: 0x4fa96a, dark: 0xbfae90, core: 0xffd84a, kind: 'waves',  seed: 5 },
  { id: 'sunset', base: 0xf58a3a, flower: 0xfff0c0, leaf: 0xe0552f, dark: 0x9c4018, core: 0xffb03a, kind: 'stripe', seed: 17 },
  { id: 'palm',   base: 0x2f8f5a, flower: 0xfff0b0, leaf: 0x1e6b40, dark: 0x11492a, core: 0xffb03a, kind: 'leaves', seed: 23 },
  { id: 'orchid', base: 0x7a5fd0, flower: 0xffd0f0, leaf: 0x9fd8ff, dark: 0x452f88, core: 0xfff0a0, kind: 'waves',  seed: 29 },
  { id: 'mango',  base: 0xf5d84a, flower: 0xff6f5f, leaf: 0x3fa96a, dark: 0xb08f10, core: 0xfff6d0, kind: 'stripe', seed: 37 },
  { id: 'night',  base: 0x2a3f6a, flower: 0xff9f5f, leaf: 0x5fd0c0, dark: 0x131f40, core: 0xffe08a, kind: 'leaves', seed: 41 },
];

const SKIN = [0xf7dcb4, 0xf0c99a, 0xe0ab78, 0xc98a58, 0xa8703f, 0x7d5030, 0xffe2c6];

export const TOURIST_LOOKS = [
  { skin: SKIN[0], hair: 0xffd84a, hairStyle: 'spike', hat: 0, shirt: 0,
    shorts: 0xd8c9a0, shoes: 0xf4f4f0, face: 0, acc: 0, shades: 1 },
  { skin: SKIN[3], hair: 0x2a1f16, hairStyle: 'bob', hat: 'straw', hatColor: 0xf0dda4, hatBand: 0xe8483c,
    shirt: 1, shorts: 0xf2efe6, shoes: 0xff8fae, face: 1, acc: 'ring', accColor: 0xff8fae },
  { skin: SKIN[1], hair: 0x8a4a22, hairStyle: 'short', hat: 'cap', hatColor: 0x3fa9f5,
    shirt: 3, shorts: 0x3a4658, shoes: 0x2a2f3a, face: 2, acc: 'camera' },
  { skin: SKIN[5], hair: 0x1a1410, hairStyle: 'curly', hat: 0, shirt: 4,
    shorts: 0xf0ede6, shoes: 0xd4562a, face: 3, acc: 'icecream', accColor: 0xffd8e8 },
  { skin: SKIN[2], hair: 0xc9a227, hairStyle: 'bun', hat: 'visor', hatColor: 0xff8fae,
    shirt: 5, shorts: 0x6a7f9a, shoes: 0xf4f4f0, face: 1, acc: 'bag', accColor: 0xf0a83a },
  { skin: SKIN[4], hair: 0x2a1f16, hairStyle: 'short', hat: 'bucket', hatColor: 0x4fc95f,
    shirt: 7, shorts: 0xd8c9a0, shoes: 0x3a444e, face: 5, acc: 0 },
  { skin: SKIN[6], hair: 0xe8dcc0, hairStyle: 'bald', hat: 'straw', hatColor: 0xe8d090, hatBand: 0x2f6fb0,
    shirt: 2, shorts: 0xb8c2cc, shoes: 0x8a5f34, face: 5, acc: 0, size: 1.03 },
  { skin: SKIN[0], hair: 0xff8fae, hairStyle: 'bob', hat: 0, shirt: 6,
    shorts: 0xffffff, shoes: 0x3fa9f5, face: 3, acc: 'ring', accColor: 0x2fd0e0, size: 0.97 },
  { skin: SKIN[2], hair: 0x6b2f1f, hairStyle: 'spike', hat: 0, shirt: 3,
    shorts: 0x2c3a52, shoes: 0xe8483c, face: 4, acc: 0, shades: 1, size: 0.84 },
  { skin: SKIN[3], hair: 0x1a1410, hairStyle: 'bun', hat: 0, shirt: 1,
    shorts: 0xe8483c, shoes: 0xf4f4f0, face: 0, acc: 'icecream', accColor: 0xa8e0ff, size: 0.82 },
  { skin: SKIN[1], hair: 0x4a3a2a, hairStyle: 'curly', hat: 'cap', hatColor: 0xffd84a,
    shirt: 6, shorts: 0x3a4658, shoes: 0x2a2f3a, face: 2, acc: 'bag', accColor: 0x3fa9f5 },
  { skin: SKIN[4], hair: 0x2a1f16, hairStyle: 'bob', hat: 'straw', hatColor: 0xf0dda4, hatBand: 0x4fc95f,
    shirt: 5, shorts: 0xf2efe6, shoes: 0xff8fae, face: 1, acc: 'camera', size: 0.99 },
];
