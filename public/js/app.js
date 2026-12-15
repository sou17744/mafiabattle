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
  NIGHT_TURN_SECONDS,
  SHERIFF_ANSWER_YES,
  SHERIFF_ANSWER_NO,
  SIDE,
  PLAYERS_PER_CITY,
} from './constants.js?v=47';

const TOKEN_KEY = 'mafia.seatToken';

function newSeatToken() {
  // randomUUID() exists only on https and localhost. This page is served over http.
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function loadToken() {
  const valid = /^[A-Za-z0-9_-]{8,80}$/;
  try {
    let token = localStorage.getItem(TOKEN_KEY);
    if (!token || !valid.test(token)) {
      token = newSeatToken();
      localStorage.setItem(TOKEN_KEY, token);
    }
    return token;
  } catch {
    return newSeatToken();
  }
}

let socket = null;
let replaced = false;

function netSend(payload) {
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
  }
}

function actionResult(action, targetSeat) {
  netSend({ type: 'action', action, targetSeat: targetSeat ?? null });
  return { ok: true };
}

const engine = {
  twoHumanMode: true,
  viewingPlayer: null,
  activeTeam: null,
  phase: PHASE.LOBBY,
  dayNumber: 0,
  players: [],
  humanSeat: null,
  donSeatByCity: { [CITY.NORTH]: null, [CITY.SOUTH]: null },
  nightTurnIndex: 0,
  _turn: null,
  log: [],
  dawnDeaths: [],
  dawnNightSummary: null,
  sheriffLastResult: null,
  sheriffResultByCity: { [CITY.NORTH]: null, [CITY.SOUTH]: null },
  prostituteLastResult: null,
  prostituteResultByCity: { [CITY.NORTH]: null, [CITY.SOUTH]: null },
  cityWinner: { [CITY.NORTH]: null, [CITY.SOUTH]: null },
  winner: null,
  winnerReason: '',
  roundSummary: null,
  pendingHandoff: null,
  counts: {
    [CITY.NORTH]: { black: 0, red: 0 },
    [CITY.SOUTH]: { black: 0, red: 0 },
  },
  nominees: { [CITY.NORTH]: [], [CITY.SOUTH]: [] },
  canAct: false,
  canSkip: false,
  validTargetSeats: new Set(),
  _actingSeat: null,
  _representativeSeat: null,
  yourSeat: null,
  seats: {
    A: { taken: false, connected: false },
    B: { taken: false, connected: false },
  },
  refused: null,
  started: false,
  remainingMs: null,
  turnKey: '',
  currentNightTurn() {
    return this._turn;
  },
  playerBySeat(seat) {
    return this.players.find((p) => p.seat === seat) ?? null;
  },
  playersInCity(city) {
    return this.players.filter((p) => p.city === city);
  },
  livingInCity(city) {
    return this.playersInCity(city).filter((p) => p.alive);
  },
  livingPlayers() {
    return this.players.filter((p) => p.alive);
  },
  controlledBy(seat) {
    return this.playerBySeat(seat)?.controlledBy ?? null;
  },
  visibleRoleFor(seat) {
    return this.playerBySeat(seat)?.role ?? null;
  },
  livingBlackCount(city) {
    return this.counts[city]?.black ?? 0;
  },
  livingRedCount(city) {
    return this.counts[city]?.red ?? 0;
  },
  actingSeatForPlayer(id) {
    return id === this.viewingPlayer ? this._actingSeat : null;
  },
  representativeSeat(id) {
    return id === this.viewingPlayer ? this._representativeSeat : null;
  },
  viewerActsNight() {
    return this.phase === PHASE.NIGHT && this.canAct;
  },
  canActNight() {
    return this.canAct;
  },
  humanCity() {
    return this.viewingPlayer === 'B' ? CITY.SOUTH : CITY.NORTH;
  },
  canMafiaShootTarget(_actor, target) {
    return this.validTargetSeats.has(target);
  },
  canDoctorHealTarget(_actor, target) {
    return this.validTargetSeats.has(target);
  },
  canSheriffCheckTarget(_actor, target) {
    return this.validTargetSeats.has(target);
  },
  canNominateTarget(_actor, target) {
    return target == null || this.validTargetSeats.has(target);
  },
  _nomineeSet(city) {
    return new Set(this.nominees[city] || []);
  },
  seatsForPlayer() {
    return [];
  },
  isProstituteGuestTonight() {
    return false;
  },
  clearPendingHandoff() {
    this.pendingHandoff = null;
  },
  submitProstitute(_seat, target) {
    return actionResult('prostitute', target);
  },
  submitDoctor(_seat, target) {
    return actionResult('doctor', target);
  },
  submitSheriff(_seat, target) {
    return actionResult('sheriff', target);
  },
  submitMafiaVoteAsPlayer(_id, target) {
    return actionResult('mafia', target);
  },
  nominateAsPlayer(_id, target) {
    return actionResult('nominate', target);
  },
  castLynchVoteAsPlayer(_id, target) {
    return actionResult('lynch', target);
  },
};

