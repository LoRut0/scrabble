#include "http_handlers.hpp"
#include "board_templates.hpp"
#include "custom_dictionaries.hpp"
#include "field_json.hpp"
#include "game_profiles.hpp"
#include "profile.hpp"
#include <cstddef>
#include <memory>
#include <optional>
#include <regex>
#include <sodium.h>
#include <stdexcept>
#include <string>
#include <userver/components/component_config.hpp>
#include <userver/components/component_context.hpp>
#include <userver/crypto/base64.hpp>
#include <userver/crypto/crypto.hpp>
#include <userver/crypto/hash.hpp>
#include <userver/crypto/random.hpp>
#include <userver/engine/async.hpp>
#include <userver/formats/json/serialize.hpp>
#include <userver/formats/json/value.hpp>
#include <userver/formats/json/value_builder.hpp>
#include <userver/http/content_type.hpp>
#include <userver/logging/log.hpp>
#include <userver/server/handlers/exceptions.hpp>
#include <userver/server/http/http_status.hpp>
#include <userver/storages/sqlite/execution_result.hpp>
#include <userver/storages/sqlite/operation_types.hpp>
#include <userver/storages/sqlite/options.hpp>
#include <userver/storages/sqlite/result_set.hpp>
#include <userver/storages/sqlite/transaction.hpp>
#include <userver/yaml_config/merge_schemas.hpp>
#include <utility>

namespace services::general {} // namespace services::general

namespace services::http {

/************************
 * REGISTRATION_HANDLER *
 ************************/

/*
 * @brief registering new user in users table
 * @param {username}
 * @param {email}
 */
inline constexpr std::string_view RegisterQueryUsersInsert = R"~(
    INSERT INTO users(username, display_name, email)
    VALUES($1, $1, $2)
    ON CONFLICT(email) DO NOTHING
    ON CONFLICT(username) DO NOTHING;
)~";

inline constexpr std::string_view RegisterQueryEmailExists = R"~(
    SELECT EXISTS(SELECT 1 FROM users WHERE email = $1);
)~";

/*
 * @brief store credentials for the newly inserted user
 * @param {user_id}
 * @param {password_hash}
 */
inline constexpr std::string_view RegisterQueryCredentialsInsert = R"~(
    INSERT INTO user_credentials(user_id, password_hash)
    VALUES($1, $2);
)~";

bool VerifyPassword(const std::string &password,
                    const std::string &stored_hash) {
    return crypto_pwhash_str_verify(stored_hash.c_str(), password.c_str(),
                                    password.size()) == 0;
}

std::string HashPassword(const std::string &password) {
    char hash[crypto_pwhash_STRBYTES];

    if (crypto_pwhash_str(hash, password.c_str(), password.size(),
                          crypto_pwhash_OPSLIMIT_MODERATE,
                          crypto_pwhash_MEMLIMIT_MODERATE) != 0) {
        throw std::runtime_error("Out of Memory");
    }

    return std::string(hash);
}

RegistrationHandler::RegistrationStatus
RegistrationHandler::register_new_user_(const std::string &email,
                                        const std::string &passwd,
                                        const std::string &nick) const {
    const std::string hashed_passwd = HashPassword(passwd);
    storages::sqlite::Transaction transaction = sqlite_client_->Begin(
        userver::storages::sqlite::OperationType::kReadWrite,
        storages::sqlite::settings::TransactionOptions());
    const auto user =
        transaction.Execute(RegisterQueryUsersInsert.data(), nick, email)
            .AsExecutionResult();
    if (user.rows_affected == 0) {
        // Check under the same write lock. Email takes priority if both match.
        const bool email_exists =
            transaction.Execute(RegisterQueryEmailExists.data(), email)
                .AsSingleField<int>() != 0;
        transaction.Rollback();
        return email_exists ? RegistrationStatus::UserExists
                            : RegistrationStatus::NicknameExists;
    }

    storages::sqlite::ExecutionResult result =
        transaction
            .Execute(RegisterQueryCredentialsInsert.data(), user.last_insert_id,
                     hashed_passwd)
            .AsExecutionResult();
    if (result.rows_affected != 0) {
        transaction.Commit();
        return RegistrationStatus::OK;
    }
    transaction.Rollback();
    return RegistrationStatus::InternalFailure;
};

