"""Extract selected body paragraphs as independent EE 2.0.8 bank streams."""
import hashlib
import json
import re
from struct import pack

import ee_local as ee
import wsd
import wsd_document
import wsd_write


MAX_BYTES = 128 * 1024 * 1024
SUPPLEMENT_NOTE = "附图或提示已按原顺序保留在答案或解析中，请在 EE 核对"
_STYLES = {
    "cell": wsd.read_cellstyle,
    "indent": wsd.read_indentstyle, "tab": wsd.read_tabstyle,
    "dropcap": wsd.read_dropcap, "block": wsd.read_blockstyle,
    "bullet": wsd.read_bultstyle, "parastyle": wsd.read_parastyle,
}


class NoQuestionMarkers(ValueError):
    """The teacher can select body paragraphs manually."""


class _Skip(ValueError):
    """Only this question is affected. Messages never contain source text."""


class _IndexText(ee.Question):
    def picture(self, obj, sheet, key, option=""):
        # Search has no use for decoded bitmaps or approximated vector drawings.
        pass


def _index(lines, sheet, *, preview=False):
    q = _IndexText()
    for p in lines:
        try:
            q.add(p, sheet, "stem")
        except (ValueError, KeyError, IndexError, TypeError, RecursionError, OverflowError):
            q.lines["stem"].append("".join(chr(c) for c in p["chars"] if c >= 32))
    text = " ".join(q.lines["stem"])
    if not preview:
        text = re.sub(r"\$|\\(?=[a-z])", "", text)
    # EE stores UTF-16 code units. Rejoin pairs before handing the string to SQLite.
    text = text.encode("utf-16le", "surrogatepass").decode("utf-16le", "replace")
    return " ".join(text.replace("\0", "").split())[:16000]


def _visible(p):
    return bool(p["objs"]) or any(c > 32 and not chr(c).isspace() for c in p["chars"])


def _records(r, count, read):
    """Keep only the span of each individual record, never its neighbours."""
    records = {}
    data = memoryview(r.d)
    for _ in range(count):
        key = r.u16()
        if key in records:
            raise ValueError("讲义中有重复的样式编号，无法准确对应.")
        start = r.p
        read(r)
        records[key] = data[start:r.p]
    return records


def _write_records(w, records, ids, *, header=True):
    if header:
        w.u16(len(ids))
        if not ids:
            return
        w.u16(max(ids))
    for ident in sorted(ids):
        if ident not in records:
            raise _Skip("缺少引用的字体或段落样式")
        w.u16(ident)
        w.raw(records[ident])


def _walk(node):
    """Text slots, canvas groups, brushes, labels and nested text boxes."""
    if isinstance(node, dict):
        yield node
        for key, value in node.items():
            if key not in ("styles", "chars") and isinstance(value, (dict, list)):
                yield from _walk(value)
    elif isinstance(node, list):
        for child in node:
            if isinstance(child, (dict, list)):
                yield from _walk(child)


def _index_stem(parts):
    """Render only validated stem text. Do not follow links to any resources."""
    q = _IndexText()
    for _, p in parts:
        if p["n"] > 4096:
            return ""
        if any("canvas" in o for o in p["objs"]):
            # Only a stand-alone picture has an unambiguous placeholder.
            if (any("canvas" not in o for o in p["objs"])
                    or any(c >= 9 and not chr(c).isspace() for c in p["chars"])):
                return ""
            q.lines["stem"].append("［题图］")
        else:
            q.add(p, {}, "stem")
    text = "\n".join(q.lines["stem"])
    # Never cut a formula or omit the last choices to fit the local index.
    if q.notes or len(text) > 4096 or re.search(r"\[(?:16|21):|data:image/|https?://", text, re.I):
        return ""
    return text.encode("utf-16le", "surrogatepass").decode("utf-16le")


def review_key(theme, *, header=None):
    return catalogue_hints(theme, header=header)[0]


