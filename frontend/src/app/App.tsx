import { useEffect, useState } from 'react'
import { Navigate, Route, Routes, useParams, useSearchParams } from 'react-router'
import { AuthPage } from '../pages/AuthPage'
import { GamesPage } from '../pages/GamesPage'
import { DictionaryPage } from '../pages/DictionaryPage'
import { ProfilePage } from '../pages/ProfilePage'
import { GameRoomPage } from '../pages/GameRoomPage'
import { gameId, type Session } from '../shared/api'

function readSession(): Session | null {
  const token = localStorage.getItem('auth_token')
  const nick = localStorage.getItem('user_nick')
  // Older clients saved the login field, which could contain the email address.
  return token ? { token, nick: nick && !nick.includes('@') ? nick : 'Игрок' } : null
}

function RoomRoute({ session }: { session: Session }) {
  // A login in another tab must not reuse the previous player's hand or active socket.
  const [owner] = useState(session.token)
  const { id } = useParams()
  const parsed = gameId.safeParse(id)
  if (!parsed.success || session.token !== owner) return <Navigate to="/games" replace />
  return <GameRoomPage key={parsed.data} id={parsed.data} session={session} />
}

function LegacyRoom() {
  const [query] = useSearchParams()
  const id = gameId.safeParse(query.get('game_id'))
  return <Navigate to={id.success ? '/games/' + id.data : '/games'} replace />
}

export function App() {
  const [session, setSession] = useState(readSession)

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (!event.key || event.key === 'auth_token') {
        setSession(readSession())
      }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])

  function login(user: Session) {
    localStorage.setItem('user_nick', user.nick)
    localStorage.setItem('auth_token', user.token)
    setSession(user)
  }

  function logout() {
    localStorage.removeItem('auth_token')
    localStorage.removeItem('user_nick')
    setSession(null)
  }

  return (
    <Routes>
      {session ? (
        <>
          <Route path="/games" element={<GamesPage key={session.token} session={session} onLogout={logout} />} />
          <Route path="/games/:id" element={<RoomRoute session={session} />} />
          <Route path="/dictionary" element={<DictionaryPage key={session.token} session={session} onLogout={logout} />} />
          <Route path="/profile" element={
            <ProfilePage key={session.token} session={session} onSession={login} onLogout={logout} />
          } />
          <Route path="/profile.html" element={<Navigate to="/profile" replace />} />
          <Route path="/game_room.html" element={<LegacyRoom />} />
          <Route path="/game_room_old.html" element={<LegacyRoom />} />
          <Route path="*" element={<Navigate to="/games" replace />} />
        </>
      ) : (
        <>
          <Route path="/" element={<AuthPage onLogin={login} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </>
      )}
    </Routes>
  )
}
