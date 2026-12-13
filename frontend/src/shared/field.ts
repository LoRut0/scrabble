import { z } from 'zod'

export const DEFAULT_SIZE = 15
export const MAX_SIZE = 64

// Indices are the bonus codes used by both /game and /ws.
export const bonuses = [
  { label: 'Обычная клетка', short: '' },
  { label: 'Буква ×2', short: 'Б2' },
  { label: 'Буква ×3', short: 'Б3' },
  { label: 'Слово ×2', short: 'С2' },
  { label: 'Слово ×3', short: 'С3' },
]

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
