import { useEffect, useState, type ReactNode } from 'react'
import { Check, RotateCcw } from 'lucide-react'
import { errorText, getFieldTemplate, messageFor } from '../../shared/api'
import {
  bonuses, changedRules, handSizeSchema, jokerScoringLabels, jokerScoringSchema, maxHandSize, MAX_SIZE, MIN_HAND_SIZE,
  playerCounts, playerCountSchema, type Field, type GameRules,
} from '../../shared/field'
import { FieldGrid } from '../../shared/FieldGrid'
import fieldStyles from '../../shared/field.module.css'
import ui from '../../shared/ui.module.css'
import { BoardTemplates } from './BoardTemplates'
import styles from './FieldEditor.module.css'

type Props = {
  token: string
  initial: GameRules
  busy: boolean
  onSavingChange: (saving: boolean) => void
  children: (rules: GameRules | null, changes: Partial<GameRules> | null) => ReactNode
}

function validLength(value: number) {
  return Number.isInteger(value) && value >= 1 && value <= MAX_SIZE
}

export function FieldEditor({ token, initial, busy, onSavingChange, children }: Props) {
  const [widthInput, setWidth] = useState(String(initial.width))
  const [heightInput, setHeight] = useState(String(initial.height))
  const [playerCount, setPlayerCount] = useState(initial.player_count)
  const [handInput, setHand] = useState(String(initial.hand_size))
  const [jokerScoring, setJokerScoring] = useState(initial.joker_scoring)
  const [brush, setBrush] = useState(1)
  const [edits, setEdits] = useState<Record<string, number>>({})
  const [base, setBase] = useState<Field | null>(initial)
  const [defaults, setDefaults] = useState<Field | null>(null)
  const [revision, setRevision] = useState(0)
  const [loadError, setLoadError] = useState('')
  const width = Number(widthInput)
  const height = Number(heightInput)
  const handLimit = maxHandSize(playerCount)
  const handSize = Number(handInput)
  const validHand = handSizeSchema.safeParse(handSize).success && handSize <= handLimit
  const valid = validLength(width) && validLength(height)

  // Standard bonuses keep their coordinates, so a larger template can be cropped.
  const template = base && width <= base.width && height <= base.height ? base : defaults
  const needsTemplate = valid && (!template || width > template.width || height > template.height)

  useEffect(() => {
    setLoadError('')
    if (!needsTemplate) return
    const controller = new AbortController()
    const { signal } = controller
    getFieldTemplate(token, width, height, signal)
      .then(field => {
        if (!signal.aborted) setDefaults(field)
      })
      .catch(reason => {
        if (!signal.aborted) setLoadError(errorText(reason))
      })
    return () => controller.abort()
  }, [token, width, height, needsTemplate, revision])

  // Keep the chosen board and edits across intermediate sizes while typing.
  const saved = base?.prices ?? []
  const prices = valid && template && !needsTemplate
    ? template.prices.slice(0, width).map((column, x) =>
        column.slice(0, height).map((code, y) => edits[x + ',' + y] ?? saved[x]?.[y] ?? code))
    : null
  const rules = prices && validHand
    ? { width, height, prices, player_count: playerCount, hand_size: handSize, joker_scoring: jokerScoring } : null
  const ready = !!prices && !busy
  const loading = needsTemplate && !loadError

  return (
    <>
      <BoardTemplates token={token} busy={busy} onSavingChange={onSavingChange}
        field={prices ? { width, height, prices } : null}
        onApply={field => {
          setWidth(String(field.width))
          setHeight(String(field.height))
          setBase(field)
          setEdits({})
        }} />
      <div className={styles.layout}>
        <div className={styles.controls}>
          <div className={styles.size}>
            <label>Ширина
              <input type="number" inputMode="numeric" min={1} max={MAX_SIZE} required
                value={widthInput} onChange={event => setWidth(event.target.value)} disabled={busy}
                aria-invalid={!validLength(width)} />
            </label>
            <label>Высота
              <input type="number" inputMode="numeric" min={1} max={MAX_SIZE} required
                value={heightInput} onChange={event => setHeight(event.target.value)} disabled={busy}
                aria-invalid={!validLength(height)} />
            </label>
            <label className={styles.fullWidth}>Количество игроков
              <select value={playerCount} disabled={busy}
                onChange={event => setPlayerCount(playerCountSchema.parse(Number(event.target.value)))}>
                {playerCounts.map(count => <option key={count} value={count}>{count}</option>)}
              </select>
            </label>
            <div className={styles.fullWidth}>
              <span className={styles.range}>{MIN_HAND_SIZE}–{handLimit}</span>
              <label>Фишек на руке
                <input type="number" inputMode="numeric" min={MIN_HAND_SIZE} max={handLimit} required
                  value={handInput} onChange={event => setHand(event.target.value)} disabled={busy}
                  aria-invalid={!validHand} />
              </label>
            </div>
            <label className={styles.fullWidth}>Очки за джокера
              <select value={jokerScoring} disabled={busy}
                onChange={event => setJokerScoring(jokerScoringSchema.parse(Number(event.target.value)))}>
                {Object.entries(jokerScoringLabels).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>
          </div>
          {!valid && <p role="alert" className={ui.error}>{messageFor('Invalid field dimensions')}</p>}
          {!validHand && (
            <p role="alert" className={ui.error}>Укажите целое число фишек от {MIN_HAND_SIZE} до {handLimit}.</p>
          )}
          <p>Выберите бонус и нажмите на клетку поля.</p>
          <div role="group" aria-label="Бонус клетки" className={styles.palette}>
            {bonuses.map(({ label, short }, code) => (
              <button key={code} type="button" aria-pressed={brush === code}
                disabled={busy} onClick={() => setBrush(code)}>
                <span aria-hidden="true" className={fieldStyles.bonus} data-bonus={code}>{short}</span>
                {label}
                {brush === code && <Check size={16} aria-hidden="true" />}
              </button>
            ))}
          </div>
          <button type="button" className={styles.reset} disabled={!ready}
            title="Вернуть стандартные бонусы для выбранного размера"
            onClick={() => { setEdits({}); setBase(null) }}>
            <RotateCcw size={15} />Сбросить бонусы
          </button>
        </div>
        <div className={styles.preview} aria-busy={loading}>
          {needsTemplate && loadError ? (
            <div>
              <p className={ui.error} role="alert">{loadError}</p>
              <button type="button" className={ui.secondary} onClick={() => setRevision(n => n + 1)}>Повторить</button>
            </div>
          ) : (
            <FieldGrid label="Редактор поля" prices={prices ?? base?.prices ?? initial.prices} enabled={ready}
              onCell={(x, y) => setEdits(current => ({ ...current, [x + ',' + y]: brush }))} />
          )}
          {loading && <span role="status" className={styles.loading}>Загрузка поля…</span>}
        </div>
      </div>
      {children(rules, rules && changedRules(initial, rules))}
    </>
  )
}
