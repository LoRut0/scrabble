#pragma once

#include "game/Field.hpp"

namespace ScrabbleGame {

inline constexpr int kMinPlayerCount = 2;
inline constexpr int kDefaultPlayerCount = 2;
inline constexpr int kMaxPlayerCount = 6;
inline constexpr int kBagSize = 131;
inline constexpr int kDefaultHandSize = 7;
// The opening word needs two letters. Everyone gets a full starting hand.
inline constexpr int kMinHandSize = 2;
inline constexpr int kMaxHandSize = kBagSize / kMinPlayerCount;

// These values are also stored in profiles and sent to all players.
enum class JokerScoring { Letter = 1, Zero = 2 };
inline constexpr auto kDefaultJokerScoring = JokerScoring::Letter;

struct GameSettings {
    Prices prices = DefaultPrices();
    int hand_size = kDefaultHandSize;
    JokerScoring joker_scoring = kDefaultJokerScoring;
    int player_count = kDefaultPlayerCount;
};

} // namespace ScrabbleGame
