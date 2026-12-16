import { useEffect, useRef, type Dispatch } from 'react'
import { parseFrame, type GameAction } from './protocol'
import type { GameEvent } from './gameReducer'

const pollInterval = 2_500
const responseTimeout = 10_000
const initialRetryDelay = 500

export function openGameSocket(id: number, token: string, dispatch: Dispatch<GameEvent>) {
  const url = new URL('/ws', window.location.origin)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  let socket: WebSocket | undefined
  let write: ((command: GameAction) => boolean) | undefined
  let retryDelay = initialRetryDelay
  // Defer opening so React StrictMode can clean up its first effect.
  let timer = window.setTimeout(connect, 0)

  function close() {
    window.clearTimeout(timer)
    write = undefined
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = null
      socket.close()
      socket = undefined
    }
  }

  function retry() {
    close()
    dispatch({ type: 'reconnecting' })
    timer = window.setTimeout(connect, retryDelay)
    retryDelay = Math.min(2 * retryDelay, 5_000)
  }

  function connect() {
    const ws = new WebSocket(url)
    socket = ws
    // A turn may have reached the server before the connection failed.
    // Always request a fresh snapshot instead of replaying commands.
    const outstanding: GameAction['action'][] = []
    timer = window.setTimeout(retry, responseTimeout)

    function send(command: GameAction) {
      if (ws.readyState !== WebSocket.OPEN) return false
      ws.send(JSON.stringify(command))
      if (!outstanding.length) {
        window.clearTimeout(timer)
        timer = window.setTimeout(retry, responseTimeout)
      }
      outstanding.push(command.action)
      return true
    }

    ws.onopen = () => {
      ws.send(JSON.stringify({ token, game_id: id }))
      send({ action: 'state' })
    }
    ws.onmessage = event => {
      try {
        const frame = parseFrame(event.data)
        // A pushed draft must never acknowledge a poll or a turn command.
        if ('event' in frame) {
          dispatch({ type: 'receive', frame, settled: false })
          return
        }
        if (!('error' in frame)) {
          retryDelay = initialRetryDelay
          write = send
        }
        const replyTo = outstanding.shift()
        dispatch({ type: 'receive', frame, replyTo, settled: !outstanding.length })
        if ('result' in frame) {
          // The room is gone. Keep its final scores instead of polling or reconnecting.
          close()
          return
        }
        if (!outstanding.length) {
          window.clearTimeout(timer)
          timer = window.setTimeout(() => {
            if (!send({ action: 'state' })) retry()
          }, pollInterval)
        }
      } catch {
        dispatch({ type: 'error', message: 'Не удалось прочитать состояние игры.' })
      }
    }
    ws.onclose = ({ code }) => {
      // Retrying a replaced connection would make two tabs evict each other.
      if (code === 1000 || code === 1007 || code === 1008) {
        close()
        dispatch({ type: 'closed' })
      } else {
        retry()
      }
    }
  }

  return { close, send: (command: GameAction) => write?.(command) ?? false }
}

export function useGameSocket(id: number, token: string, dispatch: Dispatch<GameEvent>) {
  const connection = useRef<ReturnType<typeof openGameSocket> | null>(null)

  useEffect(() => {
    const game = openGameSocket(id, token, dispatch)
    connection.current = game
    return () => {
      connection.current = null
      game.close()
    }
  }, [id, token, dispatch])

  return (command: GameAction) => {
    if (!connection.current?.send(command)) {
      dispatch({ type: 'error', message: 'Нет соединения с сервером.' })
      return false
    }
    return true
  }
}
