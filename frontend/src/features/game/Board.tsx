import { useEffect, useRef } from 'react'
import { DEFAULT_SIZE, JokerScoring, bonuses, openingCells, russianAlphabet, tileInfo } from '../../shared/field'
import { FieldGrid } from '../../shared/FieldGrid'
import field from '../../shared/field.module.css'
import ui from '../../shared/ui.module.css'
import type { Placement } from './gameReducer'
import type { Snapshot } from './protocol'
import styles from './Board.module.css'

type BoardProps = {
  prices?: number[][]
  letters?: string[][]
  jokers?: [number, number][]
  lastMoveTiles?: Snapshot['public']['last_move_tiles']
  otherDraft?: Snapshot['public']['pending_tiles']
  jokerScoring: JokerScoring
  draft: Placement[]
  enabled: boolean
  onCell: (x: number, y: number) => void
}

const placeholder = Array.from({ length: DEFAULT_SIZE }, () => Array<number>(DEFAULT_SIZE).fill(0))

export function Board({
  prices = placeholder, letters, jokers, lastMoveTiles, otherDraft, jokerScoring, draft, enabled, onCell,
}: BoardProps) {
  const lastMove = new Set(lastMoveTiles?.map(({ x, y }) => y * prices.length + x))

  function tileAt(x: number, y: number) {
    const letter = letters?.[x][y]
    if (letter && letter !== ' ') return { letter, joker: jokers?.some(([jx, jy]) => jx === x && jy === y) }
    const shared = otherDraft?.find(tile => tile.x === x && tile.y === y)
    if (shared) return { ...shared, preview: true }
    return draft.find(tile => tile.x === x && tile.y === y)
  }

  return <FieldGrid label="Игровое поле" prices={prices} enabled={enabled} onCell={onCell}
    tileAt={tileAt} jokerScoring={jokerScoring} opening={letters && openingCells(letters)} lastMove={lastMove} />
}

export function JokerDialog({ jokerScoring, onChoose, onCancel }: {
  jokerScoring: JokerScoring
  onChoose: (letter: string) => void
  onCancel: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  return (
    <dialog ref={dialog} className={ui.panel + ' ' + styles.picker} aria-labelledby="joker-heading"
      onCancel={onCancel} onKeyDown={event => {
        const letter = event.key.toUpperCase()
        if (!event.altKey && !event.ctrlKey && !event.metaKey && letter.length === 1 && russianAlphabet.includes(letter)) {
          event.preventDefault()
          onChoose(letter)
        }
      }}>
      <h2 id="joker-heading">Выберите букву для джокера</h2>
      <p>{jokerScoring === JokerScoring.Letter
        ? 'Джокер даёт столько же очков, сколько выбранная буква.'
        : 'Джокер даёт 0 очков за букву.'}</p>
      <div className={styles.alphabet}>
        {[...russianAlphabet].map(letter => (
          <button key={letter} type="button" className={styles.tile + ' ' + field.face}
            aria-label={letter} data-points={tileInfo(letter, true, jokerScoring).points}
            onClick={() => onChoose(letter)}>
            {letter}
          </button>
        ))}
        <button type="button" className={ui.secondary} onClick={onCancel}>Отмена</button>
      </div>
    </dialog>
  )
}

export function BonusLegend() {
  return (
    <ul className={styles.legend} aria-label="Обозначения на поле">
      {bonuses.map(({ label, short }, code) => short && (
        <li key={code}>
          <span className={field.bonus} data-bonus={code} aria-hidden="true">{short}</span>
          {label}
        </li>
      ))}
      <li><span className={field.lastMove} aria-hidden="true">А</span>Прошлый ход</li>
    </ul>
  )
}

type HandProps = {
  hand: string[]
  jokerScoring: JokerScoring
  draft: Placement[]
  selected: number | null
  swap: number[] | null
  enabled: boolean
  onSelect: (index: number) => void
}

export function Hand({ hand, jokerScoring, draft, selected, swap, enabled, onSelect }: HandProps) {
  return (
    <div role="group" aria-label="Ваши фишки" className={styles.rack} data-rack>
      {hand.map((letter, i) => {
        const used = draft.some(tile => tile.handIndex === i)
        const { points, label } = tileInfo(letter, false, jokerScoring)
        return (
          <button key={i} type="button" className={styles.tile + ' ' + field.face} disabled={used || !enabled}
            aria-label={label} data-points={points} aria-pressed={selected === i || !!swap?.includes(i)}
            data-hand-index={enabled && !used && !swap ? i : undefined}
            data-used={used} data-swap={!!swap} onClick={() => onSelect(i)}>
            {letter}
          </button>
        )
      })}
    </div>
  )
}
