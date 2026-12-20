"""Create self-contained per-subject ONTAP archives."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent
DIST = ROOT / 'dist'
SLUGS = {'vatly':'ly', 'hoahoc':'hoa', 'sinhhoc':'sinh',
         'tienganh':'anh', 'tinhoc':'tin', 'lichsu':'su'}


def read(name):
    return (ROOT / name).read_text(encoding='utf-8-sig')


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False) + '\n'


def package(subject, stage):
    sid = subject['id']
    slug = SLUGS[sid]
    skill = f'giai-{slug}'
    folder = stage / skill
    folder.mkdir()

    def template(name):
        return (read(name + '.template.md').replace('@id', sid)
                .replace('@slug', slug).replace('@name', subject['name']))

    example = json.loads(read(f'content/{sid}.json'))
    if example.setdefault('subject', sid) != sid:
        raise ValueError(f'Sai môn {sid}')
    files = {
        'SKILL.md': template('skill'),
        'README.md': template('guide'),
        'KIENTHUC.md': read(f'content/{sid}.md'),
        'subject.json': dump({k:subject[k] for k in ('id','code','name')}),
        'topics.json': dump(subject['topics']),
        'example.json': dump(example),
        'ontap.py': read('ontap.py'),
    }
    for name, value in files.items():
        (folder / name).write_text(value, encoding='utf8')
    subprocess.run([sys.executable, '-B', 'ontap.py', 'export', 'example.json', 'demo'],
                   cwd=folder, check=True)
    gem = files['SKILL.md'].split('---', 2)[2].strip()
    refs = '\n\n'.join(name + '\n' + files[name] for name in
                       ('KIENTHUC.md','topics.json','example.json','README.md'))
    entries = {f'{skill}/{name}': value for name, value in files.items()}
    entries['Gem.txt'] = gem
    entries['TaiLieuGem.txt'] = refs
    entries['demo/questions.json'] = (folder / 'demo/questions.json').read_text(encoding='utf8')
    with ZipFile(stage / (skill + '.zip'), 'x') as z:
        for name, value in entries.items():
            z.writestr(ZipInfo(name), value, compress_type=ZIP_DEFLATED)


def main():
    subjects = json.loads(read('../../data/taxonomy.json'))['subjects']
    by_id = {s['id']:s for s in subjects}
    DIST.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=DIST) as tmp:
        stage = Path(tmp)
        for sid in SLUGS:
            package(by_id[sid], stage)
        for archive in stage.glob('*.zip'):
            archive.replace(DIST / archive.name)


if __name__ == '__main__':
    main()
