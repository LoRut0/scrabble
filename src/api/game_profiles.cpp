#include "game_profiles.hpp"
#include "field_json.hpp"

#include <algorithm>
#include <cctype>
#include <iterator>
#include <string>
#include <string_view>
#include <userver/formats/json/serialize.hpp>
#include <userver/server/handlers/exceptions.hpp>
#include <userver/storages/sqlite/execution_result.hpp>
#include <userver/storages/sqlite/operation_types.hpp>
#include <userver/storages/sqlite/options.hpp>
#include <userver/storages/sqlite/result_set.hpp>
#include <userver/storages/sqlite/transaction.hpp>
#include <utf8.h>
#include <utility>

namespace services::http {
using namespace userver;
namespace {

using storages::sqlite::OperationType;
constexpr int64_t kDefaultId = 0;
constexpr int kMaxProfiles = 10;

struct ProfileRow {
    int64_t id;
    std::string name;
    std::string field_json;
    int is_favorite;
};

[[noreturn]] void Reject(const char *reason) {
    throw server::handlers::ClientError{server::handlers::ExternalBody{reason}};
}

int64_t ProfileId(const formats::json::Value &body, bool allow_default) {
    const auto value = body["profile_id"];
    if (!value.IsInt64() || value.As<int64_t>() < 0)
        Reject("Invalid profile id");
    const auto id = value.As<int64_t>();
    if (id == kDefaultId && !allow_default)
        Reject("Default profile is read-only");
    return id;
}

bool HasField(const formats::json::Value &body) {
    return !body["width"].IsMissing() || !body["height"].IsMissing() ||
           !body["prices"].IsMissing();
}

int ReadHandSize(const formats::json::Value &value) {
    const int size = value.IsInt() ? value.As<int>() : 0;
    if (size < ScrabbleGame::kMinHandSize || size > ScrabbleGame::kMaxHandSize)
        Reject("Invalid hand size");
    return size;
}

int ReadPlayerCount(const formats::json::Value &value) {
    const int count = value.IsInt() ? value.As<int>() : 0;
    if (count < ScrabbleGame::kMinPlayerCount ||
        count > ScrabbleGame::kMaxPlayerCount)
        Reject("Invalid player count");
    return count;
}

ScrabbleGame::JokerScoring ReadJokerScoring(const formats::json::Value &value) {
    using ScrabbleGame::JokerScoring;
    if (!value.IsInt())
        Reject("Invalid joker scoring");
    const auto mode = static_cast<JokerScoring>(value.As<int>());
    if (mode != JokerScoring::Letter && mode != JokerScoring::Zero)
        Reject("Invalid joker scoring");
    return mode;
}

ScrabbleGame::GameSettings ReadSettings(const formats::json::Value &body,
                                        ScrabbleGame::GameSettings settings = {}) {
    if (HasField(body))
        settings.prices = ReadField(body);
    if (!body["hand_size"].IsMissing())
        settings.hand_size = ReadHandSize(body["hand_size"]);
    if (!body["player_count"].IsMissing())
        settings.player_count = ReadPlayerCount(body["player_count"]);
    if (!body["joker_scoring"].IsMissing())
        settings.joker_scoring = ReadJokerScoring(body["joker_scoring"]);
    if (settings.player_count * settings.hand_size > ScrabbleGame::kBagSize)
        Reject("Not enough tiles for all players");
    return settings;
}

formats::json::ValueBuilder
SettingsJson(const ScrabbleGame::GameSettings &settings) {
    auto result = FieldJson(settings.prices);
    result["player_count"] = settings.player_count;
    result["hand_size"] = settings.hand_size;
    result["joker_scoring"] = static_cast<int>(settings.joker_scoring);
    return result;
}

std::string SerializeSettings(const ScrabbleGame::GameSettings &settings) {
    return formats::json::ToStableString(SettingsJson(settings).ExtractValue());
}

std::string ProfileName(const formats::json::Value &body) {
    if (!body["name"].IsString())
        Reject("Invalid profile name");
    const auto input = body["name"].As<std::string>();
    if (!utf8::is_valid(input.begin(), input.end()))
        Reject("Invalid profile name");
    std::u32string chars;
    utf8::utf8to32(input.begin(), input.end(), std::back_inserter(chars));
    constexpr auto whitespace =
        U" \t\n\r\f\v\u00a0\u1680\u2000\u2001\u2002\u2003"
        U"\u2004\u2005\u2006\u2007\u2008\u2009\u200a"
        U"\u2028\u2029\u202f\u205f\u3000\ufeff";
    const auto first = chars.find_first_not_of(whitespace);
    if (first == std::u32string::npos)
        Reject("Invalid profile name");
    const auto name =
        chars.substr(first, chars.find_last_not_of(whitespace) - first + 1);
    if (name.size() > 40 || std::ranges::any_of(name, [](char32_t c) {
            return c < 32 || (c >= 127 && c <= 159);
        }))
        Reject("Invalid profile name");

    std::string result;
    utf8::utf32to8(name.begin(), name.end(), std::back_inserter(result));
    if (std::ranges::equal(
            result, std::string_view{"default"},
            [](unsigned char a, char b) { return std::tolower(a) == b; }))
        Reject("Invalid profile name");
    return result;
}

} // namespace

formats::json::Value GameProfiles::List(std::optional<int64_t> saved_id) const {
    const auto profiles =
        db_->Execute(
               OperationType::kReadOnly,
               "SELECT id, name, field_json, is_favorite FROM game_profiles "
               "WHERE user_id = $1 ORDER BY id",
               user_id_)
            .AsVector<ProfileRow>();
    formats::json::ValueBuilder response;
    auto standard = SettingsJson({});
    standard["profile_id"] = kDefaultId;
    standard["name"] = "Default";
    response["profiles"].PushBack(std::move(standard));
    response["favorite_profile_id"] = kDefaultId;
    if (saved_id)
        response["saved_profile_id"] = *saved_id;

    for (const auto &row : profiles) {
        // Fill in rules added after the profile was saved.
        const auto saved = formats::json::FromString(row.field_json);
        auto profile = SettingsJson(ReadSettings(saved));
        profile["profile_id"] = row.id;
        profile["name"] = row.name;
        response["profiles"].PushBack(std::move(profile));
        if (row.is_favorite)
            response["favorite_profile_id"] = row.id;
    }
    return response.ExtractValue();
}

int64_t GameProfiles::Save(const formats::json::Value &body) const {
    std::optional<int64_t> id;
    if (!body["profile_id"].IsMissing())
        id = ProfileId(body, false);
    const auto name = ProfileName(body);
    if (id) {
        // Validate the combined deal under the write lock. Different tabs
        // can change the number of seats and the hand size independently.
        auto tx = db_->Begin(OperationType::kReadWrite,
                             storages::sqlite::settings::TransactionOptions());
        const auto saved = tx.Execute("SELECT field_json FROM game_profiles "
                                      "WHERE user_id = $1 AND id = $2",
                                      user_id_, *id)
                               .AsOptionalSingleField<std::string>();
        if (!saved)
            Reject("Profile not found");
        const auto current = formats::json::FromString(*saved);
        const auto updated = ReadSettings(body, ReadSettings(current));
        const auto result =
            tx.Execute("UPDATE OR IGNORE game_profiles SET name = $1, "
                       "field_json = $2 WHERE user_id = $3 AND id = $4",
                       name, SerializeSettings(updated), user_id_, *id)
                .AsExecutionResult();
        if (!result.rows_affected)
            Reject("Profile name already exists");
        tx.Commit();
        return *id;
    }

    const auto settings = SerializeSettings(ReadSettings(body));
    // Count and insert under the same SQLite write lock, even with multiple
    // tabs.
    const auto result = db_->Execute(OperationType::kReadWrite, R"(
            INSERT INTO game_profiles (user_id, name, field_json)
            SELECT $1, $2, $3
            WHERE (SELECT COUNT(*) FROM game_profiles WHERE user_id = $1) < $4
            ON CONFLICT(user_id, name) DO NOTHING
        )",
                                     user_id_, name, settings, kMaxProfiles)
                            .AsExecutionResult();
    if (result.rows_affected)
        return result.last_insert_id;
    const auto duplicate =
        db_->Execute(OperationType::kReadOnly,
                     "SELECT EXISTS(SELECT 1 FROM game_profiles WHERE user_id "
                     "= $1 AND name = $2)",
                     user_id_, name)
            .AsSingleField<int>();
    Reject(duplicate ? "Profile name already exists" : "Profile limit reached");
}

