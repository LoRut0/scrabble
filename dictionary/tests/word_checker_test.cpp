#include "Dictionary.hpp"

#include <functional>
#include <iostream>
#include <stdexcept>
#include <string>

using namespace scrabble::dictionary;

void Expect(bool condition, const char *message) {
    if (!condition)
        throw std::runtime_error(message);
}

int main(int argc, char **argv) try {
    Expect(argc == 2, "expected the sample dictionary path");
    const Dictionary dict(argv[1]);
    const WordChecker scrabble(dict);
    const WordChecker erudit(dict, Rules::Erudit());

    Expect(dict.Contains(U"Москва") && !dict.Contains(U"ыыы"), "raw lookup");
    Expect(scrabble.Check(U"МОСКВА") == Verdict::Disallowed, "proper name");
    Expect(scrabble.Check(U"ыыы") == Verdict::Unknown, "missing word");
    Expect(scrabble.Check(U"вуз") == Verdict::Disallowed, "abbreviation");
    Expect(scrabble.Check(U"По") == Verdict::Allowed && !erudit(U"по"),
           "preposition");
    for (auto word :
         {U"", U"я", U"абвгдежзийклмноп", U"пилx", U"п*ла", U"кто-то", U"пи😀"}) {
        Expect(scrabble.Check(word) == Verdict::Invalid, "invalid board word");
        const auto result = scrabble.Search(word, 12);
        Expect(result.verdict == Verdict::Invalid && result.word.empty() &&
                   result.matches.empty() && scrabble.CanonicalWord(word).empty(),
               "invalid words have no canonical spelling or matches");
    }

    const auto prefix = scrabble.Search(U"Ёл", 12);
    Expect(prefix.word == U"ел" && prefix.verdict == Verdict::Unknown &&
               prefix.matches == std::vector<std::u32string>{U"елка"},
           "search folds the prefix for display and completions");
    Expect(scrabble.Completions(U"Ё", 1) == prefix.matches,
           "standalone completions accept a single letter");

    Expect(erudit(U"ПИЛА") && erudit(U"РОЗА"), "one valid analysis suffices");
    Expect(scrabble(U"пилы") && !erudit(U"пилы"),
           "singular genitive and plural nominative cannot be combined");
    Expect(erudit(U"ножницы") && !erudit(U"ножниц"), "plural-only noun");

    auto strict = Rules::Erudit();
    strict.fold_yo = false;
    const WordChecker exact(dict, strict);
    const auto tree = exact.Search(U"ЁлКа", 0);
    Expect(tree.word == U"ёлка" && tree.verdict == Verdict::Allowed &&
               tree.matches.empty(),
           "search keeps yo when folding is disabled");
    Expect(dict.Contains(U"ЕЛКА") && !dict.Contains(U"ЕЛКА", false),
           "optional yo folding");
    Expect(exact(U"ЁлКа") && exact.Check(U"елка") == Verdict::Unknown,
           "case-insensitive exact spelling");
    Expect(exact(U"осёл") && exact.Check(U"осел") == Verdict::Disallowed,
           "noun and verb with different spelling");
    Expect(erudit(U"ОСЕЛ") && erudit(U"ОСЁЛ"),
           "folded noun is still available");

    Rules custom;
    custom.require_all = {"NOUN", "gent"};
    custom.require_any = {"sing"};
    const WordChecker genitive(dict, custom);
    Expect(genitive(U"пилы") && !genitive(U"пила") && !genitive(U"ножниц"),
           "custom grammar");
    custom = Rules{};
    custom.lemma_only = true;
    custom.exclude.clear();
    const WordChecker lemmas(dict, custom);
    Expect(lemmas(U"пила") && !lemmas(U"пилы") && lemmas(U"вуз"),
           "custom lemma filter");
    Rules house;
    house.allow_words = {U"ВУЗ", U"бонус", U"ёлка", U"кто-то"};
    house.deny_words = {U"елка", U"ПИЛА"};
    const WordChecker exceptions(dict, house);
    Expect(exceptions.Search(U"ЁлКа", 12).verdict == Verdict::Disallowed,
           "search and game apply the same normalized ban");
    Expect(exceptions(U"вуз") && exceptions(U"БОНУС") &&
               !dict.Contains(U"бонус") && !exceptions(U"ЁЛКА") &&
               !exceptions(U"пила") && !exceptions(U"кто-то"),
           "house rules and precedence");
    Expect(scrabble(U"ПИЛА") && scrabble(U"ЁЛКА") && !scrabble(U"бонус"),
           "house rules do not change the snapshot");
    Rules personal;
    personal.require_any = {"PREP", "VERB"};
    personal.exclude.clear();
    const auto first_room = scrabble.WithRules(personal);
    Expect(first_room(U"ПО") && !first_room(U"Москва") && first_room(U"ОСЁЛ"),
           "any selected part of speech with folded yo");
    personal.require_any = {"NOUN"};
    auto second_room = scrabble.WithRules(personal);
    Expect(second_room(U"Москва") && !second_room(U"по") && first_room(U"по") &&
               !scrabble(U"Москва"), "independent room filters");
    for (auto word : {U"по", U"роза", U"Москва", U"пилы", U"вуз", U"осёл", U"ыы"}) {
        const auto hit = scrabble.Search(word, 12, personal);
        Expect(hit.passes_filters == second_room(word) &&
                   hit.verdict == scrabble.Check(word), "preview matches room");
        Expect(scrabble.Search(word, 12, Rules::Erudit()).passes_filters == erudit(word),
               "Erudit preview matches room");
    }
    second_room.SetException(U"МОСКВА", false);
    second_room.SetException(U"по", true);
    Expect(!second_room(U"Москва") && second_room(U"по"), "overrides take precedence");
    Rules lengths;
    lengths.min_length = 3;
    lengths.max_length = 4;
    const WordChecker short_words(dict, lengths);
    Expect(!short_words(U"по") && short_words(U"пила") &&
               !short_words(U"розаа") &&
               short_words.Check(U"ножницы") == Verdict::Invalid,
           "custom length bounds");
    const std::function<bool(const std::u32string &)> callback = scrabble;
    Expect(callback(U"пилы") && !callback(U"вуз"), "independent game callback");
    return 0;
} catch (const std::exception &error) {
    std::cerr << error.what() << '\n';
    return 1;
}
