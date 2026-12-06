import {
  CITY,
  CITY_LABELS,
  TEAM,
  ROLE_BADGE,
  ROLE,
  ROLE_LABELS,
  ROLE_HELP,
  PHASE,
  PHASE_LABELS,
  PHASE_DURATIONS,
  NIGHT_TURN_SECONDS,
  MAFIA_VOTE_SECONDS,
  SIDE,
  roleSide,
  PLAYERS_PER_CITY,
  TOTAL_PLAYERS,
} from './constants.js?v=24';
import { GameEngine } from './game-engine.js?v=24';
import {
  runBotForCurrentNightTurn,
  runMafiaUnanimousBots,
  runAllBotNominations,
  runAllBotLynchVotes,
} from './bots.js?v=24';

const engine = new GameEngine();

let phaseEndsAt = 0;
let timerId = null;
let selectedTarget = null;
let lastNightTurnKey = '';
let botNightHandledKey = '';
let lastRenderedPhase = '';
let lastNightHintKey = '';

const el = {
  phase: document.getElementById('phase-label'),
  timer: document.getElementById('phase-timer'),
  nightTurn: document.getElementById('night-turn-label'),
  donHeader: document.getElementById('don-header'),
  counts: document.getElementById('counts'),
  seatsNorth: document.getElementById('seats-north'),
  seatsSouth: document.getElementById('seats-south'),
  log: document.getElementById('log'),
  panel: document.getElementById('action-panel'),
  roleCard: document.getElementById('role-card'),
  sheriffBox: document.getElementById('sheriff-result'),
  prostituteBox: document.getElementById('prostitute-result'),
  gameOver: document.getElementById('game-over'),
  lobby: document.getElementById('lobby'),
  startBtn: document.getElementById('start-btn'),
  skipBtn: document.getElementById('skip-phase-btn'),
  rematchBtn: document.getElementById('rematch-btn'),
  nightPrompt: document.getElementById('night-prompt'),
  nightPromptWho: document.getElementById('night-prompt-who'),
  nightPromptTask: document.getElementById('night-prompt-task'),
  nightPromptTimer: document.getElementById('night-prompt-timer'),
  nightHintPopup: document.getElementById('night-hint-popup'),
  nightHintPhase: document.getElementById('night-hint-popup-phase'),
  nightHintAction: document.getElementById('night-hint-popup-action'),
};

function human() {
  return engine.playerBySeat(engine.humanSeat);
}

function clearTimer() {
  clearInterval(timerId);
  timerId = null;
}

function startCountdown(untilMs, onEnd) {
  clearTimer();
  phaseEndsAt = untilMs;
  const tick = () => {
    const left = Math.max(0, Math.ceil((phaseEndsAt - Date.now()) / 1000));
    const label = `${left} с`;
    el.timer.textContent = label;
    if (el.nightPromptTimer) el.nightPromptTimer.textContent = label;
    if (left <= 0) {
      clearTimer();
      onEnd();
    }
  };
  tick();
  timerId = setInterval(tick, 200);
}

function onPhaseTimeout() {
  switch (engine.phase) {
    case PHASE.DAWN:
      engine.advanceFromDawn();
      render();
      break;
    case PHASE.DAY_NOMINATE:
      runAllBotNominations(engine);
      engine.beginDayDebate();
      render();
      break;
    case PHASE.DAY_DEBATE:
      engine.beginDayVote();
      runAllBotLynchVotes(engine);
      render();
      break;
    case PHASE.DAY_VOTE:
      runAllBotLynchVotes(engine);
      engine.resolveLynch();
      render();
      break;
    case PHASE.DAY_RESULT:
      engine.advanceFromDayResult();
      render();
      break;
    default:
      break;
  }
}

function onNightTurnTimeout() {
  const turn = engine.currentNightTurn();
  if (!turn || engine.phase !== PHASE.NIGHT) return;
  if (turn.action === 'mafia_unanimous') {
    runMafiaUnanimousBots(engine);
    engine.skipCurrentNightTurn();
  } else if (turn.seat != null && !engine.nightTurnSubmitted.has(turn.seat)) {
    const actor = engine.playerBySeat(turn.seat);
    if (actor && !actor.isHuman) runBotForCurrentNightTurn(engine);
    if (engine.canActNight(turn.seat)) engine.skipCurrentNightTurn();
  }
  phaseEndsAt = 0;
  lastNightTurnKey = '';
  botNightHandledKey = '';
  render();
}

function skipPhase() {
  if (engine.phase === PHASE.NIGHT) {
    onNightTurnTimeout();
    return;
  }
  phaseEndsAt = 0;
  onPhaseTimeout();
}

