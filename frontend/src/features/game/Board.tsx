import { DEFAULT_SIZE, bonuses, openingCells, tileInfo } from '../../shared/field'
import { FieldGrid } from '../../shared/FieldGrid'
import field from '../../shared/field.module.css'
import type { Placement } from './gameReducer'
import styles from './Board.module.css'

type BoardProps = {
  prices?: number[][]
  letters?: string[][]
  draft: Placement[]
  enabled: boolean
  onCell: (x: number, y: number) => void
}

const placeholder = Array.from({ length: DEFAULT_SIZE }, () => Array<number>(DEFAULT_SIZE).fill(0))

export function Board({ prices = placeholder, letters, draft, enabled, onCell }: BoardProps) {
  function tileAt(x: number, y: number) {
    const letter = letters?.[x][y]
    if (letter && letter !== ' ') return { letter }
    const pending = draft.find(tile => tile.x === x && tile.y === y)
    if (pending) return { letter: pending.letter, pending: true }
  }

  return <FieldGrid label="Игровое поле" prices={prices} enabled={enabled} onCell={onCell}
    tileAt={tileAt} opening={letters && openingCells(letters)} />
}

export function BonusLegend() {
  return (
    <ul className={styles.legend} aria-label="Бонусы клеток">
      {bonuses.map(({ label, short }, code) => short && (
        <li key={code}>
          <span className={field.bonus} data-bonus={code} aria-hidden="true">{short}</span>
          {label}
        </li>
      ))}
    </ul>
  )
}

type HandProps = {
  hand: string[]
  draft: Placement[]
  selected: number | null
  swap: number[] | null
  enabled: boolean
  onSelect: (index: number) => void
}

export function Hand({ hand, draft, selected, swap, enabled, onSelect }: HandProps) {
  return (
    <div role="group" aria-label="Ваши фишки" className={styles.rack}>
      {hand.map((letter, i) => {
        const used = draft.some(tile => tile.handIndex === i)
        const { points, label } = tileInfo(letter)
        return (
          <button key={i} type="button" className={styles.tile + ' ' + field.face} disabled={used || !enabled}
            aria-label={label} data-points={points} aria-pressed={selected === i || !!swap?.includes(i)}
            data-used={used} data-swap={!!swap} onClick={() => onSelect(i)}>
            {letter}
          </button>
        )
      })}
    </div>
  )
}
