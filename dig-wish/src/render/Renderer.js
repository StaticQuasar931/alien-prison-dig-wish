import * as THREE from '../../lib/three.module.min.js';

/**
 * Ступени качества.
 *
 * `px` — БЮДЖЕТ ПИКСЕЛЕЙ НА КАДР, а не множитель плотности. Так и надо считать:
 * прежний потолок «dpr не выше 1.5» означал, что на телефоне с экраном 3120×1440
 * (devicePixelRatio 3) картинка рисуется в половину линейного разрешения и
 * растягивается вдвое — отсюда мыло, которое видно даже на скриншоте. При этом
 * ровно тот же множитель 1.5 на мониторе 2560×1440 просил бы 13 мегапикселей,
 * то есть был одновременно и слишком мал, и слишком велик. Бюджет снимает оба
 * перекоса: сколько пикселей кадр стоит, столько и рисуем, а плотность выводится
 * из размера окна.
 *
 * `maxDpr` — потолок сверху: рисовать плотнее экрана бессмысленно, а на слабой
 * ступени нет смысла и приближаться к нему.
 */
export const QUALITY = [
  { id: 0, px: 0.90e6, maxDpr: 1.25, shadow: 0,    far: 300 }, // низкое
  { id: 1, px: 2.40e6, maxDpr: 2.00, shadow: 1024, far: 380 }, // среднее
  { id: 2, px: 4.60e6, maxDpr: 3.00, shadow: 2048, far: 520 }, // высокое
];

/**
 * Плотность рендера для ступени и размера окна.
 *
 * Ниже единицы опускаемся только на самой низкой ступени: рисовать мельче
 * CSS-пикселя — это уже видимое мыло на любом экране, и идти на него стоит
 * только ради того, чтобы игра вообще шла.
 */
export function dprFor(q, w, h) {
  const cfg = QUALITY[q] || QUALITY[1];
  const device = window.devicePixelRatio || 1;
  const area = Math.max(1, w * h);
  const floor = q === 0 ? 0.8 : 1;
  const fit = Math.sqrt(cfg.px / area);
  return Math.min(device, cfg.maxDpr, Math.max(floor, fit));
}

/**
 * ПЛОТНОСТЬ РАСТРОВЫХ НАДПИСЕЙ В МИРЕ.
 *
 * Все холсты, которые попадают в 3D (вывески, парящие подписи, таблички с
 * никами, всплывающие цифры, щиты рейтинга), рисовались в фиксированный размер,
 * подобранный под кадр 1920×1080. Дальше начиналось растягивание, потому что на
 * экран объект проецируется по ВЫСОТЕ КАДРА В ФИЗИЧЕСКИХ ПИКСЕЛЯХ, а она с
 * разрешением экрана растёт. Подпись «ЗАДАНИЯ» ростом 1.9 м с десяти метров
 * занимает 245 точек кадра — из холста высотой 108. Это две с половиной
 * растяжки, ровно то же мыло, что было на экране загрузки.
 *
 * Прежняя попытка чинилась через devicePixelRatio, и это неверный измеритель:
 * у монитора 2560×1440 он равен единице, а пикселей в кадре в полтора раза
 * больше, чем у 1080p. Правильная величина — сколько пикселей кадра реально
 * будет в буфере: высота окна, умноженная на плотность рендера.
 *
 * ПОТОЛОК 1.35 ВЫБРАН ПО ПАМЯТИ, А НЕ ПО ГЛАЗУ. Холсты растут КВАДРАТОМ
 * множителя, и телефон с devicePixelRatio 3 просил бы 1.56 — вместе с
 * поднятыми базовыми размерами это давало 57 МБ текстур сцены против 20 у
 * прежней версии, то есть втрое больше ровно на том устройстве, которому
 * память дороже всего. При этом шестидюймовый экран на вытянутой руке разницы
 * между плотностью 1.35 и 1.56 не показывает — там уже упирается глаз, а не
 * растр. А вот 27-дюймовый монитор 1440p разницу между 1.0 и 1.33 показывает
 * прекрасно, и ради неё всё и затевалось.
 *
 * Считается ОДИН РАЗ и кэшируется: холсты пекутся при сборке острова, и менять
 * их на каждом ресайзе окна было бы дороже, чем небольшая нерезкость у того,
 * кто развернул окно с половины экрана на 4K посреди партии.
 */
