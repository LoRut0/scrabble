#include "Dictionary.hpp"

#include <sqlite3.h>

#include <algorithm>
#include <cstdint>
#include <limits>
#include <stdexcept>
#include <utility>

namespace scrabble::dictionary {
namespace {

using Database = std::unique_ptr<sqlite3, decltype(&sqlite3_close)>;

Database Open(const std::filesystem::path &path) {
    sqlite3 *raw = nullptr;
    const int status = sqlite3_open_v2(path.string().c_str(), &raw,
                                       SQLITE_OPEN_READONLY, nullptr);
    Database db(raw, sqlite3_close);
    if (status != SQLITE_OK)
        throw std::runtime_error(path.string() + ": " + sqlite3_errmsg(raw));
    return db;
}

class Query {
  public:
    Query(sqlite3 *db, const char *sql) {
        sqlite3_stmt *raw = nullptr;
        if (sqlite3_prepare_v2(db, sql, -1, &raw, nullptr) != SQLITE_OK)
            throw std::runtime_error(sqlite3_errmsg(db));
        statement_.reset(raw);
    }

    bool Next() {
        const int status = sqlite3_step(statement_.get());
        if (status == SQLITE_DONE)
            return false;
        if (status != SQLITE_ROW)
            throw std::runtime_error(
                sqlite3_errmsg(sqlite3_db_handle(statement_.get())));
        return true;
    }

    std::int64_t Number(int column) const {
        return sqlite3_column_int64(statement_.get(), column);
    }

    std::string Tag(int column) const {
        const auto *tag = sqlite3_column_text(statement_.get(), column);
        if (!tag || !*tag)
            throw std::runtime_error("Missing dictionary grammeme");
        return reinterpret_cast<const char *>(tag);
    }

    std::u16string_view Word() const {
        const auto *text = sqlite3_column_text16(statement_.get(), 0);
        if (!text)
            throw std::runtime_error("Missing dictionary spelling");
        const auto bytes = sqlite3_column_bytes16(statement_.get(), 0);
        return {static_cast<const char16_t *>(text),
                static_cast<std::size_t>(bytes) / sizeof(char16_t)};
    }

  private:
    std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> statement_{
        nullptr, sqlite3_finalize};
};

std::int64_t Scalar(sqlite3 *db, const char *sql) {
    Query query(db, sql);
    if (!query.Next())
        throw std::runtime_error("Missing dictionary metadata");
    return query.Number(0);
}

struct Analysis {
    bool is_lemma;
    std::vector<std::string> tags;

    bool Matches(const Rules &rules) const {
        const auto has = [this](const std::string &tag) {
            return std::find(tags.begin(), tags.end(), tag) != tags.end();
        };
        return (!rules.lemma_only || is_lemma) &&
               std::all_of(rules.require_all.begin(), rules.require_all.end(),
                           has) &&
               (rules.require_any.empty() ||
                std::any_of(rules.require_any.begin(), rules.require_any.end(),
                            has)) &&
               std::none_of(rules.exclude.begin(), rules.exclude.end(), has);
    }
};

bool IsRussianLetter(char32_t ch) {
    return (ch >= U'А' && ch <= U'я') || ch == U'Ё' || ch == U'ё';
}

char16_t NormalizeLetter(char32_t ch, bool fold_yo) {
    if (ch >= U'А' && ch <= U'Я')
        ch += U'а' - U'А';
    if (ch == U'Ё' || ch == U'ё')
        return fold_yo ? u'е' : u'ё';
    return static_cast<char16_t>(ch);
}

// Raw lookups and prefixes need not be valid whole words on the board.
std::u16string Normalize(std::u32string_view word, bool fold_yo) {
    std::u16string result;
    result.reserve(word.size());
    for (char32_t ch : word) {
        if (ch > 0xffff || (ch >= 0xd800 && ch <= 0xdfff))
            return {};
        result.push_back(NormalizeLetter(ch, fold_yo));
    }
    return result;
}

} // namespace

struct Dictionary::Data {
    // Offsets keep the index valid when the shared spelling buffer grows.
    struct Entry {
        std::uint32_t offset;
        std::uint32_t length;
        std::uint32_t analysis;
    };

    std::u16string spellings;
    std::vector<Entry> forms;
    std::vector<Entry> aliases;
    std::vector<Analysis> analyses;

    explicit Data(const std::filesystem::path &path) {
        auto db = Open(path);
        if (Scalar(db.get(), "PRAGMA application_id") != 0x53444943 ||
            Scalar(db.get(), "PRAGMA user_version") != 1)
            throw std::runtime_error("Unsupported dictionary database");
        LoadAnalyses(db.get());
        LoadForms(db.get());
    }

