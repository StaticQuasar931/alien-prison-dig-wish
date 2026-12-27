import { ITEMS_BY_ZONE, ITEM_BY_ID } from '../data/items.js';
import { rollCondition, CONDITION_BY_ID } from '../data/rarity.js';
import { ZONE_BY_ID } from '../data/zones.js';
import { TIER_BY_ID } from '../data/treasure.js';

/** Быстрый ГПСЧ */
export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Выбор предмета: последовательный бросок от самых редких к обычным.
 */
export function rollItem(zoneId, luck, rng = Math.random) {
  const pool = (ITEMS_BY_ZONE[zoneId] || ITEMS_BY_ZONE[1]).slice().sort((a, b) => b.oneIn - a.oneIn);
  for (const it of pool) {
    const p = Math.min(0.92, luck / it.oneIn);
    if (rng() < p) return it;
  }
  return pool[pool.length - 1];
}

/**
 * НАСТОЯЩИЙ ШАНС КАЖДОЙ НАХОДКИ (при удаче 1) — то, что показывается игроку.
 *
 * Само «1 в N» из таблицы предметов шансом не является: до частых вещей ролл
 * доходит, только промахнувшись мимо всех редких. У «1 в 3» из первой зоны
 * впереди девять бросков, и на деле она выпадает не в 33% случаев, а в 14.5%.
 * Раньше эта разница пряталась за формулировкой «1 в N», а в процентах она
 * бросается в глаза: сумма по зоне должна давать ровно 100%, и даёт.
 *
 * Считается тем же перебором, что и rollItem: шанс i-й вещи — вероятность
 * промахнуться мимо всех предыдущих, умноженная на её собственный бросок.
 * Остаток (промах мимо всей таблицы) уходит самому частому предмету зоны —
 * туда же, куда его отдаёт rollItem.
 */
export const CHANCE_BY_ID = (() => {
  const m = {};
  for (const zid of Object.keys(ITEMS_BY_ZONE)) {
    const pool = ITEMS_BY_ZONE[zid].slice().sort((a, b) => b.oneIn - a.oneIn);
    let rest = 1;
    for (const it of pool) {
      const p = Math.min(0.92, 1 / it.oneIn);
      m[it.id] = rest * p;
      rest -= m[it.id];
    }
    if (pool.length) m[pool[pool.length - 1].id] += rest;
  }
  return m;
})();

/** Шанс находки долей единицы: 0.145 — «выпадает в 14.5% раскопок» */
export function itemChance(id) {
  return CHANCE_BY_ID[id] || 0;
}

/** Полная генерация находки */
export function makeFind(zoneId, luck, rng = Math.random) {
  const item = rollItem(zoneId, luck, rng);
  const cond = rollCondition(rng, luck);
  const w = item.wmin + rng() * (item.wmax - item.wmin);
  return {
    id: item.id,
    cond: cond.id,
    w: Math.round(w * 100) / 100,
    dirty: 1,
    seed: (rng() * 1e6) | 0,
  };
}

/** Цена находки со всеми множителями */
export function itemValue(entry, bonuses = {}) {
  const it = ITEM_BY_ID[entry.id];
  if (!it) return 0;
  const zone = ZONE_BY_ID[it.zone];
  const cond = CONDITION_BY_ID[entry.cond] || CONDITION_BY_ID.ok;
  const span = Math.max(0.0001, it.wmax - it.wmin);
  const nw = Math.max(0, Math.min(1, (entry.w - it.wmin) / span));
  let v = it.value * (zone ? zone.valueMul : 1) * cond.mul * (0.7 + 0.6 * nw);
  // надбавка за класс клада: та же вещь из красного луча стоит дороже
  const tier = entry.tier && TIER_BY_ID[entry.tier];
  if (tier) v *= tier.value;
  v *= 1 + (bonuses.value || 0);
  return Math.max(1, Math.round(v));
}
