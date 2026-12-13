import { useReducer, useState } from 'react'
import { Link } from 'react-router'
import { Header } from '../shared/Header'
import { errorText, updateRoom, type Session } from '../shared/api'
import { Board, BonusLegend, Hand } from '../features/game/Board'
import { Controls, HistoryPanel, Players } from '../features/game/GamePanels'
import { myTurn, type TurnAction } from '../features/game/protocol'
import { editCell, gameReducer, initialState, placement, type Placement } from '../features/game/gameReducer'
import { useGameSocket } from '../features/game/useGameSocket'
import ui from '../shared/ui.module.css'
import styles from './GameRoomPage.module.css'

export function GameRoomPage({ session, id }: { session: Session; id: number }) {
  const [state, dispatch] = useReducer(gameReducer, initialState)
  const [starting, setStarting] = useState(false)
  const send = useGameSocket(id, session.token, dispatch)
  const { snapshot, status, draft, selected, swap, error } = state
  const playing = status === 'playing'
  const mine = myTurn(snapshot)
  const editable = playing && !state.submitting
  const connected = playing || status === 'lobby'

  async function start() {
    setStarting(true)
    try {
      await updateRoom(session.token, { action: 'start', game_id: id })
      send({ action: 'state' })
    } catch (reason) {
      dispatch({ type: 'error', message: errorText(reason) })
    } finally {
      setStarting(false)
    }
  }

  function changeDraft(tiles: Placement[]) {
    dispatch({ type: 'draft', tiles })
    send(placement(tiles))
  }

  function clickCell(x: number, y: number) {
    const tiles = editCell(state, x, y)
    if (tiles) changeDraft(tiles)
    else dispatch({ type: 'error', message: 'Сначала выберите фишку.' })
  }

  function submit(command: TurnAction) {
    if (send(command)) dispatch({ type: 'send', command })
  }

  return (
    <>
      <title>{'Игра №' + id + ' | Scrabble'}</title>
      <Header nick={session.nick} back />
      <main className={styles.page}>
        <div className={styles.heading}>
          <h1>Игра №{id}</h1>
          <span role="status" className={styles.connection} data-connected={connected}>
            {connected ? 'Онлайн' : status === 'closed' ? 'Соединение закрыто'
              : status === 'reconnecting' ? 'Переподключение…' : 'Подключение…'}
          </span>
        </div>

        <div className={styles.layout}>
          <HistoryPanel events={state.history} />
          <section aria-label="Поле" className={styles.play}>
            <div className={styles.boardArea}>
              <Board prices={snapshot?.public.prices ?? state.lobbyField?.prices} letters={snapshot?.public.letters}
                draft={draft} enabled={editable && mine && !swap} onCell={clickCell} />
              {!playing && (
                <div className={styles.overlay}>
                  <div className={styles.dialog}>
                    {status === 'lobby' && (
                      <>
                        <h2>Ожидание старта</h2>
                        <p>Когда оба игрока войдут в комнату, можно начинать.</p>
                        {error && <p role="alert" className={ui.error}>{error}</p>}
                        <button className={ui.primary} disabled={starting} onClick={start}>
                          {starting ? 'Запуск…' : 'Начать игру'}
                        </button>
                      </>
                    )}
                    {status === 'connecting' && <p>{error || 'Подключение…'}</p>}
                    {status === 'reconnecting' && <p>Связь прервалась. Подключаемся к игре снова…</p>}
                    {status === 'closed' && (
                      <>
                        <h2>Соединение с игрой закрыто</h2>
                        <Link className={ui.secondary} to="/games">Вернуться к играм</Link>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
            {snapshot && playing && (
              <>
                <Hand hand={snapshot.private.hand} draft={draft} selected={selected} swap={swap}
                  enabled={editable && (mine || !!swap)} onSelect={index => dispatch({ type: 'select', index })} />
                <div className={styles.hint} aria-live="polite">
                  <strong data-turn={mine}>{mine ? 'Ваш ход' : 'Ход соперника'}</strong>
                  {error ? <p role="alert" className={styles.error}>{error}</p>
                    : swap ? <p>Выберите фишки для обмена.</p>
                    : mine && <p>Выберите фишку и клетку. Повторный клик вернёт фишку.</p>}
                </div>
                <BonusLegend />
              </>
            )}
          </section>
          <Players snapshot={snapshot} />
          <Controls state={state} onSend={submit} onReset={() => changeDraft([])}
            onSwap={() => dispatch({ type: 'swap' })} />
        </div>
        {playing && snapshot?.public.players.some(player => player.connected === false) && (
          <p className={styles.warning} aria-live="polite">Соперник не в сети. Он сможет вернуться в игру.</p>
        )}
      </main>
    </>
  )
}
