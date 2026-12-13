#include "game/ScrabbleGame.hpp"

#include <iostream>
#include <stdexcept>
#include <utility>

namespace {

using Game = ScrabbleGame::ScrabbleGame;
using ScrabbleGame::Prices;
using Coordinates = std::vector<std::vector<int>>;

void Expect(bool condition, const char *message) {
    if (!condition)
        throw std::runtime_error(message);
}

void TestBonusesAndCrossings() {
    const Prices prices{{1, 0}, {2, 4}, {3, 2}, {4, 3}};
    // Deal the whole standard bag to the first player to make the rack fixed.
    Game game([](const std::u32string &word) {
        return word == U"ФОТО" || word == U"АТ" || word == U"ТА" ||
               word == U"ОН" || word == U"ТО" || word == U"ДОН" || word == U"ОД";
    }, prices, 131);
    game.set_players({1, 2});
    const auto &state = game.get_game_state();
    Expect(game.TryPlaceTiles({{3, 0}, {0, 0}, {2, 0}, {1, 0}},
                              {U'О', U'Ф', U'Т', U'О'}).empty(),
           "read shuffled tiles in board order");
    const int opening = (10 * 2 + 1 * 3 + 2 + 1) * 2 * 3;
    Expect(game.get_pending_score() == opening && !state.board_letters[0][0],
           "preview compounds word bonuses after letter bonuses");
    Expect(game.SubmitWord() == opening, "commit previewed score");
    game.Pass();

    // АТ and ТА are allowed, but the second crossing ОТ must also pass.
    Expect(game.TryPlaceTiles({{2, 1}, {3, 1}}, {U'А', U'Т'}) ==
               "Word does not exist",
           "reject a bad crossing");
    Expect(game.SubmitWord() == -1 && !state.board_letters[2][1] &&
               game.whose_move_id() == 1,
           "invalid crossing leaves the board and turn intact");

    Expect(game.TryPlaceTiles({{2, 1}, {3, 1}}, {U'О', U'Н'}).empty(),
           "accept two valid crossings");
    // ОН (8), ТО (5), ОН (4). Old word multipliers no longer apply.
    Expect(game.SubmitWord() == 17, "each new bonus applies in every word");
    game.Pass();
    Expect(game.TryPlaceTiles({{1, 1}}, {U'Д'}).empty(),
           "one tile can form two words");
    Expect(game.SubmitWord() == (2 + 1 + 1) * 3 + (1 + 2) * 3,
           "ДОН and ОД use the new triple word but no old letter bonuses");
    Expect(state.playersState[0].score == opening + 17 + 21 &&
               state.board_prices == prices,
           "scores accumulate without mutating the layout");
}

Game UniformGame(Prices prices, int rack = 7) {
    auto tiles = defaultTiles;
    tiles.fill(U'А');
    Game game([](const std::u32string &) { return true; }, std::move(prices),
              rack, 2, 128, 0, tiles);
    game.set_players({1, 2});
    return game;
}

void TestVerticalEdge() {
    auto game = UniformGame(Prices(1, std::vector<int>(64)));
    Expect(game.width() == 1 && game.height() == 64, "tall board dimensions");
    Expect(game.TryPlaceTiles({{0, 61}, {0, 60}}, {U'А', U'А'}).empty() &&
               game.SubmitWord() == 2,
           "vertical word beyond row 15");
    Expect(game.TryPlaceTiles({{0, 62}, {0, 59}}, {U'А', U'А'}).empty() &&
               game.SubmitWord() == 4,
           "old tiles bridge a gap");
    Expect(game.TryPlaceTiles({{0, 63}}, {U'А'}).empty() &&
               game.SubmitWord() == 5,
           "single tile at the bottom edge extends an existing word");
    const auto &state = game.get_game_state();
    Expect(state.playersState[0].score == 7 && state.playersState[1].score == 4,
           "credit each turn to its player");
    Expect(!game.TryPlaceTiles({{0, 63}}, {U'А'}).empty(),
           "reject an occupied cell");
}

void TestInvalidMoves() {
    auto game = UniformGame(Prices(3, std::vector<int>(2)));
    auto reject = [&](Coordinates coords, int count, const char *reason) {
        Expect(game.TryPlaceTiles({{1, 1}, {2, 1}}, {U'А', U'А'}).empty(),
               "valid move before invalid edit");
        Expect(game.TryPlaceTiles(std::move(coords),
                                  std::vector<char32_t>(count, U'А')) == reason,
               reason);
        Expect(game.get_pending_score() == -1 && game.SubmitWord() == -1 &&
                   game.whose_move_id() == 1,
               "invalid edit invalidates the previous draft");
    };
    reject({}, 0, "No tiles to place");
    reject({{0, 0}}, 1, "No word formed");
    reject({{0, 0}, {1, 0}}, 1, "Coordinates and tiles count mismatch");
    reject({{0}, {1, 0}}, 2, "Malformed coordinate");
    reject({{0, 0}, {0, 0}}, 2, "Coordinates already occupied by another Tile");
    reject({{0, 0}, {1, 1}}, 2, "Tiles are not in line");
    reject({{0, 0}, {2, 0}}, 2, "Tiles have gaps");
    reject({{-1, 0}, {0, 0}}, 2, "Coordinates out of board");
    reject({{0, -1}, {0, 0}}, 2, "Coordinates out of board");
    reject({{2, 0}, {3, 0}}, 2, "Coordinates out of board");
    reject({{0, 1}, {0, 2}}, 2, "Coordinates out of board");
}

void TestScoreOverflow() {
    auto game = UniformGame(Prices(64, {4}), 20);
    auto place = [&](int start, int count) {
        Coordinates coords;
        for (int x = start; x < start + count; ++x)
            coords.push_back({x, 0});
        return game.TryPlaceTiles(std::move(coords),
                                  std::vector<char32_t>(count, U'А'));
    };
    // 19 * 3^19 overflows the score, 3^20 overflows the multiplier itself.
    Expect(place(0, 19) == "Score too high", "word score overflow");
    Expect(place(0, 20) == "Score too high", "word multiplier overflow");

    constexpr int factor = 43'046'721; // 3^16
    for (int start : {48, 32}) {
        Expect(place(start, 16).empty() &&
                   game.SubmitWord() == (64 - start) * factor,
               "allow a large score within range");
        game.Pass();
    }
    // The third word fits on its own but would overflow the player's score.
    Expect(place(16, 16) == "Score too high" && game.SubmitWord() == -1 &&
               game.get_game_state().playersState[0].score == 48 * factor,
           "cumulative score overflow");
}

} // namespace

int main() try {
    TestBonusesAndCrossings();
    TestVerticalEdge();
    TestInvalidMoves();
    TestScoreOverflow();
} catch (const std::exception &error) {
    std::cerr << error.what() << '\n';
    return 1;
}
