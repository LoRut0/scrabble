import { describe, expect, it } from 'vitest'
import { DEFAULT_SIZE, MAX_SIZE, fieldSchema, openingCells } from '../../shared/field'
import { canSubmit, editCell, gameReducer, initialState, placement, type GameState } from './gameReducer'
import { myTurn, parseFrame, type Snapshot } from './protocol'

function snapshot(score?: number, width = DEFAULT_SIZE, height = DEFAULT_SIZE): Snapshot {
  return {
    ongoing: true,
    public: {
      current_player: score === undefined ? 1 : 0,
      players: [{ id: 5, nick: 'Alice', score: 0 }, { id: 6, nick: 'Bob', score: 0 }],
      bag_size: 117,
      width,
      height,
      letters: Array.from({ length: width }, () => Array<string>(height).fill(' ')),
      prices: Array.from({ length: width }, () => Array<number>(height).fill(0)),
    },
    private: { hand: ['А', 'А', 'Т'], ...(score === undefined ? {} : { pending_score: score }) },
  }
}

function receive(state: GameState, frame: Snapshot, settled = true) {
  return gameReducer(state, { type: 'receive', frame, settled })
}
function put(state: GameState, index: number, x: number, y: number) {
  const selected = gameReducer(state, { type: 'select', index })
  const tiles = editCell(selected, x, y)!
  return gameReducer(selected, { type: 'draft', tiles })
}

describe('game protocol', () => {
  it('marks the central cells until a word has been submitted', () => {
    expect(openingCells(snapshot(-1).public.letters)).toEqual(new Set([7 * 15 + 7]))
    expect(openingCells(snapshot(-1, 5, 4).public.letters)).toEqual(new Set([7, 12]))
    expect(openingCells(snapshot(-1, 4, 5).public.letters)).toEqual(new Set([9, 10]))
    const { letters } = snapshot(-1, 6, 4).public
    expect(openingCells(letters)).toEqual(new Set([8, 9, 14, 15]))
    letters[3][2] = 'А'
    expect(openingCells(letters)).toBeUndefined()
  })

  it('distinguishes lobby, errors, incomplete data and zero-point turns', () => {
    expect(parseFrame('{"ongoing":false}')).toEqual({ ongoing: false })
    expect(parseFrame('{"error":"Not your move"}')).toEqual({ error: 'Not your move' })
    expect(() => parseFrame('{"ongoing":true}')).toThrow()
    expect(() => parseFrame('malformed')).toThrow()
    expect(myTurn(snapshot())).toBe(false)
    expect(myTurn(snapshot(-1))).toBe(true)
    expect(myTurn(snapshot(0))).toBe(true)
  })

  it('uses the same column-major bonus layout for the template, lobby and active game', () => {
    const frame = snapshot(0, 3, 5)
    frame.public.prices[2][4] = 4
    const field = fieldSchema.parse(frame.public)
    const lobby = parseFrame(JSON.stringify({ ongoing: false, public: field }))
    const state = gameReducer(initialState, { type: 'receive', frame: lobby, settled: true })
    expect(state.lobbyField).toEqual({ width: 3, height: 5, prices: frame.public.prices })
    expect(parseFrame(JSON.stringify(frame))).toEqual(frame)
    expect(receive(state, frame).lobbyField).toBeNull()
  })

  it('rejects ragged, transposed or out-of-range bonus layouts', () => {
    const frame = snapshot(0, 2, 3)
    for (const prices of [[], [[0, 0, 0], [1]], [[0, 1], [1, 0], [0, 1]], [[0, 0, 0], [5, 0, 0]]]) {
      frame.public.prices = prices
      expect(() => parseFrame(JSON.stringify(frame))).toThrow()
    }
    expect(() => parseFrame(JSON.stringify(snapshot(0, MAX_SIZE + 1, 1)))).toThrow()
  })

  it('rejects a snapshot without a full board', () => {
    const frame = snapshot(0)
    frame.public.letters[2].pop()
    expect(() => parseFrame(JSON.stringify(frame))).toThrow()
  })
})

