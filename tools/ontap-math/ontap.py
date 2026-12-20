"""Offline ONTAP math editor and exporter."""
import argparse
import io
import json

from pathlib import Path
import re
import sys
import tempfile
import unicodedata
import xml.etree.ElementTree as ET
from zipfile import ZipFile, BadZipFile, ZIP_DEFLATED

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


TOPICS = {t['id'] for t in read(ROOT / 'topics.json')}


def write(path, obj):
    path.write_text(json.dumps(obj, indent=2, ensure_ascii=False, allow_nan=False) + '\n',
                    encoding='utf-8')


def text(value):
    require(isinstance(value, str) and value.strip(), 'Thiếu nội dung')
    require(value.count('$') % 2 == 0 and not re.search(
        r'<\s*/?[a-zA-Z]+(?:\s[^<>]*)?>|\[IMG_\d+\]|[\x00-\x09\x0b-\x0d]', value),
        'Kiểm tra HTML, ảnh, ký tự thoát hoặc dấu $')
    return ' '.join(value.casefold().split())


def validate(q):
    p = q['part']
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
            require(type(r.setdefault('shuffle', True)) is bool, 'Sai shuffle')
    else:
        for i, r in zip('abcd', rows):
            require(r['id'] == i and type(r['answer']) is bool and r['levelId'] in LEVELS,
                    f'Sai ý {i}')
        answers = [r['answer'] for r in rows]
        require(json.dumps(q.setdefault('answer', answers)) == json.dumps(answers),
                'Đáp án lệch các ý')


def needs_ggb(q):
    content = json.dumps(q, ensure_ascii=False).lower()
    content = unicodedata.normalize('NFKD', content).encode('ascii', 'ignore').decode()
    return (q['topicId'] == 'NHTP' or 'integral' in q or
            bool(re.search(r'tich\s*phan|nguyen\s*ham|dien tich hinh phang|khoi tron xoay|'
                           r'\\(?:[dt]?i{1,3}nt|oint)(?![a-z])|\bintegral\b', content)) or
            any(c in str(q) for c in '∫∬∭∮'))


def xml(data):
    with ZipFile(io.BytesIO(data)) as z:
        require(z.namelist().count('geogebra.xml') == 1 and
                sum(i.file_size for i in z.infolist()) <= 32_000_000, 'GGB thiếu XML hoặc quá lớn')
        tree = ET.fromstring(z.read('geogebra.xml'))
    require(tree.tag == 'geogebra' and tree.find('construction/element[@type][@label]') is not None,
            'Thiếu đối tượng GeoGebra')
    return tree


def polynomial(spec):
    c, a, b = spec['coeff'], spec['a'], spec['b']
    require(isinstance(c, list) and 1 <= len(c) <= 11 and
            all(type(v) in (int, float) and abs(v) <= 10000 for v in [a, b, *c])
            and a < b, 'Đa thức cần 1–11 hệ số, |giá trị| ≤ 10000 và a < b')
    tree = xml((ROOT / 'template.ggb').read_bytes())
    con = tree.find('construction')
    tree.find(".//views/view[@id='2']").set('visible', 'false')
    area = con.find("element[@label='S']")
    area.find('show').set('label', 'true')
    ET.SubElement(area, 'labelMode', val='1')
    xs = [a + (b-a)*i/200 for i in range(201)]
    ys = [0] + [sum(v*x**j for j, v in enumerate(c)) for x in xs]
    sx = 230/max(b-a, 1e-9)
    sy = 280/max(max(ys)-min(ys), 1e-9)
    tree.find('.//coordSystem').attrib.update(
        xZero=str(55-a*sx), yZero=str(120+max(ys)*sy), scale=str(sx), yscale=str(sy))
    con.set('title', 'Tích phân xác định')
    expr = '+'.join(f'({v})*x^{i}' if i else str(v) for i, v in enumerate(c))
    con.find("command[@name='Function']/input").attrib.update(a0=expr, a1=str(a), a2=str(b))
    con.find("command[@name='Integral']/input").set('a1', str(a))
    slider = con.find("element[@label='b']")
    slider.find('value').set('val', str(b))
    slider.find('slider').attrib.update(min=str(a), max=str(b))
    slider.find('animation').set('step', str((b-a)/100))
    buf = io.BytesIO()
    with ZipFile(buf, 'w', ZIP_DEFLATED) as z:
        z.writestr('geogebra.xml', ET.tostring(tree, encoding='utf-8', xml_declaration=True))
    return buf.getvalue()


