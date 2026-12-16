import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openGameSocket } from './useGameSocket'

const sockets: FakeSocket[] = []
class FakeSocket {
  static OPEN = 1
  readyState = 0
  sent: unknown[] = []
  onopen?: () => void
  onmessage?: (event: { data: string }) => void
  onclose?: (event: { code: number }) => void

  constructor() { sockets.push(this) }
  open() {
    this.readyState = FakeSocket.OPEN
    this.onopen?.()
  }
  send(data: string) { this.sent.push(JSON.parse(data)) }
  snapshot() { this.onmessage?.({ data: '{"ongoing":false}' }) }
  close(code = 1000) {
    this.readyState = 3
    this.onclose?.({ code })
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { location: { origin: 'https://example.test' }, setTimeout, clearTimeout })
  vi.stubGlobal('WebSocket', FakeSocket)
  sockets.length = 0
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('game connection', () => {
  it('keeps a state request outstanding when another player edits a draft', () => {
    const dispatch = vi.fn()
    const game = openGameSocket(42, 'token', dispatch)
    vi.advanceTimersByTime(0)
    const socket = sockets[0]
    socket.open()
    socket.snapshot()
    vi.advanceTimersByTime(2_500)
    const frame = { event: 'draft', public: { current_player: 1, pending_tiles: [] } }
    socket.onmessage?.({ data: JSON.stringify(frame) })
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'receive', frame, settled: false })
    socket.snapshot()
    expect(dispatch).toHaveBeenLastCalledWith({
      type: 'receive', frame: { ongoing: false }, replyTo: 'state', settled: true,
    })
    game.close()
  })

  it('backs off until a snapshot arrives, then resets the retry delay', () => {
    const dispatch = vi.fn()
    const game = openGameSocket(42, 'token', dispatch)
    vi.advanceTimersByTime(0)
    for (const delay of [500, 1000, 2000, 4000, 5000, 5000]) {
      const current = sockets.at(-1)!
      current.open()
      expect(current.sent).toEqual([{ token: 'token', game_id: 42 }, { action: 'state' }])
      expect(game.send({ action: 'pass' })).toBe(false)
      current.close(1006)
      expect(dispatch).toHaveBeenLastCalledWith({ type: 'reconnecting' })
      vi.advanceTimersByTime(delay - 1)
      expect(sockets.at(-1)).toBe(current)
      vi.advanceTimersByTime(1)
      expect(sockets.at(-1)).not.toBe(current)
    }

    const ready = sockets.at(-1)!
    ready.open()
    ready.snapshot()
    expect(game.send({ action: 'pass' })).toBe(true)
    ready.close(1011)
    vi.advanceTimersByTime(500)
    const next = sockets.at(-1)!
    next.open()
    expect(next.sent).toEqual([{ token: 'token', game_id: 42 }, { action: 'state' }])
    next.snapshot()
    expect(dispatch).toHaveBeenLastCalledWith({
      type: 'receive', frame: { ongoing: false }, replyTo: 'state', settled: true,
    })
    game.close()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('recovers from a stalled handshake or heartbeat and cancels retries on unmount', () => {
    const game = openGameSocket(42, 'token', vi.fn())
    vi.advanceTimersByTime(10_500)
    expect(sockets).toHaveLength(2)
    expect(sockets[0].readyState).toBe(3)
    const current = sockets[1]
    current.open()
    current.snapshot()
    vi.advanceTimersByTime(2_500)
    expect(current.sent.at(-1)).toEqual({ action: 'state' })
    vi.advanceTimersByTime(10_000)
    expect(current.readyState).toBe(3)
    expect(game.send({ action: 'pass' })).toBe(false)
    game.close()
    vi.advanceTimersByTime(60_000)
    expect(sockets).toHaveLength(2)
  })

  it('stops polling as soon as the server sends a final result', () => {
    const dispatch = vi.fn()
    const game = openGameSocket(42, 'token', dispatch)
    vi.advanceTimersByTime(0)
    const socket = sockets[0]
    socket.open()
    socket.snapshot()
    const frame = {
      ongoing: false,
      private: { user_id: 5 },
      result: {
        reason: 'force_ended',
        players: [
          { id: 5, nick: 'Alice', score: 7, place: null, surrendered: false, outcome: 'force_ended' },
          { id: 6, nick: 'Bob', score: 3, place: null, surrendered: false, outcome: 'force_ended' },
        ],
      },
    }
    socket.onmessage?.({ data: JSON.stringify(frame) })
    expect(vi.getTimerCount()).toBe(0)
    expect(game.send({ action: 'surrender' })).toBe(false)
    socket.close(1006)
    vi.advanceTimersByTime(60_000)
    expect(sockets).toHaveLength(1)
    expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'receive', frame }))
  })

  it.each([1000, 1007, 1008])('stops after terminal close %i', code => {
    const dispatch = vi.fn()
    const game = openGameSocket(42, 'token', dispatch)
    vi.advanceTimersByTime(0)
    sockets[0].open()
    sockets[0].close(code)
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'closed' })
    expect(vi.getTimerCount()).toBe(0)
    expect(game.send({ action: 'state' })).toBe(false)
  })
})
