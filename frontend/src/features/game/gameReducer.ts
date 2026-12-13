import { messageFor } from '../../shared/api'
import { russianAlphabet } from '../../shared/field'
import { myTurn, type GameAction, type Lobby, type ServerFrame, type Snapshot, type TurnAction } from './protocol'

type Cell = { x: number; y: number }
export type TileTarget = Cell | 'hand'
export type Placement = Cell & { letter: string; handIndex: number; joker?: boolean }
type DraftEdit = Placement[] | 'chooseJoker' | null

export type GameState = {
  status: 'connecting' | 'reconnecting' | 'lobby' | 'playing' | 'closed'
  lobby: Lobby | null
  snapshot: Snapshot | null
  draft: Placement[]
  selected: number | null
  jokerCell: Cell | null
  swap: number[] | null
  score: number | null
  submitting: TurnAction | null
  history: string[]
  error: string
}

const emptyDraft = { draft: [], selected: null, jokerCell: null, score: null }
export const initialState: GameState = {
  ...emptyDraft, status: 'connecting', lobby: null, snapshot: null, swap: null,
  submitting: null, history: [], error: '',
}

export type GameEvent =
  | { type: 'receive'; frame: ServerFrame; settled: boolean; replyTo?: GameAction['action'] }
  | { type: 'reconnecting' | 'closed' }
  | { type: 'error'; message: string }
  | { type: 'select'; index: number }
  | { type: 'joker'; cell: GameState['jokerCell']; index?: number }
  | { type: 'draft'; tiles: Placement[] }
  | { type: 'swap' }
  | { type: 'send'; command: TurnAction }

function historyAfter(state: GameState, next: Snapshot) {
  const { snapshot, submitting, history } = state
  const entries = []
  if (!snapshot) {
    entries.push('Игра началась.')
  } else if (state.status === 'reconnecting') {
    entries.push('Соединение восстановлено.')
  } else if (snapshot.public.current_player !== next.public.current_player) {
    if (submitting?.action === 'pass') entries.push('Вы спасовали.')
    else if (submitting?.action === 'change') entries.push('Обмен фишек: ' + submitting.tiles)
    else if (submitting?.action === 'submit') entries.push('Вы отправили слово.')
    else entries.push('Соперник завершил ход.')
  } else {
    return history
  }
  if (myTurn(next)) entries.push('Ваш ход.')
  return [...history, ...entries]
}

// Hand positions are local to the UI. Match each occurrence only once.
function restoreDraft(frame: Snapshot): Placement[] {
  const draft: Placement[] = []
  for (const tile of frame.private.pending_tiles ?? []) {
    const { x, y, letter, joker } = tile
    const handLetter = joker ? '*' : letter
    const handIndex = frame.private.hand.findIndex((tile, index) =>
      tile === handLetter && !draft.some(placed => placed.handIndex === index))
    if (handIndex < 0 || frame.public.letters[x]?.[y] !== ' '
      || draft.some(tile => tile.x === x && tile.y === y)) return []
    draft.push({ ...tile, handIndex })
  }
  return draft
}

function receive(state: GameState, event: Extract<GameEvent, { type: 'receive' }>): GameState {
  const { frame, settled, replyTo } = event
  if ('error' in frame) {
    if (!settled || (replyTo === 'place' && !state.draft.length)) return state
    return {
      ...state, error: messageFor(frame.error), submitting: null,
      score: state.draft.length ? -1 : null,
    }
  }
  if (!frame.ongoing) return { ...initialState, status: 'lobby', lobby: frame, error: state.error }

  const turnChanged = state.snapshot?.public.current_player !== frame.public.current_player
  const resuming = state.status === 'connecting' || state.status === 'reconnecting'
  const draft = resuming && myTurn(frame) ? restoreDraft(frame)
    : !turnChanged && myTurn(frame) ? state.draft : []
  return {
    ...state,
    lobby: null,
    snapshot: frame,
    status: 'playing',
    history: historyAfter(state, frame),
    submitting: turnChanged ? null : state.submitting,
    swap: turnChanged ? null : state.swap,
    error: turnChanged ? '' : state.error,
    draft,
    selected: turnChanged ? null : state.selected,
    jokerCell: turnChanged ? null : state.jokerCell,
    // A previous validation or poll must not enable submit for a newer draft.
    score: draft.length && settled ? frame.private.pending_score ?? null : null,
  }
}

export function gameReducer(state: GameState, event: GameEvent): GameState {
  switch (event.type) {
    case 'receive': return receive(state, event)
    case 'reconnecting':
    case 'closed': return { ...state, ...emptyDraft, status: event.type, submitting: null, swap: null, error: '' }
    case 'error': return { ...state, error: event.message }
    case 'select': {
      const index = event.index
      if (state.swap) {
        const swap = state.swap.includes(index)
          ? state.swap.filter(i => i !== index)
          : [...state.swap, index]
        return { ...state, swap, error: '' }
      }
      return { ...state, selected: state.selected === index ? null : index }
    }
    case 'joker': return { ...state, jokerCell: event.cell, selected: event.index ?? state.selected }
    case 'draft': return { ...state, ...emptyDraft, draft: event.tiles, error: '' }
    case 'swap': return { ...state, swap: state.swap ? null : [], selected: null, error: '' }
    case 'send': return { ...state, submitting: event.command, error: '' }
  }
}

export function editCell(state: GameState, x: number, y: number, jokerLetter?: string): DraftEdit {
  const { draft, selected } = state
  const pending = draft.find(tile => tile.x === x && tile.y === y)
  if (pending) return moveTile(state, pending.handIndex, 'hand')
  if (selected === null || draft.some(tile => tile.handIndex === selected)) return null
  return moveTile(state, selected, { x, y }, jokerLetter)
}

// A rack slot identifies the same tile throughout the turn, including duplicates and assigned jokers.
export function moveTile(state: GameState, handIndex: number, target: TileTarget, jokerLetter?: string): DraftEdit {
  const { draft, snapshot } = state
  if (!snapshot || !myTurn(snapshot) || state.status !== 'playing' || state.swap || state.submitting) return null
  const letter = snapshot.private.hand[handIndex]
  if (!letter) return null
  const source = draft.find(tile => tile.handIndex === handIndex)
  if (target === 'hand') return source ? draft.filter(tile => tile !== source) : null
  const { x, y } = target
  if (snapshot.public.letters[x]?.[y] !== ' ' || draft.some(tile => tile.x === x && tile.y === y)) return null
  if (source) return draft.map(tile => tile === source ? { ...tile, x, y } : tile)
  if (letter === '*') {
    if (!jokerLetter || jokerLetter.length !== 1 || !russianAlphabet.includes(jokerLetter)) return 'chooseJoker'
    return [...draft, { x, y, letter: jokerLetter, handIndex, joker: true }]
  }
  return [...draft, { x, y, letter, handIndex }]
}

export function placement(tiles: Placement[]): GameAction {
  const jokerIndices = tiles.flatMap((tile, index) => tile.joker ? [index] : [])
  return {
    action: 'place',
    coordinates: tiles.map(({ x, y }) => [x, y]),
    letters: tiles.map(tile => tile.letter).join(''),
    ...(jokerIndices.length > 0 && { joker_indices: jokerIndices }),
  }
}

export function canSubmit(state: GameState) {
  return state.status === 'playing' && myTurn(state.snapshot) && !state.swap && !state.submitting
    && state.draft.length > 0 && state.score !== null && state.score >= 0
}
