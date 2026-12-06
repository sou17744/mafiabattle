import {
  ROLE,
  SIDE,
  roleSide,
  PHASE,
  TOKEN_START,
  TOKEN_MORNING_BONUS,
  CHAIR_COST,
  MAX_CHAIRS_PER_DAY,
  BOT_NAMES,
} from './constants.js';

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function createRoleDeck() {
  return shuffle([
    ROLE.DON,
    ROLE.MAFIA,
    ROLE.MAFIA,
    ROLE.MAFIA,
    ROLE.PROSTITUTE,
    ROLE.DOCTOR,
    ROLE.SHERIFF,
    ROLE.CIVILIAN,
    ROLE.CIVILIAN,
  ]);
}

export class GameEngine {
  constructor() {
    this.reset();
  }

  reset() {
    this.phase = PHASE.LOBBY;
    this.dayNumber = 0;
    this.players = [];
    this.humanSeat = null;
    this.log = [];
    this.donSeat = null;
    this.night = {
      prostitute: null,
      mafiaVotes: {},
      doctor: null,
      sheriff: null,
    };
    this.nightSubmitted = new Set();
    this.lastDoctorSelfNight = false;
    this.dawnDeath = null;
    this.nominations = {};
    this.lynchVotes = {};
    this.chairRentalsToday = [];
    this.chairsTodayCount = 0;
    this.sheriffLastResult = null;
    this.winner = null;
    this.winnerReason = '';
    this.lynchTarget = null;
  }

  addLog(text) {
    this.log.unshift({ text, ts: Date.now() });
    if (this.log.length > 80) this.log.pop();
  }

  livingPlayers() {
    return this.players.filter((p) => p.alive);
  }

  playerBySeat(seat) {
    return this.players.find((p) => p.seat === seat);
  }

  livingBlackCount() {
    return this.livingPlayers().filter((p) => roleSide(p.role) === SIDE.BLACK).length;
  }

  livingRedCount() {
    return this.livingPlayers().filter((p) => roleSide(p.role) === SIDE.RED).length;
  }

  blackTeamSeats() {
    return this.players.filter((p) => p.alive && roleSide(p.role) === SIDE.BLACK).map((p) => p.seat);
  }

  isBlackRole(role) {
    return roleSide(role) === SIDE.BLACK;
  }

  startGame(humanSeat) {
    this.reset();
    this.humanSeat = humanSeat;
    const roles = createRoleDeck();
    const names = shuffle(BOT_NAMES);

    for (let seat = 0; seat < 9; seat++) {
      const isHuman = seat === humanSeat;
      const role = roles[seat];
      const name = isHuman ? 'Вы' : names.pop();
      this.players.push({
        seat,
        name,
        role,
        alive: true,
        isHuman,
        tokens: TOKEN_START,
        chairRentedBy: null,
      });
      if (role === ROLE.DON) this.donSeat = seat;
    }

    this.phase = PHASE.NIGHT;
    this.dayNumber = 1;
    this.nightSubmitted = new Set();
    this.addLog(`Город ${'Север'}. Дон — ${this.playerBySeat(this.donSeat).name}. Ночь ${this.dayNumber}.`);
    return this.snapshot();
  }

  snapshot() {
    return {
      phase: this.phase,
      dayNumber: this.dayNumber,
      players: this.players.map((p) => ({ ...p, role: p.alive || this.phase === PHASE.GAME_OVER ? p.role : p.role })),
      humanSeat: this.humanSeat,
      donSeat: this.donSeat,
      log: [...this.log],
      night: { ...this.night, mafiaVotes: { ...this.night.mafiaVotes } },
      nightSubmitted: [...this.nightSubmitted],
      dawnDeath: this.dawnDeath,
      nominations: { ...this.nominations },
      lynchVotes: { ...this.lynchVotes },
      chairRentalsToday: [...this.chairRentalsToday],
      chairsTodayCount: this.chairsTodayCount,
      sheriffLastResult: this.sheriffLastResult,
      winner: this.winner,
      winnerReason: this.winnerReason,
      lynchTarget: this.lynchTarget,
      lastDoctorSelfNight: this.lastDoctorSelfNight,
    };
  }

