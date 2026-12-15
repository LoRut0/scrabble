import { useEffect, useId, useState } from 'react'
import { ChevronDown, LayoutGrid, Pencil, Trash2 } from 'lucide-react'
import {
  boardTemplates, errorText, MAX_BOARD_TEMPLATES, messageFor, TEMPLATE_NAME_LIMIT,
  type BoardTemplate, type BoardTemplateChange,
} from '../../shared/api'
import type { Field } from '../../shared/field'
import ui from '../../shared/ui.module.css'
import styles from './BoardTemplates.module.css'

type Props = {
  token: string
  busy: boolean
  onSavingChange: (saving: boolean) => void
  field: Field | null
  onApply: (field: Field) => void
}

export function BoardTemplates(props: Props) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className={styles.library}>
      <button type="button" className={styles.toggle} aria-expanded={open} aria-controls={id}
        disabled={props.busy} onClick={() => setOpen(!open)}>
        <LayoutGrid size={17} aria-hidden="true" />Шаблоны поля
        <ChevronDown size={18} aria-hidden="true" />
      </button>
      <div id={id} hidden={!open}>
        {open && <TemplateList key={props.token} {...props} />}
      </div>
    </div>
  )
}

function TemplateList({ token, busy, onSavingChange, field, onApply }: Props) {
  const [items, setItems] = useState<BoardTemplate[] | null>(null)
  const [selection, setSelection] = useState<number>()
  const [newName, setNewName] = useState('')
  const [rename, setRename] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [revision, setRevision] = useState(0)
  const selected = items?.find(item => item.template_id === selection) ?? items?.[0]
  const renaming = rename !== null
  const name = rename ?? newName
  const trimmed = name.trim()
  const valid = trimmed.length > 0 && [...trimmed].length <= TEMPLATE_NAME_LIMIT && !/\p{Cc}/u.test(trimmed)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    boardTemplates(token, { action: 'list-board-templates' }, signal)
      .then(data => { if (!signal.aborted) setItems(data.templates) })
      .catch(reason => { if (!signal.aborted) setError(errorText(reason)) })
    return () => controller.abort()
  }, [token, revision])

  function feedback(text = '') {
    setError('')
    setNotice(text)
  }

  async function change(request: BoardTemplateChange, success: string) {
    onSavingChange(true)
    feedback(request.action === 'delete-board-template' ? 'Удаление…' : 'Сохранение…')
    try {
      const data = await boardTemplates(token, request)
      setItems(data.templates)
      setSelection(data.saved_template_id)
      if (request.action === 'save-board-template' && request.template_id === undefined) setNewName('')
      setRename(null)
      setNotice(success)
    } catch (reason) {
      setNotice('')
      setError(errorText(reason))
    } finally {
      onSavingChange(false)
    }
  }

  return (
    <div className={styles.content}>
      {!items ? (
        error ? <button type="button" className={ui.secondary} disabled={busy}
          onClick={() => { feedback(); setRevision(value => value + 1) }}>Загрузить снова</button>
          : <p role="status">Загрузка шаблонов…</p>
      ) : (
        <>
          <p>Шаблон хранит размеры и бонусы поля отдельно от профиля. При выборе шаблона правила игры останутся прежними.</p>
          {selected && (
            <div className={styles.row}>
              <select aria-label="Сохранённые шаблоны" value={selected.template_id} disabled={busy || renaming}
                onChange={event => { setSelection(Number(event.target.value)); feedback() }}>
                {items.map(item => (
                  <option key={item.template_id} value={item.template_id}>
                    {item.name} · {item.width} × {item.height}
                  </option>
                ))}
              </select>
              <button type="button" className={ui.secondary} disabled={busy || renaming}
                onClick={() => { onApply(selected); feedback('Загружено поле «' + selected.name + '».') }}>
                Применить
              </button>
              <button type="button" className={ui.secondary} disabled={busy || renaming || !field}
                onClick={() => {
                  if (field && window.confirm('Заменить поле в шаблоне «' + selected.name + '» текущей раскладкой?')) {
                    change({ action: 'save-board-template', template_id: selected.template_id, field },
                      'Шаблон обновлён.')
                  }
                }}>Обновить шаблон</button>
              <button type="button" className={ui.secondary} aria-label="Переименовать шаблон" title="Переименовать шаблон"
                disabled={busy || renaming} onClick={() => { setRename(selected.name); feedback() }}>
                <Pencil size={16} aria-hidden="true" />
              </button>
              <button type="button" className={ui.danger} aria-label="Удалить шаблон" title="Удалить шаблон"
                disabled={busy || renaming} onClick={() => {
                  if (window.confirm('Удалить шаблон «' + selected.name + '»? Сохранённые профили не изменятся.')) {
                    change({ action: 'delete-board-template', template_id: selected.template_id }, 'Шаблон удалён.')
                  }
                }}>
                <Trash2 size={17} aria-hidden="true" />
              </button>
            </div>
          )}
          {items.length < MAX_BOARD_TEMPLATES || renaming ? (
            <form className={styles.row} onSubmit={event => {
              event.preventDefault()
              if (!valid || busy) return
              if (renaming && selected) {
                change({ action: 'save-board-template', template_id: selected.template_id, name: trimmed },
                  'Шаблон переименован.')
              } else if (field) {
                change({ action: 'save-board-template', name: trimmed, field }, 'Шаблон сохранён.')
              }
            }}>
              <input key={renaming ? 'rename' : 'create'} autoFocus={renaming} disabled={busy} required
                aria-label={renaming ? 'Новое название шаблона' : 'Название шаблона'}
                placeholder={renaming ? 'Новое название шаблона' : 'Название шаблона'} value={name}
                aria-invalid={!!name && !valid}
                onChange={event => {
                  if (renaming) setRename(event.target.value)
                  else setNewName(event.target.value)
                  feedback()
                }} />
              <button type="submit" className={ui.secondary}
                disabled={busy || !valid || (renaming ? trimmed === selected?.name : !field)}>
                {renaming ? 'Переименовать' : 'Сохранить шаблон'}
              </button>
              {renaming && <button type="button" className={ui.secondary} disabled={busy}
                onClick={() => { setRename(null); feedback() }}>Отменить переименование</button>}
            </form>
          ) : <p>{messageFor('Template limit reached')}</p>}
          {name && !valid && <p className={ui.error} role="alert">{messageFor('Invalid template name')}</p>}
          <span className={styles.counter}>Мои шаблоны · {items.length} из {MAX_BOARD_TEMPLATES}</span>
        </>
      )}
      {error && <p className={ui.error} role="alert">{error}</p>}
      {notice && <p role="status" className={styles.notice}>{notice}</p>}
    </div>
  )
}