def catalogue_hints(theme, *, header=None):
    """Decode once for manual review and the local, text-only stem preview."""
    trace = len(wsd.TRACE)
    try:
        parts, sheet = ee.payload(theme, header=header)
        if not parts or any(role != 8 for role, _ in parts):
            return "", ""
        fonts = sheet["fontsheet"]
        slots, ids, used = {}, {}, []

        def font(n, punctuation=False):
            if n is None:
                return None
            key = (n, punctuation)
            if key not in slots:
                record = dict(fonts["fonts"][n])
                for field in ("face", "face2", "face3"):
                    if field in record:
                        record[field] = fonts["faces"][record[field]]
                # On ASCII digits and punctuation EE sometimes swaps the two
                # typeface slots. Keep both faces and every other attribute.
                if punctuation and "face3" in record and "face2" not in record:
                    record["face2"], record["face"] = record["face"], record.pop("face3")
                    record["mask"] = (record["mask"] & ~0xc00) | 0x400
                value = tuple(sorted(record.items()))
                if value not in ids:
                    ids[value] = len(used)
                    used.append(record)
                slots[key] = ids[value]
            return slots[key]

        for _, paragraph in parts:
            for obj in _walk(paragraph):
                if obj.get("name") in ("TableAnchor", "Note", "TmplBox", "BookMark", "AutoText"):
                    return "", ""
                if "canvas" in obj:
                    shapes = obj["canvas"].get("shapes", [])
                    if len(shapes) != 1 or shapes[0].get("shape") != "Holder":
                        return "", ""
                    segment = shapes[0].get("seg", {})
                    if segment.get("segtype") not in (0xa010, 0xa100) or "textbox" in segment:
                        return "", ""
                if "image" in obj:
                    pic = sheet["images"][obj["image"]]
                    if not pic["data"]:
                        return "", ""
                    obj["image"] = (pic["flag"], hashlib.sha256(pic["data"]).hexdigest())
                # Use the parsed tree, not its offsets or duplicate raw bytes.
                obj.pop("raw", None)
                obj.pop("off", None)
                if "ipts" in obj:
                    obj.pop("pts", None)
                for key in ("base", "style", "font"):
                    if key in obj:
                        obj[key] = font(obj[key])
                if "styles" in obj:
                    obj["styles"] = [font(n, 32 <= c <= 126 and not chr(c).isalpha())
                                     for c, n in zip(obj["chars"], obj["styles"], strict=True)]
        value = json.dumps([used, parts], sort_keys=True, separators=(",", ":"), allow_nan=False)
        key = hashlib.sha256(b"ee-picker/review-native-v1\0" + value.encode("ascii")).hexdigest()
        try:
            return key, _index_stem(parts)
        except Exception:
            return key, ""  # A rendering failure must not change the review hint.
    except Exception:
        # Unknown objects must not block normal search, export or exact marks.
        return "", ""
    finally:
        del wsd.TRACE[trace:]


def _table_styles(obj, parastyles):
    """Only the plain inline grid layout verified in EE 2.0.8 bank streams."""
    t = obj["table"]
    cols, rows = t["cols"], t["rows"]
    if (obj["type"] != 0x50 or obj["char"] != 6 or t["dt_role"] != 0xffff
            or t["d28"] or t["w"] != [800, 200, 800, 200, 0]
            or t["dt"][2:] != (0, 0x8000, 800, 400, 800, 400)
            or not cols or not rows or len(t["cells"]) != cols * rows):
        raise _Skip("表格布局或关联标记暂不支持独立回送")
    refs = set()
    for i, cell in enumerate(t["cells"]):
        row, col = divmod(i, cols)
        bounds = (cell["w2c"], cell["w30"], cell["w2e"], cell["w32"])
        if (bounds != (col, row, col + 1, row + 1) or cell["w36"] or cell["pbflag"]
                or cell["w1c"] not in (0, 16) or not cell["lines"]):
            raise _Skip("表格含有合并单元格或未识别的单元格属性")
        for p in cell["lines"]:
            style = parastyles.get(p["pstyle"])
            if (p["pmask"] or p["w42"] or p["s46"] or not style
                    or style["flags"] & 0x3000f or style["mask"] & ~7):
                raise _Skip("表格内含有试题、关联标记或未识别的段落样式")
        refs.add(cell["w34"])  # esCellStyle ID, independent of the paragraph style
    return refs


