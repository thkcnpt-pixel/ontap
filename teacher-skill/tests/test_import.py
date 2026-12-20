"""Run from repo root with python test_import.py path/to/jszip.min.js (3.10.1)."""
import json, re, sys
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

root = Path.cwd()
sample = json.loads((root/'teacher-skill/sample.json').read_text('utf8'))['questions']
origin = 'http://127.0.0.1:8765/'
html = re.sub(r'<script\b.*?</script>', '', (root/'index.html').read_text('utf8'), flags=re.S|re.I)
html = re.sub(r'<link\b[^>]*>', '', html, flags=re.I)

def serve(route):
    url = route.request.url
    if url.endswith('/jszip.min.js'):
        return route.fulfill(path=sys.argv[1], content_type='text/javascript')
    if not url.startswith(origin):
        return route.abort()
    if url == origin:
        return route.fulfill(body=html, content_type='text/html; charset=utf-8')
    path = (root/urlsplit(url).path.lstrip('/')).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        return route.fulfill(status=404)
    if path.suffix != '.js':
        return route.fulfill(path=path)
    body = path.read_text('utf8')
    if path.name == 'firebase.js':
        body = re.sub(r"import\s*\{([^}]+)\} from 'https://[^']+';", lambda m: ''.join(
            'const '+name.strip()+'=()=>({});' for name in m[1].split(',') if name.strip()), body)
        body = body.replace('setPersistence(auth, browserLocalPersistence)', 'Promise.resolve()')
    if path.name == 'teacher-lms-view.js':
        body += '\nwindow.readDraft = () => structuredClone(customIngestQuestions);'
    route.fulfill(body=body, content_type='text/javascript')

with sync_playwright() as pw:
    ctx = pw.chromium.launch_persistent_context('', channel='chrome', headless=True, viewport=dict(width=1440,height=900),service_workers='block')
    ctx.route('**/*',serve)
    page = ctx.pages[0]
    page.on('pageerror',lambda e:print('error',e))
    page.on('console',lambda msg:print(msg.type,msg.text[:180]))
    page.on('response',lambda r:print(r.status,r.url) if r.status>=400 else None)
    page.goto(origin)
    print(page.evaluate('caches.keys()'))
    page.evaluate("""async ()=>{const m=await import('/js/ui/teacher-lms-view.js');
        m.initHeavyLmsOnce({toast:console.log});}""")
    for ext in ('docx','json'):
        path = root/f'teacher-skill/examples/de-thi.{ext}'
        assert path.exists(), path
        page.evaluate("document.querySelector('#custom-exam-parsed-preview').replaceChildren()")
        page.set_input_files('#custom-exam-'+ext+'-file',path,timeout=3000)
        items = page.locator('#custom-exam-parsed-preview .blueprint-draft-item__text')
        items.first.wait_for(state='attached',timeout=5000)
        print(ext,items.all_text_contents())
        draft = page.evaluate('readDraft()')
        if ext == 'docx':
            word = draft
        else:
            for a,b in zip(word,draft):
                assert a['part']==b['part']
                for x,y in zip(a.get('options',[]), b.get('options',[])):
                    assert (x['index'],x['shuffle']) == (y['index'],y['shuffle'])
        assert items.all_text_contents() == [q['question'] for q in sample]
        def compare(src, dest):
            if isinstance(src, list):
                assert len(src)==len(dest)
                for a,b in zip(src,dest):
                    compare(a,b)
            elif isinstance(src,dict):
                assert bool(src.get('image')) == bool(dest.get('image'))
                for k,v in src.items():
                    if k=='image':
                        assert dest[k].startswith('data:image/')
                        size=page.evaluate("""async url=>{const i=new Image();i.src=url;await i.decode();return [i.width,i.height]}""",dest[k])
                        print(v,size)
                    else:
                        compare(v,dest[k])
            else:
                assert src==dest,(src,dest)
        compare(sample,draft)
        scores=page.evaluate("""async () => {
            const {gradeQuestion}=await import('/js/quiz/grader.js');
            const correct=[1,0,{a:true,b:false,c:true,d:false},'1.5'];
            const wrong=[0,1,{a:false,b:true,c:false,d:true},'2'];
            return readDraft().map((q,i)=>[correct[i],wrong[i]].map(a=>gradeQuestion(q,a).isCorrect));
        }""")
        print('grading',scores)
        assert scores == [[True,False]]*4
    ctx.close()



