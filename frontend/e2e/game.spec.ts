import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

const phone = { width: 390, height: 844 }
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const room = (page: Page, host: string) => page.getByRole('article').filter({ hasText: host })
const hand = (page: Page) => page.getByRole('group', { name: 'Ваши фишки' }).getByRole('button')
const cell = (page: Page, x: number, y: number) => page.locator(`[data-x="${x}"][data-y="${y}"]`)
const score = (page: Page) => page.getByText('Очки за текущий ход').locator('strong')
const profile = (page: Page) => page.getByRole('combobox', { name: 'Профиль игры' })

async function createDefault(page: Page) {
  await button(page, 'Создать игру').click()
  await expect(profile(page)).toHaveValue('0')
  await button(page, 'Создать с этим полем').click()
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

async function exchangeRack(player: Page, other: Page) {
  await button(player, 'Поменять фишки').click()
  for (const tile of await hand(player).all()) await tile.click()
  await button(player, 'Подтвердить обмен (7)').click()
  await expect(button(other, 'Пас')).toBeEnabled()
}

async function openingTiles(host: Page, guest: Page) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const tiles = await rack(host)
    // No two of these consonants form a valid word in this dictionary.
    const invalid = tiles.filter(tile => 'БВДЖЗЛНПРСТФЦЧШЩ'.includes(tile.letter))
    const [valid] = pairs(tiles)
    if (valid && invalid.length >= 2) return { valid, invalid }
    await exchangeRack(host, guest)
    await button(guest, 'Пас').click()
    await expect(button(host, 'Пас')).toBeEnabled()
  }
  throw new Error('Не удалось подобрать допустимую и недопустимую пару фишек')
}

async function crossingTiles(host: Page, guest: Page) {
  // Both rows and both columns must be words, e.g. ОН over ТО gives ОТ and НО.
  for (let attempt = 0; attempt < 8; attempt++) {
    const bottom = pairs(await rack(guest))
    for (const top of pairs(await rack(host))) {
      const match = bottom.find(pair => pair.every((tile, i) => words.has(top[i].letter + tile.letter)))
      if (match) return { top, bottom: match }
    }
    await exchangeRack(host, guest)
    await exchangeRack(guest, host)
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
  await page.goto('/profile.html')
  await expect(page.getByRole('heading', { name: nick })).toBeVisible()
  await capture(page, 'profile')
  await page.getByRole('link', { name: 'К играм' }).click()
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
    await expect(page.getByRole('link', { name: login })).toBeVisible()
  }
})

