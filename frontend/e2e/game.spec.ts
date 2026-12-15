import { randomUUID } from 'node:crypto'
import { expect, test, type Locator, type Page } from '@playwright/test'

const phone = { width: 390, height: 844 }
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const room = (page: Page, host: string) => page.getByRole('article').filter({ hasText: host })
const hand = (page: Page) => page.getByRole('group', { name: 'Ваши фишки' }).getByRole('button')
const handSize = (page: Page) => page.getByLabel('Фишек на руке', { exact: true })
const playerCount = (page: Page) => page.getByRole('combobox', { name: 'Количество игроков' })
const jokerScoring = (page: Page) => page.getByRole('combobox', { name: 'Очки за джокера' })
const cell = (page: Page, x: number, y: number) => page.locator(`[data-x="${x}"][data-y="${y}"]`)
const score = (page: Page) => page.getByText('Очки за текущий ход').locator('strong')
const profile = (page: Page) => page.getByRole('combobox', { name: 'Профиль игры' })
const passed = (page: Page) => page.getByText('Спасовал', { exact: true })
const allPassed = 'Все оставшиеся игроки спасовали подряд.'

async function createDefault(page: Page, tiles?: number) {
  await button(page, 'Создать игру').click()
  await expect(profile(page)).toHaveValue('0')
  if (tiles !== undefined) await handSize(page).fill(String(tiles))
  await button(page, 'Создать с этим полем').click()
}

async function expectLobby(host: Page, guest: Page) {
  await expect(button(host, 'Начать игру')).toBeVisible()
  await expect(guest.getByText('Дождитесь, пока создатель комнаты начнёт игру.')).toBeVisible()
  await expect(button(guest, 'Начать игру')).toHaveCount(0)
}

async function expectEnding(page: Page, heading: string, reason: string, playerCount = 2) {
  await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible()
  await expect(page.getByText(reason, { exact: true })).toBeVisible()
  const rows = page.getByRole('list', { name: 'Итоги игры' }).getByRole('listitem')
  await expect(rows).toHaveCount(playerCount)
  await expect(button(page, 'Пас')).toHaveCount(0)
  await expect(button(page, 'Сдаться')).toHaveCount(0)
  return rows
}

async function openResultHistory(page: Page) {
  await page.getByRole('link', { name: 'Мой профиль' }).click()
  // Both the standings and profile use list items. Wait for navigation first.
  await expect(page.getByRole('heading', { name: 'Последние игры' })).toBeVisible()
}

async function gameRequests(page: Page) {
  const token = await page.evaluate(() => localStorage.getItem('auth_token'))
  return (action: string, settings: object = {}) =>
    page.request.post('/game', { data: { token, action, ...settings } })
}

// Common two-letter words in the pinned OpenCorpora snapshot.
const words = new Set((
  'АД АЖ АЗ АЙ АМ АН АР АС АУ АХ БА БЫ ВО ВЫ ГА ГО ДА ДЕ ДО ЕЙ ЕЛ ЕМ ЕЮ ЕЕ ЕЖ ЖЕ ЗА ' +
  'ИВ ИЗ ИЛ ИМ ИХ КА КО КУ ЛА ЛИ ЛЯ МИ МЫ НА НЕ НИ НО НУ ОБ ОЙ ОМ ОН ОП ОР ОС ОТ ОХ ' +
  'ПА ПИ ПО РЕ СИ СО СУ ТА ТЕ ТО ТУ ТЫ УЖ УЗ УЙ УМ УС УФ УХ ХА ХИ ША ЩИ ЭЙ ЮГ ЯД ЯК ЯМ'
).split(' '))

async function rack(page: Page) {
  return hand(page).evaluateAll(tiles => tiles.map((tile, index) => ({
    letter: tile.textContent ?? '', index, points: Number(tile.dataset.points),
  })))
}

type Tile = Awaited<ReturnType<typeof rack>>[number]

function pairs(tiles: Tile[]) {
  return tiles.flatMap(first => tiles
    .filter(second => first.index !== second.index && words.has(first.letter + second.letter))
    .map(second => [first, second] as const))
}

async function exchangeTiles(player: Page, other: Page, count?: number) {
  await button(player, 'Поменять фишки').click()
  const tiles = (await hand(player).all()).slice(0, count)
  for (const tile of tiles) await tile.click()
  await button(player, 'Подтвердить обмен (' + tiles.length + ')').click()
  await expect(button(other, 'Пас')).toBeEnabled()
}

async function openingTiles(host: Page, guest: Page) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const tiles = await rack(host)
    // No two of these consonants form a valid word in this dictionary.
    const invalid = tiles.filter(tile => 'БВДЖЗЛНПРСТФЦЧШЩ'.includes(tile.letter))
    const [valid] = pairs(tiles)
    if (valid && invalid.length >= 2) return { valid, invalid }
    await exchangeTiles(host, guest)
    await button(guest, 'Пас').click()
    await expect(button(host, 'Пас')).toBeEnabled()
  }
  throw new Error('Не удалось подобрать допустимую и недопустимую пару фишек')
}

async function placeOpening(player: Page, tiles: readonly [Tile, Tile]) {
  for (const [i, tile] of tiles.entries()) {
    await hand(player).nth(tile.index).click()
    await cell(player, 7 + i, 7).click()
  }
  const points = String(2 * (tiles[0].points + tiles[1].points))
  await expect(score(player)).toHaveText(points)
  return points
}

async function crossingTiles(host: Page, guest: Page) {
  // Both rows and both columns must be words, e.g. ОН over ТО gives ОТ and НО.
  for (let attempt = 0; attempt < 8; attempt++) {
    const bottom = pairs(await rack(guest))
    for (const top of pairs(await rack(host))) {
      const match = bottom.find(pair => pair.every((tile, i) => words.has(top[i].letter + tile.letter)))
      if (match) return { top, bottom: match }
    }
    await exchangeTiles(host, guest)
    await exchangeTiles(guest, host)
  }
  throw new Error('Не удалось подобрать две пары с допустимыми пересечениями')
}

async function capture(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready)
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath(name + '.png'), fullPage: true })
}

async function register(page: Page, nick = 'test_' + randomUUID().slice(0, 8)) {
  const email = nick + '@example.com'
  const password = randomUUID()
  await page.goto('/')
  await button(page, 'Регистрация').click()
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByLabel('Никнейм').fill(nick)
  await page.getByLabel('Пароль', { exact: true }).fill(password)
  await button(page, 'Создать аккаунт').click()
  await expect(page).toHaveURL(/\/games$/)
  await expect(page.getByRole('link', { name: nick })).toBeVisible()
  return { nick, email, password }
}

test('регистрация, вход по нику и по почте, профиль и старые ссылки', async ({ page }) => {
  await page.goto('/game_list.html')
  await expect(page).toHaveURL(/\/$/)
  await capture(page, 'login')
  await page.setViewportSize(phone)
  await page.getByLabel('Логин или email').fill('login-draft')
  await button(page, 'Регистрация').click()
  await expect(page.getByLabel('Никнейм')).toHaveValue('')
  await capture(page, 'register-mobile')
  await button(page, 'Вход').click()
  await expect(page.getByLabel('Логин или email')).toHaveValue('login-draft')
  const { nick, email, password } = await register(page)
  // A session from before nickname support may contain the email in the header.
  await page.evaluate(value => localStorage.setItem('user_nick', value), email)
  await page.goto('/profile.html')
  await expect(page.getByRole('heading', { name: nick })).toBeVisible()
  await expect(page.getByText('Пока нет завершённых игр')).toBeVisible()
  await capture(page, 'profile')
  await page.getByRole('link', { name: 'К играм' }).click()
  await expect(page.getByRole('link', { name: nick })).toBeVisible()
  await page.goto('/game_room.html?game_id=oops')
  await expect(page).toHaveURL(/\/games$/)
  for (const login of [email, nick]) {
    await button(page, 'Выйти').click()
    await page.getByLabel('Логин или email').fill(login)
    const passwordInput = page.getByLabel('Пароль', { exact: true })
    await passwordInput.fill('incorrect')
    await button(page, 'Войти').click()
    await expect(page.getByRole('alert')).toContainText('Неверный')
    await passwordInput.fill(password)
    await button(page, 'Войти').click()
    await expect(page).toHaveURL(/\/games$/)
    await page.goto('/game_list.html')
    await expect(page.getByRole('link', { name: nick })).toBeVisible()
  }
})

