import { useEffect, useRef, type Dispatch } from 'react'
import { parseFrame, type GameAction } from './protocol'
import type { GameEvent } from './gameReducer'

export function useGameSocket(id: number, token: string, dispatch: Dispatch<GameEvent>) {
  const write = useRef<((command: GameAction) => boolean) | null>(null)

  useEffect(() => {
    let socket: WebSocket | undefined
    let timer: number | undefined
    const outstanding: GameAction['action'][] = []

    // StrictMode immediately cleans up the first effect in development.
    // Opening and then closing an authenticated socket would end the room for both players.
    const connect = window.setTimeout(() => {
      const url = new URL('/ws', window.location.origin)
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      const ws = new WebSocket(url)
      socket = ws

      function send(command: GameAction) {
        if (ws.readyState !== WebSocket.OPEN) return false
        ws.send(JSON.stringify(command))
        outstanding.push(command.action)
        return true
      }

      ws.onopen = () => {
        ws.send(JSON.stringify({ token, game_id: id }))
        write.current = send
        send({ action: 'state' })
        timer = window.setInterval(() => {
          if (!outstanding.length) send({ action: 'state' })
        }, 2500)
      }
      ws.onmessage = event => {
        // The server processes commands in order. Opponent pushes need no matching command.
        const replyTo = outstanding.shift()
        try {
          const frame = parseFrame(event.data)
          dispatch({ type: 'receive', frame, replyTo, settled: !outstanding.length })
        } catch {
          dispatch({ type: 'error', message: 'Не удалось прочитать состояние игры.' })
        }
      }
      ws.onclose = () => {
        window.clearInterval(timer)
        write.current = null
        dispatch({ type: 'closed' })
      }
    }, 0)

    return () => {
      window.clearTimeout(connect)
      window.clearInterval(timer)
      write.current = null
      if (socket) {
        socket.onopen = socket.onmessage = socket.onclose = null
        socket.close()
      }
    }
  }, [id, token, dispatch])

  return (command: GameAction) => {
    if (!write.current?.(command)) {
      dispatch({ type: 'error', message: 'Нет соединения с сервером.' })
      return false
    }
    return true
  }
}
