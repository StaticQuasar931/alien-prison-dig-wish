import { YandexSDK } from './platform/YandexSDK.js';
import { Monetization } from './platform/Monetization.js';
import { SaveManager } from './core/Save.js';
import { Game } from './Expedition.js';
import { setLang, getLang, t } from './i18n/ru.js';

// Гасим «Uncaught (in promise)» от SDK площадки, но НЕ молча: без записи в
// консоль исключение внутри пересборки острова выглядело как полусобранный мир
// без единого следа.
window.addEventListener('unhandledrejection', (e) => {
  console.warn('unhandled rejection:', e.reason);
  e.preventDefault();
});

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/** Любое ожидание на пути к первому кадру обязано иметь предел: зависший
 *  запрос к платформе оставит игрока перед вечным экраном загрузки. */
const withTimeout = (promise, ms) => Promise.race([
  Promise.resolve(promise).catch(() => null),
  delay(ms).then(() => null),
]);

function updateAppHeight() {
  document.documentElement.style.setProperty('--app-height', window.innerHeight + 'px');
}

/**
 * Плавное масштабирование интерфейса под экран.
 *
 * Раньше размеры HUD переключались ступеньками в медиа-запросах: на 700 px
 * кнопки были одни, на 701 — резко другие, а между «телефоном боком» и
 * планшетом всё выглядело либо крупно, либо мелко. Теперь два множителя
 * считаются от короткой стороны вьюпорта, а медиа-запросы отвечают только за
 * раскладку.
 *
 * Кривая НЕЛИНЕЙНА и это важно. Ниже 800 px короткой стороны интерфейс ужимается
 * почти пропорционально экрану, выше — втрое медленнее: на мониторе 1440p прежний
 * потолок 1.18 давал кнопки по 71 px в углах двух с половиной тысяч пикселей —
 * HUD занимал полтора процента кадра и читался как чужой. Обратная беда — на
 * телефоне множитель всё равно упирается в нижний зажим, поэтому за читаемость
 * и попадание пальцем там отвечает не он, а max() в CSS: размер кнопки не может
 * упасть ниже 46 px, как бы ни ужимался остальной HUD.
 */
function updateUiScale() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const short = Math.min(w, h);
  const root = document.documentElement;

  let hud = short <= 800 ? short / 800 : 1 + (short / 800 - 1) * 0.55;
  if (h < 470) hud *= 0.92;              // телефон боком: место дороже размера
  hud = Math.max(0.66, Math.min(1.5, hud));
  root.style.setProperty('--hud', hud.toFixed(3));

  let ui = short <= 800 ? short / 800 : 1 + (short / 800 - 1) * 0.42;
  ui = Math.max(0.84, Math.min(1.18, ui));
  root.style.setProperty('--ui', ui.toFixed(3));
}

