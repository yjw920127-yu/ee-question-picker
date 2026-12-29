"""Synthetic EE 2.0.8 inline grids. No handout or bank files are needed."""
from pathlib import Path
from struct import pack
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_wsd_import import document, ee, importer, page, paragraph, picture, sheet, wsd, wsd_document


def grid_sheet():
    source = sheet(images={0: b"cell picture", 7: b"irrelevant picture"})
    ss = wsd.read_stylesheet(wsd.R(source, 0, wsd_document.VERSION), {})
    pos = dict(ss["_sections"])["bullet"]
    flags = ss["flags"] | 0x10
    cells = pack("<4H", 4, 9, 0, 0)
    cells += pack("<HHBBI", 2, 0x9d, 1, 2, 0xff01)
    cells += pack("<HHBBI", 7, 0x9d, 1, 3, 0xff01)
    cells += pack("<HH", 9, 0x8000)  # unknown style, unused in valid grids
    return pack("<II", flags, flags) + source[8:pos] + cells + source[pos:]


def grid(lines, *, ids=(2,), cols=1, role=0xffff, cell_role=0xffff, span=1, w36=0):
    rows = len(lines) // cols
    data = pack("<HIHH", 0x50, len(lines), cols, rows)
    for i, line in enumerate(lines):
        y, x = divmod(i, cols)
        data += pack("<HI", 0, 1) + line
        data += pack("<HB6H", cell_role, 0, w36, x, y, x + span, y + 1, ids[i % len(ids)])
    data += pack("<I5H", 0, 800, 200, 800, 200, 0) + pack("<i", 6000) * cols + bytes(4 * rows)
    return data + pack("<iiBI5H", -3000, 0, 0, 0x8000, 800, 400, 800, 400, role)


def anchor(raw, style=3, qid=None):
    # esText with a single table control character and the usual paragraph properties.
    return pack("<HiH", 1, 1, 6) + raw + paragraph("", style, qid)[6:]


def lesson(solution):
    return document(page([paragraph("甲", 1, 7), solution, paragraph("乙", 1, 2)]), sheet=grid_sheet())


class TestInlineGrid(unittest.TestCase):
    def test_preserves_native_grid_and_only_its_resources(self):
        formula = paragraph("\x08", 4).replace(pack("<3H", 0x27, 1, 0), pack("<3H", 0x21, 9, 0))
        raw = grid([paragraph("甲格", 4), formula, picture(0, style=4), paragraph("末格", 4)],
                   ids=(2, 7), cols=2)
        first, second = importer.extract(lesson(anchor(raw)))["items"]
        for block in (first["theme"], second["theme"]):
            _, ss = ee.payload(block)
            self.assertNotIn("cells", ss)
            self.assertNotIn("images", ss)
            self.assertNotIn(9, ss["fontsheet"]["fonts"])
        rows, ss = ee.payload(first["answer"])
        self.assertEqual(ss["flags"], 0x2bf4)
        self.assertEqual(set(ss["cells"]), {2, 7})
        self.assertEqual(ss["cells"][7]["edges"][0], (1, 3, 0xff01))
        self.assertEqual(set(ss["images"]), {0})
        self.assertEqual(set(ss["fontsheet"]["fonts"]), {1, 9})
        self.assertEqual(set(ss["parastyles"]), {3, 4})
        self.assertEqual([r for r, _ in rows], [10])
        obj, = rows[0][1]["objs"]
        self.assertEqual(obj["raw"], raw)
        self.assertEqual([c["w34"] for c in obj["table"]["cells"]], [2, 7, 2, 7])

    def test_style_zero_and_same_paragraph_style_in_cell_and_body(self):
        raw = grid([paragraph("表内", 4)], ids=(0,))
        data = document(page([anchor(raw, 4)]), sheet=grid_sheet())
        doc = wsd_document.parse(data)
        item = importer.Converter(data, doc).item(1, doc["paragraphs"])
        rows, ss = ee.payload(item["theme"])
        self.assertEqual(ss["flags"], 0x23f5)
        self.assertEqual(set(ss["cells"]), {0})
        self.assertEqual(ss["parastyles"][4]["flags"], 0)
        self.assertEqual(rows[0][0], 8)
        self.assertEqual(rows[0][1]["objs"][0]["raw"], raw)

    def test_unsupported_grid_skips_whole_question_only(self):
        line = paragraph("格", 4)
        cases = {
            "missing style": grid([line], ids=(25,)),
            "unknown style": grid([line], ids=(9,)),
            "other question": grid([paragraph("内", 4, 2)]),
            "answer role": grid([paragraph("内", 2)]),
            "document tag": grid([line[:-1] + pack("<BH", 4, 1)]),
            "unknown paragraph bits": grid([line[:-1] + b"\x08"]),
            "table role": grid([line], role=1),
            "cell role": grid([line], cell_role=1),
            "cell attributes": grid([line], w36=2),
            "merged": grid([line], span=2),
            "nested": grid([anchor(grid([line]), 4)]),
            "missing picture": grid([picture(25, style=4)]),
        }
        for name, raw in cases.items():
            with self.subTest(case=name):
                result = importer.extract(lesson(anchor(raw)))
                self.assertEqual(result["skipped"], 1)
                self.assertEqual([(q["number"], q["plain"]) for q in result["items"]], [(2, "乙")])

    def test_bad_table_or_style_readback_is_rejected(self):
        data = lesson(anchor(grid([paragraph("格", 4)])))
        original = ee.payload
        for kind in ("style", "object"):
            def corrupt(block):
                rows, ss = original(block)
                if "cells" in ss:
                    if kind == "style":
                        ss["cells"][2]["edges"].clear()
                    else:
                        rows[0][1]["objs"][0]["raw"] = b""
                return rows, ss

            with self.subTest(kind=kind), patch.object(ee, "payload", corrupt):
                result = importer.extract(data)
                self.assertEqual(result["skipped"], 1)
                self.assertIn("回读", result["warnings"][0])


if __name__ == "__main__":
    unittest.main()
