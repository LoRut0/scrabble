import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { expect, test } from '@playwright/test'

// Use the actual protocol here. The browser UI hides other players' drafts
// and disables out-of-turn actions even if the server were to allow them.
test('повторная авторизация восстанавливает только свой черновик и сохраняет очередь хода', async ({ request, baseURL }) => {
  async function post(url: string, data: object) {
    const response = await request.post(url, { data })
    expect(response.status()).toBe(200)
    return response.text()
  }

  async function account() {
    const nick = 'test_' + randomUUID().slice(0, 8)
    const passwd = randomUUID()
    const email = nick + '@example.com'
    await post('/reg', { nick, passwd, email })
    const login = () => post('/login', { login: email, passwd })
    return { nick, login, token: await login() }
  }

  const host = await account()
  const guest = await account()
  const game_id = Number(await post('/game', { token: host.token, action: 'create' }))
  await post('/game', { token: guest.token, action: 'join', game_id })
  await post('/game', { token: host.token, action: 'start', game_id })

  async function connect(token: string) {
    const url = new URL('/ws', baseURL)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(url)
    await once(socket, 'open', { signal: AbortSignal.timeout(5000) })
    socket.send(JSON.stringify({ token, game_id }))
    return {
      async command(action: string, fields: object = {}) {
        const reply = once(socket, 'message', { signal: AbortSignal.timeout(5000) })
        socket.send(JSON.stringify({ action, ...fields }))
        const [message] = await reply
        return JSON.parse(message.data)
      },
      async close() {
        const closed = once(socket, 'close', { signal: AbortSignal.timeout(5000) })
        socket.close(1000)
        await closed
      },
    }
  }

  const first = await connect(host.token)
  const initial = await first.command('state')
  expect(initial.public.players).toMatchObject([
    { nick: host.nick, connected: true },
    { nick: guest.nick, connected: false },
  ])
  const hand = initial.private.hand
  const letter = hand.find((tile: string) => tile !== '*')
  expect(await first.command('place', { coordinates: [[2, 3]], letters: letter }))
    .toEqual({ error: 'No word formed' })
  await first.close()

  const opponent = await connect(guest.token)
  const other = await opponent.command('state')
  expect(other.public.players[0]).toMatchObject({ nick: host.nick, connected: false })
  expect(other.public.letters[2][3]).toBe(' ')
  expect(other.private).toEqual({ user_id: initial.public.players[1].id, hand: expect.any(Array) })
  expect(await opponent.command('change', { tiles: other.private.hand[0] })).toEqual({ error: 'Not your move' })

  const resumed = await connect(await host.login())
  const state = await resumed.command('state')
  expect(state.public.players).toMatchObject([{ nick: host.nick }, { nick: guest.nick }])
  expect(state.public.current_player).toBe(0)
  const user_id = initial.public.players[0].id
  expect(state.private).toEqual({ user_id, hand, pending_score: -1, pending_tiles: [{ x: 2, y: 3, letter }] })
  await resumed.command('place', { coordinates: [], letters: '' })
  await resumed.close()
  const cleared = await connect(host.token)
  expect((await cleared.command('state')).private).toEqual({ user_id, hand, pending_score: -1 })
  await cleared.close()
  await opponent.close()
  await post('/game', { token: host.token, action: 'end', game_id })
})
