"""Exercise the worker's JSON handout protocol with synthetic, temporary files."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "lib"), str(ROOT / "tests")]
import bridge
import wsd_document
from test_wsd_document import document, page, paragraph
from test_wsd_import import picture, sheet


def tagged():
    # The second question's graphic is missing. Its answer must not migrate.
    return document(page([paragraph("甲题", 1, 7), paragraph("甲答", 2),
                          picture(31, qid=2), paragraph("待核答案", 2),
                          paragraph("丙题", 1, 4), paragraph("丙解", 3)]),
                    sheet=sheet(questions=(2, 4, 7)))


def unmarked():
    texts = ("练习标题", "甲题", "甲续行", "乙题", "", "参考答案", "甲答", "甲解", "乙答")
    return document(page([paragraph(text, 4) for text in texts]), sheet=sheet(questions=()))


def illustrated_answer():
    # Both drawings use the stem continuation style, but only the first interrupts an answer.
    return document(page([paragraph("甲题", 1, 7), paragraph("甲答一", 2), picture(8, style=5),
                          paragraph("甲答二", 2), picture(9, style=5), paragraph("乙题", 1, 2)]),
                    sheet=sheet(images={8: b"answer diagram", 9: b"solution diagram"}))


class TestHandoutStage(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.source = self.folder / "handout.wsd"
        self.bank = self.folder / "staged.qdb"
        pending = patch.object(bridge, "_pending_handout", None)
        pending.start()
        self.addCleanup(pending.stop)

    def request(self, kind, *, bank=1, path=None, error=None, **fields):
        message = dict(kind=kind, bank=bank, **fields)
        if path is not None:
            message["path"] = str(path)
        reply = json.loads(bridge.dispatch(json.dumps(message)))
        if error:
            self.assertFalse(reply["ok"], kind)
            self.assertIn(error, reply["error"])
            self.assertNotIn("value", reply)
            return
        self.assertTrue(reply["ok"], reply.get("error"))
        return reply["value"]

    def inspect(self, data, bank=1):
        self.source.write_bytes(data)
        info = self.request("inspect-wsd", bank=bank, path=self.source)
        self.assertEqual(self.source.read_bytes(), data)
        return info

    def test_only_confirmed_questions_keep_document_numbers(self):
        info = self.inspect(tagged())
        self.assertEqual((info["count"], info["skipped"]), (2, 1))
        self.assertIn("第 2 题", " ".join(info["warnings"]))
        self.assertEqual([(r["number"], r["plain"]) for r in info["samples"]], [(1, "甲题"), (3, "丙题")])
        self.assertFalse(self.bank.exists())
        loaded = self.request("load-wsd", path=self.bank, plan={"mode": "auto"})
        self.assertEqual(loaded["size"], self.bank.stat().st_size)
        rows = loaded["rows"]
        self.assertEqual(rows, self.request("catalogue", path=self.bank))
        self.assertEqual([r["id"] for r in rows], ["1", "3"])
        self.assertTrue(all(r["compatible"] and r["hasAnswer"] for r in rows))
        with bridge.ee.connection(self.bank) as db:
            pairs = db.execute("SELECT serial,iid FROM db_directory WHERE type=3 ORDER BY serial").fetchall()
            self.assertEqual(pairs, [(1, 1), (2, 3)])
        by_id = self.request("questions", path=self.bank, ids=["3", "1"])
        self.assertEqual((by_id["3"]["answer"], by_id["3"]["solution"]), ("", "丙解"))
        self.assertEqual((by_id["1"]["answer"], by_id["1"]["solution"]), ("甲答", ""))
        self.assertNotIn("待核答案".encode("utf-16le"), self.bank.read_bytes())
        self.assertEqual(self.source.read_bytes(), tagged())

        # Basket order differs from the source order. The old QDB and the
        # imported document both have a question 1, with different content.
        practice = ROOT / "examples" / "practice.qdb"
        old = bridge.catalogue(practice)[0]
        selected = [dict(rows[1], bank=1), dict(old, bank=2), dict(rows[0], bank=1)]
        dest = self.folder / "selection.qdb"
        with bridge.ee.connection(self.bank) as new_db, bridge.ee.connection(practice) as old_db:
            bridge.write_transfer({1: new_db, 2: old_db}, selected, "混合练习", dest)
        reopened = self.request("catalogue", path=dest)
        self.assertEqual([r["id"] for r in reopened], ["1", "2", "3"])
        for key in ("revision", "origin", "plain"):
            self.assertEqual([r[key] for r in reopened], [r[key] for r in selected])
        after = self.request("questions", path=dest, ids=["1", "3"])
        self.assertEqual((after["1"], after["3"]), (by_id["3"], by_id["1"]))

    def test_cancel_keeps_previous_bank_and_invalidates_pending_document(self):
        self.inspect(tagged())
        rows = self.request("load-wsd", path=self.bank, plan={"mode": "auto"})["rows"]
        before = self.bank.read_bytes()
        self.inspect(unmarked(), bank=2)
        self.assertIsNone(self.request("cancel-wsd", bank=2))
        self.assertIsNone(bridge._pending_handout)
        rejected = self.folder / "cancelled.qdb"
        self.request("load-wsd", bank=2, path=rejected, plan={"mode": "manual", "groups": [{"stem": [2, 3]}]},
                     error="重新打开")
        self.assertFalse(rejected.exists())
        self.assertEqual(self.request("catalogue", path=self.bank), rows)
        self.assertEqual(self.bank.read_bytes(), before)
        self.assertEqual(self.source.read_bytes(), unmarked())

    def test_stale_cancel_does_not_discard_new_review_or_overwrite_an_existing_file(self):
        self.inspect(unmarked(), bank=1)
        self.inspect(tagged(), bank=2)
        self.request("cancel-wsd", bank=1)
        self.request("load-wsd", bank=2, path=self.bank, plan={"mode": "auto"})
        before = self.bank.read_bytes()
        self.inspect(tagged(), bank=3)
        self.request("load-wsd", bank=3, path=self.bank, plan={"mode": "auto"}, error="已存在")
        self.assertEqual(self.bank.read_bytes(), before)

    @patch("wsd_import.MAX_BYTES", 512)  # Both valid records fit unless the first is charged twice.
    def test_manual_retry_after_removing_a_question_with_a_missing_picture(self):
        self.inspect(tagged())
        groups = [{"stem": [5, 5], "solution": [6, 6]},
                  {"stem": [3, 3], "answer": [4, 4]},
                  {"stem": [1, 1], "answer": [2, 2]}]
        plan = {"mode": "manual", "groups": groups}
        self.request("load-wsd", path=self.bank, plan=plan, error="配图缺失")
        self.assertFalse(self.bank.exists())

        groups.pop(1)  # Retry in the same dialog without inspecting the document again.
        rows = self.request("load-wsd", path=self.bank, plan=plan)["rows"]
        self.assertIsNone(bridge._pending_handout)
        self.assertEqual([(r["id"], r["plain"]) for r in rows], [("1", "丙题"), ("2", "甲题")])
        q = self.request("questions", path=self.bank, ids=["1", "2"])
        self.assertEqual([(q[i]["answer"], q[i]["solution"]) for i in ("1", "2")],
                         [("", "丙解"), ("甲答", "")])

    def test_manual_groups_can_use_separate_answer_section_in_teacher_order(self):
        info = self.inspect(unmarked())
        self.assertEqual((info["count"], info["skipped"], info["samples"]), (0, 0, []))
        self.assertEqual([p["number"] for p in info["paragraphs"]], list(range(1, 10)))
        self.assertTrue(info["paragraphs"][4]["empty"])
        groups = [{"stem": [4, 4], "answer": [9, 9]},
                  {"stem": [2, 3], "answer": [7, 7], "solution": [8, 8]}]
        result = self.request("load-wsd", path=self.bank, plan={"mode": "manual", "groups": groups})
        self.assertEqual([(r["id"], r["plain"]) for r in result["rows"]], [("1", "乙题"), ("2", "甲题 甲续行")])
        q = self.request("questions", path=self.bank, ids=["2", "1"])
        self.assertEqual((q["1"]["stem"], q["1"]["answer"], q["1"]["solution"]), ("乙题", "乙答", ""))
        self.assertEqual((q["2"]["stem"], q["2"]["answer"], q["2"]["solution"]), ("甲题\n甲续行", "甲答", "甲解"))
        for text in ("练习标题", "参考答案"):
            self.assertNotIn(text.encode("utf-16le"), self.bank.read_bytes())

    def test_duplicate_content_at_different_positions_is_not_a_reused_range(self):
        data = document(page([paragraph("同一练习", 4)]*2), sheet=sheet(questions=()))
        self.inspect(data)
        groups = [{"stem": [1, 1]}, {"stem": [2, 2]}]
        a, b = self.request("load-wsd", path=self.bank, plan={"mode": "manual", "groups": groups})["rows"]
        self.assertEqual(a["revision"], b["revision"])
        self.assertNotEqual(a["origin"], b["origin"])
        self.assertFalse(a["hasAnswer"] or b["hasAnswer"])

    def check_manual_supplements(self, data, supplements, expected):
        info = self.inspect(data)
        self.assertEqual((info["count"], info["skipped"]), (2, 0))
        auto = self.request("load-wsd", path=self.folder / "auto.qdb", plan={"mode": "auto"})["rows"]
        self.assertTrue(auto[0]["handoutNote"])
        self.assertNotIn("handoutNote", auto[1])
        for n in supplements:
            with self.subTest(paragraph=n):
                self.assertEqual(info["paragraphs"][n-1]["role"], 10)
            with self.subTest(reject_stem=n):
                self.inspect(data)
                rejected = self.folder / f"reject-{n}.qdb"
                self.request("load-wsd", path=rejected, plan={"mode": "manual", "groups": [{"stem": [n, n]}]},
                             error="第 1 题")
                self.assertFalse(rejected.exists())

        self.inspect(data)
        end = len(info["paragraphs"]) - 1
        groups = [{"stem": [1, 1], "answer": [2, 2], "solution": [3, end]}, {"stem": [end+1, end+1]}]
        rows = self.request("load-wsd", path=self.bank, plan={"mode": "manual", "groups": groups})["rows"]
        self.assertEqual(rows[0]["handoutNote"], auto[0]["handoutNote"])
        self.assertNotIn("handoutNote", rows[1])
        self.assertEqual([row["plain"] for row in rows], ["甲题", "乙题"])
        self.assertEqual([r["revision"] for r in rows], [r["revision"] for r in auto])
        with bridge.ee.connection(self.bank) as db:
            theme, answer = db.execute("SELECT theme,answer FROM db_bank WHERE id=1").fetchone()
        self.assertNotIn("images", bridge.ee.payload(theme)[1])
        lines, styles = bridge.ee.payload(answer)
        self.assertEqual([(role, "".join(map(chr, p["chars"]))) for role, p in lines], expected)
        return lines, styles

    def test_post_answer_picture_is_a_solution_in_manual_mode(self):
        image = b"synthetic drawing"
        data = document(page([paragraph("甲题", 1, 7), paragraph("甲答", 2), picture(8, style=5),
                              paragraph("甲解", 3), paragraph("乙题", 1, 2)]), sheet=sheet(images={8: image}))
        lines, styles = self.check_manual_supplements(data, [3], [(9, "甲答"), (10, "\x08"), (10, "甲解")])
        original = wsd_document.parse(data)["paragraphs"][2]["objs"][0]
        self.assertEqual(lines[1][1]["objs"][0]["raw"], original["raw"])
        self.assertEqual({i: pic["data"] for i, pic in styles["images"].items()}, {8: image})

    def check_illustrated_answer(self, plan):
        rows = self.request("load-wsd", path=self.bank, plan=plan)["rows"]
        self.assertEqual([r["plain"] for r in rows], ["甲题", "乙题"])
        with bridge.ee.connection(self.bank) as db:
            theme, answer = db.execute("SELECT theme,answer FROM db_bank WHERE id=1").fetchone()
        self.assertNotIn("images", bridge.ee.payload(theme)[1])
        lines, styles = bridge.ee.payload(answer)
        self.assertEqual([(role, "".join(map(chr, p["chars"]))) for role, p in lines],
                         [(9, "甲答一"), (9, "\x08"), (9, "甲答二"), (10, "\x08")])
        refs = [obj["canvas"]["shapes"][0]["seg"]["image"] for _, p in lines for obj in p["objs"]]
        self.assertEqual([styles["images"][i]["data"] for i in refs], [b"answer diagram", b"solution diagram"])

    def test_auto_distinguishes_pictures_inside_and_after_an_answer(self):
        info = self.inspect(illustrated_answer())
        self.assertEqual((info["count"], info["skipped"]), (2, 0))
        self.check_illustrated_answer({"mode": "auto"})

    def test_manual_preserves_picture_ownership_inside_and_after_an_answer(self):
        info = self.inspect(illustrated_answer())
        for n, role in ((3, 9), (5, 10)):
            p = info["paragraphs"][n-1]
            self.assertEqual((p["role"], p.get("owner")), (role, 1))
        for group in ({"stem": [3, 3]}, {"stem": [1, 1], "answer": [2, 5]}):
            with self.subTest(group=group):
                self.request("load-wsd", path=self.bank, plan={"mode": "manual", "groups": [group]}, error="第 1 题")
                self.assertFalse(self.bank.exists())
        groups = [{"stem": [1, 1], "answer": [2, 4], "solution": [5, 5]}, {"stem": [6, 6]}]
        self.check_illustrated_answer({"mode": "manual", "groups": groups})

    def test_multi_paragraph_hint_is_a_solution_in_manual_mode(self):
        first, second = "【提示】（1）按定义判断.", "（2）先比较两边的符号."
        data = document(page([paragraph("甲题", 1, 7), paragraph("甲答", 2),
                              paragraph("甲解", 3), paragraph(first, 5)]),
                        page([paragraph(second, 5), paragraph("乙题", 1, 2)]), sheet=sheet())
        self.check_manual_supplements(data, [4, 5], [(9, "甲答"), (10, "甲解"), (10, first), (10, second)])

    def test_invalid_plans_never_stage_the_first_group_alone(self):
        first = {"stem": [2, 3], "answer": [7, 7]}
        for group, error in (({"stem": [3, 4]}, "重复"), ({"stem": [4, 4], "solution": [7, 8]}, "重复"),
                             ({"stem": [0, 1]}, "段号"), ({"stem": [True, 1]}, "段号"),
                             ({"stem": [4, 4], "answer": [8, 10]}, "段号"), ({"stem": [5, 5]}, "题干")):
            with self.subTest(group=group):
                self.inspect(unmarked())
                self.request("load-wsd", path=self.bank, plan={"mode": "manual", "groups": [first, group]},
                             error=error)
                self.assertFalse(self.bank.exists())
        self.inspect(unmarked())
        self.request("load-wsd", path=self.bank, plan={"mode": "auto"}, error="手动")
        self.assertFalse(self.bank.exists())

    def test_readback_mismatch_is_never_reported_as_loaded(self):
        self.inspect(tagged())
        catalogue = bridge.catalogue

        def changed(path):
            rows = catalogue(path)
            rows[-1]["revision"] = "0"*64
            return rows

        with patch.object(bridge, "catalogue", side_effect=changed):
            self.request("load-wsd", path=self.bank, plan={"mode": "auto"}, error="回读")
        self.assertEqual(self.source.read_bytes(), tagged())


if __name__ == "__main__":
    unittest.main()
