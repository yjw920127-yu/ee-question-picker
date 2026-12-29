"""Read question styles, text, tables and canvases in EE 2.0.8.0 streams.
Python implementation based on prior file format interoperability work.
The upstream investigation used the 2025-11-08 build of EduEditer.
"""
import struct

class WsdError(Exception):
    pass

class R:
    def __init__(self, data, pos=0, ver=0):
        self.d = data; self.p = pos; self.v = ver
    # primitives (all little endian) -------------------------------------------------
    def need(self, n):
        if self.p + n > len(self.d):
            raise WsdError('EOF at %#x need %d' % (self.p, n))
    def u8(self):
        self.need(1); v = self.d[self.p]; self.p += 1; return v
    def u16(self):
        self.need(2); v = struct.unpack_from('<H', self.d, self.p)[0]; self.p += 2; return v
    def i16(self):
        self.need(2); v = struct.unpack_from('<h', self.d, self.p)[0]; self.p += 2; return v
    def u32(self):
        self.need(4); v = struct.unpack_from('<I', self.d, self.p)[0]; self.p += 4; return v
    def i32(self):
        self.need(4); v = struct.unpack_from('<i', self.d, self.p)[0]; self.p += 4; return v
    def f32(self):
        self.need(4); v = struct.unpack_from('<f', self.d, self.p)[0]; self.p += 4; return v
    def raw(self, n):
        if n < 0: raise WsdError('neg len %d at %#x' % (n, self.p))
        self.need(n); b = self.d[self.p:self.p + n]; self.p += n; return b
    def wchars(self, n):
        return self.raw(2 * n).decode('utf-16le', 'replace')
    def wstr(self):
        """zwstr / MFC CString: zStream::ReadStringLength (zoro 0x1000cb60) + reader at 0x10060990.
        Format: FF FE FF <len8> | FF FE FF FF <len16> | ...FF FF <len32>; unicode only."""
        st = self.p
        b = self.u8(); uni = False
        if b < 0xff:
            n = b
        else:
            w = self.u16()
            if w == 0xfffe:
                uni = True
                b = self.u8()
                if b < 0xff: n = b
                else:
                    w = self.u16()
                    n = w if w < 0xffff else self.u32()
            else:
                n = w if w < 0xffff else self.u32()
        if not uni:
            raise WsdError('non-unicode CString at %#x' % st)
        return self.wchars(n)

def V(r, x):
    return r.v >= x

# =====================================================================================
# Fonts / style sheet
# =====================================================================================
def read_font(r):
    """esFont::Serialize 0x1031c560"""
    m = r.u16(); f = {'mask': m, 'face': r.u16()}
    if m & 0x2: f['d28'] = r.u32()
    if m & 0x4: f['color'] = r.u32()          # [0x14] text colour (0xff01 = auto)
    if m & 0x8: f['d20'] = r.u32()
    if m & 0x10: f['d1c'] = r.u32()
    if m & 0x20: f['size'] = r.i32()          # [0x00] size in 1/100 pt (default 0x41a = 10.5pt)
    if m & 0x30: f['flags'] = r.u16()         # [0x0c] style bits
    if m & 0x40: f['flags2'] = r.u16()        # [0x0e]
    if m & 0x100: f['s24'] = r.i16()
    if m & 0x200: f['s26'] = r.i16()
    if m & 0x400: f['face2'] = r.u16()        # [0x08]
    if m & 0x800: f['face3'] = r.u16()        # [0x0a]
    if m & 0x1000: f['d18'] = r.u32()
    if m & 0x2000: f['w10'] = r.u16()
    if m & 0x4000: f['legacy'] = r.u16()
    return f

def read_style_list(r, item):
    """esStyleList<T>::Serialize (e.g. 0x1033ce40): WORD count; [WORD maxid; count*(WORD id, T)]"""
    n = r.u16(); out = {}
    if n == 0: return out
    mx = r.u16()
    for _ in range(n):
        i = r.u16(); out[i] = item(r)
    return out

def read_fontsheet_styles(r):
    """esFontSheet::SerializeStyles 0x10317400 (written right after the doc header)"""
    fs = {'slots': []}
    for _ in range(11):
        n = r.u8(); s = r.wchars(n); w = r.u16(); fs['slots'].append((s, w))
    fs['b14'] = r.raw(0x14).hex(); fs['b10'] = r.raw(0x10).hex()
    if V(r, 0x1090528):
        pass
    fs['d88'] = r.u32(); fs['w84'] = r.u16(); fs['d74'] = r.u32(); fs['d78'] = r.u32()
    if V(r, 0x2000735): fs['d7c'] = r.u32()
    fs['d8c'] = r.u32(); fs['w80'] = r.u16(); fs['w82'] = r.u16()
    # esKinsoku::Serialize 0x10335080
    fs['kinsoku'] = r.u8(); kk = []
    for _ in range(4):
        mode = r.u16()
        if mode == 2:
            a, b = r.u16(), r.u16(); kk.append((r.wchars(a), r.wchars(b)))
        else: kk.append(mode)
    fs['kk'] = kk
    return fs

def read_fontsheet(r):
    """esFontSheet::Serialize 0x10317cf0 -> SerializeFontList 0x10317aa0 + esFont list"""
    n = r.u16(); out = {'faces': {}, 'fonts': {}}
    if n == 0: return out
    nused = r.u16(); tsize = r.u16()
    for _ in range(nused):
        idx = r.u16(); a = r.wstr(); b = r.wstr() if V(r, 0x106070b) else ''
        out['faces'][idx] = (a, b)
    mx = r.u16()
    for _ in range(n):
        i = r.u16(); out['fonts'][i] = read_font(r)
    return out

def read_imageobj(r):
    """esImageObj::Serialize 0x1038c860 -> esDtImg 0x1038a4d0 / SerializeData 0x1038a650"""
    if V(r, 0x2000938):
        kind = r.i32(); r.raw(16); r.u32(); r.u32(); r.raw(16)  # md5 (egMd5::Serialize = 16 bytes?)
        raise WsdError('image mode 0x82 not verified')
    flag = r.u32(); n = r.i32(); data = r.raw(n) if n > 0 else b''
    ref = r.i32() if V(r, 0x106070b) else None
    return {'flag': flag, 'len': n, 'data': data, 'ref': ref}