function resetToLobby() {
  clearTimer();
  phaseEndsAt = 0;
  selectedTarget = null;
  botNightHandledKey = '';
  lastRenderedPhase = '';
  lastNightHintKey = '';
  engine.reset();
  syncPhaseTheme();

  el.gameOver.hidden = true;
  el.lobby.hidden = false;
  document.getElementById('main-game').hidden = true;

  el.phase.textContent = '';
  el.timer.textContent = '';
  el.nightTurn.textContent = '';
  el.donHeader.textContent = '';
  el.counts.textContent = '';
  el.seatsNorth.innerHTML = '';
  el.seatsSouth.innerHTML = '';
  el.log.innerHTML = '';
  el.panel.innerHTML = '';
  el.roleCard.innerHTML = '';
  el.sheriffBox.hidden = true;
  if (el.prostituteBox) el.prostituteBox.hidden = true;
  document.getElementById('game-over-text').innerHTML = '';

  el.startBtn.disabled = true;
  delete el.startBtn.dataset.seat;

  renderLobby();
}

/** Toggles body.phase-theme--night | phase-theme--day from engine.phase (NIGHT = dark). */
function syncPhaseTheme() {
  const night = engine.phase === PHASE.NIGHT;
  document.body.classList.toggle('phase-theme--night', night);
  document.body.classList.toggle('phase-theme--day', !night);
}

function renderLobby() {
  const north = document.getElementById('seat-pick-north');
  const south = document.getElementById('seat-pick-south');
  north.innerHTML = '';
  south.innerHTML = '';

  const makePick = (grid, base) => {
    for (let i = 0; i < PLAYERS_PER_CITY; i++) {
      const seat = base + i;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'seat-pick-btn';
      btn.textContent = `Место ${i + 1}`;
      btn.addEventListener('click', () => {
        [...north.querySelectorAll('button'), ...south.querySelectorAll('button')].forEach((b) =>
          b.classList.remove('selected'),
        );
        btn.classList.add('selected');
        el.startBtn.disabled = false;
        el.startBtn.dataset.seat = String(seat);
      });
      grid.appendChild(btn);
    }
  };

  makePick(north, 0);
  makePick(south, PLAYERS_PER_CITY);
}

function render() {
  syncPhaseTheme();
  if (engine.phase === PHASE.LOBBY) {
    el.gameOver.hidden = true;
    el.lobby.hidden = false;
    document.getElementById('main-game').hidden = true;
    return;
  }

  el.lobby.hidden = true;
  document.getElementById('main-game').hidden = false;
  el.gameOver.hidden = engine.phase !== PHASE.GAME_OVER;

  const donN = engine.playerBySeat(engine.donSeatByCity[CITY.NORTH]);
  const donS = engine.playerBySeat(engine.donSeatByCity[CITY.SOUTH]);

  el.phase.textContent = `${PHASE_LABELS[engine.phase]} · День ${engine.dayNumber}`;
  el.donHeader.textContent = `Доны: ${TEAM[CITY.NORTH].emblem} ${donN?.name ?? '—'} · ${TEAM[CITY.SOUTH].emblem} ${donS?.name ?? '—'}`;
  el.counts.textContent = [
    `${TEAM[CITY.NORTH].short}: чёрн ${engine.livingBlackCount(CITY.NORTH)} / красн ${engine.livingRedCount(CITY.NORTH)}`,
    `${TEAM[CITY.SOUTH].short}: чёрн ${engine.livingBlackCount(CITY.SOUTH)} / красн ${engine.livingRedCount(CITY.SOUTH)}`,
  ].join(' · ');

  renderCityGrid(CITY.NORTH, el.seatsNorth);
  renderCityGrid(CITY.SOUTH, el.seatsSouth);
  renderLog();
  renderRoleCard();
  renderSheriff();
  renderProstitute();
  renderPanel();
  renderGameOver();
  renderNightPrompt();
  renderNightHintPopup();
  renderTimers();

  if (engine.phase === PHASE.NIGHT) {
    engine.maybeAutoSkipBlockedNightTurn();
    maybeRunNightBot();
  }
  if (engine.phase === PHASE.DAY_NOMINATE) runAllBotNominations(engine);
  if (engine.phase === PHASE.DAY_VOTE) {
    if (engine.lynchVotesComplete(CITY.NORTH) && engine.lynchVotesComplete(CITY.SOUTH)) {
      setTimeout(() => {
        if (engine.phase === PHASE.DAY_VOTE) {
          engine.resolveLynch();
          render();
        }
      }, 300);
    } else {
      runAllBotLynchVotes(engine);
    }
  }
}