  /** Human-visible roles: own role always; black team sees black; dead roles public at dawn */
  visibleRoleFor(seat, viewerSeat) {
    const p = this.playerBySeat(seat);
    if (!p) return null;
    if (seat === viewerSeat) return p.role;
    const viewer = this.playerBySeat(viewerSeat);
    if (viewer && this.isBlackRole(viewer.role) && this.isBlackRole(p.role) && viewer.alive) return p.role;
    if (!p.alive) return p.role;
    if (p.role === ROLE.DON) return ROLE.DON;
    return null;
  }

  canSubmitNight(seat) {
    if (this.phase !== PHASE.NIGHT) return false;
    const p = this.playerBySeat(seat);
    if (!p?.alive) return false;
    if (this.nightSubmitted.has(seat)) return false;
    return true;
  }

  submitProstitute(seat, targetSeat) {
    if (!this.canSubmitNight(seat)) return { ok: false, error: 'Нельзя сейчас' };
    const p = this.playerBySeat(seat);
    if (p.role !== ROLE.PROSTITUTE) return { ok: false, error: 'Не ваша роль' };
    if (targetSeat === seat) return { ok: false, error: 'Себя блокировать нельзя' };
    const t = this.playerBySeat(targetSeat);
    if (!t?.alive) return { ok: false, error: 'Цель мертва' };
    this.night.prostitute = targetSeat;
    this.nightSubmitted.add(seat);
    return { ok: true };
  }

  submitMafiaVote(seat, targetSeat) {
    if (!this.canSubmitNight(seat)) return { ok: false, error: 'Нельзя сейчас' };
    const p = this.playerBySeat(seat);
    if (!this.isBlackRole(p.role)) return { ok: false, error: 'Не ваша роль' };
    const t = this.playerBySeat(targetSeat);
    if (!t?.alive) return { ok: false, error: 'Цель мертва' };
    if (this.isBlackRole(t.role)) return { ok: false, error: 'Нельзя стрелять в своих' };
    this.night.mafiaVotes[seat] = targetSeat;
    this.nightSubmitted.add(seat);
    return { ok: true };
  }

  submitDoctor(seat, targetSeat) {
    if (!this.canSubmitNight(seat)) return { ok: false, error: 'Нельзя сейчас' };
    const p = this.playerBySeat(seat);
    if (p.role !== ROLE.DOCTOR) return { ok: false, error: 'Не ваша роль' };
    const t = this.playerBySeat(targetSeat);
    if (!t?.alive) return { ok: false, error: 'Цель мертва' };
    if (targetSeat === seat && this.lastDoctorSelfNight) {
      return { ok: false, error: 'Нельзя лечить себя две ночи подряд' };
    }
    this.night.doctor = targetSeat;
    this.nightSubmitted.add(seat);
    return { ok: true };
  }

  submitSheriff(seat, targetSeat) {
    if (!this.canSubmitNight(seat)) return { ok: false, error: 'Нельзя сейчас' };
    const p = this.playerBySeat(seat);
    if (p.role !== ROLE.SHERIFF) return { ok: false, error: 'Не ваша роль' };
    const t = this.playerBySeat(targetSeat);
    if (!t?.alive) return { ok: false, error: 'Цель мертва' };
    this.night.sheriff = targetSeat;
    this.nightSubmitted.add(seat);
    return { ok: true };
  }

  /** Auto-skip night roles that need no action */
  markNightIdle(seat) {
    if (this.canSubmitNight(seat)) this.nightSubmitted.add(seat);
  }

