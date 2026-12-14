import { afterEach, describe, expect, it, vi } from 'vitest'
import { ZodError } from 'zod'
import { gameProfiles, getFieldTemplate, getPlayerProfile, listRooms, signIn } from './api'
import { changedRules } from './field'

const field = { width: 2, height: 1, prices: [[0], [4]] }
const standard = { ...field, profile_id: 0, name: 'Default', hand_size: 7, joker_scoring: 1, player_count: 2 } as const
const custom = { ...field, profile_id: 7, name: 'Мини', hand_size: 9, joker_scoring: 2, player_count: 6 } as const
const list = { profiles: [standard, custom], favorite_profile_id: 7 }

function respond(data: unknown) {
  vi.stubGlobal('fetch', async () => Response.json(data))
}

afterEach(() => vi.unstubAllGlobals())

describe('player profile', () => {
  const date = '2026-12-01T10:00:00Z'
  const data = {
    user: { id: 3, nick: 'Alice', created_at: date },
    statistics: { games_played: 1, wins: 0, draws: 1, losses: 0, win_rate: 0,
      average_score: 9, total_points: 9, best_score: 9 },
    recent_games: [{ game_id: 7, finished_at: date, place: 1, outcome: 'draw',
      score: 9, opponents: [{ nick: 'Bob', score: 9 }] }],
    has_more: false,
  }

  it('uses the account nickname after email login', async () => {
    vi.stubGlobal('fetch', async () => new Response('token', { headers: { 'X-User-Nick': 'Alice' } }))
    expect(await signIn('alice@example.com', 'password')).toEqual({ token: 'token', nick: 'Alice' })
  })

  it('requests older games for the session without sending a user id', async () => {
    const fetch = vi.fn(async () => Response.json(data))
    vi.stubGlobal('fetch', fetch)
    expect(await getPlayerProfile('token', 8)).toEqual(data)
    expect(fetch).toHaveBeenCalledWith('/api/profile', expect.objectContaining({
      body: JSON.stringify({ token: 'token', before_game_id: 8 }),
    }))
  })

  it('shows unranked host closures alongside rated games and records a surrender', async () => {
    const forced = { ...data.recent_games[0], place: null, reason: 'force_ended', outcome: 'force_ended' }
    const loss = { ...data.recent_games[0], game_id: 6, place: 2, outcome: 'loss', reason: 'last_player', surrendered: true }
    const history = {
      ...data, statistics: { ...data.statistics, losses: 1, draws: 0 }, recent_games: [forced, loss],
    }
    respond(history)
    await expect(getPlayerProfile('token')).resolves.toEqual(history)
  })

  it.each([
    { statistics: { ...data.statistics, games_played: 0 } },
    { recent_games: [{ ...data.recent_games[0], outcome: 'unknown' }] },
    { recent_games: [{ ...data.recent_games[0], place: null }] },
    { recent_games: [{ ...data.recent_games[0], reason: 'force_ended', outcome: 'force_ended' }] },
    { has_more: true, recent_games: [] },
  ])('rejects invalid results %o', async invalid => {
    respond({ ...data, ...invalid })
    await expect(getPlayerProfile('token')).rejects.toThrow(ZodError)
  })
})

