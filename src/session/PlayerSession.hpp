#pragma once

#include <chrono>
#include <queue>
#include <string>
#include <userver/engine/condition_variable.hpp>
#include <userver/engine/mutex.hpp>

namespace ScrabbleGame {

// A queue belongs to one authenticated WebSocket, never to the player's seat.
class PlayerSession {
  public:
    explicit PlayerSession(int user_id) : user_id(user_id) {}

    const int user_id;

    void send_raw_message(std::string msg);
    // Returns an empty string on timeout, cancellation or close.
    std::string pop_wait_for(std::chrono::milliseconds timeout);
    // A final result replaces stale snapshots and is delivered before closing.
    void Close(std::string final_message = {});
    bool closed();

  private:
    std::queue<std::string> send_queue_;
    userver::engine::Mutex mutex_;
    userver::engine::ConditionVariable cv_;
    bool closed_{false};
};

} // namespace ScrabbleGame
