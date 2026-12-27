/** Локальная разработка: только здесь награду можно выдать без ролика. */
const DEV_HOST = typeof location !== 'undefined'
  && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

/** Маркер «время вышло» для гонок с сетевыми вызовами SDK. */
const TIMED_OUT = Symbol('timeout');
const timeoutIn = (ms) => new Promise((r) => setTimeout(() => r(TIMED_OUT), ms));

export class YandexSDK {
  constructor() {
    this.ysdk = null;
    this.player = null;
    this.payments = null;
    // Язык браузера, а не 'ru': если YaGames.init() упадёт или не уложится в
    // таймаут main.js, catch ниже до строки с environment.i18n не доходит —
    // и англоязычный игрок получал полностью русский интерфейс на всю сессию
    // (надписи мира запекаются в текстуры, перелокализации после старта нет).
    this.lang = (typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'ru').slice(0, 2);
    this.available = false;
    this.cloudRead = false;
    this._readyRequested = false;
    this._readySent = false;
    this._gameplayRequested = false;
    this._gameplaySent = false;
  }

  async init() {
    try {
      if (typeof YaGames !== 'undefined') {
        this.ysdk = await YaGames.init();
        this.available = true;
        try {
          this.lang = this.ysdk.environment.i18n.lang || this.lang;
        } catch (e) { /* нет данных о языке — остаётся браузерный */ }
        this._flushLifecycle();
        try {
          this.player = await this.ysdk.getPlayer({ scopes: false });
        } catch (e) {
          this.player = null;
        }
      }
    } catch (e) {
      this.ysdk = null;
    }
  }

  getLanguage() { return this.lang; }

  /** Часы площадки: защита оффлайн-дохода от перевода локального времени */
  now() {
    try {
      const t = this.ysdk && this.ysdk.serverTime ? this.ysdk.serverTime() : 0;
      if (t && isFinite(t)) return t;
    } catch (e) {}
    return Date.now();
  }

  // ── Loading / Gameplay API ────────────────────────────────────────────────
  gameReady() {
    this._readyRequested = true;
    this._flushLifecycle();
  }
  gameplayStart() {
    this._gameplayRequested = true;
    this._flushLifecycle();
  }
  gameplayStop() {
    this._gameplayRequested = false;
    this._flushLifecycle();
  }

  /** Один GameReady на сессию, всегда раньше GameplayAPI.start(). */
  _flushLifecycle() {
    if (!this.ysdk || !this._readyRequested) return;
    try {
      if (!this._readySent) {
        const loading = this.ysdk.features?.LoadingAPI;
        if (!loading?.ready) return;
        loading.ready();
        this._readySent = true;
      }
      if (this._gameplaySent === this._gameplayRequested) return;
      const gameplay = this.ysdk.features?.GameplayAPI;
      const method = this._gameplayRequested ? 'start' : 'stop';
      if (!gameplay?.[method]) return;
      gameplay[method]();
      this._gameplaySent = this._gameplayRequested;
    } catch (e) {
      console.warn('Platform lifecycle call failed', e);
    }
  }

  onPauseResume(onPause, onResume) {
    if (!this.ysdk) return;
    try {
      this.ysdk.on('game_api_pause', onPause);
      this.ysdk.on('game_api_resume', onResume);
    } catch (e) {}
  }

  // ── Сохранения ────────────────────────────────────────────────────────────
  saveLocal(data) {
    try { localStorage.setItem('dc_save', JSON.stringify(data)); } catch (e) {}
  }

  async saveProgress(data) {
    this.saveLocal(data);
    if (!this.player) return;
    // Облако не прочиталось при старте (сеть молчала все 5 секунд): писать
    // туда нельзя — там может лежать более продвинутый профиль с другого
    // устройства, и первый же flush стёр бы его вслепую. Перед записью
    // пробуем дочитать; пока не удалось или там профиль богаче — пишем
    // только локально, а сравнение повторится на следующем flush.
    if (!this.cloudRead) {
      try {
        const req = this.player.getData();
        req.catch(() => {});
        const d = await Promise.race([req, timeoutIn(4000)]);
        if (d === TIMED_OUT) return;
        const ce = (d && d.stats && d.stats.earned) || 0;
        const le = (data.stats && data.stats.earned) || 0;
        if (ce > le) return;
        this.cloudRead = true;
      } catch (e) { return; }
    }
    try {
      // Таймаут обязателен: зависший setData держал saving=true в SaveManager
      // навсегда, и все последующие сохранения сессии молча вставали в очередь.
      const req = this.player.setData(data, true);
      req.catch(() => {});
      await Promise.race([req, timeoutIn(8000)]);
    } catch (e) { /* SDK Proxy может бросить синхронно */ }
  }