test('история игрока сохраняет загруженные партии при ошибке следующей страницы', async ({ page }) => {
  const { nick } = await register(page)
  const games = Array.from({ length: 11 }, (_, i) => ({
    game_id: 11 - i, finished_at: new Date(Date.UTC(2026, 11, 12 - i, 16, 20)).toISOString(),
    score: 24, place: i >= 6 ? 2 : 1, outcome: i >= 6 ? 'loss' : i === 5 ? 'draw' : 'win',
    opponents: [{ nick: 'Alex', score: i >= 6 ? 37 : i === 5 ? 24 : 15 }],
  }))
  games[0].opponents.push({ nick: 'Maria', score: 12 }, { nick: 'Ivan', score: 8 })
  let fail = true
  await page.route('**/api/profile', async route => {
    const { before_game_id } = route.request().postDataJSON()
    if (before_game_id !== undefined) {
      expect(before_game_id).toBe(2)
      if (fail) {
        fail = false
        return route.fulfill({ status: 500 })
      }
    }
    await route.fulfill({ json: {
      user: { id: 1, nick, created_at: '2026-01-15T10:00:00Z' },
      // Another tab finishes a game while the user is paging through history.
      statistics: before_game_id
        ? { games_played: 12, wins: 6, draws: 1, losses: 5, win_rate: 50, average_score: 24, best_score: 24, total_points: 288 }
        : { games_played: 11, wins: 5, draws: 1, losses: 5, win_rate: 45.45, average_score: 24, best_score: 24, total_points: 264 },
      recent_games: before_game_id ? games.slice(10) : games.slice(0, 10),
      has_more: !before_game_id,
    } })
  })
  await page.goto('/profile')
  const rows = page.getByRole('listitem')
  await expect(rows).toHaveCount(10)
  await expect(rows.first()).toContainText('1 место из 4')
  await expect(rows.nth(5)).toContainText('Ничья')
  await capture(page, 'history')
  await page.setViewportSize({ width: 320, height: 720 })
  await capture(page, 'history-small')
  await button(page, 'Показать ещё').click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(rows).toHaveCount(10)
  await button(page, 'Повторить').click()
  await expect(rows).toHaveCount(11)
  await expect(page.getByText('45,5%')).toBeVisible()
  await expect(rows.last()).toContainText('№1 ·')
  await expect(button(page, 'Показать ещё')).toHaveCount(0)
})

test('выход и смена аккаунта в другой вкладке сбрасывают комнату', async ({ page, context }) => {
  const { nick } = await register(page)
  await createDefault(page)
  await room(page, nick).getByText('Войти').click()
  await expect(button(page, 'Начать игру')).toBeVisible()
  const other = await context.newPage()
  await other.goto('/profile')
  await button(other, 'Выйти').click()
  await expect(page).toHaveURL(/\/$/)
  const replacement = await register(other)
  await expect(page).toHaveURL(/\/games$/)
  await expect(page.getByRole('link', { name: replacement.nick })).toBeVisible()
  await expect(page.locator('[data-x][data-y]')).toHaveCount(0)
})

test('создание и завершение комнаты с подтверждением', async ({ page }) => {
  const { nick } = await register(page)
  await button(page, 'Настройки игры по умолчанию').click()
  await expect(page.getByRole('group', { name: 'Поле профиля' })).toBeVisible()
  await expect(cell(page, 7, 7)).toHaveAttribute('data-bonus', '3')
  await page.keyboard.press('Escape')
  await button(page, 'Создать игру').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await button(page, 'Отмена').click()
  await expect(room(page, nick)).toHaveCount(0)
  await createDefault(page)
  const item = room(page, nick)
  await expect(item).toContainText('Игроков: 1 из 2')
  page.once('dialog', dialog => dialog.dismiss())
  await item.getByText('Завершить').click()
  await expect(item).toBeVisible()
  page.once('dialog', dialog => dialog.accept())
  await item.getByText('Завершить').click()
  await expect(item).toHaveCount(0)
  await page.getByRole('link', { name: nick }).click()
  await expect(page.getByText('Пока нет завершённых игр')).toBeVisible()
})

test('шаблон и ошибки настройки поля не заменяют комнату', async ({ page }) => {
  const { nick } = await register(page)
  const game = await gameRequests(page)
  const create = await game('create')
  expect(create.status()).toBe(200)
  const id = Number(await create.text())

  const template = await (await game('create-helper-field')).json()
  expect(template).toMatchObject({ width: 15, height: 15 })
  const codes = template.prices.flat() as number[]
  expect([0, 1, 2, 3, 4].map(code => codes.filter(c => c === code).length)).toEqual([164, 24, 12, 17, 8])
  expect(template.prices[7][7]).toBe(3)
  const wide = await (await game('create-helper-field', { width: 16, height: 4 })).json()
  expect(wide.prices).toEqual([...template.prices.map((c: number[]) => c.slice(0, 4)), [0, 0, 0, 0]])
  expect((await game('create-helper-field', { height: 65 })).status()).toBe(400)
  for (const invalid of [
    { width: 0 }, { width: '2' }, { height: -1 }, { height: 2.5 }, { width: null },
    { prices: [] }, { prices: [[]] }, { prices: [[1], [1, 2]] }, { prices: [[5]] },
    { prices: [[false]] }, { prices: [[-1]] }, { width: 2, prices: [[0]] },
    { height: 2, prices: [[0]] }, { prices: [Array(65).fill(0)] },
  ]) {
    expect((await game('create', invalid)).status()).toBe(400)
  }
  await button(page, 'Обновить').click()
  await expect(room(page, nick)).toContainText('Игра №' + id)
  await expect(room(page, nick)).toContainText('Поле 15 × 15')
  const tall = await game('create', { height: 18 })
  expect(tall.status()).toBe(200)
  await button(page, 'Обновить').click()
  await expect(room(page, nick)).toContainText('Поле 15 × 18')
  const custom = await game('create', { prices: [[0, 1, 2], [3, 4, 0]] })
  expect(custom.status()).toBe(200)
  await page.goto('/games/' + await custom.text())
  await expect(cell(page, 1, 1)).toHaveAttribute('data-bonus', '4')
  await expect(page.locator('[data-x][data-y]')).toHaveCount(6)
})

test('шаблон переносит только поле и хранится независимо от профиля', async ({ page }) => {
  await register(page)
  const templates = button(page, 'Шаблоны поля')
  const selected = page.getByRole('combobox', { name: 'Сохранённые шаблоны' }).locator('option:checked')
  const apply = button(page, 'Применить')
  const save = button(page, 'Сохранить профиль')
  const square = cell(page, 7, 3)
  await button(page, 'Создать игру').click()
  await page.getByLabel('Ширина').fill('9')
  await page.getByLabel('Высота').fill('6')
  await button(page, 'Буква ×3').click()
  await square.click()
  await templates.click()
  await page.getByLabel('Название шаблона', { exact: true }).fill('  Мини  ')
  await button(page, 'Сохранить шаблон').click()
  await expect(selected).toHaveText('Мини · 9 × 6')
  await button(page, 'Отмена').click()

  await button(page, 'Настройки игры по умолчанию').click()
  await button(page, 'Новый профиль').click()
  await page.getByLabel('Название профиля').fill('Четверо')
  await handSize(page).fill('9')
  await playerCount(page).selectOption('4')
  await jokerScoring(page).selectOption('2')
  await templates.click()
  await apply.click()
  await expect(playerCount(page)).toHaveValue('4')
  await expect(handSize(page)).toHaveValue('9')
  await expect(jokerScoring(page)).toHaveValue('2')
  await expect(page.getByLabel('Ширина')).toHaveValue('9')
  await expect(page.getByLabel('Высота')).toHaveValue('6')
  await expect(square).toHaveAttribute('data-bonus', '2')
  await save.click()
  await expect(profile(page).locator('option:checked')).toContainText('Четверо · 9 × 6')

  await button(page, 'Изменить').click()
  await templates.click()
  await button(page, 'Слово ×3').click()
  await square.click()
  await button(page, 'Переименовать шаблон').click()
  await page.getByLabel('Новое название шаблона').fill('Дуэль')
  await button(page, 'Переименовать').click()
  await expect(selected).toHaveText('Дуэль · 9 × 6')
  await expect(square).toHaveAttribute('data-bonus', '4')
  await apply.click()
  await expect(square).toHaveAttribute('data-bonus', '2')
  await square.click()
  page.once('dialog', dialog => dialog.accept())
  await button(page, 'Обновить шаблон').click()
  await expect(page.getByText('Шаблон обновлён.')).toBeVisible()
  await button(page, 'Отмена').click()
  await expect(square).toHaveAttribute('data-bonus', '2')

  await button(page, 'Изменить').click()
  await templates.click()
  await apply.click()
  await expect(square).toHaveAttribute('data-bonus', '4')
  page.once('dialog', dialog => dialog.dismiss())
  await button(page, 'Удалить шаблон').click()
  await expect(selected).toHaveText('Дуэль · 9 × 6')
  page.once('dialog', dialog => dialog.accept())
  await button(page, 'Удалить шаблон').click()
  await expect(page.getByText('Шаблон удалён.')).toBeVisible()
  await expect(selected).toHaveCount(0)
  await save.click()
  await expect(profile(page).locator('option:checked')).toContainText('Четверо · 9 × 6')
  await expect(square).toHaveAttribute('data-bonus', '4')
  await expect(page.getByRole('dialog')).toContainText('Количество игроков · 4')
})

test('переименование и замена раскладки сохраняют независимые правки в другой вкладке', async ({ page }) => {
  await register(page)
  const game = await gameRequests(page)
  const original = { name: 'Мини', width: 2, height: 1, prices: [[0], [1]] }
  const { saved_template_id: template_id } = await (await game('save-board-template', original)).json()
  await button(page, 'Создать игру').click()
  await button(page, 'Шаблоны поля').click()
  const selected = page.getByRole('combobox', { name: 'Сохранённые шаблоны' }).locator('option:checked')
  await expect(selected).toHaveText('Мини · 2 × 1')
  const resized = { width: 3, height: 1, prices: [[0], [1], [4]] }
  expect((await game('save-board-template', { template_id, ...resized })).ok()).toBe(true)
  await button(page, 'Переименовать шаблон').click()
  await page.getByLabel('Новое название шаблона').fill('Линия')
  await button(page, 'Переименовать').click()
  await expect(selected).toHaveText('Линия · 3 × 1')
  await button(page, 'Применить').click()
  await expect(cell(page, 2, 0)).toHaveAttribute('data-bonus', '4')

  expect((await game('save-board-template', { template_id, name: 'Ряд' })).ok()).toBe(true)
  await button(page, 'Буква ×3').click()
  await cell(page, 2, 0).click()
  page.once('dialog', dialog => dialog.accept())
  await button(page, 'Обновить шаблон').click()
  await expect(selected).toHaveText('Ряд · 3 × 1')
  const { templates } = await (await game('list-board-templates')).json()
  expect(templates).toEqual([{ template_id, name: 'Ряд', width: 3, height: 1, prices: [[0], [1], [2]] }])
})

