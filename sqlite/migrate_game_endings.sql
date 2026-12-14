-- Старые партии сохраняют прежний результат. Причина завершения неизвестна.
PRAGMA foreign_keys = ON;
BEGIN IMMEDIATE;
ALTER TABLE completed_games ADD COLUMN reason
    TEXT CHECK (reason IN ('passes', 'empty_bag', 'last_player', 'force_ended'));

-- SQLite не позволяет изменить CHECK или убрать NOT NULL через ADD COLUMN.
ALTER TABLE completed_game_players RENAME TO previous_game_players;
CREATE TABLE completed_game_players (
    game_id INTEGER NOT NULL REFERENCES completed_games(game_id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    score   INTEGER NOT NULL CHECK (score >= 0),
    place   INTEGER CHECK (place BETWEEN 1 AND 6),
    outcome TEXT NOT NULL CHECK (outcome IN ('win', 'draw', 'loss', 'force_ended')),
    surrendered INTEGER NOT NULL DEFAULT 0 CHECK (surrendered IN (0, 1)),
    CHECK ((place IS NULL) = (outcome = 'force_ended')),
    PRIMARY KEY (game_id, user_id)
);

INSERT INTO completed_game_players (game_id, user_id, score, place, outcome)
    SELECT game_id, user_id, score, place, outcome FROM previous_game_players;
DROP TABLE previous_game_players;
CREATE INDEX idx_completed_game_players_user ON completed_game_players(user_id, game_id);
COMMIT;
