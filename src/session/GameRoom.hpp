#pragma once

#include "game/ScrabbleGame.hpp"
#include "session/PlayerSession.hpp"
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <userver/engine/mutex.hpp>
#include <vector>

namespace ScrabbleGame {

struct RoomPlayer {
    int id;
    std::string nick;
};

struct GameResult {
    std::string reason;
    std::vector<PlayerResult> players;
};

class GameRoom {
  public:
    using OnClose = std::function<void(const GameState &, const GameResult &)>;
    GameRoom(u_int64_t game_id, const RoomPlayer &host, ScrabbleGame &&game,
             bool show_drafts, std::string dictionary_name, OnClose on_close);

    u_int64_t game_id() const;
    // The lobby can read this metadata without locking or touching turn state.
    int width() const { return width_; }
    int height() const { return height_; }
    int player_count() const { return game_.get_players_max(); }
    int hand_size() const { return hand_size_; }
    int joker_scoring() const { return joker_scoring_; }
    bool show_drafts() const { return show_drafts_; }
    const std::string &dictionary_name() const { return dictionary_name_; }

    // Only the first join by a new player needs a database record.
    bool join(const RoomPlayer &player, const std::function<void()> &record_join);
    enum class StartResult { ok, not_host, not_ready };
    StartResult start(int user_id);
    bool close_if_host(int user_id);

    // Reconnecting replaces the player's socket without changing membership.
    std::shared_ptr<PlayerSession> connect(int user_id);
    void disconnect(const std::shared_ptr<PlayerSession> &session);
    void receive_message(const std::shared_ptr<PlayerSession> &session,
                         const std::string &msg);

  private:
    const u_int64_t game_id_;
    ScrabbleGame game_;
    const int width_{game_.width()};
    const int height_{game_.height()};
    const int hand_size_{static_cast<int>(game_.get_game_state().TILES_MAX_IN_HAND)};
    const int joker_scoring_{static_cast<int>(game_.get_game_state().joker_scoring)};
    const bool show_drafts_;
    const std::string dictionary_name_;
    const OnClose on_close_;
    bool ongoing_{false};
    bool open_{true};
    std::vector<RoomPlayer> players_; // Host first, including offline players.
    std::map<int, std::shared_ptr<PlayerSession>> sessions_; // Live sockets only.
    userver::engine::Mutex mutex_;

    bool is_host(int user_id) const { return players_.front().id == user_id; }
    bool has_player(int user_id) const;

    enum class PlayerAction { place, change, pass, submit, surrender, end, state };
    PlayerAction from_string(const std::string &str);

    void action_place_(const userver::formats::json::Value &json_msg,
                       PlayerSession &session);
    void finish_(EndReason reason);
    userver::formats::json::Value result_json_(const GameResult &result) const;

    userver::formats::json::Value public_state_();
    userver::formats::json::Value private_state_(int user_id);
    std::string json_game_state_for_user(int user_id);
    void send_new_states();
};

} // namespace ScrabbleGame