test('комната сохраняет копию поля после удаления шаблона', async ({ page }) => {
  const { nick } = await register(page)
  const game = await gameRequests(page)
  const saved = await game('save-board-template', { name: 'Малое', width: 2, height: 3, prices: [[0, 1, 2], [3, 4, 0]] })
  expect(saved.ok()).toBe(true)
  const { saved_template_id } = await saved.json()
  await page.setViewportSize(phone)
  await button(page, 'Создать игру').click()
  await playerCount(page).selectOption('3')
  await button(page, 'Шаблоны поля').click()
  await button(page, 'Применить').click()
  await button(page, 'Создать с этим полем').click()
  await expect(room(page, nick)).toContainText('Поле 2 × 3')
  await expect(room(page, nick)).toContainText('Игроков: 1 из 3')
  expect((await game('delete-board-template', { template_id: saved_template_id })).ok()).toBe(true)
  await room(page, nick).getByText('Войти').click()
  await expect(page.locator('[data-x][data-y]')).toHaveCount(6)
  await expect(cell(page, 1, 1)).toHaveAttribute('data-bonus', '4')
})

test('выбор избранного профиля и настройка поля для одной партии', async ({ page }) => {
  const { nick } = await register(page)
  const settings = button(page, 'Настройки игры по умолчанию')
  const selected = profile(page).locator('option:checked')
  const save = button(page, 'Сохранить профиль')
  const create = button(page, 'Создать с этим полем')
  await settings.click()
  await button(page, 'Новый профиль').click()
  await page.getByLabel('Название профиля').fill('Быстрая партия')
  await expect(jokerScoring(page)).toHaveValue('1')
  await jokerScoring(page).selectOption('2')
  await expect(handSize(page)).toHaveValue('7')
  await handSize(page).fill('1')
  await expect(save).toBeDisabled()
  await expect(page.getByRole('alert')).toContainText('от 2 до 65')
  await handSize(page).fill('9')
  await playerCount(page).selectOption('4')
  await page.getByLabel('Ширина').fill('9')
  await page.getByLabel('Высота').fill('6')
  await button(page, 'Буква ×3').click()
  await cell(page, 7, 3).click()
  await save.click()
  await expect(selected).toContainText('Быстрая партия')
  await expect(page.getByRole('dialog')).toContainText('Количество игроков · 4')
  await expect(page.getByRole('dialog')).toContainText('Фишек на руке · 9')
  await expect(page.getByRole('dialog')).toContainText('Очки за джокера · Всегда 0 очков')
  const id = await profile(page).inputValue()
  await button(page, 'Сделать избранным').click()
  await expect(button(page, 'Избранный профиль')).toBeDisabled()
  await capture(page, 'favorite-profile')

  await page.reload()
  await button(page, 'Создать игру').click()
  await expect(profile(page)).toHaveValue(id)
  await expect(playerCount(page)).toHaveValue('4')
  await expect(handSize(page)).toHaveValue('9')
  await expect(jokerScoring(page)).toHaveValue('2')
  await expect(cell(page, 7, 3)).toHaveAttribute('data-bonus', '2')
  await profile(page).selectOption('0')
  await expect(playerCount(page)).toHaveValue('2')
  await expect(jokerScoring(page)).toHaveValue('1')
  await expect(handSize(page)).toHaveValue('7')
  await expect(page.getByLabel('Ширина')).toHaveValue('15')
  await profile(page).selectOption(id)
  await create.click()
  await expect(room(page, nick)).toContainText('Поле 9 × 6')
  await expect(room(page, nick)).toContainText('Игроков: 1 из 4')
  await expect(room(page, nick)).toContainText('Фишек на руке · 9')
  await expect(room(page, nick)).toContainText('Джокер · Всегда 0 очков')

  await page.setViewportSize(phone)
  await button(page, 'Создать игру').click()
  await expect(profile(page)).toHaveValue(id)
  await expect(create).toBeInViewport({ ratio: 1 })
  await capture(page, 'create-from-profile-mobile')
  await playerCount(page).selectOption('3')
  await jokerScoring(page).selectOption('1')
  await handSize(page).fill('2')
  await page.getByLabel('Ширина').fill('8')
  await button(page, 'Обычная клетка').click()
  await cell(page, 7, 3).click()
  await create.click()
  await expect(room(page, nick)).toContainText('Поле 8 × 6')
  await expect(room(page, nick)).toContainText('Игроков: 1 из 3')
  await expect(room(page, nick)).toContainText('Фишек на руке · 2')
  await expect(room(page, nick)).toContainText('Джокер · Как у буквы')

  await settings.click()
  await expect(profile(page)).toHaveValue(id)
  await button(page, 'Изменить').click()
  await expect(playerCount(page)).toHaveValue('4')
  await expect(handSize(page)).toHaveValue('9')
  await expect(jokerScoring(page)).toHaveValue('2')
  await expect(page.getByLabel('Ширина')).toHaveValue('9')
  await expect(cell(page, 7, 3)).toHaveAttribute('data-bonus', '2')
  await page.getByLabel('Название профиля').fill('Мини')
  await page.getByLabel('Высота').fill('5')
  await save.click()
  await expect(selected).toContainText('Мини')
  await expect(profile(page)).toHaveValue(id)
  await expect(page.locator('[data-x][data-y]')).toHaveCount(9 * 5)
  page.once('dialog', dialog => dialog.accept())
  await button(page, 'Удалить').click()
  await expect(profile(page)).toHaveValue('0')
  await button(page, 'Закрыть').click()
  await button(page, 'Создать игру').click()
  await expect(selected).toContainText('Default')
  await expect(profile(page).locator('option')).toHaveCount(1)
  await button(page, 'Отмена').click()
  await room(page, nick).getByText('Войти').click()
  await expect(page.locator('[data-x][data-y]')).toHaveCount(8 * 6)
  await expect(cell(page, 7, 3)).toHaveAttribute('data-bonus', '0')
})

test('шесть игроков ходят по очереди и завершают игру вничью после одного круга пасов', async ({ page: host, browser, baseURL }) => {
  test.slow()
  const { nick } = await register(host)
  await button(host, 'Создать игру').click()
  const count = playerCount(host)
  const create = button(host, 'Создать с этим полем')
  await expect(count).toHaveValue('2')
  await expect(count.locator('option')).toHaveText(['2', '3', '4', '5', '6'])
  await handSize(host).fill('22')
  await count.selectOption('6')
  await expect(handSize(host)).toHaveValue('22')
  await expect(handSize(host)).toHaveAttribute('max', '21')
  await expect(host.getByRole('alert')).toContainText('от 2 до 21')
  await expect(create).toBeDisabled()
  await handSize(host).fill('21')
  await expect(create).toBeInViewport({ ratio: 1 })
  await capture(host, 'six-player-settings')
  await create.click()
  await room(host, nick).getByText('Войти').click()
  const start = button(host, 'Начать игру')
  const players = [host]
  const names = [nick]
  for (let joined = 1; joined < 6; joined++) {
    await expect(host.getByText('Игроков: ' + joined + ' из 6')).toBeVisible()
    await expect(start).toBeDisabled()
    const guest = await browser.newPage({ baseURL, viewport: phone })
    names.push((await register(guest)).nick)
    await expect(room(guest, nick)).toContainText('Игроков: ' + joined + ' из 6')
    await room(guest, nick).getByText('Войти').click()
    await expectLobby(host, guest)
    players.push(guest)
  }
  await expect(host.getByText('Игроков: 6 из 6')).toBeVisible()
  await expect(start).toBeEnabled()
  await capture(players[5], 'six-player-lobby-mobile')
  await start.click()
  for (const page of players) {
    await expect(hand(page)).toHaveCount(21)
    await expect(page.locator('[aria-current] span')).toHaveText(names)
    await expect(page.getByText('Осталось фишек').locator('strong')).toHaveText('5')
  }
  for (const [index, page] of players.entries()) {
    await expect(host.locator('[aria-current=true] span')).toHaveText(names[index])
    await expect(button(page, 'Пас')).toBeEnabled()
    await expect(passed(page)).toHaveCount(index)
    if (index === 5) await capture(page, 'six-player-turn-mobile')
    await button(page, 'Пас').click()
  }
  for (const page of players) {
    await expectEnding(page, 'Ничья', allPassed, 6)
  }
  await capture(players[5], 'six-player-draw-mobile')
  await openResultHistory(host)
  await expect(host.getByRole('listitem')).toContainText('Ничья')
  await expect(host.getByRole('listitem')).toContainText('Все спасовали')
  await expect(host.getByRole('listitem')).toContainText('1 место из 6')
  await expect(host.locator('[data-result=draw] dd')).toHaveText('1')
  await Promise.all(players.slice(1).map(guest => guest.close()))
})