function maybeRunNightBot() {
  const turn = engine.currentNightTurn();
  if (!turn) return;
  const key = `${engine.nightTurnIndex}:${turn.action}:${turn.seat ?? turn.city}`;
  if (key === botNightHandledKey) return;
  if (turn.action === 'mafia_unanimous') {
    if (humanWaitingOnMafiaVote()) return;
    botNightHandledKey = key;
    setTimeout(() => {
      if (engine.phase !== PHASE.NIGHT) return;
      if (engine.currentNightTurn()?.action !== 'mafia_unanimous') return;
      if (humanWaitingOnMafiaVote()) return;
      runMafiaUnanimousBots(engine);
      render();
    }, 350);
    return;
  }
  const actor = engine.playerBySeat(turn.seat);
  if (actor?.isHuman) return;
  botNightHandledKey = key;
  setTimeout(() => {
    if (engine.phase !== PHASE.NIGHT) return;
    if (engine.currentNightTurn()?.seat !== turn.seat) return;
    if (engine.canActNight(turn.seat)) runBotForCurrentNightTurn(engine);
    phaseEndsAt = 0;
    render();
  }, 350);
}

function nightPromptCopy(turn) {
  if (turn.action === 'mafia_unanimous') {
    return {
      who: `Мафия · ${TEAM[turn.city].label}`,
      task: `Три мафиози: единогласный клик по одной цели чужого клана за ${MAFIA_VOTE_SECONDS} с, иначе холостой.`,
    };
  }
  if (turn.action === 'doctor_blocked' || turn.action === 'sheriff_blocked') {
    const actor = engine.playerBySeat(turn.seat);
    return {
      who: actor?.name ?? '',
      task: 'Вы гость путаны — ночной ход пропущен.',
    };
  }
  const actor = engine.playerBySeat(turn.seat);
  if (!actor) return { who: '', task: '' };
  const team = TEAM[actor.city].label;
  switch (turn.action) {
    case 'prostitute':
      return {
        who: `Путана · ${team}`,
        task: `Визит к любому живому (свой или чужой клан). У чужой путаны — узнаёте роль её гостя этой ночи. ${NIGHT_TURN_SECONDS} с на ход.`,
      };
    case 'doctor':
      return {
        who: `Доктор · ${team}`,
        task: `Клик по союзнику в своей команде — кого лечить от возможного выстрела. ${NIGHT_TURN_SECONDS} с на ход.`,
      };
    case 'sheriff':
      return {
        who: `Шериф · ${team}`,
        task: `Клик по одной иконке чужой команды — ответ: мафия или нет (одна проверка за ночь). ${NIGHT_TURN_SECONDS} с на ход.`,
      };
    default:
      return { who: team, task: '' };
  }
}

/** Игрок-человек сейчас должен совершить ночное действие (таймер 60 с). */
function humanNightActionActive() {
  const h = human();
  if (!h?.alive || engine.phase !== PHASE.NIGHT) return false;
  const turn = engine.currentNightTurn();
  if (!turn) return false;
  if (turn.action === 'doctor_blocked' || turn.action === 'sheriff_blocked') return false;
  if (turn.action === 'mafia_unanimous') {
    return h.role === ROLE.MAFIA && h.city === turn.city && engine.canActNight(h.seat);
  }
  return engine.isCurrentNightActor(h.seat) && engine.canActNight(h.seat);
}

function humanWaitingOnMafiaVote() {
  const h = human();
  const turn = engine.currentNightTurn();
  return Boolean(
    humanNightActionActive() && h?.role === ROLE.MAFIA && turn?.action === 'mafia_unanimous',
  );
}

function nightTurnDurationSeconds() {
  const turn = engine.currentNightTurn();
  if (!turn) return NIGHT_TURN_SECONDS;
  if (humanNightActionActive()) return NIGHT_TURN_SECONDS;
  if (turn.action === 'mafia_unanimous') return MAFIA_VOTE_SECONDS;
  return NIGHT_TURN_SECONDS;
}

function humanDayActionActive() {
  const h = human();
  if (!h?.alive) return false;
  const city = h.city;
  if (engine.cityWinner[city]) return false;
  if (engine.phase === PHASE.DAY_NOMINATE) {
    return engine.nominations[city][h.seat] === undefined;
  }
  if (engine.phase === PHASE.DAY_VOTE) {
    return engine.lynchVotes[city][h.seat] === undefined;
  }
  return false;
}

function humanTurnHintActive() {
  return humanNightActionActive() || humanDayActionActive();
}

