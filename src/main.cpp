#include "api/Cors.hpp"
#include "api/http_handlers.hpp"
#include "api/profile.hpp"
#include "api/websocket.hpp"
#include "session/GameStorage.hpp"
#include <userver/clients/dns/component.hpp>
#include <userver/server/handlers/ping.hpp>
#include <userver/testsuite/testsuite_support.hpp>
#include <userver/utils/daemon_run.hpp>
// #include <userver/formats/json/value.hpp>
// #include <userver/formats/json.hpp>

using namespace userver;

/// [Websocket service sample - main]
int main(int argc, char *argv[]) {
    const auto component_list =
        components::MinimalServerComponentList()
            .Append<server::handlers::Ping>()
            .Append<services::websocket::WebsocketsHandler>()
            .Append<services::http::GameHandler>()
            .Append<services::http::ProfileHandler>()
            .Append<services::http::LoginHandler>()
            .Append<services::http::RegistrationHandler>()
            .Append<services::cors::CorsHandler>()
            .Append<components::SQLite>("sqlitedb")
            .Append<ScrabbleGame::StorageComponent>()
            .Append<components::TestsuiteSupport>()
            .Append<clients::dns::Component>();
    return utils::DaemonMain(argc, argv, component_list);
}

/// [Websocket service sample - main]