bool RegistrationHandler::nick_check_(const std::string &nick) const {
    // 3–32 символа: буквы, цифры, _, -, .
    static const std::regex re(R"(^[A-Za-z0-9_.-]{3,32}$)");

    if (!std::regex_match(nick, re))
        return false;

    // нельзя начинать или заканчивать точкой
    if (nick.front() == '.' || nick.back() == '.')
        return false;

    // нельзя иметь две точки подряд
    if (nick.find("..") != std::string::npos)
        return false;

    return true;
};

bool RegistrationHandler::email_check_(const std::string &email) const {
    if (email.size() > 254)
        return false;

    static const std::regex re(
        R"(^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$)");

    if (!std::regex_match(email, re))
        return false;

    if (email.find("..") != std::string::npos)
        return false;

    return true;
};

std::string
RegistrationHandler::HandleRequest(server::http::HttpRequest &request,
                                   server::request::RequestContext &) const {
    request.GetHttpResponse().SetHeader(
        std::string{"Access-Control-Allow-Origin"},
        services::general::origins.data());

    formats::json::Value body_json{
        formats::json::FromString(request.RequestBody())};
    const std::string email = body_json["email"].As<std::string>();
    const std::string passwd = body_json["passwd"].As<std::string>();
    const std::string nick = body_json["nick"].As<std::string>();
    if (!email_check_(email) || !nick_check_(nick)) {
        throw server::handlers::ClientError{
            server::handlers::ExternalBody{"invalid email or nick"}};
    }

    switch (register_new_user_(email, passwd, nick)) {
    case RegistrationStatus::OK:
        request.SetResponseStatus(server::http::HttpStatus::OK);
        return {};
    case RegistrationStatus::NicknameExists:
        request.SetResponseStatus(server::http::HttpStatus::kBadRequest);
        return {"NicknameExists"};
    case RegistrationStatus::UserExists:
        request.SetResponseStatus(server::http::HttpStatus::kBadRequest);
        return {"UserExists"};
    case RegistrationStatus::InternalFailure:
        request.SetResponseStatus(
            server::http::HttpStatus::InternalServerError);
        return {"InternalFailure"};
    }

    return {"how you got there? RegistrationHandler::HandleRequest"};
};

RegistrationHandler::RegistrationHandler(
    const components::ComponentConfig &config,
    const components::ComponentContext &context)
    : HttpHandlerBase(config, context),
      sqlite_client_(
          context.FindComponent<components::SQLite>("sqlitedb").GetClient()) {};

/*****************
 * LOGIN_HANDLER *
 *****************/

SessionTokens GenerateSessionTokens() {
    constexpr size_t kTokenSize = 32;
    std::string random_bytes = userver::crypto::GenerateRandomBlock(kTokenSize);

    std::string raw_token =
        userver::crypto::base64::Base64UrlEncode(random_bytes);
    std::string jti = userver::crypto::hash::Sha256(raw_token);

    return {raw_token, jti};
}

LoginHandler::LoginHandler(const components::ComponentConfig &config,
                           const components::ComponentContext &context)
    : HttpHandlerBase(config, context),
      sqlite_client_(
          context.FindComponent<components::SQLite>("sqlitedb").GetClient()) {};

/*
 * @brief returns Auth token if exists
 * @param {$1} jti token
 * @retval {jti}
 */
inline constexpr std::string_view CheckAuthTokenByJti = R"~(
    SELECT tok.jti
    FROM auth_tokens tok
    WHERE tok.jti = $1
        AND tok.expires_at > CURRENT_TIMESTAMP
        AND tok.revoked_at IS NULL
)~";
/*
 * @brief returns Auth token if exists
 * @param {$1} jti token
 * @retval {user_id} INTEGER
 */