/** Строка фазы для всплывающей подсказки (обновляется каждый ход/фазу). */
function humanTurnHintPhaseLine() {
  if (engine.phase === PHASE.NIGHT) {
    const turn = engine.currentNightTurn();
    if (!turn) return 'Ночь';
    const byAction = {
      prostitute: 'Ночь — фаза путаны',
      mafia_unanimous: 'Ночь — фаза мафии',
      doctor: 'Ночь — фаза доктора',
      doctor_blocked: 'Ночь — фаза доктора',
      sheriff: 'Ночь — фаза шерифа',
      sheriff_blocked: 'Ночь — фаза шерифа',
    };
    return byAction[turn.action] ?? 'Ночь';
  }
  if (engine.phase === PHASE.DAY_NOMINATE) return 'День — выдвижение';
  if (engine.phase === PHASE.DAY_DEBATE) return 'День — спор';
  if (engine.phase === PHASE.DAY_VOTE) return 'День — голосование';
  if (engine.phase === PHASE.DAY_RESULT) return 'День — итог дня';
  return null;
}

function humanTurnHintActionLine() {
  if (humanNightActionActive()) {
    const h = human();
    if (!h) return null;
    const turn = engine.currentNightTurn();
    if (turn?.action === 'mafia_unanimous' && h.role === ROLE.MAFIA) {
      return 'Мафия: выберите цель';
    }
    switch (h.role) {
      case ROLE.PROSTITUTE:
        return 'Путана: кого посетить';
      case ROLE.DOCTOR:
        return 'Доктор: кого лечить';
      case ROLE.SHERIFF:
        return 'Шериф: кого проверить';
      case ROLE.MAFIA:
        return 'Мафия: выберите цель';
      default:
        return null;
    }
  }
  if (humanDayActionActive()) {
    if (engine.phase === PHASE.DAY_NOMINATE) return 'Выдвиньте кандидата';
    if (engine.phase === PHASE.DAY_VOTE) return 'Проголосуйте за кандидата';
  }
  return null;
}

function renderNightHintPopup() {
  const popup = el.nightHintPopup;
  if (!popup) return;
  if (!humanTurnHintActive()) {
    popup.hidden = true;
    popup.classList.remove('night-hint-popup--show');
    return;
  }
  const phaseLine = humanTurnHintPhaseLine();
  const actionLine = humanTurnHintActionLine();
  if (!phaseLine || !actionLine) {
    popup.hidden = true;
    popup.classList.remove('night-hint-popup--show');
    return;
  }
  if (el.nightHintPhase) el.nightHintPhase.textContent = phaseLine;
  if (el.nightHintAction) el.nightHintAction.textContent = actionLine;
  popup.hidden = false;

  const turn = engine.currentNightTurn();
  const key =
    engine.phase === PHASE.NIGHT
      ? `${engine.phase}:${engine.nightTurnIndex}:${turn?.action}:${phaseLine}:${actionLine}`
      : `${engine.phase}:${engine.dayNumber}:${phaseLine}:${actionLine}`;

  if (key !== lastNightHintKey) {
    lastNightHintKey = key;
    popup.classList.remove('night-hint-popup--show');
    void popup.offsetWidth;
  }
  popup.classList.add('night-hint-popup--show');
}

function renderNightPrompt() {
  if (!el.nightPrompt) return;
  if (engine.phase !== PHASE.NIGHT) {
    el.nightPrompt.hidden = true;
    return;
  }
  el.nightPrompt.hidden = false;
  const turn = engine.currentNightTurn();
  if (!turn) {
    el.nightPromptWho.textContent = 'Ночь';
    el.nightPromptTask.textContent = 'Подсчёт результатов…';
    if (el.nightPromptTimer) el.nightPromptTimer.textContent = '—';
    return;
  }
  const { who, task } = nightPromptCopy(turn);
  const actor = engine.playerBySeat(turn.seat);
  const whoLine = turn.action === 'mafia_unanimous' ? who : `Сейчас ход: ${who} — ${actor?.name ?? '?'}`;
  el.nightPromptWho.textContent = whoLine;
  el.nightPromptTask.textContent = task;
}

function renderTimers() {
  if (lastRenderedPhase !== engine.phase) {
    phaseEndsAt = 0;
    lastRenderedPhase = engine.phase;
  }

  if (engine.phase === PHASE.NIGHT) {
    renderNightPrompt();
    const turn = engine.currentNightTurn();
    if (turn) {
      const actor = engine.playerBySeat(turn.seat);
      el.nightTurn.textContent =
        turn.action === 'mafia_unanimous'
          ? nightPromptCopy(turn).who
          : `${actor?.name ?? TEAM[turn.city]?.short}: ${nightPromptCopy(turn).who}`;
      const turnKey = `${engine.nightTurnIndex}:${turn.action}:${turn.seat ?? turn.city}`;
      if (turnKey !== lastNightTurnKey) {
        lastNightTurnKey = turnKey;
        phaseEndsAt = 0;
        botNightHandledKey = '';
      }
      const nightSec = nightTurnDurationSeconds();
      if (!phaseEndsAt || phaseEndsAt < Date.now()) {
        startCountdown(Date.now() + nightSec * 1000, onNightTurnTimeout);
      }
    } else {
      renderNightPrompt();
      el.nightTurn.textContent = 'Ночь завершается…';
      el.timer.textContent = '';
      if (el.nightPromptTimer) el.nightPromptTimer.textContent = '—';
    }
    return;
  }

  if (el.nightPrompt) el.nightPrompt.hidden = true;
  el.nightTurn.textContent = '';
  const dur = PHASE_DURATIONS[engine.phase];
  if (dur && engine.phase !== PHASE.GAME_OVER) {
    if (!phaseEndsAt || phaseEndsAt < Date.now()) {
      startCountdown(Date.now() + dur * 1000, onPhaseTimeout);
    }
  } else {
    clearTimer();
    if (engine.phase !== PHASE.NIGHT) el.timer.textContent = '';
  }
}