def _table_bytes(lines):
    return [o["raw"] for p in lines for o in p["objs"] if o["name"] == "TableAnchor"]


def _references(lines, parastyles):
    images, fonts, nested_styles, cells = set(), set(), set(), set()
    for line in lines:
        anchors = {id(o) for o in line["objs"] if o["name"] == "TableAnchor"}
        for node in _walk(line):
            if node is not line and "ques" in node:
                raise _Skip("段内还含有其他试题标记")
            if node.get("name") in ("Note", "BookMark", "TmplBox"):
                raise _Skip("含有暂不支持独立回送的批注或模板")
            if "table" in node:
                if id(node) not in anchors:
                    raise _Skip("含有暂不支持独立回送的嵌套表格或画布表格")
                cells.update(_table_styles(node, parastyles))
            if node.get("role", 0xffff) != 0xffff or "w_tag" in node:
                raise _Skip("包含无法独立回送的文档关联标记")
            if "image" in node:
                images.add(node["image"])  # zero is a valid image ID
            if node.get("segtype") == 0x5006:
                # EE remaps the axis font when the drawing moves between files.
                fonts.add(node["w68"])
            if node is not line and "pstyle" in node:
                nested_styles.add(node["pstyle"] & 0x7fff)
            for key in ("base", "style", "font"):
                if key in node:
                    fonts.add(node[key])
            fonts.update(s for s in node.get("styles", ()) if s is not None)
    return images, fonts, nested_styles, cells


