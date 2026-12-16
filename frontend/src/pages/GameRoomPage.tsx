import { useReducer, useState } from 'react'
import { Link } from 'react-router'
import { Header } from '../shared/Header'
import { errorText, updateRoom, type Session } from '../shared/api'
import { JokerScoring, jokerScoringLabels } from '../shared/field'
import { Board, BonusLegend, Hand, JokerDialog } from '../features/game/Board'
import { Controls, HistoryPanel, Players } from '../features/game/GamePanels'
import { FinalScores } from '../features/game/FinalScores'
import { myPlayer, myTurn, type TurnAction } from '../features/game/protocol'
import { editCell, gameReducer, initialState, moveTile, placement, type Placement } from '../features/game/gameReducer'
import { useGameSocket } from '../features/game/useGameSocket'
import { useTileDrag } from '../features/game/useTileDrag'
import ui from '../shared/ui.module.css'
import styles from './GameRoomPage.module.css'

export function GameRoomPage({ session, id }: { session: Session; id: number }) {
  const [state, dispatch] = useReducer(gameReducer, initialState)
  const [busy, setBusy] = useState(false)
  const send = useGameSocket(id, session.token, dispatch)
  const { lobby, snapshot, status, draft, selected, jokerCell, swap, error } = state
  const jokerScoring = snapshot?.public.joker_scoring ?? lobby?.public?.joker_scoring ?? JokerScoring.Letter
  // Older servers omit the role and allow either player to start the game.
  const canStart = lobby?.private?.is_host !== false
  const waitingForPlayers = lobby?.public?.num_of_users !== undefined
    && lobby.public.num_of_users < lobby.public.player_count
  const playing = status === 'playing'
  const mine = myTurn(snapshot)
  const spectating = myPlayer(snapshot)?.surrendered
  const currentNick = snapshot?.public.players[snapshot.public.current_player]?.nick
  const offline = snapshot?.public.players.filter(player => !player.surrendered && player.connected === false) ?? []
  const editable = playing && !state.submitting && !busy
  const connected = playing || status === 'lobby'
  const canPlace = editable && mine && !swap && !jokerCell
  const drag = useTileDrag(canPlace, draft, (index, target) => {
    const tiles = moveTile(state, index, target)
    if (Array.isArray(tiles)) changeDraft(tiles)
    else if (tiles === 'chooseJoker' && target !== 'hand') dispatch({ type: 'joker', cell: target, index })
  })

  async function hostAction(action: 'start' | 'end') {
    if (action === 'end' && !window.confirm('Завершить игру для всех? Результат не повлияет на статистику.')) return
    setBusy(true)
    try {
      await updateRoom(session.token, { action, game_id: id })
      if (action === 'start') send({ action: 'state' })
    } catch (reason) {
      dispatch({ type: 'error', message: errorText(reason) })
    } finally {
      setBusy(false)
    }
  }

  function changeDraft(tiles: Placement[]) {
    dispatch({ type: 'draft', tiles })
    send(placement(tiles))
  }

  function clickCell(x: number, y: number, letter?: string) {
    const tiles = editCell(state, x, y, letter)
    if (tiles === 'chooseJoker') dispatch({ type: 'joker', cell: { x, y } })
    else if (tiles) changeDraft(tiles)
    else dispatch({ type: 'error', message: 'Сначала выберите фишку.' })
  }

  function submit(command: TurnAction) {
    if (send(command)) dispatch({ type: 'send', command })
  }

  if (state.final) {
    return (
      <>
        <title>{'Итоги игры №' + id + ' | Scrabble'}</title>
        <Header nick={session.nick} back />
        <FinalScores id={id} frame={state.final} />
      </>
    )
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
          <section aria-label="Поле" className={styles.play} {...drag}>
            <div className={styles.boardArea}>
              <Board prices={snapshot?.public.prices ?? lobby?.public?.prices} letters={snapshot?.public.letters}
                jokers={snapshot?.public.jokers} lastMoveTiles={snapshot?.public.last_move_tiles}
                otherDraft={!mine && snapshot?.public.show_drafts ? snapshot.public.pending_tiles : undefined}
                jokerScoring={jokerScoring} draft={draft} enabled={canPlace} onCell={clickCell} />
              {jokerCell && (
                <JokerDialog jokerScoring={jokerScoring} onChoose={letter => clickCell(jokerCell.x, jokerCell.y, letter)}
                  onCancel={() => dispatch({ type: 'joker', cell: null })} />
              )}
              {!playing && (
                <div className={styles.overlay}>
                  <div className={styles.dialog}>
                    {status === 'lobby' && (
                      <>
                        <h2>Ожидание старта</h2>
                        {lobby?.public?.num_of_users !== undefined && (
                          <p aria-live="polite">Игроков: {lobby.public.num_of_users} из {lobby.public.player_count}</p>
                        )}
                        {lobby?.public && <p>Фишек на руке · {lobby.public.hand_size}</p>}
                        <p>Очки за джокера · {jokerScoringLabels[jokerScoring]}</p>
                        {lobby?.public?.dictionary_name && <p>Словарь хозяина · {lobby.public.dictionary_name}</p>}
                        {lobby?.public?.show_drafts && <p>Все игроки видят черновики друг друга.</p>}
                        {canStart && waitingForPlayers && <p>Дождитесь, пока все игроки войдут в комнату.</p>}
                        {!canStart && <p>Дождитесь, пока создатель комнаты начнёт игру.</p>}
                        {error && <p role="alert" className={ui.error}>{error}</p>}
                        {canStart && (
                          <button className={ui.primary} disabled={busy || waitingForPlayers} onClick={() => hostAction('start')}>
                            {busy ? 'Запуск…' : 'Начать игру'}
                          </button>
                        )}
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
                {!spectating && (
                  <Hand hand={snapshot.private.hand} jokerScoring={jokerScoring} draft={draft} selected={selected} swap={swap}
                    enabled={editable && (mine || !!swap)} onSelect={index => dispatch({ type: 'select', index })} />
                )}
                <div className={styles.hint} aria-live="polite">
                  <strong data-turn={mine}>
                    {mine ? 'Ваш ход' : snapshot.public.player_count > 2 && currentNick
                      ? 'Сейчас ходит ' + currentNick : 'Ход соперника'}
                  </strong>
                  {snapshot.public.dictionary_name && <p>Словарь хозяина · {snapshot.public.dictionary_name}</p>}
                  {snapshot.public.show_drafts && <p>{mine
                    ? 'Ваш черновик виден всем игрокам.'
                    : 'Пунктиром отмечены фишки в черновике соперника.'}</p>}
                  {error ? <p role="alert" className={styles.error}>{error}</p>
                    : swap ? <p>Выберите фишки для обмена.</p>
                    : mine && <p>Перетащите фишку или выберите её и клетку. Нажатие на новую фишку вернёт её в руку.</p>}
                </div>
                <BonusLegend />
              </>
            )}
          </section>
          <Players snapshot={snapshot} />
          <Controls state={state} busy={busy} onEnd={() => hostAction('end')} onSend={submit} onReset={() => changeDraft([])}
            onSwap={() => dispatch({ type: 'swap' })} />
        </div>
        {playing && snapshot && offline.length > 0 && (
          <p className={styles.warning} aria-live="polite">
            {snapshot.public.player_count === 2 ? 'Соперник не в сети. Он сможет вернуться в игру.'
              : 'Вне сети · ' + offline.map(player => player.nick ?? 'Игрок #' + player.id).join(', ')}
          </p>
        )}
      </main>
    </>
  )
}