function guardGestures() {
  document.addEventListener('contextmenu', (e) => e.preventDefault(), { capture: true });
  document.addEventListener('selectstart', (e) => e.preventDefault());
  document.addEventListener('dragstart', (e) => e.preventDefault());

  // Пинч-зум страницы: touch-action: manipulation его НЕ запрещает, а iOS
  // Safari игнорирует user-scalable=no из viewport. Проприетарные gesture-события
  // iOS ловят пинч даже тогда, когда его touchmove уже неотменяем.
  for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(ev, (e) => e.preventDefault());
  }

  // Старый iOS Safari (без overscroll-behavior) запускает резинку/refresh,
  // только когда жест начался РОВНО на границе прокрутки. Сдвиг на пиксель
  // при касании снимает проблему без единого preventDefault — гасить сами
  // touchmove по краям нельзя: отменённый первый touchmove (а флик почти
  // всегда начинается с дрожания в 1–3 px не в ту сторону) выключает
  // нативную прокрутку до конца жеста, и списки «не едут».
  document.addEventListener('touchstart', (e) => {
    const sc = e.target.closest && e.target.closest('.scrollable-container');
    if (!sc || sc.scrollHeight <= sc.clientHeight) return;
    if (sc.scrollTop <= 0) sc.scrollTop = 1;
    else if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight) sc.scrollTop -= 1;
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    // Неотменяемое событие — нативный скролл уже начался, браузер не отдаст
    // управление; preventDefault здесь лишь сыплет предупреждения в консоль.
    if (!e.cancelable) return;
    const scrollable = e.target.closest && e.target.closest('.scrollable-container');
    // Вне прокручиваемых списков жестам браузера делать нечего (свайп-рефреш,
    // скролл страницы, пинч) —канвасу и HUD хватает pointer-событий, которым
    // preventDefault у touchmove не мешает (пинч-зум камеры в Input.js жив).
    if (!scrollable) { e.preventDefault(); return; }
    // Внутри списка одиночному пальцу не мешаем вовсе. Мультитач тоже не
    // трогаем: прижатый второй палец не должен убивать идущую прокрутку,
    // а пинч страницы на iOS ловят gesture-события выше.
    if (scrollable.scrollHeight <= scrollable.clientHeight) e.preventDefault();
  }, { passive: false });
}

function setProgress(p, key) {
  const fill = document.getElementById('loader-fill');
  const txt = document.getElementById('loader-text');
  if (fill) fill.style.width = Math.round(p * 100) + '%';
  if (txt && key) txt.textContent = t(key);
}

function fatal(msg) {
  const box = document.getElementById('fatal');
  const txt = document.getElementById('fatal-text');
  if (txt) txt.textContent = msg;
  if (box) box.hidden = false;
  const l = document.getElementById('loader');
  if (l) l.remove();
}

