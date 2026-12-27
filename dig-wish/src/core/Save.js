import { TOTAL_ITEMS, ITEM_BY_ID } from '../data/items.js';
import { CONDITION_BY_ID } from '../data/rarity.js';
import { DECOR } from '../data/plot.js';
import { DAILY_POOL, COLLECTION_REWARDS } from '../data/quests.js';

const DECOR_IDS = new Set(DECOR.map((d) => d.id));
const DAILY_IDS = new Set(DAILY_POOL.map((q) => q.id));

export const SAVE_VERSION = 2;

export function defaultProfile() {
  return {
    v: SAVE_VERSION,
    gold: 250,
    zone: 1,
    zones: [1],
    detector: 0,
    shovel: 0,
    spray: 0,
    bag: 0,
    podium: 0,
    decor: [],
    inv: [],            // [{id, cond, w, dirty}]
    disp: [],           // [{slot, id, cond, w}]
    col: {},            // id -> {n, bc, bw}
    tut: 0,             // шаг туториала, 99 = завершён
    // scale — множитель наград, зафиксированный при броске заданий
    quests: { day: 0, ids: [], prog: [0, 0, 0], done: [0, 0, 0], scale: 0 },
    ach: [],
    colRewards: [],
    stats: {
      dug: 0, cleaned: 0, earned: 0, tourists: 0,
      pristine: 0, secrets: 0, sold: 0, playTime: 0,
    },
    iap: { vip: 0, instantclean: 0, powershovel: 0, nolimitbag: 0 },
    // токены уже начисленных покупок — защита от повторной выдачи, если
    // consumePurchase не дошёл до платформы (см. Game.processPurchases)
    iapTokens: [],
    // quality: 0 здесь означало «низкое», а не «не выбрано» — и поскольку Game
    // считает ЛЮБОЕ заданное значение выбором игрока, каждый новый игрок
    // молча стартовал на минимальном качестве с отключённым автоподбором. На
    // телефоне с плотным экраном это и давало то самое мыло. Ступень теперь
    // авторитетна только вместе с qualitySet — флагом «игрок трогал настройку».
    settings: { sfx: 1, music: 1, quality: 1, qualitySet: 0, sens: 1 },
    seen: 0,            // timestamp последнего выхода (для оффлайн-дохода)
    // Соседи по пляжу. seed держит их внешность и стенды одинаковыми между
    // заходами, list — накопленный ими заработок: они копают и пока игра
    // закрыта, см. core/Neighbors.js. start — метка, что состав уже разложен.
    bots: { seed: 0, start: 0, list: [] },
  };
}