let phaseEndsAt = 0;
let timerId = null;
let selectedTarget = null;
let lastNightHintKey = '';
let lastHandoffShown = '';
let dismissedHandoff = '';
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

function startDisplayCountdown() {
  clearTimer();
  const tick = () => {
    const left = Math.max(0, Math.ceil((phaseEndsAt - Date.now()) / 1000));
    const label = `${left} с`;
    el.timer.textContent = label;
    if (el.nightPromptTimer && !el.nightPrompt.hidden) el.nightPromptTimer.textContent = label;
    if (left <= 0) clearTimer();
  };
  tick();
  timerId = setInterval(tick, 200);
}

function skipPhase() {
  if (!engine.canSkip) return;
  netSend({ type: 'action', action: 'skip' });
}

function opponentTurnLocked() {
  return Boolean(
    engine.yourSeat &&
      engine.activeTeam &&
      engine.yourSeat !== engine.activeTeam &&
      (engine.phase === PHASE.NIGHT ||
        engine.phase === PHASE.DAY_NOMINATE ||
        engine.phase === PHASE.DAY_VOTE),
  );
}

/** Toggles body.phase-theme--night | phase-theme--day from engine.phase (NIGHT = dark). */
function syncPhaseTheme() {
  const night = engine.phase === PHASE.NIGHT;
  document.body.classList.toggle('phase-theme--night', night);
  document.body.classList.toggle('phase-theme--day', !night);
}

function renderLobby() {
  const mine = engine.yourSeat;
  const seats = engine.seats || {};
  if (el.readyA) {
    el.readyA.classList.toggle('selected', mine === 'A');
    el.readyA.disabled = Boolean(engine.refused) || (seats.A?.taken && mine !== 'A');
    el.readyB.classList.toggle('selected', mine === 'B');
    el.readyB.disabled = Boolean(engine.refused) || (seats.B?.taken && mine !== 'B');
  }
  if (el.lobbyStatus) {
    if (engine.refused) {
      el.lobbyStatus.textContent = engine.refused;
    } else if (!mine) {
      el.lobbyStatus.textContent = 'Подключение к партии…';
    } else {
      const other = mine === 'A' ? 'B' : 'A';
      const who = mine === 'A' ? 'Вы — игрок A, красные Италии' : 'Вы — игрок B, чёрные Якудзы';
      el.lobbyStatus.textContent = seats[other]?.connected
        ? `${who}. Второй игрок на связи — можно начинать.`
        : `${who}. Ждём второго игрока за другим компьютером.`;
    }
  }
  const bothOnline = seats.A?.connected && seats.B?.connected;
  el.startBtn.disabled = !bothOnline || !mine || Boolean(engine.refused);
}

