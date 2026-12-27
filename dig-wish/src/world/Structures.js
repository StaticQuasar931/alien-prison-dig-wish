import * as THREE from '../../lib/three.module.min.js';
import { Builder, vcMaterial, glowMaterial, trs, G, mergeParts, shade, buildObject, disposeObject } from '../render/Build.js';
import { woodTexture, textSprite, signTexture, drawFace } from '../render/Materials.js';
import { rasterScale, texelsFor } from '../render/Renderer.js';
import { detectorBuilder, shovelBuilder, washerBuilder } from './Tools.js';
import { buildCharacter, freezeCharacter, PALETTES } from './Character.js';
import { WATER_Y } from './Water.js';
// Цены на ценниках в мире — ТЕМ ЖЕ форматтером, что и в интерфейсе. Здесь была
// своя копия fmtShort с другим порогом сокращения: fmtGold переходит на «k» с
// десяти тысяч, а она — с тысячи. Стальная лопата стоила «1.6k¢» на стойке и
// «1600¢» в магазине, и игрок видел на одной вещи два разных числа.
import { t, fmtGold as fmtShort } from '../i18n/ru.js';
import { DETECTORS, SHOVELS, SPRAYS } from '../data/gear.js';

const WOOD = 0xb5793a;
const WOOD_D = 0x8a5a28;
const DECK = 0xc08a4a;
const POST = 0x9a6634;
const ROPE = 0xf0ece0;
/** Цвета портретов на метках соседских участков — по одному на настил */
const NEIGHBOR_HUES = ['#3fa9f5', '#4fd06a', '#f5a623', '#a55be8', '#f0574a'];

/**
 * Скруглённый прямоугольник — только путь, без заливки.
 * Не ctx.roundRect(): его нет в вебвью Яндекс.Игр на старых Android.
 */
function roundRect(g, x, y, w, h, r) {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + k, y);
  g.arcTo(x + w, y, x + w, y + h, k);
  g.arcTo(x + w, y + h, x, y + h, k);
  g.arcTo(x, y + h, x, y, k);
  g.arcTo(x, y, x + w, y, k);
  g.closePath();
}

export const LAYOUT = {
  digLine: -50,          // северный канат — граница зоны раскопок
  digSouth: 34,          // южный канат: за ним пляж уже пустой, идём к кораблю
  // Зона раскопок целиком. Клады кладутся только сюда, и по ней же ходят
  // соседи: раньше это был весь остров южнее каната, и между двумя находками
  // игрок шёл дольше, чем копал.
  dig: { x0: -48, x1: 48, z0: -44, z1: 30 },
  shopRow: -62,
  cleanRow: -77,
  plot: { cx: 44, cz: -88, w: 26, d: 26 },
  // Корабль на ЮЖНОМ берегу — на другом конце пляжа от участков. Дорога к
  // новым островам должна проходить через всю зону раскопок: так отплытие
  // ощущается сборами в путь, а не шагом за угол.
  travel: { x: 4, z: 66 },
  // Доска почёта у восточного края пляжа: щиты стоят в ряд лицом к посёлку,
  // видны почти отовсюду и не перегораживают ни одну дорогу.
  board: { x: 64, z: -8 },
  sell: { x: 18, z: -62 },
  // Коллекционер стоит во ВТОРОМ ряду рынка, ровно напротив прохода между
  // стойкой лопат и прилавком со спреями: игрок, идущий с раскопок за
  // покупками, упирается в его павильон взглядом, а не находит случайно.
  collector: { x: -17, z: -68 },
  // Смотритель заданий — у самого схода с участка (лестница в x 41…47), с
  // западной стороны, зеркально тумбе апгрейдов. Спустился с витрины — и он
  // уже перед тобой.
  quests: { x: 33, z: -66 },
  gearHut: { x: -46, z: -66 },
  detRack: { x: -64, z: -58 },
  shvRack: { x: -30, z: -58 },
  sprayRack: { x: -6, z: -58 },
  // Тумба апгрейдов стоит СБОКУ от лестницы (марш занимает x 41…47): по центру
  // её круглый коллайдер перекрывал вход на участок, и идущий строго на север
  // игрок упирался в него насмерть — обойти можно было только вслепую вбок.
  plotShop: { x: 53, z: -67 },
};

export class Structures {
  constructor(scene, zone) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.interactables = [];
    this.blocked = [];
    this.colliders = [];       // {x,z,r} круговые препятствия
    this.platforms = [];       // {x0,x1,z0,z1,y} — по ним можно ходить над водой
    this.podiums = [];         // {x,y,z}
    this.botStands = [];       // участки соседей — см. neighbourPlots()
    this.benches = [];
    this.labels = [];
    this.vendors = [];

    this.b = new Builder();
    this.woodTex = woodTexture(0xffffff, 0x6b4520, 4);

    this.isHub = !!zone.hub;
    if (this.isHub) this._buildHub(); else this._buildOutpost();

