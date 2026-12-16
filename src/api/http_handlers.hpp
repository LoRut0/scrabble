#pragma once
#include <string_view>
#include <userver/components/minimal_server_component_list.hpp>
#include <userver/formats/json/value.hpp>
#include <userver/formats/json/value_builder.hpp>
#include <userver/server/handlers/exceptions.hpp>
#include <userver/server/handlers/http_handler_base.hpp>
#include <userver/server/websocket/websocket_handler.hpp>

#include <userver/storages/sqlite/client.hpp>
#include <userver/storages/sqlite/component.hpp>
#include <userver/storages/sqlite/operation_types.hpp>

//?
#include <userver/storages/secdist/component.hpp>
#include <userver/storages/secdist/provider_component.hpp>

#include <userver/logging/log.hpp>

#include "dictionary/Dictionary.hpp"
#include "session/GameStorage.hpp"

using namespace userver;

namespace services::general {

// for http headers
constexpr static std::string_view origins = "*";

} // namespace services::general

namespace services::http {

bool VerifyPassword(const std::string &password,
                    const std::string &stored_hash);
std::string HashPassword(const std::string &password);

class RegistrationHandler final : public server::handlers::HttpHandlerBase {
  public:
    // `kName` is used as the component name in static config
    static constexpr std::string_view kName = "http-registration_handler";

    // Component is valid after construction and is able to accept requests
    using HttpHandlerBase::HttpHandlerBase;

    RegistrationHandler(const components::ComponentConfig &config,
                        const components::ComponentContext &context);

    std::string HandleRequest(server::http::HttpRequest &request,
                              server::request::RequestContext &) const override;

  private:
    enum class RegistrationStatus {
        OK,
        InternalFailure,
        UserExists,
        NicknameExists
    };
    storages::sqlite::ClientPtr sqlite_client_;

    bool nick_check_(const std::string &nick) const;
    bool email_check_(const std::string &email) const;

    RegistrationStatus register_new_user_(const std::string &email,
                                          const std::string &passwd,
                                          const std::string &nick) const;
};

struct SessionTokens {
    std::string raw_token;
    std::string jti;
};

SessionTokens GenerateSessionTokens();

ScrabbleGame::RoomPlayer PlayerFromToken(const storages::sqlite::ClientPtr &client,
                                        const std::string &token);

class LoginHandler final : public server::handlers::HttpHandlerBase {
  public:
    // `kName` is used as the component name in static config
    static constexpr std::string_view kName = "http-login_handler";

    // Component is valid after construction and is able to accept requests
    using HttpHandlerBase::HttpHandlerBase;

    LoginHandler(const components::ComponentConfig &config,
                 const components::ComponentContext &context);

    /*
     * @returns {raw_token_for_client}
     */
    std::string HandleRequest(server::http::HttpRequest &request,
                              server::request::RequestContext &) const override;

  private:
    enum class LoginStatus {
        OK,
        InternalFailure,
        UserNotExists,
        PasswdIncorrect
    };
    struct UserDBInfo {
        std::string passwd_hash;
        int user_id;
        std::string nick;
    };
    storages::sqlite::ClientPtr sqlite_client_;

    LoginStatus login_checker_(const std::string &login,
                               const std::string &passwd,
                               ScrabbleGame::RoomPlayer &player) const;
    /*
     * @brief defines if user submited email or nickname
     *
     * @retval {1} Email
     * @retval {0} Nickname
     */
    bool define_login_type_(const std::string &login) const;

    LoginStatus get_token_for_client_(const int &user_id,
                                      std::string &raw_token) const;
};

struct GameDictionary;

class GameHandler final : public server::handlers::HttpHandlerBase {
  public:
    // `kName` is used as the component name in static config
    static constexpr std::string_view kName = "http-game_handler";

    // Component is valid after construction and is able to accept requests
    using HttpHandlerBase::HttpHandlerBase;

    GameHandler(const components::ComponentConfig &config,
                const components::ComponentContext &context);
    static yaml_config::Schema GetStaticConfigSchema();

    std::string HandleRequest(server::http::HttpRequest &request,
                              server::request::RequestContext &) const override;

  private:
    enum class GameAction {
        join, create, create_helper_field, end, start, list,
        list_profiles, save_profile, favorite_profile, delete_profile,
        list_board_templates, save_board_template, delete_board_template,
        search_dictionary, list_dictionaries, get_dictionary,
        save_dictionary, set_dictionary_word, set_dictionary_rules, delete_dictionary
    };
    GameAction from_string_GameAction(const std::string &str) const;

    /*
     * @brief creates new game with current user as host
     * @param {"token"} user token
     * @returns new game id in body
     */
    std::string create_game_(server::http::HttpRequest &request,
                             const ScrabbleGame::RoomPlayer &host,
                             ScrabbleGame::GameSettings settings,
                             bool show_drafts, GameDictionary dictionary) const;
    /*
     * @brief adds user to game players
     * @param {"token"} user token
     * @param {"game_id"} game to join
     * @returns {"game_id"} of joined game or {} if error
     */
    std::string join_game_(server::http::HttpRequest &request,
                           const ScrabbleGame::RoomPlayer &player) const;
    /*
     * @brief starts game that user is hosting
     * @param {"token"} user token
     * @param {"game_id"} game that is hosted by user
     * @returns game id in body
     */
    std::string start_game_(server::http::HttpRequest &request,
                            const int &user_id) const;
    /*
     * @brief game with current user as host
     * @param {"token"} user token
     * @param {"game_id"}
     * @returns deleted {game_id} or {} if no game were deleted
     */
    std::string end_game_(server::http::HttpRequest &request,
                          const int &user_id) const;
    struct GameInfo {
        int game_id;
        std::string host_user_name;
        int num_of_users;
    };
    /*
     * @brief returns list of all games
     * @param {"token"} user token
     * @returns json with list of games
     */
    std::string list_games_(server::http::HttpRequest &request) const;
    /*
     * @brief helper function for list_games_
     * @returns vector with info about game servers
     */
    std::vector<GameInfo> list_games_helper_() const;

    storages::sqlite::ClientPtr sqlite_client_;

    std::shared_ptr<ScrabbleGame::StorageClient> game_storage_client_;
    const scrabble::dictionary::WordChecker word_checker_;
};

} // namespace services::http
