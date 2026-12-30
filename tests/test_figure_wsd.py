"""The new file contains native drawing objects, no question, picture or template."""
import base64
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / 'lib')]
import bridge
import ee_local
import figure_wsd as writer
import handout_stage
import native_drawing
import wsd_document


sample = [['line', 150, 470, 750, 470, 3.7, False], ['point', 450, 70, 5],
          ['line', 450, 70, 450, 470, 2.5, True], ['circle', 450, 320, 150],
          ['label', 450, 40, 'A', True], ['label', 170, 500, 'B(D)', True]]


class TestFigures(unittest.TestCase):
    def test_inline_objects_have_exact_geometry(self):
        response = json.loads(bridge.dispatch(json.dumps({'kind':'figure', 'objects':sample})))
        self.assertTrue(response['ok'])
        self.assertEqual(response['value']['count'], 6)
        data = base64.b64decode(response['value']['file'])
        self.assertEqual(data, writer.create(sample))
        doc = wsd_document.parse(data)
        self.assertFalse(doc['warnings'])
        self.assertFalse(doc['stylesheet']['images'] or doc['stylesheet']['ques'])
        para, = doc['paragraphs']
        obj, = para['objs']
        self.assertEqual(obj['name'], 'Embedder')
        canvas = obj['canvas']
        self.assertEqual(canvas['nshapes'], 6)
        self.assertEqual(canvas['rect'], (0, 0, 36000, 24000))
        edge, point, height, circle, label, _ = canvas['shapes']
        self.assertEqual(edge['seglists'][0][0]['ipts'], (6000, 18800, 30000, 18800))
        self.assertEqual(point['seg']['ipts'], (18000, 2800))
        self.assertEqual(point['pen'][2], 200)
        self.assertEqual(height['pen'][1], 1)
        self.assertEqual(circle['seglists'][0][0]['circle'][:3], (6000, 18000, 12800))
        self.assertEqual(label['seg']['formula']['lines'][0]['chars'], (65,))
        self.assertEqual(label['seg']['pt'], (18000, 1600))
        root = ElementTree.fromstring(native_drawing.render_canvas(canvas, doc['stylesheet']))
        self.assertEqual(len(root.findall('.//{*}circle')), 2)
        self.assertTrue(any('stroke-dasharray' in p.attrib for p in root.findall('.//{*}path')))

    def test_cubic_and_drawing_survive_manual_selection(self):
        curve = ['curve', 120, 100, 240, 300, 360, 400, 480, 400, 600, 400, 720, 300, 840, 100]
        data = writer.create([curve, ['label', 450, 440, '−2.5', False]])
        doc = handout_stage.Handout(data)
        self.assertEqual(doc.overview()['count'], 0)
        item, = doc.select({'mode':'manual', 'groups':[{'stem':[1,1]}]})
        preview = ee_local.read_one((item['plain'], item['theme'], item['answer']))
        pic, = preview['images']
        svg = base64.b64decode(pic['data'].split(',')[1]).decode()
        self.assertIn('M4800 4000 C9600 12000 14400 16000 19200 16000', svg)
        self.assertIn('−2.5', svg)
        self.assertEqual(pic['field'], 'stem')

    def test_zero_length_and_unsupported_values_do_not_produce_a_file(self):
        for items in ([], sample*22, [['label', 12, 10, '任意题干', True]], [['point', 2, 5, -1]],
                      [['circle', 3, 3, 9]], [['curve', 12, 12, 3]], [['line', 0, 1, 0, 1, 3, False]],
                      [['line', 0, 1, 1, 1, 3, 1]], [['line', 0, 1, 1, 1, float('nan'), True]]):
            result = json.loads(bridge.dispatch(json.dumps({'kind':'figure','objects':items})))
            self.assertFalse(result['ok'])
            self.assertNotIn('value', result)

    def test_readback_catches_swapped_coordinates(self):
        changed = writer.create([['point', 250, 300, 4]])
        with patch.object(writer, '_document', return_value=changed), self.assertRaisesRegex(ValueError,'回读'):
            writer.create([['point', 300, 250, 4]])


if __name__ == '__main__':
    unittest.main()