  allNightActionsResolved() {
    for (const p of this.livingPlayers()) {
      if (p.role === ROLE.CIVILIAN) continue;
      if (p.role === ROLE.MAFIA || p.role === ROLE.DON) {
        if (!this.nightSubmitted.has(p.seat) && !(p.seat in this.night.mafiaVotes)) return false;
        continue;
      }
      if (!this.nightSubmitted.has(p.seat)) return false;
    }
    return true;
  }

  resolveNight() {
    const blockedSeat = this._blockedSeat();
    let shotTarget = null;

    if (blockedSeat !== this.donSeat) {
      shotTarget = this._resolveMafiaShot(blockedSeat);
    } else if (blockedSeat === this.donSeat) {
      this.addLog('Дон заблокирован — выстрела нет.');
    }

    let healTarget = null;
    const doctor = this.players.find((p) => p.alive && p.role === ROLE.DOCTOR);
    if (doctor && blockedSeat !== doctor.seat && this.night.doctor != null) {
      healTarget = this.night.doctor;
      if (healTarget === doctor.seat) this.lastDoctorSelfNight = true;
      else this.lastDoctorSelfNight = false;
    } else if (doctor && blockedSeat === doctor.seat) {
      this.addLog('Доктор заблокирован — лечения нет.');
      this.lastDoctorSelfNight = false;
    }

    const sheriff = this.players.find((p) => p.alive && p.role === ROLE.SHERIFF);
    this.sheriffLastResult = null;
    if (sheriff && sheriff.isHuman) {
      if (blockedSeat === sheriff.seat) {
        this.sheriffLastResult = { blocked: true };
      } else if (this.night.sheriff != null) {
        const t = this.playerBySeat(this.night.sheriff);
        const color = this.isBlackRole(t.role) ? 'чёрный' : 'красный';
        this.sheriffLastResult = { seat: this.night.sheriff, name: t.name, color };
      }
    }

    if (shotTarget != null && shotTarget !== healTarget) {
      const dead = this.playerBySeat(shotTarget);
      dead.alive = false;
      this.dawnDeath = { seat: shotTarget, name: dead.name, role: dead.role };
      this.addLog(`Ночью погиб ${dead.name} (${ROLE_LABELS_SHORT(dead.role)}).`);
    } else if (shotTarget != null && shotTarget === healTarget) {
      this.dawnDeath = null;
      this.addLog('Выстрел был, но доктор спас цель.');
    } else {
      this.dawnDeath = null;
      if (shotTarget == null && blockedSeat !== this.donSeat) {
        this.addLog('Ночь прошла без жертв.');
      }
    }

    this._clearChairs();
    this._checkWin('dawn');
    if (this.winner) {
      this.phase = PHASE.GAME_OVER;
      return;
    }

    this._morningTokens();

    this.phase = PHASE.DAWN;
    this.night = { prostitute: null, mafiaVotes: {}, doctor: null, sheriff: null };
    this.nightSubmitted = new Set();
  }

  _blockedSeat() {
    const prost = this.players.find((p) => p.alive && p.role === ROLE.PROSTITUTE);
    if (!prost || this.night.prostitute == null) return null;
    return this.night.prostitute;
  }

  _resolveMafiaShot(blockedSeat) {
    const voters = this.players.filter((p) => p.alive && this.isBlackRole(p.role));
    const don = this.playerBySeat(this.donSeat);
    const donAlive = don?.alive;

    const tallies = {};
    for (const v of voters) {
      if (blockedSeat === v.seat) continue;
      const target = this.night.mafiaVotes[v.seat];
      if (target == null) continue;
      tallies[target] = (tallies[target] || 0) + 1;
    }

    const entries = Object.entries(tallies).map(([k, c]) => [Number(k), c]);
    if (entries.length === 0) return null;

    const max = Math.max(...entries.map(([, c]) => c));
    const leaders = entries.filter(([, c]) => c === max);

    if (leaders.length === 1) return leaders[0][0];

    if (!donAlive) {
      this.addLog('Ничья на выстреле, Дон мёртв — выстрела нет.');
      return null;
    }

    const donVote = this.night.mafiaVotes[this.donSeat];
    if (donVote != null) return donVote;
    this.addLog('Ничья на выстреле — выстрела нет (нет выбора Дона).');
    return null;
  }

