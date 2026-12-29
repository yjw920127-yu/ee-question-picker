"""Synthetic, in-memory EE documents. No user templates or question banks."""
from pathlib import Path
from struct import pack
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
import wsd
import wsd_document


def _string(text):
    data = text.encode("utf-16le")
    return b"\xff\xfe\xff" + bytes([len(data) // 2]) + data


def _sheet(styles=(1, 2, 3), questions=(1,), images=()):
    flags = 0x205 | (0x800 if images else 0)
    data = pack("<II", flags, flags)
    if images:
        data += pack("<HH", len(images), max(images))
        for i in images:
            data += pack("<HII", i, 0, 3) + b"abc" + pack("<i", 0)
    data += pack("<HH", len(questions), max(questions))
    for qid in questions:
        data += pack("<HB", qid, 0) + bytes(16)
    data += pack("<4H", 1, 1, 1, 1) + _string("Test") + _string("")
    data += pack("<4H", 1, 1, 0, 1)  # font 1 uses face 1
    data += pack("<HH", len(styles), max(styles))
    for i, style in enumerate(styles):
        data += pack("<HBI", style, 0, 8 + i)
    return data


def paragraph(text, style=1, qid=None):
    chars = text.encode("utf-16le")
    count = len(chars) // 2
    data = pack("<Hi", 1, count) + chars
    plain = count - text.count("\x08")
    if plain:
        data += pack("<HH", plain, 1)
    data += pack("<HHH", 0x27, 1, 0) * text.count("\x08")  # inline choice
    data += pack("<H", style) + (b"\x01" if style & 0x8000 else b"")
    data += bytes(8)
    return data + (pack("<BH", 2, qid) if qid is not None else b"\0")


def _table(cells, main=True):
    data = pack("<IHH", len(cells), len(cells), 1)
    for lines in cells:
        data += pack("<HI", 0, len(lines)) + b"".join(lines)
        data += pack("<H", 0xFFFF) + bytes(16 if main else 13)  # role and cell properties
    return data + bytes(14 + 4 * (1 + len(cells)))


def page(*cells, frames=False, floating=False):
    data = pack("<HI", 0x2001, 4) + bytes(16)
    data += b"\x01" + "P".encode("utf-16le")
    if frames:
        frame = pack("<H", 0x380) + _table([[paragraph("页码", qid=1)]])
        data += b"\x03\x05" + frame * 2 + b"\x02" + frame
    else:
        data += b"\0"
    data += pack("<HHH", 0, 0x2020, 0xFFFF) + bytes(24) + pack("<I", int(floating))
    if floating:
        # A page-level line segment, separate from any paragraph.
        data += pack("<HIHHBH4i", 0x3109, 0, 0xFFFF, 0x4701, 0, 2, 0, 0, 1, 1) + bytes(12)
    return data + bytes(9 + 20) + pack("<H", 0x380) + _table(cells)


def _seal(data):
    return data + pack("<II", len(data) + 8, 0xFFFFFFFF)


def document(*pages, sheet=None):
    data = b"\0WSTUDIO" + pack("<III", 0x02000837, 0x100, 0)
    data += _string("") * 8 + bytes(9)
    data += bytes(11 * 3 + 36 + 26 + 9)  # empty font slots, defaults and punctuation
    data += _sheet() if sheet is None else sheet
    data += bytes(8) + pack("<H", len(pages)) + b"".join(pages)
    data += bytes(32) + _string("1") + pack("<i", 1) + _string("a") + bytes(8)
    return _seal(data)


class TestDocument(unittest.TestCase):
    def test_body_order_styles_and_inline_bytes(self):
        first = paragraph("甲\x08", style=0x8001, qid=1)
        data = document(page([first, paragraph("")], [paragraph("乙", 2)], frames=True),
                        page([paragraph("丙", 3)]), sheet=_sheet(images=(0,)))
        result = wsd_document.parse(data)
        self.assertEqual(result["version"], 0x02000837)
        self.assertEqual(result["warnings"], [])
        sheet = result["stylesheet"]
        self.assertEqual(sheet["images"][0]["data"], b"abc")
        self.assertEqual(sheet["ques"][0]["id"], 1)
        self.assertEqual(sheet["parastyles"][3]["flags"], 10)
        self.assertEqual(sheet["fontsheet"]["faces"][1], ("Test", ""))
        offsets = dict(sheet["_sections"])
        self.assertEqual(data[offsets["image"]:offsets["ques"]], _sheet(images=(0,))[8:29])
        lines = result["paragraphs"]
        self.assertEqual([p["chars"] for p in lines], [(ord("甲"), 8), (), (ord("乙"),), (ord("丙"),)])
        self.assertEqual([p.get("ques") for p in lines], [1, None, None, None])
        self.assertEqual(lines[0]["off"], data.index(first))
        self.assertEqual(lines[0]["pstyle"], 0x8001)
        obj, = lines[0]["objs"]
        self.assertEqual(obj["raw"], pack("<HHH", 0x27, 1, 0))
        self.assertEqual(data[obj["off"]:obj["off"] + 6], obj["raw"])

    def test_absent_sections_and_floating_graphics(self):
        doc = wsd_document.parse(document(page([paragraph("")], floating=True), sheet=bytes(8)))
        self.assertEqual(doc["stylesheet"]["ques"], [])
        self.assertEqual(doc["stylesheet"]["images"], {})
        self.assertEqual(doc["stylesheet"]["parastyles"], {})
        self.assertIn("浮动图形", doc["warnings"][0])

    def test_table_anchor_stays_inside_the_original_paragraph(self):
        nested = _table([[paragraph("内")]], main=False)
        anchor = pack("<H", 0x50) + nested + bytes(21) + pack("<H", 0xFFFF)
        body = paragraph("外\x08", qid=1).replace(pack("<HHH", 0x27, 1, 0), anchor)
        before = list(wsd.TRACE)
        line, = wsd_document.parse(document(page([body])))["paragraphs"]
        obj, = line["objs"]
        self.assertEqual(obj["raw"], anchor)
        self.assertEqual(obj["table"]["cells"][0]["lines"][0]["chars"], (ord("内"),))
        self.assertEqual(wsd.TRACE, before)

    def test_rejects_duplicate_ids(self):
        for sheet in (_sheet(images=(0, 0)), _sheet(styles=(1, 1)), _sheet(questions=(1, 1))):
            with self.subTest(sheet=sheet), self.assertRaisesRegex(ValueError, "重复"):
                wsd_document.parse(document(page([paragraph("甲")]), sheet=sheet))

    def test_wrong_file_version_encryption_and_unsupported_page(self):
        data = document(page([paragraph("甲")]))
        for bad, message in (
            (b"SQLite format 3\0", "wsd"),
            (data[:8] + pack("<I", 0x02000836) + data[12:], "版本|这版"),
            (data[:16] + pack("<I", 1) + data[20:], "加密"),
            (data[:52] + pack("<I", 0x20) + data[56:], "作业"),
            (document(pack("<H", 0x2002)), "页面类型"),
        ):
            with self.subTest(message=message), self.assertRaisesRegex(ValueError, message):
                wsd_document.parse(bad)

    def test_broken_streams_never_return_partial_results(self):
        data = document(page([paragraph("甲", qid=1)]))
        broken = page([paragraph("乙")])[:-6]
        before = list(wsd.TRACE)
        for bad in (data[:-1], data + b"x", data[:-8] + bytes(8), _seal(data[:-8] + b"x"),
                    _seal(data[:-10]), document(page([paragraph("甲")]), broken)):
            with self.subTest(size=len(bad)), self.assertRaises(ValueError):
                wsd_document.parse(bad)
        self.assertEqual(wsd.TRACE, before)


if __name__ == "__main__":
    unittest.main()
