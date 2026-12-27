// Снаряжение: металлоискатели, лопаты, спреи, рюкзаки
//
// Поля c1/c2/coil — базовые цвета (корпус / металл / катушка). Поле `st`
// описывает силуэт и материал конкретной ступени: без него все лопаты были
// одной и той же коробкой, перекрашенной в другой цвет.

export const DETECTORS = [
  { i: 0, id: 'det0', cost: 0,        radius: 6.0,  luck: 1.00, targets: 8,  c1: 0xb07a44, c2: 0x8a5f34, coil: 0xc98a52,
    st: { shaft: 'wood',    coil: 'open',  glow: 0,        screen: 0x7a8a52, rust: 1 } },
  { i: 1, id: 'det1', cost: 500,      radius: 7.5,  luck: 1.15, targets: 9,  c1: 0xe8e2d4, c2: 0xb8b2a4, coil: 0xf0ece0,
    st: { shaft: 'metal',   coil: 'open',  glow: 0,        screen: 0x2fe0a8 } },
  { i: 2, id: 'det2', cost: 5000,     radius: 9.0,  luck: 1.35, targets: 10, c1: 0xd8dde2, c2: 0x98a2ac, coil: 0xeef2f6,
    st: { shaft: 'metal',   coil: 'solid', glow: 0,        screen: 0x2fe0a8 } },
  { i: 3, id: 'det3', cost: 30000,    radius: 10.5, luck: 1.60, targets: 11, c1: 0xffd84a, c2: 0xc98a12, coil: 0xffee9a,
    st: { shaft: 'metal',   coil: 'solid', glow: 0xffe98a, screen: 0xfff3b0, gem: 0xff5f3a } },
  { i: 4, id: 'det4', cost: 150000,   radius: 12.0, luck: 1.90, targets: 12, c1: 0x8fe0f5, c2: 0x3f9cc0, coil: 0xc4f0ff,
    st: { shaft: 'metal',   coil: 'solid', glow: 0x9ff0ff, screen: 0xdcfaff, gem: 0x59d8ff } },
  { i: 5, id: 'det5', cost: 800000,   radius: 13.5, luck: 2.30, targets: 13, c1: 0xf06a3a, c2: 0x9c3418, coil: 0xffa878,
    st: { shaft: 'metal',   coil: 'solid', glow: 0xff9040, screen: 0xffd0a0, gem: 0xffb040 } },
  { i: 6, id: 'det6', cost: 4000000,  radius: 15.0, luck: 2.80, targets: 14, c1: 0xb96cf0, c2: 0x6a2fa0, coil: 0xe0b4ff,
    st: { shaft: 'crystal', coil: 'ring',  glow: 0xd9a0ff, screen: 0xf0d8ff, gem: 0xff8ae8 } },
  { i: 7, id: 'det7', cost: 25000000, radius: 17.0, luck: 3.50, targets: 16, c1: 0x2fe8c0, c2: 0x0f8a76, coil: 0x9cffe8,
    st: { shaft: 'crystal', coil: 'ring',  glow: 0x6cffe0, screen: 0xd8fff4, gem: 0x8affff, orbit: 1 } },
];