test('обмен на телефоне и победа по очкам после последней фишки из мешка', async ({ page: host, browser, baseURL }) => {
  const guest = await browser.newPage({ baseURL, viewport: phone, hasTouch: true })
  const { nick } = await register(host)
  const { nick: guestNick } = await register(guest, randomUUID().replaceAll('-', ''))
  await button(host, 'Создать игру').click()
  const create = button(host, 'Создать с этим полем')
  for (const invalid of ['', '2.5', '66']) {
    await handSize(host).fill(invalid)
    await expect(handSize(host)).toHaveAttribute('aria-invalid', 'true')
    await expect(create).toBeDisabled()
  }
  await handSize(host).fill('65')
  await create.click()
  await expect(room(host, nick)).toContainText('Фишек на руке · 65')
  await button(guest, 'Обновить').click()
  for (const page of [host, guest]) {
    await expect(room(page, nick)).toContainText('Фишек на руке · 65')
    await room(page, nick).getByText('Войти').click()
    await expect(page.getByRole('region', { name: 'Поле' }).getByText('Фишек на руке · 65')).toBeVisible()
  }
  await expectLobby(host, guest)
  await button(host, 'Начать игру').click()
  for (const page of [host, guest]) {
    await expect(hand(page)).toHaveCount(65)
    await expect(page.getByText('Осталось фишек').locator('strong')).toHaveText('1')
    const group = page.getByRole('group', { name: 'Ваши фишки' })
    expect(await group.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  await button(host, 'Пас').click()
  await expect(passed(guest)).toBeVisible()
  await button(guest, 'Поменять фишки').tap()
  await hand(guest).first().tap()
  await hand(guest).last().tap()
  await expect(hand(guest).last()).toHaveAttribute('aria-pressed', 'true')
  await capture(guest, 'hand-65-mobile')
  await button(guest, 'Подтвердить обмен (2)').tap()
  await expect(button(host, 'Пас')).toBeEnabled()
  await expect(passed(host)).toHaveCount(0)
  await expect(guest.getByRole('log')).toContainText('Обмен фишек')
  const after = await rack(guest)
  await guest.reload()
  await expect(hand(guest)).toHaveCount(65)
  expect(await rack(guest)).toEqual(after)
  await expect(guest.getByText('Осталось фишек').locator('strong')).toHaveText('1')

  const { valid } = await openingTiles(host, guest)
  const points = await placeOpening(host, valid)
  await button(host, 'Отправить слово').click()
  for (const page of [host, guest]) {
    const rows = await expectEnding(page, page === host ? 'Вы победили!' : 'Поражение', 'В мешке закончились фишки.')
    await expect(rows.first()).toContainText(nick)
    await expect(rows.locator('strong')).toHaveText([points, '0'])
  }
  await capture(guest, 'empty-bag-mobile')
  await openResultHistory(host)
  const result = host.getByRole('listitem')
  await expect(result).toHaveCount(1)
  await expect(result).toContainText(guestNick)
  await expect(result).toContainText(points + ' : 0')
  await expect(result).toContainText('Победа')
  await expect(result).toContainText('Мешок пуст')
  await expect(host.getByText('100%')).toBeVisible()
  await capture(host, 'profile-winner')
  await host.setViewportSize(phone)
  await host.reload()
  await expect(result).toContainText(guestNick)
  await capture(host, 'profile-winner-mobile')
  await guest.close()
})

test('новый профиль копирует выбранное поле и сохраняет правки после ошибки имени', async ({ page }) => {
  await register(page)
  const game = await gameRequests(page)
  const saved = await (await game('save-profile', { name: 'Мини', prices: [[0], [3]] })).json()
  await button(page, 'Настройки игры по умолчанию').click()
  await expect(profile(page)).toHaveValue('0')
  await expect(button(page, 'Изменить')).toHaveCount(0)
  await expect(button(page, 'Удалить')).toHaveCount(0)
  await profile(page).selectOption(String(saved.saved_profile_id))
  await button(page, 'Новый профиль').click()
  const name = page.getByLabel('Название профиля')
  const save = button(page, 'Сохранить профиль')
  await expect(name).toHaveValue('')
  await expect(save).toBeDisabled()
  await expect(cell(page, 1, 0)).toHaveAttribute('data-bonus', '3')
  await button(page, 'Буква ×3').click()
  await cell(page, 0, 0).click()
  for (const invalid of ['   ', ' DeFaUlT ', 'а'.repeat(41)]) {
    await name.fill(invalid)
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await expect(save).toBeDisabled()
  }
  await name.fill(' Мини ')
  await save.click()
  await expect(page.getByRole('alert')).toContainText('уже есть профиль')
  await expect(cell(page, 0, 0)).toHaveAttribute('data-bonus', '2')
  const limit = 'а'.repeat(39) + '🎲'
  await name.fill(' ' + limit + ' ')
  await save.click()
  await expect(profile(page).locator('option:checked')).toContainText(limit)
  await expect(profile(page).locator('option')).toHaveCount(3)
  await expect(cell(page, 0, 0)).toHaveAttribute('data-bonus', '2')
  await profile(page).selectOption(String(saved.saved_profile_id))
  await expect(cell(page, 0, 0)).toHaveAttribute('data-bonus', '0')
})

test('переименование и создание по ID учитывают изменения поля из другой вкладки', async ({ page }) => {
  const { nick } = await register(page)
  const game = await gameRequests(page)
  const { saved_profile_id: id } = await (await game('save-profile', { name: 'Мини', prices: [[0]] })).json()
  await button(page, 'Настройки игры по умолчанию').click()
  await profile(page).selectOption(String(id))
  await button(page, 'Изменить').click()
  await page.getByLabel('Название профиля').fill('Дуэль')
  // A rename must omit the stale field from the open editor.
  expect((await game('save-profile', { profile_id: id, name: 'Мини', prices: [[1], [4]] })).ok()).toBe(true)
  await button(page, 'Сохранить профиль').click()
  await expect(profile(page).locator('option:checked')).toContainText('Дуэль · 2 × 1')
  await expect(cell(page, 1, 0)).toHaveAttribute('data-bonus', '4')
  await button(page, 'Закрыть').click()
  await button(page, 'Создать игру').click()
  await profile(page).selectOption(String(id))
  await cell(page, 1, 0).click()
  await profile(page).selectOption('0')
  await profile(page).selectOption(String(id))
  await expect(cell(page, 1, 0)).toHaveAttribute('data-bonus', '4')
  expect((await game('save-profile', { profile_id: id, name: 'Дуэль', prices: [[1, 4, 2]] })).ok()).toBe(true)
  await button(page, 'Создать с этим полем').click()
  await expect(room(page, nick)).toContainText('Поле 1 × 3')
})

test('ошибки загрузки профилей и шаблона можно исправить без потери черновика', async ({ page }) => {
  await register(page)
  const fail = (action: string) => page.route('/game', route =>
    route.request().postDataJSON().action === action ? route.fulfill({ status: 503 }) : route.continue())
  const retry = button(page, 'Повторить')
  const create = button(page, 'Создать с этим полем')
  await fail('list-profiles')
  await button(page, 'Создать игру').click()
  await expect(page.getByRole('alert')).toContainText('Ошибка сервера')
  await expect(create).toHaveCount(0)
  await page.unroute('/game')
  await retry.click()
  await button(page, 'Обычная клетка').click()
  await cell(page, 0, 0).click()
  await fail('create-helper-field')
  await page.getByLabel('Высота').fill('16')
  await expect(page.getByRole('alert')).toContainText('Ошибка сервера')
  await expect(create).toBeDisabled()
  await page.unroute('/game')
  await retry.click()
  await expect(create).toBeEnabled()
  await expect(cell(page, 0, 0)).toHaveAttribute('data-bonus', '0')
  await expect(cell(page, 14, 15)).toHaveAttribute('data-bonus', '0')
})

test('профили и избранное принадлежат игроку, ошибки сохраняют текущую комнату', async ({ page, browser, baseURL }) => {
  await register(page)
  const game = await gameRequests(page)
  const field = { width: 3, height: 2, prices: [[1, 0], [3, 4], [2, 0]], hand_size: 8, joker_scoring: 2, player_count: 2 }
  const saved = await (await game('save-profile', { ...field, name: '  Мини  ' })).json()
  const id = saved.saved_profile_id
  expect(id).toBeGreaterThan(0)
  expect(saved.profiles).toContainEqual({ ...field, profile_id: id, name: 'Мини' })
  const own = await (await game('favorite-profile', { profile_id: id })).json()
  expect(own.favorite_profile_id).toBe(id)
  const created = await game('create', { profile_id: id })
  expect(created.status()).toBe(200)
  const roomId = await created.text()

  const other = await browser.newPage({ baseURL })
  await register(other)
  const second = await gameRequests(other)
  const theirs = await (await second('save-profile', { ...field, name: 'Мини', prices: [[0, 0], [1, 1], [2, 2]] })).json()
  expect(theirs.profiles).toHaveLength(2)
  const foreign = { profile_id: theirs.saved_profile_id }
  expect(foreign.profile_id).toBeGreaterThan(0)
  for (const action of ['delete-profile', 'favorite-profile', 'create']) {
    expect((await game(action, foreign)).status()).toBe(400)
  }
  for (const invalid of [
    foreign, { profile_id: 0 }, { name: 'Default' }, { name: ' Мини ' }, { name: ' ' },
    { name: 'а'.repeat(41) }, { profile_id: id, prices: [[0, 0], [0, 0], [0, 9]] },
  ]) {
    expect((await game('save-profile', { ...field, name: 'Другой', ...invalid })).status()).toBe(400)
  }
  expect((await game('delete-profile', { profile_id: 0 })).status()).toBe(400)
  expect((await game('create', { profile_id: id, ...field })).status()).toBe(400)
  expect(await (await game('list-profiles')).json()).toEqual(own)
  expect((await (await second('list-profiles')).json()).profiles).toEqual(theirs.profiles)
  await other.close()

  const renamed = await (await game('save-profile', { profile_id: id, name: 'На двоих' })).json()
  expect(renamed.favorite_profile_id).toBe(id)
  expect(renamed.profiles).toContainEqual({ ...field, profile_id: id, name: 'На двоих' })
  const reset = await (await game('favorite-profile', { profile_id: 0 })).json()
  expect(reset.favorite_profile_id).toBe(0)
  expect((await game('delete-profile', { profile_id: id })).status()).toBe(200)
  await page.goto('/games/' + roomId)
  await expect(cell(page, 1, 1)).toHaveAttribute('data-bonus', '4')
  await expect(page.locator('[data-x][data-y]')).toHaveCount(6)
})

test('лимит в десять профилей действует и при одновременной записи', async ({ page }) => {
  await register(page)
  const game = await gameRequests(page)
  const save = (name: string) => game('save-profile', { name, width: 1, height: 1, prices: [[0]] })
  for (let i = 1; i <= 9; i++) expect((await save('Поле ' + i)).status()).toBe(200)
  const attempts = await Promise.all([save('Поле 10'), save('Поле 11')])
  expect(attempts.map(response => response.status()).sort()).toEqual([200, 400])
  const { profiles } = await (await game('list-profiles')).json()
  expect(profiles).toHaveLength(11)
  expect(profiles).toContainEqual(expect.objectContaining({ profile_id: 0, name: 'Default' }))
  const first = profiles[1].profile_id
  const last = profiles[10].profile_id
  expect((await game('save-profile', { profile_id: first, name: 'Обновлённое поле' })).status()).toBe(200)
  expect((await game('save-profile', { profile_id: last, name: 'Обновлённое поле' })).status()).toBe(400)
  expect((await game('favorite-profile', { profile_id: first })).status()).toBe(200)
  const changed = await (await game('favorite-profile', { profile_id: last })).json()
  expect(changed.favorite_profile_id).toBe(last)
  expect((await game('delete-profile', { profile_id: first })).status()).toBe(200)
  expect((await save('Свободное место')).status()).toBe(200)

  await button(page, 'Настройки игры по умолчанию').click()
  await expect(profile(page)).toHaveValue(String(last))
  await expect(button(page, 'Новый профиль')).toBeDisabled()
  await expect(button(page, 'Изменить')).toBeEnabled()
  page.once('dialog', dialog => dialog.dismiss())
  await button(page, 'Удалить').click()
  await expect(profile(page)).toHaveValue(String(last))
  page.once('dialog', dialog => dialog.accept())
  await button(page, 'Удалить').click()
  await expect(profile(page)).toHaveValue('0')
  await expect(profile(page).locator('option')).toHaveCount(10)
  await expect(button(page, 'Новый профиль')).toBeEnabled()
})

test('настройка прямоугольного поля и бонусы у обоих игроков', async ({ page: host, browser, baseURL }) => {
  const guest = await browser.newPage({ baseURL, viewport: phone })
  const { nick } = await register(host)
  await register(guest)
  await button(host, 'Создать игру').click()
  const create = button(host, 'Создать с этим полем')
  await expect(create).toBeEnabled()
  await expect(cell(host, 0, 0)).toHaveAttribute('data-bonus', '4')
  await handSize(host).fill('10')
  await capture(host, 'field-editor')
  await button(host, 'Обычная клетка').click()
  await cell(host, 0, 0).click()
  await expect(cell(host, 0, 0)).toHaveAttribute('data-bonus', '0')
  await button(host, 'Сбросить бонусы').click()
  await expect(cell(host, 0, 0)).toHaveAttribute('data-bonus', '4')
  await expect(handSize(host)).toHaveValue('10')
  await host.getByLabel('Ширина').fill('0')
  await expect(create).toBeDisabled()
  await host.getByLabel('Ширина').fill('18')
  await expect(create).toBeEnabled()
  await button(host, 'Слово ×3').click()
  await cell(host, 16, 4).click()
  await host.getByLabel('Высота').fill('6')
  await expect(host.locator('[data-x][data-y]')).toHaveCount(18 * 6)
  await expect(cell(host, 16, 4)).toHaveAttribute('data-bonus', '4')
  // Four disjoint pairs, each covering one of the four opening cells.
  await button(host, 'Обычная клетка').click()
  for (const x of [7, 8]) await cell(host, x, 2).click()
  for (const x of [9, 10]) await cell(host, x, 4).click()
  await button(host, 'Слово ×2').click()
  await cell(host, 9, 3).click()
  await button(host, 'Слово ×3').click()
  await cell(host, 10, 3).click()
  await button(host, 'Буква ×2').click()
  for (const x of [9, 10]) await cell(host, x, 2).click()
  await button(host, 'Буква ×3').click()
  for (const x of [7, 8]) await cell(host, x, 3).click()
  await create.click()
  await expect(room(host, nick)).toContainText('Поле 18 × 6')
  await button(guest, 'Обновить').click()
  for (const page of [host, guest]) {
    await room(page, nick).getByText('Войти').click()
    await expect(cell(page, 16, 4)).toHaveAttribute('data-bonus', '4')
  }
  await expectLobby(host, guest)
  await button(host, 'Начать игру').click()
  for (const page of [host, guest]) {
    await expect(hand(page)).toHaveCount(10)
    await expect(page.locator('[data-x][data-y]')).toHaveCount(18 * 6)
    await expect(page.locator('[data-opening=true]')).toHaveCount(4)
    await expect(cell(page, 9, 3)).toHaveText('С2')
    await expect(cell(page, 10, 3)).toHaveText('С3')
  }
  await capture(guest, 'custom-board-mobile')

  // Compare the same two tiles on plain cells and on different bonuses.
  const { top, bottom } = await crossingTiles(host, guest)
  async function placePair(player: Page, x: number, y: number) {
    const [first, second] = player === host ? top : bottom
    await hand(player).nth(first.index).click()
    await cell(player, x, y).click()
    await hand(player).nth(second.index).click()
    await cell(player, x + 1, y).click()
    await expect(cell(player, x, y)).toHaveAttribute('data-points', String(first.points))
    await expect(cell(player, x + 1, y)).toHaveAttribute('data-points', String(second.points))
  }
  async function scorePair(player: Page, x: number, y: number) {
    await placePair(player, x, y)
    await expect(score(player)).toHaveText(/^[1-9]\d*$/)
    return Number(await score(player).innerText())
  }
  await placePair(host, 15, 4)
  await expect(host.getByRole('alert')).toContainText('центр поля')
  await expect(button(host, 'Отправить слово')).toBeDisabled()
  await button(host, 'Сбросить ход').click()
  const plain = await scorePair(host, 7, 2)
  expect(plain).toBe(top[0].points + top[1].points)
  await button(host, 'Сбросить ход').click()
  expect(await scorePair(host, 9, 2)).toBe(plain * 2)
  await button(host, 'Сбросить ход').click()
  expect(await scorePair(host, 7, 3)).toBe(plain * 3)
  await button(host, 'Сбросить ход').click()
  expect(await scorePair(host, 9, 3)).toBe(plain * 6)
  await button(host, 'Отправить слово').click()
  for (const page of [host, guest]) {
    await expect(cell(page, 10, 3)).toHaveAttribute('data-state', 'placed')
    await expect(page.locator('[data-opening=true]')).toHaveCount(0)
    await expect(hand(page)).toHaveCount(10)
    await expect(page.getByText('Осталось фишек').locator('strong')).toHaveText('109')
    await expect(cell(page, 10, 3)).toHaveAttribute('data-points', String(top[1].points))
    await expect(page.locator('[aria-current=false] strong')).toHaveText(String(plain * 6))
  }
  // The new row and both crossings count. The previous word bonuses have expired.
  const guestPlain = bottom[0].points + bottom[1].points
  expect(await scorePair(guest, 9, 4)).toBe(guestPlain * 2 + plain)
  await guest.close()
})

test('прямая ссылка создателя открывает комнату, сужение окна не обрезает поле', async ({ page }) => {
  const { nick } = await register(page)
  await createDefault(page)
  const title = await room(page, nick).getByRole('heading').innerText()
  const id = title.split('№')[1]
  await page.goto('/game_room.html?game_id=' + id)
  await expect(page).toHaveURL(new RegExp('/games/' + id + '$'))
  await expect(button(page, 'Начать игру')).toBeVisible()

  for (const width of [320, 375, 430, 768, 960, 961, 1024, 1920]) {
    await page.setViewportSize({ width, height: 768 })
    const board = await page.getByRole('group', { name: 'Игровое поле' }).boundingBox()
    expect(board).not.toBeNull()
    expect(board!.x).toBeGreaterThanOrEqual(0)
    expect(board!.x + board!.width).toBeLessThanOrEqual(width)
    expect(Math.abs(board!.width - board!.height)).toBeLessThan(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
  await page.getByRole('link', { name: 'К играм' }).click()
  await expect(page).toHaveURL(/\/games$/)
})

async function joinTogether(host: Page, guest: Page, tiles?: number) {
  const { nick } = await register(host)
  await register(guest)
  await createDefault(host, tiles)
  await room(host, nick).getByText('Войти').click()
  await button(guest, 'Обновить').click()
  await room(guest, nick).getByText('Войти').click()
  await expectLobby(host, guest)
  return { nick, game_id: Number(host.url().split('/').at(-1)) }
}

test('сдавшийся игрок наблюдает за партией, последний участник побеждает даже с меньшим счётом', async ({ page: host, browser, baseURL }) => {
  const spectator = await browser.newPage({ baseURL, viewport: phone })
  const winner = await browser.newPage({ baseURL })
  const { nick } = await register(host)
  await button(host, 'Создать игру').click()
  await playerCount(host).selectOption('3')
  await button(host, 'Создать с этим полем').click()
  await room(host, nick).getByText('Войти').click()
  await register(spectator)
  await room(spectator, nick).getByText('Войти').click()
  await expect(host.getByText('Игроков: 2 из 3')).toBeVisible()
  const { nick: winnerNick } = await register(winner)
  await room(winner, nick).getByText('Войти').click()
  await button(host, 'Начать игру').click()
  await expect(hand(host)).toHaveCount(7)
  const letter = (await rack(host)).find(tile => tile.letter !== '*')!
  await hand(host).nth(letter.index).click()
  await cell(host, 7, 7).click()
  await expect(host.getByRole('alert')).toContainText('Добавьте букву')

  await expect(button(spectator, 'Пас')).toBeDisabled()
  spectator.once('dialog', dialog => dialog.dismiss())
  await button(spectator, 'Сдаться').click()
  await expect(button(spectator, 'Сдаться')).toBeEnabled()
  spectator.once('dialog', dialog => dialog.accept())
  await button(spectator, 'Сдаться').click()
  const watching = spectator.getByText('Вы сдались. Можно наблюдать за игрой.')
  await expect(watching).toBeVisible()
  await spectator.reload()
  await expect(watching).toBeVisible()
  await expect(button(spectator, 'Сдаться')).toHaveCount(0)
  await expect(button(spectator, 'Пас')).toHaveCount(0)
  await expect(hand(spectator)).toHaveCount(0)
  await expect(cell(spectator, 7, 7)).toHaveAttribute('data-state', 'empty')
  await expect(host.getByText('Сдался', { exact: true })).toBeVisible()
  await expect(cell(host, 7, 7)).toHaveText(letter.letter)
  await button(host, 'Сбросить ход').click()
  const { valid } = await openingTiles(host, winner)
  const points = await placeOpening(host, valid)
  await button(host, 'Отправить слово').click()
  await expect(cell(spectator, 7, 7)).toHaveAttribute('data-state', 'placed')
  await capture(spectator, 'surrender-mobile')
  await button(winner, 'Пас').click()
  await expect(button(host, 'Пас')).toBeEnabled()
  host.once('dialog', dialog => dialog.accept())
  await button(host, 'Сдаться').click()
  for (const page of [winner, host, spectator]) {
    const rows = await expectEnding(page, page === winner ? 'Вы победили!' : 'Поражение',
      'В игре остался один участник.', 3)
    await expect(rows.first()).toContainText(winnerNick)
    await expect(rows.first().locator('strong')).toHaveText('0')
    await expect(rows.filter({ hasText: nick }).locator('strong')).toHaveText(points)
    await expect(rows.filter({ hasText: 'Сдался' })).toHaveCount(2)
    await openResultHistory(page)
    await expect(page.getByRole('listitem')).toContainText(page === winner ? 'Победа' : 'Поражение')
    await expect(page.getByRole('listitem')).toContainText(page === winner ? '1 место из 3' : 'Вы сдались.')
  }
  await Promise.all([spectator.close(), winner.close()])
})

test('перетаскивание фишек между рукой и полем сохраняет черновик до отправки', async ({ page: host, browser, baseURL }) => {
  const guest = await browser.newPage({ baseURL })
  const placements: number[][][] = []
  host.on('websocket', socket => {
    if (socket.url().endsWith('/ws')) socket.on('framesent', ({ payload }) => {
      const command = JSON.parse(String(payload))
      if (command.action === 'place') placements.push(command.coordinates)
    })
  })
  await joinTogether(host, guest)
  await button(host, 'Начать игру').click()
  await expect(hand(host)).toHaveCount(7)
  const { valid: [a, b] } = await openingTiles(host, guest)
  const first = hand(host).nth(a.index)
  const second = hand(host).nth(b.index)
  const center = cell(host, 7, 7)
  const right = cell(host, 8, 7)
  const below = cell(host, 7, 8)

  await second.click()
  await first.dragTo(center)
  await expect(center).toHaveText(a.letter)
  await expect(first).toBeDisabled()
  await expect(second).toHaveAttribute('aria-pressed', 'false')
  await second.dragTo(center)
  await center.dragTo(host.getByRole('heading', { level: 1 }))
  await expect(center).toHaveAttribute('data-state', 'pending')
  await expect(second).toBeEnabled()

  await center.hover()
  await host.mouse.down()
  await right.hover()
  await expect(right).toHaveAttribute('data-drop-target', '')
  await capture(host, 'drag-preview')
  await host.keyboard.press('Escape')
  await host.mouse.up()
  await expect(host.locator('[data-dragging], [data-drop-target]')).toHaveCount(0)
  await expect(center).toHaveText(a.letter)
  expect(placements).toEqual([[[7, 7]]])

  await center.dragTo(below)
  await expect(center).toHaveAttribute('data-state', 'empty')
  await expect(below).toHaveText(a.letter)
  await below.dragTo(first, { force: true })
  await expect(first).toBeEnabled()
  await expect(score(host)).toHaveText('—')
  await first.click()
  await center.click()
  await second.dragTo(cell(host, 8, 8))
  await expect(host.getByRole('alert')).toContainText('в один ряд')
  await cell(host, 8, 8).dragTo(center)
  await cell(host, 8, 8).dragTo(right)
  await expect(button(host, 'Отправить слово')).toBeEnabled()
  await expect(score(host)).toHaveText(String(2 * (a.points + b.points)))
  await expect(cell(guest, 7, 7)).toHaveAttribute('data-state', 'empty')
  expect(placements).toEqual([[[7, 7]], [[7, 8]], [], [[7, 7]], [[7, 7], [8, 8]], [[7, 7], [8, 7]]])
  await button(host, 'Отправить слово').click()
  await expect(button(guest, 'Пас')).toBeEnabled()
  await cell(guest, 7, 7).dragTo(cell(guest, 7, 8), { force: true })
  await hand(guest).first().dragTo(cell(guest, 7, 7), { force: true })
  await expect(cell(guest, 7, 7)).toHaveAttribute('data-state', 'placed')
  await expect(guest.locator('[data-state=pending]')).toHaveCount(0)
  await expect(guest.getByRole('dialog')).toHaveCount(0)
  await guest.close()
})

test('перетаскивание пальцем, отмена и обычные касания', async ({ page: guest, browser, browserName, baseURL }) => {
  test.skip(browserName !== 'chromium', 'Нативные жесты через CDP доступны в Chromium')
  const host = await browser.newPage({ baseURL, viewport: phone, hasTouch: true, isMobile: true })
  await joinTogether(host, guest, 65)
  await button(host, 'Начать игру').tap()
  await expect(hand(host)).toHaveCount(65)
  const group = host.getByRole('group', { name: 'Ваши фишки' })
  const tile = (await rack(host)).slice(14, 21).find(tile => tile.letter !== '*')!
  const source = hand(host).nth(tile.index)
  const center = cell(host, 7, 7)
  const right = cell(host, 8, 7)
  const session = await host.context().newCDPSession(host)
  async function point(locator: Locator) {
    const box = (await locator.boundingBox())!
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  async function drag(from: Locator, to: Locator, cancel = false) {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [await point(from)] })
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [await point(to)] })
    await session.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] })
  }
  await drag(hand(host).nth(17), hand(host).nth(10))
  expect(await group.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  await expect(group.locator('[aria-pressed=true]')).toHaveCount(0)
  await drag(source, center)
  await expect(center).toHaveText(tile.letter)
  await drag(center, right, true)
  await expect(center).toHaveText(tile.letter)
  await drag(center, right)
  await expect(right).toHaveText(tile.letter)
  await drag(right, group)
  await expect(host.locator('[data-state=pending]')).toHaveCount(0)
  await source.tap()
  await center.tap()
  await expect(center).toHaveText(tile.letter)
  await center.tap()
  await expect(source).toBeEnabled()
  await host.close()
})

