"""Transient WSD review. Files exist only inside the local worker's memory."""
from contextlib import closing
from pathlib import Path
import sqlite3
import wsd_document
import wsd_import
import ee_local as ee


class Handout:
    def __init__(self, data):
        self.document = wsd_document.parse(data)
        self.converter = wsd_import.Converter(data, self.document)
        try:
            selection = wsd_import.extract(data, doc=self.document)
        except wsd_import.NoQuestionMarkers:
            selection = dict(items=[], skipped=0, ignoredBody=0, warnings=self.document["warnings"])
        self.items = selection["items"]
        self.warnings = selection["warnings"]
        self.skipped = selection["skipped"]
        self.ignored_body = selection["ignoredBody"]
        self.owners = selection.get("supplementOwners", {})

    def overview(self):
        samples = []
        for item in self.items[:6]:
            text = ee.read_one((item["plain"], item["theme"], None))["stem"]
            samples.append(dict(number=item["number"], plain=text, hasAnswer=bool(item["answer"])))
        paragraphs = self.converter.describe()
        for n, (owner, role) in self.owners.items():
            paragraphs[n-1].update(role=role, owner=owner)
        return dict(count=len(self.items), skipped=self.skipped, warnings=self.warnings,
                    documentWarnings=self.document["warnings"], ignoredBody=self.ignored_body,
                    samples=samples, paragraphs=paragraphs)

    def select(self, plan):
        if plan.get("mode") == "auto" and self.items:
            return self.items
        groups = plan.get("groups")
        if plan.get("mode") != "manual" or not isinstance(groups, list) or not 1 <= len(groups) <= 300:
            raise ValueError("请核对分题结果，一次手动划分 1 到 300 道题.")
        lines = self.document["paragraphs"]
        # A retry replaces the previous selection, including its size budget.
        self.converter.remaining = wsd_import.MAX_BYTES
        used = set()
        items = []

        def section(span):
            if span is None:
                return []
            if (not isinstance(span, list) or len(span) != 2 or not all(type(n) is int for n in span)
                    or not 1 <= span[0] <= span[1] <= len(lines)):
                raise ValueError("所选段号不在正文内.")
            start, end = span
            if not used.isdisjoint(range(start, end+1)):
                raise ValueError("所选段落有重复，请核对题干、答案和解析.")
            used.update(range(start, end+1))
            return lines[start-1:end]

        for number, group in enumerate(groups, 1):
            try:
                pieces = [section(group.get(key)) for key in ("stem", "answer", "solution")]
                supplements = set()
                for role, part in enumerate(pieces):
                    for p in part:
                        n = self.converter.positions[id(p)]+1
                        if n not in self.owners:
                            continue
                        owner, expected = self.owners[n]
                        if role+8 != expected or not pieces[0] or group["stem"][0] != owner:
                            part = "答案" if expected == 9 else "解析"
                            raise ValueError(f"第 {n} 段属于第 {owner} 段开始的题，请划入原题{part}.")
                        supplements.add(id(p))
                item = self.converter.item(number, *pieces, supplements=supplements,
                                           strip_numbers=plan.get("stripNumbers") is True)
                if supplements:
                    item["notice"] = wsd_import.SUPPLEMENT_NOTE
                if "ques" not in pieces[0][0]:
                    item["createdMarker"] = True
                items.append(item)
            except ValueError as exc:
                raise ValueError(f"手动划分的第 {number} 题无法载入，{exc}") from exc
        return items


def write_book(path, items, schema, identity, digest):
    """Stage selected native streams. Keep original visible numbers across skipped items."""
    dest = Path(path)
    if dest.exists():
        raise ValueError("同名临时题库已存在，请重新打开讲义.")
    if not items:
        raise ValueError("这份讲义没有可载入的题目.")
    with closing(sqlite3.connect(dest)) as db:
        db.executescript(schema)
        db.execute("INSERT INTO db_info VALUES ('讲义选题',0,0,1,0,'1.9.2',0,0)")
        db.execute("INSERT INTO db_subject VALUES (1,'讲义选题','',0,2,1,5,0,0,'')")
        db.execute("INSERT INTO db_directory VALUES (1,0,0,0,-1,'/',0,1,0,'讲义选题')")
        db.execute("INSERT INTO db_directory VALUES (2,0,0,1,0,'/1/',0,2,1,'原稿顺序')")
        for serial, item in enumerate(items, 1):
            number = item["number"]
            theme, answer = item["theme"], item["answer"]
            # The same exercise can appear twice. The personal revision still
            # uses just the two streams, as on reopening the exported QDB.
            key = digest((str(number)+"/"+identity(theme, answer)).encode("ascii"))[:32]
            db.execute("INSERT INTO db_bank VALUES (?,0,0,?,?,?,?,NULL,0,0,0,0,0,0,0)",
                       (number, key, item["plain"], theme, answer))
            db.execute("INSERT INTO db_directory VALUES (?,0,0,2,?,'/1/2/',0,3,?,?)",
                       (serial+2, number, serial, item["plain"][:46] or "试题"))
        db.commit()
    return dest.stat().st_size
