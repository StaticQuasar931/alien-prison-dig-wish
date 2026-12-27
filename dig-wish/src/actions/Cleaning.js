import * as THREE from '../../lib/three.module.min.js';
import { buildWasher } from '../world/Tools.js';
import { Particles } from '../render/Particles.js';
import { SPRAYS } from '../data/gear.js';
import { ITEM_BY_ID } from '../data/items.js';
import { Builder, buildObject, whiteColors, disposeObject, shade } from '../render/Build.js';

/**
 * ОЧИСТКА
 *
 * Грязь — не россыпь кубиков, а маска направлений: для каждой точки корки
 * берётся направление из центра предмета, по нему читается «сколько грязи
 * осталось». Струя стирает маску там, куда целится игрок, и корка тает
 * органичным пятном, а не пропадает кусками. Заодно исчезли недостижимые
 * чешуйки внутри модели — любое направление можно домыть.
 *
 * Управление: держать палец/кнопку мыши где угодно по экрану и водить.
 * Предмет доворачивается сам: быстро — когда обращённая к игроку сторона уже
 * отмыта, и медленно — просто под струёй, чтобы грязь уходила даже у того, кто
 * держит палец в одной точке.
 *
 * ПОЧЕМУ МОЙКА КОРОТКАЯ. Раньше требовалось стереть 99% маски, конус был узкий,
 * а поворот включался только на совсем чистом боку — одна находка занимала
 * 20-30 секунд, а с неподвижным прицелом не домывалась вообще: полюса маски
 * не доставал ни конус, ни размах наклона. Теперь находка считается чистой на
 * 90% маски (остаток гасится разом), конус шире, а помощь растёт и по прогрессу,
 * и просто со временем — верхняя граница мойки ~10 секунд на стартовой мойке.
 */

const GW = 72;              // ячеек по долготе
const GH = 36;              // по широте
const CELLS = GW * GH;
const CUT = 0.5;            // порог «чисто» в маске
const TARGET = 0.90;        // доля маски, после которой находка считается чистой
const FLAKES = 84;
const HIDE = new THREE.Matrix4().makeScale(0.0001, 0.0001, 0.0001);

// направления ячеек считаются один раз на всё время игры
const CELL_DIR = new Float32Array(CELLS * 3);
const CELL_W = new Float32Array(CELLS);
let CELL_TOTAL = 0;
(function initCells() {
  for (let y = 0; y < GH; y++) {
    const v = (y + 0.5) / GH;
    const phi = (v - 0.5) * Math.PI;
    const cp = Math.cos(phi), sp = Math.sin(phi);
    for (let x = 0; x < GW; x++) {
      const u = (x + 0.5) / GW;
      const th = (u - 0.5) * Math.PI * 2;
      const i = y * GW + x;
      CELL_DIR[i * 3] = Math.cos(th) * cp;
      CELL_DIR[i * 3 + 1] = sp;
      CELL_DIR[i * 3 + 2] = Math.sin(th) * cp;
      CELL_W[i] = cp + 0.02;
      CELL_TOTAL += CELL_W[i];
    }
  }
})();

function dirToCell(x, y, z) {
  const l = Math.hypot(x, y, z) || 1;
  const u = Math.atan2(z / l, x / l) * 0.15915494 + 0.5;
  const v = Math.asin(Math.max(-1, Math.min(1, y / l))) * 0.31830989 + 0.5;
  const cx = Math.min(GW - 1, Math.max(0, (u * GW) | 0));
  const cy = Math.min(GH - 1, Math.max(0, (v * GH) | 0));
  return cy * GW + cx;
}

export class Cleaning {
  constructor(renderer, models) {
    this.models = models;
    this.scene = renderer.subScene;
    this.camera = renderer.subCamera;
    this.active = false;
    this.progress = 0;
    this.entry = null;

    this.root = new THREE.Group();
    this.root.visible = false;
    this.scene.add(this.root);

    this._buildStage();

    this.itemHolder = new THREE.Group();
    this.root.add(this.itemHolder);

    // ── маска грязи ─────────────────────────────────────────────────────────
    this.mask = new Float32Array(CELLS);
    this.maskBytes = new Uint8Array(CELLS * 4);
    this.maskTex = new THREE.DataTexture(this.maskBytes, GW, GH);
    this.maskTex.wrapS = THREE.RepeatWrapping;
    this.maskTex.wrapT = THREE.ClampToEdgeWrapping;
    this.maskTex.minFilter = THREE.LinearFilter;
    this.maskTex.magFilter = THREE.LinearFilter;
    this.maskTex.generateMipmaps = false;
    this.maskTex.needsUpdate = true;

    this.crustMat = this._makeCrustMat();
    this.crust = null;

    // ── чешуйки корки ───────────────────────────────────────────────────────
    const fg = whiteColors(new THREE.BoxGeometry(1, 1, 1));
    this.flakeMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    this.flakes = new THREE.InstancedMesh(fg, this.flakeMat, FLAKES);
    this.flakes.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(FLAKES * 3), 3);
    this.flakes.frustumCulled = false;
    this.flakes.count = 0;
    this.itemHolder.add(this.flakes);
    this.fdata = new Array(FLAKES);

    // ── мойка и струя ───────────────────────────────────────────────────────
    this.washer = null;
    this.jet = null;
    this.particles = new Particles(this.scene);
    this.particles.mesh.castShadow = false;