def figure(q, base, uid, assets):
    if 'integral' in q:
        require('geogebra' not in q, 'Chọn một nguồn hình')
        data = polynomial(q.pop('integral'))
        g = {}
    elif 'geogebra' in q:
        g = q['geogebra']
        name = g['file']
        require(re.fullmatch(r'assets/geogebra/(?:[\w-]+/)*[\w-]+\.ggb', name, re.ASCII),
                'Sai đường dẫn .ggb')
        src = (base / name).resolve()
        require(src.is_relative_to(base.resolve()), 'Tệp ngoài thư mục đề')
        data = src.read_bytes()
    else:
        require(not needs_ggb(q), 'Thiếu tệp GeoGebra hoặc integral')
        return
    xml(data)
    dest = f'assets/geogebra/toan/{uid}.ggb'
    assets[dest] = data
    require(g.get('app', 'classic') in ('classic', '3d'), 'Sai app GeoGebra')
    q['geogebra'] = dict(file=dest, app=g.get('app', 'classic'), title=g.get('title', uid))


def merge(docs):
    doc = docs[0]
    require(re.fullmatch('[A-Za-z0-9_-]+', doc['exam']), 'Sai mã đề')
    counts = doc['counts']
    require(isinstance(counts, list) and len(counts) == 3 and
            all(type(n) is int and 0 <= n <= 999 for n in counts) and sum(counts), 'Sai counts')
    expected = {(p, i+1) for p, n in enumerate(counts, 1) for i in range(n)}
    index = {}
    for batch in docs:
        require(batch['exam'] == doc['exam'] and batch['counts'] == counts and
                batch.get('mode', 'chuan') in ('nhanh','chuan','sau','sua'), 'Sai đề, counts hoặc mode')
        for q in batch['questions']:
            k = q['part'], q['number']
            require(all(type(v) is int for v in k) and k in expected, f'Sai vị trí {k}')
            require(k not in index, f'Trùng câu {k}')
            index[k] = q
    doc['questions'] = [index[k] for k in sorted(index)]
    return doc, sorted(expected - index.keys())


def prepare(doc, base):
    doc, missing = merge([doc])
    require(not missing, f'Thiếu {missing}')
    assets, seen = {}, set()
    for q in doc['questions']:
        uid = f"TOAN-{doc['exam']}-{q['part']}-{q['number']}"
        try:
            validate(q)
            key = (text(q['question']), tuple(text(r['text']) for r in q.get('statements', [])),
                   q.get('image', ''))
            require(key not in seen, 'Trùng nội dung')
            seen.add(key)
            figure(q, base, uid, assets)
            q['id'] = uid
            del q['number']
        except (ValueError, TypeError, KeyError, OSError, BadZipFile, ET.ParseError) as e:
            raise ValueError(f'{uid}: {e}') from e
    result = {'questions': doc['questions']}
    require(len(json.dumps(result, ensure_ascii=False).encode()) <= 980000, 'Tách đề quá lớn')
    return result, assets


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
    result, assets = prepare(read(path), path.parent)
    if args.cmd == 'export':
        require(not args.out.exists(), 'Dùng thư mục xuất mới')
        with tempfile.TemporaryDirectory(dir=args.out.parent) as tmp:
            stage = Path(tmp) / 'result'
            stage.mkdir()
            for name, data in assets.items():
                target = stage / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
            write(stage / 'questions.json', result)
            stage.rename(args.out)
    print('OK', len(result['questions']), 'câu,', len(assets), 'GGB')


if __name__ == '__main__':
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding='utf-8')
    try:
        run()
    except (ValueError, KeyError, OSError, BadZipFile, ET.ParseError, TypeError, RuntimeError) as err:
        sys.exit(f'Lỗi: {err}')
