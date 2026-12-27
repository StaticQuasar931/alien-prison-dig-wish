/**
 * ЗВУК
 *
 * Основной слой — сэмплы из `audio/` (CC0, опись в LICENSES.md). Поверх него
 * оставлен прежний процедурный WebAudio-синтез: если файл не скачался, не
 * раскодировался или его вовсе выкинули из сборки, звук не пропадает, а просто
 * возвращается к синтезированному. Поэтому каждый публичный метод сперва
 * пробует сэмпл и только потом падает в осциллятор.
 *
 * Музыка — тоже Web Audio, никаких <audio> в игре нет: медиаэлемент попадает в
 * Media Session, и поверх игры вылезает системный плеер (см. раздел «музыка»).
 */

const SFX_DIR = 'audio/sfx/';
const MUSIC_DIR = 'audio/music/';

// имя → варианты файлов (случайный из списка) и громкость
const BANK = {
  click:   { files: ['click'], vol: 0.45 },
  open:    { files: ['open'], vol: 0.5 },
  close:   { files: ['close'], vol: 0.5 },
  deny:    { files: ['deny'], vol: 0.5 },
  beep:    { files: ['beep'], vol: 0.34 },
  dig:     { files: ['dig1', 'dig2', 'dig3', 'dig4'], vol: 0.7 },
  digdone: { files: ['digdone'], vol: 0.6 },
  crack:   { files: ['crack1', 'crack2', 'crack3'], vol: 0.5 },
  splash:  { files: ['splash'], vol: 0.5 },
  coin:    { files: ['coin'], vol: 0.6 },
  cash:    { files: ['cash'], vol: 0.7 },
  reveal1: { files: ['reveal1'], vol: 0.75 },
  reveal2: { files: ['reveal2'], vol: 0.75 },
  reveal3: { files: ['reveal3'], vol: 0.75 },
  levelup: { files: ['levelup'], vol: 0.65 },
  spray:   { files: ['spray'], vol: 0.5 },
};

const TRACKS = ['island', 'market'];
const XFADE = 3.5;        // секунд на перекрёстное затухание между треками
const LOOP_PAD = 0.03;    // mp3-кодер дописывает тишину по краям — луп берём внутри
const MUSIC_RATE = 32000; // частота декодирования музыки (см. раздел «музыка»)

