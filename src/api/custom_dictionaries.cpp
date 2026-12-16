#include "custom_dictionaries.hpp"
#include "settings_name.hpp"

#include <algorithm>
#include <iterator>
#include <map>
#include <utility>
#include <vector>
#include <userver/formats/json/serialize.hpp>
#include <userver/formats/json/value_builder.hpp>
#include <userver/formats/parse/common_containers.hpp>
#include <userver/formats/serialize/common_containers.hpp>
#include <userver/server/handlers/exceptions.hpp>
#include <userver/storages/sqlite/execution_result.hpp>
#include <userver/storages/sqlite/operation_types.hpp>
#include <userver/storages/sqlite/options.hpp>
#include <userver/storages/sqlite/result_set.hpp>
#include <userver/storages/sqlite/transaction.hpp>
#include <utf8.h>

namespace services::http {
using namespace userver;
namespace {

using scrabble::dictionary::Rules;
using scrabble::dictionary::Verdict;
using storages::sqlite::OperationType;
using Modifiers = std::map<std::string, bool>;
constexpr int kMaxDictionaries = 20;
constexpr std::size_t kMaxModifiers = 1000;

struct Summary {
    int64_t id;
    std::string name;
};

struct SavedDictionary {
    std::string name;
    std::string modifiers_json;
    std::string rules_json;
};

[[noreturn]] void Reject(const char *reason) {
    throw server::handlers::ClientError{server::handlers::ExternalBody{reason}};
}

int64_t DictionaryId(const formats::json::Value &body) {
    const auto value = body["dictionary_id"];
    if (!value.IsInt64() || value.As<int64_t>() <= 0)
        Reject("Invalid dictionary id");
    return value.As<int64_t>();
}

std::vector<std::string> ReadTags(const formats::json::Value &value,
                                  const std::vector<std::string> &categories) {
    if (!value.IsArray() || value.GetSize() > categories.size())
        Reject("Invalid dictionary rules");
    std::vector<std::string> tags;
    for (const auto &item : value) {
        if (!item.IsString())
            Reject("Invalid dictionary rules");
        const auto tag = item.As<std::string>();
        if (std::ranges::find(categories, tag) == categories.end() ||
            std::ranges::find(tags, tag) != tags.end())
            Reject("Invalid dictionary rules");
        tags.push_back(tag);
    }
    return tags;
}

Rules ReadRules(const formats::json::Value &value) {
    static const std::vector<std::string> parts{
        "NOUN", "ADJF", "ADJS", "COMP", "VERB", "INFN", "PRTF", "PRTS",
        "GRND", "NUMR", "ADVB", "NPRO", "PRED", "PREP", "CONJ", "PRCL", "INTJ"};
    static const auto categories = Rules{}.exclude;
    if (!value.IsObject())
        Reject("Invalid dictionary rules");
    if (value.IsEmpty())
        return {};
    if (value.GetSize() != 3 || !value["mode"].IsString())
        Reject("Invalid dictionary rules");
    const auto mode = value["mode"].As<std::string>();
    auto selected = ReadTags(value["parts_of_speech"], parts);
    if (mode != "all" && mode != "erudit" && mode != "custom")
        Reject("Invalid dictionary rules");
    if ((mode == "custom") != !selected.empty())
        Reject("Invalid dictionary rules");
    auto rules = mode == "erudit" ? Rules::Erudit() : Rules{};
    if (mode == "custom")
        rules.require_any = std::move(selected);
    rules.exclude = ReadTags(value["exclude"], categories);
    return rules;
}

formats::json::Value RulesJson(const Rules &rules) {
    formats::json::ValueBuilder result;
    const bool erudit = !rules.require_all.empty();
    result["mode"] = erudit ? "erudit" : rules.require_any.empty() ? "all" : "custom";
    if (erudit)
        result["parts_of_speech"].Resize(0);
    else
        result["parts_of_speech"] = rules.require_any;
    result["exclude"] = rules.exclude;
    return result.ExtractValue();
}

std::u32string Decode(const std::string &word) {
    std::u32string result;
    utf8::utf8to32(word.begin(), word.end(), std::back_inserter(result));
    return result;
}

std::string Encode(const std::u32string &word) {
    std::string result;
    utf8::utf32to8(word.begin(), word.end(), std::back_inserter(result));
    return result;
}

std::u32string ReadWord(const formats::json::Value &body) {
    const auto text = ParseSettingsName(body["word"]);
    if (!text)
        Reject("Invalid dictionary word");
    return Decode(*text);
}

} // namespace

CustomDictionaries::Json CustomDictionaries::Search(const Json &body) const {
    std::optional<Json> dictionary;
    std::optional<Rules> filters;
    if (!body["dictionary_id"].IsMissing()) {
        dictionary = Get(body);
        filters = ReadRules((*dictionary)["rules"]);
    }
    const auto [word, verdict, matches, passes_filters] =
        base_.Search(ReadWord(body), 12, filters);
    if (verdict == Verdict::Invalid)
        Reject("Invalid dictionary word");
    formats::json::ValueBuilder response;
    const auto spelling = Encode(word);
    response["word"] = spelling;
    if (dictionary) {
        response["dictionary_id"] = (*dictionary)["dictionary_id"];
        const auto modifier = (*dictionary)["modifiers"][spelling];
        response["allowed"] = modifier.As<bool>(passes_filters);
    }
    response["status"] = verdict == Verdict::Allowed      ? "allowed"
                         : verdict == Verdict::Disallowed ? "excluded"
                                                          : "unknown";
    response["matches"].Resize(0);
    for (const auto &match : matches)
        response["matches"].PushBack(Encode(match));
    return response.ExtractValue();
}

CustomDictionaries::Json
CustomDictionaries::List(std::optional<int64_t> saved_id) const {
    const auto rows = db_->Execute(OperationType::kReadOnly,
                                   "SELECT id, name FROM custom_dictionaries "
                                   "WHERE user_id = $1 ORDER BY id",
                                   user_id_)
                          .AsVector<Summary>();
    formats::json::ValueBuilder response;
    response["dictionaries"].Resize(0);
    if (saved_id)
        response["saved_dictionary_id"] = *saved_id;
    for (const auto &row : rows) {
        formats::json::ValueBuilder item;
        item["dictionary_id"] = row.id;
        item["name"] = row.name;
        response["dictionaries"].PushBack(std::move(item));
    }
    return response.ExtractValue();
}

int64_t CustomDictionaries::Save(const Json &body) const {
    const auto name = ParseSettingsName(body["name"]);
    if (!name)
        Reject("Invalid dictionary name");
    if (!body["dictionary_id"].IsMissing()) {
        const auto id = DictionaryId(body);
        const auto result =
            db_->Execute(OperationType::kReadWrite,
                         "UPDATE OR IGNORE custom_dictionaries SET name = $1 "
                         "WHERE user_id = $2 AND id = $3",
                         *name, user_id_, id)
                .AsExecutionResult();
        if (result.rows_affected)
            return id;
        const auto owned =
            db_->Execute(OperationType::kReadOnly,
                         "SELECT EXISTS(SELECT 1 FROM custom_dictionaries "
                         "WHERE user_id = $1 AND id = $2)",
                         user_id_, id)
                .AsSingleField<int>();
        Reject(owned ? "Dictionary name already exists"
                     : "Dictionary not found");
    }

    const auto result = db_->Execute(OperationType::kReadWrite, R"(
        INSERT INTO custom_dictionaries (user_id, name)
        SELECT $1, $2
        WHERE (SELECT COUNT(*) FROM custom_dictionaries WHERE user_id = $1) < $3
        ON CONFLICT(user_id, name) DO NOTHING
    )",
                                     user_id_, *name, kMaxDictionaries)
                            .AsExecutionResult();
    if (result.rows_affected)
        return result.last_insert_id;
    const auto duplicate =
        db_->Execute(OperationType::kReadOnly,
                     "SELECT EXISTS(SELECT 1 FROM custom_dictionaries "
                     "WHERE user_id = $1 AND name = $2)",
                     user_id_, *name)
            .AsSingleField<int>();
    Reject(duplicate ? "Dictionary name already exists"
                     : "Dictionary limit reached");
}

