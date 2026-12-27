import { t, fmtGold, fmtWeight, fmtChance } from '../i18n/ru.js';
import { icon } from './Icons.js';
import { ITEM_BY_ID } from '../data/items.js';
import { itemChance } from '../core/Loot.js';
import { RARITY } from '../data/rarity.js';
import { CONDITION_BY_ID } from '../data/rarity.js';

export class HUD {
  constructor(root, game) {
    this.game = game;
    this.el = document.createElement('div');
    this.el.className = 'hud';
    root.appendChild(this.el);
    this._build();
    this.gold = 0;
  }

  _build() {
    const btn = (cls, ic, label, on) => {
      const b = document.createElement('button');
      b.className = 'icon-btn ' + cls;
      b.innerHTML = icon(ic) + `<span class="lbl">${label}</span>`;
      // на мыши подпись дублируется всплывающей — это нужно кнопкам без текста
      b.title = label;
      b.addEventListener('click', (e) => { e.stopPropagation(); on(); });
      return b;
    };

    // ЛЕВАЯ КОЛОНКА.
    // Наверху — широкая «лавка» с золотой рамкой: там всё, за что платят
    // (покупки, ВИП и бонусы за видео), и красный значок, когда есть что взять
    // бесплатно. Ниже — два квадрата с подписью под иконкой.
    //
    // Коллекция и задания из кнопок ушли к живым НПС на пляже: каталог держит
    // коллекционер в торговом ряду, задания выдаёт смотритель у участка. Ради
    // этого в углу и освободилось место — интерфейс не должен дублировать то,
    // ради чего игрок ходит по острову.
    const left = document.createElement('div');
    left.className = 'hud-left';
    this.bStore = document.createElement('button');
    this.bStore.className = 'wide-btn';
    this.bStore.innerHTML = `${icon('cart', 32)}<span class="lbl">${t('hudStore')}</span>`
      + `<span class="bang">!</span>`;
    this.bStore.title = t('hudStore');
    this.bStore.addEventListener('click', (e) => { e.stopPropagation(); this.game.ui.open('extras'); });
    this.bShop = btn('', 'pack', t('hudGear'), () => this.game.ui.open('shop'));
    this.bBag = btn('', 'bag', t('hudBag'), () => this.game.ui.open('bag'));
    const leftGrid = document.createElement('div');
    leftGrid.className = 'hud-grid';
    leftGrid.append(this.bShop, this.bBag);
    left.append(this.bStore, leftGrid);
    this.el.appendChild(left);

    // ПРАВАЯ КОЛОНКА: только настройки — привычное для них место.
    const right = document.createElement('div');
    right.className = 'hud-right';
    this.bSet = btn('', 'gear', t('hudSettings'), () => this.game.ui.open('settings'));
    right.append(this.bSet);
    this.el.appendChild(right);

    // Телепорты. Домик и лавка — единственные кнопки без подписи: значки
    // однозначные, а верхний центр экрана самый узкий из всех углов.
    const top = document.createElement('div');
    top.className = 'hud-top-center';
    this.bHome = btn('bare', 'home', t('hudHome'), () => this.game.teleport('home'));
    this.bMarket = btn('bare', 'store', t('hudMarket'), () => this.game.teleport('market'));
    top.append(this.bHome, this.bMarket);
    this.el.appendChild(top);

    // золото
    this.goldEl = document.createElement('div');
    this.goldEl.className = 'hud-gold';
    this.goldEl.innerHTML = `<span class="val">0</span>`;
    this.goldVal = this.goldEl.querySelector('.val');
    this.deltaEl = document.createElement('div');
    this.deltaEl.className = 'hud-gold-delta';
    this.el.append(this.goldEl, this.deltaEl);

    // хотбар
    this.hotbar = document.createElement('div');
    this.hotbar.className = 'hotbar';
    this.el.appendChild(this.hotbar);

    // Подсказка взаимодействия. На мыши это табличка «E — Открыть магазин», на
    // сенсоре — сама кнопка: клавиши там нет, а отдельная круглая «E» рядом
    // дублировала ту же надпись и без нужды занимала угол экрана.
    this.prompt = document.createElement('div');
    this.prompt.className = 'prompt';
    this.prompt.innerHTML = `<span class="key">E</span><span class="txt"></span>`;
    this.el.appendChild(this.prompt);
    this.promptTxt = this.prompt.querySelector('.txt');
    this.prompt.addEventListener('pointerdown', (e) => {
      if (!this.game.touchMode) return;
      this.game.input.interactPressed = true;
      e.preventDefault(); e.stopPropagation();
    });

    // цель/туториал
    this.objective = document.createElement('div');
    this.objective.className = 'objective';
    this.el.appendChild(this.objective);

    // полоса копания
    this.digBar = document.createElement('div');
    this.digBar.className = 'dig-bar';
    this.digBar.innerHTML = `<div class="track"><canvas width="512" height="48"></canvas></div>
      <div class="head"><svg viewBox="0 0 40 58" width="54" height="68">
        <g stroke="#0a1c28" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">
          <path d="M11 3h18a3 3 0 0 1 0 6H11a3 3 0 0 1 0-6z" fill="#c89a5e"/>
          <rect x="16.5" y="8" width="7" height="22" rx="2.5" fill="#b58a52"/>
          <rect x="14" y="28" width="12" height="5" rx="2" fill="#8d949c"/>
          <path d="M7 32h26l-2.5 13q-2 5-10.5 5T9.5 45z" fill="#eef4f8"/>
          <path d="M20 34v14" stroke="#b6c3cc" stroke-width="2.4"/>
        </g></svg></div>`;
    this.el.appendChild(this.digBar);
    this.digCanvas = this.digBar.querySelector('canvas');
    this.digHead = this.digBar.querySelector('.head');

    // полоса очистки + подсказка + счётчик очереди
    this.cleanBar = document.createElement('div');
    this.cleanBar.className = 'clean-bar';
    this.cleanBar.innerHTML = `<i class="fill"></i><div class="cap"></div>`;
    this.el.appendChild(this.cleanBar);
    this.cleanFill = this.cleanBar.querySelector('.fill');
    this.cleanCap = this.cleanBar.querySelector('.cap');

    this.cleanHint = document.createElement('div');
    this.cleanHint.className = 'clean-hint';
    this.el.appendChild(this.cleanHint);

    this.cleanLeft = document.createElement('div');
    this.cleanLeft.className = 'clean-left';
    this.el.appendChild(this.cleanLeft);

    this.cleanClose = document.createElement('button');
    this.cleanClose.className = 'clean-close';
    this.cleanClose.innerHTML = icon('close', 24);
    this.cleanClose.addEventListener('pointerdown', (e) => {
      e.stopPropagation(); e.preventDefault();
      this.game.cancelClean();
    });
    this.el.appendChild(this.cleanClose);

    // мобильные контролы
    this.joy = document.createElement('div');
    this.joy.className = 'joy-base';
    this.joy.innerHTML = `<div class="joy-knob"></div>`;
    this.knob = this.joy.querySelector('.joy-knob');
    this.el.appendChild(this.joy);

    this.actBtn = document.createElement('button');
    this.actBtn.className = 'act-btn';
    this.actBtn.innerHTML = icon('shovel', 34);
    this.el.appendChild(this.actBtn);

    // активные бусты
    this.boosts = document.createElement('div');
    this.boosts.className = 'boosts';
    this.el.appendChild(this.boosts);

    // тосты
    this.toasts = document.createElement('div');
    this.toasts.className = 'toasts';
    this.el.appendChild(this.toasts);

    // отсчёт перерыва
    this.countdown = document.createElement('div');
    this.countdown.className = 'promo-countdown';
    this.el.appendChild(this.countdown);

    // объявление редкого клада и его таймер
    this.evFlash = document.createElement('div');
    this.evFlash.className = 'ev-flash';
    this.el.appendChild(this.evFlash);
    this.evTimer = document.createElement('div');
    this.evTimer.className = 'ev-timer';
    this.evTimer.innerHTML = `<i></i><span></span>`;
    this.evFill = this.evTimer.querySelector('i');
    this.evNum = this.evTimer.querySelector('span');
    this.el.appendChild(this.evTimer);

    /**
     * СТРЕЛКА К ОБЪЯВЛЕННОМУ КЛАДУ.
     *
     * Маяк в мире решает «вижу — бегу», но не решает «клад за спиной». А за
     * спиной он оказывается в половине случаев: место выбирается по всей зоне
     * раскопок, а камера смотрит туда, куда игрок шёл до объявления. Тридцать
     * шесть секунд слишком мало, чтобы крутиться на месте и искать.
     *
     * Стрелка ползёт по эллипсу у кромки кадра, поворачивается на цель и
     * показывает расстояние. Это разметка, а не рендер: ни одного вызова
     * отрисовки, и на слабом телефоне она стоит ровно столько же, сколько на
     * десктопе.
     */
    this.evArrow = document.createElement('div');
    this.evArrow.className = 'ev-arrow';
    this.evArrow.innerHTML =
      `<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M20 3 L35 33 L20 25 L5 33 Z"`
      + ` stroke="#0a1c28" stroke-width="4.5" stroke-linejoin="round"/></svg><b></b>`;
    this.evArrowIcon = this.evArrow.querySelector('svg');
    this.evArrowPath = this.evArrow.querySelector('path');
    this.evArrowDist = this.evArrow.querySelector('b');
    this.el.appendChild(this.evArrow);

    // показ находки
    this.reveal = document.createElement('div');
    this.reveal.className = 'reveal';
    this.reveal.innerHTML = `
      <div class="r-new"></div>
      <div class="r-name"></div>
      <div class="r-cond"></div>
      <div class="r-rar"></div>
      <div class="r-val"></div>
      <div class="r-skip"></div>`;
    this.el.appendChild(this.reveal);
    this.rNew = this.reveal.querySelector('.r-new');
    this.rName = this.reveal.querySelector('.r-name');
    this.rCond = this.reveal.querySelector('.r-cond');
    this.rRar = this.reveal.querySelector('.r-rar');
    this.rVal = this.reveal.querySelector('.r-val');
    this.rSkip = this.reveal.querySelector('.r-skip');

    this._bindTouch();
  }

