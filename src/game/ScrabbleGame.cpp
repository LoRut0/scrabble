#include "ScrabbleGame.hpp"
#include "utils/utils.hpp"
#include <algorithm>
#include <codecvt>
#include <cstddef>
#include <locale>
#include <optional>
#include <string>
#include <userver/components/component_base.hpp>
#include <userver/formats/json/value_builder.hpp>
#include <userver/logging/log.hpp>
#include <userver/server/handlers/exceptions.hpp>

namespace ScrabbleGame {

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
    std::function<bool(const std::u32string &word)> word_checker,
    const int &tiles_max, const int &players_num, const int &bag_size,
    const int &jokers_num, const std::array<char32_t, 128> &default_tiles)
    : players_max_(players_num),
      state_(tiles_max, bag_size, jokers_num, default_tiles),
      word_checker(word_checker) {};

// TODO: players_num should migrate to GameRoom or not...
GameState::GameState(const int &tiles_max, const int &bag_size,
                     const int &jokers_num,
                     const std::array<char32_t, 128> &default_tiles)
    : TILES_MAX_IN_HAND(tiles_max),
      board_letters(
          15, std::vector<std::optional<char32_t>>(15)) // 15 is board dimension
      ,
      board_prices(15, std::vector<int>(15, -1)),
      randomizer(bag_size, jokers_num) {
    bag.resize(bag_size);
    FillBag_(bag_size, jokers_num, default_tiles);
    // TODO: dimensions of board must be settable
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
    auto &coordinates = state_.new_tiles_coordinates;
    auto &tiles = state_.new_letters;

    if (coordinates.empty())
        return "No tiles to place";

    // Validate every coordinate is well-formed and inside the board before we
    // ever index into the board, so bad client input can't cause out-of-range
    // access (which would be UB / an abort, not a catchable error).
    const int board_w = static_cast<int>(state_.board_letters.size());
    for (const auto &c : coordinates) {
        if (c.size() < 2)
            return "Malformed coordinate";
        const int x = c[0];
        const int y = c[1];
        if (x < 0 || x >= board_w || y < 0 ||
            y >= static_cast<int>(state_.board_letters[x].size()))
            return "Coordinates out of board";
    }

    auto new_board = state_.board_letters;

    bool horizontal = true;
    bool vertical = true;
    const std::vector<int> &first = coordinates[0];
    for (size_t i = 1; i < coordinates.size(); i++) {
        if (coordinates[i][0] != first[0])
            vertical = false;
        if (coordinates[i][1] != first[1])
            horizontal = false;
    }

    if (!vertical && !horizontal)
        return "Tiles are not in line";

    for (size_t i = 0; i < coordinates.size(); i++) {
        const auto &tile_coords = coordinates[i];

        if (new_board[tile_coords[0]][tile_coords[1]])
            return "Coordinates already occupied by another Tile";

        new_board[tile_coords[0]][tile_coords[1]] = tiles[i];
    }

    // GetNewWords_ reads the main word through the first new tile. All
    // remaining tiles must belong to that same run, even in arbitrary order.
    const int axis = horizontal ? 0 : 1;
    const auto [start, end] = std::minmax_element(
        coordinates.begin(), coordinates.end(),
        [axis](const auto &a, const auto &b) { return a[axis] < b[axis]; });
    for (int i = (*start)[axis]; i <= (*end)[axis]; ++i) {
        if (!(horizontal ? new_board[i][first[1]] : new_board[first[0]][i]))
            return "Tiles have gaps";
    }

    const auto words =
        GetNewWords_(new_board, coordinates, horizontal);
    if (words.empty())
        return "No word formed";

    int score = 0;
    for (const auto &word : words) {
        if (!word_checker(word)) {
            state_.score = -1;
            return "Word does not exist";
        }
        score += calculate_score_(word);
    }

    state_.score = score;
    return "";
}

