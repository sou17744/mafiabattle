import { startServer } from './index.mjs';
import { WebSocket } from 'ws';

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function connect(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const inbox = [];
  const waiters = [];
  const push = (msg) => {
    if (waiters.length) waiters.shift()(msg);
    else inbox.push(msg);
  };
  ws.on('message', (buf) => push(JSON.parse(buf.toString())));
  const ready = new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  return {
    ws,
    ready,
    send(obj) {
      ws.send(JSON.stringify(obj));
    },
    next() {
      if (inbox.length) return Promise.resolve(inbox.shift());
      return new Promise((resolve) => waiters.push(resolve));
    },
  };
}

function hiddenRoles(view, engine, seat) {
  const own = seat === 'A' ? 'north' : 'south';
  for (const player of view.players) {
    const real = engine.playerBySeat(player.seat);
    const keys = Object.keys(player).sort().join(',');
    assert(
      keys === 'alive,city,controlledBy,isHuman,name,role,seat',
      `лишние поля игрока: ${keys}`,
    );
    if (player.city === own) {
      assert(player.role === real.role, `своя роль скрыта, место ${player.seat}`);
    } else if (!real.alive) {
      assert(player.role === real.role, `роль мёртвого скрыта, место ${player.seat}`);
    } else if (real.role === 'don') {
      assert(player.role === 'don', 'дон соперника должен оставаться открытым');
    } else {
      assert(player.role == null, `утечка роли ${real.role} места ${player.seat} игроку ${seat}`);
    }
  }
  const blob = JSON.stringify(view);
  for (const banned of ['"nightTurnQueue"', '"mafiaVotes"', '"prostituteVisit":', '"blockedSeats"', '"heals":']) {
    assert(!blob.includes(banned), `в снимке есть ${banned}`);
  }
}

const { port, room, close } = await startServer(0, '127.0.0.1');