for (const mode of [1, 2] as const) {
  const label = mode === 1 ? 'Как у буквы' : 'Всегда 0 очков'
  test('джокер сохраняет букву и очки после перезагрузки и отправки · ' + label, async ({ page, browser, baseURL }) => {
    const guest = await browser.newPage({ baseURL })
    await playJoker(page, guest, mode)
    await guest.close()
  })
}

async function playJoker(host: Page, guest: Page, mode: 1 | 2) {
  const { nick } = await register(host)
  await register(guest)
  // Leave three tiles so the board stays visible after the two-letter word.
  await button(host, 'Настройки игры по умолчанию').click()
  await button(host, 'Новый профиль').click()
  await host.getByLabel('Название профиля').fill('Джокеры')
  await handSize(host).fill('64')
  await expect(jokerScoring(host)).toHaveValue('1')
  if (mode === 2) await jokerScoring(host).selectOption('2')
  await button(host, 'Сохранить профиль').click()
  await expect(profile(host).locator('option:checked')).toContainText('Джокеры')
  const id = await profile(host).inputValue()
  await button(host, 'Закрыть').click()
  await button(host, 'Создать игру').click()
  await profile(host).selectOption(id)
  await expect(jokerScoring(host)).toHaveValue(String(mode))
  await button(host, 'Создать с этим полем').click()
  await room(host, nick).getByText('Войти').click()
  await button(guest, 'Обновить').click()
  await room(guest, nick).getByText('Войти').click()
  await expectLobby(host, guest)
  await button(host, 'Начать игру').click()
  for (const page of [host, guest]) await expect(hand(page)).toHaveCount(64)

  // If all three jokers stayed in the bag, exchange one tile until we draw one.
  const hasJoker = async (page: Page) => (await rack(page)).some(tile => tile.letter === '*')
  if (!await hasJoker(guest)) {
    for (let i = 0; i < 10 && !await hasJoker(host); i++) {
      await exchangeTiles(host, guest, 1)
      await button(guest, 'Пас').click()
      await expect(button(host, 'Пас')).toBeEnabled()
    }
    expect(await hasJoker(host)).toBe(true)
  }
  const hostHasJoker = await hasJoker(host)
  const [player, other] = hostHasJoker ? [host, guest] : [guest, host]
  if (!hostHasJoker) await button(host, 'Пас').click()
  await player.setViewportSize(phone)
  const tiles = await rack(player)
  const [assigned, real] = pairs(tiles).find(([a, b]) => a.letter !== b.letter)!
  const value = mode === 1 ? assigned.points : 0
  const total = String(2 * (value + real.points))
  const joker = button(player, mode === 1 ? 'Джокер, очки за выбранную букву' : 'Джокер, 0 очков').first()
  const center = cell(player, 7, 7)
  const picker = player.getByRole('dialog', { name: 'Выберите букву для джокера' })
  await expect(joker).toBeEnabled()
  await joker.dragTo(center)
  await expect(picker).toBeVisible()
  await button(player, 'Ё').click()
  const jokerPoints = mode === 1 ? '1' : '0'
  await expect(center).toHaveAttribute('data-points', jokerPoints)
  await center.dragTo(cell(player, 8, 7))
  await expect(cell(player, 8, 7)).toHaveText('Ё')
  await expect(cell(player, 8, 7)).toHaveAttribute('data-joker', 'true')
  expect(await cell(player, 8, 7).getAttribute('data-points')).toBe(jokerPoints)
  await cell(player, 8, 7).dragTo(player.getByRole('group', { name: 'Ваши фишки' }))
  await expect(joker).toBeEnabled()
  await joker.click()
  await center.click()
  await expect(picker).toBeVisible()
  await expect(button(player, 'Ё')).toBeVisible()
  await expect(button(player, assigned.letter)).toHaveAttribute('data-points', String(value))
  await capture(player, 'joker-picker')
  await player.keyboard.press('Escape')
  await expect(picker).toBeHidden()
  await expect(center).toHaveAttribute('data-state', 'empty')
  await center.click()
  await button(player, assigned.letter).click()
  await expect(center).toHaveText(assigned.letter)
  await expect(center).toHaveAttribute('data-points', String(value))
  await expect(joker).toBeDisabled()
  await expect(hand(player).nth(assigned.index)).toBeEnabled()
  await hand(player).nth(real.index).click()
  await cell(player, 8, 7).click()
  await expect(score(player)).toHaveText(total)
  await player.reload()
  await expect(score(player)).toHaveText(total)
  await expect(joker).toBeDisabled()
  await expect(hand(player).nth(assigned.index)).toBeEnabled()
  await expect(center).toHaveAttribute('data-joker', 'true')
  await expect(center).toHaveText(assigned.letter)
  await expect(cell(other, 7, 7)).toHaveAttribute('data-state', 'empty')
  await button(player, 'Отправить слово').click()
  for (const page of [player, other]) {
    await expect(cell(page, 7, 7)).toHaveAttribute('data-state', 'placed')
    await expect(cell(page, 7, 7)).toHaveText(assigned.letter)
    await expect(cell(page, 7, 7)).toHaveAttribute('data-joker', 'true')
    await expect(cell(page, 7, 7)).toHaveAttribute('data-points', String(value))
    await expect(page.locator('[aria-current=false] strong')).toHaveText(total)
  }
}

