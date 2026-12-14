#include "websocket.hpp"
#include <chrono>
#include <optional>
#include <string_view>
#include <userver/crypto/hash.hpp>
#include <userver/engine/task/cancel.hpp>
#include <userver/formats/json/exception.hpp>
#include <userver/formats/json/serialize.hpp>
#include <userver/server/websocket/server.hpp>
#include <userver/storages/sqlite/result_set.hpp>
#include <userver/utils/scope_guard.hpp>

namespace services::websocket {

namespace {
constexpr std::string_view SqlUserIdByJti = R"~(
    SELECT user_id
    FROM auth_tokens
    WHERE jti = $1 AND expires_at > CURRENT_TIMESTAMP AND revoked_at IS NULL
)~";
} // namespace

WebsocketsHandler::WebsocketsHandler(
    const components::ComponentConfig &config,
    const components::ComponentContext &context)
    : server::websocket::WebsocketHandlerBase(config, context),
      sqlite_client_(
          context.FindComponent<components::SQLite>("sqlitedb").GetClient()),
      game_storage_client_(
          context.FindComponent<ScrabbleGame::StorageComponent>("game_storage")
              .GetStorage()) {}

void WebsocketsHandler::Handle(server::websocket::WebSocketConnection &chat,
                               server::request::RequestContext &) const {
    using server::websocket::CloseStatus;
    using server::websocket::Message;

    try {
        Message first;
        chat.Recv(first);
        if (first.close_status) {
            chat.Close(*first.close_status);
            return;
        }
        const auto auth = formats::json::FromString(first.data);
        const auto jti = crypto::hash::Sha256(auth["token"].As<std::string>());
        const auto user_id =
            sqlite_client_
                ->Execute(storages::sqlite::OperationType::kReadOnly,
                          SqlUserIdByJti.data(), jti)
                .AsOptionalSingleField<int>();
        const auto game = game_storage_client_->get_game_room(
            auth["game_id"].As<u_int64_t>());
        const auto session = game && user_id ? game->connect(*user_id) : nullptr;
        if (!session) {
            chat.Close(CloseStatus::kPolicyViolation);
            return;
        }

        // Even a failed send, abrupt disconnect or task cancellation must
        // detach this socket. A newer connection may already own the seat.
        const utils::ScopeGuard detach{[&] { game->disconnect(session); }};
        while (!session->closed()) {
            engine::current_task::CancellationPoint();
            Message msg;
            if (chat.TryRecv(msg)) {
                if (msg.close_status) {
                    chat.Close(*msg.close_status);
                    return;
                }
                game->receive_message(session, msg.data);
            }

            // Only this coroutine touches chat. Outgoing frames wake it
            // immediately, and idle sockets poll for input at most 100 ms later.
            auto reply = session->pop_wait_for(std::chrono::milliseconds(100));
            if (!reply.empty())
                chat.SendText(reply);
        }
        // A finished room sends its result before closing. A replaced
        // connection simply closes without a final message.
        chat.Close(CloseStatus::kNormal);
    } catch (const formats::json::Exception &) {
        chat.Close(CloseStatus::kBadMessageData);
    }
}

} // namespace services::websocket