  _morningTokens() {
    for (const p of this.livingPlayers()) {
      p.tokens += TOKEN_MORNING_BONUS;
    }
  }

  _clearChairs() {
    for (const p of this.players) p.chairRentedBy = null;
  }

  beginTeamTalk() {
    this.phase = PHASE.TEAM_TALK;
    this.chairRentalsToday = [];
    this.chairsTodayCount = 0;
    this.addLog('Командный разговор: магазин стульев открыт.');
  }

  buyChair(buyerSeat, targetSeat) {
    if (this.phase !== PHASE.TEAM_TALK) return { ok: false, error: 'Магазин закрыт' };
    if (buyerSeat === targetSeat) return { ok: false, error: 'Свой стул купить нельзя' };
    const buyer = this.playerBySeat(buyerSeat);
    const target = this.playerBySeat(targetSeat);
    if (!buyer?.alive || !target?.alive) return { ok: false, error: 'Мёртвые не торгуют' };
    if (buyer.tokens < CHAIR_COST) return { ok: false, error: 'Не хватает жетонов' };
    if (this.chairsTodayCount >= MAX_CHAIRS_PER_DAY) {
      return { ok: false, error: 'Лимит аренд на сегодня (2)' };
    }
    if (target.chairRentedBy != null) {
      return { ok: false, error: 'Стул уже арендован' };
    }
    buyer.tokens -= CHAIR_COST;
    target.chairRentedBy = buyerSeat;
    this.chairRentalsToday.push({ buyer: buyerSeat, target: targetSeat });
    this.chairsTodayCount += 1;
    this.addLog(`Аренда: ${buyer.name} → стул ${target.name} (−3 жетона).`);
    return { ok: true };
  }

  beginDayNominate() {
    this.phase = PHASE.DAY_NOMINATE;
    this.nominations = {};
    for (const { buyer, target } of this.chairRentalsToday) {
      const b = this.playerBySeat(buyer);
      const t = this.playerBySeat(target);
      this.addLog(`${b.name} сел на стул ${t.name}`);
    }
    this.addLog(`День ${this.dayNumber}: выдвижение кандидатов.`);
  }

  nominate(seat, targetSeat) {
    if (this.phase !== PHASE.DAY_NOMINATE) return { ok: false, error: 'Не фаза выдвижения' };
    const p = this.playerBySeat(seat);
    if (!p?.alive) return { ok: false, error: 'Вы мертвы' };
    if (this.nominations[seat] != null) return { ok: false, error: 'Уже выдвинули' };
    if (targetSeat == null) {
      this.nominations[seat] = null;
      return { ok: true };
    }
    const t = this.playerBySeat(targetSeat);
    if (!t?.alive) return { ok: false, error: 'Цель мертва' };
    if (this.dayNumber === 1 && targetSeat === this.donSeat) {
      return { ok: false, error: 'В день 1 Дона выдвигать нельзя' };
    }
    this.nominations[seat] = targetSeat;
    return { ok: true };
  }

  beginDayDebate() {
    this.phase = PHASE.DAY_DEBATE;
  }

  beginDayVote() {
    this.phase = PHASE.DAY_VOTE;
    this.lynchVotes = {};
    const candidates = this._nomineeSet();
    this.addLog(
      candidates.length
        ? `Голосование: ${[...candidates].map((s) => this.playerBySeat(s).name).join(', ')}`
        : 'Голосование без кандидатов.',
    );
  }

  _nomineeSet() {
    const set = new Set();
    for (const v of Object.values(this.nominations)) {
      if (v != null) set.add(v);
    }
    return set;
  }

