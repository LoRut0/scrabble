import { afterEach, describe, expect, it, vi } from 'vitest'
import { ZodError } from 'zod'
import { gameProfiles, getFieldTemplate } from './api'

const field = { width: 2, height: 1, prices: [[0], [4]] }
const standard = { ...field, profile_id: 0, name: 'Default' }
const custom = { ...field, profile_id: 7, name: 'Мини' }
const list = { profiles: [standard, custom], favorite_profile_id: 7 }

function respond(data: unknown) {
  vi.stubGlobal('fetch', async () => Response.json(data))
}

afterEach(() => vi.unstubAllGlobals())

describe('game settings responses', () => {
  it('accepts a saved profile distinct from the favorite', async () => {
    const saved = { ...list, favorite_profile_id: 0, saved_profile_id: 7 }
    respond(saved)
    await expect(gameProfiles('token', { action: 'save-profile', name: custom.name, ...field }))
      .resolves.toEqual(saved)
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
