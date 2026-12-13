import { z } from 'zod'
import { fieldSchema, matchesField } from '../../shared/field'

const game = z.object({
  ongoing: z.literal(true),
  public: fieldSchema.safeExtend({
    current_player: z.int().nonnegative(),
    bag_size: z.int().nonnegative(),
    players: z.array(z.object({
      id: z.int(),
      nick: z.string().min(1).optional(),
      score: z.int(),
      connected: z.boolean().optional(),
    })),
    letters: z.array(z.array(z.string())),
  }).refine(({ letters, width, height }) => matchesField(letters, width, height)),
  private: z.object({
    hand: z.array(z.string()),
    pending_score: z.int().optional(),
    pending_tiles: z.array(z.object({ x: z.int(), y: z.int(), letter: z.string() })).optional(),
  }),
})
const serverFrame = z.union([
  z.object({ error: z.string() }),
  z.object({ ongoing: z.literal(false), public: fieldSchema.optional() }),
  game,
])

export type Snapshot = z.infer<typeof game>
export type ServerFrame = z.infer<typeof serverFrame>
export type TurnAction = { action: 'submit' | 'pass' } | { action: 'change'; tiles: string }
export type GameAction = TurnAction
  | { action: 'state' }
  | { action: 'place'; coordinates: [number, number][]; letters: string }

export function parseFrame(data: string): ServerFrame {
  return serverFrame.parse(JSON.parse(data))
}

export function myTurn(snapshot: Snapshot | null) {
  return snapshot?.private.pending_score !== undefined
}