export const SHOVELS = [
  // grip: t | d | loop   shaft: wood | metal | crystal   blade: spade | square | fang | leaf
  { i: 0, id: 'shv0', cost: 0,        power: 1.0,  speed: 0.00, c1: 0x9a6a3c, c2: 0x8d949c,
    st: { grip: 't', shaft: 'wood',    blade: 'spade',  band: 0x6b4a24, rivet: 0x6d757d, glow: 0, worn: 1 } },
  { i: 1, id: 'shv1', cost: 250,      power: 2.0,  speed: 0.05, c1: 0xb5762f, c2: 0xa8b0b8,
    st: { grip: 't', shaft: 'wood',    blade: 'spade',  band: 0x8a5a28, rivet: 0xdfe5ea, glow: 0 } },
  { i: 2, id: 'shv2', cost: 1600,     power: 3.5,  speed: 0.08, c1: 0x7d858d, c2: 0xdfe5ea,
    st: { grip: 'd', shaft: 'metal',   blade: 'spade',  band: 0x4d555d, rivet: 0xf4f8fb, glow: 0 } },
  { i: 3, id: 'shv3', cost: 9000,     power: 6.0,  speed: 0.11, c1: 0x5f6a74, c2: 0xf0f4f8,
    st: { grip: 'd', shaft: 'metal',   blade: 'square', band: 0x2f3740, rivet: 0x9ff0ff, glow: 0 } },
  { i: 4, id: 'shv4', cost: 50000,    power: 10.0, speed: 0.14, c1: 0xc98a12, c2: 0xffd84a,
    st: { grip: 'loop', shaft: 'metal', blade: 'leaf',  band: 0xfff0a8, rivet: 0xfff6cf, glow: 0xffe98a, gem: 0xff5f3a } },
  { i: 5, id: 'shv5', cost: 260000,   power: 18.0, speed: 0.17, c1: 0x7b3fb0, c2: 0xc98af0,
    st: { grip: 'loop', shaft: 'crystal', blade: 'fang', band: 0x9a5fd0, rivet: 0xe8c8ff, glow: 0xd9a0ff, gem: 0xff8ae8, shards: 1 } },
  { i: 6, id: 'shv6', cost: 1400000,   power: 32.0, speed: 0.20, c1: 0x2a2630, c2: 0x4a4458,
    st: { grip: 'd', shaft: 'crystal', blade: 'fang',   band: 0x191622, rivet: 0xff7a3a, glow: 0xff8c3a, gem: 0xffb040, shards: 1 } },
  { i: 7, id: 'shv7', cost: 8000000,  power: 55.0, speed: 0.25, c1: 0x1f7a8c, c2: 0x6ff0d8,
    st: { grip: 'loop', shaft: 'crystal', blade: 'leaf', band: 0x0f4a58, rivet: 0x9cffe8, glow: 0x6cffe0, gem: 0x8affff, shards: 1, orbit: 1 } },
];

export const SPRAYS = [
  { i: 0, id: 'spr0', cost: 0,       power: 1.0,  cone: 0.16, c1: 0xa8b4be, c2: 0x6f7d88, st: { glow: 0 } },
  { i: 1, id: 'spr1', cost: 900,     power: 1.8,  cone: 0.18, c1: 0x3f8fe0, c2: 0x2060a0, st: { glow: 0 } },
  { i: 2, id: 'spr2', cost: 5500,    power: 3.0,  cone: 0.20, c1: 0xe8483c, c2: 0xa02c22, st: { glow: 0 } },
  { i: 3, id: 'spr3', cost: 30000,   power: 5.0,  cone: 0.22, c1: 0xf08a20, c2: 0xa85a10, st: { glow: 0 } },
  { i: 4, id: 'spr4', cost: 150000,  power: 8.0,  cone: 0.25, c1: 0xf0f2f4, c2: 0xa8b0b8, st: { glow: 0x9ff0ff } },
  { i: 5, id: 'spr5', cost: 800000,  power: 13.0, cone: 0.28, c1: 0xffd84a, c2: 0xc09010, st: { glow: 0xffe98a } },
  { i: 6, id: 'spr6', cost: 4000000,  power: 20.0, cone: 0.32, c1: 0x2fe0e8, c2: 0x109098, st: { glow: 0x8cffff } },
];

export const BAGS = [
  { i: 0, id: 'bag0', cost: 0,      slots: 3,  c1: 0x8a5f34, c2: 0x6b4520 },
  { i: 1, id: 'bag1', cost: 400,    slots: 5,  c1: 0x3fa9f5, c2: 0x2060a0 },
  { i: 2, id: 'bag2', cost: 3000,   slots: 8,  c1: 0x4fc95f, c2: 0x2b8a3c },
  { i: 3, id: 'bag3', cost: 20000,  slots: 12, c1: 0xe8483c, c2: 0x9c2a22 },
  { i: 4, id: 'bag4', cost: 120000, slots: 18, c1: 0xffd84a, c2: 0xc98a12 },
  { i: 5, id: 'bag5', cost: 800000, slots: 25, c1: 0xb96cf0, c2: 0x6a2fa0 },
];
