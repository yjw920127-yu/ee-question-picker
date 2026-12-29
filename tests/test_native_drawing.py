"""Synthetic drawings only. No external files, fonts or graphics are required."""
import copy
import base64
import math
from pathlib import Path
import struct
import sys
import unittest
from xml.etree import ElementTree as ET

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
from native_drawing import render_canvas
from ee_local import Question
import wsd


def sheet(axis_font=14):
    return {"fontsheet": {"fonts": {1: {}, axis_font: {}}}}


def label(value):
    return {"lines": [{"chars": tuple(map(ord, value)), "styles": [1]*len(value), "objs": []}]}


def marker(value, xy):
    return {"shape": "Holder", "seg": {"segtype": 0xa002, "formula": label(value),
            "pt": xy, "b6c": 4, "f": (0, 0)}}


def line(coords):
    return {"shape": "Path", "pen": (0xff226699, 0, 90),
            "seglists": [[{"segtype": 0x4701, "ipts": coords}]]}


def arc():
    return {"shape": "Path", "pen": (0xff01, 0, 100), "segs": [{
        "segtype": 0x4306, "ipts": (-6000, 0, 0, -6000, 6000, 0),
        "arc": (1, 6000, 1.5*math.pi, 0.5*math.pi, (0, 0))}]}


def axes():
    return {"shape": "Cap", "pen": (0xff01, 0x1100, 75), "cap": (0x400, 0x302),
            "seg": {"segtype": 0x5006, "ipts": (0, 0, -9000, -9000, 9000, 3500),
                    "w68": 0x0e, "labels": [label("x"), label("y")],
                    "axis": {"ticks": [], "b3": (0, 0, 0), "d48": 0, "b30": 1, "f": (1, 1)}}}


def sample():
    dot = {"shape": "Line", "pen": (0xffcc3300, 0, 360),
           "seg": {"segtype": 0x6001, "ipts": (-3600, -4800)}}
    return {"shapes": [axes(), arc(), line((-3600, -4800, 0, 0)), dot,
                       marker("P", (-4900, -6450))]}


class NativeDrawingTest(unittest.TestCase):
    def test_reader_keeps_signed_integer_coordinates(self):
        stream = wsd.R(struct.pack("<BH4i", 0, 2, -501, 700, 1920, -50))
        segment = wsd.read_seg_base(stream, 0)
        self.assertEqual(segment["ipts"], (-501, 700, 1920, -50))
        shape = line(())
        shape["seglists"][0][0].update(segment)
        self.assertIn("M-501 700 L1920 -50", render_canvas({"shapes": [shape]}, {}))

    def test_whole_diagram_is_an_inert_document(self):
        drawing = sample()
        saved = copy.deepcopy(drawing)
        raw = render_canvas(drawing, sheet())
        root = ET.fromstring(raw)
        self.assertEqual(drawing, saved)
        self.assertEqual(root.tag, "{http://www.w3.org/2000/svg}svg")
        self.assertEqual([t.text for t in root.findall(".//{*}text")], ["x", "y", "P"])
        self.assertEqual(len(root.findall(".//{*}circle")), 1)
        self.assertEqual(len(root.findall(".//{*}path")), 4)
        self.assertIn("A6000 6000 0 0 1 6000 0", raw)
        self.assertIn('stroke="#226699"', raw)
        self.assertNotIn("href=", raw)
        self.assertNotIn("<script", raw)

    def test_axis_font_is_local_and_must_resolve(self):
        drawing = sample()
        baseline = render_canvas(drawing, sheet())
        self.assertTrue(baseline)
        self.assertIsNone(render_canvas(drawing, {}))
        drawing["shapes"][0]["seg"]["w68"] = 46
        self.assertIsNone(render_canvas(drawing, sheet()))
        self.assertEqual(render_canvas(drawing, sheet(46)), baseline)

    def test_affine_transform_and_padding(self):
        shape = line((0, 0, 2000, 0))
        shape["seglists"][0][0]["matrix"] = (0, 1, -1, 0, 10, 200)
        svg = render_canvas({"shapes": [shape], "matrix": (2, None, None, 2, 10, 25)}, {})
        self.assertIn("matrix(0 2 -2 0 30 425)", svg)
        x, y, w, h = map(float, ET.fromstring(svg).get("viewBox").split())
        self.assertTrue(x < 30 < x+w and y < 425 < 4425 < y+h)

    def test_question_preserves_option_and_warning(self):
        question = Question()
        question.picture({"canvas": sample()}, sheet(), "stem", "C")
        picture, = question.images
        self.assertEqual((picture["field"], picture["option"]), ("stem", "C"))
        prefix, data = picture["data"].split(",", 1)
        self.assertEqual(prefix, "data:image/svg+xml;base64")
        self.assertEqual(base64.b64decode(data).decode(), render_canvas(sample(), sheet()))
        self.assertIn("核对", "".join(question.notes))
        invalid = sample()
        invalid["shapes"].append({"shape": "Unknown"})
        fallback = Question()
        fallback.picture({"canvas": invalid}, sheet(), "stem")
        self.assertEqual(fallback.images, [])
        self.assertTrue(fallback.notes)

    def test_label_escapes_markup_and_keeps_numeric_script(self):
        value = '</text><script>&"'
        shape = marker(value, (5, 10))
        raw = render_canvas({"shapes": [shape]}, {})
        self.assertNotIn("<script", raw)
        self.assertEqual(ET.fromstring(raw).find(".//{*}text").text, value)
        shape = marker("M\x08", (5, 10))
        run = shape["seg"]["formula"]["lines"][0]
        run["objs"] = [{"at": 1, "name": "Super", "flags": 0x20c}]
        run["styles"][1] = None
        self.assertIn("M₁₂", render_canvas({"shapes": [shape]}, {}))

    def test_invalid_or_partial_diagrams_fall_back(self):
        wrong_arc = arc()
        wrong_arc["segs"][0]["ipts"] = (-6000, 0, 0, -2000, 6000, 0)
        ticks = axes()
        ticks["seg"]["axis"]["ticks"] = [(0, 1, 2)]
        grid = axes()
        grid["seg"]["axis"]["b3"] = (1, 0, 0)
        for other in (wrong_arc, ticks, grid, {"shape": "Holder", "seg": {"image": 1}},
                      marker("M\x00", (0, 0)), marker("X\ue123", (0, 0)), marker("\x08", (0, 0)),
                      dict(line((0, 0, 1, 2)), brush={"type": 1}), dict(arc(), segs=[]),
                      dict(arc(), matrix=(math.nan, 0, 0, 1, 0, 0)),
                      dict(arc(), matrix=(0, 0, 0, 0, 0, 0)), {"shape": "Unknown"}):
            with self.subTest(shape=other["shape"]):
                self.assertIsNone(render_canvas({"shapes": [line((0, 0, 1, 2)), other]}, sheet()))
        self.assertIsNone(render_canvas({"shapes": []}, {}))
        self.assertIsNone(render_canvas({"shapes": [arc()] * 513}, {}))


if __name__ == "__main__":
    unittest.main()
