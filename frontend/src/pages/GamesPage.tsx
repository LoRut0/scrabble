import { useEffect, useState } from 'react'
import { ArrowRight, Layers, LayoutGrid, Plus, RefreshCw, SlidersHorizontal, UsersRound } from 'lucide-react'
import { useNavigate } from 'react-router'
import { errorText, listRooms, updateRoom, type Room, type RoomAction, type Session } from '../shared/api'
import { Header } from '../shared/Header'
import { GameSettingsDialog } from '../features/game/GameSettingsDialog'
import { jokerScoringLabels } from '../shared/field'
import ui from '../shared/ui.module.css'
import styles from './Lobby.module.css'

export function GamesPage({ session, onLogout }: { session: Session; onLogout: () => void }) {
  const navigate = useNavigate()
  const [rooms, setRooms] = useState<Room[]>([])
  const [refresh, setRefresh] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState<'profiles' | 'create' | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    listRooms(session.token, controller.signal)
      .then(setRooms)
      .catch(reason => {
        if (!controller.signal.aborted) setError(errorText(reason))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [session.token, refresh])

  async function act(request: RoomAction) {
    if (request.action === 'end' && !window.confirm(
      'Завершить игру №' + request.game_id + ' для всех? Результат не повлияет на статистику.',
    )) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const id = await updateRoom(session.token, request)
      if (request.action === 'join') {
        navigate('/games/' + id)
        return
      }
      setDialog(null)
      setNotice('Игра №' + id + (request.action === 'create' ? ' создана. Нажмите «Войти».' : ' завершена.'))
      setRefresh(count => count + 1)
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <title>Игры | Scrabble</title>
      <Header nick={session.nick} onLogout={onLogout} />
      <main className={styles.main}>
        <div className={styles.heading}>
          <h1>Игры</h1>
          <div className={styles.create}>
            <button className={ui.secondary} aria-haspopup="dialog" disabled={busy || loading}
              onClick={() => { setError(''); setDialog('profiles') }}>
              <SlidersHorizontal size={17} />Настройки игры по умолчанию
            </button>
            <button className={ui.primary} aria-haspopup="dialog" disabled={busy || loading}
              onClick={() => { setError(''); setDialog('create') }}>
              <Plus size={19} />Создать игру
            </button>
          </div>
        </div>
        {dialog && (
          <GameSettingsDialog mode={dialog} token={session.token} busy={busy} error={error}
            onCreate={settings => act({ action: 'create', ...settings })}
            onCancel={() => { setError(''); setDialog(null) }} />
        )}
        <section className={ui.panel} aria-busy={loading}>
          <div className={styles.row}>
            <h2>Доступные игры</h2>
            <button className={styles.refresh} disabled={busy || loading} onClick={() => {
              setNotice('')
              setRefresh(count => count + 1)
            }}>
              <RefreshCw size={16} />Обновить
            </button>
          </div>
          {error && !dialog && <p className={ui.error} role="alert">{error}</p>}
          {notice && <p className={ui.notice} role="status">{notice}</p>}
          {!rooms.length && !error && (
            <div className={styles.empty}>
              <LayoutGrid size={34} strokeWidth={1.6} />
              <p>{loading ? 'Загрузка…' : 'Пока нет доступных игр.'}</p>
            </div>
          )}
          {rooms.map(room => (
            <article key={room.game_id} className={styles.row}>
              <div className={styles.details}>
                <h3>Игра №{room.game_id}</h3>
                <span>Хост: {room.host_user_name}</span>
                <span><UsersRound size={15} />Игроков: {room.num_of_users} из {room.player_count}</span>
                {room.width && room.height && (
                  <span><LayoutGrid size={15} />Поле {room.width} × {room.height}</span>
                )}
                <span><Layers size={15} />Фишек на руке · {room.hand_size}</span>
                <span>Джокер · {jokerScoringLabels[room.joker_scoring]}</span>
                {room.show_drafts && <span>Открытые черновики</span>}
                {room.dictionary_name && <span>Словарь хозяина · {room.dictionary_name}</span>}
              </div>
              <div className={styles.actions}>
                {room.host_user_name === session.nick && (
                  <button className={ui.danger} disabled={busy || loading}
                    onClick={() => act({ action: 'end', game_id: room.game_id })}>Завершить</button>
                )}
                <button className={ui.primary} disabled={busy || loading}
                  onClick={() => act({ action: 'join', game_id: room.game_id })}>
                  Войти<ArrowRight size={17} />
                </button>
              </div>
            </article>
          ))}
        </section>
      </main>
    </>
  )
}
