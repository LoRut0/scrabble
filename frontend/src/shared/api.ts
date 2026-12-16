import { z } from 'zod'
import {
  fieldSchema, fitsBag, handSizeSchema, jokerScoringSchema, MAX_HAND_SIZE, MAX_SIZE, MIN_HAND_SIZE,
  playerCountSchema, rulesSchema, type Field, type GameRules,
} from './field'

const room = z.object({
  game_id: z.int().positive(),
  host_user_name: z.string(),
  num_of_users: z.int().nonnegative(),
  player_count: playerCountSchema,
  width: fieldSchema.shape.width.optional(),
  height: fieldSchema.shape.height.optional(),
  hand_size: handSizeSchema,
  joker_scoring: jokerScoringSchema,
  show_drafts: z.boolean().default(false),
  dictionary_name: z.string().min(1).optional(),
}).refine(fitsBag)
const roomList = z.union([
  z.object({ game_info_list: z.array(room) }),
  z.object({ game_unfo_list: z.array(room) }),
])
export type Room = z.infer<typeof room>
export type Session = { token: string; nick: string }

const count = z.int().nonnegative()
export const outcomeSchema = z.enum(['win', 'draw', 'loss', 'force_ended'])
export const endReasonSchema = z.enum(['passes', 'empty_bag', 'last_player', 'force_ended'])
const completedGame = z.object({
  game_id: z.int().positive(),
  finished_at: z.iso.datetime(),
  score: count,
  place: z.int().min(1).max(6).nullable(),
  outcome: outcomeSchema,
  reason: endReasonSchema.optional(),
  surrendered: z.boolean().optional(),
  opponents: z.array(z.object({ nick: z.string().min(1), score: count, surrendered: z.boolean().optional() })).max(5),
}).refine(game => (game.place === null) === (game.outcome === 'force_ended')
  && (game.reason === 'force_ended') === (game.outcome === 'force_ended'))
const playerProfile = z.object({
  user: z.object({ id: z.int().positive(), nick: z.string().min(1), created_at: z.iso.datetime() }),
  statistics: z.object({
    games_played: count, wins: count, draws: count, losses: count,
    win_rate: z.number().min(0).max(100),
    average_score: z.number().nonnegative(), best_score: count, total_points: count,
  }).refine(stats => stats.wins + stats.draws + stats.losses === stats.games_played),
  recent_games: z.array(completedGame).max(10),
  has_more: z.boolean(),
}).refine(data => !data.has_more || data.recent_games.length === 10)
export type PlayerProfile = z.infer<typeof playerProfile>
export type CompletedGame = z.infer<typeof completedGame>

export const MAX_PROFILES = 10
export const PROFILE_NAME_LIMIT = 40
const profileId = z.int().nonnegative()
const profile = rulesSchema.safeExtend({ profile_id: profileId, name: z.string().min(1) })
const profileList = z.object({
  profiles: z.array(profile).min(1).max(MAX_PROFILES + 1),
  favorite_profile_id: profileId,
  saved_profile_id: z.int().positive().optional(),
}).refine(({ profiles, favorite_profile_id, saved_profile_id }) => {
  const ids = new Set(profiles.map(item => item.profile_id))
  return ids.size === profiles.length && ids.has(0) && ids.has(favorite_profile_id)
    && (saved_profile_id === undefined || ids.has(saved_profile_id))
})
export type ProfileList = z.infer<typeof profileList>
export type ProfileAction =
  | ({ action: 'save-profile'; profile_id?: number; name: string } & Partial<GameRules>)
  | { action: 'favorite-profile' | 'delete-profile'; profile_id: number }

export const MAX_BOARD_TEMPLATES = 20
export const TEMPLATE_NAME_LIMIT = 40
const boardTemplate = fieldSchema.safeExtend({ template_id: z.int().positive(), name: z.string().min(1) })
const boardTemplateList = z.object({
  templates: z.array(boardTemplate).max(MAX_BOARD_TEMPLATES),
  saved_template_id: z.int().positive().optional(),
}).refine(({ templates, saved_template_id }) => {
  const ids = new Set(templates.map(item => item.template_id))
  return ids.size === templates.length && (saved_template_id === undefined || ids.has(saved_template_id))
})
export type BoardTemplate = z.infer<typeof boardTemplate>
export type BoardTemplateChange =
  | { action: 'save-board-template'; template_id?: number; name: string; field: Field }
  | { action: 'save-board-template'; template_id: number; name: string; field?: never }
  | { action: 'save-board-template'; template_id: number; name?: never; field: Field }
  | { action: 'delete-board-template'; template_id: number }

export const gameId = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int().positive())

