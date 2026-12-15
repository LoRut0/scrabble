#pragma once

#include <cstdint>
#include <optional>
#include <userver/formats/json/value.hpp>
#include <userver/storages/sqlite/client.hpp>

namespace services::http {

// Templates are personal copies of a board, independent of room and profile IDs.
class BoardTemplates {
  public:
    BoardTemplates(const userver::storages::sqlite::ClientPtr &db, int user_id)
        : db_(db), user_id_(user_id) {}

    userver::formats::json::Value
    List(std::optional<int64_t> saved_id = std::nullopt) const;
    int64_t Save(const userver::formats::json::Value &body) const;
    void Delete(const userver::formats::json::Value &body) const;

  private:
    const userver::storages::sqlite::ClientPtr &db_;
    const int user_id_;
};

} // namespace services::http
