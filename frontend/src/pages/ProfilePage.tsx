import { useEffect, useState } from 'react'
import { ArrowRight, CalendarDays, ChevronDown, History, LayoutGrid, Target, Trophy } from 'lucide-react'
import { Link } from 'react-router'
import { Header } from '../shared/Header'
import { errorText, getPlayerProfile, type CompletedGame, type PlayerProfile, type Session } from '../shared/api'
import { tileInfo } from '../shared/field'
import ui from '../shared/ui.module.css'
import styles from './ProfilePage.module.css'

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })
const joined = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long' })
const finished = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' })
const outcomes = { win: 'Победа', draw: 'Ничья', loss: 'Поражение', force_ended: 'Завершена досрочно' }
const endings = {
  passes: 'Два круга пасов',
  empty_bag: 'Мешок пуст',
  last_player: 'Остался один игрок',
  force_ended: 'Создатель завершил игру. В статистике не учитывается.',
}

function Summary({ statistics: stats }: { statistics: PlayerProfile['statistics'] }) {
  const played = stats.games_played > 0
  return (
    <section className={styles.summary} aria-label="Статистика">
      <dl className={styles.metrics}>
        <div>
          <dt><LayoutGrid size={18} />Сыграно игр</dt>
          <dd>{number.format(stats.games_played)}</dd>
        </div>
        <div>
          <dt><Target size={19} />Процент побед</dt>
          <dd>{played ? number.format(stats.win_rate) + '%' : '—'}</dd>
        </div>
        <div>
          <dt><Trophy size={18} />Рекорд</dt>
          <dd>{played ? number.format(stats.best_score) : '—'}</dd>
        </div>
      </dl>
      {played && (
        <div className={styles.breakdown}>
          <div>
            <h2>Результаты</h2>
            <div className={styles.bar} aria-hidden="true">
              <span data-result="win" style={{ flexGrow: stats.wins }} />
              <span data-result="draw" style={{ flexGrow: stats.draws }} />
              <span data-result="loss" style={{ flexGrow: stats.losses }} />
            </div>
            <dl className={styles.legend}>
              <div data-result="win"><dt>Победы</dt><dd>{number.format(stats.wins)}</dd></div>
              <div data-result="draw"><dt>Ничьи</dt><dd>{number.format(stats.draws)}</dd></div>
              <div data-result="loss"><dt>Поражения</dt><dd>{number.format(stats.losses)}</dd></div>
            </dl>
          </div>
          <dl className={styles.scores}>
            <div><dt>Средний счёт</dt><dd>{number.format(stats.average_score)}</dd></div>
            <div><dt>Всего очков</dt><dd>{number.format(stats.total_points)}</dd></div>
          </dl>
        </div>
      )}
    </section>
  )
}

function GameRow({ game }: { game: CompletedGame }) {
  const { opponents, score, outcome } = game
  const duel = opponents.length === 1
  return (
    <li className={styles.row}>
      <div className={styles.match}>
        <strong>{opponents.map(p => p.nick + (duel ? '' : ' (' + number.format(p.score) + ')')
          + (p.surrendered ? ' · сдача' : '')).join(', ') || 'Игра завершена'}</strong>
        <div>№{game.game_id} · <time dateTime={game.finished_at}>{finished.format(new Date(game.finished_at))}</time></div>
        {game.reason && <div>{game.surrendered && 'Вы сдались. '}{endings[game.reason]}</div>}
      </div>
      <div className={styles.score}>
        <strong>{number.format(score)}</strong>
        {duel && <span> : {number.format(opponents[0].score)}</span>}
        {game.place !== null && opponents.length > 1 && <small>{game.place} место из {opponents.length + 1}</small>}
      </div>
      <span className={styles.outcome} data-result={outcome}>{outcomes[outcome]}</span>
    </li>
  )
}

type ProfileProps = {
  session: Session
  onSession: (session: Session) => void
  onLogout: () => void
}

export function ProfilePage({ session, onSession, onLogout }: ProfileProps) {
  const [profile, setProfile] = useState<PlayerProfile>()
  const [request, setRequest] = useState<{ before?: number }>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    if (profile && session.nick !== profile.user.nick && localStorage.getItem('auth_token') === session.token) {
      onSession({ ...session, nick: profile.user.nick })
    }
  }, [profile, session, onSession])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    getPlayerProfile(session.token, request.before, controller.signal)
      .then(page => {
        if (controller.signal.aborted) return
        // A game finished in another tab belongs above the first page. Keep
        // the summary from that page until the player refreshes the profile.
        setProfile(current => current && request.before
          ? { ...current, has_more: page.has_more, recent_games: [...current.recent_games, ...page.recent_games] }
          : page)
      })
      .catch(reason => {
        if (!controller.signal.aborted) setError(errorText(reason))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [session.token, request])

  return (
    <>
      <title>Профиль | Scrabble</title>
      <Header nick={profile?.user.nick ?? session.nick} back onLogout={onLogout} />
      <main className={styles.main}>
        {profile && (
          <div className={ui.panel + ' ' + styles.overview}>
            <div className={styles.banner}>
              <div className={styles.identity}>
                <p>Профиль игрока</p>
                <h1>{profile.user.nick}</h1>
                <div>
                  <CalendarDays size={16} />
                  <time dateTime={profile.user.created_at}>В игре с {joined.format(new Date(profile.user.created_at))}</time>
                </div>
              </div>
              <div className={styles.tiles} aria-hidden="true">
                {Array.from('ИГРА', letter => <span key={letter} data-points={tileInfo(letter).points}>{letter}</span>)}
              </div>
            </div>
            <Summary statistics={profile.statistics} />
          </div>
        )}
        <section className={ui.panel + ' ' + styles.history} aria-busy={loading}>
          {profile && <h2><History size={21} />Последние игры</h2>}
          {profile && (profile.recent_games.length ? (
            <ul>{profile.recent_games.map(game => <GameRow key={game.game_id} game={game} />)}</ul>
          ) : (
            <div className={styles.empty}>
              <strong>Пока нет завершённых игр</strong>
              <p>Здесь появятся соперники и итоговый счёт вашей первой партии.</p>
              <Link className={ui.primary} to="/games">Выбрать игру<ArrowRight size={17} /></Link>
            </div>
          ))}
          {error ? (
            <div className={styles.retry}>
              <p role="alert" className={ui.error}>{error}</p>
              <button className={ui.secondary} onClick={() => setRequest({ ...request })}>Повторить</button>
            </div>
          ) : profile?.has_more ? (
            <button type="button" className={styles.more} disabled={loading}
              onClick={() => setRequest({ before: profile.recent_games.at(-1)?.game_id })}>
              {loading ? 'Загрузка…' : 'Показать ещё'}<ChevronDown size={18} />
            </button>
          ) : !profile && <p className={styles.loading} role="status">Загрузка профиля…</p>}
        </section>
      </main>
    </>
  )
}
