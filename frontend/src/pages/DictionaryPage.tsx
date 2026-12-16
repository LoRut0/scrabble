import { useEffect, useState } from 'react'
import { BookPlus, Pencil, RotateCcw, Search, SlidersHorizontal, Trash2 } from 'lucide-react'
import {
  categoryCodes, dictionaries, errorText, getDictionary, MAX_DICTIONARIES, MAX_MODIFIERS, messageFor,
  partCodes, searchDictionary, setDictionaryWord,
  type DictionaryAction, type DictionaryList, type DictionaryResult, type Session,
} from '../shared/api'
import { Header } from '../shared/Header'
import { DictionaryRulesDialog, filterModes } from './DictionaryRulesDialog'
import ui from '../shared/ui.module.css'
import styles from './DictionaryPage.module.css'

const descriptions = {
  allowed: 'Разрешено в стандартной игре',
  excluded: 'Есть в OpenCorpora, но исключено правилами игры',
  unknown: 'В OpenCorpora такого слова нет',
}

type PersonalDictionary = Awaited<ReturnType<typeof getDictionary>>

function useSearch(token: string, word: string, dictionary: PersonalDictionary | null) {
  const [result, setResult] = useState<{ data: DictionaryResult; dictionary: PersonalDictionary | null } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    setResult(null)
    setError('')
    if (!word) return
    if (!/^[а-я]{2,15}$/.test(word)) {
      setError(messageFor('Invalid dictionary word'))
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    const timer = setTimeout(() => {
      searchDictionary(token, word, signal, dictionary?.dictionary_id)
        .then(data => { if (!signal.aborted) setResult({ data, dictionary }) })
        .catch(reason => { if (!signal.aborted) setError(errorText(reason)) })
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [word, token, dictionary])
  return { result: result?.data.word === word && result.dictionary === dictionary ? result.data : null, error }
}

export function DictionaryPage({ session: { token, nick }, onLogout }: { session: Session; onLogout: () => void }) {
  const [query, setQuery] = useState('')
  const word = query.trim().toLowerCase().replaceAll('ё', 'е')
  const [books, setBooks] = useState<DictionaryList | null>(null)
  const [selection, setSelection] = useState<number>()
  const selected = books?.find(book => book.dictionary_id === selection) ?? books?.[0]
  const id = selected?.dictionary_id
  const [dictionary, setDictionary] = useState<PersonalDictionary | null>(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const modifiers = dictionary?.modifiers
  const { result, error: searchError } = useSearch(token, word, dictionary)
  const [editor, setEditor] = useState<'new' | 'rename' | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    dictionaries(token, { action: 'list-dictionaries' }, signal)
      .then(data => { if (!signal.aborted) setBooks(data.dictionaries) })
      .catch(reason => { if (!signal.aborted) setError(errorText(reason)) })
    return () => controller.abort()
  }, [token, revision])

  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    const { signal } = controller
    getDictionary(token, id, signal)
      .then(data => { if (!signal.aborted) setDictionary(data) })
      .catch(reason => { if (!signal.aborted) setError(errorText(reason)) })
    return () => controller.abort()
  }, [id, token, revision])

  function select(next?: number) {
    if (next !== id) setDictionary(null)
    setSelection(next)
    setEditor(null)
    setError('')
  }

  async function save(request: DictionaryAction) {
    setBusy(true)
    setError('')
    try {
      const data = await dictionaries(token, request)
      setBooks(data.dictionaries)
      select(data.saved_dictionary_id ?? data.dictionaries[0]?.dictionary_id)
      setName('')
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setBusy(false)
    }
  }

  async function change(target: string, allowed: boolean | null) {
    if (!id || !dictionary) return
    setBusy(true)
    setError('')
    try {
      const updated = await setDictionaryWord(token, id, target, allowed)
      setDictionary({ ...dictionary, modifiers: updated })
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setBusy(false)
    }
  }

  const editing = editor || books?.length === 0
  const entries = Object.entries(modifiers ?? {})
  const override = modifiers?.[word]
  const canEdit = !busy && !editing && !!modifiers
  const matches = result && [
    ...new Set([...entries.map(([key]) => key).filter(key => key !== word && key.startsWith(word)), ...result.matches]),
  ].slice(0, 12)

  return (
    <>
      <title>Словарь | Scrabble</title>
      <Header nick={nick} back onLogout={onLogout} />
      <main className={styles.main}>
        <h1>Словарь</h1>
        <p className={styles.intro}>Проверьте слово, настройте фильтры и добавьте исключения. Выберите свой словарь при создании игры.</p>
        <div className={styles.layout}>
          <section className={ui.panel} aria-label="Поиск по словарю">
            <h2>Проверить слово</h2>
            <label className={styles.search}>
              <Search size={20} />
              <input aria-label="Слово или начало слова" type="search" autoComplete="off" spellCheck={false}
                placeholder="Слово или начало слова" value={query} onChange={event => setQuery(event.target.value)} />
            </label>
            <p className={styles.hint}>От 2 до 15 русских букв. «Е» и «ё» считаются одной буквой.</p>
            <div aria-live="polite">
              {searchError && <p className={ui.error}>{searchError}</p>}
              {result && (
                <div className={styles.result}>
                  <h3>{result.word}</h3>
                  <p>{descriptions[result.status]}</p>
                  {selected && modifiers && (
                    <>
                      <p className={styles.status} data-allowed={result.allowed}>
                        «{selected.name}» · {result.allowed ? 'разрешено' : 'запрещено'}
                      </p>
                      {override !== undefined ? (
                        <button className={ui.secondary} disabled={!canEdit} onClick={() => change(word, null)}>
                          <RotateCcw size={16} />Вернуть правило словаря
                        </button>
                      ) : (
                        <button className={ui.primary} disabled={!canEdit}
                          onClick={() => change(word, !result.allowed)}>
                          {result.allowed ? 'Запретить слово' : 'Разрешить слово'}
                        </button>
                      )}
                    </>
                  )}
                  {books?.length === 0 && <p className={styles.hint}>Создайте личный словарь, чтобы изменить правило.</p>}
                </div>
              )}
            </div>
            {matches && matches.length > 0 && (
              <>
                <h3>Слова на «{word}…»</h3>
                <div className={styles.row}>
                  {matches.map(key => <button key={key} className={styles.match} onClick={() => setQuery(key)}>{key}</button>)}
                </div>
              </>
            )}
          </section>
          <section className={ui.panel} aria-label="Мои словари">
            <div className={styles.heading}>
              <h2>Мои словари</h2>
              {books && !editing && books.length < MAX_DICTIONARIES && (
                <button className={styles.link} disabled={busy} onClick={() => { setName(''); setEditor('new') }}>
                  <BookPlus size={17} />Новый словарь
                </button>
              )}
            </div>
            {!books && !error && <p role="status">Загрузка…</p>}
            {editing ? (
              <form onSubmit={event => {
                event.preventDefault()
                if (!busy && name.trim()) save({ action: 'save-dictionary', name: name.trim(),
                  dictionary_id: editor === 'rename' ? id : undefined })
              }}>
                <label className={styles.label}>Название словаря
                  <input value={name} onChange={event => setName(event.target.value)} disabled={busy}
                    placeholder="Например, Семейный" required />
                </label>
                <div className={styles.row}>
                  <button className={ui.primary} disabled={busy || !name.trim()}>
                    {editor === 'rename' ? 'Сохранить' : 'Создать словарь'}
                  </button>
                  {editor && <button className={ui.secondary} type="button" disabled={busy}
                    onClick={() => select(id)}>Отмена</button>}
                </div>
              </form>
            ) : selected && (
              <>
                <select aria-label="Личный словарь" value={id} disabled={busy}
                  onChange={event => select(Number(event.target.value))}>
                  {books?.map(book => <option key={book.dictionary_id} value={book.dictionary_id}>{book.name}</option>)}
                </select>
                <div className={styles.row}>
                  <button className={styles.link} disabled={busy}
                    onClick={() => { setName(selected.name); setEditor('rename') }}>
                    <Pencil size={15} />Переименовать
                  </button>
                  <button className={styles.link} disabled={busy} onClick={() => {
                    if (window.confirm('Удалить словарь «' + selected.name + '» со всеми правками?')) {
                      save({ action: 'delete-dictionary', dictionary_id: selected.dictionary_id })
                    }
                  }}><Trash2 size={15} />Удалить</button>
                </div>
              </>
            )}
            {error && (
              <div role="alert" className={ui.error}>{error} <button className={styles.link} onClick={() => {
                setError('')
                setEditor(null)
                setBooks(null)
                setDictionary(null)
                setRevision(value => value + 1)
              }}>Обновить список</button></div>
            )}
            {!editing && selected && dictionary && (
              <>
                <div className={styles.filters}>
                  <button className={styles.link} disabled={!canEdit} onClick={() => setFiltersOpen(true)}>
                    <SlidersHorizontal size={17} />Настроить фильтры
                  </button>
                  <p>{dictionary.rules.mode === 'custom'
                    ? `Выбрано ${dictionary.rules.parts_of_speech.length} из ${partCodes.length} частей речи`
                    : filterModes[dictionary.rules.mode]}
                    {` · Исключено ${dictionary.rules.exclude.length} из ${categoryCodes.length} категорий`}
                  </p>
                </div>
                <h3>Правки слов · {entries.length} из {MAX_MODIFIERS}</h3>
                {!entries.length ? <p className={styles.hint}>Найдите слово и разрешите или запретите его в этом словаре.</p> : (
                  <ul className={styles.words}>
                    {entries.map(([key, allowed]) => (
                      <li key={key}>
                        <button className={styles.link} onClick={() => setQuery(key)}>{key}</button>
                        <span className={styles.status} data-allowed={allowed}>{allowed ? 'Разрешено' : 'Запрещено'}</span>
                        <button className={styles.reset} disabled={!canEdit} aria-label={'Сбросить правило для ' + key}
                          title="Вернуть правило словаря" onClick={() => change(key, null)}><RotateCcw size={16} /></button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            <p className={styles.hint}>Правки слов сохраняются автоматически. Изменения действуют только в новых играх с этим словарём.</p>
          </section>
        </div>
      </main>
      {filtersOpen && selected && dictionary && (
        <DictionaryRulesDialog token={token} id={dictionary.dictionary_id} name={selected.name} initial={dictionary.rules}
          onClose={() => setFiltersOpen(false)} onSave={rules => {
            setDictionary({ ...dictionary, rules })
            setFiltersOpen(false)
          }} />
      )}
    </>
  )
}
