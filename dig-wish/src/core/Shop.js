// Внутриигровые покупки (ID без подчёркиваний — требование каталога)

export const IAP_LIST = [
  {
    id: 'vippass', flag: 'vip', consumable: false,
    icon: `<svg viewBox="0 0 64 64" width="84" height="84"><path d="M6 22l12 11 14-20 14 20 12-11v28H6z" fill="#ffd84a" stroke="#c98a12" stroke-width="3"/><circle cx="18" cy="18" r="4" fill="#ffec8a"/></svg>`,
  },
  {
    id: 'instantclean', flag: 'instantclean', consumable: false,
    icon: `<svg viewBox="0 0 64 64" width="84" height="84"><path d="M32 6s16 18 16 28a16 16 0 1 1-32 0C16 24 32 6 32 6z" fill="#3fd0e8" stroke="#1a7f92" stroke-width="3"/><path d="M26 34a8 8 0 0 0 8 8" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round"/></svg>`,
  },
  {
    id: 'powershovel', flag: 'powershovel', consumable: false,
    icon: `<svg viewBox="0 0 64 64" width="84" height="84"><rect x="28" y="6" width="8" height="30" rx="3" fill="#b5762f"/><rect x="20" y="4" width="24" height="7" rx="3" fill="#b5762f"/><path d="M18 36h28l-4 18q-10 6-20 0z" fill="#dfe5ea" stroke="#8c98a3" stroke-width="3"/><text x="32" y="52" font-size="16" font-weight="900" fill="#e8483c" text-anchor="middle">2x</text></svg>`,
  },
  {
    id: 'nolimitbag', flag: 'nolimitbag', consumable: false,
    icon: `<svg viewBox="0 0 64 64" width="84" height="84"><rect x="12" y="20" width="40" height="36" rx="8" fill="#8a5f34" stroke="#5a3d20" stroke-width="3"/><path d="M24 20v-6a8 8 0 0 1 16 0v6" fill="none" stroke="#5a3d20" stroke-width="5"/><path d="M32 30v18M23 39h18" stroke="#ffd84a" stroke-width="5" stroke-linecap="round"/></svg>`,
  },
  {
    id: 'gold5000', flag: null, consumable: true, gold: 5000,
    icon: `<svg viewBox="0 0 64 64" width="84" height="84"><circle cx="24" cy="38" r="14" fill="#ffd84a" stroke="#c98a12" stroke-width="3"/><circle cx="40" cy="30" r="14" fill="#ffec8a" stroke="#c98a12" stroke-width="3"/></svg>`,
  },
  {
    id: 'gold25000', flag: null, consumable: true, gold: 25000,
    icon: `<svg viewBox="0 0 64 64" width="84" height="84"><circle cx="20" cy="42" r="12" fill="#ffd84a" stroke="#c98a12" stroke-width="3"/><circle cx="34" cy="36" r="12" fill="#ffec8a" stroke="#c98a12" stroke-width="3"/><circle cx="46" cy="26" r="12" fill="#ffd84a" stroke="#c98a12" stroke-width="3"/></svg>`,
  },
  {
    id: 'gold150000', flag: null, consumable: true, gold: 150000,
    icon: `<svg viewBox="0 0 64 64" width="84" height="84"><path d="M8 44h48l-6 12H14z" fill="#c98a12"/><circle cx="20" cy="34" r="11" fill="#ffd84a" stroke="#c98a12" stroke-width="3"/><circle cx="33" cy="26" r="11" fill="#ffec8a" stroke="#c98a12" stroke-width="3"/><circle cx="45" cy="34" r="11" fill="#ffd84a" stroke="#c98a12" stroke-width="3"/></svg>`,
  },
];

/**
 * Лопаты «прямо сейчас».
 *
 * Отдельный список: в витрине «Особое» им не место — это не товар на полке, а
 * ответ на конкретную ситуацию «вижу клад, а выкопать нечем». Каждая ступень
 * выдаёт лопату не ниже нужной; если у игрока уже лучше, покупка не предлагается.
 *
 * Цен здесь нет намеренно: и списание, и цифры на кнопке идут из каталога
 * консоли Яндекс Игр (см. Game.iapPriceHtml) — цену каждой ступени назначаете
 * в консоли. Товары с этими id обязаны быть заведены там, иначе покупка
 * вернёт ошибку.
 */
export const SHOVEL_IAP = [
  { id: 'digblue',   shovel: 2 },
  { id: 'digpurple', shovel: 4 },
  { id: 'digorange', shovel: 6 },
  { id: 'digred',    shovel: 7 },
];

export const SHOVEL_IAP_BY_ID = Object.fromEntries(SHOVEL_IAP.map((i) => [i.id, i]));

export const IAP_BY_ID = Object.fromEntries(IAP_LIST.map((i) => [i.id, i]));

/**
 * Расходуемые товары — те, что нужно гасить через consumePurchase.
 *
 * Лопаты-предложения живут в отдельном списке и в IAP_BY_ID отсутствуют,
 * поэтому раньше эта функция отвечала на них «нет». Незавершённая покупка
 * лопаты (упал consume — сеть, закрытая вкладка) не гасилась уже никогда:
 * она навсегда оставалась в каталоге Яндекса, и повторная покупка этой же
 * ступени отклонялась платформой. Игрок платил и не мог купить снова.
 */
export function isConsumable(id) {
  if (SHOVEL_IAP_BY_ID[id]) return true;
  const p = IAP_BY_ID[id];
  return !!(p && p.consumable);
}