def read_ques(r):
    """esQues::Serialize 0x102fa160 (reader path)"""
    q = {'id': r.u16()}
    m = r.u8(); q['mask'] = m
    q['b20'] = r.raw(0x10).hex()   # 16 bytes at [0x20]
    if m & 1: q['w16'] = r.u16()
    if m & 2: q['w1a'] = r.u16()
    if m & 4: q['w1c'] = r.u16()
    return q

def read_quessheet(r):
    """esQuesSheet::Serialize 0x1033a4d0"""
    n = r.u16(); out = []
    if n == 0: return out
    r.u16()
    for _ in range(n): out.append(read_ques(r))
    return out

def read_colorscheme(r):
    """esColorScheme::Serialize 0x10336450: Int32 + 0x30 bytes (12 COLORREF)"""
    a = r.i32(); cols = struct.unpack('<12I', r.raw(0x30))
    return {'i38': a, 'colors': ['%08x' % c for c in cols]}

def read_cellstyle(r):
    """esCellStyle::Serialize 0x1031eba0"""
    m = r.u16(); cs = {'mask': m, 'edges': {}}
    if m & 0x4000: cs['fill'] = r.u32()
    if m & 1: cs['edges'][0] = (r.u8(), r.u8(), r.u32())
    if m & 0x3ffe:
        m >>= 1
        for i in range(1, 6):
            if i < 3:
                c = m & 3
                if c == 1: cs['edges'][i] = (r.u8(), r.u8(), r.u32())
                m >>= 2
            else:
                c = m & 7
                if c == 1: cs['edges'][i] = (r.u8(), r.u8(), r.u32())
                m >>= 3
    return cs

def read_indentstyle(r):
    """esIndentStyle::Serialize 0x1032b090: BYTE mask + up to 6 SHORT"""
    m = r.u8(); vals = {}
    for bit, off in enumerate((2, 4, 6, 8, 0xa, 0xc)):
        if m & (1 << bit): vals[off] = r.i16()
    return {'mask': m, 'v': vals}

def read_tabstyle(r):
    """esTabStyle::Serialize 0x1032b770: BYTE n + n DWORD"""
    n = r.u8(); return list(struct.unpack('<%dI' % n, r.raw(4 * n))) if n else []

def read_dropcap(r):
    """esDropcapStyle::Serialize 0x1032f110"""
    return (r.u16(), r.u16(), r.u16())

def read_boxstyle(r):
    return r.raw(0x14).hex()

def read_quesstyle(r):
    """esQuesStyle::Serialize 0x10322ee0 (v >= 0x109092d, > 0x2000533)"""
    if not V(r, 0x109092d) or not V(r, 0x2000534): raise WsdError('old ques style')
    q = {'x14': r.raw(16).hex(), 'w': [r.u16() for _ in range(5)], 'd': [r.u32() for _ in range(4)], 'wc': (r.u16(), r.u16())}
    q['strs'] = [r.wstr() for _ in range(4)]           # [0x44],[0x50],[0x5c],[0x68]  numbering prefix/suffix
    if V(r, 0x1090326): q['strs'] += [r.wstr(), r.wstr()]   # [0x74],[0x80]
    return q

def read_paratmpl(r):
    """esParaTmpl::Serialize 0x10333470"""
    t = {'w': (r.u16(), r.u16()), 's': (r.i16(), r.i16())}
    if V(r, 0x2000432): t['s0e'] = r.i16()
    t['compos'] = r.raw(4).hex()
    return t

def read_role_obj(r):
    """esRole::Serialize 0x100e74c0 (reader; type WORD read by esRole::Create caller)"""
    o = {}
    if V(r, 0x106070b): o['w'] = (r.u16(), r.u16())
    else: raise WsdError('old role')
    o['d20'] = r.u32(); k = r.u8(); o['name'] = r.wchars(k)
    n = r.u16(); o['films'] = []
    for _ in range(n):
        t = r.u16()
        if t != 0: pass
        o['films'].append(read_anfilm(r))
    o['matrix'] = read_matrix(r)
    return o

def read_anfilm(r):
    """anFilm::Serialize 0x100df3e0 (animation timeline): anObject(i32,i32) + shows + 8 + 12 bytes"""
    f = {'a': (r.i32(), r.i32()), 'shows': []}
    n = r.u16()
    for _ in range(n):
        t = r.u16(); sh = {'type': t, 'a': (r.i32(), r.i32())}      # anShow 0x100daad0
        if V(r, 0x107010e): sh['x1c'] = r.raw(8).hex()
        if t == 2:                                                 # anAction 0x100dca20
            sh['matrix'] = read_matrix(r); sh['pt'] = r.raw(8).hex(); sh['x2c'] = r.raw(4).hex()
            k = r.u16(); sh['path'] = r.raw(8 * k).hex()
        elif t == 1:                                               # anEffect 0x100db590
            sh['x2c'] = r.raw(4).hex()
        else: raise WsdError('anim show type %d' % t)
        f['shows'].append(sh)
    f['x1c'] = r.raw(8).hex()
    if V(r, 0x107010e): f['x24'] = r.raw(12).hex()
    return f

def read_roleitem(r):
    """esRoleItem::Serialize 0x100e8500: WORD role type + esRole + WORD WORD + WSTR"""
    t = r.u16(); it = {'rtype': t, 'role': read_role_obj(r)}
    it['w10'] = r.u16(); it['w12'] = r.u16(); it['name'] = r.wstr()
    return it

def read_canvaslist_multi(r, ctx, depth=0):
    """esCanvasList::Serialize 0x101e1e10, list form (type 0x2011, e.g. background pages)"""
    n = r.u16(); out = []
    for _ in range(n):
        t = r.u16()
        if t != 0x2020: raise WsdError('canvas list item type %x' % t)
        out.append(read_canvas(r, ctx, depth))
    return out

def read_bkpage(r, ctx):
    """esBkPage::Serialize 0x10193290: esCanvasList(0x2011) + WORD fill"""
    if not V(r, 0x107000d): raise WsdError('old bkpage')
    b = {'canvases': read_canvaslist_multi(r, ctx)}
    if V(r, 0x106070b): b['fill'] = r.u16()
    return b