test('обновление страницы в лобби и во время хода сохраняет партию', async ({ page: host, browser, baseURL }) => {
  const guest = await browser.newPage({ baseURL })
  const { game_id } = await joinTogether(host, guest)
  const guestRequest = await gameRequests(guest)
  const denied = await guestRequest('start', { game_id })
  expect(denied.status()).toBe(400)
  expect(await denied.text()).toBe('User is not host')
  await Promise.all([host.reload(), guest.reload()])
  await expectLobby(host, guest)
  await expect(host.getByRole('status')).toHaveText('Онлайн')
  await button(host, 'Начать игру').click()
  for (const player of [host, guest]) await expect(hand(player)).toHaveCount(7)

  await exchangeTiles(host, guest, 1)
  await button(guest, 'Пас').click()
  await expect(button(host, 'Пас')).toBeEnabled()
  const { valid } = await openingTiles(host, guest)
  await expect(passed(host)).toHaveCount(1)
  const hostHand = await rack(host)
  const guestHand = await rack(guest)
  const points = await placeOpening(host, valid)
  await expect(button(host, 'Отправить слово')).toBeEnabled()
  await host.reload()
  await expect(hand(host)).toHaveCount(7)
  expect(await rack(host)).toEqual(hostHand)
  await expect(host.locator('[data-state=pending]')).toHaveCount(2)
  await expect(passed(host)).toHaveCount(1)
  await expect(score(host)).toHaveText(points)
  await expect(cell(guest, 7, 7)).toHaveAttribute('data-state', 'empty')
  await button(host, 'Отправить слово').click()
  await expect(button(guest, 'Пас')).toBeEnabled()
  await guest.reload()
  await expect(button(guest, 'Пас')).toBeEnabled()
  expect(await rack(guest)).toEqual(guestHand)
  for (const player of [host, guest]) {
    await expect(passed(player)).toHaveCount(0)
    await expect(cell(player, 7, 7)).toHaveText(valid[0].letter)
    await expect(cell(player, 8, 7)).toHaveText(valid[1].letter)
    await expect(player.locator('[aria-current=false] strong')).toHaveText(points)
    await expect(player.getByText('Осталось фишек')).toContainText('115')
  }
  await button(guest, 'Пас').click()
  await expect(button(host, 'Пас')).toBeEnabled()
  await button(host, 'Пас').click()
  for (const page of [host, guest]) {
    const rows = await expectEnding(page, page === host ? 'Вы победили!' : 'Поражение', allPassed)
    await expect(rows.locator('strong')).toHaveText([points, '0'])
  }
  await openResultHistory(guest)
  await expect(guest.getByRole('listitem')).toContainText('Поражение')
  await expect(guest.locator('[data-result=loss] dd')).toHaveText('1')
  await guest.close()
})