class Converter:
    """One parsed document. item() takes ordered slices of its original paragraphs."""

    def __init__(self, data, doc):
        if doc["version"] != wsd_document.VERSION:
            raise ValueError("只支持 EE 2.0.8 讲义.")
        self.data = data
        self.lines = doc["paragraphs"]
        self.positions = {id(p): i for i, p in enumerate(self.lines)}
        self.sheet = ss = doc["stylesheet"]
        self.questions = {q["id"]: q for q in ss["ques"]}
        self.records = {name: {} for name in _STYLES}
        self.faces = self.fonts = {}
        self.face_count = 0
        self.remaining = MAX_BYTES
        sections = ss["_sections"]
        for (name, start), (_, end) in zip(sections, sections[1:]):
            if name != "font" and name not in _STYLES:
                continue
            r = wsd.R(data, start, doc["version"])
            count = r.u16()
            if count and name == "font":
                nfaces, self.face_count = r.u16(), r.u16()
                self.faces = _records(r, nfaces, lambda f: (f.wstr(), f.wstr()))
                r.u16()
                self.fonts = _records(r, count, wsd.read_font)
            elif count:
                r.u16()
                self.records[name] = _records(r, count, _STYLES[name])
            if r.p != end:
                raise ValueError("讲义的样式表不完整，未导入.")

    def _flags(self, line):
        style = self.sheet["parastyles"].get(line["pstyle"] & 0x7fff)
        if style is None:
            raise _Skip("缺少段落样式，无法判断段落用途")
        return style["flags"]

    def _numbered(self, line):
        """Offer only a literal, separated ordinal on an unmarked body line."""
        if "ques" in line or self._flags(line) & 15:
            return None
        raw = "".join(map(chr, line["chars"]))
        m = re.match(r"^[ \t　]*([1-9１-９][0-9０-９]{0,2})[.．、](?:[ \t　]+|(?=[\u3400-\u9fff]))", raw)
        if not m:
            return None
        cut = m.end()
        rest = dict(line, n=line["n"]-cut, chars=line["chars"][cut:], styles=line["styles"][cut:],
                    objs=[dict(o, at=o["at"]-cut) for o in line["objs"]])
        return (str(int(m[1])), rest) if _visible(rest) else None

    def describe(self):
        """One-based body positions including blank rows, for the manual selector."""
        def show(p):
            return _index([p], self.sheet, preview=True) or ("［图形或公式］" if _visible(p) else "")

        rows = []
        for i, p in enumerate(self.lines, 1):
            row = dict(number=i, plain=show(p), role=self._flags(p) & 15, marked="ques" in p, empty=not _visible(p))
            if candidate := self._numbered(p):
                row.update(printedNumber=candidate[0], withoutNumber=show(candidate[1]))
            rows.append(row)
        return rows

    def _styles(self, tagged, nested_styles, fonts):
        # A body style can be used for both answer and solution in a manually
        # divided document. Give each distinct role its own local style.
        selected = {}
        used = nested_styles | {p["pstyle"] & 0x7fff for p, _ in tagged}
        available = (i for i in range(1, 0x8000) if i not in used)
        variants, ids = {}, []
        for i, (p, role) in enumerate(tagged):
            ident = p["pstyle"] & 0x7fff
            flags = self._flags(p)
            if flags & 15 != role or (i == 0 and role == 8 and "ques" not in p):
                new_flags = (flags & ~0x3007f) | role
                if not i and role == 8:
                    new_flags |= 0x10000
                key = (ident, new_flags)
                if key not in variants:
                    local = next(available, None)
                    if local is None:
                        raise _Skip("段落样式过多")
                    raw = self.records["parastyle"][ident]
                    selected[local] = bytes(raw[:1]) + pack("<I", new_flags) + bytes(raw[5:])
                    variants[key] = local
                ids.append(variants[key])
            else:
                selected[ident] = self.records["parastyle"][ident]
                ids.append(ident)
        needed = {name: set() for name in _STYLES if name not in ("cell", "parastyle")}
        for ident in used:
            style = self.sheet["parastyles"].get(ident)
            if not style:
                raise _Skip("段内对象缺少样式")
            if ident in nested_styles:
                if style["flags"] & 15 in (8, 9, 10):
                    raise _Skip("段内对象还含有题干或答案段落")
                selected[ident] = self.records["parastyle"][ident]
            for name in needed:
                if name in style:
                    needed[name].add(style[name])
        for ident in needed["bullet"]:
            bullet = self.sheet.get("bullets", {}).get(ident, {})
            if "w2" in bullet:
                fonts.add(bullet["w2"])
        for ident in needed["block"]:
            block = self.sheet.get("blocks", {}).get(ident, {})
            if 0x40 in block:
                fonts.add(block[0x40])
        return ids, selected, needed

    def _write_fonts(self, w, fonts):
        info = self.sheet.get("fontsheet", {}).get("fonts", {})
        if not fonts or not fonts.issubset(info):
            raise _Skip("缺少引用的字体")
        faces = {info[i][key] for i in fonts for key in ("face", "face2", "face3") if key in info[i]}
        w.u16(len(fonts))
        w.u16(len(faces))
        w.u16(self.face_count)
        _write_records(w, self.faces, faces, header=False)
        w.u16(max(fonts))
        _write_records(w, self.fonts, fonts, header=False)

    def _stream(self, tagged, offset, budget, first=None):
        if not tagged:
            return b""
        if len(tagged) > 2500:
            raise _Skip("段落数超过单题限制")
        is_theme = offset == 0
        lines = [p for p, _ in tagged]
        images, fonts, nested_styles, cells = _references(lines, self.sheet["parastyles"])
        ids, selected, needed = self._styles(tagged, nested_styles, fonts)
        w = wsd_write.W(wsd_document.VERSION)
        w.u32(w.v)
        # Only bank-level formatting, local question metadata and referenced
        # images. Never include the document string table, master page or tail.
        flags = 0x23e4 | (0x800 if images else 0) | (0x10 if cells else 0) | int(is_theme)
        w.u32(flags)
        w.u32(flags)
        if images:
            w.u16(len(images))
            w.u16(max(images))
            for ident in sorted(images):
                image = self.sheet["images"].get(ident)
                if not image or not image["data"]:
                    raise _Skip("配图缺失或没有嵌入讲义")
                if len(w.b) + len(image["data"]) > budget:
                    raise ValueError("讲义拆分后的题目超过 128 MB，请先在 EE 中分成小文件.")
                w.u16(ident)
                w.u32(image["flag"])
                w.i32(len(image["data"]))
                w.raw(image["data"])
                w.i32(image["ref"])
        if is_theme:
            if "ques" in lines[0]:
                q = self.questions.get(lines[0]["ques"])
                if not q or q["mask"] & ~7:
                    raise _Skip("试题属性缺失或无法识别")
            else:
                # A new EE question with one line of writing space.
                q = dict(mask=6, b20=pack("<4I", 0, 0, 100, 0).hex(), w1a=100, w1c=100)
            w.raw(pack("<HHHB", 1, 1, 1, q["mask"]))
            w.hexraw(q["b20"])
            for bit, key in ((1, "w16"), (2, "w1a"), (4, "w1c")):
                if q["mask"] & bit:
                    w.u16(q[key])
        self._write_fonts(w, fonts)
        if cells:
            styles = self.sheet.get("cells", {})
            if any(i not in styles or styles[i]["mask"] & 0x8000 for i in cells):
                raise _Skip("表格引用的单元格样式缺失或无法识别")
            _write_records(w, self.records["cell"], cells)
        for name, refs in needed.items():
            _write_records(w, self.records[name], refs)
        _write_records(w, selected, selected)
        w.u16(len(tagged))
        source = memoryview(self.data)
        for j, (line, style) in enumerate(zip(lines, ids), offset):
            w.u16(j)
            w.u16(style)
            start = len(w.b)
            wsd_write.write_text(w, line)
            original = line["off"]
            if source[original:original + len(w.b) - start] != memoryview(w.b)[start:]:
                raise _Skip("原段文字或公式未通过逐字节校验")
            # Always verify the original above, including its number. Only an
            # explicit manual choice may replace the first paragraph's prefix.
            if j == offset and first is not None:
                del w.b[start:]
                wsd_write.write_text(w, first)
            w.u8(2 if j == 0 else 0)
            if j == 0:
                w.u16(1)
        if len(w.b) > budget:
            raise ValueError("讲义拆分后的题目超过 128 MB，请先在 EE 中分成小文件.")
        block = bytes(w.b)
        mark = len(wsd.TRACE)
        try:
            decoded, sheet = ee.payload(block)
            if first is not None and any(decoded[0][1][field] != first[field]
                                         for field in ("base", "chars", "styles")):
                raise _Skip("去掉手打题号后回读文字不一致")
            if cells and (sheet.get("cells") != {i: styles[i] for i in cells}
                          or _table_bytes(lines) != _table_bytes(p for _, p in decoded)):
                raise _Skip("题目回读时表格或单元格样式不一致")
            if ([role for role, _ in decoded] != [role for _, role in tagged]
                    or images != set(sheet.get("images", {}))):
                raise _Skip("题目回读时段落或图片不一致")
        except (wsd.WsdError, ee.ImportIssue) as exc:
            raise _Skip("题目回读校验失败") from exc
        finally:
            del wsd.TRACE[mark:]
        return block

    def item(self, number, stem_lines, answer_lines=(), solution_lines=(), *,
             supplements=(), strip_numbers=False):
        stem = [(p, 8) for p in stem_lines]
        reply = [(p, 9) for p in answer_lines] + [(p, 10) for p in solution_lines]
        if not any(_visible(p) for p, _ in stem):
            raise _Skip("没有可用的题干")
        previous = -1
        for i, (p, role) in enumerate(stem + reply):
            pos = self.positions.get(id(p), -1)
            if pos <= previous or (i and any("ques" in self.lines[j] for j in range(previous + 1, pos + 1))):
                raise _Skip("段落重复、顺序不正确或跨越了试题标记")
            previous = pos
            original = self._flags(p) & 15
            if original in (8, 9, 10) and original != role and not (
                    original == 8 and role in (9, 10) and id(p) in supplements):
                raise _Skip("所选段落与讲义原来的题干、答案或解析标记冲突")
        first = key = None
        if strip_numbers and (head := self._numbered(stem_lines[0])):
            first = head[1]
            if answer_lines and (ans := self._numbered(answer_lines[0])) and ans[0] == head[0]:
                key = ans[1]
        theme = self._stream(stem, 0, self.remaining, first)
        answer = (self._stream(reply, len(stem), self.remaining - len(theme), key)
                  if any(_visible(p) for p, _ in reply) else b"")
        indexed = [first or stem_lines[0], *stem_lines[1:]]
        plain = _index(indexed, self.sheet) or "［图形或公式］"
        self.remaining -= len(theme) + len(answer)
        return dict(number=number, plain=plain, theme=theme, answer=answer)

    def _group(self, number, lines, supplements):
        # Pictures between two answer paragraphs belong to the answer.
        # Mark runs ending in an answer before deciding how to split the tail.
        before_answer = set()
        next_role = None
        for line in reversed(lines):
            role = self._flags(line) & 15
            if role == 8:
                if next_role == 9:
                    before_answer.add(id(line))
            elif role in (9, 10) or _visible(line):
                next_role = role
        groups = {8: [], 9: [], 10: []}
        state, closed, hint = 8, False, False
        for i, line in enumerate(lines):
            flags = self._flags(line)
            role = flags & 15
            if not i and role != 8:
                raise _Skip("试题标记不在题干首段")
            if role not in groups:
                if not _visible(line):
                    continue  # Ordinary blank line or EE writing space.
                closed = True
                continue
            if closed or (i and role == 8 and flags & 0x30000):
                raise _Skip("题干或答案的分界不清楚")
            if role == 8 and state > 8:
                # Some teachers put a stand-alone drawing after the answer,
                # or a labelled hint after the solution, in a body-of-question
                # style. Keep the original order on the teacher side. Never
                # append anything after the answer to the searchable/AI stem.
                text = "".join(map(chr, line["chars"])).strip(" \t\u3000")
                drawing = (line["objs"] and len(text) == len(line["objs"])
                           and all(o["name"] in ("Embedder", "CvsAnchor") for o in line["objs"]))
                if state == 10 and text.startswith("【提示】"):
                    hint = True
                elif not drawing and not (hint and re.match(r"^[（(][0-9０-９]{1,2}[)）]", text)):
                    raise _Skip("题干或答案的分界不清楚")
                role = 9 if drawing and state == 9 and id(line) in before_answer else 10
                supplements[id(line)] = role
            if role < state:
                raise _Skip("题干或答案的分界不清楚")
            if id(line) not in supplements:
                hint = False
            groups[role].append(line)
            state = role
        return self.item(number, groups[8], groups[9], groups[10], supplements=supplements)