    void LoadAnalyses(sqlite3 *db) {
        Query rows(db, R"(
            SELECT a.id, a.is_lemma, g.grammeme
            FROM analyses a LEFT JOIN analysis_grammemes g ON g.analysis_id = a.id
            ORDER BY a.id, g.grammeme
        )");
        // IDs in a snapshot are dense and start at one.
        analyses.push_back({});
        while (rows.Next()) {
            const auto id = rows.Number(0);
            if (id == static_cast<std::int64_t>(analyses.size()))
                analyses.push_back({rows.Number(1) != 0, {}});
            if (id < 1 || id > std::numeric_limits<std::uint32_t>::max() ||
                id != static_cast<std::int64_t>(analyses.size() - 1))
                throw std::runtime_error("Invalid dictionary analysis ID");
            analyses.back().tags.push_back(rows.Tag(2));
        }
    }

    std::u16string_view Spelling(Entry entry) const {
        return {spellings.data() + entry.offset, entry.length};
    }

    void Append(std::vector<Entry> &index, std::u16string_view word,
                std::uint32_t analysis) {
        if (!index.empty() && Spelling(index.back()) == word) {
            auto entry = index.back();
            entry.analysis = analysis;
            index.push_back(entry);
            return;
        }
        if (word.empty() ||
            word.size() >
                std::numeric_limits<std::uint32_t>::max() - spellings.size())
            throw std::runtime_error("Invalid dictionary spelling or size");
        index.push_back({static_cast<std::uint32_t>(spellings.size()),
                         static_cast<std::uint32_t>(word.size()), analysis});
        spellings.append(word);
    }

    void LoadForms(sqlite3 *db) {
        Query info(db,
                   "SELECT form_count, form_char_count FROM dictionary_info");
        if (!info.Next() || info.Number(0) <= 0 || info.Number(1) <= 0)
            throw std::runtime_error("Invalid dictionary size metadata");
        forms.reserve(static_cast<std::size_t>(info.Number(0)));
        spellings.reserve(static_cast<std::size_t>(info.Number(1)));
        Query rows(db, "SELECT DISTINCT word, analysis_id FROM forms "
                       "ORDER BY word, analysis_id");
        while (rows.Next()) {
            const auto id = rows.Number(1);
            if (id < 1 || id >= static_cast<std::int64_t>(analyses.size()))
                throw std::runtime_error("Unknown dictionary analysis");
            const auto analysis = static_cast<std::uint32_t>(id);
            const auto word = rows.Word();
            Append(forms, word, analysis);
            // Only spellings with ё need a second entry for boards without ё.
            if (word.find(u'ё') != word.npos) {
                std::u16string alias(word);
                std::replace(alias.begin(), alias.end(), u'ё', u'е');
                Append(aliases, alias, analysis);
            }
        }
        if (forms.empty())
            throw std::runtime_error("Empty dictionary");
        const auto less = [this](Entry a, Entry b) {
            return Spelling(a) < Spelling(b);
        };
        std::sort(aliases.begin(), aliases.end(), less);
    }

