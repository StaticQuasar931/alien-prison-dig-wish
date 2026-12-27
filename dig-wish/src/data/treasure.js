// Классы кладов
//
// У каждой точки под песком есть КЛАСС — он и красит луч, и решает, какой
// находкой обернётся раскопка, и требует лопату не ниже своей ступени.
//
// Три числа задают весь баланс:
//   shovel — минимальная лопата. Ниже неё копать нельзя: луч видно, но лопата
//            отскакивает. Это и есть крючок для покупки — см. iap.
//   luck   — во сколько раз щедрее ролл находки. Класс не даёт «другой предмет»,
//            он двигает ту же таблицу редкостей: белый — обычный мусор, красный
//            почти гарантированно вытаскивает верх таблицы острова.
//   value  — надбавка к цене поверх редкости: даже рядовая находка из красного
//            клада стоит дороже такой же из белого.
//
// Красный в обычной выдаче НЕ ВСТРЕЧАЕТСЯ вовсе — только по событию.

export const TIERS = [
  { i: 0, id: 'white',  key: 'tierWhite',  color: 0xf4f8fc, hex: '#f4f8fc',
    shovel: 0, luck: 1.00, value: 1.00, far: 0 },
  { i: 1, id: 'green',  key: 'tierGreen',  color: 0x62ef52, hex: '#62ef52',
    shovel: 0, luck: 1.70, value: 1.15, far: 0 },
  { i: 2, id: 'blue',   key: 'tierBlue',   color: 0x3fa9f5, hex: '#3fa9f5',
    shovel: 2, luck: 3.00, value: 1.40, far: 1, iap: 'digblue' },
  { i: 3, id: 'purple', key: 'tierPurple', color: 0xa55be8, hex: '#a55be8',
    shovel: 4, luck: 5.50, value: 1.85, far: 1, iap: 'digpurple' },
  { i: 4, id: 'orange', key: 'tierOrange', color: 0xf5a623, hex: '#f5a623',
    shovel: 6, luck: 10.0, value: 2.50, far: 1, iap: 'digorange' },
  { i: 5, id: 'red',    key: 'tierRed',    color: 0xf0453a, hex: '#f0453a',
    shovel: 7, luck: 18.0, value: 3.40, far: 1, iap: 'digred' },
];

export const TIER_BY_ID = Object.fromEntries(TIERS.map((t) => [t.id, t]));

/**
 * Веса классов при обычном спавне — по лучшей лопате игрока.
 *
 * Смысл кривой: пока лопата слабая, синие и фиолетовые почти не попадаются —
 * не дразним тем, чего нельзя выкопать. С каждой ступенью верх таблицы
 * подмешивается сильнее, но белый остаётся основой: если хороший клад станет
 * рядовым, пропадёт и азарт, и повод копить на лопату.
 */
export function tierWeights(shovelIdx) {
  const s = Math.max(0, Math.min(7, shovelIdx | 0));
  const table = [
    [80, 20,  0,  0, 0],   // shv0
    [76, 24,  0,  0, 0],   // shv1
    [64, 29,  7,  0, 0],   // shv2 — открылись синие
    [58, 31, 11,  0, 0],   // shv3
    [48, 33, 15,  4, 0],   // shv4 — открылись фиолетовые
    [42, 33, 18,  7, 0],   // shv5
    [34, 33, 21, 10, 2],   // shv6 — открылись оранжевые
    [28, 32, 23, 13, 4],   // shv7
  ][s];
  return table;
}

/** Выбрать класс для обычной точки */
export function rollTier(shovelIdx, rng = Math.random) {
  const w = tierWeights(shovelIdx);
  let sum = 0;
  for (const v of w) sum += v;
  let r = rng() * sum;
  for (let i = 0; i < w.length; i++) {
    r -= w[i];
    if (r <= 0) return TIERS[i];
  }
  return TIERS[0];
}

/**
 * Событие: какой клад объявляем и как часто.
 *
 * Чем слабее игрок, тем чаще событие и тем скромнее класс — новичку фиолетовый
 * раз в пять минут показывает, ради чего копить на лопату, а прокачанному
 * красный раз в полчаса остаётся событием, а не рутиной.
 */
export function eventPlan(shovelIdx) {
  const s = Math.max(0, Math.min(7, shovelIdx | 0));
  if (s >= 6) return { tier: TIER_BY_ID.red,    min: 20 * 60, max: 30 * 60 };
  if (s >= 3) return { tier: TIER_BY_ID.orange, min: 10 * 60, max: 15 * 60 };
  return { tier: TIER_BY_ID.purple, min: 4 * 60, max: 6 * 60 };
}

/** Сколько живёт объявленный клад, если его никто не тронул */
export const EVENT_LIFE = 36;
/** С какого момента боты перестают его игнорировать (доля прожитого) */
export const EVENT_BOT_AFTER = 0.62;
