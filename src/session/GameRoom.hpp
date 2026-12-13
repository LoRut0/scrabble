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

class GameRoom {
  public:
    GameRoom(u_int64_t game_id, const RoomPlayer &host, ScrabbleGame &&game);

    u_int64_t game_id() const;
    // These settings are fixed for the lifetime of a room.
    int width() const { return game_.width(); }
    int height() const { return game_.height(); }
    int player_count() const { return game_.get_players_max(); }
    int hand_size() const {
        return static_cast<int>(game_.get_game_state().TILES_MAX_IN_HAND);
    }
    int joker_scoring() const {
        return static_cast<int>(game_.get_game_state().joker_scoring);
    }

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
    bool ongoing_{false};
    bool open_{true};
    std::vector<RoomPlayer> players_; // Host first, including offline players.
    std::map<int, std::shared_ptr<PlayerSession>> sessions_; // Live sockets only.
    userver::engine::Mutex mutex_;

    bool is_host(int user_id) const { return players_.front().id == user_id; }
    bool has_player(int user_id) const;

    enum class PlayerAction { place, change, pass, submit, end, state };
    PlayerAction from_string(const std::string &str);

    void action_place_(const userver::formats::json::Value &json_msg,
                       PlayerSession &session);

    userver::formats::json::Value public_state_();
    userver::formats::json::Value private_state_(int user_id);
    std::string json_game_state_for_user(int user_id);
    void send_new_states();
};

} // namespace ScrabbleGame
