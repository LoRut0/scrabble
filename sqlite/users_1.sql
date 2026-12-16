PRAGMA foreign_keys = ON;
BEGIN IMMEDIATE;

/* =======================
   Пользователи и доступ
   ======================= */

CREATE TABLE IF NOT EXISTS users (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    username        TEXT NOT NULL UNIQUE,
    display_name    TEXT,
    email           TEXT NOT NULL UNIQUE,
    email_verified_at DATETIME,
    is_active       INTEGER NOT NULL DEFAULT 1,
    avatar_url      TEXT,
    created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

--TODO: failed_login_count add
-- Хеши паролей и настройки MFA
CREATE TABLE IF NOT EXISTS user_credentials (
    user_id             INTEGER PRIMARY KEY,
    password_hash       BLOB NOT NULL,
    last_login_at       DATETIME,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Управляемые сессии/refresh-токены (revocation, logout, device list)
CREATE TABLE IF NOT EXISTS auth_tokens (
    jti         TEXT PRIMARY KEY,
    user_id     INTEGER NOT NULL,
    created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at  DATETIME NOT NULL,
    revoked_at  DATETIME,
    user_agent  TEXT,
    ip_hash     BLOB,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_auth_tokens_user
    ON auth_tokens(user_id);

CREATE INDEX IF NOT EXISTS idx_auth_tokens_expires
    ON auth_tokens(expires_at);

/* =======================
   Игровые сущности
   ======================= */

-- Default (id 0) формируется сервером. Без отметки избранного выбран Default.
CREATE TABLE IF NOT EXISTS game_profiles (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
    field_json  TEXT NOT NULL,
    is_favorite INTEGER NOT NULL DEFAULT 0 CHECK (is_favorite IN (0, 1)),
    UNIQUE (user_id, name)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_game_profiles_favorite
    ON game_profiles(user_id) WHERE is_favorite = 1;

-- Раскладки хранят только размеры и бонусы. Профиль получает копию поля.
CREATE TABLE IF NOT EXISTS board_templates (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
    field_json TEXT NOT NULL,
    UNIQUE (user_id, name)
);

-- Фильтры и отдельные правки слов обновляются независимо.
CREATE TABLE IF NOT EXISTS custom_dictionaries (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name           TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
    modifiers_json TEXT NOT NULL DEFAULT '{}',
    rules_json     TEXT NOT NULL DEFAULT '{}',
    UNIQUE (user_id, name)
);

-- Партия хранит собственную копию настроек в памяти сервера.
CREATE TABLE IF NOT EXISTS games (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    host_user_id INTEGER NOT NULL UNIQUE,
    FOREIGN KEY (host_user_id) REFERENCES users(id)
    --TODO: add ongoing bool column
    --TODO: add max_players in game
    --TODO: add lang column
);

CREATE TABLE IF NOT EXISTS game_users (
    game_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    PRIMARY KEY (game_id, user_id),
    FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

/* =======================
   Статистика и рейтинги
   ======================= */

-- Агрегированная статистика пользователя
CREATE TABLE IF NOT EXISTS user_stats (
    user_id           INTEGER PRIMARY KEY,
    games_played      INTEGER NOT NULL DEFAULT 0,
    wins              INTEGER NOT NULL DEFAULT 0,
    total_points      INTEGER NOT NULL DEFAULT 0,
    avg_points        REAL NOT NULL DEFAULT 0.0,
    best_word_score   INTEGER NOT NULL DEFAULT 0,
    longest_word_len  INTEGER NOT NULL DEFAULT 0,
    last_game_at      DATETIME,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- История результатов по партиям (для отчётов/таблиц лидеров)
CREATE TABLE IF NOT EXISTS game_results (
    game_id   INTEGER NOT NULL,
    user_id   INTEGER NOT NULL,
    place     INTEGER NOT NULL,
    score     INTEGER NOT NULL,
    PRIMARY KEY (game_id, user_id),
    FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_results_user
    ON game_results(user_id);

-- Номер партии совпадает с номером комнаты. Архив сохраняется после
-- удаления комнаты, поэтому здесь нет внешнего ключа на games.
CREATE TABLE IF NOT EXISTS completed_games (
    game_id      INTEGER PRIMARY KEY,
    finished_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    player_count INTEGER NOT NULL CHECK (player_count BETWEEN 2 AND 6),
    board_width  INTEGER NOT NULL CHECK (board_width BETWEEN 1 AND 64),
    board_height INTEGER NOT NULL CHECK (board_height BETWEEN 1 AND 64),
    reason       TEXT CHECK (reason IN ('passes', 'empty_bag', 'last_player', 'force_ended'))
);

CREATE TABLE IF NOT EXISTS completed_game_players (
    game_id INTEGER NOT NULL REFERENCES completed_games(game_id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    score   INTEGER NOT NULL CHECK (score >= 0),
    place   INTEGER CHECK (place BETWEEN 1 AND 6),
    outcome TEXT NOT NULL CHECK (outcome IN ('win', 'draw', 'loss', 'force_ended')),
    surrendered INTEGER NOT NULL DEFAULT 0 CHECK (surrendered IN (0, 1)),
    CHECK ((place IS NULL) = (outcome = 'force_ended')),
    PRIMARY KEY (game_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_completed_game_players_user
    ON completed_game_players(user_id, game_id);

COMMIT;
