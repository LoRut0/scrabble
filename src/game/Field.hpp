#pragma once

#include <compare>
#include <vector>

namespace ScrabbleGame {

inline constexpr int kDefaultSize = 15;
// Bound both per-room memory and the size of full WebSocket snapshots.
inline constexpr int kMaxSize = 64;

struct Coordinate {
    int x;
    int y;

    constexpr Coordinate(int x, int y) : x(x), y(y) {}
    auto operator<=>(const Coordinate &) const = default;
};

// Wire codes for prices[x][y]. The first index is the column.
enum class Bonus {
    None = 0,
    DoubleLetter = 1,
    TripleLetter = 2,
    DoubleWord = 3,
    TripleWord = 4,
};

using Prices = std::vector<std::vector<int>>;

Prices DefaultPrices(int width = kDefaultSize, int height = kDefaultSize);

} // namespace ScrabbleGame
