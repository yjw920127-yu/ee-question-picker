"""Conservative preview for dual EMF+ with simple GDI outlines and one RGB555 blit.
Only GDI paints the SVG. The second representation must corroborate the geometry
and raster, so an unsupported or missing layer cannot become a partial preview.
"""
import base64
import zlib
from collections import deque
from struct import error, pack, unpack_from


def _ok(test):
    if not test:
        raise ValueError("unsupported dual EMF")


def _u(b, offset=0):
    return unpack_from("<I", b, offset)[0]


def _records(data):
    _ok(108 <= len(data) <= 1_000_000 and data[40:44] == b" EMF")
    _ok(unpack_from("<II", data) == (1, 108) and _u(data, 48) == len(data))
    count, pos = _u(data, 52), 108
    _ok(3 <= count <= 10000)
    for index in range(1, count):
        kind, size = unpack_from("<II", data, pos)
        _ok(1 < kind <= 122 and 8 <= size <= len(data)-pos and not size % 4)
        _ok((index == count-1) == (kind == 14))
        b = data[pos:pos+size]
        pos += size
        if kind != 70:
            yield kind, 0, b
            continue
        _ok(_u(b, 8) == size-12 and b[12:16] == b"EMF+" and size >= 28)
        j = 16
        while j < size:
            code, flags, length, n = unpack_from("<HHII", b, j)
            _ok(0x4001 <= code <= 0x40ff and 12+n == length <= size-j and not n % 4)
            yield code, flags, b[j+12:j+length]
            j += length
    _ok(pos == len(data))


def _png(obj):
    # Read a bounded, noninterlaced RGBA PNG. Only unfiltered rows are supported.
    _ok(unpack_from("<7I", obj) == (0xdbc01002, 1, 0, 0, 0, 0, 1))
    _ok(obj[28:36] == b"\x89PNG\r\n\x1a\n")
    j, stream, wh = 36, bytearray(), None
    while j < len(obj):
        n, kind = unpack_from(">I4s", obj, j)
        _ok(j+12+n <= len(obj) and zlib.crc32(obj[j+4:j+8+n]) == unpack_from(">I", obj, j+8+n)[0])
        body = obj[j+8:j+8+n]
        if kind == b"IHDR":
            _ok(j == 36 and body[8:] == bytes((8, 6, 0, 0, 0)))
            wh = w, h = unpack_from(">II", body)
            _ok(0 < w <= 4096 and 0 < h <= 4096 and w*h <= 500000)
        elif kind == b"IDAT":
            stream.extend(body)
        elif kind == b"IEND":
            _ok(n == 0 and len(obj)-j-12 <= 3 and not any(obj[j+12:]) and wh)
            decoder = zlib.decompressobj()
            raw = decoder.decompress(stream, (4*w+1)*h+1)
            _ok(decoder.eof and not decoder.unused_data and len(raw) == (4*w+1)*h)
            _ok(not any(raw[::4*w+1]))
            if not raw.strip(b"\0"):
                return w, h, None
            _ok(all(raw[y*(4*w+1)+4:(y+1)*(4*w+1):4] == b"\xff"*w for y in range(h)))
            return w, h, raw
        else:
            _ok(kind in (b"sRGB", b"gAMA", b"pHYs"))
        j += n+12
    raise ValueError("missing IEND")


