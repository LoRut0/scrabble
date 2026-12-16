import { describe, expect, it } from 'vitest'
import { DEFAULT_SIZE, JokerScoring, MAX_SIZE, fieldSchema, openingCells, tileInfo } from '../../shared/field'
import { canSubmit, editCell, gameReducer, initialState, moveTile, placement, type GameState } from './gameReducer'
import { myPlayer, myTurn, parseFrame, type Snapshot } from './protocol'

function snapshot(score?: number, width = DEFAULT_SIZE, height = DEFAULT_SIZE): Snapshot {
  return {
    ongoing: true,
    public: {
      current_player: score === undefined ? 1 : 0,
      players: [{ id: 5, nick: 'Alice', score: 0 }, { id: 6, nick: 'Bob', score: 0 }],
      player_count: 2,
      bag_size: 117,
      hand_size: 7,
      joker_scoring: 1,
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
function put(state: GameState, index: number, x: number, y: number, letter?: string) {
  const selected = gameReducer(state, { type: 'select', index })
  const tiles = editCell(selected, x, y, letter)
  if (!Array.isArray(tiles)) throw new Error('Expected a complete placement')
  return gameReducer(selected, { type: 'draft', tiles })
}

describe('game protocol', () => {
  it('applies draft events only to spectators of the current open turn', () => {
    const tiles = [{ x: 7, y: 7, letter: 'Я', joker: true }]
    const update = (state: GameState, pending_tiles = tiles, current_player = 1) => gameReducer(state, {
      type: 'receive', settled: false,
      frame: parseFrame(JSON.stringify({ event: 'draft', public: { current_player, pending_tiles } })),
    })
    const hidden = receive(initialState, snapshot())
    expect(update(hidden)).toBe(hidden)
    const frame = snapshot()
    frame.public.show_drafts = true
    const waiting = receive(initialState, frame)
    expect(update(waiting, tiles, 0)).toBe(waiting)
    const next = update(waiting)
    expect(next.snapshot?.public.pending_tiles).toEqual(tiles)
    expect(next.snapshot?.public.letters[7][7]).toBe(' ')
    expect(next.snapshot?.private).toBe(frame.private)
    expect(next.draft).toEqual([])
    expect(next.history).toBe(waiting.history)
    expect(update(next, []).snapshot?.public.pending_tiles).toEqual([])
    const mine = snapshot(-1)
    mine.public.show_drafts = true
    const editing = put(receive(initialState, mine), 0, 7, 7)
    expect(update(editing, tiles, 0)).toBe(editing)
  })

  it('restores the previous move independently of the current draft', () => {
    const frame = snapshot(-1, 4, 3)
    frame.public.letters[2][1] = 'О'
    frame.public.jokers = [[2, 1]]
    frame.public.last_move_tiles = [{ x: 2, y: 1, letter: 'О', joker: true }]
    frame.private.pending_tiles = [{ x: 3, y: 1, letter: 'Т' }]
    const parsed = parseFrame(JSON.stringify(frame))
    const state = gameReducer(initialState, { type: 'receive', frame: parsed, settled: true })
    expect(state.snapshot?.public.last_move_tiles).toEqual(frame.public.last_move_tiles)
    expect(state.draft).toEqual([{ x: 3, y: 1, letter: 'Т', handIndex: 2 }])
    expect(moveTile(state, 0, { x: 2, y: 1 })).toBeNull()
  })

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

  it.each([true, false])('keeps the server-provided lobby role (is_host=%s)', is_host => {
    const frame = parseFrame(JSON.stringify({ ongoing: false, private: { is_host } }))
    const state = gameReducer(initialState, { type: 'receive', frame, settled: true })
    expect(state.lobby?.private?.is_host).toBe(is_host)
  })

  it('uses the same column-major bonus layout for the template, lobby and active game', () => {
    const frame = snapshot(0, 3, 5)
    frame.public.prices[2][4] = 4
    const field = fieldSchema.parse(frame.public)
    const lobby = parseFrame(JSON.stringify({ ongoing: false, public: { ...field, joker_scoring: 1 } }))
    const state = gameReducer(initialState, { type: 'receive', frame: lobby, settled: true })
    expect(state.lobby?.public).toEqual({
      width: 3, height: 5, prices: frame.public.prices, player_count: 2, hand_size: 7, joker_scoring: 1,
    })
    expect(parseFrame(JSON.stringify(frame))).toEqual(frame)
    expect(receive(state, frame).lobby).toBeNull()
  })

  it('tracks occupied seats in the lobby and the third player’s turn after start', () => {
    const frame = snapshot()
    frame.public.player_count = 3
    const lobby = { ongoing: false, public: { ...frame.public, num_of_users: 2 } }
    expect(parseFrame(JSON.stringify(lobby))).toMatchObject({ public: { player_count: 3, num_of_users: 2 } })
    lobby.public.num_of_users = 4
    expect(() => parseFrame(JSON.stringify(lobby))).toThrow()
    expect(() => parseFrame(JSON.stringify(frame))).toThrow()
    frame.public.players.push({ id: 8, nick: 'Carl', score: 0 })
    frame.public.current_player = 2
    expect(parseFrame(JSON.stringify(frame))).toEqual(frame)
  })

  it('uses zero-point jokers when a legacy room omits the scoring rule', () => {
    const frame = snapshot(0)
    const rules = { ...frame.public, joker_scoring: undefined }
    for (const data of [{ ongoing: false, public: rules }, { ...frame, public: rules }]) {
      expect(parseFrame(JSON.stringify(data))).toMatchObject({ public: { joker_scoring: JokerScoring.Zero } })
    }
  })

  it('keeps the configured hand size in the lobby and when the bag runs out', () => {
    const frame = snapshot(0)
    frame.public.hand_size = 65
    const lobby = parseFrame(JSON.stringify({ ongoing: false, public: frame.public }))
    expect(lobby).toMatchObject({ public: { hand_size: 65 } })
    frame.public.bag_size = 0
    frame.private.hand = []
    expect(parseFrame(JSON.stringify(frame))).toEqual(frame)
    frame.public.hand_size = 66
    expect(() => parseFrame(JSON.stringify(frame))).toThrow()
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

describe('surrender and game endings', () => {
  function threePlayers() {
    const frame = snapshot()
    frame.private.user_id = 5
    frame.public.player_count = 3
    frame.public.players.push({ id: 8, nick: 'Carl', score: 0, passes: 1 })
    return frame
  }

  it('switches an off-turn player to spectator mode and restores it on reconnect', () => {
    const state = receive(initialState, threePlayers())
    const waiting = gameReducer(state, { type: 'send', command: { action: 'surrender' } })
    const frame = threePlayers()
    frame.public.players[0].surrendered = true
    const reply = parseFrame(JSON.stringify(frame))
    expect(reply).toEqual(frame)
    const spectator = gameReducer(waiting, { type: 'receive', frame: reply, settled: true })
    expect(spectator.submitting).toBeNull()
    expect(spectator.history.at(-1)).toBe('Вы сдались.')
    expect(receive(spectator, frame).history).toBe(spectator.history)
    const resumed = receive(gameReducer(spectator, { type: 'reconnecting' }), frame)
    expect(myPlayer(resumed.snapshot)?.surrendered).toBe(true)
    expect(myTurn(resumed.snapshot)).toBe(false)
    expect(moveTile(resumed, 0, { x: 7, y: 7 })).toBeNull()
  })

  it('preserves the current player’s draft when another participant surrenders', () => {
    const frame = threePlayers()
    frame.public.current_player = 0
    frame.private.pending_score = 3
    const draft = put(receive(initialState, frame), 0, 7, 7)
    const next = structuredClone(frame)
    next.public.players[2].surrendered = true
    const state = receive(draft, next)
    expect(state.history.at(-1)).toBe('Carl сдался.')
    expect(state.draft).toEqual(draft.draft)
    expect(canSubmit(state)).toBe(true)
  })

  it('discards the draft and keeps the final result after the socket closes', () => {
    const draft = put(receive(initialState, snapshot(-1)), 0, 7, 7)
    const result = {
      reason: 'last_player',
      players: [
        { id: 5, nick: 'Alice', score: 20, surrendered: true, place: 2, outcome: 'loss' },
        { id: 6, nick: 'Bob', score: 5, surrendered: false, place: 1, outcome: 'win' },
      ],
    }
    const frame = parseFrame(JSON.stringify({ ongoing: false, private: { user_id: 5 }, result }))
    const done = gameReducer(draft, { type: 'receive', frame, settled: false })
    expect(done).toMatchObject({ status: 'finished', final: { result }, snapshot: null, draft: [] })
    expect(canSubmit(done)).toBe(false)
    expect(gameReducer(done, { type: 'closed' })).toBe(done)
    expect(() => parseFrame(JSON.stringify({ ongoing: false, result }))).toThrow()
    expect(() => parseFrame(JSON.stringify({ ongoing: false, private: { user_id: 9 }, result }))).toThrow()
    result.reason = 'force_ended'
    expect(() => parseFrame(JSON.stringify({ ongoing: false, private: { user_id: 5 }, result }))).toThrow()
  })

  it('lets the player retry a final word if archiving it failed', () => {
    const ready = receive(put(receive(initialState, snapshot(-1)), 0, 7, 7), snapshot(3))
    const sending = gameReducer(ready, { type: 'send', command: { action: 'submit' } })
    const retry = gameReducer(sending, {
      type: 'receive', replyTo: 'submit', frame: { error: 'Could not save result' }, settled: true,
    })
    expect(retry.draft).toEqual(ready.draft)
    expect(retry.error).toContain('Не удалось сохранить результат')
    expect(canSubmit(retry)).toBe(true)
  })
})

describe('local draft', () => {
  it('moves a specific duplicate and returns it without consuming the selected tile', () => {
    const state = receive(initialState, snapshot(-1, 4, 8))
    const selected = gameReducer(state, { type: 'select', index: 2 })
    const first = moveTile(selected, 1, { x: 2, y: 5 })
    expect(first).toEqual([{ handIndex: 1, letter: 'А', x: 2, y: 5 }])
    if (!Array.isArray(first)) throw new Error('Expected a rack placement')
    const draft = put(gameReducer(selected, { type: 'draft', tiles: first }), 0, 3, 5)
    const ready = receive(draft, snapshot(4, 4, 8))
    const moved = moveTile(ready, 1, { x: 3, y: 6 })
    if (!Array.isArray(moved)) throw new Error('Expected to move the first tile')
    expect(placement(moved)).toEqual({ action: 'place', coordinates: [[3, 6], [3, 5]], letters: 'АА' })
    expect(ready.draft[0]).toMatchObject({ x: 2, y: 5 })
    const updated = gameReducer(ready, { type: 'draft', tiles: moved })
    expect(canSubmit(updated)).toBe(false)
    expect(moveTile(updated, 1, 'hand')).toEqual([{ handIndex: 0, letter: 'А', x: 3, y: 5 }])
    expect(moveTile(updated, 2, 'hand')).toBeNull()
  })

  it('rejects occupied cells and disabled moves without recalling a tile as a click would', () => {
    const frame = snapshot(-1)
    frame.public.letters[8][7] = 'О'
    const state = put(receive(initialState, frame), 1, 7, 7)
    for (const index of [0, 1]) {
      for (const x of [7, 8, -1, 15]) expect(moveTile(state, index, { x, y: 7 })).toBeNull()
    }
    expect(moveTile(state, 3, { x: 6, y: 7 })).toBeNull()
    expect(editCell(state, 7, 7)).toEqual([])
    for (const blocked of [
      gameReducer(state, { type: 'swap' }),
      gameReducer(state, { type: 'send', command: { action: 'pass' } }),
      gameReducer(state, { type: 'reconnecting' }),
      receive(state, snapshot()),
    ]) {
      expect(moveTile(blocked, 0, { x: 6, y: 7 })).toBeNull()
      expect(moveTile(blocked, 1, 'hand')).toBeNull()
    }
  })

  it('asks for a dragged joker once and keeps its letter, score and placement order when moved', () => {
    const frame = snapshot(-1)
    frame.private.hand = ['А', '*', 'Т']
    const state = { ...receive(initialState, frame), selected: 0 }
    const cell = { x: 7, y: 7 }
    expect(moveTile(state, 1, cell)).toBe('chooseJoker')
    const picker = gameReducer(state, { type: 'joker', cell, index: 1 })
    const assigned = editCell(picker, cell.x, cell.y, 'А')
    if (!Array.isArray(assigned)) throw new Error('Expected an assigned joker')
    const draft = put(gameReducer(picker, { type: 'draft', tiles: assigned }), 2, 8, 7)
    const moved = moveTile(draft, 1, { x: 8, y: 6 })
    if (!Array.isArray(moved)) throw new Error('Expected a moved joker')
    expect(placement(moved)).toEqual({
      action: 'place', coordinates: [[8, 6], [8, 7]], letters: 'АТ', joker_indices: [0],
    })
    expect(moved[0]).toEqual({ ...assigned[0], x: 8, y: 6 })
    expect(moveTile({ ...draft, draft: moved }, 1, 'hand')).toEqual([draft.draft[1]])
  })

  it('asks for a joker letter on an empty cell and cancels without changing the draft', () => {
    const frame = snapshot(-1)
    frame.private.hand = ['А', '*']
    const first = put(receive(initialState, frame), 0, 7, 7)
    const selected = gameReducer(first, { type: 'select', index: 1 })
    expect(editCell(selected, 7, 7)).toEqual([])
    for (const letter of [undefined, '*', 'A', 'АБ']) {
      expect(editCell(selected, 8, 7, letter)).toBe('chooseJoker')
    }
    const open = gameReducer(selected, { type: 'joker', cell: { x: 8, y: 7 } })
    expect(receive(open, frame).jokerCell).toEqual({ x: 8, y: 7 })
    expect(gameReducer(open, { type: 'joker', cell: null })).toEqual(selected)
    expect(gameReducer(open, { type: 'reconnecting' }).jokerCell).toBeNull()
    expect(receive(open, snapshot()).jokerCell).toBeNull()
  })

  it('sends assigned letters and recalculates joker positions when recalling tiles', () => {
    const frame = snapshot(-1)
    frame.private.hand = ['*', 'А', '*']
    const first = put(receive(initialState, frame), 1, 7, 7)
    const second = put(first, 0, 8, 7, 'А')
    const third = put(second, 2, 9, 7, 'Ё')
    expect(placement(third.draft)).toEqual({
      action: 'place', coordinates: [[7, 7], [8, 7], [9, 7]], letters: 'ААЁ', joker_indices: [1, 2],
    })
    expect(editCell({ ...third, selected: 0 }, 10, 7, 'О')).toBeNull()
    const recalled = editCell(third, 8, 7)
    expect(Array.isArray(recalled) && placement(recalled)).toEqual({
      action: 'place', coordinates: [[7, 7], [9, 7]], letters: 'АЁ', joker_indices: [1],
    })
  })

  it('shows the chosen value only on assigned jokers in letter scoring mode', () => {
    expect(tileInfo('*').points).toBe('')
    expect(tileInfo('*', false, 2).points).toBe(0)
    expect(tileInfo('Ф', true)).toEqual({ points: 10, label: 'Джокер, буква Ф, 10 очков' })
    expect(tileInfo('Ё', true)).toEqual({ points: 1, label: 'Джокер, буква Ё, 1 очко' })
    expect(tileInfo('Ф', true, 2)).toEqual({ points: 0, label: 'Джокер, буква Ф, 0 очков' })
    expect(tileInfo('Ф', false, 2).points).toBe(10)
  })

  it('restores assigned jokers from the rack independently of matching letters', () => {
    const frame = snapshot(0)
    frame.public.jokers = [[6, 7]]
    frame.public.letters[6][7] = 'Д'
    frame.private.hand = ['А', '*', '*']
    frame.private.pending_tiles = [
      { x: 7, y: 7, letter: 'А', joker: true }, { x: 8, y: 7, letter: 'А', joker: true },
    ]
    expect(parseFrame(JSON.stringify(frame))).toEqual(frame)
    const state = receive(initialState, frame)
    expect(state.draft.map(tile => tile.handIndex)).toEqual([1, 2])
    expect(canSubmit(state)).toBe(true)
    expect(placement(state.draft)).toMatchObject({ letters: 'АА', joker_indices: [0, 1] })
    frame.private.hand.pop()
    expect(receive(initialState, frame).draft).toEqual([])
  })

  it('lets the last tile of a large hand be used or exchanged', () => {
    const frame = snapshot(-1)
    frame.public.hand_size = 65
    frame.private.hand = Array<string>(65).fill('А')
    frame.private.hand[64] = 'Я'
    const state = receive(initialState, frame)
    expect(put(state, 64, 0, 0).draft).toEqual([{ handIndex: 64, letter: 'Я', x: 0, y: 0 }])
    const swap = gameReducer(state, { type: 'swap' })
    expect(gameReducer(swap, { type: 'select', index: 64 }).swap).toEqual([64])
  })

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