let rasterK = 0;
export function rasterScale() {
  if (rasterK) return rasterK;
  const w = window.innerWidth || 1280;
  const h = window.innerHeight || 720;
  // ступень 1 — средняя: на ней игра оказывается почти на всём железе
  rasterK = Math.max(1, Math.min(1.35, (h * dprFor(1, w, h)) / 1080));
  return rasterK;
}

/**
 * Кадр, под который готовим растры: высота в физических точках (с тем же
 * потолком, что и rasterScale) и пропорция. Пропорция нужна не для красоты —
 * от неё зависит угол обзора, а значит и масштаб проекции: в портрете
 * Renderer.resize() ставит 68° вместо 55°, и то же самое в метрах занимает на
 * четверть меньше точек. Без этой поправки телефон получал холсты с запасом,
 * которым негде проявиться.
 */
function rasterFrame() {
  const w = window.innerWidth || 1280;
  const h = window.innerHeight || 720;
  return { h: 1080 * rasterScale(), ar: w / h };
}

/** Вертикальный угол обзора для пропорции кадра — как в Renderer.resize() */
const FOV_FOR = (ar) => (ar < 1 ? 68 : ar < 1.4 ? 60 : 55);

/**
 * Сколько точек холста нужно растру, чтобы он не мылился.
 *
 * Одного «множителя под экран» мало: у половины надписей базовое разрешение
 * было занижено и на честном 1080p. Проверить это на глаз нельзя, а посчитать —
 * можно, потому что размер объекта на экране определяется однозначно: высота
 * кадра, поделённая на видимую с расстояния `dist` высоту сцены. Отсюда и
 * формула — сколько пикселей кадра займут `meters` метров мира, столько точек
 * и должно быть в холсте.
 *
 * `dist` — не «максимально близко», а типичное расстояние, с которого этот
 * растр читают. Для парящей подписи над продавцом это метров десять, для метки
 * участка — под двадцать, и требовать от неё резкости в упор незачем: холст
 * растёт квадратом, а метка на такой дистанции не встречается.
 *
 * Верхний зажим — высота кадра: растр не может показать больше точек, чем есть
 * на экране, и холст крупнее этого — чистая трата памяти.
 */
export function texelsFor(meters, dist) {
  const f = rasterFrame();
  const px = f.h / (2 * Math.tan((FOV_FOR(f.ar) * Math.PI) / 360));
  return Math.max(32, Math.min(Math.round(f.h), Math.round((meters * px) / dist)));
}

/**
 * Предельный полезный размер холста: больше кадра рисовать некуда.
 *
 * ОГОВОРКА про телефоны: холсты пекутся один раз, под ту ориентацию, в которой
 * игру открыли. Разворот экрана посреди партии их не переделывает — из портрета
 * в ландшафт это безобидно (там высота кадра ВДВОЕ меньше, точек нужно меньше),
 * из ландшафта в портрет надписи станут чуть мягче. Перепекать полтора десятка
 * холстов на каждом повороте дороже, чем эта мягкость.
 */
export function rasterLimit() {
  const f = rasterFrame();
  return { w: Math.round(f.h * f.ar), h: Math.round(f.h) };
}

export class Renderer {
  constructor(canvas) {
    this.quality = 1;

    let ctxOk = true;
    try {
      this.gl = new THREE.WebGLRenderer({
        canvas,
        antialias: false,
        powerPreference: 'high-performance',
        stencil: false,
        alpha: false,
      });
    } catch (e) { ctxOk = false; }
    if (!ctxOk || !this.gl) { this.failed = true; return; }

    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.toneMapping = THREE.NoToneMapping;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.gl.setClearColor(0x8fd8f0, 1);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.35, 400);