def read_pagenumber(r):
    return {'x': r.raw(8).hex(), 'fmt': r.wstr()}

def read_pagestyle(r, ctx):
    """esPageStyle::Serialize 0x10198810"""
    p = {'x0c': r.raw(4).hex(), 'i': (r.i32(), r.i32()), 'b': (r.u8(), r.u8()), 'd8': r.u32()}
    m = r.u8(); p['mask'] = m
    if m & 1: p['bk1'] = read_bkpage(r, ctx)
    if m & 2: p['bk2'] = read_bkpage(r, ctx)
    return p

def read_mstpage(r, ctx):
    """esMstPage::Serialize 0x10193db0 + SerializeFmtPages 0x101941f0"""
    t = r.u16(); m = {'type': t}
    m['size'] = (r.i32(), r.i32())                      # [0x18],[0x1c]  paper width/height
    m['margins'] = struct.unpack('<4i', r.raw(16))      # [0x20] RECT
    m['s32'] = (r.i16(), r.i16())
    m['bk'] = read_bkpage(r, ctx)                       # [0x58] esBkPage (canvas list 0x2011 + WORD fill), w=0x10
    n = r.u16(); m['schemes'] = list(struct.unpack('<%dH' % n, r.raw(2 * n)))   # [0x48] WORD array
    m['w30'] = r.u16()
    if not V(r, 0x109092d): m['pagenum'] = read_pagenumber(r)
    if t != 0x2081: m['pagestyle'] = read_pagestyle(r, ctx)
    # SerializeFmtPages
    n = r.u16(); m['fmtpages'] = []
    for _ in range(n):
        fid = r.u16()
        fp = {'id': fid, 'bk': read_bkpage(r, ctx), 'xf4': r.raw(4).hex()}
        if V(r, 0x109092d): fp['pagenum'] = read_pagenumber(r)
        m['fmtpages'].append(fp)
    return m

def read_mstpagesheet(r, ctx):
    """esMstPageSheet::Serialize 0x10339890"""
    n = r.u16(); out = {}
    if n == 0: return out
    r.u16()
    for _ in range(n):
        i = r.u16(); out[i] = read_mstpage(r, ctx)
    return out

def read_blockstyle(r):
    """esBlockStyle::Serialize 0x1032f740 (WORD mask + optional fields)"""
    m = r.u16(); out = {'mask': m}
    for bit, kind in ((1,'I'),(2,'I'),(4,'B'),(8,'I'),(0x10,'B'),(0x20,'H'),(0x40,'H'),(0x80,'H'),(0x100,'I'),
                      (0x200,'H'),(0x400,'H'),(0x800,'B'),(0x1000,'H'),(0x2000,'H')):
        if m & bit: out[bit] = {'I': r.u32, 'B': r.u8, 'H': r.u16}[kind]()
    return out

def read_bultstyle(r):
    """esBultStyle::Serialize 0x103386f0 (reader path for v >= 0x107010e)"""
    m = r.u8(); b = {'mask': m}
    if m & 1: b['w2'] = r.u16()
    if m & 2: b['char'] = r.u16()
    if m & 4: b['ba'] = r.u8()
    if V(r, 0x107010e):
        if m & 8: b['w6'] = r.u16()
        if m & 0x10: b['bb'] = r.u8()
    else: raise WsdError('old bullet style')
    if m & 0x20: b['prefix'] = r.wstr()
    if m & 0x40: b['suffix'] = r.wstr()
    if m & 0x80: b['w'] = r.u16()
    return b

def read_parastyle(r):
    """esParaStyle::Serialize 0x1032dde0 (v >= 0x109082b): BYTE mask, DWORD flags[0x24], WORD refs"""
    if not V(r, 0x109082b): raise WsdError('old para style')
    m = r.u8(); p = {'mask': m, 'flags': r.u32()}
    for bit, nm in ((1, 'w22'), (2, 'indent'), (4, 'tab'), (8, 'bullet'), (0x10, 'block'), (0x20, 'dropcap'), (0x40, 'w20')):
        if m & bit: p[nm] = r.u16()
    return p

def read_fillstyle(r):
    """esFillStyle::Serialize 0x103378e0: BYTE brush type (0 = none) + brush"""
    t = r.u8()
    if not t: return None
    r.p -= 1
    return read_brush(r, None)

def read_etgroup_items(r):
    """etGroup::Serialize 0x1005af70 (reader; kind byte read by parent)"""
    n = r.u16(); items = []
    for _ in range(n):
        k = r.u8()
        if k == 1: items.append(('group', read_etgroup_items(r)))
        elif k == 2: items.append(('shape', read_etshape(r)))
        else: raise WsdError('etGroup kind %d' % k)
    return items

def read_etshape(r):
    """etShape::Serialize 0x10059fe0"""
    m = r.u16(); sh = {'mask': m}
    if m & 0x1000: sh['d18'] = r.u32()
    sh['w1e'] = r.u16()
    if m & 0x2000: sh['brush'] = read_brush(r, None)
    n = r.i16()
    if n > 0: sh['pts'] = r.raw(8 * n).hex(); sh['types'] = r.raw(n).hex()
    return sh

def read_edgestyle(r, ctx):
    """esEdgeStyle::Serialize 0x1005bbc0"""
    e = {}
    k = r.u8()
    if k != 1: raise WsdError('edge style group kind %d' % k)
    e['group'] = read_etgroup_items(r); e['matrix'] = read_matrix(r)
    e['w26'] = r.u16(); e['i28'] = r.i32(); e['w2c'] = r.u16()
    e['i'] = (r.i32(), r.i32(), r.i32(), r.i32(), r.i32())
    e['rect'] = struct.unpack('<4i', r.raw(16)); e['w30'] = r.u16(); e['w32'] = r.u16()
    n = r.u16(); e['arr'] = r.raw(4 * n).hex()
    return e

