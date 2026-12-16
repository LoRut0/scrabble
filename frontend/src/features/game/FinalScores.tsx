import { useEffect, useRef } from 'react'
import { CircleStop, Flag, Handshake, Trophy } from 'lucide-react'
import { Link } from 'react-router'
import type { FinalFrame } from './protocol'
import ui from '../../shared/ui.module.css'
import styles from './FinalScores.module.css'

const headings = {
  win: { title: 'Вы победили!', Icon: Trophy },
  draw: { title: 'Ничья', Icon: Handshake },
  loss: { title: 'Поражение', Icon: Flag },
  force_ended: { title: 'Игра завершена создателем', Icon: CircleStop },
}

const reasons = {
  passes: 'Все оставшиеся игроки спасовали подряд.',
  empty_bag: 'В мешке закончились фишки.',
  last_player: 'В игре остался один участник.',
  force_ended: 'Эта игра не влияет на статистику.',
}

export function FinalScores({ id, frame }: { id: number; frame: FinalFrame }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])

  const { players, reason } = frame.result
  const lastMove = frame.public?.last_move_tiles
  const me = players.find(player => player.id === frame.private.user_id)!
  const { title, Icon } = headings[me.outcome]
  // Use the server's places: a surrendered player may have the highest score.
  const standings = players.toSorted((a, b) => (a.place ?? 0) - (b.place ?? 0))
  return (
    <main className={ui.panel + ' ' + styles.results}>
      <div className={styles.badge} data-outcome={me.outcome}><Icon size={28} />Игра №{id}</div>
      <h1 ref={heading} tabIndex={-1}>{title}</h1>
      <p>{reasons[reason]}</p>
      {lastMove && lastMove.length > 0 && (
        <p>Фишки последнего хода · <strong>{lastMove.toSorted((a, b) => a.y - b.y || a.x - b.x)
          .map(tile => tile.letter + (tile.joker ? '*' : '')).join(' · ')}</strong></p>
      )}
      <ol aria-label="Итоги игры" className={styles.standings}>
        {standings.map(player => (
          <li key={player.id} data-leading={player.place === 1}>
            {player.place !== null && <span className={styles.place}>{player.place}</span>}
            <div className={styles.name}>
              <span>{player.nick}</span>{player === me && <small> (вы)</small>}
            </div>
            {player.surrendered ? <small>Сдался</small> : player.outcome === 'win' ? <small>Победа</small>
              : player.outcome === 'draw' && <small>Ничья</small>}
            <strong>{player.score}</strong>
          </li>
        ))}
      </ol>
      <div className={styles.links}>
        <Link className={ui.primary} to="/games">Вернуться к играм</Link>
        <Link className={ui.secondary} to="/profile">Мой профиль</Link>
      </div>
    </main>
  )
}