export class Audio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.sfxGain = null;
    this.musicGain = null;
    this.muted = false;
    this.userMuted = false;
    this.sfxOn = true;
    this.musicOn = true;
    this._sprayNode = null;
    this._musicTimer = 0;
    this._musicStep = 0;

    this.buffers = {};      // имя файла → AudioBuffer
    this._raw = {};         // имя файла → ArrayBuffer (до создания контекста)
    this.ready = false;
    this._music = {};       // имя трека → AudioBuffer (моно, пониженная частота)
    this._musicLoad = {};   // имя трека → промис загрузки (single-flight)
    this._node = null;      // звучащий сейчас трек
    this._starting = false; // ждём декодирования очередного трека
    this._musicPos = 0;     // куда вернуться после паузы
    this._switchTimer = 0;
    this._preTimer = 0;
    this._cur = -1;
    this._musicFailed = false;
  }

  /**
   * Скачать сэмплы. Контекст для этого не нужен, поэтому зовём из загрузчика —
   * пока крутится прогресс-бар, файлы уже едут по сети.
   *
   * Ждём не дольше таймаута: подвисший запрос не должен держать экран загрузки.
   * Опоздавшие файлы всё равно доедут и раскодируются при первом касании.
   */
  preload(timeoutMs = 6000) {
    const names = [...new Set(Object.values(BANK).flatMap((b) => b.files))];
    const all = Promise.all(names.map(async (n) => {
      try {
        const r = await fetch(SFX_DIR + n + '.mp3');
        if (!r.ok) return;
        this._raw[n] = await r.arrayBuffer();
      } catch (e) { /* останется синтез */ }
    })).then(() => { if (this.ctx) this._decodeAll(); });
    return Promise.race([all, new Promise((r) => setTimeout(r, timeoutMs))]);
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      this._musicKick();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.75;
      this.sfxGain.connect(this.master);
      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.18;
      this.musicGain.connect(this.master);
    } catch (e) { this.ctx = null; return; }
    this._decodeAll();
    this._musicKick();
  }

  /** Раскодировать всё, что уже скачалось. Можно звать повторно: обработанные
   *  куски удаляются из очереди, так что опоздавшие файлы подхватятся позже. */
  _decodeAll() {
    if (!this.ctx) return;
    for (const n of Object.keys(this._raw)) {
      const data = this._raw[n];
      delete this._raw[n];
      // старый Safari не отдаёт промис — поэтому колбэчная форма
      try {
        this.ctx.decodeAudioData(data, (buf) => { this.buffers[n] = buf; }, () => {});
      } catch (e) { /* этот звук останется синтезированным */ }
    }
    this.ready = true;
  }

  setMuted(v) {
    this.muted = v;
    if (this.master) this.master.gain.value = v ? 0 : 0.9;
    if (v) this.stopSpray();
    this._musicKick();
  }

  setSfx(on) { this.sfxOn = on; if (this.sfxGain) this.sfxGain.gain.value = on ? 0.75 : 0; }
  setMusic(on) {
    this.musicOn = on;
    if (this.musicGain) this.musicGain.gain.value = on ? 0.18 : 0;
    this._musicKick();
  }

  _t() { return this.ctx.currentTime; }

  // ── проигрывание сэмплов ──────────────────────────────────────────────────
  /** @returns true, если сэмпл нашёлся и запущен */
  _play(name, opts = {}) {
    if (!this.ctx || this.muted || !this.sfxOn) return false;
    const def = BANK[name];
    if (!def) return false;
    const pick = def.files.length > 1
      ? def.files[(Math.random() * def.files.length) | 0]
      : def.files[0];
    const buf = this.buffers[pick];
    if (!buf) return false;
    const t = this._t() + (opts.delay || 0);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opts.rate || 1;
    const g = this.ctx.createGain();
    g.gain.value = def.vol * (opts.vol ?? 1);
    src.connect(g); g.connect(this.sfxGain);
    src.start(t);
    return true;
  }

  _tone({ freq = 440, dur = 0.12, type = 'sine', vol = 0.3, slide = 0, delay = 0, attack = 0.005 }) {
    if (!this.ctx || this.muted || !this.sfxOn) return;
    const t = this._t() + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.sfxGain);
    o.start(t); o.stop(t + dur + 0.02);
  }

  _noise({ dur = 0.2, vol = 0.25, freq = 900, q = 1, type = 'bandpass', delay = 0, sweep = 0 }) {
    if (!this.ctx || this.muted || !this.sfxOn) return;
    const t = this._t() + delay;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(60, freq + sweep), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.sfxGain);
    src.start(t); src.stop(t + dur + 0.02);
  }

  // ── эффекты ──────────────────────────────────────────────────────────────
  click() {
    if (this._play('click', { rate: 0.98 + Math.random() * 0.06 })) return;
    this._tone({ freq: 620, dur: 0.05, type: 'square', vol: 0.10 });
  }

  ui() {
    if (this._play('open')) return;
    this._tone({ freq: 760, dur: 0.07, type: 'triangle', vol: 0.14, slide: 220 });
  }

  back() {
    if (this._play('close')) return;
    this._tone({ freq: 420, dur: 0.08, type: 'triangle', vol: 0.12, slide: -140 });
  }

  deny() {
    if (this._play('deny')) return;
    this._tone({ freq: 200, dur: 0.16, type: 'sawtooth', vol: 0.13, slide: -80 });
  }

  /** @param closeness 0..1 — чем ближе находка, тем выше и звонче писк */
  beep(closeness) {
    if (this._play('beep', { rate: 0.82 + closeness * 1.05, vol: 0.55 + closeness * 0.75 })) return;
    const f = 520 + closeness * 900;
    this._tone({ freq: f, dur: 0.055, type: 'square', vol: 0.075 + closeness * 0.05 });
  }

  digHit(power01) {
    if (this._play('dig', { rate: 1.06 - power01 * 0.16 + Math.random() * 0.06 })) return;
    this._noise({ dur: 0.16, vol: 0.24, freq: 620 + power01 * 400, q: 0.8, sweep: -350 });
    this._tone({ freq: 150, dur: 0.09, type: 'sine', vol: 0.14, slide: -60 });
  }

  digDone() {
    if (this._play('digdone')) return;
    this._tone({ freq: 480, dur: 0.1, type: 'triangle', vol: 0.2, slide: 260 });
    this._tone({ freq: 700, dur: 0.16, type: 'triangle', vol: 0.16, slide: 300, delay: 0.08 });
  }

  startSpray() {
    if (!this.ctx || this._sprayNode || this.muted || !this.sfxOn) return;
    const buf = this.buffers.spray;
    if (buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      // края mp3-файла — служебная тишина кодера, петлю замыкаем внутри неё
      src.loopStart = LOOP_PAD;
      src.loopEnd = Math.max(LOOP_PAD + 0.2, buf.duration - LOOP_PAD);
      src.playbackRate.value = 0.97 + Math.random() * 0.06;
      const g = this.ctx.createGain();
      g.gain.value = 0.0001;
      g.gain.exponentialRampToValueAtTime(BANK.spray.vol, this._t() + 0.07);
      src.connect(g); g.connect(this.sfxGain);
      src.start(this._t(), LOOP_PAD);
      this._sprayNode = { src, g };
      return;
    }
    // запасной вариант — отфильтрованный шум
    const len = Math.floor(this.ctx.sampleRate * 1.0);
    const nb = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = nb.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = nb; src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = 2400; f.Q.value = 0.6;
    const g = this.ctx.createGain();
    g.gain.value = 0.0001;
    g.gain.exponentialRampToValueAtTime(0.14, this._t() + 0.08);
    src.connect(f); f.connect(g); g.connect(this.sfxGain);
    src.start();
    this._sprayNode = { src, g };
  }

  stopSpray() {
    if (!this._sprayNode) return;
    const { src, g } = this._sprayNode;
    this._sprayNode = null;
    try {
      g.gain.exponentialRampToValueAtTime(0.0001, this._t() + 0.08);
      src.stop(this._t() + 0.12);
    } catch (e) {}
  }

  chunkBreak() {
    if (this._play('crack', { rate: 0.9 + Math.random() * 0.3 })) return;
    this._noise({ dur: 0.09, vol: 0.12, freq: 1600, q: 1.4, sweep: -700 });
  }

  coin(n = 1) {
    if (this._play('coin', { rate: 0.95 + Math.random() * 0.12 })) {
      if (n > 1) this._play('coin', { delay: 0.13, rate: 1.08, vol: 0.7 });
      return;
    }
    for (let i = 0; i < Math.min(4, n); i++) {
      this._tone({ freq: 880 + i * 180, dur: 0.09, type: 'triangle', vol: 0.16, delay: i * 0.045, slide: 120 });
    }
  }

  cash() {
    if (this._play('cash')) { this._play('coin', { delay: 0.1, vol: 0.55, rate: 1.1 }); return; }
    [660, 880, 1100, 1320].forEach((f, i) =>
      this._tone({ freq: f, dur: 0.13, type: 'triangle', vol: 0.17, delay: i * 0.06 }));
  }

  /** Чем реже находка, тем длиннее и торжественнее стил-драмовый проигрыш */
  /**
   * Объявление редкого клада.
   *
   * Собрано из того, что уже есть в банке: «levelup» даёт узнаваемую фанфару,
   * поверх неё — восходящее трезвучие и рассыпающийся шум. Отдельного файла
   * заводить не стали: событие звучит редко, а лишний мегабайт на загрузке
   * платят все.
   */
  treasureAlert() {
    const ok = this._play('levelup', { vol: 0.9 });
    const base = 523.25;
    [0, 7, 12, 19].forEach((s, i) => this._tone({
      freq: base * Math.pow(2, s / 12), dur: 0.7, type: 'triangle',
      vol: ok ? 0.08 : 0.18, delay: i * 0.11,
    }));
    this._noise({ dur: 1.1, vol: ok ? 0.05 : 0.1, freq: 3600, q: 0.6, delay: 0.18, sweep: -2800 });
    if (!ok) this._tone({ freq: 130.8, dur: 0.9, type: 'sine', vol: 0.12, delay: 0.02 });
  }

  reveal(rarityOrder) {
    const tier = rarityOrder >= 4 ? 'reveal3' : rarityOrder >= 2 ? 'reveal2' : 'reveal1';
    if (this._play(tier)) {
      if (rarityOrder >= 4) this._noise({ dur: 0.8, vol: 0.08, freq: 3000, q: 0.5, delay: 0.12, sweep: -2400 });
      return;
    }
    const base = [440, 494, 523, 587, 659, 784, 880][Math.min(6, rarityOrder)];
    [0, 4, 7, 12].forEach((s, i) =>
      this._tone({ freq: base * Math.pow(2, s / 12), dur: 0.5, type: 'triangle', vol: 0.16, delay: i * 0.09 }));
    if (rarityOrder >= 4) {
      this._noise({ dur: 0.8, vol: 0.1, freq: 3000, q: 0.5, delay: 0.1, sweep: -2400 });
    }
  }

  levelUp() {
    if (this._play('levelup')) return;
    [523, 659, 784, 1046].forEach((f, i) =>
      this._tone({ freq: f, dur: 0.22, type: 'square', vol: 0.11, delay: i * 0.08 }));
  }

  splash() {
    if (this._play('splash')) return;
    this._noise({ dur: 0.35, vol: 0.16, freq: 1200, q: 0.4, sweep: -900 });
  }


  // ── музыка ───────────────────────────────────────────────────────────────
  /**
   * ТОЛЬКО Web Audio: ни одного <audio> в игре нет.
   *
   * Раньше треки играл медиаэлемент, заведённый в граф через
   * createMediaElementSource. Браузер регистрирует любой звучащий медиаэлемент в
   * Media Session — и поверх игры появляется системный плеер: на десктопе в
   * панели браузера, на телефоне в шторке уведомлений. Требования Яндекс Игр
   * 1.6.2.5 и 1.6.1.6 это запрещают, поэтому трек декодируется в буфер и
   * запускается обычным AudioBufferSourceNode: у Web Audio своей медиасессии нет.
   *
   * Плата — оперативка: полторы минуты 44.1 кГц стерео в PCM тянут под 30 МБ, а
   * треков два. Поэтому декодируем в OfflineAudioContext на 32 кГц (для фоновой
   * подложки под сэмплами потолок в 16 кГц неотличим) и сводим в моно —
   * остаётся около 18 МБ на оба трека, что бюджетный телефон переживает.
   */
  _loadTrack(name) {
    if (this._music[name]) return Promise.resolve(this._music[name]);
    if (this._musicLoad[name]) return this._musicLoad[name];
    const p = fetch(MUSIC_DIR + name + '.mp3')
      .then((r) => { if (!r.ok) throw new Error('http ' + r.status); return r.arrayBuffer(); })
      .then((raw) => this._decodeMusic(raw))
      .then(
        (buf) => { delete this._musicLoad[name]; this._music[name] = buf; return buf; },
        (e) => { delete this._musicLoad[name]; throw e; },
      );
    this._musicLoad[name] = p;
    return p;
  }

  /** mp3 → моно-буфер пониженной частоты */
  _decodeMusic(raw) {
    const OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    let oc = null;
    if (OC) { try { oc = new OC(1, 1, MUSIC_RATE); } catch (e) { oc = null; } }
    // копия: decodeAudioData забирает ArrayBuffer себе, а оригинал нужен
    // запасному пути — если частоту не приняли, декодируем на частоте контекста
    const first = oc ? this._decode(oc, raw.slice(0)) : null;
    const done = first ? first.catch(() => this._decode(this.ctx, raw)) : this._decode(this.ctx, raw);
    return done.then((buf) => this._toMono(buf));
  }

  _decode(ctx, data) {
    return new Promise((res, rej) => {
      let p = null;
      // старый Safari не отдаёт промис — поэтому и колбэки, и .then
      try { p = ctx.decodeAudioData(data, res, rej); } catch (e) { rej(e); return; }
      if (p && typeof p.then === 'function') p.then(res, rej);
    });
  }

  _toMono(buf) {
    if (!buf || buf.numberOfChannels < 2) return buf;
    const n = buf.length;
    const out = this.ctx.createBuffer(1, n, buf.sampleRate);
    const d = out.getChannelData(0);
    const l = buf.getChannelData(0);
    const r = buf.getChannelData(1);
    for (let i = 0; i < n; i++) d[i] = (l[i] + r[i]) * 0.5;
    return out;
  }

  /**
   * Привести фонограмму в соответствие с настройками. Зовётся из ensure(), то
   * есть на каждом касании экрана, — обязана быть дешёвой и идемпотентной.
   */
  _musicKick() {
    if (!this.ctx || this._musicFailed) return;
    if (!this.musicOn || this.muted) { this._musicStop(); return; }
    if (this._node || this._starting) return;
    const i = this._cur >= 0 ? this._cur : (Math.random() * TRACKS.length) | 0;
    this._startTrack(i, this._musicPos, this._musicPos > 0 ? 0.5 : XFADE);
  }

  _startTrack(i, offset = 0, fade = XFADE) {
    this._cur = i;
    const name = TRACKS[i];
    const buf = this._music[name];
    if (!buf) {
      // трек ещё не скачан или не раскодирован — стартуем, когда будет готов
      if (this._starting) return;
      this._starting = true;
      this._loadTrack(name).then(
        () => {
          this._starting = false;
          if (this.musicOn && !this.muted && !this._node) this._startTrack(i, offset, fade);
        },
        () => { this._starting = false; this._musicFailed = true; },
      );
      return;
    }
    const t = this._t();
    const off = Math.max(0, Math.min(offset, buf.duration - 0.2));
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(1, t + Math.max(0.05, fade));
    src.connect(g); g.connect(this.musicGain);
    try { src.start(t, off); } catch (e) { this._musicFailed = true; return; }
    const node = { src, g, name, at: t - off, dur: buf.duration };
    this._node = node;
    this._musicPos = 0;
    // трек мог доиграть до конца, пока таймер придушила свёрнутая вкладка
    src.onended = () => {
      if (this._node !== node) return;   // узел уже сняли вручную
      this._node = null;
      if (this.musicOn && !this.muted) this._startTrack((i + 1) % TRACKS.length, 0, XFADE);
    };
    this._arm(node, i);
  }

  /**
   * Смена трека висит на таймере, а не на updateMusic: тот не крутится, пока
   * открыт магазин, и трек доигрывал бы до конца в тишине.
   */
  _arm(node, i) {
    clearTimeout(this._switchTimer);
    clearTimeout(this._preTimer);
    const left = Math.max(0, node.dur - XFADE - (this._t() - node.at));
    this._switchTimer = setTimeout(() => { if (this._node === node) this._next(); }, left * 1000);
    // следующий трек готовим заранее, но не в момент старта: второй mp3,
    // раскодированный сразу после загрузки, подрезал бы первые кадры игры
    const next = TRACKS[(i + 1) % TRACKS.length];
    this._preTimer = setTimeout(() => { this._loadTrack(next).catch(() => {}); }, Math.max(4, left - 12) * 1000);
  }

  /** Перекрёстное затухание в следующий трек */
  _next() {
    const node = this._node;
    const i = (this._cur + 1) % TRACKS.length;
    if (node) {
      this._node = null;
      node.src.onended = null;
      const t = this._t();
      node.g.gain.cancelScheduledValues(t);
      node.g.gain.setValueAtTime(node.g.gain.value, t);
      node.g.gain.linearRampToValueAtTime(0.0001, t + XFADE);
      try { node.src.stop(t + XFADE + 0.1); } catch (e) {}
    }
    this._startTrack(i, 0, XFADE);
  }

  /**
   * Снять фонограмму, запомнив позицию: пауза на ролик и свёрнутая вкладка не
   * должны отматывать трек в начало. Буфер нельзя «поставить на паузу», как
   * медиаэлемент, — источник останавливается, а следующий пуск идёт со смещения.
   */
  _musicStop() {
    clearTimeout(this._switchTimer);
    clearTimeout(this._preTimer);
    const node = this._node;
    if (!node) return;
    this._node = null;
    node.src.onended = null;
    const t = this._t();
    this._musicPos = Math.max(0, Math.min(node.dur - 0.5, t - node.at));
    try {
      node.g.gain.cancelScheduledValues(t);
      node.g.gain.setValueAtTime(node.g.gain.value, t);
      node.g.gain.linearRampToValueAtTime(0.0001, t + 0.12);
      node.src.stop(t + 0.2);
    } catch (e) { try { node.src.stop(); } catch (e2) {} }
  }

  /**
   * Треки идут по кругу с перекрёстным затуханием: один и тот же луп на всю
   * сессию приедается быстрее, чем игрок докапывает первую зону.
   *
   * Здесь остался только надзор — саму смену ведут таймеры _arm(). В фоновой
   * вкладке таймеры душат, поэтому раз в кадр проверяем, не пора ли переключать.
   */
  updateMusic(dt) {
    if (!this.ctx || this.muted || !this.musicOn) return;
    if (!this._musicFailed) {
      if (!this._node) { this._musicKick(); return; }
      if (this._t() - this._node.at > this._node.dur - XFADE) this._next();
      return;
    }
    // запасная генеративная подложка: файлы не доехали или не раскодировались
    this._musicTimer -= dt;
    if (this._musicTimer > 0) return;
    this._musicTimer = 0.5;
    const scale = [0, 2, 4, 7, 9, 12, 14, 16];
    const root = 174.61; // F3
    const chords = [[0, 4, 7], [5, 9, 12], [7, 11, 14], [2, 5, 9]];
    const ch = chords[Math.floor(this._musicStep / 8) % chords.length];

    if (this._musicStep % 8 === 0) {
      ch.forEach((s, i) => this._padNote(root * Math.pow(2, s / 12) * 0.5, 4.0, 0.05, i * 0.02));
    }
    if (this._musicStep % 2 === 0) {
      const n = scale[Math.floor(Math.random() * scale.length)] + ch[0];
      this._padNote(root * 2 * Math.pow(2, n / 12), 0.55, 0.035, 0, 'triangle');
    }
    this._musicStep++;
  }

  _padNote(freq, dur, vol, delay = 0, type = 'sine') {
    const t = this._t() + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.22);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.musicGain);
    o.start(t); o.stop(t + dur + 0.05);
  }
}
