#include "GameRoom.hpp"
#include "api/field_json.hpp"
#include "utils/utils.hpp"
#include <algorithm>
#include <stdexcept>
#include <utility>
#include <userver/formats/parse/common_containers.hpp>
#include <userver/logging/log.hpp>

namespace ScrabbleGame {
using namespace userver;

namespace {

std::string ReasonName(EndReason reason) {
    switch (reason) {
    case EndReason::Passes:
        return "passes";
    case EndReason::EmptyBag:
        return "empty_bag";
    case EndReason::LastPlayer:
        return "last_player";
    case EndReason::ForceEnded:
        return "force_ended";
    }
    throw std::logic_error("Unknown game ending");
}

} // namespace

GameRoom::PlayerAction GameRoom::from_string(const std::string &str) {
    if (str == "place") {
        return PlayerAction::place;
    } else if (str == "change") {
        return PlayerAction::change;
    } else if (str == "pass") {
        return PlayerAction::pass;
    } else if (str == "submit") {
        return PlayerAction::submit;
    } else if (str == "surrender") {
        return PlayerAction::surrender;
    } else if (str == "end") {
        return PlayerAction::end;
    } else if (str == "state") {
        return PlayerAction::state;
    }
    return PlayerAction::state;
}

GameRoom::GameRoom(u_int64_t game_id, const RoomPlayer &host, ScrabbleGame &&game,
                   OnClose on_close)
    : game_id_{game_id}, game_(std::move(game)), on_close_(std::move(on_close)),
      players_{host} {}

u_int64_t GameRoom::game_id() const { return game_id_; }

bool GameRoom::has_player(int user_id) const {
    return std::ranges::find(players_, user_id, &RoomPlayer::id) != players_.end();
}

bool GameRoom::join(const RoomPlayer &player,
                    const std::function<void()> &record_join) {
    std::unique_lock lock(mutex_);
    if (!open_)
        return false;
    if (has_player(player.id))
        return true;
    if (ongoing_ || static_cast<int>(players_.size()) >= player_count())
        return false;

    // Serialize competing joins so a reconnect cannot reserve another seat.
    record_join();
    players_.push_back(player);
    send_new_states();
    return true;
}

GameRoom::StartResult GameRoom::start(int user_id) {
    std::unique_lock lock(mutex_);
    if (!is_host(user_id))
        return StartResult::not_host;
    if (!open_ || static_cast<int>(players_.size()) != player_count())
        return StartResult::not_ready;
    if (!ongoing_) {
        std::vector<int64_t> ids;
        ids.reserve(players_.size());
        for (const auto &player : players_)
            ids.push_back(player.id);
        game_.set_players(std::move(ids));
        ongoing_ = true;
        send_new_states();
    }
    return StartResult::ok;
}

bool GameRoom::close_if_host(int user_id) {
    std::unique_lock lock(mutex_);
    if (!open_ || !is_host(user_id))
        return false;
    finish_(EndReason::ForceEnded);
    return true;
}

formats::json::Value GameRoom::result_json_(const GameResult &result) const {
    const auto &state = game_.get_game_state();
    formats::json::ValueBuilder summary;
    summary["reason"] = result.reason;
    summary["players"].Resize(result.players.size());
    for (size_t i = 0; i < result.players.size(); ++i) {
        const auto &rank = result.players[i];
        auto player = summary["players"][i];
        player["id"] = players_[i].id;
        player["nick"] = players_[i].nick;
        player["score"] = state.playersState[i].score;
        player["surrendered"] = state.playersState[i].surrendered;
        player["outcome"] = rank.outcome;
        if (rank.place)
            player["place"] = rank.place;
        else
            player["place"] = nullptr;
    }
    return summary.ExtractValue();
}

void GameRoom::finish_(EndReason reason) {
    const auto &state = game_.get_game_state();
    const GameResult result{ReasonName(reason), state.Results(reason)};
    // Both HTTP and WS finish under the room lock. Publish the exact same
    // rankings to all seats only after the history transaction commits.
    const auto summary = result_json_(result);
    on_close_(state, result);
    open_ = false;
    for (auto &[id, session] : sessions_) {
        if (ongoing_) {
            formats::json::ValueBuilder frame;
            frame["ongoing"] = false;
            frame["result"] = summary;
            frame["private"]["user_id"] = id;
            session->Close(formats::json::ToStableString(frame.ExtractValue()));
        } else {
            session->Close();
        }
    }
    sessions_.clear();
}

std::shared_ptr<PlayerSession> GameRoom::connect(int user_id) {
    std::unique_lock lock(mutex_);
    if (!open_ || !has_player(user_id))
        return nullptr;

    auto session = std::make_shared<PlayerSession>(user_id);
    auto &current = sessions_[user_id];
    if (current)
        current->Close();
    current = session;
    return session;
}

void GameRoom::disconnect(const std::shared_ptr<PlayerSession> &session) {
    std::unique_lock lock(mutex_);
    // The replacement socket may already be processing the next turn.
    auto it = sessions_.find(session->user_id);
    if (it != sessions_.end() && it->second == session) {
        session->Close();
        sessions_.erase(it);
    }
}

void GameRoom::send_new_states() {
    for (const auto &[user_id, session] : sessions_) {
        session->send_raw_message(json_game_state_for_user(user_id));
    }
}

void GameRoom::receive_message(const std::shared_ptr<PlayerSession> &session,
                               const std::string &msg) {
    formats::json::Value json_msg{formats::json::FromString(msg)};

    const auto action = from_string(json_msg["action"].As<std::string>());

    std::unique_lock lock(mutex_);
    const int user_id = session->user_id;
    const auto it = sessions_.find(user_id);
    if (it == sessions_.end() || it->second != session)
        return;
    if (action == PlayerAction::state) {
        session->send_raw_message(json_game_state_for_user(user_id));
        return;
    }
    if (action == PlayerAction::end)
        return; // Only the host's HTTP end request can close the room.
    if (!ongoing_) {
        session->send_raw_message(R"({"error":"Game has not started"})");
        return;
    }
    // A disconnected player's turn still belongs to that player. Even an
    // exchange would advance the turn and discard their private draft.
    if (action != PlayerAction::surrender && game_.whose_move_id() != user_id) {
        session->send_raw_message(R"({"error":"Not your move"})");
        return;
    }

    if (action == PlayerAction::place) {
        action_place_(json_msg, *session);
        return;
    }
    // A failed archive must leave the turn retryable, including the draft,
    // rack and random draw. No snapshots are needed for placement previews.
    const auto &state = game_.get_game_state();
    std::optional<GameState> before;
    if (action == PlayerAction::surrender) {
        before.emplace(state);
        if (!game_.Surrender(user_id)) {
            session->send_raw_message(R"({"error":"Already surrendered"})");
            return;
        }
    } else if (action == PlayerAction::change) {
        auto letters = json_msg["tiles"].As<std::string>();
        if (!game_.Change(user_id, utf8str_to_utf32vec_(letters))) {
            session->send_raw_message(R"({"error":"Invalid tiles"})");
            return;
        }
    } else if (action == PlayerAction::submit) {
        if (state.new_tiles.size() >= state.bag.size())
            before.emplace(state);
        if (game_.SubmitWord() == -1) {
            session->send_raw_message(R"({"error":"Invalid placement"})");
            return;
        }
    } else if (action == PlayerAction::pass) {
        if (state.playersState[state.current_player].passes > 0)
            before.emplace(state);
        game_.Pass();
    }
    if (state.end_reason) {
        try {
            finish_(*state.end_reason);
        } catch (const std::exception &error) {
            LOG_ERROR() << "Cannot finish game " << game_id_ << ": " << error.what();
            if (!open_ || !before)
                throw;
            game_.RestoreState(std::move(*before));
            session->send_raw_message(R"({"error":"Could not save result"})");
        }
        return;
    }
    send_new_states();
}

std::string GameRoom::json_game_state_for_user(int user_id) {
    formats::json::ValueBuilder json_vb;
    json_vb["ongoing"] = ongoing_;
    if (!ongoing_) {
        json_vb["public"] =
            services::FieldJson(game_.get_game_state().board_prices);
        json_vb["public"]["num_of_users"] = players_.size();
        json_vb["private"]["is_host"] = is_host(user_id);
    } else {
        json_vb["public"] = public_state_();
        json_vb["private"] = private_state_(user_id);
    }
    json_vb["public"]["player_count"] = player_count();
    json_vb["public"]["hand_size"] = hand_size();
    json_vb["public"]["joker_scoring"] = joker_scoring();
    return formats::json::ToStableString(json_vb.ExtractValue());
}

formats::json::Value GameRoom::public_state_() {
    LOG_TRACE() << "public_state_: before get_game_state";
    const auto &state = game_.get_game_state();
    LOG_TRACE() << "public_state_: after get_game_state, players="
                << state.players.size()
                << " playersState=" << state.playersState.size();

    auto json_vb = services::FieldJson(state.board_prices);

    json_vb["current_player"] = state.current_player;
    json_vb["bag_size"] = state.bag.size();

    // The game uses the same seat order for scores and current_player.
    json_vb["players"].Resize(players_.size());
    for (size_t i = 0; i < players_.size(); ++i) {
        const auto &player = players_[i];
        json_vb["players"][i]["id"] = player.id;
        json_vb["players"][i]["nick"] = player.nick;
        json_vb["players"][i]["score"] = state.playersState[i].score;
        json_vb["players"][i]["surrendered"] = state.playersState[i].surrendered;
        json_vb["players"][i]["passes"] = state.playersState[i].passes;
        json_vb["players"][i]["connected"] = sessions_.contains(player.id);
    }
    LOG_TRACE() << "public_state_: after players";

    // letters
    LOG_TRACE() << "public_state_: board_letters.size()="
                << state.board_letters.size() << " row0.size()="
                << (state.board_letters.empty()
                        ? -1
                        : (int)state.board_letters[0].size());
    std::vector<std::vector<size_t>> jokers;
    json_vb["letters"].Resize(state.board_letters.size());
    for (size_t x = 0; x < state.board_letters.size(); ++x) {
        json_vb["letters"][x].Resize(state.board_letters[x].size());
        for (size_t y = 0; y < state.board_letters[x].size(); ++y) {
            const auto &tile = state.board_letters[x][y];
            json_vb["letters"][x][y] = tile ? Char32ToUtf8(tile->letter) : " ";
            if (tile && tile->joker)
                jokers.push_back({x, y});
        }
        LOG_TRACE() << "public_state_: letters row x=" << x << " done";
    }
    json_vb["jokers"] = jokers;
    LOG_TRACE() << "public_state_: after letters";

    LOG_TRACE() << "public_state_: done";

    return json_vb.ExtractValue();
}

formats::json::Value GameRoom::private_state_(int user_id) {
    formats::json::ValueBuilder json_vb;
    json_vb["user_id"] = user_id;
    LOG_TRACE() << "private_state_: before get_player_hand";
    const std::vector<char32_t> hand = game_.get_player_hand(user_id);
    LOG_TRACE() << "private_state_: after get_player_hand, hand.size()="
                << hand.size();
    json_vb["hand"].Resize(hand.size());
    for (size_t i = 0; i < hand.size(); ++i) {
        json_vb["hand"][i] = Char32ToUtf8(hand[i]);
    }
    if (game_.whose_move_id() != user_id)
        return json_vb.ExtractValue();

    json_vb["pending_score"] = game_.get_pending_score();
    // Incomplete words are editable after reconnect, but malformed input
    // must not break the next state request.
    const auto &state = game_.get_game_state();
    const auto &coords = state.new_tiles_coordinates;
    if (!coords.empty() && coords.size() <= hand.size() &&
        std::ranges::all_of(coords,
                            [](const auto &xy) { return xy.size() == 2; })) {
        json_vb["pending_tiles"].Resize(coords.size());
        for (size_t i = 0; i < coords.size(); ++i) {
            json_vb["pending_tiles"][i]["x"] = coords[i][0];
            json_vb["pending_tiles"][i]["y"] = coords[i][1];
            const auto &tile = state.new_tiles[i];
            json_vb["pending_tiles"][i]["letter"] = Char32ToUtf8(tile.letter);
            if (tile.joker)
                json_vb["pending_tiles"][i]["joker"] = true;
        }
    }
    return json_vb.ExtractValue();
}

void GameRoom::action_place_(const formats::json::Value &json_msg,
                             PlayerSession &session) {
    std::vector<std::vector<int>> coordinates =
        json_msg["coordinates"].As<std::vector<std::vector<int>>>();
    auto text = json_msg["letters"].As<std::string>();
    const auto letters = utf8str_to_utf32vec_(text);
    const auto joker_indices =
        json_msg["joker_indices"].As<std::vector<int>>(std::vector<int>{});

    if (coordinates.empty() && letters.empty() && joker_indices.empty()) {
        game_.ClearPlacement();
        session.send_raw_message(json_game_state_for_user(session.user_id));
        return;
    }

    auto error = game_.TryPlaceTiles(std::move(coordinates), letters, joker_indices);
    if (!error.empty()) {
        formats::json::ValueBuilder vb;
        vb["error"] = error;
        session.send_raw_message(formats::json::ToStableString(vb.ExtractValue()));
        return;
    }
    send_new_states();
}

} // namespace ScrabbleGame
