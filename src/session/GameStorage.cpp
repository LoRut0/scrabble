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

bool StorageClient::delete_room(const u_int64_t &game_id, const int &user_id) {
    const std::lock_guard<engine::SharedMutex> lock(shared_mutex_);
    auto room = umap.find(game_id);
    if (room == umap.end() || room->second->check_for_user(user_id) != 0)
        return false;
    umap.erase(room);
    return true;
}

std::shared_ptr<GameRoom> StorageClient::get_game_room(const u_int64_t &id) {
    const std::shared_lock<engine::SharedMutex> lock(shared_mutex_);
    if (umap.find(id) == umap.end())
        return nullptr;
    return umap[id];
}

} // namespace ScrabbleGame

