#pragma once

#include <cstddef>
#include <filesystem>
#include <memory>
#include <optional>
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

struct SearchResult {
    std::u32string word;
    Verdict verdict = Verdict::Invalid;
    std::vector<std::u32string> matches;
    bool passes_filters = false;
};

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
    // Reuse the loaded OpenCorpora data with a fresh set of game rules.
    [[nodiscard]] WordChecker WithRules(const Rules &rules) const;
    // The editor and game share the same spelling and length rules.
    [[nodiscard]] std::u32string CanonicalWord(std::u32string_view word) const;
    // Preview the editor's morphological filters alongside the standard verdict.
    [[nodiscard]] SearchResult
    Search(std::u32string_view word, std::size_t limit,
           const std::optional<Rules> &filters = std::nullopt) const;
    [[nodiscard]] std::vector<std::u32string>
    Completions(std::u32string_view prefix, std::size_t limit) const;
    void SetException(std::u32string_view word, bool allowed);
    [[nodiscard]] Verdict Check(std::u32string_view word) const;
    [[nodiscard]] bool operator()(std::u32string_view word) const {
        return Check(word) == Verdict::Allowed;
    }

  private:
    bool IsValidLength(std::size_t length) const;
    std::optional<std::u16string>
    ValidateAndNormalize(std::u32string_view word) const;
    Verdict CheckKey(const std::u16string &key) const;
    std::vector<std::u32string>
    CompletionsForKey(std::u16string_view key, std::size_t limit) const;

    Dictionary dictionary_;
    bool fold_yo_;
    std::size_t min_length_;
    std::size_t max_length_;
    std::vector<bool> allowed_;
    std::unordered_map<std::u16string, bool> exceptions_;
};

} // namespace scrabble::dictionary
