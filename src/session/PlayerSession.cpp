#include "PlayerSession.hpp"
#include <utility>

namespace ScrabbleGame {

void PlayerSession::send_raw_message(std::string msg) {
    std::unique_lock lock(mutex_);
    if (closed_)
        return;
    send_queue_.push(std::move(msg));
    cv_.NotifyOne();
}

std::string PlayerSession::pop_wait_for(std::chrono::milliseconds timeout) {
    std::unique_lock lock(mutex_);
    cv_.WaitFor(lock, timeout, [&] { return closed_ || !send_queue_.empty(); });
    if (send_queue_.empty())
        return {};
    auto msg = std::move(send_queue_.front());
    send_queue_.pop();
    return msg;
}

void PlayerSession::Close(std::string final_message) {
    std::unique_lock lock(mutex_);
    send_queue_ = {};
    if (!final_message.empty())
        send_queue_.push(std::move(final_message));
    closed_ = true;
    cv_.NotifyAll();
}

bool PlayerSession::closed() {
    std::unique_lock lock(mutex_);
    return closed_ && send_queue_.empty();
}

} // namespace ScrabbleGame