/** Слияние сохранения с дефолтом + миграции */
export function migrate(raw) {
  const def = defaultProfile();
  if (!raw || typeof raw !== 'object') return def;
  const p = deepMerge(def, raw);
  p.v = SAVE_VERSION;

  // санитизация
  p.gold = clampNum(p.gold, 0, 1e15, 250);
  p.zone = clampInt(p.zone, 1, 8, 1);
  if (!Array.isArray(p.zones) || !p.zones.length) p.zones = [1];
  // приведение к целому обязательно: ["3"] проходила фильтр, но includes(1)
  // с числом давал false — игрок запирался на острове без обратного билета
  p.zones = [...new Set(p.zones.map(Number).filter((z) => Number.isInteger(z) && z >= 1 && z <= 8))];
  if (!p.zones.includes(1)) p.zones.unshift(1);
  if (!p.zones.includes(p.zone)) p.zone = 1;
  p.detector = clampInt(p.detector, 0, 7, 0);
  p.shovel = clampInt(p.shovel, 0, 7, 0);
  p.spray = clampInt(p.spray, 0, 6, 0);
  p.bag = clampInt(p.bag, 0, 5, 0);
  p.podium = clampInt(p.podium, 0, 5, 0);
  if (!Array.isArray(p.inv)) p.inv = [];
  if (!Array.isArray(p.disp)) p.disp = [];
  if (!Array.isArray(p.decor)) p.decor = [];
  if (!Array.isArray(p.ach)) p.ach = [];
  if (!Array.isArray(p.colRewards)) p.colRewards = [];
  if (!p.col || typeof p.col !== 'object') p.col = {};
  // ДУБЛИ И ЧУЖИЕ ID РЕЖУТСЯ ЗДЕСЬ ЖЕ.
  // bonuses() суммирует декор по списку: три «полироли» в сейве давали +60% к
  // цене всех находок; collectionLuck() так же суммировал дубли наград, а
  // фейковые ключи в col накручивали и ачивки, и лидерборд.
  p.tut = clampInt(p.tut, 0, 99, 0);
  p.decor = [...new Set(p.decor.filter((id) => DECOR_IDS.has(id)))];
  p.ach = [...new Set(p.ach.filter((id) => typeof id === 'string'))];
  p.colRewards = [...new Set(p.colRewards.filter((i) => Number.isInteger(i) && COLLECTION_REWARDS[i]))];
  const col = {};
  for (const [k, c] of Object.entries(p.col)) {
    if (!ITEM_BY_ID[k] || !c || typeof c !== 'object') continue;
    col[k] = {
      n: clampInt(c.n, 1, 1e9, 1),
      bc: CONDITION_BY_ID[c.bc] ? c.bc : 'ok',
      bw: clampNum(c.bw, 0, 1e6, 0),
    };
  }
  p.col = col;
  for (const k of Object.keys(def.iap)) p.iap[k] = p.iap[k] ? 1 : 0;
  const st = p.settings;
  st.sfx = st.sfx ? 1 : 0;
  st.music = st.music ? 1 : 0;
  st.quality = clampInt(st.quality, 0, 2, 1);
  st.qualitySet = st.qualitySet ? 1 : 0;
  st.sens = clampNum(st.sens, 0.4, 2, 1);
  const q = p.quests;
  q.day = clampInt(q.day, 0, 40000, 0);
  q.ids = (Array.isArray(q.ids) ? q.ids : []).filter((id) => DAILY_IDS.has(id)).slice(0, 3);
  q.prog = [0, 1, 2].map((i) => clampNum(Array.isArray(q.prog) ? q.prog[i] : 0, 0, 1e15, 0));
  q.done = [0, 1, 2].map((i) => (Array.isArray(q.done) && q.done[i] ? 1 : 0));
  q.scale = clampNum(q.scale, 0, 1e6, 0);
  if (!p.bots || typeof p.bots !== 'object') p.bots = { seed: 0, start: 0, list: [] };
  p.bots.seed = clampInt(p.bots.seed, 0, 2147483647, 0);
  if (!Array.isArray(p.bots.list)) p.bots.list = [];
  p.bots.list = p.bots.list.slice(0, 8).map((e) => (e && typeof e === 'object' ? {
    nick: typeof e.nick === 'string' ? e.nick.slice(0, 24) : '',
    g: clampNum(e.g, 0, 1e15, 0),
    n: clampInt(e.n, 0, 6, 0),
  } : {}));
  /**
   * НАХОДКИ ПРОВЕРЯЮТСЯ ПОШТУЧНО.
   *
   * Плоское слияние с дефолтом спасает от кривого ВЕРХНЕГО уровня, но не от
   * мусора внутри валидного JSON. Запись `{id:'goldring'}` без поля `w` (легко
   * получить правкой localStorage или из будущей смены формата) даёт в
   * itemValue: (undefined − wmin)/span = NaN → Math.max(1, Math.round(NaN)) =
   * NaN → gold = NaN. Дальше spendGold сравнивает `NaN < цена` — это false,
   * то есть ВСЁ снаряжение и все острова покупаются бесплатно, а лидерборд
   * получает NaN. Проще отбросить битую запись, чем чинить последствия.
   */
  const fixEntry = (e) => {
    if (!e || typeof e !== 'object') return null;
    const it = ITEM_BY_ID[e.id];
    if (!it) return null;
    const w = clampNum(e.w, it.wmin, it.wmax, it.wmin);
    return {
      id: e.id,
      cond: CONDITION_BY_ID[e.cond] ? e.cond : 'ok',
      w: Math.round(w * 100) / 100,
      dirty: e.dirty ? 1 : 0,
      seed: clampInt(e.seed, 0, 1e6, 1),
      ...(e.tier ? { tier: e.tier } : {}),
      ...(e.slot !== undefined ? { slot: clampInt(e.slot, 0, 23, 0) } : {}),
    };
  };
  p.inv = p.inv.slice(0, 64).map(fixEntry).filter(Boolean);
  p.disp = p.disp.slice(0, 24).map(fixEntry).filter((e) => e && e.slot !== undefined);
  // seen участвует в вычитании дат: строка или объект давали NaN, а он проходил
  // мимо всех проверок `elapsed < 120` и разносил NaN по заработку соседей
  p.seen = clampNum(p.seen, 0, Date.now() + 864e5, 0);
  if (!Array.isArray(p.iapTokens)) p.iapTokens = [];
  p.iapTokens = p.iapTokens.filter((x) => typeof x === 'string').slice(-200);

  const s = p.stats;
  for (const k of Object.keys(def.stats)) s[k] = clampNum(s[k], 0, 1e15, 0);
  s.collected = Object.keys(p.col).length;
  s.zones = p.zones.length;
  if (s.collected > TOTAL_ITEMS) s.collected = TOTAL_ITEMS;

  return p;
}