  _bindTouch() {
    // джойстик
    let jid = null;
    const rect = () => this.joy.getBoundingClientRect();
    const setKnob = (dx, dy) => {
      const r = 44;
      const l = Math.hypot(dx, dy);
      const k = l > r ? r / l : 1;
      this.knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
      this.game.input.move.x = Math.max(-1, Math.min(1, dx / r));
      this.game.input.move.y = Math.max(-1, Math.min(1, dy / r));
    };
    this.joy.addEventListener('pointerdown', (e) => {
      // второй палец, попавший в обод, не должен красть кноб у первого:
      // его отпускание сбрасывало джойстик под всё ещё прижатым пальцем
      if (!this.game.input.enabled || document.hidden || jid !== null) return;
      jid = e.pointerId;
      // capture может бросить (указатель уже ушёл) — кноб обязан встать всё равно
      try { this.joy.setPointerCapture(e.pointerId); } catch (err) {}
      const r = rect();
      setKnob(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2));
      e.preventDefault(); e.stopPropagation();
    });
    this.joy.addEventListener('pointermove', (e) => {
      if (!this.game.input.enabled || document.hidden || e.pointerId !== jid) return;
      const r = rect();
      setKnob(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2));
      e.preventDefault(); e.stopPropagation();
    });
    const jend = (e) => {
      if (e.pointerId !== jid) return;
      jid = null;
      this.knob.style.transform = '';
      this.game.input.move.x = 0;
      this.game.input.move.y = 0;
    };
    this.joy.addEventListener('pointerup', jend);
    this.joy.addEventListener('pointercancel', jend);
    // системный жест/смена вкладки снимает захват без pointerup — иначе
    // персонаж продолжал идти сам по себе с зависшим кнобом
    this.joy.addEventListener('lostpointercapture', jend);

    // кнопка действия
    const a = this.actBtn;
    let aid = null;
    a.addEventListener('pointerdown', (e) => {
      if (!this.game.input.enabled || document.hidden || aid !== null) return;
      aid = e.pointerId;
      // без захвата мышь (ноутбук с тачскрином ставит body.touch), уведённая
      // с кнопки до отпускания, оставляла actionHeld=true — лопата махала вечно
      try { a.setPointerCapture(e.pointerId); } catch (err) {}
      this.game.input.actionHeld = true;
      this.game.input.actionTaps++;
      e.preventDefault(); e.stopPropagation();
    });
    const aend = (e) => {
      if (e.pointerId !== aid) return;
      aid = null;
      this.game.input.actionHeld = false;
      e.stopPropagation();
    };
    a.addEventListener('pointerup', aend);
    a.addEventListener('pointercancel', aend);
    a.addEventListener('lostpointercapture', aend);
    // Tab switches and platform pauses can omit pointerup/lostpointercapture.
    this.game.input.onReset = () => {
      const joyId = jid, actionId = aid;
      jid = aid = null;
      this.knob.style.transform = '';
      if (joyId !== null) { try { this.joy.releasePointerCapture(joyId); } catch (_) {} }
      if (actionId !== null) { try { a.releasePointerCapture(actionId); } catch (_) {} }
    };
  }

  setTouchMode(on) {
    // на крупном плане мойки джойстик и круглая кнопка не нужны: первое же
    // касание экрана включало сенсорный режим и вываливало их поверх сцены
    if (this.cleanBar.classList.contains('show')) return;
    this.joy.classList.toggle('on', on);
    this.actBtn.classList.toggle('on', on);
  }

  setActionIcon(kind) {
    if (this._actKind === kind) return;
    this._actKind = kind;
    this.actBtn.innerHTML = icon(kind === 'clean' ? 'drop' : 'shovel', 34);
    this.actBtn.classList.toggle('blue', kind === 'clean');
  }

  /**
   * Подсказка «нажмите, чтобы…». Зовётся КАЖДЫЙ КАДР из findInteractable(),
   * поэтому надпись переписываем только при смене ключа: запись в textContent
   * помечает поддерево на пересчёт разметки, а стоя у прилавка это шестьдесят
   * пересчётов в секунду ради одной и той же строки.
   */
  showInteract(on, key) {
    this.prompt.classList.toggle('show', !!on);
    if (on && key !== this._promptKey) {
      this._promptKey = key;
      this.promptTxt.textContent = t(key);
    }
    if (!on) this._promptKey = null;
  }

  setGold(v, delta) {
    this.gold = v;
    this.goldVal.textContent = fmtGold(v);
    if (delta) {
      this.deltaEl.textContent = (delta > 0 ? '+' : '') + fmtGold(delta);
      this.deltaEl.classList.toggle('neg', delta < 0);
      this.deltaEl.classList.remove('show');
      void this.deltaEl.offsetWidth;
      this.deltaEl.classList.add('show');
      this.goldEl.classList.add('pop');
      setTimeout(() => this.goldEl.classList.remove('pop'), 150);
    }
  }

  setObjective(text) {
    this.objective.textContent = text || '';
    this.objective.style.display = text ? '' : 'none';
  }

  // ── хотбар ────────────────────────────────────────────────────────────────
  /** Ширина ячейки по факту вёрстки — она зависит от --hud и медиазапросов */
  _slotSize() {
    const first = this.hotbar.firstChild;
    if (first && first.offsetWidth) return first.offsetWidth;
    const hud = parseFloat(getComputedStyle(document.documentElement)
      .getPropertyValue('--hud')) || 1;
    return 62 * hud;
  }

  /**
   * Сколько ячеек влезает в ОДИН ряд.
   *
   * Большой рюкзак вмещает 25 находок, и хотбар честно рисовал 25 ячеек: на
   * телефоне они переносились в три ряда, закрывали полэкрана и залезали под
   * джойстик с кнопкой копания. Считаем свободную полосу и показываем окно
   * вокруг выбранной ячейки — остальное всегда доступно в рюкзаке.
   */
  _hotbarRoom(slotW) {
    const w = this.el.clientWidth || window.innerWidth || 360;
    const h = this.el.clientHeight || window.innerHeight || 640;
    const gap = parseFloat(getComputedStyle(this.hotbar).columnGap) || 8;
    const half = w / 2;

    // Полоса, которую занимает сам хотбар. Мешают только те контролы, что стоят
    // на той же высоте: боком это джойстик и кнопка копания по углам, в портрете
    // они подняты выше и ряду не мешают вовсе. Проверка по факту, а не по
    // ориентации — раскладка задаётся медиазапросами и может меняться.
    const hb = this.hotbar.getBoundingClientRect();
    const top = hb.height ? hb.top : h - 90;
    const bottom = hb.height ? hb.bottom : h;
    const inBand = (el) => {
      if (!el.offsetWidth) return null;
      const r = el.getBoundingClientRect();
      return (r.bottom < top - 2 || r.top > bottom + 2) ? null : r;
    };
    const j = inBand(this.joy);
    const a = inBand(this.actBtn);

    let usable = w * 0.92;
    if (j || a) {
      // хотбар центрирован, поэтому его половина ограничена ближним препятствием
      const left = j ? half - j.right - 10 : half - 12;
      const right = a ? a.left - half - 10 : half - 12;
      usable = Math.max(3 * (slotW + gap), 2 * Math.min(left, right));
    }
    return Math.max(3, Math.floor((usable + gap) / (slotW + gap)));
  }

  renderHotbar(inv, selected, capacity) {
    const base = Math.max(inv.length, Math.min(capacity, 8));
    const need = Math.min(base, this._hotbarRoom(this._slotSize()));
    // Окно двигается МИНИМАЛЬНО и только когда выбранная ячейка вышла за край:
    // если пересчитывать его от выбранной каждый раз, нажатие на крайнюю ячейку
    // перелистывает весь ряд, и находка уезжает из-под пальца.
    let start = Math.min(this._hbStart || 0, Math.max(0, base - need));
    if (selected < start) start = selected;
    if (selected > start + need - 1) start = selected - need + 1;
    this._hbStart = start;
    const hidden = base - need;

    while (this.hotbar.children.length < need) {
      const d = document.createElement('div');
      d.className = 'slot';
      d.addEventListener('click', (e) => {
        e.stopPropagation();
        this.game.selectSlot(+d.dataset.i || 0);
      });
      this.hotbar.appendChild(d);
    }
    while (this.hotbar.children.length > need) this.hotbar.lastChild.remove();

    for (let i = 0; i < this.hotbar.children.length; i++) {
      const d = this.hotbar.children[i];
      const idx = start + i;
      const e = inv[idx];
      d.dataset.i = idx;
      d.classList.toggle('sel', idx === selected);
      // на крайней ячейке — счётчик спрятанных
      const more = hidden > 0 && i === need - 1 ? hidden : 0;
      const key = (e ? (e.id + '|' + e.dirty + '|' + e.w) : '') + '|' + more;
      if (d.dataset.k === key) continue;
      d.dataset.k = key;
      d.dataset.more = more || '';
      if (!e) { d.innerHTML = ''; d.classList.remove('dirty'); continue; }
      const info = ITEM_BY_ID[e.id];
      d.classList.toggle('dirty', !!e.dirty);
      const tail = more ? `<span class="more">+${more}</span>` : '';
      if (e.dirty) {
        // грязный комок: имя скрыто, но вес уже известен
        d.innerHTML = `<span class="nm" style="color:#d8cfa8">${CLUMP_SVG}</span>
          <span class="wt">${fmtWeight(e.w)}</span>${tail}`;
      } else {
        const col = RARITY[info.rarity].hex;
        const src = this.game.thumbs.get(e.id);
        d.innerHTML = `<span class="rar" style="color:${col}"></span>
          <img class="th" alt="" src="${src}">
          <span class="wt">${fmtWeight(e.w)}</span>${tail}`;
      }
    }
  }

  // ── полосы ────────────────────────────────────────────────────────────────
  showDig(on) {
    this.digBar.classList.toggle('show', on);
    if (on) this._drawDigTrack();
  }

  /**
   * Земляная полоска рисуется ПОД ФИЗИЧЕСКОЕ разрешение экрана. Холст был
   * жёстко 512×48 на полосу шириной до 470 CSS-пикселей: на телефоне с
   * devicePixelRatio 3 это 1410 точек из 512, растянутые втрое, — самая мыльная
   * деталь интерфейса. Перерисовываем при смене размера, а не один раз за игру.
   */
  _drawDigTrack() {
    const c = this.digCanvas;
    const rect = this.digBar.getBoundingClientRect();
    if (!rect.width) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const W = Math.round(rect.width * dpr);
    const H = Math.round(rect.height * dpr);
    if (this._digW === W && this._digH === H) return;
    this._digW = W; this._digH = H;
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, '#1b1a18');
    grad.addColorStop(0.06, '#6b4a24');
    grad.addColorStop(0.45, '#a45f27');
    grad.addColorStop(0.86, '#b06a2c');
    grad.addColorStop(0.92, '#e0cf95');
    grad.addColorStop(1, '#efe2ad');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    // зерно считаем от площади, а радиус — от плотности: иначе на крупном холсте
    // те же 320 точек прежнего размера дают редкую мелкую сыпь вместо земли
    const k = Math.max(1, (W * H) / (512 * 48));
    for (let i = 0; i < Math.round(320 * k); i++) {
      const x = Math.random() * W, y = Math.random() * H;
      const r = (1 + Math.random() * 2.4) * Math.sqrt(k);
      g.fillStyle = Math.random() < 0.5 ? 'rgba(255,150,60,.35)' : 'rgba(60,35,15,.35)';
      g.beginPath(); g.arc(x, y, r, 0, 6.283); g.fill();
    }
    g.fillStyle = 'rgba(0,0,0,.25)';
    g.fillRect(0, 0, W * 0.05, H);
  }

  setDig(ratio) {
    this.digHead.style.left = (6 + ratio * 88) + '%';
  }

  showClean(on) { this.cleanBar.classList.toggle('show', on); }

  setClean(ratio, turnHint) {
    const p = Math.round(ratio * 100);
    if (p !== this._cleanPct) {
      this._cleanPct = p;
      this.cleanFill.style.width = p + '%';
      this.cleanCap.textContent = t('cleanPct', p);
    }
    const hint = p >= 100 ? 'done' : turnHint ? 'turn' : 'hold';
    if (hint !== this._cleanHintKind) {
      this._cleanHintKind = hint;
      this.cleanHint.textContent = hint === 'done' ? t('cleanDone')
        : t(turnHint ? 'cleanTurning' : (this.game.touchMode ? 'cleanHoldTouch' : 'cleanHoldMouse'));
      this.cleanHint.classList.toggle('turn', hint !== 'hold');
    }
  }

  /**
   * Режим мойки: круглые кнопки мешают — мыть надо прямо по сцене.
   * @param left сколько грязных находок в рюкзаке всего
   */
  setCleanMode(on, left = 0) {
    this._cleanHintKind = null;
    this.cleanHint.classList.toggle('show', on);
    this.cleanLeft.classList.toggle('show', on && left > 1);
    this.cleanClose.classList.toggle('show', on);
    if (on && left > 1) this.cleanLeft.textContent = t('cleanQueue', left - 1);
    this.joy.classList.toggle('on', !on && this.game.touchMode);
    this.actBtn.classList.toggle('on', !on && this.game.touchMode);
    this.prompt.classList.remove('show');
    // кнопки мира на крупном плане только мешают
    this._hideCore(on);
    if (on) this.setClean(0, 0);
  }

  // ── тосты ─────────────────────────────────────────────────────────────────
  toast(text, kind) {
    const d = document.createElement('div');
    d.className = 'toast' + (kind ? ' ' + kind : '');
    d.textContent = text;
    this.toasts.appendChild(d);
    setTimeout(() => {
      d.style.transition = 'opacity .3s, transform .3s';
      d.style.opacity = '0';
      d.style.transform = 'translateY(-10px)';
      setTimeout(() => d.remove(), 320);
    }, 2100);
    while (this.toasts.children.length > 4) this.toasts.firstChild.remove();
  }

  setBoosts(list) {
    // Пересобираем чипы только при смене НАБОРА бустов. Ключ со временем внутри
    // менялся раз в секунду — и все узлы пересоздавались 300 раз за буст.
    const sig = list.map((b) => b.key).join('|');
    if (sig !== this._boostSig) {
      this._boostSig = sig;
      this.boosts.innerHTML = '';
      this._boostEls = list.map(() => {
        const d = document.createElement('div');
        d.className = 'boost-chip';
        this.boosts.appendChild(d);
        return d;
      });
    }
    list.forEach((b, i) => {
      const txt = t(b.key, fmtTimeShort(b.time));
      if (this._boostEls[i].textContent !== txt) this._boostEls[i].textContent = txt;
    });
  }

  /** Объявление клада: крупная строка в цвет класса, гаснет сама. */
  eventFlash(text, hex) {
    const el = this.evFlash;
    el.textContent = text;
    el.style.color = hex;
    el.classList.remove('show');
    void el.offsetWidth;              // перезапуск анимации
    el.classList.add('show');
    clearTimeout(this._evT);
    this._evT = setTimeout(() => el.classList.remove('show'), 4200);
  }

  /**
   * Полоска «сколько осталось» у объявленного клада. null — спрятать.
   *
   * Пока клад объявлен, полоса цели уступает ему место целиком. Раньше она
   * пряталась только на четыре секунды объявления, а таймер живёт полминуты —
   * и всё это время подсказка обучения лежала ровно под ним: боком они
   * перекрывались, в портрете сходились впритык.
   */
  setEventTimer(sec, hex) {
    const on = sec !== null && sec !== undefined;
    this.evTimer.classList.toggle('show', on);
    if (on !== !!this._evHold) {
      this._evHold = on;
      this._applyObjective();
    }
    if (!on) { this._evLife = undefined; return; }
    if (hex) {
      this.evFill.style.background = hex;
      this.evTimer.style.boxShadow = `0 0 0 3px ${hex}, 0 0 14px ${hex}55`;
    }
    if (this._evLife === undefined || sec > this._evLife) this._evLife = sec;
    // шаг в полпроцента: полоса шириной 280 px, то есть полтора пикселя — на
    // глаз то же самое, а записей в стиль вчетверо меньше
    const w = Math.round(Math.max(0, Math.min(1, sec / this._evLife)) * 200) / 2;
    if (w !== this._evW) { this._evW = w; this.evFill.style.width = w + '%'; }
    const n = Math.ceil(sec);
    if (n !== this._evSec) { this._evSec = n; this.evNum.textContent = n; }
  }

  /**
   * Показать стрелку к объявленному кладу. null — спрятать.
   * @param s {xPct, yPct, deg, dist, hex}
   *
   * Пишем в стиль только изменившееся: это обновляется каждый кадр, а любая
   * запись в style — потенциальный пересчёт разметки. Числа округляем до
   * десятых процента и до градуса: тоньше на экране всё равно не различить, а
   * лишних записей набегает по три сотни в секунду.
   */
  setEventArrow(s) {
    const on = !!s;
    if (on !== this._evArrowOn) {
      this._evArrowOn = on;
      this.evArrow.classList.toggle('show', on);
    }
    if (!on) return;
    const x = Math.round(s.xPct * 10) / 10, y = Math.round(s.yPct * 10) / 10;
    const deg = Math.round(s.deg);
    if (x !== this._evAx || y !== this._evAy) {
      this._evAx = x; this._evAy = y;
      this.evArrow.style.left = x + '%';
      this.evArrow.style.top = y + '%';
    }
    if (deg !== this._evAdeg) {
      this._evAdeg = deg;
      this.evArrowIcon.style.transform = `rotate(${deg}deg)`;
    }
    if (s.hex !== this._evAhex) {
      this._evAhex = s.hex;
      this.evArrowPath.setAttribute('fill', s.hex);
      this.evArrow.style.color = s.hex;
    }
    const d = Math.round(s.dist);
    if (d !== this._evAdist) {
      this._evAdist = d;
      this.evArrowDist.textContent = d + t('mShort');
    }
  }

  setCountdown(n) {
    if (n === null || n === undefined) {
      this.countdown.classList.remove('on');
    } else {
      this.countdown.textContent = t('breakIn', n);
      this.countdown.classList.add('on');
    }
  }

  // ── показ находки ─────────────────────────────────────────────────────────
  showReveal(on) {
    this.reveal.classList.toggle('active', on);
    this._hideCore(on);
    // На показе находки круглые кнопки только мешают: пропускается он тапом в
    // любом месте экрана, а джойстик и лопата поверх модели читаются как
    // «можно идти и копать прямо сейчас».
    this.joy.classList.toggle('on', !on && this.game.touchMode);
    this.actBtn.classList.toggle('on', !on && this.game.touchMode);
    if (on) this.prompt.classList.remove('show');
  }

  /**
   * Спрятать мировой интерфейс на крупных планах (мойка, показ находки).
   * Объявление клада и его таймер тоже уходят: они висят у верхней кромки и на
   * тёмном фоне мойки читались как оставшийся кусок предыдущего экрана.
   */
  _hideCore(hidden) {
    this._coreHidden = !!hidden;
    for (const e of [this.el.querySelector('.hud-left'), this.el.querySelector('.hud-right'),
      this.el.querySelector('.hud-top-center'), this.goldEl, this.deltaEl, this.hotbar,
      this.boosts, this.evFlash, this.evTimer, this.evArrow]) {
      if (e) e.style.visibility = hidden ? 'hidden' : '';
    }
    this._applyObjective();
  }

  /** Полосу цели прячет и крупный план, и объявленный клад — решаем в одном месте */
  _applyObjective() {
    this.objective.style.visibility = (this._coreHidden || this._evHold) ? 'hidden' : '';
  }

  setRevealData(entry, isNew, value) {
    const info = ITEM_BY_ID[entry.id];
    const rar = RARITY[info.rarity];
    const cond = CONDITION_BY_ID[entry.cond];
    this.rNew.textContent = isNew ? t('revealNew') : t('revealAgain');
    this.rName.textContent = `${t(info.nameKey)} [${fmtWeight(entry.w)}]`;
    this.rName.style.color = rar.hex;
    this.rCond.textContent = `${t('condition')}: ${t(cond.key)}`;
    this.rCond.style.color = cond.hex;
    // Шанс пишем сразу настоящий. Раньше он секунду «крутился» случайными
    // числами вокруг цели — выглядело это не как барабан, а как ошибка:
    // игрок читал «1 в 2», через мгновение «1 в 3», и не понимал, чему верить.
    this.rRar.textContent = t('chance', fmtChance(itemChance(entry.id)));
    this.rRar.style.color = rar.hex;
    this.rVal.textContent = fmtGold(value);
    this.rSkip.textContent = t('tapToSkip');
  }

  /**
   * Какую долю высоты экрана занимает блок подписей находки — от верха первой
   * строки до низа экрана. По ней сцена решает, сколько места отдать модели.
   */
  revealTextFraction() {
    const h = window.innerHeight || 1;
    const top = this.rNew.getBoundingClientRect().top;
    if (!(top > 0)) return 0.32;
    return (h - top) / h;
  }

  /**
   * Красный значок на «Магазине»: есть незанятые награды за видео. Отдельная
   * кнопка-предложение и ВИП убраны — и то и другое лежит внутри «Магазина»,
   * а три входа в одну панель только дробили внимание.
   */
  setOffers(n) {
    if (this._offers === n) return;
    this._offers = n;
    this.bStore.classList.toggle('hot', n > 0);
  }
}

const CLUMP_SVG = `<svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
  <path d="M6 20q-3-6 2-10 3-6 10-4 7 0 8 6 4 4 0 9-4 5-10 4-8 1-10-5z" fill="#e0d3a2" stroke="#a3946a" stroke-width="1.6"/>
  <circle cx="12" cy="15" r="2.2" fill="#cdbf8c"/><circle cx="20" cy="19" r="2.8" fill="#cdbf8c"/>
  <circle cx="19" cy="11" r="1.6" fill="#f0e7c2"/>
</svg>`;

function fmtTimeShort(sec) {
  sec = Math.max(0, Math.ceil(sec));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m + ':' + String(s).padStart(2, '0');
}
