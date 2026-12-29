"""Offline preview of a small, explicit subset of dual-mode EMF+ diagrams.

Use EMF+ primitives and only the GDI sections requested by EmfPlusGetDC.
The other GDI records are a second rendering, including bitmap mask operations.
Unsupported content invalidates the entire preview. Never embed source markup.
"""
import re
from struct import error, unpack_from


def _check(valid):
    if not valid:
        raise ValueError("unsupported embedded image")


def _uint(b, offset=0):
    return unpack_from("<I", b, offset)[0]


def _records(data):
    _check(108 <= len(data) <= 1_000_000 and data[40:44] == b" EMF")
    _check(unpack_from("<II", data) == (1, 108) and _uint(data, 48) == len(data))
    count = _uint(data, 52)
    _check(3 <= count <= 10000)
    pos = 108
    for i in range(1, count):
        kind, size = unpack_from("<II", data, pos)
        _check(size >= 8 and size % 4 == 0 and pos + size <= len(data))
        _check((kind == 14) == (i == count - 1))
        record = data[pos:pos+size]
        pos += size
        if kind == 70:
            _check(_uint(record, 8) == size - 12)
            if record[12:16] == b"EMF+":
                start = 16
                while start < size:
                    code, flags, length, n = unpack_from("<HHII", record, start)
                    _check(0x4001 <= code <= 0x40ff and length == 12 + n
                           and length % 4 == 0 and start + length <= size)
                    yield code, flags, record[start+12:start+length]
                    start += length
                continue
            _check(record[12:16] == b"GDIC" and _uint(record, 16) in (2, 3))
        _check(1 < kind < 123)
        yield kind, 0, record
    _check(pos == len(data))


def _points(b, count, offset):
    _check(2 <= count <= 4096 and len(b) == offset + 8 * count)
    values = unpack_from(f"<{2*count}f", b, offset)
    _check(all(abs(v) <= 100000 for v in values))
    return " ".join(f"{v:.9g}" for v in values)


def _fill(b):
    argb = _uint(b)
    return f'fill="#{argb & 0xffffff:06x}" fill-opacity="{(argb >> 24)/255:.6g}"'


def _pen(b):
    version, kind, flags, unit, width = unpack_from("<IIIIf", b)
    _check(version == 0xdbc01002 and kind == unit == 0 and 0 < width <= 1000)
    _check(flags in (0x80, 0x98, 0x180))
    offset = 20
    extra = ""
    if flags == 0x98:
        join, limit = unpack_from("<If", b, offset)
        _check(join == 3 and 1 <= limit <= 100)
        extra = f' stroke-miterlimit="{limit:g}"'
        offset += 8
    _check(_uint(b, offset) == 0)  # Zero dashed-line offset.
    offset += 4
    if flags == 0x180:
        n, a, c = unpack_from("<Iff", b, offset)
        _check(n == 2 and 0 < a <= 1000 and 0 < c <= 1000)
        extra = f' stroke-dasharray="{width*a:g} {width*c:g}"'
        offset += 12
    brush_version, brush, argb = unpack_from("<III", b, offset)
    _check(len(b) == offset + 12 and brush_version == version and brush == 0 and argb >> 24 == 255)
    return f'fill="none" stroke="#{argb & 0xffffff:06x}" stroke-width="{width:g}"{extra}'


def _label(b, font, clip):
    # This producer uses top-left aligned Unicode labels with explicit advances.
    x, y, n, offset, options = unpack_from("<iiIII", b, 36)
    dx = _uint(b, 72)
    _check(0 < n <= 64 and options == 0 and offset == 76 and dx >= offset + 2*n
           and dx + n*4 == len(b) and abs(x) <= 100000 and abs(y) <= 100000)
    text = b[offset:offset+2*n].decode("utf-16le")
    _check(re.fullmatch(r"[A-Za-z0-9+=.()-]+", text))
    left, top, right, bottom = unpack_from("<4i", b, 8)
    _check(left == x and top == y and clip[0] <= x <= right < clip[2]
           and clip[1] <= y <= bottom < clip[3])
    positions = []
    for advance in unpack_from(f"<{n}i", b, dx):
        _check(0 < advance <= 4096)
        positions.append(str(x))
        x += advance
    size, weight, italic = font
    return (f'<text x="{" ".join(positions)}" y="{y}" dominant-baseline="text-before-edge" '
            f'font-family="Times New Roman, serif" font-size="{size}" font-weight="{weight}" '
            f'font-style="{"italic" if italic else "normal"}">{text}</text>')


