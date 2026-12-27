import * as THREE from '../../lib/three.module.min.js';
import {
  buildCharacter, animateCharacter, fitTool, PALETTES, CH, BACK_SLOT, HAND_TOOL,
} from '../world/Character.js';
import { buildDetector, buildShovel, buildClump } from '../world/Tools.js';
import { disposeObject } from '../render/Build.js';
import { DETECTORS, SHOVELS } from '../data/gear.js';

// Базовая скорость ходьбы, м/с. Была 8.2 — почти как у ботов-соседей (6.4…8.0),
// и остров 236×188 м пересекался за полминуты: дорога от участка к торговому
// ряду и обратно занимала больше времени, чем сама раскопка. Игрок должен быть
// ощутимо быстрее любого NPC на пляже, иначе перемещение читается как простой.
const BASE_SPEED = 12.0;
// Отступ от кромки воды: на столько метров игрок не доходит до линии прибоя.
const SHORE_MARGIN = 4;
// «толщина» персонажа при столкновениях — чтобы не втыкался лицом в доски
const BODY_R = 0.45;

// ── Доводка камеры за движением (только сенсор: телефоны и планшеты) ────────
// На пальце нет второй руки под обзор: чтобы посмотреть вперёд, игрок должен
// бросить джойстик и крутить экран. Поэтому камера сама уползает за спину —
// как в Roblox: не рывком в момент нажатия, а медленным доворотом на ходу.
// FOLLOW_DELAY — сколько надо непрерывно идти, прежде чем камера тронется:
//   подшагивания у ямы и подгонка позиции не должны раскачивать кадр.
// FOLLOW_DEAD — мёртвая зона по углу (~6°): у самого нуля доводки нет, иначе
//   камера вечно «дожимала» бы полградуса и мелко дрожала на ходу.
// FOLLOW_K — доля углового промаха, съедаемая за секунду (мягкое сближение),
// FOLLOW_MAX — потолок угловой скорости: разворот на 180° (игрок пошёл прямо
//   на камеру) занимает около трёх секунд, а не мгновение.
// FOLLOW_HOLD — пауза после ручного поворота пальцем: ракурс, выбранный
//   игроком вручную, нельзя отбирать в ту же секунду.
const FOLLOW_DELAY = 0.28;
const FOLLOW_DEAD = 0.10;
const FOLLOW_K = 2.0;
const FOLLOW_MAX = 1.0;
const FOLLOW_HOLD = 1.2;

export class Player {
  constructor(scene) {
    this.scene = scene;
    this.pos = new THREE.Vector3(0, 0, -40);
    this.facing = 0;
    this.speed01 = 0;
    this.mode = 'walk';     // walk | dig | carry

    this.group = buildCharacter(PALETTES.player);
    this.group.castShadow = true;
    scene.add(this.group);

    // держатели инструментов
    this.rightHand = new THREE.Group();
    this.group.userData.armR.add(this.rightHand);
    this.rightHand.position.set(0, -CH.armH * 0.92, 0.02);

    this.leftHand = new THREE.Group();
    this.group.userData.armL.add(this.leftHand);
    this.leftHand.position.set(0, -CH.armH * 0.92, 0.02);

    this.backSlot = this.group.userData.back;

    this.detector = null;
    this.shovel = null;
    this.clump = null;
    this.digSwing = 0;
    this.detBob = 0;

    // камера
    this.camYaw = 0;
    this.camPitch = 0.42;
    this.camDist = 11;
    this.camTargetDist = 11;
    this.shake = 0;
    // доводка камеры за движением; включается из Game.setTouch()
    this.camFollow = false;
    this.camHold = 0;      // остаток паузы после ручного поворота
    this.camTurnDir = 0;   // сторона начатого разворота (для хода «на камеру»)
    this.moveT = 0;        // сколько секунд игрок идёт без остановки
    this.moveFresh = false; // update() был в этом кадре (на паузе его нет)
  }