def _image(b, clip, ref):
    # Whole DIB, SRCCOPY, one plane, BI_RGB. No crop, reflection or partial clip.
    x, y, sx, sy, w, h, bmi, cb, bits, length, usage, rop, dw, dh = unpack_from("<6i6I2i", b, 24)
    _ok((sx, sy, bmi, cb, bits, usage, rop) == (0, 0, 80, 40, 120, 0, 0xcc0020))
    _ok(0 < dw <= 20000 and 0 < dh <= 20000 and abs(x)+abs(y) <= 40000)
    _ok(clip == (x, y, x+dw, y+dh) and unpack_from("<4i", b, 8) == (x, y, x+dw-1, y+dh-1))
    _ok(unpack_from("<IiiHHI", b, bmi) == (40, w, h, 1, 16, 0))
    rw, rh, raw, rect = ref
    _ok((w, h) == (rw, rh) and all(abs(a-c) <= 0.51 for a, c in zip(clip, rect)))
    stride = (w*2+3) & ~3
    _ok(length == stride*h and bits+length == len(b))
    for j in range(h):
        row = unpack_from(f"<{w}H", b, bits+(h-1-j)*stride)
        for i, rgb in enumerate(row):
            p = j*(4*w+1)+1+i*4
            _ok(abs((raw[p] >> 3)-((rgb >> 10) & 31)) <= 1 and
                abs((raw[p+1] >> 3)-((rgb >> 5) & 31)) <= 1 and
                abs((raw[p+2] >> 3)-(rgb & 31)) <= 1)
    # Rebuild only validated pixel data, dropping every foreign metadata chunk.
    def chunk(tag, body):
        return pack(">I", len(body))+tag+body+pack(">I", zlib.crc32(tag+body))
    png = (b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR", pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))+
           chunk(b"IDAT", zlib.compress(raw))+chunk(b"IEND", b""))
    src = base64.b64encode(png).decode("ascii")
    return (f'<image x="{x}" y="{y}" width="{dw}" height="{dh}" preserveAspectRatio="none" '
            f'href="data:image/png;base64,{src}"/>')


def _path(obj, matrix, width, queue):
    version, n, fmt = unpack_from("<III", obj)
    _ok(version == 0xdbc01002 and 2 <= n <= 4096 and fmt == 0 and len(obj) == 12+((9*n+3)&~3))
    a, d, tx, ty = matrix
    _ok(abs(a) == abs(d))
    points = []
    for i, kind in enumerate(obj[12+8*n:12+9*n]):
        if kind == 0:
            _ok(not points)
        else:
            _ok(points and kind in (1, 3, 129, 131))
        x, y = unpack_from("<ff", obj, 12+i*8)
        points.append((x*a+tx, y*d+ty))
        if kind & 128 or i == n-1 or obj[12+8*n+i+1] == 0:
            codes = obj[12+8*n+i+1-len(points):12+8*n+i+1]
            _ok(len(points) >= 2 and all(c == (kind & 127) for c in codes[1:-1]))
            if kind == 129:
                points.append(points[0])
            if kind == 131:
                _ok(points[-1] == points[0])
            queue.append((85 if kind & 3 == 3 else 86 if kind == 129 else 87, points, abs(a)*width))
            points = []


def _outline(kind, b, scale, pen, miter, ref):
    n = _u(b, 24)
    _ok(2 <= n <= 4097 and len(b) == 28+4*n and (kind != 85 or (n-1) % 3 == 0))
    expected, points, width = ref
    _ok(kind == expected and n == len(points) and abs(width-pen*scale) <= 0.1)
    coords = []
    for i, (px, py) in enumerate(points):
        x, y = unpack_from("<hh", b, 28+4*i)
        x, y = x*scale, y*scale
        _ok(abs(px-x) <= 0.57 and abs(py-y) <= 0.57)
        coords.append(f"{x:.9g} {y:.9g}")
    cmd = " C" if kind == 85 else " L"
    path = "M"+coords[0]+cmd+" ".join(coords[1:])+(" Z" if kind == 86 else "")
    return (f'<path d="{path}" fill="none" stroke="black" stroke-width="{pen*scale:.9g}" '
            f'stroke-miterlimit="{miter}"/>')


