#pragma once

#include <cstddef>
#include <filesystem>
#include <memory>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

namespace scrabble::dictionary {

// Defaults for the Russian board. All constraints apply to a single parse.
struct Rules {
    bool fold_yo = true;
    bool lemma_only = false;
    std::size_t min_length = 2;
    std::size_t max_length = 15;
    std::vector<std::string> require_all;
    std::vector<std::string> require_any;
    std::vector<std::string> exclude = {"Name", "Surn", "Patr", "Geox",
                                        "Orgn", "Trad", "Abbr", "Init",
                                        "Erro", "Dist", "Hypo"};
    // Per-game exceptions still have to fit the board. A ban wins a tie.
    std::vector<std::u32string> allow_words;
    std::vector<std::u32string> deny_words;

    static Rules Erudit();
};

enum class Verdict { Allowed, Invalid, Unknown, Disallowed };

// Construction reads a snapshot and closes SQLite. Copies share its data.
class Dictionary {
  public:
    explicit Dictionary(const std::filesystem::path &path);
    [[nodiscard]] bool Contains(std::u32string_view word,
                                bool fold_yo = true) const;

  private:
    friend class WordChecker;
    struct Data;
    std::shared_ptr<const Data> data_;
};

// Copyable callback for ScrabbleGame. No database or mutable state per turn.
class WordChecker {
  public:
    explicit WordChecker(Dictionary dictionary, const Rules &rules = {});
    [[nodiscard]] Verdict Check(std::u32string_view word) const;
    [[nodiscard]] bool operator()(std::u32string_view word) const {
        return Check(word) == Verdict::Allowed;
    }

  private:
    Dictionary dictionary_;
    bool fold_yo_;
    std::size_t min_length_;
    std::size_t max_length_;
    std::vector<bool> allowed_;
    std::unordered_map<std::u16string, bool> exceptions_;
};

} // namespace scrabble::dictionary