inline constexpr std::string_view GetUidByJti = R"~(
    SELECT tok.user_id
    FROM auth_tokens tok
    WHERE tok.user_id = $1
)~";
/*
 * @brief adds auth token to table with expire time +30 days
 * @param {$1} jti token
 * @param {$2} user_id
 */
inline constexpr std::string_view AddAuthToken = R"~(
    INSERT INTO auth_tokens(jti, user_id, expires_at)
    VALUES ($1, $2, DATETIME(CURRENT_TIMESTAMP, '+30 days'))
)~";
/*
 * @brief updates expire date of token
 * @param {$1} jti token
 */
inline constexpr std::string_view UpdateAuthToken = R"~(
    UPDATE auth_tokens
    SET expires_at = DATETIME(CURRENT_TIMESTAMP, '+30 days')
    WHERE jti = $1
        AND revoked_at IS NULL;
)~";
/*
 * @brief returns passwd_hash of user from nickname
 * @param {$1} username
 * @retval {password_hash}
 */
inline constexpr std::string_view LoginQueryNick = R"~(
    SELECT c.password_hash, c.user_id, u.username
    FROM users u
    JOIN user_credentials c ON u.id = c.user_id
    WHERE u.username = $1
)~";
/*
 * @brief returns passwd_hash of user from email
 * @param {$1} email
 * @retval {password_hash}
 */
inline constexpr std::string_view LoginQueryEmail = R"~(
    SELECT c.password_hash, c.user_id, u.username
    FROM users u
    JOIN user_credentials c ON u.id = c.user_id
    WHERE u.email = $1
)~";

bool LoginHandler::define_login_type_(const std::string &login) const {
    if (login.find('@') != std::string::npos)
        return 1;
    return 0;
}

LoginHandler::LoginStatus
LoginHandler::login_checker_(const std::string &login,
                             const std::string &passwd,
                             ScrabbleGame::RoomPlayer &player) const {
    storages::sqlite::ResultSet result =
        define_login_type_(login)
            ? sqlite_client_->Execute(
                  storages::sqlite::OperationType::kReadOnly,
                  LoginQueryEmail.data(), login)
            : sqlite_client_->Execute(
                  storages::sqlite::OperationType::kReadOnly,
                  LoginQueryNick.data(), login);
    std::optional<UserDBInfo> user_info =
        std::move(result).AsOptionalSingleRow<UserDBInfo>();
    if (!user_info)
        return LoginStatus::UserNotExists;
    bool login_success = VerifyPassword(passwd, user_info->passwd_hash);
    if (!login_success)
        return LoginStatus::PasswdIncorrect;
    player = {user_info->user_id, std::move(user_info->nick)};
    return LoginStatus::OK;
};

LoginHandler::LoginStatus
LoginHandler::get_token_for_client_(const int &user_id,
                                    std::string &raw_token) const {
    SessionTokens tokens = GenerateSessionTokens();

    storages::sqlite::ExecutionResult result =
        sqlite_client_
            ->Execute(storages::sqlite::OperationType::kReadWrite,
                      AddAuthToken.data(), tokens.jti, user_id)
            .AsExecutionResult();

    if (result.rows_affected == 0)
        return LoginStatus::InternalFailure;
    raw_token = std::move(tokens.raw_token);

    return LoginStatus::OK;
}

std::string
LoginHandler::HandleRequest(server::http::HttpRequest &request,
                            server::request::RequestContext &) const {
    request.GetHttpResponse().SetHeader(
        std::string{"Access-Control-Allow-Origin"},
        services::general::origins.data());

    formats::json::Value body_json{
        formats::json::FromString(request.RequestBody())};
    const std::string login = body_json["login"].As<std::string>();
    const std::string passwd = body_json["passwd"].As<std::string>();

    ScrabbleGame::RoomPlayer player;
    LoginStatus login_status = login_checker_(login, passwd, player);

    std::string raw_token_for_client;
    if (login_status == LoginStatus::OK) {
        login_status = get_token_for_client_(player.id, raw_token_for_client);
    }

    switch (login_status) {
    case LoginStatus::UserNotExists:
        request.SetResponseStatus(server::http::HttpStatus::kBadRequest);
        return {"UserNotExists"};
    case LoginStatus::PasswdIncorrect:
        request.SetResponseStatus(server::http::HttpStatus::kBadRequest);
        return {"PasswdIncorrect"};
    case LoginStatus::InternalFailure:
        request.SetResponseStatus(
            server::http::HttpStatus::InternalServerError);
        return {"InternalFailure"};
    case LoginStatus::OK:
        request.SetResponseStatus(server::http::HttpStatus::OK);
        // Keep the text token response compatible with existing clients.
        request.GetHttpResponse().SetHeader(std::string{"X-User-Nick"},
                                            player.nick);
        request.GetHttpResponse().SetHeader(
            std::string{"Access-Control-Expose-Headers"}, "X-User-Nick");
        break;
    }

    return raw_token_for_client;
}

