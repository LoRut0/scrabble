import { z } from 'zod'

export const BOARD_SIZE = 15
const letters = z.array(z.string()).length(BOARD_SIZE)
const game = z.object({
  ongoing: z.literal(true),
  public: z.object({
    current_player: z.int().nonnegative(),
    bag_size: z.int().nonnegative(),
    players: z.array(z.object({ id: z.int(), score: z.int() })),
    // The server sends columns, so the first index is x.
    letters: z.array(letters).length(BOARD_SIZE),
    prices: z.array(z.array(z.int())),
  }),
  private: z.object({
    hand: z.array(z.string()),
    pending_score: z.int().optional(),
  }),
})
const serverFrame = z.union([
  z.object({ error: z.string() }),
  z.object({ ongoing: z.literal(false) }),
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
