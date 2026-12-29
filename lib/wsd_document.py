"""Read EE 2.0.8 text documents. Only main-table paragraphs belong to the body."""
import struct

import wsd


VERSION = 0x02000837


def _stylesheet(r, ctx):
    # Eight document properties, document flags and default font settings.
    for _ in range(8):
        r.wstr()
    if r.u32() & 0x20:
        raise ValueError("暂不支持带作业数据的 EE 讲义.")
    r.raw(5)
    wsd.read_fontsheet_styles(r)
    sheet = wsd.read_stylesheet(r, ctx)
    sheet.setdefault("images", {})
    sheet.setdefault("parastyles", {})
    sheet.setdefault("ques", [])
    # The low-level style reader indexes by ID. A duplicate would silently
    # replace an earlier record and could associate a picture with another item.
    offsets = dict(sheet["_sections"])
    for section, items in (("image", sheet["images"]), ("parastyle", sheet["parastyles"])):
        if section in offsets and struct.unpack_from("<H", r.d, offsets[section])[0] != len(items):
            raise ValueError("讲义中的图片或段落样式编号重复，无法准确对应.")
    if len({q["id"] for q in sheet["ques"]}) != len(sheet["ques"]):
        raise ValueError("讲义中的题目标识重复，无法准确对应.")
    return sheet


def _page(r, ctx, paragraphs):
    if r.u16() != 0x2001:
        raise ValueError("这份讲义含有暂不支持的页面类型.")
    flags = r.u32()
    if flags & 4:
        r.raw(8)
    r.raw(8)
    r.wchars(r.u8())  # page name
    # Header/footer tables have the same encoding as the body. Consume them
    # in place without treating running titles or page numbers as questions.
    frames = r.u8()
    if frames & ~3:
        raise ValueError("暂不支持这份讲义的页眉页脚格式.")
    for bit in (1, 2):
        if frames & bit:
            mask = r.u8()
            if mask & ~7:
                raise ValueError("暂不支持这份讲义的页眉页脚格式.")
            for variant in (1, 2, 4):
                if mask & variant:
                    r.u16()
                    wsd.read_table(r, ctx, True, 0)
    r.u16()
    if r.u16() != 0x2020:
        raise ValueError("暂不支持这份讲义的页面画布格式.")
    floating = wsd.read_canvas(r, ctx, 0)["nshapes"]
    r.raw(22)  # top-table layout and main-table type
    table = wsd.read_table(r, ctx, True, 0)
    for cell in table["cells"]:
        for p in cell["lines"]:
            if p["pmask"] & ~7:
                raise ValueError("讲义中有未识别的段落标记.")
            paragraphs.append(p)
    return floating


def _parse(data):
    if not isinstance(data, bytes) or data[:8] != b"\0WSTUDIO":
        raise ValueError("没有识别到 EE 讲义，请选择 .wsd 文件.")
    r = wsd.R(data, 8)
    r.v = r.u32()
    if r.v != VERSION:
        raise ValueError("暂不支持这版 EE 讲义. 当前支持 EE 2.0.8（文件格式 0x02000837）.")
    r.u32()  # document mode
    if r.u32():
        raise ValueError("无法读取加密的 EE 讲义，请先在 EE 中另存为无密码副本.")
    if not data.endswith(struct.pack("<II", len(data), 0xFFFFFFFF)):
        raise ValueError("EE 讲义的文件长度或结束标记不正确，请检查文件是否完整.")

    ctx = {"keep_raw": True}
    sheet = _stylesheet(r, ctx)
    r.raw(8)  # document properties and page-list options
    paragraphs = []
    floating = 0
    for _ in range(r.u16()):
        floating += _page(r, ctx, paragraphs)

    # Print settings, page numbering and the blank list must end at the
    # trailer. Never scan forward for a plausible page after a decoding error.
    r.raw(32)
    r.wstr()
    blanks = r.i32()
    if not 0 <= blanks <= (len(data) - r.p - 8) // 12:
        raise ValueError("EE 讲义的填空记录不完整.")
    for _ in range(blanks):
        r.wstr()
        r.raw(8)
    if r.p != len(data) - 8:
        raise ValueError("EE 讲义末尾有未识别的内容.")
    warnings = []
    if floating:
        warnings.append("讲义中有页面浮动图形，无法确定所属题目，未带入题库. 请对照原讲义核对配图.")
    return {"version": r.v, "stylesheet": sheet, "paragraphs": paragraphs, "warnings": warnings}


def parse(data: bytes) -> dict:
    """Return stylesheet offsets and ordered body paragraphs with raw inline objects."""
    trace_start = len(wsd.TRACE)
    try:
        return _parse(data)
    except (wsd.WsdError, struct.error, RecursionError) as exc:
        raise ValueError("EE 讲义不完整或含有暂不支持的对象，无法可靠读取.") from exc
    finally:
        del wsd.TRACE[trace_start:]
