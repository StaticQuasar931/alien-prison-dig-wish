// Обвязка над рекламой и покупками.
// Имя файла и классы намеренно нейтральные — блокировщики режут ad*/banner*.

const BREAK_COOLDOWN_MS = 60000;
const REWARD_GAP_MS = 30000;
/**
 * Фора в начале сессии. Отсчитывается от МОМЕНТА ЗАГРУЗКИ, а не от создания
 * объекта: между ними стоит инициализация SDK и распаковка моделей, и фора,
 * привязанная к конструктору, целиком сгорала бы на экране загрузки.
 * Двадцати секунд хватает, чтобы игрок увидел мир и понял, куда попал, —
 * иначе первый же заход в магазин на пятой секунде читается как «игра
 * началась с рекламы», сколько бы формальных кулдаунов ни было соблюдено.
 */
const SESSION_GRACE_MS = 20000;
// ЕДИНАЯ КАЛИТКА В ШЕСТЬДЕСЯТ СЕКУНД.
// Таймер намеренно равен BREAK_COOLDOWN_MS: тогда все три точки показа —
// таймерная, по закрытию крупной панели и по отплытию на другой остров —
// живут по одному и тому же порогу, и «когда будет реклама» перестаёт
// зависеть от того, каким маршрутом игрок к ней пришёл.
// Считают они при этом разное, и обе величины нужны: кулдаун меряет реальное
// время (защита от двух роликов подряд), а TIMED_BREAK_SEC — только активный
// геймплей, поэтому вернувшийся из свёрнутой вкладки игрок не получает ролик
// за то, что вкладка просто висела открытой.
export const TIMED_BREAK_SEC = 60;
const COUNTDOWN_SEC = 2;

export class Monetization {
  constructor(sdk, game) {
    this.sdk = sdk;
    this.game = game;
    // Кулдаун стартует с нуля: за начало сессии отвечает не он, а отдельная
    // фора SESSION_GRACE_MS, — иначе две защиты складывались бы в молчание на
    // минуту с лишним.
    this.lastBreak = 0;
    // Пока игра не сообщила о загрузке, точка отсчёта форы — создание объекта:
    // так фора существует даже на путях, где markReady() не будет вызван.
    this.sessionStart = Date.now();
    this.playSec = 0;            // игровое время активного геймплея
    this.countT = 0;
    this.busy = false;
    this.onCountdown = null;     // (n|null) => void
  }

  // ── Interstitial ─────────────────────────────────────────────────────────
  canBreak() {
    // Проверка площадки живёт ЗДЕСЬ, а не только в showBreak(): иначе игрок с
    // блокировщиком (ysdk === null) исправно получал двухсекундную заморозку
    // мира с отсчётом, после которой не показывалось ничего.
    if (!this.sdk.ysdk) return false;
    if (Date.now() - this.sessionStart < SESSION_GRACE_MS) return false;
    return !this.busy && Date.now() - this.lastBreak >= BREAK_COOLDOWN_MS;
  }

  /** Игра догрузилась и показала мир — отсюда и считаем фору. */
  startSession() {
    this.sessionStart = Date.now();
  }

  /** Показ в логической паузе. Возвращает промис, который резолвится всегда. */
  showBreak() {
    // Отсутствие SDK площадки проверяет canBreak(): без него не дёргаем ни
    // паузу, ни мьют, ни sticky (звук мигал, а кулдаун сгорал без ролика).
    if (!this.canBreak()) return Promise.resolve(false);
    this.lastBreak = Date.now();
    this.playSec = 0;
    this.busy = true;
    const g = this.game;
    g.audio.setMuted(true);
    g.pauseForExternal(true);
    g.saveNow();
    return new Promise((resolve) => {
      let done = false;
      const finish = (shown) => {
        if (done) return;
        done = true;
        this.busy = false;
        g.pauseForExternal(false);
        g.resumeAudio ? g.resumeAudio() : (!g.audio.userMuted && g.audio.setMuted(false));
        this.sdk.showSticky();
        resolve(shown);
      };
      this.sdk.showFullscreen(finish);
      setTimeout(() => finish(false), 45000);
    });
  }