  setGear(detIdx, shvIdx) {
    if (this.detector) { this.rightHand.remove(this.detector); disposeObject(this.detector); }
    if (this.shovel) { this.shovel.parent?.remove(this.shovel); disposeObject(this.shovel); }
    this.detector = buildDetector(DETECTORS[detIdx]);
    this.detector.position.set(0, -0.02, 0.12);
    this.detector.scale.setScalar(1.05);
    this.rightHand.add(this.detector);

    this.shovel = buildShovel(SHOVELS[shvIdx]);
    this.backSlot.add(this.shovel);
    fitTool(this.shovel, BACK_SLOT);
  }

  setMode(m) {
    if (this.mode === m) return;
    this.mode = m;
    if (m === 'dig') {
      this.detector.visible = false;
      this.backSlot.remove(this.shovel);
      this.rightHand.add(this.shovel);
      // Чуть наружу и ниже в кулаке: на нижней точке замаха рукоять задевала
      // торс сбоку — у «D»-хвата на 3 см. Отвод по X выносит её за габарит
      // корпуса, а сдвиг вниз убирает перекладину от подмышки.
      fitTool(this.shovel, HAND_TOOL);
    } else {
      this.detector.visible = m === 'walk';
      if (this.shovel.parent !== this.backSlot) {
        this.rightHand.remove(this.shovel);
        this.backSlot.add(this.shovel);
        fitTool(this.shovel, BACK_SLOT);
      }
    }
    if (m !== 'carry' && this.clump) {
      this.group.remove(this.clump);
      disposeObject(this.clump);
      this.clump = null;
    }
  }

  showClump(show, seed = 1) {
    if (show && !this.clump) {
      this.clump = buildClump(seed);
      this.clump.scale.setScalar(1.15);
      this.group.add(this.clump);
    } else if (!show && this.clump) {
      this.group.remove(this.clump);
      disposeObject(this.clump);
      this.clump = null;
    }
  }

