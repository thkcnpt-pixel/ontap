"""Offline ONTAP editor and exporter."""
import argparse
import json
from pathlib import Path
import re
import sys
import tempfile
import unicodedata

ROOT = Path(__file__).resolve().parent
LEVELS = ('NB', 'TH', 'VD', 'VDC')
TYPES = {1: 'mcq', 2: 'truefalse', 3: 'short'}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def unique(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs), 'Trùng khóa JSON')
    return obj


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'), object_pairs_hook=unique)


SUBJECT = read(ROOT / 'subject.json')
TOPICS = {t['id'] for t in read(ROOT / 'topics.json')}


def write(path, obj):
    path.write_text(json.dumps(obj, indent=2, ensure_ascii=False, allow_nan=False) + '\n',
                    encoding='utf-8')


def text(value):
    require(isinstance(value, str) and value.strip(), 'Thiếu nội dung')
    require(not re.search(
        r'</?[A-Za-z][\w:-]*(?:\s[^<>]*)?/?>|\[IMG_\d+\]|[\x00-\x08\x0b-\x0c\x0e-\x1f]', value),
        'Kiểm tra HTML, ảnh, ký tự thoát hoặc dấu $')
    if SUBJECT['id'] not in ('tinhoc', 'tienganh'):
        require(value.count('$') % 2 == 0, 'Thiếu dấu $')
    # Case and spacing can change a unit, genotype, code fragment or answer.
    normalized = unicodedata.normalize('NFC', value)
    return normalized if SUBJECT['id'] == 'tinhoc' else ' '.join(normalized.split())


def validate(q):
    p = q['part']
    allowed = {'part','number','type','question','topicId','levelId','answer',
               'explanation','image','shuffle','subject'}
    if p != 3:
        allowed.add('options' if p == 1 else 'statements')
    require(not q.keys() - allowed, f'Trường lạ {q.keys() - allowed}')
    require(type(q.get('shuffle', True)) is bool, 'Sai shuffle')
    if 'image' in q:
        require(re.fullmatch(r'assets/images/(?:[\w-]+/)*[\w-]+\.(?:png|jpg|jpeg|webp)', q['image']),
                'Kiểm tra đường dẫn ảnh')
    require(q['type'] == TYPES[p], 'Sai dạng câu')
    require(q['topicId'] in TOPICS and q['levelId'] in LEVELS, 'Sai chuyên đề/mức độ')
    text(q['question'])
    text(q['explanation'])
    if p == 3:
        require(isinstance(q['answer'], list) and q['answer'] and
                all(text(a) for a in q['answer']), 'Cần danh sách đáp án dạng chuỗi')
        return
    rows = q['options' if p == 1 else 'statements']
    require(isinstance(rows, list) and len(rows) == 4 and
            len({text(r['text']) for r in rows}) == 4, 'Cần 4 ý khác nhau')
    if p == 1:
        require(type(q['answer']) is int and 0 <= q['answer'] <= 3, 'Sai đáp án 0..3')
        for r in rows:
            require(not r.keys() - {'text','shuffle'}, 'Trường lạ trong lựa chọn')
            require(type(r.setdefault('shuffle', True)) is bool, 'Sai shuffle')
    else:
        for i, r in zip('abcd', rows):
            require(not r.keys() - {'id','text','answer','levelId'}, 'Trường lạ trong ý')
            require(r['id'] == i and type(r['answer']) is bool and r['levelId'] in LEVELS,
                    f'Sai ý {i}')
        answers = [r['answer'] for r in rows]
        require(json.dumps(q.setdefault('answer', answers)) == json.dumps(answers),
                'Đáp án lệch các ý')


def merge(docs):
    doc = docs[0]
    require(re.fullmatch('[A-Za-z0-9_-]+', doc['exam']), 'Sai mã đề')
    counts = doc['counts']
    require(isinstance(counts, list) and len(counts) == 3 and
            all(type(n) is int and 0 <= n <= 999 for n in counts) and sum(counts), 'Sai counts')
    expected = {(p, i+1) for p, n in enumerate(counts, 1) for i in range(n)}
    index = {}
    for batch in docs:
        require(batch['subject'] == SUBJECT['id'], f"Sai môn, cần {SUBJECT['id']}")
        require(isinstance(batch['questions'], list), 'Cần mảng questions')
        require(batch['exam'] == doc['exam'] and batch['counts'] == counts and
                all(type(n) is int for n in batch['counts']) and
                batch.get('mode', 'chuan') in ('nhanh','chuan','sau','sua'), 'Sai đề, counts hoặc mode')
        for q in batch['questions']:
            require(isinstance(q, dict) and q.get('subject', SUBJECT['id']) == SUBJECT['id']
                    and q['topicId'] in TOPICS, 'Sai môn hoặc chuyên đề')
            k = q['part'], q['number']
            require(all(type(v) is int for v in k) and k in expected, f'Sai vị trí {k}')
            require(k not in index, f'Trùng câu {k}')
            index[k] = q
    doc['questions'] = [index[k] for k in sorted(index)]
    return doc, sorted(expected - index.keys())


def prepare(doc):
    doc, missing = merge([doc])
    require(not missing, f'Thiếu {missing}')
    seen = set()
    for q in doc['questions']:
        uid = f"{SUBJECT['code']}-{doc['exam']}-{q['part']}-{q['number']}"
        try:
            validate(q)
            key = (text(q['question']), tuple(sorted(text(r['text']) for r in q.get('statements', []))),
                   q.get('image', ''))
            require(key not in seen, 'Trùng nội dung')
            seen.add(key)
            q['id'] = uid
            del q['number']
        except (ValueError, TypeError, KeyError, OSError) as e:
            raise ValueError(f'{uid}: {e}') from e
    result = {'questions': doc['questions']}
    require(len(json.dumps(result, ensure_ascii=False).encode()) <= 980000, 'Tách đề quá lớn')
    return result


def run():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest='cmd', required=True)
    for cmd in ('save', 'check', 'export'):
        p = commands.add_parser(cmd)
        p.add_argument('file', type=Path)
        if cmd == 'save':
            p.add_argument('batch', nargs='+', type=Path)
        if cmd == 'export':
            p.add_argument('out', type=Path)
    args = parser.parse_args()
    path = args.file.resolve()
    if args.cmd == 'save':
        paths = ([path] if path.exists() else []) + args.batch
        require(all(p.resolve().parent == path.parent for p in paths), 'Đặt các đợt cùng thư mục')
        doc, missing = merge([read(p) for p in paths])
        with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
            temp = Path(tmp) / 'draft.json'
            write(temp, doc)
            temp.replace(path)
        print('Nháp:', len(doc['questions']), 'câu. Chưa nhập:', missing)
        return
    result = prepare(read(path))
    if args.cmd == 'export':
        require(not args.out.exists(), 'Dùng thư mục xuất mới')
        with tempfile.TemporaryDirectory(dir=args.out.parent) as tmp:
            stage = Path(tmp) / 'result'
            stage.mkdir()
            write(stage / 'questions.json', result)
            stage.rename(args.out)
    print('OK', len(result['questions']), 'câu')


if __name__ == '__main__':
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding='utf-8')
    try:
        run()
    except (ValueError, KeyError, OSError, TypeError, RuntimeError) as err:
        sys.exit(f'Lỗi: {err}')
