# Scrabble Online — контекст для агента

Многопользовательская игра на русском языке. Сервер на C++20 и userver управляет
партией. Браузерный клиент на React и TypeScript общается с ним через HTTP
и WebSocket. Vite собирает статику для Nginx. SQLite хранит аккаунты, токены, комнаты и историю завершённых партий.

## С чего начать

1. Работай в [корне проекта](/Users/lorut0/git/scrabble). Исходный репозиторий — [LoRut0/scrabble](https://github.com/LoRut0/scrabble).
2. Посмотри `git status --short --branch` и `git diff`. Учитывай новые файлы, которых ещё нет в Git. Сохраняй существующие изменения.
3. Выбери нужный участок в таблице ниже. Список компилируемых исходников смотри в [CMakeLists.txt](/Users/lorut0/git/scrabble/src/CMakeLists.txt). Старая схема каталогов в README и планы рефакторинга местами расходятся с кодом.

## Договорённости с пользователем

- В этом проекте можно собирать и тестировать без отдельного подтверждения. Перед запуском кратко сообщи, что собираешься выполнить.
- Без прямой команды не регенерируй `compile_commands.json`. Цели `build`, `new` и `build_asan` в [Makefile](/Users/lorut0/git/scrabble/Makefile) включают его генерацию. В Docker-сборке она отключена.
- Оставляй изменения локально. Коммиты и push выполняй только по явной просьбе пользователя.
- В ответах используй Markdown-ссылки с абсолютными путями. Для конкретного места добавляй номер строки с единицы, например [регистрация обработчиков](/Users/lorut0/git/scrabble/src/main.cpp:17).

## Где менять код

| Задача | Точки входа |
|---|---|
| Запуск сервера, маршруты и компоненты | [main.cpp](/Users/lorut0/git/scrabble/src/main.cpp), [static_config.yaml](/Users/lorut0/git/scrabble/static_config.yaml) |
| Регистрация, вход, создание и поиск комнат | [http.cpp](/Users/lorut0/git/scrabble/src/api/http.cpp), [схема SQLite](/Users/lorut0/git/scrabble/sqlite/users_1.sql), [HTTP-клиент](/Users/lorut0/git/scrabble/frontend/src/shared/api.ts) |
| Личный профиль и история партий | [ProfilePage](/Users/lorut0/git/scrabble/frontend/src/pages/ProfilePage.tsx), [обработчик профиля](/Users/lorut0/git/scrabble/src/api/profile.cpp), [завершение партии](/Users/lorut0/git/scrabble/src/session/GameRoom.cpp), [проверки](/Users/lorut0/git/scrabble/tests/test_player_profile.py) |
| WebSocket, авторизация соединения, чтение и отправка кадров | [websocket.cpp](/Users/lorut0/git/scrabble/src/api/websocket.cpp), [useGameSocket](/Users/lorut0/git/scrabble/frontend/src/features/game/useGameSocket.ts), [протокол](/Users/lorut0/git/scrabble/frontend/src/features/game/protocol.ts) |
| Комнаты, состав игроков, очереди сообщений | [GameStorage.cpp](/Users/lorut0/git/scrabble/src/session/GameStorage.cpp), [GameRoom.cpp](/Users/lorut0/git/scrabble/src/session/GameRoom.cpp), [PlayerSession.cpp](/Users/lorut0/git/scrabble/src/session/PlayerSession.cpp) |
| Правила, поле, фишки и очки | [ScrabbleGame.hpp](/Users/lorut0/git/scrabble/src/game/ScrabbleGame.hpp), [ScrabbleGame.cpp](/Users/lorut0/git/scrabble/src/game/ScrabbleGame.cpp) |
| Настройка поля и бонусов | [стандартная раскладка](/Users/lorut0/git/scrabble/src/game/Field.cpp), [редактор](/Users/lorut0/git/scrabble/frontend/src/features/game/FieldEditor.tsx), [общая сетка](/Users/lorut0/git/scrabble/frontend/src/shared/FieldGrid.tsx) |
| Профили настроек игры | [GameProfiles](/Users/lorut0/git/scrabble/src/api/game_profiles.cpp), [проверка поля](/Users/lorut0/git/scrabble/src/api/field_json.cpp), [выбор и редактирование](/Users/lorut0/git/scrabble/frontend/src/features/game/GameSettingsDialog.tsx) |
| Словарь OpenCorpora | [импорт и проверка](/Users/lorut0/git/scrabble/dictionary/README.md), [импортёр](/Users/lorut0/git/scrabble/dictionary/import_opencorpora.py), [схема](/Users/lorut0/git/scrabble/sqlite/dictionary.sql), [C++ API](/Users/lorut0/git/scrabble/src/dictionary/Dictionary.hpp) |
| Поиск и личные словари | [обработчики](/Users/lorut0/git/scrabble/src/api/custom_dictionaries.cpp), [страница словаря](/Users/lorut0/git/scrabble/frontend/src/pages/DictionaryPage.tsx), [проверки](/Users/lorut0/git/scrabble/tests/test_dictionaries.py) |
| Страницы и оформление | [React Router](/Users/lorut0/git/scrabble/frontend/src/app/App.tsx), [страницы и CSS Modules](/Users/lorut0/git/scrabble/frontend/src/pages), [игровая комната](/Users/lorut0/git/scrabble/frontend/src/pages/GameRoomPage.tsx), [состояние хода](/Users/lorut0/git/scrabble/frontend/src/features/game/gameReducer.ts) |
| Сборка, сеть и данные | [compose.yaml](/Users/lorut0/git/scrabble/compose.yaml), [Dockerfile](/Users/lorut0/git/scrabble/docker/Dockerfile), [nginx.conf](/Users/lorut0/git/scrabble/docker/nginx.conf), [инициализация SQLite](/Users/lorut0/git/scrabble/docker/sql_create_table.sh) |

## Запуск и диагностика

Выполняй команды из корня. На этом Mac установлен Docker CLI с Colima.
Если Docker недоступен, проверь `colima status` и при необходимости выполни
`colima start`. Образ userver v2.15 требует `linux/amd64`, на Apple Silicon
используется Rosetta. Параметры первого запуска есть в [README](/Users/lorut0/git/scrabble/README.md:13).

```sh
docker compose ps
docker compose up -d --build --wait
curl -fsS -o /dev/null -w '%{http_code}\n' http://localhost:8080/ping
docker compose logs --tail 80 backend frontend
```

- Открой [главную страницу](http://localhost:8080) и [проверь готовность сервера](http://localhost:8080/ping). Оба запроса должны вернуть HTTP 200. Внешний порт задаёт `SCRABBLE_PORT`.
- Nginx раздаёт собранный SPA, для маршрутов React Router возвращает точку входа и проксирует API и WebSocket на `backend:8080`. После правок клиента при работающем сервере выполни `docker compose up -d --no-deps --build --wait frontend`. После правок Nginx выполни `docker compose restart frontend`.
- Для разработки с Vite нужны Node.js 24 и npm. Выполни `npm --prefix frontend ci` и `npm --prefix frontend run dev`. По умолчанию [Vite](/Users/lorut0/git/scrabble/frontend/vite.config.ts) проксирует запросы на `http://127.0.0.1:8080`. Другой адрес задаётся в `SCRABBLE_API`.
- Код C++, конфигурация userver и схема SQLite входят в образ. Для их обновления используй команду сборки выше. При каждом старте [инициализация](/Users/lorut0/git/scrabble/docker/sql_create_table.sh) добавляет недостающие таблицы и индексы через `IF NOT EXISTS`. Для старого архива при отсутствии `completed_games.reason` выполняется [миграция результатов](/Users/lorut0/git/scrabble/sqlite/migrate_game_endings.sql).
- `docker compose down` останавливает проект с сохранением тома SQLite. Флаг `--volumes` удаляет данные. Перезапуск сервера завершает активные партии, так как поле и очереди хранятся в памяти.

## Как связаны клиент и сервер

1. `POST /reg` принимает `email`, `nick`, `passwd` и при успехе возвращает пустое тело. Затем `POST /login` принимает `login` (ник или email) и `passwd`, возвращает токен текстом и ник в заголовке `X-User-Nick`. Клиент хранит `auth_token` и `user_nick` в `localStorage`.
   `POST /api/profile` принимает `token` и опциональный `before_game_id`. Сервер считает статистику по `completed_game_players` и возвращает по 10 партий из `completed_games`. Явный `end` или замена начатой партии через `create` добавляет в историю `force_ended` без места и влияния на статистику. До старта результаты не сохраняются.
2. `POST /game` принимает JSON с `token` и `action`. Для `list`, `create` и `create-helper-field` этого достаточно. Шаблон поля возвращает `width`, `height` и `prices`, все три поля опциональны при создании комнаты. По умолчанию поле 15×15, каждая сторона от 1 до 64. Для `join`, `start`, `end` нужен числовой `game_id`. Список комнат с размерами полей приходит в `game_info_list`.
   Действия `list-profiles`, `save-profile`, `favorite-profile`, `delete-profile` работают с профилями текущего пользователя. В SQLite хранятся до 10 личных профилей. Неизменяемый Default имеет ID 0. При создании клиент передаёт либо `profile_id`, либо разовые настройки партии. Избранный профиль выбирается в интерфейсе.
   В `create` и `save-profile` поле `player_count` задаёт от 2 до 6 участников вместе с создателем, а `hand_size` — от 2 до `floor(131 / player_count)` фишек на руке. По умолчанию и в старых профилях это 2 игрока и 7 фишек. В SQLite настройки хранятся вместе с полем в `field_json`. При обновлении профиля сервер сохраняет пропущенные настройки и проверяет итоговую раздачу в одной транзакции.
   В списке комнат и в лобби по WebSocket `num_of_users` показывает число занятых мест, включая отключённых участников. При первом входе нового игрока сервер рассылает обновлённое состояние лобби. Партия начинается по команде создателя при `num_of_users == player_count`.
   Поле `joker_scoring` хранится и передаётся вместе с `hand_size`. Значение 1 даёт джокеру очки выбранной буквы (по умолчанию и в старых профилях), 2 даёт 0 очков. Правило зафиксировано при создании комнаты и действует во всех пересечениях.
3. После входа в комнату клиент открывает `/ws`. Первый текстовый кадр — `{"token":"…","game_id":42}`, следующий — `{"action":"state"}`. Игровые действия — `place` с `coordinates` и `letters`, `submit`, `pass`, `change` с `tiles` и `surrender` в любой момент партии. Партия завершается, когда все оставшиеся игроки спасовали подряд, мешок опустел или в игре остался один участник. Успешные `submit` и `change` сбрасывают счётчики пасов у всех. При завершении партии перед закрытием сокета сервер отправляет `ongoing: false` и `result` с причиной и итогами.
4. До старта приходят `ongoing: false`, описание поля в `public` с `width`, `height`, `prices` и признак `private.is_host`. Только создатель комнаты может выполнить `start` и `end`. Во время партии в `public` добавляются `letters` и данные об игроках. Обе матрицы индексируются как `[x][y]`. Право хода определяется наличием `private.pending_score`, включая нулевое значение. Сохраняй приватность `private.hand` и черновика `private.pending_tiles`.
   В активной партии и итоговом кадре `public.last_move_tiles` содержит только фишки прошлого хода в формате `{x, y, letter, joker?}`. В начале партии и после паса, обмена или сдачи в свой ход массив пуст. Черновик, отклонённый ход и сдача вне очереди его не меняют.
   Разовая настройка `show_drafts` в `create` по умолчанию выключена и совместима с `profile_id`. При её включении `public.pending_tiles` в снимке содержит текущий черновик. Событие `draft` после каждого `place` заменяет этот массив у остальных игроков, не подтверждая их собственные команды. Рука, предварительные очки и ошибки остаются приватными.
5. Состав комнаты сохраняется при отключении. Каждое подключение получает новую очередь `PlayerSession`. При замене сокета проверяй принадлежность очереди перед обработкой команды и отключением. Клиент заново отправляет авторизацию и `state`, без повторной отправки ходов. Состояние связи видно в `public.players[i].connected`.

При изменении протокола проверяй и сервер, и клиент. Не держи блокировку
комнаты во время [ожидания сообщения](/Users/lorut0/git/scrabble/src/session/PlayerSession.cpp:14). Иначе подключение второго игрока и старт могут зависнуть.

## Проверки и ограничения

**Изолируй тестовую базу.** [Фикстуры pytest](/Users/lorut0/git/scrabble/tests/conftest.py)
создают временные базы аккаунтов и словаря и подставляют их пути в конфигурацию
тестового сервера. После [сборки с testsuite](/Users/lorut0/git/scrabble/README.md:158)
`make test` запускает через CTest проверки правил, HTTP, WebSocket и SQLite.
В обычном образе testsuite отключена. Для Playwright по-прежнему нужен отдельный том.

Сборка клиента с проверкой типов — `npm --prefix frontend run build`, Vitest — `npm --prefix frontend test`.
Для [браузерных тестов](/Users/lorut0/git/scrabble/frontend/e2e/game.spec.ts) и
[проверки переподключения по WebSocket](/Users/lorut0/git/scrabble/frontend/e2e/reconnect.spec.ts)
подними второй Compose-проект с отдельным томом и портом. При первом запуске установи браузер командой `(cd frontend && npx playwright install chromium --only-shell)`.
Команду остановки выполни после проверки.

```sh
SCRABBLE_PORT=18080 docker compose -p scrabble-check up -d --build --wait
npm --prefix frontend run test:e2e
# После проверки
SCRABBLE_PORT=18080 docker compose -p scrabble-check down
```

Открой [тестовый экземпляр](http://localhost:18080) в обычном и приватном окнах,
чтобы разделить `localStorage`. Зарегистрируй два аккаунта. Первый игрок создаёт
комнату и нажимает «Войти». Второй обновляет список и входит в неё.
Нажми «Начать игру», проверь поле 15×15 и по 7 фишек. Спасуй за первого
игрока, затем обменяй фишку за второго и проверь сброс паса. Проверь отказ
для несловарной пары, затем составь допустимое слово и подтверди ход.
Сверь поле, очки и очередь хода в обоих окнах. Спасуй по разу за каждого
игрока и проверь итоговый счёт в обоих профилях.

- Для старта нужны все участники, по умолчанию двое. Обнови страницу во время хода, затем выйди и войди через список игр. Проверь сохранность поля, фишек и очереди хода. Завершение комнаты создателем и создание им новой комнаты закрывают старые соединения.
- Docker импортирует OpenCorpora при сборке, данные в [каталоге словаря](/Users/lorut0/git/scrabble/dictionary/data) исключены из Git. `GameHandler` загружает словарь при старте из `dictionary-path`. Поиск и комнаты используют общий кэш. В `create` можно передать `dictionary_id` вместе с профилем или разовыми настройками. В таблице `custom_dictionaries` фильтры хранятся в `rules_json`, правки слов в `modifiers_json`. При старте Docker добавляет недостающую колонку фильтров. Действие `set-dictionary-rules` сохраняет режим, части речи и исключённые категории. При поиске с `dictionary_id` поле `status` описывает стандартную игру, `allowed` учитывает фильтры и правки владельца. Комната фиксирует их в своём `WordChecker` при создании. В списке и по WebSocket публикуется только название личного словаря.

## Контекст для следующей сессии

**13 декабря 2026.** Локальная сборка Compose прошла проверку в Chromium по сценарию
выше. После перезапуска сервера удалось войти в прежний аккаунт и создать новую
комнату. На момент проверки изменения Docker и интеграции клиента с сервером оставались
незакоммиченными. Текущее состояние сверяй через `git status` и `docker compose ps`.

Здесь можно оставить краткую запись о незавершённой работе. При изменении
архитектуры или команд обновляй соответствующий раздел выше. Не записывай пароли и токены.

- **Цель и критерий готовности** —
- **Принятые решения и причины** —
- **Что изменено и проверено** —
- **Что осталось и с чего продолжить** —