describe('game settings responses', () => {
  it('accepts a saved profile distinct from the favorite', async () => {
    const saved = { ...list, favorite_profile_id: 0, saved_profile_id: 7 }
    respond(saved)
    await expect(gameProfiles('token', {
      action: 'save-profile', name: custom.name, ...field, hand_size: 9, joker_scoring: 2, player_count: 6,
    }))
      .resolves.toEqual(saved)
  })

  it('applies default rules to legacy profiles without changing the board template', async () => {
    respond({ ...list, profiles: [{ ...field, name: 'Default', profile_id: 0 }, custom] })
    await expect(gameProfiles('token', { action: 'list-profiles' })).resolves.toEqual(list)
    respond(field)
    await expect(getFieldTemplate('token', 2, 1, new AbortController().signal)).resolves.toEqual(field)
  })

  it('accepts both hand size limits and defaults a missing value in the room list', async () => {
    const rooms = [2, 65, undefined].map((hand_size, index) => ({
      game_id: index + 1, host_user_name: 'Alice', num_of_users: 1, hand_size, joker_scoring: [1, 2, undefined][index],
      player_count: [6, 2, undefined][index],
    }))
    respond({ game_info_list: rooms })
    const result = await listRooms('token', new AbortController().signal)
    expect(result.map(room => room.hand_size)).toEqual([2, 65, 7])
    expect(result.map(room => room.joker_scoring)).toEqual([1, 2, 1])
    expect(result.map(room => room.player_count)).toEqual([6, 2, 2])
  })

  it('only includes changed rules when editing a profile', () => {
    const resized = { width: 1, height: 1, prices: [[3]] }
    expect(changedRules(custom, { ...custom, prices: [[0], [4]] })).toBeNull()
    expect(changedRules(custom, { ...custom, hand_size: 7 })).toEqual({ hand_size: 7 })
    expect(changedRules(custom, { ...custom, player_count: 3 })).toEqual({ player_count: 3 })
    expect(changedRules(custom, { ...custom, joker_scoring: 1 })).toEqual({ joker_scoring: 1 })
    expect(changedRules(custom, { ...custom, ...resized })).toEqual(resized)
    expect(changedRules(custom, { ...standard, ...resized }))
      .toEqual({ ...resized, hand_size: 7, joker_scoring: 1, player_count: 2 })
  })

  it.each([1, 7, 3.5, '4', null, false])('rejects invalid player count %j', async player_count => {
    respond({ ...list, profiles: [standard, { ...custom, player_count }] })
    await expect(gameProfiles('token', { action: 'list-profiles' })).rejects.toThrow(ZodError)
  })

  it.each([[2, 65], [3, 43], [4, 32], [5, 26], [6, 21]])('limits the deal for %i players', async (player_count, max) => {
    const profile = { ...custom, player_count, hand_size: max }
    respond({ ...list, profiles: [standard, profile] })
    await expect(gameProfiles('token', { action: 'list-profiles' })).resolves.toMatchObject({ profiles: [standard, profile] })
    respond({ ...list, profiles: [standard, { ...profile, hand_size: max + 1 }] })
    await expect(gameProfiles('token', { action: 'list-profiles' })).rejects.toThrow(ZodError)
  })

  it.each([0, 3, 1.5, '2', null, false])('rejects invalid joker scoring %j', async joker_scoring => {
    respond({ ...list, profiles: [standard, { ...custom, joker_scoring }] })
    await expect(gameProfiles('token', { action: 'list-profiles' })).rejects.toThrow(ZodError)
  })

  it.each([1, 66, 2.5, '7', null])('rejects invalid hand size %j', async hand_size => {
    respond({ ...list, profiles: [standard, { ...custom, hand_size }] })
    await expect(gameProfiles('token', { action: 'list-profiles' })).rejects.toThrow(ZodError)
  })

  it.each([
    ['missing Default', { profiles: [custom] }],
    ['duplicate IDs', { profiles: [standard, custom, custom] }],
    ['unknown favorite', { favorite_profile_id: 8 }],
    ['unknown saved profile', { saved_profile_id: 9 }],
    ['invalid bonus', { profiles: [standard, { ...custom, prices: [[0], [5]] }] }],
    ['too many profiles', { profiles: Array.from({ length: 12 }, (_, profile_id) => ({ ...custom, profile_id })) }],
  ] as const)('rejects a profile list with %s', async (_, invalid) => {
    respond({ ...list, ...invalid })
    await expect(gameProfiles('token', { action: 'list-profiles' })).rejects.toThrow(ZodError)
  })

  it('requires a saved ID on save even when the profile list is valid', async () => {
    respond(list)
    await expect(gameProfiles('token', { action: 'save-profile', profile_id: 7, name: 'Дуэль' }))
      .rejects.toThrow('номер сохранённого профиля')
  })

  it('rejects a well-formed template with the wrong dimensions', async () => {
    respond(field)
    await expect(getFieldTemplate('token', 1, 2, new AbortController().signal)).rejects.toThrow(ZodError)
  })
})