def read_stylesheet(r, ctx):
    """esStyleSheet::Serialize 0x10325cd0 (v >= 0x107020f)"""
    ss = {}; ctx['ss'] = ss
    f1 = r.u32(); f2 = r.u32()
    if f1 != f2: raise WsdError('stylesheet flag mismatch %x %x' % (f1, f2))
    ss['flags'] = f1
    def has(b): return f1 & b
    ss['_sections'] = []
    def mark(name): ss['_sections'].append((name, r.p))
    if V(r, 0x2000230) and has(0x800):
        mark('image'); ss['images'] = read_style_list(r, read_imageobj)
    if has(0x1): mark('ques'); ss['ques'] = read_quessheet(r)
    if has(0x2):
        mark('string')   # esStringSheet::Serialize 0x1033ae20 / esStrRes 0x1033ab00
        n = r.i32(); ss['strings'] = {}
        if n > 0:
            r.i32()
            for _ in range(n):
                k = r.i32(); i = r.u16(); ss['strings'][i] = r.wchars(k)
    if has(0x4): mark('font'); ss['fontsheet'] = read_fontsheet(r)
    if has(0x8): mark('color'); ss['colors'] = read_style_list(r, read_colorscheme)
    if has(0x4000): mark('box'); ss['boxes'] = read_style_list(r, read_boxstyle)
    if has(0x8000): mark('edge'); ss['edges'] = read_style_list(r, lambda rr: read_edgestyle(rr, ctx))
    if has(0x10): mark('cell'); ss['cells'] = read_style_list(r, read_cellstyle)
    if has(0x20): mark('indent'); ss['indents'] = read_style_list(r, read_indentstyle)
    if has(0x40): mark('tab'); ss['tabs'] = read_style_list(r, read_tabstyle)
    if V(r, 0x109082b):
        if has(0x2000): mark('dropcap'); ss['dropcaps'] = read_style_list(r, read_dropcap)
        if has(0x80): mark('block'); ss['blocks'] = read_style_list(r, read_blockstyle)
    elif has(0x80): raise WsdError('old block sheet')
    if has(0x100): mark('bullet'); ss['bullets'] = read_style_list(r, read_bultstyle)
    if has(0x200): mark('parastyle'); ss['parastyles'] = read_style_list(r, read_parastyle)
    if has(0x400): mark('dimation'); raise WsdError('DimationSheet not implemented')
    if not V(r, 0x2000230) and has(0x800): raise WsdError('old image sheet position')
    if has(0x1000): mark('fill'); ss['fills'] = read_style_list(r, read_fillstyle)
    if has(0x100000): mark('role'); raise WsdError('RoleSheet not implemented')
    if has(0x1000000):
        mark('fmtpage'); ss['fmtpage_max'] = r.u16()          # esFmtPageSheet::Serialize 0x10339c60
    if has(0x2000000):
        mark('mstpage'); ss['mstpages'] = read_mstpagesheet(r, ctx)
    if has(0x20000000):
        mark('paratmpl')                                       # esParaTmplList::Serialize 0x10334320
        if not V(r, 0x200012f): raise WsdError('old paratmpl list')
        n = r.u16(); ss['paratmpls'] = [read_paratmpl(r) for _ in range(n)]
    if has(0x40000000):
        mark('rolelist')                                       # esRoleList::Serialize 0x100e8820
        a, b, n = r.u16(), r.u16(), r.u16(); ss['rolelist'] = {'w1c': a, 'w1e': b, 'items': [read_roleitem(r) for _ in range(n)]}
    if has(0x80000000):
        mark('autohead')                                       # esAutoHeadList::Serialize 0x1033c070
        ah = []
        while True:
            a = r.u16()
            if a == 0: break
            ah.append((a, r.u16()))
        ss['autohead'] = ah
    if has(0x10000000):
        mark('docstyle')                                       # SerializeDocumentStyle 0x103264d0
        ss['quesstyle'] = read_quesstyle(r)
        if V(r, 0x109082c): ss['w9a0'] = (r.i16(), r.i16())
    if has(0x10000):
        mark('x9a4'); ss['x9a4'] = r.raw(0x20).hex()
    mark('end')
    return ss

# =====================================================================================
# Body: page list -> text page -> canvas + top table -> cells -> paragraphs -> text
# =====================================================================================
OBJ_NAMES = {0x10: 'BlankBox', 0x11: 'Frac', 0x12: 'Root', 0x13: 'Brace', 0x14: 'Vector', 0x15: 'Arrow',
             0x16: 'Script', 0x17: 'Matrix', 0x18: 'Func', 0x19: 'Giant', 0x1a: 'HorzBrace', 0x1b: 'Arith',
             0x1c: 'Tree', 0x1d: 'Chem', 0x1e: 'PinYin', 0x1f: 'Circled', 0x21: 'Super', 0x22: 'Acc',
             0x23: 'WordObj', 0x24: 'AutoText', 0x25: 'PrivateChar', 0x26: 'ChoiBox', 0x27: 'Choice',
             0x30: 'TmplBox', 0x40: 'Embedder', 0x50: 'TableAnchor', 0x80: 'TableAnchor', 0x81: 'CvsAnchor',
             0x82: 'BookMark', 0xc0: 'Note'}

def read_role(r):
    """esRole::Read 0x100e6780 (file mode): WORD id, 0xffff = none"""
    return r.u16()

def read_text(r, ctx, depth=0):
    """esText::ReadText 0x10461600 (and WriteText 0x10461120/0x10461370)"""
    t = {'base': r.u16()}
    n = r.i32(); t['n'] = n
    if n < 0 or n > 2000000: raise WsdError('bad text len %d at %#x' % (n, r.p - 4))
    chars = r.raw(2 * n)
    cs = struct.unpack('<%dH' % n, chars) if n else ()
    thr = 9 if V(r, 0x2000634) else 0x20
    styles = [None] * n
    # pass 1: run-length (WORD count, WORD style) for chars >= thr
    left = 0; cur = None
    for i, c in enumerate(cs):
        if c >= thr:
            if left == 0:
                left = r.u16(); cur = r.u16()
                if left == 0: raise WsdError('zero run at %#x' % (r.p - 4))
            styles[i] = cur; left -= 1
    if left: raise WsdError('run overflow')
    # pass 2: control chars
    objs = []
    for i, c in enumerate(cs):
        if c < thr:
            if 4 <= c <= 8:
                ot = r.u16(); st = r.p
                o = read_chrobj(r, ctx, ot, depth)
                o['at'] = i; o['char'] = c; o['off'] = st - 2
                if ctx.get('keep_raw'): o['raw'] = r.d[st - 2:r.p]
                objs.append(o)
            else:
                styles[i] = r.u16()
    t['chars'] = cs; t['styles'] = styles; t['objs'] = objs
    return t