    this._computeLanes();
    this._finish();
  }

  // ── СБОРКА ────────────────────────────────────────────────────────────────
  _finish() {
    const mats = {
      v: vcMaterial(),
      wood: new THREE.MeshLambertMaterial({ map: this.woodTex, vertexColors: true }),
      rope: vcMaterial(),
      glow: glowMaterial(),
    };
    for (const [key, parts] of this.b.groups) {
      const geo = mergeParts(parts);
      const mesh = new THREE.Mesh(geo, mats[key] || mats.v);
      mesh.castShadow = key !== 'glow';
      mesh.receiveShadow = key !== 'glow';
      this.group.add(mesh);
    }
    this.b.clear();
  }

  /** Парящая надпись над точкой интереса. Всегда с проверкой глубины: раньше
   *  надписи рисовались поверх всего и «ОСТРОВА» с другого конца пляжа висели
   *  прямо на витрине магазина. */
  /**
   * Парящая надпись над точкой интереса — рисуется поверх геометрии, но
   * ГАСНЕТ с расстоянием. Раньше выбор был плохой в обе стороны: без проверки
   * глубины «ОСТРОВА» с другого конца пляжа висели прямо на витрине магазина,
   * а с проверкой дальние вывески наполовину прятались за ближними щитами.
   */
  /** dist — с какого расстояния подпись читают; см. texelsFor() в Renderer.js.
   *  По умолчанию десять метров: столько до камеры, когда игрок подошёл к
   *  продавцу вплотную. Вывескам, которые задраны высоко и работают ориентиром
   *  издалека, ставят больше — холст растёт квадратом, и требовать от них
   *  резкости в упор незачем. */
  _label(text, x, y, z, color, size = 1.8, sway = true, dist = 10, near = 30, far = 58) {
    const s = textSprite(text, { color, worldH: size, dist, italic: true });
    s.position.set(x, y, z);
    s.scale.set(size * s.userData.aspect, size, 1);
    s.renderOrder = 800;
    s.material.depthTest = false;
    this.group.add(s);
    // по умолчанию гаснут довольно рано: иначе вывеска с дальнего конца пляжа
    // висит поверх ближнего щита и читается как его подпись. Надписям-ориентирам
    // (задраны высоко, ничего не заслоняют) передают свои near/far.
    this.labels.push({ s, sway, near, far });
    return s;
  }

  _priceTag(text, x, y, z, scale = 0.62) {
    // ценник читают вплотную к стойке — восемь метров до камеры
    const s = textSprite(text, {
      color: '#ffdf62', worldH: scale, dist: 8,
      pill: 'rgba(9,26,38,.86)', pillEdge: 'rgba(255,216,74,.55)',
    });
    s.position.set(x, y, z);
    s.scale.set(scale * s.userData.aspect, scale, 1);
    s.renderOrder = 800;
    this.group.add(s);
    // ценники нужны только вблизи — издалека это просто мусор в кадре
    this.labels.push({ s, sway: false, near: 22, far: 40 });
    return s;
  }

  /**
   * Вывеска с текстом, ЗАПЕЧЁННЫМ в текстуру щита.
   *
   * Раньше подпись стойки была спрайтом-билбордом поверх доски: при взгляде
   * сбоку она съезжала с щита, а тёмная обводка сливалась с его фоном — слово
   * читалось с трудом. Теперь текст живёт прямо на плоскости щита.
   */
  _plate(text, x, y, z, w, h, opts = {}) {
    const b = this.b;
    const ry = opts.ry || 0;
    const sx = Math.sin(ry), cx = Math.cos(ry);
    b.box(opts.frame ?? 0x101f2b, x, y, z, w, h, 0.24, 0, ry, 0, 'v');
    b.box(opts.face ?? 0x2c4a63, x + sx * 0.115, y, z + cx * 0.115, w - 0.26, h - 0.26, 0.05, 0, ry, 0, 'v');
    // золотая кромка сверху — щит перестаёт быть просто тёмным пятном
    b.box(opts.trim ?? 0xffd84a, x + sx * 0.13, y + h / 2 - 0.10, z + cx * 0.13,
      w - 0.34, 0.07, 0.04, 0, ry, 0, 'v');

    const aspect = w / h;
    const tex = signTexture(text, 512, Math.round(512 / aspect), {
      color: opts.color || '#ffe884', stroke: '#0a1c28', padX: 0.06, padY: 0.16,
    });
    const geo = new THREE.PlaneGeometry(w - 0.34, h - 0.30);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x + sx * 0.19, y, z + cx * 0.19);
    m.rotation.y = ry;
    m.renderOrder = 3;
    this.group.add(m);
    if (opts.twoSided) {
      const back = new THREE.Mesh(geo, mat);
      back.position.set(x - sx * 0.19, y, z - cx * 0.19);
      back.rotation.y = ry + Math.PI;
      back.renderOrder = 3;
      this.group.add(back);
    }
    return m;
  }

  /**
   * Метка участка: крупный значок над настилом.
   *
   * Свой участок помечен домиком, соседский — портретом хозяина и его ником.
   * Подписи текстом («ВАШ УЧАСТОК») с десяти метров сливались в одинаковые
   * жёлтые полоски, и разобрать, чей перед тобой настил, можно было только
   * подойдя вплотную. Значок читается через весь пляж и сразу говорит, к кому
   * ты идёшь в гости.
   */
  plotMarker(x, z, opts) {
    // Метка — ориентир на весь пляж, а не подпись: её читают метров с двадцати,
    // и требовать резкости в упор незачем — холст растёт квадратом расстояния.
    const S = texelsFor(6.0, 18);
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const draw = (o) => this._drawPlotMarker(c, o);
    draw(opts);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, depthTest: false, depthWrite: false,
    }));
    const size = opts.home ? 6.0 : 5.2;
    s.position.set(x, opts.y || 13.5, z);
    s.scale.set(size, size, 1);
    s.renderOrder = 790;
    s.userData.redraw = (o) => { draw(o); tex.needsUpdate = true; };
    this.group.add(s);
    // видно почти через весь пляж: это ориентир, а не подпись
    this.labels.push({ s, sway: false, near: 110, far: 150 });
    return s;
  }

  /**
   * Ники и внешности соседей приходят снаружи — подставляем в готовые метки.
   * @param lookOf (i) => look из world/Bots.js, чтобы портрет совпал с самим
   *   соседом. Функция, а не готовый список: на низком качестве соседей
   *   заспавнено меньше, чем настилов, а портрет нужен над каждым.
   */
  setPlotOwners(list, lookOf) {
    for (const st of this.botStands || []) {
      const e = list && list[st.markerIndex];
      if (!st.marker || !e) continue;
      st.marker.userData.redraw({
        nick: e.nick,
        color: NEIGHBOR_HUES[st.markerIndex % NEIGHBOR_HUES.length],
        look: lookOf ? lookOf(st.markerIndex) : null,
      });
    }
  }

  _drawPlotMarker(c, opts) {
    // Координаты ниже набраны для холста 256×256 — держим эту систему,
    // а плотность самого холста берём из rasterScale().
    const S = 256;
    const g = c.getContext('2d');
    const cx = S / 2;
    g.setTransform(c.width / S, 0, 0, c.width / S, 0, 0);
    g.clearRect(0, 0, S, S);

    if (opts.home) {
      // домик: крыша щитом и золотая заливка — «здесь ты хозяин»
      g.lineJoin = 'round';
      g.lineWidth = 16;
      g.strokeStyle = '#0a1c28';
      g.beginPath();
      g.moveTo(cx, 44); g.lineTo(S - 34, 128); g.lineTo(S - 74, 128);
      g.lineTo(S - 74, 206); g.lineTo(74, 206); g.lineTo(74, 128); g.lineTo(34, 128);
      g.closePath();
      g.stroke();
      const grd = g.createLinearGradient(0, 40, 0, 210);
      grd.addColorStop(0, '#ffe884'); grd.addColorStop(1, '#f0a81c');
      g.fillStyle = grd;
      g.fill();
      return;
    }
    this._drawAvatar(g, cx, opts);

    // ник под портретом
    g.font = '900 34px "Trebuchet MS", Verdana, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = 9;
    g.strokeStyle = '#0a1c28';
    const nick = '@' + String(opts.nick || '').slice(0, 12);
    g.strokeText(nick, cx, 216);
    g.fillStyle = '#eaf6ff';
    g.fillText(nick, cx, 216);
  }

  /**
   * ПОРТРЕТ СОСЕДА НА МЕТКЕ УЧАСТКА.
   *
   * Раньше здесь рисовалась одна и та же схематичная рожица: круг в цвет из
   * пятицветной палитры участков, бежевое полукружие вместо головы, две точки и
   * дуга. Узнать в ней конкретного соседа было нельзя — а метка ровно для этого
   * и висит: игрок видит с другого конца пляжа, к кому идёт в гости.
   *
   * Теперь это бюст по ЕГО СОБСТВЕННОЙ внешности: кожа, футболка со светлой
   * планкой на груди, причёска своего типа и цвета, головной убор и то самое
   * лицо из общего атласа (render/Materials.js), с которым он ходит по пляжу.
   *
   * Кольцо вокруг остаётся в цвете участка: две одинаковые футболки на соседних
   * настилах — обычное дело, а различать участки надо всегда.
   */
  _drawAvatar(g, cx, opts) {
    const look = opts.look;
    const hex = (n) => '#' + (n >>> 0).toString(16).padStart(6, '0');
    const hue = opts.color || '#3fa9f5';
    const skin = look ? hex(look.skin) : '#f3cf9c';
    const shirt = look ? hex(look.shirt) : hue;
    const CY = 100;

    // кант и кольцо в цвет участка
    g.beginPath(); g.arc(cx, CY, 86, 0, 6.283); g.fillStyle = '#0a1c28'; g.fill();
    g.beginPath(); g.arc(cx, CY, 80, 0, 6.283); g.fillStyle = hue; g.fill();

    g.save();
    g.beginPath(); g.arc(cx, CY, 72, 0, 6.283); g.clip();
    // фон — тот же цвет участка, но высветленный: тёмный силуэт на насыщенном
    // круге сливался в пятно
    const bg = g.createLinearGradient(0, CY - 72, 0, CY + 72);
    bg.addColorStop(0, 'rgba(255,255,255,.86)');
    bg.addColorStop(1, 'rgba(255,255,255,.42)');
    g.fillStyle = hue; g.fillRect(cx - 72, CY - 72, 144, 144);
    g.fillStyle = bg; g.fillRect(cx - 72, CY - 72, 144, 144);

    const HW = 82, HT = 62;                     // голова: размер и верх
    const hx0 = cx - HW / 2;
    // плечи и грудь
    g.fillStyle = shirt;
    roundRect(g, cx - 58, 150, 116, 62, 22); g.fill();
    g.fillStyle = look ? hex(shade(look.shirt, 1.14)) : '#ffffff';
    roundRect(g, cx - 24, 150, 48, 24, 8); g.fill();
    // шея
    g.fillStyle = look ? hex(shade(look.skin, 0.94)) : '#e0b98a';
    roundRect(g, cx - 15, 134, 30, 20, 6); g.fill();

    if (look) this._drawHair(g, look, hx0, HT, HW, hex, 'back');
    // голова — скруглённый квадрат: сосед в игре кубический, круг бы соврал
    g.fillStyle = skin;
    roundRect(g, hx0, HT, HW, HW, 18); g.fill();
    if (look) this._drawHair(g, look, hx0, HT, HW, hex, 'front');

    // лицо из общего атласа — ровно то же, что на самом соседе
    g.save();
    g.translate(hx0 + HW * 0.03, HT + HW * 0.03);
    drawFace(g, HW * 0.94, look ? look.face : 0);
    g.restore();

    if (look && look.hat) this._drawHat(g, look, hx0, HT, HW, hex);
    g.restore();
  }

  /** Причёска по тем же четырём типам, что и у объёмного соседа */
  _drawHair(g, look, x0, y0, w, hex, layer) {
    const c = hex(look.hair);
    const st = look.hairStyle;
    g.fillStyle = c;
    if (layer === 'back') {
      // затылок и всё, что должно уходить ЗА голову
      if (st === 'bun') { g.beginPath(); g.arc(x0 + w / 2, y0 - 6, 20, 0, 6.283); g.fill(); }
      if (st === 'bob') { roundRect(g, x0 - 9, y0 + 6, w + 18, 82, 16); g.fill(); }
      if (st === 'spike') {
        for (let i = 0; i < 5; i++) {
          const px = x0 + 8 + (w - 16) * (i / 4);
          g.beginPath();
          g.moveTo(px - 13, y0 + 12); g.lineTo(px, y0 - 26); g.lineTo(px + 13, y0 + 12);
          g.closePath(); g.fill();
        }
      }
      return;
    }
    // шапка волос поверх лба — общая для всех типов
    roundRect(g, x0 - 4, y0 - 12, w + 8, 40, 16); g.fill();
    if (st === 'short') for (const s of [-1, 1]) {
      roundRect(g, x0 + (s < 0 ? -4 : w - 8), y0 + 14, 12, 34, 5); g.fill();
    }
  }

  /** Головной убор: те же три типа, что и в world/Bots.js */
  _drawHat(g, look, x0, y0, w, hex) {
    const c = look.hatColor;
    if (look.hat === 'cap') {
      g.fillStyle = hex(c);
      roundRect(g, x0 - 5, y0 - 30, w + 10, 44, 16); g.fill();
      g.fillStyle = hex(shade(c, 0.85));
      roundRect(g, x0 - 12, y0 + 6, w + 24, 15, 7); g.fill();
    } else if (look.hat === 'straw') {
      g.fillStyle = '#f0dda4';
      roundRect(g, x0 + w * 0.2, y0 - 30, w * 0.6, 42, 12); g.fill();
      g.fillStyle = '#e4cf93';
      g.beginPath(); g.ellipse(x0 + w / 2, y0 + 8, w * 0.86, 15, 0, 0, 6.283); g.fill();
    } else if (look.hat === 'beanie') {
      g.fillStyle = hex(c);
      roundRect(g, x0 - 6, y0 - 28, w + 12, 48, 18); g.fill();
      g.fillStyle = hex(shade(c, 0.86));
      roundRect(g, x0 - 9, y0 + 4, w + 18, 18, 8); g.fill();
    }
  }

  /**
   * ЗНАЧОК «ЕСТЬ ЧТО ЗАБРАТЬ» над НПС.
   *
   * Пока каталог и задания жили в углу экрана, у «Магазина» рядом висел красный
   * восклицательный знак, и его было видно всегда. Человек на пляже так не
   * работает: игрок просто не пойдёт к нему проверять. Значок возвращает эту
   * подсказку в мир — золотая табличка над крышей, заметная с полпляжа и
   * гаснущая, как только забирать нечего.
   */
  _badge(x, y, z) {
    const S = 128;
    const k = texelsFor(1.7, 10) / S;    // 1.7 м — размер значка в мире
    const c = document.createElement('canvas');
    c.width = c.height = Math.round(S * k);
    const g = c.getContext('2d');
    g.setTransform(k, 0, 0, k, 0, 0);
    const x0 = 27, y0 = 10, w = 74, h = 100, r = 22;
    g.lineJoin = 'round';
    g.lineWidth = 15;
    g.strokeStyle = '#0a1c28';
    g.beginPath();
    g.moveTo(x0 + r, y0);
    g.arcTo(x0 + w, y0, x0 + w, y0 + h, r);
    g.arcTo(x0 + w, y0 + h, x0, y0 + h, r);
    g.arcTo(x0, y0 + h, x0, y0, r);
    g.arcTo(x0, y0, x0 + w, y0, r);
    g.closePath();
    g.stroke();
    const grd = g.createLinearGradient(0, y0, 0, y0 + h);
    grd.addColorStop(0, '#fff6c4');
    grd.addColorStop(0.55, '#ffd84a');
    grd.addColorStop(1, '#e39a12');
    g.fillStyle = grd;
    g.fill();
    g.fillStyle = '#0a1c28';
    g.beginPath();
    g.moveTo(56, 26); g.lineTo(72, 26); g.lineTo(69, 74); g.lineTo(59, 74);
    g.closePath();
    g.fill();
    g.beginPath(); g.arc(64, 90, 8.5, 0, 6.283); g.fill();

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, depthTest: false, depthWrite: false,
    }));
    s.position.set(x, y, z);
    s.scale.set(1.7, 1.7, 1);
    s.renderOrder = 795;
    s.visible = false;
    this.group.add(s);
    const entry = { s, sway: false, near: 52, far: 82, on: false, pulse: 1.7 };
    this.labels.push(entry);
    return entry;
  }

  /** Зажечь значки над коллекционером и смотрителем заданий */
  setAlerts(collection, tasks) {
    if (this.collectorBadge) this.collectorBadge.on = !!collection;
    if (this.questBadge) this.questBadge.on = !!tasks;
  }

  /**
   * Продавец за прилавком. Фигура сразу ЗАПЕКАЕТСЯ в один меш: она не
   * анимируется, а по частям стоила от 13 до 56 вызовов отрисовки на человека
   * — см. freezeCharacter() в world/Character.js.
   */
  _vendor(pal, x, y, z, ry) {
    const c = freezeCharacter(buildCharacter(pal));
    c.position.set(x, y, z);
    c.rotation.y = ry;
    this.group.add(c);
    this.vendors.push(c);
    return c;
  }

  _interact(type, x, z, r, key, data) {
    this.interactables.push({ type, x, z, r, key, data });
  }

  _block(x, z, r) { this.blocked.push({ x, z, r }); }
  /** Круглое препятствие — только для по-настоящему круглых объектов */
  _collide(x, z, r) { this.colliders.push({ x, z, r }); this._block(x, z, r + 2); }
  /** Прямоугольное препятствие: прилавки, будки, стойки */
  _collideBox(x, z, w, d) {
    this.colliders.push({ x, z, w, d });
    this._block(x, z, Math.max(w, d) / 2 + 2);
  }

  /**
   * ПРОХОДЫ СКВОЗЬ РЯДЫ ПОСТРОЕК — считаются по фактическим коробкам.
   *
   * Раньше координаты проходов лежали списком в world/Bots.js: «щели между
   * стойками на -52, -17, 7.5 и 30». Список был верен на момент, когда его
   * написали, а потом павильон коллекционера переехал ровно на -17, а пост
   * заданий — ровно на 30. Два прохода из четырёх оказались ВНУТРИ построек:
   * сосед честно шёл в стену, там его разворачивал обход, срабатывал сторож
   * буксования, маршрут строился заново — и так по кругу. Со стороны это и
   * выглядит как «боты задевают постройки и застревают».
   *
   * Теперь проходов нет в коде вовсе: берём коробки ряда, складываем занятые
   * ими отрезки по X, а проходы — это то, что осталось. Любая перестановка
   * лавок автоматически переставляет и маршруты.
   *
   * Рядов ДВА: торговый (лавки и стойки) и верстаки для чистки. Верстаки в
   * прежней схеме не учитывались вовсе, хотя стоят сплошной стеной от -12 до
   * +12 ровно на дороге от рынка к участкам.
   */
  _computeLanes() {
    const R = 0.85;                 // полширины плеч плюс запас на расталкивание
    const X0 = -78, X1 = 78;        // за этими границами пляж уже кончается
    const ROWS = [[-54, -73.5], [-74, -81]];
    this.lanes = [];
    for (const [zs, zn] of ROWS) {
      let z0 = Infinity, z1 = -Infinity;
      const spans = [];
      for (const c of this.colliders) {
        const hd = c.w !== undefined ? c.d / 2 : c.r;
        const hw = c.w !== undefined ? c.w / 2 : c.r;
        if (c.z + hd < zn || c.z - hd > zs) continue;      // не из этого ряда
        z0 = Math.min(z0, c.z - hd); z1 = Math.max(z1, c.z + hd);
        spans.push([c.x - hw - R, c.x + hw + R]);
      }
      if (!spans.length) continue;
      spans.sort((a, b) => a[0] - b[0]);
      // Щели храним ОТРЕЗКАМИ, а не серединами. Верстаки занимают всего
      // -12…+12, и «середина щели» отправляла бы соседа в обход на x = -45,
      // хотя пройти можно в двух метрах от края. Точку в щели выбирает уже
      // маршрут — ту, что ближе к его собственной линии.
      const gaps = [];
      let cur = X0;
      for (const [a, b] of spans) {
        if (a - cur >= 1.8) gaps.push([cur, Math.min(a, X1)]);
        cur = Math.max(cur, b);
      }
      if (X1 - cur >= 1.8) gaps.push([cur, X1]);
      if (gaps.length) this.lanes.push({ zN: z0, zS: z1, gaps });
    }
    // с юга на север — в этом порядке соседи их и пересекают
    this.lanes.sort((a, b) => b.zS - a.zS);
  }

  // ── ХАБ ───────────────────────────────────────────────────────────────────
  _buildHub() {
    this.ropeLine(LAYOUT.digLine);

    this.gearShop();
    this.sprayShop();
    this.sellStand();
    this.collectorHut(LAYOUT.collector.x, LAYOUT.collector.z);
    this.questPost(LAYOUT.quests.x, LAYOUT.quests.z);
    this.cleaningArea(0, LAYOUT.cleanRow, 3);
    this.plotDeck();
    this.neighbourPlots();
    this.ropeLine(LAYOUT.digSouth, 116);
    this.travelShip(LAYOUT.travel.x, LAYOUT.travel.z);
    this.leaderBoards(LAYOUT.board.x, LAYOUT.board.z);
    this.decorSigns();

    // Дорога от посёлка к кораблю пересекает весь пляж — держим её свободной
    // от пальм, иначе указатель на острова теряется в кронах.
    for (let i = 0; i <= 6; i++) {
      const k = i / 6;
      this._block(LAYOUT.travel.x * k, -46 + (LAYOUT.travel.z + 6 + 46) * k, 8);
    }
  }

  // ── ФОРПОСТ (остальные зоны) ──────────────────────────────────────────────
  /**
   * Коллекционер и смотритель заданий есть и здесь. Каталог с заданиями ушли из
   * кнопок к людям — и если этих людей нет на восьми островах из девяти, игрок,
   * ушедший копать на «Ледяную гавань», не может ни забрать ежедневку, ни
   * посмотреть, чего ему не хватает в каталоге, пока не сплавает домой. Оба
   * встают рядом с лагерем: коллекционер у скупщика, смотритель у верстаков.
   */
  _buildOutpost() {
    this.ropeLine(LAYOUT.digLine);
    this.ropeLine(LAYOUT.digSouth, 116);
    this.cleaningArea(-6, LAYOUT.cleanRow, 2);
    this.sellStand(24, -70);
    this.collectorHut(38, -62);
    this.questPost(-24, -66);
    this.travelShip(0, 62);
  }

  // ── ЭЛЕМЕНТЫ ──────────────────────────────────────────────────────────────

  /** Тонкая канатная линия-граница на песке */
  ropeLine(z, width = 210) {
    const b = this.b;
    const half = width / 2;
    for (let x = -half; x <= half; x += 8) {
      b.cyl(WOOD_D, x, 0.5, z, 0.09, 1.0, 6, 0, 0, 0, 'v');
    }
    b.box(0x9a6a34, 0, 0.92, z, width, 0.09, 0.09, 0, 0, 0, 'v');
  }

  /** Настил из досок с опорами. Возвращает верхнюю Y. */
  deck(cx, cz, w, d, y = 0.55, plankW = 1.0, colorA = DECK, colorB = 0xb07c40) {
    const b = this.b;
    const n = Math.round(d / plankW);
    const pw = d / n;
    for (let i = 0; i < n; i++) {
      const z = cz - d / 2 + pw * (i + 0.5);
      b.box(i % 2 ? colorA : colorB, cx, y, z, w, 0.22, pw * 0.94, 0, 0, 0, 'wood');
    }
    // опоры
    const legs = [];
    for (let ax = -1; ax <= 1; ax += 2) {
      for (let az = -1; az <= 1; az += 2) {
        legs.push([cx + ax * (w / 2 - 0.9), cz + az * (d / 2 - 0.9)]);
      }
    }
    if (w > 18) { legs.push([cx, cz - d / 2 + 0.9]); legs.push([cx, cz + d / 2 - 0.9]); }
    if (d > 18) { legs.push([cx - w / 2 + 0.9, cz]); legs.push([cx + w / 2 - 0.9, cz]); }
    const bottom = WATER_Y - 1.6;
    for (const [lx, lz] of legs) {
      b.box(POST, lx, (y + bottom) / 2, lz, 0.55, y - bottom, 0.55, 0, 0, 0, 'wood');
    }
    return y + 0.11;
  }

  /**
   * Лестница-марш от кромки настила к берегу.
   *
   * Настилы стоят на воде, и их южный край приходится ровно на линию прибоя —
   * туда игрока не пускает отступ от воды. Поэтому марш обязан доводить до
   * СУХОГО песка целиком: прежние три ступеньки обрывались на полпути, дальше
   * игрок шёл по воздуху на высоте помоста и упирался в невидимый край
   * платформы посреди пляжа.
   *
   * @returns {number} z, на котором марш заканчивается
   */
  stairs(cx, z0, width, run, topY, steps = 6) {
    const b = this.b;
    const sd = run / steps;
    for (let i = 0; i < steps; i++) {
      const sy = topY * (1 - (i + 1) / steps);
      b.box(i % 2 ? DECK : 0xb07c40, cx, sy, z0 + sd * (i + 0.5),
        width, 0.22, sd * 1.02, 0, 0, 0, 'wood');
    }
    return z0 + run;
  }

  /** Канатный забор по периметру прямоугольника (можно пропустить сторону) */
  ropeFence(cx, cz, w, d, y, skip = null) {
    const b = this.b;
    const pts = [];
    const step = 3.2;
    const push = (x0, z0, x1, z1, side) => {
      if (skip === side) return;
      const len = Math.hypot(x1 - x0, z1 - z0);
      const n = Math.max(2, Math.round(len / step));
      for (let i = 0; i <= n; i++) {
        const tt = i / n;
        pts.push([x0 + (x1 - x0) * tt, z0 + (z1 - z0) * tt, side, i, n]);
      }
      // канаты
      for (let k = 0; k < 2; k++) {
        const yy = y + 0.55 + k * 0.42;
        const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
        const ang = Math.atan2(z1 - z0, x1 - x0);
        b.box(ROPE, mx, yy, mz, len, 0.075, 0.075, 0, -ang, 0, 'v');
      }
    };
    const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2;
    push(x0, z0, x1, z0, 'n');
    push(x1, z0, x1, z1, 'e');
    push(x1, z1, x0, z1, 's');
    push(x0, z1, x0, z0, 'w');
    for (const [px, pz] of pts) {
      b.box(POST, px, y + 0.55, pz, 0.24, 1.15, 0.24, 0, 0, 0, 'wood');
    }
  }

  /** Магазин снаряжения: будка + стойки детекторов и лопат */
  gearShop() {
    const b = this.b;
    const H = LAYOUT.gearHut;
    this.hut(H.x, H.z, 0);
    this._vendor(PALETTES.vendorGear, H.x, 0.45, H.z - 0.6, 0);
    this._interact('shopGear', H.x, H.z + 3.2, 4.2, 'pShopGear');
    this._collideBox(H.x, H.z - 0.4, 8.8, 4.4);
    this._label(t('lblEquipment'), H.x, 9.4, H.z, '#7dff5a', 2.2);

    // стойка детекторов
    const D = LAYOUT.detRack;
    this.rack(D.x, D.z, 8, 2.4, t('shopDetectors'));
    for (let i = 1; i < DETECTORS.length; i++) {
      const x = D.x - 8.4 + (i - 1) * 2.4;
      this.detectorModel(DETECTORS[i], x, 2.72, D.z, -0.22);
      this._priceTag(fmtShort(DETECTORS[i].cost), x, 3.34, D.z, 0.72);
    }
    this._interact('shopGear', D.x, D.z + 2.4, 4.5, 'pShopGear', { tab: 'detector' });

    // стойка лопат
    const S = LAYOUT.shvRack;
    this.rack(S.x, S.z, 8, 2.4, t('shopShovels'));
    for (let i = 1; i < SHOVELS.length; i++) {
      const x = S.x - 8.4 + (i - 1) * 2.4;
      this.shovelModel(SHOVELS[i], x, 2.86, S.z, 0.14);
      this._priceTag(fmtShort(SHOVELS[i].cost), x, 3.34, S.z, 0.72);
    }
    this._interact('shopGear', S.x, S.z + 2.4, 4.5, 'pShopGear', { tab: 'shovel' });
  }

  /** Прилавок со спреями */
  sprayShop() {
    const b = this.b;
    const P = LAYOUT.sprayRack;
    // тумба
    b.box(0x8f9aa4, P.x, 0.55, P.z, 15, 1.1, 2.4, 0, 0, 0, 'v');
    b.box(0x7a858e, P.x, 0.12, P.z, 15.3, 0.24, 2.6, 0, 0, 0, 'v');
    b.box(0x4fc95f, P.x, 1.16, P.z, 15.2, 0.14, 2.6, 0, 0, 0, 'v');
    b.box(0x3aa84c, P.x, 1.24, P.z + 1.28, 15.2, 0.16, 0.10, 0, 0, 0, 'v');
    for (let i = 1; i < SPRAYS.length; i++) {
      const x = P.x - 6.2 + (i - 1) * 2.1;
      this.sprayModel(SPRAYS[i], x, 1.24, P.z);
      this._priceTag(fmtShort(SPRAYS[i].cost), x, 3.0, P.z, 0.72);
    }
    // вывеска на стойках позади прилавка
    for (const sx of [-3.4, 3.4]) {
      b.box(0x6f7c86, P.x + sx, 2.5, P.z - 1.5, 0.20, 5.0, 0.20, 0, 0, 0, 'v');
    }
    this._plate(t('shopSprays').toUpperCase(), P.x, 4.55, P.z - 1.5, 7.4, 1.24);
    this._vendor(PALETTES.vendorSpray, P.x + 9.4, 0, P.z - 0.4, Math.PI);
    this._interact('shopSpray', P.x, P.z + 2.6, 4.5, 'pShopSpray');
    this._collideBox(P.x, P.z, 15.6, 2.9);
    this._label(t('lblSprays'), P.x, 7.4, P.z - 1.5, '#7fe8ff', 1.35);
  }

  /** Прилавок скупщика */
  sellStand(px, pz) {
    const b = this.b;
    const x = px ?? LAYOUT.sell.x;
    const z = pz ?? LAYOUT.sell.z;
    // тумба
    b.box(WOOD, x, 0.7, z, 8.4, 1.4, 3.2, 0, 0, 0, 'wood');
    b.box(WOOD_D, x, 1.48, z, 9.0, 0.2, 3.6, 0, 0, 0, 'wood');
    // столбы навеса
    for (const sx of [-3.8, 3.8]) {
      b.box(WOOD_D, x + sx, 2.6, z - 1.3, 0.34, 4.0, 0.34, 0, 0, 0, 'wood');
    }
    // полосатый навес
    const stripes = 9;
    for (let i = 0; i < stripes; i++) {
      const w = 9.6 / stripes;
      b.box(i % 2 ? 0xffd84a : 0xfbf7ef, x - 4.8 + w * (i + 0.5), 4.75, z - 0.5, w * 0.98, 0.34, 4.4, -0.06, 0, 0, 'v');
    }
    // Приступок за прилавком. Скупщик стоял на z - 1.6 — это ровно задняя
    // плоскость тумбы, поэтому ноги оказывались внутри неё, а крышка резала
    // фигуру по пояс. Теперь он стоит ПОЗАДИ прилавка на ступеньке: ничего не
    // пересекается, а из-за стойки видно грудь и голову, а не одну макушку.
    b.box(WOOD_D, x, 0.25, z - 2.15, 4.2, 0.5, 1.1, 0, 0, 0, 'wood');
    this._vendor(PALETTES.vendorSell, x, 0.5, z - 2.3, 0);
    this._interact('sell', x, z + 2.4, 4.2, 'pSell');
    this._collideBox(x, z - 0.6, 9.4, 4.6);
    this.sellPoint = { x: x - 2.6, z: z + 3.4 };   // куда подходят соседи сдавать находки
    this._label(t('lblSell'), x, 7.4, z, '#ffd84a', 2.0);
  }

  /**
   * ПАВИЛЬОН КОЛЛЕКЦИОНЕРА — вход в каталог находок.
   *
   * Каталог был кнопкой в углу экрана: её открывали один раз и забывали, потому
   * что кнопка ничего не обещает. Павильон обещает: под навесом стоят три
   * витрины с подсветкой, на полках позади — то, что игрок ещё не находил, а за
   * прилавком человек, которому эти вещи явно нужны.
   *
   * Вся геометрия считана от помоста и от высоты столбов: столбы кончаются ровно
   * на нижней кромке ската, боковые стенки — на десять сантиметров ниже него.
   * Поднять столбы выше 2.9 нельзя, углы тут же проткнут крышу.
   */
  collectorHut(x, z) {
    const b = this.b;
    const W = 11.5, D = 7;
    const deckY = 0.44;
    const HX = W / 2 - 0.5, HZ = D / 2 - 0.4;
    const frontZ = z + D / 2 - 0.55;

    // помост с кромкой
    b.box(DECK, x, deckY / 2, z, W, deckY, D, 0, 0, 0, 'wood');
    b.box(WOOD_D, x, deckY + 0.07, z, W + 0.5, 0.14, D + 0.5, 0, 0, 0, 'wood');
    // ступенька со стороны берега
    b.box(0xb07c40, x, deckY / 2 - 0.11, z + D / 2 + 0.45, 5.0, deckY * 0.55, 1.0, 0, 0, 0, 'wood');

    // столбы
    const postH = 2.9;
    const eaveY = deckY + postH;                 // 3.34 — верх столбов и низ ската
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        b.box(POST, x + sx * HX, deckY + postH / 2, z + sz * HZ, 0.34, postH, 0.34, 0, 0, 0, 'wood');
      }
    }
    // Задняя стенка из досок — светлее обычного: под скатами она в тени, и на
    // общем WOOD внутренность павильона читалась чёрной дырой.
    const planks = Math.round(W / 1.15);
    for (let i = 0; i < planks; i++) {
      const bx = x - W / 2 + (W / planks) * (i + 0.5);
      b.box(i % 2 ? 0xd6a469 : 0xc2915a, bx, deckY + postH / 2, z - D / 2 + 0.3,
        (W / planks) * 0.96, postH, 0.22, 0, 0, 0, 'wood');
    }
    // боковые стенки — только верх, чтобы витрины было видно насквозь
    for (const sx of [-1, 1]) {
      b.box(WOOD, x + sx * (W / 2 - 0.16), deckY + 2.35, z - 0.5, 0.22, 1.2, 5.0, 0, 0, 0, 'wood');
    }

    /**
     * КРЫША КОНЬКОМ ВДОЛЬ Z — то есть фронтоном к берегу.
     *
     * Сначала конёк шёл поперёк, и передний свес приходился ровно на высоту
     * вывески: щит с названием висел перед прилавком и закрывал собой и
     * витрины, и продавца — снаружи было видно пустую будку с доской. Фронтон
     * решает это разом: подпись уезжает в тимпан на четыре метра, а весь перёд
     * от прилавка до стропил остаётся открытым.
     */
    const pitch = 0.36, slab = 6.9;
    const dx = Math.cos(pitch) * slab / 2;
    const dy = Math.sin(pitch) * slab / 2;
    const ridgeY = eaveY + dy * 2;
    for (const s of [-1, 1]) {
      b.box(s > 0 ? 0x3f8f6a : 0x37805e, x + s * dx, eaveY + dy, z,
        slab, 0.28, D + 1.4, 0, 0, -s * pitch, 'v');
    }
    b.box(0x2c6a4e, x, ridgeY + 0.12, z, 0.9, 0.3, D + 1.5, 0, 0, 0, 'v');
    // тимпан и лобовая балка под ним
    b.poly(WOOD, [[-6.1, 0], [0, 2.30], [6.1, 0]], 0.25, x, eaveY, z + D / 2 + 0.1,
      0, 0, 0, 1, 'wood');
    b.box(WOOD_D, x, eaveY + 0.08, z + D / 2 + 0.42, W + 2.2, 0.32, 0.34, 0, 0, 0, 'wood');

    // Прилавок нарочно невысокий: он стоит на помосте, и при обычных 1.24 м
    // над хозяином оставалась полоска в ладонь — из-за стойки торчала макушка.
    b.box(WOOD, x, deckY + 0.55, frontZ, W - 1.6, 1.10, 0.8, 0, 0, 0, 'wood');
    b.box(WOOD_D, x, deckY + 1.16, frontZ, W - 1.2, 0.18, 1.2, 0, 0, 0, 'wood');

    // ТРИ ВИТРИНЫ на прилавке: корона, жемчужина, амфора — по одной вещи из
    // разных концов каталога, чтобы издалека было видно, чем тут занимаются
    const topY = deckY + 1.25;
    for (let i = 0; i < 3; i++) {
      const cx = x + (i - 1) * 3.2;
      b.box(0x6b4324, cx, topY + 0.12, frontZ, 1.05, 0.24, 0.75, 0, 0, 0, 'wood');
      for (const sx of [-0.46, 0.46]) {
        for (const sz of [-0.3, 0.3]) {
          b.box(0xbcc7d2, cx + sx, topY + 0.74, frontZ + sz, 0.07, 1.0, 0.07, 0, 0, 0, 'v');
        }
      }
      b.box(0xbcc7d2, cx, topY + 1.26, frontZ, 1.08, 0.09, 0.76, 0, 0, 0, 'v');
      const ey = topY + 0.55;
      if (i === 0) {
        b.cyl(0xffd84a, cx, ey, frontZ, 0.26, 0.3, 10, 0, 0, 0, 'glow');
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2;
          b.cone(0xffd84a, cx + Math.cos(a) * 0.23, ey + 0.26, frontZ + Math.sin(a) * 0.23,
            0.07, 0.26, 6, 0, 0, 0, 'glow');
        }
      } else if (i === 1) {
        b.cyl(0x8a5f34, cx, ey - 0.13, frontZ, 0.2, 0.14, 10, 0, 0, 0, 'wood');
        b.sph(0xf2f7ff, cx, ey + 0.2, frontZ, 0.24, 12, 'glow');
      } else {
        b.cyl(0xc98a3c, cx, ey + 0.02, frontZ, 0.24, 0.52, 10, 0, 0, 0, 'v');
        b.cyl(0xc98a3c, cx, ey + 0.36, frontZ, 0.1, 0.22, 8, 0, 0, 0, 'v');
        b.torus(0x8a5f34, cx, ey + 0.1, frontZ, 0.3, 0.05, Math.PI / 2, 0, 0, 12, 6, 'v');
      }
    }

    // полки на задней стенке
    const shelfZ = z - D / 2 + 0.62;
    for (let r = 0; r < 2; r++) {
      const sy = deckY + 1.35 + r * 1.0;
      b.box(WOOD_D, x, sy, shelfZ, W - 2.2, 0.14, 0.5, 0, 0, 0, 'wood');
      for (let i = 0; i < 5; i++) {
        const ix = x - (W - 3.6) / 2 + ((W - 3.6) / 4) * i;
        const c = [0xffd84a, 0x7fe8ff, 0xff8fae, 0x9fe08a, 0xf0f4f8][(i + r) % 5];
        if ((i + r) % 2) b.sph(c, ix, sy + 0.25, shelfZ, 0.17, 8, 'glow');
        else b.box(c, ix, sy + 0.26, shelfZ, 0.3, 0.36, 0.24, 0, 0.4, 0, 'glow');
      }
    }

    // фонари на передних столбах
    for (const sx of [-1, 1]) {
      const lx = x + sx * HX;
      const lz = z + HZ + 0.36;
      b.box(0x6f7c86, lx, deckY + 2.6, z + HZ + 0.18, 0.12, 0.12, 0.44, 0, 0, 0, 'v');
      b.box(0x2a3a44, lx, deckY + 2.56, lz, 0.36, 0.1, 0.36, 0, 0, 0, 'v');
      b.box(0xfff0a8, lx, deckY + 2.3, lz, 0.26, 0.44, 0.26, 0, 0, 0, 'glow');
      b.box(0x2a3a44, lx, deckY + 2.04, lz, 0.34, 0.1, 0.34, 0, 0, 0, 'v');
    }

    // вывеска в тимпане — выше и витрин, и головы продавца
    this._plate(t('colTitle').toUpperCase(), x, eaveY + 0.75, z + D / 2 + 0.24, 5.4, 0.95);

    // Приступок за прилавком — та же уловка, что у скупщика: без него из-за
    // стойки торчала одна макушка. И встаёт он НЕ по центру: ровно за средней
    // витриной хозяина закрывала жемчужина.
    b.box(WOOD_D, x - 1.8, deckY + 0.25, z + 1.5, 3.2, 0.5, 1.5, 0, 0, 0, 'wood');
    this._vendor(PALETTES.vendorCollector, x - 1.8, deckY + 0.5, z + 1.5, 0);
    this._label(t('lblCollector'), x, 8.2, z, '#c9a6ff', 2.0);
    this.collectorBadge = this._badge(x, 6.5, z + 2.4);
    this._interact('collection', x, z + D / 2 + 1.6, 4.6, 'pCollector');
    // Коробка накрывает и ступеньку: без запаса игрок останавливался ровно
    // посреди неё и стоял по щиколотку в досках.
    this._collideBox(x, z + 0.05, W + 0.6, D + 1.2);
    this._block(x, z, 9.5);
  }

  /**
   * ДОСКА ЗАДАНИЙ и её смотритель.
   *
   * Стоит у схода с участка: игрок и так проходит здесь каждый раз, когда несёт
   * находки на витрину. Крупный щит с бумагами читается через полпляжа, а
   * золотой значок над ним загорается, когда есть что забрать, — иначе задания,
   * ушедшие из угла экрана, легко забыть вовсе.
   */
  questPost(x, z) {
    const b = this.b;
    const W = 8.6, D = 5.0;
    const y0 = 0.49;
    const boardZ = z - 1.9;

    // помост
    b.box(DECK, x, 0.2, z, W, 0.4, D, 0, 0, 0, 'wood');
    b.box(WOOD_D, x, 0.42, z, W + 0.4, 0.14, D + 0.4, 0, 0, 0, 'wood');
    b.box(0xb07c40, x, 0.09, z + D / 2 + 0.45, 4.4, 0.22, 1.0, 0, 0, 0, 'wood');

    // щит с объявлениями
    for (const sx of [-1, 1]) {
      b.box(POST, x + sx * 3.5, y0 + 2.3, boardZ, 0.36, 4.6, 0.36, 0, 0, 0, 'wood');
    }
    b.box(0x6f4520, x, y0 + 2.0, boardZ, 7.4, 3.3, 0.3, 0, 0, 0, 'wood');
    b.box(0xa8763f, x, y0 + 2.0, boardZ + 0.1, 6.9, 2.9, 0.14, 0, 0, 0, 'wood');
    // козырёк над щитом: бумага под дождём — это уже не объявление
    b.box(0x8a5a28, x, y0 + 3.95, boardZ + 0.5, 8.0, 0.2, 1.5, -0.26, 0, 0, 'wood');

    // сами бумаги — одна текстура вместо двух десятков плоскостей
    const paper = new THREE.Mesh(
      new THREE.PlaneGeometry(6.4, 2.7),
      new THREE.MeshBasicMaterial({ map: noticeTexture(), transparent: true, depthWrite: false })
    );
    paper.position.set(x, y0 + 2.0, boardZ + 0.2);
    paper.renderOrder = 3;
    this.group.add(paper);

    this._plate(t('tasksTitle').toUpperCase(), x, y0 + 4.35, boardZ, 4.6, 1.02, { twoSided: true });

    // конторка смотрителя: раскрытая книга, чернильница, стопка бумаг
    const dx = x + 1.5;
    b.box(WOOD, dx, y0 + 0.42, z + 0.9, 2.3, 0.84, 1.2, 0, 0, 0, 'wood');
    b.box(WOOD_D, dx, y0 + 0.9, z + 0.9, 2.6, 0.14, 1.4, 0, 0, 0, 'wood');
    for (const sx of [-0.42, 0.42]) {
      b.box(0xf5ecd2, dx + sx, y0 + 1.02, z + 0.9, 0.72, 0.1, 0.86, sx * 0.16, 0, 0, 'v');
    }
    b.box(0x8a2f24, dx, y0 + 0.99, z + 0.9, 0.16, 0.12, 0.9, 0, 0, 0, 'v');
    b.cyl(0x1d3040, dx + 0.95, y0 + 1.05, z + 0.55, 0.11, 0.2, 8, 0, 0, 0, 'v');
    b.box(0xf5ecd2, dx - 0.85, y0 + 1.03, z + 1.35, 0.6, 0.12, 0.8, 0, 0.3, 0, 'v');

    // бочка с трубками карт и фонарь на шесте
    b.cyl(0x8a5f34, x + 3.4, y0 + 0.6, z + 1.3, 0.52, 1.2, 10, 0, 0, 0, 'wood');
    b.cyl(WOOD_D, x + 3.4, y0 + 1.22, z + 1.3, 0.56, 0.1, 10, 0, 0, 0, 'wood');
    for (const [ox, oz, tilt] of [[-0.16, 0.1, 0.18], [0.14, -0.08, -0.22], [0.02, 0.2, 0.05]]) {
      b.cyl(0xe4d8b4, x + 3.4 + ox, y0 + 1.7, z + 1.3 + oz, 0.09, 1.1, 8, tilt, 0, tilt, 'v');
    }
    b.box(POST, x + 4.0, y0 + 1.5, z - 1.0, 0.18, 3.0, 0.18, 0, 0, 0, 'wood');
    b.box(0x2a3a44, x + 4.0, y0 + 3.14, z - 1.0, 0.36, 0.1, 0.36, 0, 0, 0, 'v');
    b.box(0xfff0a8, x + 4.0, y0 + 2.88, z - 1.0, 0.26, 0.44, 0.26, 0, 0, 0, 'glow');
    b.box(0x2a3a44, x + 4.0, y0 + 2.62, z - 1.0, 0.34, 0.1, 0.34, 0, 0, 0, 'v');

    // Смотритель стоит СБОКУ от щита, а не перед ним: по центру он закрывал
    // спиной ровно те объявления, ради которых щит и поставлен.
    this._vendor(PALETTES.vendorQuests, x - 2.7, y0, z + 1.2, 0);
    this._label(t('lblQuests'), x, 7.2, z - 1.4, '#ffb04a', 1.9);
    this.questBadge = this._badge(x, 5.9, boardZ + 0.4);
    this._interact('tasks', x, z + D / 2 + 1.4, 4.4, 'pQuests');
    this._collideBox(x, z - 0.2, W + 0.5, D + 2.2);
    this._block(x, z, 8.5);
  }

  /** Зона очистки: n верстаков */
  cleaningArea(cx, cz, n) {
    const b = this.b;
    for (let i = 0; i < n; i++) {
      const x = cx + (i - (n - 1) / 2) * 9;
      this.cleanBench(x, cz);
      this._interact('clean', x, cz + 1.9, 3.2, 'pClean', { index: i });
      this._collideBox(x, cz, 6.5, 2.9);
      this.benches.push({ x, z: cz });
    }
    // ЩИТ НАД ВЕРСТАКАМИ. Без него ряд читался как пустые столы, а единственной
    // вывеской со словом «чистка» на весь пляж была витрина спреев в соседнем
    // ряду — туда новички и шли с грязной находкой. Щит стоит позади столов
    // (игрок подходит с юга, от рынка) и подписан глаголом, а не предметом:
    // «здесь чистят находки», а не «средства для чистки».
    for (const sx of [-4.2, 4.2]) {
      b.box(0x6f7c86, cx + sx, 2.55, cz - 2.3, 0.20, 5.1, 0.20, 0, 0, 0, 'v');
    }
    this._plate(t('plateClean'), cx, 4.6, cz - 2.3, 9.4, 1.5);
    // кегль меньше прежнего: подпись из двух слов при 1.9 занимала полнеба
    this._label(t('lblCleaning'), cx, 7.6, cz - 1, '#f3f7fb', 1.5);
  }

  cleanBench(x, z) {
    const b = this.b;
    // столешница
    b.box(0x8c6236, x, 1.02, z, 6.2, 0.2, 2.6, 0, 0, 0, 'wood');
    // ножки
    for (const sx of [-2.7, 2.7]) for (const sz of [-1.0, 1.0]) {
      b.box(0xb8c2cc, x + sx, 0.5, z + sz, 0.16, 1.0, 0.16, 0, 0, 0, 'v');
    }
    b.box(0xb8c2cc, x, 0.42, z, 5.6, 0.12, 2.0, 0, 0, 0, 'v');
    // ведро
    b.cyl(0xd8dee4, x + 2.1, 1.42, z + 0.2, 0.45, 0.62, 10, 0, 0, 0, 'v');
    b.cyl(0x2fd0e8, x + 2.1, 1.7, z + 0.2, 0.4, 0.06, 10, 0, 0, 0, 'v');
    // губка
    b.box(0xffe066, x + 1.0, 1.24, z - 0.5, 0.6, 0.24, 0.42, 0, 0.3, 0, 'v');
    // бутылки
    b.box(0x4fc95f, x - 2.2, 1.42, z - 0.3, 0.32, 0.62, 0.3, 0, 0.2, 0, 'v');
    b.cyl(0xf0f4f8, x - 2.2, 1.8, z - 0.3, 0.1, 0.2, 6, 0, 0, 0, 'v');
    b.box(0x3fa9f5, x - 1.5, 1.36, z + 0.3, 0.28, 0.5, 0.26, 0, -0.3, 0, 'v');
  }

  /** Участок игрока: настил, забор, подиумы */
  plotDeck() {
    const P = LAYOUT.plot;
    const y = this.deck(P.cx, P.cz, P.w, P.d, 0.75, 1.1);
    this.plotY = y;                     // высота настила — нужна декору участка
    // проём со стороны берега (юг, +z)
    this.ropeFence(P.cx, P.cz, P.w, P.d, y - 0.11, 's');
    const b = this.b;
    const edge = P.cz + P.d / 2;
    const run = 5.5;                       // до сухого песка от кромки настила
    this.stairs(P.cx, edge, 6.0, run, y, 6);
    this.plotEntry = { x: P.cx, z: edge + run * 0.5, y: y * 0.5 };
    // Две площадки, а не одна на весь пляж: сам настил и узкий марш лестницы.
    // Раньше платформа была одним прямоугольником во всю ширину участка, и
    // сойти на песок можно было где угодно — по воздуху, минуя ступеньки.
    this.platforms.push({
      x0: P.cx - P.w / 2 + 0.6, x1: P.cx + P.w / 2 - 0.6,
      z0: P.cz - P.d / 2 + 0.6, z1: edge, y,
    });
    this.platforms.push({
      x0: P.cx - 3.0, x1: P.cx + 3.0, z0: edge, z1: edge + run,
      y, ry0: y, ry1: 0,
    });
    // подиумы 6x4 сетка, часть скрыта
    // ряды идут от входа вглубь: первые подиумы — у самой лестницы
    const cols = 4, rows = 6;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = P.cx - P.w / 2 + 4.2 + c * ((P.w - 8.4) / (cols - 1));
        const z = P.cz + P.d / 2 - 4.6 - r * ((P.d - 9.2) / (rows - 1));
        this.podiums.push({ x, y, z, i: r * cols + c });
      }
    }
    this.plotMarker(P.cx, P.cz, { home: true, y: 14.5 });
    // Контора управляющего участком. Раньше тут стоял безымянный ящик с
    // золотой планкой — угадать, что подиумы и украшения покупаются именно
    // здесь, было невозможно. Теперь это будка с читаемой вывеской, парящей
    // надписью и хозяином за прилавком — как у остальных лавок.
    const U = LAYOUT.plotShop;
    b.box(WOOD, U.x, 0.75, U.z, 4.6, 1.5, 2.0, 0, 0, 0, 'wood');
    b.box(WOOD_D, U.x, 1.58, U.z, 5.0, 0.20, 2.4, 0, 0, 0, 'wood');
    for (const sx of [-1, 1]) {
      b.box(POST, U.x + sx * 2.1, 2.6, U.z - 0.8, 0.26, 4.2, 0.26, 0, 0, 0, 'wood');
    }
    // полосатый навес — та же «ярмарочная» подача, что у скупщика
    for (let i = 0; i < 7; i++) {
      const w = 5.2 / 7;
      b.box(i % 2 ? 0xffd84a : 0xfbf7ef, U.x - 2.6 + w * (i + 0.5), 4.55, U.z - 0.2,
        w * 0.98, 0.30, 2.8, -0.06, 0, 0, 'v');
    }
    this._plate(t('shopPlot').toUpperCase(), U.x, 3.2, U.z - 0.9, 4.3, 1.1, { twoSided: true });
    // на прилавке — макет подиума, чтобы было видно, чем тут торгуют
    b.box(0x6b4324, U.x - 1.4, 1.85, U.z + 0.1, 0.9, 0.34, 0.9, 0, 0, 0, 'wood');
    b.box(0xd2a45c, U.x - 1.4, 2.06, U.z + 0.1, 1.05, 0.10, 1.05, 0, 0, 0, 'v');
    b.sph(0xffd84a, U.x - 1.4, 2.30, U.z + 0.1, 0.22, 10, 'glow');
    // приступок, как у скупщика: без него из-за прилавка торчала одна макушка
    b.box(WOOD_D, U.x + 1.2, 0.25, U.z - 2.4, 2.8, 0.5, 1.2, 0, 0, 0, 'wood');
    this._vendor(PALETTES.vendorGear, U.x + 1.2, 0.5, U.z - 2.4, 0);
    this._label(t('lblPlotShop'), U.x, 6.6, U.z - 0.5, '#ffd84a', 1.5);
    this._interact('plotUpgrade', U.x, U.z + 2.2, 4.0, 'pPlotShop');
    this._collideBox(U.x, U.z - 0.4, 5.2, 3.4);
  }

  /**
   * Купленные украшения участка. Игрок заплатил 700k за фонтан — фонтан обязан
   * стоять на настиле, а не остаться строчкой в списке бонусов.
   *
   * Живут отдельной группой и пересобираются при каждой покупке. Материалы у
   * группы свои (vcMaterial/glowMaterial, не из кэша и без общей текстуры
   * дерева), поэтому disposeObject при пересборке не задевает остальной хаб.
   * Позиции подобраны по сетке подиумов 4×6: свободные полосы — 4.2 м вдоль
   * восточного и западного края настила и 4.6 м спереди и сзади.
   */
  plotDecor(ids) {
    if (this._decorG) {
      disposeObject(this._decorG);
      this.group.remove(this._decorG);
      this._decorG = null;
    }
    if (this._decorCols) {
      for (const c of this._decorCols) {
        const i = this.colliders.indexOf(c);
        if (i >= 0) this.colliders.splice(i, 1);
      }
    }
    this._decorCols = [];
    if (!ids || !ids.length || this.plotY === undefined) return;

    const P = LAYOUT.plot;
    const y = this.plotY;
    const b = new Builder();
    const addCol = (x, z, r) => {
      const c = { x, z, r };
      this.colliders.push(c);
      this._decorCols.push(c);
    };

    if (ids.includes('umbrella')) {
      // пляжный зонт в западной полосе, между первым и вторым рядами подиумов
      const ux = P.cx - P.w / 2 + 2.6, uz = P.cz + 6.7;
      b.cyl(0xf0f4f8, ux, y + 1.55, uz, 0.09, 3.1, 8, 0, 0, 0, 'v');
      b.cyl(0xf0453a, ux, y + 3.02, uz, 1.7, 0.26, 10, 0, 0, 0, 'v');
      b.cyl(0xfbf7ef, ux, y + 3.26, uz, 1.25, 0.24, 10, 0, 0, 0, 'v');
      b.cyl(0xf0453a, ux, y + 3.48, uz, 0.75, 0.22, 10, 0, 0, 0, 'v');
      b.sph(0xffd84a, ux, y + 3.68, uz, 0.14, 8, 'glow');
      addCol(ux, uz, 0.35);
    }

    if (ids.includes('lights')) {
      // гирлянда по периметру: столбики в углах, лампочки провисают между ними
      const inX = P.w / 2 - 1.5, inZ = P.d / 2 - 1.5;
      const posts = [
        [P.cx - inX, P.cz - inZ], [P.cx + inX, P.cz - inZ],
        [P.cx - inX, P.cz + inZ], [P.cx + inX, P.cz + inZ],
      ];
      for (const [x, z] of posts) {
        b.box(0x6b4a24, x, y + 1.55, z, 0.16, 3.1, 0.16, 0, 0, 0, 'v');
        b.sph(0xffd84a, x, y + 3.2, z, 0.13, 8, 'glow');
      }
      const COLORS = [0xffd84a, 0x62ef52, 0x3fa9f5, 0xf0453a];
      const seg = (x0, z0, x1, z1, skipMid) => {
        const len = Math.hypot(x1 - x0, z1 - z0);
        const n = Math.max(3, Math.round(len / 1.4));
        for (let i = 1; i < n; i++) {
          const k = i / n;
          const x = x0 + (x1 - x0) * k, z = z0 + (z1 - z0) * k;
          if (skipMid && Math.abs(x - P.cx) < 3.4) continue;  // проём лестницы
          const sag = Math.sin(k * Math.PI) * 0.5;
          b.sph(COLORS[i % COLORS.length], x, y + 3.1 - sag, z, 0.1, 6, 'glow');
        }
      };
      seg(P.cx - inX, P.cz + inZ, P.cx - inX, P.cz - inZ);        // запад
      seg(P.cx - inX, P.cz - inZ, P.cx + inX, P.cz - inZ);        // север
      seg(P.cx + inX, P.cz - inZ, P.cx + inX, P.cz + inZ);        // восток
      seg(P.cx - inX, P.cz + inZ, P.cx + inX, P.cz + inZ, true);  // юг, с проёмом
    }

    if (ids.includes('carpet')) {
      // ковровая дорожка от лестницы к первому ряду подиумов
      const cz = P.cz + P.d / 2 - 2.5;
      b.box(0xb23028, P.cx, y + 0.035, cz, 3.2, 0.07, 4.4, 0, 0, 0, 'v');
      for (const s of [-1, 1]) {
        b.box(0xffd84a, P.cx + s * 1.48, y + 0.045, cz, 0.2, 0.075, 4.4, 0, 0, 0, 'v');
      }
    }

    if (ids.includes('fountain')) {
      // фонтан в восточной полосе, по центру настила
      const fx = P.cx + P.w / 2 - 2.1, fz = P.cz;
      b.cyl(0xd8dee4, fx, y + 0.3, fz, 1.3, 0.6, 12, 0, 0, 0, 'v');
      b.cyl(0x2fd0e8, fx, y + 0.58, fz, 1.12, 0.08, 12, 0, 0, 0, 'glow');
      b.cyl(0xc4cbd2, fx, y + 0.95, fz, 0.26, 1.1, 8, 0, 0, 0, 'v');
      b.cyl(0xd8dee4, fx, y + 1.55, fz, 0.62, 0.16, 10, 0, 0, 0, 'v');
      b.cyl(0x8cf0ff, fx, y + 1.9, fz, 0.09, 0.55, 6, 0, 0, 0, 'glow');
      b.sph(0x8cf0ff, fx, y + 2.22, fz, 0.17, 8, 'glow');
      addCol(fx, fz, 1.6);
    }

    if (ids.includes('polish')) {
      // стойка полировки: столик с бутылками, тряпкой и блеском над ними
      const px = P.cx - P.w / 2 + 2.1, pz = P.cz - 4.7;
      b.box(0x6b4a24, px, y + 0.3, pz, 1.2, 0.6, 0.8, 0, 0.2, 0, 'v');
      b.box(0x8a5f34, px, y + 0.64, pz, 1.55, 0.12, 1.0, 0, 0.2, 0, 'v');
      b.cyl(0xffd84a, px - 0.35, y + 0.92, pz + 0.1, 0.13, 0.44, 8, 0, 0, 0, 'v');
      b.box(0x3fa9f5, px + 0.2, y + 0.88, pz - 0.15, 0.24, 0.4, 0.22, 0, 0.4, 0, 'v');
      b.box(0xf0f4f8, px + 0.45, y + 0.74, pz + 0.25, 0.5, 0.08, 0.4, 0, -0.3, 0, 'v');
      b.sph(0xfff6cf, px - 0.1, y + 1.35, pz, 0.07, 6, 'glow');
      b.sph(0xfff6cf, px + 0.35, y + 1.2, pz + 0.2, 0.05, 6, 'glow');
      addCol(px, pz, 0.7);
    }

    if (ids.includes('gate')) {
      // арка над лестницей: и гости, и игрок проходят сквозь неё
      const gz = P.cz + P.d / 2;
      for (const s of [-1, 1]) {
        const gx = P.cx + s * 3.6;
        b.box(0x6b4324, gx, y + 1.9, gz, 0.34, 3.8, 0.34, 0, 0, 0, 'v');
        b.box(0x8a5a28, gx, y + 0.35, gz, 0.56, 0.7, 0.56, 0, 0, 0, 'v');
        b.sph(0xffd84a, gx, y + 4.0, gz, 0.2, 8, 'glow');
        addCol(gx, gz, 0.4);
      }
      b.box(0x8a5a28, P.cx, y + 3.9, gz, 7.9, 0.42, 0.42, 0, 0, 0, 'v');
      b.box(0xffd84a, P.cx, y + 4.25, gz, 2.8, 0.34, 0.22, 0, 0, 0, 'v');
    }

    const g = buildObject(b);
    // тени принимают только освещаемые части; glow (toneMapped=false) — нет
    g.traverse((o) => { if (o.isMesh && o.material.toneMapped) o.receiveShadow = true; });
    this._decorG = g;
    this.group.add(g);
    b.clear();
  }

  /**
   * Участки соседей — такие же настоящие, как у игрока: помост на сваях,
   * канатная ограда, лестница с пляжа и шесть подиумов под находки.
   *
   * Места подобраны по карте: южнее участков идут верстаки (их лестницами не
   * перегородить), западнее — пирс, восточнее — участок игрока. Ряд встаёт
   * вдоль северного берега и продолжается участком игрока, так что читается
   * как улица соседей, а не как склад ящиков на отшибе.
   */
  neighbourPlots() {
    const b = this.b;
    const W = 15, D = 14;
    // Ряд идёт ПО БЕРЕГОВОЙ ЛИНИИ: у краёв острова суша кончается раньше,
    // поэтому западная пара стоит ближе, а тройка в середине — глубже. Так
    // участки одинаково нависают над водой, и ряд не выглядит вычерченным по
    // линейке. Лестницы при cz = -91 заканчиваются на z = -80, то есть выше
    // верстаков, и ни один спуск в них не упирается.
    // Восточный участок стоит на два метра ближе к пляжу: там остров сужается,
    // и от прежнего cz = -91 низ лестницы оказывался ровно на той черте, дальше
    // которой соседей не пускает отступ от воды — хозяин топтался на песке и
    // на собственные подиумы попасть не мог.
    const plots = [[-52, -84], [-34.5, -84], [-18, -91], [2, -91], [22, -89]];
    for (let pi = 0; pi < plots.length; pi++) {
      const [cx, cz] = plots[pi];
      const y = this.deck(cx, cz, W, D, 0.72, 1.0);
      this.ropeFence(cx, cz, W, D, y - 0.11, 's');
      const edge = cz + D / 2;
      const run = 4.0;
      this.stairs(cx, edge, 5.0, run, y, 5);
      this.platforms.push({
        x0: cx - W / 2 + 0.5, x1: cx + W / 2 - 0.5,
        z0: cz - D / 2 + 0.5, z1: edge, y,
      });
      this.platforms.push({
        x0: cx - 2.5, x1: cx + 2.5, z0: edge, z1: edge + run, y, ry0: y, ry1: 0,
      });

      // подиумы 3×2 в глубине участка, перед ними место для хозяина и гостей
      const spots = [];
      for (let r = 0; r < 2; r++) {
        for (let c = 0; c < 3; c++) {
          const px = cx - 4.6 + c * 4.6;
          const pz = cz - 4.0 + r * 4.4;
          b.box(0x6b4324, px, y + 0.30, pz, 1.7, 0.60, 1.7, 0, 0, 0, 'wood');
          b.box(0xd2a45c, px, y + 0.66, pz, 1.9, 0.14, 1.9, 0, 0, 0, 'v');
          spots.push({ x: px, y: y + 0.73, z: pz });
        }
      }
      // клад под чужим настилом не прячем
      this._block(cx, cz, Math.max(W, D) / 2 + 3);
      // Портрет хозяина ставим сразу, а ник подставим, когда соседи разложены:
      // состав зависит от профиля и приходит из core/Neighbors.js.
      const mark = this.plotMarker(cx, cz, {
        nick: '', color: NEIGHBOR_HUES[pi % NEIGHBOR_HUES.length], y: 13.0,
      });
      this.botStands.push({
        x: cx, z: cz, y, spots, marker: mark, markerIndex: pi,
        deck: { x0: cx - W / 2, x1: cx + W / 2, z0: cz - D / 2, z1: edge + run },
        stairsX: cx,
        owner: { x: cx, z: cz + 2.6 },              // хозяин стоит у своих подиумов
        entry: { x: cx - 1.6, z: edge - 1.4 },      // гости входят по лестнице
        exit: { x: cx + 1.8, z: edge - 1.2 },
      });
    }
  }

  /**
   * Парусник для путешествий и капитан при нём.
   *
   * Пирса больше нет. Мостки уводили игрока в воду сбоку от посёлка и требовали
   * сходней, свай и канатов ради одной кнопки «плыть»; корабль читается с
   * первого взгляда, стоит у противоположного от участков берега и делает
   * отплытие событием: до него идти через всю зону раскопок.
   *
   * Корпус набран из коробок с разным поворотом — получается силуэт с завалом
   * бортов и приподнятой кормой, а не ящик. Паруса — плоскости с обеих сторон:
   * односторонняя плоскость с моря выглядела дырой в парусе.
   */
  travelShip(x, z) {
    const b = this.b;
    const HULL = 0x7a4f28, HULL_D = 0x4f331b, TRIM = 0xc98a3c, GOLD = 0xffd84a;
    const SAIL_A = 0xfbf7ef, SAIL_B = 0xe8483c;
    const wy = WATER_Y;

    /**
     * КОРПУС — выдавленный силуэт, а не стопка коробок.
     *
     * Контур борта задан в плоскости XY и развёрнут на −90° вокруг Y: тогда
     * выдавливание идёт поперёк корабля, локальный −X смотрит на север (к
     * пляжу) и становится носом, а +X уходит в море и становится кормой.
     * Знак поворота тут не косметика: при +90° корабль встаёт кормой к берегу.
     *
     * Контур обязан быть ВЫПУКЛЫМ — polyExtrude триангулирует его веером из
     * центра тяжести, и любая вогнутость (например, вырезанный уступ юта)
     * вылезла бы гранями наружу. Поэтому надстройка юта — отдельная коробка
     * поверх ровного борта, а не часть профиля.
     */
    const hullProfile = [
      [-9.6, 2.2], [-8.0, 0.6], [-5.5, -0.7], [-1.5, -1.4],
      [2.5, -1.4], [6.0, -0.6], [8.6, 0.7], [9.6, 2.2],
    ];
    b.poly(HULL, hullProfile, 7.2, x, wy + 1.2, z, 0, -Math.PI / 2, 0, 1, 'wood');
    // подводная часть — тёмная, отделяет корпус от воды
    const keelProfile = [
      [-8.6, -0.2], [-6.5, -1.2], [-2.0, -2.0],
      [2.5, -2.0], [6.0, -1.2], [8.6, -0.2],
    ];
    b.poly(HULL_D, keelProfile, 6.0, x, wy + 1.2, z, 0, -Math.PI / 2, 0, 1, 'wood');

    const deckY = wy + 1.2 + 2.2;                 // верх обшивки
    /**
     * НАСТИЛ ПАЛУБЫ ПОДНЯТ НА 3 СМ НАД СРЕЗОМ БОРТА.
     *
     * Выдавленный профиль корпуса закрыт сверху сплошной гранью на y = deckY,
     * и настил лежал РОВНО в той же плоскости. Сто восемнадцать квадратных
     * метров совпадающих граней с одинаковой нормалью — вся палуба мерцала:
     * глубинный буфер на таком расстоянии не различает две поверхности, и с
     * каждым кадром выигрывала то одна, то другая.
     *
     * Три сантиметра невидимы (по краям и так открыта полоса обшивки шириной
     * 20 см — она уходит под фальшборт), но z-буферу их хватает с запасом.
     */
    b.box(0xc9a05a, x, deckY - 0.10, z, 6.8, 0.26, 17.3, 0, 0, 0, 'wood');
    /**
     * ФАЛЬШБОРТ И ПЛАНШИРЬ.
     *
     * Левый борт РАЗОРВАН проёмом под трап — см. блок «СХОДНИ» ниже. Проём
     * делается здесь же, вместе с бортом: сходни обязаны выходить на палубу
     * через борт, а глухая обшивка по всей длине как раз и не оставляла им
     * другого выхода, кроме как втыкаться в корпус.
     */
    const GAP0 = z - 4.9, GAP1 = z - 1.4;         // границы проёма по z
    const bulwark = (sx, z0, z1) => {
      const zc = (z0 + z1) / 2, len = z1 - z0;
      b.box(HULL_D, x + sx, deckY + 0.6, zc, 0.36, 1.2, len, 0, 0, 0, 'wood');
      b.box(TRIM, x + sx, deckY + 1.28, zc, 0.52, 0.22, len + 0.2, 0, 0, 0, 'wood');
    };
    bulwark(3.5, z - 8.8, z + 8.8);
    bulwark(-3.5, z - 8.8, GAP0);
    bulwark(-3.5, GAP1, z + 8.8);
    for (const sx of [-1, 1]) {
      b.box(GOLD, x + sx * 3.605, deckY - 0.62, z, 0.12, 0.20, 17.2, 0, 0, 0, 'v');
    }
    // Стойки по краям проёма с золотыми набалдашниками. Без них фальшборт
    // обрывается голым торцом доски и проём читается дырой, а не входом.
    // Смещены на 4 см ВГЛУБЬ борта: заподлицо их торец совпадал с торцом
    // фальшборта плоскость в плоскость — те же мерцающие 0.4 м².
    for (const gz of [GAP0 - 0.24, GAP1 + 0.24]) {
      b.box(TRIM, x - 3.5, deckY + 0.62, gz, 0.42, 1.30, 0.40, 0, 0, 0, 'wood');
      b.sph(GOLD, x - 3.5, deckY + 1.36, gz, 0.15, 8, 'v');
    }
    // пушечные порты по бортам: их видно с берега и они задают масштаб
    for (const sx of [-3.62, 3.62]) {
      for (let i = -2; i <= 2; i++) {
        b.box(TRIM, x + sx, deckY - 1.5, z + i * 3.0, 0.1, 0.98, 0.98, 0, 0, 0, 'v');
        b.box(0x2a1c10, x + sx * 1.02, deckY - 1.5, z + i * 3.0, 0.1, 0.76, 0.76, 0, 0, 0, 'v');
      }
    }
    // приподнятый бак — от него силуэт перестаёт быть «бревном». Уже борта и
    // сдвинут назад: спереди его должен закрывать носовой клин, иначе поверх
    // острого носа снова торчит плоская стена.
    b.box(HULL, x, deckY + 0.9, z - 7.4, 5.2, 1.8, 2.4, 0, 0, 0, 'wood');
    b.box(TRIM, x, deckY + 1.85, z - 7.4, 5.5, 0.22, 2.7, 0, 0, 0, 'wood');
    // кормовая надстройка с окошками
    b.box(HULL, x, deckY + 1.2, z + 7.0, 6.4, 2.4, 3.4, 0, 0, 0, 'wood');
    b.box(TRIM, x, deckY + 2.5, z + 7.0, 6.7, 0.28, 3.7, 0, 0, 0, 'wood');
    for (const sx of [-1.6, 0, 1.6]) {
      b.box(TRIM, x + sx, deckY + 1.3, z + 8.68, 1.2, 1.2, 0.08, 0, 0, 0, 'v');
      b.box(0x8fd8f0, x + sx, deckY + 1.3, z + 8.74, 0.94, 0.94, 0.08, 0, 0, 0, 'glow');
    }
    // кормовые фонари — единственный тёплый огонёк на всём южном берегу
    for (const sx of [-2.9, 2.9]) {
      b.box(TRIM, x + sx, deckY + 2.9, z + 7.0, 0.14, 0.9, 0.14, 0, 0, 0, 'wood');
      b.box(0xfff0a8, x + sx, deckY + 3.55, z + 7.0, 0.42, 0.5, 0.42, 0, 0, 0, 'glow');
      b.box(TRIM, x + sx, deckY + 3.86, z + 7.0, 0.5, 0.12, 0.5, 0, 0, 0, 'v');
    }

    /**
     * НОС.
     *
     * Выдавленный борт даёт ПОСТОЯННУЮ ширину, и спереди корпус упирался в
     * зрителя плоской стеной в семь метров — а подходит игрок к кораблю именно
     * спереди, по пляжу с севера. Две сходящиеся щёки и форштевень собирают из
     * этой стены острый нос; проверено снимком с точки подхода.
     */
    const stemZ = z - 12.4;
    // Щёки начинаются РОВНО от среза борта (z−9.6) и идут на всю его высоту.
    // Если сдвинуть их начало назад, между щекой и скулой открывается лобовой
    // торец обшивки — неосвещённый тёмный треугольник с каждого борта.
    // Дальше носок вынести нельзя: на z−14 клин протыкает трап.
    for (const sx of [-1, 1]) {
      b.box(HULL, x + sx * 1.8, deckY - 0.35, z - 11.0, 0.55, 4.9, 4.56, 0, -sx * 2.231, 0, 'wood');
      /**
       * Золотой пояс огибает нос — тот же, что идёт вдоль ватерлинии.
       *
       * Смещение считается ПО НОРМАЛИ ЩЕКИ, а не по мировому X. Щека
       * развёрнута на 128°, и прежние «4 см в сторону борта» давали по её
       * собственной оси всего 2.5 см при полутолщине щеки в 27.5 — пояс
       * целиком лежал ВНУТРИ обшивки и не рисовался вовсе.
       */
      const off = 0.275 + 0.03;                   // полутолщина щеки плюс выступ
      b.box(GOLD, x + sx * (1.8 + off * 0.6122), deckY - 0.62, z - 11.0 - off * 0.7907,
        0.14, 0.2, 4.4, 0, -sx * 2.231, 0, 'v');
    }
    b.box(HULL_D, x, deckY - 0.35, stemZ + 0.25, 0.7, 5.1, 0.9, 0, 0, 0, 'wood');
    b.box(TRIM, x, deckY + 1.7, stemZ + 0.9, 0.8, 0.28, 2.6, 0, 0, 0, 'wood');
    // золотая фигура на форштевне
    b.sph(GOLD, x, deckY + 0.6, stemZ + 0.34, 0.56, 10, 'v');
    b.cone(GOLD, x, deckY + 1.05, stemZ - 0.16, 0.34, 1.2, 8, -1.3, 0, 0, 'v');
    // Бушприт. Знак поворота вокруг X ОБЯЗАН быть положительным: при −(π/2−0.2)
    // ось уходила в корму и вниз, и «бушприт» ложился поперёк носа бревном,
    // нависая над самым трапом.
    b.cyl(TRIM, x, deckY + 2.3, z - 14.8, 0.17, 5.8, 8, Math.PI / 2 + 0.20, 0, 0, 'wood');

    // ── мачта, рангоут, паруса ──
    const my = deckY;
    b.cyl(TRIM, x, my + 8.0, z - 0.5, 0.28, 16.0, 8, 0, 0, 0, 'wood');
    b.box(TRIM, x, my + 13.0, z - 0.5, 9.2, 0.24, 0.24, 0, 0, 0, 'wood');
    b.box(TRIM, x, my + 7.6, z - 0.5, 11.4, 0.24, 0.24, 0, 0, 0, 'wood');
    // Полосатый парус: чередование белого и красного — тот самый «пиратский»
    // силуэт, который читается с любого конца пляжа даже в дымке.
    //
    // Полосы НАМЕРЕННО перекрываются на 2% ширины, иначе между ними сквозит
    // изнанка. Но лежать в одной плоскости они при этом не могут: на стыке
    // получались коплонарные грани, и по всему парусу мерцали вертикальные
    // швы. Каждая следующая полоса отступает на 1.5 мм — глазу не видно,
    // z-буферу хватает, порядок перекрытия становится однозначным.
    const sail = (sy, w, h, stripes) => {
      const sw = w / stripes;
      for (let i = 0; i < stripes; i++) {
        const c = i % 2 ? SAIL_B : SAIL_A;
        const px = x - w / 2 + sw * (i + 0.5);
        const dz = i * 0.0015;
        b.add(G.plane(), trs(px, sy, z - 0.47 - dz, 0, 0, 0, sw * 1.02, h, 1), c);
        b.add(G.plane(), trs(px, sy, z - 0.53 + dz, 0, Math.PI, 0, sw * 1.02, h, 1), shade(c, 0.86));
      }
      // шкаторина по низу — парус не обрывается голым краем
      b.box(TRIM, x, sy - h / 2, z - 0.5, w + 0.2, 0.16, 0.16, 0, 0, 0, 'wood');
    };
    sail(my + 10.6, 8.8, 4.6, 5);
    sail(my + 5.0, 10.8, 5.0, 7);
    // косой парус на бушприте
    b.add(G.plane(), trs(x, my + 3.6, z - 8.4, 0, 0, 0.5, 5.2, 4.4, 1), SAIL_A);
    b.add(G.plane(), trs(x, my + 3.6, z - 8.46, 0, Math.PI, -0.5, 5.2, 4.4, 1), 0xece7d8);

    // марс с ограждением
    b.cyl(TRIM, x, my + 12.2, z - 0.5, 1.05, 0.18, 10, 0, 0, 0, 'wood');
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      b.box(TRIM, x + Math.cos(a) * 0.95, my + 12.55, z - 0.5 + Math.sin(a) * 0.95,
        0.1, 0.55, 0.1, 0, 0, 0, 'wood');
    }
    // ванты-лесенки: две наклонные тетивы и перекладины между ними
    for (const sx of [-1, 1]) {
      for (const off of [0.55, 1.15]) {
        b.box(ROPE, x + sx * (1.5 + off * 0.6), my + 5.6, z - 0.5, 0.07, 12.0, 0.07,
          0, 0, -sx * 0.27, 'v');
      }
      for (let i = 0; i < 7; i++) {
        const t = i / 6;
        b.box(ROPE, x + sx * (3.1 - t * 2.0), my + 0.4 + t * 10.4, z - 0.5,
          sx * 0.9, 0.06, 0.06, 0, 0, 0, 'v');
      }
    }
    // флаг с черепом
    b.add(G.plane(), trs(x + 1.4, my + 14.6, z - 0.5, 0, 0, 0, 2.6, 1.4, 1), 0x14161c);
    b.add(G.plane(), trs(x + 1.4, my + 14.6, z - 0.55, 0, Math.PI, 0, 2.6, 1.4, 1), 0x0c0e12);
    b.sph(0xf4f2ec, x + 1.2, my + 14.72, z - 0.44, 0.26, 8, 'v');
    b.box(0xf4f2ec, x + 1.2, my + 14.34, z - 0.44, 0.5, 0.14, 0.06, 0, 0, 0.5, 'v');

    // Якорь у скулы — деталь, которая всегда попадает в кадр с берега. Стоит
    // ВПЕРЕДИ проёма: на прежнем месте (z−6.4) его шток и лапа оказывались
    // ровно в габарите трапа.
    b.box(TRIM, x - 3.72, deckY - 0.8, z - 7.8, 0.14, 1.6, 0.14, 0, 0, 0, 'v');
    b.box(TRIM, x - 3.72, deckY - 0.2, z - 7.8, 0.14, 0.14, 1.2, 0, 0, 0, 'v');
    b.torus(TRIM, x - 3.72, deckY - 1.5, z - 7.8, 0.55, 0.11, 0, Math.PI / 2, 0, 14, 6, 'v');

    /**
     * СХОДНИ.
     *
     * Трап уходит с палубы ЧЕРЕЗ ПРОЁМ В ЛЕВОМ БОРТУ, а не с носа. По центру
     * он был бессмыслицей: верхний конец, и без того на полметра ниже палубы,
     * входил прямо в носовой клин и форштевень, а над самой доской висел
     * бушприт. Сходни вели в текстуры, а не на борт.
     *
     * Курс 45° вперёд-влево выбран по берегу. Строго вбок трап упирался бы
     * подошвой в кромку воды: песок на этой широте уходит к югу быстрее, чем
     * отступает борт. Строго вперёд — снова в нос.
     *
     * Собран из ДВУХ досок одной ширины и одного курса: горизонтальная лежит
     * на палубе и выходит сквозь проём, наклонная от её внешнего торца сходит
     * на песок. Торцы у них общие, поэтому стык ровный, без ступеньки.
     *
     * Точка перелома вынесена НА МЕТР ЗА ОБШИВКУ, и это не запас «на глазок».
     * Доска идёт к борту под 45°, её торец косой, и при переломе у самого борта
     * дальний угол марша успевал уйти ниже палубы, ещё оставаясь над ней, —
     * настил прорезал доску насквозь. За обшивкой марш весь снаружи, а вынос
     * площадки держат две сваи со дна.
     */
    const YAW = Math.PI * 0.75;                   // курс досок: вперёд и влево
    const TILT = -0.33;                           // уклон марша, ~19°
    const RW = 2.0;                               // ширина сходней
    const headY = deckY + 0.12;                   // ось досок: низ вровень с палубой
    const runLen = (headY - 0.06) / -Math.sin(TILT);
    const cT = Math.cos(TILT), sT = Math.sin(TILT);
    const cY = Math.cos(YAW), sY = Math.sin(YAW);
    // Орты марша: вдоль доски (сверху вниз), поперёк неё и по нормали к
    // настилу. Порядок Эйлера в trs() — XYZ, то есть при rx = 0 матрица равна
    // Ry·Rz: длина доски идёт по локальному X, уклон задаёт rz, курс — ry.
    const AX = cT * cY, AY = sT, AZ = -cT * sY;
    const SX = sY, SZ = cY;
    const NX = -sT * cY, NY = cT, NZ = sT * sY;
    const hx = x - 4.6, hz = z - 4.2;             // общий торец досок
    const along = (t, s = 0, n = 0) => ({
      x: hx + AX * t + SX * s + NX * n,
      y: headY + AY * t + NY * n,
      z: hz + AZ * t + SZ * s + NZ * n,
    });
    const flat = (u, s = 0) => ({                 // то же по горизонтальной доске
      x: hx + cY * u + SX * s, y: headY, z: hz - sY * u + SZ * s,
    });

    // площадка: горизонтальная доска с палубы наружу сквозь проём
    const pf = flat(-1.5);
    b.box(0xb07c40, pf.x, pf.y, pf.z, 3.0, 0.24, RW, 0, YAW, 0, 'wood');
    // наклонный марш до песка
    const mid = along(runLen / 2);
    b.box(0xb07c40, mid.x, mid.y, mid.z, runLen, 0.24, RW, 0, YAW, TILT, 'wood');
    // ось перелома — по ней доски и стыкуются
    b.cyl(TRIM, hx, headY, hz, 0.13, RW + 0.14, 8,
      0, YAW + Math.PI / 2, -Math.PI / 2, 'wood');
    // Сваи под выносом площадки. Обе стоят В КОРМУ от линии перелома: вперёд от
    // неё уходит сам марш, и свая там проткнула бы доску.
    for (const [du, ds] of [[-0.28, -0.14], [-1.49, -0.78]]) {
      const p = flat(du, ds);
      b.cyl(WOOD_D, p.x, 0.95, p.z, 0.19, 3.7, 8, 0, 0, 0, 'wood');
    }
    // поперечные планки, чтобы по маршу можно было идти, а не съезжать
    for (let i = 0; i < 8; i++) {
      const p = along(0.65 + i * (runLen - 1.3) / 7, 0, 0.17);
      b.box(WOOD_D, p.x, p.y, p.z, 0.26, 0.10, RW + 0.08, 0, YAW, TILT, 'wood');
    }
    // перила во всю длину сходней — по маршу и дальше по площадке
    for (const sg of [-1, 1]) {
      const s = sg * (RW / 2 - 0.16);
      for (let i = 0; i < 5; i++) {
        const p = along(0.6 + i * (runLen - 1.2) / 4, s, 0.12);
        b.box(TRIM, p.x, p.y + 0.56, p.z, 0.13, 1.18, 0.13, 0, 0, 0, 'wood');
      }
      for (const u of [-0.7, -1.7, -2.6]) {
        const p = flat(u, s);
        b.box(TRIM, p.x, p.y + 0.68, p.z, 0.13, 1.18, 0.13, 0, 0, 0, 'wood');
      }
      const c = along(runLen / 2, s, 0.12);
      b.box(ROPE, c.x, c.y + 1.06, c.z, runLen - 1.0, 0.08, 0.08, 0, YAW, TILT, 'v');
      const cf = flat(-1.5, s);
      b.box(ROPE, cf.x, cf.y + 1.18, cf.z, 3.0, 0.08, 0.08, 0, YAW, 0, 'v');
    }
    // Сквозь марш не пройти: два круга по той его части, что уже поднялась над
    // песком выше пояса. Нижний конец не перекрываем — там доска лежит на песке.
    for (const k of [0.52, 0.78]) {
      const p = along(runLen * k);
      this._collide(p.x, p.z, 1.1);
    }

    // Капитан встречает у подножия трапа, но не сходит с линии подхода: игрок
    // идёт к кораблю с севера, вдоль носа, и капитан обязан попасться ему на
    // глаза раньше, чем сам трап.
    this._vendor(PALETTES.captain, x - 4.2, 0, z - 15.6, Math.PI - 0.35);
    // бочки и сундук на берегу — стоянка обжита
    b.cyl(0x8a5f34, x + 3.6, 0.62, z - 17.0, 0.62, 1.24, 10, 0, 0, 0, 'wood');
    b.cyl(WOOD_D, x + 3.6, 1.26, z - 17.0, 0.66, 0.10, 10, 0, 0, 0, 'wood');
    b.box(0x8a5f34, x + 5.2, 0.55, z - 15.6, 1.8, 1.1, 1.3, 0, 0.3, 0, 'wood');
    b.box(TRIM, x + 5.2, 1.16, z - 15.6, 1.9, 0.22, 1.4, 0, 0.3, 0, 'wood');
    b.sph(0xffd84a, x + 5.2, 1.34, z - 15.6, 0.16, 8, 'glow');
    this._collide(x + 3.6, z - 17.0, 1.0);
    this._collide(x + 5.2, z - 15.6, 1.3);

    this._interact('travel', x - 2.6, z - 16.8, 5.6, 'pTravel');
    // корпус вместе с носовым клином — сквозь него не пройти
    this._collideBox(x, z, 8.6, 25.0);
    // Над кораблём, в двадцати метрах над землёй — вплотную её не читают.
    // Это ориентир на весь пляж: игрок ищет отплытие издалека, поэтому надпись
    // крупнее обычных вывесок и видна почти через весь остров (near/far как у
    // метки участка), а не гаснет на стандартных 58 метрах. Высота спасает от
    // конфликтов depthTest=false: на 21 м над землёй перекрывать ей нечего.
    this._label(t('lblTravel'), x, wy + 21.0, z - 2.0, '#5fd4ff', 3.6, true, 18, 110, 150);
    // площадка вокруг стоянки без пальм
    for (let i = 0; i < 4; i++) this._block(x, z - 19 + i * 5, 9);
  }

  /**
   * Доска почёта: три щита с лучшими на пляже.
   *
   * Раньше это была кнопка в углу экрана — её открывали раз и забывали. Щит
   * посреди дороги в зону раскопок работает иначе: цифры попадаются на глаза
   * сами, и соседи из абстрактного списка становятся теми, кто копает рядом.
   */
  leaderBoards(x, z) {
    const b = this.b;
    const cols = [t('colGold'), t('boardFinds'), t('boardTime')];
    this.boardPanels = [];
    // Щиты стоят В РЯД ВДОЛЬ БЕРЕГА и смотрят на запад, в сторону посёлка.
    // Поперёк дороги их ставить нельзя: три щита по десять метров — это стена
    // на тридцать с лишним, и любой маршрут «участок → раскопки» упирался бы в
    // неё. Вдоль восточного края они никому не мешают и читаются издалека.
    const BASE = -Math.PI / 2;
    for (let i = 0; i < 3; i++) {
      const bx = x;
      const bz = z + (i - 1) * 11.5;
      const ry = BASE + (i - 1) * 0.24;
      const sx = Math.sin(ry), cz = Math.cos(ry);
      for (const s of [-1, 1]) {
        b.box(POST, bx + cz * s * 4.4, 3.0, bz - sx * s * 4.4, 0.5, 6.0, 0.5, 0, ry, 0, 'wood');
      }
      b.box(0x6f4520, bx, 5.4, bz, 9.6, 6.6, 0.34, 0, ry, 0, 'wood');
      b.box(0xa8763f, bx + sx * 0.2, 5.4, bz + cz * 0.2, 9.0, 6.0, 0.14, 0, ry, 0, 'wood');
      // шапка щита
      b.box(0x8a5a28, bx + sx * 0.24, 7.9, bz + cz * 0.24, 9.2, 1.1, 0.16, 0, ry, 0, 'wood');
      this._plate(cols[i], bx + sx * 0.34, 7.9, bz + cz * 0.34, 8.2, 0.95, { ry });
      // само содержимое рисуется каждые несколько секунд — см. setBoardRows()
      const tex = new THREE.CanvasTexture(document.createElement('canvas'));
      tex.colorSpace = THREE.SRGBColorSpace;
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(8.6, 5.4),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
      );
      m.position.set(bx + sx * 0.36, 4.9, bz + cz * 0.36);
      m.rotation.y = ry;
      m.renderOrder = 3;
      this.group.add(m);
      this.boardPanels.push({ mesh: m, tex, key: null });
    }
    this._collideBox(x, z, 1.8, 34);
    this._interact('board', x - 5.0, z, 7.0, 'pBoard');
    this._label(t('lblBoard'), x, 11.4, z, '#ffd84a', 2.2, true, 14);
  }

  /**
   * Обновить содержимое щитов. rows[i] — массив {nick, val, me} для колонки.
   * Перерисовываем только изменившееся: холст 512×320 на каждый щит стоит
   * заметно дороже, чем сравнение строки-ключа.
   */
  setBoardRows(cols) {
    if (!this.boardPanels) return;
    for (let i = 0; i < this.boardPanels.length; i++) {
      const p = this.boardPanels[i];
      const rows = cols[i] || [];
      const key = rows.map((r) => r.nick + r.val).join('|');
      if (key === p.key) continue;
      p.key = key;
      const c = p.tex.image;
      // Расклад строк — всегда в 512×320, холст под ним плотнее на больших
      // экранах: щит 8.6 м читают с полутора десятков метров, и на 1440p из
      // пятисот точек текстуры получалось девятьсот точек кадра.
      const W = 512, H = 320;
      const k = texelsFor(5.4, 16) / H;    // щит 8.6×5.4 м, читают метров с 16
      const cw = Math.round(W * k);
      if (c.width !== cw) { c.width = cw; c.height = Math.round(H * k); }
      const g = c.getContext('2d');
      g.setTransform(k, 0, 0, k, 0, 0);
      g.clearRect(0, 0, W, H);
      g.textBaseline = 'middle';
      for (let r = 0; r < Math.min(6, rows.length); r++) {
        const row = rows[r];
        const y = 26 + r * 50;
        g.font = '900 30px "Trebuchet MS", Verdana, sans-serif';
        g.lineWidth = 6;
        g.strokeStyle = '#3a2412';
        g.fillStyle = row.me ? '#ffd84a' : r === 0 ? '#fff0a8' : '#f6e7c8';
        const line = `#${r + 1} ${row.nick}`;
        g.strokeText(line, 14, y);
        g.fillText(line, 14, y);
        g.font = '900 26px "Trebuchet MS", Verdana, sans-serif';
        g.fillStyle = row.me ? '#ffe884' : '#d8c49a';
        const vw = g.measureText(row.val).width;
        g.strokeText(row.val, W - 14 - vw, y);
        g.fillText(row.val, W - 14 - vw, y);
      }
      p.tex.needsUpdate = true;
    }
  }
  /** Будка продавца */
  hut(x, z, ry) {
    const b = this.b;
    // стены
    b.box(WOOD, x, 1.5, z - 1.9, 8.0, 3.0, 0.4, 0, ry, 0, 'wood');
    b.box(WOOD, x - 3.8, 1.5, z - 0.5, 0.4, 3.0, 3.2, 0, ry, 0, 'wood');
    b.box(WOOD, x + 3.8, 1.5, z - 0.5, 0.4, 3.0, 3.2, 0, ry, 0, 'wood');
    // прилавок
    b.box(WOOD, x, 0.75, z + 1.0, 8.0, 1.5, 0.7, 0, ry, 0, 'wood');
    b.box(0x4fc95f, x, 1.56, z + 1.0, 8.2, 0.22, 0.9, 0, ry, 0, 'v');
    b.box(WOOD_D, x, 1.72, z + 1.05, 8.6, 0.2, 1.3, 0, ry, 0, 'wood');
    // фронтон над проёмом
    b.box(WOOD, x, 3.2, z + 1.0, 8.0, 0.6, 0.4, 0, ry, 0, 'wood');
    // двускатная крыша
    const pitch = 0.40;
    const slabW = 5.6;
    const dx = Math.cos(pitch) * slabW / 2;
    const dy = Math.sin(pitch) * slabW / 2;
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1;
      b.box(0x7f8b96, x + s * dx, 3.55 + dy, z - 0.5, slabW, 0.3, 5.6, 0, ry, -s * pitch, 'v');
    }
    b.box(0x66727d, x, 3.6 + dy * 2, z - 0.5, 0.7, 0.3, 5.8, 0, ry, 0, 'v');
  }

  /** Стойка-витрина с крючками и вывеской */
  rack(x, z, slots, step, caption) {
    const b = this.b;
    const w = slots * step;
    // помост
    b.box(0x8f9aa4, x, 0.20, z, w, 0.40, 2.2, 0, 0, 0, 'v');
    b.box(0xa8b4be, x, 0.42, z, w + 0.24, 0.10, 2.4, 0, 0, 0, 'v');
    // задняя стенка из досок
    for (let i = 0; i < Math.round(w / 1.1); i++) {
      const px = x - w / 2 + 1.1 * (i + 0.5);
      b.box(i % 2 ? 0xb5793a : 0xa76f35, px, 1.9, z - 0.72, 1.06, 3.0, 0.18, 0, 0, 0, 'wood');
    }
    // рама
    for (const sx of [-1, 1]) {
      b.box(0x6f7c86, x + sx * (w / 2 + 0.14), 1.85, z - 0.7, 0.28, 3.7, 0.28, 0, 0, 0, 'v');
    }
    b.box(0x6f7c86, x, 3.62, z - 0.7, w + 0.6, 0.30, 0.34, 0, 0, 0, 'v');
    // перекладина с крючками
    b.cyl(0xbcc7d2, x, 3.02, z - 0.34, 0.055, w - 0.3, 12, 0, 0, Math.PI / 2, 'v');
    for (let i = 0; i < slots; i++) {
      const px = x - w / 2 + step * (i + 0.5);
      b.box(0x3a444e, px, 3.02, z - 0.34, 0.09, 0.34, 0.09, 0, 0, 0, 'v');
      b.box(0x3a444e, px, 2.88, z - 0.20, 0.09, 0.09, 0.36, 0, 0, 0, 'v');
    }
    if (caption) this._plate(caption.toUpperCase(), x, 4.30, z - 0.58, Math.min(9, w * 0.42), 1.24);
    // стойка теперь со сплошной задней стенкой — сквозь неё ходить нельзя
    this._collideBox(x, z - 0.15, w + 0.8, 2.6);
  }

  /** Тот же инструмент, что и в руках игрока, только повешенный на стойку.
   *  gripY — высота, на которой рукоять «висит» на крюке. */
  detectorModel(d, x, gripY, z, tilt) {
    this.b.mergeIn(detectorBuilder(d),
      trs(x, gripY, z + 0.06, tilt, 0.26, 0, 1.2, 1.2, 1.2));
  }

  shovelModel(s, x, gripY, z, tilt) {
    this.b.mergeIn(shovelBuilder(s),
      trs(x, gripY, z, tilt, 0.30, 0.04, 1.16, 1.16, 1.16));
  }

  /** deskY — уровень столешницы прилавка */
  sprayModel(s, x, deskY, z) {
    this.b.mergeIn(washerBuilder(s),
      trs(x, deskY + 0.40, z + 0.05, -1.15, 0.45, 0, 1.15, 1.15, 1.15));
  }

  /** Деревянные таблички-указатели с подсказками */
  decorSigns() {
    const b = this.b;
    const sign = (x, z, ry, w, h, key, color) => {
      for (const sx of [-0.34, 0.34]) {
        b.box(WOOD_D, x + Math.cos(ry) * sx * w, 1.1, z - Math.sin(ry) * sx * w,
          0.24, 2.2, 0.24, 0, ry, 0, 'wood');
      }
      b.box(0x6f4520, x, 2.6, z, w + 0.24, h + 0.24, 0.16, 0, ry, 0.05, 'wood');
      b.box(0xa8763f, x + Math.sin(ry) * 0.09, 2.6, z + Math.cos(ry) * 0.09,
        w, h, 0.14, 0, ry, 0.05, 'wood');
      const tex = signTexture(t(key), 512, Math.round(512 * h / w), {
        color, stroke: '#3a2412', padX: 0.07, padY: 0.14,
      });
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w * 0.9, h * 0.86),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
      );
      // Наклон плоскости ОБЯЗАН совпадать с наклоном щита, а зазор быть
      // заметным: при расхождении в 0.05 рад верх надписи уходил за доску и
      // отсекался по глубине — от подсказки оставались две нижние строки.
      m.position.set(x + Math.sin(ry) * 0.22, 2.6, z + Math.cos(ry) * 0.22);
      m.rotation.set(0, ry, 0.05);
      this.group.add(m);
      // Надпись с ОБЕИХ сторон: доска стоит посреди пляжа, игрок обходит её
      // с любой стороны, и с тыла это был просто пустой деревянный щит.
      const back = m.clone();
      back.position.set(x - Math.sin(ry) * 0.10, 2.6, z - Math.cos(ry) * 0.10);
      back.rotation.set(0, ry + Math.PI, -0.05);
      this.group.add(back);
      this.labelMeshes = this.labelMeshes || [];
      this.labelMeshes.push(m, back);
      // подсказку должно быть видно: пальма, выросшая вплотную, читалась как
      // часть щита и съедала половину текста
      this._block(x, z, w + 4);
      // Щит — это два столба в рост человека, и сквозь него ходили все: и
      // соседи, и сам игрок. Коробка по габариту щита с учётом разворота.
      const cw = Math.abs(Math.cos(ry)) * (w + 0.5) + Math.abs(Math.sin(ry)) * 0.7;
      const cd = Math.abs(Math.sin(ry)) * (w + 0.5) + Math.abs(Math.cos(ry)) * 0.7;
      this._collideBox(x, z, cw, cd);
    };
    // Оба указателя переехали: на прежних местах (28,−66) и (−16,−72) теперь
    // стоят доска заданий и павильон коллекционера. Смысл сохранён — про
    // туристов подсказываем по дороге на участок, про чистку у верстаков.
    sign(24, -72, -0.30, 4.6, 2.6, 'signTourists', '#ffd84a');
    sign(6, -70, 0.28, 4.4, 2.4, 'signClean', '#7dff9a');
    sign(12, 30, Math.PI + 0.25, 4.6, 2.5, 'signIslands', '#8fdcff');
  }

  update(dt, camera) {
    const t = performance.now() * 0.0011;
    const cp = camera.position;
    for (const L of this.labels) {
      const s = L.s;
      // значки-подсказки гасим целиком, когда забирать нечего
      if (L.on === false) { s.visible = false; continue; }
      if (L.sway) s.material.rotation = Math.sin(t + s.position.x) * 0.03;
      const d = s.position.distanceTo(cp);
      const o = d <= L.near ? 1 : d >= L.far ? 0 : 1 - (d - L.near) / (L.far - L.near);
      s.visible = o > 0.02;
      s.material.opacity = o;
      if (L.pulse && s.visible) {
        const k = L.pulse * (1 + Math.sin(t * 3.4) * 0.09);
        s.scale.set(k, k, 1);
      }
    }
  }

  dispose() {
    // Продавцы собраны из кэшированных материалов Materials.mat(), а ими же
    // одет персонаж игрока: снося посёлок при отплытии, нельзя уносить с собой
    // его рубашку. Общие ресурсы помечены userData.shared.
    this.group.traverse((o) => {
      if (o.geometry && !o.geometry.userData?.shared) o.geometry.dispose();
      if (o.material) {
        const l = Array.isArray(o.material) ? o.material : [o.material];
        l.forEach((m) => {
          if (m.userData?.shared) return;
          if (m.map && !m.map.userData?.shared) m.map.dispose?.();
          m.dispose();
        });
      }
    });
    this.scene.remove(this.group);
  }
}