function humanCity() {
  return human()?.city ?? null;
}

function roleBadgeText(p) {
  if (p.role === ROLE.DON) return ROLE_BADGE[ROLE.DON];
  if (!p.alive) return ROLE_BADGE[p.role] || '?';
  const hc = humanCity();
  if (hc && p.city === hc) return ROLE_BADGE[p.role] || ROLE_LABELS[p.role];
  return '';
}

function avatarGlyph(city, role, hideRole) {
  if (hideRole) return TEAM[city].emblem;
  if (city === CITY.NORTH) {
    if (role === ROLE.DON) return '🎩';
    if (role === ROLE.MAFIA) return '🔫';
    if (role === ROLE.DOCTOR) return '💉';
    if (role === ROLE.SHERIFF) return '🔍';
    if (role === ROLE.PROSTITUTE) return '💋';
    return '👔';
  }
  if (role === ROLE.DON) return '👺';
  if (role === ROLE.MAFIA) return '⚔️';
  if (role === ROLE.DOCTOR) return '🩹';
  if (role === ROLE.SHERIFF) return '🏮';
  if (role === ROLE.PROSTITUTE) return '🌸';
  return '🥋';
}

/** Когда человек выбирает цель на сетке иконок: enemy | ally | any | lynch. */
function humanTargetPickMode() {
  const h = human();
  if (!h?.alive) return null;
  if (engine.phase === PHASE.DAY_NOMINATE && humanDayActionActive()) return 'enemy';
  if (engine.phase === PHASE.DAY_VOTE && humanDayActionActive()) return 'lynch';
  if (engine.phase !== PHASE.NIGHT) return null;
  if (!engine.isCurrentNightActor(h.seat) || !engine.canActNight(h.seat)) return null;
  const turn = engine.currentNightTurn();
  if (!turn) return null;
  if (turn.action === 'mafia_unanimous') {
    if (h.role === ROLE.MAFIA && h.city === turn.city) return 'enemy';
    return null;
  }
  if (turn.seat !== h.seat) return null;
  if (turn.action === 'doctor') return 'ally';
  if (turn.action === 'sheriff') return 'enemy';
  if (turn.action === 'prostitute') return 'any';
  return null;
}

function isValidPickTarget(seat) {
  const h = human();
  if (!h?.alive) return false;
  const t = engine.playerBySeat(seat);
  if (!t?.alive) return false;
  const mode = humanTargetPickMode();
  if (!mode) return false;
  if (mode === 'enemy') {
    return t.city !== h.city && validEnemyPickTargets().some((p) => p.seat === seat);
  }
  if (mode === 'ally') {
    return t.city === h.city && validTargetsForHuman().some((p) => p.seat === seat);
  }
  if (mode === 'any') {
    return seat !== h.seat && validTargetsForHuman().some((p) => p.seat === seat);
  }
  if (mode === 'lynch') {
    return engine._nomineeSet(h.city).has(seat);
  }
  return false;
}

function validEnemyPickTargets() {
  const h = human();
  if (!h) return [];
  if (engine.phase === PHASE.DAY_NOMINATE) {
    const enemyCity = h.city === CITY.NORTH ? CITY.SOUTH : CITY.NORTH;
    return engine.livingInCity(enemyCity).filter((p) => engine.canNominateTarget(h.seat, p.seat));
  }
  return validTargetsForHuman();
}

function pickInvalidReason(seat) {
  const h = human();
  const mode = humanTargetPickMode();
  const t = engine.playerBySeat(seat);
  if (!mode || !h || !t) return '';
  if (!t.alive) return 'Игрок выбыл';
  if (mode === 'enemy' && t.city === h.city) return 'Своя команда — нельзя';
  if (mode === 'ally' && t.city !== h.city) return 'Только союзники своего клана';
  if (mode === 'any' && seat === h.seat) return 'Себя выбрать нельзя';
  if (mode === 'lynch' && !engine._nomineeSet(h.city).has(seat)) {
    return t.city === h.city ? 'Своя команда — нельзя' : 'Не в списке кандидатов';
  }
  return 'Недопустимая цель';
}

