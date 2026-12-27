// Ежедневные задания и достижения

/**
 * Множитель наград по самому дальнему открытому острову.
 *
 * Экономика растёт в 30 000 раз от первого острова к восьмому, поэтому
 * фиксированная награда «1 400 золота за 30 находок» к третьему острову
 * превращается в ничто, и ежедневки перестают работать как повод зайти.
 * Числа взяты из кривой ФАКТИЧЕСКОГО дохода в час с учётом классов кладов
 * (tierWeights): прежний ряд (…8200, 31000) считался по средней находке без
 * классов и отставал от реального дохода в 4.3 раза к восьмому острову —
 * награды и мешки золота дешевели по ходу игры вместо «одинаковых минут».
 */
export const REWARD_SCALE = [1, 1, 4.7, 28, 150, 900, 5000, 29700, 133000];

// type: dig | clean | sell | rarity | tourist | zone
// Цели по золоту (`sell`) масштабируются тем же множителем, что и награда.
export const DAILY_POOL = [
  { id: 'd_dig10',    type: 'dig',     goal: 10,   reward: 400 },
  { id: 'd_dig30',    type: 'dig',     goal: 30,   reward: 1400 },
  { id: 'd_clean8',   type: 'clean',   goal: 8,    reward: 500 },
  { id: 'd_clean25',  type: 'clean',   goal: 25,   reward: 1800 },
  { id: 'd_sell5k',   type: 'sell',    goal: 5000, reward: 900 },
  { id: 'd_sell25k',  type: 'sell',    goal: 25000, reward: 3500 },
  { id: 'd_rare2',    type: 'rarity',  goal: 2,    arg: 'rare',  reward: 1200 },
  { id: 'd_epic1',    type: 'rarity',  goal: 1,    arg: 'epic',  reward: 2600 },
  { id: 'd_tour20',   type: 'tourist', goal: 20,   reward: 700 },
  { id: 'd_tour60',   type: 'tourist', goal: 60,   reward: 2200 },
];

// Достижения — разовые вехи, их награды заданы абсолютом и подогнаны под тот
// момент игры, когда веха реально берётся: примерно 5–15 минут дохода.
export const ACHIEVEMENTS = [
  { id: 'a_first',     stat: 'dug',        goal: 1,       reward: 150 },
  { id: 'a_dig50',     stat: 'dug',        goal: 50,      reward: 1500 },
  { id: 'a_dig250',    stat: 'dug',        goal: 250,     reward: 12000 },
  { id: 'a_dig1000',   stat: 'dug',        goal: 1000,    reward: 150000 },
  { id: 'a_dig5000',   stat: 'dug',        goal: 5000,    reward: 6000000 },
  { id: 'a_clean25',   stat: 'cleaned',    goal: 25,      reward: 1200 },
  { id: 'a_clean200',  stat: 'cleaned',    goal: 200,     reward: 20000 },
  { id: 'a_clean1500', stat: 'cleaned',    goal: 1500,    reward: 900000 },
  { id: 'a_earn10k',   stat: 'earned',     goal: 10000,   reward: 2000 },
  { id: 'a_earn500k',  stat: 'earned',     goal: 500000,  reward: 60000 },
  { id: 'a_earn20m',   stat: 'earned',     goal: 20000000, reward: 1500000 },
  { id: 'a_earn1b',    stat: 'earned',     goal: 1000000000, reward: 30000000 },
  { id: 'a_tour100',   stat: 'tourists',   goal: 100,     reward: 1500 },
  { id: 'a_tour2000',  stat: 'tourists',   goal: 2000,    reward: 50000 },
  { id: 'a_tour25000', stat: 'tourists',   goal: 25000,   reward: 1200000 },
  { id: 'a_col10',     stat: 'collected',  goal: 10,      reward: 3000 },
  { id: 'a_col30',     stat: 'collected',  goal: 30,      reward: 40000 },
  { id: 'a_col60',     stat: 'collected',  goal: 60,      reward: 1500000 },
  { id: 'a_col82',     stat: 'collected',  goal: 82,      reward: 100000000 },
  { id: 'a_zone4',     stat: 'zones',      goal: 4,       reward: 60000 },
  { id: 'a_zone8',     stat: 'zones',      goal: 8,       reward: 30000000 },
  { id: 'a_pristine5', stat: 'pristine',   goal: 5,       reward: 6000 },
  { id: 'a_pristine50',stat: 'pristine',   goal: 50,      reward: 300000 },
  { id: 'a_secret1',   stat: 'secrets',    goal: 1,       reward: 5000000 },
];

// Награды за заполнение коллекции (доля от общего числа предметов).
// Последние две ступени — главная цель поздней игры: 82 предмета включают
// вещи «1 в 150 000», собрать их всё — это десятки часов охоты.
export const COLLECTION_REWARDS = [
  { pct: 0.10, gold: 3000,       luck: 0.02 },
  { pct: 0.25, gold: 60000,      luck: 0.04 },
  { pct: 0.50, gold: 1500000,    luck: 0.07 },
  { pct: 0.75, gold: 30000000,   luck: 0.10 },
  { pct: 1.00, gold: 400000000,  luck: 0.20 },
];
