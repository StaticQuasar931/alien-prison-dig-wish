// Зоны раскопок (острова)
//
// ТРИ ЧИСЛА, КОТОРЫЕ ЗАДАЮТ ТЕМП ИГРЫ.
//
// valueMul — множитель цены находок острова. Вместе с ценами из items.js даёт
//   средний доход за находку 65 / 264 / 1.1k / 4.6k / 19k / 77k / 320k / 1.1M
//   при базовой удаче (×4.2 за остров) и 65 / 300 / 1.4k / 7k / 35k / 171k /
//   908k / 3.7M с детектором по уровню острова (×4.9). Раньше разрыв был ×6
//   при росте цен островов ×5 — каждый следующий остров окупался быстрее
//   предыдущего, и последние три проходились за полчаса.
//
// cost — окупается примерно за две трети главы, остальное уходит на снаряжение
//   и участок. Так на каждом острове есть на что копить, кроме следующего.
//   По симуляции (120 находок в час, витрина заполняется лучшими находками)
//   главы выходят 0.7 / 2.0 / 2.7 / 3.1 / 3.9 / 4.0 / 4.2 часа — около 21 часа
//   до восьмого острова с полным снаряжением, дальше живёт коллекция.
//
// digMul — во столько раз тяжелее копать. Растёт вместе с силой лопат
//   (1 → 55), поэтому копка держится в районе 8 → 2 секунд, а не вырождается
//   в один клик к пятому острову. С отстающей лопатой копать всё ещё можно,
//   просто заметно дольше — это подсказка сходить в магазин, а не стена.

export const ZONES = [
  {
    id: 1, nameKey: 'z1', descKey: 'z1d', cost: 0, valueMul: 1, digMul: 1.0,
    sand: 0xe9e58c, sandDark: 0xd6d074, water: 0x12c8e8, waterDeep: 0x0a93b4,
    skyTop: 0x39b7ee, skyBot: 0xc4eefb, fog: 0xb9e9f7, sun: 0xfff6d8, amb: 0xdff4ff,
    decor: 'palm', rocks: 0xcfc9a4, hub: true,
  },
  {
    id: 2, nameKey: 'z2', descKey: 'z2d', cost: 6000, valueMul: 3, digMul: 1.5,
    sand: 0xd9c88a, sandDark: 0xc2b075, water: 0x0fb6d8, waterDeep: 0x0a7f9c,
    skyTop: 0x2f9fd6, skyBot: 0xd6e6c8, fog: 0xbcd9d4, sun: 0xfff0cc, amb: 0xd2e8ea,
    decor: 'pirate', rocks: 0x8f8570,
  },
  {
    id: 3, nameKey: 'z3', descKey: 'z3d', cost: 90000, valueMul: 9, digMul: 2.2,
    sand: 0xf2e3c0, sandDark: 0xdfcda4, water: 0x22e0d8, waterDeep: 0x11a8b6,
    skyTop: 0x45c9ea, skyBot: 0xdcfaf6, fog: 0xcaf3f2, sun: 0xffffe8, amb: 0xdcfbff,
    decor: 'coral', rocks: 0xe0a9a0,
  },
  {
    id: 4, nameKey: 'z4', descKey: 'z4d', cost: 500000, valueMul: 25, digMul: 3.2,
    sand: 0xe8dfa8, sandDark: 0xcfc48c, water: 0x19c0e0, waterDeep: 0x0d8ba8,
    skyTop: 0xef7fb6, skyBot: 0xffd9a0, fog: 0xf2c3c9, sun: 0xffd9c0, amb: 0xffd6ea,
    decor: 'retro', rocks: 0xb9a9c4,
  },
  {
    id: 5, nameKey: 'z5', descKey: 'z5d', cost: 3000000, valueMul: 70, digMul: 4.6,
    sand: 0x5b5450, sandDark: 0x453f3c, water: 0x1ea8c4, waterDeep: 0x116678,
    skyTop: 0x7a4a3e, skyBot: 0xe08a48, fog: 0xa06248, sun: 0xffb070, amb: 0x8a5c4c,
    decor: 'volcano', rocks: 0x39322e,
  },
  {
    id: 6, nameKey: 'z6', descKey: 'z6d', cost: 25000000, valueMul: 200, digMul: 6.5,
    sand: 0xdcebf2, sandDark: 0xc0d4de, water: 0x63d2f0, waterDeep: 0x2e9cc0,
    skyTop: 0x6fb6e8, skyBot: 0xe6f6ff, fog: 0xdaf0fb, sun: 0xf0f8ff, amb: 0xd8ecff,
    decor: 'ice', rocks: 0xa9c8d8,
  },
  {
    id: 7, nameKey: 'z7', descKey: 'z7d', cost: 130000000, valueMul: 550, digMul: 9.0,
    sand: 0xc8c2a4, sandDark: 0xafa98c, water: 0x0fa6c8, waterDeep: 0x0a6a84,
    skyTop: 0x2f86b8, skyBot: 0xcfe8ea, fog: 0xa8cdd4, sun: 0xffeecc, amb: 0xc4e0e6,
    decor: 'ruins', rocks: 0xbdb69a,
  },
  {
    id: 8, nameKey: 'z8', descKey: 'z8d', cost: 600000000, valueMul: 1500, digMul: 12.5,
    sand: 0x7a6e86, sandDark: 0x60566a, water: 0x8a6ce0, waterDeep: 0x4d3a94,
    skyTop: 0x1b1240, skyBot: 0x6b3f96, fog: 0x3d2a63, sun: 0xd8c0ff, amb: 0x6a5a94,
    decor: 'crater', rocks: 0x4e4560,
  },
];

export const ZONE_BY_ID = Object.fromEntries(ZONES.map((z) => [z.id, z]));
