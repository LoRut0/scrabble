#include "GameStorage.hpp"
#include "utils/utils.hpp"

using namespace userver;

namespace ScrabbleGame {

StorageComponent::StorageComponent(const components::ComponentConfig &config,
                                   const components::ComponentContext &context)
    : components::ComponentBase(config, context),
      client_(std::make_shared<StorageClient>()) {};

std::shared_ptr<StorageClient> StorageComponent::GetStorage() {
    return client_;
}

void StorageClient::new_room(std::shared_ptr<GameRoom> new_room) {
    u_int64_t game_id = new_room->game_id();
    const std::lock_guard<engine::SharedMutex> lock(shared_mutex_);
    umap[game_id] = new_room;
    return;
}

void StorageClient::remove_room(u_int64_t game_id) {
    const std::lock_guard<engine::SharedMutex> lock(shared_mutex_);
    umap.erase(game_id);
}

std::shared_ptr<GameRoom> StorageClient::get_game_room(const u_int64_t &id) {
    const std::shared_lock<engine::SharedMutex> lock(shared_mutex_);
    auto room = umap.find(id);
    return room == umap.end() ? nullptr : room->second;
}

} // namespace ScrabbleGame

