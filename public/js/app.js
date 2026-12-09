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
  SHERIFF_ANSWER_YES,
  SHERIFF_ANSWER_NO,
  SIDE,
  roleSide,
  PLAYERS_PER_CITY,
  TOTAL_PLAYERS,
} from './constants.js?v=46';
import { GameEngine } from './game-engine.js?v=46';
import {
  runUncontrolledNightTurn,
  runMafiaUnanimousAuto,
  runAllUncontrolledNominations,
  runAllUncontrolledLynchVotes,
} from './auto-side.js?v=46';

const engine = new GameEngine();

let phaseEndsAt = 0;
let timerId = null;
let selectedTarget = null;
let lastNightTurnKey = '';
let botNightHandledKey = '';
let lastRenderedPhase = '';
let lastNightHintKey = '';
let lastHandoffShown = '';
let handoffClearTimer = null;

const el = {
  phase: document.getElementById('phase-label'),
  timer: document.getElementById('phase-timer'),
  nightTurn: document.getElementById('night-turn-label'),
  donHeader: document.getElementById('don-header'),
  counts: document.getElementById('counts'),
  dawnSheriff: document.getElementById('dawn-sheriff-banner'),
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
  handoffPopup: document.getElementById('turn-handoff-popup'),
  handoffText: document.getElementById('turn-handoff-popup-text'),
  roundSummary: document.getElementById('round-summary'),
  roundSummaryDay: document.getElementById('round-summary-day'),
  roundSummaryBody: document.getElementById('round-summary-body'),
  roundSummaryContinue: document.getElementById('round-summary-continue'),
  viewSwitch: document.getElementById('view-switch'),
  readyA: document.getElementById('ready-a'),
  readyB: document.getElementById('ready-b'),
  lobbyStatus: document.getElementById('lobby-status'),
};

function actingSeat() {
  if (engine.twoHumanMode) {
    return (
      engine.actingSeatForPlayer(engine.viewingPlayer) ??
      engine.representativeSeat(engine.viewingPlayer)
    );
  }
  return engine.humanSeat;
}

function human() {
  const seat = actingSeat();
  return seat != null ? engine.playerBySeat(seat) : null;
}

function viewingPlayerId() {
  return engine.twoHumanMode ? engine.viewingPlayer : null;
}

function viewerOwnCity() {
  return engine.viewingPlayer === 'A' ? CITY.NORTH : CITY.SOUTH;
}

function viewerSeesCity(city) {
  if (!engine.twoHumanMode) return true;
  return city === viewerOwnCity();
}

function logEntryVisible(entry) {
  if (!engine.twoHumanMode) return true;
  const scope = entry.scope ?? 'all';
  if (scope === 'all') return true;
  if (scope === 'city') return entry.city === viewerOwnCity();
  if (scope === 'player') return entry.player === engine.viewingPlayer;
  return true;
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
      if (engine.twoHumanMode) {
        engine.forceCompleteDayNominateForActiveTeam();
      } else {
        runAllUncontrolledNominations(engine);
        engine.beginDayDebate();
      }
      render();
      break;
    case PHASE.DAY_DEBATE:
      engine.beginDayVote();
      if (!engine.twoHumanMode) runAllUncontrolledLynchVotes(engine);
      render();
      break;
    case PHASE.DAY_VOTE:
      if (engine.twoHumanMode) {
        engine.forceCompleteDayVoteForActiveTeam();
      } else {
        runAllUncontrolledLynchVotes(engine);
        engine.resolveLynch();
      }
      render();
      break;
    case PHASE.DAY_RESULT:
      closeRoundSummaryAndAdvance();
      break;
    default:
      break;
  }
}

