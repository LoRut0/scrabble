# Словарь для проверки ходов

При старте сервера `GameHandler` загружает отдельную базу SQLite на
`fs-task-processor` и создаёт `WordChecker` с правилами `Rules{}`.
Каждая новая партия получает копию проверки с общим неизменяемым словарём.
Если база недоступна или несовместима, сервер не запустится.

При `place` игра проверяет основное слово и все новые пересечения.
Одиночную фишку можно поставить, если она образует слово с буквами на поле.
При ошибке предыдущая проверка аннулируется, поэтому `submit` не зафиксирует
отклонённый ход.

## Подготовка данных

При сборке Docker использует локальный архив `dictionary/data/dict.opcorpora.xml.bz2`
или скачивает закреплённую ревизию. После проверки SHA-256 импортёр создаёт
базу в отдельном этапе сборки. В итоговый образ попадает только готовая база.
Для запуска без Docker укажите путь к ней в параметре
`http-game_handler.dictionary-path` конфигурации userver.

Импортёр использует стандартную библиотеку Python 3. Из корня проекта
можно передать свой XML OpenCorpora или архив XML в формате bzip2.

```sh
python3 dictionary/import_opencorpora.py dictionary/data/dict.opcorpora.xml.bz2 dictionary/data/dictionary.sqlite3
```