  /** Тик игрового времени — вызывается только в активном геймплее. */
  update(dt, active, critical) {
    if (!active) {
      if (this.countT > 0) this.cancelCountdown();
      return;
    }
    this.playSec += dt;

    if (this.countT > 0) {
      // Критический момент проверяется и ЗДЕСЬ, а не только перед стартом
      // отсчёта. Двух секунд игроку хватает, чтобы подойти и начать копать, —
      // и ролик открывался прямо посреди раскопки, сбрасывая ввод и откатывая
      // полосу за время показа.
      if (critical) { this.cancelCountdown(); return; }
      const before = Math.ceil(this.countT);
      this.countT -= dt;
      const now = Math.ceil(this.countT);
      if (now !== before && now > 0 && this.onCountdown) this.onCountdown(now);
      if (this.countT <= 0) this.fireBreak();
      return;
    }
    if (this.playSec < TIMED_BREAK_SEC) return;
    if (!this.canBreak()) return;
    if (critical) return;
    this.startCountdown();
  }

  /**
   * Отсчёт идёт на ОСТАНОВЛЕННОМ мире.
   *
   * Две секунды «Реклама через 2…1» на живой игре — это две секунды, за
   * которые игрок успевает шагнуть в воду, начать копать или потерять клад,
   * и всё это под уходящий из-под ног экран. Мир замирает сразу, а pauseForBreak
   * — отдельный флаг, а не externalPause: последнюю ставит и снимает площадка,
   * и её game_api_resume посреди отсчёта разморозил бы мир прямо перед роликом.
   */
  startCountdown() {
    this.countT = COUNTDOWN_SEC;
    if (this.game) this.game.pauseForBreak(true);
    if (this.onCountdown) this.onCountdown(COUNTDOWN_SEC);
  }

  /** Отсчёт дошёл до нуля. Паузу НЕ снимаем: её подхватывает showBreak(). */
  fireBreak() {
    this.countT = 0;
    if (this.onCountdown) this.onCountdown(null);
    this.playSec = 0;
    // Снятие — в finally, а не после await: showBreak() резолвится всегда, но
    // если однажды перестанет, мир обязан ожить по своему предохранителю, а не
    // остаться замороженным до перезагрузки.
    this.showBreak().finally(() => { if (this.game) this.game.pauseForBreak(false); });
  }

  cancelCountdown() {
    if (!this.countT) return;
    this.countT = 0;
    if (this.game) this.game.pauseForBreak(false);
    if (this.onCountdown) this.onCountdown(null);
  }

  // ── Rewarded ─────────────────────────────────────────────────────────────
  /** Без кулдаунов — действие инициировано игроком.
   *  null = «уже занято другим показом» (второй тап по кнопке): вызывающий
   *  молча выходит, не пугая игрока тостом «реклама не показалась». */
  async showReward() {
    if (this.busy) return null;
    this.busy = true;
    const g = this.game;
    g.audio.setMuted(true);
    g.pauseForExternal(true);
    g.saveNow();
    let ok = false;
    try {
      ok = await this.sdk.showRewarded();
    } catch (e) { ok = false; }
    finally {
      this.busy = false;
      g.pauseForExternal(false);
      g.resumeAudio ? g.resumeAudio() : (!g.audio.userMuted && g.audio.setMuted(false));
      this.sdk.showSticky();
      // Передышка до следующего interstitial без полного перевзвода. Было 10
      // секунд, и связка «ролик за награду → закрыл панель → interstitial»
      // давала два полноэкранных показа за сорок секунд — типичная причина
      // замечаний модерации. Полминуты разводит их на комфортную дистанцию.
      const readyAt = this.lastBreak + BREAK_COOLDOWN_MS;
      const minReadyAt = Date.now() + REWARD_GAP_MS;
      if (readyAt < minReadyAt) this.lastBreak = minReadyAt - BREAK_COOLDOWN_MS;
    }
    return ok;
  }
}
