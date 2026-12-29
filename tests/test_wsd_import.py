"""In-memory WSD fixtures with distinct question, style and picture resources."""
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
import wsd_document
import wsd_import as importer
from wsd_write import W
from test_wsd_document import document, page, paragraph


def sheet(questions=(7, 2), images=None):
    w = W(wsd_document.VERSION)
    flags = 0x306 | int(bool(questions)) | (0x800 if images else 0)
    w.u32(flags)
    w.u32(flags)
    if images:
        w.u16(len(images))
        w.u16(max(images))
        for ident, data in images.items():
            w.raw(pack("<HIi", ident, 0, len(data)))
            w.raw(data)
            w.i32(0)
    if questions:
        w.u16(len(questions))
        w.u16(max(questions))
        for ident in questions:
            w.raw(pack("<HB", ident, 6) + bytes([ident])*16 + pack("<HH", 100, 100))
    # Document strings, extra faces and bullets are not bank-level content.
    w.raw(pack("<iiiH", 1, 1, 4, 1))
    w.wchars("文档私注")
    w.raw(pack("<3H", 3, 3, 12))
    for i, name in ((1, "正文"), (2, "题号"), (9, "无关字体")):
        w.u16(i)
        w.wstr(name)
        w.wstr("")
    w.u16(9)
    for i in (1, 2, 9):
        w.raw(pack("<HHH", i, 0, i))
    w.raw(pack("<HH", 2, 9))
    for i, font, name in ((1, 2, "本题"), (9, 9, "无关标题")):
        w.raw(pack("<HBH", i, 0x21, font))
        w.wstr(name)
    w.raw(pack("<HH", 7, 9))
    for i, flags, bullet in ((1, 0x10008, 1), (2, 9, 0), (3, 10, 0), (4, 0, 0),
                             (5, 8, 0), (6, 11, 0), (9, 3, 9)):
        w.raw(pack("<HBI", i, 8 if bullet else 0, flags))
        if bullet:
            w.u16(bullet)
    return bytes(w.b)


def embedded(shape, *, style=1, qid=None):
    # A single inline canvas. Keep the same control character as the fixture's choice.
    obj = pack("<5H", 0x40, 1, 0, 0x2020, 0xffff) + bytes(24) + pack("<I", 1)
    obj += shape + bytes(9 + 4)
    return paragraph("\x08", style, qid).replace(pack("<3H", 0x27, 1, 0), obj)


def picture(ref, **kwargs):
    shape = pack("<HIHH", 0x3908, 0, 0xffff, 0xa010)
    shape += bytes(3 + 5 + 2 + 1) + pack("<H", ref) + bytes(8 + 12 + 4)
    return embedded(shape, **kwargs)


def axis(font):
    shape = pack("<HIHH", 0x320b, 0, 0xffff, 0x5006)
    # esSegBase, axis parameters, axis font, layout, no labels, pen.
    shape += bytes(3 + 24 + 1 + 6 + 8 + 6 + 3 + 12 + 4 + 1 + 8)
    shape += pack("<H", font) + bytes(24 + 1 + 12)
    return embedded(shape, style=3)


def read(blob):
    r = wsd.R(blob, 4, wsd_document.VERSION)
    ctx = {"keep_raw": True}
    ss = wsd.read_stylesheet(r, ctx)
    indices, markers = [], []
    for _ in range(r.u16()):
        indices.append(r.u16())
        r.u16()
        wsd.read_text(r, ctx)
        mask = r.u8()
        markers.append(r.u16() if mask & 2 else None)
    assert r.p == len(blob)
    return ss, indices, markers


