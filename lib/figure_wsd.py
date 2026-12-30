"""Create a new one-page EE 2.0.8 drawing without opening a user's document.

Coordinates are in 1/400 mm.  The input describes only the geometry rendered
by our two drawing tools. No paths, text from a question, or source styles.
"""
from struct import pack
import math
import re

import wsd_document
from wsd_write import W, write_equbox


SCALE = 40
NO_ROLE = 0xffff
INK = 0xff000000


def _canvas(objects=()):
    bounds = (0, 0, 900*SCALE, 600*SCALE) if objects else (0, 0, 0, 0)
    return (pack('<HH7I', 0x2020, NO_ROLE, 0x10010, 0, 0, 0, 0x1000, 0, len(objects))
            + b''.join(objects) + pack('<4iB', *bounds, 0))


def _page_style(w):
    # One A4 master with no header, footer or floating decorations.
    w.raw(pack('<5H6i2h', 0, 1, 0, 0, 0x2080, 84000, 118800, 10000, 10000, 10000, 10000, 1200, 1200))
    background = pack('<H', 1) + _canvas() + pack('<H', 0)
    w.raw(background)
    w.raw(pack('<HHIiiBBIBHH', 0, 0, 0, 0, 6000, 0, 3, 0xff01, 0, 1, 0))
    w.raw(background)
    w.raw(pack('<IIHH', 0, 39, 50, 50))
    w.wstr('#n')


def _header(w):
    w.raw(b'\0WSTUDIO' + pack('<III', w.v, 0x100, 0))
    for _ in range(8):
        w.wstr('')
    w.raw(pack('<IIB', 0, 0, 25))
    for i in range(11):
        face = '宋体' if i == 1 else 'Times New Roman'
        w.u8(len(face))
        w.wchars(face)
        w.u16(2 if i in (3, 4, 10) else 0)
    w.raw(pack('<18H', 200, 130, 60, 60, 60, 80, 40, 200, 100, 50, 180, 120, 65, 65, 65, 90, 60, 100))
    w.raw(pack('<IH4I2H', 17509, 20, 0, 0, 0, 14, 122, 500) + bytes(9))
    # Font 1 is the body. Styles 2.. are for variable names and tick labels.
    flags = 0x3300121c
    w.raw(pack('<II', flags, flags))
    w.raw(pack('<HHH', 3, 2, 2))
    for i, face, other in [(0, '宋体', 'SimSun'), (1, 'Times New Roman', '')]:
        w.u16(i)
        w.wstr(face)
        w.wstr(other)
    w.raw(pack('<4H', 3, 1, 0, 0))
    for i, size, italic in [(2, 1200, True), (3, 950, False)]:
        w.raw(pack('<HHHIIHH', i, 0x422, 1, 0x40002 if italic else 0x40000, size, 0, 0))
    w.raw(pack('<3Hi12I', 1, 0, 0, 0, INK, 0xffffffff, 0xffeeeeee, 0xff244548,
               0xff16604e, 0xffa14829, 0xff729752, 0xff73548b, 0xff469fb0, 0xfff0a552, 0xff0000ff, 0xff800080))
    w.raw(pack('<4H', 1, 0, 0, 0))  # default cell
    w.raw(pack('<HHHBIH', 1, 1, 1, 1, 0x400, 228))  # body paragraph
    w.raw(pack('<3HB', 1, 0, 0, 0))  # empty fill
    _page_style(w)
    w.raw(pack('<H5HI', 1, 1, 1, 50, 150, 0, 0x10200881))
    w.raw(pack('<10BHI5H4I2H', 20, 20, 67, 113, 5, 10, 10, 10, 30, 0, 0x1c20, 0,
               1, 1, 1, 1, 1, INK, INK, 0xff01, 0xff01, 84, 70))
    for value in (' (', ') ', '', '.', '', ''):
        w.wstr(value)
    w.raw(pack('<hhIH', 0, 0, 0x7f00ffff, 0))


def _document(objects):
    w = W(wsd_document.VERSION)
    _header(w)
    w.raw(pack('<3HI', 0, 1, 0x2001, 28) + pack('<I', 6400) + bytes(16))
    w.raw(_canvas())
    w.raw(bytes(20) + pack('<HIHHHI', 0x380, 1, 1, 1, 0, 1))
    # Body paragraph with one inline drawing, separated from the page canvas.
    w.raw(pack('<Hi4H', 1, 1, 8, 0x40, 1, 0))
    w.raw(_canvas(objects))
    w.raw(pack('<iHhhHhB', 0, 1, 50, 150, 0, 0, 0))
    w.raw(pack('<HB7HB', NO_ROLE, 1, 0, 0, 0, 1, 1, 0, 3000, 0))
    w.raw(pack('<I5Hii', 0, 0, 400, 0, 400, 0, 64000, 0))
    w.raw(pack('<12HIHH', 20, 36, 9, 0, 2100, 2970, 50, 50, 150, 150, 200, 200, 39, 50, 50))
    w.wstr('#n')
    w.i32(0)
    w.u32(len(w.b) + 8)
    w.u32(0xffffffff)
    return bytes(w.b)