export const MAX_DICTIONARIES = 20
export const MAX_MODIFIERS = 1000
export const dictionaryCategories = {
  Name: 'Имена',
  Surn: 'Фамилии',
  Patr: 'Отчества',
  Geox: 'Географические названия',
  Orgn: 'Организации',
  Trad: 'Торговые марки',
  Abbr: 'Аббревиатуры',
  Init: 'Инициалы',
  Erro: 'Опечатки',
  Dist: 'Искажённые слова',
  Hypo: 'Гипотетические формы',
} as const
export type DictionaryCategory = keyof typeof dictionaryCategories
export const categoryCodes = Object.keys(dictionaryCategories) as DictionaryCategory[]
export const partsOfSpeech = {
  NOUN: 'Существительные',
  ADJF: 'Полные прилагательные',
  ADJS: 'Краткие прилагательные',
  COMP: 'Сравнительная степень',
  VERB: 'Личные формы глаголов',
  INFN: 'Инфинитивы',
  PRTF: 'Полные причастия',
  PRTS: 'Краткие причастия',
  GRND: 'Деепричастия',
  NUMR: 'Числительные',
  ADVB: 'Наречия',
  NPRO: 'Местоимения-существительные',
  PRED: 'Предикативы',
  PREP: 'Предлоги',
  CONJ: 'Союзы',
  PRCL: 'Частицы',
  INTJ: 'Междометия',
} as const
export type PartOfSpeech = keyof typeof partsOfSpeech
export const partCodes = Object.keys(partsOfSpeech) as PartOfSpeech[]
const uniqueTags = (tags: string[]) => tags.length === new Set(tags).size
const dictionaryRules = z.object({
  mode: z.enum(['all', 'erudit', 'custom']),
  parts_of_speech: z.array(z.enum(partCodes)).refine(uniqueTags),
  exclude: z.array(z.enum(categoryCodes)).refine(uniqueTags),
}).refine(rules => (rules.mode === 'custom') === (rules.parts_of_speech.length > 0))
export type DictionaryRules = z.infer<typeof dictionaryRules>
export const defaultDictionaryRules: DictionaryRules = { mode: 'all', parts_of_speech: [], exclude: categoryCodes }
const dictionaryId = z.int().positive()
const dictionaryWord = z.string().regex(/^[а-я]{2,15}$/)
const dictionaryModifiers = z.record(dictionaryWord, z.boolean())
const dictionaryList = z.object({
  dictionaries: z.array(z.object({ dictionary_id: dictionaryId, name: z.string().min(1) })).max(MAX_DICTIONARIES),
  saved_dictionary_id: dictionaryId.optional(),
}).refine(({ dictionaries, saved_dictionary_id }) => {
  const ids = new Set(dictionaries.map(item => item.dictionary_id))
  return ids.size === dictionaries.length && (saved_dictionary_id === undefined || ids.has(saved_dictionary_id))
})
const dictionarySearch = z.object({
  word: dictionaryWord,
  status: z.enum(['allowed', 'excluded', 'unknown']),
  matches: z.array(dictionaryWord),
  dictionary_id: dictionaryId.optional(),
  allowed: z.boolean().optional(),
})
export type DictionaryList = z.infer<typeof dictionaryList>['dictionaries']
export type DictionaryResult = z.infer<typeof dictionarySearch>
export type DictionaryAction =
  | { action: 'list-dictionaries' }
  | { action: 'save-dictionary'; dictionary_id?: number; name: string }
  | { action: 'delete-dictionary'; dictionary_id: number }