  /**
   * ЛОКАЛЬНАЯ КОПИЯ ЧИТАЕТСЯ ПЕРВОЙ И ВСЕГДА.
   *
   * Раньше порядок был обратный: сначала `await player.getData()` без всякого
   * предела по времени, и только потом localStorage. На залипшем мобильном
   * соединении запрос не отвечал вовсе — внешний withTimeout в main.js через 8
   * секунд отдавал null, игра стартовала с ЧИСТОГО профиля, а через три секунды
   * первый же flush() записывал этот чистый профиль и в localStorage, и в
   * облако. Прогресс стирался начисто, при том что локальная копия всё это
   * время лежала рядом и её даже не прочитали.
   *
   * Теперь: локальная копия берётся сразу и синхронно, облачная — с
   * собственным пределом в 5 секунд. Не ответила — играем с локальной, а
   * saveOk сообщает наверх, что облако читать не удалось (см. SaveManager).
   */
  async loadProgress() {
    let local = null;
    try {
      const raw = localStorage.getItem('dc_save');
      if (raw) local = JSON.parse(raw);
    } catch (e) { /* повреждённый JSON — как будто локальной копии нет */ }

    let cloud = null;
    this.cloudRead = false;
    if (this.player) {
      try {
        const req = this.player.getData();
        req.catch(() => {});
        const d = await Promise.race([req, timeoutIn(5000)]);
        if (d !== TIMED_OUT) {
          this.cloudRead = true;
          if (d && Object.keys(d).length > 0) cloud = d;
        }
      } catch (e) { /* нет данных в облаке — не повод терять локальные */ }
    }

    if (cloud && local) {
      // Берём более «продвинутое» сохранение. Заработанное — главный критерий,
      // но при равенстве решает свежесть: два устройства с одинаковой суммой
      // иначе перетирали друг друга в произвольном порядке.
      const ca = (cloud.stats && cloud.stats.earned) || 0;
      const la = (local.stats && local.stats.earned) || 0;
      if (la !== ca) return la > ca ? local : cloud;
      return (local.seen || 0) > (cloud.seen || 0) ? local : cloud;
    }
    return cloud || local;
  }

  // ── Реклама ───────────────────────────────────────────────────────────────
  showFullscreen(onClose) {
    if (!this.ysdk) { if (onClose) onClose(false); return; }
    try {
      this.ysdk.adv.showFullscreenAdv({
        callbacks: {
          onOpen: () => {},
          onClose: (wasShown) => { if (onClose) onClose(!!wasShown); },
          onError: () => { if (onClose) onClose(false); },
        },
      });
    } catch (e) {
      if (onClose) onClose(false);
    }
  }

  showRewarded() {
    // БЕЗ SDK НАГРАДЫ НЕТ.
    // Здесь стояло `resolve(true)` «для dev-режима», и это была дыра во всю
    // экономику: блокировщик рекламы режет сам скрипт SDK, ysdk остаётся null —
    // и любой игрок с uBlock получал удвоение продажи, удачу ×2, туристов ×3 и
    // мгновенную очистку по кнопке, без ролика и без кулдауна, сколько угодно
    // раз. Поблажка оставлена только для локальной разработки.
    if (!this.ysdk) return Promise.resolve(DEV_HOST);
    return new Promise((resolve) => {
      let ok = false;
      let done = false;
      let timer = 0;
      const finish = (v) => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
      try {
        this.ysdk.adv.showRewardedVideo({
          callbacks: {
            onOpen: () => {},
            onRewarded: () => { ok = true; },
            onClose: () => finish(ok),
            // onError после onRewarded (ошибка закрытия фрейма) не должен
            // отнимать уже заработанную награду
            onError: () => finish(ok),
          },
        });
      } catch (e) { finish(false); }
      timer = setTimeout(() => finish(ok), 90000);
    });
  }

