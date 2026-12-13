# Scrabble Online (C++ + userver)

В **Scrabble Online** два игрока составляют слова на русском языке. В проекте используются

- **C++**
- **Userver framework**
- **WebSocket**
- **SQLite**
- **React, TypeScript, Vite, React Router и CSS Modules**

Проект включает авторизацию, лобби игр, игровую комнату с историей ходов и синхронизацию в реальном времени.

## Локальный запуск в Docker

Нужны Docker Engine и Docker Compose. Образ userver v2.15 собран под
`linux/amd64`. На Apple Silicon нужна эмуляция amd64, например Colima с
Rosetta (`colima start --vm-type vz --vz-rosetta --cpus 6 --memory 10`).

В корне проекта выполните

```sh
docker compose up -d --build --wait
```

Откройте [http://localhost:8080](http://localhost:8080). Nginx отдаёт
собранное приложение и проксирует запросы к API и WebSocket на C++-сервер.
Для запуска через Docker локальная установка Node.js не нужна.
Готовность сервера можно проверить по [адресу /ping](http://localhost:8080/ping).
Для смены порта задайте `SCRABBLE_PORT` при запуске.

Чтобы сыграть вдвоём на одном компьютере, откройте второе окно в приватном
режиме. Зарегистрируйте два разных аккаунта. Первый игрок создаёт комнату
и нажимает «Войти». Второй обновляет список и входит в ту же комнату.
Когда оба подключатся, нажмите «Начать игру».
Оставьте обе вкладки открытыми. Если один из игроков закроет или обновит
страницу комнаты, текущая партия завершится у обоих.

- `docker compose ps` показывает состояние контейнеров.
- `docker compose logs -f backend` выводит журнал сервера.
- `docker compose down` останавливает проект. Аккаунты сохраняются в томе
  SQLite. Состояние активных партий хранится в памяти и теряется при
  перезапуске сервера.

---

## Возможности

- Регистрация и вход пользователя
- Создание и подключение к играм
- Поддержка нескольких игроков
- Журнал событий текущей партии
- Обновления в реальном времени через WebSocket
- Проверка расстановки и подсчёт очков на C++
- Хранение данных в SQLite
- Веб-интерфейс

---

## Структура проекта

### Backend (C++ / userver)

- `main.cpp` — точка входа приложения
- `ScrabbleGame.hpp / ScrabbleGame.cpp` — логика игры
- `http_handlers.hpp` — объявления HTTP-обработчиков
- `http.cpp` — REST API
- `websocket.cpp` — обработчик WebSocket
- `sqlite.cpp` — работа с SQLite
- `Cors.hpp / Cors.cpp` — поддержка CORS
- `utils.hpp` — вспомогательные функции
- `static_config.yaml` — конфигурация userver

---

### Frontend

React Router переключает страницы без перезагрузки. Вход и регистрация
доступны на `/`, список игр на `/games`, комната на `/games/:id`, профиль на
`/profile`. Старые адреса вроде `/game_room.html?game_id=42` перенаправляют
на соответствующую страницу. Статистика в профиле пока демонстрационная.

Клиент хранит последнюю полученную версию поля отдельно от фишек текущего
хода. Выберите фишку и клетку. Повторный клик по выставленной фишке вернёт её
в руку. Для перемещения по полю с клавиатуры используйте стрелки, для выбора
клетки — Enter или пробел. Сервер сообщает предварительные очки после
`place` и обновляет общее поле после `submit`.

## Разработка фронтенда

Команды выполняются из корня проекта. Для локальной разработки подойдёт
Node.js 24 с npm. При работающем Compose запустите

```sh
npm --prefix frontend ci
npm --prefix frontend run dev
```

Откройте [Vite](http://localhost:5173). Правки интерфейса видны без
пересборки образа. По умолчанию Vite проксирует API и WebSocket на
`http://127.0.0.1:8080`. Для другого порта задайте `SCRABBLE_API`, например
`SCRABBLE_API=http://127.0.0.1:18080 npm --prefix frontend run dev`.

Для обновления собранного клиента при запущенном сервере выполните

```sh
docker compose up -d --no-deps --build --wait frontend
```

## Проверки фронтенда

Сборка включает проверку типов. Модульные тесты на Vitest работают без сервера.

```sh
npm --prefix frontend run build
npm --prefix frontend test
```

Браузерные тесты Playwright создают аккаунты и комнаты. Запускайте их
на отдельном экземпляре Compose с собственным томом SQLite. По умолчанию
тесты обращаются к `127.0.0.1:18080`.

```sh
(cd frontend && npx playwright install chromium --only-shell)
SCRABBLE_PORT=18080 docker compose -p scrabble-check up -d --build --wait
npm --prefix frontend run test:e2e
SCRABBLE_PORT=18080 docker compose -p scrabble-check down
```

Для проверки во всех трёх движках установите также Firefox и WebKit
через `(cd frontend && npx playwright install firefox webkit)` и запустите
`npm --prefix frontend run test:e2e -- --browser=all` до остановки Compose.
Для проверки режима разработки направьте Vite на тестовый экземпляр
и задайте порт Vite в `E2E_PORT` при запуске тестов.