def read_textline(r, ctx, depth):
    """esTextLine::Serialize 0x10470250 = esText + SHORT [0x20]"""
    t = read_text(r, ctx, depth)
    if V(r, 0x1080621): t['s20'] = r.i16()
    return t

def read_linebox(r, ctx, linefn, depth):
    """esLineBox::Serialize 0x104f3520 (file mode)"""
    lb = {'w1c': r.u16()}
    n = r.u32()
    if n > 200000: raise WsdError('bad line count %d at %#x' % (n, r.p - 4))
    lb['lines'] = [linefn(r, ctx, depth) for _ in range(n)]
    lb['role'] = read_role(r)
    return lb

def read_equbox(r, ctx, depth):
    """esEquBox::Serialize 0x104f5d00: LineBox(esEQLine = esTextLine) + SHORT"""
    lb = read_linebox(r, ctx, read_textline, depth + 1)
    lb['s3c'] = r.i16()
    return lb

def read_charex(r):
    """esCharEx::Serialize 0x104ff500: (type already read) WORD style[0x1a], WORD flags[0x18]"""
    return {'style': r.u16(), 'flags': r.u16()}

def read_textitem(r, ctx, depth):
    """esTextItem::Serialize 0x104fbbd0: CharEx + BYTE n + n*EquBox"""
    o = read_charex(r)
    n = r.u8(); o['slots'] = [read_equbox(r, ctx, depth) for _ in range(n)]
    return o

TRACE = []
def read_chrobj(r, ctx, ot, depth):
    name = OBJ_NAMES.get(ot)
    TRACE.append(('obj', name, hex(r.p - 2), depth))
    o = {'type': ot, 'name': name}
    if name in ('Frac', 'Root', 'Script', 'Brace', 'Arrow', 'HorzBrace', 'Arith', 'Circled', 'Vector'):
        o.update(read_textitem(r, ctx, depth))
    elif name == 'Giant':
        o.update(read_textitem(r, ctx, depth))
    elif name == 'Func':                         # 0x100bb7e0
        o.update(read_textitem(r, ctx, depth)); o['f58'] = r.f32(); k = r.u8(); o['fname'] = r.wchars(k)
    elif name == 'Matrix':                       # 0x100bf0d0
        o.update(read_textitem(r, ctx, depth))
        if o['flags'] & 0x8000:
            k = r.u8(); o['mbytes'] = r.raw(k).hex()
    elif name == 'Tree':                         # 0x1009a3a0
        o.update(read_textitem(r, ctx, depth))
        if V(r, 0x109092d): o['d48'] = r.u32()
    elif name == 'Chem':                         # 0x1009ddd0
        o.update(read_textitem(r, ctx, depth)); k = r.i16(); o['chem'] = r.raw(2 * max(k, 0)).hex()
    elif name == 'PinYin':                       # 0x100b8a80
        o.update(read_textitem(r, ctx, depth)); o['wc'] = r.u16()
    elif name == 'BlankBox':                     # 0x100cfb80
        o.update(read_textitem(r, ctx, depth)); o['w4a'] = r.u16()
    elif name == 'TmplBox':                      # 0x100b02f0
        o.update(read_textitem(r, ctx, depth))
        if V(r, 0x200012f): o['box'] = r.u16()
        else: raise WsdError('old TmplBox')
    elif name == 'Super':                        # 0x100c95a0
        o.update(read_charex(r))
    elif name == 'Acc':                          # 0x100cafb0
        o.update(read_charex(r)); o['wc'] = r.u16(); o['acc'] = r.wchars(o['flags'])
    elif name == 'PrivateChar':                  # 0x100cc650
        o.update(read_charex(r)); o['wc'] = r.u16()
    elif name in ('WordObj', 'AutoText'):        # 0x100d34e0 / 0x100d5100
        o.update(read_charex(r)); o['f'] = r.f32(); k = r.u8(); o['str'] = r.wchars(k)
    elif name == 'ChoiBox':                      # 0x100d15c0 (choice-question answer bracket)
        o.update(read_charex(r)); o['w70'] = r.u16(); a = r.u8(); b = r.u8()
        o['s5c'] = r.wchars(a); o['s60'] = r.wchars(b)
    elif name == 'Choice':                       # 0x100ce210
        o.update(read_charex(r))
    elif name == 'Embedder':                     # 0x100c7480
        o.update(read_charex(r))
        ct = r.u16()
        if ct != 0x2020: raise WsdError('embedder canvas type %x' % ct)
        o['canvas'] = read_canvas(r, ctx, depth); o['i3c'] = r.i32()
    elif name == 'CvsAnchor':                    # 0x100c8c50
        o['x'] = r.i32(); o['y'] = r.i32()
        ct = r.u16()
        if ct != 0x2020: raise WsdError('anchor canvas type %x' % ct)
        o['canvas'] = read_canvas(r, ctx, depth)
    elif name == 'BookMark':                     # esTmplBookMark 0x1051a9b0
        o['bm'] = r.u16()
    elif name == 'Note':                         # esTmplNote 0x1051bad0: CharEx + esNoteBox(=ParaBox) 0x10380a30
        o.update(read_charex(r)); o['note'] = read_parabox(r, ctx, depth + 1)
    elif name == 'TableAnchor':                  # 0x10361ed0
        # esTableAnchor -> esDataTable::Serialize 0x10362680 = esTable + i32 i32 u8 u32 + 4*u16 + role
        tb = read_table(r, ctx, False, depth + 1)
        tb['dt'] = (r.i32(), r.i32(), r.u8(), r.u32(), r.u16(), r.u16(), r.u16(), r.u16())
        tb['dt_role'] = read_role(r)
        o['table'] = tb
    else:
        raise WsdError('object type %#x (%s) not implemented at %#x' % (ot, name, r.p))
    return o

