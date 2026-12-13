import { z } from 'zod'

const room = z.object({
  game_id: z.int().positive(),
  host_user_name: z.string(),
  num_of_users: z.int().nonnegative(),
})
const roomList = z.union([
  z.object({ game_info_list: z.array(room) }),
  z.object({ game_unfo_list: z.array(room) }),
])
export type Room = z.infer<typeof room>
export type Session = { token: string; nick: string }

export const gameId = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int().positive())

const messages: Record<string, string> = {
  'invalid email or nick': 'Проверьте почту и никнейм. Никнейм должен содержать от 3 до 32 латинских букв, цифр или знаков _ . -',
  NicknameExists: 'Этот никнейм уже занят.',
  UserExists: 'Такая почта уже зарегистрирована.',
  UserNotExists: 'Неверный логин или пароль.',
  PasswdIncorrect: 'Неверный логин или пароль.',
  'invalid token from user': 'Сессия истекла. Выйдите из аккаунта и войдите снова.',
  'User is not host': 'Завершить игру может только создатель.',
  'Game is no longer available': 'Комната уже закрыта. Обновите список игр.',
  'Game is not ready to start': 'Чтобы начать игру, дождитесь второго игрока.',
  'Not your move': 'Сейчас ход соперника.',
  'Game has not started': 'Игра ещё не началась.',
  'Tiles are not in line': 'Поставьте фишки в один ряд по горизонтали или вертикали.',
  'Tiles have gaps': 'Заполните промежутки между фишками.',
  'No word formed': 'Добавьте букву, чтобы получилось слово.',
  'Word does not exist': 'Словарь не допускает такое слово.',
  'Invalid placement': 'Проверьте расположение фишек.',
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

async function post(path: string, body: object, signal?: AbortSignal) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  const text = await response.text()
  if (!response.ok) {
    throw new Error(response.status >= 500 || !text
      ? 'Ошибка сервера. Повторите попытку позже.'
      : messageFor(text))
  }
  return text
}

export async function signIn(login: string, passwd: string, email?: string): Promise<Session> {
  if (email !== undefined) await post('/reg', { nick: login, email, passwd })
  const token = await post('/login', { login, passwd })
  return { token: z.string().min(1).parse(token), nick: login }
}

export async function listRooms(token: string, signal: AbortSignal) {
  const data = await post('/game', { token, action: 'list' }, signal)
  const list = roomList.parse(JSON.parse(data))
  return 'game_info_list' in list ? list.game_info_list : list.game_unfo_list
}

export type RoomAction =
  | { action: 'create' }
  | { action: 'join' | 'start' | 'end'; game_id: number }

export async function updateRoom(token: string, request: RoomAction) {
  const id = await post('/game', { ...request, token })
  return gameId.parse(id)
}