def _gdi(records):
    # A GetDC section may contain one or more labels. Reject any other drawing.
    fonts = {}
    default = (None, None, 0, 2)
    font, clip, align, background = default
    saved = None
    for kind, b in records:
        if kind == 33:
            _check(saved is None)
            saved = font, clip, align, background
        elif kind == 34:
            _check(saved is not None and _uint(b, 8) == 0xffffffff)
            font, clip, align, background = saved
            saved = None
        elif kind == 82:
            handle, height, width, angle, orientation, weight, italic, underline, strike = unpack_from(
                "<IiiiiiBBB", b, 8)
            _check(-2048 <= height < 0 and width == angle == orientation == underline == strike == 0)
            _check(weight in (400, 700) and italic in (0, 1)
                   and b[40:104].decode("utf-16le").split("\0")[0] == "Times New Roman")
            fonts[handle] = -height, weight, italic
        elif kind == 37:
            font = fonts[_uint(b, 8)]
        elif kind == 40:
            del fonts[_uint(b, 8)]
        elif kind == 18:
            background = _uint(b, 8)
        elif kind == 22:
            align = _uint(b, 8)
        elif kind == 24:
            _check(_uint(b, 8) == 0)
        elif kind == 30:
            rect = unpack_from("<4i", b, 8)
            if clip:
                _check(clip[0] <= rect[0] and clip[1] <= rect[1] and
                       clip[2] >= rect[2] and clip[3] >= rect[3])
            clip = rect
        elif kind == 75:
            _check(unpack_from("<II", b, 8) == (0, 5))
            clip = None
        elif kind == 84:
            _check(font and clip and align == 0 and background == 1)
            yield _label(b, font, clip)
        elif kind == 76:
            _check(_uint(b, 40) == 0x00aa0029)  # DSTCOPY, no change to destination.
        else:
            _check(kind in (27, 70, 98))  # MoveTo, grouping comment, ICM mode.
    _check(saved is None)


def _render(data):
    records = _records(data)
    _check(next(records) == (0x4001, 1, b"\x02\x10\xc0\xdb" + bytes(4) + b"\x58\x02\0\0"*2))
    _check(next(records) == (0x4030, 2, b"\0\0\x80\x3f"))  # Pixel units, scale 1.
    _check(next(records) == (0x401e, 5, b""))
    left, top, right, bottom = unpack_from("<4i", data, 24)
    _check(left == top == 0 and 0 < right <= 50000 and 0 < bottom <= 50000)
    width, height = right * 600 / 2540, bottom * 600 / 2540
    output = []
    dc, pen, path = None, None, None
    for kind, flags, b in records:
        if kind < 0x4000:
            if dc is not None:
                dc.append((kind, b))
            else:
                # Only allow the dual-mode fallback records for supported primitives.
                _check(kind in (18, 19, 20, 24, 33, 34, 36, 37, 39, 40, 58, 59, 60,
                                62, 70, 76, 85, 86, 87, 91, 94, 95, 98))
            continue
        if dc is not None:
            output.extend(_gdi(dc))
            dc = None
        if kind == 0x4002:
            _check(flags == 0 and not b and output and next(records)[0] == 14 and next(records, None) is None)
            svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width:.6f} {height:.6f}" '
                   f'width="{width:.2f}" height="{height:.2f}">' + "".join(output) + "</svg>")
            return "image/svg+xml", svg.encode("ascii")
        if kind == 0x4004 and not flags and not b:
            dc = []
        elif kind == 0x4008 and flags == 0x200:
            pen = _pen(b)
        elif kind == 0x4008 and flags == 0x301:
            _check(len(b) == 32 and unpack_from("<III", b) == (0xdbc01002, 2, 0)
                   and b[28:30] == b"\0\x01")
            path = _points(b[:28], 2, 12)
        elif kind == 0x4015 and flags == 1 and b == bytes(4) and pen and path:
            output.append(f'<polyline points="{path}" {pen}/>')
        elif kind == 0x400c and flags == 0x8000:
            output.append(f'<polygon points="{_points(b, _uint(b, 4), 8)}" fill-rule="evenodd" {_fill(b)}/>')
        elif kind == 0x400d and not flags and pen:
            output.append(f'<polyline points="{_points(b, _uint(b), 4)}" {pen}/>')
        elif (kind == 0x400e and flags == 0x8000) or (kind == 0x400f and not flags and pen):
            off = 4 if kind == 0x400e else 0
            _check(len(b) == off + 16)
            x, y, w, h = unpack_from("<4f", b, off)
            _check(abs(x) <= 100000 and abs(y) <= 100000 and 0 < w <= 100000 and 0 < h <= 100000)
            output.append(f'<ellipse cx="{x+w/2:.9g}" cy="{y+h/2:.9g}" rx="{w/2:.9g}" ry="{h/2:.9g}" '
                          f'{_fill(b) if off else pen}/>')
        else:
            raise ValueError("unsupported EMF+ record")
    return None


def decode_image(data: bytes):
    """Return an independent preview or None, so callers can request EE verification."""
    try:
        return _render(data)
    except (ValueError, KeyError, StopIteration, error):
        return None
