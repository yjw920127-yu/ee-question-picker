"""Self-authored binary records for the offline EMF+ preview subset."""
from pathlib import Path
from struct import pack, pack_into
import sys
import unittest
from xml.etree import ElementTree

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
from embedded_image import decode_image


def record(kind, data=b""):
    return pack("<II", kind, 8 + len(data)) + data


def plus(kind, flags=0, data=b""):
    return pack("<HHII", kind, flags, len(data)+12, len(data)) + data


def comment(*items):
    data = b"EMF+" + b"".join(items)
    return record(70, pack("<I", len(data)) + data)


def diagram(*items):
    header = bytearray(108)
    pack_into("<II", header, 0, 1, len(header))
    pack_into("<4i", header, 24, 0, 0, 2540, 1270)
    header[40:44] = b" EMF"
    records = [comment(plus(0x4001, 1, pack("<4I", 0xdbc01002, 0, 600, 600)),
                       plus(0x4030, 2, pack("<f", 1)), plus(0x401e, 5)),
               *items, comment(plus(0x4002)), record(14, pack("<III", 0, 16, 20))]
    body = b"".join(records)
    pack_into("<II", header, 48, len(header)+len(body), 1+len(records))
    return bytes(header) + body


def label(text, options=0):
    font = bytearray(360)
    pack_into("<IiiiiiB", font, 0, 2, -25, 0, 0, 0, 400, 1)
    font[32:64] = "Times New Roman\0".encode("utf-16le")
    string = text.encode("utf-16le")
    data = bytearray(68)
    pack_into("<4i", data, 0, 40, 50, 100, 80)
    pack_into("<iiIII", data, 28, 40, 50, len(text), 76, options)
    data.extend(string + bytes(-len(string) % 4))
    pack_into("<I", data, 64, len(data)+8)
    data.extend(pack("<i", 13) * len(text))
    return [comment(plus(0x4004)), record(82, font), record(37, pack("<I", 2)),
            record(30, pack("<4i", 40, 50, 110, 100)), record(18, pack("<I", 1)), record(84, data)]


def strokes():
    pen = (pack("<IIIIfIIff", 0xdbc01002, 0, 0x180, 0, 3, 0, 2, 5, 2)
           + pack("<III", 0xdbc01002, 0, 0xff12ab34))
    path = pack("<III4f4B", 0xdbc01002, 2, 0, 10, 20, 90, 60, 0, 1, 0, 0)
    return comment(plus(0x4008, 0x200, pen), plus(0x4008, 0x301, path),
                   plus(0x4015, 1, pack("<I", 0)))


class EmbeddedImageTest(unittest.TestCase):
    def test_dual_layer_draws_only_once(self):
        blob = diagram(strokes(), record(87, bytes(28)), *label("Z5"))
        mime, data = decode_image(blob)
        self.assertEqual(mime, "image/svg+xml")
        svg = ElementTree.fromstring(data)
        self.assertEqual(len(svg), 2)
        self.assertEqual(svg[0].get("points"), "10 20 90 60")
        self.assertEqual(svg[0].get("stroke"), "#12ab34")
        self.assertEqual(svg[0].get("stroke-dasharray"), "15 6")
        self.assertEqual(svg[1].text, "Z5")
        self.assertEqual(svg[1].get("x"), "40 53")
        self.assertEqual(svg[1].get("font-style"), "italic")

    def test_fill_and_ellipse(self):
        face = plus(0x400c, 0x8000, pack("<II6f", 0x80070901, 3, 3, 5, 8, 6, 5, 10))
        point = plus(0x400e, 0x8000, pack("<I4f", 0xffaabbcc, 21, 23, 10, 12))
        svg = ElementTree.fromstring(decode_image(diagram(comment(face, point)))[1])
        self.assertEqual(svg[0].get("fill"), "#070901")
        self.assertAlmostEqual(float(svg[0].get("fill-opacity")), 128/255, places=5)
        self.assertEqual((svg[1].get("cx"), svg[1].get("cy")), ("26", "29"))

    def test_does_not_render_partial_or_unsafe_image(self):
        blob = diagram(strokes())
        for invalid in (
            b"", b"BM", b"<svg onload='alert(1)'/>", blob[:-4], blob + b"junk",
            diagram(strokes(), comment(plus(0x402a, 0, bytes(24)))),
            diagram(strokes(), comment(plus(0x4004)), record(81, bytes(100))),
            diagram(strokes(), *label("Z", options=16)),
            diagram(strokes(), *label("<img>")),
            diagram(strokes(), comment(plus(0x400f, 0, pack("<4f", float("nan"), 1, 2, 3)))),
            diagram(comment(plus(0x400d, 0, pack("<I", 500000)))),
            diagram(strokes(), comment(pack("<HHII", 0x4002, 0, 0, 0))),
        ):
            with self.subTest(length=len(invalid)):
                self.assertIsNone(decode_image(invalid))


if __name__ == "__main__":
    unittest.main()
