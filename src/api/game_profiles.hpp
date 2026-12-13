#pragma once

#include "game/GameSettings.hpp"
#include <cstdint>
#include <optional>
#include <userver/formats/json/value.hpp>
#include <userver/storages/sqlite/client.hpp>

namespace services::http {

// Bound to the authenticated user for the duration of a single /game request.
class GameProfiles {
  public:
    GameProfiles(const userver::storages::sqlite::ClientPtr &db, int user_id)
        : db_(db), user_id_(user_id) {}

    userver::formats::json::Value
    List(std::optional<int64_t> saved_id = std::nullopt) const;
    int64_t Save(const userver::formats::json::Value &body) const;
    void SetFavorite(const userver::formats::json::Value &body) const;
    void Delete(const userver::formats::json::Value &body) const;
    ScrabbleGame::GameSettings
    ForGame(const userver::formats::json::Value &body) const;

  private:
    const userver::storages::sqlite::ClientPtr &db_;
    const int user_id_;
};

} // namespace services::http