function render() {
  syncPhaseTheme();
  if (engine.phase === PHASE.LOBBY) {
    el.gameOver.hidden = true;
    el.lobby.hidden = false;
    document.getElementById('main-game').hidden = true;
    if (el.viewSwitch) el.viewSwitch.hidden = true;
    if (el.skipBtn) el.skipBtn.disabled = true;
    renderLobby();
    return;
  }

  el.lobby.hidden = true;
  document.getElementById('main-game').hidden = false;
  el.gameOver.hidden =
    engine.phase !== PHASE.GAME_OVER || Boolean(engine.roundSummary);
  if (el.viewSwitch) el.viewSwitch.hidden = true;
  if (el.skipBtn) el.skipBtn.disabled = !engine.canSkip;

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
  renderDawnSheriffPrompt();
}

function nightPromptCopy(turn) {
  if (turn.action === 'mafia_unanimous') {
    return {
      who: `Мафия · ${TEAM[turn.city].label}`,
      task: `Выстрел команды только в чужую команду. Своих выбрать нельзя. ${NIGHT_TURN_SECONDS} с.`,
    };
  }
  const team = TEAM[turn.city]?.label ?? '';
  if (turn.action === 'doctor_blocked' || turn.action === 'sheriff_blocked') {
    return {
      who: turn.action === 'doctor_blocked' ? `Доктор · ${team}` : `Шериф · ${team}`,
      task: 'Вы гость путаны — ночной ход пропущен.',
    };
  }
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
  const raw = engine.twoHumanMode ? engine.pendingHandoff : null;
  const msg = raw && raw === dismissedHandoff ? null : raw;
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
      dismissedHandoff = msg;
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
  const actor = turn.seat != null ? engine.playerBySeat(turn.seat) : null;
  const whoLine = actor ? `Сейчас ход: ${who} — ${actor.name}` : who;
  el.nightPromptWho.textContent = whoLine;
  const waiting = engine.yourSeat && engine.yourSeat !== engine.activeTeam;
  el.nightPromptTask.textContent = waiting
    ? 'Ход другой команды. Этот экран ждёт, клики отключены.'
    : task;
}

let countdownKey = '';