void CustomDictionaries::Delete(const Json &body) const {
    const auto result =
        db_->Execute(
               OperationType::kReadWrite,
               "DELETE FROM custom_dictionaries WHERE user_id = $1 AND id = $2",
               user_id_, DictionaryId(body))
            .AsExecutionResult();
    if (!result.rows_affected)
        Reject("Dictionary not found");
}

CustomDictionaries::Json CustomDictionaries::Get(const Json &body) const {
    const auto id = DictionaryId(body);
    const auto row =
        db_->Execute(OperationType::kReadOnly,
                     "SELECT name, modifiers_json, rules_json FROM custom_dictionaries "
                     "WHERE user_id = $1 AND id = $2",
                     user_id_, id)
            .AsOptionalSingleRow<SavedDictionary>();
    if (!row)
        Reject("Dictionary not found");
    formats::json::ValueBuilder response;
    response["dictionary_id"] = id;
    response["name"] = row->name;
    response["modifiers"] = formats::json::FromString(row->modifiers_json);
    response["rules"] = RulesJson(ReadRules(formats::json::FromString(row->rules_json)));
    return response.ExtractValue();
}

CustomDictionaries::Json CustomDictionaries::SetRules(const Json &body) const {
    const auto id = DictionaryId(body);
    const auto rules = RulesJson(ReadRules(body["rules"]));
    const auto result =
        db_->Execute(OperationType::kReadWrite,
                     "UPDATE custom_dictionaries SET rules_json = $1 "
                     "WHERE user_id = $2 AND id = $3",
                     formats::json::ToStableString(rules), user_id_, id)
            .AsExecutionResult();
    if (!result.rows_affected)
        Reject("Dictionary not found");
    formats::json::ValueBuilder response;
    response["dictionary_id"] = id;
    response["rules"] = rules;
    return response.ExtractValue();
}