/****************
 * GAME_HANDLER *
 ****************/

/*
 * @brief inserts new game in games
 * @param {user_id} of host user
 * @retval {id} new game id
 */
inline constexpr std::string_view SqlInsertNewGame = R"~(
    INSERT INTO games(host_user_id)
    VALUES ($1)
    RETURNING id
)~";
/*
 * @brief finds existing game hosted by user (if any)
 * @param {host_user_id} user id
 * @notes plain SELECT on purpose: a write (RETURNING) query matching
 *        0 rows was observed to never release the write connection,
 *        hanging every subsequent kReadWrite query forever
 * @retval {id} of the hosted game, if any
 */
inline constexpr std::string_view SqlSelectGameByHost = R"~(
    SELECT id
    FROM games
        WHERE host_user_id = $1
)~";
inline constexpr std::string_view SqlInsertNewUserInGame = R"~(
    INSERT INTO game_users(game_id, user_id)
    VALUES ($1, $2);
)~";
/*
 * @brief reeturns all games ids
 * @retval {id} game_id
 * @retval {host_user_id} id of host_user
 */
inline constexpr std::string_view SqlGetAllGames = R"~(
    SELECT id, host_user_id
    FROM games
)~";
inline constexpr std::string_view SqlPlayerByJti = R"~(
    SELECT u.id, u.username
    FROM auth_tokens t
    JOIN users u ON u.id = t.user_id
    WHERE t.jti = $1 AND t.expires_at > CURRENT_TIMESTAMP AND t.revoked_at IS NULL
)~";

ScrabbleGame::RoomPlayer
PlayerFromToken(const storages::sqlite::ClientPtr &client,
                const std::string &token) {
    const std::string jti = userver::crypto::hash::Sha256(token);
    auto player = client
                      ->Execute(storages::sqlite::OperationType::kReadOnly,
                                SqlPlayerByJti.data(), jti)
                      .AsOptionalSingleRow<ScrabbleGame::RoomPlayer>();
    if (!player)
        throw server::handlers::ClientError(
            server::handlers::ExternalBody{"invalid token from user"});
    return std::move(*player);
}

GameHandler::GameAction
GameHandler::from_string_GameAction(const std::string &str) const {
    if (str == "join") {
        return GameAction::join;
    } else if (str == "start") {
        return GameAction::start;
    } else if (str == "end") {
        return GameAction::end;
    } else if (str == "create") {
        return GameAction::create;
    } else if (str == "create-helper-field") {
        return GameAction::create_helper_field;
    } else if (str == "list-profiles") {
        return GameAction::list_profiles;
    } else if (str == "save-profile") {
        return GameAction::save_profile;
    } else if (str == "favorite-profile") {
        return GameAction::favorite_profile;
    } else if (str == "delete-profile") {
        return GameAction::delete_profile;
    } else if (str == "list-board-templates") {
        return GameAction::list_board_templates;
    } else if (str == "save-board-template") {
        return GameAction::save_board_template;
    } else if (str == "delete-board-template") {
        return GameAction::delete_board_template;
    } else if (str == "search-dictionary") {
        return GameAction::search_dictionary;
    } else if (str == "list-dictionaries") {
        return GameAction::list_dictionaries;
    } else if (str == "get-dictionary") {
        return GameAction::get_dictionary;
    } else if (str == "save-dictionary") {
        return GameAction::save_dictionary;
    } else if (str == "set-dictionary-word") {
        return GameAction::set_dictionary_word;
    } else if (str == "set-dictionary-rules") {
        return GameAction::set_dictionary_rules;
    } else if (str == "delete-dictionary") {
        return GameAction::delete_dictionary;
    } else if (str == "list") {
        return GameAction::list;
    }
    throw server::handlers::ClientError(
        server::handlers::ExternalBody{"invalid gameAction"});
}

