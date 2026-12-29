"""EE bridge for the single-file edition. All paths are in the worker's memory FS."""
import base64
import re
import sqlite3
import struct
from contextlib import closing
from pathlib import Path

from embedded_gdi import decode_gdi
from embedded_image import decode_image
from native_drawing import render_canvas
import preview as renderer
import wsd
import wsd_write


class ImportIssue(ValueError):
    """A short, non-sensitive message safe to show in the editor."""


def encode(b):
    return base64.b64encode(b).decode("ascii")


def connection(path):
    db = sqlite3.connect(Path(path).absolute().as_uri() + "?mode=ro&immutable=1", uri=True)
    try:
        db.execute("PRAGMA query_only=ON")
        db.execute("PRAGMA trusted_schema=OFF")
        return closing(db)
    except Exception:
        db.close()
        raise


def catalogue(path):
    with open(path, "rb") as stream:
        if stream.read(16) != b"SQLite format 3\0":
            raise ImportIssue("这个文件不是可读取的 EE 题库. 请选具体的 .qdb 章节文件，跳过 $local.qdb.")
    with connection(path) as db:
        tables = {k.lower() for k, in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if "db_bank" not in tables:
            raise ImportIssue("没有找到 EE 题目表，请换一个 .qdb 文件.")
        dirs, parent = {}, {}
        if "db_directory" in tables:
            for ident, pid, iid, kind, title in db.execute(
                    "SELECT id,pid,iid,type,title FROM db_directory ORDER BY id LIMIT 150000"):
                if kind == 3:
                    parent.setdefault(iid, pid)
                else:
                    dirs[ident] = (pid, str(title or "").replace("\0", "").strip()[:128])
        result = []
        for ident, plain in db.execute("SELECT id, substr(plain,1,16000) FROM db_bank ORDER BY id LIMIT 50001"):
            pid, route, seen = parent.get(ident), [], set()
            while pid in dirs and pid not in seen and len(route) < 24:
                seen.add(pid)
                pid, label = dirs[pid]
                if label:
                    route.insert(0, label)
            result.append({"id": str(ident), "plain": str(plain or "").replace("\0", ""),
                           "directory": " / ".join(route)})
        if len(result) > 50000:
            raise ImportIssue("这个题库超过 5 万题，请按章节拆开读取.")
        return result


# Source clues belong to the beginning of the question. EE often leaves
# that run out of PLAIN. Read only the leading characters of the first
# paragraph. No filenames, answers or text further down the page are used.
_HEAD = re.compile(r"^\s*((?:[（(【\[〔〖［][^）)】\]〕〗］\n]{1,42}[）)】\]〕〗］]\s*){1,3})")


def catalogue_header(theme, plain=""):
    """Read catalogue hints even if a later object cannot be decoded."""
    text = plain or ""
    ee_class = 0
    header = None
    if theme[:4] == b"\x37\x08\x00\x02":
        try:
            stream = wsd.R(theme, 4, 0x2000837)
            sheet = wsd.read_stylesheet(stream, {})
            header = (sheet, stream.p)
            styles = sheet.get("parastyles", {})
            if stream.u16():
                # Only the referenced stem style carries EE's question class.
                # Read it before any optional formula or heading preview.
                stream.u16()  # paragraph index
                flags = styles.get(stream.u16(), {}).get("flags", 0)
                marker = (flags >> 16) & 0xff
                if flags & 15 == 8 and marker in (1, 2, 3):
                    ee_class = marker
                stream.u16()  # base style of esText
                size = stream.i32()
                if not 0 <= size <= 2_000_000:
                    return "", ee_class, header
                text = stream.raw(2 * min(size, 138)).decode("utf-16le", "replace")
                text = text.lstrip(" \r\n\t\u3000\ufeff\u200b\x05")
                # A leading EE equation object can itself contain the heading.
                prefix = _HEAD.match(text)
                if text.startswith("\x08") or (prefix and "\x08" in prefix[1]):
                    text = read_one((plain, theme, None), header=header)["stem"][:180]
                    text = re.sub(r"\\text\{([^{}]*)\}", r"\1", text.replace("$", ""))
                    text = text.replace(r"\cdot", "·").replace(r"\left", "").replace(r"\right", "")
        except Exception:
            # The header index is optional, just like the math hints.
            text = plain or ""
    match = _HEAD.match(text)
    return (match[1].strip() if match else ""), ee_class, header


def source_info(theme, plain=""):
    return catalogue_header(theme, plain)[:2]


def source_heading(theme, plain=""):
    return source_info(theme, plain)[0]


def payload(blob, *, header=None):
    if not isinstance(blob, bytes) or len(blob) < 6 or struct.unpack_from("<I", blob)[0] != 0x2000837:
        raise ImportIssue("尚不支持这版 EE 题目，请在原软件中核对.")
    r, ctx = wsd.R(blob, 4, 0x2000837), {"keep_raw": True}
    if header is None:
        sheet = wsd.read_stylesheet(r, ctx)
    else:
        sheet, r.p = header
        ctx["ss"] = sheet
    count = r.u16()
    if count > 2500:
        raise ImportIssue("这道题的段落过多.")
    result = []
    for _ in range(count):
        r.u16()
        style, start = r.u16(), r.p
        para = wsd.read_text(r, ctx)
        writer = wsd_write.W(r.v)
        wsd_write.write_text(writer, para)
        if bytes(writer.b) != blob[start:r.p]:
            raise ImportIssue("原题段落校验未通过.")
        mask = r.u8()
        if mask & ~7:
            raise ImportIssue("遇到未识别的 EE 段落标记.")
        for bit in (1, 2, 4):
            if mask & bit:
                r.u16()
        result.append((sheet.get("parastyles", {}).get(style, {}).get("flags", 0) & 15, para))
    if r.p != len(blob):
        raise ImportIssue("题目末尾有未识别的内容.")
    return result, sheet


# eq2latex gives a single mathematical expression. Split only top-level CJK
# text runs. A \text inside a fraction, script or \left...\right must stay there.
def mixed(raw):
    raw = re.sub(r"\\(?:mathbf|mathbb)\{([NZQRC])\}", r"\\mathbb{\1}", raw)
    # An EE giant operator can end immediately before a letter. Keep
    # the control word boundary without changing the summand.
    raw = re.sub(r"\\(sum|prod|bigcup|int)(?=[A-Za-z])", r"\\\1 ", raw)
    raw = raw.replace(r"\geqslant", r"\geq").replace(r"\leqslant", r"\leq")
    raw = re.sub(r"\\text\{([^{}]*)\}", lambda m: r"\text{" + m[1].replace("．", ".") + "}", raw)
    buf, output = [], []
    braces = fences = 0

    def flush():
        while buf and buf[-1] in (" ", "\\ "):
            buf.pop()
        value = "".join(buf).strip()
        buf.clear()
        if not value:
            return
        leading = re.match(r"^[，。、：；！？,.!?;:]+", value)
        if leading:
            output.append(leading[0])
            value = value[len(leading[0]):].strip()
        # Do not detach a delimiter dot (\right.) or TeX spacing (\, \; \!).
        cut = len(value.rstrip("，。、：；！？,.!?;:"))
        if cut < len(value) and value[:cut].endswith(("\\", r"\right", r"\left")):
            cut += 1
        value, end = value[:cut].strip(), value[cut:]
        if value:
            output.append("$" + value + "$")
        if end:
            output.append(end)

    for tok in re.findall(r"\\text\{[^{}]*\}|\\[a-zA-Z]+|\\.|.", raw, re.S):
        if tok in "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳“”‘’" and not (braces or fences):
            flush()
            output.append(tok)
        elif tok.startswith(r"\text{") and not (braces or fences):
            flush()
            output.append(tok[6:-1])
        else:
            if tok == "{":
                braces += 1
            elif tok == "}":
                braces = max(0, braces - 1)
            elif tok in (r"\left", r"\begin"):
                fences += 1
            elif tok in (r"\right", r"\end"):
                fences = max(0, fences - 1)
            buf.append(tok)
    flush()
    result = "".join(output).replace("。", ".").strip()
    result = re.sub(r"^\$\((\d{4})\$([^$（）]{1,35})\$\)\$", r"（\1\2）", result)
    result = re.sub(r"^\$\(\$([^$（）]{1,35})\$\)\$", r"（\1）", result)
    return result


def part(para, i, j):
    if j <= i:
        return ""
    chunk = dict(para, chars=para["chars"][i:j], styles=para["styles"][i:j], n=j-i,
                 objs=[dict(o, at=o["at"]-i) for o in para["objs"] if i <= o["at"] < j])
    return mixed(renderer.para_latex(chunk))


def clear_choice_layout(parts, sheet):
    """Recognise an independent stem figure plus four unambiguous choices."""
    if len(parts) != 2:
        return False
    first, second = (p for _, p in parts)
    kinds = {"Choice", "ChoiBox", "BlankBox", "Embedder", "CvsAnchor", "TableAnchor"}
    a, b = ([obj for obj in p["objs"] if obj["name"] in kinds] for p in (first, second))
    one, two = ([obj["name"] for obj in group] for group in (a, b))
    for obj in a + b:
        if obj["name"] not in ("CvsAnchor", "Embedder"):
            continue
        shapes = obj.get("canvas", {}).get("shapes", [])
        if len(shapes) != 1:
            return False
        ref = shapes[0].get("seg", {}).get("image")
        data = sheet.get("images", {}).get(ref, {}).get("data", b"")
        if not data.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff")):
            return False
    if one == ["CvsAnchor", "ChoiBox"] and a[0]["at"] == 0:
        return two == ["Choice", "Embedder"] * 4 and second["n"] == 8
    if one != ["ChoiBox"] or two != ["CvsAnchor"] + ["Choice"] * 4:
        return False
    if "如图" not in "".join(map(chr, first["chars"])) or (b[0]["at"], b[1]["at"]) != (0, 1):
        return False
    ends = [obj["at"] for obj in b[1:]] + [second["n"]]
    return all(part(second, start+1, end).strip() for start, end in zip(ends, ends[1:]))


class Question:
    def __init__(self):
        self.lines = {"stem": [], "answer": [], "solution": []}
        self.notes, self.images, self.picked = [], [], set()
        self.choices = 0
        self.kind = ""

    def note(self, message):
        if message not in self.notes:
            self.notes.append(message)

    def picture(self, obj, sheet, key, option=""):
        canvas = obj.get("canvas", {})
        shapes = canvas.get("shapes", [])
        if not shapes:
            self.note("有空画布，请对照原题")
            return
        if any(shape.get("seg", {}).get("image") is None for shape in shapes):
            svg = render_canvas(canvas, sheet)
            if svg is None:
                self.note("有原生绘图无法预览，请在 EE 看原图")
            else:
                self.images.append({"field": key, "option": option, "preview": "原生绘图",
                                    "data": "data:image/svg+xml;base64," + encode(svg.encode("utf-8"))})
                self.note("原生绘图为近似预览，请在 EE 核对")
            return
        if len(shapes) > 1:
            # Raw layers can cover each other. Do not expose them as separate figures.
            self.note("同一画布含多张图，请在 EE 核对原图")
            return
        ref = shapes[0]["seg"]["image"]
        original = sheet.get("images", {}).get(ref, {})
        data = original.get("data", b"")
        preview = ""
        if data.startswith(b"\x89PNG\r\n\x1a\n"):
            mime = "png"
        elif data.startswith(b"\xff\xd8\xff"):
            mime = "jpeg"
        else:
            converted = decode_image(data) or decode_gdi(data)
            if not converted:
                self.note("有配图无法预览，请在 EE 看原图")
                return
            mime, data = converted
            mime = mime.removeprefix("image/")
            preview = "EMF"
            self.note("EMF 转为预览图，请在 EE 核对标注和线型")
        token = (key, id(sheet), ref, option)
        if token not in self.picked:
            self.picked.add(token)
            picture = {"field": key, "data": "data:image/" + mime + ";base64," + encode(data)}
            if preview:
                picture["preview"] = preview
            if option:
                picture["option"] = option
            self.images.append(picture)

    def paragraph(self, para, sheet, key, depth=0):
        if depth > 3:
            self.note("多层表格未转换，请对照原题")
            return ""
        cursor, out, option = 0, [], ""
        for obj in para["objs"]:
            name, pos = obj["name"], obj["at"]
            if name not in ("ChoiBox", "Choice", "BlankBox", "CvsAnchor", "Embedder", "TableAnchor", "BookMark"):
                continue
            out.append(part(para, cursor, pos))
            cursor = pos + 1
            if name == "Choice":
                if key == "stem":
                    self.kind = "选择"
                letter = chr(65 + self.choices % 26)
                option = letter if key == "stem" and self.choices < 8 else ""
                out.append(("　　" if self.choices else "") + letter + ". ")
                self.choices += 1
            elif name == "ChoiBox":
                out.append("（　　）")
                if key == "stem":
                    self.kind = "选择"
            elif name == "BlankBox":
                if key == "stem" and not self.kind:
                    self.kind = "填空"
                out.append("_____")
            elif name in ("CvsAnchor", "Embedder"):
                # A floating anchor is page-relative. Only an inline object
                # following a choice in this paragraph has a reliable letter.
                assigned = option if name == "Embedder" else ""
                if key == "stem" and self.choices and name == "Embedder" and not option:
                    prefix = "".join(chr(c) for c in para["chars"][:pos]).strip()
                    label = re.fullmatch(r"([A-H])[.．、]", prefix)
                    if label and ord(label[1])-65 == self.choices:
                        assigned = label[1]
                        self.choices += 1
                if key == "stem" and (self.choices or any(o["name"] == "Choice" for o in para["objs"])):
                    self.note("选项附近有配图，请核对图与选项的对应关系")
                if (name == "Embedder" and not assigned and any(line.strip() for line in out)
                        and any(c >= 33 and not chr(c).isspace() for c in para["chars"][cursor:])):
                    self.note("行内图移到了文字下方，请在 EE 核对位置")
                self.picture(obj, sheet, key, assigned)
            elif name == "TableAnchor":
                table = obj["table"]
                cols = max(1, table["cols"])
                cells = [" ".join(self.paragraph(line, sheet, key, depth+1) for line in cell["lines"])
                         for cell in table["cells"]]
                out.append("\n" + "\n".join("　|　".join(cells[n:n+cols]) for n in range(0, len(cells), cols)) + "\n")
                self.note("表格已展开为文字，请核对列序")
        out.append(part(para, cursor, len(para["chars"])))
        text = "".join(out).strip()
        if re.search(r"\[obj[0-9a-f]+\]|<U\+[0-9A-F]+>|[\ue000-\uf8ff]", text, re.I):
            self.note("含特殊符号，请对照原题")
        return text

    def add(self, para, sheet, key):
        text = self.paragraph(para, sheet, key)
        if text:
            if key == "answer" and re.fullmatch(r"\$[A-H]{1,6}\$", text):
                text = text[1:-1]
            self.lines[key].append(text)

    def data(self):
        texts = {k: "\n".join(v) for k, v in self.lines.items()}
        # Pure image choices carry their letters on the pictures. Omit only
        # a duplicate empty A/B/C/D row, never the wording of a choice.
        if [im.get("option") for im in self.images if im.get("option")] == list("ABCD"):
            texts["stem"] = re.sub(r"\nA\.\s*\$?B\$?\.\s*\$?C\$?\.\s*\$?D\$?\.\s*$", "", texts["stem"])
        return {**texts, "kind": self.kind,
                "notes": self.notes, "images": self.images}


def read_one(row, original=False, *, header=None):
    plain, theme, answer = row
    wsd.TRACE.clear()
    q = Question()
    try:
        parts, sheet = payload(theme, header=header)
        for _role, para in parts:
            q.add(para, sheet, "stem")
        caution = "选项附近有配图，请核对图与选项的对应关系"
        unlabelled = sum(not pic.get("option") for pic in q.images)
        if unlabelled >= 2 and (q.kind == "选择" or re.search(
                r"(?m)^\s*\$?A\$?\s*[.．、][\s\S]*?\$?B\$?\s*[.．、]", "\n".join(q.lines["stem"]))):
            q.note(caution)
        if caution in q.notes and clear_choice_layout(parts, sheet):
            q.notes.remove(caution)
    except Exception:
        # Do not pair the text index with a partial set of choices or images.
        q = Question()
    if not q.lines["stem"]:
        q.lines["stem"].append(str(plain or "").strip())
        q.note("题面只取到检索文字，公式或图片可能缺失")
    if answer:
        try:
            parts, sheet = payload(answer)
            previous = "stem"
            for role, para in parts:
                key = "answer" if role == 9 else "solution"
                if key != previous:
                    q.choices = 0
                    previous = key
                if role not in (9, 10):
                    q.note("有未分类的答案段落，暂放在解析")
                q.add(para, sheet, key)
        except Exception:
            q.note("答案区未完整识别，请对照原题")
    result = q.data()
    if original:
        result["original"] = {"theme": encode(theme or b""), "answer": encode(answer or b"")}
    return result


def read_rows(path, ids, original=False):
    with connection(path) as db:
        result = []
        for ident in ids:
            row = db.execute("SELECT plain,theme,answer FROM db_bank WHERE id=?", (int(ident),)).fetchone()
            if row is None:
                raise ImportIssue("原题不在当前题库中，请重新选择.")
            result.append(read_one(row, original))
        return result
