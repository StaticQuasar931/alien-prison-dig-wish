import * as THREE from '../lib/three.module.min.js';
import { Renderer } from './render/Renderer.js';
import { Particles } from './render/Particles.js';
import { Popups } from './render/Popups.js';
import { ModelLoader } from './render/ModelLoader.js';
import { Thumbs } from './render/Thumbs.js';
import { SkyDome } from './world/SkyDome.js';
import { Water } from './world/Water.js';
import { Island } from './world/Island.js';
import { Structures, LAYOUT } from './world/Structures.js';
import { Tourists } from './world/Tourists.js';
import { Waypoint } from './world/Waypoint.js';
import { Bots } from './world/Bots.js';
import { Player } from './core/Player.js';
import { Input } from './core/Input.js';
import { Detector } from './actions/Detector.js';
import { eventPlan, EVENT_LIFE } from './data/treasure.js';
import { Digging } from './actions/Digging.js';
import { Cleaning } from './actions/Cleaning.js';
import { Reveal } from './actions/Reveal.js';
import { Display, podiumCount } from './actions/Display.js';
import { UI } from './ui/UI.js';
import { Audio } from './audio/Audio.js';
import { t, fmtGold, fmtWeight, fmtChance, fmtDuration, getLang } from './i18n/ru.js';
import { makeLabelSprite, drawLabel } from './render/Materials.js';
import { RARITY } from './data/rarity.js';
import { ZONE_BY_ID } from './data/zones.js';
import { DETECTORS, SHOVELS, SPRAYS, BAGS } from './data/gear.js';
import { PODIUMS, DECOR_BY_ID, PLOT_CFG } from './data/plot.js';
import { DAILY_POOL, ACHIEVEMENTS, COLLECTION_REWARDS, REWARD_SCALE } from './data/quests.js';
import { roster as neighborRoster, advanceNeighbors, ensureNeighbors, playerRank, beachBoard } from './core/Neighbors.js';
import { ITEM_BY_ID, ITEMS_BY_ZONE, TOTAL_ITEMS } from './data/items.js';
import { CONDITION_BY_ID } from './data/rarity.js';
import { makeFind, itemValue, itemChance, mulberry32 } from './core/Loot.js';
import { IAP_BY_ID, isConsumable, SHOVEL_IAP_BY_ID } from './core/Shop.js';

const TUT = {
  GO_DIG: 0, FIND: 1, START_DIG: 2, SPAM: 3, GO_CLEAN: 4,
  CLEAN: 5, DISPLAY: 6, TOURIST: 7, BUY: 8, DONE: 99,
};

export class Game {
  constructor(canvas, sdk, save, mon) {
    this.canvas = canvas;
    // холст должен уметь держать фокус — иначе после рекламы клавиатура немая
    canvas.tabIndex = -1;
    this.sdk = sdk;
    this.save = save;
    this.mon = mon;
    this.profile = save.profile;

    this.renderer = new Renderer(canvas);
    this.failed = this.renderer.failed;
    if (this.failed) return;

    this.audio = new Audio();
    this.input = new Input(canvas);
    this.input.enabled = false;
    this.models = new ModelLoader();
    this.thumbs = new Thumbs(this.renderer, this.models);

    this.scene = this.renderer.scene;
    this.sky = new SkyDome(this.scene);
    this.water = new Water(this.scene);
    this.particles = new Particles(this.scene);
    this.popups = new Popups(this.scene);

    this.player = new Player(this.scene);
    this.carryLabel = makeLabelSprite();
    this.carryLabel.scale.set(3.9, 1.95, 1);
    this.carryLabel.visible = false;
    this.scene.add(this.carryLabel);
    this._labelKey = '';

    this.detector = new Detector(this.scene);
    this.digging = new Digging(this.scene, this.particles);
    this.cleaning = new Cleaning(this.renderer, this.models);
    this.reveal = new Reveal(this.renderer, this.models);
    this.display = new Display(this.scene, this.models);
    this.tourists = new Tourists(this.scene);
    // гости к витринам соседей — отдельный маленький пул, чтобы соседи не
    // отбирали посетителей (а значит и доход) у витрины игрока
    this.guests = new Tourists(this.scene, 4);
    this.bots = new Bots(this.scene, this.models);
    this.waypoint = new Waypoint(this.scene);

    this.ui = new UI(document.getElementById('ui-root'), this);
    document.getElementById('ui-root').inert = true;
    this.state = 'world';
    this.zone = null;
    this.island = null;
    this.structures = null;

    this.rng = mulberry32((Date.now() ^ 0x9e3779b9) >>> 0);
    this.selected = 0;
    this.nearInteract = null;
    this.touchMode = false;
    this.externalPause = false;
    this._extPauseAt = 0;
    // Пауза на время отсчёта перед interstitial. Живёт только в памяти: в
    // профиль не попадает и в сохранение не пишется, поэтому «залипнуть»
    // между сессиями не может — новая вкладка всегда стартует с false.
    this.breakPause = false;
    this._breakPauseAt = 0;
    this.boosts = { luck: 0, tour: 0 };
    this.lastSell = 0;
    this.scoreTimer = 0;

    this._startCalled = false;
    this._readyAnnounced = false;
    this.hasRenderedFrame = false;
    this._gameplayActive = false;
    this._firstFrame = new Promise((r) => { this._firstFrameResolve = r; });

    this.mon.onCountdown = (n) => this.ui.hud.setCountdown(n);
    // автоподбор меняет ступень на ходу — тени соседей должны идти следом
    this.renderer.onQuality = (q) => { if (this.bots) this.bots.setShadows(q > 0); };
    this.lastTime = performance.now();
    this.frameCap = 0;          // мс между кадрами; выставляется в setTouch()
  }

  // ── запуск ────────────────────────────────────────────────────────────────
  async preload(onProgress) {
    // Соседям время досчитываем ДО постройки мира: иначе они появятся на пляже
    // со вчерашними уровнями и пустыми витринами, а через секунду скачком
    // подрастут — выглядит как сбой, а не как «нас не было три часа».
    this._away = this.consumeAway();
    onProgress?.(0.15, 'loadingModels');
    // звук качаем параллельно с моделями: сети всё равно, а к первому касанию
    // (когда только и можно создать AudioContext) сэмплы уже лежат в памяти
    const audioReady = this.audio.preload().catch(() => {});
    await this.models.loadPack('models/treasures.dgm');
    onProgress?.(0.55, 'loadingWorld');
    this.buildZone(this.profile.zone, true);
    onProgress?.(0.9, 'loadingReady');
    await audioReady;
  }

  start() {
    this._startCalled = true;
    const p = this.profile;
    this.audio.setSfx(!!p.settings.sfx);
    this.audio.setMusic(!!p.settings.music);
    this.input.sens = p.settings.sens ?? 1;
    // Ступень качества фиксируем, только если игрок выбрал её сам. Старые
    // сохранения приходят с quality: 0 из прежнего значения по умолчанию —
    // у них флага нет, и они возвращаются под автоподбор.
    if (p.settings.qualitySet && p.settings.quality != null) {
      this.renderer.autoTuned = true;
      this.renderer.setQuality(p.settings.quality);
    } else {
      this.renderer.setQuality(1);
    }
    this.ui.hud.setGold(p.gold);
    this.refreshHotbar();
    this.rollDailies();
    this._startGameplay();
    this.loop();
    this.checkOffline();
  }

  firstFrameRendered() { return this._firstFrame; }

  markReady() {
    if (this._readyAnnounced) return;
    if (!this.hasRenderedFrame || document.getElementById('loader')) {
      throw new Error('Cannot announce readiness before the game is visible');
    }
    this._readyAnnounced = true;
    this.input.reset();
    this.input.enabled = true;
    document.getElementById('ui-root').inert = false;
    this._gameplayActive = !this.isPaused();
    this.sdk.gameReady();
    this.sdk.showSticky();
    // Фора «без рекламы» считается от этого момента, а не от старта загрузки:
    // экран загрузки игрок за сессию не считает.
    this.mon.startSession();
    if (this._gameplayActive) this.sdk.gameplayStart();
  }

  _startGameplay() {
    if (this._gameplayActive) return;
    this._gameplayActive = true;
    if (this._readyAnnounced) this.sdk.gameplayStart();
  }
  _stopGameplay() {
    if (!this._gameplayActive) return;
    this._gameplayActive = false;
    if (this._readyAnnounced) this.sdk.gameplayStop();
  }

  // ── построение зоны ───────────────────────────────────────────────────────
  buildZone(zoneId, initial) {
    const z = ZONE_BY_ID[zoneId] || ZONE_BY_ID[1];
    this.zone = z;
    this.profile.zone = z.id;

    if (this.structures) { this.structures.dispose(); this.structures = null; }
    if (this.island) { this.island.dispose(); this.island = null; }
    this.display.clear();
    this.tourists.clear();
    this.detector.reset();
    this.particles.clear();
    // Объявление клада живёт в HUD отдельно от детектора. reset() убирал само
    // событие, а полоса таймера и стрелка оставались — и на чужом острове,
    // где updateTreasureEvent() выходит первой же строкой, гасить их было
    // некому: замороженный таймер висел до возвращения в хаб, а вместе с ним
    // оставалась спрятанной строка цели обучения.
    this.ui.hud.setEventTimer(null);
    this.ui.hud.setEventArrow(null);
    this._eventT = undefined;
    // остатки прошлого острова: летящие «+N¢» и подсказка взаимодействия
    // указывали на уже снесённые объекты
    this.popups.clear();
    this.nearInteract = null;
    this.ui.hud.showInteract(false);

    try {
      this._buildZoneWorld(z);
    } catch (e) {
      // Старый мир уже снесён: если новый не собрался, каждый кадр падал бы
      // на structures.platforms. Откат в хаб — безопасная гавань.
      console.error('buildZone failed', e);
      if (z.id !== 1) { this.buildZone(1, initial); return; }
      throw e;
    }
  }

  _buildZoneWorld(z) {
    this.renderer.setSky(z);
    this.sky.setZone(z);
    this.water.setZone(z);

    this.island = new Island(this.scene, z);
    this.structures = new Structures(this.scene, z);
    this.island.buildDecor(this.structures.blocked, this.rng);

    this.colliders = this.structures.colliders;

    if (z.hub) {
      this.display.build(this.structures.podiums, podiumCount(this.profile.podium),
        !!this.profile.iap.vip);
      this.restoreDisplay();
      this._syncPodiumObstacles();
      this.structures.plotDecor(this.profile.decor);
      const P = LAYOUT.plot;
      const deckY = this.structures.podiums.length ? this.structures.podiums[0].y : 0.86;
      // Точки входа и выхода держим НА настиле: раньше они лежали на пляже за
      // лестницей, и туристы шли к подиумам по воздуху на высоте помоста.
      this.tourists.setRoute({
        entry: { x: P.cx, z: P.cz + P.d / 2 - 1.2 },
        exit: { x: P.cx - 4, z: P.cz + P.d / 2 - 0.8 },
        y: deckY,
      });
      this.tourists.enabled = true;
    } else {
      this.tourists.enabled = false;
    }

    // стартовая позиция
    const sp = z.hub ? { x: 4, z: -46 } : { x: 0, z: -70 };
    this.player.pos.set(sp.x, 0, sp.z);
    this._setupBots(z);
    this.player.setGear(this.profile.detector, this.profile.shovel);
    this.detector.setGear(this.profile.detector);
    // Ступень лопаты решает, какие классы кладов вообще подмешиваются в выдачу
    // (см. data/treasure.js). Без этой строки Detector навсегда оставался на
    // нулевой лопате: в песке лежали только белые и зелёные точки, а синие,
    // фиолетовые и оранжевые встречались лишь по событию — то есть вся ветка
    // «копи на лопату ради лучших находок» не работала, а прокачанный игрок
    // получал за находку втрое меньше расчётного.
    this.detector.setShovel(this.profile.shovel);
    this.player.camYaw = Math.PI;
    this.player.camPitch = 0.42;
  }

