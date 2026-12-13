import { Header } from '../shared/Header'
import ui from '../shared/ui.module.css'
import styles from './Lobby.module.css'

// The current API has no profile endpoint. Keep the existing sample clearly labelled.
const sampleStats = [
  ['Сыграно игр', 32], ['Побед', 14], ['Поражений', 18],
  ['Процент побед', '43%'], ['Средний счёт', '21,6'], ['Максимальный счёт', 48],
]

export function ProfilePage({ nick, onLogout }: { nick: string; onLogout: () => void }) {
  return (
    <>
      <title>Профиль | Scrabble</title>
      <Header nick={nick} back onLogout={onLogout} />
      <main className={styles.main}>
        <h1>Профиль игрока</h1>
        <section className={ui.panel}>
          <div className={styles.row}>
            <h2>{nick}</h2>
            <button className={ui.secondary} onClick={onLogout}>Выйти из аккаунта</button>
          </div>
          <p className={styles.note}>Статистика и последние игры показаны для примера. Сервер пока не хранит результаты партий.</p>
          <h2>Статистика</h2>
          <dl className={styles.stats}>
            {sampleStats.map(([label, count]) => (
              <div key={label}><dt>{label}</dt><dd>{count}</dd></div>
            ))}
          </dl>
          <h2>Последние игры</h2>
          <ul className={styles.history}>
            <li>№124 · 24 очка · Победа</li>
            <li>№123 · 18 очков · Поражение</li>
            <li>№122 · 31 очко · Победа</li>
          </ul>
        </section>
      </main>
    </>
  )
}
