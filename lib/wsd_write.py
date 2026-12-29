"""Re-encode a paragraph in memory to verify decoding before preview."""
import struct

class W:
    def __init__(self, ver): self.b = bytearray(); self.v = ver
    def u8(self, x): self.b += struct.pack('<B', x)
    def u16(self, x): self.b += struct.pack('<H', x & 0xffff)
    def i16(self, x): self.b += struct.pack('<h', x)
    def u32(self, x): self.b += struct.pack('<I', x & 0xffffffff)
    def i32(self, x): self.b += struct.pack('<i', x)
    def f32(self, x): self.b += struct.pack('<f', x)
    def raw(self, x): self.b += x
    def hexraw(self, h): self.b += bytes.fromhex(h)
    def wchars(self, s): self.b += s.encode('utf-16le')
    def wstr(self, s):
        """zStream::WriteStringLength(len, unicode=1) + UTF-16 chars (zoro 0x1000cab0)"""
        n = len(s.encode('utf-16le')) // 2
        self.u8(0xff); self.u16(0xfffe)
        if n < 0xff: self.u8(n)
        elif n < 0xfffe: self.u8(0xff); self.u16(n)
        else: self.u8(0xff); self.u16(0xffff); self.u32(n)
        self.wchars(s)

def V(w, x): return w.v >= x

# ------------------------------------------------------------------------------- text
def write_text(w, t):
    """esText::WriteText 0x10461120 / core 0x10461370"""
    w.u16(t['base'])
    cs = t['chars']; st = t['styles']; n = len(cs)
    w.i32(n)
    if n == 0: return
    w.raw(struct.pack('<%dH' % n, *cs))
    thr = 9 if V(w, 0x2000634) else 0x20
    cur = None; cnt = 0
    for i, c in enumerate(cs):                    # run table for chars >= 9 (count <= 0x3fff)
        if c < thr: continue
        if st[i] != cur or cnt == 0x3fff:
            if cnt: w.u16(cnt); w.u16(cur)
            cur = st[i]; cnt = 1
        else: cnt += 1
    if cnt: w.u16(cnt); w.u16(cur)
    objs = {o['at']: o for o in t['objs']}
    for i, c in enumerate(cs):                    # control chars: object (4..8) or own style word
        if c < thr:
            if 4 <= c <= 8: write_chrobj(w, objs[i])
            else: w.u16(st[i])

def write_textline(w, t):
    write_text(w, t)
    if V(w, 0x1080621): w.i16(t['s20'])

def write_linebox(w, lb, linefn):
    w.u16(lb['w1c']); w.u32(len(lb['lines']))
    for l in lb['lines']: linefn(w, l)
    w.u16(lb['role'])

def write_equbox(w, eb):
    write_linebox(w, eb, write_textline); w.i16(eb['s3c'])

def write_charex(w, o):
    w.u16(o['type']); w.u16(o['style']); w.u16(o['flags'])

def write_textitem(w, o):
    write_charex(w, o); w.u8(len(o['slots']))
    for sl in o['slots']: write_equbox(w, sl)

TEXTITEM = {'Frac', 'Root', 'Script', 'Brace', 'Arrow', 'HorzBrace', 'Arith', 'Circled', 'Vector', 'Giant'}

def write_chrobj(w, o):
    n = o['name']
    if n in TEXTITEM: write_textitem(w, o)
    elif n == 'Func': write_textitem(w, o); w.f32(o['f58']); w.u8(len(o['fname'])); w.wchars(o['fname'])
    elif n == 'Matrix':
        write_textitem(w, o)
        if o['flags'] & 0x8000: b = bytes.fromhex(o['mbytes']); w.u8(len(b)); w.raw(b)
    elif n == 'Tree':
        write_textitem(w, o)
        if V(w, 0x109092d): w.u32(o['d48'])
    elif n == 'Chem': write_textitem(w, o); b = bytes.fromhex(o['chem']); w.i16(len(b) // 2); w.raw(b)
    elif n == 'PinYin': write_textitem(w, o); w.u16(o['wc'])
    elif n == 'BlankBox': write_textitem(w, o); w.u16(o['w4a'])
    elif n == 'TmplBox': write_textitem(w, o); w.u16(o['box'])
    elif n in ('Super', 'Choice'): write_charex(w, o)
    elif n == 'Acc': write_charex(w, o); w.u16(o['wc']); w.wchars(o['acc'])
    elif n == 'PrivateChar': write_charex(w, o); w.u16(o['wc'])
    elif n in ('WordObj', 'AutoText'): write_charex(w, o); w.f32(o['f']); w.u8(len(o['str'])); w.wchars(o['str'])
    elif n == 'ChoiBox':
        write_charex(w, o); w.u16(o['w70']); w.u8(len(o['s5c'])); w.u8(len(o['s60'])); w.wchars(o['s5c']); w.wchars(o['s60'])
    elif n == 'BookMark': w.u16(o['type']); w.u16(o['bm'])
    else:
        w.raw(o['raw'])      # Embedder / CvsAnchor / TableAnchor / Note: verbatim (canvas & table graphs)

# ------------------------------------------------------------------------------- paragraphs / tables