try {
  const page = await fetch(`http://127.0.0.1:${port}/`);
  assert(page.status === 200, `лобби не 200, а ${page.status}`);
  const html = await page.text();
  assert(html.includes('Два игрока'), 'в HTML нет заголовка лобби');
  assert(html.includes('Начать партию'), 'в HTML нет кнопки старта');
  assert(!html.includes('http-equiv="refresh"'), 'нельзя обновлять страницу мета-тегом');

  const a = connect(port);
  const b = connect(port);
  await a.ready;
  a.send({ type: 'hello', token: 'player-a-token-0001' });
  let aMsg = await a.next();
  assert(aMsg.type === 'state' && aMsg.yourSeat === 'A', 'первый заход должен занять A');

  a.send({ type: 'claim', seat: 'B' });
  aMsg = await a.next();
  assert(aMsg.yourSeat === 'B', 'свободное место B можно занять явно');
  a.send({ type: 'claim', seat: 'A' });
  aMsg = await a.next();
  assert(aMsg.yourSeat === 'A', 'игрок вернулся на A');

  await b.ready;
  b.send({ type: 'hello', token: 'player-b-token-0002' });
  const bJoin = await b.next();
  assert(bJoin.yourSeat === 'B', `второй заход сел не на B, а на ${bJoin.yourSeat || bJoin.type}`);
  aMsg = await a.next();
  assert(aMsg.seats.B.connected, 'A не видит, что B на связи');

  const c = connect(port);
  await c.ready;
  c.send({ type: 'hello', token: 'player-c-token-0003' });
  const refused = await c.next();
  assert(refused.type === 'refused', 'третий клиент не отклонён');
  assert(!JSON.stringify(refused).includes('"role"'), 'отказ содержит роли');

  a.send({ type: 'action', action: 'start' });
  const aStart = await a.next();
  const bStart = await b.next();
  assert(aStart.phase === 'night' && bStart.phase === 'night', 'партия не началась');
  assert(aStart.canAct && aStart.currentNightTurn.action === 'prostitute', 'ход не у путаны A');
  assert(aStart.currentNightTurn.seat != null, 'A не видит место своей путаны');
  assert(aStart.remainingMs > 50_000 && aStart.remainingMs <= 60_000, `таймер не 60 с: ${aStart.remainingMs}`);
  assert(!bStart.canAct && !bStart.canSkip, 'B может ходить в ход A');
  assert(bStart.currentNightTurn.seat == null, 'B видит место чужой путаны');
  assert(bStart.currentNightTurn.action === 'prostitute', 'B не видит, что ход путаны');
  assert(String(aStart.pendingHandoff).includes('путана'), 'нет передачи хода');
  assert(String(bStart.pendingHandoff).includes('путана'), 'передача хода не пришла B');
  hiddenRoles(aStart, room.engine, 'A');
  hiddenRoles(bStart, room.engine, 'B');

  const northProst = room.engine.players.find((p) => p.city === 'north' && p.role === 'prostitute');
  assert(aStart.actingSeat === northProst.seat, 'ход A указывает не на путану');
  assert(bStart.actingSeat == null, 'B получил место действующей роли');

  b.send({ type: 'action', action: 'prostitute', targetSeat: 0, seat: 'A' });
  const bDenied = await b.next();
  assert(bDenied.type === 'error', 'чужой ход не отклонён');
  const bStill = await b.next();
  assert(bStill.nightTurnIndex === aStart.nightTurnIndex, 'чужое действие сдвинуло ночь');
  assert(room.engine.night.prostituteVisit.north == null, 'визит A записался от B');

  const guest = room.engine.players.find(
    (p) => p.city === 'south' && p.alive && p.role === 'civilian',
  );
  const victim = room.engine.players.find((p) => p.city === 'south' && p.role === 'mafia');
  a.send({ type: 'action', action: 'prostitute', targetSeat: guest.seat });
  const aVisit = await a.next();
  const bVisit = await b.next();
  assert(aVisit.canAct === false && bVisit.canAct === true, 'ход не перешёл к B');
  assert(aVisit.currentNightTurn.seat == null, 'A видит место путаны B');
  assert(bVisit.currentNightTurn.seat != null, 'B не видит свою путану');
  hiddenRoles(aVisit, room.engine, 'A');
  hiddenRoles(bVisit, room.engine, 'B');

  a.send({ type: 'action', action: 'mafia', targetSeat: victim.seat });
  const aLocked = await a.next();
  assert(aLocked.type === 'error', 'A стреляет в ход B');
  await a.next();

  b.send({ type: 'action', action: 'skip' });
  await b.next();
  await a.next();
  assert(room.engine.currentNightTurn()?.action === 'mafia_unanimous', 'после путан нет выстрела');
  assert(room.engine.activeTeam === 'A', 'выстрел начался не с A');

  const donSouth = room.engine.donSeatByCity.south;
  a.send({ type: 'action', action: 'mafia', targetSeat: donSouth });
  const immune = await a.next();
  assert(immune.type === 'error', 'выстрел в живого дона прошёл');
  await a.next();

  a.send({ type: 'action', action: 'mafia', targetSeat: victim.seat });
  const aShot = await a.next();
  const bShot = await b.next();
  assert(room.engine.night.mafiaShot.north === victim.seat, 'выстрел A не записан');
  assert(
    aShot.players.find((p) => p.seat === victim.seat).role == null,
    'A видит роль живой мафии юга',
  );
  hiddenRoles(aShot, room.engine, 'A');
  hiddenRoles(bShot, room.engine, 'B');

  const northVictim = room.engine.players.find(
    (p) => p.city === 'north' && p.role === 'civilian',
  );
  b.send({ type: 'action', action: 'mafia', targetSeat: northVictim.seat });
  await b.next();
  await a.next();

  let aDawnView = null;
  let bDawnView = null;
  for (let i = 0; i < 8 && room.engine.phase === 'night'; i += 1) {
    const seat = room.engine.activeTeam;
    const client = seat === 'A' ? a : b;
    const other = seat === 'A' ? b : a;
    client.send({ type: 'action', action: 'skip' });
    const mine = await client.next();
    const theirs = await other.next();
    if (seat === 'A') {
      aDawnView = mine;
      bDawnView = theirs;
    } else {
      bDawnView = mine;
      aDawnView = theirs;
    }
  }
  assert(room.engine.phase === 'dawn', `ожидался рассвет, фаза ${room.engine.phase}`);
  assert(aDawnView.phase === 'dawn' && bDawnView.phase === 'dawn', 'клиенты не на рассвете');
  const dead = aDawnView.players.find((p) => p.seat === victim.seat);
  assert(dead && dead.alive === false && dead.role === 'mafia', 'мертвый не показывает роль');
  hiddenRoles(aDawnView, room.engine, 'A');
  hiddenRoles(bDawnView, room.engine, 'B');
  const aBlob = JSON.stringify(aDawnView);
  const bBlob = JSON.stringify(bDawnView);
  assert(aBlob.includes('"roleLabel"'), 'A не получил личный итог путаны');
  assert(!bBlob.includes('"roleLabel"'), 'личный итог путаны A утёк к B');
  assert(aBlob.includes('да') || aBlob.includes('нет') || bBlob.includes('не проверял'), 'журнал шерифа без да/нет');
  const sheriffLines = [...aDawnView.log, ...bDawnView.log].map((entry) => entry.text).join('\n');
  assert(sheriffLines.includes('не проверял') || sheriffLines.includes('да') || sheriffLines.includes('нет'), 'нет строки шерифа');

  a.send({ type: 'action', action: 'skip' });
  const aDay = await a.next();
  const bDay = await b.next();
  assert(aDay.phase === 'day_nominate' && bDay.phase === 'day_nominate', 'после рассвета нет выдвижения');
  assert(aDay.canAct && aDay.activeTeam === 'A', 'выдвижение не у A');
  assert(!bDay.canAct && !bDay.canSkip, 'B может выдвигать в ход A');
  const enemy = aDay.validTargets[0];
  b.send({ type: 'action', action: 'nominate', targetSeat: enemy });
  const bNom = await b.next();
  assert(bNom.type === 'error', 'чужое выдвижение не отклонено');
  await b.next();

  a.ws.close();
  const bAway = await b.next();
  assert(bAway.seats.A.connected === false, 'B не увидел отключение A');
  const a2 = connect(port);
  await a2.ready;
  a2.send({ type: 'hello', token: 'player-a-token-0001' });
  const restored = await a2.next();
  assert(restored.yourSeat === 'A' && restored.phase === 'day_nominate', 'обновление не вернуло место A');
  hiddenRoles(restored, room.engine, 'A');
  const bBack = await b.next();
  assert(bBack.seats.A.connected, 'B не увидел возвращение A');

  const d = connect(port);
  await d.ready;
  d.send({ type: 'hello', token: 'player-d-token-0004' });
  const refusedLater = await d.next();
  assert(refusedLater.type === 'refused', 'новый клиент вошёл в идущую партию');

  console.log('smoke ok', { port });
} finally {
  await close();
}
