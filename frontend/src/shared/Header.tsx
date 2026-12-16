import { ArrowLeft, BookOpen, LogOut, UserRound } from 'lucide-react'
import { Link, NavLink } from 'react-router'
import styles from './Header.module.css'

export function Brand() {
  return <span className={styles.brand}><img src="/icon.svg" alt="" />Scrabble</span>
}

type HeaderProps = {
  nick: string
  back?: boolean
  onLogout?: () => void
}

export function Header({ nick, back, onLogout }: HeaderProps) {
  return (
    <header className={styles.bar}>
      <nav className={styles.nav} aria-label="Основная навигация">
        <Link to="/games" className={styles.home}><Brand /></Link>
        {back && <Link to="/games" className={styles.back}><ArrowLeft size={18} />К играм</Link>}
        <NavLink to="/dictionary" className={styles.book} aria-label="Словарь" title="Словарь">
          <BookOpen size={18} /><span>Словарь</span>
        </NavLink>
        <Link to="/profile" className={styles.profile} title={nick}>
          <UserRound size={18} />
          <span>{nick}</span>
        </Link>
        {onLogout && (
          <button type="button" className={styles.exit} onClick={onLogout} aria-label="Выйти" title="Выйти">
            <LogOut size={18} />
          </button>
        )}
      </nav>
    </header>
  )
}
