// Инлайновые SVG-иконки (emoji запрещены — п. 1.15).
// Единая сетка 24×24, толстая заливка и тёмная «прорезь» внутри — иконки
// должны читаться на 22 px в HUD и не превращаться в кляксу.

const S = (body, extra = '') => `<svg viewBox="0 0 24 24" ${extra}>${body}</svg>`;
const D = '#0a1c28';

export const ICONS = {
  cart: S(`<g fill="currentColor">
    <path d="M2.6 3h2.9a1 1 0 0 1 .98.8l.3 1.5h13.5a1 1 0 0 1 .98 1.2l-1.5 6.6a2 2 0 0 1-1.95 1.56H8.6a2 2 0 0 1-1.96-1.6L4.5 5H2.6A1.05 1.05 0 0 1 2.6 3z"/>
    <circle cx="9.4" cy="19.4" r="2"/><circle cx="17.6" cy="19.4" r="2"/>
    <path d="M8.4 8.2h11l-.7 3.2h-9.6z" fill="${D}" opacity=".35"/></g>`),

  // «СНАРЯЖЕНИЕ» — ранец со звездой.
  // Лямки нарочно ДВЕ РАЗДЕЛЬНЫЕ, а не одна дуга: с дугой силуэт один в один
  // повторял навесной замок, и на 30 px кнопка читалась как «закрыто».
  pack: S(`<g fill="currentColor">
    <rect x="8.1" y="3.6" width="3.1" height="5.2" rx="1.5"/>
    <rect x="12.8" y="3.6" width="3.1" height="5.2" rx="1.5"/>
    <path d="M5 11.4a3.6 3.6 0 0 1 3.6-3.6h6.8a3.6 3.6 0 0 1 3.6 3.6v7.2a2.6 2.6 0 0 1-2.6 2.6H7.6A2.6 2.6 0 0 1 5 18.6z"/>
    <path d="M5 12.4h14v1.9H5z" fill="${D}" opacity=".38"/>
    <path d="M12 11.2l1.25 2.6 2.85.36-2.1 1.98.54 2.82L12 17.6l-2.54 1.36.54-2.82-2.1-1.98 2.85-.36z"
      fill="${D}" opacity=".5" transform="translate(3.36 6.98) scale(0.72)"/></g>`),

  // «РЮКЗАК» — поперечная сумка. Корпус лежачий, ручка короткая: рядом с
  // вертикальным ранцем сверху две кнопки уже не спутать.
  bag: S(`<g fill="currentColor">
    <path d="M9.1 9.2V7.9a1.9 1.9 0 0 1 1.9-1.9h2a1.9 1.9 0 0 1 1.9 1.9v1.3h-2.2V8.2h-1.4v1z"/>
    <rect x="2.3" y="9.2" width="19.4" height="10.9" rx="4"/>
    <rect x="2.3" y="12.5" width="19.4" height="2.4" fill="${D}" opacity=".4"/>
    <rect x="10.7" y="11.5" width="2.6" height="4.4" rx="1.1" fill="${D}" opacity=".45"/></g>`),

  home: S(`<g fill="currentColor">
    <path d="M11.3 3.1a1 1 0 0 1 1.4 0l9 8.1a.75.75 0 0 1-.5 1.3H19v7.6a1 1 0 0 1-1 1h-3.4v-5.5H9.4V21.1H6a1 1 0 0 1-1-1v-7.6H2.8a.75.75 0 0 1-.5-1.3z"/></g>`),

  store: S(`<g fill="currentColor">
    <path d="M3.4 3.4h17.2l1.5 4.8a2.6 2.6 0 0 1-4.9 1.3 2.6 2.6 0 0 1-4.7 0 2.6 2.6 0 0 1-4.7 0A2.6 2.6 0 0 1 1.9 8.2z"/>
    <path d="M4.5 11.2h15v8.4a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1z"/>
    <rect x="9.4" y="13.6" width="5.2" height="7" rx="1" fill="${D}" opacity=".5"/></g>`),

  gear: S(`<g fill="currentColor">
    <path d="M13.6 2.2l.42 2.05a7.6 7.6 0 0 1 1.72.72l1.77-1.16 2.68 2.68-1.16 1.77c.3.53.54 1.11.72 1.72l2.05.42v3.8l-2.05.42a7.6 7.6 0 0 1-.72 1.72l1.16 1.77-2.68 2.68-1.77-1.16c-.53.3-1.11.54-1.72.72l-.42 2.05h-3.8l-.42-2.05a7.6 7.6 0 0 1-1.72-.72l-1.77 1.16-2.68-2.68 1.16-1.77a7.6 7.6 0 0 1-.72-1.72L2.2 13.9v-3.8l2.05-.42c.18-.61.42-1.19.72-1.72L3.81 6.19l2.68-2.68 1.77 1.16c.53-.3 1.11-.54 1.72-.72l.42-2.05z"/>
    <circle cx="12" cy="12" r="3.4" fill="${D}"/></g>`),

  shovel: S(`<g fill="currentColor">
    <rect x="10.5" y="2" width="3" height="3.4" rx="1"/>
    <path d="M8.2 2h7.6a1 1 0 0 1 1 1v1.2a1 1 0 0 1-1 1H8.2a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z"/>
    <rect x="10.6" y="5" width="2.8" height="8.4" rx="1"/>
    <path d="M6.6 13.4h10.8l-.9 4.4a5.6 5.6 0 0 1-9 0z"/></g>`),

  drop: S(`<g fill="currentColor">
    <path d="M12 2.2s6.6 7.3 6.6 11.3A6.6 6.6 0 1 1 5.4 13.5C5.4 9.5 12 2.2 12 2.2z"/>
    <path d="M9 14.4a3 3 0 0 0 3 3" fill="none" stroke="${D}" stroke-width="1.8" stroke-linecap="round" opacity=".4"/></g>`),

  close: S(`<path d="M6.4 6.4l11.2 11.2M17.6 6.4L6.4 17.6" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"/>`),

  video: S(`<g fill="currentColor">
    <rect x="1.8" y="5.6" width="14" height="12.8" rx="2.6"/>
    <path d="M16.6 10.6l4.5-2.9a.8.8 0 0 1 1.2.68v7.24a.8.8 0 0 1-1.2.68l-4.5-2.9z"/>
    <path d="M6.6 9.6l4.6 2.4-4.6 2.4z" fill="${D}" opacity=".45"/></g>`),

  coin: S(`<g fill="currentColor">
    <circle cx="12" cy="12" r="9.2"/>
    <circle cx="12" cy="12" r="6.2" fill="${D}" opacity=".22"/>
    <path d="M14.4 9.2a3.6 3.6 0 1 0 0 5.6" fill="none" stroke="${D}" stroke-width="2" stroke-linecap="round" opacity=".55"/></g>`),

  boat: S(`<g fill="currentColor">
    <path d="M12.6 1.8a.6.6 0 0 1 1 .5v9.3h-6.4a.6.6 0 0 1-.48-.96z"/>
    <path d="M11.2 4.6v7h-5.3a.6.6 0 0 1-.5-.93z" opacity=".75"/>
    <path d="M1.8 14h20.4l-2.7 5.2a2 2 0 0 1-1.78 1.08H6.28A2 2 0 0 1 4.5 19.2z"/></g>`),

  spray: S(`<g fill="currentColor">
    <rect x="7.6" y="8.4" width="8.8" height="12.6" rx="2.6"/>
    <rect x="10.2" y="4.2" width="3.6" height="4.6" rx="1"/>
    <path d="M9 3.2h6l1.4 2.4H7.6z"/>
    <rect x="9.6" y="11.4" width="4.8" height="3.6" rx="1" fill="${D}" opacity=".45"/></g>`),

  detector: S(`<g fill="currentColor">
    <rect x="10.8" y="2.4" width="2.4" height="10" rx="1.2"/>
    <path d="M8.4 2h7.2a1 1 0 0 1 0 2H8.4a1 1 0 0 1 0-2z"/>
    <rect x="8.8" y="7.2" width="6.4" height="4" rx="1.4"/>
    <ellipse cx="12" cy="17.6" rx="7.6" ry="3.4" fill="none" stroke="currentColor" stroke-width="2.6"/></g>`),
};

export function icon(name, size) {
  const s = ICONS[name] || '';
  return size ? s.replace('<svg ', `<svg width="${size}" height="${size}" `) : s;
}