function renderCityGrid(city, container) {
  container.innerHTML = '';
  const team = TEAM[city];
  const pickMode = humanTargetPickMode();
  for (const p of engine.playersInCity(city)) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `seat-card player-icon ${team.css}`;
    if (!p.alive) card.classList.add('dead');
    if (p.seat === engine.humanSeat) card.classList.add('you');
    if (p.role === ROLE.DON) card.classList.add('don-icon');

    const turn = engine.currentNightTurn();
    if (turn?.seat === p.seat) card.classList.add('night-active');

    const badge = roleBadgeText(p);
    const hideRole = p.alive && p.role !== ROLE.DON && p.city !== humanCity();
    const avatar = avatarGlyph(city, p.role, hideRole);
    let meta = p.alive ? 'в игре' : 'выбыл';
    if (pickMode && p.alive) {
      if (isValidPickTarget(p.seat)) {
        card.classList.add('pick-valid');
      } else {
        card.classList.add('pick-invalid');
        card.disabled = true;
        const reason = pickInvalidReason(p.seat);
        if (reason) meta = reason;
      }
    }

    card.innerHTML = `
      <div class="icon-avatar" aria-hidden="true">${avatar}</div>
      ${badge ? `<span class="role-badge role-${p.role}">${badge}</span>` : '<span class="role-badge role-unknown">Соперник</span>'}
      <span class="seat-num">#${p.seat % PLAYERS_PER_CITY + 1}</span>
      <span class="seat-name">${p.name}${p.role === ROLE.DON ? ' ★' : ''}</span>
      <span class="seat-clan">${TEAM[city].short}</span>
      <span class="seat-meta">${escapeHtml(meta)}</span>
    `;

    card.addEventListener('click', () => {
      const h = human();
      if (!h) return;
      if (engine.phase === PHASE.DAY_NOMINATE && humanDayActionActive()) {
        if (!isValidPickTarget(p.seat)) return;
        const res = engine.nominate(h.seat, p.seat);
        if (!res.ok) alert(res.error);
        else render();
        return;
      }
      if (engine.phase === PHASE.DAY_VOTE && humanDayActionActive()) {
        if (!isValidPickTarget(p.seat)) return;
        const res = engine.castLynchVote(h.seat, p.seat);
        if (!res.ok) alert(res.error);
        else render();
        return;
      }
      if (canPickTarget(p.seat)) {
        selectedTarget = p.seat;
        render();
      }
    });
    if (selectedTarget === p.seat) card.classList.add('selected');
    if (pickInvalidReason(p.seat) && pickMode && p.alive && !isValidPickTarget(p.seat)) {
      card.title = pickInvalidReason(p.seat);
    }
    container.appendChild(card);
  }
}

function canPickTarget(seat) {
  const mode = humanTargetPickMode();
  if (!mode) return false;
  if (engine.phase === PHASE.NIGHT) return isValidPickTarget(seat);
  return false;
}

function renderLog() {
  el.log.innerHTML = engine.log
    .slice(0, 30)
    .map((e) => `<li>${escapeHtml(e.text)}</li>`)
    .join('');
}

function renderRoleCard() {
  const h = human();
  if (!h) return;
  el.roleCard.innerHTML = `
    <h3>${TEAM[h.city].emblem} ${TEAM[h.city].label}</h3>
    <p><strong>${ROLE_LABELS[h.role]}</strong> — ${ROLE_HELP[h.role]}</p>
  `;
}

function renderSheriff() {
  const h = human();
  if (!h || h.role !== ROLE.SHERIFF) {
    el.sheriffBox.hidden = true;
    return;
  }
  el.sheriffBox.hidden = false;
  const r = engine.sheriffLastResult;
  if (!r) el.sheriffBox.textContent = 'Результат проверки появится после рассвета.';
  else el.sheriffBox.textContent = `Проверка: ${r.name} — ${r.mafia ? 'мафия' : 'не мафия'}. (Только вы видите.)`;
}

function renderProstitute() {
  const h = human();
  if (!el.prostituteBox) return;
  if (!h || h.role !== ROLE.PROSTITUTE) {
    el.prostituteBox.hidden = true;
    return;
  }
  el.prostituteBox.hidden = false;
  const r = engine.prostituteLastResult;
  if (!r) el.prostituteBox.textContent = 'Личный итог ночи появится на рассвете. (Только вы видите.)';
  else el.prostituteBox.textContent = `${formatProstitutePrivateLine(r)} (Только вы видите.)`;
}

