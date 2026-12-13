import { useState, type KeyboardEvent } from 'react'
import { Star } from 'lucide-react'
import { BOARD_SIZE } from './protocol'
import type { Placement } from './gameReducer'
import styles from './Board.module.css'

type BoardProps = {
  letters?: string[][]
  draft: Placement[]
  enabled: boolean
  onCell: (x: number, y: number) => void
}

const middle = Math.floor(BOARD_SIZE ** 2 / 2)
const cells = Array.from({ length: BOARD_SIZE ** 2 }, (_, index) => ({
  x: index % BOARD_SIZE,
  y: Math.floor(index / BOARD_SIZE),
}))

export function Board({ letters, draft, enabled, onCell }: BoardProps) {
  const [focus, setFocus] = useState(middle)

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const { x, y } = cells[index]
    let next = index
    switch (event.key) {
      case 'ArrowLeft': if (x > 0) next--; break
      case 'ArrowRight': if (x < BOARD_SIZE - 1) next++; break
      case 'ArrowUp': if (y > 0) next -= BOARD_SIZE; break
      case 'ArrowDown': if (y < BOARD_SIZE - 1) next += BOARD_SIZE; break
      default: return
    }
    event.preventDefault()
    const cell = event.currentTarget.parentElement?.children[next]
    if (cell instanceof HTMLButtonElement) cell.focus()
  }

  return (
    <div role="group" aria-label="Игровое поле" className={styles.board}
      style={{ gridTemplateColumns: 'repeat(' + BOARD_SIZE + ', 1fr)' }}>
      {cells.map(({ x, y }, i) => {
        const letter = letters?.[x][y] ?? ' '
        const pending = draft.find(tile => tile.x === x && tile.y === y)
        const placed = letter !== ' '
        const text = placed ? letter : pending?.letter
        const title = text ? text + (pending ? ', вернуть в руку' : '') : 'пусто'
        return (
          <button key={i} type="button" className={styles.cell} data-x={x} data-y={y}
            data-state={placed ? 'placed' : pending ? 'pending' : 'empty'}
            tabIndex={i === focus ? 0 : -1} aria-disabled={!enabled || placed}
            aria-label={'Столбец ' + (x + 1) + ', ряд ' + (y + 1) + ', ' + title}
            onFocus={() => setFocus(i)} onKeyDown={event => moveFocus(event, i)}
            onClick={() => enabled && !placed && onCell(x, y)}>
            {text || (i === middle && <Star aria-hidden="true" size="52%" fill="currentColor" />)}
          </button>
        )
      })}
    </div>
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
        return (
          <button key={i} type="button" className={styles.tile} disabled={used || !enabled}
            aria-pressed={selected === i || !!swap?.includes(i)}
            data-used={used} data-swap={!!swap} onClick={() => onSelect(i)}>
            {letter}
          </button>
        )
      })}
    </div>
  )
}
