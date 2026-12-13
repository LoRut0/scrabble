#pragma once
#include "session/GameStorage.hpp"
#include <userver/server/websocket/websocket_handler.hpp>
#include <userver/storages/sqlite/client.hpp>
#include <userver/storages/sqlite/component.hpp>
#include <userver/storages/sqlite/operation_types.hpp>

namespace services::websocket {

using namespace userver;

class WebsocketsHandler final : public server::websocket::WebsocketHandlerBase {
  public:
    // `kName` is used as the component name in static config
    static constexpr std::string_view kName = "websocket-handler";

    WebsocketsHandler(const components::ComponentConfig &config,
                      const components::ComponentContext &context);

    // Component is valid after construction and is able to accept requests
    using WebsocketHandlerBase::WebsocketHandlerBase;

    void Handle(server::websocket::WebSocketConnection &chat,
                server::request::RequestContext &) const override;

  private:
    std::vector<int> sql_ongoing_get_all() const;
    std::string sql_ongoing_new() const;
    int64_t sql_ongoing_delete(std::string_view key) const;

    storages::sqlite::ClientPtr sqlite_client_;

    std::shared_ptr<ScrabbleGame::StorageClient> game_storage_client_;
};

} // namespace services::websocket
