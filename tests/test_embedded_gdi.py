"""Independent, synthetic dual EMF. Does not read any question or image fixture."""
import base64
import sys
import unittest
import zlib
from pathlib import Path
from struct import pack, pack_into, unpack_from
from xml.etree import ElementTree as ET

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "lib"))
from embedded_gdi import decode_gdi

def record(kind, b=b""):
    return pack("<II",kind,8+len(b))+b


def plus(kind, f=0, b=b""):
    body = b"EMF+"+pack("<HHII",kind,f,len(b)+12,len(b))+b
    return record(70, pack("<I",len(body))+body)


def chunk(k, b):
    return pack(">I",len(b))+k+b+pack(">I",zlib.crc32(k+b))


def generate(**options):
    v = 0xdbc01002
    rows = b"\0\xff\0\0\xff\0\xff\0\xff"
    png = (b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",pack(">IIBBBBB",2,1,8,6,0,0,0))+
           chunk(b"IDAT",zlib.compress(rows))+chunk(b"IEND",b""))
    if options.get("bad_png"):
        png = png[:-1]+bytes([png[-1]^1])
    obj = pack("<7I",v,1,0,0,0,0,1)+png+bytes(-len(png)%4)
    pen = pack("<4IfIf4I",v,0,0x98,0,2,3,8,0,v,0,0xff000000)
    curve = options.get("curve")
    polygon = options.get("polygon")
    points = [(3,6),(9,11),(10,13),(14,15)] if curve else [(3,6),(9,11),(10,13)]
    types = bytes((0,3,3,3) if curve else (0,1,129 if polygon else 1))
    path = pack("<3I",v,len(points),0)+b"".join(pack("<2f",*p) for p in points)+types+bytes(-len(types)%4)
    if polygon:
        points.append(points[0])
    if options.get("bad_path"):
        points[1] = (20,18)
    line = record(85 if curve else 86 if polygon else 87,pack("<4iI",1,2,18,18,len(points))+
                  b"".join(pack("<hh",*p) for p in points))
    rgb = b"\0\0\0\0" if options.get("bad_pixels") else pack("<HH",0x7c00,0x03e0)
    bitmap = record(81, pack("<10i6I2i",3,2,4,2,3,2,0,0,2,1,80,40,120,4,0,
                             0 if options.get("bad_rop") else 0xcc0020,2,1)+
                    pack("<IiiHHI",40,2,1,1,16,0)+bytes(20)+rgb)
    seq = [plus(0x4001,0 if options.get("single") else 1,pack("<4I",v,0,600,600)),
           plus(0x4030,2,pack("<f",1)),plus(0x4008,0x205,pen),plus(0x4008,0x306,path),
           plus(0x4015,6,pack("<I",5)),record(33),
           record(36,pack("<6fI",1,1 if options.get("shear") else 0,0,1,0,0,2)),
           record(95,pack("<12I",9,56,0,56,0,0x12200,2,0,0,0,0,0)),
           record(37,pack("<I",9)),record(37,pack("<I",0x80000000 if options.get("fill") else 0x80000005)),
           b"" if options.get("no_line") else line,record(34,pack("<i",-1)),
           plus(0x4008,0x8507,pack("<I",len(obj))+obj[:40]),
           plus(0x4008,0x8507,pack("<I",len(obj))+obj[40:]),
           plus(0x4008,0x808,pack("<6I",v,1,3,0,0,0)),
           plus(0x401b,0x4007,pack("<II4fI6h",8,2,-.5,-.5,2,1,3,3,2,5,2,3,3)),
           record(33),record(30,pack("<4i",3,2,5,4 if options.get("bad_clip") else 3)),
           record(21,pack("<I",4)),b"" if options.get("no_bitmap") else bitmap,
           record(34,pack("<i",-1)),options.get("extra", b""),plus(0x4002),record(14,pack("<III",0,16,20))]
    seq = list(filter(bool,seq))
    payload = b"".join(seq)
    h = bytearray(108)
    pack_into("<II",h,0,1,108)
    pack_into("<4i4sIIIH",h,24,0,0,254,254,b" EMF",0x10000,108+len(payload),1+len(seq),10)
    return bytes(h)+payload


class DualPreviewTest(unittest.TestCase):
    def test_vector_and_bitmap(self):
        for params, command in (({}, " L"), ({"curve":1}, " C"), ({"polygon":1}, " Z")):
            mime, svg = decode_gdi(generate(**params))
            self.assertEqual(mime, "image/svg+xml")
            root = ET.fromstring(svg)
            self.assertEqual(len(root), 2)
            self.assertIn(command,root[0].get("d"))
            self.assertEqual(root[1].get("width"), "2")
            png = base64.b64decode(root[1].get("href").split(",")[1],validate=True)
            self.assertEqual(unpack_from(">2I",png,16), (2,1))
            length = unpack_from(">I",png,33)[0]
            self.assertEqual(zlib.decompress(png[41:41+length]), b"\0\xff\0\0\xff\0\xff\0\xff")

    def test_damaged_partial_and_unsupported(self):
        for option in ("single","bad_png","bad_path","bad_pixels","bad_rop","bad_clip",
                       "no_line","no_bitmap","shear","fill"):
            with self.subTest(option=option):
                self.assertIsNone(decode_gdi(generate(**{option:True})))
        for extra in (record(84,bytes(76)), record(33), record(43,bytes(16)),
                      plus(0x401c,0,bytes(32)), plus(0x402a,0,pack("<6f",1,1,0,1,0,0))):
            self.assertIsNone(decode_gdi(generate(extra=extra)))
        data = generate()
        for end in (0, 24, 109, len(data)//2, len(data)-1):
            self.assertIsNone(decode_gdi(data[:end]))


if __name__ == "__main__":
    unittest.main()