  /**
   * Соседи по пляжу. Зерно живёт в профиле: при следующем заходе это те же
   * люди с теми же никами — случайный набор при каждом запуске сразу выдал бы
   * в них ботов. Уровень и витрина берутся из накопленного ими заработка
   * (core/Neighbors.js): соседи копают и пока игра закрыта, поэтому после
   * долгого перерыва пляж встречает подросшими табличками.
   */
  _setupBots(z) {
    const p = this.profile;
    ensureNeighbors(p, getLang() === 'ru');
    const list = neighborRoster(p);

    const sell = this.structures.sellPoint || { x: LAYOUT.sell.x, z: LAYOUT.sell.z + 3.6 };
    this.bots.setWorld({
      stands: z.hub ? this.structures.botStands : [],
      benches: this.structures.benches,
      sell,
      shop: { x: LAYOUT.shvRack.x + 4, z: LAYOUT.shvRack.z + 5.0 },
      dig: LAYOUT.dig,
      // объявленный клад: соседи видят его, но лезут только под конец таймера
      event: () => this.detector.event,
      claim: (target, who) => this.claimTarget(target, who),
      tookEvent: () => { this.detector.clearEvent(); this.ui.hud.setEventTimer(null); this._eventT = this._nextEventDelay(); },
      colliders: this.colliders,
      // проходы между постройками — считаются по фактическим коробкам
      lanes: this.structures.lanes,
      platforms: this.structures.platforms,
      island: this.island,
    });
    // На слабом железе соседей меньше и без теней. В хабе на одного больше, чем
    // участков: этот ещё копит на свой и сдаёт находки скупщику — ровно как
    // живой новичок среди обжившихся соседей.
    // Витрина соседа — это его состояние в профиле, а не декорация сцены:
    // сплавал игрок на другой остров и вернулся — стенды те же самые.
    // Отдельный save.touch() тут не нужен: число уедет в сохранение с
    // ближайшим настоящим изменением, а сами по себе чужие подиумы не стоят
    // обращения к платформе каждые полминуты.
    this.bots.setStandWatcher((slot, n) => {
      const e = p.bots.list && p.bots.list[slot];
      if (e) e.n = n;
    });
    const q = this.renderer.quality;
    const withPlots = z.hub ? this.structures.botStands.length : 0;
    this.bots.spawn(z.hub ? (q === 0 ? 3 : withPlots + 1) : (q === 0 ? 2 : 3),
      p.bots.seed + z.id * 977, list);
    this.bots.setShadows(q > 0);
    this.bots.setPopup((text, x, y, zz, color) => this.popups.show(text, x, y, zz, color, 40));
    this.bots.enabled = true;
    // ники на метках участков и на доске почёта берём из того же состава
    if (z.hub) this.structures.setPlotOwners(list, (i) => this.bots.lookOf(i));

    this.guests.clear();
    this.guests.enabled = !!z.hub;
    // Подиумы соседских витрин — препятствия: гость к дальнему ряду шёл сквозь
    // ближний. Тумбы 1.9×1.9, точки показа лежат вне кругов такого радиуса.
    const podia = [];
    for (const st of this.structures.botStands) {
      for (const s of st.spots) podia.push({ x: s.x, z: s.z, r: 0.95 });
    }
    this.guests.setObstacles(podia.length ? podia : null);
  }

  /** Гости у витрин соседей: чисто декоративные, денег игроку не приносят */
  updateGuests(dt) {
    const stands = this.structures.botStands;
    if (!stands || !stands.length) return;
    const spots = [];
    for (const st of stands) {
      if (!st.items || !st.items.length) continue;
      // гости ходят по настилу участка, как и на витрине игрока
      spots.push({
        x: st.x, y: st.y, z: st.z, value: 0,
        route: { entry: st.entry, exit: st.exit, y: st.y },
      });
    }
    this.guests.update(dt, spots, 5.5, null);
  }

  restoreDisplay() {
    const p = this.profile;
    const keep = [];
    for (const d of p.disp) {
      if (d.slot < this.display.slots.length && ITEM_BY_ID[d.id]) {
        if (this.display.place(d.slot, d)) keep.push(d);
      }
    }
    p.disp = keep;
  }

  // ── игровой цикл ──────────────────────────────────────────────────────────
  /**
   * ПОТОЛОК ЧАСТОТЫ КАДРОВ НА СЕНСОРНЫХ УСТРОЙСТВАХ.
   *
   * Телефон с экраном 120 Гц рисовал бы 120 кадров в секунду в полном разрешении
   * экрана — вдвое больше работы ради разницы, которой в игре про раскопки почти
   * не видно, зато батарея и нагрев вполне ощутимы. Шестьдесят кадров — потолок,
   * ниже него ничего не режется: если устройство не вытягивает, качеством
   * занимается автоподбор в Renderer.
   *
   * Пропускаем кадр с допуском в 8%: без него на экране ровно 60 Гц собственный
   * джиттер развёртки (16.6 вместо 16.7 мс) промахивался бы мимо порога, кадр
   * улетал в следующий такт, и вместо шестидесяти получилось бы тридцать.
   * Отсчёт ведём от последнего ОТРИСОВАННОГО кадра, поэтому dt на пропущенных
   * не теряется — физика и анимации получают честный прошедший интервал.
   */
  loop = () => {
    requestAnimationFrame(this.loop);
    const now = performance.now();
    if (this.hasRenderedFrame && this.frameCap && now - this.lastTime < this.frameCap * 0.92) return;
    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (dt > 0.1) dt = 0.1;
    if (dt < 0) dt = 0;
    this.update(dt);
    this.render();
    this.hasRenderedFrame = true;
    if (this._startCalled && this._firstFrameResolve) {
      const done = this._firstFrameResolve;
      this._firstFrameResolve = null;
      requestAnimationFrame(() => done());
    }
  };

  update(dt) {
    const p = this.profile;
    this.renderer.sampleFrame(dt);
    this.save.update(dt);

    const paused = this.isPaused();
    // Для рекламного таймера собственная пауза отсчёта ПРОЗРАЧНА. Иначе
    // остановленный ею мир на следующем же кадре читается как «геймплея нет»,
    // отсчёт отменяется сам собой, пауза снимается, и через кадр всё начинается
    // заново — вместо ролика игрок получал бы мигающий оверлей.
    const activeGameplay = !this.isPaused(true) && this.state !== 'reveal';
    this.mon.update(dt, activeGameplay, this.isCriticalMoment());

    if (!paused) {
      p.stats.playTime += dt;
      this.audio.updateMusic(dt);
      this.updateBoosts(dt);
      this.tickNeighbors(dt);
    }

    switch (this.state) {
      case 'world': this.updateWorld(dt, paused); break;
      case 'dig': this.updateDig(dt, paused); break;
      case 'clean': this.updateClean(dt, paused); break;
      // показ находки тоже стоит на паузе: иначе он досчитывался и закрывался
      // под полноэкранным роликом, и игрок не видел, что выкопал
      case 'reveal': if (!paused) this.updateReveal(dt); break;
    }

    if (this.state !== 'clean' && this.state !== 'reveal') {
      this.water.update(dt, this.renderer.camera);
      this.sky.update(this.renderer.camera, this.renderer.camera.far, paused ? 0 : dt);
      this.particles.update(dt);
      this.popups.update(dt);
      this.display.update(dt);
      this.structures?.update(dt, this.renderer.camera);
      this.renderer.updateShadow(this.player.pos);
    }

    // Пляж живёт и за открытой панелью «Пока вас не было»: соседи ходят с
    // детекторами, гости поднимаются к витринам. Замерший кадр под рассказом
    // о том, что тут происходило без игрока, читается как зависание.
    const live = this._readyAnnounced && (!paused || this.ui.softPause);
    if (live && this.state !== 'clean' && this.state !== 'reveal') {
      // Туристы платят и всплывают цифрами «+N¢», а Popups/Particles/Display
      // на крупных планах не обновляются: за двадцать секунд мойки пул из
      // двадцати всплывающих цифр забивался замороженными спрайтами, и они
      // все разом взлетали при возврате в мир. Соседи стояли, а туристы
      // ходили — толпа «телепортировалась». Условие теперь общее.
      if (this.zone?.hub) this.updateTourists(dt);
      this.bots.update(dt, this.player.pos, this.renderer.camera, this.particles, this.popups);
      if (this.zone?.hub) this.updateGuests(dt);
    }
    if (this.state === 'world' || this.state === 'dig') {
      this.updateCarryLabel();
      this.updateWaypoint(dt);
    } else {
      this.carryLabel.visible = false;
      this.waypoint.setTarget(null);
      this.waypoint.update(dt, this.player.pos);
    }
    this.updateEventArrow();

    this.scoreTimer -= dt;
    if (this.scoreTimer <= 0) {
      this.scoreTimer = 20;
      // лидерборду нечего сообщать без авторизации и без изменения счёта
      const earned = Math.min(2e9, Math.floor(p.stats.earned));
      if (earned !== this._scoreSent && this.sdk.isAuthorized()) {
        this._scoreSent = earned;
        this.sdk.setScore('dcgold', earned).catch?.(() => {});
      }
    }

    this.input.endFrame();
  }

  /**
   * Ярлык над головой с описанием находки в выбранной ячейке (как в оригинале).
   *
   * Строго по выбранной: раньше индекс зажимался до последней занятой ячейки,
   * и над пустым слотом висела карточка соседней находки — игрок читал вес и
   * цену того, чего в руках нет.
   */
  updateCarryLabel() {
    const e = this.profile.inv[this.selected];
    if (!e || this.player.mode === 'dig') { this.carryLabel.visible = false; return; }
    const info = ITEM_BY_ID[e.id];
    if (!info) { this.carryLabel.visible = false; return; }
    const key = e.id + e.cond + e.w + e.dirty;
    if (key !== this._labelKey) {
      this._labelKey = key;
      const rar = RARITY[info.rarity];
      const cond = CONDITION_BY_ID[e.cond];
      if (e.dirty) {
        drawLabel(this.carryLabel, [
          { text: `??? [${fmtWeight(e.w)}]`, color: '#8dff6a', size: 40 },
          { text: `${t('condition')}: ???`, color: '#ffffff', size: 30 },
          { text: t('chance', '???'), color: '#8dff6a', size: 32 },
          { text: '?¢', color: '#ffd84a', size: 32 },
        ]);
      } else {
        drawLabel(this.carryLabel, [
          { text: `${t(info.nameKey)} [${fmtWeight(e.w)}]`, color: rar.hex, size: 38 },
          { text: `${t('condition')}: ${t(cond.key)}`, color: cond.hex, size: 30 },
          { text: t('chance', fmtChance(itemChance(e.id))), color: rar.hex, size: 32 },
          { text: fmtGold(itemValue(e, this.bonuses())), color: '#ffd84a', size: 32 },
        ]);
      }
    }
    this.carryLabel.visible = true;
    this.carryLabel.position.set(this.player.pos.x, this.player.pos.y + 3.55, this.player.pos.z);
  }

  /**
   * Стрелка к объявленному кладу у кромки кадра.
   *
   * Точку берём на высоте маяка, а не на песке: у самой цели, когда до неё
   * пара шагов, песок уже за нижней кромкой, а звезда ещё в кадре — стрелка не
   * должна спорить с тем, что игрок и так видит.
   *
   * За камерой проекция приходит ЗЕРКАЛЬНОЙ: деление на отрицательное w меняет
   * знак обеих экранных координат. Поэтому сначала переводим точку в систему
   * камеры, там же и решаем, впереди она или сзади, и только потом проецируем.
   */
  updateEventArrow() {
    const ev = this.detector.event;
    if (!ev || this.state !== 'world') { this.ui.hud.setEventArrow(null); return; }
    const cam = this.renderer.camera;
    // матрицу камеры обновляет рендер, а мы считаем ДО него — иначе стрелка
    // отстаёт на кадр и на быстром развороте заметно виляет
    cam.updateMatrixWorld();
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();

    /**
     * Виден ли маяк. Считаем его ОТРЕЗКОМ от подошвы до звезды, а не точкой:
     * столб тридцати метров ростом, и вблизи обе его крайние точки уходят за
     * кромки — низ под нижнюю, звезда над верхней, — хотя сам столб занимает
     * пол-экрана. Проверка по точке в такой ситуации показывала стрелку у
     * клада, до которого шесть шагов.
     */
    const baseIn = this._evProject(cam, ev.x, 1.5, ev.z);
    const bx = this._evNx, by = this._evNy;
    const topIn = this._evProject(cam, ev.x, 30, ev.z);
    // Звезда «за камерой» при видимой подошве — это не «маяк сзади», а «мы
    // стоим вплотную и смотрим вниз»: столб в этом случае уходит вверх за
    // кромку кадра, то есть занимает его целиком.
    const seen = baseIn && Math.abs(bx) < 0.9 && by < 0.9 && (!topIn || this._evNy > -0.9);
    if (seen) { this.ui.hud.setEventArrow(null); return; }

    let nx = bx, ny = by;
    // клад ровно за спиной и ровно на оси даёт нулевое направление — тогда
    // отправляем стрелку вниз: «развернись»
    let len = Math.hypot(nx, ny);
    if (len < 1e-4) { nx = 0; ny = -1; len = 1; }
    const ux = nx / len, uy = ny / len;
    this.ui.hud.setEventArrow({
      xPct: 50 + ux * 41,
      yPct: 50 - uy * 39,
      deg: Math.atan2(ux, uy) * 180 / Math.PI,    // 0° — вверх, по часовой
      dist: Math.hypot(ev.x - this.player.pos.x, ev.z - this.player.pos.z),
      hex: ev.tier.hex,
    });
  }

