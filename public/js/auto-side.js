/** Автоходы только для неигровых мест (без ИИ): пропуск / воздержание. */
import { CITY, PHASE } from './constants.js?v=27';

function oppositeCity(city) {
  return city === CITY.NORTH ? CITY.SOUTH : CITY.NORTH;
}

export function runUncontrolledNightTurn(engine, turn) {
  if (!turn || engine.phase !== PHASE.NIGHT) return;
  if (turn.action === 'mafia_unanimous') {
    runUncontrolledMafia(engine, turn.city);
    return;
  }
  if (turn.seat == null) return;
  const actor = engine.playerBySeat(turn.seat);
  if (!actor || actor.isHuman) return;
  engine.skipCurrentNightTurn();
}

function runUncontrolledMafia(engine, city) {
  const voters = engine.livingMafiaVoters(city).filter((m) => !m.isHuman);
  for (const m of voters) {
    if (engine.night.mafiaVotes[m.seat] == null) engine.submitMafiaVote(m.seat, null);
  }
}

export function runMafiaUnanimousAuto(engine) {
  const turn = engine.currentNightTurn();
  if (!turn || turn.action !== 'mafia_unanimous') return;
  runUncontrolledMafia(engine, turn.city);
}

export function runAllUncontrolledNominations(engine) {
  for (const city of [CITY.NORTH, CITY.SOUTH]) {
    for (const p of engine.livingInCity(city)) {
      if (p.isHuman) continue;
      if (engine.nominations[city][p.seat] === undefined) {
        engine.nominate(p.seat, null);
      }
    }
  }
}

export function runAllUncontrolledLynchVotes(engine) {
  for (const city of [CITY.NORTH, CITY.SOUTH]) {
    for (const p of engine.livingInCity(city)) {
      if (p.isHuman) continue;
      if (engine.lynchVotes[city][p.seat] === undefined) {
        engine.castLynchVote(p.seat, null);
      }
    }
  }
}