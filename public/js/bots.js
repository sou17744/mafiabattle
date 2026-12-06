import { ROLE, SIDE, roleSide, PHASE, CHAIR_COST } from './constants.js';

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function livingOthers(engine, seat) {
  return engine.livingPlayers().filter((p) => p.seat !== seat);
}

function livingRedTargets(engine, seat) {
  return livingOthers(engine, seat).filter((p) => roleSide(p.role) === SIDE.RED);
}

export function botNightAction(engine, seat) {
  const p = engine.playerBySeat(seat);
  if (!p?.alive || p.isHuman) return;

  switch (p.role) {
    case ROLE.PROSTITUTE: {
      const targets = livingOthers(engine, seat);
      const target = pickRandom(targets);
      engine.submitProstitute(seat, target.seat);
      break;
    }
    case ROLE.MAFIA:
    case ROLE.DON: {
      const targets = livingRedTargets(engine, seat);
      if (targets.length) engine.submitMafiaVote(seat, pickRandom(targets).seat);
      else engine.markNightIdle(seat);
      break;
    }
    case ROLE.DOCTOR: {
      const targets = livingOthers(engine, seat);
      const canSelf = !engine.lastDoctorSelfNight;
      const pool = canSelf ? targets : targets.filter((t) => t.seat !== seat);
      if (pool.length) engine.submitDoctor(seat, pickRandom(pool).seat);
      else engine.markNightIdle(seat);
      break;
    }
    case ROLE.SHERIFF: {
      const targets = livingOthers(engine, seat);
      if (targets.length) engine.submitSheriff(seat, pickRandom(targets).seat);
      else engine.markNightIdle(seat);
      break;
    }
    default:
      engine.markNightIdle(seat);
  }
}

export function runAllBotNightActions(engine) {
  for (const p of engine.players) {
    if (!p.isHuman && p.alive && engine.canSubmitNight(p.seat)) {
      botNightAction(engine, p.seat);
    }
  }
}

export function botBuyChair(engine, seat) {
  const p = engine.playerBySeat(seat);
  if (!p?.alive || p.isHuman) return;
  if (p.tokens < CHAIR_COST) return;
  if (engine.chairsTodayCount >= 2) return;
  const targets = livingOthers(engine, seat).filter((t) => t.chairRentedBy == null);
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
  const targets = livingOthers(engine, seat);
  let pool = targets;
  if (engine.dayNumber === 1) {
    pool = targets.filter((t) => t.seat !== engine.donSeat);
  }
  if (Math.random() < 0.15) {
    engine.nominate(seat, null);
    return;
  }
  if (pool.length) engine.nominate(seat, pickRandom(pool).seat);
  else engine.nominate(seat, null);
}

export function runAllBotNominations(engine) {
  for (const p of engine.livingPlayers()) {
    if (!p.isHuman && engine.nominations[p.seat] === undefined) {
      botNominate(engine, p.seat);
    }
  }
}

export function botLynchVote(engine, seat) {
  const p = engine.playerBySeat(seat);
  if (!p?.alive || p.isHuman) return;
  if (p.chairRentedBy != null) return;

  const nominees = new Set(Object.values(engine.nominations).filter((v) => v != null));
  if (!nominees.size) {
    engine.castLynchVote(seat, null);
    return;
  }
  if (Math.random() < 0.2) {
    engine.castLynchVote(seat, null);
    return;
  }
  const list = [...nominees];
  engine.castLynchVote(seat, pickRandom(list));
}

export function botChairProxyVotes(engine) {
  for (const p of engine.livingPlayers()) {
    if (p.chairRentedBy != null && !engine.playerBySeat(p.chairRentedBy).isHuman) {
      const buyer = engine.playerBySeat(p.chairRentedBy);
      if (engine.lynchVotes[buyer.seat] != null) continue;
      const nominees = new Set(Object.values(engine.nominations).filter((v) => v != null));
      if (!nominees.size) {
        engine.castLynchVote(buyer.seat, null);
        engine.castChairProxyVote(buyer.seat, null);
        continue;
      }
      const t = pickRandom([...nominees]);
      engine.castLynchVote(buyer.seat, t);
      engine.castChairProxyVote(buyer.seat, t);
    }
  }
}

export function runAllBotLynchVotes(engine) {
  for (const p of engine.livingPlayers()) {
    if (!p.isHuman && p.chairRentedBy == null && engine.lynchVotes[p.seat] === undefined) {
      botLynchVote(engine, p.seat);
    }
  }
  botChairProxyVotes(engine);
}