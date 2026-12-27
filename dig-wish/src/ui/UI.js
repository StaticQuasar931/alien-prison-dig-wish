import { t, fmtGold, fmtFull, fmtWeight, fmtChance, fmtTime, fmtDuration } from '../i18n/ru.js';
import { icon } from './Icons.js';
import { HUD } from './HUD.js';
import { ITEM_BY_ID, ITEMS_BY_ZONE, TOTAL_ITEMS } from '../data/items.js';
import { RARITY, CONDITION_BY_ID } from '../data/rarity.js';
import { ZONES } from '../data/zones.js';
import { DETECTORS, SHOVELS, SPRAYS, BAGS } from '../data/gear.js';
import { PODIUMS, DECOR } from '../data/plot.js';
import { DAILY_POOL, ACHIEVEMENTS, COLLECTION_REWARDS } from '../data/quests.js';
import { itemValue, itemChance } from '../core/Loot.js';
import { IAP_LIST } from '../core/Shop.js';
import { beachBoard } from '../core/Neighbors.js';
import { TIERS } from '../data/treasure.js';

export class UI {
  constructor(root, game) {
    this.root = root;
    this.game = game;
    this.hud = new HUD(root, game);
    this.screens = {};
    this.current = null;
    this._build();
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Escape' || e.repeat) return;
      if (!game._readyAnnounced || !game.input.enabled || document.hidden
        || game.mon.busy || game.externalPause || game.breakPause || game._traveling) return;
      e.preventDefault();
      if (this.current === this.screens.settings) {
        this.close();
        game.input.reset();
        game.restoreFocus();
      } else {
        this.open('settings');
      }
    });
  }

  // ── каркас экранов ────────────────────────────────────────────────────────
  _panel(id, titleKey, opts = {}) {
    const s = document.createElement('div');
    s.className = 'screen';
    const p = document.createElement('div');
    p.className = 'panel' + (opts.narrow ? ' narrow' : '');
    const head = document.createElement('div');
    head.className = 'panel-head';
    head.innerHTML = `<h2></h2>`;
    const close = document.createElement('button');
    close.className = 'btn btn-close';
    close.innerHTML = icon('close', 22);
    close.addEventListener('click', () => this.close());
    head.appendChild(close);
    const body = document.createElement('div');
    body.className = 'panel-body scrollable-container';
    p.append(head, body);
    s.appendChild(p);
    this.root.appendChild(s);
    const o = { el: s, panel: p, head, body, title: head.querySelector('h2'), titleKey };
    this.screens[id] = o;
    return o;
  }

  _build() {
    this._buildShop();
    this._buildBag();
    this._buildCollection();
    this._buildTasks();
    this._buildSettings();
    this._buildBoard();
    this._buildExtras();
    this._buildPlot();
    this._buildTravel();
    this._buildOffline();
    this._buildPicker();
    this._buildDouble();
    this._buildBuyDialog();
    this._buildShovelOffer();
  }

  open(id, data) {
    const s = this.screens[id];
    if (!s) return;
    if (this.current && this.current !== s) {
      // Уход с экрана «в сторону» (магазин → карточка → диалог покупки) шёл
      // мимо onScreenClose: у прежнего экрана не отрабатывало ни начисление
      // оффлайна, ни сброс _pendingDouble, ни положенный после него перерыв.
      const prevId = Object.keys(this.screens).find((k) => this.screens[k] === this.current);
      if (prevId === 'offline' && this._offlineClaim) { this._offlineClaim(); this._offlineClaim = null; }
      if (prevId === 'double') this.game._pendingDouble = 0;
      this.current.el.classList.remove('active');
    }
    this.current = s;
    s.title.textContent = t(s.titleKey);
    if (s.refresh) s.refresh(data);
    s.el.classList.add('active');
    this.game.onScreenOpen(id);
    this.game.audio.ui();
  }

  close() {
    if (!this.current) return;
    const wasId = Object.keys(this.screens).find((k) => this.screens[k] === this.current);
    // Крестик в шапке есть у КАЖДОЙ панели, включая «Пока вас не было», а
    // начисление висело только на кнопках подвала: закрывший панель крестиком
    // (самый частый рефлекс) терял весь оффлайн-доход молча и навсегда —
    // ближайший flush() всё равно обновлял `seen`.
    if (wasId === 'offline' && this._offlineClaim) { this._offlineClaim(); this._offlineClaim = null; }
    // наблюдатель ленивых превью держит сильные ссылки на сотню <img> коллекции
    if (wasId === 'collection' && this._thumbSeen) this._thumbSeen.disconnect();
    this.current.el.classList.remove('active');
    this.current = null;
    this.game.audio.back();
    this.game.onScreenClose(wasId);
  }

  get isOpen() { return !!this.current; }

  /**
   * Панель, под которой мир продолжает жить. Такая одна — «Пока вас не было»:
   * она рассказывает про соседей, и застывший за ней пляж этому противоречит.
   */
  get softPause() { return this.current === this.screens.offline; }

  refreshOpen() {
    if (this.current && this.current.refresh) this.current.refresh();
  }

  /**
   * Иконка находки по требованию: пока ячейка за краем прокрутки, картинки нет.
   * Наблюдатель один на весь интерфейс, запас в 200 px — чтобы иконка успевала
   * появиться до того, как ячейка въедет в кадр.
   */
  _lazyThumb(img, id) {
    if (this.game.thumbs.cache.has(id)) { img.src = this.game.thumbs.get(id); return; }
    if (!window.IntersectionObserver) { img.src = this.game.thumbs.get(id); return; }
    if (!this._thumbSeen) {
      this._thumbSeen = new IntersectionObserver((rows) => {
        for (const r of rows) {
          if (!r.isIntersecting) continue;
          const el = r.target;
          this._thumbSeen.unobserve(el);
          if (el.dataset.thumb) el.src = this.game.thumbs.get(el.dataset.thumb);
        }
      }, { rootMargin: '200px' });
    }
    img.dataset.thumb = id;
    this._thumbSeen.observe(img);
  }

  // ── МАГАЗИН СНАРЯЖЕНИЯ ────────────────────────────────────────────────────
  _buildShop() {
    const s = this._panel('shop', 'shopGear');
    const tabs = document.createElement('div');
    tabs.className = 'tabs';
    s.panel.insertBefore(tabs, s.body);
    const grid = document.createElement('div');
    grid.className = 'shop-grid';
    s.body.appendChild(grid);

    const defs = [
      { id: 'detector', key: 'shopDetectors', list: DETECTORS },
      { id: 'shovel', key: 'shopShovels', list: SHOVELS },
      { id: 'spray', key: 'shopSprays', list: SPRAYS },
      { id: 'bag', key: 'shopBags', list: BAGS },
    ];
    s.tab = 'detector';
    const tabEls = {};
    for (const d of defs) {
      const b = document.createElement('div');
      b.className = 'tab';
      b.textContent = t(d.key);
      b.addEventListener('click', () => { s.tab = d.id; s.refresh(); this.game.audio.click(); });
      tabs.appendChild(b);
      tabEls[d.id] = b;
    }

    s.refresh = (data) => {
      if (data && data.tab) s.tab = data.tab;
      const p = this.game.profile;
      for (const d of defs) {
        tabEls[d.id].classList.toggle('on', s.tab === d.id);
        tabEls[d.id].textContent = t(d.key);
      }
      const def = defs.find((d) => d.id === s.tab);
      grid.innerHTML = '';
      const owned = p[s.tab];
      def.list.forEach((g, i) => {
        const c = document.createElement('div');
        const isOwned = i <= owned;
        const isEq = i === owned;
        const isNext = i === owned + 1;
        c.className = 'card' + (isOwned ? ' owned' : '') + (isEq ? ' equipped' : '') +
          (isNext ? ' buyable' : '');
        c.style.animationDelay = Math.min(i, 8) * 22 + 'ms';
        const priceCls = isEq ? 'price eq' : isOwned ? 'price have' : 'price';
        c.innerHTML = `
          <div class="thumb">${this._gearThumb(s.tab, i)}</div>
          <div class="nm">${t(g.id)}</div>
          ${this._gearStats(s.tab, g)}
          <div class="${priceCls}">${isOwned ? (isEq ? t('equipped') : t('bought')) : fmtGold(g.cost)}</div>`;
        if (!isOwned) {
          if (isNext) c.addEventListener('click', () => this.openBuy(s.tab, i));
          else c.classList.add('locked');
        }
        grid.appendChild(c);
      });
    };
  }

  /** @param prev текущая ступень — тогда рядом показываем прирост */
  _gearStats(kind, g, prev) {
    const line = (label, val, delta) => {
      const up = delta !== undefined && delta > 0 ? `<b class="up">+${delta}</b>` : '';
      return `<div class="stat">${label}: <b>${val}</b> ${up}</div>`;
    };
    const d = (a, b, digits) => (prev ? +(a - b).toFixed(digits ?? 0) : undefined);
    if (kind === 'detector') {
      return line(t('statRadius'), g.radius + ' ' + t('unitM'), d(g.radius, prev?.radius, 1)) +
        line(t('statLuck'), '×' + g.luck.toFixed(2), d(g.luck, prev?.luck, 2));
    }
    if (kind === 'shovel') {
      return line(t('statPower'), g.power, d(g.power, prev?.power, 1)) +
        line(t('statSpeed'), '+' + Math.round(g.speed * 100) + '%',
          prev ? Math.round((g.speed - prev.speed) * 100) : undefined);
    }
    if (kind === 'spray') {
      return line(t('statCleanSpeed'), '×' + g.power.toFixed(1), d(g.power, prev?.power, 1));
    }
    return line(t('statSlots'), g.slots, d(g.slots, prev?.slots, 0));
  }

  /**
   * Иконка товара — офскрин-рендер той же 3D-модели, что игрок получит в руки.
   * Раньше витрина рисовала плоские SVG-заглушки, и купленная лопата в игре
   * выглядела совсем не так, как на карточке.
   */
  _gearThumb(kind, index) {
    const url = this.game.thumbs.gear(kind, index);
    if (url) return `<img alt="" src="${url}">`;
    const fallback = { detector: 'detector', shovel: 'shovel', spray: 'spray', bag: 'bag' }[kind];
    return icon(fallback || 'bag', 74);
  }

  // ── ДИАЛОГ ПОКУПКИ ────────────────────────────────────────────────────────
  _buildBuyDialog() {
    const s = this._panel('buy', 'buy', { narrow: true });
    s.el.classList.add('dialog');
    // Перерисовка по запомненному контексту: после «+N за рекламу» диалог
    // иначе оставался со старым золотом и заблокированной кнопкой «Да».
    s.refresh = () => { if (this._buyCtx) this._renderBuy(this._buyCtx.kind, this._buyCtx.index); };
    this.buyScreen = s;
  }

  /**
   * «Лопата не берёт этот клад».
   *
   * Диалог появляется РОВНО в тот момент, когда игрок уже подошёл и ударил по
   * светящемуся кладу: не всплывающее предложение из ниоткуда, а ответ на его
   * собственное действие. Поэтому в нём две честные дороги — купить нужную
   * лопату сразу или закрыть и копить на неё в магазине.
   */
  _buildShovelOffer() {
    const s = this._panel('shovelOffer', 'offerTitle', { narrow: true });
    s.el.classList.add('dialog');
    s.refresh = (data) => {
      // Класс запоминаем: refreshOpen() без данных подставлял TIERS[0] («белый»),
      // у которого нет ни iap, ни price — на кнопке печаталось «undefined ¥», а
      // покупка молча не срабатывала.
      const tier = (data && data.tier) || this._offerTier || TIERS[0];
      this._offerTier = tier;
      const need = SHOVELS[Math.min(SHOVELS.length - 1, tier.shovel)];
      // Золотая цена подписана явно («в магазине за золото»): без подписи она
      // висела прямо над кнопкой покупки за Яны и читалась как её цена.
      s.body.innerHTML = `
        <div class="buy-view">
          <div class="thumb buy-thumb">${this._gearThumb('shovel', need.i)}</div>
          <div class="buy-info">
            <div class="buy-name" style="color:${tier.hex}">${t(tier.key)}</div>
            <div class="stat">${t('offerBody', t(tier.key), t(need.id))}</div>
            <div class="stat">${t('offerInShop')}</div>
            <div class="buy-price">${fmtFull(need.cost)}</div>
          </div>
        </div>`;
      let foot = s.panel.querySelector('.panel-foot');
      if (!foot) { foot = document.createElement('div'); foot.className = 'panel-foot'; s.panel.appendChild(foot); }
      foot.innerHTML = '';
      // Цена — ТОЛЬКО ИЗ КАТАЛОГА ПЛОЩАДКИ. Пока она не приехала, кнопку
      // покупки за Яны не показываем вовсе: «Купить» без цифры — это и запрет
      // площадки (цена обязана быть видна до покупки), и путаница с золотом.
      // ensureCatalog() перерисует панель, как только каталог доедет.
      this.game.ensureCatalog();
      const cat = tier.iap ? this.game.iapPriceHtml(tier.iap) : '';
      if (cat) {
        const buy = document.createElement('button');
        buy.className = 'btn green';
        buy.innerHTML = `<span>${t('offerBuy', cat)}</span>`;
        buy.addEventListener('click', () => {
          this.close();
          this.game.buyShovelOffer(tier);
        });
        foot.appendChild(buy);
      }
      const gold = document.createElement('button');
      gold.className = 'btn gold';
      gold.innerHTML = `<span>${t('shopShovels')}</span>`;
      gold.addEventListener('click', () => { this.close(); this.open('shop', { tab: 'shovel' }); });
      const no = document.createElement('button');
      no.className = 'btn';
      no.textContent = t('offerLater');
      no.addEventListener('click', () => this.close());
      foot.append(gold, no);
    };
  }

  openBuy(kind, index) {
    this._buyCtx = { kind, index };
    this._renderBuy(kind, index);
    this.open('buy');
  }

  _renderBuy(kind, index) {
    const s = this.buyScreen;
    const list = { detector: DETECTORS, shovel: SHOVELS, spray: SPRAYS, bag: BAGS }[kind];
    const g = list[index];
    const p = this.game.profile;
    const enough = p.gold >= g.cost;
    s.titleKey = { detector: 'buyDetector', shovel: 'buyShovel', spray: 'buySpray', bag: 'buyBag' }[kind];
    const cur = list[Math.max(0, index - 1)];
    s.body.innerHTML = `
      <div class="buy-view">
        <div class="thumb buy-thumb">${this._gearThumb(kind, index)}</div>
        <div class="buy-info">
          <div class="buy-name">${t(g.id)}</div>
          ${this._gearStats(kind, g, cur)}
          <div class="buy-price">${fmtFull(g.cost)}</div>
        </div>
      </div>`;
    let foot = s.panel.querySelector('.panel-foot');
    if (!foot) { foot = document.createElement('div'); foot.className = 'panel-foot'; s.panel.appendChild(foot); }
    foot.innerHTML = '';
    const yes = document.createElement('button');
    yes.className = 'btn green';
    yes.textContent = t('yes');
    if (!enough) yes.disabled = true;
    yes.addEventListener('click', () => {
      if (this.game.buyGear(kind, index)) {
        this.close();
        this.open('shop', { tab: kind });
      }
    });
    const no = document.createElement('button');
    no.className = 'btn red';
    no.textContent = t('no');
    no.addEventListener('click', () => { this.close(); this.open('shop', { tab: kind }); });
    foot.append(yes, no);
    if (!enough) {
      const rv = document.createElement('button');
      rv.className = 'btn gold';
      // подпись обязана нести сумму: без аргумента шаблон «+{0} за рекламу»
      // так и уезжал на кнопку вместе с фигурными скобками
      const left = this.game.goldRvReadyIn();
      if (left > 0) {
        rv.disabled = true;
        rv.innerHTML = `${icon('video', 20)}<span>${t('rvIn', fmtTime(left))}</span>`;
      } else {
        rv.innerHTML = `${icon('video', 20)}<span>${t('rvGold', fmtGold(this.game.videoGold()))}</span>`;
        rv.addEventListener('click', () => this.game.rewardGold());
      }
      foot.prepend(rv);
    }
  }

  // ── РЮКЗАК ────────────────────────────────────────────────────────────────
  _buildBag() {
    const s = this._panel('bag', 'hudBag');
    s.refresh = () => {
      const p = this.game.profile;
      const cap = this.game.bagCapacity();
      s.body.innerHTML = '';
      const dirtyN = p.inv.filter((e) => e.dirty).length;
      const worth = p.inv.reduce((a, e) => a + (e.dirty ? 0 : itemValue(e, this.game.bonuses())), 0);
      const strip = document.createElement('div');
      strip.className = 'stat-strip';
      strip.innerHTML = `
        <div class="stat-tile aqua"><div class="k">${t('statSlots')}</div><div class="v">${p.inv.length} / ${cap}</div></div>
        <div class="stat-tile"><div class="k">${t('bagWorth')}</div><div class="v">${fmtGold(worth)}</div></div>
        <div class="stat-tile aqua"><div class="k">${t('bagDirty')}</div><div class="v">${dirtyN}</div></div>`;
      s.body.appendChild(strip);

      if (!p.inv.length) {
        const e = document.createElement('div');
        e.className = 'row';
        e.innerHTML = `<div class="grow"><div class="t2">${t('nothingToSell')}</div></div>`;
        s.body.appendChild(e);
      }

      p.inv.forEach((entry, i) => {
        const it = ITEM_BY_ID[entry.id];
        const r = document.createElement('div');
        r.className = 'row';
        const name = entry.dirty ? t('unknown') : t(it.nameKey);
        const col = entry.dirty ? '#cfd6dd' : RARITY[it.rarity].hex;
        const cond = entry.dirty ? '???' : t(CONDITION_BY_ID[entry.cond].key);
        const val = entry.dirty ? '?¢' : fmtGold(itemValue(entry, this.game.bonuses()));
        r.style.animationDelay = Math.min(i, 10) * 18 + 'ms';
        r.innerHTML = `
          <img alt="" width="54" height="54" src="${entry.dirty ? CLUMP_IMG : this.game.thumbs.get(entry.id)}">
          <div class="grow">
            <div class="t1" style="color:${col}">${name}</div>
            <div class="t2">${fmtWeight(entry.w)} · ${t('condition')}: ${cond} · ${val}</div>
          </div>`;
        const act = document.createElement('button');
        act.className = 'btn ' + (entry.dirty ? 'blue' : 'gold');
        act.textContent = entry.dirty ? t('pClean') : t('sell');
        act.addEventListener('click', () => {
          if (entry.dirty) { this.close(); this.game.startCleanIndex(i); }
          else { this.game.sellIndex(i); s.refresh(); }
        });
        r.appendChild(act);
        s.body.appendChild(r);
      });

      let foot = s.panel.querySelector('.panel-foot');
      if (!foot) { foot = document.createElement('div'); foot.className = 'panel-foot'; s.panel.appendChild(foot); }
      foot.innerHTML = '';
      const dirty = p.inv.filter((e) => e.dirty).length;
      const clean = p.inv.length - dirty;
      if (clean > 0) {
        const sa = document.createElement('button');
        sa.className = 'btn gold';
        sa.textContent = t('sellAll');
        sa.addEventListener('click', () => { this.game.sellAll(); s.refresh(); });
        foot.appendChild(sa);
      }
      if (dirty > 0 && !this.game.profile.iap.instantclean) {
        const rc = document.createElement('button');
        rc.className = 'btn blue';
        rc.innerHTML = `${icon('video', 20)}<span>${t('rvClean')}<span class="sub">${t('rvCleanSub', dirty)}</span></span>`;
        rc.addEventListener('click', async () => { await this.game.rewardInstantClean(); s.refresh(); });
        foot.appendChild(rc);
      }
    };
  }

  // ── КОЛЛЕКЦИЯ ─────────────────────────────────────────────────────────────
  _buildCollection() {
    const s = this._panel('collection', 'colTitle');
    s.refresh = () => {
      const p = this.game.profile;
      const found = Object.keys(p.col).length;
      s.body.innerHTML = '';
      // старые ячейки выброшены — наблюдатель не должен держать их за собой
      if (this._thumbSeen) this._thumbSeen.disconnect();
      const head = document.createElement('div');
      head.innerHTML = `<div style="font-weight:900;font-size:16px">${t('colFound', found, TOTAL_ITEMS)}</div>
        <div class="progress-line"><i style="width:${(found / TOTAL_ITEMS * 100).toFixed(1)}%"></i></div>`;
      s.body.appendChild(head);

      // награды каталога
      const rew = document.createElement('div');
      rew.style.marginBottom = '10px';
      COLLECTION_REWARDS.forEach((r, i) => {
        const done = p.colRewards.includes(i);
        const ok = found / TOTAL_ITEMS >= r.pct;
        const row = document.createElement('div');
        row.className = 'row';
        row.innerHTML = `<div class="grow"><div class="t1">${t('colRewardBody', Math.round(r.pct * 100))}</div>
          <div class="t2">${fmtGold(r.gold)} · ${t('colLuckBonus', Math.round(r.luck * 100))}</div></div>`;
        const b = document.createElement('button');
        b.className = 'btn ' + (done ? '' : ok ? 'green' : '');
        b.textContent = done ? t('claimed') : t('claim');
        b.disabled = done || !ok;
        b.addEventListener('click', () => { this.game.claimCollectionReward(i); s.refresh(); });
        row.appendChild(b);
        rew.appendChild(row);
      });
      s.body.appendChild(rew);

      for (const z of ZONES) {
        const items = ITEMS_BY_ZONE[z.id] || [];
        const zf = items.filter((i) => p.col[i.id]).length;
        const h = document.createElement('div');
        h.className = 'sec-head';
        h.textContent = `${t(z.nameKey)} — ${zf}/${items.length}`;
        s.body.appendChild(h);
        const grid = document.createElement('div');
        grid.className = 'col-grid';
        for (const it of items) {
          const rec = p.col[it.id];
          const cell = document.createElement('div');
          cell.className = 'col-cell' + (rec ? '' : ' miss');
          if (rec) {
            cell.style.boxShadow =
              `0 0 0 3px ${RARITY[it.rarity].hex}, 0 0 0 6px var(--edge), inset 0 2px 0 rgba(255,255,255,.12)`;
          }
          const img = document.createElement('img');
          img.width = 72; img.height = 72;
          img.alt = '';
          // Иконку рисуем, только когда ячейка доехала до экрана. Каталог — это
          // сотня находок, и каждая стоит отрисовки в буфер, синхронного чтения
          // пикселей и упаковки в PNG. Разом это подвешивало телефон почти на
          // секунду при открытии, хотя на экране помещается полтора десятка.
          this._lazyThumb(img, it.id);
          const nm = document.createElement('div');
          nm.className = 'nm';
          nm.textContent = rec ? t(it.nameKey) : '???';
          const rr = document.createElement('div');
          rr.className = 'rr';
          rr.style.color = RARITY[it.rarity].hex;
          rr.textContent = fmtChance(itemChance(it.id));
          cell.append(img, nm, rr);
          if (rec) {
            cell.title = t('colTimes', rec.n);
            const b = document.createElement('div');
            b.className = 'rr';
            b.style.opacity = '.75';
            b.textContent = `${t(CONDITION_BY_ID[rec.bc || 'ok'].key)} · ${fmtWeight(rec.bw || it.wmin)}`;
            cell.appendChild(b);
          }
          grid.appendChild(cell);
        }
        s.body.appendChild(grid);
      }
    };
  }

  // ── ЗАДАНИЯ ───────────────────────────────────────────────────────────────
  _buildTasks() {
    const s = this._panel('tasks', 'tasksTitle');
    s.refresh = () => {
      const p = this.game.profile;
      // Набор ежедневок раскладывается один раз при запуске. Сессия, начатая
      // вечером и не закрытая до полуночи, показывала вчерашние задания с уже
      // засчитанными наградами и счётчиком «до сброса», ушедшим по кругу.
      this.game.rollDailies();
      s.body.innerHTML = '';
      const h1 = document.createElement('div');
      h1.className = 'sec-head';
      h1.textContent = t('tasksDaily');
      s.body.appendChild(h1);
      const left = this.game.dailyResetIn();
      const sub = document.createElement('div');
      sub.className = 't2';
      sub.style.cssText = 'opacity:.8;margin-bottom:8px;font-size:12px';
      sub.textContent = t('tasksResetIn', fmtTime(left));
      s.body.appendChild(sub);

      p.quests.ids.forEach((qid, i) => {
        const q = DAILY_POOL.find((x) => x.id === qid);
        if (!q) return;
        // цель по золоту растёт вместе с экономикой — показываем актуальную
        const goal = this.game.questGoal(q);
        const money = q.type === 'sell';
        const prog = Math.min(goal, p.quests.prog[i] || 0);
        const done = p.quests.done[i];
        const shown = money ? `${fmtGold(prog)} / ${fmtGold(goal)}` : `${prog} / ${goal}`;
        const row = document.createElement('div');
        row.className = 'row';
        row.innerHTML = `<div class="grow">
          <div class="t1">${money ? t(q.id + 'V', fmtGold(goal)) : t(q.id)}</div>
          <div class="t2">${shown} · ${fmtGold(this.game.questReward(q))}</div>
          <div class="progress-line" style="margin:5px 0 0"><i style="width:${(prog / goal * 100).toFixed(0)}%"></i></div>
        </div>`;
        const b = document.createElement('button');
        b.className = 'btn ' + (done ? '' : prog >= goal ? 'green' : '');
        b.textContent = done ? t('claimed') : t('claim');
        b.disabled = !!done || prog < goal;
        b.addEventListener('click', () => { this.game.claimDaily(i); s.refresh(); });
        row.appendChild(b);
        s.body.appendChild(row);
      });

      const h2 = document.createElement('div');
      h2.className = 'sec-head';
      h2.textContent = t('tasksAch');
      s.body.appendChild(h2);
      for (const a of ACHIEVEMENTS) {
        const cur = this.game.statValue(a.stat);
        const done = p.ach.includes(a.id);
        const row = document.createElement('div');
        row.className = 'row';
        // «Миллиардер» показывал прогресс как 0 / 1000000000 — строка из одних
        // нулей, которую невозможно прочитать. Денежные вехи сокращаем так же,
        // как золото везде в интерфейсе; счётчики находок остаются числами.
        const num = a.stat === 'earned' ? (v) => fmtGold(v) : (v) => String(v);
        row.innerHTML = `<div class="grow">
          <div class="t1">${t(a.id)}</div>
          <div class="t2">${num(Math.min(cur, a.goal))} / ${num(a.goal)} · ${fmtGold(a.reward)}</div>
          <div class="progress-line" style="margin:5px 0 0"><i style="width:${Math.min(100, cur / a.goal * 100).toFixed(0)}%"></i></div>
        </div>`;
        const b = document.createElement('button');
        b.className = 'btn ' + (done ? '' : cur >= a.goal ? 'green' : '');
        b.textContent = done ? t('claimed') : t('claim');
        b.disabled = done || cur < a.goal;
        b.addEventListener('click', () => { this.game.claimAchievement(a.id); s.refresh(); });
        row.appendChild(b);
        s.body.appendChild(row);
      }
    };
  }

  // ── НАСТРОЙКИ ─────────────────────────────────────────────────────────────
  _buildSettings() {
    const s = this._panel('settings', 'setTitle', { narrow: true });
    s.refresh = () => {
      const p = this.game.profile;
      s.body.innerHTML = '';
      const toggle = (labelKey, val, on) => {
        const r = document.createElement('div');
        r.className = 'row';
        r.innerHTML = `<div class="grow"><div class="t1">${t(labelKey)}</div></div>`;
        const b = document.createElement('button');
        b.className = 'btn ' + (val ? 'green' : 'red');
        b.textContent = val ? t('setOn') : t('setOff');
        b.addEventListener('click', () => { on(!val); s.refresh(); });
        r.appendChild(b);
        s.body.appendChild(r);
      };
      toggle('setSfx', !!p.settings.sfx, (v) => { p.settings.sfx = v ? 1 : 0; this.game.audio.setSfx(v); this.game.save.touch(); });
      toggle('setMusic', !!p.settings.music, (v) => { p.settings.music = v ? 1 : 0; this.game.audio.setMusic(v); this.game.save.touch(); });

      const q = document.createElement('div');
      q.className = 'row';
      q.innerHTML = `<div class="grow"><div class="t1">${t('setQuality')}</div></div>`;
      ['setQLow', 'setQMed', 'setQHigh'].forEach((k, i) => {
        const b = document.createElement('button');
        // Подсвечиваем ступень, на которой игра идёт СЕЙЧАС, а не записанную в
        // настройках: пока выбор не сделан, ею распоряжается автоподбор, и
        // отметка на «низком» при высоком качестве просто врала бы.
        b.className = 'btn' + (this.game.renderer.quality === i ? ' gold' : '');
        b.textContent = t(k);
        b.style.padding = '9px 12px';
        b.addEventListener('click', () => {
          p.settings.quality = i;
          p.settings.qualitySet = 1;
          this.game.renderer.autoTuned = true;
          this.game.renderer.setQuality(i);
          this.game.bots.setShadows(i > 0);
          this.game.save.touch();
          s.refresh();
        });
        q.appendChild(b);
      });
      s.body.appendChild(q);

      const sens = document.createElement('div');
      sens.className = 'row';
      sens.innerHTML = `<div class="grow"><div class="t1">${t('setSens')}</div></div>`;
      const inp = document.createElement('input');
      inp.type = 'range'; inp.min = '0.4'; inp.max = '2'; inp.step = '0.1';
      inp.value = String(p.settings.sens ?? 1);
      inp.style.width = '140px';
      inp.addEventListener('input', () => {
        p.settings.sens = parseFloat(inp.value);
        this.game.input.sens = p.settings.sens;
        this.game.save.touch();
      });
      sens.appendChild(inp);
      s.body.appendChild(sens);

      const hh = document.createElement('div');
      hh.className = 'sec-head';
      hh.textContent = t('howToTitle');
      s.body.appendChild(hh);
      const how = document.createElement('div');
      how.className = 'how-list';
      how.innerHTML = ['howTo1', 'howTo2', 'howTo3', 'howTo4']
        .map((k) => `<div>${t(k)}</div>`).join('');
      s.body.appendChild(how);
    };
  }

  // ── РЕЙТИНГ ───────────────────────────────────────────────────────────────
  _buildBoard() {
    const s = this._panel('board', 'boardTitle', { narrow: true });

    /**
     * Таблица пляжа: те самые соседи, что ходят с детекторами за окном.
     * Она есть всегда — в отличие от рейтинга Яндекса, который пуст без
     * авторизации и не показывает, обошёл ли вас Мурзик, пока вы спали.
     */
    const beach = () => {
      const box = document.createElement('div');
      const h = document.createElement('div');
      h.className = 'sec-head';
      h.textContent = t('boardBeach');
      box.appendChild(h);
      const { rows } = beachBoard(this.game.profile, t('boardYou'));
      rows.forEach((r, i) => {
        const row = document.createElement('div');
        row.className = 'row';
        if (r.me) row.style.borderColor = '#ffd84a';
        row.innerHTML = `<div style="width:34px;font-weight:900;font-size:17px;color:${i < 3 ? '#ffd84a' : '#fff'}">${i + 1}</div>
          <div class="grow"><div class="t1">${escapeHtml(r.nick)}</div>
            <div class="t2">${t('boardLevel', r.level)}</div></div>
          <div class="t1" style="color:var(--gold)">${fmtGold(r.gold)}</div>`;
        box.appendChild(row);
      });
      return box;
    };

    s.refresh = async () => {
      // токен поколения: повторный вход (кнопка «Войти», перерисовка) иначе
      // очищал тело, а первый незавершённый вызов дописывал в него свои строки
      const gen = (this._boardGen = (this._boardGen || 0) + 1);
      s.body.innerHTML = '';
      s.body.appendChild(beach());
      const gh = document.createElement('div');
      gh.className = 'sec-head';
      gh.textContent = t('boardGlobal');
      s.body.appendChild(gh);
      const wait = document.createElement('div');
      wait.className = 'row';
      wait.innerHTML = `<div class="grow"><div class="t2">${t('loading')}</div></div>`;
      s.body.appendChild(wait);

      const res = await this.game.loadBoard();
      if (this.current !== s || gen !== this._boardGen) return;
      wait.remove();
      if (!res || !res.entries || !res.entries.length) {
        const empty = document.createElement('div');
        empty.className = 'row';
        empty.innerHTML = `<div class="grow"><div class="t2">${t('boardEmpty')}</div></div>`;
        s.body.appendChild(empty);
        if (!this.game.sdk.isAuthorized()) {
          const b = document.createElement('button');
          b.className = 'btn gold wide';
          b.textContent = t('boardSignIn');
          b.addEventListener('click', async () => { await this.game.sdk.openAuth(); s.refresh(); });
          s.body.appendChild(b);
        }
        return;
      }
      for (const e of res.entries) {
        const r = document.createElement('div');
        r.className = 'row';
        const me = e.player && res.userRank && e.rank === res.userRank;
        r.innerHTML = `<div style="width:34px;font-weight:900;font-size:17px;color:${e.rank <= 3 ? '#ffd84a' : '#fff'}">${e.rank}</div>
          <div class="grow"><div class="t1">${escapeHtml(e.player?.publicName || t('boardYou'))}</div></div>
          <div class="t1" style="color:var(--gold)">${fmtGold(e.score)}</div>`;
        if (me) r.style.borderColor = '#ffd84a';
        s.body.appendChild(r);
      }
    };
  }

  // ── ОСОБОЕ (покупки + видео) ──────────────────────────────────────────────
  _buildExtras() {
    const s = this._panel('extras', 'iapTitle');
    s.refresh = () => {
      const p = this.game.profile;
      s.body.innerHTML = '';

      const rvHead = document.createElement('div');
      rvHead.className = 'sec-head';
      rvHead.textContent = t('iapBoosts');
      s.body.appendChild(rvHead);
      const boosts = [
        { key: 'rvLuck', sub: 'rvLuckSub', fn: () => this.game.rewardLuck() },
        { key: 'rvTourists', sub: 'rvTouristsSub', fn: () => this.game.rewardTourists() },
        { key: 'rvGold', arg: fmtGold(this.game.videoGold()), left: this.game.goldRvReadyIn(), fn: () => this.game.rewardGold() },
      ];
      // Три кнопки за видео живут в своей полосе: на телефоне боком, стопкой во
      // всю ширину, они занимали почти всё тело панели, и до самих покупок
      // приходилось прокручивать. Полоса умеет разложить их в ряд (см. CSS).
      const rvRow = document.createElement('div');
      rvRow.className = 'video-row';
      for (const b of boosts) {
        const btn = document.createElement('button');
        btn.className = 'btn blue wide';
        // золото за видео на кулдауне — кнопка честно показывает, когда снова
        if (b.left > 0) {
          btn.disabled = true;
          btn.innerHTML = `${icon('video', 22)}<span>${t(b.key, b.arg)}<span class="sub">${t('rvIn', fmtTime(b.left))}</span></span>`;
        } else {
          const sub = b.sub ? `<span class="sub">${t(b.sub)}</span>` : '';
          btn.innerHTML = `${icon('video', 22)}<span>${t(b.key, b.arg)}${sub}</span>`;
          btn.addEventListener('click', async () => { await b.fn(); s.refresh(); });
        }
        rvRow.appendChild(btn);
      }
      s.body.appendChild(rvRow);

      const h = document.createElement('div');
      h.className = 'sec-head';
      h.textContent = t('iapStore');
      s.body.appendChild(h);

      const grid = document.createElement('div');
      grid.className = 'shop-grid';
      this.game.ensureCatalog();
      for (const item of IAP_LIST) {
        const owned = item.consumable ? false : !!p.iap[item.flag];
        const priceHtml = this.game.iapPriceHtml(item.id);
        const c = document.createElement('div');
        // без цены карточка не продаёт: клик уходил в платёж «вслепую» и
        // падал в «Покупка не удалась» — ждём каталог (ensureCatalog выше)
        c.className = 'card' + (owned ? ' owned' : '') + (!owned && !priceHtml ? ' locked' : '');
        // на карточке — фиксированная сумма пакета, ровно та, что придёт на счёт
        const desc = item.consumable
          ? fmtGold(this.game.iapGold(item)) : t(item.id + 'D');
        c.innerHTML = `<div class="thumb">${item.icon}</div>
          <div class="nm">${t(item.id)}</div>
          <div class="stat">${desc}</div>
          <div class="price">${owned ? t('iapOwned') : (priceHtml || '…')}</div>`;
        if (!owned && priceHtml) c.addEventListener('click', () => {
          this.game.buyIap(item.id).then(() => s.refresh()).catch(() => {});
        });
        grid.appendChild(c);
      }
      s.body.appendChild(grid);
    };
  }

  // ── УЧАСТОК ───────────────────────────────────────────────────────────────
  _buildPlot() {
    const s = this._panel('plot', 'plotTitle');
    s.refresh = () => {
      const p = this.game.profile;
      s.body.innerHTML = '';
      const st = document.createElement('div');
      st.className = 'stat-strip';
      st.innerHTML = `
        <div class="stat-tile"><div class="k">${t('plotAttraction')}</div>
          <div class="v">${fmtGold(this.game.attraction())}</div></div>
        <div class="stat-tile aqua"><div class="k">${t('plotIncome')}</div>
          <div class="v">${t('plotPerMin', fmtGold(this.game.incomePerMin()))}</div></div>`;
      s.body.appendChild(st);

      const lvl = p.podium;
      const cur = PODIUMS[lvl].count;
      const nxt = PODIUMS[lvl + 1];
      const r = document.createElement('div');
      r.className = 'row';
      r.innerHTML = `<div class="grow"><div class="t1">${t('plotStands')}: ${cur}</div>
        <div class="t2">${nxt ? t('plotStandsUp') + ' — ' + fmtGold(nxt.cost) : ''}</div></div>`;
      if (nxt) {
        const b = document.createElement('button');
        b.className = 'btn green';
        b.textContent = t('buy');
        b.disabled = p.gold < nxt.cost;
        b.addEventListener('click', () => { this.game.buyPodium(); s.refresh(); });
        r.appendChild(b);
      }
      s.body.appendChild(r);

      const h = document.createElement('div');
      h.className = 'sec-head';
      h.textContent = t('plotDecor');
      s.body.appendChild(h);
      for (const d of DECOR) {
        const owned = p.decor.includes(d.id);
        const row = document.createElement('div');
        row.className = 'row';
        const bonus = [];
        if (d.tip) bonus.push(`${t('statTips')} +${Math.round(d.tip * 100)}%`);
        if (d.rate) bonus.push(`${t('statRate')} +${Math.round(d.rate * 100)}%`);
        if (d.valueBonus) bonus.push(`${t('statValue')} +${Math.round(d.valueBonus * 100)}%`);
        row.innerHTML = `<div class="grow"><div class="t1">${t(d.id)}</div>
          <div class="t2">${bonus.join(' · ')}</div></div>`;
        const b = document.createElement('button');
        b.className = 'btn ' + (owned ? '' : 'green');
        b.textContent = owned ? t('bought') : fmtGold(d.cost);
        b.disabled = owned || p.gold < d.cost;
        b.addEventListener('click', () => { this.game.buyDecor(d.id); s.refresh(); });
        row.appendChild(b);
        s.body.appendChild(row);
      }
    };
  }

  // ── ПУТЕШЕСТВИЯ ───────────────────────────────────────────────────────────
  _buildTravel() {
    const s = this._panel('travel', 'travelTitle');
    s.refresh = () => {
      const p = this.game.profile;
      s.body.innerHTML = '';
      for (const z of ZONES) {
        const unlocked = p.zones.includes(z.id);
        const here = p.zone === z.id;
        const row = document.createElement('div');
        row.className = 'row';
        row.style.borderColor = here ? '#ffd84a' : '#12212e';
        row.innerHTML = `<div class="grow">
          <div class="t1">${t(z.nameKey)}</div>
          <div class="t2">${t(z.descKey)}</div>
          <div class="t2" style="color:var(--gold)">×${z.valueMul} ${t('statValue').toLowerCase()}</div></div>`;
        const b = document.createElement('button');
        if (here) { b.className = 'btn'; b.textContent = t('zoneCurrent'); b.disabled = true; }
        else if (unlocked) {
          b.className = 'btn green';
          b.innerHTML = icon('boat', 20) + t('zoneGo');
          b.addEventListener('click', () => { this.game.travelTo(z.id).catch(() => {}); });
        } else {
          b.className = 'btn gold';
          b.textContent = t('zoneUnlock', fmtGold(z.cost));
          b.disabled = p.gold < z.cost;
          b.addEventListener('click', () => { this.game.unlockZone(z.id); s.refresh(); });
        }
        row.appendChild(b);
        s.body.appendChild(row);
      }
    };
  }

  // ── ОФФЛАЙН-ДОХОД ─────────────────────────────────────────────────────────
  _buildOffline() {
    const s = this._panel('offline', 'offlineTitle', { narrow: true });
    s.panel.classList.add('offline-panel', 'reward');
    s.refresh = (data) => {
      const d = data || this._offlineData || {};
      this._offlineData = d;
      // разблокировать выдачу может только НОВАЯ порция данных: перерисовка
      // без данных (refreshOpen) не должна взводить кнопки заново
      if (data) s.taken = false;
      const amount = d.amount || 0;
      s.body.innerHTML = `
        <div class="offline">
          <div class="off-scene">
            ${NIGHT_SVG}
            <div class="off-coins">${'<i>¢</i>'.repeat(7)}</div>
            <div class="off-away">${t('offlineAway', fmtDuration(d.seconds || 0))}</div>
          </div>
          <div class="off-body">
            <div class="off-sum">
              <span class="off-coin">¢</span>
              <span class="off-val">${fmtFull(0)}</span>
            </div>
            <div class="off-cap">${t('offlineEarned')}</div>
            <div class="stat-strip">
              ${d.visitors ? `<div class="stat-tile"><div class="k">${t('offlineVisitors')}</div>
                <div class="v">${d.visitors}</div></div>` : ''}
              <div class="stat-tile aqua"><div class="k">${t('plotIncome')}</div>
                <div class="v">${t('plotPerMin', fmtGold(this.game.incomePerMin()))}</div></div>
            </div>
            ${this._rivalsBlock(d)}
            <div class="off-note">${d.capped ? t('offlineCap', d.capHours || 8) : t('offlineHint')}</div>
          </div>
        </div>`;
      this._countUp(s.body.querySelector('.off-val'), amount);

      let foot = s.panel.querySelector('.panel-foot');
      if (!foot) { foot = document.createElement('div'); foot.className = 'panel-foot'; s.panel.appendChild(foot); }
      foot.innerHTML = '';
      // удваивать нечего, если витрина пустовала: панель тогда просто новость
      // о соседях, и кнопка с рекламой в ней выглядела бы обманом
      /**
       * ЗАБРАТЬ МОЖНО РОВНО ОДИН РАЗ.
       *
       * Кнопки не блокировались на время ролика, а `collectOffline` стояла
       * ВНЕ проверки `ok`. Двойной тап по «Удвоить» до появления оверлея:
       * второй клик получал false по флагу busy, но всё равно начислял и
       * закрывал панель, а потом досчитывался первый — и начислял ещё дважды.
       * Три суммы за один просмотр; на восьмом острове это миллиарды.
       */
      const lock = () => {
        if (s.taken) return false;
        s.taken = true;
        foot.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        return true;
      };
      this._offlineClaim = () => { if (lock()) this.game.collectOffline(amount); };

      if (amount > 0) {
        const dbl = document.createElement('button');
        dbl.className = 'btn blue';
        dbl.innerHTML = `${icon('video', 20)}<span>${t('offlineDouble')}</span>`;
        dbl.addEventListener('click', async () => {
          if (!lock()) return;
          const ok = await this.game.mon.showReward();
          if (ok) this.game.addGold(amount, true);
          this.game.collectOffline(amount);
          this._offlineClaim = null;
          this.close();
        });
        foot.appendChild(dbl);
      }
      const take = document.createElement('button');
      take.className = 'btn green';
      take.innerHTML = amount > 0
        ? `${icon('coin', 20)}<span>${t('offlineTake')}</span>`
        : `<span>${t('ok')}</span>`;
      take.addEventListener('click', () => {
        if (!lock()) return;
        this.game.collectOffline(amount);
        this._offlineClaim = null;
        this.close();
      });
      foot.appendChild(take);
    };
  }

  /**
   * Соседи в панели возвращения. Ради этого блока всё и затевалось: пока
   * игрока не было, пляж не стоял на паузе — кто-то накопал, кто-то поднялся в
   * уровне, кто-то обошёл в таблице. Это и есть повод зайти завтра.
   */
  _rivalsBlock(d) {
    const list = d.rivals || [];
    if (!list.length) return '';
    const rows = list.map((r) => `
      <div class="off-rival">
        <span class="lv">${r.level}</span>
        <span class="nk">${escapeHtml(r.nick)}</span>
        <span class="gn">+${fmtGold(r.gain)}</span>
      </div>`).join('');
    const passed = (d.passedBy && d.passedBy.length)
      ? `<div class="off-passed">${t('offlinePassed', escapeHtml(d.passedBy[0]))}</div>`
      : `<div class="off-rank">${t('offlineRank', d.rank || 1)}</div>`;
    return `<div class="off-rivals">
      <div class="off-cap">${t('offlineRivals')}</div>${rows}${passed}</div>`;
  }

  /** Сумма «набегает» — цифра сама притягивает взгляд к награде */
  _countUp(el, target) {
    if (!el) return;
    clearInterval(this._countTimer);
    if (target <= 0) { el.textContent = fmtFull(0); return; }
    const t0 = performance.now();
    const dur = 900;
    this._countTimer = setInterval(() => {
      const k = Math.min(1, (performance.now() - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      el.textContent = fmtFull(Math.round(target * e));
      if (k >= 1) clearInterval(this._countTimer);
    }, 33);
  }

  // ── УДВОЕНИЕ ВЫРУЧКИ ──────────────────────────────────────────────────────
  _buildDouble() {
    const s = this._panel('double', 'sell', { narrow: true });
    s.panel.classList.add('reward');
    s.refresh = (data) => {
      const amount = (data && data.amount) || this._dblAmount || 0;
      this._dblAmount = amount;
      s.body.innerHTML = `<div style="text-align:center;padding:8px 0">
        <div style="font-size:16px;font-weight:800;opacity:.9">${t('soldTitle')}</div>
        <div style="font-size:36px;font-weight:900;color:var(--gold)">${fmtFull(amount)}</div></div>`;
      let foot = s.panel.querySelector('.panel-foot');
      if (!foot) { foot = document.createElement('div'); foot.className = 'panel-foot'; s.panel.appendChild(foot); }
      foot.innerHTML = '';
      const dbl = document.createElement('button');
      dbl.className = 'btn blue';
      dbl.innerHTML = `${icon('video', 20)}<span>${t('rvDouble')}</span>`;
      const no = document.createElement('button');
      no.className = 'btn';
      no.textContent = t('ok');
      no.addEventListener('click', () => this.close());
      dbl.addEventListener('click', async () => {
        // на время ролика кнопки гаснут: второй тап закрывал панель дважды
        dbl.disabled = true; no.disabled = true;
        await this.game.rewardDoubleSale();
        this.close();
      });
      foot.append(dbl, no);
    };
  }

  // ── ВЫБОР ПРЕДМЕТА ДЛЯ ВИТРИНЫ ────────────────────────────────────────────
  _buildPicker() {
    const s = this._panel('picker', 'place', { narrow: true });
    s.refresh = (data) => {
      const slot = (data && data.slot) ?? this._pickSlot;
      this._pickSlot = slot;
      const p = this.game.profile;
      s.body.innerHTML = '';
      const clean = p.inv.map((e, i) => ({ e, i })).filter((x) => !x.e.dirty);
      if (!clean.length) {
        s.body.innerHTML = `<div class="row"><div class="grow"><div class="t2">${t('cleanFirst')}</div></div></div>`;
        return;
      }
      for (const { e, i } of clean) {
        const it = ITEM_BY_ID[e.id];
        const row = document.createElement('div');
        row.className = 'row';
        row.innerHTML = `<img alt="" width="48" height="48" style="border-radius:9px" src="${this.game.thumbs.get(e.id)}">
          <div class="grow"><div class="t1" style="color:${RARITY[it.rarity].hex}">${t(it.nameKey)}</div>
          <div class="t2">${fmtWeight(e.w)} · ${fmtGold(itemValue(e, this.game.bonuses()))}</div></div>`;
        const b = document.createElement('button');
        b.className = 'btn green';
        b.textContent = t('place');
        b.addEventListener('click', () => { this.game.placeOnPodium(slot, i); this.close(); });
        row.appendChild(b);
        s.body.appendChild(row);
      }
    };
  }
}

/**
 * Ночной участок для модалки «Пока вас не было»: море под луной, гирлянда над
 * подиумами и пара засидевшихся гостей. Одна картинка объясняет, откуда взялись
 * деньги, лучше любой строки текста.
 *
 * Небо, луна и звёзды — на CSS, полосой во всю ширину идёт только берег: у
 * баннера очень разные пропорции на телефоне и на десктопе, и любое обрезание
 * SVG по краям либо съедало луну, либо оставляло пустые бока.
 */
const NIGHT_SVG = `<span class="off-moon"></span><span class="off-stars"></span><span class="off-stars b"></span>
<svg class="off-sky" viewBox="0 0 400 70" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
  <defs>
    <linearGradient id="ofSea" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2f7a9c"/><stop offset="100%" stop-color="#12405a"/></linearGradient>
    <linearGradient id="ofSand" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#7c7659"/><stop offset="100%" stop-color="#32332b"/></linearGradient>
  </defs>

  <rect width="400" height="30" fill="url(#ofSea)"/>
  <g fill="#cfeaff" opacity=".4">
    <rect x="286" y="5" width="56" height="2.4" rx="1.2"/>
    <rect x="298" y="10" width="34" height="2.2" rx="1.1"/>
    <rect x="280" y="15" width="70" height="2" rx="1"/>
  </g>

  <path d="M0 26q56-6 108-2t104 2 96-4 92-1v50H0z" fill="url(#ofSand)"/>
  <path d="M0 26q56-6 108-2t104 2 96-4 92-1" fill="none" stroke="#a39d7c" stroke-width="1.6" opacity=".45"/>
  <g fill="#ffd06a" opacity=".13">
    <ellipse cx="122" cy="50" rx="54" ry="12"/><ellipse cx="256" cy="49" rx="46" ry="11"/>
  </g>

  <g fill="#0e202e">
    <rect x="50" y="10" width="4" height="40" rx="2"/><rect x="334" y="4" width="4" height="46" rx="2"/>
  </g>
  <path d="M52 14q90 20 180 2t104-8" fill="none" stroke="#0e202e" stroke-width="2.2" opacity=".9"/>
  <g class="off-lamps" fill="#ffe17a">
    <circle cx="92" cy="21" r="2.8"/><circle cx="134" cy="24" r="2.8"/><circle cx="178" cy="23" r="2.8"/>
    <circle cx="222" cy="18" r="2.8"/><circle cx="266" cy="10" r="2.8"/><circle cx="304" cy="5" r="2.8"/>
  </g>

  <g fill="#ffe9a8" opacity=".34">
    <circle cx="101" cy="26" r="9"/><circle cx="153" cy="28" r="9"/><circle cx="205" cy="27" r="9"/>
  </g>
  <g fill="#122634">
    <rect x="86" y="36" width="30" height="16" rx="3"/><rect x="90" y="32" width="22" height="5" rx="2"/>
    <rect x="138" y="38" width="30" height="16" rx="3"/><rect x="142" y="34" width="22" height="5" rx="2"/>
    <rect x="190" y="37" width="30" height="16" rx="3"/><rect x="194" y="33" width="22" height="5" rx="2"/>
  </g>
  <g fill="#ffd84a">
    <circle cx="101" cy="26" r="4.4"/>
    <path d="M153 23l4.6 5-4.6 5-4.6-5z"/>
    <rect x="201" y="23" width="8" height="8" rx="2" transform="rotate(12 205 27)"/>
  </g>

  <g fill="#0d1f2c">
    <circle cx="252" cy="30" r="5.6"/><path d="M245 37h14a3 3 0 0 1 3 3v13h-20V40a3 3 0 0 1 3-3z"/>
    <circle cx="282" cy="34" r="5"/><path d="M276 41h12a3 3 0 0 1 3 3v10h-18V44a3 3 0 0 1 3-3z"/>
  </g>
  <g fill="#1a3346">
    <path d="M16 40l16-22 16 22z"/><rect x="30" y="30" width="3" height="22" rx="1.5"/>
  </g>
</svg>`;

// комок песка вместо пустого квадрата у неопознанной находки
const CLUMP_IMG = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <path d="M6 20q-3-6 2-10 3-6 10-4 7 0 8 6 4 4 0 9-4 5-10 4-8 1-10-5z" fill="#e0d3a2" stroke="#a3946a" stroke-width="1.6"/>
  <circle cx="12" cy="15" r="2.2" fill="#cdbf8c"/><circle cx="20" cy="19" r="2.8" fill="#cdbf8c"/>
  <circle cx="19" cy="11" r="1.6" fill="#f0e7c2"/></svg>`);

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
