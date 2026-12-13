#pragma once

#include "game/Field.hpp"
#include <userver/formats/json/value_builder.hpp>
#include <userver/formats/serialize/common_containers.hpp>

namespace services {

ScrabbleGame::Prices
ReadDefaultField(const userver::formats::json::Value &body);
ScrabbleGame::Prices ReadField(const userver::formats::json::Value &body);

// Keep the editor template and WebSocket public state interchangeable.
inline userver::formats::json::ValueBuilder
FieldJson(const ScrabbleGame::Prices &prices) {
    userver::formats::json::ValueBuilder field;
    field["width"] = prices.size();
    field["height"] = prices.front().size();
    field["prices"] = prices;
    return field;
}

} // namespace services