void GameProfiles::SetFavorite(const formats::json::Value &body) const {
    const auto id = ProfileId(body, true);
    auto tx = db_->Begin(OperationType::kReadWrite,
                         storages::sqlite::settings::TransactionOptions());
    tx.Execute("UPDATE game_profiles SET is_favorite = 0 "
               "WHERE user_id = $1 AND is_favorite = 1",
               user_id_)
        .AsExecutionResult();
    if (id != kDefaultId) {
        const auto result =
            tx.Execute("UPDATE game_profiles SET is_favorite = 1 "
                       "WHERE user_id = $1 AND id = $2",
                       user_id_, id)
                .AsExecutionResult();
        if (!result.rows_affected) {
            tx.Rollback();
            Reject("Profile not found");
        }
    }
    tx.Commit();
}

void GameProfiles::Delete(const formats::json::Value &body) const {
    const auto id = ProfileId(body, false);
    const auto result =
        db_->Execute(OperationType::kReadWrite,
                     "DELETE FROM game_profiles WHERE user_id = $1 AND id = $2",
                     user_id_, id)
            .AsExecutionResult();
    if (!result.rows_affected)
        Reject("Profile not found");
}

ScrabbleGame::GameSettings
GameProfiles::ForGame(const formats::json::Value &body) const {
    if (body["profile_id"].IsMissing())
        return ReadSettings(body);
    if (HasField(body) || !body["player_count"].IsMissing() ||
        !body["hand_size"].IsMissing() || !body["joker_scoring"].IsMissing())
        Reject("Conflicting field settings");
    const auto id = ProfileId(body, true);
    if (id == kDefaultId)
        return {};
    const auto field = db_->Execute(OperationType::kReadOnly,
                                    "SELECT field_json FROM game_profiles "
                                    "WHERE user_id = $1 AND id = $2",
                                    user_id_, id)
                           .AsOptionalSingleField<std::string>();
    if (!field)
        Reject("Profile not found");
    return ReadSettings(formats::json::FromString(*field));
}

} // namespace services::http
