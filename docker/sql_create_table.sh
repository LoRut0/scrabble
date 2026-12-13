#!/bin/sh
set -eu

db=/workspace/data/sql/key-json.db
mkdir -p "$(dirname "$db")"
if [ ! -s "$db" ]; then
    temp=$(mktemp "$db.XXXXXX")
    sqlite3 -bail "$temp" < /workspace/sqlite/users_1.sql
    mv "$temp" "$db"
else
    # Apply additive schema changes to existing volumes without replacing data.
    sqlite3 -bail "$db" < /workspace/sqlite/users_1.sql
fi
