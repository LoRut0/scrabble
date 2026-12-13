import { describe, expect, it } from 'vitest'
import { canSubmit, editCell, gameReducer, initialState, placement, type GameState } from './gameReducer'
import { BOARD_SIZE, myTurn, parseFrame, type Snapshot } from './protocol'

function snapshot(score?: number): Snapshot {
  return {
    ongoing: true,
    public: {
      current_player: score === undefined ? 1 : 0,
      players: [{ id: 5, score: 0 }, { id: 6, score: 0 }],
      bag_size: 117,
      letters: Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(' ')),
      prices: [],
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
  it('distinguishes lobby, errors, incomplete data and zero-point turns', () => {
    expect(parseFrame('{"ongoing":false}')).toEqual({ ongoing: false })
    expect(parseFrame('{"error":"Not your move"}')).toEqual({ error: 'Not your move' })
    expect(() => parseFrame('{"ongoing":true}')).toThrow()
    expect(() => parseFrame('malformed')).toThrow()
    expect(myTurn(snapshot())).toBe(false)
    expect(myTurn(snapshot(-1))).toBe(true)
    expect(myTurn(snapshot(0))).toBe(true)
  })

  it('rejects a snapshot without a full board', () => {
    const frame = snapshot(0)
    frame.public.letters[2].pop()
    expect(() => parseFrame(JSON.stringify(frame))).toThrow()
  })
})

describe('local draft', () => {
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

  it('keeps rejected tiles editable and discards a draft when the turn ends', () => {
    const draft = put(receive(initialState, snapshot(-1)), 2, 7, 7)
    const rejected = gameReducer(draft, { type: 'receive', frame: { error: 'Invalid placement' }, settled: true })
    expect(rejected.error).toBeTruthy()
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
