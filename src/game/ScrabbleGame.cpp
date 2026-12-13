#include "ScrabbleGame.hpp"
#include "utils/utils.hpp"
#include <algorithm>
#include <codecvt>
#include <cstddef>
#include <limits>
#include <locale>
#include <optional>
#include <string>
#include <utility>
#include <userver/components/component_base.hpp>
#include <userver/formats/json/value_builder.hpp>
#include <userver/logging/log.hpp>
#include <userver/server/handlers/exceptions.hpp>

namespace ScrabbleGame {

namespace {

int LetterPoints(char32_t letter) {
    switch (letter) {
    case U'А':
    case U'Е':
    case U'И':
    case U'Н':
    case U'О':
        return 1;
    case U'В':
    case U'Д':
    case U'Й':
    case U'К':
    case U'Л':
    case U'М':
    case U'П':
    case U'Р':
    case U'С':
    case U'Т':
        return 2;
    case U'Б':
    case U'Г':
    case U'У':
    case U'Я':
        return 3;
    case U'Ж':
    case U'З':
    case U'Х':
    case U'Ч':
    case U'Ы':
    case U'Ь':
        return 5;
    case U'Ф':
    case U'Ц':
    case U'Ш':
    case U'Щ':
    case U'Ъ':
    case U'Э':
    case U'Ю':
        return 10;
    default:
        return 0;
    }
}

} // namespace

Randomizer::Randomizer(const int &bag_size, const int &jokers_num)
    : bag_size(bag_size), jokers_num(jokers_num), current_max(bag_size) {
    std::random_device rand_device;
    mt_random.seed(rand_device());
}

int Randomizer::random_tile() {
    std::uniform_int_distribution distribution(0, bag_size - 1);
    return distribution(mt_random);
}

int Randomizer::random_tile_wo_jokers() {
    std::uniform_int_distribution distribution(0, bag_size - 1 - jokers_num);
    return distribution(mt_random);
}

int Randomizer::decrement_random_tile() {
    if (current_max <= 0)
        return -1;
    current_max--;
    std::uniform_int_distribution distribution(0, current_max);
    return distribution(mt_random);
}

ScrabbleGame::ScrabbleGame(
    std::function<bool(const std::u32string &word)> word_checker, Prices prices,
    const int &tiles_max, const int &players_num, const int &bag_size,
    const int &jokers_num, const std::array<char32_t, 128> &default_tiles)
    : players_max_(players_num),
      state_(tiles_max, bag_size, jokers_num, default_tiles, std::move(prices)),
      word_checker(std::move(word_checker)) {}

// TODO: players_num should migrate to GameRoom or not...
GameState::GameState(const int &tiles_max, const int &bag_size,
                     const int &jokers_num,
                     const std::array<char32_t, 128> &default_tiles,
                     Prices prices)
    : TILES_MAX_IN_HAND(tiles_max),
      board_letters(prices.size(), Letters::value_type(prices.at(0).size())),
      board_prices(std::move(prices)), randomizer(bag_size, jokers_num) {
    bag.resize(bag_size);
    FillBag_(bag_size, jokers_num, default_tiles);
}

void GameState::FillBag_(const int &bag_size, const int &jokers_num,
                         const std::array<char32_t, 128> &default_tiles) {
    if (bag_size == 131 and jokers_num == 3) {
        std::copy(default_tiles.begin(), default_tiles.end(), bag.begin());
        for (int i = 0; i < jokers_num; ++i) {
            bag[128 + i] = '*';
        }
        return;
    }

    for (int i = 0; i < bag_size; ++i) {
        bag[i] = default_tiles[randomizer.random_tile_wo_jokers()];
    }
    for (int i = 0; i < jokers_num; ++i) {
        bag[bag_size + i] = '*';
    }
    return;
}

void GameState::FillHand(const int index) {
    PlayerState &current_player = playersState[index];

    while (current_player.hand.size() < TILES_MAX_IN_HAND) {
        char32_t new_tile = DrawTile_();
        if (new_tile == 0)
            return;
        current_player.hand.push_back(new_tile);
    }
    return;
}

char32_t GameState::DrawTile_() {
    if (bag.size() == 0)
        return 0;

    int rand_int = randomizer.decrement_random_tile();
    char32_t return_tile = bag[rand_int];
    bag[rand_int] = bag[bag.size() - 1];
    bag.pop_back();

    return return_tile;
}

std::string ScrabbleGame::TilesCheck_() {
    const auto &coordinates = state_.new_tiles_coordinates;
    if (coordinates.empty())
        return "No tiles to place";

    bool horizontal = true;
    bool vertical = true;
    const auto &first = coordinates.front();
    for (const auto &tile : coordinates) {
        if (tile.size() != 2)
            return "Malformed coordinate";
        if (tile[0] < 0 || tile[0] >= width() || tile[1] < 0 ||
            tile[1] >= height())
            return "Coordinates out of board";
        horizontal = horizontal && tile[1] == first[1];
        vertical = vertical && tile[0] == first[0];
    }
    if (!vertical && !horizontal)
        return "Tiles are not in line";

    auto board = state_.board_letters;
    for (size_t i = 0; i < coordinates.size(); ++i) {
        const auto &tile = coordinates[i];
        auto &cell = board[tile[0]][tile[1]];
        if (cell)
            return "Coordinates already occupied by another Tile";
        cell = state_.new_letters[i];
    }

    if (coordinates.size() == 1) {
        const int x = first[0];
        const int y = first[1];
        const bool has_neighbor = (x > 0 && board[x - 1][y]) ||
                                  (x + 1 < width() && board[x + 1][y]) ||
                                  (y > 0 && board[x][y - 1]) ||
                                  (y + 1 < height() && board[x][y + 1]);
        if (!has_neighbor)
            return "No word formed";
    } else {
        // The main word must cover all new tiles, including any old letters
        // between them. The client can place the tiles in any order.
        const int axis = horizontal ? 0 : 1;
        const auto [start, end] = std::minmax_element(
            coordinates.begin(), coordinates.end(),
            [axis](const auto &a, const auto &b) { return a[axis] < b[axis]; });
        for (int i = (*start)[axis]; i <= (*end)[axis]; ++i) {
            if (!(horizontal ? board[i][first[1]] : board[first[0]][i]))
                return "Tiles have gaps";
        }
    }

    // Score the main word once, then each crossing word independently.
    int score = 0;
    if (auto error = ScoreWord_(board, first, horizontal, score); !error.empty())
        return error;
    for (const auto &tile : coordinates) {
        if (auto error = ScoreWord_(board, tile, !horizontal, score);
            !error.empty())
            return error;
    }
    if (!state_.playersState.empty() &&
        state_.playersState[state_.current_player].score >
            std::numeric_limits<int>::max() - score)
        return "Score too high";

    state_.score = score;
    return {};
}

std::string ScrabbleGame::ScoreWord_(const Letters &board,
                                     const std::vector<int> &tile,
                                     bool horizontal, int &score) const {
    const int dx = horizontal ? 1 : 0;
    const int dy = horizontal ? 0 : 1;
    int x = tile[0];
    int y = tile[1];
    while (x >= dx && y >= dy && board[x - dx][y - dy]) {
        x -= dx;
        y -= dy;
    }

    std::u32string word;
    int sum = 0;
    int multiplier = 1;
    constexpr int max_score = std::numeric_limits<int>::max();
    for (; x < width() && y < height() && board[x][y]; x += dx, y += dy) {
        const char32_t letter = *board[x][y];
        word.push_back(letter);
        int points = LetterPoints(letter);
        // Only a tile added by this move activates its square's bonus.
        const auto bonus = state_.board_letters[x][y]
                               ? Bonus::None
                               : static_cast<Bonus>(state_.board_prices[x][y]);
        switch (bonus) {
        case Bonus::None:
            break;
        case Bonus::DoubleLetter:
            points *= 2;
            break;
        case Bonus::TripleLetter:
            points *= 3;
            break;
        case Bonus::DoubleWord:
        case Bonus::TripleWord: {
            const int factor = bonus == Bonus::DoubleWord ? 2 : 3;
            if (multiplier > max_score / factor)
                return "Score too high";
            multiplier *= factor;
            break;
        }
        }
        sum += points;
    }
    if (word.size() < 2)
        return {};
    if (!word_checker(word))
        return "Word does not exist";
    if (sum > (max_score - score) / multiplier)
        return "Score too high";
    score += sum * multiplier;
    return {};
}

std::string
ScrabbleGame::TryPlaceTiles(std::vector<std::vector<int>> &&coordinates,
                            std::vector<char32_t> &&tiles) {
    ClearPlacement();

    if (coordinates.size() != tiles.size())
        return "Coordinates and tiles count mismatch";

    state_.new_tiles_coordinates = std::move(coordinates);
    state_.new_letters = std::move(tiles);

    return TilesCheck_();
}

int ScrabbleGame::SubmitWord() {
    if (state_.score == -1)
        return -1;

    auto &new_tiles = state_.new_letters;
    auto &new_tiles_coordinates = state_.new_tiles_coordinates;

    for (size_t i = 0; i < new_tiles.size(); ++i) {
        const int &tile_x = new_tiles_coordinates[i][0];
        const int &tile_y = new_tiles_coordinates[i][1];
        state_.board_letters[tile_x][tile_y] = new_tiles[i];
    }

    int score = state_.score;
    auto &hand = state_.playersState[state_.current_player].hand;
    for (const char32_t tile : new_tiles) {
        auto it = std::find(hand.begin(), hand.end(), tile);
        if (it != hand.end())
            hand.erase(it);
    }
    state_.FillHand(state_.current_player);

    state_.playersState[state_.current_player].score += score;
    Pass();
    return score;
}

const GameState &ScrabbleGame::get_game_state() const { return state_; }

int ScrabbleGame::width() const {
    return static_cast<int>(state_.board_prices.size());
}

int ScrabbleGame::height() const {
    return static_cast<int>(state_.board_prices.front().size());
}

std::vector<char32_t> ScrabbleGame::get_player_hand(const int64_t id) {
    auto it = std::ranges::find(state_.players, id);
    if (it == state_.players.end())
        return {};
    int idx = std::distance(state_.players.begin(), it);
    LOG_DEBUG() << "get_player_hand: id=" << id << " idx=" << idx
                << " players.size()=" << state_.players.size()
                << " playersState.size()=" << state_.playersState.size();
    return state_.playersState[idx].hand;
}

int ScrabbleGame::check_if_player_joined(const int64_t &user_id) {
    auto finder =
        std::find(state_.players.begin(), state_.players.end(), user_id);
    if (finder == state_.players.end())
        return -1;
    return std::distance(state_.players.begin(), finder);
}

int ScrabbleGame::whose_move() { return state_.current_player; }

int64_t ScrabbleGame::whose_move_id() {
    return state_.players[state_.current_player];
}

void GameState::init_players(std::vector<int64_t> &&players_) {
    players = std::move(players_);
    playersState.resize(players.size());
    for (size_t i = 0; i < players.size(); ++i)
        FillHand(i);
}

int ScrabbleGame::set_players(std::vector<int64_t> players) {
    state_.init_players(std::move(players));
    return 0;
}

int ScrabbleGame::get_players_max() { return players_max_; }

int ScrabbleGame::get_pending_score() const { return state_.score; }

bool ScrabbleGame::Change(const int64_t user_id, std::vector<char32_t> tiles) {
    int idx = check_if_player_joined(user_id);
    if (idx == -1)
        return false;

    auto &hand = state_.playersState[idx].hand;

    for (const char32_t tile : tiles) {
        auto it = std::find(hand.begin(), hand.end(), tile);
        if (it == hand.end())
            return false;
        state_.bag.push_back(*it);
        hand.erase(it);
    }

    state_.FillHand(idx);
    Pass();
    return true;
}

void ScrabbleGame::ClearPlacement() {
    state_.new_tiles_coordinates.clear();
    state_.new_letters.clear();
    state_.score = -1;
}

void ScrabbleGame::Pass() {
    ClearPlacement();
    state_.current_player =
        (state_.current_player + 1) % static_cast<int>(state_.players.size());
}

#ifdef DEBUG
void ScrabbleGame::draw() {

    auto print_char32 = [](char32_t c) {
        std::u32string s(1, c);
        std::wstring_convert<std::codecvt_utf8<char32_t>, char32_t> conv;
        std::string utf8 = conv.to_bytes(s);
        std::cout << utf8;
    };

    const auto &board = state_.board_letters;
    for (int y = 0; y < height(); ++y) {
        for (int x = 0; x < width(); ++x) {
            if (!board[x][y]) {
                std::cout << "* ";
            } else {
                print_char32(*(board[x][y]));
                std::cout << ' ';
            }
        }
        std::cout << '\n';
    }
}
#endif

} // namespace ScrabbleGame