yaml_config::Schema GameHandler::GetStaticConfigSchema() {
    return yaml_config::MergeSchemas<HttpHandlerBase>(R"(
type: object
description: Game lobby and room creation
additionalProperties: false
properties:
    dictionary-path:
        type: string
        description: Path to the read-only OpenCorpora SQLite database
)");
}

GameHandler::GameHandler(const components::ComponentConfig &config,
                         const components::ComponentContext &context)
    : HttpHandlerBase(config, context),
      sqlite_client_(
          context.FindComponent<components::SQLite>("sqlitedb").GetClient()),
      game_storage_client_(
          context.FindComponent<ScrabbleGame::StorageComponent>("game_storage")
              .GetStorage()),
      word_checker_(engine::AsyncNoSpan(
                        context.GetTaskProcessor("fs-task-processor"),
                        [path = config["dictionary-path"].As<std::string>()] {
                            return scrabble::dictionary::WordChecker{
                                scrabble::dictionary::Dictionary{path}};
                        })
                        .Get()) {}

std::string GameHandler::create_game_(server::http::HttpRequest &request,
                                      const ScrabbleGame::RoomPlayer &host,
                                      ScrabbleGame::GameSettings settings,
                                      bool show_drafts,
                                      GameDictionary dictionary) const {
    const int user_id = host.id;
    ScrabbleGame::ScrabbleGame game(std::move(dictionary.checker), std::move(settings));
    LOG_DEBUG() << "create_game_: before select";
    // deleting game if already exists
    storages::sqlite::ResultSet select_result =
        sqlite_client_->Execute(storages::sqlite::OperationType::kReadOnly,
                                SqlSelectGameByHost.data(), user_id);
    LOG_DEBUG() << "create_game_: after select execute";
    std::optional<uint64_t> game_id =
        std::move(select_result).AsOptionalSingleField<uint64_t>();
    LOG_DEBUG() << "create_game_: after select field extract, had_game="
                << (bool)game_id;
    if (game_id) {
        if (auto room = game_storage_client_->get_game_room(*game_id)) {
            room->close_if_host(user_id);
        } else {
            // A server restart can leave an orphaned SQLite row without a game.
            sqlite_client_->Execute(storages::sqlite::OperationType::kReadWrite,
                                    "DELETE FROM games WHERE id = $1 AND host_user_id = $2",
                                    *game_id, user_id);
        }
    }
    LOG_DEBUG() << "create_game_: before insert";

    storages::sqlite::ResultSet result =
        sqlite_client_->Execute(storages::sqlite::OperationType::kReadWrite,
                                SqlInsertNewGame.data(), user_id);
    LOG_DEBUG() << "create_game_: after insert execute";
    const int new_game_id = std::move(result).AsSingleField<int>();
    LOG_DEBUG() << "create_game_: after insert field extract, new_game_id="
                << new_game_id;

    // The room may outlive this HTTP request. A weak reference avoids a
    // cycle between storage and its rooms, including games closed over WS.
    auto on_close = [db = sqlite_client_, storage = std::weak_ptr{game_storage_client_},
                     new_game_id, user_id](const ScrabbleGame::GameState &state,
                                           const ScrabbleGame::GameResult &result) {
        ArchiveGame(db, new_game_id, user_id, state, result);
        if (auto rooms = storage.lock())
            rooms->remove_room(new_game_id);
    };
    game_storage_client_->new_room(std::make_shared<ScrabbleGame::GameRoom>(
        new_game_id, host, std::move(game), show_drafts, std::move(dictionary.name),
        std::move(on_close)));
    LOG_DEBUG() << "create_game_: done";

    request.SetResponseStatus(server::http::HttpStatus::OK);
    return std::to_string(new_game_id);
}

