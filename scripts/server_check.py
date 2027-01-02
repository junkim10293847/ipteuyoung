"""(임시 · 시험) 실제 서버의 교재 사진 읽기(aiVision)를 시험 사진으로 직접 불러 보기 — 걸린 시간과 답, 최근 주차 교재 저장 여부"""
import sys, os, json, time, base64, threading, urllib.request
sys.path.insert(0, os.path.dirname(__file__))
from gen_details import api_url, call
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
url = api_url()
img = base64.b64encode(open(os.path.join(ROOT, 'diag/vision_test.jpg'), 'rb').read()).decode()
prompt = open(os.path.join(ROOT, 'diag/bk_prompt.txt'), encoding='utf-8').read()

def raw(fn, *args, timeout=400):
    body = json.dumps({'fn': fn, 'args': list(args)}).encode()
    req = urllib.request.Request(url, data=body, headers={'Content-Type': 'text/plain;charset=utf-8'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8'))

def one(tag):
    t0 = time.time()
    try:
        j = raw('aiVision', prompt, [{'mime': 'image/jpeg', 'data': img}])
        dt = time.time() - t0
        if isinstance(j, dict) and j.get('err'):
            print(f'{tag}: {dt:.1f}초 · 서버 오류 {j.get("err")}', flush=True)
        else:
            res = j.get('res') if isinstance(j, dict) and 'res' in j else j
            pages = res.get('pages') if isinstance(res, dict) else None
            print(f'{tag}: {dt:.1f}초 · 성공 · 쪽 {len(pages or [])} · ' + json.dumps(res, ensure_ascii=False)[:300], flush=True)
    except Exception as e:
        print(f'{tag}: {time.time() - t0:.1f}초 · 예외 {e}', flush=True)

print('시험 사진 크기(base64):', len(img), flush=True)
one('한 장')
th = [threading.Thread(target=one, args=(f'동시 {i + 1}',)) for i in range(2)]
[t.start() for t in th]; [t.join() for t in th]
ws = call(url, 'getWeeks') or {}
for wid in sorted(ws)[-6:]:
    w = ws[wid] or {}; b = w.get('book')
    print(wid, w.get('prog') or 'ipt', '|', (w.get('title') or '')[:40], '| 교재:', ('있음 ' + str(b.get('lesson')) + '과 ' + str(b.get('en', ''))[:40]) if isinstance(b, dict) else '없음')