test('выход и смена аккаунта в другой вкладке сбрасывают комнату', async ({ page, context }) => {
  const { nick } = await register(page)
  await createDefault(page)
  await room(page, nick).getByText('Войти').click()
  await expect(button(page, 'Начать игру')).toBeVisible()
  const other = await context.newPage()
  await other.goto('/profile')
  await button(other, 'Выйти из аккаунта').click()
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
  await expect(item).toContainText('Игроков: 1')
  page.once('dialog', dialog => dialog.dismiss())
  await item.getByText('Завершить').click()
  await expect(item).toBeVisible()
  page.once('dialog', dialog => dialog.accept())
  await item.getByText('Завершить').click()
  await expect(item).toHaveCount(0)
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

test('выбор избранного профиля и настройка поля для одной партии', async ({ page }) => {
  const { nick } = await register(page)
  const settings = button(page, 'Настройки игры по умолчанию')
  const selected = profile(page).locator('option:checked')
  const save = button(page, 'Сохранить профиль')
  const create = button(page, 'Создать с этим полем')
  await settings.click()
  await button(page, 'Новый профиль').click()
  await page.getByLabel('Название профиля').fill('Быстрая партия')
  await page.getByLabel('Ширина').fill('9')
  await page.getByLabel('Высота').fill('6')
  await button(page, 'Буква ×3').click()
  await cell(page, 7, 3).click()
  await save.click()
  await expect(selected).toContainText('Быстрая партия')
  const id = await profile(page).inputValue()
  await button(page, 'Сделать избранным').click()
  await expect(button(page, 'Избранный профиль')).toBeDisabled()
  await capture(page, 'favorite-profile')

  await page.reload()
  await button(page, 'Создать игру').click()
  await expect(profile(page)).toHaveValue(id)
  await expect(cell(page, 7, 3)).toHaveAttribute('data-bonus', '2')
  await profile(page).selectOption('0')
  await expect(page.getByLabel('Ширина')).toHaveValue('15')
  await profile(page).selectOption(id)
  await create.click()
  await expect(room(page, nick)).toContainText('Поле 9 × 6')

  await page.setViewportSize(phone)
  await button(page, 'Создать игру').click()
  await expect(profile(page)).toHaveValue(id)
  await capture(page, 'create-from-profile-mobile')
  await page.getByLabel('Ширина').fill('8')
  await button(page, 'Обычная клетка').click()
  await cell(page, 7, 3).click()
  await create.click()
  await expect(room(page, nick)).toContainText('Поле 8 × 6')

  await settings.click()
  await expect(profile(page)).toHaveValue(id)
  await button(page, 'Изменить').click()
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
  const field = { width: 3, height: 2, prices: [[1, 0], [3, 4], [2, 0]] }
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
  await capture(host, 'field-editor')
  await button(host, 'Обычная клетка').click()
  await cell(host, 0, 0).click()
  await expect(cell(host, 0, 0)).toHaveAttribute('data-bonus', '0')
  await button(host, 'Сбросить бонусы').click()
  await expect(cell(host, 0, 0)).toHaveAttribute('data-bonus', '4')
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
    await expect(button(page, 'Начать игру')).toBeVisible()
    await expect(cell(page, 16, 4)).toHaveAttribute('data-bonus', '4')
  }
  await button(host, 'Начать игру').click()
  for (const page of [host, guest]) {
    await expect(hand(page)).toHaveCount(7)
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

async function joinTogether(host: Page, guest: Page) {
  const { nick } = await register(host)
  await register(guest)
  await createDefault(host)
  await room(host, nick).getByText('Войти').click()
  await button(guest, 'Обновить').click()
  await room(guest, nick).getByText('Войти').click()
  for (const player of [host, guest]) await expect(button(player, 'Начать игру')).toBeVisible()
  return { nick, game_id: Number(host.url().split('/').at(-1)) }
}

test('обновление страницы в лобби и во время хода сохраняет партию', async ({ page: host, browser, baseURL }) => {
  const guest = await browser.newPage({ baseURL })
  await joinTogether(host, guest)
  await guest.reload()
  await expect(button(guest, 'Начать игру')).toBeVisible()
  await expect(host.getByRole('status')).toHaveText('Онлайн')
  await button(host, 'Начать игру').click()
  for (const player of [host, guest]) await expect(hand(player)).toHaveCount(7)

  const { valid } = await openingTiles(host, guest)
  const hostHand = await rack(host)
  const guestHand = await rack(guest)
  for (const [i, tile] of valid.entries()) {
    await hand(host).nth(tile.index).click()
    await cell(host, 7 + i, 7).click()
  }
  await expect(button(host, 'Отправить слово')).toBeEnabled()
  const points = await score(host).innerText()
  await host.reload()
  await expect(hand(host)).toHaveCount(7)
  expect(await rack(host)).toEqual(hostHand)
  await expect(host.locator('[data-state=pending]')).toHaveCount(2)
  await expect(score(host)).toHaveText(points)
  await expect(cell(guest, 7, 7)).toHaveAttribute('data-state', 'empty')
  await button(host, 'Отправить слово').click()
  await expect(button(guest, 'Пас')).toBeEnabled()
  await guest.reload()
  await expect(button(guest, 'Пас')).toBeEnabled()
  expect(await rack(guest)).toEqual(guestHand)
  for (const player of [host, guest]) {
    await expect(cell(player, 7, 7)).toHaveText(valid[0].letter)
    await expect(cell(player, 8, 7)).toHaveText(valid[1].letter)
    await expect(player.locator('[aria-current=false] strong')).toHaveText(points)
    await expect(player.getByText('Осталось фишек')).toContainText('115')
  }
  await button(guest, 'Пас').click()
  await expect(button(host, 'Пас')).toBeEnabled()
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
  await button(guest, 'Пас').click()
  await expect(button(host, 'Пас')).toBeEnabled()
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
  await button(replacement, 'Пас').click()
  await expect(button(host, 'Пас')).toBeEnabled()
  await expect(host.getByText(/Соперник не в сети/)).toHaveCount(0)
  expect((await game('end', { game_id })).ok()).toBe(true)
  for (const player of [host, replacement]) {
    await expect(player.getByRole('status')).toHaveText('Соединение закрыто')
    await expect(button(player, 'Пас')).toBeDisabled()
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
    page.on('pageerror', error => errors.push(error.message))
    page.on('websocket', ws => { if (ws.url().endsWith('/ws')) sockets[index]++ })
  })
  const { nick } = await register(host)
  // A 32-character nickname must fit alongside the score on mobile.
  const { nick: guestNick } = await register(guest, randomUUID().replaceAll('-', ''))
  await createDefault(host)
  await expect(room(host, nick)).toBeVisible()
  await capture(host, 'games')
  await room(host, nick).getByText('Войти').click()
  await button(host, 'Начать игру').click()
  await expect(host.getByRole('alert')).toContainText('второго игрока')
  await button(guest, 'Обновить').click()
  await expect(room(guest, nick)).toBeVisible()
  await capture(guest, 'games-mobile')
  guest.once('dialog', dialog => dialog.accept())
  await room(guest, nick).getByText('Завершить').click()
  await expect(guest.getByRole('alert')).toContainText('только создатель')
  await room(guest, nick).getByText('Войти').click()
  await expect(button(guest, 'Начать игру')).toBeVisible()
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
  await button(guest, 'Пас').click()
  await expect(button(host, 'Пас')).toBeEnabled()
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
  expect(errors).toEqual([])
})
