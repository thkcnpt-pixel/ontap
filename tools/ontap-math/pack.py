from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import json
import ontap

root = Path(__file__).resolve().parent
files = ['SKILL.md','KIENTHUC.md','topics.json','example.json','template.ggb',
         'ontap.py','README.md','test_math.py','pack.py']
with ZipFile('giai-toan.zip', 'x', ZIP_DEFLATED) as z:
    demo, assets = ontap.prepare(ontap.read(root/'example.json'), root)
    z.writestr('demo/questions.json', json.dumps(demo, ensure_ascii=False, indent=2))
    for path, data in assets.items():
        z.writestr('demo/' + path, data)
    for f in files:
        z.write(root / f, 'giai-toan/' + f)
    z.writestr('Gem.txt', (root/'SKILL.md').read_text(encoding='utf8').split('---',2)[2])
    z.writestr('TaiLieuGem.txt', '\n\n'.join(
        f + '\n' + (root/f).read_text(encoding='utf8')
        for f in ['KIENTHUC.md','topics.json','example.json','README.md']))
