#pragma once

#include "session/GameRoom.hpp"
#include <string>
#include <string_view>
#include <userver/server/handlers/http_handler_base.hpp>
#include <userver/storages/sqlite/client.hpp>

namespace services::http {

void ArchiveGame(const userver::storages::sqlite::ClientPtr &db, int game_id,
                 int host_id, const ScrabbleGame::GameState &state,
                 const ScrabbleGame::GameResult &result);

class ProfileHandler final : public userver::server::handlers::HttpHandlerBase {
  public:
    static constexpr std::string_view kName = "http-profile_handler";

    ProfileHandler(const userver::components::ComponentConfig &config,
                   const userver::components::ComponentContext &context);

    std::string
    HandleRequest(userver::server::http::HttpRequest &request,
                  userver::server::request::RequestContext &) const override;

  private:
    userver::storages::sqlite::ClientPtr sqlite_client_;
};

} // namespace services::http
