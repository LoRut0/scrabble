import { afterEach, describe, expect, it, vi } from 'vitest'
import { ZodError } from 'zod'
import {
  boardTemplates, defaultDictionaryRules, dictionaries, gameProfiles, getDictionary, getFieldTemplate,
  getPlayerProfile, listRooms, searchDictionary, setDictionaryRules, setDictionaryWord, signIn, updateRoom,
} from './api'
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

describe('saved board templates', () => {
  const template = { ...field, template_id: 3, name: 'Уголки' }
  const saved = { templates: [template], saved_template_id: 3 }

  it('saves only the dimensions and bonuses when the source board belongs to a profile', async () => {
    const fetch = vi.fn(async () => Response.json(saved))
    vi.stubGlobal('fetch', fetch)
    await expect(boardTemplates('token', { action: 'save-board-template', name: template.name, field: custom }))
      .resolves.toEqual(saved)
    expect(fetch).toHaveBeenCalledWith('/game', expect.objectContaining({
      body: JSON.stringify({ action: 'save-board-template', name: template.name, ...field, token: 'token' }),
    }))
  })

  it('omits the layout on rename so a concurrent board edit survives', async () => {
    const fetch = vi.fn(async () => Response.json(saved))
    vi.stubGlobal('fetch', fetch)
    await boardTemplates('token', { action: 'save-board-template', template_id: 3, name: template.name })
    expect(fetch).toHaveBeenCalledWith('/game', expect.objectContaining({
      body: JSON.stringify({ action: 'save-board-template', template_id: 3, name: template.name, token: 'token' }),
    }))
  })

  it('keeps the latest name when replacing the layout from a stale copy', async () => {
    const fetch = vi.fn(async () => Response.json(saved))
    vi.stubGlobal('fetch', fetch)
    const stale = { ...template, name: 'Было' }
    await expect(boardTemplates('token', { action: 'save-board-template', template_id: 3, field: stale }))
      .resolves.toEqual(saved)
    expect(fetch).toHaveBeenCalledWith('/game', expect.objectContaining({
      body: JSON.stringify({ action: 'save-board-template', template_id: 3, ...field, token: 'token' }),
    }))
  })

  it('accepts empty lists on first use and after deletion', async () => {
    respond({ templates: [] })
    await expect(boardTemplates('token', { action: 'list-board-templates' })).resolves.toEqual({ templates: [] })
    await expect(boardTemplates('token', { action: 'delete-board-template', template_id: 3 }))
      .resolves.toEqual({ templates: [] })
  })

  it.each([
    ['duplicate IDs', { templates: [template, template] }],
    ['unknown saved ID', { ...saved, saved_template_id: 4 }],
    ['invalid bonus', { templates: [{ ...template, prices: [[5], [1]] }] }],
    ['invalid dimensions', { templates: [{ ...template, height: 2 }] }],
    ['too many boards', { templates: Array.from({ length: 21 }, (_, i) => ({ ...template, template_id: i + 1 })) }],
  ] as const)('rejects a template list with %s', async (_, invalid) => {
    respond(invalid)
    await expect(boardTemplates('token', { action: 'list-board-templates' })).rejects.toThrow(ZodError)
  })

  it.each([undefined, 3])('checks that the response identifies the edited board (%j)', async saved_template_id => {
    respond({ templates: [template, { ...template, template_id: 4, name: 'Центр' }], saved_template_id })
    await expect(boardTemplates('token', { action: 'save-board-template', template_id: 4, name: 'Центр', field }))
      .rejects.toThrow('номер сохранённого шаблона')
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

describe('personal dictionaries', () => {
  it('handles a known but excluded word separately from an unknown one', async () => {
    const data = { word: 'москва', status: 'excluded', matches: [] }
    respond(data)
    await expect(searchDictionary('token', 'Москва', new AbortController().signal)).resolves.toEqual(data)
  })

  it('checks dictionary IDs and normalized words before displaying rules', async () => {
    respond({ dictionary_id: 8, modifiers: { дом: false }, rules: defaultDictionaryRules })
    await expect(getDictionary('token', 7)).rejects.toThrow(ZodError)
    respond({ dictionary_id: 7, modifiers: { ёлка: false }, rules: defaultDictionaryRules })
    await expect(getDictionary('token', 7)).rejects.toThrow(ZodError)
    respond({ dictionaries: [], saved_dictionary_id: 7 })
    await expect(dictionaries('token', { action: 'save-dictionary', name: 'Дом' })).rejects.toThrow(ZodError)
  })

  it('resets just one word and sends only the selected ID when creating a room', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ dictionary_id: 7, modifiers: { кот: true } }))
      .mockResolvedValueOnce(new Response('12'))
    vi.stubGlobal('fetch', fetch)
    const request = { action: 'set-dictionary-word', dictionary_id: 7, word: 'дом', allowed: null } as const
    expect(await setDictionaryWord('token', 7, 'дом', null)).toEqual({ кот: true })
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ ...request, token: 'token' })
    const room = { action: 'create', profile_id: 0, dictionary_id: 7 } as const
    expect(await updateRoom('token', room)).toBe(12)
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ ...room, token: 'token' })
  })

  it('saves filters separately and checks the selected dictionary for search results', async () => {
    const rules = { ...defaultDictionaryRules, mode: 'custom' as const, parts_of_speech: ['VERB' as const] }
    const hit = { dictionary_id: 7, word: 'роза', status: 'allowed', allowed: false, matches: [] }
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ dictionary_id: 7, rules }))
      .mockResolvedValueOnce(Response.json(hit)).mockResolvedValueOnce(Response.json(hit))
    vi.stubGlobal('fetch', fetch)
    expect(await setDictionaryRules('token', 7, rules)).toEqual(rules)
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      token: 'token', action: 'set-dictionary-rules', dictionary_id: 7, rules,
    })
    const signal = new AbortController().signal
    expect(await searchDictionary('token', 'роза', signal, 7)).toEqual(hit)
    expect(JSON.parse(fetch.mock.calls[1][1].body).dictionary_id).toBe(7)
    await expect(searchDictionary('token', 'роза', signal, 8)).rejects.toThrow(ZodError)
  })

  it('rejects unknown categories, duplicate tags and incomplete part of speech settings', async () => {
    for (const invalid of [{ exclude: ['Other'] }, { exclude: ['Name', 'Name'] },
      { mode: 'custom' }, { parts_of_speech: ['NOUN'] }, { mode: 'custom', parts_of_speech: ['sing'] }]) {
      respond({ dictionary_id: 7, modifiers: {}, rules: { ...defaultDictionaryRules, ...invalid } })
      await expect(getDictionary('token', 7)).rejects.toThrow(ZodError)
    }
  })
})
