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
         {U"", U"я", U"абвгдежзийклмноп", U"пилx", U"п*ла", U"кто-то"})
        Expect(scrabble.Check(word) == Verdict::Invalid, "invalid board word");

    Expect(erudit(U"ПИЛА") && erudit(U"РОЗА"), "one valid analysis suffices");
    Expect(scrabble(U"пилы") && !erudit(U"пилы"),
           "singular genitive and plural nominative cannot be combined");
    Expect(erudit(U"ножницы") && !erudit(U"ножниц"), "plural-only noun");

    auto strict = Rules::Erudit();
    strict.fold_yo = false;
    const WordChecker exact(dict, strict);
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
    Expect(exceptions(U"вуз") && exceptions(U"БОНУС") &&
               !dict.Contains(U"бонус") && !exceptions(U"ЁЛКА") &&
               !exceptions(U"пила") && !exceptions(U"кто-то"),
           "house rules and precedence");
    Expect(scrabble(U"ПИЛА") && scrabble(U"ЁЛКА") && !scrabble(U"бонус"),
           "house rules do not change the snapshot");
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
