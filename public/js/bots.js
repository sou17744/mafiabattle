import { ROLE, SIDE, roleSide, PHASE, CHAIR_COST, CITY } from './constants.js';

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function oppositeCity(city) {
  return city === CITY.NORTH ? CITY.SOUTH : CITY.NORTH;
}

export function botNightTurn(engine, turn) {
  if (!turn) return;
  const seat = turn.seat;
  const p = engine.playerBySeat(seat);
  if (!p?.alive || p.isHuman || !engine.canActNight(seat)) return;

  switch (turn.action) {
    case 'prostitute': {
      const targets = engine.livingInCity(p.city).filter((t) => t.seat !== seat);
      if (targets.length) engine.submitProstitute(seat, pickRandom(targets).seat);
      else engine.skipCurrentNightTurn();
      break;
    }
    case 'mafia': {
      const targets = engine.livingInCity(oppositeCity(p.city));
      if (targets.length) engine.submitMafiaVote(seat, pickRandom(targets).seat);
      else engine.skipCurrentNightTurn();
      break;
    }
    case 'doctor': {
      const targets = engine.livingInCity(p.city);
      const canSelf = !engine.lastDoctorSelfNight[seat];
      const pool = canSelf ? targets : targets.filter((t) => t.seat !== seat);
      if (pool.length) engine.submitDoctor(seat, pickRandom(pool).seat);
      else engine.skipCurrentNightTurn();
      break;
    }
    case 'sheriff': {
      const targets = engine.livingInCity(p.city).filter((t) => t.seat !== seat);
      if (targets.length) engine.submitSheriff(seat, pickRandom(targets).seat);
      else engine.skipCurrentNightTurn();
      break;
    }
    default:
      engine.skipCurrentNightTurn();
  }
}

export function runBotForCurrentNightTurn(engine) {
  botNightTurn(engine, engine.currentNightTurn());
}

export function botBuyChair(engine, seat) {
  const p = engine.playerBySeat(seat);
  if (!p?.alive || p.isHuman) return;
  const city = p.city;
  if (p.tokens < CHAIR_COST) return;
  if (engine.chairsTodayCount[city] >= 2) return;
  const targets = engine.livingInCity(city).filter((t) => t.seat !== seat && t.chairRentedBy == null);
  if (!targets.length) return;
  if (Math.random() < 0.35) engine.buyChair(seat, pickRandom(targets).seat);
}

export function runAllBotChairBuys(engine) {
  const order = [...engine.livingPlayers()].filter((p) => !p.isHuman).sort(() => Math.random() - 0.5);
  for (const p of order) botBuyChair(engine, p.seat);
}

export function botNominate(engine, seat) {
  const p = engine.playerBySeat(seat);
  if (!p?.alive || p.isHuman) return;
  const city = p.city;
  if (engine.cityWinner[city]) return;
  const targets = engine.livingInCity(city).filter((t) => t.seat !== seat);
  let pool = targets;
  if (engine.dayNumber === 1) {
    pool = targets.filter((t) => t.seat !== engine.donSeatByCity[city]);
  }
  if (Math.random() < 0.15) {
    engine.nominate(seat, null);
    return;
  }
  if (pool.length) engine.nominate(seat, pickRandom(pool).seat);
  else engine.nominate(seat, null);
}

export function runAllBotNominations(engine) {
  for (const city of [CITY.NORTH, CITY.SOUTH]) {
    for (const p of engine.livingInCity(city)) {
      if (!p.isHuman && engine.nominations[city][p.seat] === undefined) {
        botNominate(engine, p.seat);
      }
    }
  }
}

export function botLynchVote(engine, seat) {
  const p = engine.playerBySeat(seat);
  if (!p?.alive || p.isHuman) return;
  if (engine.cityWinner[p.city]) return;
  if (p.chairRentedBy != null) return;
  const city = p.city;
  const nominees = new Set(Object.values(engine.nominations[city]).filter((v) => v != null));
  if (!nominees.size) {
    engine.castLynchVote(seat, null);
    return;
  }
  if (Math.random() < 0.2) {
    engine.castLynchVote(seat, null);
    return;
  }
  engine.castLynchVote(seat, pickRandom([...nominees]));
}

export function botChairProxyVotes(engine, city) {
  for (const p of engine.livingInCity(city)) {
    if (p.chairRentedBy == null) continue;
    const buyer = engine.playerBySeat(p.chairRentedBy);
    if (!buyer?.alive || buyer.isHuman) continue;
    if (engine.lynchVotes[city][buyer.seat] != null) {
      engine.castChairProxyVote(buyer.seat, engine.lynchVotes[city][buyer.seat]);
      continue;
    }
    const nominees = new Set(Object.values(engine.nominations[city]).filter((v) => v != null));
    const t = nominees.size ? pickRandom([...nominees]) : null;
    engine.castLynchVote(buyer.seat, t);
    engine.castChairProxyVote(buyer.seat, t);
  }
}

export function runAllBotLynchVotes(engine) {
  for (const city of [CITY.NORTH, CITY.SOUTH]) {
    for (const p of engine.livingInCity(city)) {
      if (!p.isHuman && p.chairRentedBy == null && engine.lynchVotes[city][p.seat] === undefined) {
        botLynchVote(engine, p.seat);
      }
    }
    botChairProxyVotes(engine, city);
  }
}