def extract(data: bytes, *, doc=None) -> dict:
    """Use body markers in document order, never the numeric order of EE IDs."""
    if doc is None:
        doc = wsd_document.parse(data)
    lines = doc["paragraphs"]
    starts = [i for i, p in enumerate(lines) if "ques" in p]
    if not starts:
        raise NoQuestionMarkers("没有找到 EE 试题标记，请手动分题或先在 EE 中设置试题.")
    ids = {lines[i]["ques"] for i in starts}
    sheet_ids = {q["id"] for q in doc["stylesheet"]["ques"]}
    if len(ids) != len(starts) or ids != sheet_ids:
        raise ValueError("讲义中试题标记与正文未能一一对应，请先在 EE 中核对.")
    converter = Converter(data, doc)
    warnings = list(doc.get("warnings", ()))
    items, owners = [], {}
    styles = doc["stylesheet"]["parastyles"]
    outside = sum(_visible(p) and style["flags"] & 15 not in (8, 9, 10)
                  for p in lines if (style := styles.get(p["pstyle"] & 0x7fff)))
    for number, (start, end) in enumerate(zip(starts, starts[1:] + [len(lines)]), 1):
        supplements = {}
        try:
            item = converter._group(number, lines[start:end], supplements)
            items.append(item)
            if supplements:
                item["notice"] = SUPPLEMENT_NOTE
                warnings.append(f"第 {number} 题，{item['notice']}.")
        except _Skip as exc:
            warnings.append(f"第 {number} 题已跳过，{exc}.")
        # Manual review must protect these paragraphs even if the rest of
        # the exercise could not be converted (e.g. an unsupported table).
        for key, role in supplements.items():
            owners[converter.positions[key]+1] = (start+1, role)
    return dict(items=items, warnings=warnings, skipped=len(starts) - len(items),
                ignoredBody=outside, supplementOwners=owners)