function renderTimers() {
  if (engine.phase === PHASE.NIGHT) {
    renderNightPrompt();
    const turn = engine.currentNightTurn();
    if (turn) {
      const actor = turn.seat != null ? engine.playerBySeat(turn.seat) : null;
      el.nightTurn.textContent =
        turn.action === 'mafia_unanimous' || !actor
          ? nightPromptCopy(turn).who
          : `${actor.name}: ${nightPromptCopy(turn).who}`;
    } else {
      renderNightPrompt();
      el.nightTurn.textContent = 'Ночь завершается…';
      if (el.nightPromptTimer) el.nightPromptTimer.textContent = '—';
    }
  } else {
    if (engine.phase === PHASE.DAWN) renderDawnSheriffPrompt();
    else if (el.nightPrompt) el.nightPrompt.hidden = true;
    el.nightTurn.textContent = '';
  }

  if (engine.remainingMs == null) {
    clearTimer();
    phaseEndsAt = 0;
    countdownKey = '';
    if (engine.phase !== PHASE.NIGHT) el.timer.textContent = '';
    return;
  }
  if (engine.turnKey !== countdownKey || !phaseEndsAt) {
    countdownKey = engine.turnKey;
    phaseEndsAt = Date.now() + engine.remainingMs;
    startDisplayCountdown();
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
    if (turn?.seat != null && turn.seat === p.seat) card.classList.add('night-active');
    if (opponentTurnLocked()) card.classList.add('turn-locked');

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

    if (opponentTurnLocked()) card.disabled = true;

    card.addEventListener('click', () => {
      if (opponentTurnLocked()) return;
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
    netSend({ type: 'action', action: 'advance' });
    return;
  }
  engine.roundSummary = null;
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

function applyState(msg) {
  const prevKey = engine.turnKey;
  engine.refused = null;
  engine.yourSeat = msg.yourSeat;
  engine.viewingPlayer = msg.yourSeat;
  engine.started = Boolean(msg.started);
  engine.seats = msg.seats;
  engine.activeTeam = msg.activeTeam;
  engine.phase = msg.phase;
  engine.dayNumber = msg.dayNumber;
  engine.players = msg.players || [];
  engine.donSeatByCity = msg.donSeatByCity;
  engine.nightTurnIndex = msg.nightTurnIndex;
  engine._turn = msg.currentNightTurn;
  engine.log = msg.log || [];
  engine.dawnDeaths = msg.dawnDeaths || [];
  engine.dawnNightSummary = msg.dawnNightSummary;
  engine.sheriffResultByCity = msg.sheriffResultByCity || {
    [CITY.NORTH]: null,
    [CITY.SOUTH]: null,
  };
  engine.prostituteResultByCity = msg.prostituteResultByCity || {
    [CITY.NORTH]: null,
    [CITY.SOUTH]: null,
  };
  engine.cityWinner = msg.cityWinner;
  engine.winner = msg.winner;
  engine.winnerReason = msg.winnerReason || '';
  engine.roundSummary = msg.roundSummary;
  engine.pendingHandoff = msg.pendingHandoff;
  engine.counts = msg.counts;
  engine.nominees = msg.nominees || { [CITY.NORTH]: [], [CITY.SOUTH]: [] };
  engine.canAct = Boolean(msg.canAct);
  engine.canSkip = Boolean(msg.canSkip);
  engine.validTargetSeats = new Set(msg.validTargets || []);
  engine._actingSeat = msg.actingSeat ?? null;
  engine._representativeSeat = msg.representativeSeat ?? null;
  engine.remainingMs = msg.remainingMs;
  engine.turnKey = msg.turnKey || '';
  if (msg.turnKey !== prevKey) selectedTarget = null;
  render();
}

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  socket = new WebSocket(`${proto}://${location.host}/ws`);
  socket.addEventListener('open', () => {
    try {
      netSend({ type: 'hello', token: loadToken() });
    } catch {
      if (el.lobbyStatus) {
        el.lobbyStatus.textContent = 'Не удалось создать жетон места. Обновите страницу.';
      }
    }
  });
  socket.addEventListener('message', (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg.type === 'state') applyState(msg);
    else if (msg.type === 'refused') {
      engine.refused = msg.reason || 'Подключение отклонено';
      engine.phase = PHASE.LOBBY;
      engine.yourSeat = null;
      engine.viewingPlayer = null;
      render();
    } else if (msg.type === 'replaced') {
      replaced = true;
      engine.refused = msg.reason || 'Это место открыто в другом окне.';
      engine.phase = PHASE.LOBBY;
      render();
    } else if (msg.type === 'error' && msg.message) {
      alert(msg.message);
    }
  });
  socket.addEventListener('close', () => {
    if (replaced) return;
    setTimeout(connect, 1000);
  });
}

el.startBtn.addEventListener('click', () => {
  netSend({ type: 'action', action: 'start' });
});

if (el.readyA) {
  el.readyA.addEventListener('click', () => {
    if (engine.yourSeat !== 'A') netSend({ type: 'claim', seat: 'A' });
  });
}
if (el.readyB) {
  el.readyB.addEventListener('click', () => {
    if (engine.yourSeat !== 'B') netSend({ type: 'claim', seat: 'B' });
  });
}

el.skipBtn.addEventListener('click', skipPhase);
el.rematchBtn.addEventListener('click', () => {
  netSend({ type: 'action', action: 'rematch' });
});
if (el.roundSummaryContinue) {
  el.roundSummaryContinue.addEventListener('click', () => {
    closeRoundSummaryAndAdvance();
  });
}

render();
connect();