def _render(data):
    records = _records(data)
    _ok(next(records) == (0x4001, 1, pack("<4I", 0xdbc01002, 0, 600, 600)))
    left, top, right, bottom = unpack_from("<4i", data, 24)
    _ok(left == top == 0 and 0 < right <= 50000 and 0 < bottom <= 50000)
    width, height = right*600/2540, bottom*600/2540
    handles, stack, out = {}, [], []
    # Current GDI scale, translation, clip, selected pen, hollow brush, font,
    # background, miter limit and stretch mode are all saved by SaveDC.
    scale, shifted, clip, pen, hollow, plain, bg, miter, stretch = 1, False, None, None, False, False, 2, 10, 0
    objects, plus_stack, shapes, images = {}, [], deque(), deque()
    matrix = (1, 1, 0, 0)
    pending, fragments, pixels, drawn, paths = None, bytearray(), 0, 0, 0
    for k, f, b in records:
        if pending:
            _ok(k == 0x4008 and f == pending[0])
        if k == 0x4002:
            _ok(f == 0 and not b and not stack and not plus_stack and not images and not shapes)
            _ok(drawn == 1 and paths and next(records) == (14, 0, pack("<5I", 14, 20, 0, 16, 20)))
            _ok(next(records, None) is None)
            tag = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width:.6f} {height:.6f}" '
                   f'width="{width:.2f}" height="{height:.2f}">')
            return "image/svg+xml", (tag+"".join(out)+"</svg>").encode("ascii")
        if k == 0x402a:
            a, s, t, d, x, y = unpack_from("<6f", b)
            _ok(f == 0 and len(b) == 24 and s == t == 0 and 0 < abs(a) <= 100 and 0 < abs(d) <= 100)
            _ok(abs(x)+abs(y) <= 200000)
            matrix = a, d, x, y
        elif k == 0x402b:
            _ok(not f and not b)
            matrix = 1, 1, 0, 0
        elif k == 0x4025:
            _ok(not f and len(b) == 4 and len(plus_stack) < 32)
            plus_stack.append((b, matrix))
        elif k == 0x4026:
            key, matrix = plus_stack.pop()
            _ok(not f and b == key)
        elif k == 0x4008:
            typ, ident = (f >> 8) & 127, f & 255
            if f & 0x8000:
                total = _u(b)
                _ok(typ == 5 and 0 < total <= len(data) and pending in (None, (f,total)))
                pending = f, total
                fragments.extend(b[4:])
                if len(fragments) < total:
                    continue
                _ok(len(fragments) == total)
                b, fragments, pending = bytes(fragments), bytearray(), None
            if typ == 2:
                _ok(len(b) == 44 and unpack_from("<4I", b) == (0xdbc01002, 0, 0x98, 0))
                _ok(unpack_from("<IfIIII", b, 20) == (3, 8, 0, 0xdbc01002, 0, 0xff000000))
                b = unpack_from("<f", b, 16)[0]
                _ok(0 < b <= 1e7)
            elif typ == 5:
                b = _png(b)
                pixels += b[0]*b[1]
                _ok(pixels <= 1500000)
            elif typ == 4:
                _ok(b == pack("<III", 0xdbc01002, 0, 0x10000003))
            elif typ == 8:
                _ok(len(b) == 24 and unpack_from("<6I", b) in
                    ((0xdbc01002, 1, 4, 0, 0, 0), (0xdbc01002, 1, 3, 0, 0, 0)))
            else:
                _ok(typ == 3)
            objects[ident] = typ, b
        elif k == 0x4015:
            _ok(len(b) == 4 and objects[f][0] == 3 and objects[_u(b)][0] == 2 and not shapes)
            _path(objects[f][1], matrix, objects[_u(b)][1], shapes)
        elif k == 0x401b:
            _ok(f & 0xff00 == 0x4000 and len(b) == 40 and objects[f & 255][0] == 5)
            w, h, raw = objects[f & 255][1]
            attr, unit, sx, sy, sw, sh, n, x, y, x2, y2, x3, y3 = unpack_from("<II4fI6h", b)
            _ok(objects[attr][0] == 8 and (unit, sx, sy, sw, sh, n) == (2, -0.5, -0.5, w, h, 3))
            _ok(x == x3 and y == y2 and x2 > x and y3 > y)
            a, d, tx, ty = matrix
            if raw:
                images.append((w, h, raw, (x*a+tx, y*d+ty, x2*a+tx, y3*d+ty)))
        elif k >= 0x4000:
            # These affect only the parallel GDI+ rendering, never the classic DC.
            if k == 0x4030:
                _ok(f == 2 and b == pack("<f", 1))
            elif k == 0x4032:
                _ok(f == 0x100 and len(b) == 16 and all(abs(v) <= 100000 for v in unpack_from("<4f", b)))
            elif k in (0x4033, 0x4034):
                _ok(not b and f <= 0x1ff and objects[f & 255][0] == (3 if k == 0x4033 else 4))
            else:
                _ok(not b and f in {0x4004:(0,), 0x401e:(6,9), 0x401f:(3,), 0x4021:(5,7),
                                    0x4022:(4,), 0x4024:(0,1,4)}.get(k, ()))
        elif k == 33:
            _ok(len(b) == 8 and len(stack) < 32)
            stack.append((scale, shifted, clip, pen, hollow, plain, bg, miter, stretch))
        elif k == 34:
            _ok(len(b) == 12 and _u(b, 8) == 0xffffffff)
            scale, shifted, clip, pen, hollow, plain, bg, miter, stretch = stack.pop()
        elif k == 36:
            a, s, t, d, x, y, mode = unpack_from("<6fI", b, 8)
            _ok(len(b) == 36 and mode == 2 and a == d and s == t == 0 and 0 < a <= 100)
            _ok(abs(x)+abs(y) <= 200000 and not shifted)
            scale *= a
            _ok(0.0001 <= scale <= 100)
            # Translation is harmless only inside a text-only region of blank spaces.
            shifted = bool(x or y)
        elif k in (82, 95):
            handle = _u(b, 8)
            _ok(0 < handle < 65536 and handle not in handles)
            if k == 82:
                _ok(len(b) == 368)
                handles[handle] = "font", b[33:35] == bytes(2) and b[40:104].decode("utf-16le").split("\0")[0] in (
                    "Calibri", "Arial", "Times New Roman")
            else:
                _ok(len(b) == 56 and unpack_from("<5I", b, 12) == (56, 0, 56, 0, 0x12200))
                _ok(0 < _u(b, 32) <= 100000 and not any(b[36:]))
                handles[handle] = "pen", _u(b, 32)
        elif k == 37:
            handle = _u(b, 8)
            _ok(len(b) == 12)
            if handle in (0x80000000, 0x80000005):
                hollow = handle == 0x80000005
            elif handle == 0x80000007:
                pen = None
            elif handle == 0x8000000e:
                plain = False
            else:
                typ, value = handles[handle]
                if typ == "font":
                    plain = value
                else:
                    pen = value
        elif k == 40:
            _ok(len(b) == 12)
            del handles[_u(b, 8)]
        elif k == 84:
            _ok(plain and bg == 1 and len(b) == 84 and unpack_from("<II", b, 44) == (1, 76))
            _ok(_u(b, 52) in (0, 4) and _u(b, 72) == 80 and b[76:78] == b" \x00")
        elif k == 75:
            _ok(stack and len(b) in (16, 64) and unpack_from("<II", b, 8) == (len(b)-16, 5))
            # These DCs may only output spaces. No painted object accepts this marker.
            clip = "text"
        elif k == 28:
            _ok(stack and len(b) == 8)
            clip = "text"
        elif k == 30:
            _ok(clip is None and scale == 1 and not shifted and len(b) == 24)
            clip = unpack_from("<4i", b, 8)
        elif k in (85, 86, 87):
            _ok(pen and hollow and not shifted and clip is None and 0 < pen*scale <= 1000)
            out.append(_outline(k, b, scale, pen, miter, shapes.popleft()))
            paths += 1
        elif k == 81:
            _ok(not drawn and scale == 1 and not shifted and stretch == 4)
            out.append(_image(b, clip, images.popleft()))
            drawn += 1
        elif k == 76:
            _ok(len(b) == 100 and _u(b, 40) == 0x00aa0029)  # DSTCOPY
        elif k == 9:
            _ok(len(b) == 16 and unpack_from("<ii", b, 8) == (round(width), round(height)))
        elif k == 10:
            _ok(len(b) == 16 and not any(b[8:]))
        else:
            _ok(len(b) == 12)
            v = _u(b, 8)
            if k == 18:
                _ok(v == 1)
                bg = v
            elif k == 21:
                _ok(v == 4)
                stretch = v
            elif k == 58:
                _ok(1 <= v <= 100)
                miter = v
            else:
                _ok(k == 24 or (k == 22 and v == 24) or (k == 98 and v == 1))
    return None


def decode_gdi(data: bytes):
    try:
        return _render(data)
    except (ValueError, KeyError, IndexError, StopIteration, error, zlib.error, OverflowError):
        return None
