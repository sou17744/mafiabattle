import {
  CITY,
  CITY_LABELS,
  ROLE,
  ROLE_LABELS,
  SIDE,
  roleSide,
  PHASE,
  BOT_NAMES,
  PLAYERS_PER_CITY,
} from './constants.js?v=30';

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

function oppositeCity(city) {
  return city === CITY.NORTH ? CITY.SOUTH : CITY.NORTH;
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
    this.twoHumanMode = true;
    this.viewingPlayer = 'A';
    this.activeTeam = 'A';
    this.lobbyReady = { A: false, B: false };
    this.pendingHandoff = null;
    this.log = [];
    this.donSeatByCity = { [CITY.NORTH]: null, [CITY.SOUTH]: null };
    this.nightTurnQueue = [];
    this.nightTurnIndex = 0;
    this.nightQueueStage = 'prostitutes';
    this.night = {
      prostituteVisit: { [CITY.NORTH]: null, [CITY.SOUTH]: null },
      mafiaVotes: {},
      mafiaShot: { [CITY.NORTH]: null, [CITY.SOUTH]: null },
      heals: { [CITY.NORTH]: null, [CITY.SOUTH]: null },
      sheriff: { [CITY.NORTH]: null, [CITY.SOUTH]: null },
      blockedSeats: [],
      prostituteTeamReveals: [],
    };
    this.nightTurnSubmitted = new Set();
    this.doctorSelfHealedEver = {};
    this.doctorHealNightByTarget = {};
    this.dawnDeaths = [];
    this.dawnNightSummary = null;
    this.nominations = { [CITY.NORTH]: {}, [CITY.SOUTH]: {} };
    this.lynchVotes = { [CITY.NORTH]: {}, [CITY.SOUTH]: {} };
    this.sheriffLastResult = null;
    this.prostituteLastResult = null;
    this.cityWinner = { [CITY.NORTH]: null, [CITY.SOUTH]: null };
    this.winner = null;
    this.winnerReason = '';
    this.lynchTargets = { [CITY.NORTH]: null, [CITY.SOUTH]: null };
    this.roundSummary = null;
    this.lynchOutcomeByCity = { [CITY.NORTH]: null, [CITY.SOUTH]: null };
  }

  /** scope: all | city | player — city/player limit visibility in two-human journal */
  addLog(text, meta = {}) {
    const entry = { text, ts: Date.now(), scope: meta.scope ?? 'all' };
    if (meta.city != null) entry.city = meta.city;
    if (meta.player != null) entry.player = meta.player;
    this.log.unshift(entry);
    if (this.log.length > 120) this.log.pop();
  }

  livingPlayers() {
    return this.players.filter((p) => p.alive);
  }

  playersInCity(city) {
    return this.players.filter((p) => p.city === city);
  }

  livingInCity(city) {
    return this.playersInCity(city).filter((p) => p.alive);
  }

  playerBySeat(seat) {
    return this.players.find((p) => p.seat === seat);
  }

  humanPlayer() {
    if (this.twoHumanMode) {
      const seat = this.actingSeatForPlayer(this.viewingPlayer);
      return seat != null ? this.playerBySeat(seat) : null;
    }
    return this.playerBySeat(this.humanSeat);
  }

  humanCity() {
    if (this.twoHumanMode) {
      return this.viewingPlayer === 'A' ? CITY.NORTH : CITY.SOUTH;
    }
    return this.humanPlayer()?.city ?? CITY.NORTH;
  }

  factionForRoleCity(city, role) {
    if (city === CITY.NORTH && roleSide(role) === SIDE.RED) return 'A';
    if (city === CITY.SOUTH && roleSide(role) === SIDE.BLACK) return 'B';
    return null;
  }

  playerIdForSeat(seat) {
    if (!this.twoHumanMode) return null;
    const p = this.playerBySeat(seat);
    if (!p) return null;
    return this.factionForRoleCity(p.city, p.role);
  }

  controlledBy(seat) {
    return this.playerIdForSeat(seat);
  }

  seatsForPlayer(playerId) {
    return this.players.filter((p) => p.alive && this.controlledBy(p.seat) === playerId);
  }

  representativeSeat(playerId) {
    const city = playerId === 'A' ? CITY.NORTH : CITY.SOUTH;
    const alive = this.livingInCity(city).filter((p) => this.controlledBy(p.seat) === playerId);
    if (alive.length) return alive[0].seat;
    return this.players.find((p) => this.controlledBy(p.seat) === playerId)?.seat ?? null;
  }

  actingSeatForPlayer(playerId) {
    if (!playerId) return null;
    if (this.twoHumanMode && playerId !== this.activeTeam) return null;
    if (this.phase === PHASE.NIGHT) {
      const turn = this.currentNightTurn();
      if (!turn) return null;
      if (turn.action === 'mafia_unanimous') {
        const city = turn.city;
        const expected = playerId === 'A' ? CITY.NORTH : CITY.SOUTH;
        if (city !== expected) return null;
        const voters = this.livingMafiaVoters(city).filter((m) => this.controlledBy(m.seat) === playerId);
        if (!voters.length) return null;
        if (voters.some((m) => this.canActNight(m.seat))) return voters[0].seat;
        return null;
      }
      if (this.controlledBy(turn.seat) === playerId) return turn.seat;
      return null;
    }
    const city = playerId === 'A' ? CITY.NORTH : CITY.SOUTH;
    if (this.phase === PHASE.DAY_NOMINATE) {
      const p = this.livingInCity(city).find(
        (x) => this.controlledBy(x.seat) === playerId && this.nominations[city][x.seat] === undefined,
      );
      return p?.seat ?? null;
    }
    if (this.phase === PHASE.DAY_VOTE) {
      const p = this.livingInCity(city).find(
        (x) => this.controlledBy(x.seat) === playerId && this.lynchVotes[city][x.seat] === undefined,
      );
      return p?.seat ?? null;
    }
    return this.representativeSeat(playerId);
  }

  viewerActsNight() {
    if (this.phase !== PHASE.NIGHT) return false;
    if (this.twoHumanMode && this.viewingPlayer !== this.activeTeam) return false;
    const seat = this.actingSeatForPlayer(this.viewingPlayer);
    if (seat == null) return false;
    const turn = this.currentNightTurn();
    if (!turn) return false;
    if (turn.action === 'doctor_blocked' || turn.action === 'sheriff_blocked') return false;
    if (this.twoHumanMode && !this._seatMatchesActiveTeam(seat, turn)) return false;
    return this.canActNight(seat);
  }

  /** Чья очередь ходить в двух игроков (null = автоход NPC). */
  teamForNightTurn(turn) {
    if (!turn) return null;
    if (turn.seat != null) {
      return this.controlledBy(turn.seat);
    }
    if (turn.action === 'mafia_unanimous') {
      if (turn.city === CITY.SOUTH) return 'B';
      return null;
    }
    return null;
  }

  _seatMatchesActiveTeam(seat, turn) {
    if (!this.twoHumanMode) return true;
    if (turn?.action === 'mafia_unanimous') {
      return this.activeTeam === 'B' && turn.city === CITY.SOUTH;
    }
    return this.controlledBy(seat) === this.activeTeam;
  }

  _assertPlayerTeamTurn(playerId) {
    if (!this.twoHumanMode) return null;
    if (playerId !== this.activeTeam) {
      return { ok: false, error: 'Сейчас ход другой команды — подождите' };
    }
    return null;
  }

  _cityForTeam(team) {
    return team === 'A' ? CITY.NORTH : CITY.SOUTH;
  }

  _autoNominateNpcInCity(city) {
    for (const p of this.livingInCity(city)) {
      if (!p.isHuman && this.nominations[city][p.seat] === undefined) {
        this.nominate(p.seat, null);
      }
    }
  }

  _autoLynchNpcInCity(city) {
    for (const p of this.livingInCity(city)) {
      if (!p.isHuman && this.lynchVotes[city][p.seat] === undefined) {
        this.castLynchVote(p.seat, null);
      }
    }
  }

  _cityNominationsComplete(city) {
    return this.livingInCity(city).every((p) => this.nominations[city][p.seat] !== undefined);
  }

  _cityLynchVotesComplete(city) {
    return this.livingInCity(city).every((p) => this.lynchVotes[city][p.seat] !== undefined);
  }

  _afterDayNominateProgress() {
    if (!this.twoHumanMode) return;
    const city = this._cityForTeam(this.activeTeam);
    this._autoNominateNpcInCity(city);
    if (!this._cityNominationsComplete(city)) return;
    if (this.activeTeam === 'A') {
      this.activeTeam = 'B';
      this.addLog('Выдвижение: теперь ход команды B (Юг).');
      this.pendingHandoff = 'Ход переходит к игроку Б: выдвижение';
      return;
    }
    this.beginDayDebate();
  }

  _afterDayVoteProgress() {
    if (!this.twoHumanMode) return;
    const city = this._cityForTeam(this.activeTeam);
    this._autoLynchNpcInCity(city);
    if (!this._cityLynchVotesComplete(city)) return;
    if (this.activeTeam === 'A') {
      this.activeTeam = 'B';
      this.addLog('Голосование: теперь ход команды B (Юг).');
      this.pendingHandoff = 'Ход переходит к игроку Б: голосование';
      return;
    }
    this.resolveLynch();
  }

  forceCompleteDayNominateForActiveTeam() {
    if (!this.twoHumanMode) return;
    const city = this._cityForTeam(this.activeTeam);
    for (const p of this.livingInCity(city)) {
      if (this.nominations[city][p.seat] === undefined) {
        this.nominate(p.seat, null);
      }
    }
    this._afterDayNominateProgress();
  }

  forceCompleteDayVoteForActiveTeam() {
    if (!this.twoHumanMode) return;
    const city = this._cityForTeam(this.activeTeam);
    for (const p of this.livingInCity(city)) {
      if (this.lynchVotes[city][p.seat] === undefined) {
        this.castLynchVote(p.seat, null);
      }
    }
    this._afterDayVoteProgress();
  }

  _autoResolveNightTurn(turn) {
    if (!turn) return;
    if (turn.action === 'mafia_unanimous') {
      this._finishMafiaUnanimousPhase(turn.city, true);
      return;
    }
    if (turn.seat != null) {
      this._completeNightTurn(turn.seat, true);
    }
  }

  _nightTurnRoleLabel(turn) {
    const m = {
      prostitute: 'путана',
      mafia_unanimous: 'мафия',
      doctor: 'доктор',
      doctor_blocked: 'доктор',
      sheriff: 'шериф',
      sheriff_blocked: 'шериф',
    };
    return m[turn?.action] ?? null;
  }

  _humanTurnRoleLabelForActiveTeam() {
    if (this.phase === PHASE.NIGHT) {
      const turn = this.currentNightTurn();
      if (!turn || this.teamForNightTurn(turn) !== this.activeTeam) return null;
      return this._nightTurnRoleLabel(turn);
    }
    if (this.phase === PHASE.DAY_NOMINATE) return 'выдвижение';
    if (this.phase === PHASE.DAY_VOTE) return 'голосование';
    return null;
  }

  setPendingHandoffToActiveTeam() {
    if (!this.twoHumanMode) return;
    const label = this._humanTurnRoleLabelForActiveTeam();
    if (!label) return;
    const letter = this.activeTeam === 'A' ? 'А' : 'Б';
    this.pendingHandoff = `Ход переходит к игроку ${letter}: ${label}`;
  }

  clearPendingHandoff() {
    this.pendingHandoff = null;
  }

  syncNightActiveTeam() {
    if (!this.twoHumanMode || this.phase !== PHASE.NIGHT) return;
    let guard = 0;
    while (guard++ < 32) {
      const turn = this.currentNightTurn();
      if (!turn) break;
      if (this.maybeAutoSkipBlockedNightTurn()) continue;
      const team = this.teamForNightTurn(turn);
      if (team) {
        this.activeTeam = team;
        break;
      }
      this._autoResolveNightTurn(turn);
      if (this.phase !== PHASE.NIGHT) break;
    }
  }

  submitMafiaVoteAsPlayer(playerId, targetSeat) {
    const deny = this._assertPlayerTeamTurn(playerId);
    if (deny) return deny;
    const turn = this.currentNightTurn();
    if (!turn || turn.action !== 'mafia_unanimous') return { ok: false, error: 'Не фаза голоса мафии' };
    const voters = this.livingMafiaVoters(turn.city).filter((m) => this.controlledBy(m.seat) === playerId);
    if (!voters.length) return { ok: false, error: 'Не ваш ход' };
    for (const m of voters) {
      const res = this.submitMafiaVote(m.seat, targetSeat);
      if (!res.ok) return res;
    }
    return { ok: true };
  }

  nominateAsPlayer(playerId, targetSeat) {
    const deny = this._assertPlayerTeamTurn(playerId);
    if (deny) return deny;
    const city = playerId === 'A' ? CITY.NORTH : CITY.SOUTH;
    const seats = this.livingInCity(city).filter(
      (p) => this.controlledBy(p.seat) === playerId && this.nominations[city][p.seat] === undefined,
    );
    if (!seats.length) return { ok: false, error: 'Уже выдвинули' };
    for (const p of seats) {
      const res = this.nominate(p.seat, targetSeat);
      if (!res.ok) return res;
    }
    this._afterDayNominateProgress();
    return { ok: true };
  }

  castLynchVoteAsPlayer(playerId, targetSeat) {
    const deny = this._assertPlayerTeamTurn(playerId);
    if (deny) return deny;
    const city = playerId === 'A' ? CITY.NORTH : CITY.SOUTH;
    const seats = this.livingInCity(city).filter(
      (p) => this.controlledBy(p.seat) === playerId && this.lynchVotes[city][p.seat] === undefined,
    );
    if (!seats.length) return { ok: false, error: 'Уже проголосовали' };
    for (const p of seats) {
      const res = this.castLynchVote(p.seat, targetSeat);
      if (!res.ok) return res;
    }
    this._afterDayVoteProgress();
    return { ok: true };
  }

  livingBlackCount(city) {
    return this.livingInCity(city).filter((p) => roleSide(p.role) === SIDE.BLACK).length;
  }

  livingRedCount(city) {
    return this.livingInCity(city).filter((p) => roleSide(p.role) === SIDE.RED).length;
  }

  isBlackRole(role) {
    return roleSide(role) === SIDE.BLACK;
  }

  livingMafiaCount(city) {
    return this.livingInCity(city).filter((p) => p.role === ROLE.MAFIA).length;
  }

  /** Пока живы мафии команды — Дон неуязвим (docs/night-algorithms.ru.md). */
  isDonImmune(seat) {
    const p = this.playerBySeat(seat);
    if (!p?.alive || p.role !== ROLE.DON) return false;
    return this.livingMafiaCount(p.city) > 0;
  }

  canMafiaShootTarget(_shooterSeat, targetSeat) {
    const t = this.playerBySeat(targetSeat);
    if (!t?.alive) return false;
    if (this.isDonImmune(targetSeat)) return false;
    return true;
  }

  startGameTwoHuman() {
    this.twoHumanMode = true;
    this.viewingPlayer = 'A';
    this.players = [];
    this.log = [];
    this.dayNumber = 0;
    this.donSeatByCity = { [CITY.NORTH]: null, [CITY.SOUTH]: null };
    this.nominations = { [CITY.NORTH]: {}, [CITY.SOUTH]: {} };
    this.lynchVotes = { [CITY.NORTH]: {}, [CITY.SOUTH]: {} };
    this.cityWinner = { [CITY.NORTH]: null, [CITY.SOUTH]: null };
    this.winner = null;
    this.winnerReason = '';
    const names = shuffle(BOT_NAMES);
    let npcIdx = 0;

    for (const city of [CITY.NORTH, CITY.SOUTH]) {
      const roles = createRoleDeck();
      const base = city === CITY.NORTH ? 0 : PLAYERS_PER_CITY;
      for (let i = 0; i < PLAYERS_PER_CITY; i++) {
        const seat = base + i;
        const role = roles[i];
        const pid = this.factionForRoleCity(city, role);
        const name =
          pid === 'A' ? 'Игрок A' : pid === 'B' ? 'Игрок B' : names[npcIdx++] ?? `Сторона ${seat}`;
        this.players.push({
          seat,
          city,
          name,
          role,
          alive: true,
          isHuman: pid != null,
          controlledBy: pid,
        });
        if (role === ROLE.DON) this.donSeatByCity[city] = seat;
      }
    }

    this.phase = PHASE.NIGHT;
    this.dayNumber = 1;
    this.activeTeam = 'A';
    this._startNightQueue();
    this.addLog(
      `Два игрока: A — красные ${CITY_LABELS[CITY.NORTH]}; B — чёрные ${CITY_LABELS[CITY.SOUTH]}. Ночь ${this.dayNumber}.`,
    );
    return this.snapshot();
  }

  startGame(humanSeat) {
    this.twoHumanMode = false;
    this.reset();
    this.humanSeat = humanSeat;
    const names = shuffle(BOT_NAMES);
    let botIdx = 0;

    for (const city of [CITY.NORTH, CITY.SOUTH]) {
      const roles = createRoleDeck();
      const base = city === CITY.NORTH ? 0 : PLAYERS_PER_CITY;
      for (let i = 0; i < PLAYERS_PER_CITY; i++) {
        const seat = base + i;
        const isHuman = seat === humanSeat;
        const role = roles[i];
        const name = isHuman ? 'Вы' : names[botIdx++] ?? `Бот ${seat}`;
        this.players.push({
          seat,
          city,
          name,
          role,
          alive: true,
          isHuman,
        });
        if (role === ROLE.DON) this.donSeatByCity[city] = seat;
      }
    }

    this.phase = PHASE.NIGHT;
    this.dayNumber = 1;
    this._startNightQueue();
    this.addLog(
      `Доны: ${CITY_LABELS[CITY.NORTH]} — ${this.playerBySeat(this.donSeatByCity[CITY.NORTH]).name}; ${CITY_LABELS[CITY.SOUTH]} — ${this.playerBySeat(this.donSeatByCity[CITY.SOUTH]).name}. Ночь ${this.dayNumber}.`,
    );
    return this.snapshot();
  }

  snapshot() {
    return {
      phase: this.phase,
      dayNumber: this.dayNumber,
      players: this.players.map((p) => ({ ...p })),
      humanSeat: this.humanSeat,
      donSeatByCity: { ...this.donSeatByCity },
      nightTurnQueue: [...this.nightTurnQueue],
      nightTurnIndex: this.nightTurnIndex,
      currentNightTurn: this.currentNightTurn(),
      log: [...this.log],
      night: JSON.parse(JSON.stringify(this.night)),
      dawnDeaths: [...this.dawnDeaths],
      dawnNightSummary: this.dawnNightSummary ? { ...this.dawnNightSummary } : null,
      nominations: { [CITY.NORTH]: { ...this.nominations[CITY.NORTH] }, [CITY.SOUTH]: { ...this.nominations[CITY.SOUTH] } },
      lynchVotes: { [CITY.NORTH]: { ...this.lynchVotes[CITY.NORTH] }, [CITY.SOUTH]: { ...this.lynchVotes[CITY.SOUTH] } },
      sheriffLastResult: this.sheriffLastResult,
      prostituteLastResult: this.prostituteLastResult,
      cityWinner: { ...this.cityWinner },
      winner: this.winner,
      winnerReason: this.winnerReason,
      lynchTargets: { ...this.lynchTargets },
    };
  }

  visibleRoleFor(seat, viewerRef) {
    const p = this.playerBySeat(seat);
    if (!p) return null;
    if (this.twoHumanMode) {
      const vp = typeof viewerRef === 'string' ? viewerRef : this.viewingPlayer;
      const myCity = vp === 'A' ? CITY.NORTH : CITY.SOUTH;
      const mySide = vp === 'A' ? SIDE.RED : SIDE.BLACK;
      if (this.controlledBy(seat) === vp) return p.role;
      if (p.city === myCity && roleSide(p.role) === mySide) return p.role;
      if (!p.alive) return p.role;
      if (p.role === ROLE.DON) return ROLE.DON;
      return null;
    }
    if (seat === viewerRef) return p.role;
    const viewer = this.playerBySeat(viewerRef);
    if (viewer && viewer.city === p.city && this.isBlackRole(viewer.role) && this.isBlackRole(p.role) && viewer.alive) {
      return p.role;
    }
    if (!p.alive) return p.role;
    if (p.role === ROLE.DON) return ROLE.DON;
    return null;
  }

  /** Порядок ночи — см. docs/night-algorithms.ru.md */
  _startNightQueue() {
    this.nightTurnQueue = [];
    this.nightTurnIndex = 0;
    this.nightQueueStage = 'prostitutes';
    this.night = {
      prostituteVisit: { [CITY.NORTH]: null, [CITY.SOUTH]: null },
      mafiaVotes: {},
      mafiaShot: { [CITY.NORTH]: null, [CITY.SOUTH]: null },
      heals: { [CITY.NORTH]: null, [CITY.SOUTH]: null },
      sheriff: { [CITY.NORTH]: null, [CITY.SOUTH]: null },
      blockedSeats: [],
      prostituteTeamReveals: [],
    };
    this.nightTurnSubmitted = new Set();

    for (const city of [CITY.NORTH, CITY.SOUTH]) {
      const prost = this.livingInCity(city).find((p) => p.role === ROLE.PROSTITUTE);
      if (prost) this.nightTurnQueue.push({ seat: prost.seat, action: 'prostitute', city });
    }
    if (this.twoHumanMode) {
      this.activeTeam = 'A';
      this.syncNightActiveTeam();
    }
  }

  isBlockedByProstituteTonight(seat) {
    return this.night.blockedSeats.includes(seat);
  }

  livingMafiaVoters(city) {
    return this.livingInCity(city).filter(
      (p) => p.role === ROLE.MAFIA && !this.isBlockedByProstituteTonight(p.seat),
    );
  }

  _appendRestOfNightQueue() {
    for (const city of [CITY.NORTH, CITY.SOUTH]) {
      const visitSeat = this.night.prostituteVisit[city];
      const prost = this.livingInCity(city).find((p) => p.role === ROLE.PROSTITUTE);
      if (visitSeat != null && prost) {
        const visited = this.playerBySeat(visitSeat);
        if (visited?.alive) {
          this.night.blockedSeats.push(visitSeat);
          if (visited.city !== prost.city) {
            this.night.prostituteTeamReveals.push({
              teamCity: prost.city,
              guestName: visited.name,
              guestRole: visited.role,
              guestRoleLabel: ROLE_LABELS[visited.role],
            });
          }
        }
      }
    }

    for (const city of [CITY.NORTH, CITY.SOUTH]) {
      if (this.livingInCity(city).some((p) => p.role === ROLE.MAFIA)) {
        this.nightTurnQueue.push({ action: 'mafia_unanimous', city, seat: null });
      }
    }

    for (const city of [CITY.NORTH, CITY.SOUTH]) {
      const doc = this.livingInCity(city).find((p) => p.role === ROLE.DOCTOR);
      if (!doc) continue;
      if (this.isBlockedByProstituteTonight(doc.seat)) {
        this.nightTurnQueue.push({ seat: doc.seat, action: 'doctor_blocked', city });
      } else {
        this.nightTurnQueue.push({ seat: doc.seat, action: 'doctor', city });
      }
    }

    for (const city of [CITY.NORTH, CITY.SOUTH]) {
      const sh = this.livingInCity(city).find((p) => p.role === ROLE.SHERIFF);
      if (sh && !this.isBlockedByProstituteTonight(sh.seat)) {
        this.nightTurnQueue.push({ seat: sh.seat, action: 'sheriff', city });
      } else if (sh && this.isBlockedByProstituteTonight(sh.seat)) {
        this.nightTurnQueue.push({ seat: sh.seat, action: 'sheriff_blocked', city });
      }
    }
    this.nightQueueStage = 'full';
  }

  currentNightTurn() {
    if (this.phase !== PHASE.NIGHT) return null;
    return this.nightTurnQueue[this.nightTurnIndex] ?? null;
  }

  isCurrentNightActor(seat) {
    const t = this.currentNightTurn();
    if (!t) return false;
    if (t.action === 'mafia_unanimous') {
      const p = this.playerBySeat(seat);
      return Boolean(
        p?.alive && p.role === ROLE.MAFIA && p.city === t.city && !this.isBlockedByProstituteTonight(seat),
      );
    }
    return t.seat === seat;
  }

  canActNight(seat) {
    if (this.phase !== PHASE.NIGHT) return false;
    const t = this.currentNightTurn();
    if (t?.action === 'mafia_unanimous') {
      const p = this.playerBySeat(seat);
      if (!p?.alive || p.role !== ROLE.MAFIA || p.city !== t.city) return false;
      if (this.isBlockedByProstituteTonight(seat)) return false;
      return this.night.mafiaVotes[seat] == null;
    }
    if (!this.isCurrentNightActor(seat)) return false;
    const p = this.playerBySeat(seat);
    if (!p?.alive) return false;
    if (this.nightTurnSubmitted.has(seat)) return false;
    return true;
  }

  isProstituteGuestTonight(seat) {
    return this.isBlockedByProstituteTonight(seat);
  }

  submitProstitute(seat, targetSeat) {
    if (this.twoHumanMode && this.controlledBy(seat) !== this.activeTeam) {
      return { ok: false, error: 'Сейчас ход другой команды' };
    }
    if (!this.canActNight(seat)) return { ok: false, error: 'Не ваш ход' };
    const p = this.playerBySeat(seat);
    if (p.role !== ROLE.PROSTITUTE) return { ok: false, error: 'Не ваша роль' };
    if (targetSeat === seat) return { ok: false, error: 'Себя выбрать нельзя' };
    const t = this.playerBySeat(targetSeat);
    if (!t?.alive) return { ok: false, error: 'Цель должна быть жива' };
    this.night.prostituteVisit[p.city] = targetSeat;
    this._completeNightTurn(seat);
    return { ok: true };
  }

  submitMafiaVote(seat, targetSeat) {
    const t = this.currentNightTurn();
    if (!t || t.action !== 'mafia_unanimous') return { ok: false, error: 'Не фаза голоса мафии' };
    if (!this.canActNight(seat)) return { ok: false, error: 'Не ваш ход' };
    const p = this.playerBySeat(seat);
    if (p.role !== ROLE.MAFIA) return { ok: false, error: 'Только мафия голосует на выстрел' };
    const target = this.playerBySeat(targetSeat);
    if (!target?.alive) return { ok: false, error: 'Цель мертва' };
    if (target.city === p.city) return { ok: false, error: 'Стреляйте в чужой клан' };
    if (!this.canMafiaShootTarget(seat, targetSeat)) {
      return { ok: false, error: 'Дон неуязвим, пока живы мафии его команды' };
    }
    this.night.mafiaVotes[seat] = targetSeat;
    this._tryFinishMafiaUnanimous(t.city);
    return { ok: true };
  }

  _computeMafiaUnanimousShot(city) {
    const voters = this.livingMafiaVoters(city);
    if (voters.length === 0) return null;
    if (!voters.every((m) => this.night.mafiaVotes[m.seat] != null)) return null;
    const votes = voters.map((m) => this.night.mafiaVotes[m.seat]);
    if (!votes.every((v) => v === votes[0])) return null;
    const target = votes[0];
    if (!this.canMafiaShootTarget(null, target)) return null;
    return target;
  }

  _tryFinishMafiaUnanimous(city) {
    const voters = this.livingMafiaVoters(city);
    if (voters.length === 0) return;
    if (!voters.every((m) => this.night.mafiaVotes[m.seat] != null)) return;
    this._finishMafiaUnanimousPhase(city, false);
  }

  _finishMafiaUnanimousPhase(city, timedOut) {
    const turn = this.currentNightTurn();
    if (!turn || turn.action !== 'mafia_unanimous' || turn.city !== city) return;
    const shot = this._computeMafiaUnanimousShot(city);
    this.night.mafiaShot[city] = shot;
    if (timedOut && shot == null) {
      this.addLog(`${CITY_LABELS[city]}: мафия не успела договориться — холостой выстрел.`, {
        scope: 'city',
        city,
      });
    } else if (shot == null) {
      this.addLog(`${CITY_LABELS[city]}: нет единогласной цели — холостой выстрел.`, {
        scope: 'city',
        city,
      });
    } else {
      const t = this.playerBySeat(shot);
      this.addLog(`${CITY_LABELS[city]}: мафия стреляет в ${t?.name ?? '?'}.`, {
        scope: 'city',
        city,
      });
    }
    const humanBMafia = this.twoHumanMode && city === CITY.SOUTH;
    this._advanceNightTurnAfterPhase();
    if (humanBMafia) this.setPendingHandoffToActiveTeam();
  }

  /** Ограничения лечения — см. docs/night-algorithms.ru.md (раздел «Доктор»). */
  canDoctorHealTarget(doctorSeat, targetSeat) {
    const doc = this.playerBySeat(doctorSeat);
    const t = this.playerBySeat(targetSeat);
    if (!doc || doc.role !== ROLE.DOCTOR || !t?.alive) return false;
    if (t.city !== doc.city) return false;
    if (targetSeat === doctorSeat && this.doctorSelfHealedEver[doctorSeat]) return false;
    const byTarget = this.doctorHealNightByTarget[doctorSeat];
    const lastNight = byTarget?.[targetSeat];
    if (lastNight != null && this.dayNumber - lastNight < 3) return false;
    return true;
  }

  submitDoctor(seat, targetSeat) {
    if (this.twoHumanMode && this.controlledBy(seat) !== this.activeTeam) {
      return { ok: false, error: 'Сейчас ход другой команды' };
    }
    if (!this.canActNight(seat)) return { ok: false, error: 'Не ваш ход' };
    const p = this.playerBySeat(seat);
    if (p.role !== ROLE.DOCTOR) return { ok: false, error: 'Не ваша роль' };
    const t = this.playerBySeat(targetSeat);
    if (!t?.alive) return { ok: false, error: 'Цель должна быть жива' };
    if (t.city !== p.city) return { ok: false, error: 'Лечите только союзника своей команды' };
    if (targetSeat === seat && this.doctorSelfHealedEver[seat]) {
      return { ok: false, error: 'Себя можно лечить не более одного раза за игру' };
    }
    const lastNight = this.doctorHealNightByTarget[seat]?.[targetSeat];
    if (lastNight != null && this.dayNumber - lastNight < 3) {
      return {
        ok: false,
        error: 'Этого союзника нельзя лечить следующую ночь и ещё одну после неё (с третьей ночи можно)',
      };
    }
    this.night.heals[p.city] = targetSeat;
    this._completeNightTurn(seat);
    return { ok: true };
  }

  /** Дон и мафия считаются «мафией» для проверки шерифа — см. docs/night-algorithms.ru.md */
  isMafiaAlignment(role) {
    return role === ROLE.DON || role === ROLE.MAFIA;
  }

  canSheriffCheckTarget(sheriffSeat, targetSeat) {
    const sheriff = this.playerBySeat(sheriffSeat);
    const t = this.playerBySeat(targetSeat);
    if (!sheriff || sheriff.role !== ROLE.SHERIFF || !t?.alive) return false;
    return t.city !== sheriff.city;
  }

  _buildSheriffCheckResult(sheriffCity, target) {
    const mafia = this.isMafiaAlignment(target.role);
    return {
      seat: target.seat,
      name: target.name,
      mafia,
      city: sheriffCity,
    };
  }

  submitSheriff(seat, targetSeat) {
    if (this.twoHumanMode && this.controlledBy(seat) !== this.activeTeam) {
      return { ok: false, error: 'Сейчас ход другой команды' };
    }
    if (!this.canActNight(seat)) return { ok: false, error: 'Не ваш ход' };
    const p = this.playerBySeat(seat);
    if (p.role !== ROLE.SHERIFF) return { ok: false, error: 'Не ваша роль' };
    if (!this.canSheriffCheckTarget(seat, targetSeat)) {
      return { ok: false, error: 'Выберите живого игрока противоположной команды' };
    }
    this.night.sheriff[p.city] = targetSeat;
    this._completeNightTurn(seat);
    return { ok: true };
  }

  skipCurrentNightTurn() {
    const t = this.currentNightTurn();
    if (!t) return;
    if (t.action === 'mafia_unanimous') {
      this._finishMafiaUnanimousPhase(t.city, true);
      return;
    }
    if (t.seat != null && this.nightTurnSubmitted.has(t.seat)) return;
    if (t.seat != null) {
      const p = this.playerBySeat(t.seat);
      if (p) {
        this.addLog(`${p.name} (${CITY_LABELS[p.city]}): время вышло, ход пропущен.`, {
          scope: 'city',
          city: p.city,
        });
      }
      this._completeNightTurn(t.seat, true);
    }
  }

  maybeAutoSkipBlockedNightTurn() {
    const t = this.currentNightTurn();
    if (!t || (t.action !== 'doctor_blocked' && t.action !== 'sheriff_blocked')) return false;
    if (this.nightTurnSubmitted.has(t.seat)) return false;
    const p = this.playerBySeat(t.seat);
    const owner = this.twoHumanMode ? this.controlledBy(t.seat) : null;
    this.addLog(`${p?.name ?? '?'}: вы гость путаны — ночной ход пропущен.`, {
      scope: owner ? 'player' : 'city',
      player: owner ?? undefined,
      city: p?.city,
    });
    this._completeNightTurn(t.seat, true);
    return true;
  }

  _advanceNightTurnAfterPhase() {
    this.nightTurnIndex += 1;
    if (this.nightQueueStage === 'prostitutes' && this.nightTurnIndex >= this.nightTurnQueue.length) {
      this._appendRestOfNightQueue();
    }
    if (this.nightTurnIndex >= this.nightTurnQueue.length) {
      this.resolveNight();
      return;
    }
    this.maybeAutoSkipBlockedNightTurn();
    if (this.twoHumanMode) this.syncNightActiveTeam();
  }

  _completeNightTurn(seat, skipped = false) {
    const humanActed = Boolean(this.twoHumanMode && !skipped && this.controlledBy(seat));
    this.nightTurnSubmitted.add(seat);
    if (!skipped) {
      const p = this.playerBySeat(seat);
      if (p) {
        this.addLog(`Ночь: ${p.name} (${CITY_LABELS[p.city]}) сделал ход.`, {
          scope: 'city',
          city: p.city,
        });
      }
    }
    this._advanceNightTurnAfterPhase();
    if (humanActed) this.setPendingHandoffToActiveTeam();
  }

  resolveNight() {
    this.dawnDeaths = [];
    this.sheriffLastResult = null;
    this.prostituteLastResult = null;

    const saves = [];
    const visits = [];
    const shotTargets = new Map();
    const mafiaShots = [];
    const shotPreventedByDoctor = [];
    const shotPreventedByProstitute = [];

    for (const city of [CITY.NORTH, CITY.SOUTH]) {
      const shotTarget = this.night.mafiaShot[city];
      const targetName = shotTarget != null ? this.playerBySeat(shotTarget)?.name : null;
      mafiaShots.push({ city, targetSeat: shotTarget, targetName });
      if (shotTarget != null) {
        if (!shotTargets.has(shotTarget)) shotTargets.set(shotTarget, []);
        shotTargets.get(shotTarget).push(city);
      }
    }

    const prostituteSacrificeDeaths = [];
    for (const city of [CITY.NORTH, CITY.SOUTH]) {
      const visitSeat = this.night.prostituteVisit[city];
      const prost = this.livingInCity(city).find((p) => p.role === ROLE.PROSTITUTE);
      if (visitSeat == null || !prost?.alive) continue;
      if (shotTargets.has(visitSeat)) {
        const guest = this.playerBySeat(visitSeat);
        shotTargets.delete(visitSeat);
        prostituteSacrificeDeaths.push(prost.seat);
        shotPreventedByProstitute.push({
          city,
          prostituteName: prost.name,
          targetName: guest?.name ?? '?',
        });
        this.addLog(
          `Путана ${prost.name} (${CITY_LABELS[city]}) погибает, спасая ${this.playerBySeat(visitSeat).name} от выстрела.`,
        );
      }
    }

    const healByTarget = new Map();
    for (const city of [CITY.NORTH, CITY.SOUTH]) {
      const doctor = this.livingInCity(city).find((p) => p.role === ROLE.DOCTOR);
      const healSeat = this.night.heals[city];
      if (doctor && healSeat != null) {
        const target = this.playerBySeat(healSeat);
        if (target?.alive) {
          healByTarget.set(healSeat, { doctorCity: city, doctorName: doctor.name });
          saves.push({
            city,
            doctorName: doctor.name,
            targetName: target.name,
            targetSeat: healSeat,
          });
          if (!this.doctorHealNightByTarget[doctor.seat]) this.doctorHealNightByTarget[doctor.seat] = {};
          this.doctorHealNightByTarget[doctor.seat][healSeat] = this.dayNumber;
          if (healSeat === doctor.seat) this.doctorSelfHealedEver[doctor.seat] = true;
        }
      }

      const visitSeat = this.night.prostituteVisit[city];
      if (visitSeat != null) {
        const prost = this.livingInCity(city).find((p) => p.role === ROLE.PROSTITUTE);
        const visited = this.playerBySeat(visitSeat);
        if (prost && visited?.alive) {
          visits.push({
            city,
            prostituteName: prost.name,
            targetName: visited.name,
            targetSeat: visitSeat,
          });
          if (prost.isHuman) {
            this.prostituteLastResult = this._buildProstituteIntel(prost, visited);
          }
        }
      }

      const sheriff = this.livingInCity(city).find((p) => p.role === ROLE.SHERIFF);
      if (sheriff?.isHuman && this.night.sheriff[city] != null) {
        const t = this.playerBySeat(this.night.sheriff[city]);
        if (t?.alive) this.sheriffLastResult = this._buildSheriffCheckResult(city, t);
      }
    }

    let sheriffCheck = null;
    for (const city of [CITY.NORTH, CITY.SOUTH]) {
      const checkSeat = this.night.sheriff[city];
      if (checkSeat == null) continue;
      const sheriff = this.playersInCity(city).find((p) => p.role === ROLE.SHERIFF);
      const t = this.playerBySeat(checkSeat);
      if (!sheriff || !t) continue;
      const result = this._buildSheriffCheckResult(city, t);
      sheriffCheck = {
        city,
        sheriffSeat: sheriff.seat,
        sheriffPlayer: this.twoHumanMode ? this.controlledBy(sheriff.seat) : 'human',
        targetSeat: checkSeat,
        targetName: t.name,
        mafia: result.mafia,
      };
      break;
    }

    for (const [targetSeat, shooterCities] of shotTargets) {
      if (healByTarget.has(targetSeat)) {
        const save = healByTarget.get(targetSeat);
        const target = this.playerBySeat(targetSeat);
        shotPreventedByDoctor.push({
          city: save.doctorCity,
          doctorName: save.doctorName,
          targetName: target?.name ?? '?',
          fromCities: shooterCities,
        });
        continue;
      }
      const dead = this.playerBySeat(targetSeat);
      if (!dead?.alive) continue;
      if (this.isDonImmune(targetSeat)) {
        this.addLog(
          `Выстрел не убивает ${dead.name}: Дон ${CITY_LABELS[dead.city]} неуязвим, пока живы мафии команды.`,
        );
        continue;
      }
      dead.alive = false;
      this.dawnDeaths.push({
        seat: targetSeat,
        name: dead.name,
        role: dead.role,
        city: dead.city,
        fromCities: shooterCities,
      });
    }

    for (const seat of prostituteSacrificeDeaths) {
      const dead = this.playerBySeat(seat);
      if (!dead?.alive) continue;
      dead.alive = false;
      this.dawnDeaths.push({
        seat,
        name: dead.name,
        role: dead.role,
        city: dead.city,
        fromSacrifice: true,
      });
    }

    this.dawnNightSummary = {
      kills: [...this.dawnDeaths],
      saves,
      prostituteVisits: visits,
      mafiaShots,
      shotPreventedByDoctor,
      shotPreventedByProstitute,
      prostituteTeamReveals: [...this.night.prostituteTeamReveals],
      sheriffCheck,
      prostitutePrivatePlayer: (() => {
        if (!this.prostituteLastResult) return null;
        const prost = this.players.find((p) => p.role === ROLE.PROSTITUTE);
        if (!prost) return null;
        return this.twoHumanMode ? this.controlledBy(prost.seat) : 'human';
      })(),
    };
    this._logNightSummary(saves, visits);

    this._checkAllCityWins('dawn');
    if (this.winner) {
      this.phase = PHASE.GAME_OVER;
      return;
    }

    this.phase = PHASE.DAWN;
  }

  /** Личный итог визита путаны — см. исключение «окно» в docs/night-algorithms.ru.md */
  _buildProstituteIntel(prost, visited) {
    if (visited.role === ROLE.PROSTITUTE && visited.city !== prost.city) {
      const guestSeat = this.night.prostituteVisit[visited.city];
      const guest = guestSeat != null ? this.playerBySeat(guestSeat) : null;
      if (guest) {
        return {
          kind: 'window',
          city: prost.city,
          name: visited.name,
          visitedSeat: visited.seat,
          guestName: guest.name,
          guestSeat: guest.seat,
          role: guest.role,
          roleLabel: ROLE_LABELS[guest.role],
        };
      }
      return {
        kind: 'window',
        city: prost.city,
        name: visited.name,
        visitedSeat: visited.seat,
        guestName: null,
        noGuest: true,
      };
    }
    return {
      kind: 'direct',
      city: prost.city,
      seat: visited.seat,
      name: visited.name,
      role: visited.role,
      roleLabel: ROLE_LABELS[visited.role],
    };
  }

  _logNightSummary(saves, visits) {
    this.addLog('—— Итоги ночи ——');
    if (this.dawnDeaths.length === 0) {
      this.addLog('От выстрелов никто не погиб.');
    } else {
      for (const d of this.dawnDeaths) {
        const from = (d.fromCities || [])
          .map((c) => CITY_LABELS[c])
          .join(' и ');
        this.addLog(
          `Погиб: ${d.name} (${CITY_LABELS[d.city]}, ${ROLE_LABELS_SHORT(d.role)})${from ? ` — выстрел из ${from}` : ''}.`,
        );
      }
    }
    for (const city of [CITY.NORTH, CITY.SOUTH]) {
      const save = saves.find((s) => s.city === city);
      const doc = this.livingInCity(city).find((p) => p.role === ROLE.DOCTOR);
      if (save) {
        this.addLog(`Доктор (${CITY_LABELS[city]}, ${save.doctorName}): лечил ${save.targetName}.`, {
          scope: 'city',
          city,
        });
      } else if (this.playersInCity(city).some((p) => p.role === ROLE.DOCTOR && p.alive)) {
        this.addLog(`Доктор (${CITY_LABELS[city]}, ${doc?.name ?? '—'}): без лечения.`, {
          scope: 'city',
          city,
        });
      }
    }
    for (const city of [CITY.NORTH, CITY.SOUTH]) {
      const visit = visits.find((v) => v.city === city);
      if (visit) {
        this.addLog(`Путана (${CITY_LABELS[city]}, ${visit.prostituteName}): посетила ${visit.targetName}.`);
      }
    }
    for (const rev of this.night.prostituteTeamReveals) {
      this.addLog(
        `Команда ${CITY_LABELS[rev.teamCity]}: у путаны в гостях был ${rev.guestName} (${rev.guestRoleLabel}).`,
        { scope: 'city', city: rev.teamCity },
      );
    }
  }

  beginDayNominate() {
    this.phase = PHASE.DAY_NOMINATE;
    this.lynchOutcomeByCity = { [CITY.NORTH]: null, [CITY.SOUTH]: null };
    this.nominations = { [CITY.NORTH]: {}, [CITY.SOUTH]: {} };
    if (this.twoHumanMode) {
      this.activeTeam = 'A';
      this.addLog(`День ${this.dayNumber}: выдвижение — сначала команда A (Север), затем B (Юг).`);
    } else {
      this.addLog(`День ${this.dayNumber}: выдвижение в обоих городах.`);
    }
  }

  canNominateTarget(nominatorSeat, targetSeat) {
    if (targetSeat == null) return true;
    const p = this.playerBySeat(nominatorSeat);
    const t = this.playerBySeat(targetSeat);
    if (!p?.alive || !t?.alive) return false;
    if (t.city === p.city) return false;
    if (this.isDonImmune(targetSeat)) return false;
    if (this.dayNumber === 1 && targetSeat === this.donSeatByCity[t.city]) return false;
    return true;
  }

  nominate(seat, targetSeat) {
    if (this.phase !== PHASE.DAY_NOMINATE) return { ok: false, error: 'Не фаза выдвижения' };
    const p = this.playerBySeat(seat);
    if (!p?.alive) return { ok: false, error: 'Вы мертвы' };
    const city = p.city;
    if (this.nominations[city][seat] != null) return { ok: false, error: 'Уже выдвинули' };
    if (targetSeat == null) {
      this.nominations[city][seat] = null;
      return { ok: true };
    }
    const t = this.playerBySeat(targetSeat);
    if (t?.city === city) {
      return { ok: false, error: 'Кандидат только из команды соперника' };
    }
    if (!this.canNominateTarget(seat, targetSeat)) {
      if (this.isDonImmune(targetSeat)) {
        return { ok: false, error: 'Дона нельзя выдвигать, пока живы мафии его команды' };
      }
      if (this.dayNumber === 1 && targetSeat === this.donSeatByCity[t.city]) {
        return { ok: false, error: 'В день 1 Дона выдвигать нельзя' };
      }
      return { ok: false, error: 'Недопустимая цель' };
    }
    this.nominations[city][seat] = targetSeat;
    return { ok: true };
  }

  beginDayDebate() {
    this.phase = PHASE.DAY_DEBATE;
  }

  beginDayVote() {
    this.phase = PHASE.DAY_VOTE;
    this.lynchVotes = { [CITY.NORTH]: {}, [CITY.SOUTH]: {} };
    if (this.twoHumanMode) {
      this.activeTeam = 'A';
      this.addLog('Голосование: сначала команда A (Север), затем B (Юг).');
    }
    for (const city of [CITY.NORTH, CITY.SOUTH]) {
      const candidates = this._nomineeSet(city);
      if (candidates.length) {
        this.addLog(
          `Голос (${CITY_LABELS[city]}): ${[...candidates].map((s) => this.playerBySeat(s).name).join(', ')}`,
          { scope: 'city', city },
        );
      }
    }
  }

  _nomineeSet(city) {
    const set = new Set();
    for (const v of Object.values(this.nominations[city])) {
      if (v != null) set.add(v);
    }
    return set;
  }

  castLynchVote(seat, targetSeat) {
    if (this.phase !== PHASE.DAY_VOTE) return { ok: false, error: 'Не фаза голоса' };
    const p = this.playerBySeat(seat);
    if (!p?.alive) return { ok: false, error: 'Вы мертвы' };
    const city = p.city;
    if (this.lynchVotes[city][seat] != null) return { ok: false, error: 'Уже проголосовали' };
    if (targetSeat != null) {
      const target = this.playerBySeat(targetSeat);
      if (target?.city === city) {
        return { ok: false, error: 'Голос только за кандидата команды соперника' };
      }
      const nominees = this._nomineeSet(city);
      if (!nominees.has(targetSeat) && nominees.size > 0) {
        return { ok: false, error: 'Только за кандидатов' };
      }
      if (this.isDonImmune(targetSeat)) {
        return { ok: false, error: 'Дона нельзя казнить, пока живы мафии его команды' };
      }
    }
    this.lynchVotes[city][seat] = targetSeat;
    return { ok: true };
  }

  resolveLynchForCity(city) {
    if (this.cityWinner[city]) return;
    const votes = {};
    for (const p of this.livingInCity(city)) {
      const choice = this.lynchVotes[city][p.seat];
      if (choice == null) continue;
      votes[choice] = (votes[choice] || 0) + 1;
    }

    const entries = Object.entries(votes);
    this.lynchTargets[city] = null;

    if (entries.length === 0) {
      this.addLog(`${CITY_LABELS[city]}: казни нет.`);
      this.lynchOutcomeByCity[city] = { kind: 'no_vote' };
      return;
    }
    const max = Math.max(...entries.map(([, c]) => c));
    const leaders = entries.filter(([, c]) => c === max);
    if (leaders.length > 1) {
      this.addLog(`${CITY_LABELS[city]}: ничья — никто не уходит.`);
      this.lynchOutcomeByCity[city] = { kind: 'tie', votes };
      return;
    }
    const seat = Number(leaders[0][0]);
    const dead = this.playerBySeat(seat);
    if (this.isDonImmune(seat)) {
      this.addLog(`${CITY_LABELS[city]}: Дон ${dead.name} неуязвим — казни нет.`);
      this.lynchOutcomeByCity[city] = { kind: 'don_immune', name: dead.name, votes };
      return;
    }
    dead.alive = false;
    this.lynchTargets[city] = { seat, name: dead.name, role: dead.role };
    this.lynchOutcomeByCity[city] = {
      kind: 'executed',
      seat,
      name: dead.name,
      role: dead.role,
      votes,
    };
    this.addLog(`(${CITY_LABELS[city]}) казнён ${dead.name} (${ROLE_LABELS_SHORT(dead.role)}).`);
  }

  _buildRoundSummary() {
    const night = this.dawnNightSummary
      ? { ...this.dawnNightSummary, kills: [...this.dawnNightSummary.kills] }
      : null;
    const nominationsByCity = { [CITY.NORTH]: [], [CITY.SOUTH]: [] };
    for (const city of [CITY.NORTH, CITY.SOUTH]) {
      for (const p of this.playersInCity(city)) {
        if (this.nominations[city][p.seat] === undefined) continue;
        const targetSeat = this.nominations[city][p.seat];
        nominationsByCity[city].push({
          voterName: p.name,
          voterSeat: p.seat,
          targetSeat,
          targetName: targetSeat != null ? this.playerBySeat(targetSeat)?.name : null,
        });
      }
    }
    this.roundSummary = {
      dayNumber: this.dayNumber,
      night,
      nominationsByCity,
      lynchByCity: {
        [CITY.NORTH]: this.lynchOutcomeByCity[CITY.NORTH],
        [CITY.SOUTH]: this.lynchOutcomeByCity[CITY.SOUTH],
      },
    };
  }

  resolveLynch() {
    for (const city of [CITY.NORTH, CITY.SOUTH]) this.resolveLynchForCity(city);
    this._buildRoundSummary();
    this._checkAllCityWins('lynch');
    if (this.winner) {
      this.phase = PHASE.GAME_OVER;
      return;
    }
    this.phase = PHASE.DAY_RESULT;
  }

  _checkCityWin(city, when) {
    if (this.cityWinner[city]) return;
    const black = this.livingBlackCount(city);
    const red = this.livingRedCount(city);
    if (black === 0) {
      this.cityWinner[city] = SIDE.RED;
      this.addLog(`${CITY_LABELS[city]}: красные очистили город (${when}).`);
      return;
    }
    if (black > red) {
      this.cityWinner[city] = SIDE.BLACK;
      this.addLog(`${CITY_LABELS[city]}: чёрные взяли перевес (${when}).`);
    }
  }

  _checkAllCityWins(when) {
    for (const city of [CITY.NORTH, CITY.SOUTH]) this._checkCityWin(city, when);
    const open = [CITY.NORTH, CITY.SOUTH].filter((c) => !this.cityWinner[c]);
    const humanCity = this.humanCity();
    if (this.cityWinner[humanCity]) {
      this.winner = this.cityWinner[humanCity];
      this.winnerReason = `Ваш город ${CITY_LABELS[humanCity]} завершён (${when}).`;
      this.phase = PHASE.GAME_OVER;
      return;
    }
    if (open.length === 0) {
      this.winner = SIDE.RED;
      this.winnerReason = `Оба города завершились (${when}).`;
    }
  }

  beginNextNight() {
    this.dayNumber += 1;
    this.phase = PHASE.NIGHT;
    this.dawnDeaths = [];
    this.dawnNightSummary = null;
    this.roundSummary = null;
    this.nominations = { [CITY.NORTH]: {}, [CITY.SOUTH]: {} };
    this.lynchVotes = { [CITY.NORTH]: {}, [CITY.SOUTH]: {} };
    this._startNightQueue();
    this.addLog(`Ночь ${this.dayNumber}.`);
  }

  advanceFromDawn() {
    if (this.winner) {
      this.phase = PHASE.GAME_OVER;
      return;
    }
    this.beginDayNominate();
  }

  advanceFromDayResult() {
    if (this.winner) {
      this.phase = PHASE.GAME_OVER;
      return;
    }
    this.beginNextNight();
  }

  nominationsComplete(city) {
    for (const p of this.livingInCity(city)) {
      if (this.nominations[city][p.seat] === undefined && !p.isHuman) continue;
      if (this.nominations[city][p.seat] === undefined) return false;
    }
    return true;
  }

  lynchVotesComplete(city) {
    for (const p of this.livingInCity(city)) {
      if (this.cityWinner[city]) return true;
      if (this.lynchVotes[city][p.seat] === undefined) return false;
    }
    return true;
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