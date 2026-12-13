import bz2
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path


IMPORTER = Path(__file__).resolve().parents[1] / "import_opencorpora.py"
HEADER = '<dictionary version="0.92" revision="1"><lemmata>'
FOOTER = "</lemmata></dictionary>"
PREPOSITION = '<lemma id="9"><l t="для"><g v="PREP"/></l><f t="для"/></lemma>'
XML = HEADER + """
    <lemma id="1">
        <l t="пила"><g v="NOUN"/></l>
        <f t="пила"><g v="sing"/><g v="nomn"/></f>
        <f t="пилы"><g v="sing"/><g v="gent"/></f>
        <f t="пилы"><g v="plur"/><g v="nomn"/></f>
    </lemma>
    <lemma id="2">
        <l t="пил"><g v="VERB"/><g v="impf"/></l>
        <f t="пил"><g v="past"/><g v="masc"/></f>
        <f t="пила"><g v="past"/><g v="femn"/></f>
    </lemma>
""" + PREPOSITION + FOOTER


class ImportTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.db = Path(directory.name) / "dictionary.sqlite"

    def import_xml(self, xml, *, compressed=False, success=True):
        source = self.db.with_suffix(".xml.bz2" if compressed else ".xml")
        data = xml.encode("utf-8")
        source.write_bytes(bz2.compress(data) if compressed else data)
        result = subprocess.run(
            [sys.executable, IMPORTER, source, self.db], capture_output=True, text=True
        )
        self.assertEqual(result.returncode == 0, success, result.stderr)

    def test_analyses(self):
        self.import_xml(XML, compressed=True)
        with closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])
            rows = db.execute("""
                SELECT l.word, f.word, a.is_lemma, group_concat(g.grammeme)
                FROM forms f
                JOIN lemmas l ON l.id = f.lemma_id
                JOIN analyses a ON a.id = f.analysis_id
                JOIN analysis_grammemes g ON g.analysis_id = a.id
                GROUP BY f.lemma_id, f.word, f.analysis_id
            """)
            self.assertCountEqual(
                [
                    (lemma, word, base, sorted(tags.split(",")))
                    for lemma, word, base, tags in rows
                ],
                [
                    ("пила", "пила", 1, ["NOUN", "nomn", "sing"]),
                    ("пила", "пилы", 0, ["NOUN", "gent", "sing"]),
                    ("пила", "пилы", 0, ["NOUN", "nomn", "plur"]),
                    ("пил", "пил", 1, ["VERB", "impf", "masc", "past"]),
                    ("пил", "пила", 0, ["VERB", "femn", "impf", "past"]),
                    ("для", "для", 1, ["PREP"]),
                ],
            )

    def test_reimport_replaces_all_forms(self):
        self.import_xml(XML)
        self.import_xml(HEADER + PREPOSITION + FOOTER, compressed=True)
        with closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(db.execute("SELECT word FROM forms").fetchall(), [("для",)])

    def test_invalid_input_preserves_dictionary(self):
        self.import_xml(XML)
        original = self.db.read_bytes()
        for malformed in ("", HEADER + FOOTER, XML[:-1], XML.replace('t="для"', 't=""')):
            with self.subTest(xml=malformed):
                self.import_xml(malformed, success=False)
                self.assertEqual(self.db.read_bytes(), original)

    def test_unrelated_database_is_protected(self):
        with closing(sqlite3.connect(self.db)) as db:
            db.execute("CREATE TABLE users (id INTEGER PRIMARY KEY)")
        original = self.db.read_bytes()
        self.import_xml(XML, success=False)
        self.assertEqual(self.db.read_bytes(), original)


if __name__ == "__main__":
    unittest.main()
