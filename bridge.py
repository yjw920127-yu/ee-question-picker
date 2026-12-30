"""Read local EE question banks and create a separate, selected-only transfer bank.

The source files are never opened for writes. The worker holds an isolated copy.
We keep the original EE object streams, including equations, pictures and answers.
"""
from __future__ import annotations
import base64
from contextlib import closing, ExitStack
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import time

import ee_local as ee
import handout_stage
import wsd_import

# Only this fixed schema is created, never DDL or triggers from an input file.
SCHEMA = """
CREATE TABLE db_info (NAME NCHAR(64) NOT NULL, USERID INTEGER NOT NULL, HISTORY INTEGER NOT NULL DEFAULT 0,
 MAJOR INTEGER NOT NULL, MINOR INTEGER NOT NULL, EEVER NCHAR(32) NOT NULL, UCT_CRT INTEGER NOT NULL,
 UCT_LST INTEGER NOT NULL);
CREATE TABLE db_directory (ID INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, SID INTEGER NOT NULL DEFAULT 0,
 HISTORY INTEGER NOT NULL DEFAULT 0, PID INTEGER NOT NULL, IID INTEGER NOT NULL, PATH TEXT NOT NULL,
 PROP INTEGER NOT NULL, TYPE INTEGER NOT NULL, SERIAL INTEGER NOT NULL, TITLE NCHAR(64) NOT NULL,
 FOREIGN KEY(PID) REFERENCES db_directory(ID));
CREATE UNIQUE INDEX DIRID ON db_directory (ID ASC);
CREATE TABLE db_bank (ID INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, OWNER INTEGER NOT NULL,
 FORMAT INTEGER NOT NULL DEFAULT 0, MD5 CHAR(32) NOT NULL COLLATE NOCASE, PLAIN TEXT NOT NULL,
 THEME BLOB NOT NULL, ANSWER BLOB NOT NULL, MARK VARCHAR DEFAULT NULL, QPROP INTEGER NOT NULL,
 TYPE INTEGER NOT NULL DEFAULT 0, DEGREE INTEGER NOT NULL DEFAULT 0, VOLUME INTEGER NOT NULL DEFAULT 0,
 OTHER INTEGER NOT NULL DEFAULT 0, UCT_CRT DATETIME NOT NULL, UCT_LST DATETIME NOT NULL);
CREATE UNIQUE INDEX MD5 ON db_bank (MD5 ASC);
CREATE UNIQUE INDEX QID ON db_bank (ID ASC);
CREATE TABLE db_subject (ID INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, NAME NCHAR(30) NOT NULL,
 REMARK NCHAR(30) DEFAULT NULL, TYPE TINYINT NOT NULL, LEVEL TINYINT NOT NULL, GRADE TINYINT NOT NULL,
 VOLUME TINYINT NOT NULL, LANGUE SMALLINT NOT NULL, REGION SMALLINT NOT NULL, ISSUER NCHAR(60) NOT NULL DEFAULT '');
CREATE UNIQUE INDEX SUBID ON db_subject (ID ASC);
CREATE TABLE db_answer (ID INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, SID INTEGER NOT NULL DEFAULT 0,
 QID INTEGER NOT NULL, TYPE INTEGER NOT NULL, COMMENT BLOB NOT NULL, FOREIGN KEY(QID) REFERENCES db_bank(ID));
"""

def digest(data):
    return hashlib.sha256(data).hexdigest()


def identity(theme, answer):
    """A teacher's notes apply to this exact revision, including non-text objects."""
    raw = hashlib.sha256()
    for block in (theme, answer):
        raw.update(len(block).to_bytes(8,"little"))
        raw.update(block)
    return raw.hexdigest()


def clean_key(raw):
    # EE's legacy text column can include uninitialised padding after NUL.
    value = raw.split(b"\x00", 1)[0]
    if not re.fullmatch(b"[a-fA-F0-9]{32}",value):
        raise ee.ImportIssue("题库条目标识不是当前支持的格式，请在原软件中核对.")
    return value.decode("ascii")


# The plain index in EE can reduce an arrowed AB to "(AB)" or omit a
# one-letter vector altogether. The byte markers only shortlist candidates.
# Confirm against decoded math in the question, never the answer or a bitmap.
_VECTOR_CANDIDATE = re.compile(rb"\x14\x00..[\x11\x21]\x40|\x22\x00..\x01\x00..\x29\xf0", re.S)
_VECTOR = re.compile(r"\\(?:vec|overrightarrow)\s*\{")
_SCALAR_PAIR = re.compile(
    r"\\(?:vec|overrightarrow)\s*\{(?:[^{}]|\{[^{}]*\})+\}"
    r"(?:_\{[^{}]*\})?(?:\s|\\right|[)\]])*\\cdot\b(?:\s|\\left|[(\[])*"
    r"(?:[-+]?\d*\s*)?\\(?:vec|overrightarrow)\s*\{"
)


