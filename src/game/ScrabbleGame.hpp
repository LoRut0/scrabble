#pragma once

#include "game/GameSettings.hpp"
#include <userver/engine/condition_variable.hpp>
#include <userver/formats/json/value.hpp>
#include <userver/formats/serialize/to.hpp>
#ifdef DEBUG
#include <iostream>
#endif

// #include <unordered_map>
// #include <map>
// #include <algorithm>
// #include <numeric>
#include <array>
#include <functional>
#include <optional>
#include <random>
#include <string>
#include <vector>

#include <userver/components/component_base.hpp>
#include <userver/engine/async.hpp>
#include <userver/engine/mutex.hpp>
#include <userver/engine/shared_mutex.hpp>
#include <userver/formats/json.hpp>

constexpr std::array<char32_t, 128> defaultTiles{
    {U'А', U'А', U'А', U'А', U'А', U'А', U'А', U'А', U'А', U'А', U'Б', U'Б',
     U'Б', U'В', U'В', U'В', U'В', U'В', U'Г', U'Г', U'Г', U'Д', U'Д', U'Д',
     U'Д', U'Д', U'Е', U'Е', U'Е', U'Е', U'Е', U'Е', U'Е', U'Е', U'Е', U'Ж',
     U'Ж', U'З', U'З', U'И', U'И', U'И', U'И', U'И', U'И', U'И', U'И', U'Й',
     U'Й', U'Й', U'Й', U'К', U'К', U'К', U'К', U'К', U'К', U'Л', U'Л', U'Л',
     U'Л', U'М', U'М', U'М', U'М', U'М', U'Н', U'Н', U'Н', U'Н', U'Н', U'Н',
     U'Н', U'Н', U'О', U'О', U'О', U'О', U'О', U'О', U'О', U'О', U'О', U'О',
     U'П', U'П', U'П', U'П', U'П', U'П', U'Р', U'Р', U'Р', U'Р', U'Р', U'Р',
     U'С', U'С', U'С', U'С', U'С', U'С', U'Т', U'Т', U'Т', U'Т', U'Т', U'У',
     U'У', U'У', U'Ф', U'Х', U'Х', U'Ц', U'Ч', U'Ч', U'Ш', U'Щ', U'Ъ', U'Ы',
     U'Ы', U'Ь', U'Ь', U'Э', U'Ю', U'Я', U'Я', U'Я'}};

namespace ScrabbleGame {

// Keep the assigned letter and the physical tile distinct for the whole game.
struct Tile {
    char32_t letter;
    bool joker = false;

    char32_t HandLetter() const { return joker ? U'*' : letter; }
    bool operator==(const Tile &) const = default;
};

using Letters = std::vector<std::vector<std::optional<Tile>>>;

struct PlayerState {
    std::vector<char32_t> hand;
    int score = 0;
    int passes = 0; // Since anyone last submitted a word or exchanged tiles.
    bool surrendered = false;
};

enum class EndReason { Passes, EmptyBag, LastPlayer, ForceEnded };

struct PlayerResult {
    int place; // Force-ended games have no ranking and use zero.
    std::string outcome;
};

struct GameState {
  public:
    friend class ViewBuilder;

    // max num of tiles in player hand
    unsigned long TILES_MAX_IN_HAND;
    JokerScoring joker_scoring;

    // Coordinates and assigned tiles in the order sent by the player.
    std::vector<std::vector<int>> new_tiles_coordinates;
    std::vector<Tile> new_tiles;
    // A valid all-joker word can score zero. -1 means no valid placement.
    int score = -1;

    std::vector<PlayerState> playersState;
    int current_player =
        0; // index in playersState; host (players[0]) moves first
    //
    /*
     * @brief vector that holds ids of players [0] - is host
     */
    std::vector<int64_t> players;

    std::vector<char32_t> bag;
    // Count successful placements only. Passing and exchanging leave the board unchanged.
    int submitted_moves = 0;
    std::optional<EndReason> end_reason;
    int PlayersYetToPass() const;
    // Same seat order as players and playersState.
    std::vector<PlayerResult> Results(EndReason reason) const;

    // Both matrices use [x][y]. A bonus is active while its square is empty.
    Letters board_letters;
    Prices board_prices;
    // Only tiles added on the previous turn. Their values live on the board.
    std::vector<std::vector<int>> last_move_coordinates;

    /*
     * @brief fills player's hand with tiles
     *
     * @param {index} player index fron vector playersState
     */
    void FillHand(const int index);

    void init_players(std::vector<int64_t> &&players);

    /*
     * @brief constructor of GameState
     *
     * @param settings Room rules fixed when the game is created.
     * @param {bag_size} number of tiles in bag
     * @param {jokers_num} number of jokers in bag
     * @param {default_tiles} array with all possible tiles with tiles necessary
     * frequency
     */
    GameState(GameSettings settings, const int &bag_size, const int &jokers_num,
              const std::array<char32_t, 128> &default_tiles);

