import { ROLE, CITY } from './constants.js?v=26';

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function oppositeCity(city) {
  return city === CITY.NORTH ? CITY.SOUTH : CITY.NORTH;
}

export function runMafiaUnanimousBots(engine) {
  const turn = engine.currentNightTurn();
  if (!turn || turn.action !== 'mafia_unanimous') return;
  const city = turn.city;
  const voters = engine.livingMafiaVoters(city).filter((m) => !m.isHuman);
  if (!voters.length) return;
  const targets = engine
    .livingInCity(oppositeCity(city))
    .filter((t) => engine.canMafiaShootTarget(voters[0].seat, t.seat));
  const pick = targets.length ? pickRandom(targets).seat : null;
  if (pick == null) return;
  for (const m of voters) {
    if (engine.night.mafiaVotes[m.seat] == null) engine.submitMafiaVote(m.seat, pick);
  }
}

export function botNightTurn(engine, turn) {
  if (!turn) return;
  const seat = turn.seat;
  const p = engine.playerBySeat(seat);
  if (!p?.alive || p.isHuman) return;

  switch (turn.action) {
    case 'prostitute': {
      if (!engine.canActNight(seat)) return;
      const targets = engine.livingPlayers().filter((t) => t.seat !== seat);
      if (targets.length) engine.submitProstitute(seat, pickRandom(targets).seat);
      else engine.skipCurrentNightTurn();
      break;
    }
    case 'mafia_unanimous':
      runMafiaUnanimousBots(engine);
      break;
    case 'doctor': {
      if (!engine.canActNight(seat)) return;
      const pool = engine.livingInCity(p.city).filter((t) => engine.canDoctorHealTarget(seat, t.seat));
      if (pool.length) engine.submitDoctor(seat, pickRandom(pool).seat);
      else engine.skipCurrentNightTurn();
      break;
    }
    case 'sheriff': {
      if (!engine.canActNight(seat)) return;
      const targets = engine
        .livingInCity(oppositeCity(p.city))
        .filter((t) => engine.canSheriffCheckTarget(seat, t.seat));
      if (targets.length) engine.submitSheriff(seat, pickRandom(targets).seat);
      else engine.skipCurrentNightTurn();
      break;
    }
    default:
      break;
  }
}

export function runBotForCurrentNightTurn(engine) {
  botNightTurn(engine, engine.currentNightTurn());
}

export function botNominate(engine, seat) {
  const p = engine.playerBySeat(seat);
  if (!p?.alive || p.isHuman) return;
  const city = p.city;
  if (engine.cityWinner[city]) return;
  const enemyCity = oppositeCity(city);
  const targets = engine.livingInCity(enemyCity).filter((t) => !engine.isDonImmune(t.seat));
  let pool = targets;
  if (engine.dayNumber === 1) {
    pool = targets.filter((t) => t.seat !== engine.donSeatByCity[enemyCity]);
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

export function runAllBotLynchVotes(engine) {
  for (const city of [CITY.NORTH, CITY.SOUTH]) {
    for (const p of engine.livingInCity(city)) {
      if (!p.isHuman && engine.lynchVotes[city][p.seat] === undefined) {
        botLynchVote(engine, p.seat);
      }
    }
  }
}