import {
  CITY_NAME,
  ROLE,
  ROLE_LABELS,
  ROLE_HELP,
  PHASE,
  PHASE_LABELS,
  PHASE_DURATIONS,
  SIDE,
  roleSide,
  CHAIR_COST,
} from './constants.js';
import { GameEngine } from './game-engine.js';
import {
  runAllBotNightActions,
  runAllBotChairBuys,
  runAllBotNominations,
  runAllBotLynchVotes,
} from './bots.js';

const engine = new GameEngine();

let phaseEndsAt = 0;
let timerId = null;
let selectedTarget = null;
let autoAdvancing = false;

const el = {
  phase: document.getElementById('phase-label'),
  timer: document.getElementById('phase-timer'),
  donHeader: document.getElementById('don-header'),
  counts: document.getElementById('counts'),
  seats: document.getElementById('seats'),
  log: document.getElementById('log'),
  panel: document.getElementById('action-panel'),
  roleCard: document.getElementById('role-card'),
  sheriffBox: document.getElementById('sheriff-result'),
  gameOver: document.getElementById('game-over'),
  lobby: document.getElementById('lobby'),
  startBtn: document.getElementById('start-btn'),
  skipBtn: document.getElementById('skip-phase-btn'),
  rematchBtn: document.getElementById('rematch-btn'),
};

function human() {
  return engine.playerBySeat(engine.humanSeat);
}

function startPhaseTimer(phase) {
  clearInterval(timerId);
  const dur = PHASE_DURATIONS[phase];
  if (!dur) {
    el.timer.textContent = '';
    return;
  }
  phaseEndsAt = Date.now() + dur * 1000;
  const tick = () => {
    const left = Math.max(0, Math.ceil((phaseEndsAt - Date.now()) / 1000));
    el.timer.textContent = `${left} с`;
    if (left <= 0) onPhaseTimeout();
  };
  tick();
  timerId = setInterval(tick, 250);
}

function onPhaseTimeout() {
  clearInterval(timerId);
  switch (engine.phase) {
    case PHASE.NIGHT:
      runAllBotNightActions(engine);
      finishNight();
      break;
    case PHASE.DAWN:
      engine.advanceFromDawn();
      render();
      break;
    case PHASE.TEAM_TALK:
      engine.beginDayNominate();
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
      finishLynch();
      break;
    case PHASE.DAY_RESULT:
      engine.advanceFromDayResult();
      render();
      break;
    default:
      break;
  }
}

function skipPhase() {
  phaseEndsAt = 0;
  onPhaseTimeout();
}

function finishNight() {
  if (autoAdvancing) return;
  autoAdvancing = true;
  runAllBotNightActions(engine);
  for (const p of engine.livingPlayers()) {
    if (p.role === ROLE.CIVILIAN) engine.markNightIdle(p.seat);
  }
  engine.resolveNight();
  autoAdvancing = false;
  render();
}

function finishLynch() {
  if (autoAdvancing) return;
  autoAdvancing = true;
  runAllBotLynchVotes(engine);
  engine.resolveLynch();
  autoAdvancing = false;
  render();
}

function resetToLobby() {
  clearInterval(timerId);
  timerId = null;
  phaseEndsAt = 0;
  autoAdvancing = false;
  selectedTarget = null;
  engine.reset();

  el.gameOver.hidden = true;
  el.lobby.hidden = false;
  document.getElementById('main-game').hidden = true;

  el.phase.textContent = '';
  el.timer.textContent = '';
  el.donHeader.textContent = '';
  el.counts.textContent = '';
  el.seats.innerHTML = '';
  el.log.innerHTML = '';
  el.panel.innerHTML = '';
  el.roleCard.innerHTML = '';
  el.sheriffBox.hidden = true;
  el.sheriffBox.textContent = '';
  document.getElementById('game-over-text').innerHTML = '';

  el.startBtn.disabled = true;
  delete el.startBtn.dataset.seat;

  renderLobby();
}

function renderLobby() {
  const grid = document.getElementById('seat-pick');
  grid.innerHTML = '';
  for (let i = 0; i < 9; i++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'seat-pick-btn';
    btn.textContent = `Место ${i + 1}`;
    btn.addEventListener('click', () => {
      [...grid.querySelectorAll('button')].forEach((b) => b.classList.remove('selected'));
      btn.classList.add('selected');
      el.startBtn.disabled = false;
      el.startBtn.dataset.seat = String(i);
    });
    grid.appendChild(btn);
  }
}

