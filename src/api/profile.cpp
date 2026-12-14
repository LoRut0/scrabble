#include "profile.hpp"
#include "http_handlers.hpp"

#include <cstdint>
#include <stdexcept>
#include <userver/components/component_config.hpp>
#include <userver/components/component_context.hpp>
#include <userver/formats/json/exception.hpp>
#include <userver/formats/json/serialize.hpp>
#include <userver/http/content_type.hpp>
#include <userver/storages/sqlite/component.hpp>
#include <userver/storages/sqlite/execution_result.hpp>
#include <userver/storages/sqlite/options.hpp>
#include <userver/storages/sqlite/result_set.hpp>
#include <userver/storages/sqlite/transaction.hpp>
#include <utility>
#include <vector>

namespace services::http {
using namespace userver;
namespace {

constexpr int kPageSize = 10;

struct Summary {
    std::string created_at;
    int64_t games_played;
    int64_t wins;
    int64_t losses;
    int64_t draws;
    double win_rate;
    double average_score;
    int best_score;
    int64_t total_points;
};

struct HistoryRow {
    int64_t game_id;
    std::string finished_at;
    int score;
    int place;
    std::string outcome;
    std::string reason;
    int surrendered;
    std::string opponent_nick;
    int opponent_score;
    int opponent_surrendered;
};

constexpr auto kSummary = R"(
    SELECT strftime('%Y-%m-%dT%H:%M:%SZ', u.created_at), COUNT(p.game_id),
           COUNT(*) FILTER (WHERE p.outcome = 'win'),
           COUNT(*) FILTER (WHERE p.outcome = 'loss'),
           COUNT(*) FILTER (WHERE p.outcome = 'draw'),
           COALESCE(ROUND(100.0 * AVG(p.outcome = 'win'), 2), 0.0),
           COALESCE(ROUND(AVG(p.score), 2), 0.0),
           COALESCE(MAX(p.score), 0), COALESCE(SUM(p.score), 0)
    FROM users u LEFT JOIN completed_game_players p
        ON p.user_id = u.id AND p.outcome <> 'force_ended'
    WHERE u.id = $1
    GROUP BY u.id
)";

// Limit games before expanding each one into its opponents. A game ID breaks
// ties when multiple rooms finish in the same second.
constexpr auto kHistory = R"(
    WITH page AS (
        SELECT g.game_id, g.finished_at, g.reason, p.score, p.place, p.outcome, p.surrendered
        FROM completed_game_players p JOIN completed_games g USING (game_id)
        WHERE p.user_id = $1
          AND ($2 = 0 OR (g.finished_at, g.game_id) < ($3, $2))
        ORDER BY g.finished_at DESC, g.game_id DESC LIMIT $4
    )
    SELECT page.game_id, strftime('%Y-%m-%dT%H:%M:%SZ', page.finished_at),
           page.score, COALESCE(page.place, 0), page.outcome,
           COALESCE(page.reason, ''), page.surrendered,
           COALESCE(u.username, ''), COALESCE(opponent.score, 0), COALESCE(opponent.surrendered, 0)
    FROM page
    LEFT JOIN completed_game_players opponent
        ON opponent.game_id = page.game_id AND opponent.user_id <> $1
    LEFT JOIN users u ON u.id = opponent.user_id
    ORDER BY page.finished_at DESC, page.game_id DESC, opponent.place, opponent.score DESC, u.id
)";

[[noreturn]] void InvalidCursor() {
    throw server::handlers::ClientError{
        server::handlers::ExternalBody{"Invalid history cursor"}};
}

std::vector<HistoryRow> ReadHistory(storages::sqlite::Transaction &tx,
                                    int user_id,
                                    const formats::json::Value &cursor) {
    int64_t before_id = 0;
    std::string before_time;
    if (!cursor.IsMissing()) {
        if (!cursor.IsInt64() || cursor.As<int64_t>() <= 0)
            InvalidCursor();
        before_id = cursor.As<int64_t>();
        const auto timestamp =
            tx.Execute("SELECT g.finished_at FROM completed_game_players p "
                       "JOIN completed_games g USING (game_id) "
                       "WHERE p.user_id = $1 AND p.game_id = $2",
                       user_id, before_id)
                .AsOptionalSingleField<std::string>();
        if (!timestamp)
            InvalidCursor();
        before_time = *timestamp;
    }
    return tx.Execute(kHistory, user_id, before_id, before_time, kPageSize + 1)
        .AsVector<HistoryRow>();
}

