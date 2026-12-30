"""Offline SVG previews for the verified subset of EE's native diagrams.

The caller labels this as an approximation. Unsupported objects abort the
whole canvas so a missing curve, mark or label cannot silently change a graph.
"""
from html import escape
import math


def _check(ok):
    if not ok:
        raise ValueError("unsupported drawing")


def _number(x):
    _check(type(x) in (int, float) and math.isfinite(x) and abs(x) <= 1e8)
    return f"{x:.10g}"


def _numbers(*values):
    return " ".join(map(_number, values))


_IDENTITY = (1, 0, 0, 1, 0, 0)


def _matrix(obj):
    raw = obj.get("matrix")
    if raw is None:
        return _IDENTITY
    _check(len(raw) == 6)
    m = tuple(default if v is None else v for v, default in zip(raw, _IDENTITY))
    _numbers(*m)
    a, b, c, d, _, _ = m
    _check(max(map(abs, m[:4])) <= 100 and abs(a*d - b*c) > 1e-8)
    return m


def _compose(outer, inner):
    a, b, c, d, x, y = outer
    e, f, g, h, u, v = inner
    return (a*e + c*f, b*e + d*f, a*g + c*h, b*g + d*h, a*u + c*v + x, b*u + d*v + y)


def _color(argb):
    if argb in (0, 0xff01):  # Default / automatic ink
        return "#000000"
    _check(0xff000000 <= argb <= 0xffffffff)
    return f"#{argb & 0xffffff:06x}"


def _label(box, sheet, default_color=0):
    """A single run, optionally with EE's compact numeric scripts/primes."""
    line, = box["lines"]
    chars, styles, objs = line["chars"], line["styles"], line["objs"]
    _check(0 < len(chars) <= 48 and len(chars) == len(styles) and len(objs) <= len(chars))
    fonts = sheet.get("fontsheet", {}).get("fonts", {})
    run = {i for i in styles if i is not None}
    _check(len(run) == 1)
    font = fonts.get(next(iter(run)), {})
    # Use the nominal size for this preview. Actual glyph metrics vary by font.
    size = font.get("size", 1050)
    _check(100 <= size <= 20000)
    obj_at = {o["at"]: o for o in objs}
    _check(len(obj_at) == len(objs))
    out = []
    for i, code in enumerate(chars):
        if 4 <= code <= 8:
            o = obj_at.pop(i)
            _check(i and o["name"] == "Super")
            kind, n = divmod(o["flags"], 256)
            if kind in (1, 2):
                table = "⁰¹²³⁴⁵⁶⁷⁸⁹" if kind == 1 else "₀₁₂₃₄₅₆₇₈₉"
                out.extend(table[int(d)] for d in str(n))
            else:
                _check(kind == 3 and 1 <= n <= 3)
                out.append("′" * n)
        else:
            ch = chr(code)
            _check(ch.isprintable() and ch != "\ufffd")
            out.append(ch)
    value = "".join(out)
    _check(not obj_at and value.strip() and len(value) <= 64)
    return value, size, _color(font.get("color", default_color))


def _arc(seg):
    """Validate a three-point arc against its stored centre, radius and angles."""
    x0, y0, xm, ym, x1, y1 = seg["ipts"]
    kind, r, start, end, (cx, cy) = seg["arc"]
    _check(kind == 1 and 0 < r <= 1e7 and max(abs(start), abs(end)) <= 4*math.tau)
    # Angles run clockwise from twelve o'clock in the local coordinate system.
    def point(angle):
        return cx + r*math.sin(angle), cy - r*math.cos(angle)

    # The points and centre are rounded to integral document units.
    _check(math.dist(point(start), (x0, y0)) <= 2.5 and math.dist(point(end), (x1, y1)) <= 2.5)
    _check(abs(math.hypot(xm-cx, ym-cy) - r) <= 2.5)
    mid = math.atan2(xm-cx, cy-ym)
    span = (end - start) % math.tau
    _check(0 < span < math.tau and (mid-start) % math.tau not in (0, span))
    clockwise = (mid-start) % math.tau < span
    length = span if clockwise else math.tau - span
    d = (f"M{_numbers(x0, y0)} A{_numbers(r, r)} 0 {int(length > math.pi)} "
         f"{int(clockwise)} {_numbers(x1, y1)}")
    points = [(x0, y0), (x1, y1)]
    for angle in (0, math.pi/2, math.pi, 3*math.pi/2):
        if ((angle-start if clockwise else start-angle) % math.tau) <= length:
            points.append(point(angle))
    return d, points