  /** Движение. dirX/dirY — ввод в экранных осях. */
  update(dt, dir, speedMul, blocked, island, platforms) {
    const len = Math.hypot(dir.x, dir.y);
    let vx = 0, vz = 0;
    if (len > 0.06 && this.mode !== 'dig') {
      const cy = Math.cos(this.camYaw), sy = Math.sin(this.camYaw);
      // экранные оси -> мировые
      const fx = -sy, fz = -cy;       // «вперёд» камеры
      const rx = cy, rz = -sy;        // «вправо»
      vx = fx * -dir.y + rx * dir.x;
      vz = fz * -dir.y + rz * dir.x;
      const l = Math.hypot(vx, vz) || 1;
      vx /= l; vz /= l;
      const sp = BASE_SPEED * speedMul * Math.min(1, len);
      vx *= sp; vz *= sp;
      this.facing = Math.atan2(vx, vz);
    }
    const target = Math.min(1, Math.hypot(vx, vz) / BASE_SPEED);
    this.speed01 += (target - this.speed01) * Math.min(1, dt * 12);
    // Стаж непрерывного хода — по нему решает доводка камеры. Считаем именно
    // здесь: на паузе update() не зовут вовсе, и флаг moveFresh не даст камере
    // доворачиваться под открытым меню с «замороженной» скоростью.
    this.moveT = (len > 0.06 && this.mode !== 'dig') ? this.moveT + dt : 0;
    this.moveFresh = true;

    const nx = this.pos.x + vx * dt;
    const nz = this.pos.z + vz * dt;
    const p = new THREE.Vector3(nx, 0, nz);

    // Препятствия. Прилавки и стойки — прямоугольные: круг радиусом в
    // половину длинного прилавка выпирал на метры перед ним и читался как
    // невидимая стена посреди прохода.
    for (const b of blocked) {
      if (b.w !== undefined) {
        const hw = b.w / 2 + BODY_R, hd = b.d / 2 + BODY_R;
        const dx = p.x - b.x, dz = p.z - b.z;
        if (Math.abs(dx) >= hw || Math.abs(dz) >= hd) continue;
        // выталкиваем по ближайшей грани
        if (hw - Math.abs(dx) < hd - Math.abs(dz)) p.x = b.x + (dx < 0 ? -hw : hw);
        else p.z = b.z + (dz < 0 ? -hd : hd);
      } else {
        const dx = p.x - b.x, dz = p.z - b.z;
        const d2 = dx * dx + dz * dz;
        const r = b.r + BODY_R;
        if (d2 < r * r && d2 > 0.0001) {
          const d = Math.sqrt(d2);
          p.x = b.x + (dx / d) * r;
          p.z = b.z + (dz / d) * r;
        }
      }
    }
    // настилы над водой
    const plats = platforms || EMPTY;
    const nowPlat = platformAt(plats, p.x, p.z);
    if (!nowPlat) {
      const wasPlat = platformAt(plats, this.pos.x, this.pos.z);
      // Сойти с настила можно ТОЛЬКО на сушу — со стороны берега, где под
      // ногами пляж. Прежний зажим по прямоугольнику держал игрока со всех
      // четырёх сторон разом, включая лестницу к берегу: зайдя на участок
      // один раз, уйти с него было нельзя вообще.
      const toLand = !island || island.contains(p.x, p.z, SHORE_MARGIN);
      if (wasPlat && !toLand) {
        p.x = Math.max(wasPlat.x0, Math.min(wasPlat.x1, p.x));
        p.z = Math.max(wasPlat.z0, Math.min(wasPlat.z1, p.z));
      } else if (island) {
        island.clampInside(p, SHORE_MARGIN);
      }
    }
    this.pos.x = p.x;
    this.pos.z = p.z;
    const standing = nowPlat || platformAt(plats, this.pos.x, this.pos.z);
    const targetY = standing ? platformY(standing, this.pos.z) : 0;
    this.pos.y += (targetY - this.pos.y) * Math.min(1, dt * 11);
    if (Math.abs(targetY - this.pos.y) < 0.01) this.pos.y = targetY;

    // поворот тела
    let da = this.facing - this.group.rotation.y;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    this.group.rotation.y += da * Math.min(1, dt * 14);
    this.group.position.copy(this.pos);

    // руки во ВСЕХ режимах ставятся явно ниже — встроенная анимация рук
    // персонажа игроку не нужна (выражение «mode !== walk» здесь лгало:
    // из-за «|| true» оно никогда не влияло, и это ловушка при правках)
    animateCharacter(this.group, dt, this.speed01, { armOverride: true });

    const u = this.group.userData;
    if (this.mode === 'walk') {
      // держит детектор перед собой, лёгкое качание
      this.detBob += dt * (1.4 + this.speed01 * 3.4);
      const sw = Math.sin(this.detBob) * 0.16;
      u.armR.rotation.set(-0.92 + Math.sin(this.detBob) * 0.06, 0, -0.18);
      u.armL.rotation.set(-0.55 + Math.sin(this.detBob + 1) * 0.05, 0, 0.5);
      this.rightHand.rotation.y = sw;
    } else if (this.mode === 'dig') {
      const s = this.digSwing;
      const k = Math.sin(Math.min(1, s) * Math.PI);
      u.armR.rotation.set(-2.0 + k * 1.9, 0, -0.2);
      u.armL.rotation.set(-1.9 + k * 1.8, 0, 0.2);
      this.digSwing = Math.max(0, s - dt * 5.5);
    } else if (this.mode === 'carry') {
      u.armR.rotation.set(-1.5, 0, -0.32);
      u.armL.rotation.set(-1.5, 0, 0.32);
      if (this.clump) {
        this.clump.position.set(0, CH.hipY + CH.torsoH * 0.55, 0.62);
        this.clump.rotation.y += dt * 0.6;
      }
    }
  }

  swing() { this.digSwing = 1; }

