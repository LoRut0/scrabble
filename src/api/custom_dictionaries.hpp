#pragma once

#include "dictionary/Dictionary.hpp"
#include <cstdint>
#include <optional>
#include <string>
#include <userver/formats/json/value.hpp>
#include <userver/storages/sqlite/client.hpp>

namespace services::http {

struct GameDictionary {
    std::string name;
    scrabble::dictionary::WordChecker checker;
};

class CustomDictionaries {
  public:
    CustomDictionaries(const userver::storages::sqlite::ClientPtr &db, int user_id,
                       const scrabble::dictionary::WordChecker &base)
        : db_(db), user_id_(user_id), base_(base) {}

    using Json = userver::formats::json::Value;
    Json Search(const Json &body) const;
    Json List(std::optional<int64_t> saved_id = std::nullopt) const;
    int64_t Save(const Json &body) const;
    void Delete(const Json &body) const;
    Json Get(const Json &body) const;
    Json SetRules(const Json &body) const;
    Json SetWord(const Json &body) const;
    GameDictionary ForGame(const Json &body) const;

  private:
    const userver::storages::sqlite::ClientPtr &db_;
    const int user_id_;
    const scrabble::dictionary::WordChecker &base_;
};

} // namespace services::http