void AppendHistory(formats::json::ValueBuilder &result,
                   const std::vector<HistoryRow> &rows) {
    result["recent_games"].Resize(0);
    auto row = rows.begin();
    for (int i = 0; i < kPageSize && row != rows.end(); ++i) {
        formats::json::ValueBuilder game;
        const auto id = row->game_id;
        game["game_id"] = id;
        game["finished_at"] = row->finished_at;
        game["score"] = row->score;
        if (row->place)
            game["place"] = row->place;
        else
            game["place"] = nullptr;
        game["outcome"] = row->outcome;
        if (!row->reason.empty())
            game["reason"] = row->reason;
        if (row->surrendered)
            game["surrendered"] = true;
        game["opponents"].Resize(0);
        do {
            // A deleted account must not remove this game from the page.
            if (!row->opponent_nick.empty()) {
                formats::json::ValueBuilder opponent;
                opponent["nick"] = row->opponent_nick;
                opponent["score"] = row->opponent_score;
                if (row->opponent_surrendered)
                    opponent["surrendered"] = true;
                game["opponents"].PushBack(std::move(opponent));
            }
            ++row;
        } while (row != rows.end() && row->game_id == id);
        result["recent_games"].PushBack(std::move(game));
    }
    result["has_more"] = row != rows.end();
}

} // namespace

void ArchiveGame(const storages::sqlite::ClientPtr &db, int game_id, int host_id,
                 const ScrabbleGame::GameState &state,
                 const ScrabbleGame::GameResult &result) {
    auto tx = db->Begin(storages::sqlite::OperationType::kReadWrite,
                        storages::sqlite::settings::TransactionOptions{});
    const auto deleted =
        tx.Execute("DELETE FROM games WHERE id = $1 AND host_user_id = $2",
                   game_id, host_id).AsExecutionResult();
    if (!deleted.rows_affected)
        throw std::runtime_error("Missing room during game completion");

    // Closing a lobby produces no history. A started game can legitimately
    // finish at zero points, even if nobody has submitted a word.
    if (!state.players.empty()) {
        tx.Execute(R"(
            INSERT INTO completed_games (game_id, player_count, board_width, board_height, reason)
            VALUES ($1, $2, $3, $4, $5)
        )",
                   game_id, static_cast<int>(state.players.size()),
                   static_cast<int>(state.board_prices.size()),
                   static_cast<int>(state.board_prices.front().size()),
                   result.reason).AsExecutionResult();
        for (size_t i = 0; i < state.players.size(); ++i) {
            const auto &player = state.playersState[i];
            const auto &ranking = result.players[i];
            tx.Execute(R"(
                INSERT INTO completed_game_players (game_id, user_id, score, place, outcome, surrendered)
                VALUES ($1, $2, $3, NULLIF($4, 0), $5, $6)
            )",
                       game_id, state.players[i], player.score, ranking.place,
                       ranking.outcome, static_cast<int>(player.surrendered))
                .AsExecutionResult();
        }
    }
    tx.Commit();
}

ProfileHandler::ProfileHandler(const components::ComponentConfig &config,
                               const components::ComponentContext &context)
    : HttpHandlerBase(config, context),
      sqlite_client_(
          context.FindComponent<components::SQLite>("sqlitedb").GetClient()) {}

std::string
ProfileHandler::HandleRequest(server::http::HttpRequest &request,
                              server::request::RequestContext &) const {
    auto &response = request.GetHttpResponse();
    response.SetHeader(std::string{"Access-Control-Allow-Origin"},
                       services::general::origins.data());
    response.SetHeader(std::string{"Cache-Control"}, "no-store");
    formats::json::Value body;
    try {
        body = formats::json::FromString(request.RequestBody());
    } catch (const formats::json::Exception &) {
        throw server::handlers::ClientError{
            server::handlers::ExternalBody{"Invalid JSON"}};
    }
    if (!body.IsObject() || !body["token"].IsString())
        throw server::handlers::ClientError{
            server::handlers::ExternalBody{"invalid token from user"}};
    const auto player =
        PlayerFromToken(sqlite_client_, body["token"].As<std::string>());

    // Both queries must include the same set of completed games, even if a
    // host finishes another room while this request is in flight.
    auto tx =
        sqlite_client_->Begin(storages::sqlite::OperationType::kReadOnly,
                              storages::sqlite::settings::TransactionOptions{});
    const auto summary = tx.Execute(kSummary, player.id).AsSingleRow<Summary>();
    const auto rows = ReadHistory(tx, player.id, body["before_game_id"]);
    tx.Commit();

    formats::json::ValueBuilder result;
    result["user"]["id"] = player.id;
    result["user"]["nick"] = player.nick;
    result["user"]["created_at"] = summary.created_at;
    result["statistics"]["games_played"] = summary.games_played;
    result["statistics"]["wins"] = summary.wins;
    result["statistics"]["losses"] = summary.losses;
    result["statistics"]["draws"] = summary.draws;
    result["statistics"]["win_rate"] = summary.win_rate;
    result["statistics"]["average_score"] = summary.average_score;
    result["statistics"]["best_score"] = summary.best_score;
    result["statistics"]["total_points"] = summary.total_points;
    AppendHistory(result, rows);
    response.SetContentType(userver::http::content_type::kApplicationJson);
    return formats::json::ToStableString(result.ExtractValue());
}

} // namespace services::http