std::string GameHandler::join_game_(server::http::HttpRequest &request,
                                    const ScrabbleGame::RoomPlayer &player) const {
    const auto json = formats::json::FromString(request.RequestBody());
    const int game_id = json["game_id"].As<int>();
    auto game = game_storage_client_->get_game_room(game_id);
    if (!game)
        throw server::handlers::ClientError{
            server::handlers::ExternalBody{"Game is no longer available"}};

    const bool joined = game->join(player, [&] {
        sqlite_client_->Execute(storages::sqlite::OperationType::kReadWrite,
                                SqlInsertNewUserInGame.data(), game_id, player.id);
    });
    if (!joined)
        throw server::handlers::ClientError{
            server::handlers::ExternalBody{"Game is full"}};

    request.SetResponseStatus(server::http::HttpStatus::OK);
    return std::to_string(game_id);
}

std::string GameHandler::start_game_(server::http::HttpRequest &request,
                                     const int &user_id) const {
    LOG_DEBUG() << "Starting new Game";
    formats::json::Value json =
        userver::formats::json::FromString(request.RequestBody());
    const int game_id = json["game_id"].As<int>();

    std::shared_ptr<ScrabbleGame::GameRoom> game =
        game_storage_client_->get_game_room(game_id);

    using StartResult = ScrabbleGame::GameRoom::StartResult;
    const auto result = game ? game->start(user_id) : StartResult::not_ready;
    if (result == StartResult::not_host)
        throw server::handlers::ClientError{
            server::handlers::ExternalBody{"User is not host"}};
    if (result == StartResult::not_ready)
        throw server::handlers::ClientError{
            server::handlers::ExternalBody{"Game is not ready to start"}};

    request.SetResponseStatus(server::http::HttpStatus::OK);
    return std::to_string(game_id);
}

std::string GameHandler::end_game_(server::http::HttpRequest &request,
                                   const int &user_id) const {
    formats::json::Value json =
        userver::formats::json::FromString(request.RequestBody());
    const int game_id = json["game_id"].As<int>();

    auto room = game_storage_client_->get_game_room(game_id);
    if (!room || !room->close_if_host(user_id)) {
        request.SetResponseStatus(server::http::HttpStatus::kBadRequest);
        return "User is not host";
    }

    request.SetResponseStatus(server::http::HttpStatus::OK);
    return std::to_string(game_id);
}

/*
 * @brief returns info about games for list of games
 * @retval {game_id}
 * @retval {host_user_name}
 * @retval {num_of_users}
 */
inline constexpr std::string_view sqlReturnGamesInfo = R"~(
    WITH game_players_count AS (
        SELECT 
            g.id AS game_id,
            1 + COUNT(gu.user_id) AS player_count
        FROM games g
        LEFT JOIN game_users gu ON gu.game_id = g.id
        GROUP BY g.id
    )
    SELECT
        g.id as game_id,
        u.display_name as host_user_name,
        gpc.player_count as num_of_users
    FROM games g
    JOIN users u ON g.host_user_id = u.id
    JOIN game_players_count gpc ON g.id = gpc.game_id
)~";

std::vector<GameHandler::GameInfo> GameHandler::list_games_helper_() const {
    storages::sqlite::ResultSet result = sqlite_client_->Execute(
        userver::storages::sqlite::OperationType::kReadOnly,
        sqlReturnGamesInfo.data());
    return std::move(result).AsVector<GameInfo>();
}