/**
 * Бумаги на доске заданий — одна текстура вместо двух десятков плоскостей.
 *
 * Текста нет намеренно: доска стоит на обоих языках и не должна врать
 * содержимым, а живой список заданий всё равно открывается по нажатию. Здесь
 * важен только силуэт — три приколотых листа, набросок карты с крестом и
 * золотая печать: понятно, что тут выдают поручения.
 *
 * Кэшируется: доска есть на каждом острове, а холст один и тот же.
 */
let noticeTexCache = null;
function noticeTexture() {
  if (noticeTexCache) return noticeTexCache;
  const W = 512, H = 216;
  const k = rasterScale();
  const c = document.createElement('canvas');
  c.width = Math.round(W * k); c.height = Math.round(H * k);
  const g = c.getContext('2d');
  g.setTransform(k, 0, 0, k, 0, 0);
  const sheets = [
    { x: 30, y: 26, w: 130, h: 158, a: -0.055, kind: 'lines' },
    { x: 190, y: 18, w: 128, h: 138, a: 0.05, kind: 'map' },
    { x: 348, y: 32, w: 132, h: 152, a: -0.03, kind: 'coin' },
  ];
  for (const s of sheets) {
    g.save();
    g.translate(s.x + s.w / 2, s.y + s.h / 2);
    g.rotate(s.a);
    g.translate(-s.w / 2, -s.h / 2);
    g.fillStyle = 'rgba(24,12,4,.32)';
    g.fillRect(5, 7, s.w, s.h);
    g.fillStyle = '#f5ecd2';
    g.fillRect(0, 0, s.w, s.h);
    g.strokeStyle = '#c2ab7e';
    g.lineWidth = 3;
    g.strokeRect(1.5, 1.5, s.w - 3, s.h - 3);
    g.fillStyle = '#8a6a34';
    g.fillRect(14, 16, s.w - 28, 10);
    g.fillStyle = '#b3a077';
    for (let i = 0; i < 3; i++) g.fillRect(14, 38 + i * 13, s.w - 28 - (i % 2) * 26, 5);

    if (s.kind === 'map') {
      g.strokeStyle = '#9a7b45';
      g.lineWidth = 3;
      g.setLineDash([7, 6]);
      g.beginPath();
      g.moveTo(24, s.h - 22);
      g.bezierCurveTo(56, s.h - 62, 74, s.h - 20, s.w - 30, s.h - 56);
      g.stroke();
      g.setLineDash([]);
      g.strokeStyle = '#c0392b';
      g.lineWidth = 6;
      g.beginPath();
      g.moveTo(s.w - 42, s.h - 68); g.lineTo(s.w - 20, s.h - 46);
      g.moveTo(s.w - 20, s.h - 68); g.lineTo(s.w - 42, s.h - 46);
      g.stroke();
    } else if (s.kind === 'coin') {
      const cx = s.w / 2, cy = s.h - 46;
      g.beginPath(); g.arc(cx, cy, 25, 0, 6.283);
      g.fillStyle = '#ffd84a'; g.fill();
      g.lineWidth = 4; g.strokeStyle = '#b07c10'; g.stroke();
      g.beginPath(); g.arc(cx, cy, 14, 0, 6.283);
      g.strokeStyle = 'rgba(176,124,16,.6)'; g.lineWidth = 3; g.stroke();
    } else {
      g.fillStyle = '#b3a077';
      for (let i = 0; i < 4; i++) g.fillRect(14, 82 + i * 15, s.w - 28 - (i % 3) * 30, 5);
      g.fillStyle = '#c0392b';
      g.fillRect(14, s.h - 34, 46, 16);
    }

    g.beginPath(); g.arc(s.w / 2, 11, 7.5, 0, 6.283);
    g.fillStyle = '#e8483c'; g.fill();
    g.lineWidth = 2.5; g.strokeStyle = '#7d1f18'; g.stroke();
    g.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.userData.shared = true;   // одна на все острова — сносу вместе с посёлком не подлежит
  noticeTexCache = tex;
  return tex;
}

