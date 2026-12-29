"""Run against a clean standalone checkout. All input is self-authored."""
import hashlib
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch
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

    def test_index_preview_and_hints_share_the_catalogue_decode(self):
        with patch.object(ee.wsd, "read_stylesheet", wraps=ee.wsd.read_stylesheet) as read, \
                patch.object(ee, "payload", wraps=ee.payload) as decode:
            rows = bridge.catalogue(SAMPLE)
            self.assertEqual(read.call_count, len(rows))
            self.assertEqual(decode.call_count, len(rows))
        with ee.connection(SAMPLE) as db:
            expected = [bridge.wsd_import.review_key(theme)
                        for theme, in db.execute("SELECT theme FROM db_bank ORDER BY id")]
        self.assertTrue(all(expected))
        self.assertEqual([r["reviewKey"] for r in rows], expected)
        self.assertIn(r"$f(x)=\frac{x+1}{x-2}$", rows[0]["indexStem"])
        self.assertIn(r"$x\in [1,2)$", rows[1]["indexStem"])
        self.assertIn("\nA. $-2$", rows[2]["indexStem"])
        self.assertIn("D. $4$", rows[2]["indexStem"])
        self.assertEqual([r["plain"] for r in rows], [r["plain"] for r in ee.catalogue(SAMPLE)])

    def test_failed_index_rendering_preserves_search_and_review(self):
        with patch.object(bridge.wsd_import._IndexText, "add", side_effect=ValueError):
            rows = bridge.catalogue(SAMPLE)
        for before, row in zip(self.items, rows, strict=True):
            self.assertEqual(row["indexStem"], "")
            for key in ("plain", "heading", "signals", "revision", "stemKey", "reviewKey"):
                self.assertEqual(row[key], before[key])

    def test_source_heading_uses_the_first_paragraph(self):
        self.assertTrue(all(r["heading"] == "" for r in self.items))
        with ee.connection(SAMPLE) as db:
            plain, theme = db.execute("SELECT plain,theme FROM db_bank WHERE id=6").fetchone()
        # Swap equal-length text in memory so all EE styles and object offsets stay valid.
        heading = "（青禾中学）"
        original = "已知单位向量".encode("utf-16le")
        self.assertEqual(theme.count(original), 1)
        amended = theme.replace(original, heading.encode("utf-16le"))
        self.assertTrue(ee.read_one((plain, amended, None))["stem"].startswith(heading))
        self.assertEqual(ee.source_heading(amended, plain), heading)
        self.assertEqual(ee.source_heading(theme, heading + plain), "")
        # A readable header survives even if the last object is incomplete.
        truncated = amended[:-1]
        title, _, header = ee.catalogue_header(truncated, plain)
        self.assertEqual(title, heading)
        self.assertEqual(bridge.wsd_import.review_key(truncated, header=header), "")

    def test_source_heading_plain_fallback_is_anchored(self):
        heading = "【2027届】【青禾中学期末】"
        self.assertEqual(ee.source_heading(b"", heading + "求下式的值."), heading)
        self.assertEqual(ee.source_heading(b"", "求下式的值.\n" + heading), "")
        self.assertEqual(ee.source_heading(b"", "已知集合（见图），求交集."), "")

    def test_stem_signals_do_not_use_answers_or_bare_dots(self):
        self.assertEqual([r["signals"] for r in self.items],
                         [[], [], [], ["vector"], ["vector", "dot"], ["vector"]])
        marker = b"\x22\x00\x05\x00\x01\x00a\x00\x29\xf0"
        with patch.object(ee, "read_one") as decode:
            decode.return_value = {"stem": r"$\vec{a}\cdot 2$", "answer": r"$\vec{a}\cdot\vec{b}$"}
            self.assertEqual(bridge.vector_signals(marker), ["vector"])
            decode.assert_called_once_with(("", marker, None))
            decode.return_value = {"stem": r"$|\vec{a}|\cdot|\vec{b}|$"}
            self.assertEqual(bridge.vector_signals(marker), ["vector"])
            decode.return_value = {"stem": r"$\overrightarrow{AB}\cdot\overrightarrow{BC}$"}
            self.assertEqual(bridge.vector_signals(marker), ["vector", "dot"])
            decode.reset_mock()
            self.assertEqual(bridge.vector_signals(b"picture\x29\xf0"), [])
            decode.assert_not_called()
            decode.side_effect = ee.ImportIssue("preview failed")
            self.assertEqual([r["revision"] for r in bridge.catalogue(SAMPLE)],
                             [r["revision"] for r in self.items])

    @staticmethod
    def paragraph(text, *objects):
        positions = [i for i, c in enumerate(text) if c == "@"]
        assert len(positions) == len(objects)
        chars = tuple(map(ord, text.replace("@", "\x08")))
        return {"n": len(chars), "chars": chars, "styles": [1]*len(chars),
                "objs": [dict(o, at=i) for i, o in zip(positions, objects)]}

    def test_explanation_choices_restart_at_a(self):
        choices = [{"name": "Choice"}]*4
        prompt = [(8, self.paragraph("选择@", {"name": "ChoiBox"})),
                  (8, self.paragraph("@甲@乙@丙@丁", *choices))]
        reply = [(9, self.paragraph("D")), (10, self.paragraph("@错@错@错@对", *choices))]
        with patch.object(ee, "payload", side_effect=[(prompt, {}), (reply, {})]):
            q = ee.read_one(("", b"question", b"reply"))
        self.assertIn("D. 丁", q["stem"])
        self.assertEqual(q["answer"], "D")
        self.assertTrue(q["solution"].startswith("A. 错"))
        self.assertTrue(q["solution"].endswith("D. 对"))

    def test_picture_positions_are_not_assumed(self):
        def image(ref):
            return {"name": "Embedder", "canvas": {"shapes": [{"seg": {"image": ref}}]}}
        sheet = {"images": {i: {"data": b"\xff\xd8\xff" + bytes([i])} for i in (1, 2)}}
        def preview(*lines):
            with patch.object(ee, "payload", return_value=([(8, p) for p in lines], sheet)):
                return ee.read_one(("", b"question", None))
        inline = preview(self.paragraph("若@成立", image(1)))
        self.assertIn("行内图", "".join(inline["notes"]))
        self.assertEqual(len(inline["images"]), 1)
        before = preview(self.paragraph("判断@", {"name": "ChoiBox"}),
                         self.paragraph("@@", image(2), image(1)),
                         self.paragraph("@甲@乙", {"name": "Choice"}, {"name": "Choice"}))
        typed = preview(self.paragraph("A.@ B.@", image(1), image(2)))
        for q in (before, typed):
            self.assertIn("选项附近", "".join(q["notes"]))
            self.assertFalse(any(im.get("option") for im in q["images"]))
        for sentence in ("已知三点A、B、C", "连接PA、PB、PC"):
            diagram = preview(self.paragraph(sentence), self.paragraph("@@", image(1), image(2)))
            self.assertNotIn("选项附近", "".join(diagram["notes"]))
        layered = image(1)
        layered["canvas"]["shapes"].append({"seg": {"image": 2}})
        overlap = preview(self.paragraph("图@", layered))
        self.assertIn("多张图", "".join(overlap["notes"]))
        self.assertEqual(overlap["images"], [])

    def test_incomplete_stem_uses_fallback(self):
        prompt = [(8, self.paragraph("首段")), (8, self.paragraph("末段"))]
        with patch.object(ee, "payload", return_value=(prompt, {})), \
                patch.object(ee, "part", side_effect=["首段", ValueError("unsupported")]):
            question = ee.read_one(("完整检索文字", b"question", None))
        self.assertEqual(question["stem"], "完整检索文字")
        self.assertIn("检索文字", "".join(question["notes"]))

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
        self.assertEqual(self.items[0]["stemKey"], new[0]["stemKey"])
        self.assertEqual(self.items[0]["reviewKey"], new[0]["reviewKey"])
        self.assertNotEqual(self.items[0]["stemKey"], new[1]["stemKey"])
        self.assertEqual(self.items[1]["revision"], new[1]["revision"])


if __name__ == "__main__":
    unittest.main()
