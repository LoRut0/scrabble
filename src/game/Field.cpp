#include "Field.hpp"

#include <algorithm>
#include <stdexcept>

namespace ScrabbleGame {
namespace {

// Reflect the fixed 15x15 layout across its two axes and diagonal.
Bonus StandardBonus(int x, int y) {
    x = std::min(x, kDefaultSize - 1 - x);
    y = std::min(y, kDefaultSize - 1 - y);
    if (x > y)
        std::swap(x, y);

    if (x == 0 && (y == 0 || y == 7))
        return Bonus::TripleWord;
    if (x == y && ((x >= 1 && x <= 4) || x == 7))
        return Bonus::DoubleWord;
    if ((x == 1 || x == 5) && y == 5)
        return Bonus::TripleLetter;
    if ((x == 0 && y == 3) || (x == 3 && y == 7) ||
        ((x == 2 || x == 6) && y == 6))
        return Bonus::DoubleLetter;
    return Bonus::None;
}

} // namespace

Prices DefaultPrices(int width, int height) {
    if (width < 1 || width > kMaxSize || height < 1 || height > kMaxSize)
        throw std::invalid_argument("Invalid field dimensions");

    Prices prices(width, std::vector<int>(height));
    // Keep coordinates fixed. Clip smaller boards and leave extra cells plain.
    for (int x = 0; x < std::min(width, kDefaultSize); ++x) {
        for (int y = 0; y < std::min(height, kDefaultSize); ++y) {
            prices[x][y] = static_cast<int>(StandardBonus(x, y));
        }
    }
    return prices;
}

} // namespace ScrabbleGame