  /**
   * Плавный доворот камеры за спину игроку (сенсорное управление).
   * Цель — camYaw, при котором «вперёд» камеры совпадает с направлением хода:
   * камера смотрит из точки focus + dir*dist, значит её взгляд равен -dir,
   * и нужный угол — facing + π.
   */
  _followCam(dt, lookDX) {
    if (Math.abs(lookDX) > 1e-5) this.camHold = FOLLOW_HOLD;
    else this.camHold = Math.max(0, this.camHold - dt);

    const walking = this.moveFresh && this.moveT > FOLLOW_DELAY && this.speed01 > 0.35;
    this.moveFresh = false;
    if (!this.camFollow || !walking || this.camHold > 0) { this.camTurnDir = 0; return; }

    let da = this.facing + Math.PI - this.camYaw;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    const mag = Math.abs(da) - FOLLOW_DEAD;
    if (mag <= 0) { this.camTurnDir = 0; return; }

    // Ход строго НА камеру (джойстик «вниз») — промах ровно ±180°, и сторона
    // разворота вычисляется из шума последнего бита: знак прыгал каждый кадр,
    // камера дёргалась и не разворачивалась вовсе. Поэтому у самой границы
    // держим ту сторону, в которую уже поехали, и заново выбираем её, только
    // когда промах вернулся в однозначную зону.
    let sign = Math.sign(da);
    if (Math.abs(da) > Math.PI - 0.08) sign = this.camTurnDir || sign || 1;
    this.camTurnDir = sign;

    // разгон: первые полсекунды хода камера трогается с места, а не срывается
    const ramp = Math.min(1, (this.moveT - FOLLOW_DELAY) * 2.2);
    const step = Math.min(mag, mag * FOLLOW_K * dt, FOLLOW_MAX * dt) * ramp;
    this.camYaw += sign * step;
  }

  /** Обновление камеры от третьего лица */
  updateCamera(camera, input, dt) {
    // на паузе сюда приходит «пустой» ввод без полей — читаем с запасом
    const lookDX = input.lookDX || 0;
    this.camYaw -= lookDX;
    this.camPitch += input.lookDY;
    this.camPitch = Math.max(-0.32, Math.min(1.16, this.camPitch));
    this.camTargetDist = Math.max(4.5, Math.min(24, this.camTargetDist + input.zoom));
    this.camDist += (this.camTargetDist - this.camDist) * Math.min(1, dt * 9);
    this._followCam(dt, lookDX);

    const focus = new THREE.Vector3(this.pos.x, this.pos.y + 1.45, this.pos.z);
    const cp = Math.cos(this.camPitch), sp = Math.sin(this.camPitch);
    const dir = new THREE.Vector3(
      Math.sin(this.camYaw) * cp,
      sp,
      Math.cos(this.camYaw) * cp
    );
    const want = focus.clone().addScaledVector(dir, this.camDist);
    if (want.y < 0.9) want.y = 0.9;

    if (this.shake > 0) {
      this.shake -= dt * 3.2;
      const s = Math.max(0, this.shake) * 0.12;
      want.x += (Math.random() - 0.5) * s;
      want.y += (Math.random() - 0.5) * s;
      want.z += (Math.random() - 0.5) * s;
    }
    camera.position.copy(want);
    camera.lookAt(focus);
  }

  addShake(v) { this.shake = Math.min(1.6, this.shake + v); }

  dispose() {
    this.scene.remove(this.group);
  }
}

const EMPTY = [];

function platformAt(list, x, z) {
  for (const p of list) {
    if (x >= p.x0 && x <= p.x1 && z >= p.z0 && z <= p.z1) return p;
  }
  return null;
}

/** Высота настила в точке. У лестничного марша (ry0/ry1) она линейно падает
 *  вдоль z — иначе игрок съезжал бы по ступенькам на высоте помоста. */
function platformY(p, z) {
  if (p.ry0 === undefined) return p.y;
  const t = Math.max(0, Math.min(1, (z - p.z0) / (p.z1 - p.z0)));
  return p.ry0 + (p.ry1 - p.ry0) * t;
}