def read_canvas(r, ctx, depth):
    """esCanvas::Serialize 0x101f53e0 (type WORD 0x2020 already consumed)"""
    c = {'role': read_role(r)}
    # esRefLine::Serialize 0x1042c820
    c['ref'] = r.raw(12).hex(); a = r.i16(); b = r.i16(); r.raw(4 * max(a, 0)); r.raw(4 * max(b, 0))
    c['flags'] = r.u32(); c['d44'] = r.u32(); ns = r.u32()
    c['nshapes'] = ns
    if ns:
        c['shapes'] = [read_shape(r, ctx, depth, 2) for _ in range(ns)]
    if c['flags'] & 0x1000: c['rect'] = struct.unpack('<4i', r.raw(16))
    elif c['flags'] & 0x2000:
        k = r.u16(); c['poly'] = r.raw(8 * k).hex()
    else: c['rect4'] = (r.i16(), r.i16(), r.i16(), r.i16())
    c['matrix'] = read_matrix(r)
    return c

def read_matrix(r):
    """esMatrixObj::Serialize 0x10101010: BYTE mask + FLOATs"""
    m = r.u8(); return [r.f32() if m & (1 << i) else None for i in range(6)]

# ------------------------------------------------------------------ graphics (canvas content)
SHAPE_NAMES = {0x3109: 'Line', 0x330f: 'Path', 0x320b: 'Cap', 0x3008: 'Group', 0x3700: 'Ole',
               0x3e00: 'Dime', 0x3a08: 'Control', 0x3908: 'Holder', 0x3a03: 'Link'}

def read_brush(r, ctx):
    """esShapePath::LoadBrush 0x101c9080 / esBrush::Create 0x103b56d0: BYTE type + body"""
    t = r.u8(); b = {'type': t, 'b15': r.u8()}        # esBrush::Serialize 0x103b5060
    if t == 2:                                      # esHatchBrush 0x103b83b0
        b['w'] = r.u16(); b['c1'] = r.u32(); b['c2'] = r.u32()
    elif t in (0x13, 0x14, 0x15, 0x16):
        b['matrix'] = read_matrix(r)                # esBrushEx 0x103b5ce0
        if t == 0x14:                               # esHatchBrushEx 0x103b7a60
            b['w44'] = r.u16(); b['d3c'] = r.u32(); b['d40'] = r.u32(); b['b38'] = r.u8()
        elif t == 0x13:                             # esGradientBrush 0x103bb8e0
            fl = r.u32(); n = r.i32(); b['flags'] = fl; b['n'] = n
            if fl & 0x10: r.raw(8); r.raw(4 * n); r.raw(4 * n)
            else: r.raw(4 * n); r.raw(4 * n)
            b['f50'] = r.f32(); b['f54'] = r.f32(); b['w48'] = r.u16(); b['rect'] = struct.unpack('<4i', r.raw(16))
        else:                                       # esImgBrush 0x103bdb60 (texture 0x15 / picture 0x16)
            if not V(r, 0x106080c): raise WsdError('old img brush')
            b['image'] = r.u16(); b['x3c'] = r.raw(8).hex()
            if t == 0x15: b['tex'] = (r.f32(), r.f32(), r.f32())   # esTextureBrush 0x103c01d0
    else:                                           # esSolidBrush 0x103b63e0 (1 and default)
        b['color'] = r.u32()
    return b

def read_seg_base(r, w):
    """esSeg::Serialize 0x10127150 (type WORD already read)"""
    m = None if (w & 1) else read_matrix(r)
    n = r.u16()
    raw = r.raw(8 * n)
    # Keep the signed coordinates without a float round-trip. A negative
    # coordinate can otherwise be canonicalised to a NaN in WebAssembly.
    return {'matrix': m, 'pts': struct.unpack('<%df' % (2*n), raw),
            'ipts': struct.unpack('<%di' % (2*n), raw)}

SEG_BASE_TYPES = {0x6001: 'Point', 0x4701: 'Line', 0x4702: 'Gon', 0x4703: 'Bezier', 0x4704: 'HVLine',
                  0x4708: 'Curve', 0x4285: 'Ellipse', 0x4a8a: 'EllipseEx', 0xc081: 'Frame'}

def read_seg_rect(r, w):
    s = read_seg_base(r, w)                         # esSegRect 0x1012b3d0
    s['b68'] = r.u8()
    if V(r, 0x106070b): s['f6c'] = r.f32()
    return s

def read_seg_holder(r, ctx, w, depth):
    s = read_seg_rect(r, w)                         # esSegHolder 0x10421f70
    if V(r, 0x106070b):
        t = r.u16(); s['h_t'] = t
        if t == 7: s['textbox'] = read_textbox(r, ctx, depth)
    return s

def read_textbox(r, ctx, depth):
    """esTextBox::Serialize 0x10382d80 = ParaBox + BYTE m + WORD + WORD [+ esParaModelBox]"""
    tb = read_parabox(r, ctx, depth + 1)
    m = r.u8(); tb['tb_m'] = m; tb['w2e'] = r.u16(); tb['w30'] = r.u16()
    if m & 0x80:
        tb['model'] = read_linebox(r, ctx, read_paramodel, depth + 1)
    return tb

def read_paramodel(r, ctx, depth):
    """esParaModel::Serialize 0x10537550 = esParaLine + ESCOMPOS(4 bytes)"""
    t = read_text(r, ctx, depth)
    t['pstyle'] = r.u16()
    if t['pstyle'] & 0x8000 and V(r, 0x1070614): t['pbyte'] = r.u8()
    t['s20'] = r.i16()
    if V(r, 0x1080621): t['s44'] = r.i16()
    if V(r, 0x2000432): t['w42'] = r.u16(); t['s46'] = r.i16()
    t['compos'] = r.raw(4).hex()
    return t