  /**
   * Спроецировать точку мира. Кладёт экранное направление в _evNx/_evNy и
   * возвращает true, если точка ВПЕРЕДИ камеры.
   *
   * За камерой проекция приходит ЗЕРКАЛЬНОЙ: деление на отрицательное w меняет
   * знак обеих координат. Поэтому сначала переводим точку в систему камеры,
   * там же решаем, впереди она или сзади, и только потом проецируем.
   */
  _evProject(cam, x, y, z) {
    const v = this._evVec || (this._evVec = new THREE.Vector3());
    v.set(x, y, z).applyMatrix4(cam.matrixWorldInverse);
    const behind = v.z > -0.1;
    v.applyMatrix4(cam.projectionMatrix);         // applyMatrix4 сам делит на w
    let nx = behind ? -v.x : v.x;
    let ny = behind ? -v.y : v.y;
    // точка в полосе |v.z| < 0.1 делится на почти ноль: Infinity/NaN залипали
    // в стиле стрелки (left: NaN%) до следующего валидного кадра
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) { nx = 0; ny = 1; }
    this._evNx = nx;
    this._evNy = ny;
    return !behind;
  }

  /** Куда вести дорожку-указатель */
  updateWaypoint(dt) {
    const p = this.profile;
    let tgt = null;
    const bench = this.structures.benches[0];
    // Объявленный клад перебивает подсказки: он живёт полминуты, всё остальное
    // подождёт. Во время обучения — не перебивает: там дорожка учит игре.
    const ev = this.detector.event;
    if (ev && p.tut === TUT.DONE && !ev.claimedBy) {
      this.waypoint.setTarget(ev.x, ev.z, true);
      this.waypoint.update(dt, this.player.pos);
      return;
    }
    if (p.tut === TUT.GO_DIG) tgt = { x: 0, z: -24 };
    else if (p.tut === TUT.GO_CLEAN || p.tut === TUT.CLEAN) tgt = bench ? { x: bench.x, z: bench.z + 2 } : null;
    else if (p.tut === TUT.DISPLAY) tgt = this.structures.plotEntry;
    else if (p.tut === TUT.BUY) tgt = { x: LAYOUT.shvRack.x, z: LAYOUT.shvRack.z + 3 };
    else if (p.tut === TUT.DONE) {
      // после обучения ведём к верстаку, если рюкзак полон грязных находок
      const dirty = p.inv.filter((e) => e.dirty).length;
      if (p.inv.length >= this.bagCapacity() && dirty > 0 && bench) tgt = { x: bench.x, z: bench.z + 2 };
    }
    this.waypoint.setTarget(tgt ? tgt.x : null, tgt ? tgt.z : null);
    this.waypoint.update(dt, this.player.pos);
  }

  isCriticalMoment() {
    if (this.state !== 'world') return true;
    if (this.digging.active) return true;
    return false;
  }

  // ── мир ───────────────────────────────────────────────────────────────────
  updateWorld(dt, paused) {
    const p = this.profile;
    const kb = this.input.keyboardMove();
    const byKeys = (Math.abs(kb.x) + Math.abs(kb.y)) > 0;
    const move = byKeys ? kb : this.input.move;
    // Доводка камеры — только под ЭКРАННЫЙ ДЖОЙСТИК, а не под «сенсорный
    // режим». touchMode включается и от `ontouchstart`, а он есть у всех
    // ноутбуков с сенсорным экраном: там игрок ходит на WASD, и камера,
    // самовольно уезжающая на каждом «D», читается как сломанное управление.
    this.player.camFollow = this.touchMode && !byKeys;

    if (!paused) {
      const spd = 1 + SHOVELS[p.shovel].speed;
      this.player.update(dt, move, spd, this.colliders, this.island, this.structures.platforms);
      this.player.updateCamera(this.renderer.camera, this.input, dt);
      this.detector.setVisible(true);
      this.detector.update(dt, this.player, (x, z) => this.canBury(x, z), this.rng, this.audio,
        this.renderer.camera);
      this.updateTreasureEvent(dt);
      this.updateBoards(dt);
      this.updateAlerts(dt);
      this.digging.update(dt);
      this.findInteractable();

      // копать
      if (this.input.actionTaps > 0 && this.detector.canDig()) {
        const tier = this.detector.nearest.tier;
        if (p.inv.length >= this.bagCapacity()) {
          this.ui.hud.toast(t('bagFull'), 'bad');
          this.audio.deny();
        } else if (tier && tier.shovel > p.shovel) {
          // лопата не берёт: показываем, чем именно, и предлагаем ту самую
          this.offerShovel(tier);
        } else {
          this.beginDig();
        }
      }
      if (this.input.interactPressed && this.nearInteract) {
        this.doInteract(this.nearInteract);
      }
      this.updateTutorial(dt);
    } else {
      this.player.updateCamera(this.renderer.camera, { lookDX: 0, lookDY: 0, zoom: 0 }, dt);
    }
    this.ui.hud.setActionIcon('dig');
  }

  /**
   * Доска почёта в мире. Пересобираем редко — раз в пару секунд: щиты читают
   * издалека, а перерисовка трёх холстов на каждом кадре не нужна никому.
   */
  updateBoards(dt) {
    if (!this.structures || !this.structures.boardPanels) return;
    this._boardT = (this._boardT || 0) - dt;
    if (this._boardT > 0) return;
    this._boardT = 2.5;
    const p = this.profile;
    const me = t('boardYou');
    const list = beachBoard(p, me).rows;
    const gold = list.slice(0, 6).map((r) => ({ nick: r.nick, val: fmtGold(r.gold), me: r.me }));
    // Находки и время у соседей не хранятся отдельно: выводим их из заработка
    // с постоянным для каждого соседа сдвигом — цифры остаются правдоподобными
    // и, главное, не скачут между кадрами.
    const hash = (s) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) & 0xffff; return h / 0xffff; };
    const finds = list.map((r) => ({
      nick: r.nick, me: r.me,
      n: r.me ? (p.stats.cleaned || 0) : Math.round(r.gold / (140 + hash(r.nick) * 220)),
    })).sort((a, b) => b.n - a.n).slice(0, 6)
      .map((r) => ({ nick: r.nick, val: fmtGold(r.n).replace('¢', ''), me: r.me }));
    const time = list.map((r) => ({
      nick: r.nick, me: r.me,
      n: r.me ? (p.stats.playTime || 0) : Math.round(600 + r.gold / (9 + hash(r.nick) * 22)),
    })).sort((a, b) => b.n - a.n).slice(0, 6)
      .map((r) => ({ nick: r.nick, val: fmtDuration(r.n), me: r.me }));
    this.structures.setBoardRows([gold, finds, time]);
  }

  /**
   * Значки над коллекционером и смотрителем заданий.
   *
   * Каталог и задания ушли из угла экрана к живым НПС, и вместе с кнопками
   * пропала бы единственная подсказка «там что-то накопилось». Считаем раз в
   * полторы секунды: перебор всех достижений и ежедневок на каждом кадре ничего
   * не даёт — награда не появляется чаще, чем игрок успевает моргнуть.
   */
  updateAlerts(dt) {
    if (!this.structures) return;
    this._alertT = (this._alertT || 0) - dt;
    if (this._alertT > 0) return;
    this._alertT = 1.5;
    // сессия, пересёкшая полночь, получает свежие задания без перезахода
    this.rollDailies();
    const p = this.profile;

    const found = Object.keys(p.col).length;
    let col = false;
    for (let i = 0; i < COLLECTION_REWARDS.length; i++) {
      if (!p.colRewards.includes(i) && found / TOTAL_ITEMS >= COLLECTION_REWARDS[i].pct) {
        col = true;
        break;
      }
    }

    let tasks = p.quests.ids.some((id, i) => {
      const q = DAILY_POOL.find((x) => x.id === id);
      return !!q && !p.quests.done[i] && (p.quests.prog[i] || 0) >= this.questGoal(q);
    });
    if (!tasks) {
      tasks = ACHIEVEMENTS.some((a) => !p.ach.includes(a.id) && this.statValue(a.stat) >= a.goal);
    }

    this.structures.setAlerts(col, tasks);
  }

  // ── событие «редкий клад» ─────────────────────────────────────────────────
  /**
   * Раз в несколько минут на пляже объявляется клад заведомо выше того, что
   * попадается в обычной выдаче: столб света видно с любого конца острова,
   * играет фанфара, а над кадром висит подсказка. Живёт он полминуты с
   * небольшим — не начали копать, и клад уходит в песок.
   *
   * Класс и период зависят от лопаты игрока (см. eventPlan): новичку каждые
   * пять минут показывают фиолетовый, прокачанному раз в полчаса — красный.
   * Разрыв между «вижу» и «могу выкопать» — это и есть предложение купить
   * лопату, и оно возникает только когда игрок сам подошёл и ударил.
   */
  updateTreasureEvent(dt) {
    if (!this.zone || !this.zone.hub) return;
    const plan = eventPlan(this.profile.shovel);
    const ev = this.detector.event;

    if (ev) {
      if (ev.claimedBy) {
        // Копают — таймер стоит. Но если это сосед и он застрял по дороге,
        // клад нельзя держать вечно: через полминуты возвращаем его в игру.
        if (ev.claimedBy !== 'player') {
          ev.hold = (ev.hold || 0) + dt;
          if (ev.hold > 30) { ev.claimedBy = null; ev.hold = 0; }
        }
        return;
      }
      ev.age += dt;
      const left = ev.life - ev.age;
      this.ui.hud.setEventTimer(Math.max(0, left), ev.tier.hex);
      if (left <= 0) {
        this.particles.burst(18, {
          x: ev.x, y: 0.4, z: ev.z, color: ev.tier.color,
          size: 0.26, speed: 5, up: 6, life: 0.9, spread: 0.8,
        });
        this.detector.clearEvent();
        this.ui.hud.setEventTimer(null);
        this._eventT = 24 + this.rng() * 40;   // короткая пауза после провала
      }
      return;
    }

    if (this._eventT === undefined) {
      // первое событие не сразу после входа: дайте осмотреться
      this._eventT = 60 + this.rng() * 60;
    }
    this._eventT -= dt;
    if (this._eventT > 0) return;
    this._eventT = this._nextEventDelay();

    const spot = this._eventSpot();
    if (!spot) { this._eventT = 20; return; }
    this.detector.spawnEvent(spot.x, spot.z, plan.tier, EVENT_LIFE);
    this.audio.treasureAlert();
    this.ui.hud.eventFlash(t('eventFound', t(plan.tier.key)), plan.tier.hex);
    this.ui.hud.setEventTimer(EVENT_LIFE, plan.tier.hex);
  }

  /**
   * Пауза до следующего события ПО ПЛАНУ (см. eventPlan). Ставится во всех
   * точках, где событие закончилось успехом: раньше там писали undefined, и
   * срабатывала ветка «первого события» (60–120 с) — задуманные 4–30 минут
   * не работали никогда, красный клад у прокачанного игрока шёл каждые
   * полторы минуты и превращался из события в рутину.
   */
  _nextEventDelay() {
    const plan = eventPlan(this.profile.shovel);
    return plan.min + this.rng() * (plan.max - plan.min);
  }

  /** Место для события: в зоне раскопок, но не под ногами у игрока */
  _eventSpot() {
    const D = LAYOUT.dig;
    for (let i = 0; i < 40; i++) {
      const x = D.x0 + this.rng() * (D.x1 - D.x0);
      const z = D.z0 + this.rng() * (D.z1 - D.z0);
      if (!this.canBury(x, z)) continue;
      if (Math.hypot(x - this.player.pos.x, z - this.player.pos.z) < 12) continue;
      return { x, z };
    }
    return null;
  }

  /** Предложение купить лопату, которой берётся этот клад */
  offerShovel(tier) {
    this.audio.deny();
    if (this._offerAt && performance.now() - this._offerAt < 1200) return;
    this._offerAt = performance.now();
    this.ui.open('shovelOffer', { tier });
  }

  /**
   * Клад заняли. Пока кто-то копает, чужая лопата к нему не лезет — иначе двое
   * встают в одну яму и оба получают находку.
   */
  claimTarget(target, who) {
    if (!target || (target.claimedBy && target.claimedBy !== who)) return false;
    target.claimedBy = who;
    return true;
  }

  /**
   * Где вообще лежат клады.
   *
   * Раньше это был весь остров южнее каната — почти двести метров пляжа, по
   * которым цели расползались так, что между двумя находками игрок шёл дольше,
   * чем копал. Теперь это оговорённый прямоугольник между двумя канатами:
   * плотность целей та же, а ходьбы втрое меньше.
   */
  canBury(x, z) {
    if (!this.island || !this.island.contains(x, z, 6)) return false;
    const D = LAYOUT.dig;
    return x > D.x0 && x < D.x1 && z > D.z0 && z < D.z1;
  }

  findInteractable() {
    let best = null, bd = 1e9;
    const px = this.player.pos.x, pz = this.player.pos.z;
    for (const it of this.structures.interactables) {
      const d = Math.hypot(it.x - px, it.z - pz);
      if (d < it.r && d < bd) { bd = d; best = it; }
    }
    // подиумы
    if (this.zone?.hub) {
      for (const s of this.display.slots) {
        const d = Math.hypot(s.x - px, s.z - pz);
        if (d < 2.4 && d < bd) {
          bd = d;
          best = { type: s.entry ? 'podiumTake' : 'podiumPlace', key: s.entry ? 'pTake' : 'pPlace', data: { slot: s.i } };
        }
      }
    }
    this.nearInteract = best;
    this.ui.hud.showInteract(!!best, best ? best.key : '');
  }

  doInteract(it) {
    switch (it.type) {
      case 'shopGear': this.ui.open('shop', it.data); break;
      case 'shopSpray': this.ui.open('shop', { tab: 'spray' }); break;
      case 'sell': this.ui.open('bag'); break;
      case 'clean': this.startCleanFirstDirty(); break;
      case 'travel': this.ui.open('travel'); break;
      case 'board': this.ui.open('board'); break;
      case 'collection': this.ui.open('collection'); break;
      case 'tasks': this.ui.open('tasks'); break;
      case 'plotUpgrade': this.ui.open('plot'); break;
      case 'podiumPlace': this.ui.open('picker', { slot: it.data.slot }); break;
      case 'podiumTake': this.takeFromPodium(it.data.slot); break;
    }
  }

  teleport(where) {
    // Кнопки телепорта во время раскопки не прячутся, а состояние 'dig'
    // телепорт не сбрасывает: яма, звук ударов и частицы оставались на старой
    // точке, персонаж махал лопатой посреди участка, и finishDig() всё равно
    // выдавал находку — то есть «копать откуда угодно».
    if (this.state !== 'world') {
      this.ui.hud.toast(t('busyDigging'), 'bad');
      this.audio.deny();
      return;
    }
    if (!this.zone?.hub) {
      this.travelTo(1);
      return;
    }
    // На рынок высаживаем на площадь ПЕРЕД торговым рядом. Прежняя точка
    // (угол лавки снаряжения) лежала вплотную за стойкой с лопатами: до
    // препятствия оставалось 10 см, и игрок оказывался носом в её заднюю
    // стенку. Тут же — открытый песок, до стойки лопат и до скупщика
    // примерно поровну, а прилавок со спреями в двух шагах.
    const to = where === 'home'
      ? { x: LAYOUT.plot.cx, z: LAYOUT.plot.cz + LAYOUT.plot.d / 2 + 7 }
      : { x: LAYOUT.sprayRack.x, z: LAYOUT.sprayRack.z + 4.5 };
    this.player.pos.set(to.x, 0, to.z);
    // Смотрим НА цель, а не от неё: камера ставится в направлении camYaw от
    // игрока, значит взгляд идёт в противоположную сторону. С прежним Math.PI
    // игрок после каждого телепорта разглядывал море и разворачивался вручную.
    this.player.camYaw = 0;
    this.player.facing = Math.PI;
    this.player.group.rotation.y = Math.PI;
    this.audio.ui();
  }

  // ── копание ───────────────────────────────────────────────────────────────
  beginDig() {
    const t0 = this.detector.nearest;
    if (!t0) return;
    if (!this.claimTarget(t0, 'player')) return;   // сосед добрался первым
    this.state = 'dig';
    // объявленный клад со снятым таймером остаётся на месте до конца раскопки
    this.ui.hud.setEventTimer(null);
    this.digTarget = this.detector.consumeTarget();
    this.player.setMode('dig');
    this.detector.setVisible(false);
    this.digging.start(this.digTarget.x, this.digTarget.z, this.zone.digMul, this.zone.sand);
    this.ui.hud.showDig(true);
    this.ui.hud.setDig(0);
    this.ui.hud.showInteract(false);
    // подойти вплотную
    const dx = this.digTarget.x - this.player.pos.x;
    const dz = this.digTarget.z - this.player.pos.z;
    this.player.facing = Math.atan2(dx, dz);
    // Не «=== START_DIG», а все ранние шаги разом: тап может прийти в тот же
    // кадр, когда canDig() впервые стал истинным (или цель лежит в 4-метровом
    // буфере у черты зоны) — тогда копание начинается прямо из GO_DIG/FIND,
    // и обучение застревало на «обнаружьте предмет» с находкой в руках.
    if (this.profile.tut < TUT.SPAM) this.setTut(TUT.SPAM);
  }

  updateDig(dt, paused) {
    if (paused) return;
    this.player.update(dt, { x: 0, y: 0 }, 1, this.colliders, this.island, this.structures.platforms);
    this.player.updateCamera(this.renderer.camera, this.input, dt);
    this.digging.update(dt);

    const taps = this.input.actionTaps + (this.input.actionHeld && this.autoHold(dt) ? 1 : 0);
    for (let i = 0; i < taps; i++) {
      const power = SHOVELS[this.profile.shovel].power * (this.profile.iap.powershovel ? 2 : 1);
      this.player.swing();
      this.player.addShake(0.35);
      this.audio.digHit(Math.min(1, power / 20));
      if (this.digging.hit(power)) { this.finishDig(); return; }
    }
    this.ui.hud.setDig(this.digging.ratio);
  }

  autoHold(dt) {
    this._holdT = (this._holdT || 0) - dt;
    if (this._holdT <= 0) { this._holdT = 0.28; return true; }
    return false;
  }

  finishDig() {
    const p = this.profile;
    this.ui.hud.showDig(false);
    this.audio.digDone();
    this.player.addShake(0.8);
    // Класс клада не подменяет таблицу находок, а двигает её: множитель удачи
    // тянет ролл к верху таблицы острова, а `tier` остаётся на находке и
    // добавляет надбавку к цене — см. itemValue().
    const tier = (this.digTarget && this.digTarget.tier) || null;
    const entry = makeFind(this.zone.id, this.luck() * (tier ? tier.luck : 1), this.rng);
    if (tier && tier.i > 0) entry.tier = tier.id;
    if (this.digTarget && this.digTarget.event) {
      // выкопанное событие уводит таймер на новый круг — по плану, не «60 секунд»
      this._eventT = this._nextEventDelay();
      this.particles.burst(30, {
        x: this.digTarget.x, y: 0.4, z: this.digTarget.z, color: tier ? tier.color : 0xffffff,
        size: 0.3, speed: 8, up: 9, life: 1.2, spread: 0.9,
      });
    }
    // Мгновенная очистка (покупка/награда) минует finishClean(), а там живут
    // счётчик вымытого и ежедневка «почистить N». Без этих двух строк у
    // владельца покупки stats.cleaned навсегда оставался нулём: три достижения
    // и две из десяти ежедневок становились недостижимы.
    if (p.iap.instantclean) {
      entry.dirty = 0;
      p.stats.cleaned++;
      this.addQuest('clean', 1);
    }
    p.inv.push(entry);
    p.stats.dug++;
    this.addQuest('dig', 1);
    this.state = 'world';
    this.player.setMode(entry.dirty ? 'carry' : 'walk');
    if (entry.dirty) this.player.showClump(true, entry.seed);
    this.selected = p.inv.length - 1;
    this.refreshHotbar();
    this.save.touch();
    // Обучение двигаем В ЛЮБОМ случае. Раньше шаг стоял только в ветке грязной
    // находки, и с мгновенной очисткой обучение застревало на «копайте» —
    // навсегда: updateTutorial() дальше SPAM само не идёт, цель висела на
    // экране до конца игры, а маршрут к объявленному кладу (он включается
    // только на TUT.DONE) не включался никогда.
    if (p.tut <= TUT.SPAM) {
      // «<=», а не «===»: раскопка закончена — значит, все шаги до «отнесите
      // на верстак» пройдены делом, в каком бы из них обучение ни числилось
      this.setTut(entry.dirty ? TUT.GO_CLEAN : TUT.DISPLAY);
    }
    if (!entry.dirty) {
      this.registerFind(entry);
      this.beginReveal(entry);
    }
  }

  // ── очистка ───────────────────────────────────────────────────────────────
  startCleanFirstDirty() {
    const i = this.profile.inv.findIndex((e) => e.dirty);
    if (i < 0) { this.ui.hud.toast(t('nothingToClean'), 'bad'); this.audio.deny(); return; }
    this.startCleanIndex(i);
  }

  startCleanIndex(i) {
    // Мыть можно только из мира. Кнопки HUD во время копания не прячутся, и
    // через «Рюкзак → Почистить» игрок уходил в мойку прямо из состояния 'dig'.
    // Красный крест в мойке возвращал state в 'world', но player.mode оставался
    // 'dig' — а движение в Player.update заблокировано именно им. Персонаж
    // оставался обездвижен до перезагрузки страницы.
    if (this.state !== 'world') {
      // молча ничего не делать нельзя: кнопка в рюкзаке остаётся нажимаемой
      this.ui.hud.toast(t('busyDigging'), 'bad');
      this.audio.deny();
      return;
    }
    const e = this.profile.inv[i];
    if (!e || !e.dirty) return;
    this.cleanIndex = i;
    this.state = 'clean';
    this.cleaning.begin(e, this.profile.spray);
    this.ui.hud.showClean(true);
    this.ui.hud.setClean(0);
    this.ui.hud.setCleanMode(true, this.dirtyCount());
    this.scene.visible = false;
    if (this.profile.tut === TUT.GO_CLEAN) this.setTut(TUT.CLEAN);
  }

  dirtyCount() { return this.profile.inv.filter((e) => e.dirty).length; }

  updateClean(dt, paused) {
    if (paused) return;
    if (this.input.interactPressed) { this.cancelClean(); return; }
    const ndc = this.pointerNDC();
    // Мыть = держать палец/кнопку мыши прямо на сцене и водить. Раньше на
    // телефоне для этого требовались две руки: одна на круглой кнопке
    // действия, вторая — на экране, чтобы целиться.
    const pressed = this.input.actionHeld || this.input._pointers.size > 0;
    this.cleaning.update(dt, ndc, pressed, this.audio);
    this.ui.hud.setClean(this.cleaning.progress, this.cleaning.hint);
    if (this.cleaning.done) this.finishClean();
  }

  cancelClean() {
    // МОЙКА УЖЕ ЗАКОНЧЕНА — ЗАСЧИТЫВАЕМ, А НЕ ОТМЕНЯЕМ.
    // Между «прогресс дошёл до 100%» и `done` проходит 0.8 с на анимацию, а
    // HUD в это время уже пишет «Готово!». Крест и клавиша E в это окно
    // стирали результат начисто: маска обнулена, но dirty оставался, и всю
    // мойку приходилось проходить заново. Окно узкое, но кнопка в нём прямо
    // приглашает нажать.
    if (this.cleaning.finishT !== null) { this.finishClean(); return; }
    this.audio.stopSpray();
    this.cleaning.end();
    this.ui.hud.showClean(false);
    this.ui.hud.showInteract(false);
    this.ui.hud.setCleanMode(false);
    this.scene.visible = true;
    this.state = 'world';
    this.cleanQueue = false;
    // Страховка на выход из крупного плана: поза персонажа задаётся только в
    // точках смены состояния, и любая, которая забыла её вернуть, оставляла
    // игрока в позе копания — а в ней движение заблокировано.
    this.ui.hud.showDig(false);
    this.player.setMode(this.profile.inv.some((e) => e.dirty) ? 'carry' : 'walk');
  }

  pointerNDC() {
    const r = this.canvas.getBoundingClientRect();
    const p = [...this.input._pointers.values()][0];
    let cx, cy;
    if (p) { cx = p.x; cy = p.y; }
    else if (this.input.hasHover) { cx = this.input.hoverX; cy = this.input.hoverY; }
    else return { x: 0, y: 0.05 };
    return {
      x: ((cx - r.left) / r.width) * 2 - 1,
      y: -((cy - r.top) / r.height) * 2 + 1,
    };
  }

  finishClean() {
    const p = this.profile;
    this.audio.stopSpray();
    const entry = p.inv[this.cleanIndex];
    this.cleaning.end();
    this.ui.hud.showClean(false);
    this.ui.hud.setCleanMode(false);
    this.scene.visible = true;
    if (!entry) { this.state = 'world'; return; }
    entry.dirty = 0;
    p.stats.cleaned++;
    this.addQuest('clean', 1);
    this.registerFind(entry);
    this.refreshHotbar();
    this.save.touch();
    this.player.showClump(false);
    this.player.setMode('walk');
    if (p.tut === TUT.CLEAN) this.setTut(TUT.DISPLAY);
    // если в рюкзаке ещё есть грязь — вернёмся к мойке сразу после показа,
    // чтобы не бегать к верстаку за каждой находкой
    this.cleanQueue = this.dirtyCount() > 0 && this.nearBench();
    this.beginReveal(entry);
  }

  nearBench() {
    return !!this.structures?.interactables.some((x) => x.type === 'clean' &&
      Math.hypot(x.x - this.player.pos.x, x.z - this.player.pos.z) < x.r + 1.5);
  }

  registerFind(entry) {
    const p = this.profile;
    const info = ITEM_BY_ID[entry.id];
    const rec = p.col[entry.id];
    const condOrder = (id) => ['junk', 'poor', 'ok', 'good', 'great', 'pristine'].indexOf(id);
    this.isNewFind = !rec;
    if (!rec) {
      p.col[entry.id] = { n: 1, bc: entry.cond, bw: entry.w };
      p.stats.collected = Object.keys(p.col).length;
      if (info.rarity === 'secret') p.stats.secrets++;
    } else {
      rec.n++;
      if (condOrder(entry.cond) > condOrder(rec.bc)) rec.bc = entry.cond;
      if (entry.w > (rec.bw || 0)) rec.bw = entry.w;
    }
    if (entry.cond === 'pristine') p.stats.pristine++;
    this.addQuest('rarity', 1, info.rarity);
  }

  // ── показ находки ─────────────────────────────────────────────────────────
  beginReveal(entry) {
    this.state = 'reveal';
    this.scene.visible = false;
    this.reveal.begin(entry);
    const info = ITEM_BY_ID[entry.id];
    const val = itemValue(entry, this.bonuses());
    this.ui.hud.setRevealData(entry, this.isNewFind, val);
    this.ui.hud.showReveal(true);
    // подписи набраны clamp()-ами и на разных экранах занимают от четверти до
    // половины высоты — меряем по факту и отдаём сцене, чтобы находка встала
    // ровно над текстом, а не под ним
    this.reveal.setTextBand(this.ui.hud.revealTextFraction());
    this.audio.reveal(['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic', 'secret'].indexOf(info.rarity));
    this.revealRoll = 0;
  }

  updateReveal(dt) {
    this.reveal.update(dt);
    this.revealRoll += dt;
    // ВЫДЕРЖКА ПЕРЕД ЗАКРЫТИЕМ.
    // Копание — намеренно спамовая механика, и тап, которым игрок ещё лупил по
    // лопате, прилетал в тот же кадр, что и показ находки: главный момент
    // отдачи (название, состояние, вес, цена, шанс) пропадал мгновенно, и
    // игрок просто не видел, что выкопал. Полсекунды хватает, чтобы палец
    // остановился, и не мешает закрыть показ осознанным тапом.
    if (this.reveal.finished || (this.revealRoll > 0.5 && this.input.actionTaps > 0)) this.endReveal();
  }

  endReveal() {
    this.reveal.end();
    this.ui.hud.showReveal(false);
    this.scene.visible = true;
    this.state = 'world';
    this.player.setMode(this.profile.inv.some((e) => e.dirty) ? 'carry' : 'walk');
    if (this.profile.inv.some((e) => e.dirty)) {
      const d = this.profile.inv.find((e) => e.dirty);
      this.player.showClump(true, d.seed);
    }
    this.refreshHotbar();
    if (this.cleanQueue) {
      this.cleanQueue = false;
      const i = this.profile.inv.findIndex((e) => e.dirty);
      if (i >= 0) this.startCleanIndex(i);
    }
  }

  // ── витрина и туристы ─────────────────────────────────────────────────────
  /**
   * Всё про доход участка в одном месте — формула и её разбор в data/plot.js.
   * Гости приходят по интервалу от числа занятых подиумов, а размер чаевых
   * выводится обратным ходом из дохода: так «+N¢» над гостем по-прежнему
   * пропорционален находке, у которой он остановился, но суммарный поток денег
   * задаётся кривой, а не перемножением бонусов.
   */
  plotEconomy() {
    const b = this.bonuses();
    const spots = this.display.occupiedSpots(b);
    if (!spots.length) return { b, spots, attr: 0, interval: 0, perSec: 0, perVisit: 0 };
    return this._economyFrom(spots, b);
  }

  /**
   * Витрина СТРОИТСЯ только в хабе: на других островах display.slots пуст, и
   * доход участка считался нулём. Из-за этого «пока вас не было» не начисляло
   * ничего игроку, который вышел из игры на втором-восьмом острове, — то есть
   * почти всегда, ведь копают именно там. Здесь та же экономика, но по
   * сохранённому состоянию витрины: цены находок не зависят от того, стоят ли
   * сейчас в сцене подиумы.
   */
  savedPlotEconomy() {
    const b = this.bonuses();
    const spots = [];
    for (const d of this.profile.disp) {
      if (ITEM_BY_ID[d.id]) spots.push({ x: 0, y: 0, z: 0, value: itemValue(d, b), i: d.slot });
    }
    if (!spots.length) return { b, spots, attr: 0, interval: 0, perSec: 0, perVisit: 0 };
    return this._economyFrom(spots, b);
  }

  _economyFrom(spots, b) {
    const attr = spots.reduce((s, x) => s + x.value, 0);
    const perSec = PLOT_CFG.yield * Math.pow(attr + PLOT_CFG.warm, PLOT_CFG.exp)
      * (1 + b.tip) * (1 + b.rate);
    // Нижний порог применяется ПОСЛЕДНИМ, уже после бонуса к потоку. Иначе
    // «туристы ×3» из рекламы разгоняли спавн до одного гостя в 0.7 секунды,
    // пул из десяти моделей кончался — и обещанный бонус наполовину пропадал.
    // Теперь при упоре в порог растёт размер чаевых, а доход остаётся ровно
    // таким, каким его считает формула.
    const interval = Math.max(PLOT_CFG.minInterval,
      Math.min(PLOT_CFG.maxInterval, PLOT_CFG.perPodium / spots.length) / (1 + b.rate));
    return { b, spots, attr, interval, perSec, perVisit: perSec * interval };
  }

  /**
   * Подиумы витрины игрока — препятствия для туристов (см. Tourists._avoid).
   * Список пересобирается при каждой перестройке витрины: докупленный подиум
   * должен стать препятствием сразу, а не после смены острова.
   */
  _syncPodiumObstacles() {
    this.tourists.setObstacles(
      this.display.slots.map((s) => ({ x: s.x, z: s.z, r: 0.8 })));
  }

  updateTourists(dt) {
    const e = this.plotEconomy();
    const { spots, attr, interval } = e;
    if (!spots.length) { this.tourists.update(dt, spots, PLOT_CFG.maxInterval, null); return; }
    this.tourists.update(dt, spots, interval, (spot, x, y, z) => {
      // доля гостя = во сколько раз эта находка дороже средней по витрине
      const share = attr > 0 ? (spot.value * spots.length) / attr : 1;
      const tip = Math.max(PLOT_CFG.minTip, Math.round(e.perVisit * share));
      this.addGold(tip);
      this.profile.stats.tourists++;
      this.addQuest('tourist', 1);
      this.popups.show('+' + fmtGold(tip), x, y, z);
      this.audio.coin(1);
      if (this.profile.tut === TUT.TOURIST) this.setTut(TUT.BUY);
    });
  }

  placeOnPodium(slot, invIndex) {
    const p = this.profile;
    const e = p.inv[invIndex];
    if (!e || e.dirty) return;
    if (!this.display.place(slot, e)) { this.ui.hud.toast(t('displayFull'), 'bad'); return; }
    p.inv.splice(invIndex, 1);
    // класс клада переносим вместе с находкой: он входит в её цену, а значит и
    // в привлекательность витрины. Без него находка из красного луча теряла
    // надбавку, стоило поставить её на подиум и перезайти в игру.
    p.disp.push({ slot, id: e.id, cond: e.cond, w: e.w, tier: e.tier, dirty: 0 });
    this.refreshHotbar();
    this.save.touch();
    this.ui.hud.toast(t('placedOnStand'), 'good');
    this.audio.ui();
    if (p.tut === TUT.DISPLAY) {
      this.setTut(TUT.TOURIST);
      this.tourists.spawnT = 1.2;   // первый турист приходит сразу
    }
  }

  takeFromPodium(slot) {
    const p = this.profile;
    if (p.inv.length >= this.bagCapacity()) { this.ui.hud.toast(t('bagFull'), 'bad'); this.audio.deny(); return; }
    const e = this.display.take(slot);
    if (!e) return;
    p.disp = p.disp.filter((d) => d.slot !== slot);
    p.inv.push({ id: e.id, cond: e.cond, w: e.w, tier: e.tier, dirty: 0 });
    this.refreshHotbar();
    this.save.touch();
    this.ui.hud.toast(t('tookFromStand'), 'good');
    this.audio.ui();
  }

  // ── экономика ─────────────────────────────────────────────────────────────
  luck() {
    const p = this.profile;
    let l = DETECTORS[p.detector].luck;
    l *= 1 + this.collectionLuck();
    if (p.iap.vip) l *= 1.5;
    if (this.boosts.luck > 0) l *= 2;
    return l;
  }

  collectionLuck() {
    let v = 0;
    for (const i of this.profile.colRewards) if (COLLECTION_REWARDS[i]) v += COLLECTION_REWARDS[i].luck;
    return v;
  }

  bonuses() {
    const p = this.profile;
    let tip = 0, rate = 0, value = 0;
    for (const id of p.decor) {
      const d = DECOR_BY_ID[id];
      if (!d) continue;
      tip += d.tip || 0;
      rate += d.rate || 0;
      value += d.valueBonus || 0;
    }
    // ВИП — платная надбавка, и она должна ощущаться, но не превращать участок
    // в единственный источник дохода: вместе с полным декором это уже больше,
    // чем даёт лопата, и +100% сверху делали копание бессмысленным
    if (p.iap.vip) tip += 0.75;
    // Буст обещает «×3» — держим слово и при купленном декоре: аддитивные
    // +2.0 к rate давали ×3 только на пустом участке, а с полным декором ×2.5.
    if (this.boosts.tour > 0) rate = (1 + rate) * 3 - 1;
    return { tip, rate, value };
  }

  /**
   * Экономика витрины для ЦИФР на экране и для оффлайн-начисления. Отличается
   * от plotEconomy() ровно одним: если подиумов сейчас нет в сцене (мы не в
   * хабе), берём сохранённое состояние витрины вместо нуля.
   */
  plotStats() {
    const e = this.plotEconomy();
    return e.spots.length ? e : this.savedPlotEconomy();
  }

  attraction() { return this.plotStats().attr; }

  incomePerSec() { return this.plotStats().perSec; }

  /** Секунд между туристами при нынешней витрине (0 — витрина пуста) */
  touristInterval() { return this.plotStats().interval; }

  incomePerMin() { return this.incomePerSec() * 60; }

  /**
   * Множитель наград по самому дальнему открытому острову. Ежедневки,
   * реклама и мешки золота платят «минутами игры», а не фиксированной суммой:
   * без этого к четвёртому острову любая награда меньше одной находки.
   */
  rewardScale() {
    const z = Math.max(1, ...this.profile.zones);
    return REWARD_SCALE[Math.min(z, REWARD_SCALE.length - 1)] || 1;
  }

  bagCapacity() {
    const p = this.profile;
    return BAGS[p.bag].slots + (p.iap.nolimitbag ? 10 : 0);
  }

  addGold(v, silent) {
    const p = this.profile;
    p.gold += v;
    if (v > 0) p.stats.earned += v;
    this.ui.hud.setGold(p.gold, silent ? 0 : v);
    this.save.touch();
  }

  spendGold(v) {
    const p = this.profile;
    if (p.gold < v) { this.ui.hud.toast(t('needGold'), 'bad'); this.audio.deny(); return false; }
    p.gold -= v;
    this.ui.hud.setGold(p.gold, -v);
    this.save.touch();
    return true;
  }

  sellIndex(i) {
    const p = this.profile;
    const e = p.inv[i];
    if (!e) return;
    if (e.dirty) { this.ui.hud.toast(t('cleanFirst'), 'bad'); this.audio.deny(); return; }
    const v = itemValue(e, this.bonuses());
    p.inv.splice(i, 1);
    this.addGold(v);
    p.stats.sold++;
    this.lastSell = v;
    this.addQuest('sell', v);
    this.audio.cash();
    this.ui.hud.toast(t('soldFor', fmtGold(v)), 'good');
    this.refreshHotbar();
    // Предложение удвоить выручку здесь НЕ показываем. Продажа поштучно идёт
    // из открытого рюкзака, а модалка удвоения заменяет собой панель — игрок
    // продавал одну находку и вылетал из списка, где собирался продать ещё
    // пять. Предложение живёт на «Продать всё»: там это естественная точка
    // «я закончил», а не середина работы.
  }

  sellAll() {
    const p = this.profile;
    let total = 0, n = 0;
    for (let i = p.inv.length - 1; i >= 0; i--) {
      const e = p.inv[i];
      if (e.dirty) continue;
      total += itemValue(e, this.bonuses());
      p.inv.splice(i, 1);
      n++;
    }
    if (!n) { this.ui.hud.toast(t('nothingToSell'), 'bad'); this.audio.deny(); return; }
    this.addGold(total);
    p.stats.sold += n;
    this.lastSell = total;
    this.addQuest('sell', total);
    this.audio.cash();
    this.ui.hud.toast(t('soldCount', n, fmtGold(total)), 'good');
    this.refreshHotbar();
    this.offerDoubleSale(total);
  }

  offerDoubleSale(v) {
    if (v < 150) return;
    // Не чаще раза в пять минут. Предложение после КАЖДОЙ продажи означало
    // +100% ко всему доходу игры за ролики — кривая прохождения сжималась вдвое.
    if (this._dblOfferAt && Date.now() - this._dblOfferAt < 300000) return;
    this._dblOfferAt = Date.now();
    this._pendingDouble = v;
    this.ui.open('double', { amount: v });
  }

  async rewardDoubleSale() {
    const v = this._pendingDouble || this.lastSell;
    if (!v) return;
    const ok = await this.mon.showReward();
    if (ok === null) return;                        // второй тап по кнопке — не сбой
    if (ok) { this.addGold(v); this.ui.hud.toast('+' + fmtGold(v), 'good'); }
    else this.ui.hud.toast(t('rvFailed'), 'bad');
    this._pendingDouble = 0;
  }

  async rewardLuck() {
    const ok = await this.mon.showReward();
    if (ok === null) return;
    if (ok) { this.boosts.luck = 180; this.ui.hud.toast(t('rvLuck'), 'good'); this.audio.levelUp(); }
    else this.ui.hud.toast(t('rvFailed'), 'bad');
  }

  async rewardTourists() {
    const ok = await this.mon.showReward();
    if (ok === null) return;
    if (ok) { this.boosts.tour = 300; this.ui.hud.toast(t('rvTourists'), 'good'); this.audio.levelUp(); }
    else this.ui.hud.toast(t('rvFailed'), 'bad');
  }

  /** Сколько даёт «золото за рекламу» — примерно пять минут дохода */
  videoGold() { return Math.max(500, Math.round(650 * this.rewardScale())); }

  /**
   * Кулдаун «золота за видео». Награда равна минутам дохода, а ролик идёт
   * полминуты: без паузы крутить рекламу было в 4–7 раз выгоднее, чем копать,
   * на ЛЮБОМ острове — оптимальной стратегией становилось не играть.
   */
  goldRvReadyIn() {
    return Math.max(0, 300 - (Date.now() - (this._goldRvAt || 0)) / 1000);
  }

  async rewardGold() {
    if (this.goldRvReadyIn() > 0) return;
    const ok = await this.mon.showReward();
    if (ok === null) return;                        // другой показ уже идёт
    if (ok) { this._goldRvAt = Date.now(); this.addGold(this.videoGold()); this.audio.cash(); }
    else this.ui.hud.toast(t('rvFailed'), 'bad');
    this.ui.refreshOpen();
  }

  async rewardInstantClean() {
    const p = this.profile;
    const dirty = p.inv.filter((e) => e.dirty);
    if (!dirty.length) return;
    const ok = await this.mon.showReward();
    if (ok === null) return;
    if (!ok) { this.ui.hud.toast(t('rvFailed'), 'bad'); return; }
    for (const e of dirty) { e.dirty = 0; this.registerFind(e); p.stats.cleaned++; }
    this.addQuest('clean', dirty.length);
    this.player.showClump(false);
    this.player.setMode('walk');
    this.refreshHotbar();
    this.save.touch();
    this.audio.levelUp();
    this.ui.hud.toast(t('cleanDone'), 'good');
  }

  updateBoosts(dt) {
    if (this.boosts.luck > 0) this.boosts.luck -= dt;
    if (this.boosts.tour > 0) this.boosts.tour -= dt;
    const list = [];
    if (this.boosts.luck > 0) list.push({ key: 'boostLuck', time: this.boosts.luck });
    if (this.boosts.tour > 0) list.push({ key: 'boostTour', time: this.boosts.tour });
    this.ui.hud.setBoosts(list);
    // Значок «есть что взять»: считаем незанятые бонусы за видео. Пока буст
    // тикает, второй раз его брать незачем — и кнопка честно гаснет.
    // «Золото за видео» считается свободным только вне своего кулдауна:
    // с константой 1 значок горел всегда и переставал быть уведомлением.
    let free = this.goldRvReadyIn() > 0 ? 0 : 1;
    if (this.boosts.luck <= 0) free++;
    if (this.boosts.tour <= 0) free++;
    this.ui.hud.setOffers(free);
  }

  // ── покупки снаряжения ────────────────────────────────────────────────────
  buyGear(kind, index) {
    const list = { detector: DETECTORS, shovel: SHOVELS, spray: SPRAYS, bag: BAGS }[kind];
    const g = list && list[index];
    const p = this.profile;
    // проверка диапазона ДО обращения к g.cost: на последней ступени
    // `index === p[kind] + 1` проходит, а записи с таким номером уже нет
    if (!g || index !== p[kind] + 1) return false;
    if (!this.spendGold(g.cost)) return false;
    p[kind] = index;
    if (kind === 'detector') { this.player.setGear(p.detector, p.shovel); this.detector.setGear(p.detector); }
    if (kind === 'shovel') { this.player.setGear(p.detector, p.shovel); this.detector.setShovel(p.shovel); }
    this.audio.levelUp();
    this.ui.hud.toast(t(g.id) + ' — ' + t('bought'), 'good');
    this.save.touch();
    if (kind === 'shovel' && p.tut === TUT.BUY) this.setTut(TUT.DONE);
    return true;
  }

  buyPodium() {
    const p = this.profile;
    const nxt = PODIUMS[p.podium + 1];
    if (!nxt) return;
    if (!this.spendGold(nxt.cost)) return;
    p.podium++;
    this.display.build(this.structures.podiums, podiumCount(p.podium), !!p.iap.vip);
    this.restoreDisplay();
    this._syncPodiumObstacles();
    this.audio.levelUp();
    this.save.touch();
  }

  buyDecor(id) {
    const p = this.profile;
    const d = DECOR_BY_ID[id];
    if (!d || p.decor.includes(id)) return;
    if (!this.spendGold(d.cost)) return;
    p.decor.push(id);
    // купленное украшение сразу встаёт на настил — бонус без картинки
    // читался как обман на 8 миллионов
    if (this.zone?.hub && this.structures) this.structures.plotDecor(p.decor);
    this.audio.levelUp();
    this.save.touch();
  }

  unlockZone(id) {
    const p = this.profile;
    const z = ZONE_BY_ID[id];
    if (!z || p.zones.includes(id)) return;
    if (!this.spendGold(z.cost)) return;
    p.zones.push(id);
    p.stats.zones = p.zones.length;
    this.audio.levelUp();
    this.ui.hud.toast(t(z.nameKey), 'good');
    this.save.touch();
  }

  async travelTo(id) {
    if (!this.profile.zones.includes(id)) return;
    // Единственный заплыв за раз. Без этого двойной тап по «Домой» на чужом
    // острове давал два travelTo: первый ждал showBreak() (до 45 с таймаута),
    // второй проходил мимо кулдауна и пересобирал остров, а потом это же
    // делал первый — полная разборка и сборка мира дважды подряд.
    if (this._traveling) return;
    this._traveling = true;
    try {
      this.ui.close();
      await this.mon.showBreak();
      this.buildZone(id);
      this.save.touch();
      this.audio.splash();
    } finally {
      this._traveling = false;
    }
  }

  // ── покупки за валюту платформы (Яны) ─────────────────────────────────────
  async loadCatalog() {
    this.catalog = await this.sdk.getCatalog();
  }

  /**
   * Каталог мог не приехать при старте (нет сети, платежи поднялись позже
   * загрузки). Панели с ценами зовут это при каждой отрисовке: дёшево, если
   * каталог уже есть, а если нет — открытая панель перерисуется с ценами,
   * как только он доедет.
   */
  async ensureCatalog() {
    if ((this.catalog && this.catalog.length) || this._catalogLoading) return;
    // после неудачи не долбим платежи (до 10 с на попытку) на каждую перерисовку
    if (this._catalogFailAt && Date.now() - this._catalogFailAt < 60000) return;
    this._catalogLoading = true;
    const want = this.ui.current;
    try { await this.loadCatalog(); } finally { this._catalogLoading = false; }
    if (!this.catalog || !this.catalog.length) { this._catalogFailAt = Date.now(); return; }
    this._catalogFailAt = 0;
    // перерисовываем только экран-заказчик: каталог мог ехать десять секунд,
    // и игрок уже ушёл в другую панель — дёргать её из-под пальца нельзя
    if (this.ui.current && this.ui.current === want) this.ui.refreshOpen();
  }

  /**
   * Цена для карточки: число из каталога + иконка Яна из платёжного SDK.
   * По требованиям площадки и цифры, и валюту показываем ровно те, что отдаёт
   * Яндекс, — своих цен в коде нет вовсе. Пустая строка — каталог ещё не
   * приехал: карточки рисуют прочерк, кнопка предложения — просто «Купить».
   */
  iapPriceHtml(id) {
    const p = this.catalog && this.catalog.find((x) => x.id === id);
    if (!p) return '';
    const icon = this.sdk.currencyImage();
    // значения идут в innerHTML — чистим, хоть источник и платёжный SDK;
    // .price-nb запрещает перенос строки между числом и иконкой
    const esc = (s) => String(s).replace(/[<>&"']/g, '');
    if (icon && p.priceValue != null) {
      return `<span class="price-nb">${esc(p.priceValue)}<img class="cur-yan" src="${encodeURI(String(icon))}" alt=""></span>`;
    }
    return esc(p.price || '');
  }

  async buyIap(id) {
    if (this._iapBusy) return;          // двойной тап по карточке — два диалога оплаты
    this._iapBusy = true;
    // Платёжное окно площадки — внешняя пауза: иначе мир «шёл» для платформы,
    // а таймер interstitial мог открыть ролик прямо поверх окна оплаты.
    this.pauseForExternal(true);
    let purchase;
    try { purchase = await this.sdk.purchase(id); }
    finally { this.pauseForExternal(false); }
    try {
      if (!purchase) { this.ui.hud.toast(t('iapFailed'), 'bad'); return; }
      // processPurchases() мог параллельно начислить эту же покупку из getPurchases()
      const p = this.profile;
      if (purchase.purchaseToken && Array.isArray(p.iapTokens)
        && p.iapTokens.includes(purchase.purchaseToken)) {
        this.ui.hud.toast(t('iapDone'), 'good');
        return;
      }
      this.applyPurchase(id);
      this._rememberPurchase(purchase.purchaseToken);
      // Ждём НАСТОЯЩЕЙ записи, а не постановки в очередь: flush() молча выходил,
      // если предыдущее сохранение ещё шло, и купленное золото могло исчезнуть
      // вместе с закрытой вкладкой — при уже погашенной покупке.
      await this.save.flushNow();
      if (isConsumable(id) && purchase.purchaseToken) await this.sdk.consume(purchase.purchaseToken);
      this.ui.hud.toast(t('iapDone'), 'good');
      this.audio.levelUp();
    } finally {
      // busy держится до конца всей цепочки: клик в окно «начислить → погасить»
      // раньше запускал вторую покупку до погашения первой
      this._iapBusy = false;
    }
  }

  /**
   * Мешок золота даёт РОВНО ту сумму, что заявлена в каталоге: цифра в id
   * товара (gold5000, gold25000, gold150000) — это и есть начисление. Раньше
   * сумма умножалась на прогресс по островам, и покупатель видел на карточке
   * одно число, а в описании товара в консоли Яндекса стояло другое.
   */
  iapGold(item) {
    if (!item || !item.gold) return 0;
    return item.gold;
  }

  /**
   * Купить лопату под класс клада. Товар одноразовый по смыслу («выдай ступень»),
   * но в каталоге он расходуемый: игрок может вернуться за следующей ступенью.
   */
  /** Токен обработанной покупки — чтобы не начислить её второй раз (см. processPurchases) */
  _rememberPurchase(token) {
    if (!token) return;
    const p = this.profile;
    if (!Array.isArray(p.iapTokens)) p.iapTokens = [];
    if (!p.iapTokens.includes(token)) p.iapTokens.push(token);
    // 200, а не 40: срез мог вытеснить токен НЕпогашенной покупки, и она
    // начислялась бы повторно при следующем запуске
    if (p.iapTokens.length > 200) p.iapTokens = p.iapTokens.slice(-200);
  }

  async buyShovelOffer(tier) {
    if (!tier || !tier.iap) return;
    if (this._iapBusy) return;
    this._iapBusy = true;
    this.pauseForExternal(true);
    let purchase;
    try { purchase = await this.sdk.purchase(tier.iap); }
    finally { this.pauseForExternal(false); }
    try {
      if (!purchase) { this.ui.hud.toast(t('iapFailed'), 'bad'); return; }
      const p = this.profile;
      if (purchase.purchaseToken && Array.isArray(p.iapTokens)
        && p.iapTokens.includes(purchase.purchaseToken)) {
        this.ui.hud.toast(t('offerDone'), 'good');
        return;
      }
      this.applyPurchase(tier.iap);
      this._rememberPurchase(purchase.purchaseToken);
      await this.save.flushNow();
      if (purchase.purchaseToken) await this.sdk.consume(purchase.purchaseToken);
      this.ui.hud.toast(t('offerDone'), 'good');
      this.audio.levelUp();
    } finally {
      this._iapBusy = false;
    }
  }

  applyPurchase(id) {
    // лопата «прямо сейчас»: поднимаем ступень, если купленная выше текущей
    const sh = SHOVEL_IAP_BY_ID[id];
    if (sh) {
      const p0 = this.profile;
      if (sh.shovel > p0.shovel) {
        p0.shovel = sh.shovel;
        this.player.setGear(p0.detector, p0.shovel);
        this.detector.setShovel(p0.shovel);
        this.refreshHotbar();
        // лопата куплена — шаг обучения закрыт. Иначе игрок, взявший её из
        // предложения вместо магазина, навсегда оставался с подсказкой
        // «купите новую лопату» и дорожкой к стойке, которую уже прошёл
        if (p0.tut === TUT.BUY) this.setTut(TUT.DONE);
      }
      this.save.touch();
      return;
    }
    const item = IAP_BY_ID[id];
    if (!item) return;
    const p = this.profile;
    if (item.consumable) {
      const gold = this.iapGold(item);
      p.gold += gold;
      p.stats.earned += gold;
      this.ui.hud.setGold(p.gold, gold);
    } else {
      p.iap[item.flag] = 1;
      if (item.flag === 'vip' && this.zone?.hub) {
        this.display.build(this.structures.podiums, podiumCount(p.podium), true);
        this.restoreDisplay();
        this._syncPodiumObstacles();
      }
    }
    this.save.touch();
  }

  /**
   * Разбор незавершённых покупок.
   *
   * ЗАЩИТА ОТ ПОВТОРНОГО НАЧИСЛЕНИЯ. Порядок был «начислить → сохранить →
   * погасить», а consume глотает ошибки: стоило сети моргнуть — покупка
   * оставалась в getPurchases(), и КАЖДЫЙ следующий запуск начислял мешок
   * золота заново, сколько угодно раз. Теперь каждый обработанный токен
   * записан в профиль, и повтор просто гасится, ничего не начисляя.
   */
  async processPurchases() {
    const list = await this.sdk.getPurchases();
    if (!list.length) return;
    const p = this.profile;
    if (!Array.isArray(p.iapTokens)) p.iapTokens = [];
    for (const pr of list) {
      const token = pr.purchaseToken || '';
      if (token && p.iapTokens.includes(token)) continue;   // уже начисляли
      // Расходуемый товар без токена не начисляем: его нельзя ни запомнить,
      // ни погасить — он вечно висел бы в getPurchases() и начислял золото
      // на каждом запуске. Постоянные флаги идемпотентны, им можно.
      if (!token && isConsumable(pr.productID)) continue;
      this.applyPurchase(pr.productID);
      if (token) p.iapTokens.push(token);
    }
    // список не растёт бесконечно: погашенные токены платформа больше не отдаёт
    if (p.iapTokens.length > 200) p.iapTokens = p.iapTokens.slice(-200);
    await this.save.flushNow();
    for (const pr of list) {
      if (isConsumable(pr.productID) && pr.purchaseToken) await this.sdk.consume(pr.purchaseToken);
    }
  }

  // ── задания ───────────────────────────────────────────────────────────────
  // Локальная полночь, а не UTC: для основной аудитории (UTC+3) «новые задания
  // в полночь» иначе приходили в три часа ночи, посреди вечерней сессии.
  dayIndex() {
    const d = new Date();
    return Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000);
  }
  dailyResetIn() {
    const d = new Date();
    const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
    return Math.max(1, Math.floor((next.getTime() - d.getTime()) / 1000));
  }

  rollDailies() {
    const p = this.profile;
    let d = this.dayIndex();
    // переведённые назад часы не перебрасывают задания заново
    if (p.quests.day && d < p.quests.day) d = p.quests.day;
    if (p.quests.day === d && p.quests.ids.length === 3) return;
    // Выполненное, но не забранное — доначисляем перед сбросом: сессия могла
    // пересечь полночь, и молча стирать заработанную награду нельзя.
    if (Array.isArray(p.quests.ids)) {
      p.quests.ids.forEach((id, i) => {
        const q = DAILY_POOL.find((x) => x.id === id);
        if (q && !p.quests.done[i] && (p.quests.prog[i] || 0) >= this.questGoal(q)) {
          this.addGold(this.questReward(q));
        }
      });
    }
    const rng = mulberry32(d * 7919 + 13);
    // ЗАДАНИЕ ДОЛЖНО БЫТЬ ВЫПОЛНИМО НА ТЕКУЩЕМ ОСТРОВЕ.
    // «Найдите эпическую находку» на первом острове закрыть нельзя в принципе:
    // самый редкий предмет зоны 1 — «1 в 240», а порог epic начинается с 350,
    // и rollItem берёт предметы только текущей зоны. Никакая удача не помогает.
    // Раньше это задание выпадало примерно каждый третий день новичку и просто
    // висело невыполненным до полуночи.
    const have = new Set((ITEMS_BY_ZONE[p.zone] || []).map((it) => it.rarity));
    const pool = DAILY_POOL.filter((q) => q.type !== 'rarity' || have.has(q.arg));
    const ids = [];
    for (let i = 0; i < 3 && pool.length; i++) {
      const k = Math.floor(rng() * pool.length);
      ids.push(pool.splice(k, 1)[0].id);
    }
    // scale фиксируется в момент броска: цель «продайте на N» иначе прыгала
    // при покупке следующего острова, и почти закрытое задание становилось
    // недостижимым (а незабранная награда — раздутой)
    p.quests = { day: d, ids, prog: [0, 0, 0], done: [0, 0, 0], scale: this.rewardScale() };
    this.save.touch();
  }

  addQuest(type, amount, arg) {
    const p = this.profile;
    p.quests.ids.forEach((id, i) => {
      const q = DAILY_POOL.find((x) => x.id === id);
      if (!q || q.type !== type) return;
      if (type === 'rarity') {
        const order = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic', 'secret'];
        if (order.indexOf(arg) < order.indexOf(q.arg)) return;
      }
      p.quests.prog[i] = (p.quests.prog[i] || 0) + amount;
    });
    this.save.touch();
  }

  /** Множитель заданий — тот, что был при броске (см. rollDailies) */
  _questScale() { return this.profile.quests.scale || this.rewardScale(); }

  /** Цель задания: суммы в золоте растут вместе с экономикой, счётчики — нет */
  questGoal(q) {
    return q.type === 'sell' ? Math.round(q.goal * this._questScale()) : q.goal;
  }

  questReward(q) { return Math.round(q.reward * this._questScale()); }

  claimDaily(i) {
    const p = this.profile;
    const q = DAILY_POOL.find((x) => x.id === p.quests.ids[i]);
    if (!q || p.quests.done[i] || (p.quests.prog[i] || 0) < this.questGoal(q)) return;
    p.quests.done[i] = 1;
    this.addGold(this.questReward(q));
    this.audio.levelUp();
    this.save.touch();
  }

  statValue(stat) {
    const p = this.profile;
    if (stat === 'collected') return Object.keys(p.col).length;
    if (stat === 'zones') return p.zones.length;
    return p.stats[stat] || 0;
  }

  claimAchievement(id) {
    const p = this.profile;
    const a = ACHIEVEMENTS.find((x) => x.id === id);
    if (!a || p.ach.includes(id) || this.statValue(a.stat) < a.goal) return;
    p.ach.push(id);
    this.addGold(a.reward);
    this.audio.levelUp();
    this.save.touch();
  }

  claimCollectionReward(i) {
    const p = this.profile;
    const r = COLLECTION_REWARDS[i];
    if (!r || p.colRewards.includes(i)) return;
    if (Object.keys(p.col).length / TOTAL_ITEMS < r.pct) return;
    p.colRewards.push(i);
    this.addGold(r.gold);
    this.audio.levelUp();
    this.save.touch();
  }

  // ── пока вас не было ──────────────────────────────────────────────────────
  /**
   * Отмотать соседям время отсутствия. Вызывается один раз до постройки мира,
   * результат разбирает checkOffline(), когда игра уже на экране.
   */
  consumeAway() {
    const p = this.profile;
    ensureNeighbors(p, getLang() === 'ru');
    // Часы площадки, а не клиента: перевод локального времени на 8 часов
    // вперёд иначе выдавал полный оффлайн-кап сколько угодно раз.
    const now = this.sdk.now();
    if (!p.seen) { p.seen = now; return null; }
    const elapsed = Math.max(0, (now - p.seen) / 1000);
    if (elapsed < 120) return null;

    const mine = p.stats.earned || 0;
    const moved = advanceNeighbors(p, elapsed);
    this.save.touch();
    return {
      elapsed,
      rank: playerRank(p),
      // кто именно перешагнул игрока, пока тот отсутствовал
      passedBy: moved.filter((m) => m.g > mine && m.g - m.gain <= mine).map((m) => m.nick),
      rivals: moved.filter((m) => m.gain > 0).sort((a, b) => b.gain - a.gain).slice(0, 3),
    };
  }

  checkOffline() {
    const away = this._away;
    this._away = null;
    if (!away) return;
    const elapsed = away.elapsed;
    const capped = Math.min(elapsed, PLOT_CFG.offlineCapHours * 3600);
    const amount = Math.floor(this.incomePerSec() * capped * PLOT_CFG.offlineRate);
    // Панель нужна и без чаевых: за полчаса отсутствия соседи успели что-то
    // накопать, и это ровно та новость, ради которой стоит вернуться.
    if (amount < 10 && elapsed < 1800) return;
    const iv = this.touristInterval();
    const visitors = iv > 0 ? Math.max(1, Math.round(capped / iv)) : 0;
    // пришедшие за время отсутствия туристы идут и в статистику: без этого
    // ачивка на посетителей требовала суток, простоянных в хабе вживую
    if (visitors > 0) { this.profile.stats.tourists += visitors; this.save.touch(); }
    setTimeout(() => {
      if (this.ui.isOpen) return;      // не вытесняем экран, открытый игроком
      this.ui.open('offline', {
        amount,
        seconds: elapsed,
        capped: elapsed > capped + 1,
        capHours: PLOT_CFG.offlineCapHours,
        visitors,
        rivals: away.rivals,
        passedBy: away.passedBy,
        rank: away.rank,
      });
    }, 600);
  }

  collectOffline(amount) {
    if (amount > 0) { this.addGold(amount); this.audio.cash(); }
    this.profile.seen = this.sdk.now();
    this.save.touch();
  }

  /**
   * Соседи зарабатывают и в реальном времени: таблички над головами растут
   * прямо во время игры, а не только после перезахода. Раз в пять секунд —
   * этого хватает, чтобы уровень поднялся на глазах, и не нагружает кадр.
   */
  tickNeighbors(dt) {
    this._nbT = (this._nbT || 0) + dt;
    if (this._nbT < 5) return;
    const moved = advanceNeighbors(this.profile, this._nbT);
    this._nbT = 0;
    if (moved.some((m) => m.levelUp)) this.bots.syncRoster(neighborRoster(this.profile));
  }

  // ── туториал ──────────────────────────────────────────────────────────────
  setTut(step) {
    this.profile.tut = step;
    this.save.touch();
    this.updateObjective();
    if (step === TUT.DONE) this.ui.hud.toast(t('tut10'), 'good');
  }

  updateObjective() {
    const s = this.profile.tut;
    const map = {
      [TUT.GO_DIG]: 'tut1', [TUT.FIND]: 'tut2', [TUT.START_DIG]: 'tut3', [TUT.SPAM]: 'tut4',
      [TUT.GO_CLEAN]: 'tut5', [TUT.CLEAN]: 'tut6', [TUT.DISPLAY]: 'tut7',
      [TUT.TOURIST]: 'tut8', [TUT.BUY]: 'tut9',
    };
    this.ui.hud.setObjective(map[s] ? t(map[s]) : '');
  }

  updateTutorial(dt) {
    const p = this.profile;
    if (p.tut === TUT.DONE) { this.ui.hud.setObjective(''); return; }
    if (p.tut === TUT.GO_DIG && this.player.pos.z > LAYOUT.digLine + 4) this.setTut(TUT.FIND);
    else if (p.tut === TUT.FIND && this.detector.canDig()) this.setTut(TUT.START_DIG);
    this.updateObjective();
  }

  // ── интерфейс ─────────────────────────────────────────────────────────────
  refreshHotbar() {
    this.ui.hud.renderHotbar(this.profile.inv, this.selected, this.bagCapacity());
  }

  selectSlot(i) {
    this.selected = i;
    this.refreshHotbar();
    const e = this.profile.inv[i];
    if (e && e.dirty) this.startCleanIndexIfNear(i);
  }

  startCleanIndexIfNear(i) {
    const near = this.structures.interactables.find((x) => x.type === 'clean' &&
      Math.hypot(x.x - this.player.pos.x, x.z - this.player.pos.z) < x.r);
    if (near) this.startCleanIndex(i);
  }

  onScreenOpen() {
    this.audio.stopSpray();
    // флаг мойки тоже сбрасываем: иначе после возврата зажатый палец не
    // перезапускал звук струи — ветка if (!this.spraying) не срабатывала
    if (this.cleaning) this.cleaning.spraying = false;
    this._stopGameplay();
    this.input.reset();
  }

  onScreenClose(id) {
    // ПОРЯДОК ВАЖЕН: сначала реклама, потом возобновление геймплея.
    // Раньше платформе уходил GameplayAPI.start(), и в тот же тик поверх
    // открывался ролик — сессия геймплея состояла из одной рекламы, а после
    // показа start() уже не повторялся (флаг активен).
    // 'travel' отсюда убран: travelTo() сам ждёт свой showBreak(), а отсюда
    // он стартовал вторым и перестройка острова шла ПОД показанным роликом.
    if (id && ['shop', 'plot', 'collection', 'tasks', 'extras'].includes(id)) {
      this.mon.showBreak();
    }
    // showBreak() синхронно ставит busy и внешнюю паузу — тогда геймплей
    // возобновит она сама, когда ролик закроется. Скрытая вкладка и внешняя
    // пауза тоже не геймплей: ролик мог закрыться в фоне, и панель закрывалась
    // при неведомой платформе «идущей игре».
    if (!this.mon.busy && !document.hidden && !this.externalPause) this._startGameplay();
    if (id === 'double') this._pendingDouble = 0;
  }

  /**
   * Пауза от платформы: реклама, свёрнутая вкладка, системный диалог.
   * Флаг здесь — только подсказка; истинное состояние считает isPaused().
   */
  pauseForExternal(v) {
    this.externalPause = !!v;
    this._extPauseAt = v ? performance.now() : 0;
    // Площадка обязана знать, что геймплей прерван: реклама, свёрнутая вкладка,
    // системный диалог. Раньше _stopGameplay() дёргался только из onScreenOpen,
    // и всё время показа ролика для Яндекса «шёл геймплей».
    if (v) {
      this.audio.stopSpray();
      if (this.cleaning) this.cleaning.spraying = false;
      this.input.reset();
      this._stopGameplay();
    }
    else {
      this.input.reset();
      this.restoreFocus();
      // возобновляем, только если игра действительно вернулась в мир
      if (!this.ui.isOpen && !this.mon.busy && !document.hidden) this._startGameplay();
    }
  }

  /**
   * Пауза на две секунды отсчёта перед interstitial.
   *
   * Отдельный флаг, а не externalPause: ту ставит и снимает площадка, и
   * пришедший посреди отсчёта game_api_resume разморозил бы мир ровно перед
   * роликом. Снимается либо отменой отсчёта, либо после закрытия ролика.
   */
  pauseForBreak(v) {
    if (this.breakPause === !!v) return;      // без лишних start/stop в площадку
    this.breakPause = !!v;
    this._breakPauseAt = v ? performance.now() : 0;
    if (v) {
      this.audio.stopSpray();
      if (this.cleaning) this.cleaning.spraying = false;
      this.input.reset();
      this._stopGameplay();
    } else {
      this.input.reset();
      // геймплей возобновляем, только если паузу не держит что-то ещё
      if (!this.ui.isOpen && !this.mon.busy && !document.hidden && !this.externalPause) {
        this._startGameplay();
      }
    }
  }

  /**
   * Пауза вычисляется от ФАКТИЧЕСКИХ условий, а не от липкого флага.
   *
   * Раньше «пауза» была одной переменной, которую дёргали три источника:
   * сама реклама, событие game_api_pause и visibilitychange. Достаточно было
   * одному запоздалому событию прийти после закрытия ролика — и игра
   * оставалась на паузе навсегда: персонаж не ходил и ни на что не реагировал.
   * Теперь состояние выводится заново каждый кадр, а флаг платформы живёт не
   * дольше пары секунд, если вкладка на экране и никакой ролик не крутится.
   */
  isPaused(ignoreBreak) {
    // Первый кадр рисуем, но игра и её таймеры ждут удаления загрузчика и GRA.
    if (!this._readyAnnounced) return true;
    if (this.ui.isOpen) return true;
    if (this.mon && this.mon.busy) return true;
    if (typeof document !== 'undefined' && document.hidden) return true;
    // ignoreBreak — для рекламного таймера: он обязан досчитать свой отсчёт,
    // а не отменить его из-за паузы, которую сам же и включил.
    if (this.breakPause && !ignoreBreak) {
      // Предохранитель как у внешней паузы: отсчёт живёт две секунды, и если
      // он почему-то не разрешился, мир не должен остаться замороженным.
      if (performance.now() - this._breakPauseAt > 6000) {
        this.pauseForBreak(false);
        return false;
      }
      return true;
    }
    if (this.externalPause) {
      if (performance.now() - this._extPauseAt > 2500) {
        // Самолечение обязано вернуть ВСЁ, а не только флаг: раньше здесь
        // снималась пауза, но звук оставался выключен до конца сессии (единственные
        // точки размьюта — resume, visibilitychange и finally рекламы), а площадка
        // так и не получала gameplayStart после своего game_api_pause.
        this.pauseForExternal(false);
        if (this.resumeAudio) this.resumeAudio();
        return false;
      }
      return true;
    }
    return false;
  }

  /**
   * Вернуть фокус игре. После полноэкранного ролика фокус остаётся на его
   * фрейме, и window больше не получает keydown — на клавиатуре персонаж
   * просто переставал ходить, хотя пауза уже снята.
   */
  restoreFocus() {
    if (document.hidden || this.mon?.busy || this.externalPause || this.ui.isOpen) return;
    try { window.focus(); } catch (e) { /* не критично */ }
    try { this.canvas.focus({ preventScroll: true }); } catch (e) { /* не критично */ }
  }

  // flushNow, а не flush: у «чистой» сессии (полчаса прогулки без изменений)
  // flush выходил по !dirty, seen не двигался — и следующий заход честно
  // начислял «оффлайн»-доход за время, проведённое В игре.
  saveNow() { this.save.flushNow(); }

  async loadBoard() {
    return await this.sdk.getEntries('dcgold');
  }

  setTouch(on) {
    this.touchMode = on;
    // на мыши потолка нет: там нет ни батареи, ни нагрева в кармане
    this.frameCap = on ? 1000 / 60 : 0;
    // Сам флаг доводки камеры ставится покадрово в updateWorld: он зависит не
    // только от сенсорного режима, но и от того, чем игрок сейчас идёт.
    if (!on) this.player.camFollow = false;
    // класс на <body> нужен вёрстке: при сенсорном управлении джойстик
    // занимает нижний левый угол, и счётчик золота обязан оттуда уйти
    document.body.classList.toggle('touch', !!on);
    this.ui.hud.setTouchMode(on);
  }

  resize(w, h) {
    this.renderer.resize(w, h);
    // хотбар считает вместимость по фактическим прямоугольникам джойстика и
    // кнопки действия: без пересчёта после поворота телефона он оставался
    // с «портретным» числом ячеек и наезжал на управление в ландшафте
    this.refreshHotbar();
  }

  render() {
    const sub = this.state === 'clean' || this.state === 'reveal';
    if (sub) {
      this.renderer.gl.setClearColor(this.state === 'reveal' ? 0x0a1018 : this.zone.skyBot, 1);
    } else {
      this.renderer.gl.setClearColor(this.zone ? this.zone.skyBot : 0x8fd8f0, 1);
    }
    this.renderer.render(sub);
  }
}
