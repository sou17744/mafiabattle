export const CITY_NAME = 'Север';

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

export const ROLE_HELP = {
  [ROLE.DON]:
    'Чёрные. Имя видно всем с начала. При ничьей на выстреле решает ваш выбор. В чёрных при подсчёте победы.',
  [ROLE.MAFIA]:
    'Чёрные. Ночью голосуете за цель вместе с Доном. Знаете своих чёрных.',
  [ROLE.PROSTITUTE]:
    'Красные. Ночью блокируете одного (не себя). Блок Дона отменяет выстрел города.',
  [ROLE.DOCTOR]:
    'Красные. Лечите одного за ночь, себя — но не две ночи подряд. Заблокированы — не лечите.',
  [ROLE.SHERIFF]:
    'Красные. Ночью узнаёте цвет: чёрный или красный. Дон — чёрный. Блок — без ответа.',
  [ROLE.CIVILIAN]: 'Красные. Ночью спите. Днём ищите чёрных.',
};

export const PHASE = {
  LOBBY: 'lobby',
  NIGHT: 'night',
  DAWN: 'dawn',
  TEAM_TALK: 'team_talk',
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
  [PHASE.TEAM_TALK]: 'Командный разговор',
  [PHASE.DAY_NOMINATE]: 'Выдвижение',
  [PHASE.DAY_DEBATE]: 'Спор',
  [PHASE.DAY_VOTE]: 'Голосование',
  [PHASE.DAY_RESULT]: 'Итог дня',
  [PHASE.GAME_OVER]: 'Конец игры',
};

/** Длительности фаз в секундах (вариант 1, один город). */
export const PHASE_DURATIONS = {
  [PHASE.NIGHT]: 45,
  [PHASE.DAWN]: 10,
  [PHASE.TEAM_TALK]: 120,
  [PHASE.DAY_NOMINATE]: 40,
  [PHASE.DAY_DEBATE]: 90,
  [PHASE.DAY_VOTE]: 30,
  [PHASE.DAY_RESULT]: 10,
};

export const TOKEN_START = 3;
export const TOKEN_MORNING_BONUS = 1;
export const CHAIR_COST = 3;
export const MAX_CHAIRS_PER_DAY = 2;

export const BOT_NAMES = [
  'Аня',
  'Борис',
  'Вика',
  'Глеб',
  'Дина',
  'Егор',
  'Жанна',
  'Кира',
];