function formatProstitutePrivateLine(r) {
  if (r.kind === 'window') {
    if (r.noGuest) {
      return `Визит к путане ${r.name} (чужой клан): гость этой ночи не пришёл.`;
    }
    return `Визит к путане ${r.name}: за окном гость ${r.guestName} — роль ${r.roleLabel}.`;
  }
  return `Визит: ${r.name} — роль ${r.roleLabel}.`;
}

function renderGameOver() {
  if (engine.phase !== PHASE.GAME_OVER) return;
  const h = human();
  const hc = h?.city;
  const cw = hc ? engine.cityWinner[hc] : null;
  const teamWin =
    cw === SIDE.RED
      ? `Красные очистили ${TEAM[hc].label}!`
      : cw === SIDE.BLACK
        ? `Чёрные взяли перевес: ${TEAM[hc].label}!`
        : 'Партия окончена.';
  document.getElementById('game-over-text').innerHTML = `
    <p class="big">${teamWin}</p>
    <p>${escapeHtml(engine.winnerReason)}</p>
    <p class="small">Север: ${engine.cityWinner[CITY.NORTH] ? 'игра завершена' : 'ещё играет'} · Юг: ${engine.cityWinner[CITY.SOUTH] ? 'игра завершена' : 'ещё играет'}</p>
  `;
}

function validTargetsForHuman() {
  const h = human();
  const turn = engine.currentNightTurn();
  if (!h || !turn) return [];
  if (turn.action === 'mafia_unanimous') {
    if (h.role !== ROLE.MAFIA || h.city !== turn.city || !engine.canActNight(h.seat)) return [];
    const other = h.city === CITY.NORTH ? CITY.SOUTH : CITY.NORTH;
    return engine.livingInCity(other).filter((p) => engine.canMafiaShootTarget(h.seat, p.seat));
  }
  if (turn.seat !== h.seat) return [];

  if (turn.action === 'prostitute') {
    return engine.livingPlayers().filter((p) => p.seat !== h.seat);
  }
  if (turn.action === 'doctor') {
    return engine.livingInCity(h.city).filter((p) => engine.canDoctorHealTarget(h.seat, p.seat));
  }
  if (turn.action === 'sheriff') {
    const other = h.city === CITY.NORTH ? CITY.SOUTH : CITY.NORTH;
    return engine.livingInCity(other).filter((p) => engine.canSheriffCheckTarget(h.seat, p.seat));
  }
  return [];
}