function onNightTurnTimeout() {
  const turn = engine.currentNightTurn();
  if (!turn || engine.phase !== PHASE.NIGHT) return;
  if (turn.action === 'mafia_unanimous') {
    runMafiaUnanimousAuto(engine);
    engine.skipCurrentNightTurn();
  } else if (turn.seat != null && !engine.nightTurnSubmitted.has(turn.seat)) {
    const actor = engine.playerBySeat(turn.seat);
    if (actor && !actor.isHuman) runUncontrolledNightTurn(engine, turn);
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
  lastHandoffShown = '';
  if (handoffClearTimer) clearTimeout(handoffClearTimer);
  handoffClearTimer = null;
  engine.clearPendingHandoff();
  engine.reset();
  syncPhaseTheme();

  el.gameOver.hidden = true;
  if (el.roundSummary) el.roundSummary.hidden = true;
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
  engine.lobbyReady = { A: false, B: false };

  renderLobby();
}

/** Toggles body.phase-theme--night | phase-theme--day from engine.phase (NIGHT = dark). */
function syncPhaseTheme() {
  const night = engine.phase === PHASE.NIGHT;
  document.body.classList.toggle('phase-theme--night', night);
  document.body.classList.toggle('phase-theme--day', !night);
}

function renderLobby() {
  if (el.readyA) {
    el.readyA.classList.toggle('selected', engine.lobbyReady.A);
    el.readyB.classList.toggle('selected', engine.lobbyReady.B);
  }
  if (el.lobbyStatus) {
    el.lobbyStatus.textContent = engine.lobbyReady.A && engine.lobbyReady.B
      ? 'Оба готовы — можно начинать.'
      : 'Игрок A (красные 🇮🇹) и игрок B (чёрные 🇯🇵): отметьте готовность.';
  }
  el.startBtn.disabled = !(engine.lobbyReady.A && engine.lobbyReady.B);
}

function setViewingPlayer(id) {
  if (!engine.twoHumanMode) return;
  engine.viewingPlayer = id;
  selectedTarget = null;
  render();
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
  if (
    engine.twoHumanMode &&
    (engine.phase === PHASE.NIGHT ||
      engine.phase === PHASE.DAY_NOMINATE ||
      engine.phase === PHASE.DAY_VOTE) &&
    engine.viewingPlayer !== engine.activeTeam
  ) {
    engine.viewingPlayer = engine.activeTeam;
  }
  el.gameOver.hidden =
    engine.phase !== PHASE.GAME_OVER || Boolean(engine.roundSummary);
  if (el.viewSwitch) {
    el.viewSwitch.hidden = !engine.twoHumanMode;
    el.viewSwitch.querySelectorAll('[data-view]').forEach((btn) => {
      btn.classList.toggle('selected', btn.dataset.view === engine.viewingPlayer);
    });
  }

  const donN = engine.playerBySeat(engine.donSeatByCity[CITY.NORTH]);
  const donS = engine.playerBySeat(engine.donSeatByCity[CITY.SOUTH]);

  el.phase.textContent = `${PHASE_LABELS[engine.phase]} · День ${engine.dayNumber}`;
  el.donHeader.textContent = `Доны: ${TEAM[CITY.NORTH].emblem} ${donN?.name ?? '—'} · ${TEAM[CITY.SOUTH].emblem} ${donS?.name ?? '—'}`;
  const activeLine = engine.twoHumanMode
    ? ` · Ход команды ${engine.activeTeam}`
    : '';
  el.counts.textContent = [
    `${TEAM[CITY.NORTH].short}: чёрн ${engine.livingBlackCount(CITY.NORTH)} / красн ${engine.livingRedCount(CITY.NORTH)}`,
    `${TEAM[CITY.SOUTH].short}: чёрн ${engine.livingBlackCount(CITY.SOUTH)} / красн ${engine.livingRedCount(CITY.SOUTH)}`,
  ].join(' · ') + activeLine;

  renderCityGrid(CITY.NORTH, el.seatsNorth);
  renderCityGrid(CITY.SOUTH, el.seatsSouth);
  renderLog();
  renderRoleCard();
  renderSheriff();
  renderProstitute();
  renderPanel();
  renderGameOver();
  renderRoundSummaryOverlay();
  renderNightPrompt();
  renderNightHintPopup();
  renderTurnHandoffPopup();
  renderTimers();

  if (engine.phase === PHASE.NIGHT) {
    engine.maybeAutoSkipBlockedNightTurn();
    maybeRunNightBot();
  }
  if (engine.phase === PHASE.DAY_NOMINATE && !engine.twoHumanMode) {
    runAllUncontrolledNominations(engine);
  }
  if (engine.phase === PHASE.DAY_VOTE) {
    if (engine.lynchVotesComplete(CITY.NORTH) && engine.lynchVotesComplete(CITY.SOUTH)) {
      setTimeout(() => {
        if (engine.phase === PHASE.DAY_VOTE) {
          engine.resolveLynch();
          render();
        }
      }, 300);
    } else if (!engine.twoHumanMode) {
      runAllUncontrolledLynchVotes(engine);
    }
  }

  if (engine.phase === PHASE.NIGHT && engine.twoHumanMode) {
    engine.syncNightActiveTeam();
  }
  renderDawnSheriffPrompt();
}

function maybeRunNightBot() {
  const turn = engine.currentNightTurn();
  if (!turn) return;
  const key = `${engine.nightTurnIndex}:${turn.action}:${turn.seat ?? turn.city}`;
  if (key === botNightHandledKey) return;
  if (turn.action === 'mafia_unanimous') {
    const voters = engine.livingMafiaVoters(turn.city);
    if (voters.length > 0 && voters.every((m) => !m.isHuman)) {
      botNightHandledKey = key;
      runMafiaUnanimousAuto(engine);
      render();
      return;
    }
    if (humanWaitingOnMafiaVote()) return;
    botNightHandledKey = key;
    setTimeout(() => {
      if (engine.phase !== PHASE.NIGHT) return;
      if (engine.currentNightTurn()?.action !== 'mafia_unanimous') return;
      if (humanWaitingOnMafiaVote()) return;
      runMafiaUnanimousAuto(engine);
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
    runUncontrolledNightTurn(engine, turn);
    phaseEndsAt = 0;
    render();
  }, 350);
}

function nightPromptCopy(turn) {
  if (turn.action === 'mafia_unanimous') {
    return {
      who: `Мафия · ${TEAM[turn.city].label}`,
      task: `Выстрел команды только в чужую команду. Своих выбрать нельзя. ${NIGHT_TURN_SECONDS} с.`,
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
        task: `Выберите гостя и засните. ${NIGHT_TURN_SECONDS} с.`,
      };
    case 'doctor':
      return {
        who: `Доктор · ${team}`,
        task: `Лечите только свою команду, затем засните. ${NIGHT_TURN_SECONDS} с.`,
      };
    case 'sheriff':
      return {
        who: `Шериф · ${team}`,
        task: `Спросите про одного игрока чужой команды: это мафия? Ответ только вам. ${NIGHT_TURN_SECONDS} с.`,
      };
    default:
      return { who: team, task: '' };
  }
}

/** Активный экран сейчас должен совершить ночное действие (таймер 60 с). */
function humanNightActionActive() {
  if (engine.twoHumanMode) return engine.viewerActsNight();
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
  return NIGHT_TURN_SECONDS;
}

function humanDayActionActive() {
  if (engine.twoHumanMode) {
    if (engine.viewingPlayer !== engine.activeTeam) return false;
    return engine.actingSeatForPlayer(engine.viewingPlayer) != null;
  }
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
    if (
      turn?.action === 'mafia_unanimous' &&
      (engine.twoHumanMode ? engine.viewingPlayer === 'B' : h.role === ROLE.MAFIA)
    ) {
      return 'Мафия: выберите цель';
    }
    const act = engine.playerBySeat(actingSeat());
    const role = act?.role ?? h.role;
    switch (role) {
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

function renderTurnHandoffPopup() {
  const popup = el.handoffPopup;
  if (!popup || !el.handoffText) return;
  const msg = engine.twoHumanMode ? engine.pendingHandoff : null;
  if (!msg) {
    popup.hidden = true;
    popup.classList.remove('turn-handoff-popup--show');
    return;
  }
  el.handoffText.textContent = msg;
  popup.hidden = false;
  if (msg !== lastHandoffShown) {
    lastHandoffShown = msg;
    popup.classList.remove('turn-handoff-popup--show');
    void popup.offsetWidth;
    popup.classList.add('turn-handoff-popup--show');
    if (handoffClearTimer) clearTimeout(handoffClearTimer);
    handoffClearTimer = setTimeout(() => {
      engine.clearPendingHandoff();
      lastHandoffShown = '';
      handoffClearTimer = null;
      renderTurnHandoffPopup();
    }, 5000);
  } else {
    popup.classList.add('turn-handoff-popup--show');
  }
}

function formatSheriffCheck(r) {
  if (!r) return '';
  const answer = r.answer || (r.mafia ? SHERIFF_ANSWER_YES : SHERIFF_ANSWER_NO);
  return `Проверка шерифа: ${r.name} — ${answer}.`;
}

function bothSheriffDawnLines() {
  if (!engine.twoHumanMode) {
    const one = formatSheriffCheck(engine.sheriffLastResult);
    return one ? [one] : [];
  }
  const lines = [];
  const north = formatSheriffCheck(engine.sheriffResultByCity?.[CITY.NORTH]);
  const south = formatSheriffCheck(engine.sheriffResultByCity?.[CITY.SOUTH]);
  if (north) lines.push(`Игрок A — ${north}`);
  if (south) lines.push(`Игрок B — ${south}`);
  return lines;
}

function renderDawnSheriffPrompt() {
  const lines = engine.phase === PHASE.DAWN ? bothSheriffDawnLines() : [];
  if (el.dawnSheriff) {
    el.dawnSheriff.replaceChildren();
    el.dawnSheriff.hidden = lines.length === 0;
    for (const text of lines) {
      const row = document.createElement('p');
      row.className = 'dawn-sheriff-line';
      row.textContent = text;
      el.dawnSheriff.appendChild(row);
    }
  }
  if (!el.nightPrompt) return;
  if (engine.phase !== PHASE.DAWN || lines.length === 0) return;
  el.nightPrompt.hidden = false;
  el.nightPromptWho.textContent = 'Рассвет';
  el.nightPromptTask.textContent = lines.join(' ');
  if (el.nightPromptTimer) el.nightPromptTimer.textContent = '';
}

function renderNightPrompt() {
  if (!el.nightPrompt) return;
  if (engine.phase === PHASE.DAWN) {
    renderDawnSheriffPrompt();
    return;
  }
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

  if (engine.phase === PHASE.DAWN) renderDawnSheriffPrompt();
  else if (el.nightPrompt) el.nightPrompt.hidden = true;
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
  return engine.humanCity();
}

function roleBadgeText(p) {
  const shown = engine.twoHumanMode
    ? engine.visibleRoleFor(p.seat, engine.viewingPlayer)
    : engine.visibleRoleFor(p.seat, actingSeat());
  if (shown) return ROLE_BADGE[shown] || ROLE_LABELS[shown];
  if (!p.alive) return ROLE_BADGE[p.role] || '?';
  return '';
}

const DEAD_ROLE_NAME = {
  [ROLE.PROSTITUTE]: 'путана',
  [ROLE.MAFIA]: 'мафия',
  [ROLE.DOCTOR]: 'доктор',
  [ROLE.SHERIFF]: 'шериф',
  [ROLE.DON]: 'дон',
  [ROLE.CIVILIAN]: 'мирный',
};

const ROLE_PORTRAIT = {
  [ROLE.PROSTITUTE]: '/images/roles/role-prostitute.jpg?v=46',
  [ROLE.MAFIA]: '/images/roles/role-mafia.jpg?v=46',
  [ROLE.DOCTOR]: '/images/roles/role-doctor.jpg?v=46',
  [ROLE.SHERIFF]: '/images/roles/role-sheriff.jpg?v=46',
  [ROLE.DON]: '/images/roles/role-don.jpg?v=46',
};

function avatarHtml(city, role, hideRole) {
  if (hideRole) return `<span class="icon-fallback">${TEAM[city].emblem}</span>`;
  const src = ROLE_PORTRAIT[role];
  if (!src) return `<span class="icon-fallback">${city === CITY.NORTH ? '👔' : '🥋'}</span>`;
  return `<img class="role-portrait" src="${src}" alt="" />`;
}

/** Когда человек выбирает цель на сетке иконок: enemy | ally | any | lynch. */
function humanTargetPickMode() {
  if (engine.twoHumanMode && engine.viewingPlayer !== engine.activeTeam) return null;
  if (engine.phase === PHASE.DAY_NOMINATE && humanDayActionActive()) return 'enemy';
  if (engine.phase === PHASE.DAY_VOTE && humanDayActionActive()) return 'lynch';
  if (engine.phase !== PHASE.NIGHT) return null;
  const seat = actingSeat();
  const h = human();
  if (!h?.alive || seat == null) return null;
  if (engine.twoHumanMode) {
    if (!engine.viewerActsNight()) return null;
  } else if (!engine.isCurrentNightActor(h.seat) || !engine.canActNight(h.seat)) {
    return null;
  }
  const turn = engine.currentNightTurn();
  if (!turn) return null;
  if (turn.action === 'mafia_unanimous') {
    if (engine.twoHumanMode) {
      const team = turn.city === CITY.NORTH ? 'A' : 'B';
      if (engine.viewingPlayer === team && engine.activeTeam === team) return 'enemy';
      return null;
    }
    if (h.role === ROLE.MAFIA && h.city === turn.city) return 'enemy';
    return null;
  }
  if (turn.seat !== seat) return null;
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
    const act = actingSeat();
    return act != null && seat !== act && validTargetsForHuman().some((p) => p.seat === seat);
  }
  if (mode === 'lynch') {
    const city = engine.twoHumanMode
      ? engine.viewingPlayer === 'A'
        ? CITY.NORTH
        : CITY.SOUTH
      : h.city;
    return engine._nomineeSet(city).has(seat);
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
    if (engine.twoHumanMode) {
      if (engine.controlledBy(p.seat) === engine.viewingPlayer) card.classList.add('you');
    } else if (p.seat === engine.humanSeat) card.classList.add('you');
    if (p.role === ROLE.DON) card.classList.add('don-icon');

    const turn = engine.currentNightTurn();
    if (turn?.seat === p.seat) card.classList.add('night-active');

    const shownRole = engine.twoHumanMode
      ? engine.visibleRoleFor(p.seat, engine.viewingPlayer)
      : p.role;
    const revealDeadRole = !p.alive;
    const hideRole = p.alive && !shownRole;
    const deadRole = revealDeadRole ? (DEAD_ROLE_NAME[p.role] || '') : '';
    const badge = deadRole || roleBadgeText(p);
    const avatar = avatarHtml(city, revealDeadRole ? p.role : shownRole, hideRole);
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
      ${deadRole ? `<span class="icon-role">${deadRole}</span>` : ''}
      ${badge && !deadRole ? `<span class="role-badge role-${shownRole || 'unknown'}">${badge}</span>` : deadRole ? `<span class="role-badge role-${p.role}">${deadRole}</span>` : '<span class="role-badge role-unknown">Соперник</span>'}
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
        const res = engine.twoHumanMode
          ? engine.nominateAsPlayer(engine.viewingPlayer, p.seat)
          : engine.nominate(h.seat, p.seat);
        if (!res.ok) alert(res.error);
        else render();
        return;
      }
      if (engine.phase === PHASE.DAY_VOTE && humanDayActionActive()) {
        if (!isValidPickTarget(p.seat)) return;
        const res = engine.twoHumanMode
          ? engine.castLynchVoteAsPlayer(engine.viewingPlayer, p.seat)
          : engine.castLynchVote(h.seat, p.seat);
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
    .filter(logEntryVisible)
    .slice(0, 30)
    .map((e) => `<li>${escapeHtml(e.text)}</li>`)
    .join('');
}

function renderRoleCard() {
  if (engine.twoHumanMode) {
    const id = engine.viewingPlayer;
    const title =
      id === 'A'
        ? `${TEAM[CITY.NORTH].emblem} Игрок A · красные Италии`
        : `${TEAM[CITY.SOUTH].emblem} Игрок B · чёрные Якудзы`;
    const roles =
      id === 'A'
        ? 'Север: путана, выстрел мафии, доктор, шериф — ваши ходы по 60 с.'
        : 'Юг: путана, выстрел мафии, доктор, шериф — ваши ходы по 60 с.';
    el.roleCard.innerHTML = `<h3>${title}</h3><p>${roles}</p><p class="small">Роли своей фракции видны только вам; у соперника — скрыты.</p>`;
    return;
  }
  const h = human();
  if (!h) return;
  el.roleCard.innerHTML = `
    <h3>${TEAM[h.city].emblem} ${TEAM[h.city].label}</h3>
    <p><strong>${ROLE_LABELS[h.role]}</strong> — ${ROLE_HELP[h.role]}</p>
  `;
}

function renderSheriff() {
  const h = human();
  const city = engine.twoHumanMode ? viewerOwnCity() : h?.city;
  const hasSheriff = engine.twoHumanMode
    ? engine.playersInCity(city).some((p) => p.role === ROLE.SHERIFF && p.controlledBy === engine.viewingPlayer)
    : h?.role === ROLE.SHERIFF;
  if (!hasSheriff) {
    el.sheriffBox.hidden = true;
    return;
  }
  el.sheriffBox.hidden = false;
  const r = engine.twoHumanMode ? engine.sheriffResultByCity?.[city] : engine.sheriffLastResult;
  if (!r) el.sheriffBox.textContent = 'Спросите про одного соперника. Ответ появится после рассвета и виден только вам.';
  else el.sheriffBox.textContent = `${r.name}: ${r.answer || (r.mafia ? SHERIFF_ANSWER_YES : SHERIFF_ANSWER_NO)}`;
}

function renderProstitute() {
  const h = human();
  if (!el.prostituteBox) return;
  const city = engine.twoHumanMode ? viewerOwnCity() : h?.city;
  const hasProstitute = engine.twoHumanMode
    ? engine.playersInCity(city).some((p) => p.role === ROLE.PROSTITUTE && p.controlledBy === engine.viewingPlayer)
    : h?.role === ROLE.PROSTITUTE;
  if (!hasProstitute) {
    el.prostituteBox.hidden = true;
    return;
  }
  el.prostituteBox.hidden = false;
  const r = engine.twoHumanMode ? engine.prostituteResultByCity?.[city] : engine.prostituteLastResult;
  if (!r) el.prostituteBox.textContent = 'Личный итог ночи появится на рассвете. (Только вы видите.)';
  else el.prostituteBox.textContent = `${formatProstitutePrivateLine(r)} (Только вы видите.)`;
}

function closeRoundSummaryAndAdvance() {
  if (engine.phase === PHASE.DAY_RESULT) {
    engine.advanceFromDayResult();
  }
  engine.roundSummary = null;
  phaseEndsAt = 0;
  render();
}

function roleLabelPublic(role) {
  return ROLE_LABELS[role] ?? role;
}

function formatRoundSummaryHtml(rs) {
  const viewer = engine.twoHumanMode ? engine.viewingPlayer : null;
  const myCity = engine.twoHumanMode ? viewerOwnCity() : null;
  const night = rs.night;
  const chunks = [];

  if (night) {
    const nightLines = [];
    for (const v of night.prostituteVisits || []) {
      nightLines.push(
        `${CITY_LABELS[v.city]}: путана ${escapeHtml(v.prostituteName)} посетила ${escapeHtml(v.targetName)}.`,
      );
    }
    for (const rev of night.prostituteTeamReveals || []) {
      if (myCity != null && rev.teamCity !== myCity) continue;
      nightLines.push(
        `Команда ${escapeHtml(CITY_LABELS[rev.teamCity])}: у путаны в гостях был ${escapeHtml(rev.guestName)} (${escapeHtml(rev.guestRoleLabel)}).`,
      );
    }
    const prostIntel = engine.twoHumanMode
      ? engine.prostituteResultByCity?.[myCity]
      : engine.prostituteLastResult;
    if (prostIntel && (viewer == null || engine.twoHumanMode || night.prostitutePrivatePlayer === viewer)) {
      nightLines.push(`Лично путане: ${escapeHtml(formatProstitutePrivateLine(prostIntel))}.`);
    }
    for (const shot of night.mafiaShots || []) {
      if (myCity != null && shot.city !== myCity) continue;
      if (shot.targetSeat != null) {
        nightLines.push(
          `${CITY_LABELS[shot.city]}: мафия — выстрел в ${escapeHtml(shot.targetName ?? '?')}.`,
        );
      } else {
        nightLines.push(`${CITY_LABELS[shot.city]}: мафия — холостой выстрел.`);
      }
    }
    for (const save of night.saves || []) {
      if (myCity != null && save.city !== myCity) continue;
      nightLines.push(
        `${CITY_LABELS[save.city]}: доктор ${escapeHtml(save.doctorName)} лечил ${escapeHtml(save.targetName)}.`,
      );
    }
    for (const block of night.shotPreventedByDoctor || []) {
      if (myCity != null && block.city !== myCity) continue;
      nightLines.push(`Спасение доктором: ${escapeHtml(block.targetName)}.`);
    }
    for (const block of night.shotPreventedByProstitute || []) {
      nightLines.push(
        `${CITY_LABELS[block.city]}: путана ${escapeHtml(block.prostituteName)} отменяет выстрел в гостя ${escapeHtml(block.targetName)} — оба живы.`,
      );
    }
    if (night.kills?.length) {
      for (const k of night.kills) {
        const from = (k.fromCities || []).map((c) => CITY_LABELS[c]).join(' и ');
        const suffix = k.prostitutePair === 'prostitute'
          ? ' — выстрел в путану, вместе с гостем'
          : k.prostitutePair === 'guest'
            ? ' — гибнет вместе с путаной'
            : from
              ? ` — выстрел из ${escapeHtml(from)}`
              : '';
        nightLines.push(
          `Погиб: ${escapeHtml(k.name)} (${escapeHtml(CITY_LABELS[k.city])}, ${escapeHtml(roleLabelPublic(k.role))})${suffix}.`,
        );
      }
    } else {
      nightLines.push('На рассвете без смертей от выстрелов.');
    }
    for (const sc of night.sheriffChecks || []) {
      if (viewer != null && sc.sheriffPlayer !== viewer) continue;
      nightLines.push(
        `Проверка шерифа: ${escapeHtml(sc.targetName)} — ${escapeHtml(sc.answer || (sc.mafia ? SHERIFF_ANSWER_YES : SHERIFF_ANSWER_NO))}. (Только шериф.)`,
      );
    }
    if (nightLines.length) {
      chunks.push('<h3>Ночь</h3><ul>' + nightLines.map((l) => `<li>${l}</li>`).join('') + '</ul>');
    }
  }

  const dayLines = [];
  for (const city of [CITY.NORTH, CITY.SOUTH]) {
    if (myCity != null && city !== myCity) continue;
    const rows = rs.nominationsByCity?.[city] || [];
    if (engine.cityWinner[city] && !rows.length) continue;
    for (const row of rows) {
      const target =
        row.targetSeat == null
          ? 'воздержался'
          : escapeHtml(row.targetName ?? '?');
      dayLines.push(
        `${CITY_LABELS[city]}: ${escapeHtml(row.voterName)} → ${target}.`,
      );
    }
  }
  for (const city of [CITY.NORTH, CITY.SOUTH]) {
    if (engine.cityWinner[city]) {
      dayLines.push(`${CITY_LABELS[city]}: город уже завершён — линч не проводился.`);
      continue;
    }
    const out = rs.lynchByCity?.[city];
    if (!out) continue;
    if (out.kind === 'executed') {
      dayLines.push(
        `Линч (${CITY_LABELS[city]}): казнён ${escapeHtml(out.name)} (${escapeHtml(roleLabelPublic(out.role))}).`,
      );
    } else if (out.kind === 'tie') {
      dayLines.push(`Линч (${CITY_LABELS[city]}): ничья — никто не уходит.`);
    } else if (out.kind === 'don_immune') {
      dayLines.push(`Линч (${CITY_LABELS[city]}): Дон ${escapeHtml(out.name)} неуязвим — казни нет.`);
    } else if (out.kind === 'no_vote') {
      dayLines.push(`Линч (${CITY_LABELS[city]}): казни нет.`);
    }
  }
  if (dayLines.length) {
    chunks.push('<h3>День</h3><ul>' + dayLines.map((l) => `<li>${l}</li>`).join('') + '</ul>');
  }

  return chunks.join('') || '<p>Нет записанных действий за круг.</p>';
}

function renderRoundSummaryOverlay() {
  const rs = engine.roundSummary;
  const show = rs && (engine.phase === PHASE.DAY_RESULT || engine.phase === PHASE.GAME_OVER);
  if (!el.roundSummary) return;
  if (!show) {
    el.roundSummary.hidden = true;
    return;
  }
  el.roundSummary.hidden = false;
  if (el.roundSummaryDay) el.roundSummaryDay.textContent = String(rs.dayNumber);
  if (el.roundSummaryBody) el.roundSummaryBody.innerHTML = formatRoundSummaryHtml(rs);
  if (el.roundSummaryContinue) {
    el.roundSummaryContinue.textContent =
      engine.phase === PHASE.DAY_RESULT ? 'Следующая ночь' : 'Закрыть';
  }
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
  const seat = actingSeat();
  const turn = engine.currentNightTurn();
  if (!h || !turn || seat == null) return [];
  if (turn.action === 'mafia_unanimous') {
    if (engine.twoHumanMode) {
      if (engine.controlledBy(seat) !== engine.viewingPlayer) return [];
    } else if (h.role !== ROLE.MAFIA || h.city !== turn.city || !engine.canActNight(seat)) return [];
    const other = h.city === CITY.NORTH ? CITY.SOUTH : CITY.NORTH;
    return engine.livingInCity(other).filter((p) => engine.canMafiaShootTarget(seat, p.seat));
  }
  if (turn.seat !== seat) return [];

  if (turn.action === 'prostitute') {
    return engine.livingPlayers().filter((p) => p.seat !== seat);
  }
  if (turn.action === 'doctor') {
    return engine.livingInCity(h.city).filter((p) => engine.canDoctorHealTarget(seat, p.seat));
  }
  if (turn.action === 'sheriff') {
    const other = h.city === CITY.NORTH ? CITY.SOUTH : CITY.NORTH;
    return engine.livingInCity(other).filter((p) => engine.canSheriffCheckTarget(seat, p.seat));
  }
  return [];
}

function renderPanel() {
  el.panel.innerHTML = '';
  if (
    engine.twoHumanMode &&
    engine.viewingPlayer !== engine.activeTeam &&
    (engine.phase === PHASE.DAY_NOMINATE || engine.phase === PHASE.DAY_VOTE)
  ) {
    el.panel.innerHTML = `<p>Сейчас ход <strong>команды ${engine.activeTeam}</strong>. Клики отключены.</p>`;
    return;
  }

  const seat = actingSeat();
  const h = seat != null ? engine.playerBySeat(seat) : human();
  if (!h && engine.twoHumanMode && engine.phase !== PHASE.GAME_OVER) {
    el.panel.innerHTML = '<p>Ваша фракция выбыла — можно смотреть оба города.</p>';
    return;
  }
  if (!h) return;

  if (engine.phase === PHASE.NIGHT) {
    const turn = engine.currentNightTurn();
    if (!turn) {
      el.panel.innerHTML = '<p>Подсчёт ночи…</p>';
      return;
    }
    const guestBlocked =
      (engine.twoHumanMode &&
        engine.seatsForPlayer(engine.viewingPlayer).some(
          (p) =>
            engine.isProstituteGuestTonight(p.seat) &&
            (turn.action === 'doctor_blocked' || turn.action === 'sheriff_blocked'),
        )) ||
      (!engine.twoHumanMode &&
        engine.isProstituteGuestTonight(h.seat) &&
        (turn.action === 'doctor_blocked' || turn.action === 'sheriff_blocked'));
    if (guestBlocked) {
      el.panel.innerHTML = '<p><strong>Вы гость путаны.</strong> Ночной ход пропущен до рассвета.</p>';
      return;
    }
    if (!humanNightActionActive()) {
      if (engine.twoHumanMode && engine.viewingPlayer !== engine.activeTeam) {
        el.panel.innerHTML = `<p>Сейчас ход <strong>команды ${engine.activeTeam}</strong>. Ваш экран ждёт — клики отключены.</p>`;
        return;
      }
      if (turn.action === 'mafia_unanimous') {
        el.panel.innerHTML = `<p>Голос мафии (${CITY_LABELS[turn.city]}): единогласная цель за ${NIGHT_TURN_SECONDS} с.</p>`;
      } else {
        const actor = engine.playerBySeat(turn.seat);
        el.panel.innerHTML = `<p>Сейчас ходит ${actor?.name} (${CITY_LABELS[actor?.city]}). Ждите своего хода или таймер.</p>`;
      }
      return;
    }
    const hint = {
      prostitute: 'Клик по любому живому. Выстрел в гостя — оба живы; выстрел в путану при госте — умирают оба. Блок роли; окно у чужой путаны.',
      mafia_unanimous: `Выстрел только в чужую команду. ${NIGHT_TURN_SECONDS} с.`,
      doctor: 'Клик по союзнику своего клана — лечение от выстрела (с учётом лимитов).',
      sheriff: 'Один вопрос приложению о чужой команде. Ответ: «Да, это мафия» или «Вы ошиблись: не мафия». Своих нельзя.',
    }[turn.action];
    el.panel.innerHTML = `<p>${hint ?? 'Ночной ход.'}</p>`;
    if (selectedTarget != null) {
      const t = engine.playerBySeat(selectedTarget);
      const ok = document.createElement('button');
      ok.type = 'button';
      ok.className = 'primary';
      ok.textContent = `Подтвердить: ${t?.name}`;
      ok.addEventListener('click', () => {
        const act = actingSeat();
        let res;
        if (turn.action === 'prostitute') res = engine.submitProstitute(act, selectedTarget);
        else if (turn.action === 'mafia_unanimous') {
          res = engine.twoHumanMode
            ? engine.submitMafiaVoteAsPlayer(engine.viewingPlayer, selectedTarget)
            : engine.submitMafiaVote(act, selectedTarget);
        } else if (turn.action === 'doctor') res = engine.submitDoctor(act, selectedTarget);
        else if (turn.action === 'sheriff') res = engine.submitSheriff(act, selectedTarget);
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

  const city = engine.twoHumanMode
    ? engine.viewingPlayer === 'A'
      ? CITY.NORTH
      : CITY.SOUTH
    : h.city;

  if (engine.phase === PHASE.DAY_NOMINATE && humanDayActionActive() && !engine.cityWinner[city]) {
    const wrap = document.createElement('div');
    wrap.className = 'target-grid';
    const enemyCity = city === CITY.NORTH ? CITY.SOUTH : CITY.NORTH;
    const rep = engine.representativeSeat(engine.viewingPlayer);
    const pool = engine.livingInCity(enemyCity).filter((p) => engine.canNominateTarget(rep, p.seat));
    for (const p of pool) {
      const btn = document.createElement('button');
      btn.textContent = p.name;
      btn.addEventListener('click', () => {
        const res = engine.twoHumanMode
          ? engine.nominateAsPlayer(engine.viewingPlayer, p.seat)
          : engine.nominate(h.seat, p.seat);
        if (!res.ok) alert(res.error);
        else render();
      });
      wrap.appendChild(btn);
    }
    const skip = document.createElement('button');
    skip.textContent = 'Не выдвигать';
    skip.addEventListener('click', () => {
      const res = engine.twoHumanMode
        ? engine.nominateAsPlayer(engine.viewingPlayer, null)
        : engine.nominate(h.seat, null);
      if (res && !res.ok) alert(res.error);
      else render();
    });
    el.panel.appendChild(wrap);
    el.panel.appendChild(skip);
    return;
  }

  if (engine.phase === PHASE.DAY_VOTE && humanDayActionActive() && !engine.cityWinner[city]) {
    const nominees = [...engine._nomineeSet(city)];
    const wrap = document.createElement('div');
    wrap.className = 'target-grid';
    for (const s of nominees) {
      const p = engine.playerBySeat(s);
      const btn = document.createElement('button');
      btn.textContent = p.name;
      btn.addEventListener('click', () => {
        const res = engine.twoHumanMode
          ? engine.castLynchVoteAsPlayer(engine.viewingPlayer, s)
          : engine.castLynchVote(h.seat, s);
        if (!res.ok) alert(res.error);
        else render();
      });
      wrap.appendChild(btn);
    }
    const abstain = document.createElement('button');
    abstain.textContent = 'Воздержаться';
    abstain.addEventListener('click', () => {
      const res = engine.twoHumanMode
        ? engine.castLynchVoteAsPlayer(engine.viewingPlayer, null)
        : engine.castLynchVote(h.seat, null);
      if (res && !res.ok) alert(res.error);
      else render();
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
    if (!viewerSeesCity(save.city)) continue;
    parts.push(`Доктор (${CITY_LABELS[save.city]}): лечил ${save.targetName}.`);
  }
  for (const v of s.prostituteVisits) {
    parts.push(`Путана (${CITY_LABELS[v.city]}): посетила ${v.targetName}.`);
  }
  for (const rev of s.prostituteTeamReveals || []) {
    if (!viewerSeesCity(rev.teamCity)) continue;
    parts.push(
      `У путаны в гостях: ${rev.guestName} (${rev.guestRoleLabel}).`,
    );
  }
  const h = human();
  if (h?.role === ROLE.PROSTITUTE && engine.prostituteLastResult) {
    parts.push(`Ваш итог: ${formatProstitutePrivateLine(engine.prostituteLastResult)}.`);
  }
  const sheriffCity = engine.twoHumanMode ? viewerOwnCity() : h?.city;
  const sheriffResult = engine.twoHumanMode
    ? engine.sheriffResultByCity?.[sheriffCity]
    : engine.sheriffLastResult;
  if (sheriffResult && (engine.twoHumanMode || h?.role === ROLE.SHERIFF)) {
    parts.push(
      `Ваша проверка: ${sheriffResult.name} — ${sheriffResult.answer || (sheriffResult.mafia ? SHERIFF_ANSWER_YES : SHERIFF_ANSWER_NO)}.`,
    );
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
  if (!engine.lobbyReady.A || !engine.lobbyReady.B) return;
  engine.startGameTwoHuman();
  selectedTarget = null;
  phaseEndsAt = 0;
  render();
});

if (el.readyA) {
  el.readyA.addEventListener('click', () => {
    engine.lobbyReady.A = !engine.lobbyReady.A;
    renderLobby();
  });
}
if (el.readyB) {
  el.readyB.addEventListener('click', () => {
    engine.lobbyReady.B = !engine.lobbyReady.B;
    renderLobby();
  });
}
if (el.viewSwitch) {
  el.viewSwitch.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-view]');
    if (!btn) return;
    setViewingPlayer(btn.dataset.view);
  });
}

el.skipBtn.addEventListener('click', skipPhase);
el.rematchBtn.addEventListener('click', resetToLobby);
if (el.roundSummaryContinue) {
  el.roundSummaryContinue.addEventListener('click', () => {
    closeRoundSummaryAndAdvance();
  });
}

resetToLobby();