test('обрыв связи после паса восстанавливает игру без повторной отправки хода', async ({ page: host, browser, baseURL }) => {
  const guest = await browser.newPage({ baseURL })
  let connections = 0
  let passes = 0
  await host.routeWebSocket('/ws', ws => {
    const server = ws.connectToServer()
    const first = ++connections === 1
    ws.onMessage(message => {
      if (JSON.parse(String(message)).action === 'pass') passes++
      server.send(message)
    })
    // Drop the reply only after the server has advanced the turn.
    if (first) server.onMessage(async message => {
      if (JSON.parse(String(message)).public?.current_player === 1) {
        await ws.close({ code: 4000 })
        await server.close()
      } else {
        ws.send(message)
      }
    })
  })
  await joinTogether(host, guest)
  await button(host, 'Начать игру').click()
  await expect(button(host, 'Пас')).toBeEnabled()
  const before = await rack(host)
  await button(host, 'Пас').click()
  await expect(button(guest, 'Пас')).toBeEnabled()
  await expect(host.getByRole('log')).toContainText('Соединение восстановлено')
  await expect(host.getByRole('status')).toHaveText('Онлайн')
  await expect(button(host, 'Пас')).toBeDisabled()
  expect(await rack(host)).toEqual(before)
  expect(connections).toBe(2)
  expect(passes).toBe(1)
  await expect(passed(host)).toHaveCount(1)
  await button(guest, 'Пас').click()
  await expectEnding(host, 'Ничья', allPassed)
  await expectEnding(guest, 'Ничья', allPassed)
  await guest.close()
})

