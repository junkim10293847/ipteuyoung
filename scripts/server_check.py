"""(임시 · 읽기와 AI만) 새 주차 저장 전 단계인 '해석·단어 정리' AI가 얼마나 걸리는지 — 자료는 저장하지 않음"""
import sys, os, json, time, urllib.request
sys.path.insert(0, os.path.dirname(__file__))
from gen_details import api_url, call
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
url = api_url()
def raw(fn, *args, timeout=330):
    body = json.dumps({'fn': fn, 'args': list(args)}).encode()
    req = urllib.request.Request(url, data=body, headers={'Content-Type': 'text/plain;charset=utf-8'})
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            j = json.loads(r.read().decode('utf-8'))
        return j, time.time() - t0
    except Exception as e:
        return {'err': 'client ' + str(e)}, time.time() - t0
t0 = time.time(); ws = call(url, 'getWeeks') or {}
print(f'주차 읽기: {time.time() - t0:.1f}초 · {len(ws)}주차 · 약 {len(json.dumps(ws, ensure_ascii=False)) // 1024}KB', flush=True)
sents = ["Breaking My Video Habit", "I am a woman in my 40s, and I work part-time as an English tutor.", "I have a daughter in middle school.",
         "For a long time, I have been struggling with how to stop watching so many online videos.", "I realized that I reached for my phone and watched videos out of habit whenever I had some free time.",
         "I also noticed that it was having an effect on my daughter, too.", "I decided something had to change.", "So, starting today, I've made a few rules for myself.",
         "First, I'll only watch online videos while doing the dishes.", "Second, I'll only watch them while working out.", "Third, I won't watch any videos after 9 p.m.",
         "And finally, to spend less time on my phone, I'll read one book in English each month.", "Technology has made our lives much easier.",
         "But, at the same time, it's a little sad that everyone seems to have gotten used to constantly checking their phones.",
         "I think it's more important than ever to set our own rules and find a healthy way to live with technology."]
p = open(os.path.join(ROOT, 'diag/enrich_prompt.txt'), encoding='utf-8').read().replace('${JSON.stringify(sentences.map(s=>s.en))}', json.dumps(sents, ensure_ascii=False))
print('정리 프롬프트', len(p), '자 ·', len(sents), '문장', flush=True)
for k in range(2):
    j, dt = raw('aiJson', p)
    if isinstance(j, dict) and j.get('err'):
        print(f'해석·단어 정리 {k+1}: {dt:.1f}초 · 오류 {j["err"][:160]}', flush=True)
    else:
        res = j.get('res') if isinstance(j, dict) else j
        items = (res or {}).get('items') if isinstance(res, dict) else None
        print(f'해석·단어 정리 {k+1}: {dt:.1f}초 · 성공 · items {len(items or [])}/{len(sents)} · 첫 해석: {((items or [{}])[1] or {}).get("ko", "")[:60]}', flush=True)
