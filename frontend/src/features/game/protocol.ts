import { z } from 'zod'
import { endReasonSchema, outcomeSchema } from '../../shared/api'
import { JokerScoring, jokerScoringSchema, matchesField, rulesSchema } from '../../shared/field'

// Servers without a joker_scoring field always score live jokers at zero.
// Newly created profiles still use the default from rulesSchema.
const roomRules = rulesSchema.safeExtend({
  joker_scoring: jokerScoringSchema.default(JokerScoring.Zero),
  show_drafts: z.boolean().optional(),
  dictionary_name: z.string().min(1).optional(),
})

const tile = z.object({
  x: z.int(), y: z.int(), letter: z.string(), joker: z.boolean().optional(),
})
const boardTiles = z.array(tile.extend({ x: z.int().nonnegative(), y: z.int().nonnegative() }))
const draftEvent = z.object({
  event: z.literal('draft'),
  public: z.object({ current_player: z.int().nonnegative(), pending_tiles: boardTiles }),
})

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
      surrendered: z.boolean().optional(),
      passes: z.int().nonnegative().optional(),
    })),
    letters: z.array(z.array(z.string())),
    last_move_tiles: boardTiles.optional(),
    pending_tiles: boardTiles.optional(),
    jokers: z.array(z.tuple([z.int().nonnegative(), z.int().nonnegative()])).optional(),
  }).refine(({ letters, width, height }) => matchesField(letters, width, height))
    .refine(({ players, player_count, current_player }) =>
      players.length === player_count && current_player < player_count),
  private: z.object({
    user_id: z.int().optional(),
    hand: z.array(z.string()),
    pending_score: z.int().optional(),
    pending_tiles: z.array(tile).optional(),
  }),
})
// A malformed final result must never be treated as a fresh lobby.
const lobby = z.strictObject({
  ongoing: z.literal(false),
  public: roomRules.safeExtend({ num_of_users: z.int().positive().optional() })
    .refine(({ num_of_users, player_count }) => num_of_users === undefined || num_of_users <= player_count)
    .optional(),
  private: z.object({ is_host: z.boolean() }).optional(),
})
const finished = z.object({
  ongoing: z.literal(false),
  public: z.object({ last_move_tiles: boardTiles }).optional(),
  private: z.object({ user_id: z.int() }),
  result: z.object({
    reason: endReasonSchema,
    players: z.array(z.object({
      id: z.int(),
      nick: z.string().min(1),
      score: z.int().nonnegative(),
      surrendered: z.boolean(),
      place: z.int().min(1).max(6).nullable(),
      outcome: outcomeSchema,
    })).min(2).max(6),
  }).refine(({ players, reason }) => players.every(player =>
    (player.outcome === 'force_ended') === (reason === 'force_ended')
    && (player.place === null) === (reason === 'force_ended'))),
}).refine(({ result, private: viewer }) => result.players.some(player => player.id === viewer.user_id))
const serverFrame = z.union([
  z.object({ error: z.string() }),
  draftEvent,
  finished,
  lobby,
  game,
])

export type Lobby = z.infer<typeof lobby>
export type Snapshot = z.infer<typeof game>
export type FinalFrame = z.infer<typeof finished>
export type ServerFrame = z.infer<typeof serverFrame>
export type TurnAction = { action: 'submit' | 'pass' | 'surrender' } | { action: 'change'; tiles: string }
export type GameAction = TurnAction
  | { action: 'state' }
  | { action: 'place'; coordinates: [number, number][]; letters: string; joker_indices?: number[] }

export function parseFrame(data: string): ServerFrame {
  return serverFrame.parse(JSON.parse(data))
}

export function myPlayer(snapshot: Snapshot | null) {
  return snapshot?.public.players.find(player => player.id === snapshot.private.user_id)
}

export function myTurn(snapshot: Snapshot | null) {
  return snapshot?.private.pending_score !== undefined && !myPlayer(snapshot)?.surrendered
}