class TestWsdImport(unittest.TestCase):
    def test_review_key_tracks_formula_slots_and_actual_picture_bytes(self):
        def theme(letters="ab", ref=3, image=b"first", qid=7):
            # A fraction whose two one-character slots share the same font.
            frac = pack("<3HB", 0x11, 1, 0, 2)
            for letter in letters:
                line = pack("<HiHHH", 1, 1, ord(letter), 1, 1)
                frac += pack("<HI", 0, 1) + line + pack("<hHh", 0, 0xffff, 0)
            stem = paragraph("求值\x08", 1, qid).replace(pack("<3H", 0x27, 1, 0), frac)
            data = document(page([stem, picture(ref, style=5)]), sheet=sheet((qid,), {ref: image}))
            return importer.extract(data)["items"][0]["theme"]

        original, moved = theme(), theme(ref=8, qid=4)
        self.assertNotEqual(original, moved)
        key = importer.review_key(original)
        self.assertTrue(key)
        self.assertEqual(key, importer.review_key(moved))
        for changed in (theme("ba"), theme("ac"), theme(image=b"second")):
            other = importer.review_key(changed)
            self.assertTrue(other)
            self.assertNotEqual(key, other)

    def test_review_key_resolves_font_ids_but_keeps_distinct_faces(self):
        def key(font, face):
            def run(n):
                return pack("<HiHHH", n, 1, ord("甲"), 1, n)
            line = paragraph("甲", 1, 7).replace(run(1), run(font))
            styles = sheet((7,)).replace(pack("<3H", 9, 0, 9), pack("<3H", 9, 0, face))
            item, = importer.extract(document(page([line]), sheet=styles))["items"]
            return importer.review_key(item["theme"])

        original = key(1, 1)
        self.assertTrue(original)
        self.assertEqual(original, key(9, 1))
        self.assertNotEqual(original, key(9, 9))

    def test_index_stem_excludes_teacher_content_and_table_cells(self):
        from test_wsd_table import anchor, grid, grid_sheet
        table = anchor(grid([paragraph("表格私注", 4)]), style=5)
        data = document(page([paragraph("甲题", 1, 7), picture(0, style=5),
                              paragraph("甲答", 2), picture(7, style=2), paragraph("甲解", 3),
                              paragraph("乙题", 1, 2), table]), sheet=grid_sheet())
        items = importer.extract(data)["items"]
        with tempfile.TemporaryDirectory() as folder:
            stage = Path(folder) / "lesson.qdb"
            handout_stage.write_book(stage, items, bridge.SCHEMA, bridge.identity, bridge.digest)
            with patch.object(ee, "payload", wraps=ee.payload) as decode:
                rows = bridge.catalogue(stage)
                self.assertEqual([call.args[0] for call in decode.call_args_list], [i["theme"] for i in items])
        self.assertEqual([r["indexStem"] for r in rows], ["甲题\n［题图］", ""])
        self.assertEqual(importer.catalogue_hints(items[0]["answer"]), ("", ""))

    def test_oversize_index_preview_never_cuts_a_formula(self):
        data = document(page([paragraph("求" + "π" * 1200, 1, 7)]), sheet=sheet((7,)))
        item, = importer.extract(data)["items"]
        key, text = importer.catalogue_hints(item["theme"])
        self.assertTrue(key)
        self.assertEqual(text, "")

    def test_order_boundaries_role_indices_and_resource_isolation(self):
        data = document(page([paragraph("卷首标题", 9), paragraph("甲题", 0x8001, 7),
                              paragraph("甲续行", 5), paragraph("", 6)], frames=True),
                        page([paragraph("甲结果", 2), paragraph("甲说明", 3),
                              paragraph("章间文字", 4), paragraph("乙题", 1, 2),
                              paragraph("乙说明", 3), paragraph("", 4)], floating=True),
                        sheet=sheet())
        doc = wsd_document.parse(data)
        with patch.object(wsd_document, "parse", side_effect=AssertionError):
            result = importer.extract(data, doc=doc)
        self.assertEqual(result["skipped"], 0)
        self.assertEqual([q["number"] for q in result["items"]], [1, 2])
        self.assertIn("浮动图形", "".join(result["warnings"]))
        self.assertEqual(result["ignoredBody"], 2)
        a, b = result["items"]
        self.assertEqual(a["plain"], "甲题 甲续行")
        self.assertNotIn("结果", a["plain"])
        self.assertEqual(b["plain"], "乙题")
        for block in (a["theme"], a["answer"], b["theme"], b["answer"]):
            for text in ("卷首标题", "文档私注", "章间文字", "无关标题", "无关字体", "页码"):
                self.assertNotIn(text.encode("utf-16le"), block)
        for text in ("乙题", "甲结果", "甲说明"):
            self.assertNotIn(text.encode("utf-16le"), a["theme"])
        ss, numbers, markers = read(a["theme"])
        self.assertEqual((numbers, markers), ([0, 1], [1, None]))
        self.assertEqual(ss["ques"][0]["id"], 1)
        self.assertEqual(ss["ques"][0]["b20"], "07"*16)
        self.assertEqual(set(ss["parastyles"]), {1, 5})
        self.assertEqual(set(ss["bullets"]), {1})
        self.assertEqual(set(ss["fontsheet"]["fonts"]), {1, 2})
        self.assertEqual(set(ss["fontsheet"]["faces"]), {1, 2})
        reply, numbers, markers = read(a["answer"])
        self.assertEqual((numbers, markers), ([2, 3], [None, None]))
        self.assertNotIn("ques", reply)
        self.assertEqual(set(reply["fontsheet"]["fonts"]), {1})
        self.assertEqual([r for r, _ in ee.payload(a["answer"])[0]], [9, 10])
        self.assertEqual([r for r, _ in ee.payload(b["answer"])[0]], [10])

    def test_mixed_lesson_keeps_only_marked_questions_through_export(self):
        prose = []

        def body(text, style=4):
            if text.strip():
                prose.append(text)
            return paragraph(text, style)

        images = {0: b"parabola in first stem", 8: b"sine in second solution",
                  12: b"teacher's illustration"}
        data = document(
            page([body("第三讲　图像与奇偶性", 9), body("提示，先观察定义域"), body(""),
                  body("例1　观察课本插图"), body("一类题", 9),
                  paragraph("如图，指出抛物线的对称轴.", 0x8001, 7), picture(0, style=5), body("")],
                 frames=True),
            page([paragraph("纵轴", 2), paragraph("图像关于纵轴对称.", 3),
                  body("讲评，注意区分轴对称与中心对称"), picture(12, style=4),
                  body("二类题", 9), body("答案见板书"), body("　"),
                  paragraph("判断正弦函数的奇偶性.", 1, 2), paragraph("", 6), body("　"),
                  paragraph("奇函数", 2)]),
            page([paragraph("正弦曲线关于原点对称.", 3), picture(8, style=3),
                  body("三类题", 9), body("先独立思考，再交流"),
                  paragraph("若一个函数既是奇函数又是偶函数，", 1, 5),
                  paragraph("求它在定义域内的所有函数值.", 5),
                  paragraph("零", 2), paragraph("每个函数值都等于自身的相反数.", 3),
                  body(""), body("课堂小结，回顾定义")]),
            sheet=sheet(questions=(5, 7, 2), images=images))
        lesson = handout_stage.Handout(data)
        info = lesson.overview()
        self.assertEqual((info["count"], info["skipped"]), (3, 0))
        items = lesson.select({"mode": "auto"})
        expected = [
            (7, "如图，指出抛物线的对称轴.", "纵轴", "图像关于纵轴对称.", [(8, 0)]),
            (2, "判断正弦函数的奇偶性.", "奇函数", "正弦曲线关于原点对称.", [(10, 8)]),
            (5, "若一个函数既是奇函数又是偶函数，\n求它在定义域内的所有函数值.",
             "零", "每个函数值都等于自身的相反数.", []),
        ]
        with tempfile.TemporaryDirectory() as folder:
            stage, dest = Path(folder) / "stage.qdb", Path(folder) / "transfer.qdb"
            handout_stage.write_book(stage, items, bridge.SCHEMA, bridge.identity, bridge.digest)
            rows = bridge.catalogue(stage)
            self.assertEqual([(r["id"], r["plain"]) for r in rows],
                             [(str(i), e[1].replace("\n", " ")) for i, e in enumerate(expected, 1)])
            with ee.connection(stage) as db:
                bridge.write_transfer({1: db}, [dict(row, bank=1) for row in rows], "课堂练习", dest)
            with ee.connection(dest) as db:
                exported = db.execute("SELECT plain,theme,answer FROM db_bank ORDER BY id").fetchall()
            raw = dest.read_bytes()
        self.assertEqual(exported, [(q["plain"], q["theme"], q["answer"]) for q in items])
        for text in prose + ["页码"]:
            for encoding in ("utf-8", "utf-16le"):
                self.assertNotIn(text.encode(encoding), raw)
        self.assertNotIn(images[12], raw)
        for row, (qid, stem, answer, solution, figures) in zip(exported, expected):
            with self.subTest(qid=qid):
                preview = ee.read_one(row)
                self.assertEqual((preview["stem"], preview["answer"], preview["solution"]),
                                 (stem, answer, solution))
                self.assertEqual(read(row[1])[0]["ques"][0]["b20"], (bytes([qid]) * 16).hex())
                actual = []
                for block in row[1:]:
                    lines, styles = ee.payload(block)
                    refs = set()
                    for role, line in lines:
                        for obj in line["objs"]:
                            ref = obj["canvas"]["shapes"][0]["seg"]["image"]
                            refs.add(ref)
                            self.assertEqual(styles["images"][ref]["data"], images[ref])
                            actual.append((role, ref))
                    self.assertEqual(set(styles.get("images", {})), refs)
                self.assertEqual(actual, figures)
        # The teacher's picture counts as one nonempty paragraph. Page numbers do not.
        self.assertEqual(info["ignoredBody"], len(prose) + 1)

    def test_body_between_stem_and_answer_does_not_shift_neighbouring_answers(self):
        data = document(
            page([paragraph("甲题", 1, 7), paragraph("甲答", 2), paragraph("甲解", 3),
                  paragraph("乙题", 1, 2), paragraph("讲评后再对照参考答案", 4)]),
            page([paragraph("归属不明的答案", 2), paragraph("归属不明的解析", 3),
                  paragraph("丙题", 1, 5), paragraph("丙答", 2), paragraph("丙解", 3)]),
            sheet=sheet(questions=(5, 7, 2)))
        result = importer.extract(data)
        self.assertEqual(result["skipped"], 1)
        self.assertEqual(result["ignoredBody"], 1)
        self.assertEqual([q["number"] for q in result["items"]], [1, 3])
        for item, name in zip(result["items"], ("甲", "丙")):
            q = ee.read_one((item["plain"], item["theme"], item["answer"]))
            self.assertEqual((q["stem"], q["answer"], q["solution"]),
                             (name + "题", name + "答", name + "解"))

    def test_drawing_after_answer_and_hints_after_solution_stay_out_of_stems(self):
        images = {8: b"construction of an altitude"}
        first = "画出三角形的一条高."
        second = "判断余弦函数的奇偶性."
        third = "写出一个奇函数."
        hint1 = "【提示】（1）先看定义域."
        hint2 = "（2）再比较自变量互为相反数时的函数值."
        # Style 5 is normally a continuation of the stem. These paragraphs
        # occur after the answer or solution, including across a page break.
        data = document(
            page([paragraph(first, 1, 7), paragraph("见图.", 2), picture(8, style=5),
                  paragraph("过顶点作对边所在直线的垂线.", 3),
                  paragraph(second, 1, 2), paragraph("偶函数", 2),
                  paragraph("图像关于纵轴对称.", 3), paragraph(hint1, 5)]),
            page([paragraph(hint2, 5), paragraph(third, 1, 5), paragraph("正弦函数", 2)]),
            sheet=sheet(questions=(5, 7, 2), images=images))
        result = importer.extract(data)
        self.assertEqual((result["skipped"], result["ignoredBody"]), (0, 0))
        self.assertEqual([q["number"] for q in result["items"]], [1, 2, 3])
        expected = [
            (first, [(9, "见图."), (10, "\x08"), (10, "过顶点作对边所在直线的垂线.")]),
            (second, [(9, "偶函数"), (10, "图像关于纵轴对称."), (10, hint1), (10, hint2)]),
            (third, [(9, "正弦函数")]),
        ]
        for item, (stem, reply) in zip(result["items"], expected):
            with self.subTest(number=item["number"]):
                self.assertEqual(item["plain"], stem)
                for key, wanted in (("theme", [(8, stem)]), ("answer", reply)):
                    lines, styles = ee.payload(item[key])
                    self.assertEqual([(r, "".join(map(chr, p["chars"]))) for r, p in lines], wanted)
                    pictures = {i: v["data"] for i, v in styles.get("images", {}).items()}
                    self.assertEqual(pictures, images if key == "answer" and item["number"] == 1 else {})
                    if pictures:
                        obj, = lines[1][1]["objs"]
                        self.assertEqual(obj["canvas"]["shapes"][0]["seg"]["image"], 8)

    def test_independent_stem_answer_and_unused_images_including_zero(self):
        images = {0: b"only in stem", 8: b"only in answer", 12: b"unrelated graphic"}
        data = document(page([picture(0, qid=7), picture(8, style=3), paragraph("乙", 1, 2)]),
                        sheet=sheet(images=images))
        a, b = importer.extract(data)["items"]
        for key, ident in (("theme", 0), ("answer", 8)):
            rows, ss = ee.payload(a[key])
            self.assertEqual(set(ss["images"]), {ident})
            self.assertEqual(ss["images"][ident]["data"], images[ident])
            self.assertEqual(rows[0][1]["objs"][0]["name"], "Embedder")
            for i in images.keys() - {ident}:
                self.assertNotIn(images[i], a[key])
        self.assertNotIn("images", ee.payload(b["theme"])[1])
        self.assertEqual(b["answer"], b"")

    def test_axis_font_survives_even_when_no_label_text_uses_it(self):
        data = document(page([paragraph("甲", 1, 7), axis(9), paragraph("乙", 1, 2)]),
                        sheet=sheet())
        a, b = importer.extract(data)["items"]
        self.assertEqual(set(ee.payload(a["answer"])[1]["fontsheet"]["fonts"]), {1, 9})
        self.assertNotIn(9, ee.payload(a["theme"])[1]["fontsheet"]["fonts"])
        self.assertNotIn(9, ee.payload(b["theme"])[1]["fontsheet"]["fonts"])

    def test_skip_whole_question_and_keep_following_ordinal(self):
        for bad in ([picture(99, qid=7)], [paragraph("甲", 1, 7), axis(8)],
                    [paragraph("甲", 1, 7), paragraph("答", 2), paragraph("可疑", 5)],
                    [paragraph("甲", 1, 7), paragraph("另一题缺标记", 1)],
                    [paragraph("甲", 1, 7), paragraph("说明", 4), paragraph("卷末答案", 2)],
                    [paragraph("甲", 1, 7), paragraph("缺样式", 123)],
                    [paragraph("错误角色", 2, 7)], [paragraph("　", 1, 7)]):
            with self.subTest(first_bytes=len(bad[0])):
                data = document(page([*bad, paragraph("乙", 1, 2)]), sheet=sheet())
                result = importer.extract(data)
                self.assertEqual(result["skipped"], 1)
                self.assertIn("第 1 题", result["warnings"][0])
                self.assertEqual([(q["number"], q["plain"]) for q in result["items"]], [(2, "乙")])

    def test_manual_role_assignment_and_original_objects(self):
        data = document(page([paragraph("首行", 4), paragraph("", 4), paragraph("甲题x", 4),
                              paragraph("\x08选项", 4), paragraph("甲答", 4), paragraph("甲解", 4),
                              paragraph("无关正文", 4)]), sheet=sheet(questions=()))
        with self.assertRaises(importer.NoQuestionMarkers):
            importer.extract(data)
        doc = wsd_document.parse(data)
        converter = importer.Converter(data, doc)
        ps = doc["paragraphs"]
        desc = converter.describe()
        self.assertEqual([d["number"] for d in desc], list(range(1, 8)))
        self.assertTrue(desc[1]["empty"])
        self.assertEqual(desc[2]["role"], 0)
        self.assertFalse(desc[2]["marked"])
        self.assertIn("$x$", desc[2]["plain"])
        q = converter.item(1, ps[2:4], ps[4:5], ps[5:6])
        self.assertNotIn("$", q["plain"])
        self.assertNotIn("无关正文".encode("utf-16le"), q["answer"])
        self.assertEqual([r for r, _ in ee.payload(q["theme"])[0]], [8, 8])
        self.assertEqual([r for r, _ in ee.payload(q["answer"])[0]], [9, 10])
        self.assertEqual(read(q["theme"])[2], [1, None])
        self.assertEqual(ee.payload(q["theme"])[0][1][1]["objs"][0]["raw"], ps[3]["objs"][0]["raw"])
        with self.assertRaises(ValueError):
            converter.item(1, ps[1:2])
        with self.assertRaises(ValueError):
            converter.item(1, [ps[3], ps[2]])
        with self.assertRaises(ValueError):
            converter.item(1, ps[:2], ps[1:3])
        with self.assertRaises(ValueError):
            converter.item(1, [dict(ps[0])])

    def test_manual_rejects_cross_question_and_conflicting_roles(self):
        data = document(page([paragraph("甲", 1, 7), paragraph("甲答", 2),
                              paragraph("乙", 1, 2), paragraph("乙答", 2)]), sheet=sheet())
        doc = wsd_document.parse(data)
        converter = importer.Converter(data, doc)
        ps = doc["paragraphs"]
        with self.assertRaises(ValueError):
            converter.item(1, ps[:1], ps[3:])
        with self.assertRaises(ValueError):
            converter.item(1, ps[:2])
        with self.assertRaises(ValueError):
            converter.item(1, [ps[0], ps[2]])

    def test_damaged_metadata_and_budget_are_not_partial_success(self):
        for second in (7, 4, None):
            data = document(page([paragraph("甲", 1, 7), paragraph("乙", 1, second)]), sheet=sheet())
            with self.assertRaisesRegex(ValueError, "对应"):
                importer.extract(data)
        data = document(page([paragraph("甲", qid=1), paragraph(" ", style=2)]))
        self.assertEqual(importer.extract(data)["items"][0]["answer"], b"")
        with patch.object(importer, "MAX_BYTES", 12), self.assertRaisesRegex(ValueError, "超过"):
            importer.extract(data)
        with self.assertRaisesRegex(ValueError, "这版"):
            importer.extract(data[:8] + pack("<I", 0x02000836) + data[12:])


if __name__ == "__main__":
    unittest.main()