class _Drawing:
    def __init__(self, sheet):
        self.sheet = sheet
        self.parts = []
        self.bounds = []

    def add(self, matrix, markup, points, padding=0):
        a, b, c, d, u, v = matrix
        xs, ys = zip(*points)
        for x in (min(xs)-padding, max(xs)+padding):
            for y in (min(ys)-padding, max(ys)+padding):
                self.bounds.append((a*x+c*y+u, b*x+d*y+v))
        self.parts.append(f'<g transform="matrix({_numbers(*matrix)})">{markup}</g>')

    def text(self, matrix, label, x, y, centered=False):
        value, size, color = label
        width = size * sum(0.75 if ord(ch) < 128 else 1 for ch in value)
        if centered:
            x -= width/2
            y -= size/2
        markup = (f'<text x="{_number(x)}" y="{_number(y+0.8*size)}" fill="{color}" '
                  f'font-size="{_number(size)}" font-family="serif" font-style="italic">'
                  f'{escape(value)}</text>')
        self.add(matrix, markup, [(x, y), (x+width, y+size)], size*0.2)

    def axes(self, matrix, seg, pen, width):
        x, y, left, top, right, bottom = seg["ipts"]
        # Only plain Cartesian axes. Different display modes, ticks and grids
        # can carry information that must not be omitted from a preview.
        axis = seg["axis"]
        _check(left < x < right and top < y < bottom and not axis["ticks"])
        # The axis font is a local ID. EE renumbers it on insertion.
        _check(seg["w68"] in self.sheet.get("fontsheet", {}).get("fonts", {}))
        _check(axis["b3"] == (0, 0, 0) and axis["d48"] == 0
               and axis["b30"] == 1 and axis["f"] == (1, 1))
        h, v = (_label(box, self.sheet) for box in seg["labels"])
        _check(h[0] in ("x", "X") and v[0] in ("y", "Y"))
        length = min(width*9, (right-x)/4, (y-top)/4)
        wing = length/3
        d = f'M{_numbers(left, y)} H{_number(right)} M{_numbers(x, top)} V{_number(bottom)}'
        heads = (f'M{_numbers(right, y)} l{_numbers(-length, -wing)} v{_number(2*wing)} Z '
                 f'M{_numbers(x, top)} l{_numbers(-wing, length)} h{_number(2*wing)} Z')
        self.add(matrix, f'<path d="{d}" stroke="{pen}" stroke-width="{_number(width)}" fill="none"/>'
                 f'<path d="{heads}" fill="{pen}"/>', [(left, top), (right, bottom)], width)
        self.text(matrix, h, right-h[1]*0.8, y+wing)
        self.text(matrix, v, x-v[1], top)

    def shape(self, sh, parent):
        name = sh["shape"]
        if name == "Path":
            _check(not any(k in sh for k in ("brush", "liquid")) and sh.get("b70", 100) == 100)
            _check(not sh.get("pm", 0) & ~0x0b)
            if "segs" in sh:
                seg, = sh["segs"]
            else:
                (seg,), = sh["seglists"]
        else:
            seg = sh["seg"]
        matrix = _compose(_compose(parent, _matrix(sh)), _matrix(seg))
        kind = seg["segtype"]
        if name == "Holder" and kind == 0xa002:
            _check(seg.get("b6c") == 4 and seg.get("f") == (0, 0) and not sh.get("f5c"))
            self.text(matrix, _label(seg["formula"], self.sheet, seg.get("color", 0)), *seg["pt"], centered=True)
            return

        color, style, width = sh["pen"]
        _check(0 < width <= 100000)
        pen = _color(color)
        if name == "Cap" and kind == 0x5006:
            _check(style == 0x1100 and sh.get("cap") == (0x400, 0x302))
            self.axes(matrix, seg, pen, width)
            return
        _check(sh.get("cap") in (None, (0x400, 0x400)))
        dashed = style == 1 and kind == 0x4701
        _check(style == 0 or dashed)
        if name == "Line" and kind == 0x6001:
            x, y = seg["ipts"]
            self.add(matrix, f'<circle cx="{_number(x)}" cy="{_number(y)}" '
                     f'r="{_number(width)}" fill="{pen}"/>', [(x, y)], width)
            return
        if name in ("Path", "Line") and kind == 0x4701:
            x0, y0, x1, y1 = seg["ipts"]
            _check((x0, y0) != (x1, y1))
            d = f'M{_numbers(x0, y0)} L{_numbers(x1, y1)}'
            points = [(x0, y0), (x1, y1)]
        elif name == "Path" and kind == 0x4284:
            radius, x, y, angle = seg["circle"]
            _check(not seg["ipts"] and 0 < radius <= 1e7 and math.isfinite(angle))
            self.add(matrix, f'<circle cx="{_number(x)}" cy="{_number(y)}" r="{_number(radius)}" '
                     f'stroke="{pen}" stroke-width="{_number(width)}" fill="none"/>',
                     [(x, y)], radius+width/2)
            return
        elif name == "Path" and kind == 0x4703:
            coords = seg["ipts"]
            _check(8 <= len(coords) <= 3074 and len(coords) % 6 == 2)
            d = f'M{_numbers(*coords[:2])} C{_numbers(*coords[2:])}'
            points = list(zip(coords[::2], coords[1::2]))
        elif name == "Path" and kind == 0x4306:
            d, points = _arc(seg)
        else:
            raise ValueError("unsupported segment")
        dash = f'stroke-dasharray="{_numbers(3*width, 2*width)}" ' if dashed else ''
        self.add(matrix, f'<path d="{d}" stroke="{pen}" stroke-width="{_number(width)}" '
                 f'{dash}fill="none"/>', points, width/2)

    def svg(self):
        xs, ys = zip(*self.bounds)
        w, h = max(xs)-min(xs), max(ys)-min(ys)
        pad = max(w, h) * 0.03
        view = _numbers(min(xs)-pad, min(ys)-pad, w+2*pad, h+2*pad)
        _check(w > 0 and h > 0)
        # A viewBox alone can collapse to zero width in a shrink-to-fit button.
        scale = 960 / max(w+2*pad, h+2*pad)
        width, height = (w+2*pad)*scale, (h+2*pad)*scale
        return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{view}" '
                f'width="{width:.3f}" height="{height:.3f}">{"".join(self.parts)}</svg>')


def render_canvas(canvas, sheet):
    """Return a standalone, inert SVG, or None to use the caller's fallback."""
    try:
        shapes = canvas["shapes"]
        _check(0 < len(shapes) <= 512 and "poly" not in canvas)
        _check(canvas.get("nshapes", len(shapes)) == len(shapes))
        drawing = _Drawing(sheet)
        matrix = _matrix(canvas)
        for shape in shapes:
            drawing.shape(shape, matrix)
        return drawing.svg()
    except (ValueError, KeyError, TypeError, IndexError, OverflowError, AttributeError):
        return None
