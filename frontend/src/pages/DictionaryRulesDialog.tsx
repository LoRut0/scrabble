import { useEffect, useRef, useState } from 'react'
import { RotateCcw, X } from 'lucide-react'
import {
  categoryCodes, defaultDictionaryRules, dictionaryCategories, errorText, partCodes, partsOfSpeech,
  setDictionaryRules, type DictionaryRules,
} from '../shared/api'
import ui from '../shared/ui.module.css'
import styles from './DictionaryRulesDialog.module.css'

export const filterModes = {
  all: 'Все части речи',
  erudit: 'Эрудит',
  custom: 'Выбранные части речи',
}

function Choices<T extends string>({ title, codes, labels, selected, onChange }: {
  title: string
  codes: T[]
  labels: Record<T, string>
  selected: T[]
  onChange: (selection: T[]) => void
}) {
  return (
    <fieldset className={styles.group}>
      <legend>{title} · {selected.length} из {codes.length}</legend>
      <div className={styles.choices}>
        {codes.map(code => (
          <label key={code}>
            <input type="checkbox" checked={selected.includes(code)} onChange={event => {
              const checked = event.target.checked
              onChange(codes.filter(item => item === code ? checked : selected.includes(item)))
            }} />
            {labels[code]}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export function DictionaryRulesDialog({ token, id, name, initial, onSave, onClose }: {
  token: string
  id: number
  name: string
  initial: DictionaryRules
  onSave: (rules: DictionaryRules) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [rules, setRules] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const invalid = rules.mode === 'custom' && !rules.parts_of_speech.length

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  async function save() {
    if (busy || invalid) return
    setBusy(true)
    setError('')
    try {
      const saved = rules.mode === 'custom' ? rules : { ...rules, parts_of_speech: [] }
      onSave(await setDictionaryRules(token, id, saved))
    } catch (reason) {
      setError(errorText(reason))
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className={ui.panel + ' ' + styles.dialog} aria-labelledby="filters-title"
      onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
      <div className={styles.heading}>
        <h2 id="filters-title">Фильтры словаря «{name}»</h2>
        <button aria-label="Закрыть" onClick={onClose} disabled={busy}><X size={20} /></button>
      </div>
      <div className={styles.scroll}>
        <fieldset disabled={busy} className={styles.body}>
          <label className={styles.mode}>Какие слова разрешать
            <select value={rules.mode} onChange={event => {
              const mode = event.target.value as DictionaryRules['mode']
              setRules({ ...rules, mode })
            }}>
              {Object.entries(filterModes).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
            </select>
          </label>
          {rules.mode === 'erudit' && (
            <p>Только существительные в именительном падеже единственного числа. Слова без единственного числа, например «ножницы», тоже подходят.</p>
          )}
          {rules.mode === 'custom' && (
            <Choices title="Разрешённые части речи" codes={partCodes} labels={partsOfSpeech}
              selected={rules.parts_of_speech} onChange={parts => setRules({ ...rules, parts_of_speech: parts })} />
          )}
          <Choices title="Исключать из игры" codes={categoryCodes} labels={dictionaryCategories}
            selected={rules.exclude} onChange={exclude => setRules({ ...rules, exclude })} />
          <p>Снимите отметку, чтобы разрешить категорию. Слово подходит, если проходит хотя бы один разбор. Например, «роза» может обозначать цветок, даже если имена запрещены.</p>
          <p>Правки отдельных слов имеют приоритет. Новые фильтры применятся только к будущим партиям.</p>
        </fieldset>
      </div>
      <footer className={styles.footer}>
        {invalid && <p role="status">Выберите хотя бы одну часть речи.</p>}
        {error && <p role="alert" className={ui.error}>{error}</p>}
        <button className={styles.reset} disabled={busy} onClick={() => setRules(defaultDictionaryRules)}>
          <RotateCcw size={16} />Стандартные настройки
        </button>
        <button className={ui.secondary} disabled={busy} onClick={onClose}>Отмена</button>
        <button className={ui.primary} disabled={busy || invalid} onClick={save}>
          {busy ? 'Сохранение…' : 'Сохранить фильтры'}
        </button>
      </footer>
    </dialog>
  )
}