function renderPanel() {
  el.panel.innerHTML = '';
  const h = human();
  if (!h) return;

  if (engine.phase === PHASE.NIGHT) {
    const turn = engine.currentNightTurn();
    if (!turn) {
      el.panel.innerHTML = '<p>Подсчёт ночи…</p>';
      return;
    }
    if (engine.isProstituteGuestTonight(h.seat) && (turn.action === 'doctor_blocked' || turn.action === 'sheriff_blocked')) {
      el.panel.innerHTML = '<p><strong>Вы гость путаны.</strong> Ночной ход пропущен до рассвета.</p>';
      return;
    }
    if (!engine.isCurrentNightActor(h.seat)) {
      if (turn.action === 'mafia_unanimous') {
        el.panel.innerHTML = `<p>Голос мафии (${CITY_LABELS[turn.city]}): единогласная цель за ${MAFIA_VOTE_SECONDS} с.</p>`;
      } else {
        const actor = engine.playerBySeat(turn.seat);
        el.panel.innerHTML = `<p>Сейчас ходит ${actor?.name} (${CITY_LABELS[actor?.city]}). Ждите своего хода или таймер.</p>`;
      }
      return;
    }
    const hint = {
      prostitute: 'Клик по любому живому. Спасение гостя от выстрела ценой жизни; блок роли; окно у чужой путаны.',
      mafia_unanimous: `Мафия: все три должны выбрать одну иконку соперника за ${MAFIA_VOTE_SECONDS} с.`,
      doctor: 'Клик по союзнику своего клана — лечение от выстрела (с учётом лимитов).',
      sheriff: 'Клик по одной иконке соперника — личный ответ: мафия / не мафия.',
    }[turn.action];
    el.panel.innerHTML = `<p>${hint ?? 'Ночной ход.'}</p>`;
    if (selectedTarget != null) {
      const t = engine.playerBySeat(selectedTarget);
      const ok = document.createElement('button');
      ok.type = 'button';
      ok.className = 'primary';
      ok.textContent = `Подтвердить: ${t?.name}`;
      ok.addEventListener('click', () => {
        let res;
        if (turn.action === 'prostitute') res = engine.submitProstitute(h.seat, selectedTarget);
        else if (turn.action === 'mafia_unanimous') res = engine.submitMafiaVote(h.seat, selectedTarget);
        else if (turn.action === 'doctor') res = engine.submitDoctor(h.seat, selectedTarget);
        else if (turn.action === 'sheriff') res = engine.submitSheriff(h.seat, selectedTarget);
        if (res && !res.ok) alert(res.error);
        else {
          selectedTarget = null;
          phaseEndsAt = 0;
          render();
        }
      });
      el.panel.appendChild(ok);
    }
    return;
  }

  if (!h.alive && engine.phase !== PHASE.GAME_OVER) {
    el.panel.innerHTML = '<p>Вы мертвы — наблюдайте за обоими городами.</p>';
    return;
  }

  const city = h.city;

  if (engine.phase === PHASE.DAY_NOMINATE && h.alive && !engine.cityWinner[city]) {
    if (engine.nominations[city][h.seat] !== undefined) {
      el.panel.innerHTML = '<p>Выдвижение отправлено.</p>';
      return;
    }
    const wrap = document.createElement('div');
    wrap.className = 'target-grid';
    const enemyCity = city === CITY.NORTH ? CITY.SOUTH : CITY.NORTH;
    const pool = engine.livingInCity(enemyCity).filter((p) => engine.canNominateTarget(h.seat, p.seat));
    for (const p of pool) {
      const btn = document.createElement('button');
      btn.textContent = p.name;
      btn.addEventListener('click', () => {
        const res = engine.nominate(h.seat, p.seat);
        if (!res.ok) alert(res.error);
        else render();
      });
      wrap.appendChild(btn);
    }
    const skip = document.createElement('button');
    skip.textContent = 'Не выдвигать';
    skip.addEventListener('click', () => {
      engine.nominate(h.seat, null);
      render();
    });
    el.panel.appendChild(wrap);
    el.panel.appendChild(skip);
    return;
  }

  if (engine.phase === PHASE.DAY_VOTE && h.alive && !engine.cityWinner[city]) {
    if (engine.lynchVotes[city][h.seat] !== undefined) {
      el.panel.innerHTML = '<p>Голос отправлен.</p>';
      return;
    }
    const nominees = [...engine._nomineeSet(city)];
    const wrap = document.createElement('div');
    wrap.className = 'target-grid';
    for (const s of nominees) {
      const p = engine.playerBySeat(s);
      const btn = document.createElement('button');
      btn.textContent = p.name;
      btn.addEventListener('click', () => {
        const res = engine.castLynchVote(h.seat, s);
        if (!res.ok) alert(res.error);
        else render();
      });
      wrap.appendChild(btn);
    }
    const abstain = document.createElement('button');
    abstain.textContent = 'Воздержаться';
    abstain.addEventListener('click', () => {
      engine.castLynchVote(h.seat, null);
      render();
    });
    el.panel.appendChild(wrap);
    el.panel.appendChild(abstain);
    return;
  }

  const hints = {
    [PHASE.DAWN]: formatDawnSummary(),
    [PHASE.DAY_DEBATE]: 'Спор в вашем городе.',
    [PHASE.DAY_RESULT]: 'Итог дня в обоих городах.',
  };
  el.panel.innerHTML = `<p>${hints[engine.phase] || 'Ждите следующей фазы.'}</p>`;
}

function formatDawnSummary() {
  const s = engine.dawnNightSummary;
  if (!s) {
    return engine.dawnDeaths.length > 0
      ? `Рассвет: ${engine.dawnDeaths.map((d) => d.name).join(', ')} погибли.`
      : 'Рассвет: без смертей от выстрелов.';
  }
  const parts = [];
  if (s.kills.length) parts.push(`Погибли: ${s.kills.map((k) => k.name).join(', ')}.`);
  else parts.push('От выстрелов никто не погиб.');
  for (const save of s.saves) {
    parts.push(`Доктор (${CITY_LABELS[save.city]}): лечил ${save.targetName}.`);
  }
  for (const v of s.prostituteVisits) {
    parts.push(`Путана (${CITY_LABELS[v.city]}): посетила ${v.targetName}.`);
  }
  const h = human();
  if (h?.role === ROLE.PROSTITUTE && engine.prostituteLastResult) {
    parts.push(`Ваш итог: ${formatProstitutePrivateLine(engine.prostituteLastResult)}.`);
  }
  if (h?.role === ROLE.SHERIFF && engine.sheriffLastResult) {
    const r = engine.sheriffLastResult;
    parts.push(`Ваша проверка: ${r.name} — ${r.mafia ? 'мафия' : 'не мафия'}.`);
  }
  return parts.join(' ');
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

el.startBtn.addEventListener('click', () => {
  const seat = Number(el.startBtn.dataset.seat);
  if (Number.isNaN(seat)) return;
  engine.startGame(seat);
  selectedTarget = null;
  phaseEndsAt = 0;
  render();
});

el.skipBtn.addEventListener('click', skipPhase);
el.rematchBtn.addEventListener('click', resetToLobby);

resetToLobby();