def read_seg(r, ctx, t, w, depth):
    """esSeg::Create 0x103fffb0 type map (see REPORT) + each class's Serialize"""
    s = {'segtype': t}
    if t in SEG_BASE_TYPES: s.update(read_seg_base(r, w))
    elif t in (0x4281, 0xd083): s.update(read_seg_rect(r, w))                     # Rect / RectEx
    elif t == 0x6002: s.update(read_seg_rect(r, w)); s['grid'] = (r.u8(), r.u8())  # Grid 0x10014420
    elif t == 0x6006:                                                             # Text 0x104046d0
        s.update(read_seg_rect(r, w)); s['font'] = r.u16(); s['text'] = r.wstr(); s['d80'] = r.u32()
    elif t == 0xb001:                                                             # GroupRect 0x10406330
        s.update(read_seg_rect(r, w))
        if V(r, 0x109092d): s['d'] = (r.u32(), r.u32())
    elif t in (0xa004, 0xa008, 0xafff):                                           # TextBox/PlaceHolder 0x104144a0
        s.update(read_seg_holder(r, ctx, w, depth))
        t2 = r.u16(); s['t2'] = t2
        if t2 == 7: s['textbox2'] = read_textbox(r, ctx, depth)
    elif t == 0xa001:                                                             # Table 0x104136a0
        s.update(read_seg_holder(r, ctx, w, depth)); s['w74'] = r.u16(); s['w76'] = r.u16()
        ft = r.u16(); s['table'] = read_table(r, ctx, True, depth + 1); s['table']['type'] = ft
    elif t in (0xa010, 0xa100):                                                   # Image/Photo 0x10426240
        s.update(read_seg_holder(r, ctx, w, depth))
        if not V(r, 0x106080c): raise WsdError('old image seg')
        s['b74'] = r.u8(); s['image'] = r.u16(); s['x80'] = r.raw(8).hex()
    elif t == 0xa002:                                                             # FormulaBox 0x10415650
        s['b6c'] = r.u8(); s['color'] = r.u32(); s['pt'] = struct.unpack('<2i', r.raw(8))
        if V(r, 0x1000303): s['f'] = (r.f32(), r.f32())
        if not (w & 1): s['matrix'] = read_matrix(r)
        s['formula'] = read_equbox(r, ctx, depth)
    elif t in (0x4286, 0x4087):                                                   # Polygon 0x1012c2f0 / Star
        if not (w & 1): s['matrix'] = read_matrix(r)
        s['b'] = r.u8(); s['pt'] = struct.unpack('<2i', r.raw(8)); s['f'] = r.f32(); s['i'] = r.i32()
        if t == 0x4087: s['star'] = (r.f32(), r.i32())
    elif t == 0x4283: s.update(read_seg_base(r, w)); s['rr'] = r.raw(16).hex()   # RoundRect
    elif t in (0x4705, 0x6004, 0x4488, 0x4489):                                   # RoundLine/SectionLine/Wall/Pipe
        s.update(read_seg_base(r, w)); s['i'] = r.i32()
        if t == 0x4489: s['i2'] = r.i32()
    elif t == 0x4284: s.update(read_seg_base(r, w)); s['circle'] = struct.unpack('<4f', r.raw(16))
    elif t in (0x42c1, 0x4306, 0x4307, 0x4282, 0x5005, 0x6003):                   # ArcBase family 0x101476a0
        s.update(read_seg_base(r, w))
        s['arc'] = (r.i32(), r.f32(), r.f32(), r.f32(), struct.unpack('<2i', r.raw(8)))
        if t == 0x5005: s['glow'] = (r.u8(), r.f32())
        elif t == 0x6003: s['glow'] = (r.i32(), r.f32())
    elif t == 0x6005: s.update(read_seg_base(r, w)); s['w'] = r.u16()            # Surface
    elif t in (0x480f, 0x4c0e): s.update(read_seg_base(r, w)); s['af'] = (r.u16(), r.u8())  # ArcFace/GonFace
    elif t in (0x6007, 0x6009, 0x5001, 0x5002, 0x5003):                           # Ruler family 0x10018270
        s.update(read_seg_base(r, w)); s['ruler'] = (r.u16(), r.u16(), r.u8())
    elif t == 0x600d:                                                             # Lable 0x1040b090
        s.update(read_seg_base(r, w)); s['w6c'] = r.u16(); s['w6e'] = r.u16()
        b70, b71, b72, b73 = r.u8(), r.u8(), r.u8(), r.u8()
        if V(r, 0x1000202): s['lab'] = (r.u8(), r.f32(), r.f32())
        s['chars'] = r.wchars(b70 + b71 + b72)
    elif t == 0x5004: s.update(read_seg_base(r, w)); s['b'] = r.u8()             # ArrowLines
    elif t == 0x5006:                                                             # Axis 0x1041e520
        s.update(read_seg_base(r, w))
        # esAxisObj::Serialize 0x100f1540
        if not V(r, 0x200012f): raise WsdError('old axis obj')
        ax = {'a': r.raw(12).hex(), 'b': r.raw(12).hex()}
        n = r.u8(); ax['ticks'] = [(r.u8(), r.f32(), r.f32()) for _ in range(n)]
        ax['w'] = (r.u16(), r.u16(), r.u16()); ax['d'] = (r.u32(), r.u32())
        ax['w2'] = (r.u16(), r.u16(), r.u16()); ax['b3'] = (r.u8(), r.u8(), r.u8())
        ax['d3'] = (r.u32(), r.u32(), r.u32()); ax['d48'] = r.u32(); ax['b30'] = r.u8()
        if V(r, 0x109082b): ax['f'] = (r.f32(), r.f32())
        s['axis'] = ax
        s['w68'] = r.u16(); s['x154'] = r.raw(0x18).hex()
        m = r.u8() if V(r, 0x1060308) else 0
        s['labels'] = []
        for i in range(3):
            if m & (1 << i): s['labels'].append(read_equbox(r, ctx, depth + 1))
    else:
        raise WsdError('seg type %#x not implemented at %#x' % (t, r.p))
    return s

def read_pen(r):
    """esPenInfo::Serialize 0x103f9490: DWORD colour + Int32 + Int32"""
    return (r.u32(), r.i32(), r.i32())

