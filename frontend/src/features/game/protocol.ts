import { z } from 'zod'
import { JokerScoring, jokerScoringSchema, matchesField, rulesSchema } from '../../shared/field'

// Servers without a joker_scoring field always score live jokers at zero.
// Newly created profiles still use the default from rulesSchema.
const roomRules = rulesSchema.safeExtend({ joker_scoring: jokerScoringSchema.default(JokerScoring.Zero) })

const game = z.object({
  ongoing: z.literal(true),
  public: roomRules.safeExtend({
    current_player: z.int().nonnegative(),
    bag_size: z.int().nonnegative(),
    players: z.array(z.object({
      id: z.int(),
      nick: z.string().min(1).optional(),
      score: z.int(),
      connected: z.boolean().optional(),
    })),
    letters: z.array(z.array(z.string())),
    jokers: z.array(z.tuple([z.int().nonnegative(), z.int().nonnegative()])).optional(),
  }).refine(({ letters, width, height }) => matchesField(letters, width, height))
    .refine(({ players, player_count, current_player }) =>
      players.length === player_count && current_player < player_count),
  private: z.object({
    hand: z.array(z.string()),
    pending_score: z.int().optional(),
    pending_tiles: z.array(z.object({
      x: z.int(), y: z.int(), letter: z.string(), joker: z.boolean().optional(),
    })).optional(),
  }),
})
const lobby = z.object({
  ongoing: z.literal(false),
  public: roomRules.safeExtend({ num_of_users: z.int().positive().optional() })
    .refine(({ num_of_users, player_count }) => num_of_users === undefined || num_of_users <= player_count)
    .optional(),
  private: z.object({ is_host: z.boolean() }).optional(),
})
const serverFrame = z.union([
  z.object({ error: z.string() }),
  lobby,
  game,
])

export type Lobby = z.infer<typeof lobby>
export type Snapshot = z.infer<typeof game>
export type ServerFrame = z.infer<typeof serverFrame>
export type TurnAction = { action: 'submit' | 'pass' } | { action: 'change'; tiles: string }
export type GameAction = TurnAction
  | { action: 'state' }
  | { action: 'place'; coordinates: [number, number][]; letters: string; joker_indices?: number[] }

export function parseFrame(data: string): ServerFrame {
  return serverFrame.parse(JSON.parse(data))
}

export function myTurn(snapshot: Snapshot | null) {
  return snapshot?.private.pending_score !== undefined
}