    this.aim = new THREE.Vector3();
    this.aimSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.62, 14, 10),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.root.add(this.aimSphere);

    this._buildJetBits();
    this._buildHose();

    this.ray = new THREE.Raycaster();
    this.spraying = false;
    this.t = 0;
    this.washT = 0;         // сколько секунд по находке реально шла струя
    this.spin = 0;
    this.spinSpeed = 0.55;
    this.tiltT = 0;
    this.hint = 0;
    this.finishT = null;
    this._tmp = new THREE.Vector3();
    this._tmp2 = new THREE.Vector3();
    this._tmp3 = new THREE.Vector3();
    this._tmp4 = new THREE.Vector3();

    // прицел мойки тянется за курсором с задержкой — ствол ведёт себя как
    // тяжёлая железка, а не как приклеенная к экрану картинка
    this.aimSmooth = new THREE.Vector3(0, 0, 0);
    this.kick = 0;          // 0..1, насколько сильно «поддаёт» отдача
    this.shake = 0;         // тряска камеры под давлением
    this.wet = 0;           // сколько воды натекло в поддон
    this.hitDirty = 0;      // струя попала по грязи (для цвета брызг)
    this._ringT = 0;
    this._dripT = 0;
    this._nozzleW = new THREE.Vector3();
    this._jetDir = new THREE.Vector3();
  }

  // ── сцена мойки ───────────────────────────────────────────────────────────
  _buildStage() {
    // фон-градиент: без него крупный план — плоская заливка цветом неба
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(128, 96, 20, 128, 128, 190);
    grad.addColorStop(0, '#3f7f9a');
    grad.addColorStop(0.45, '#20465c');
    grad.addColorStop(1, '#0d2233');
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.bgTex = tex;
    const bg = new THREE.Mesh(
      new THREE.PlaneGeometry(15, 9.5),
      new THREE.MeshBasicMaterial({ map: tex, depthWrite: false })
    );
    bg.position.set(0, 0.5, -5);
    bg.renderOrder = -10;
    this.root.add(bg);

    const b = new Builder();
    const W = 0xa2723f, W2 = 0x8c6236;
    // столешница из досок
    for (let i = 0; i < 5; i++) {
      b.box(i % 2 ? W : W2, 0, -0.66, -0.72 + i * 0.36, 3.4, 0.13, 0.34);
    }
    b.box(shade(W2, 0.8), 0, -0.75, 0, 3.5, 0.08, 1.9);
    for (const sx of [-1.5, 1.5]) for (const sz of [-0.72, 0.72]) {
      b.box(0x9aa6b0, sx, -1.28, sz, 0.11, 1.0, 0.11);
      b.box(0x6f7c86, sx, -1.78, sz, 0.17, 0.05, 0.17);
    }
    b.box(0x9aa6b0, 0, -1.55, 0, 3.0, 0.07, 0.10);

    // поддон под предметом
    b.box(0x7f8b96, 0, -0.56, 0, 1.5, 0.08, 1.1);
    b.box(0x5f6a74, 0, -0.50, 0, 1.36, 0.06, 0.96);
    for (const sx of [-1, 1]) {
      b.box(0x9aa6b0, sx * 0.72, -0.48, 0, 0.07, 0.16, 1.1);
    }
    // подставка-штырь: доходит до самой находки, иначе предмет висит в воздухе
    b.cyl(0x8a949e, 0, -0.24, 0, 0.05, 0.60, 8);
    b.cyl(0x6f7c86, 0, -0.50, 0, 0.17, 0.09, 10);
    b.torus(0x9aa6b0, 0, 0.02, 0, 0.13, 0.022, Math.PI / 2, 0, 0, 12, 5);

    // ведро
    b.cyl(0xd8dee4, 1.20, -0.42, 0.30, 0.30, 0.42, 12);
    b.torus(0xb8c2cc, 1.20, -0.22, 0.30, 0.30, 0.035, Math.PI / 2, 0, 0, 14, 5);
    b.cyl(0x3fd0e8, 1.20, -0.24, 0.30, 0.27, 0.03, 12);
    b.torus(0x9aa6b0, 1.20, -0.20, 0.30, 0.30, 0.022, 0, 0, 0, 14, 5);
    // губка и щётка слева, ближе к зрителю
    b.box(0xffe066, -1.14, -0.52, 0.42, 0.38, 0.17, 0.28, 0, 0.32, 0);
    b.box(0xf0a83a, -1.14, -0.44, 0.42, 0.32, 0.05, 0.22, 0, 0.32, 0);
    b.box(0x8a5f34, -0.72, -0.53, 0.52, 0.46, 0.10, 0.16, 0, -0.42, 0);
    b.box(0xe8e2d4, -0.72, -0.60, 0.52, 0.42, 0.07, 0.14, 0, -0.42, 0);
    // тряпка
    b.box(0x6fc9e0, -1.28, -0.55, -0.16, 0.42, 0.05, 0.34, 0, 0.5, 0.06);
    b.box(0x86dcf0, -1.22, -0.51, -0.10, 0.30, 0.05, 0.24, 0, 0.2, -0.08);

    // полка над столом с бутылями — даёт кадру верх и глубину
    b.box(0x8c6236, 0, 0.52, -1.45, 3.2, 0.10, 0.48);
    b.box(0x6d4b28, 0, 0.44, -1.24, 3.2, 0.07, 0.07);
    for (const sx of [-1.4, 1.4]) {
      b.box(0x6d4b28, sx, 0.10, -1.58, 0.10, 0.95, 0.10);
    }
    const bottles = [
      [-1.16, 0x4fc95f], [-0.76, 0xf0a83a], [-0.36, 0x3fa9f5],
      [0.36, 0xe8483c], [0.76, 0xb96cf0], [1.16, 0x2fe0e8],
    ];
    for (const [x, col] of bottles) {
      b.box(col, x, 0.75, -1.45, 0.19, 0.36, 0.19);
      b.cyl(0xf0f4f8, x, 0.98, -1.45, 0.05, 0.12, 8);
      b.box(0xf7f3e8, x, 0.73, -1.35, 0.14, 0.15, 0.02);
    }
    // подвесная лампа
    b.cyl(0x3a444e, 0, 1.85, -0.95, 0.02, 1.3, 6);
    b.cone(0xf0f4f8, 0, 1.12, -0.95, 0.34, 0.28, 12, Math.PI);
    b.sph(0xfff4c0, 0, 0.99, -0.95, 0.10, 8, 'glow');

    this.root.add(buildObject(b));
  }

  _buildJetBits() {
    // Струя из двух слоёв: плотное «ядро» с бегущими прожилками и мягкий
    // ореол распыла вокруг. Один полупрозрачный конус читался как статичная
    // палка — вода не выглядела текущей.
    this.streakTex = makeStreakTexture();
    const cone = (r0, r1, seg) => {
      const g = new THREE.CylinderGeometry(r0, r1, 1, seg, 1, true);
      g.translate(0, 0.5, 0);
      g.rotateX(Math.PI / 2);
      return g;
    };
    this.jetHaze = new THREE.Mesh(cone(0.020, 0.130, 12), new THREE.MeshBasicMaterial({
      color: 0x7cc8ee, transparent: true, opacity: 0.0, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }));
    this.jetHaze.renderOrder = 19;
    this.root.add(this.jetHaze);

    this.jet = new THREE.Mesh(cone(0.011, 0.062, 10), new THREE.MeshBasicMaterial({
      color: 0xeafbff, map: this.streakTex, transparent: true, opacity: 0.0,
      depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }));
    this.jet.renderOrder = 20;
    this.root.add(this.jet);

    // всплеск в точке попадания
    this.splash = new THREE.Mesh(
      new THREE.CircleGeometry(0.22, 16),
      new THREE.MeshBasicMaterial({
        color: 0xeafaff, transparent: true, opacity: 0, depthWrite: false,
        depthTest: false, blending: THREE.AdditiveBlending,
      })
    );
    this.splash.renderOrder = 22;
    this.root.add(this.splash);

    // расходящиеся кольца от удара струи
    const rg = new THREE.RingGeometry(0.34, 0.46, 22);
    this.ringGeo = rg;
    this.rings = [];
    for (let i = 0; i < 5; i++) {
      const m = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({
        color: 0xd8f6ff, transparent: true, opacity: 0, depthWrite: false,
        depthTest: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      }));
      m.renderOrder = 21;
      m.visible = false;
      this.root.add(m);
      this.rings.push({ m, life: 1, max: 0.42 });
    }

    // грязная вода в поддоне: копится по мере мойки и мутнеет
    const pg = new THREE.CircleGeometry(0.5, 24);
    pg.rotateX(-Math.PI / 2);
    this.puddle = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({
      color: 0x5fd8ee, transparent: true, opacity: 0, depthWrite: false,
    }));
    this.puddle.position.set(0, -0.458, 0);
    this.puddle.scale.set(1.3, 1, 0.9);
    this.puddle.renderOrder = 1;
    this.root.add(this.puddle);

    // прицел
    this.reticle = new THREE.Mesh(
      new THREE.RingGeometry(0.13, 0.17, 20),
      new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0.45,
        depthWrite: false, depthTest: false,
      })
    );
    this.reticle.renderOrder = 23;
    this.root.add(this.reticle);
  }

  /**
   * Шланг. Живёт в системе координат камеры, как и сам пистолет: тянется от
   * штуцера за нижний край кадра, провисает и качается вслед за стволом, а под
   * давлением по нему пробегает волна. Раньше «шланг» был обрубком на модели —
   * оттого мойка и казалась вкопанной в одну точку.
   */
  _buildHose() {
    const SEG = 15;
    const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 7, 1, false);
    this.hose = new THREE.InstancedMesh(
      whiteColors(g),
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
      SEG
    );
    this.hose.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(SEG * 3), 3);
    this.hose.frustumCulled = false;
    this.hose.castShadow = false;
    this.hose.count = 0;
    this.camera.add(this.hose);
    if (!this.camera.parent) this.scene.add(this.camera);

    this.hoseSeg = SEG;
    this.hosePts = [];
    for (let i = 0; i <= SEG; i++) this.hosePts.push(new THREE.Vector3());
    this.hoseAnchor = new THREE.Vector3(1.4, -1.4, -1.6);
    this.hosePhase = 0;
    this._hm = new THREE.Matrix4();
    this._hq = new THREE.Quaternion();
    this._hs = new THREE.Vector3();
    this._hup = new THREE.Vector3(0, 1, 0);
    // цвета резины и подсветки волны — сразу в рабочем пространстве, иначе
    // instanceColor даёт не тёмный шланг, а светло-серую макаронину
    this._hoseA = new THREE.Color().setHex(0x2a3038, THREE.SRGBColorSpace);
    this._hoseB = new THREE.Color().setHex(0x3d4750, THREE.SRGBColorSpace);
    this._hoseLit = new THREE.Color().setHex(0x8fdcf0, THREE.SRGBColorSpace);
    this._hc = new THREE.Color();
  }

  _makeCrustMat() {
    const m = new THREE.MeshLambertMaterial({
      color: 0xded2a4, flatShading: false, side: THREE.DoubleSide,
    });
    // uniform создаётся заранее: onBeforeCompile срабатывает только на первом
    // рендере, и begin() первой находки успевал бы записать центр в пустоту
    this._dirtCenterU = { value: new THREE.Vector3() };
    m.onBeforeCompile = (sh) => {
      sh.uniforms.dirtMap = { value: this.maskTex };
      sh.uniforms.dirtCenter = this._dirtCenterU;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vLoc;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLoc = position;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec3 vLoc;
uniform sampler2D dirtMap;
uniform vec3 dirtCenter;`)
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
vec3 nd = normalize(vLoc - dirtCenter);
vec2 duv = vec2(atan(nd.z, nd.x) * 0.15915494 + 0.5,
                asin(clamp(nd.y, -1.0, 1.0)) * 0.31830989 + 0.5);
float dirtAmt = texture2D(dirtMap, duv).r;
if (dirtAmt < ${CUT.toFixed(2)}) discard;`)
        .replace('#include <dithering_fragment>', `#include <dithering_fragment>
// у края мокрая кромка — грязь не обрывается ножом
float edge = smoothstep(${CUT.toFixed(2)}, ${(CUT + 0.22).toFixed(2)}, dirtAmt);
gl_FragColor.rgb = mix(gl_FragColor.rgb * 0.62 + vec3(0.04, 0.09, 0.11), gl_FragColor.rgb, edge);`);
    };
    m.customProgramCacheKey = () => 'dc-crust';
    return m;
  }

  // ── снаряжение ────────────────────────────────────────────────────────────
  setSpray(idx) {
    if (this.washer) { this.camera.remove(this.washer); disposeObject(this.washer); }
    this.sprayCfg = SPRAYS[idx];
    this.washer = buildWasher(this.sprayCfg);
    // Ствол модели направлен по +Z, поэтому «в кадр» — это разворот почти на
    // 180°: иначе мойка целится в зрителя и видно только сопло.
    this.washer.rotation.set(-0.20, Math.PI + 0.44, 0.06);
    this.camera.add(this.washer);
    if (!this.camera.parent) this.scene.add(this.camera);
  }

  /** Начать очистку конкретной находки */
  begin(entry, sprayIdx) {
    this.setSpray(sprayIdx);
    this.entry = entry;
    this.active = true;
    this.progress = 0;
    this.t = 0;
    this.washT = 0;
    this.spin = 0;
    this.spinSpeed = 0.55;
    this.tiltT = 0;
    this.hint = 0;
    this.finishT = null;
    this.root.visible = true;
    this.particles.clear();
    this.itemHolder.rotation.set(0, 0, 0);
    this.itemHolder.scale.setScalar(1);
    this.kick = 0;
    this.shake = 0;
    this.wet = 0;
    this.hitDirty = 0;
    this._ringT = 0;
    this._dripT = 0;
    for (const r of this.rings) { r.life = 1; r.m.visible = false; }
    this.puddle.material.opacity = 0;
    this.puddle.material.color.setHex(0x5fd8ee);
    this.aimSmooth.set(0, 0, 0);

    const info = ITEM_BY_ID[entry.id];
    const scale = info ? info.scale : 1;

    if (this.item) { this.itemHolder.remove(this.item); this.item = null; }
    if (this.crust) { this.itemHolder.remove(this.crust); this.crust = null; }

    this.item = this.models.make(entry.id, scale);
    this.item.castShadow = false;
    const bb = this.models.boundsOf(entry.id);
    const size = new THREE.Vector3();
    bb.getSize(size);
    const center = new THREE.Vector3();
    bb.getCenter(center);
    const maxDim = Math.max(size.x, size.y, size.z) * scale || 1;
    const norm = 1.05 / maxDim;
    this.item.scale.setScalar(scale * norm);
    this.item.position.copy(center).multiplyScalar(-scale * norm);
    this.itemHolder.add(this.item);

    // корка — раздутая копия предмета с маской грязи
    this.crust = new THREE.Mesh(this.item.geometry, this.crustMat);
    this.crust.scale.copy(this.item.scale).multiplyScalar(1.11);
    this.crust.position.copy(this.item.position);
    this.crust.renderOrder = 2;
    this.itemHolder.add(this.crust);

    const geo = this.item.geometry;
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    this.geoCenter = geo.boundingSphere.center.clone();
    this._dirtCenterU.value.copy(this.geoCenter);
    this.itemRadius = Math.max(0.05, geo.boundingSphere.radius * Math.abs(this.item.scale.x));

    this.mask.fill(1);
    this.cleanedW = 0;
    this.dry = false;
    this._pushMask();
    this._scatterFlakes(geo, this.item.scale.x, this.item.position);

    this._placeCamera(0);
    this.aimSphere.scale.setScalar(Math.max(0.4, this.itemRadius * 1.22) / 0.62);
  }

  _pushMask() {
    const b = this.maskBytes;
    for (let i = 0; i < CELLS; i++) {
      const v = this.mask[i] * 255;
      b[i * 4] = v;
      b[i * 4 + 3] = 255;
    }
    this.maskTex.needsUpdate = true;
  }

  /** Комки корки поверх маски — чтобы грязь была объёмной, а не наклейкой */
  _scatterFlakes(geo, s, off) {
    const pos = geo.getAttribute('position');
    const idx = geo.index;
    const triCount = idx ? idx.count / 3 : pos.count / 3;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const a = new THREE.Vector3(), bv = new THREE.Vector3(), c = new THREE.Vector3();
    const n = new THREE.Vector3(), cen = new THREE.Vector3(), rad = new THREE.Vector3();
    const col = new THREE.Color();
    const R0 = this.itemRadius;
    const gc = this.geoCenter;

    let placed = 0, guard = 0;
    while (placed < FLAKES && guard++ < FLAKES * 40) {
      const tri = Math.floor(Math.random() * triCount);
      const i0 = idx ? idx.getX(tri * 3) : tri * 3;
      const i1 = idx ? idx.getX(tri * 3 + 1) : tri * 3 + 1;
      const i2 = idx ? idx.getX(tri * 3 + 2) : tri * 3 + 2;
      a.fromBufferAttribute(pos, i0);
      bv.fromBufferAttribute(pos, i1);
      c.fromBufferAttribute(pos, i2);
      // направление в СЫРЫХ координатах геометрии — так же, как в шейдере
      rad.copy(a).add(bv).add(c).multiplyScalar(1 / 3).sub(gc);
      cen.copy(a).add(bv).add(c).multiplyScalar(1 / 3).multiplyScalar(s).add(off);
      n.copy(bv).sub(a).cross(c.clone().sub(a));
      if (n.lengthSq() < 1e-12) continue;
      n.normalize();
      if (guard < FLAKES * 20) {
        const rl = rad.length();
        if (rl < 1e-5) continue;
        if (n.dot(rad.clone().multiplyScalar(1 / rl)) < 0.05) continue;
      }
      cen.addScaledVector(n, R0 * 0.05);
      q.setFromUnitVectors(up, n);
      const sz = (0.26 + Math.random() * 0.26) * R0;
      m.compose(cen, q, new THREE.Vector3(sz, 0.13 * R0, sz * 0.84));
      this.flakes.setMatrixAt(placed, m);
      const tint = 0.80 + Math.random() * 0.24;
      col.setRGB(0.86 * tint, 0.79 * tint, 0.58 * tint);
      this.flakes.instanceColor.setXYZ(placed, col.r, col.g, col.b);
      this.fdata[placed] = {
        alive: true, cell: dirToCell(rad.x, rad.y, rad.z),
        x: cen.x, y: cen.y, z: cen.z,
      };
      placed++;
    }
    for (let i = placed; i < FLAKES; i++) this.fdata[i] = { alive: false, cell: 0, x: 0, y: 0, z: 0 };
    this.flakes.count = placed;
    this.flakes.instanceMatrix.needsUpdate = true;
    this.flakes.instanceColor.needsUpdate = true;
  }

  /**
   * @param ndc {x,y} в -1..1 — куда смотрит указатель
   * @param pressed моют или нет
   */
  update(dt, ndc, pressed, audio) {
    if (!this.active) return;
    this.t += dt;
    this._audio = audio;

    // короткая пауза-«вау» после последнего пятна: искры, разворот, звон.
    // Без неё игрок не успевал увидеть отмытую находку — сразу летел reveal.
    if (this.finishT !== null) {
      this.finishT += dt;
      if (this.spraying) { this.spraying = false; audio?.stopSpray(); }
      this.itemHolder.rotation.y += dt * 2.2;
      this.itemHolder.rotation.x *= Math.max(0, 1 - dt * 4);
      const k = Math.min(1, this.finishT / 0.35);
      this.itemHolder.scale.setScalar(1 + Math.sin(k * Math.PI) * 0.10);
      const fade = Math.max(0, 1 - dt * 14);
      this.jet.material.opacity *= fade;
      this.jetHaze.material.opacity *= fade;
      this.splash.material.opacity *= fade;
      this.reticle.material.opacity *= Math.max(0, 1 - dt * 10);
      this.kick *= Math.max(0, 1 - dt * 5);
      this.shake *= Math.max(0, 1 - dt * 5);
      this._placeCamera(this.t);
      this.camera.updateMatrixWorld(true);
      this.washer?.updateMatrixWorld(true);
      this._updateHose(dt);
      this._updateRings(dt);
      this._updatePuddle(dt, false);
      this.particles.update(dt);
      return;
    }

    // Находка подставляется под струю сама. Быстро — когда обращённый к игроку
    // бок отмыт (ждать, пока игрок сам догадается «поводить», нельзя: именно
    // это ожидание и съедало десятки секунд), и медленно — просто под струёй,
    // чтобы грязь сходила и у того, кто держит палец в одной точке.
    const pw = this.sprayCfg?.power || 1;
    let targetSpin, turn;
    if (pressed) {
      // повернуть надо не когда чист пятачок под струёй, а когда чиста вся
      // обращённая к игроку сторона — иначе задняя половина недостижима
      const front = this._frontDirt();
      turn = front < 0.24 || (this.dry && front < 0.45);
      // мощная мойка и крутит быстрее — иначе апгрейд почти не чувствуется:
      // время съедает не сама струя, а ожидание нужного бока
      targetSpin = turn ? Math.min(3.6, 2.0 + pw * 0.14) : 0.32 + pw * 0.05;
      // подсказка «поворачиваем» — по более строгому порогу, чем сам поворот:
      // иначе она висит почти всю мойку, когда на экране ещё полно грязи
      this.hint = front < 0.12 ? 1 : 0;
    } else {
      targetSpin = this._idleSpin();
      turn = targetSpin > 1;
    }
    this.spinSpeed += (targetSpin - this.spinSpeed) * Math.min(1, dt * 4);
    this.itemHolder.rotation.y += dt * this.spinSpeed;
    // Предмет ещё и кувыркается: одним вращением вокруг вертикали до «полюсов»
    // не добраться, и мойка застревала на 95%. Размах больше половины прямого
    // угла — иначе полюс не достаёт даже расширенный конус струи. У мощной
    // мойки кувырок быстрее: именно он, а не напор, задаёт нижнюю границу
    // времени — пока находка не подставила бок, мыть нечего.
    this.tiltT += dt * (turn ? 1 : 0.65) * (pressed ? 0.9 + pw * 0.035 : 1);
    const want = Math.sin(this.tiltT * 0.85) * 1.15;
    this.itemHolder.rotation.x += (want - this.itemHolder.rotation.x) * Math.min(1, dt * 2.6);

    this._placeCamera(this.t);
    // матрицы нужны сразу: и луч прицела, и перевод точки попадания в
    // координаты маски считаются до рендера
    this.camera.updateMatrixWorld(true);
    this.root.updateMatrixWorld(true);

    // прицел: сперва корка, затем вспомогательная сфера
    this.ray.setFromCamera({ x: ndc.x, y: ndc.y }, this.camera);
    let hit = this.crust ? this.ray.intersectObject(this.crust, false) : [];
    if (!hit.length && this.item) hit = this.ray.intersectObject(this.item, false);
    if (!hit.length) hit = this.ray.intersectObject(this.aimSphere, false);
    if (hit.length) this.aim.copy(hit[0].point);
    else this.ray.ray.at(2.2, this.aim);

    this.reticle.position.copy(this.aim);
    this.reticle.lookAt(this.camera.position);
    const rk = pressed ? 0.75 : 0.42;
    this.reticle.scale.setScalar((pressed ? 1.25 : 1) + Math.sin(this.t * 9) * 0.05);
    this.reticle.material.opacity += (rk - this.reticle.material.opacity) * Math.min(1, dt * 10);

    // ствол доворачивается к прицелу, отдача качает пистолет и шланг
    this._aimWasher(dt, pressed);
    const nozzle = this._nozzleW;

    if (pressed) {
      if (!this.spraying) { this.spraying = true; audio?.startSpray(); }
      this._damage(dt);
      this._drawJet(dt, nozzle);
      this._sprayFx(dt, nozzle);
    } else {
      if (this.spraying) { this.spraying = false; audio?.stopSpray(); }
      const k = Math.max(0, 1 - dt * 12);
      this.jet.material.opacity *= k;
      this.jetHaze.material.opacity *= k;
      this.splash.material.opacity *= k;
    }

    this._updateHose(dt);
    this._updateRings(dt);
    this._updatePuddle(dt, pressed);
    this.particles.update(dt);
  }

  /**
   * Мойка целится туда же, куда игрок. Раньше пистолет был приколочен к углу
   * кадра под фиксированным углом, вода уходила вбок от ствола — и мойка
   * читалась как декорация, а не как инструмент в руках.
   */
  _aimWasher(dt, pressed) {
    if (!this.washer) return;
    // прицел ствол догоняет с запаздыванием: железка тяжёлая
    this.aimSmooth.lerp(this.aim, Math.min(1, dt * 11));
    this.kick += ((pressed ? 1 : 0) - this.kick) * Math.min(1, dt * (pressed ? 10 : 6));
    this.shake += ((pressed ? 1 : 0) - this.shake) * Math.min(1, dt * 5);
    const k = this.kick;
    const t = this.t;

    this.washer.lookAt(this.aimSmooth);
    // «дыхание» + дрожь под давлением
    this.washer.rotateZ(0.06 + Math.sin(t * 1.7) * 0.03 + Math.sin(t * 26) * 0.022 * k);
    this.washer.rotateX(0.06 * k + Math.sin(t * 31.7) * 0.016 * k + Math.sin(t * 1.1) * 0.02);
    this.washer.rotateY(Math.sin(t * 23.3) * 0.013 * k);
    // отдача уводит ствол назад по своей же оси
    this.washer.translateZ(-(0.05 + Math.sin(t * 34) * 0.012) * k);
    this.washer.translateY(-0.012 * k);
    this.washer.updateMatrixWorld(true);

    // сопло берём из матрицы самой модели — тогда струя всегда бьёт из ствола
    this._nozzleW.set(0, 0.005, 0.70).applyMatrix4(this.washer.matrixWorld);
  }

  /** Двухслойная струя от сопла до точки прицела */
  _drawJet(dt, nozzle) {
    const t = this.t;
    const wob = 0.012 + (this.sprayCfg?.cone || 0) * 0.02;
    // конец струи чуть «гуляет» — вода не бывает идеально прямой линией
    const end = this._tmp3.copy(this.aim);
    end.x += Math.sin(t * 21) * wob;
    end.y += Math.sin(t * 17 + 1.3) * wob;
    end.z += Math.cos(t * 19) * wob;

    const len = this._jetDir.copy(end).sub(nozzle).length();
    for (const m of [this.jet, this.jetHaze]) {
      m.position.copy(nozzle);
      m.lookAt(end);
      m.scale.set(1, 1, len);
    }
    this.jet.material.opacity = 0.40 + Math.sin(t * 42) * 0.09;
    this.jetHaze.material.opacity = 0.16 + Math.sin(t * 27) * 0.05;
    // прожилки бегут по струе: плотность держим постоянной при любой длине
    this.streakTex.repeat.set(1, Math.max(1, len * 2.4));
    this.streakTex.offset.y = (this.streakTex.offset.y - dt * 7) % 1;

    this.splash.position.copy(this.aim);
    this.splash.lookAt(this.camera.position);
    this.splash.scale.setScalar(0.68 + Math.sin(t * 30) * 0.15);
    this.splash.material.opacity = 0.45 + Math.sin(t * 24) * 0.10;
  }

  /** Брызги, туман у сопла, кольца по поверхности и стекающая грязь */
  _sprayFx(dt, nozzle) {
    const dirty = this.hitDirty > 0.5 && this.progress < 1;
    // брызги от удара: по грязи — бурые, по чистому — прозрачно-голубые
    const n = Math.random() < 0.85 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const muddy = dirty && Math.random() < 0.55;
      this.particles.spawn({
        x: this.aim.x + (Math.random() - 0.5) * 0.2,
        y: this.aim.y + (Math.random() - 0.5) * 0.2,
        z: this.aim.z + (Math.random() - 0.5) * 0.2,
        vx: (Math.random() - 0.5) * 2.1, vy: 0.5 + Math.random() * 1.3, vz: (Math.random() - 0.5) * 2.1,
        size: muddy ? 0.05 : 0.035, life: muddy ? 0.55 : 0.4,
        gravity: -3.4, color: muddy ? 0xb59b62 : 0xdff4ff, floor: -0.44,
      });
    }
    // морось у сопла — видно, что вода идёт именно оттуда
    if (Math.random() < 0.5) {
      const d = this._tmp4.copy(this.aim).sub(nozzle).normalize();
      this.particles.spawn({
        x: nozzle.x + d.x * 0.06, y: nozzle.y + d.y * 0.06, z: nozzle.z + d.z * 0.06,
        vx: d.x * 1.6 + (Math.random() - 0.5) * 0.5,
        vy: d.y * 1.6 + (Math.random() - 0.5) * 0.5 + 0.2,
        vz: d.z * 1.6 + (Math.random() - 0.5) * 0.5,
        size: 0.022, life: 0.22, gravity: -2.2, color: 0xcfeeff, floor: -0.44,
      });
    }
    // расходящееся кольцо на поверхности
    this._ringT -= dt;
    if (this._ringT <= 0) { this._ringT = 0.12; this._spawnRing(); }

    // грязные потёки: стекают с находки в поддон
    this._dripT -= dt;
    if (this._dripT <= 0 && this.progress < 0.995) {
      this._dripT = 0.05 + Math.random() * 0.09;
      const a = Math.random() * 6.283;
      const r = this.itemRadius * (0.4 + Math.random() * 0.7);
      this.particles.spawn({
        x: Math.cos(a) * r, y: -this.itemRadius * 0.5 - Math.random() * 0.1, z: Math.sin(a) * r,
        vx: 0, vy: -0.15, vz: 0,
        size: 0.045, life: 0.85, gravity: -2.6,
        color: dirty ? 0x9c8752 : 0xa8d8e8, floor: -0.44,
      });
    }
    // пузырьки пены поднимаются от мокрого предмета
    if (Math.random() < 0.28) {
      const a = Math.random() * 6.283;
      this.particles.spawn({
        x: Math.cos(a) * this.itemRadius * 0.9, y: -0.25 + Math.random() * 0.4,
        z: Math.sin(a) * this.itemRadius * 0.9,
        vx: (Math.random() - 0.5) * 0.25, vy: 0.35 + Math.random() * 0.3, vz: (Math.random() - 0.5) * 0.25,
        size: 0.035, life: 0.7, gravity: 0.9, color: 0xf2feff, floor: -5,
      });
    }
  }

  _spawnRing() {
    const r = this.rings.find((x) => x.life >= x.max) || this.rings[0];
    r.life = 0;
    r.m.visible = true;
    r.m.position.copy(this.aim);
    r.m.lookAt(this.camera.position);
    r.m.material.color.setHex(this.hitDirty > 0.5 ? 0xe8dcae : 0xd8f6ff);
  }

  _updateRings(dt) {
    for (const r of this.rings) {
      if (r.life >= r.max) { if (r.m.visible) r.m.visible = false; continue; }
      r.life += dt;
      const k = Math.min(1, r.life / r.max);
      r.m.scale.setScalar(0.30 + k * 0.85);
      r.m.material.opacity = 0.5 * (1 - k) * (1 - k);
      if (k >= 1) r.m.visible = false;
    }
  }

  /** Вода в поддоне: набирается, мутнеет от грязи и подрагивает */
  _updatePuddle(dt, pressed) {
    const want = pressed ? 1 : (this.progress > 0.001 ? 0.7 : 0);
    this.wet += (want - this.wet) * Math.min(1, dt * (pressed ? 1.4 : 0.5));
    const m = this.puddle.material;
    m.opacity = 0.62 * Math.min(1, this.wet * 1.3);
    // цвет от прозрачно-бирюзового к мутной жиже — по мере смытой грязи
    const k = Math.min(1, this.progress * 1.2);
    m.color.setRGB(0.37 + 0.10 * k, 0.84 - 0.46 * k, 0.92 - 0.70 * k, THREE.SRGBColorSpace);
    const rip = pressed ? 0.035 : 0.012;
    this.puddle.scale.set(1.3 + Math.sin(this.t * 6.5) * rip, 1, 0.9 + Math.cos(this.t * 5.1) * rip);
    this.puddle.position.y = -0.458 + Math.sin(this.t * 4.2) * 0.004;
  }

  /** Шланг: провис, покачивание и волна давления при работе */
  _updateHose(dt) {
    if (!this.hose || !this.washer) return;
    const n = this.hoseSeg;
    // штуцер берём у задней стенки корпуса, а не под рукоятью: снизу пистолет
    // и так подрезан краем кадра, и шланг оттуда был бы не виден
    const a = this._tmp.set(0, -0.02, -0.22).applyMatrix4(this.washer.matrix);
    const c = this.hoseAnchor;
    // управляющая точка почти у самого штуцера: кривая сперва лениво тянется
    // вдоль нижнего края (там её и видно), а вниз ныряет уже под обрез кадра
    const mx = a.x + (c.x - a.x) * 0.24 + 0.05;
    const my = a.y + (c.y - a.y) * 0.18;
    const mz = a.z + (c.z - a.z) * 0.26 + 0.03;

    this.hosePhase = (this.hosePhase + dt * (this.spraying ? 1.9 : 0.35)) % 1.6;
    const wob = 0.035 + this.kick * 0.055;
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const iu = 1 - u;
      const bell = Math.sin(u * Math.PI);
      const w = Math.sin(this.t * 4.2 + u * 7.4) * wob * bell;
      const h = Math.cos(this.t * 3.3 + u * 5.6) * wob * bell;
      this.hosePts[i].set(
        iu * iu * a.x + 2 * iu * u * mx + u * u * c.x + w * 0.7,
        iu * iu * a.y + 2 * iu * u * my + u * u * c.y + h,
        iu * iu * a.z + 2 * iu * u * mz + u * u * c.z + w
      );
    }

    const R = 0.038 * (this.washer.scale.x / 0.78 * 0.5 + 0.5);
    for (let i = 0; i < n; i++) {
      const p0 = this.hosePts[i], p1 = this.hosePts[i + 1];
      this._hs.copy(p1).sub(p0);
      const len = this._hs.length() || 1e-4;
      this._hq.setFromUnitVectors(this._hup, this._hs.multiplyScalar(1 / len));
      const u = (i + 0.5) / n;
      // волна давления бежит от штуцера к пистолету — шланг «дышит»
      const d = Math.abs(u - (1 - this.hosePhase));
      const pulse = this.spraying ? Math.exp(-d * d * 55) : 0;
      const r = R * (1 + pulse * 0.45) * (i % 2 ? 1.14 : 1);
      this._hs.set(r * 2, len * 1.12, r * 2);
      this._tmp2.copy(p0).add(p1).multiplyScalar(0.5);
      this._hm.compose(this._tmp2, this._hq, this._hs);
      this.hose.setMatrixAt(i, this._hm);
      this._hc.copy(i % 2 ? this._hoseB : this._hoseA).lerp(this._hoseLit, pulse * 0.55);
      this.hose.instanceColor.setXYZ(i, this._hc.r, this._hc.g, this._hc.b);
    }
    this.hose.count = n;
    this.hose.instanceMatrix.needsUpdate = true;
    this.hose.instanceColor.needsUpdate = true;
  }

  /**
   * Камера и мойка. Мойку держим в углу кадра ОТНОСИТЕЛЬНО поля зрения:
   * фиксированные координаты уезжали за край на узких и портретных экранах.
   */
  _placeCamera(t) {
    const cam = this.camera;
    const dist = 3.15;
    // под давлением кадр мелко трясёт — чувствуется напор
    const sh = this.shake;
    cam.position.set(
      Math.sin(t * 0.25) * 0.05 + Math.sin(t * 37) * 0.0055 * sh,
      0.26 + Math.sin(t * 0.4) * 0.02 + Math.cos(t * 43) * 0.0045 * sh,
      dist
    );
    cam.lookAt(0, 0.02, 0);
    if (!this.washer) return;
    const d = 1.7;
    const hh = Math.tan((cam.fov * Math.PI) / 360) * d;
    const hw = hh * (cam.aspect || 1);
    const sc = Math.min(0.78, 0.34 + hw * 0.42);
    // чуть выше прежнего: так в кадр попадает и штуцер со шлангом
    this.washer.position.set(Math.min(0.92, hw * 0.62), -hh * 0.62, -d);
    this.washer.scale.setScalar(sc);
    // якорь шланга — сразу за нижним правым краем кадра: дальше тянуть нечего,
    // зато у пистолета сегменты идут часто и видно, как шланг ходит
    this.hoseAnchor.set(hw * 1.12, -hh * 1.62, -d * 0.9);
  }

  /** Если видимая сторона отмыта — доворачиваем к грязной быстрее */
  _idleSpin() {
    if (!this.crust) return 0.55;
    const front = this._frontDirt();
    if (front < 0.22 && this.progress < 1) { this.hint = 1; return 2.1; }
    this.hint = 0;
    return 0.55;
  }

  /** Доля грязи на полусфере, обращённой к игроку (0 — сторона отмыта) */
  _frontDirt() {
    if (!this.crust) return 0;
    const v = this._geoDir(this._tmp.copy(this.camera.position));
    let sum = 0, w = 0;
    for (let i = 0; i < CELLS; i += 3) {
      const d = CELL_DIR[i * 3] * v.x + CELL_DIR[i * 3 + 1] * v.y + CELL_DIR[i * 3 + 2] * v.z;
      if (d < 0.25) continue;
      if (this.mask[i] > CUT) sum += CELL_W[i];
      w += CELL_W[i];
    }
    return w > 0 ? sum / w : 0;
  }

  /** Мировая точка → единичное направление в сырых координатах геометрии */
  _geoDir(out) {
    this.itemHolder.worldToLocal(out);
    const s = this.item.scale.x * 1.11;
    out.set(
      (out.x - this.crust.position.x) / s - this.geoCenter.x,
      (out.y - this.crust.position.y) / s - this.geoCenter.y,
      (out.z - this.crust.position.z) / s - this.geoCenter.z
    );
    const l = out.length() || 1;
    return out.multiplyScalar(1 / l);
  }

  _damage(dt) {
    const a = this._geoDir(this._tmp2.copy(this.aim));
    const ax = a.x, ay = a.y, az = a.z;

    const cfg = this.sprayCfg || SPRAYS[0];
    // Косинус углового радиуса струи. Помощь игроку растёт с двух сторон: по
    // прогрессу (последние пятна не приходится выцеливать) и просто по времени
    // мойки — это и есть потолок длительности. Прежние ступеньки «×1.3, а под
    // самый конец ×1.7» включались слишком поздно, чтобы что-то спасти.
    this.washT += dt;
    const late = this.progress;                   // 0..1 — сколько уже отмыто
    const slow = Math.min(1, this.washT / 8);     // страховка по времени
    const assist = 1 + late * 0.45 + slow * 0.55;
    const cosR = Math.cos(Math.min(1.45, (0.60 + cfg.cone * 1.05) * assist));
    const dmg = dt * (3.8 + cfg.power * 0.85) * (1 + slow * 0.5);

    let changed = false;
    let wet = false;
    let best = -1, bestD = -2;
    for (let i = 0; i < CELLS; i++) {
      const d = CELL_DIR[i * 3] * ax + CELL_DIR[i * 3 + 1] * ay + CELL_DIR[i * 3 + 2] * az;
      const m = this.mask[i];
      if (m > CUT && d > bestD) { bestD = d; best = i; }
      if (d < cosR || m <= 0) continue;
      if (m > CUT) wet = true;
      const fall = 0.45 + 0.55 * ((d - cosR) / (1 - cosR + 1e-4));
      const nv = m - dmg * fall;
      this.mask[i] = nv > 0 ? nv : 0;
      if (m > CUT && this.mask[i] <= CUT) { this.cleanedW += CELL_W[i]; changed = true; }
    }
    // струя мимо всей грязи — всё равно подтачиваем ближайшее пятно: точность
    // на телефоне пальцем не та, чтобы наказывать за промах
    if (!wet && best >= 0) {
      const m = this.mask[best];
      this.mask[best] = Math.max(0, m - dmg * 0.9);
      if (m > CUT && this.mask[best] <= CUT) { this.cleanedW += CELL_W[best]; changed = true; }
    }
    this.dry = !wet;
    this.hitDirty = wet ? 1 : 0;

    // Прогресс считаем не от всей маски, а от порога «чисто»: полоса доходит
    // до 100% ровно тогда, когда находка засчитывается. Хвост в последние 10%
    // (это почти всегда изнанка и полюса, которых на экране толком не видно)
    // гасится разом — выцеливать его пикселями игрока не заставляем.
    this.progress = Math.min(1, this.cleanedW / (CELL_TOTAL * TARGET));
    if (this.progress >= 1 && this.finishT === null) {
      this.mask.fill(0);
      this.cleanedW = CELL_TOTAL;
      this.progress = 1;
      changed = true;
      this.finishT = 0;
      this.sparkle();
      this._audio?.levelUp();
    }
    this._pushMask();
    if (changed) this._popFlakes();
  }

  _popFlakes() {
    let any = false;
    for (let i = 0; i < FLAKES; i++) {
      const f = this.fdata[i];
      if (!f.alive || this.mask[f.cell] > CUT) continue;
      f.alive = false;
      any = true;
      const wp = this.itemHolder.localToWorld(this._tmp.set(f.x, f.y, f.z));
      this.particles.spawn({
        x: wp.x, y: wp.y, z: wp.z,
        vx: (Math.random() - 0.5) * 2, vy: 0.7 + Math.random() * 1.3, vz: (Math.random() - 0.5) * 2,
        size: 0.11, life: 0.65, gravity: -4.6, color: 0xdccf9c, floor: -0.5,
      });
      this.flakes.setMatrixAt(i, HIDE);
    }
    if (any) {
      this.flakes.instanceMatrix.needsUpdate = true;
      if (Math.random() < 0.45 && this._audio) this._audio.chunkBreak();
    }
  }

  /** Финальный «блеск» — предмет отмыт */
  sparkle() {
    if (!this.item) return;
    const R = this.itemRadius * 1.2;
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * 6.283;
      const e = (Math.random() - 0.5) * 2;
      this.particles.spawn({
        x: Math.cos(a) * R * 0.7, y: e * R * 0.6, z: Math.sin(a) * R * 0.7,
        vx: Math.cos(a) * 1.4, vy: 0.8 + Math.random(), vz: Math.sin(a) * 1.4,
        size: 0.07, life: 0.8, gravity: -1.6, color: 0xfff6c0, floor: -0.5,
      });
    }
  }

  get done() { return this.finishT !== null && this.finishT > 0.8; }

  end() {
    this.active = false;
    this.root.visible = false;
    this.spraying = false;
    if (this.item) { this.itemHolder.remove(this.item); this.item = null; }
    if (this.crust) { this.itemHolder.remove(this.crust); this.crust = null; }
    this.itemHolder.rotation.set(0, 0, 0);
    this.itemHolder.scale.setScalar(1);
    this.particles.clear();
    this.jet.material.opacity = 0;
    this.jetHaze.material.opacity = 0;
    this.splash.material.opacity = 0;
    this.puddle.material.opacity = 0;
    this.wet = 0;
    this.kick = 0;
    this.shake = 0;
    this.hose.count = 0;
    for (const r of this.rings) { r.life = 1; r.m.visible = false; }
  }

  dispose() {
    this.particles.dispose();
    this.maskTex.dispose();
    this.bgTex.dispose();
    this.streakTex.dispose();
    this.jet.geometry.dispose();
    this.jet.material.dispose();
    this.jetHaze.geometry.dispose();
    this.jetHaze.material.dispose();
    this.ringGeo.dispose();
    for (const r of this.rings) r.m.material.dispose();
    this.puddle.geometry.dispose();
    this.puddle.material.dispose();
    this.hose.geometry.dispose();
    this.hose.material.dispose();
    if (this.washer) disposeObject(this.washer);
  }
}

/**
 * Прожилки для струи: узкая вертикальная текстура, которую гоняем по длине.
 * Из-за неё вода читается как поток, а не как подсвеченный конус.
 */
function makeStreakTexture() {
  const c = document.createElement('canvas');
  c.width = 32; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#5f8fa8';
  g.fillRect(0, 0, 32, 128);
  for (let i = 0; i < 90; i++) {
    const x = Math.random() * 32;
    const y = Math.random() * 128;
    const h = 6 + Math.random() * 40;
    g.fillStyle = `rgba(255,255,255,${(0.2 + Math.random() * 0.6).toFixed(2)})`;
    g.fillRect(x, y, 0.8 + Math.random() * 1.8, h);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