def read_shape(r, ctx, depth, w=2):
    """shape factory esContainer::CreateObject 0x101d2890; esShapeBase::Serialize 0x101bc180"""
    t = r.u16(); name = SHAPE_NAMES.get(t)
    if name is None: raise WsdError('canvas shape type %#x unknown at %#x' % (t, r.p - 2))
    sh = {'shape': name, 'stype': t, 'off': r.p - 2}
    TRACE.append(('shape', name, hex(r.p - 2)))
    def base():
        sh['d34'] = r.u32(); sh['role'] = read_role(r)
        if t != 0x330f:
            st = r.u16(); sh['seg'] = read_seg(r, ctx, st, w, depth)
    if name == 'Group' and V(r, 0x109092d) or name in ('Line', 'Cap', 'Link', 'Holder', 'Path', 'Ole'):
        base(); sh['pen'] = read_pen(r)
    else:
        base()
    if name in ('Cap', 'Link', 'Path'):
        if sh['d34'] & 0x30: sh['cap'] = (r.u16(), r.u16())       # esShapeCap 0x101c2c60
    if name == 'Holder':                                            # esShapeHolder 0x101c5200
        if V(r, 0x106070b):
            f = r.u32(); sh['f5c'] = f
            if f & 0x20000000: sh['w60'] = r.u16()
            if f & 0x80000000: sh['x64'] = r.raw(0x28).hex()
    elif name == 'Path':                                            # esShapePath 0x101c87b0
        m = r.u8(); sh['pm'] = m; ww = w | 1 if m & 8 else w
        if m & 2:
            st = r.u16(); sh['segs'] = [read_seg(r, ctx, st, ww, depth)]
        elif m & 1:
            sh['seglists'] = [read_seglist(r, ctx, ww, depth)]
        else:
            n = r.u16(); sh['seglists'] = [read_seglist(r, ctx, ww, depth) for _ in range(n)]
        if m & 8: sh['matrix'] = read_matrix(r)
        if m & 0x10: sh['brush'] = read_brush(r, ctx)
        if m & 0x20: sh['liquid'] = (r.u32(), r.u32(), r.u32(), r.u16())   # esLiquid 0x103c1360
        sh['b70'] = r.u8()
    elif name == 'Group':                                           # esShapeGroup 0x103e9ae0
        if not V(r, 0x109092d): raise WsdError('old group')
        if sh['d34'] & 0x7000: raise WsdError('shape repeater not implemented')
        n = r.u16(); sh['children'] = [read_shape(r, ctx, depth, w | 2) for _ in range(n)]
        sh['matrix'] = read_matrix(r)
        if V(r, 0x1070615): sh['w68'] = r.u16()
    elif name == 'Ole':
        raise WsdError('OLE shape not implemented')
    return sh

def read_seglist(r, ctx, w, depth):
    """esSegList::Serialize 0x101d1800 (file mode): DWORD n + n*(WORD type + seg)"""
    n = r.u32()
    if n > 100000: raise WsdError('bad seglist %d' % n)
    out = []
    for _ in range(n):
        st = r.u16(); out.append(read_seg(r, ctx, st, w, depth))
    if not V(r, 0x1070612): read_role(r)
    return out

def read_para(r, ctx, depth=0):
    """esPara::Serialize 0x1052ab70 = esParaLine 0x10536820 + SerializeProperties 0x1052a2a0"""
    st = r.p
    TRACE.append(('para', hex(st), depth))
    t = read_text(r, ctx, depth)
    t['pstyle'] = r.u16()                         # [0x40] paragraph style id
    if t['pstyle'] & 0x8000 and V(r, 0x1070614): t['pbyte'] = r.u8()
    t['s20'] = r.i16()
    if V(r, 0x1080621): t['s44'] = r.i16()
    if V(r, 0x2000432): t['w42'] = r.u16(); t['s46'] = r.i16()
    if V(r, 0x200012f):
        m = r.u8(); t['pmask'] = m
        if m & 1: t['role'] = r.u16()
        if m & 2:
            if V(r, 0x109082b): t['ques'] = r.u16()
        if m & 4: t['w_tag'] = r.u16()
    else:
        raise WsdError('old para props')
    t['off'] = st
    return t

def read_parabox(r, ctx, depth):
    """esParaBox::Serialize 0x1037e890"""
    pb = read_linebox(r, ctx, read_para, depth)
    if V(r, 0x2000331):
        b = r.u8(); pb['pbflag'] = b
        if b & 2: pb['d24'] = r.u32()
    return pb

def read_cell(r, ctx, ex, depth):
    """esCell::Serialize 0x10386360 (+ esCellEx 0x1037e300)"""
    c = read_parabox(r, ctx, depth)
    if V(r, 0x1060509):
        # current format: six WORDs (read order [0x36],[0x2c],[0x30],[0x2e],[0x32],[0x34])
        c['w36'], c['w2c'], c['w30'], c['w2e'], c['w32'], c['w34'] = [r.u16() for _ in range(6)]
    else:
        # pre-1.6.5.9 file mode: BYTE mask + optional WORDs (0x1038649a branch)
        m = r.u8(); c['cmask'] = m
        if m & 1: c['w2e'] = r.u16()
        if m & 2: c['w32'] = r.u16()
        if m & 0x10: c['w36'] = r.u16()
        if m & 0x20: c['w34'] = r.u16()
    if ex:
        c['w40'] = r.u16()
        n = r.u8()
        cist = r.p - 1
        if n:   # esColumnInfo::Serialize 0x1050a6f0
            ci = {'n': n}
            if V(r, 0x1070210): ci['i10'] = r.i32()
            ci['d8'] = r.u32(); ci['b2'] = r.u8(); ci['d4'] = r.u32()
            if V(r, 0x1060509): ci['b1'] = r.u8()
            else: raise WsdError('old colinfo')
            if ci['b1'] & 1:
                ci['w0'] = r.u32()
                if n > 1: ci['g0'] = r.u32()
            else:
                ci['widths'] = struct.unpack('<%dI' % n, r.raw(4 * n))
                if n > 1: ci['gaps'] = struct.unpack('<%dI' % (n - 1), r.raw(4 * (n - 1)))
            c['colinfo'] = ci
        if ctx.get('keep_raw'): c['colinfo_raw'] = r.d[cist:r.p]
    return c

def read_table(r, ctx, main, depth):
    """esTable::Serialize 0x10372bf0 (file mode, v >= 0x1060509)"""
    tb = {}
    nc = r.u32(); tb['cols'] = r.u16(); tb['rows'] = r.u16()
    if nc > 100000: raise WsdError('bad cell count %d' % nc)
    tb['cells'] = [read_cell(r, ctx, main, depth) for _ in range(nc)]
    tb['d28'] = r.u32(); tb['w'] = [r.u16() for _ in range(5)]
    tb['colw'] = struct.unpack('<%di' % tb['cols'], r.raw(4 * tb['cols']))
    tb['rowh'] = struct.unpack('<%di' % tb['rows'], r.raw(4 * tb['rows']))
    return tb