function deepMerge(def, src) {
  if (Array.isArray(def)) return Array.isArray(src) ? src.slice() : def.slice();
  if (def && typeof def === 'object') {
    const out = {};
    for (const k of Object.keys(def)) {
      out[k] = k in (src || {}) ? deepMerge(def[k], src[k]) : def[k];
    }
    // сохраняем неизвестные ключи верхнего уровня (на будущее)
    if (src && typeof src === 'object') {
      for (const k of Object.keys(src)) if (!(k in out)) out[k] = src[k];
    }
    return out;
  }
  return src === undefined || src === null ? def : src;
}

function clampNum(v, lo, hi, d) {
  v = Number(v);
  if (!isFinite(v)) return d;
  return Math.min(hi, Math.max(lo, v));
}
function clampInt(v, lo, hi, d) { return Math.round(clampNum(v, lo, hi, d)); }

/** Хранилище с дебаунсом */
export class SaveManager {
  constructor(sdk) {
    this.sdk = sdk;
    this.profile = defaultProfile();
    this.dirty = false;
    this.timer = 0;
    this.saving = false;
  }

  async load() {
    const raw = await this.sdk.loadProgress();
    // Мутируем СУЩЕСТВУЮЩИЙ объект, а не заменяем: Game захватывает ссылку на
    // profile, и опоздавший (после withTimeout в main.js) результат загрузки
    // иначе раздваивал состояние — играли по одному объекту, сохраняли другой.
    const fresh = migrate(raw);
    for (const k of Object.keys(this.profile)) delete this.profile[k];
    Object.assign(this.profile, fresh);
    return this.profile;
  }

  touch() { this.dirty = true; }

  update(dt) {
    if (!this.dirty) return;
    this.timer += dt;
    if (this.timer >= 3) this.flush();
  }

  /**
   * ЗАПИСЬ, КОТОРУЮ НЕЛЬЗЯ ПОТЕРЯТЬ.
   *
   * Было две дыры сразу. Первая: `if (!this.dirty || this.saving) return` —
   * то есть pagehide во время идущего сохранения не писал НИЧЕГО, и последние
   * до трёх секунд игры (проданный рюкзак, покупка) не доезжали никуда.
   * Вторая: `dirty = false` ставился ДО записи, а ошибка глушилась — упавшее
   * сохранение не повторялось никогда.
   *
   * Теперь: параллельная запись не теряется, а становится в очередь (`pending`),
   * флаг «есть несохранённое» снимается только при успехе, а промис резолвится
   * фактическим завершением — его ждут покупки перед погашением товара.
   */
  flush() {
    if (!this.dirty) return this._inflight || Promise.resolve();
    if (this.saving) {
      this.pending = true;
      // pagehide во время идущего setData: отложенный flush уже не успеет,
      // поэтому локальный снимок пишем сейчас — синхронно
      this.sdk.saveLocal?.(this.profile);
      return this._inflight || Promise.resolve();
    }
    this.timer = 0;
    this.saving = true;
    // часы площадки, а не клиента — от них считается оффлайн-доход
    this.profile.seen = this.sdk.now ? this.sdk.now() : Date.now();
    const data = this.profile;
    this._inflight = Promise.resolve(this.sdk.saveProgress(data))
      .then(() => { this.dirty = false; })
      .catch((e) => { console.warn('save failed', e); })
      .then(() => {
        this.saving = false;
        this._inflight = null;
        if (this.pending) { this.pending = false; return this.flush(); }
        return undefined;
      });
    return this._inflight;
  }

  /** Дождаться реальной записи — нужно перед погашением покупки. */
  flushNow() {
    this.dirty = true;
    return Promise.resolve(this.flush());
  }
}
