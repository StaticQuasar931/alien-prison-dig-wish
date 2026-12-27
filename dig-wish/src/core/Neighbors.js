import { makeNicks } from '../data/nicknames.js';
import { REWARD_SCALE } from '../data/quests.js';
import { mulberry32 } from './Loot.js';
import { getLang } from '../i18n/ru.js';

/**
 * СОСЕДИ ПО ПЛЯЖУ КАК СОПЕРНИКИ
 *
 * Bots.js отвечает за то, как сосед выглядит и ходит. Здесь — за то, кто он
 * такой: постоянный ник, накопленный заработок и уровень. Состояние лежит в
 * профиле, поэтому соседи не обнуляются между заходами.
 *
 * Главное: соседи копают КРУГЛЫЕ СУТКИ. Пока игра открыта — понемногу каждую
 * секунду, пока закрыта — досчитываем при возвращении. Без этого «пока вас не
 * было» показывало только мешок чаевых, а пляж встречал ровно теми же людьми
 * с теми же уровнями: время шло только у игрока.
 *
 * Темп соседей привязан к темпу игрока (REWARD_SCALE по самому дальнему
 * открытому острову), а не задан абсолютом. Иначе через два острова разрыв
 * становится тысячекратным и таблица навсегда теряет смысл. Внутри — свои
 * коэффициенты: самый резвый сосед идёт чуть быстрее, чем игрок, копающий без
 * перерыва, самый медленный — втрое медленнее. То есть активная игра всегда
 * выводит вперёд, а неделя без игры честно отбрасывает назад.
 */

export const NEIGHBOR_COUNT = 6;

// Средний доход игрока на первом острове, золота в час: находка ~65 при
// ~120 находках в час. Всё остальное — множители от этого числа.
const BASE_RATE = 7800;

// Во сколько раз сосед зарабатывает быстрее игрока, который не выпускает
// лопату из рук. Раздаются по зерну профиля, поэтому «сильный сосед» у каждого
// игрока свой, но всегда один и тот же.
const PACE = [1.10, 0.88, 0.70, 0.55, 0.42, 0.30];

// Соседи — такие же люди, а не круглосуточные комбайны: за сутки они успевают
// примерно 2.4 часа копания. Без этой доли сосед за одну ночь зарабатывал
// больше, чем игрок за неделю, и таблица переставала быть достижимой: сильный
// уходил бы в отрыв независимо от того, как играет человек.
//
// Что получается: лидер прибавляет за сутки около 3.7 «часов игрока»,
// последний — 1. Собранные утром чаевые за ночь закрывают примерно половину
// разрыва с лидером, вторую половину — полчаса-час игры. Пропущенный день
// откатывает назад, но не безнадёжно: догнать можно за пару вечеров.
const DUTY = 0.14;

// Дольше этого одно отсутствие не досчитываем: вернувшись через месяц, игрок
// должен увидеть, что соседи ушли вперёд, а не что догонять бесполезно.
const MAX_AWAY = 30 * 3600;

/** Уровень на табличке — от накопленного заработка. Даёт 1…60 за всю игру. */
export function levelFromGold(g) {
  const v = Number(g);
  if (!Number.isFinite(v)) return 1;      // мусор в сейве не должен давать «NaN» на табличке
  // потолок 60 обещан в подписи: без него на поздней игре (заработок 1e12
  // достижим, а migrate вообще допускает 1e15) выходило 78–96 и табличка
  // над головой соседа ломала свою вёрстку
  return Math.min(60, 1 + Math.floor(Math.log10(1 + Math.max(0, v) / 40) * 7.5));
}

/** Сколько золота в час приносит остров, до которого добрался игрок */
export function playerPace(profile) {
  const zone = Math.max(1, ...(profile.zones || [1]));
  return BASE_RATE * (REWARD_SCALE[zone] || 1);
}

/**
 * Развернуть состав соседей из зерна профиля. Ники и характеры считаются от
 * него же, поэтому при следующем заходе это те же самые люди.
 */
/* Кириллица ников — от текущей локали по умолчанию: внутренние вызовы
   (roster, beachBoard) шли без флага, и первый из них на свежем профиле
   навсегда закреплял латинские ники русскому игроку. */