describe('local draft', () => {
  it('restores a private draft once per connection and keeps duplicate letters distinct', () => {
    const frame = snapshot(4)
    frame.private.pending_tiles = [{ x: 1, y: 0, letter: 'А' }, { x: 0, y: 0, letter: 'А' }]
    const fresh = receive(initialState, frame)
    expect(placement(fresh.draft)).toEqual({ action: 'place', coordinates: [[1, 0], [0, 0]], letters: 'АА' })
    expect(fresh.draft.map(tile => tile.handIndex)).toEqual([0, 1])
    expect(canSubmit(fresh)).toBe(true)
    const cleared = gameReducer(fresh, { type: 'draft', tiles: [] })
    expect(receive(cleared, frame).draft).toEqual([])

    const sending = gameReducer(fresh, { type: 'send', command: { action: 'submit' } })
    const reconnecting = gameReducer(sending, { type: 'reconnecting' })
    expect(editCell(reconnecting, 0, 0)).toBeNull()
    expect(canSubmit(reconnecting)).toBe(false)
    const resumed = receive(reconnecting, frame)
    expect(resumed.submitting).toBeNull()
    expect(resumed.draft).toEqual(fresh.draft)
    expect(canSubmit(resumed)).toBe(true)
    const advanced = receive(reconnecting, snapshot())
    expect(advanced.draft).toEqual([])
    expect(canSubmit(advanced)).toBe(false)
  })

  it('restores an incomplete word but never submits a draft that cannot be reconstructed', () => {
    const frame = snapshot(-1)
    frame.private.pending_tiles = [{ x: 0, y: 0, letter: 'Т' }]
    const partial = receive(initialState, frame)
    expect(partial.draft).toHaveLength(1)
    expect(canSubmit(partial)).toBe(false)
    frame.private.pending_score = 5
    frame.private.pending_tiles.push({ x: 1, y: 0, letter: 'Т' })
    expect(receive(initialState, frame).draft).toEqual([])
    frame.private.pending_tiles[1].letter = 'А'
    frame.public.letters[1][0] = 'О'
    expect(receive(initialState, frame).draft).toEqual([])
  })

  it('allows the last cell of a tall board and rejects out-of-bounds coordinates', () => {
    const state = receive(initialState, snapshot(-1, 2, MAX_SIZE))
    const selected = { ...state, selected: 0 }
    expect(editCell(selected, 1, MAX_SIZE - 1)).toEqual([{ handIndex: 0, letter: 'А', x: 1, y: MAX_SIZE - 1 }])
    expect(editCell(selected, 1, MAX_SIZE)).toBeNull()
    expect(editCell(selected, 2, 0)).toBeNull()
  })

  it('keeps duplicates distinct, uses [x][y] and sends the full draft', () => {
    const frame = snapshot(-1)
    frame.public.letters[3][6] = 'Р'
    const state = receive(initialState, frame)
    const first = put(state, 1, 6, 3)
    const second = put(first, 0, 7, 3)
    expect(placement(second.draft)).toEqual({ action: 'place', coordinates: [[6, 3], [7, 3]], letters: 'АА' })
    expect(frame.public.letters[6][3]).toBe(' ')
    expect(editCell({ ...second, selected: 2 }, 3, 6)).toBeNull()
    expect(editCell({ ...second, selected: 0 }, 8, 3)).toBeNull()
    expect(editCell(second, 6, 3)).toEqual([{ handIndex: 0, letter: 'А', x: 7, y: 3 }])
  })

  it('only enables submission after the last validation and invalidates on edits', () => {
    const draft = put(receive(initialState, snapshot(-1)), 0, 7, 7)
    expect(canSubmit(draft)).toBe(false)
    const checked = receive(draft, snapshot(0))
    expect(canSubmit(checked)).toBe(true)
    const edited = put(checked, 2, 8, 7)
    expect(canSubmit(edited)).toBe(false)
    const previous = receive(edited, snapshot(0), false)
    expect(canSubmit(previous)).toBe(false)
    const ready = receive(previous, snapshot(3))
    expect(canSubmit(ready)).toBe(true)
    expect(canSubmit(gameReducer(ready, { type: 'send', command: { action: 'submit' } }))).toBe(false)
    expect(canSubmit(gameReducer(ready, { type: 'draft', tiles: [] }))).toBe(false)
  })

  it.each([
    ['Invalid placement', 'Проверьте расположение'],
    ['First word must cover the center', 'центр поля'],
    ['Tiles are not connected', 'касаться стороной'],
    ['Tiles not in hand', 'В руке не хватает фишек'],
  ])('keeps rejected tiles editable after %s and discards them when the turn ends', (error, message) => {
    const draft = put(receive(initialState, snapshot(-1)), 2, 7, 7)
    const rejected = gameReducer(draft, { type: 'receive', frame: { error }, settled: true })
    expect(rejected.error).toContain(message)
    expect(rejected.draft).toEqual(draft.draft)
    expect(canSubmit(rejected)).toBe(false)
    const passed = receive(gameReducer(rejected, { type: 'send', command: { action: 'pass' } }), snapshot())
    expect(passed.draft).toEqual([])
    expect(passed.submitting).toBeNull()
    expect(passed.history.at(-1)).toBe('Вы спасовали.')
    expect(receive(passed, snapshot()).history).toHaveLength(passed.history.length)
    expect(editCell({ ...passed, selected: 1 }, 7, 7)).toBeNull()
  })

  it('ignores a delayed rejection after recalling the whole draft', () => {
    const draft = put(receive(initialState, snapshot(-1)), 0, 7, 7)
    const cleared = gameReducer(draft, { type: 'draft', tiles: [] })
    const late = gameReducer(cleared, {
      type: 'receive', replyTo: 'place', frame: { error: 'Invalid placement' }, settled: true,
    })
    expect(late).toBe(cleared)
    expect(canSubmit(receive(late, snapshot(5)))).toBe(false)
  })

  it('prevents submitting a word during exchange or after a disconnect', () => {
    const ready = receive(put(receive(initialState, snapshot(-1)), 0, 7, 7), snapshot(0))
    const swap = gameReducer(ready, { type: 'swap' })
    expect(canSubmit(swap)).toBe(false)
    const selected = gameReducer(swap, { type: 'select', index: 1 })
    expect(selected.swap).toEqual([1])
    expect(gameReducer(selected, { type: 'select', index: 1 }).swap).toEqual([])
    expect(canSubmit(gameReducer(selected, { type: 'swap' }))).toBe(true)
    const closed = gameReducer(ready, { type: 'closed' })
    expect(canSubmit(closed)).toBe(false)
    expect(editCell(closed, 7, 7)).toBeNull()
  })
})