const messages: Record<string, string> = {
  'invalid email or nick': 'Проверьте почту и никнейм. Никнейм должен содержать от 3 до 32 латинских букв, цифр или знаков _ . -',
  NicknameExists: 'Этот никнейм уже занят.',
  UserExists: 'Такая почта уже зарегистрирована.',
  UserNotExists: 'Неверный логин или пароль.',
  PasswdIncorrect: 'Неверный логин или пароль.',
  'invalid token from user': 'Сессия истекла. Выйдите из аккаунта и войдите снова.',
  'Invalid history cursor': 'История игр изменилась. Обновите страницу.',
  'User is not host': 'Начать или завершить игру может только создатель комнаты.',
  'Game is no longer available': 'Комната уже закрыта. Обновите список игр.',
  'Game is full': 'Все места в этой игре заняты.',
  'Game is not ready to start': 'Чтобы начать игру, дождитесь всех игроков.',
  'Invalid player count': 'Выберите от 2 до 6 игроков.',
  'Not enough tiles for all players': 'Фишек на всех не хватит. Уменьшите размер руки или число игроков.',
  'Invalid field dimensions': `Ширина и высота должны быть целыми числами от 1 до ${MAX_SIZE}.`,
  'Invalid hand size': `Укажите целое число фишек от ${MIN_HAND_SIZE} до ${MAX_HAND_SIZE}.`,
  'Invalid joker scoring': 'Выберите, сколько очков даёт джокер.',
  'Invalid prices': 'Проверьте размер матрицы бонусов и коды клеток от 0 до 4.',
  'Invalid profile name': `Укажите название от 1 до ${PROFILE_NAME_LIMIT} символов без управляющих знаков. Название Default занято.`,
  'Invalid profile id': 'Выберите профиль игры из списка.',
  'Profile not found': 'Профиль больше недоступен. Откройте настройки заново.',
  'Profile limit reached': `Можно сохранить до ${MAX_PROFILES} своих профилей. Для нового профиля удалите один из старых.`,
  'Default profile is read-only': 'Профиль Default нельзя изменить или удалить.',
  'Conflicting field settings': 'Выберите профиль игры или передайте настройки отдельно.',
  'Profile name already exists': 'У вас уже есть профиль с таким названием.',
  'Invalid template name': `Укажите название от 1 до ${TEMPLATE_NAME_LIMIT} символов без управляющих знаков.`,
  'Invalid template id': 'Выберите шаблон поля из списка.',
  'Empty template update': 'Укажите новое название или выберите поле для обновления шаблона.',
  'Template not found': 'Шаблон больше недоступен. Закройте и снова откройте список шаблонов.',
  'Template name already exists': 'У вас уже есть шаблон с таким названием.',
  'Template limit reached': `Можно сохранить до ${MAX_BOARD_TEMPLATES} шаблонов поля.`,
  'Invalid dictionary name': 'Укажите название от 1 до 40 символов без управляющих знаков.',
  'Invalid dictionary id': 'Выберите словарь из списка.',
  'Dictionary not found': 'Словарь недоступен. Обновите список словарей.',
  'Dictionary name already exists': 'У вас уже есть словарь с таким названием.',
  'Dictionary limit reached': `Можно создать до ${MAX_DICTIONARIES} словарей.`,
  'Invalid dictionary word': 'Введите от 2 до 15 русских букв без пробелов.',
  'Invalid dictionary modifier': 'Выберите действие для слова.',
  'Invalid dictionary rules': 'Проверьте настройки фильтров словаря.',
  'Dictionary word limit reached': `В одном словаре можно изменить до ${MAX_MODIFIERS} слов.`,
  'Not your move': 'Сейчас ход соперника.',
  'Game has not started': 'Игра ещё не началась.',
  'Already surrendered': 'Вы уже сдались. Можно продолжить наблюдать за игрой.',
  'Could not save result': 'Не удалось сохранить результат. Повторите действие.',
  'Tiles are not in line': 'Поставьте фишки в один ряд по горизонтали или вертикали.',
  'Tiles have gaps': 'Заполните промежутки между фишками.',
  'First word must cover the center': 'Поставьте хотя бы одну фишку первого слова в центр поля. Центральные клетки отмечены пунктиром.',
  'Tiles are not connected': 'Хотя бы одна новая фишка должна касаться стороной фишки на поле.',
  'Tiles not in hand': 'В руке не хватает фишек для этого хода.',
  'Invalid tile letter': 'Выберите русскую букву для джокера.',
  'Invalid joker index': 'Проверьте положение джокера.',
  'No word formed': 'Добавьте букву, чтобы получилось слово.',
  'Word does not exist': 'Словарь не допускает такое слово.',
  'Invalid placement': 'Проверьте расположение фишек.',
  'Invalid draft visibility': 'Проверьте настройку показа черновиков.',
  'Coordinates out of board': 'Фишка выходит за границы поля.',
  'Score too high': 'Слишком много очков за ход. Измените раскладку.',
  'Invalid tiles': 'Не удалось обменять выбранные фишки.',
  'Coordinates already occupied by another Tile': 'Клетка уже занята.',
}

export function messageFor(reason: string) {
  return Object.hasOwn(messages, reason) ? messages[reason] : reason
}

export function errorText(error: unknown) {
  if (error instanceof SyntaxError || error instanceof z.ZodError) return 'Неожиданный ответ сервера.'
  if (error instanceof TypeError) return 'Нет связи с сервером. Повторите попытку.'
  return error instanceof Error ? error.message : 'Произошла ошибка.'
}

async function postResponse(path: string, body: object, signal?: AbortSignal) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (!response.ok) {
    const text = await response.text()
    throw new Error(response.status >= 500 || !text
      ? 'Ошибка сервера. Повторите попытку позже.'
      : messageFor(text))
  }
  return response
}

async function post(path: string, body: object, signal?: AbortSignal) {
  return (await postResponse(path, body, signal)).text()
}