test('места сохраняются без подключений, новая вкладка заменяет старую, завершение закрывает комнату', async ({ page: host, browser, baseURL }) => {
  const guestContext = await browser.newContext({ baseURL })
  const guest = await guestContext.newPage()
  const { nick, game_id } = await joinTogether(host, guest)
  const game = await gameRequests(host)
  await button(host, 'Начать игру').click()
  await expect(button(host, 'Пас')).toBeEnabled()
  await expect(hand(guest)).toHaveCount(7)
  const originalHand = await rack(guest)
  const back = (page: Page) => page.getByRole('link', { name: 'К играм' }).click()
  await back(guest)
  await expect(host.getByText(/Соперник не в сети/)).toBeVisible()
  await button(host, 'Пас').click()
  await expect(host.getByText('Ход соперника')).toBeVisible()
  await expect(button(host, 'Поменять фишки')).toBeDisabled()
  await back(host)
  await expect(room(host, nick)).toContainText('Игроков: 2')

  const outsider = await browser.newPage({ baseURL })
  await register(outsider)
  await room(outsider, nick).getByText('Войти').click()
  await expect(outsider.getByRole('alert')).toContainText('места в этой игре заняты')
  await outsider.goto('/games/' + game_id)
  await expect(outsider.getByRole('status')).toHaveText('Соединение закрыто')
  await expect(hand(outsider)).toHaveCount(0)
  await outsider.close()

  for (const player of [host, guest]) {
    await room(player, nick).getByText('Войти').click()
    await expect(hand(player)).toHaveCount(7)
  }
  await expect(button(guest, 'Пас')).toBeEnabled()
  expect(await rack(guest)).toEqual(originalHand)
  const replacement = await guestContext.newPage()
  await replacement.goto(guest.url())
  await expect(button(replacement, 'Пас')).toBeEnabled()
  await expect(guest.getByRole('status')).toHaveText('Соединение закрыто')
  expect(await rack(replacement)).toEqual(originalHand)
  await expect(passed(replacement)).toHaveCount(1)
  await exchangeTiles(replacement, host, 1)
  await expect(passed(host)).toHaveCount(0)
  await expect(host.getByText(/Соперник не в сети/)).toHaveCount(0)
  await expect(button(replacement, 'Завершить игру')).toHaveCount(0)
  const guestRequest = await gameRequests(replacement)
  const denied = await guestRequest('end', { game_id })
  expect(denied.status()).toBe(400)
  expect(await denied.text()).toBe('User is not host')
  host.once('dialog', dialog => dialog.accept())
  await button(host, 'Завершить игру').click()
  for (const player of [host, replacement]) {
    const rows = await expectEnding(player, 'Игра завершена создателем', 'Эта игра не влияет на статистику.')
    await expect(rows.filter({ hasText: /Победа|Ничья|Поражение/ })).toHaveCount(0)
  }
  expect((await game('join', { game_id })).status()).toBe(400)
  await guestContext.close()
})

test('партия вдвоём с отдельными сессиями на десктопе и телефоне', async ({ page: host, browser, baseURL }) => {
  const guest = await browser.newPage({ baseURL, viewport: phone, hasTouch: true })
  const errors: string[] = []
  const sockets: number[] = [0, 0]
  const players = [host, guest]
  players.forEach((page, index) => {
    page.on('pageerror', error => errors.push(error.stack ?? error.message))
    page.on('websocket', ws => { if (ws.url().endsWith('/ws')) sockets[index]++ })
  })
  const { nick } = await register(host)
  // A 32-character nickname must fit alongside the score on mobile.
  const { nick: guestNick } = await register(guest, randomUUID().replaceAll('-', ''))
  await createDefault(host)
  await expect(room(host, nick)).toBeVisible()
  await capture(host, 'games')
  await room(host, nick).getByText('Войти').click()
  await expect(button(host, 'Начать игру')).toBeDisabled()
  await expect(host.getByText('Игроков: 1 из 2')).toBeVisible()
  await button(guest, 'Обновить').click()
  await expect(room(guest, nick)).toBeVisible()
  await capture(guest, 'games-mobile')
  await expect(room(guest, nick).getByText('Завершить')).toHaveCount(0)
  await room(guest, nick).getByText('Войти').click()
  await expectLobby(host, guest)
  await capture(guest, 'waiting-mobile')
  await button(host, 'Начать игру').click()
  for (const player of players) {
    await expect(hand(player)).toHaveCount(7)
    await expect(player.locator('[aria-current=true] span')).toHaveText(nick)
    await expect(player.locator('[aria-current=false] span')).toHaveText(guestNick)
    await expect(player.locator('[data-x][data-y]')).toHaveCount(225)
    await expect(cell(player, 0, 0)).toHaveAttribute('data-bonus', '4')
    await expect(cell(player, 7, 7)).toHaveAttribute('data-bonus', '3')
    await expect(player.getByText('Осталось фишек')).toContainText('117')
    await expect(player.getByText('Онлайн', { exact: true })).toBeVisible()
  }

  await expect(button(guest, 'Пас')).toBeDisabled()
  await button(host, 'Пас').click()
  await exchangeTiles(guest, host, 1)
  const { valid: tiles, invalid } = await openingTiles(host, guest)
  const first = hand(host).nth(tiles[0].index)
  const second = hand(host).nth(tiles[1].index)

  await first.click()
  await cell(host, 7, 7).click()
  await expect(host.getByRole('alert')).toContainText('Добавьте букву')
  await expect(button(host, 'Отправить слово')).toBeDisabled()
  await cell(host, 7, 7).click()
  await expect(first).toBeEnabled()
  await expect(button(host, 'Отправить слово')).toBeDisabled()

  await first.click()
  await cell(host, 7, 7).click()
  await second.click()
  await cell(host, 8, 8).click()
  await expect(host.getByRole('alert')).toContainText('в один ряд')
  await expect(button(host, 'Отправить слово')).toBeDisabled()
  await button(host, 'Сбросить ход').click()
  await expect(host.locator('[data-state=pending]')).toHaveCount(0)

  await hand(host).nth(invalid[0].index).click()
  await cell(host, 7, 7).click()
  await hand(host).nth(invalid[1].index).click()
  await cell(host, 9, 7).click()
  await expect(host.getByRole('alert')).toContainText('промежутки')
  await cell(host, 9, 7).click()
  await hand(host).nth(invalid[1].index).click()
  await cell(host, 8, 7).click()
  await expect(host.getByRole('alert')).toContainText('Словарь не допускает')
  await expect(button(host, 'Отправить слово')).toBeDisabled()
  await expect(host.locator('[data-state=pending]')).toHaveCount(2)
  await expect(cell(guest, 7, 7)).toHaveAttribute('data-state', 'empty')
  await expect(button(guest, 'Пас')).toBeDisabled()
  await button(host, 'Сбросить ход').click()

  await first.click()
  await cell(host, 7, 7).click()
  await second.click()
  await cell(host, 7, 7).focus()
  await host.keyboard.press('ArrowRight')
  await expect(cell(host, 8, 7)).toBeFocused()
  await host.keyboard.press('Enter')
  await expect(score(host)).toHaveText(/^[1-9]\d*$/)
  const points = await score(host).innerText()
  await expect(cell(guest, 8, 7)).toHaveText('')
  await capture(host, 'placement')
  await button(host, 'Отправить слово').click()
  for (const player of players) {
    await expect(cell(player, 7, 7)).toHaveText(tiles[0].letter)
    await expect(cell(player, 8, 7)).toHaveText(tiles[1].letter)
    await expect(player.locator('[data-state=placed]')).toHaveCount(2)
    await expect(player.locator('[aria-current=true] span')).toHaveText(guestNick)
    await expect(player.locator('[aria-current=true] strong')).toHaveText('0')
    await expect(player.locator('[aria-current=false] span')).toHaveText(nick)
    await expect(player.locator('[aria-current=false] strong')).toHaveText(points)
    await expect(player.getByText('Осталось фишек')).toContainText('115')
    await expect(hand(player)).toHaveCount(7)
  }
  await expect(button(host, 'Пас')).toBeDisabled()
  await expect(button(guest, 'Пас')).toBeEnabled()
  await capture(guest, 'board-mobile')
  await button(guest, 'Поменять фишки').tap()
  await hand(guest).first().tap()
  await button(guest, 'Отменить обмен').tap()
  await button(guest, 'Поменять фишки').tap()
  await hand(guest).first().tap()
  await button(guest, 'Подтвердить обмен (1)').tap()
  await expect(button(host, 'Пас')).toBeEnabled()
  await expect(guest.getByRole('log')).toContainText('Обмен фишек')
  await expect(hand(guest)).toHaveCount(7)
  await expect(guest.getByText('Осталось фишек')).toContainText('115')
  await capture(host, 'board')
  expect(sockets).toEqual([1, 1])
  await guest.close()
  await expect(host.getByText(/Соперник не в сети/)).toBeVisible()
  await expect(host.getByRole('status')).toHaveText('Онлайн')
  await expect(button(host, 'Пас')).toBeEnabled()
  expect(sockets).toEqual([1, 1])
  await host.getByRole('link', { name: 'К играм' }).click()
  await expect(host.getByText('Доступные игры')).toBeVisible()
  await expect(button(host, 'Обновить')).toBeEnabled()
  await expect(room(host, nick)).toContainText('Игроков: 2')
  host.once('dialog', dialog => dialog.accept())
  await room(host, nick).getByText('Завершить').click()
  await expect(room(host, nick)).toHaveCount(0)
  await host.getByRole('link', { name: nick }).click()
  const result = host.getByRole('listitem')
  await expect(result).toHaveCount(1)
  await expect(result).toContainText(guestNick)
  await expect(result).toContainText(points + ' : 0')
  await expect(result).toContainText('Завершена досрочно')
  await expect(result).toContainText('В статистике не учитывается.')
  await expect(host.getByText('Сыграно игр').locator('..').locator('dd')).toHaveText('0')
  await expect(host.getByText('Процент побед').locator('..').locator('dd')).toHaveText('—')
  await capture(host, 'profile-force-ended')
  expect(errors).toEqual([])
})
