import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

const phone = { width: 390, height: 844 }
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const room = (page: Page, host: string) => page.getByRole('article').filter({ hasText: host })
const hand = (page: Page) => page.getByRole('group', { name: 'Ваши фишки' }).getByRole('button')
const cell = (page: Page, x: number, y: number) => page.locator(`[data-x="${x}"][data-y="${y}"]`)
const score = (page: Page) => page.getByText('Очки за текущий ход').locator('strong')

async function openingTiles(host: Page, guest: Page) {
  // Use real tiles from the random rack. No pair of the consonants below
  // forms a playable two-letter word in the default OpenCorpora snapshot.
  const words = new Set('АД АЙ АХ БЫ ВО ВЫ ДА ДО ЕЙ ЕЛ ЖЕ ЗА ИЗ ИЛ ИМ ИХ КО ЛИ МЫ НА НЕ НИ НО НУ ОБ ОЙ ОН ОТ ОХ ПО СО ТЫ ТО УЖ УМ УС ЯД ЯК'.split(' '))
  for (let attempt = 0; attempt < 10; attempt++) {
    const tiles = (await hand(host).allTextContents()).map((letter, index) => ({ letter, index }))
    const invalid = tiles.filter(tile => 'БВДЖЗЛНПРСТФЦЧШЩ'.includes(tile.letter))
    for (const first of tiles) {
      const second = tiles.find(tile => tile.index !== first.index && words.has(first.letter + tile.letter))
      if (second && invalid.length >= 2) return { valid: [first, second], invalid }
    }
    await button(host, 'Поменять фишки').click()
    for (const tile of tiles) await hand(host).nth(tile.index).click()
    await button(host, 'Подтвердить обмен (7)').click()
    await button(guest, 'Пас').click()
    await expect(button(host, 'Пас')).toBeEnabled()
  }
  throw new Error('Не удалось подобрать допустимую и недопустимую пару фишек')
}

async function capture(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready)
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath(name + '.png'), fullPage: true })
}

async function register(page: Page) {
  const nick = 'test_' + randomUUID().slice(0, 8)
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
  await button(page, 'Создать игру').click()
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
  await button(page, 'Создать игру').click()
  const item = room(page, nick)
  await expect(item).toContainText('Игроков: 1')
  page.once('dialog', dialog => dialog.dismiss())
  await item.getByText('Завершить').click()
  await expect(item).toBeVisible()
  page.once('dialog', dialog => dialog.accept())
  await item.getByText('Завершить').click()
  await expect(item).toHaveCount(0)
})

test('прямая ссылка создателя открывает комнату, сужение окна не обрезает поле', async ({ page }) => {
  const { nick } = await register(page)
  await button(page, 'Создать игру').click()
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
  await register(guest)
  await button(host, 'Создать игру').click()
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
    await expect(player.locator('[data-x][data-y]')).toHaveCount(225)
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
  await expect(cell(guest, 7, 7)).toHaveText('')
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
    await expect(player.locator('[aria-current=true]').filter({ hasText: 'Игрок' })).toContainText('0')
    await expect(player.locator('[aria-current=false]').filter({ hasText: 'Игрок' }).locator('strong')).toHaveText(points)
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
  await expect(host.getByText('Соединение закрыто', { exact: true })).toBeVisible()
  await expect(button(host, 'Пас')).toBeDisabled()
  await host.getByRole('link', { name: 'Вернуться к играм' }).click()
  await expect(host.getByText('Доступные игры')).toBeVisible()
  await expect(button(host, 'Обновить')).toBeEnabled()
  await expect(room(host, nick)).toHaveCount(0)
  expect(errors).toEqual([])
})