def _path(segment, width, style=0):
    return (pack('<HIH3IBHI', 0x330f, 0x40700cf, NO_ROLE, INK, style, width, 0, 1, 1)
            + segment + b'\x64')


def _segment(kind, pts):
    return pack('<HBH' + 'i'*len(pts), kind, 0, len(pts)//2, *pts)


def _name(label, x, y, italic):
    f = 2 if italic else 3
    w = W(wsd_document.VERSION)
    w.raw(pack('<HIHHBIii2fB', 0x3908, 0x4001007, NO_ROLE, 0xa002, 4, 0, x, y, 0, 0, 0))
    line = dict(base=f, chars=list(map(ord, label)), styles=[f]*len(label), objs=[], s20=0)
    write_equbox(w, dict(w1c=8, lines=[line], role=NO_ROLE, s3c=0))
    w.raw(pack('<4I', 0, 0, 80, 0))
    return bytes(w.b)


def _units(n, lower=0, upper=900):
    if type(n) not in (int, float) or not lower <= n <= upper:
        raise ValueError('图元超出画布，请调整参数.')
    return round(n*SCALE)


def _encode(item):
    """Return the shape and its expected geometry in document units."""
    if type(item) is not list or not 3 <= len(item) <= 15:
        raise ValueError('图元不完整.')
    kind, a, b, *rest = item
    x, y = _units(a), _units(b, 0, 600)
    if kind == 'label':
        value, italic = rest
        if (type(italic) is not bool or not isinstance(value, str) or len(value)>18
                or not re.fullmatch(r'[ABCDIPQVOxy]|[BC]\(D\)|−?[0-9]+(?:\.[0-9]+)?(?:e[+−]?[0-9]+)?', value)):
            raise ValueError('仅支持预设点名和刻度.')
        return _name(value, x, y, italic), ('label', x, y, value, 2 if italic else 3)
    if kind == 'point':
        radius, = rest
        radius = _units(radius, 1, 10)
        data = pack('<HIH', 0x3109, 0x4000005, NO_ROLE) + _segment(0x6001, (x, y))
        return data + pack('<3I', INK, 0, radius), ('point', x, y, radius)
    if kind == 'circle':
        r, = rest
        r = _units(r, 1, 300)
        if r > min(x, 900*SCALE-x, y, 600*SCALE-y):
            raise ValueError('圆超出画布.')
        data = _segment(0x4284, []) + pack('<4f', r, x, y, math.pi/2)
        return _path(data, _units(3)), ('circle', x, y, r)
    if kind == 'line':
        end_x, end_y, weight, dashed = rest
        pts = (x, y, _units(end_x), _units(end_y, 0, 600))
        if pts[:2] == pts[2:] or type(dashed) is not bool:
            raise ValueError('线段端点无法区分.')
        pen = (_units(weight, 1, 5), int(dashed))
        return _path(_segment(0x4701, pts), *pen), ('line', pts, *pen)
    if kind == 'curve' and len(rest) in (6, 12):
        pts = (x, y, *(_units(n, 0, 600 if i%2 else 900) for i,n in enumerate(rest)))
        if any(pts[i] >= pts[i+6] for i in range(0, len(pts)-2, 6)):
            raise ValueError('曲线端点无法区分.')
        return _path(_segment(0x4703, pts), _units(3.9)), ('curve', pts)
    raise ValueError('暂不支持这种图元.')


def _read(sh):
    if sh['shape'] == 'Path':
        (s,), = sh['seglists']
        if s['segtype'] == 0x4284:
            r, x, y, _ = s['circle']
            return 'circle', x, y, r
        if s['segtype'] == 0x4703:
            return 'curve', s['ipts']
        if s['segtype'] == 0x4701:
            return 'line', s['ipts'], sh['pen'][2], sh['pen'][1]
    elif sh['shape'] == 'Line' and sh['seg']['segtype'] == 0x6001:
        return 'point', *sh['seg']['ipts'], sh['pen'][2]
    elif sh['shape'] == 'Holder' and sh['seg']['segtype'] == 0xa002:
        label = sh['seg']
        line, = label['formula']['lines']
        font, = set(line['styles'])
        return 'label', *label['pt'], ''.join(map(chr, line['chars'])), font
    raise ValueError('图元类型不符.')


def create(objects):
    if type(objects) is not list or not 1 <= len(objects) <= 128:
        raise ValueError('图元数量异常.')
    shapes, expected = zip(*(_encode(obj) for obj in objects))
    data = _document(shapes)
    doc = wsd_document.parse(data)
    para, = doc['paragraphs']
    obj, = para['objs']
    canvas = obj['canvas']
    if (doc['warnings'] or obj['name'] != 'Embedder' or canvas['rect'] != (0, 0, 900*SCALE, 600*SCALE)
            or tuple(map(_read, canvas['shapes'])) != expected):
        raise ValueError('生成图形的回读核对未通过.')
    return data
