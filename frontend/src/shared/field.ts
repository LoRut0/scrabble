import { z } from 'zod'

export const DEFAULT_SIZE = 15
export const MAX_SIZE = 64
export const playerCounts = [2, 3, 4, 5, 6] as const
export const playerCountSchema = z.literal(playerCounts).default(2)
const BAG_SIZE = 131
export const MIN_HAND_SIZE = 2
export function maxHandSize(playerCount: number) {
  return Math.floor(BAG_SIZE / playerCount)
}
export const MAX_HAND_SIZE = maxHandSize(playerCounts[0])
export const handSizeSchema = z.int().min(MIN_HAND_SIZE).max(MAX_HAND_SIZE).default(7)
export function fitsBag({ hand_size, player_count }: { hand_size: number; player_count: number }) {
  return hand_size <= maxHandSize(player_count)
}

export const JokerScoring = { Letter: 1, Zero: 2 } as const
export const jokerScoringSchema = z.enum(JokerScoring).default(JokerScoring.Letter)
export type JokerScoring = z.infer<typeof jokerScoringSchema>
export const jokerScoringLabels = {
  [JokerScoring.Letter]: 'Как у буквы',
  [JokerScoring.Zero]: 'Всегда 0 очков',
}

// Indices are the bonus codes used by both /game and /ws.
export const bonuses = [
  { label: 'Обычная клетка', short: '' },
  { label: 'Буква ×2', short: 'Б2' },
  { label: 'Буква ×3', short: 'Б3' },
  { label: 'Слово ×2', short: 'С2' },
  { label: 'Слово ×3', short: 'С3' },
]

// Base values from LetterPoints in src/game/ScrabbleGame.cpp, before square bonuses.
const letterPoints: Record<string, number> = {
  А: 1, Е: 1, Ё: 1, И: 1, Н: 1, О: 1,
  В: 2, Д: 2, Й: 2, К: 2, Л: 2, М: 2, П: 2, Р: 2, С: 2, Т: 2,
  Б: 3, Г: 3, У: 3, Я: 3,
  Ж: 5, З: 5, Х: 5, Ч: 5, Ы: 5, Ь: 5,
  Ф: 10, Ц: 10, Ш: 10, Щ: 10, Ъ: 10, Э: 10, Ю: 10,
  '*': 0,
}

export const russianAlphabet = 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ'

export function tileInfo(letter: string, joker = false, scoring: JokerScoring = JokerScoring.Letter) {
  if (letter === '*' && scoring === JokerScoring.Letter) {
    return { points: '', label: 'Джокер, очки за выбранную букву' }
  }
  const points = joker && scoring === JokerScoring.Zero ? 0 : letterPoints[letter] ?? 0
  const unit = points === 1 ? 'очко' : points === 2 || points === 3 ? 'очка' : 'очков'
  const name = joker ? `Джокер, буква ${letter}` : letter === '*' ? 'Джокер' : letter
  return { points, label: `${name}, ${points} ${unit}` }
}

const dimension = z.int().min(1).max(MAX_SIZE)
const price = z.int().min(0).max(bonuses.length - 1)

// The server sends columns, so the first index is x.
export function matchesField(matrix: unknown[][], width: number, height: number) {
  return matrix.length === width && matrix.every(column => column.length === height)
}

export const fieldSchema = z.object({
  width: dimension,
  height: dimension,
  prices: z.array(z.array(price)),
}).refine(({ prices, width, height }) => matchesField(prices, width, height))

export type Field = z.infer<typeof fieldSchema>

// FieldGrid numbers cells row by row. Once a center cell is occupied,
// the opening word has been submitted and all markers can disappear.
export function openingCells(letters: string[][]) {
  const width = letters.length
  const height = letters[0].length
  const cells = new Set<number>()
  for (let y = Math.floor((height - 1) / 2); y <= height / 2; y++) {
    for (let x = Math.floor((width - 1) / 2); x <= width / 2; x++) {
      if (letters[x][y] !== ' ') return undefined
      cells.add(y * width + x)
    }
  }
  return cells
}

export const rulesSchema = fieldSchema.safeExtend({
  player_count: playerCountSchema, hand_size: handSizeSchema, joker_scoring: jokerScoringSchema,
}).refine(fitsBag)
export type GameRules = z.infer<typeof rulesSchema>

// Keep independent edits from another tab when saving an existing profile.
export function changedRules(initial: GameRules, rules: GameRules) {
  const { width, height, prices, player_count, hand_size, joker_scoring } = rules
  const fieldChanged = width !== initial.width || height !== initial.height
    || prices.some((column, x) => column.some((code, y) => code !== initial.prices[x][y]))
  const changes: Partial<GameRules> = fieldChanged ? { width, height, prices } : {}
  if (player_count !== initial.player_count) changes.player_count = player_count
  if (hand_size !== initial.hand_size) changes.hand_size = hand_size
  if (joker_scoring !== initial.joker_scoring) changes.joker_scoring = joker_scoring
  return Object.keys(changes).length ? changes : null
}