  castLynchVote(seat, targetSeat) {
    if (this.phase !== PHASE.DAY_VOTE) return { ok: false, error: 'Не фаза голоса' };
    const p = this.playerBySeat(seat);
    if (!p?.alive) return { ok: false, error: 'Вы мертвы' };
    if (this.lynchVotes[seat] != null) return { ok: false, error: 'Уже проголосовали' };

    if (p.chairRentedBy != null) {
      return { ok: false, error: 'Ваш голос копирует арендатор стула' };
    }

    if (targetSeat != null) {
      const nominees = this._nomineeSet();
      if (!nominees.has(targetSeat) && nominees.size > 0) {
        return { ok: false, error: 'Можно голосовать только за кандидатов' };
      }
    }
    this.lynchVotes[seat] = targetSeat;
    return { ok: true };
  }

  /** Buyer votes for seated player */
  castChairProxyVote(buyerSeat, targetSeat) {
    const buyer = this.playerBySeat(buyerSeat);
    if (!buyer?.alive) return;
    const seated = this.players.find((p) => p.alive && p.chairRentedBy === buyerSeat);
    if (!seated) return;
    this.lynchVotes[seated.seat] = targetSeat;
  }

  resolveLynch() {
    const votes = {};
    for (const p of this.livingPlayers()) {
      let choice = this.lynchVotes[p.seat];
      if (p.chairRentedBy != null) {
        choice = this.lynchVotes[p.chairRentedBy];
      }
      if (choice == null) continue;
      votes[choice] = (votes[choice] || 0) + 1;
    }

    const entries = Object.entries(votes);
    this.lynchTarget = null;

    if (entries.length === 0) {
      this.addLog('Казни нет: никто не набрал голосов.');
    } else {
      const max = Math.max(...entries.map(([, c]) => c));
      const leaders = entries.filter(([, c]) => c === max);
      if (leaders.length > 1) {
        this.addLog('Ничья на казни — никто не уходит.');
      } else {
        const seat = Number(leaders[0][0]);
        const dead = this.playerBySeat(seat);
        dead.alive = false;
        this.lynchTarget = { seat, name: dead.name, role: dead.role };
        this.addLog(`Казнён ${dead.name} (${ROLE_LABELS_SHORT(dead.role)}).`);
      }
    }

    this._checkWin('lynch');
    if (this.winner) {
      this.phase = PHASE.GAME_OVER;
      return;
    }

    this.phase = PHASE.DAY_RESULT;
  }

  _checkWin(when) {
    const black = this.livingBlackCount();
    const red = this.livingRedCount();

    if (black === 0) {
      this.winner = SIDE.RED;
      this.winnerReason = `Все четверо чёрных мертвы (${when}).`;
      this.addLog('Красные победили: стол очищен.');
      return;
    }
    if (black > red) {
      this.winner = SIDE.BLACK;
      this.winnerReason = `Чёрных ${black}, красных ${red} — строгий перевес (${when}).`;
      this.addLog('Чёрные победили: перевес по живым.');
      return;
    }
  }

  beginNextNight() {
    this.dayNumber += 1;
    this.phase = PHASE.NIGHT;
    this.dawnDeath = null;
    this.nominations = {};
    this.lynchVotes = {};
    this.chairRentalsToday = [];
    this.chairsTodayCount = 0;
    this.nightSubmitted = new Set();
    this.addLog(`Ночь ${this.dayNumber}.`);
  }

  advanceFromDawn() {
    if (this.winner) {
      this.phase = PHASE.GAME_OVER;
      return;
    }
    this.beginTeamTalk();
  }

  advanceFromDayResult() {
    if (this.winner) {
      this.phase = PHASE.GAME_OVER;
      return;
    }
    this.beginNextNight();
  }
}

function ROLE_LABELS_SHORT(role) {
  const map = {
    don: 'Дон',
    mafia: 'Мафия',
    prostitute: 'Путана',
    doctor: 'Доктор',
    sheriff: 'Шериф',
    civilian: 'Мирный',
  };
  return map[role] || role;
}