    template <typename Accept>
    Verdict Lookup(std::u16string_view key, bool fold_yo, Accept accept) const {
        auto result = Verdict::Unknown;
        const auto search = [&](const std::vector<Entry> &index) {
            auto it = std::lower_bound(
                index.begin(), index.end(), key,
                [this](Entry entry, std::u16string_view value) {
                    return Spelling(entry) < value;
                });
            for (; it != index.end() && Spelling(*it) == key; ++it) {
                if (accept(it->analysis))
                    return Verdict::Allowed;
                result = Verdict::Disallowed;
            }
            return result;
        };
        if (search(forms) == Verdict::Allowed)
            return Verdict::Allowed;
        if (fold_yo && key.find(u'е') != key.npos)
            return search(aliases);
        return result;
    }
};

Dictionary::Dictionary(const std::filesystem::path &path)
    : data_(std::make_shared<const Data>(path)) {}

bool Dictionary::Contains(std::u32string_view word, bool fold_yo) const {
    return data_->Lookup(Normalize(word, fold_yo), fold_yo,
                         [](auto) { return true; }) == Verdict::Allowed;
}

Rules Rules::Erudit() {
    Rules rules;
    rules.require_all = {"NOUN", "nomn"};
    rules.require_any = {"sing", "Pltm"};
    return rules;
}

WordChecker::WordChecker(Dictionary dictionary, const Rules &rules)
    : dictionary_(std::move(dictionary)), fold_yo_(rules.fold_yo),
      min_length_(rules.min_length), max_length_(rules.max_length) {
    if (min_length_ == 0 || min_length_ > max_length_)
        throw std::invalid_argument("Invalid word length bounds");
    allowed_.reserve(dictionary_.data_->analyses.size());
    for (const auto &analysis : dictionary_.data_->analyses)
        allowed_.push_back(analysis.Matches(rules));
    for (const auto &word : rules.allow_words)
        SetException(word, true);
    for (const auto &word : rules.deny_words)
        SetException(word, false);
}

WordChecker WordChecker::WithRules(const Rules &rules) const {
    return WordChecker(dictionary_, rules);
}

bool WordChecker::IsValidLength(std::size_t length) const {
    return length >= min_length_ && length <= max_length_;
}

std::optional<std::u16string>
WordChecker::ValidateAndNormalize(std::u32string_view word) const {
    if (!IsValidLength(word.size()))
        return std::nullopt;
    std::u16string key;
    key.reserve(word.size());
    for (const auto ch : word) {
        if (!IsRussianLetter(ch))
            return std::nullopt;
        key.push_back(NormalizeLetter(ch, fold_yo_));
    }
    return key;
}

std::u32string WordChecker::CanonicalWord(std::u32string_view word) const {
    const auto key = ValidateAndNormalize(word);
    if (!key)
        return {};
    return {key->begin(), key->end()};
}

SearchResult WordChecker::Search(std::u32string_view word, std::size_t limit,
                                 const std::optional<Rules> &filters) const {
    const auto key = ValidateAndNormalize(word);
    if (!key)
        return {};
    const auto verdict = CheckKey(*key);
    bool passes = verdict == Verdict::Allowed;
    if (filters) {
        // A preview only needs the analyses of this spelling. Compile the
        // full table once the player actually creates a room.
        const auto &data = *dictionary_.data_;
        passes = data.Lookup(*key, fold_yo_, [&](auto id) {
            return data.analyses[id].Matches(*filters);
        }) == Verdict::Allowed;
    }
    return {{key->begin(), key->end()}, verdict, CompletionsForKey(*key, limit),
            passes};
}

std::vector<std::u32string>
WordChecker::Completions(std::u32string_view prefix, std::size_t limit) const {
    return CompletionsForKey(Normalize(prefix, fold_yo_), limit);
}

std::vector<std::u32string>
WordChecker::CompletionsForKey(std::u16string_view key, std::size_t limit) const {
    if (key.empty() || !limit)
        return {};
    const auto &data = *dictionary_.data_;
    std::vector<std::u32string> result;
    // Each index is sorted. Take at most 'limit' distinct words from each,
    // then merge folded ё spellings with the regular ones.
    const auto collect = [&](const auto &index) {
        auto it = std::lower_bound(index.begin(), index.end(), key,
                                   [&](auto entry, const auto &value) {
                                       return data.Spelling(entry) < value;
                                   });
        const auto start = result.size();
        std::u16string_view previous;
        for (; it != index.end() && result.size() - start < limit; ++it) {
            const auto word = data.Spelling(*it);
            if (!word.starts_with(key))
                break;
            if (word == key || word == previous ||
                (fold_yo_ && word.find(u'ё') != word.npos))
                continue;
            previous = word;
            // OpenCorpora also contains hyphenated and non-Russian forms.
            if (IsValidLength(word.size()) &&
                std::all_of(word.begin(), word.end(), IsRussianLetter))
                result.emplace_back(word.begin(), word.end());
        }
    };
    collect(data.forms);
    if (fold_yo_)
        collect(data.aliases);
    std::sort(result.begin(), result.end());
    result.erase(std::unique(result.begin(), result.end()), result.end());
    if (result.size() > limit)
        result.resize(limit);
    return result;
}

void WordChecker::SetException(std::u32string_view word, bool allowed) {
    if (auto key = ValidateAndNormalize(word))
        exceptions_[std::move(*key)] = allowed;
}

Verdict WordChecker::Check(std::u32string_view word) const {
    const auto key = ValidateAndNormalize(word);
    return key ? CheckKey(*key) : Verdict::Invalid;
}

Verdict WordChecker::CheckKey(const std::u16string &key) const {
    if (const auto it = exceptions_.find(key); it != exceptions_.end())
        return it->second ? Verdict::Allowed : Verdict::Disallowed;
    return dictionary_.data_->Lookup(key, fold_yo_,
                                     [&](auto id) { return allowed_[id]; });
}

} // namespace scrabble::dictionary