int ScrabbleGame::calculate_score_(const std::u32string &word) const {
    int score = 0;
    for (const char32_t &letter : word) {
        switch (letter) {
        case U'А':
            score += 1;
            break;
        case U'Б':
            score += 3;
            break;
        case U'В':
            score += 2;
            break;
        case U'Г':
            score += 3;
            break;
        case U'Д':
            score += 2;
            break;
        case U'Е':
            score += 1;
            break;
        case U'Ж':
            score += 5;
            break;
        case U'З':
            score += 5;
            break;
        case U'И':
            score += 1;
            break;
        case U'Й':
            score += 2;
            break;
        case U'К':
            score += 2;
            break;
        case U'Л':
            score += 2;
            break;
        case U'М':
            score += 2;
            break;
        case U'Н':
            score += 1;
            break;
        case U'О':
            score += 1;
            break;
        case U'П':
            score += 2;
            break;
        case U'Р':
            score += 2;
            break;
        case U'С':
            score += 2;
            break;
        case U'Т':
            score += 2;
            break;
        case U'У':
            score += 3;
            break;
        case U'Ф':
            score += 10;
            break;
        case U'Х':
            score += 5;
            break;
        case U'Ц':
            score += 10;
            break;
        case U'Ч':
            score += 5;
            break;
        case U'Ш':
            score += 10;
            break;
        case U'Щ':
            score += 10;
            break;
        case U'Ъ':
            score += 10;
            break;
        case U'Ы':
            score += 5;
            break;
        case U'Ь':
            score += 5;
            break;
        case U'Э':
            score += 10;
            break;
        case U'Ю':
            score += 10;
            break;
        case U'Я':
            score += 3;
            break;
        }
    }
    return score;
}

std::string
ScrabbleGame::TryPlaceTiles(std::vector<std::vector<int>> &&coordinates,
                            std::vector<char32_t> &&tiles) {
    state_.score = -1;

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

std::vector<std::u32string> ScrabbleGame::GetNewWords_(
    std::vector<std::vector<std::optional<char32_t>>> &new_board_letters,
    std::vector<std::vector<int>> &coordinates, const bool &horizontal) {
    // TODO: may be better to have possibility to place tiles not in a row
    std::vector<std::u32string> words;
    if (horizontal) {
        // horizontal check
        {
            std::u32string word =
                horizontal_check_(new_board_letters, coordinates[0]);
            if (word.size() > 1)
                words.push_back(word);
        }
        // vertical checks
        for (size_t i = 0; i < coordinates.size(); i++) {
            std::u32string word =
                vertical_check_(new_board_letters, coordinates[i]);
            if (word.size() > 1)
                words.push_back(word);
        }
    } else {
        // horizontal check
        for (size_t i = 0; i < coordinates.size(); i++) {
            std::u32string word =
                horizontal_check_(new_board_letters, coordinates[i]);
            if (word.size() > 1)
                words.push_back(word);
        }
        // vertical checks
        {
            std::u32string word =
                vertical_check_(new_board_letters, coordinates[0]);
            if (word.size() > 1)
                words.push_back(word);
        }
    }
    return words;
}

GameState ScrabbleGame::get_game_state() { return state_; }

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

std::u32string ScrabbleGame::horizontal_check_(
    std::vector<std::vector<std::optional<char32_t>>> &new_board_letters,
    std::vector<int> &tile_coords) {
    std::u32string word;
    const int &tile_x = tile_coords[0];
    const int &tile_y = tile_coords[1];

    for (int x = tile_x - 1; x >= 0; x--) {
        if (!new_board_letters[x][tile_y])
            break;
        word += *(new_board_letters[x][tile_y]);
    }
    word = std::u32string(word.rbegin(), word.rend()) +
           *(new_board_letters[tile_x][tile_y]);
    for (size_t x = tile_x + 1; x < new_board_letters.size(); x++) {
        if (!new_board_letters[x][tile_y])
            break;
        word += *(new_board_letters[x][tile_y]);
    }

    return word;
}

std::u32string ScrabbleGame::vertical_check_(
    std::vector<std::vector<std::optional<char32_t>>> &new_board_letters,
    std::vector<int> &tile_coords) {
    std::u32string word;
    const int &tile_x = tile_coords[0];
    const int &tile_y = tile_coords[1];

    for (int y = tile_y - 1; y >= 0; y--) {
        if (!new_board_letters[tile_x][y])
            break;
        word += *(new_board_letters[tile_x][y]);
    }
    word = std::u32string(word.rbegin(), word.rend()) +
           *(new_board_letters[tile_x][tile_y]);
    for (size_t y = tile_y + 1; y < new_board_letters[0].size(); y++) {
        if (!new_board_letters[tile_x][y])
            break;
        word += *(new_board_letters[tile_x][y]);
    }

    return word;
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

void ScrabbleGame::Pass() {
    state_.new_tiles_coordinates.clear();
    state_.new_letters.clear();
    state_.score = -1;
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
    for (size_t x = 0; x < board.size(); ++x) {
        for (size_t y = 0; y < board[0].size(); ++y) {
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
