import { useEffect, useRef } from 'react'
import { Check, Flag, History, RotateCcw, Shuffle, SkipForward, UsersRound, X } from 'lucide-react'
import { canSubmit, type GameState } from './gameReducer'
import { myPlayer, myTurn, type Snapshot, type TurnAction } from './protocol'
import ui from '../../shared/ui.module.css'
import styles from './GamePanels.module.css'

export function Players({ snapshot }: { snapshot: Snapshot | null }) {
  const room = snapshot?.public
  return (
    <section className={ui.panel + ' ' + styles.players}>
      <h2><UsersRound size={19} />Игроки</h2>
      <div className={styles.list}>
        {room?.players.map(({ id, nick, score, passes, surrendered }, index) => (
          <div className={styles.player} key={id} aria-current={index === room.current_player}>
            <div>
              <span>{nick ?? `Игрок #${id}`}</span>
              {surrendered ? <small>Сдался</small> : !!passes && <small>Пасов подряд · {passes} из 2</small>}
            </div>
            <strong>{score}</strong>
          </div>
        ))}
      </div>
      <div className={styles.count}>Осталось фишек <strong>{room?.bag_size ?? '—'}</strong></div>
    </section>
  )
}

export function HistoryPanel({ events }: { events: string[] }) {
  const log = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [events])

  return (
    <section className={ui.panel + ' ' + styles.history}>
      <h2><History size={19} />Журнал</h2>
      <div ref={log} className={styles.log} role="log">
        {events.length ? events.map((text, i) => <p key={i}>{text}</p>) : <p>Пока нет ходов</p>}
      </div>
    </section>
  )
}

type ControlsProps = {
  state: GameState
  onSend: (action: TurnAction) => void
  onReset: () => void
  onSwap: () => void
  onEnd: () => void
  busy: boolean
}

export function Controls({ state, onSend, onReset, onSwap, onEnd, busy }: ControlsProps) {
  const { snapshot, swap, score, draft } = state
  const player = myPlayer(snapshot)
  const playing = state.status === 'playing' && !state.submitting && !busy
  const enabled = playing && myTurn(snapshot) && !swap

  function surrender() {
    if (window.confirm('Сдаться? Вы проиграете и больше не сможете делать ходы в этой игре.')) {
      onSend({ action: 'surrender' })
    }
  }

  function confirmSwap() {
    if (!swap?.length || !snapshot) return
    const tiles = swap.map(index => snapshot.private.hand[index]).join('')
    onSend({ action: 'change', tiles })
  }

  return (
    <section aria-label="Действия" className={ui.panel + ' ' + styles.controls}>
      {player?.surrendered ? (
        <p className={styles.spectator}>Вы сдались. Можно наблюдать за игрой.</p>
      ) : (
        <div className={styles.count}>
          Очки за текущий ход
          <strong aria-live="polite">
            {!draft.length ? '—' : score === null ? '…' : score < 0 ? 'неверно' : score}
          </strong>
        </div>
      )}
      {!player?.surrendered && (swap ? (
        <>
          <button className={ui.primary} onClick={confirmSwap} disabled={!playing || !swap.length}>
            <Shuffle size={17} />Подтвердить обмен ({swap.length})
          </button>
          <button className={ui.secondary} onClick={onSwap} disabled={!playing}>
            <X size={17} />Отменить обмен
          </button>
        </>
      ) : (
        <>
          <button className={ui.primary} onClick={() => onSend({ action: 'submit' })} disabled={busy || !canSubmit(state)}>
            <Check size={18} />Отправить слово
          </button>
          <button className={ui.secondary} onClick={onReset} disabled={!enabled || !draft.length}>
            <RotateCcw size={17} />Сбросить ход
          </button>
          <button className={ui.secondary} onClick={() => onSend({ action: 'pass' })} disabled={!enabled}>
            <SkipForward size={17} />Пас
          </button>
          <button className={ui.secondary} onClick={onSwap} disabled={!enabled}>
            <Shuffle size={17} />Поменять фишки
          </button>
        </>
      ))}
      {player && state.status === 'playing' && (
        <div className={styles.finishActions}>
          {!player.surrendered && (
            <button className={ui.danger} onClick={surrender} disabled={!playing}>
              <Flag size={15} />Сдаться
            </button>
          )}
          {player.id === snapshot?.public.players[0].id && (
            <button onClick={onEnd} disabled={!playing}>Завершить игру</button>
          )}
        </div>
      )}
    </section>
  )
}
