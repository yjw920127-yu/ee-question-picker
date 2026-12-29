"""Run against a clean standalone checkout. All input is self-authored."""
import hashlib
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "lib")]
import bridge
from bridge import ee

SAMPLE = ROOT / "examples" / "practice.qdb"


class TestBridge(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.out = Path(self.tmp.name) / "selected.qdb"
        self.before = hashlib.sha256(SAMPLE.read_bytes()).digest()
        self.items = [dict(row, bank=1) for row in bridge.catalogue(SAMPLE)]

    def tearDown(self):
        self.assertEqual(hashlib.sha256(SAMPLE.read_bytes()).digest(), self.before)

    def test_catalogue_and_previews(self):
        self.assertEqual(len(self.items), 6)
        self.assertEqual(len(set(r["revision"] for r in self.items)), 6)
        self.assertTrue(all(r["compatible"] and r["hasAnswer"] for r in self.items))
        by_id = bridge.previews(SAMPLE, ["5", "3", "1"])
        self.assertEqual(set(by_id), {"1", "3", "5"})
        self.assertIn("函数", by_id["1"]["stem"])
        self.assertIn("零点", by_id["3"]["stem"])
        self.assertIn("vec", by_id["5"]["stem"])
        self.assertTrue(all(not q["notes"] for q in by_id.values()))
        with self.assertRaises(ee.ImportIssue):
            bridge.previews(SAMPLE, ["4", "20"])

    def test_is_read_only(self):
        with ee.connection(SAMPLE) as db:
            self.assertEqual(db.execute("PRAGMA query_only").fetchone(), (1,))
            self.assertEqual(db.execute("PRAGMA trusted_schema").fetchone(), (0,))

    def test_original_blobs_and_order(self):
        chosen = [self.items[i] for i in (4, 0, 2)]
        with ee.connection(SAMPLE) as db:
            stats = bridge.write_transfer({1: db}, chosen, "备课", self.out)
            self.assertEqual(stats["count"], len(chosen))
            query = "SELECT theme,answer FROM db_bank WHERE id=?"
            blobs = [db.execute(query, (r["id"],)).fetchone() for r in chosen]
        with ee.connection(self.out) as db:
            self.assertEqual(db.execute("PRAGMA quick_check").fetchone(), ("ok",))
            self.assertEqual(db.execute("SELECT theme,answer FROM db_bank ORDER BY id").fetchall(), blobs)
            rows = db.execute("SELECT serial, iid FROM db_directory WHERE type=3 ORDER BY serial").fetchall()
            self.assertEqual(rows, [(1, 1), (2, 2), (3, 3)])
            self.assertEqual(db.execute("SELECT count(mark) FROM db_bank").fetchone(), (0,))
        again = bridge.catalogue(self.out)
        self.assertEqual([x["revision"] for x in again], [x["revision"] for x in chosen])

    def test_rejects_overwrite(self):
        self.out.write_bytes(b"saved")
        with ee.connection(SAMPLE) as db, self.assertRaises(ee.ImportIssue):
            bridge.write_transfer({1: db}, self.items[:1], "本次", self.out)
        self.assertEqual(self.out.read_bytes(), b"saved")

    def test_rejects_stale_or_ambiguous(self):
        with ee.connection(SAMPLE) as db:
            for n, rows in enumerate([[], [dict(self.items[0], revision="0"*64)], [self.items[0]] * 2]):
                with self.subTest(n=n), self.assertRaises(ee.ImportIssue):
                    bridge.write_transfer({1: db}, rows, "本次", self.out.with_name(str(n)+".qdb"))

    def test_content_follows_the_question(self):
        changed = self.out.with_name("test-copy.qdb")
        changed.write_bytes(SAMPLE.read_bytes())
        with closing(sqlite3.connect(changed)) as db:
            db.execute("UPDATE db_bank SET answer=(SELECT answer FROM db_bank WHERE id=2) WHERE id=1")
            db.commit()
        new = bridge.catalogue(changed)
        self.assertEqual(self.items[0]["origin"], new[0]["origin"])
        self.assertNotEqual(self.items[0]["revision"], new[0]["revision"])
        self.assertEqual(self.items[1]["revision"], new[1]["revision"])


if __name__ == "__main__":
    unittest.main()
