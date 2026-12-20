import unittest
from zipfile import BadZipFile
import ontap as m


class Math(unittest.TestCase):
    def setUp(self):
        self.doc = m.read(m.ROOT/'example.json')
        self.q = self.doc['questions'][-1]

    def test_export(self):
        self.q['integral'].update(a=10,b=12)
        result, assets = m.prepare(self.doc, m.ROOT)
        g = result['questions'][-1]['geogebra']
        tree = m.xml(assets[g['file']])
        self.assertEqual(tree.find(".//command[@name='Integral']/input").get('a1'),'10')

    def test_duplicate(self):
        with self.assertRaises(ValueError):
            m.merge([self.doc,self.doc])

    def test_duplicate_statement(self):
        q = m.read(m.ROOT/'example.json')['questions'][1]
        q['number'] = 2
        q['statements'][0]['levelId'] = 'VD'
        self.doc['counts'][1] = 2
        self.doc['questions'].append(q)
        with self.assertRaisesRegex(ValueError, 'Trùng nội dung'):
            m.prepare(self.doc,m.ROOT)

    def test_resume(self):
        self.doc['questions'].pop()
        with self.assertRaises(ValueError):
            m.prepare(self.doc,m.ROOT)
        more = dict(self.doc,questions=[self.q])
        self.assertFalse(m.merge([self.doc,more])[1])

    def test_missing(self):
        self.doc['mode'] = 'nhanh'
        del self.q['integral']
        self.q['topicId'] = 'UDTH'
        with self.assertRaises(ValueError):
            m.prepare(self.doc,m.ROOT)

    def test_invalid(self):
        with self.assertRaises(BadZipFile):
            m.xml(b'fake')

    def test_answer(self):
        self.doc['questions'][1]['answer'][0] = False
        with self.assertRaises(ValueError):
            m.prepare(self.doc,m.ROOT)