function showLobbyChrome() {
  el.gameOver.hidden = true;
  el.lobby.hidden = false;
  document.getElementById('main-game').hidden = true;
}

function render() {
  if (engine.phase === PHASE.LOBBY) {
    showLobbyChrome();
    return;
  }

  el.lobby.hidden = true;
  document.getElementById('main-game').hidden = false;
  el.gameOver.hidden = engine.phase !== PHASE.GAME_OVER;

  const snap = engine.snapshot();
  const don = engine.playerBySeat(engine.donSeat);

  el.phase.textContent = `${PHASE_LABELS[engine.phase]} · День ${engine.dayNumber}`;
  el.donHeader.textContent = `Дон города ${CITY_NAME}: ${don?.name ?? '—'}`;
  el.counts.textContent = `Живые: чёрные ${engine.livingBlackCount()} / красные ${engine.livingRedCount()}`;

  renderSeats();
  renderLog();
  renderRoleCard();
  renderSheriff();
  renderPanel();
  renderGameOver();

  if (engine.phase !== PHASE.GAME_OVER && PHASE_DURATIONS[engine.phase]) {
    if (!phaseEndsAt || phaseEndsAt < Date.now()) startPhaseTimer(engine.phase);
  } else {
    clearInterval(timerId);
    el.timer.textContent = '';
  }

  if (engine.phase === PHASE.NIGHT) {
    runAllBotNightActions(engine);
    if (engine.allNightActionsResolved()) {
      setTimeout(() => {
        if (engine.phase === PHASE.NIGHT) finishNight();
      }, 400);
    }
  }

  if (engine.phase === PHASE.TEAM_TALK) {
    runAllBotChairBuys(engine);
  }

  if (engine.phase === PHASE.DAY_NOMINATE) {
    runAllBotNominations(engine);
  }

  if (engine.phase === PHASE.DAY_VOTE) {
    const allVoted = engine.livingPlayers().every((p) => {
      if (p.chairRentedBy != null) return true;
      return engine.lynchVotes[p.seat] !== undefined;
    });
    if (allVoted) {
      setTimeout(() => {
        if (engine.phase === PHASE.DAY_VOTE) finishLynch();
      }, 400);
    }
  }
}

function renderSeats() {
  el.seats.innerHTML = '';
  const h = human();
  for (const p of engine.players) {
    const card = document.createElement('div');
    card.className = 'seat-card';
    if (!p.alive) card.classList.add('dead');
    if (p.seat === engine.humanSeat) card.classList.add('you');
    if (p.seat === engine.donSeat) card.classList.add('don');

    const side = roleSide(p.role);
    const vis = engine.visibleRoleFor(p.seat, engine.humanSeat);
    const roleText = vis ? ROLE_LABELS[vis] : '???';
    const sideLabel = !p.alive || vis ? (side === SIDE.BLACK ? 'чёрный' : 'красный') : '';

    let chair = '';
    if (p.chairRentedBy != null) {
      const buyer = engine.playerBySeat(p.chairRentedBy);
      chair = `<p class="chair-tag">${buyer?.name} на стуле</p>`;
    }

    card.innerHTML = `
      <div class="seat-num">${p.seat + 1}</div>
      <p class="seat-name">${p.name}${p.seat === engine.donSeat ? ' ★' : ''}</p>
      <p class="seat-meta">${p.alive ? 'жив' : 'мёртв'} · ${roleText}${sideLabel ? ` (${sideLabel})` : ''}</p>
      <p class="tokens">${p.alive ? `🪙 ${p.tokens}` : ''}</p>
      ${chair}
    `;
    el.seats.appendChild(card);
  }
}

function renderLog() {
  el.log.innerHTML = engine.log
    .slice(0, 25)
    .map((e) => `<li>${escapeHtml(e.text)}</li>`)
    .join('');
}

