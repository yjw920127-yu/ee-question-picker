"""Native question classes in synthetic catalogue rows and handout streams."""
from pathlib import Path
from struct import pack
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "lib"), str(ROOT / "tests")]
import bridge
import ee_local as ee
import handout_stage
import wsd
from wsd_document import VERSION
from test_wsd_document import document, page, paragraph
from test_wsd_import import sheet


def theme(flags, *, style=11, opaque=False):
    # Style 1 is the first record but belongs to the *second* paragraph.
    raw = pack("<IIIHH", VERSION, 0x200, 0x200, 2, 11)
    raw += pack("<HBIHBIH", 1, 0, 0x30008, 11, 0, flags, 2)
    if opaque:
        raw += pack("<HHHiHHB", 0, style, 1, 1, 8, 0xffff, 0)
    else:
        raw += pack("<HHHi", 0, style, 1, 5) + "【校内】甲".encode("utf-16le") + pack("<HHB", 5, 1, 0)
    return raw + pack("<HHHiHHHB", 1, 1, 1, 1, ord("乙"), 1, 1, 0)


def bank(path, themes):
    items = [dict(number=n, plain="【三类】检索文字", theme=blob, answer=b"")
             for n, blob in enumerate(themes, 1)]
    handout_stage.write_book(path, items, bridge.SCHEMA, bridge.identity, bridge.digest)


class TestEEClass(unittest.TestCase):
    def test_first_referenced_stem_style_only_and_no_extra_decode(self):
        themes = [theme(f) for f in (0x10008, 0xa5020408, 0x30008, 8, 0x20009, 0x2000a,
                                     0x40008, 0x110008)]
        themes += [theme(0x20008, style=99)]
        with tempfile.TemporaryDirectory() as folder:
            src = Path(folder) / "bank.qdb"
            bank(src, themes)
            with patch.object(wsd, "read_stylesheet", wraps=wsd.read_stylesheet) as read, \
                    patch.object(ee, "read_one") as preview:
                rows = bridge.catalogue(src)
                self.assertEqual(read.call_count, len(themes))
                preview.assert_not_called()
        self.assertEqual([r["eeClass"] for r in rows], [1, 2, 3, 0, 0, 0, 0, 0, 0])
        self.assertTrue(all(r["heading"] == "【校内】" for r in rows))
        self.assertTrue(all(type(r["eeClass"]) is int for r in rows))

    def test_unknown_header_or_failed_preview_keeps_search_and_transfer(self):
        themes = [theme(0x20008, opaque=True), theme(8, opaque=True), pack("<I", VERSION)]
        with tempfile.TemporaryDirectory() as folder:
            src, dst = Path(folder) / "bank.qdb", Path(folder) / "picked.qdb"
            bank(src, themes)
            with patch.object(ee, "read_one", side_effect=ee.ImportIssue("无法预览")):
                rows = bridge.catalogue(src)
            self.assertEqual([r["eeClass"] for r in rows], [2, 0, 0])
            self.assertTrue(all(r["compatible"] and r["plain"] == "【三类】检索文字" for r in rows))
            with ee.connection(src) as db:
                bridge.write_transfer({1: db}, [dict(r, bank=1) for r in rows], "练习", dst)
            self.assertEqual([r["eeClass"] for r in bridge.catalogue(dst)], [2, 0, 0])
            with ee.connection(dst) as db:
                self.assertEqual([r[0] for r in db.execute("SELECT theme FROM db_bank ORDER BY id")], themes)

    def test_unmarked_or_unrecognised_stream_does_not_infer_class_from_text(self):
        for blob in (b"", b"other version", pack("<IIIH", VERSION, 0, 0, 0)):
            self.assertEqual(ee.source_info(blob, "【一类】例题"), ("【一类】", 0))

    def test_auto_handout_and_reopened_bank_agree(self):
        raw = sheet(questions=(1, 2, 3))
        pos = dict(wsd.read_stylesheet(wsd.R(raw, 0, VERSION), {})["_sections"])["parastyle"]
        styles = pack("<HH", 3, 3) + b"".join(pack("<HBI", i, 0, i << 16 | 8) for i in (1, 2, 3))
        data = document(page([paragraph("题", i, i) for i in (2, 1, 3)]), sheet=raw[:pos] + styles)
        with tempfile.TemporaryDirectory() as folder, patch.object(bridge, "_pending_handout", None):
            src, dst = Path(folder) / "source.wsd", Path(folder) / "bank.qdb"
            src.write_bytes(data)
            bridge.handout(dict(kind="inspect-wsd", bank=1, path=src))
            loaded = bridge.handout(dict(kind="load-wsd", bank=1, path=dst, plan={"mode": "auto"}))
            for rows in (loaded["rows"], bridge.catalogue(dst)):
                self.assertEqual([r["eeClass"] for r in rows], [2, 1, 3])


if __name__ == "__main__":
    unittest.main()