export async function signIn(login: string, passwd: string, email?: string): Promise<Session> {
  if (email !== undefined) await post('/reg', { nick: login, email, passwd })
  const response = await postResponse('/login', { login, passwd })
  const token = z.string().min(1).parse(await response.text())
  const nick = response.headers.get('X-User-Nick') || (login.includes('@') ? 'Игрок' : login)
  return { token, nick }
}

export async function getPlayerProfile(token: string, beforeGameId?: number, signal?: AbortSignal) {
  const data = await post('/api/profile', { token, before_game_id: beforeGameId }, signal)
  return playerProfile.parse(JSON.parse(data))
}

export async function listRooms(token: string, signal: AbortSignal) {
  const data = await post('/game', { token, action: 'list' }, signal)
  const list = roomList.parse(JSON.parse(data))
  return 'game_info_list' in list ? list.game_info_list : list.game_unfo_list
}

export async function getFieldTemplate(token: string, width: number, height: number, signal: AbortSignal) {
  const data = await post('/game', { token, action: 'create-helper-field', width, height }, signal)
  return fieldSchema.refine(field => field.width === width && field.height === height).parse(JSON.parse(data))
}

export async function boardTemplates(token: string, request: BoardTemplateChange | { action: 'list-board-templates' },
  signal?: AbortSignal) {
  // Keep the other tab's name or layout when editing only one part of a template.
  const body = request.action === 'save-board-template'
    ? {
        action: request.action, template_id: request.template_id, name: request.name,
        ...(request.field && fieldSchema.parse(request.field)),
      }
    : request
  const response = await post('/game', { ...body, token }, signal)
  const result = boardTemplateList.parse(JSON.parse(response))
  if (request.action === 'save-board-template' && (result.saved_template_id === undefined ||
      (request.template_id !== undefined && request.template_id !== result.saved_template_id))) {
    throw new Error('В ответе сервера отсутствует корректный номер сохранённого шаблона.')
  }
  return result
}

export async function gameProfiles(token: string, request: ProfileAction | { action: 'list-profiles' }, signal?: AbortSignal) {
  const data = await post('/game', { ...request, token }, signal)
  const result = profileList.parse(JSON.parse(data))
  if (request.action === 'save-profile' && result.saved_profile_id === undefined) {
    throw new Error('В ответе сервера отсутствует номер сохранённого профиля.')
  }
  return result
}

export async function dictionaries(token: string, request: DictionaryAction, signal?: AbortSignal) {
  const result = dictionaryList.parse(JSON.parse(await post('/game', { ...request, token }, signal)))
  if (request.action === 'save-dictionary' && (result.saved_dictionary_id === undefined ||
      (request.dictionary_id !== undefined && result.saved_dictionary_id !== request.dictionary_id))) {
    throw new Error('В ответе сервера отсутствует корректный номер сохранённого словаря.')
  }
  return result
}

export async function getDictionary(token: string, id: number, signal?: AbortSignal) {
  const data = await post('/game', { action: 'get-dictionary', dictionary_id: id, token }, signal)
  return z.object({
    dictionary_id: z.literal(id), modifiers: dictionaryModifiers, rules: dictionaryRules,
  }).parse(JSON.parse(data))
}

export async function setDictionaryRules(token: string, id: number, rules: DictionaryRules) {
  const data = await post('/game', { action: 'set-dictionary-rules', dictionary_id: id, rules, token })
  return z.object({ dictionary_id: z.literal(id), rules: dictionaryRules }).parse(JSON.parse(data)).rules
}

export async function setDictionaryWord(token: string, id: number, word: string, allowed: boolean | null) {
  const data = await post('/game', { action: 'set-dictionary-word', dictionary_id: id, word, allowed, token })
  return z.object({ dictionary_id: z.literal(id), modifiers: dictionaryModifiers }).parse(JSON.parse(data)).modifiers
}

export async function searchDictionary(token: string, word: string, signal: AbortSignal, id?: number) {
  const data = await post('/game', { action: 'search-dictionary', word, token, dictionary_id: id }, signal)
  return dictionarySearch.refine(result =>
    result.dictionary_id === id && (result.allowed !== undefined) === (id !== undefined),
  ).parse(JSON.parse(data))
}

export type GameSettings = { show_drafts?: boolean; dictionary_id?: number } & (
  | ({ profile_id: number } & Partial<Record<keyof GameRules, never>>)
  | (Partial<GameRules> & { profile_id?: never })
)

export type RoomAction =
  | ({ action: 'create' } & GameSettings)
  | { action: 'join' | 'start' | 'end'; game_id: number }

export async function updateRoom(token: string, request: RoomAction) {
  const id = await post('/game', { ...request, token })
  return gameId.parse(id)
}
