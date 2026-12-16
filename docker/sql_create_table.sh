#!/bin/sh
set -eu

db=/workspace/data/sql/key-json.db
mkdir -p "$(dirname "$db")"
if [ ! -s "$db" ]; then
    temp=$(mktemp "$db.XXXXXX")
    sqlite3 -bail "$temp" < /workspace/sqlite/users_1.sql
    mv "$temp" "$db"
else
    sqlite3 -bail "$db" < /workspace/sqlite/users_1.sql
    has_rules=$(sqlite3 -bail "$db" "SELECT COUNT(*) FROM pragma_table_info('custom_dictionaries') WHERE name = 'rules_json'")
    if [ "$has_rules" = 0 ]; then
        sqlite3 -bail "$db" "ALTER TABLE custom_dictionaries ADD COLUMN rules_json TEXT NOT NULL DEFAULT '{}'"
    fi
    has_reason=$(sqlite3 -bail "$db" "SELECT COUNT(*) FROM pragma_table_info('completed_games') WHERE name = 'reason'")
    if [ "$has_reason" = 0 ]; then
        sqlite3 -bail "$db" < /workspace/sqlite/migrate_game_endings.sql
    fi
fi