    // отдельная сцена для крупных планов (очистка, показ находки, превью)
    this.subScene = new THREE.Scene();
    this.subCamera = new THREE.PerspectiveCamera(40, 1, 0.05, 60);

    this._buildLights();
    this._buildSubLights();

    this.w = 1; this.h = 1;
    this.frameTimes = [];
    this.autoTuned = false;      // true — качество выбрано игроком, не трогаем
    this.warmup = 0;
    this.cooldown = 0;
    this.ceiling = QUALITY.length - 1;   // выше этой ступени не поднимаемся
    // Аварийный запас ПОД нижней ступенью. Ступеней всего три, и если даже на
    // низкой устройство не вытягивает, опускать больше нечего — а оставлять
    // игрока в двадцати кадрах нельзя. Этот множитель режет плотность дальше,
    // не добавляя четвёртой кнопки в настройки.
    this.scale = 1;
  }

  _buildLights() {
    this.hemi = new THREE.HemisphereLight(0xdff4ff, 0xe9e58c, 2.05);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xfff6d8, 2.35);
    this.sun.position.set(38, 62, 26);
    this.sun.castShadow = true;
    const s = this.sun.shadow;
    s.mapSize.set(1024, 1024);
    s.camera.near = 1;
    s.camera.far = 200;
    s.camera.left = -42; s.camera.right = 42;
    s.camera.top = 42;   s.camera.bottom = -42;
    s.bias = -0.0016;
    s.normalBias = 0.035;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
  }

  _buildSubLights() {
    this.subHemi = new THREE.HemisphereLight(0xffffff, 0x556677, 2.2);
    this.subScene.add(this.subHemi);
    this.subSun = new THREE.DirectionalLight(0xffffff, 2.6);
    this.subSun.position.set(2.5, 4, 3);
    this.subScene.add(this.subSun);
    const rim = new THREE.DirectionalLight(0xaad4ff, 1.1);
    rim.position.set(-3, 1.5, -2.5);
    this.subScene.add(rim);
  }

  /** Плотность рендера с учётом ступени, размера окна и аварийного запаса */
  _applyDpr() {
    this.gl.setPixelRatio(dprFor(this.quality, this.w, this.h) * this.scale);
  }

  setQuality(q) {
    q = Math.max(0, Math.min(2, q | 0));
    if (q > this.quality) this.scale = 1;      // поднялись — запас больше не нужен
    this.quality = q;
    const cfg = QUALITY[q];
    this._applyDpr();
    this.gl.shadowMap.enabled = cfg.shadow > 0;
    if (cfg.shadow > 0) {
      this.sun.shadow.mapSize.set(cfg.shadow, cfg.shadow);
      if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    }
    this.sun.castShadow = cfg.shadow > 0;
    if (this.onQuality) this.onQuality(q);   // сцене надо знать: у соседей свои тени
    this.camera.far = cfg.far;
    this.camera.updateProjectionMatrix();
    if (this.scene.fog) this.scene.fog.density = fogDensityFor(cfg.far);
    this.resize(this.w, this.h);
  }

  setSky(zone) {
    if (!this.scene.fog) this.scene.fog = new THREE.FogExp2(zone.fog, 0.006);
    this.scene.fog.color.setHex(zone.fog);
    this.scene.fog.density = fogDensityFor(QUALITY[this.quality].far);
    this.gl.setClearColor(zone.skyBot, 1);
    this.hemi.color.setHex(zone.amb);
    this.hemi.groundColor.setHex(zone.sand);
    this.sun.color.setHex(zone.sun);
  }

  /** Тень следует за игроком, снапится к текселю чтобы не дрожала */
  updateShadow(target) {
    if (!this.sun.castShadow) return;
    const cfg = QUALITY[this.quality];
    const texel = (this.sun.shadow.camera.right - this.sun.shadow.camera.left) / cfg.shadow;
    const sx = Math.round(target.x / texel) * texel;
    const sz = Math.round(target.z / texel) * texel;
    this.sun.target.position.set(sx, 0, sz);
    this.sun.position.set(sx + 38, 62, sz + 26);
    this.sun.target.updateMatrixWorld();
  }

  resize(w, h) {
    this.w = w; this.h = h;
    // плотность зависит от размера окна, поэтому пересчитываем на каждом ресайзе
    this._applyDpr();
    this.gl.setSize(w, h, false);
    this.camera.aspect = w / h;
    // на узких/портретных экранах расширяем поле зрения
    const ar = w / h;
    this.camera.fov = ar < 1 ? 68 : ar < 1.4 ? 60 : 55;
    this.camera.updateProjectionMatrix();
    this.subCamera.aspect = w / h;
    this.subCamera.updateProjectionMatrix();
  }

  render(useSub) {
    if (useSub) this.gl.render(this.subScene, this.subCamera);
    else this.gl.render(this.scene, this.camera);
  }

  /**
   * Автоподбор качества.
   *
   * Раньше замер был ОДИН и приходился на первые семьдесят кадров — то есть
   * ровно на компиляцию шейдеров, прогрев текстур и первую сборку мусора. На
   * этом отрезке кадр тяжёлый даже у сильного железа, и телефон, который
   * прекрасно тянет среднее качество, навсегда оставался на низком. Обратный
   * случай не ловился вовсе: перегрелся телефон на десятой минуте — и играть
   * приходится в слайд-шоу до перезапуска.
   *
   * Теперь окно скользящее. Первые сорок кадров не считаются вообще, дальше
   * решение принимается по медиане двух секунд, а после каждого переключения
   * берётся пауза: иначе качество начнёт «звенеть» на границе.
   *
   * И ещё одна тонкость. Прежний порог «поднимаемся, если кадр быстрее 13 мс»
   * на экране 60 Гц не срабатывал НИКОГДА: при вертикальной синхронизации кадр
   * не может прийти раньше развёртки, и даже простаивающая видеокарта показывает
   * ровно 16.7 мс. Поэтому меряем ещё и шаг развёртки — по нижним десяти
   * процентам кадров — и поднимаем качество, когда медиана держится вплотную к
   * нему, то есть кадры не теряются. Порог понижения абсолютный: ниже 50 кадров
   * в секунду играть некомфортно, а 60 вместо 120 — совершенно нормально, и
   * ронять из-за этого качество не нужно.
   */
  sampleFrame(dt) {
    if (this.autoTuned) return;                 // качество выбрано игроком руками
    if (!(dt > 0) || dt > 0.5) return;          // вкладка была свёрнута — не показатель
    if (this.warmup < 40) { this.warmup++; return; }
    if (this.cooldown > 0) { this.cooldown--; return; }

    this.frameTimes.push(dt);
    if (this.frameTimes.length < 120) return;
    const arr = this.frameTimes.slice().sort((a, b) => a - b);
    this.frameTimes.length = 0;
    const med = arr[arr.length >> 1];
    const p10 = arr[Math.floor(arr.length * 0.1)];
    const step = Math.min(Math.max(p10, 1 / 144), 1 / 60);

    if (med > 0.020 && this.quality > 0) {
      // Ступень, на которой стало плохо, закрыта навсегда: иначе получаем
      // маятник — подняли, просело, опустили, снова подняли, и так по кругу.
      this.ceiling = this.quality - 1;
      this.setQuality(this.quality - 1);
      this.cooldown = 240;
    } else if (med > 0.028 && this.quality === 0 && this.scale > 0.73) {
      // ниже низкой ступени идти некуда — режем плотность
      this.scale = Math.max(0.72, this.scale - 0.14);
      this._applyDpr();
      this.cooldown = 300;
    } else if (med < step * 1.2 && med < 0.0175 && this.quality < this.ceiling) {
      this.setQuality(this.quality + 1);
      this.cooldown = 600;                       // повышаться не спешим
    }
  }
}

function fogDensityFor(far) {
  return 1.5 / far;
}
