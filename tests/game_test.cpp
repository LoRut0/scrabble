#include "game/ScrabbleGame.hpp"

#include <algorithm>
#include <iostream>
#include <stdexcept>
#include <utility>

namespace {

using Game = ScrabbleGame::ScrabbleGame;
using ScrabbleGame::EndReason;
using ScrabbleGame::JokerScoring;
using ScrabbleGame::Prices;
using Coordinates = std::vector<std::vector<int>>;

void Expect(bool condition, const char *message) {
    if (!condition)
        throw std::runtime_error(message);
}

// Give the first seat an exact rack and leave a supply of known refill tiles.
Game WithHand(const std::u32string &hand, Prices prices,
              std::function<bool(const std::u32string &)> checker,
              JokerScoring mode = JokerScoring::Letter) {
    Game game(std::move(checker),
              {std::move(prices), static_cast<int>(hand.size()), mode});
    game.set_players({1, 2});
    auto state = game.get_game_state();
    state.playersState[0].hand.assign(hand.begin(), hand.end());
    std::ranges::fill(state.bag, U'А');
    game.RestoreState(std::move(state));
    return game;
}

void TestBonusesAndCrossings() {
    const Prices prices{{1, 0}, {2, 4}, {3, 2}, {4, 3}};
    auto game = WithHand(U"ФОТООАТНД", prices, [](const std::u32string &word) {
        return word == U"ФОТО" || word == U"АТ" || word == U"ТА" ||
               word == U"ОН" || word == U"ТО" || word == U"ДОН" || word == U"ОД";
    });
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

Game UniformGame(Prices prices, int rack = 7, std::vector<int64_t> ids = {1, 2}) {
    auto tiles = defaultTiles;
    tiles.fill(U'А');
    Game game([](const std::u32string &) { return true; },
              {.prices = std::move(prices), .hand_size = rack,
               .player_count = static_cast<int>(ids.size())},
              128, 0, tiles);
    game.set_players(std::move(ids));
    return game;
}

void TestLastMoveTiles() {
    auto game = UniformGame(Prices(6, {0}), 7, {1, 2, 3});
    const auto &last = game.get_game_state().last_move_coordinates;
    const Coordinates opening{{3, 0}, {2, 0}};
    Expect(game.TryPlaceTiles(Coordinates(opening), {U'А', U'А'}).empty() && last.empty(),
           "preview is private until submitted");
    Expect(game.SubmitWord() == 2 && last == opening, "remember only committed tiles");
    Expect(game.Surrender(3) && !game.Change(2, {U'Б'}) &&
               !game.TryPlaceTiles({{3, 0}}, {U'А'}).empty() &&
               game.SubmitWord() == -1 && last == opening,
           "off-turn surrender and rejected moves leave the last turn intact");
    Expect(game.TryPlaceTiles({{1, 0}}, {U'А'}).empty() && last == opening,
           "the next draft does not replace the previous move");
    Expect(game.SubmitWord() == 3 && last == Coordinates{{1, 0}},
           "exclude old letters from an extended word");
    Expect(game.Change(1, {U'А'}) && last.empty(), "exchange clears last move");
    Expect(game.TryPlaceTiles({{4, 0}}, {U'А'}).empty() && game.SubmitWord() == 4,
           "submit after exchange");
    game.Pass();
    Expect(last.empty(), "pass clears last move");
}

void TestPlayerCount() {
    auto accept = [](const std::u32string &) { return true; };
    Expect(Game(accept).get_players_max() == 2, "default to two players");
    Game game(accept, {.hand_size = 21, .player_count = 6});
    Expect(game.get_players_max() == 6, "use the configured room capacity");
    game.set_players({11, 12, 13, 14, 15, 16});
    for (int id = 11; id <= 16; ++id) {
        Expect(game.whose_move_id() == id && game.get_player_hand(id).size() == 21,
               "deal full hands and visit each seat in order");
        game.Pass();
    }
    Expect(game.get_game_state().end_reason == EndReason::Passes &&
               game.get_game_state().bag.size() == 5,
           "the sixth consecutive pass ends a six-player game");
}

void TestHandRefill() {
    auto small = UniformGame(Prices(2, {0}), 2);
    const auto &small_state = small.get_game_state();
    Expect(small.TryPlaceTiles({{0, 0}, {1, 0}}, {U'А', U'А'}).empty() &&
               small.SubmitWord() == 2 &&
               small_state.playersState[0].hand.size() == 2 &&
               small_state.bag.size() == 122,
           "refill to the chosen hand size after playing the entire hand");

    Game game([](const std::u32string &) { return true; }, {Prices(2, {0}), 65});
    game.set_players({1, 2});
    const auto &state = game.get_game_state();
    const auto &first = state.playersState[0].hand;
    const auto &second = state.playersState[1].hand;
    Expect(first.size() == 65 && second.size() == 65 && state.bag.size() == 1,
           "deal equally from the standard bag");
    const auto inventory = [&] {
        auto tiles = state.bag;
        tiles.insert(tiles.end(), first.begin(), first.end());
        tiles.insert(tiles.end(), second.begin(), second.end());
        std::ranges::sort(tiles);
        return tiles;
    };
    const auto before = inventory();
    Expect(game.Change(1, first) && first.size() == 65 &&
               state.bag.size() == 1 && inventory() == before,
           "exchange more tiles than were left in the bag without losing any");
    auto letter = [](char32_t tile) { return tile == U'*' ? U'А' : tile; };
    Expect(game.TryPlaceTiles({{0, 0}, {1, 0}},
                              {letter(second[0]), letter(second[1])}).empty() &&
               game.SubmitWord() >= 0 && second.size() == 64 && state.bag.empty(),
           "take only the last available tile when refilling");
    Expect(state.end_reason == EndReason::EmptyBag && state.playersState[1].score > 0,
           "the final word counts before the last draw ends play");
    const auto results = state.Results(*state.end_reason);
    Expect(results[0].outcome == "loss" && results[0].place == 2 &&
               results[1].outcome == "win" && results[1].place == 1,
           "rank all players after the last draw");
}

void TestPassEnd() {
    auto game = UniformGame(Prices(3, {0}));
    const auto &state = game.get_game_state();
    const auto &players = state.playersState;
    game.Pass();
    Expect(!state.end_reason && players[0].passes == 1 && players[1].passes == 0,
           "one pass leaves the second player a turn");
    Expect(!game.Change(2, {}) && !game.Change(2, {U'Б'}) &&
               game.SubmitWord() == -1 && players[0].passes == 1,
           "invalid moves cannot break the pass streak");
    Expect(game.Change(2, {U'А'}) && players[0].passes == 0 && players[1].passes == 0,
           "a successful exchange resets all passes");
    game.Pass();
    Expect(game.TryPlaceTiles({{0, 0}, {1, 0}}, {U'А', U'А'}).empty() &&
               players[0].passes == 1 && players[1].passes == 0,
           "previewing a word preserves all passes");
    Expect(game.SubmitWord() == 2 && players[0].passes == 0 && players[1].passes == 0,
           "a submitted word resets all passes");
    const auto forced = state.Results(EndReason::ForceEnded);
    Expect(forced.size() == 2 && std::ranges::all_of(forced, [](const auto &result) {
               return result.place == 0 && result.outcome == "force_ended";
           }), "a host closure gives no ranking regardless of the current scores");

    game.Pass();
    Expect(!state.end_reason && game.whose_move_id() == 2,
           "passes before the submitted word no longer count");
    game.Pass();
    Expect(state.end_reason == EndReason::Passes &&
               state.Results(*state.end_reason)[1].outcome == "win",
           "the highest score wins after one round of passes");
    game.Pass();
    Expect(!game.TryPlaceTiles({{2, 0}}, {U'А'}).empty() &&
               !game.Change(1, {U'А'}) && !game.Surrender(1) &&
               game.SubmitWord() == -1 && players[0].passes == 1 &&
               players[1].passes == 1 && state.end_reason == EndReason::Passes,
           "finished games reject all further play");
}

void TestSurrender() {
    auto game = UniformGame(Prices(3, {0}), 7, {11, 12, 13, 14});
    const auto &state = game.get_game_state();
    Expect(game.TryPlaceTiles({{0, 0}, {1, 0}}, {U'А', U'А'}).empty() &&
               game.Surrender(12) && state.playersState[1].surrendered &&
               game.whose_move_id() == 11 && game.get_pending_score() == 2,
           "an off-turn surrender preserves the current player's draft");
    Expect(!game.Surrender(12) && !game.Surrender(99) && !game.Change(12, {U'А'}),
           "only active players can surrender or exchange");
    Expect(game.SubmitWord() == 2 && game.whose_move_id() == 13,
           "skip surrendered seats after a word");
    Expect(game.TryPlaceTiles({{2, 0}}, {U'А'}).empty() &&
               game.Surrender(13) && game.whose_move_id() == 14 &&
               game.get_pending_score() == -1 && !state.board_letters[2][0] &&
               state.last_move_coordinates.empty(),
           "surrendering on turn discards the draft and advances");
    Expect(game.Surrender(11) && state.end_reason == EndReason::LastPlayer,
           "the last active player wins immediately");
    const auto results = state.Results(*state.end_reason);
    Expect(results[3].outcome == "win" && results[3].place == 1 &&
               results[0].outcome == "loss" && results[0].place == 2 &&
               results[1].outcome == "loss" && results[2].outcome == "loss",
           "surrendering forfeits even the highest score");

    auto tied = UniformGame(Prices(2, {0}), 7, {1, 2, 3});
    tied.Pass();
    tied.Pass();
    const auto &tie = tied.get_game_state();
    Expect(!tie.end_reason && tied.Surrender(3) && tie.end_reason == EndReason::Passes,
           "only the remaining players need to have passed");
    const auto draw = tie.Results(*tie.end_reason);
    Expect(draw[0].outcome == "draw" && draw[1].outcome == "draw" &&
               draw[2].outcome == "loss" && draw[2].place == 3,
           "tied leaders draw without including surrendered players");
}

void TestOpeningWord() {
    auto game = UniformGame(Prices(15, std::vector<int>(15)));
    const auto &state = game.get_game_state();
    const auto off_center = "First word must cover the center";
    game.Pass();
    Expect(game.Change(2, {U'А'}) && state.submitted_moves == 0,
           "passing and exchanging do not count as placements");
    Expect(game.TryPlaceTiles({{8, 7}, {7, 7}}, {U'А', U'А'}).empty() &&
               state.submitted_moves == 0,
           "a centered preview keeps the opening rule active");
    Expect(game.TryPlaceTiles({{7, 6}, {8, 6}}, {U'А', U'А'}) == off_center &&
               game.SubmitWord() == -1 && state.submitted_moves == 0 &&
               !state.board_letters[7][7] && game.whose_move_id() == 1,
           "an off-center edit invalidates the opening preview");
    Expect(game.TryPlaceTiles({{6, 7}, {6, 8}}, {U'А', U'А'}) == off_center,
           "the middle row alone is insufficient");
    Expect(game.TryPlaceTiles({{7, 7}}, {U'А'}) == "No word formed",
           "the center alone is not a word");
    Expect(game.TryPlaceTiles({{7, 7}, {7, 6}}, {U'А', U'А'}).empty() &&
               game.SubmitWord() == 2 && state.submitted_moves == 1,
           "a vertical opening covers the center");
    Expect(game.TryPlaceTiles({{8, 5}, {8, 6}}, {U'А', U'А'}).empty() &&
               game.SubmitWord() == 4 && state.submitted_moves == 2,
           "a main word and a crossing away from the center count as one move");

    auto rectangle = UniformGame(Prices(5, std::vector<int>(4)));
    for (int y : {1, 2}) {
        Expect(rectangle.TryPlaceTiles({{1, y}, {2, y}}, {U'А', U'А'}).empty(),
               "either middle row is allowed on a 5 by 4 board");
    }
    Expect(rectangle.TryPlaceTiles({{0, 1}, {1, 1}}, {U'А', U'А'}) == off_center,
           "an odd width has only one middle column");

    auto even = UniformGame(Prices(6, std::vector<int>(4)));
    for (int y : {1, 2}) {
        for (int x : {2, 3}) {
            const int outside = x == 2 ? 1 : 4;
            Expect(even.TryPlaceTiles({{outside, y}, {x, y}}, {U'А', U'А'}).empty(),
                   "any one of the four center cells is enough");
        }
    }
    Expect(even.TryPlaceTiles({{2, 0}, {3, 0}}, {U'А', U'А'}) == off_center,
           "even boards still require a middle row");
}

void TestVerticalEdge() {
    auto game = UniformGame(Prices(1, std::vector<int>(64)), 30);
    Expect(game.width() == 1 && game.height() == 64, "tall board dimensions");
    Coordinates opening;
    for (int y = 61; y >= 32; --y)
        opening.push_back({0, y});
    Expect(game.TryPlaceTiles(std::move(opening),
                              std::vector<char32_t>(30, U'А')).empty() &&
               game.SubmitWord() == 30,
           "vertical word from the center towards the bottom edge");
    Expect(game.TryPlaceTiles({{0, 62}, {0, 31}}, {U'А', U'А'}).empty() &&
               game.SubmitWord() == 32,
           "old tiles bridge a gap");
    Expect(game.TryPlaceTiles({{0, 63}}, {U'А'}).empty() &&
               game.SubmitWord() == 33,
           "single tile at the bottom edge extends an existing word");
    const auto &state = game.get_game_state();
    Expect(state.playersState[0].score == 63 && state.playersState[1].score == 32,
           "credit each turn to its player");
    Expect(!game.TryPlaceTiles({{0, 63}}, {U'А'}).empty(),
           "reject an occupied cell");
}

void TestConnectedPlacement() {
    auto game = UniformGame(Prices(4, std::vector<int>(4)));
    game.Pass();
    Expect(game.TryPlaceTiles({{0, 1}, {1, 1}}, {U'А', U'А'}).empty() &&
               game.SubmitWord() == 2,
           "allow an opening word after a pass");

    const auto &state = game.get_game_state();
    const auto board = state.board_letters;
    const auto hand = state.playersState[0].hand;
    Expect(game.TryPlaceTiles({{3, 1}, {2, 1}}, {U'А', U'А'}).empty() &&
               game.get_pending_score() == 4,
           "the last tile in the request can connect an extension");
    Expect(game.TryPlaceTiles({{0, 3}, {1, 3}}, {U'А', U'А'}) ==
               "Tiles are not connected",
           "reject a separate word even when its own tiles touch");
    Expect(game.get_pending_score() == -1 && game.SubmitWord() == -1 &&
               state.board_letters == board && state.playersState[0].hand == hand &&
               state.playersState[0].score == 0 && game.whose_move_id() == 1,
           "a disconnected edit invalidates the preview without spending a turn");
    Expect(game.TryPlaceTiles({{2, 2}, {2, 3}}, {U'А', U'А'}) ==
               "Tiles are not connected",
           "diagonal contact does not connect a word");
    Expect(game.TryPlaceTiles({{2, 2}, {1, 2}}, {U'А', U'А'}).empty() &&
               game.SubmitWord() == 4,
           "one perpendicular crossing connects a parallel word");
}

void TestHandValidation() {
    auto game = UniformGame(Prices(3, {0}), 2);
    const auto &state = game.get_game_state();
    const auto hand = state.playersState[0].hand;
    const auto bag = state.bag;
    Expect(game.TryPlaceTiles({{0, 0}, {1, 0}}, {U'А', U'А'}).empty(),
           "two matching tiles can be used together");
    Expect(game.TryPlaceTiles({{0, 0}, {1, 0}}, {U'А', U'Б'}) ==
               "Tiles not in hand",
           "reject an unavailable letter");
    Expect(game.get_pending_score() == -1 && game.SubmitWord() == -1 &&
               !state.board_letters[0][0] && !state.board_letters[1][0] &&
               state.playersState[0].score == 0 && game.whose_move_id() == 1,
           "an unavailable letter invalidates the previous draft");
    Expect(game.TryPlaceTiles({{0, 0}, {1, 0}, {2, 0}}, {U'А', U'А', U'А'}) ==
               "Tiles not in hand",
           "reject more tiles than the player holds");
    Expect(!game.Change(1, {U'А', U'Б'}) && state.playersState[0].hand == hand &&
               state.bag == bag && game.whose_move_id() == 1,
           "failed placements and exchanges leave the hand and bag intact");

    auto full = WithHand(U"ФА", Prices(3, {0}),
                         [](const std::u32string &) { return true; });
    Expect(full.TryPlaceTiles({{0, 0}, {1, 0}}, {U'Ф', U'Ф'}) ==
               "Tiles not in hand",
           "one tile cannot supply two copies of a letter");
    Expect(full.TryPlaceTiles({{0, 0}, {1, 0}}, {U'Ф', U'А'}).empty() &&
               full.SubmitWord() == 11,
           "valid placement still works after rejection");
    full.Pass();
    Expect(full.TryPlaceTiles({{2, 0}}, {U'Ф'}) == "Tiles not in hand",
           "a committed tile is no longer available");
}

void TestJokerMatching() {
    auto game = WithHand(U"ФА*", Prices{{0}, {2}, {0}},
                         [](const std::u32string &) { return true; });
    const auto &state = game.get_game_state();
    const auto before = state.playersState[0].hand;
    Expect(!game.Change(1, {U'Ф', U'Ф'}), "exchanges require exact tiles");
    Expect(game.TryPlaceTiles({{0, 0}, {1, 0}}, {U'Ф', U'Ф'}).empty() &&
               game.get_pending_score() == 40,
           "by default an automatic joker scores Ф on triple letter");
    Expect(game.TryPlaceTiles({{0, 0}, {1, 0}, {2, 0}}, {U'Ф', U'Ф', U'Ф'}) ==
               "Tiles not in hand" && game.SubmitWord() == -1,
           "a joker cannot be spent twice or leave a stale valid preview");
    Expect(game.TryPlaceTiles({{0, 0}, {1, 0}}, {U'А', U'А'}, {0, 1}) ==
               "Tiles not in hand", "explicit jokers must be in hand");
    for (const auto &indices : std::vector<std::vector<int>>{{-1}, {2}, {1, 1}}) {
        Expect(game.TryPlaceTiles({{0, 0}, {1, 0}}, {U'А', U'А'}, indices) ==
                   "Invalid joker index", "validate joker positions");
    }
    for (const auto invalid : {U'*', U' ', U'X'}) {
        Expect(game.TryPlaceTiles({{0, 0}, {1, 0}}, {U'А', invalid}) ==
                   "Invalid tile letter", "a joker requires a Russian letter");
    }
    Expect(state.playersState[0].hand == before, "previews never consume tiles");
    Expect(game.TryPlaceTiles({{0, 0}, {1, 0}}, {U'Ф', U'Ф'}).empty() &&
               game.SubmitWord() == 40 && !state.board_letters[0][0]->joker &&
               state.board_letters[1][0]->joker,
           "commit the same joker assignment as the preview");
    const auto &after = state.playersState[0].hand;
    Expect(after.size() == before.size() && std::ranges::count(after, U'*') == 0 &&
               std::ranges::count(after, U'Ф') == 0,
           "remove the physical joker and the exact tile");
}

void TestJokerScoring(JokerScoring mode, int opening, int crossing, int blanks_score) {
    auto game = WithHand(U"КОТН***", Prices{{0, 0}, {3, 0}, {0, 0}},
                         [](const std::u32string &word) {
                             return word == U"КОТ" || word == U"ОН";
                         }, mode);
    const auto &state = game.get_game_state();
    const auto &hand = state.playersState[0].hand;
    const auto available = std::ranges::count(hand, U'О');
    const Coordinates cells{{1, 0}, {0, 0}, {2, 0}};
    Expect(game.TryPlaceTiles(Coordinates(cells), {U'Ы', U'К', U'Т'}, {0}) ==
               "Word does not exist", "check the assigned letter in the dictionary");
    Expect(game.TryPlaceTiles(Coordinates(cells), {U'О', U'К', U'Т'}, {0}).empty() &&
               game.get_pending_score() == opening && game.SubmitWord() == opening,
           "an explicit joker activates the word bonus even with a real О in hand");
    Expect(std::ranges::count(hand, U'О') == available &&
               std::ranges::count(hand, U'*') == 2,
           "an explicit joker preserves the matching regular tile");
    game.Pass();
    Expect(game.TryPlaceTiles({{1, 1}}, {U'Н'}).empty() &&
               game.SubmitWord() == crossing &&
               state.playersState[0].score == opening + crossing,
           "a crossing reuses the joker's value without reusing the word bonus");

    Game blanks([](const std::u32string &word) { return word == U"ЁЖ"; },
                {Prices{{2}, {0}}, 2, mode}, 7, 7);
    blanks.set_players({1, 2});
    blanks.Pass();
    Expect(blanks.TryPlaceTiles({{0, 0}, {1, 0}}, {U'Ё', U'Ж'}).empty() &&
               blanks.get_pending_score() == blanks_score &&
               blanks.SubmitWord() == blanks_score && blanks.whose_move_id() == 1 &&
               blanks.get_game_state().playersState[0].passes == 0 &&
               blanks.get_game_state().playersState[1].passes == 0,
           "submitting an all-joker word resets all passes even at zero points");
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
    Expect(place(16, 19) == "Score too high", "word score overflow");
    Expect(place(16, 20) == "Score too high", "word multiplier overflow");

    constexpr int factor = 43'046'721; // 3^16
    for (int start : {32, 16}) {
        Expect(place(start, 16).empty() &&
                   game.SubmitWord() == (48 - start) * factor,
               "allow a large score within range");
        game.Pass();
    }
    // The third word fits on its own but would overflow the player's score.
    Expect(place(0, 16) == "Score too high" && game.SubmitWord() == -1 &&
               game.get_game_state().playersState[0].score == 48 * factor,
           "cumulative score overflow");
}

} // namespace

int main() try {
    TestBonusesAndCrossings();
    TestLastMoveTiles();
    TestPlayerCount();
    TestHandRefill();
    TestPassEnd();
    TestSurrender();
    TestOpeningWord();
    TestVerticalEdge();
    TestConnectedPlacement();
    TestHandValidation();
    TestJokerMatching();
    TestJokerScoring(JokerScoring::Letter, 10, 2, 8);
    TestJokerScoring(JokerScoring::Zero, 8, 1, 0);
    TestInvalidMoves();
    TestScoreOverflow();
} catch (const std::exception &error) {
    std::cerr << error.what() << '\n';
    return 1;
}