function renderRoleCard() {
  const h = human();
  if (!h) return;
  const vis = ROLE_LABELS[h.role];
  el.roleCard.innerHTML = `
    <h3>Ваша роль: ${vis}</h3>
    <p>${ROLE_HELP[h.role]}</p>
    <p class="tokens-line">Жетоны: ${h.tokens}</p>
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
  if (!r) {
    el.sheriffBox.textContent = 'Результат проверки появится после рассвета.';
  } else if (r.blocked) {
    el.sheriffBox.textContent = 'Прошлой ночью вас заблокировали — ответа нет.';
  } else {
    el.sheriffBox.textContent = `Проверка: ${r.name} — ${r.color}. (Только вы видите это.)`;
  }
}

function renderGameOver() {
  if (engine.phase !== PHASE.GAME_OVER) return;
  const h = human();
  const teamWin =
    engine.winner === SIDE.RED
      ? 'Красные очистили город Север!'
      : 'Чёрные взяли перевес — город пал!';
  const personal =
    h && ((engine.winner === SIDE.RED && roleSide(h.role) === SIDE.RED) ||
      (engine.winner === SIDE.BLACK && roleSide(h.role) === SIDE.BLACK))
      ? 'Личный значок: победа вашей стороны.'
      : 'Личный значок: поражение вашей стороны.';
  document.getElementById('game-over-text').innerHTML = `
    <p class="big">${teamWin}</p>
    <p>${escapeHtml(engine.winnerReason)}</p>
    <p class="small">${personal}</p>
  `;
}

function livingTargetButtons(excludeSelf, filterFn) {
  const wrap = document.createElement('div');
  wrap.className = 'target-grid';
  for (const p of engine.livingPlayers()) {
    if (excludeSelf && p.seat === engine.humanSeat) continue;
    if (filterFn && !filterFn(p)) continue;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = p.name;
    btn.classList.toggle('selected', selectedTarget === p.seat);
    btn.addEventListener('click', () => {
      selectedTarget = p.seat;
      renderPanel();
    });
    wrap.appendChild(btn);
  }
  return wrap;
}

function renderPanel() {
  selectedTarget = selectedTarget;
  el.panel.innerHTML = '';
  const h = human();
  if (!h?.alive && engine.phase !== PHASE.LOBBY && engine.phase !== PHASE.GAME_OVER) {
    el.panel.innerHTML = '<p>Вы мертвы — наблюдайте. Фаза идёт по таймеру.</p>';
    return;
  }

  const phase = engine.phase;

  if (phase === PHASE.NIGHT && h?.alive) {
    el.panel.appendChild(Object.assign(document.createElement('p'), { textContent: 'Выберите цель ночного действия:' }));
    let filter = null;
    let excludeSelf = false;
    let submit = null;

    if (h.role === ROLE.PROSTITUTE) {
      excludeSelf = true;
      submit = () => engine.submitProstitute(h.seat, selectedTarget);
    } else if (h.role === ROLE.MAFIA || h.role === ROLE.DON) {
      filter = (p) => roleSide(p.role) === SIDE.RED;
      submit = () => engine.submitMafiaVote(h.seat, selectedTarget);
    } else if (h.role === ROLE.DOCTOR) {
      submit = () => engine.submitDoctor(h.seat, selectedTarget);
    } else if (h.role === ROLE.SHERIFF) {
      submit = () => engine.submitSheriff(h.seat, selectedTarget);
    } else {
      el.panel.innerHTML = '<p>Мирная ночь — ждите рассвета.</p>';
      return;
    }

    if (engine.nightSubmitted.has(h.seat)) {
      el.panel.innerHTML = '<p>Действие отправлено. Ждите остальных.</p>';
      return;
    }

    el.panel.appendChild(livingTargetButtons(excludeSelf, filter));
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'primary';
    ok.textContent = 'Подтвердить';
    ok.addEventListener('click', () => {
      const res = submit();
      if (!res.ok) alert(res.error);
      else render();
    });
    el.panel.appendChild(ok);
    return;
  }

  if (phase === PHASE.TEAM_TALK && h?.alive) {
    el.panel.appendChild(
      Object.assign(document.createElement('p'), {
        textContent: `Аренда стула: ${CHAIR_COST} жетона. Голос жертвы на казни копирует ваш. Не больше 2 аренд за день. Свой стул нельзя.`,
      }),
    );
    el.panel.appendChild(
      livingTargetButtons(true, (p) => p.chairRentedBy == null),
    );
    const buy = document.createElement('button');
    buy.type = 'button';
    buy.className = 'primary';
    buy.textContent = 'Купить стул';
    buy.addEventListener('click', () => {
      const res = engine.buyChair(h.seat, selectedTarget);
      if (!res.ok) alert(res.error);
      else render();
    });
    el.panel.appendChild(buy);
    return;
  }

  if (phase === PHASE.DAY_NOMINATE && h?.alive) {
    if (engine.nominations[h.seat] !== undefined) {
      el.panel.innerHTML = '<p>Выдвижение отправлено.</p>';
      return;
    }
    el.panel.appendChild(
      Object.assign(document.createElement('p'), {
        textContent:
          engine.dayNumber === 1
            ? 'Выдвиньте одного кандидата (Дона нельзя в день 1) или пропустите.'
            : 'Выдвиньте одного кандидата или пропустите.',
      }),
    );
    const grid = livingTargetButtons(false, (p) => engine.dayNumber !== 1 || p.seat !== engine.donSeat);
    el.panel.appendChild(grid);
    const skip = document.createElement('button');
    skip.textContent = 'Не выдвигать';
    skip.addEventListener('click', () => {
      engine.nominate(h.seat, null);
      render();
    });
    const ok = document.createElement('button');
    ok.className = 'primary';
    ok.textContent = 'Выдвинуть';
    ok.addEventListener('click', () => {
      const res = engine.nominate(h.seat, selectedTarget);
      if (!res.ok) alert(res.error);
      else render();
    });
    el.panel.appendChild(skip);
    el.panel.appendChild(ok);
    return;
  }

  if (phase === PHASE.DAY_VOTE && h?.alive) {
    if (h.chairRentedBy != null) {
      const buyer = engine.playerBySeat(h.chairRentedBy);
      el.panel.innerHTML = `<p>Ваш голос копирует ${buyer?.name} (аренда стула).</p>`;
      return;
    }
    if (engine.lynchVotes[h.seat] !== undefined) {
      el.panel.innerHTML = '<p>Голос отправлен.</p>';
      return;
    }
    const nominees = [...new Set(Object.values(engine.nominations).filter((v) => v != null))];
    el.panel.appendChild(Object.assign(document.createElement('p'), { textContent: 'Голос за казнь:' }));
    if (nominees.length) {
      const wrap = document.createElement('div');
      wrap.className = 'target-grid';
      for (const s of nominees) {
        const p = engine.playerBySeat(s);
        const btn = document.createElement('button');
        btn.textContent = p.name;
        btn.addEventListener('click', () => {
          selectedTarget = s;
        });
        wrap.appendChild(btn);
      }
      el.panel.appendChild(wrap);
    }
    const abstain = document.createElement('button');
    abstain.textContent = 'Воздержаться';
    abstain.addEventListener('click', () => {
      engine.castLynchVote(h.seat, null);
      engine.castChairProxyVotesHuman();
      render();
    });
    const ok = document.createElement('button');
    ok.className = 'primary';
    ok.textContent = 'Проголосовать';
    ok.addEventListener('click', () => {
      const res = engine.castLynchVote(h.seat, selectedTarget);
      if (!res.ok) alert(res.error);
      else {
        engine.castChairProxyVotesHuman();
        render();
      }
    });
    el.panel.appendChild(abstain);
    el.panel.appendChild(ok);
    return;
  }

  const hints = {
    [PHASE.DAWN]: engine.dawnDeath
      ? `Рассвет: погиб ${engine.dawnDeath.name}, роль — ${ROLE_LABELS[engine.dawnDeath.role]}.`
      : 'Рассвет: без смертей.',
    [PHASE.DAY_DEBATE]: 'Спор — магазин закрыт. Ждите голосования.',
    [PHASE.DAY_RESULT]: engine.lynchTarget
      ? `Итог: казнён ${engine.lynchTarget.name}.`
      : 'Итог: казни нет.',
  };
  el.panel.innerHTML = `<p>${hints[phase] || 'Ждите следующей фазы.'}</p>`;
}

function castChairProxyVotesHuman() {
  for (const p of engine.livingPlayers()) {
    if (p.chairRentedBy === engine.humanSeat) {
      engine.castChairProxyVote(engine.humanSeat, engine.lynchVotes[engine.humanSeat]);
    }
  }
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
  phaseEndsAt = 0;
  render();
});

el.skipBtn.addEventListener('click', skipPhase);
el.rematchBtn.addEventListener('click', resetToLobby);

resetToLobby();