async function main() {
  updateAppHeight();
  updateUiScale();
  window.addEventListener('resize', () => { updateAppHeight(); updateUiScale(); });
  window.addEventListener('orientationchange', () => setTimeout(() => {
    updateAppHeight(); updateUiScale();
  }, 150));
  guardGestures();

  const sdk = new YandexSDK();
  await withTimeout(sdk.init(), 8000);
  // Медленный getPlayer не мешает старту, но на платформе нельзя открыть
  // игру до самого SDK: иначе GameReady потеряется или придёт уже после игры.
  if (typeof YaGames !== 'undefined' && !sdk.ysdk) {
    throw new Error('SDK initialization did not finish');
  }
  setLang(sdk.getLanguage());
  // именно getLang(), а не язык платформы: на любой третьей локали (турецкой,
  // казахской) setLang уводит интерфейс в английский, а атрибут оставался «ru»
  document.documentElement.lang = getLang();
  document.title = t('gameTitle');
  setProgress(0.05, 'loading');

  const save = new SaveManager(sdk);
  await withTimeout(save.load(), 8000);

  const canvas = document.getElementById('game-canvas');
  const mon = new Monetization(sdk, null);
  let game;
  try {
    game = new Game(canvas, sdk, save, mon);
  } catch (e) {
    console.error('Game initialization failed', e);
    fatal(t('noWebgl'));
    return;
  }
  if (game.failed) {
    fatal(t('noWebgl'));
    return;
  }
  mon.game = game;
  window.__game = game;

  sdk.gameplayStop();

  function resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    game.resize(w, h);
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 200));
  resize();

  const touch = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  game.setTouch(touch);
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' && !game.touchMode) game.setTouch(true);
    game.audio.ensure();
  }, { once: false });
  window.addEventListener('keydown', () => game.audio.ensure(), { once: true });

  // Таймаут находится внутри загрузки моделей: после него preload всё равно
  // строит полноценный мир с процедурными находками. Ошибки постройки не гасим.
  await game.preload(setProgress);
  // полоса обязана дойти до конца: preload останавливался на 90%, и последнее,
  // что игрок видел перед стартом, — незакрытый прогресс
  setProgress(1, 'loadingReady');

  game.start();
  game.updateObjective();

  // Отладочные ракурсы для скриншотов: ?at=x,z&yaw=&pitch=&dist=&nohud=1
  // Нужны, чтобы можно было посмотреть на любой угол острова, не проходя к
  // нему ногами: проверка «как это выглядит» иначе стоит отдельной сессии.
  const q = new URLSearchParams(location.search);
  if (q.has('at') || q.has('dist') || q.has('nohud')) {
    const at = (q.get('at') || '').split(',').map(Number);
    if (at.length === 2 && at.every(Number.isFinite)) game.player.pos.set(at[0], 0, at[1]);
    for (const [key, apply] of [
      ['yaw', (v) => { game.player.camYaw = v; }],
      ['pitch', (v) => { game.player.camPitch = v; }],
      ['dist', (v) => { game.player.camDist = game.player.camTargetDist = v; }],
    ]) {
      const v = parseFloat(q.get(key));
      if (Number.isFinite(v)) apply(v);
    }
    if (q.get('nohud')) document.getElementById('ui-root').style.display = 'none';
  }

  /**
   * Возврат звука — из одного места и только когда возвращать МОЖНО.
   *
   * Источников снятия паузы три (платформа, вкладка, конец ролика), и каждый
   * раньше размьючивал сам по себе, не глядя на остальные. Отсюда музыка,
   * играющая в свёрнутой вкладке поверх досматриваемого ролика: reward
   * досчитывался в фоне и в finally снимал мьют, хотя вкладка была скрыта.
   */
  const resumeAudio = () => {
    if (game.audio.userMuted) return;
    if (document.hidden) return;
    if (game.mon && game.mon.busy) return;
    game.audio.setMuted(false);
  };
  game.resumeAudio = resumeAudio;

  sdk.onPauseResume(
    () => { game.audio.setMuted(true); game.pauseForExternal(true); },
    () => { game.pauseForExternal(false); resumeAudio(); }
  );

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      game.audio.setMuted(true);
      game.pauseForExternal(true);
      game.saveNow();
    } else {
      game.pauseForExternal(false);
      resumeAudio();
    }
  });

  // В iframe площадки клик мимо игры не гасит вкладку: document.hidden остаётся
  // false, и звук продолжал играть, пока игрок работал в соседнем окне.
  window.addEventListener('blur', () => game.audio.setMuted(true));
  window.addEventListener('focus', () => {
    if (!game.isPaused()) game.restoreFocus();
    resumeAudio();
  });

  window.addEventListener('pagehide', () => game.saveNow());
  window.addEventListener('beforeunload', () => game.saveNow());

  // Дополнительный rAF даёт браузеру показать первый кадр. В скрытой вкладке
  // он может не прийти: таймаут допустим только если render уже прошёл успешно.
  await Promise.race([game.firstFrameRendered(), delay(3500)]);
  if (!game.hasRenderedFrame) throw new Error('No game frame was rendered');
  // Открываем игру и объявляем готовность в одном шаге, без fade-out, во время
  // которого уже были видны движение игрока и интерфейс при фиолетовом GRA.
  document.getElementById('loader')?.remove();
  game.markReady();

  // Покупки и каталог не задерживают доступ к игре.
  game.ensureCatalog().catch(() => {});
  game.processPurchases().catch(() => {});
}

main().catch((e) => {
  console.error(e);
  // Язык мог не успеть выставиться (падение до sdk.init) — берём хотя бы
  // браузерный, иначе англоязычный игрок читает ошибку кириллицей.
  try { if (getLang() === 'ru' && !/^ru/i.test(navigator.language || 'ru')) setLang((navigator.language || 'en').slice(0, 2)); } catch (_) {}
  try { fatal(t('loadFailed')); } catch (_) {}
  // Экран ошибки не является готовой игрой: LoadingAPI.ready() здесь не зовём.
});