CustomDictionaries::Json CustomDictionaries::SetWord(const Json &body) const {
    const auto id = DictionaryId(body);
    const auto word = Encode(base_.CanonicalWord(ReadWord(body)));
    if (word.empty())
        Reject("Invalid dictionary word");
    const auto allowed = body["allowed"];
    if (allowed.IsMissing() || (!allowed.IsBool() && !allowed.IsNull()))
        Reject("Invalid dictionary modifier");

    // Read under the write lock so independent edits from two tabs compose.
    using Options = storages::sqlite::settings::TransactionOptions;
    auto tx =
        db_->Begin(OperationType::kReadWrite, Options{Options::kImmediate});
    const auto saved =
        tx.Execute("SELECT modifiers_json FROM custom_dictionaries "
                   "WHERE user_id = $1 AND id = $2",
                   user_id_, id)
            .AsOptionalSingleField<std::string>();
    if (!saved)
        Reject("Dictionary not found");
    auto modifiers = formats::json::FromString(*saved).As<Modifiers>();
    if (allowed.IsNull())
        modifiers.erase(word);
    else
        modifiers[word] = allowed.As<bool>();
    if (modifiers.size() > kMaxModifiers)
        Reject("Dictionary word limit reached");
    const auto updated = formats::json::ValueBuilder(modifiers).ExtractValue();
    tx.Execute("UPDATE custom_dictionaries SET modifiers_json = $1 "
               "WHERE user_id = $2 AND id = $3",
               formats::json::ToStableString(updated), user_id_, id)
        .AsExecutionResult();
    tx.Commit();
    formats::json::ValueBuilder response;
    response["dictionary_id"] = id;
    response["modifiers"] = updated;
    return response.ExtractValue();
}

GameDictionary CustomDictionaries::ForGame(const Json &body) const {
    if (body["dictionary_id"].IsMissing())
        return {"", base_};
    const auto dictionary = Get(body);
    const auto rules = ReadRules(dictionary["rules"]);
    auto checker = rules.require_any.empty() && rules.exclude == Rules{}.exclude
                       ? base_
                       : base_.WithRules(rules);
    for (const auto &[word, allowed] : dictionary["modifiers"].As<Modifiers>())
        checker.SetException(Decode(word), allowed);
    return {dictionary["name"].As<std::string>(), std::move(checker)};
}

} // namespace services::http
