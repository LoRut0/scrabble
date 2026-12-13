-- Standalone OpenCorpora snapshot. Do not apply to the accounts database.
PRAGMA application_id = 0x53444943; -- SDIC
PRAGMA user_version = 1;

CREATE TABLE dictionary_info (
    version TEXT NOT NULL,
    revision TEXT NOT NULL,
    lemma_count INTEGER NOT NULL,
    form_count INTEGER NOT NULL,
    form_char_count INTEGER NOT NULL
);

CREATE TABLE lemmas (
    id INTEGER PRIMARY KEY CHECK (id > 0),
    word TEXT NOT NULL CHECK (word <> '')
);

-- Each distinct combination of lemma + form grammemes is stored once.
CREATE TABLE analyses (
    id INTEGER PRIMARY KEY CHECK (id > 0),
    is_lemma INTEGER NOT NULL CHECK (is_lemma IN (0, 1))
);

CREATE TABLE analysis_grammemes (
    analysis_id INTEGER NOT NULL REFERENCES analyses(id),
    grammeme TEXT NOT NULL CHECK (grammeme <> ''),
    PRIMARY KEY (analysis_id, grammeme)
) WITHOUT ROWID;

-- The primary key also supports lookups by spelling and sequential cache loads.
-- Different lemmas and different parses of one spelling must survive import.
CREATE TABLE forms (
    word TEXT NOT NULL CHECK (word <> ''),
    analysis_id INTEGER NOT NULL REFERENCES analyses(id),
    lemma_id INTEGER NOT NULL REFERENCES lemmas(id),
    PRIMARY KEY (word, analysis_id, lemma_id)
) WITHOUT ROWID;