std::string GameHandler::list_games_(server::http::HttpRequest &request) const {
    // TODO: move this function from sql to game_storage_client_
    std::vector<GameInfo> list_games_info = list_games_helper_();
    formats::json::ValueBuilder json_vb;
    json_vb["game_info_list"].Resize(0);

    for (const auto &game_info : list_games_info) {
        // SQLite survives a container restart, but active rooms live in memory.
        auto room = game_storage_client_->get_game_room(game_info.game_id);
        if (!room)
            continue;
        formats::json::ValueBuilder vb_game_info;
        vb_game_info["game_id"] = game_info.game_id;
        vb_game_info["host_user_name"] = game_info.host_user_name;
        vb_game_info["num_of_users"] = game_info.num_of_users;
        vb_game_info["player_count"] = room->player_count();
        vb_game_info["width"] = room->width();
        vb_game_info["height"] = room->height();
        vb_game_info["hand_size"] = room->hand_size();
        vb_game_info["joker_scoring"] = room->joker_scoring();
        vb_game_info["show_drafts"] = room->show_drafts();
        if (!room->dictionary_name().empty())
            vb_game_info["dictionary_name"] = room->dictionary_name();
        json_vb["game_info_list"].PushBack(std::move(vb_game_info));
    }

    request.SetResponseStatus(server::http::HttpStatus::OK);
    return formats::json::ToStableString(json_vb.ExtractValue());
}

std::string
GameHandler::HandleRequest(server::http::HttpRequest &request,
                           server::request::RequestContext &) const {
    request.GetHttpResponse().SetHeader(
        std::string{"Access-Control-Allow-Origin"},
        services::general::origins.data());

    formats::json::Value json =
        userver::formats::json::FromString(request.RequestBody());
    const std::string action = json["action"].As<std::string>();
    const auto player =
        PlayerFromToken(sqlite_client_, json["token"].As<std::string>());

    LOG_DEBUG() << "action = " << action;
    LOG_DEBUG() << "user_id = " << player.id;

    const GameProfiles profiles{sqlite_client_, player.id};
    const BoardTemplates boards{sqlite_client_, player.id};
    const CustomDictionaries dictionaries{sqlite_client_, player.id, word_checker_};
    const auto respond = [&request](const formats::json::Value &value) {
        request.GetHttpResponse().SetContentType(
            userver::http::content_type::kApplicationJson);
        return formats::json::ToStableString(value);
    };
    switch (from_string_GameAction(action)) {
    case GameAction::create: {
        // Validate all settings before replacing the host's room.
        const auto visibility = json["show_drafts"];
        if (!visibility.IsMissing() && !visibility.IsBool())
            throw server::handlers::ClientError{
                server::handlers::ExternalBody{"Invalid draft visibility"}};
        return create_game_(request, player, profiles.ForGame(json),
                            visibility.As<bool>(false), dictionaries.ForGame(json));
    }
    case GameAction::create_helper_field:
        return respond(FieldJson(ReadDefaultField(json)).ExtractValue());
    case GameAction::list_profiles:
        return respond(profiles.List());
    case GameAction::save_profile:
        return respond(profiles.List(profiles.Save(json)));
    case GameAction::favorite_profile:
        profiles.SetFavorite(json);
        return respond(profiles.List());
    case GameAction::delete_profile:
        profiles.Delete(json);
        return respond(profiles.List());
    case GameAction::list_board_templates:
        return respond(boards.List());
    case GameAction::save_board_template:
        return respond(boards.List(boards.Save(json)));
    case GameAction::delete_board_template:
        boards.Delete(json);
        return respond(boards.List());
    case GameAction::search_dictionary:
        return respond(dictionaries.Search(json));
    case GameAction::list_dictionaries:
        return respond(dictionaries.List());
    case GameAction::get_dictionary:
        return respond(dictionaries.Get(json));
    case GameAction::save_dictionary:
        return respond(dictionaries.List(dictionaries.Save(json)));
    case GameAction::set_dictionary_word:
        return respond(dictionaries.SetWord(json));
    case GameAction::set_dictionary_rules:
        return respond(dictionaries.SetRules(json));
    case GameAction::delete_dictionary:
        dictionaries.Delete(json);
        return respond(dictionaries.List());
    case GameAction::join:
        return join_game_(request, player);
    case GameAction::start:
        return start_game_(request, player.id);
    case GameAction::end:
        return end_game_(request, player.id);
    case GameAction::list:
        return list_games_(request);
    }
    throw server::handlers::ClientError(
        server::handlers::ExternalBody{"InvalidAction"});
}

} // namespace services::http