Для воспроизведения локальной базы подойдёт [снимок OpenCorpora ревизии
417258](https://huggingface.co/datasets/SergeyShk/rumorph-opencorpora).
Авторы данных — участники [OpenCorpora](https://opencorpora.org/),
лицензия [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/).
Следующие команды скачивают только словарь и сверяют SHA-256 перед импортом.

```sh
(
  set -e
  mkdir -p dictionary/data
  archive=dictionary/data/dict.opcorpora.xml.bz2
  curl -fL --retry 3 -o "$archive" \
    https://huggingface.co/datasets/SergeyShk/rumorph-opencorpora/resolve/b8b223d8f5118406c27b67715a91bdbf5c6f5626/dict.opcorpora.xml.bz2
  echo "f27150955c5f0978ece14348096f7d1380fc3564b08fdf99f129ede586309b6c  $archive" | shasum -a 256 -c -
  python3 dictionary/import_opencorpora.py "$archive" dictionary/data/dictionary.sqlite3
)
```

В этой ревизии 391 843 леммы и 5 141 279 разборов. База занимает около
202 МиБ. Для обновления нужно место ещё под одну копию. Данные исключены
из Git. Импортёр читает XML по одной лемме, приводит написания к нижнему
регистру и NFC, сохраняет «ё» и объединяет признаки из `<l>` и каждого
отдельного `<f>`. Правила игры при импорте не применяются.

Одна строка `forms` связывает написание с леммой из `lemmas` и разбором из
`analyses`. В `analysis_grammemes` хранятся признаки разбора. Например,
«пилы» может быть родительным падежом единственного числа или именительным
множественного. Нельзя взять число из первого разбора и падеж из второго.
Достаточно одного разбора, удовлетворяющего всем условиям. Запрос для
просмотра вариантов одного слова можно выполнить в SQLite.

```sql
SELECT l.word AS lemma, f.word, a.is_lemma, group_concat(g.grammeme) AS tags
FROM forms f
JOIN lemmas l ON l.id = f.lemma_id
JOIN analyses a ON a.id = f.analysis_id
JOIN analysis_grammemes g ON g.analysis_id = a.id
WHERE f.word = 'пилы'
GROUP BY f.lemma_id, f.analysis_id;
```

Повторный импорт создаёт временную БД в том же каталоге и заменяет словарь
после успешной обработки всего файла. Пустой или повреждённый XML сохраняет
предыдущую версию. Импортёр откажется заменять базу без идентификатора
словаря `SDIC`. Рабочую базу аккаунтов указывать не нужно.

## Правила партии

По [инструкции Mattel для русской версии Scrabble](https://www.igroved.ru/rules/rules_scrabble_rus.pdf#page=2)
можно использовать слова разных частей речи из согласованного словаря.
Разрешены заимствования и множественное число. Исключаются слова, которые пишут только
с прописной буквы, сокращения, отдельные приставки и суффиксы, написания
с дефисом или апострофом. [Мосигра](https://www.mosigra.ru/scrabble/rules)
отдельно описывает разницу между свободным выбором словоформ в Scrabble
и ограничением на существительные в «Эрудите».

Для игры выбран морфологический словарь OpenCorpora. Он содержит в том числе
описки и гипотетические формы. Профиль `Rules{}` по умолчанию исключает
разборы с пометами `Name`, `Surn`, `Patr`, `Geox`, `Orgn`, `Trad`, `Abbr`,
`Init`, `Erro`, `Dist`, `Hypo`. Точность зависит от разметки словаря.
Отдельного списка аффиксов нет. Например, «по» допустимо как предлог.
Разрешены 2–15 русских букв. Регистр не важен. Для текущего набора фишек
«е» и «ё» равнозначны, это можно отключить через `fold_yo = false`.
Вместо джокера проверке нужно передать выбранную букву.

`Rules::Erudit()` дополнительно требует `NOUN`, `nomn` и хотя бы одну
из помет `sing`, `Pltm`. Так проходят «ножницы», у которых нет формы
единственного числа. Значения помет описаны в [справке по граммемам](https://pymorphy2.readthedocs.io/en/stable/user/grammemes.html).

## Интерфейс C++

```cpp
#include "Dictionary.hpp"
#include <cassert>
#include <functional>

using namespace scrabble::dictionary;

int main() {
    const Dictionary dictionary("dictionary/data/dictionary.sqlite3");
    const WordChecker classic(dictionary);
    const WordChecker erudit(dictionary, Rules::Erudit());

    // Подходит для аргумента word_checker конструктора ScrabbleGame.
    std::function<bool(const std::u32string &)> check = classic;
    assert(dictionary.Contains(U"Москва"));
    assert(classic.Check(U"МОСКВА") == Verdict::Disallowed);
    assert(check(U"бегут") && !erudit(U"бегут"));

    Rules custom;
    custom.require_all = {"NOUN"};            // обязательны все признаки
    custom.require_any = {"nomn", "accs"};    // хотя бы один, если заданы
    custom.exclude.push_back("Slng");         // запрещён любой из списка
    custom.deny_words = {U"пила"};
    custom.allow_words = {U"вуз"};
    const WordChecker local(dictionary, custom);
    assert(!local(U"пила") && local(U"вуз"));
}
```

`Contains` проверяет наличие написания без игровых фильтров. Второй аргумент
`false` различает «е» и «ё». `Check` возвращает `Invalid` для неподходящей
длины или символов, `Unknown` для отсутствующего слова, `Disallowed` для
запрета и `Allowed` для принятого слова. Сначала проверяются алфавит и длина,
затем явный запрет, затем разрешение (даже для слова вне словаря), затем
морфология. Параметр `lemma_only` оставляет написания, совпадающие с `<l t>`
своей леммы. Для отбора падежа используйте соответствующую граммему.

Конструктор `Dictionary` синхронно открывает SQLite только для чтения
и закрывает соединение после загрузки. Отсутствующая или несовместимая
база вызывает исключение. Загружайте словарь один раз вне обработки ходов.
Копии разделяют неизменяемые данные и подходят для параллельного чтения.
`WordChecker` вычисляет таблицу разрешённых разборов один раз при создании.
Для личного словаря с другими фильтрами `WithRules` строит новую таблицу
на том же снимке OpenCorpora. После этого `SetException` добавляет правки
конкретных слов для комнаты. При поиске в редакторе `Search` применяет
выбранные морфологические фильтры только к разборам введённого слова.
Обработчик учитывает правку владельца, если она есть. Список подсказок
включает все подходящие по написанию формы, чтобы можно было найти
и разрешить исключённое слово.

Проверка хода использует двоичный поиск в памяти. После обновления файла
создайте новый `Dictionary` для новых комнат. Ранее созданные проверки
сохранят свою версию до завершения партии.

## Автономная сборка и тесты

Нужны CMake, компилятор C++20 и заголовки SQLite. Для сборки без тестов
добавьте `-DBUILD_TESTING=OFF`. Тесты используют маленький XML и отдельные
временные базы.

```sh
build_dir=$(mktemp -d)
cmake -S src/dictionary -B "$build_dir" -DCMAKE_BUILD_TYPE=Release -DCMAKE_EXPORT_COMPILE_COMMANDS=OFF
cmake --build "$build_dir"
ctest --test-dir "$build_dir" --output-on-failure
```

В сборке бэкенда библиотека подключена как цель `scrabble_dictionary`.
