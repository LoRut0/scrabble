import { useState, type CSSProperties, type KeyboardEvent } from 'react'
import { bonuses, tileInfo, type JokerScoring } from './field'
import styles from './field.module.css'

type FieldGridProps = {
  label: string
  prices: number[][]
  enabled: boolean
  onCell: (x: number, y: number) => void
  opening?: ReadonlySet<number>
  lastMove?: ReadonlySet<number>
  jokerScoring?: JokerScoring
  tileAt?: (x: number, y: number) => { letter: string; handIndex?: number; joker?: boolean; preview?: boolean } | undefined
}

export function FieldGrid({ label, prices, enabled, onCell, tileAt, opening, lastMove, jokerScoring }: FieldGridProps) {
  const width = prices.length
  const height = prices[0].length
  const [focus, setFocus] = useState<number | null>(null)
  const center = Math.floor(height / 2) * width + Math.floor(width / 2)
  const active = focus !== null && focus < width * height ? focus : center

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next = index
    switch (event.key) {
      case 'ArrowLeft': if (index % width > 0) next--; break
      case 'ArrowRight': if (index % width < width - 1) next++; break
      case 'ArrowUp': if (index >= width) next -= width; break
      case 'ArrowDown': if (index + width < width * height) next += width; break
      default: return
    }
    event.preventDefault()
    const cell = event.currentTarget.parentElement?.children[next]
    if (cell instanceof HTMLButtonElement) cell.focus()
  }

  return (
    <div className={styles.viewport} data-field-viewport>
      <div role="group" aria-label={label} className={styles.grid}
        style={{ '--columns': width, '--rows': height } as CSSProperties}>
        {Array.from({ length: width * height }, (_, i) => {
          const x = i % width
          const y = Math.floor(i / width)
          const code = prices[x][y]
          const bonus = bonuses[code]
          const tile = tileAt?.(x, y)
          const info = tile && tileInfo(tile.letter, tile.joker, jokerScoring)
          const pending = tile?.handIndex !== undefined
          const state = !tile ? 'empty' : pending ? 'pending' : tile.preview ? 'draft' : 'placed'
          const disabled = !enabled || state === 'placed' || state === 'draft'
          const isOpeningCell = !tile && opening?.has(i)
          const isLastMove = state === 'placed' && lastMove?.has(i)
          const title = (info?.label ?? bonus.label) + (isOpeningCell ? ', центр для первого слова' : '')
            + (isLastMove ? ', прошлый ход' : '')
            + (tile?.preview ? ', черновик соперника' : '')
            + (pending ? ', переместить или вернуть в руку' : '')
          return (
            <button key={i} type="button" className={styles.cell + ' ' + (tile ? styles.face : styles.bonus)}
              data-x={x} data-y={y} data-state={state} data-bonus={code} data-points={info?.points}
              data-opening={isOpeningCell} data-joker={tile?.joker}
              data-last-move={isLastMove || undefined}
              data-hand-index={enabled ? tile?.handIndex : undefined}
              tabIndex={i === active && enabled ? 0 : -1} aria-disabled={disabled}
              aria-label={'Столбец ' + (x + 1) + ', ряд ' + (y + 1) + ', ' + title}
              title={title} onFocus={() => setFocus(i)} onKeyDown={event => moveFocus(event, i)}
              onClick={() => !disabled && onCell(x, y)}>
              {tile?.letter ?? bonus.short}
            </button>
          )
        })}
      </div>
    </div>
  )
}
