import { GameEngine } from '../public/js/game-engine.js';
import { CITY, PHASE, PHASE_DURATIONS, NIGHT_TURN_SECONDS } from '../public/js/constants.js';

const SEATS = ['A', 'B'];
const TOKEN_RE = /^[A-Za-z0-9_-]{8,80}$/;

function cityOf(seat) {
  return seat === 'A' ? CITY.NORTH : CITY.SOUTH;
}

function otherCity(seat) {
  return seat === 'A' ? CITY.SOUTH : CITY.NORTH;
}

/**
 * One shared game. Sockets are authenticated only by their seat token.
 * Snapshots are built per seat so the other team never receives hidden roles.
 */
export class GameRoom {
  constructor() {
    this.engine = new GameEngine();
    this.seats = {
      A: { token: null, ws: null },
      B: { token: null, ws: null },
    };
    this.wsSeat = new Map();
    this.timer = null;
    this.armGen = 0;
    this.phaseKeyArmed = '';
    this.timerKey = '';
    this.deadline = 0;
    this.pendingFresh = false;
  }

  seatOfToken(token) {
    for (const seat of SEATS) {
      if (this.seats[seat].token === token) return seat;
    }
    return null;
  }

  online(seat) {
    const ws = this.seats[seat].ws;
    return Boolean(ws && ws.readyState === 1);
  }

  send(ws, payload) {
    if (!ws || ws.readyState !== 1) return;
    ws.send(JSON.stringify(payload));
  }

  handleClose(ws) {
    const seat = this.wsSeat.get(ws);
    this.wsSeat.delete(ws);
    if (seat && this.seats[seat].ws === ws) {
      this.seats[seat].ws = null;
      this.broadcast();
    }
  }

  handleMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'hello') {
      this.hello(ws, msg.token, msg.prefer);
      return;
    }

    const seat = this.wsSeat.get(ws);
    if (!seat) {
      this.send(ws, { type: 'error', message: 'Сначала подключитесь к месту' });
      return;
    }

    if (msg.type === 'claim') {
      const res = this.claim(ws, msg.seat);
      if (!res.ok) this.send(ws, { type: 'error', message: res.error });
      this.broadcast();
      return;
    }

    if (msg.type === 'action') {
      const res = this.act(seat, msg);
      if (!res.ok) {
        this.send(ws, { type: 'error', message: res.error });
        this.sendState(ws, seat);
        return;
      }
      const fresh = this.pendingFresh;
      this.pendingFresh = false;
      this.stabilize();
      this.schedule({ fresh });
      this.broadcast();
    }
  }

  hello(ws, token, prefer) {
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) {
      this.send(ws, { type: 'refused', reason: 'Некорректный жетон места' });
      return;
    }

    const existing = this.seatOfToken(token);
    if (existing) {
      this.bind(ws, existing, token);
      this.sendState(ws, existing);
      this.broadcast();
      return;
    }

    if (this.engine.phase !== PHASE.LOBBY) {
      this.send(ws, {
        type: 'refused',
        reason: 'Оба места заняты. Подключиться к этой партии нельзя.',
      });
      return;
    }

    let seat = null;
    if ((prefer === 'A' || prefer === 'B') && !this.seats[prefer].token) seat = prefer;
    else if (!this.seats.A.token) seat = 'A';
    else if (!this.seats.B.token) seat = 'B';

    if (!seat) {
      this.send(ws, {
        type: 'refused',
        reason: 'Оба места заняты. Подключиться к этой партии нельзя.',
      });
      return;
    }

    this.bind(ws, seat, token);
    this.broadcast();
  }

  bind(ws, seat, token) {
    const previous = this.wsSeat.get(ws);
    if (previous && previous !== seat && this.seats[previous].ws === ws) {
      this.seats[previous].ws = null;
    }
    const old = this.seats[seat].ws;
    if (old && old !== ws) {
      this.wsSeat.delete(old);
      this.send(old, {
        type: 'replaced',
        reason: 'Это место открыто в другом окне.',
      });
      try {
        old.close();
      } catch {
        /* already gone */
      }
    }
    this.seats[seat] = { token, ws };
    this.wsSeat.set(ws, seat);
  }

  claim(ws, seat) {
    if (this.engine.phase !== PHASE.LOBBY) {
      return { ok: false, error: 'Партия уже началась' };
    }
    if (seat !== 'A' && seat !== 'B') return { ok: false, error: 'Нет такого места' };
    const current = this.wsSeat.get(ws);
    const token = current ? this.seats[current].token : null;
    if (!token) return { ok: false, error: 'Нет места' };
    if (this.seats[seat].token && this.seats[seat].token !== token) {
      return { ok: false, error: 'Место занято' };
    }
    if (current === seat) return { ok: true };
    if (current && this.seats[current].ws === ws) {
      this.seats[current] = { token: null, ws: null };
      this.wsSeat.delete(ws);
    }
    this.bind(ws, seat, token);
    return { ok: true };
  }

  act(seat, msg) {
    const action = msg.action;
    if (action === 'start') return this.start();
    if (action === 'rematch') return this.rematch();
    if (this.engine.phase === PHASE.LOBBY) {
      return { ok: false, error: 'Партия ещё не началась' };
    }
    if (action === 'skip') return this.skip(seat);
    if (action === 'advance') return this.advance();

    const target = parseTarget(msg.targetSeat);
    if (target === undefined) return { ok: false, error: 'Некорректная цель' };

    if (seat !== this.engine.activeTeam) {
      return { ok: false, error: 'Сейчас ход другой команды — подождите' };
    }

    const actor = this.engine.actingSeatForPlayer(seat);
    if (action === 'prostitute') {
      if (actor == null) return { ok: false, error: 'Не ваш ход' };
      return this.engine.submitProstitute(actor, target);
    }
    if (action === 'doctor') {
      if (actor == null) return { ok: false, error: 'Не ваш ход' };
      return this.engine.submitDoctor(actor, target);
    }
    if (action === 'sheriff') {
      if (actor == null) return { ok: false, error: 'Не ваш ход' };
      return this.engine.submitSheriff(actor, target);
    }
    if (action === 'mafia') return this.engine.submitMafiaVoteAsPlayer(seat, target);
    if (action === 'nominate') return this.engine.nominateAsPlayer(seat, target);
    if (action === 'lynch') return this.engine.castLynchVoteAsPlayer(seat, target);
    return { ok: false, error: 'Неизвестное действие' };
  }

  start() {
    if (this.engine.phase !== PHASE.LOBBY) return { ok: false, error: 'Партия уже идёт' };
    if (!this.seats.A.token || !this.seats.B.token) {
      return { ok: false, error: 'Нужны оба игрока' };
    }
    if (!this.online('A') || !this.online('B')) {
      return { ok: false, error: 'Оба игрока должны быть на связи' };
    }
    this.engine.startGameTwoHuman();
    this.phaseKeyArmed = '';
    return { ok: true };
  }

  rematch() {
    this.engine.reset();
    this.phaseKeyArmed = '';
    this.timerKey = '';
    this.deadline = 0;
    this.clearArm();
    return { ok: true };
  }

  skip(seat) {
    if (!this.canSkip(seat)) {
      return { ok: false, error: 'Сейчас ход другой команды — подождите' };
    }
    this.applyClock();
    this.pendingFresh = true;
    return { ok: true };
  }

  advance() {
    if (this.engine.phase !== PHASE.DAY_RESULT) {
      return { ok: false, error: 'Сейчас нельзя перейти дальше' };
    }
    this.engine.advanceFromDayResult();
    return { ok: true };
  }

  applyClock() {
    const phase = this.engine.phase;
    if (phase === PHASE.NIGHT) this.engine.skipCurrentNightTurn();
    else if (phase === PHASE.DAWN) this.engine.advanceFromDawn();
    else if (phase === PHASE.DAY_NOMINATE) this.engine.forceCompleteDayNominateForActiveTeam();
    else if (phase === PHASE.DAY_DEBATE) this.engine.beginDayVote();
    else if (phase === PHASE.DAY_VOTE) this.engine.forceCompleteDayVoteForActiveTeam();
    else if (phase === PHASE.DAY_RESULT) this.engine.advanceFromDayResult();
  }

  onTimeout() {
    this.applyClock();
    this.stabilize();
    this.schedule({ fresh: true });
    this.broadcast();
  }

  stabilize() {
    if (this.engine.phase === PHASE.NIGHT) this.engine.syncNightActiveTeam();
  }

  canSkip(seat) {
    const phase = this.engine.phase;
    if (phase === PHASE.LOBBY || phase === PHASE.GAME_OVER) return false;
    if (phase === PHASE.NIGHT || phase === PHASE.DAY_NOMINATE || phase === PHASE.DAY_VOTE) {
      return seat === this.engine.activeTeam;
    }
    return phase === PHASE.DAWN || phase === PHASE.DAY_DEBATE || phase === PHASE.DAY_RESULT;
  }

  canAct(seat) {
    const engine = this.engine;
    if (seat !== engine.activeTeam) return false;
    if (engine.phase === PHASE.NIGHT) {
      const turn = engine.currentNightTurn();
      if (!turn) return false;
      if (turn.action === 'doctor_blocked' || turn.action === 'sheriff_blocked') return false;
      const actor = engine.actingSeatForPlayer(seat);
      if (actor == null) return false;
      return engine.canActNight(actor);
    }
    if (engine.phase === PHASE.DAY_NOMINATE || engine.phase === PHASE.DAY_VOTE) {
      return engine.actingSeatForPlayer(seat) != null;
    }
    return false;
  }

  validTargets(seat) {
    if (!this.canAct(seat)) return [];
    const engine = this.engine;
    const actor = engine.actingSeatForPlayer(seat);
    if (actor == null) return [];
    const city = cityOf(seat);
    const enemy = otherCity(seat);

    if (engine.phase === PHASE.DAY_NOMINATE) {
      return engine
        .livingInCity(enemy)
        .filter((p) => engine.canNominateTarget(actor, p.seat))
        .map((p) => p.seat);
    }
    if (engine.phase === PHASE.DAY_VOTE) {
      return [...engine._nomineeSet(city)].filter((target) => {
        const player = engine.playerBySeat(target);
        return player?.alive && player.city !== city && !engine.isDonImmune(target);
      });
    }

    const turn = engine.currentNightTurn();
    if (!turn) return [];
    if (turn.action === 'mafia_unanimous') {
      return engine
        .livingInCity(enemy)
        .filter((p) => engine.canMafiaShootTarget(actor, p.seat))
        .map((p) => p.seat);
    }
    if (turn.action === 'sheriff') {
      return engine
        .livingInCity(enemy)
        .filter((p) => engine.canSheriffCheckTarget(actor, p.seat))
        .map((p) => p.seat);
    }
    if (turn.action === 'doctor') {
      return engine
        .livingInCity(city)
        .filter((p) => engine.canDoctorHealTarget(actor, p.seat))
        .map((p) => p.seat);
    }
    if (turn.action === 'prostitute') {
      return engine.livingPlayers().filter((p) => p.seat !== actor).map((p) => p.seat);
    }
    return [];
  }

  durationSec() {
    if (this.engine.phase === PHASE.NIGHT) {
      return this.engine.currentNightTurn() ? NIGHT_TURN_SECONDS : null;
    }
    return PHASE_DURATIONS[this.engine.phase] ?? null;
  }

  phaseKey() {
    const engine = this.engine;
    if (engine.phase === PHASE.NIGHT) {
      const turn = engine.currentNightTurn();
      if (!turn) return null;
      return `night:${engine.dayNumber}:${engine.nightTurnIndex}:${turn.action}:${turn.city ?? ''}`;
    }
    if (PHASE_DURATIONS[engine.phase]) return `${engine.phase}:${engine.dayNumber}`;
    return null;
  }

  clearArm() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  schedule({ fresh = false } = {}) {
    const phaseKey = this.phaseKey();
    const dur = this.durationSec();
    if (!phaseKey || !dur) {
      this.phaseKeyArmed = '';
      this.timerKey = '';
      this.deadline = 0;
      this.clearArm();
      return;
    }
    if (fresh) this.phaseKeyArmed = '';
    if (this.phaseKeyArmed === phaseKey && this.deadline > Date.now() + 250) return;
    this.phaseKeyArmed = phaseKey;
    this.armGen += 1;
    const gen = this.armGen;
    this.timerKey = `${phaseKey}#${gen}`;
    this.deadline = Date.now() + dur * 1000;
    this.clearArm();
    this.timer = setTimeout(() => {
      if (gen !== this.armGen) return;
      this.onTimeout();
    }, dur * 1000);
  }

  remainingMs() {
    if (!this.deadline) return null;
    return Math.max(0, this.deadline - Date.now());
  }

  turnFor(viewer) {
    const turn = this.engine.currentNightTurn();
    if (!turn) return null;
    const team = this.engine.teamForNightTurn(turn);
    return {
      action: turn.action,
      city: turn.city ?? null,
      seat: team === viewer && turn.seat != null ? turn.seat : null,
    };
  }

  logsFor(viewer) {
    const city = cityOf(viewer);
    return this.engine.log
      .filter((entry) => {
        const scope = entry.scope ?? 'all';
        if (scope === 'all') return true;
        if (scope === 'city') return entry.city === city;
        if (scope === 'player') return entry.player === viewer;
        return false;
      })
      .map((entry) => ({
        text: entry.text,
        scope: entry.scope ?? 'all',
        city: entry.city ?? null,
        player: entry.player ?? null,
      }));
  }

  summaryFor(viewer) {
    const summary = this.engine.dawnNightSummary;
    if (!summary) return null;
    const city = cityOf(viewer);
    return {
      kills: summary.kills,
      saves: summary.saves,
      prostituteVisits: summary.prostituteVisits,
      mafiaShots: summary.mafiaShots,
      shotPreventedByDoctor: summary.shotPreventedByDoctor,
      shotPreventedByProstitute: summary.shotPreventedByProstitute,
      prostituteTeamReveals: (summary.prostituteTeamReveals || []).filter((row) => row.teamCity === city),
      sheriffChecks: summary.sheriffChecks,
      prostitutePrivatePlayer: summary.prostitutePrivatePlayer,
    };
  }

  roundFor(viewer) {
    const round = this.engine.roundSummary;
    if (!round) return null;
    const night = round.night;
    const city = cityOf(viewer);
    return {
      dayNumber: round.dayNumber,
      nominationsByCity: round.nominationsByCity,
      lynchByCity: round.lynchByCity,
      night: night
        ? {
            ...night,
            prostituteTeamReveals: (night.prostituteTeamReveals || []).filter((row) => row.teamCity === city),
          }
        : null,
    };
  }

  prostituteFor(viewer) {
    const city = cityOf(viewer);
    const other = otherCity(viewer);
    return {
      [city]: this.engine.prostituteResultByCity?.[city] ?? null,
      [other]: null,
    };
  }

  stateFor(seat) {
    const engine = this.engine;
    const city = cityOf(seat);
    return {
      type: 'state',
      yourSeat: seat,
      started: engine.phase !== PHASE.LOBBY,
      seats: {
        A: { taken: Boolean(this.seats.A.token), connected: this.online('A') },
        B: { taken: Boolean(this.seats.B.token), connected: this.online('B') },
      },
      phase: engine.phase,
      dayNumber: engine.dayNumber,
      activeTeam: engine.activeTeam,
      players: engine.players.map((p) => ({
        seat: p.seat,
        city: p.city,
        name: p.name,
        alive: p.alive,
        isHuman: true,
        controlledBy: engine.controlledBy(p.seat),
        role: engine.visibleRoleFor(p.seat, seat),
      })),
      donSeatByCity: { ...engine.donSeatByCity },
      nightTurnIndex: engine.nightTurnIndex,
      currentNightTurn: this.turnFor(seat),
      log: this.logsFor(seat),
      dawnDeaths: engine.dawnDeaths,
      dawnNightSummary: this.summaryFor(seat),
      sheriffResultByCity: {
        [CITY.NORTH]: engine.sheriffResultByCity?.[CITY.NORTH] ?? null,
        [CITY.SOUTH]: engine.sheriffResultByCity?.[CITY.SOUTH] ?? null,
      },
      prostituteResultByCity: this.prostituteFor(seat),
      cityWinner: { ...engine.cityWinner },
      winner: engine.winner,
      winnerReason: engine.winnerReason,
      roundSummary: this.roundFor(seat),
      pendingHandoff: engine.pendingHandoff,
      counts: {
        [CITY.NORTH]: {
          black: engine.livingBlackCount(CITY.NORTH),
          red: engine.livingRedCount(CITY.NORTH),
        },
        [CITY.SOUTH]: {
          black: engine.livingBlackCount(CITY.SOUTH),
          red: engine.livingRedCount(CITY.SOUTH),
        },
      },
      nominees: {
        [CITY.NORTH]: [...engine._nomineeSet(CITY.NORTH)],
        [CITY.SOUTH]: [...engine._nomineeSet(CITY.SOUTH)],
      },
      canAct: this.canAct(seat),
      canSkip: this.canSkip(seat),
      validTargets: this.validTargets(seat),
      actingSeat: this.canAct(seat) ? engine.actingSeatForPlayer(seat) : null,
      representativeSeat: engine.representativeSeat(seat),
      remainingMs: this.remainingMs(),
      turnKey: this.timerKey,
      serverNow: Date.now(),
      viewerCity: city,
    };
  }

  sendState(ws, seat) {
    this.send(ws, this.stateFor(seat));
  }

  broadcast() {
    for (const seat of SEATS) {
      const ws = this.seats[seat].ws;
      if (ws) this.sendState(ws, seat);
    }
  }
}

function parseTarget(value) {
  if (value == null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 17) return undefined;
  return value;
}