  async showSticky() {
    if (!this.ysdk) return;
    try {
      const r = await this.ysdk.adv.getBannerAdvStatus();
      if (!r.stickyAdvIsShowing && !r.reason) await this.ysdk.adv.showBannerAdv();
    } catch (e) {}
  }

  // ── Лидерборд ─────────────────────────────────────────────────────────────
  async setScore(name, score) {
    if (!this.ysdk) return;
    try { await this.ysdk.leaderboards.setScore(name, Math.floor(score)); } catch (e) {}
  }

  async getEntries(name) {
    if (!this.ysdk) return null;
    try {
      return await this.ysdk.leaderboards.getEntries(name, {
        quantityTop: 10, includeUser: true, quantityAround: 3,
      });
    } catch (e) { return null; }
  }

  isAuthorized() {
    try { return !!(this.player && this.player.getMode && this.player.getMode() !== 'lite'); }
    catch (e) { return !!this.player; }
  }

  async openAuth() {
    if (!this.ysdk) return false;
    try {
      await this.ysdk.auth.openAuthDialog();
      this.player = await this.ysdk.getPlayer({ scopes: false });
      return true;
    } catch (e) { return false; }
  }

  // ── Покупки ───────────────────────────────────────────────────────────────
  async ensurePayments({ interactive = false } = {}) {
    if (this.payments) return this.payments;
    if (!this.ysdk) return null;
    if (interactive && !this.isAuthorized()) {
      try { await this.ysdk.auth.openAuthDialog(); } catch (e) {}
      try { this.player = await this.ysdk.getPlayer({ scopes: false }); } catch (e) {}
    }
    // Один запрос на всех: loadCatalog() и processPurchases() стартуют почти
    // одновременно, и без кеша промиса шли два параллельных getPayments, а
    // проигравший гонку затирал уже полученный payments обратно в null.
    if (!this._payPromise) {
      const req = this.ysdk.getPayments({ signed: false });
      req.catch(() => {});
      this._payPromise = Promise.race([req, timeoutIn(10000)])
        .then((p) => {
          if (p && p !== TIMED_OUT) this.payments = p;
          return this.payments;
        })
        .catch(() => this.payments)
        .finally(() => { this._payPromise = null; });
    }
    return this._payPromise;
  }

  async getCatalog() {
    const p = await this.ensurePayments();
    if (!p) return [];
    try {
      // без предела зависший запрос навсегда оставлял панели без цен
      const req = p.getCatalog();
      req.catch(() => {});
      const r = await Promise.race([req, timeoutIn(10000)]);
      return Array.isArray(r) ? r : [];
    } catch (e) { return []; }
  }

  /** Иконка Яна из платёжного SDK: валюту площадки не рисуем сами — по
   *  требованиям Яндекса название и иконка берутся из самого SDK. */
  currencyImage(size = 'small') {
    try { return this.payments?.getPriceCurrencyImage?.(size) || ''; } catch (e) { return ''; }
  }

  async purchase(id) {
    const p = await this.ensurePayments({ interactive: true });
    if (!p) return null;
    try {
      // Предел щедрый (ввод карты — долго), но обязателен: зависшее платёжное
      // окно оставляло _iapBusy взведённым до конца сессии — ни одна покупка
      // больше не открывалась. Если игрок всё же доплатит после таймаута,
      // processPurchases() начислит покупку при следующем запуске.
      const req = p.purchase({ id });
      req.catch(() => {});
      const r = await Promise.race([req, timeoutIn(180000)]);
      return r === TIMED_OUT ? null : r;
    } catch (e) { return null; }
  }

  async getPurchases() {
    const p = await this.ensurePayments();
    if (!p) return [];
    try {
      const r = await p.getPurchases();
      return Array.isArray(r) ? r : [];
    } catch (e) { return []; }
  }

  async consume(token) {
    const p = await this.ensurePayments();
    if (!p) return;
    try { await p.consumePurchase(token); } catch (e) {}
  }
}
