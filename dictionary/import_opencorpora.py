"""Build a standalone SQLite snapshot from an OpenCorpora XML export."""

import argparse
import bz2
import os
import sqlite3
import tempfile
import unicodedata
import xml.etree.ElementTree as ET
from contextlib import closing
from pathlib import Path


SCHEMA = Path(__file__).resolve().parents[1] / "sqlite" / "dictionary.sql"
APPLICATION_ID = 0x53444943  # SDIC


def spelling(element):
    word = element.get("t", "")
    if not word or word != word.strip():
        raise ValueError(f"invalid <{element.tag}> spelling {word!r}")
    return unicodedata.normalize("NFC", word.lower())


def grammemes(element):
    tags = set()
    for tag in element:
        if tag.tag != "g" or not tag.get("v"):
            raise ValueError(f"expected <g v=...> in <{element.tag}>")
        tags.add(tag.get("v"))
    return tags


class Importer:
    def __init__(self, db):
        self.db = db
        self.analysis_ids = {}
        self.lemmas = 0
        self.forms = 0

    def analysis_id(self, tags, is_lemma):
        key = (tuple(sorted(tags)), is_lemma)
        if key not in self.analysis_ids:
            number = len(self.analysis_ids) + 1
            self.db.execute("INSERT INTO analyses VALUES (?, ?)", (number, is_lemma))
            self.db.executemany(
                "INSERT INTO analysis_grammemes VALUES (?, ?)",
                ((number, tag) for tag in key[0]),
            )
            self.analysis_ids[key] = number
        return self.analysis_ids[key]

    def add_lemma(self, lemma):
        lemma_id = int(lemma.get("id", ""))
        if len(lemma) < 2 or lemma[0].tag != "l":
            raise ValueError("expected <l> followed by one or more <f> elements")
        base = spelling(lemma[0])
        common = grammemes(lemma[0])
        if not common:
            raise ValueError("missing lemma grammemes")
        self.db.execute("INSERT INTO lemmas VALUES (?, ?)", (lemma_id, base))
        rows = set()
        for form in lemma[1:]:
            if form.tag != "f":
                raise ValueError(f"unexpected <{form.tag}> in lemma")
            word = spelling(form)
            analysis = self.analysis_id(common | grammemes(form), word == base)
            rows.add((word, analysis, lemma_id))
        self.db.executemany("INSERT INTO forms VALUES (?, ?, ?)", sorted(rows))
        self.lemmas += 1
        self.forms += len(rows)

    def read(self, stream):
        stack = []
        seen_lemmata = False
        for event, elem in ET.iterparse(stream, events=("start", "end")):
            if event == "start":
                if not stack:
                    if elem.tag != "dictionary":
                        raise ValueError("expected an OpenCorpora <dictionary>")
                    version = elem.get("version", "")
                    revision = elem.get("revision", "")
                elif len(stack) == 1 and elem.tag == "lemmata":
                    if seen_lemmata:
                        raise ValueError("duplicate <lemmata>")
                    seen_lemmata = True
                stack.append(elem)
                continue

            stack.pop()
            if len(stack) == 2 and stack[1].tag == "lemmata":
                if elem.tag != "lemma":
                    raise ValueError(f"unexpected <{elem.tag}> in <lemmata>")
                try:
                    self.add_lemma(elem)
                except (ValueError, sqlite3.IntegrityError, OverflowError) as error:
                    raise ValueError(f"lemma {elem.get('id')}: {error}") from error
            # Drop processed siblings, including the large, unused <links> section.
            if len(stack) == 2:
                stack[1].remove(elem)
            elif len(stack) == 1:
                elem.clear()
        if not self.lemmas:
            raise ValueError("empty dictionary")
        # Size hints let the loader allocate the cache before reading the forms.
        self.db.execute(
            """INSERT INTO dictionary_info
               SELECT ?, ?, ?, count(*), sum(length(word)) FROM forms""",
            (version, revision, self.lemmas),
        )


def import_dictionary(source: Path, output: Path):
    if output.is_symlink():
        raise ValueError("the output path must not be a symlink")
    previous = output.stat() if output.exists() else None
    if previous:
        # Refuse to replace an unrelated file, in particular the accounts DB.
        uri = output.resolve().as_uri() + "?mode=ro"
        with closing(sqlite3.connect(uri, uri=True)) as db:
            if db.execute("PRAGMA application_id").fetchone()[0] != APPLICATION_ID:
                raise ValueError(f"{output} is not a Scrabble dictionary")

    output.parent.mkdir(parents=True, exist_ok=True)
    opener = bz2.open if source.suffix == ".bz2" else open
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        snapshot = Path(temp) / "dictionary.sqlite3"
        with closing(sqlite3.connect(snapshot)) as db, opener(source, "rb") as stream:
            db.execute("PRAGMA foreign_keys = ON")
            db.execute("PRAGMA cache_size = -65536")
            db.executescript(SCHEMA.read_text(encoding="utf-8"))
            importer = Importer(db)
            with db:
                importer.read(stream)
        if previous is None:
            os.link(snapshot, output)  # Fail if someone created it during import.
        else:
            if not os.path.samestat(previous, output.lstat()):
                raise ValueError(f"{output} changed during import")
            os.replace(snapshot, output)
    return importer.lemmas, importer.forms


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="dict.opcorpora.xml[.bz2]")
    parser.add_argument("output", type=Path, help="path to a dedicated dictionary DB")
    args = parser.parse_args()
    try:
        lemmas, forms = import_dictionary(args.source, args.output)
    except (OSError, EOFError, ValueError, ET.ParseError, sqlite3.Error) as error:
        parser.exit(1, f"Import failed: {error}\n")
    print(f"Imported {lemmas} lemmas, {forms} form analyses into {args.output}")


if __name__ == "__main__":
    main()
