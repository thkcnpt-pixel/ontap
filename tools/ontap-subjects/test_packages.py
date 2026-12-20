"""Run the actual CLI extracted from each ZIP, outside the repository."""
import copy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile

from build import DIST, SLUGS, dump, read


class Packages(unittest.TestCase):
    def command(self, *args, ok=True):
        result = subprocess.run([sys.executable, '-B', 'ontap.py', *args],
                                cwd=self.skill, capture_output=True, encoding='utf8')
        self.assertEqual(result.returncode, 0 if ok else 1, result.stderr)
        self.assertNotIn('Traceback', result.stderr)

    def unpack(self, tmp, sid):
        name = 'giai-' + SLUGS[sid]
        self.skill = Path(tmp) / name
        with ZipFile(DIST / (name + '.zip')) as z:
            self.assertIsNone(z.testzip())
            self.assertEqual(len(z.namelist()), 10)
            self.assertIn(sid, z.read('Gem.txt').decode())
            self.assertIn('example.json', z.read('TaiLieuGem.txt').decode())
            z.extractall(tmp)
        return json.loads((self.skill / 'example.json').read_text(encoding='utf8'))

    def save(self, name, doc):
        (self.skill / name).write_text(dump(doc), encoding='utf8')

    def test_six(self):
        subjects = json.loads(read('../../data/taxonomy.json'))['subjects']
        for sid in SLUGS:
            with self.subTest(sid=sid), tempfile.TemporaryDirectory() as tmp:
                ex = self.unpack(tmp, sid)
                self.assertEqual(ex['subject'], sid)
                topics = json.loads((self.skill / 'topics.json').read_text(encoding='utf8'))
                self.assertEqual(topics, next(s['topics'] for s in subjects if s['id'] == sid))
                self.command('export', 'example.json', 'out')
                actual = (self.skill / 'out/questions.json').read_bytes()
                expected = (Path(tmp) / 'demo/questions.json').read_bytes()
                self.assertEqual(json.loads(actual), json.loads(expected))
                self.save('bad.json', dict(ex, subject='toan'))
                self.command('save', 'draft.json', 'bad.json', ok=False)
                self.assertFalse((self.skill / 'draft.json').exists())

    def test_merge(self):
        with tempfile.TemporaryDirectory() as tmp:
            ex = self.unpack(tmp, 'vatly')
            ex.update(counts=[1,1,1],mode='nhanh')
            q = ex['questions'][0]
            common = dict(number=1, explanation='Kiểm thử', topicId=q['topicId'],levelId='NB')
            tf = dict(common, part=2, type='truefalse', question='Q2', statements=[
                dict(id=i, text=i, answer=i=='b', levelId='NB') for i in 'abcd'])
            short = dict(common, part=3, type='short', question='Q3', answer=['2'])
            self.save('one.json', ex)
            self.save('two.json', dict(ex, questions=[short,tf]))
            self.command('save','draft.json','one.json')
            before = (self.skill/'draft.json').read_bytes()
            self.command('export','draft.json','out',ok=False)
            self.command('save','draft.json','one.json',ok=False)
            self.assertEqual(before,(self.skill/'draft.json').read_bytes())
            self.command('save','draft.json','two.json')
            self.command('export','draft.json','out')
            result = json.loads((self.skill/'out/questions.json').read_text(encoding='utf8'))
            self.assertEqual(result['questions'][1]['answer'],[False,True,False,False])

    def test_reject(self):
        with tempfile.TemporaryDirectory() as tmp:
            ex = self.unpack(tmp, 'tinhoc')
            for change in [dict(answer=True),dict(question='<img src=x>'),
                           dict(topicId='HSDH'),dict(options=[]),dict(number=2),
                           dict(explanation=' '),dict(subject='hoahoc')]:
                with self.subTest(change=change):
                    doc = copy.deepcopy(ex)
                    doc['questions'][0].update(change)
                    self.save('bad.json',doc)
                    self.command('check','bad.json',ok=False)
