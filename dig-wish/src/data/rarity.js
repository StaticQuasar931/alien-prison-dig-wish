// Редкости и состояния находок

// Редкость игрок читает по цвету и по проценту шанса, названия нигде не
// выводятся — поэтому у записей только цвет и порядок.
export const RARITY = {
  common:    { color: 0xc8cdd4, hex: '#c8cdd4', order: 0 },
  uncommon:  { color: 0x4fd16b, hex: '#4fd16b', order: 1 },
  rare:      { color: 0x3fa9f5, hex: '#3fa9f5', order: 2 },
  epic:      { color: 0xa55be8, hex: '#a55be8', order: 3 },
  legendary: { color: 0xf5a623, hex: '#f5a623', order: 4 },
  mythic:    { color: 0xf0453a, hex: '#f0453a', order: 5 },
  secret:    { color: 0xff7ce8, hex: '#ff7ce8', order: 6 },
};

/** Определить редкость по «1 в N» */
export function rarityFromOneIn(n) {
  if (n <= 15) return 'common';
  if (n <= 60) return 'uncommon';
  if (n <= 350) return 'rare';
  if (n <= 2000) return 'epic';
  if (n <= 12000) return 'legendary';
  if (n <= 80000) return 'mythic';
  return 'secret';
}

// Состояния предмета: множитель цены + базовый вес выпадения
export const CONDITIONS = [
  { id: 'junk',     key: 'condJunk',     mul: 0.35, w: 18, hex: '#8d99a4' },
  { id: 'poor',     key: 'condPoor',     mul: 0.60, w: 26, hex: '#b0793f' },
  { id: 'ok',       key: 'condOk',       mul: 1.00, w: 30, hex: '#dfe5ea' },
  { id: 'good',     key: 'condGood',     mul: 1.60, w: 16, hex: '#5fd47a' },
  { id: 'great',    key: 'condGreat',    mul: 2.40, w:  8, hex: '#49b6f5' },
  { id: 'pristine', key: 'condPristine', mul: 4.00, w:  2, hex: '#ffd84a' },
];

export const CONDITION_BY_ID = Object.fromEntries(CONDITIONS.map((c) => [c.id, c]));

/**
 * Выбрать состояние. luck > 1 смещает распределение к лучшим состояниям.
 */
export function rollCondition(rng, luck = 1) {
  const bias = Math.max(0.25, Math.min(4, luck));
  let total = 0;
  const w = CONDITIONS.map((c, i) => {
    // чем выше индекс (лучше состояние), тем сильнее влияет удача
    const v = c.w * Math.pow(bias, i * 0.55) / Math.pow(bias, 1.1);
    total += v;
    return v;
  });
  let r = rng() * total;
  for (let i = 0; i < CONDITIONS.length; i++) {
    r -= w[i];
    if (r <= 0) return CONDITIONS[i];
  }
  return CONDITIONS[2];
}