def vector_signals(theme, *, header=None, stem=""):
    """Return only a compact indication of verified stem notation."""
    if not _VECTOR_CANDIDATE.search(theme):
        return []
    # The search hints are optional. A failed preview must not hide a whole bank.
    try:
        if not stem:
            row = ("", theme, None)
            stem = (ee.read_one(row, header=header) if header else ee.read_one(row))["stem"]
    except Exception:
        return []
    if not _VECTOR.search(stem):
        return []
    return ["vector", "dot"] if _SCALAR_PAIR.search(stem) else ["vector"]


def catalogue(path):
    rows = ee.catalogue(path)
    with ee.connection(path) as db:
        form = db.execute("SELECT major,minor FROM db_info LIMIT 1").fetchone()
        if form != (1,0):
            raise ee.ImportIssue("这份题库的结构版本尚未验证，未加载.")
        extra = {r[0] for r in db.execute("SELECT DISTINCT qid FROM db_answer")}
        by_id = {int(r["id"]):r for r in rows}
        for i, code, theme, answer in db.execute(
                "SELECT id,CAST(md5 AS BLOB),theme,answer FROM db_bank ORDER BY id"):
            r = by_id[i]
            fingerprint = identity(theme,answer)
            try:
                key = digest(clean_key(code).encode("ascii"))
            except ee.ImportIssue:
                key = ""
            compatible = (key and i not in extra and theme[:4]==b"\x37\x08\x00\x02" and
                          (not answer or answer[:4]==b"\x37\x08\x00\x02"))
            heading, ee_class, header = ee.catalogue_header(theme, r["plain"])
            review_key, index_stem = ("", "")
            if compatible and header:
                review_key, index_stem = wsd_import.catalogue_hints(theme, header=header)
            # Only a review hint for corrected answers. Never attach a mark,
            # AI draft or saved list entry without a match on both streams.
            stem_key = digest(b"ee-picker/stem\0" + theme) if compatible else ""
            r.update(revision=fingerprint, origin=key, compatible=bool(compatible),
                     hasAnswer=bool(answer), size=len(theme)+len(answer),
                     signals=vector_signals(theme, header=header, stem=index_stem),
                     heading=heading, eeClass=ee_class, stemKey=stem_key,
                     reviewKey=review_key, indexStem=index_stem)
    return rows


def selected_record(db, row):
    record = db.execute("""SELECT CAST(md5 AS BLOB),plain,theme,answer,format,qprop,type,degree,volume,other
                         FROM db_bank WHERE id=?""", (int(row["id"]),)).fetchone()
    if not record or identity(record[2],record[3]) != row["revision"]:
        raise ee.ImportIssue("有题目的内容已变化，请重新加载题库再选题.")
    key = clean_key(record[0])
    if (record[2][:4]!=b"\x37\x08\x00\x02" or record[3] and record[3][:4]!=b"\x37\x08\x00\x02"
            or db.execute("SELECT 1 FROM db_answer WHERE qid=? LIMIT 1",(int(row["id"]),)).fetchone()):
        raise ee.ImportIssue("选中了未验证的 EE 记录或独立附加答案，请在原库定位单中查看.")
    return (key,*record[1:])


def write_transfer(connections, ordered, title, dest):
    """Make one subject and one selectable directory with numbered originals."""
    if not ordered or len(ordered)>300:
        raise ee.ImportIssue("每份中转题库可放 1 到 300 道题.")
    if len(title)>28 or not title.strip() or re.search(r"[\x00-\x1f/\\]",title):
        raise ee.ImportIssue("请将中转题库名称改为 1 到 28 个字，不能包含斜杠或换行.")
    if dest.exists():
        raise ee.ImportIssue("目标已存在，未覆盖文件.")
    now=int(time.time())
    revisions=[]
    keys=set()
    total=0
    with closing(sqlite3.connect(dest)) as out:
        out.executescript(SCHEMA)
        out.execute("INSERT INTO db_info VALUES (?,0,0,1,0,'1.9.2',?,?)",(title,now,now))
        out.execute("INSERT INTO db_subject VALUES (1,?,'',0,2,1,5,0,0,'')",(title,))
        out.execute("INSERT INTO db_directory VALUES(1,0,0,0,-1,'/',0,1,0,?)",(title,))
        out.execute("INSERT INTO db_directory VALUES(2,0,0,1,0,'/1/',0,2,1,?)",
                    ("本次选题（"+str(len(ordered))+" 题）",))
        for serial, row in enumerate(ordered,1):
            rec=selected_record(connections[row["bank"]],row)
            key,plain,theme,answer,fmt,prop,kind,degree,volume,other=rec
            if key in keys:
                raise ee.ImportIssue("选题中有重复的原库标识，请分两次送回，避免 EE 覆盖或丢题.")
            total+=len(theme)+len(answer)
            if total > 72*1024*1024:
                raise ee.ImportIssue("这批图片或公式较多，请分批送回 EE.")
            keys.add(key)
            revisions.append(row["revision"])
            out.execute("INSERT INTO db_bank VALUES (?,0,?,?,?,?,?,NULL,?,?,?,?,?,?,?)",
                        (serial,fmt,key,plain,theme,answer,prop,kind,degree,volume,other,now,now))
            summary=re.sub(r"\s+"," ",plain.replace("\x00","").strip())
            name=summary[:46] or "试题"
            out.execute("INSERT INTO db_directory VALUES(?,0,0,2,?,'/1/2/',0,3,?,?)",
                        (serial+2,serial,serial,name))
        out.commit()
    # Reopen the file independently. Test the directory walk in native order,
    # not merely the SQLite row count; table, figure and equation bytes must match.
    with ee.connection(dest) as db:
        received=[identity(a,b) for a,b in db.execute("""SELECT b.theme,b.answer FROM db_directory d
                   JOIN db_bank b ON b.id=d.iid WHERE d.type=3 AND d.pid=2 ORDER BY d.serial""")]
        if (received!=revisions or db.execute("SELECT count(*) FROM db_bank").fetchone()[0]!=len(ordered)
                or db.execute("PRAGMA quick_check").fetchone()[0]!="ok"):
            raise ee.ImportIssue("回读核对未通过，没有导出题库.")
    return {"count":len(received),"size":dest.stat().st_size}


