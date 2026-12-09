export const CITY = {
  NORTH: 'north',
  SOUTH: 'south',
};

/** Север = итальянская мафия, Юг = якудза (два визуальных клана). */
export const TEAM = {
  [CITY.NORTH]: {
    label: 'Итальянская мафия',
    short: 'Мафия',
    css: 'team-italian',
    emblem: '🇮🇹',
  },
  [CITY.SOUTH]: {
    label: 'Японская якудза',
    short: 'Якудза',
    css: 'team-yakuza',
    emblem: '🇯🇵',
  },
};

export const CITY_LABELS = {
  [CITY.NORTH]: TEAM[CITY.NORTH].label,
  [CITY.SOUTH]: TEAM[CITY.SOUTH].label,
};

export const ROLE = {
  DON: 'don',
  MAFIA: 'mafia',
  PROSTITUTE: 'prostitute',
  DOCTOR: 'doctor',
  SHERIFF: 'sheriff',
  CIVILIAN: 'civilian',
};

export const SIDE = {
  BLACK: 'black',
  RED: 'red',
};

export const roleSide = (role) =>
  role === ROLE.DON || role === ROLE.MAFIA ? SIDE.BLACK : SIDE.RED;

export const ROLE_LABELS = {
  [ROLE.DON]: 'Дон',
  [ROLE.MAFIA]: 'Мафия',
  [ROLE.PROSTITUTE]: 'Путана',
  [ROLE.DOCTOR]: 'Доктор',
  [ROLE.SHERIFF]: 'Шериф',
  [ROLE.CIVILIAN]: 'Мирный',
};

/** Короткая подпись на иконке игрока. */
export const ROLE_BADGE = {
  [ROLE.DON]: 'Дон',
  [ROLE.MAFIA]: 'Мафия',
  [ROLE.PROSTITUTE]: 'Путана',
  [ROLE.DOCTOR]: 'Доктор',
  [ROLE.SHERIFF]: 'Шериф',
  [ROLE.CIVILIAN]: 'Мирный',
};

export const ROLE_HELP = {
  [ROLE.DON]:
    'Имя видно всем. Решающий голос при ничьей. Неуязвим, пока живы три мафии команды.',
  [ROLE.MAFIA]: '60 с. Один выстрел команды только в чужую команду. Своих стрелять нельзя.',
  [ROLE.PROSTITUTE]:
    'Первой, 60 с. Выстрел в гостя отменяется — оба живы. Выстрел в саму путану при госте — умирают оба. Блок роли, окно у чужой путаны.',
  [ROLE.DOCTOR]:
    '60 с — лечит только свою команду. Себя 1× за игру; тот же союзник — только с 3-й ночи после лечения.',
  [ROLE.SHERIFF]:
    '60 с. Один вопрос за ночь, только чужая команда. Приложение ответит «Да, это мафия» или «Вы ошиблись: не мафия».',
  [ROLE.CIVILIAN]: 'Красные. Ночью спите.',
};

export const PHASE = {
  LOBBY: 'lobby',
  NIGHT: 'night',
  DAWN: 'dawn',
  DAY_NOMINATE: 'day_nominate',
  DAY_DEBATE: 'day_debate',
  DAY_VOTE: 'day_vote',
  DAY_RESULT: 'day_result',
  GAME_OVER: 'game_over',
};

export const PHASE_LABELS = {
  [PHASE.LOBBY]: 'Выбор места',
  [PHASE.NIGHT]: 'Ночь',
  [PHASE.DAWN]: 'Рассвет',
  [PHASE.DAY_NOMINATE]: 'Выдвижение',
  [PHASE.DAY_DEBATE]: 'Спор',
  [PHASE.DAY_VOTE]: 'Голосование',
  [PHASE.DAY_RESULT]: 'Итог дня',
  [PHASE.GAME_OVER]: 'Конец игры',
};

export const NIGHT_TURN_SECONDS = 60;
export const SHERIFF_ANSWER_YES = 'Да, это мафия';
export const SHERIFF_ANSWER_NO = 'Вы ошиблись: не мафия';
/** Общий таймер трёх мафий одной команды на единогласную цель. */
export const MAFIA_VOTE_SECONDS = 10;

export const PHASE_DURATIONS = {
  [PHASE.DAWN]: 10,
  [PHASE.DAY_NOMINATE]: 40,
  [PHASE.DAY_DEBATE]: 90,
  [PHASE.DAY_VOTE]: 30,
  [PHASE.DAY_RESULT]: 10,
};

export const PLAYERS_PER_CITY = 9;
export const TOTAL_PLAYERS = 18;

export const BOT_NAMES = [
  'Аня',
  'Борис',
  'Вика',
  'Глеб',
  'Дина',
  'Егор',
  'Жанна',
  'Кира',
  'Лёша',
  'Мила',
  'Ник',
  'Оля',
  'Пётр',
  'Рита',
  'Семён',
  'Таня',
  'Ульяна',
  'Федор',
  'Харитон',
];