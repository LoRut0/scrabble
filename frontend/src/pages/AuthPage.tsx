import { useState, type ChangeEvent, type FormEvent } from 'react'
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail, Star, UserRound } from 'lucide-react'
import { errorText, signIn, type Session } from '../shared/api'
import { Brand } from '../shared/Header'
import ui from '../shared/ui.module.css'
import styles from './AuthPage.module.css'

// Decorative tile patterns are independent of the playable, server-owned board.
function Pattern({ right = false }: { right?: boolean }) {
  const tiles = right
    ? ['     ', '  М  ', 'СЛОВО', '  Р  ', ' ★Е  ']
    : ['  ★  ', '  И  ', '  Г  ', 'МИР  ', '  А  ']
  return (
    <div className={right ? styles.right : styles.left} aria-hidden="true">
      {Array.from(tiles.join(''), (tile, i) => (
        <span key={i} className={tile === ' ' ? undefined : tile === '★' ? styles.star : styles.tile}>
          {tile === '★' ? <Star size="50%" fill="currentColor" /> : tile}
        </span>
      ))}
    </div>
  )
}

export function AuthPage({ onLogin }: { onLogin: (user: Session) => void }) {
  const [register, setRegister] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [values, setValues] = useState({ email: '', nick: '', login: '', password: '', newPassword: '' })

  function field(key: keyof typeof values) {
    return {
      value: values[key],
      onChange: (event: ChangeEvent<HTMLInputElement>) => setValues({ ...values, [key]: event.target.value }),
    }
  }

  function switchTab(next: boolean) {
    setRegister(next)
    setShowPassword(false)
    setError('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const login = (register ? values.nick : values.login).trim()
    const password = (register ? values.newPassword : values.password).trim()
    const email = register ? values.email.trim() : undefined
    if (!login || !password) {
      setError('Заполните все поля.')
      return
    }
    setError('')
    setBusy(true)
    try {
      onLogin(await signIn(login, password, email))
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className={styles.page}>
      <title>{register ? 'Регистрация | Scrabble' : 'Вход | Scrabble'}</title>
      <Pattern />
      <Pattern right />
      <section className={styles.card}>
        <h1><Brand /></h1>
        <div className={styles.tabs}>
          <button type="button" aria-pressed={!register} disabled={busy} onClick={() => switchTab(false)}>Вход</button>
          <button type="button" aria-pressed={register} disabled={busy} onClick={() => switchTab(true)}>Регистрация</button>
        </div>
        <form onSubmit={submit} key={register ? 'register' : 'login'}>
          {register && (
            <label>
              Email
              <span className={styles.field}>
                <Mail size={18} />
                <input {...field('email')} name="email" placeholder="name@example.com" autoComplete="email" type="email" required />
              </span>
            </label>
          )}
          <label>
            {register ? 'Никнейм' : 'Логин или email'}
            <span className={styles.field}>
              <UserRound size={18} />
              <input {...field(register ? 'nick' : 'login')} name="login" autoComplete="username" required
                placeholder={register ? 'От 3 до 32 символов' : 'Введите логин или email'} />
            </span>
          </label>
          <label htmlFor="passwd">
            Пароль
          </label>
          <div className={styles.field}>
            <LockKeyhole size={18} />
            <input {...field(register ? 'newPassword' : 'password')} id="passwd" name="passwd" type={showPassword ? 'text' : 'password'}
              placeholder="Введите пароль" autoComplete={register ? 'new-password' : 'current-password'} required />
            <button type="button" aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
              onClick={() => setShowPassword(!showPassword)}>
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
          {error && <p className={ui.error} role="alert">{error}</p>}
          <button type="submit" className={ui.primary} disabled={busy}>
            {busy ? 'Подождите…' : register ? 'Создать аккаунт' : 'Войти'}
            <ArrowRight size={19} />
          </button>
        </form>
      </section>
    </main>
  )
}