export function ensureNeighbors(profile, cyrillic = getLang() === 'ru') {
  const b = profile.bots || (profile.bots = { seed: 0 });
  if (!b.seed) b.seed = ((Math.random() * 1e9) | 0) || 7;
  if (!Array.isArray(b.list)) b.list = [];

  // Темпы — на отдельном потоке случайных чисел. Общий поток с никами сдвигался
  // бы вместе с ними, а ники зависят от языка: у одного и того же профиля
  // лидер пляжа менялся бы при смене локали.
  const prnd = mulberry32((b.seed ^ 0x5bf03635) >>> 0);
  const pace = PACE.slice();
  for (let i = pace.length - 1; i > 0; i--) {
    const j = (prnd() * (i + 1)) | 0;
    [pace[i], pace[j]] = [pace[j], pace[i]];
  }

  b.list.length = NEIGHBOR_COUNT;
  for (let i = 0; i < NEIGHBOR_COUNT; i++) {
    const e = b.list[i] && typeof b.list[i] === 'object' ? b.list[i] : {};
    e.pace = pace[i];
    e.g = Math.max(0, Number(e.g) || 0);
    e.n = Math.min(6, Math.max(0, Math.round(Number(e.n) || 0)));
    b.list[i] = e;
  }
  // Ники выдаём один раз и храним: их видно на табличках над головами, и
  // менять состав пляжа между заходами нельзя.
  if (b.list.some((e) => !e.nick)) {
    const nicks = makeNicks(mulberry32(b.seed), NEIGHBOR_COUNT, !!cyrillic);
    b.list.forEach((e, i) => { if (!e.nick) e.nick = nicks[i]; });
  }

  // Первый запуск: соседи не могут быть с нулём за плечами, иначе новичок с
  // парой находок сразу оказывается первым на пляже. Стартуем от заработка
  // игрока — так состав выглядит как компания, которая копает тут давно.
  if (!b.start) {
    b.start = 1;
    const base = Math.max(600, (profile.stats?.earned || 0) * 1.2);
    for (const e of b.list) e.g = Math.round(base * (0.35 + e.pace * 0.9));
  }
  return b.list;
}

/**
 * Прокрутить время соседей вперёд.
 * @returns [{nick, level, levelUp, gain, g}] — что изменилось у каждого
 */
export function advanceNeighbors(profile, seconds) {
  const list = ensureNeighbors(profile);
  const sec = Math.max(0, Math.min(seconds, MAX_AWAY));
  const perSec = playerPace(profile) * DUTY / 3600;
  const out = [];
  for (const e of list) {
    const before = e.g;
    const lvl0 = levelFromGold(before);
    e.g = before + perSec * e.pace * sec;
    // витрина соседа тоже пополняется: примерно находка за два часа, до шести
    if (sec > 60) e.n = Math.min(6, e.n + Math.floor(sec / 7200 + 0.4));
    out.push({
      nick: e.nick, g: e.g, gain: e.g - before,
      level: levelFromGold(e.g), levelUp: levelFromGold(e.g) - lvl0,
    });
  }
  return out;
}

/** Состав для Bots.js: ник, уровень и сколько находок уже стоит на витрине */
export function roster(profile) {
  return ensureNeighbors(profile).map((e) => ({
    nick: e.nick, level: levelFromGold(e.g), items: e.n, gold: e.g,
  }));
}

/**
 * Таблица пляжа: соседи и игрок в одном списке, отсортированные по заработку.
 * @returns [{nick, level, gold, me}] и место игрока
 */
export function beachBoard(profile, youLabel) {
  const rows = ensureNeighbors(profile).map((e) => ({
    nick: e.nick, gold: Math.floor(e.g), level: levelFromGold(e.g), me: false,
  }));
  const mine = Math.floor(profile.stats?.earned || 0);
  rows.push({ nick: youLabel, gold: mine, level: levelFromGold(mine), me: true });
  rows.sort((a, b) => b.gold - a.gold);
  return { rows, rank: rows.findIndex((r) => r.me) + 1 };
}

/** Место игрока среди соседей (1 — первый) */
export function playerRank(profile) {
  const mine = profile.stats?.earned || 0;
  let rank = 1;
  for (const e of ensureNeighbors(profile)) if (e.g > mine) rank++;
  return rank;
}