def export_selection(request):
    dest=Path("/picker-transfer.qdb")
    with ExitStack() as stack:
        connections={}
        for r in request["rows"]:
            n=r["bank"]
            if not isinstance(n,int) or n<1:
                raise ee.ImportIssue("原题库未加载.")
            if n not in connections:
                connections[n]=stack.enter_context(ee.connection("/bank-"+str(n)+".qdb"))
        # The caller runs in a private, memory-only Pyodide worker. It never
        # passes native paths or a directory handle to this exporter.
        if dest.exists():
            raise ee.ImportIssue("上次任务未结束，请稍后重试.")
        try:
            result=write_transfer(connections,request["rows"],request["title"],dest)
            return {**result,"file":base64.b64encode(dest.read_bytes()).decode("ascii")}
        finally:
            if dest.exists():
                dest.unlink()


def previews(path, numbers):
    # Match by database key, including non-sequential and descending baskets.
    output = {}
    with ee.connection(path) as db:
        for ident in numbers:
            found = db.execute("SELECT id,plain,theme,answer FROM db_bank WHERE id=?",
                               (int(ident),)).fetchone()
            if not found:
                raise ee.ImportIssue("未找到原题，请重新载入题库.")
            output[str(found[0])] = ee.read_one(found[1:])
    return output


# One review dialog at a time. Discard the source document after confirmation or cancel.
_pending_handout = None


def handout(req):
    global _pending_handout
    bank = req["bank"]
    try:
        if req["kind"] == "inspect-wsd":
            _pending_handout = None
            doc = handout_stage.Handout(Path(req["path"]).read_bytes())
            overview = doc.overview()
            _pending_handout = bank, doc
            return overview
        if req["kind"] == "cancel-wsd":
            if _pending_handout and _pending_handout[0] == bank:
                _pending_handout = None
            return None
        pending = _pending_handout
        if not pending or pending[0] != bank:
            raise ValueError("请重新打开要分题的讲义.")
        items = pending[1].select(req["plan"])
        size = handout_stage.write_book(req["path"], items, SCHEMA, identity, digest)
        if "maxBytes" in req and size > req["maxBytes"]:
            raise ValueError("分题后超过本次内存上限，请减少选择或分批载入.")
        rows = catalogue(req["path"])
        if (len(rows) != len(items) or any(
                not r["compatible"] or r["id"] != str(item["number"]) or
                r["revision"] != identity(item["theme"], item["answer"])
                for r, item in zip(rows, items))):
            raise ValueError("讲义分题回读不一致，未载入.")
        for row, item in zip(rows, items):
            if item.get("createdMarker"):
                row["eeClass"] = 0  # A new EE number is not the teacher's original category.
            if item.get("notice"):
                row["handoutNote"] = item["notice"]
        _pending_handout = None
        return {"rows": rows, "size": size}
    except ValueError as exc:
        raise ee.ImportIssue(str(exc)) from exc


def dispatch(msg):
    try:
        req=json.loads(msg)
        if req["kind"] in ("inspect-wsd", "load-wsd", "cancel-wsd"):
            data=handout(req)
        elif req["kind"]=="catalogue":
            data=catalogue(req["path"])
        elif req["kind"]=="questions":
            data=previews(req["path"],req["ids"])
        elif req["kind"]=="figure":
            from figure_wsd import create
            content=create(req["objects"])
            data={"file":base64.b64encode(content).decode("ascii"),"count":len(req["objects"])}
        elif req["kind"]=="transfer":
            data=export_selection(req)
        else:
            raise ee.ImportIssue("不支持的题库操作.")
        return json.dumps({"ok":True,"value":data},ensure_ascii=True)
    except ee.ImportIssue as exc:
        return json.dumps({"ok":False,"error":str(exc)},ensure_ascii=True)
    except Exception:
        return json.dumps({"ok":False,"error":"无法完整读取或生成此题库，请检查文件及版本. 原文件没有改动."},ensure_ascii=True)
