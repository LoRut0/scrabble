import { useEffect, useRef, useState } from 'react'
import { Pencil, Plus, Star, Trash2, X } from 'lucide-react'
import {
  dictionaries, errorText, gameProfiles, MAX_PROFILES, messageFor, PROFILE_NAME_LIMIT,
  type DictionaryList, type GameSettings, type ProfileAction, type ProfileList,
} from '../../shared/api'
import { FieldGrid } from '../../shared/FieldGrid'
import { jokerScoringLabels } from '../../shared/field'
import ui from '../../shared/ui.module.css'
import { FieldEditor } from './FieldEditor'
import styles from './GameSettingsDialog.module.css'

type Props = {
  mode: 'create' | 'profiles'
  token: string
  busy: boolean
  error: string
  onCreate: (settings: GameSettings) => void
  onCancel: () => void
}

type Profile = ProfileList['profiles'][number]

function ProfileEditor({ initial, isNew, token, busy, error, onSave, onSavingChange, onCancel }: {
  initial: Profile
  isNew: boolean
  token: string
  busy: boolean
  error: string
  onSave: (request: ProfileAction) => void
  onSavingChange: (saving: boolean) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(isNew ? '' : initial.name)
  const trimmed = name.trim()
  const valid = trimmed.length > 0 && [...trimmed].length <= PROFILE_NAME_LIMIT
    && trimmed.toLowerCase() !== 'default' && !/\p{Cc}/u.test(trimmed)

  return (
    <>
      <label className={styles.label}>Название профиля
        <input autoFocus required value={name} onChange={event => setName(event.target.value)}
          disabled={busy} placeholder="Например, Большое поле" aria-invalid={!!name && !valid} />
      </label>
      {name && !valid && <p role="alert" className={ui.error}>{messageFor('Invalid profile name')}</p>}
      {isNew && <p className={styles.hint}>За основу взяты настройки профиля «{initial.name}».</p>}
      <FieldEditor initial={initial} token={token} busy={busy} onSavingChange={onSavingChange}>
        {(rules, changes) => (
          <>
            {error && <p role="alert" className={ui.error}>{error}</p>}
            <div className={styles.actions}>
              <button className={ui.secondary} disabled={busy} onClick={onCancel}>Отмена</button>
              <button className={ui.primary} disabled={busy || !rules || !valid}
                onClick={() => {
                  if (!rules) return
                  const edit = { action: 'save-profile', name: trimmed } as const
                  if (isNew) onSave({ ...edit, ...rules })
                  else onSave({ ...edit, profile_id: initial.profile_id, ...changes })
                }}>
                Сохранить профиль
              </button>
            </div>
          </>
        )}
      </FieldEditor>
    </>
  )
}

export function GameSettingsDialog({ mode, token, busy: creatingRoom, error, onCreate, onCancel }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [list, setList] = useState<ProfileList | null>(null)
  const [selection, setSelection] = useState<number | null>(null)
  const [showDrafts, setShowDrafts] = useState(false)
  const [books, setBooks] = useState<DictionaryList>([])
  const [dictionaryId, setDictionaryId] = useState(0)
  const [editor, setEditor] = useState<'new' | 'edit' | null>(null)
  const [saving, setSaving] = useState(false)
  const [profileError, setProfileError] = useState('')
  const [revision, setRevision] = useState(0)
  const creating = mode === 'create'
  const busy = saving || creatingRoom
  const selectedId = selection ?? list?.favorite_profile_id
  const selected = list?.profiles.find(item => item.profile_id === selectedId)
  const favorite = selectedId === list?.favorite_profile_id
  const title = creating ? 'Создать игру' : editor === 'new' ? 'Новый профиль'
    : editor === 'edit' ? 'Изменить профиль' : 'Настройки игры по умолчанию'

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setProfileError('')
    Promise.all([
      gameProfiles(token, { action: 'list-profiles' }, signal),
      creating ? dictionaries(token, { action: 'list-dictionaries' }, signal) : null,
    ])
      .then(([data, personal]) => {
        if (signal.aborted) return
        setList(data)
        setBooks(personal?.dictionaries ?? [])
      })
      .catch(reason => { if (!signal.aborted) setProfileError(errorText(reason)) })
    return () => controller.abort()
  }, [token, revision, creating])

  function showEditor(next: typeof editor) {
    setProfileError('')
    setEditor(next)
    dialog.current?.scrollTo(0, 0)
  }

  async function update(request: ProfileAction) {
    if (request.action === 'delete-profile' && !window.confirm('Удалить профиль «' + selected?.name + '»?')) return
    setSaving(true)
    setProfileError('')
    try {
      const data = await gameProfiles(token, request)
      setList(data)
      setSelection(data.saved_profile_id ?? data.favorite_profile_id)
      showEditor(null)
    } catch (reason) {
      setProfileError(errorText(reason))
    } finally {
      setSaving(false)
    }
  }

  return (
    <dialog className={ui.panel + ' ' + styles.dialog} ref={dialog} aria-labelledby="settings-heading"
      data-preview={!creating && !editor}
      onCancel={event => {
        event.preventDefault()
        if (!busy) onCancel()
      }}>
      <div className={styles.heading}>
        <h2 id="settings-heading">{title}</h2>
        <button className={styles.close} aria-label="Закрыть" onClick={onCancel} disabled={busy}>
          <X size={20} />
        </button>
      </div>
      {!list || !selected ? (
        profileError ? (
          <>
            <p role="alert" className={ui.error}>{profileError}</p>
            <button className={ui.secondary} onClick={() => setRevision(n => n + 1)}>Повторить</button>
          </>
        ) : <p role="status">Загрузка настроек…</p>
      ) : editor ? (
        <ProfileEditor initial={selected} isNew={editor === 'new'} token={token} busy={busy}
          error={profileError} onSave={update} onSavingChange={setSaving} onCancel={() => showEditor(null)} />
      ) : (
        <>
          <div className={styles.profile}>
            <label className={styles.label}>Профиль игры
              <select value={selected.profile_id} disabled={busy} onChange={event => {
                setSelection(Number(event.target.value))
                setProfileError('')
              }}>
                {list.profiles.map(item => (
                  <option key={item.profile_id} value={item.profile_id}>
                    {item.name} · {item.width} × {item.height}{item.profile_id === list.favorite_profile_id ? ' ★' : ''}
                  </option>
                ))}
              </select>
            </label>
            {creating ? (
              <label className={styles.label}>Словарь
                <select value={dictionaryId} disabled={busy}
                  onChange={event => setDictionaryId(Number(event.target.value))}>
                  <option value={0}>Стандартный · OpenCorpora</option>
                  {books.map(item => (
                    <option key={item.dictionary_id} value={item.dictionary_id}>Личный · {item.name}</option>
                  ))}
                </select>
              </label>
            ) : (
              <button className={ui.secondary + ' ' + styles.favorite}
                disabled={busy || favorite} aria-pressed={favorite}
                onClick={() => update({ action: 'favorite-profile', profile_id: selected.profile_id })}>
                <Star size={16} fill={favorite ? 'currentColor' : 'none'} />
                {favorite ? 'Избранный профиль' : 'Сделать избранным'}
              </button>
            )}
          </div>
          {creating ? (
            <>
              <p className={styles.hint}>Настройки действуют только в этой партии. {dictionaryId
                ? 'Все игроки увидят название словаря и будут играть по его правилам.'
                : 'Свой набор слов можно создать в разделе «Словарь».'}</p>
              <label className={styles.drafts}>
                <input type="checkbox" checked={showDrafts} disabled={busy}
                  onChange={event => setShowDrafts(event.target.checked)} />
                <span>Показывать черновики всем игрокам
                  <small>Соперники увидят, как вы ставите, перемещаете и убираете фишки до отправки слова.</small>
                </span>
              </label>
              <FieldEditor key={selected.profile_id} initial={selected} token={token} busy={busy} onSavingChange={setSaving}>
                {(rules, changes) => (
                  <>
                    {error && <p role="alert" className={ui.error}>{error}</p>}
                    <div className={styles.actions}>
                      <button className={ui.secondary} onClick={onCancel} disabled={busy}>Отмена</button>
                      <button className={ui.primary} disabled={busy || !rules}
                        onClick={() => rules && onCreate({
                          ...(changes ? rules : { profile_id: selected.profile_id }), show_drafts: showDrafts,
                          ...(dictionaryId && { dictionary_id: dictionaryId }),
                        })}>
                        Создать с этим полем
                      </button>
                    </div>
                  </>
                )}
              </FieldEditor>
            </>
          ) : (
            <>
              <p className={styles.hint}>При создании игры автоматически выбирается избранный профиль.</p>
              <div className={styles.preview}>
                <FieldGrid key={selected.profile_id} label="Поле профиля" prices={selected.prices}
                  enabled={false} onCell={() => {}} />
                <p className={styles.rule}>Количество игроков · {selected.player_count}</p>
                <p className={styles.rule}>Фишек на руке · {selected.hand_size}</p>
                <p className={styles.rule}>Очки за джокера · {jokerScoringLabels[selected.joker_scoring]}</p>
              </div>
              {profileError && <p role="alert" className={ui.error}>{profileError}</p>}
              <div className={styles.summary}>
                <span>Свои профили · {list.profiles.length - 1} из {MAX_PROFILES}</span>
                {selected.profile_id === 0 && <span>Default нельзя изменить или удалить.</span>}
              </div>
              <div className={styles.actions}>
                {selected.profile_id !== 0 && (
                  <>
                    <button className={ui.danger} disabled={busy}
                      onClick={() => update({ action: 'delete-profile', profile_id: selected.profile_id })}>
                      <Trash2 size={16} />Удалить
                    </button>
                    <button className={ui.secondary} disabled={busy} onClick={() => showEditor('edit')}>
                      <Pencil size={16} />Изменить
                    </button>
                  </>
                )}
                <button className={ui.primary} disabled={busy || list.profiles.length - 1 >= MAX_PROFILES}
                  onClick={() => showEditor('new')}>
                  <Plus size={17} />Новый профиль
                </button>
              </div>
            </>
          )}
        </>
      )}
    </dialog>
  )
}