  private:
    std::mt19937 randomizer{std::random_device{}()};
    /*
     * @brief fills players bags with tiles, used in initializer
     */
    void FillBag_(const int &bag_size, const int &jokers_num,
                  const std::array<char32_t, 128> &default_tiles);
    /*
     * @brief Tries to draw a Tile from bag
     * @retval {char32_t} returns letter from bag (random), if value of char ==
     * 0, then bag is empty
     */
    char32_t DrawTile_();
};

class ScrabbleGame {
  public:
    /*
     * @brief Creates new game instance with default values
     *
     * @param settings Validated board layout and room rules, including player count.
     * @param {bag_size} how much letters in bag
     * @param {jokers_num} how much jokers in bag
     * @param {default_tiles} array with all possible tiles with tiles necessary
     * frequency
     */
    ScrabbleGame(std::function<bool(const std::u32string &word)> word_checker,
                 GameSettings settings = {},
                 const int &bag_size = kBagSize, const int &jokers_num = 3,
                 const std::array<char32_t, 128> &default_tiles = defaultTiles);

    /*
     * @brief Tries to place a word on board (validates a pending placement)
     *
     * @param {coordinates} vector{{x,y}, ...} where Tiles placed
     * @param letters Assigned letters in coordinate order.
     * @param joker_indices Use a joker at these positions even when a matching
     *        letter is available. Other positions prefer an exact match.
     *
     * @note on success state_.score holds the score for the pending placement;
     *       on any failure state_.score is left at -1
     * @retval {""} placement is valid
     * @retval {non-empty} human-readable reason the placement was rejected
     *         (never throws, so callers can report it directly)
     */
    std::string TryPlaceTiles(std::vector<std::vector<int>> &&coordinates,
                              const std::vector<char32_t> &letters,
                              const std::vector<int> &joker_indices = {});

    /*
     * @brief Places tiles on board if possible
     *
     * @retval {state_.score>=0} score for tiles, if tiles is placed
     * @retval {state_.score==-1} if tiles can't be placed
     */
    int SubmitWord();

    const GameState &get_game_state() const;
    // Roll back a final action if the room failed to persist its results.
    void RestoreState(GameState &&state);
    int width() const;
    int height() const;

    std::vector<char32_t> get_player_hand(const int64_t id);

    /*
     * @brief sets players to inputted vector [0] - host user_id
     * @param {players} vector of user_id, empties while executing
     * @retval {0} OK
     */
    int set_players(std::vector<int64_t> players);

    /*
     * @brief returns max players number
     */
    int get_players_max() const { return players_max_; }

    /*
     * @brief checks if player joined a game
     * @retval {int} order of player
     * @retval {-1} not joined
     */
    int check_if_player_joined(const int64_t &user_id);

    /*
     * @brief starts the game with current player list
     * @retval {1} game is already ongoing
     * @retval {0} OK
     */
    int start();

    /*
     * @brief returns score for currently placed but not yet submitted tiles
     * @retval {-1} no valid placement pending
     * @retval {>=0} score for pending placement
     */
    int get_pending_score() const;

    // Recall a draft without passing the turn.
    void ClearPlacement();

    /*
     * @brief passes the current player's turn: clears pending tiles and
     * advances current_player
     */
    void Pass();

    // A player can surrender even during another player's turn.
    bool Surrender(int64_t user_id);

    /*
     * @brief exchanges tiles from the given player's hand with new ones from
     * the bag
     * @param {user_id} id of the player whose hand is modified
     * @param {tiles} tiles to return to the bag
     * @retval {true} OK
     * @retval {false} invalid turn, empty exchange or missing tiles
     */
    bool Change(const int64_t user_id, std::vector<char32_t> tiles);

    /*
     * @returns index of player whose turn is now
     */
    int whose_move();

    /*
     * @returns id of player whose turn is now
     */
    int64_t whose_move_id();

#ifdef DEBUG
    void draw();
#endif

  private:
    const int players_max_;

    GameState state_;
    std::function<bool(const std::u32string &word)> word_checker;

    void CompleteMove_();
    void ResolveTurn_(int acting_player);

    /*
     * @brief Checks the pending placement inside TryPlaceTiles()
     *
     * @param {word_checker(std::u32string&)} function to check existence of
     * words, should return true if word exists, else if not
     *
     * @note on success state_.score is set to the placement score; on failure
     *       state_.score is set to -1
     * @retval {""} placement is valid
     * @retval {non-empty} reason the placement was rejected (never throws)
     */
    std::string TilesCheck_();

    class BoardPreview;

    // Add the word through this tile to the pending score or return an error.
    std::string ScoreWord_(const BoardPreview &board,
                           const std::vector<int> &tile, bool horizontal,
                           int &score) const;
};

} // namespace ScrabbleGame
