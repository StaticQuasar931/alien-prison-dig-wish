/**
 * Ники соседей по пляжу.
 *
 * В русской локализации список смешанный — как в живом рейтинге, где половина
 * игроков подписана кириллицей, половина латиницей. В английской латиница
 * только: русские ники англоязычному игроку читаются как мусор.
 *
 * Ники нарочно бытовые и с «хвостами» вроде _07 — ровный список красивых слов
 * сразу выдаёт генератор.
 */

const RU_CYR = [
  'Кирилл', 'Санёк', 'Мурзик', 'Лиса', 'Барсик', 'Тимоха', 'Настюша', 'Дениска',
  'Пират Вася', 'Копатель', 'Ксюша', 'Гоша', 'Ромыч', 'Алиса', 'Данёк', 'Морячок',
  'Ракушка', 'Крабик', 'Золотце', 'Батискаф', 'Тортик', 'Юнга', 'Соловей', 'Ветерок',
];

const LATIN = [
  'SandKing', 'DiggerPro', 'BeachBoy', 'GoldRush', 'Nemo', 'Kraken', 'LuckyOne',
  'MetalHead', 'SunnyDay', 'RustyNail', 'DeepDive', 'CoralReef', 'Seagull', 'Tideline',
  'Driftwood', 'SaltyPete', 'DuneRat', 'ShellSeeker', 'Barnacle', 'LowTide', 'Castaway',
  'Marlin', 'Skipper', 'Bounty', 'Compass', 'Anchor', 'PearlDiver', 'Mango',
];

/** Хвосты, которые люди правда лепят к нику */
const TAILS = ['', '', '', '', '_07', '77', '_ru', '2010', 'XD', '_1', '99', '_pro'];

/**
 * @param {() => number} rnd детерминированный генератор 0..1
 * @param {boolean} cyrillic разрешена ли кириллица
 */
export function makeNick(rnd, cyrillic) {
  const pool = cyrillic && rnd() < 0.55 ? RU_CYR : LATIN;
  const base = pool[(rnd() * pool.length) | 0];
  const tail = TAILS[(rnd() * TAILS.length) | 0];
  // к кириллице латинский хвост не клеим — выглядит неестественно
  if (tail === '_ru' && pool === RU_CYR) return base;
  if (tail === 'XD' && pool === RU_CYR) return base;
  return base + tail;
}

/** Набор непохожих друг на друга ников */
export function makeNicks(rnd, count, cyrillic) {
  const out = [];
  let guard = 0;
  while (out.length < count && guard++ < count * 40) {
    const n = makeNick(rnd, cyrillic);
    if (!out.some((x) => x === n || x.startsWith(n) || n.startsWith(x))) out.push(n);
  }
  while (out.length < count) out.push(LATIN[out.length % LATIN.length] + out.length);
  return out;
}
