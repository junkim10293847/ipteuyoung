"""서버 상태 보기: 사진 읽기(aiVision) 기능이 배포됐는지, 최근 주차에 교재가 저장됐는지 확인 (읽기만 함)"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from gen_details import api_url, call
url = api_url()

# ---- AI 답 속도 점검 (앱의 '질문하기'와 같은 길이의 실제 질문으로) ----
import time
def timed(fn, *a):
    t = time.time()
    try:
        r = call(url, fn, *a, timeout=170)
        return round(time.time() - t, 1), 'OK', str(r)[:60].replace('\n', ' ')
    except Exception as e:
        return round(time.time() - t, 1), '실패', str(e)[:100]
qa = open(os.path.join(os.path.dirname(__file__), 'qa_prompt_sample.txt'), encoding='utf-8').read()
print('AI 속도 점검 시작', time.strftime('%H:%M:%S UTC', time.gmtime()))
for k in range(3):
    print(' 질문하기(aiText, %d자) %d번째:' % (len(qa), k + 1), *timed('aiText', qa))
for k in range(2):
    print(' 짧은 첨삭(aiJson) %d번째:' % (k + 1), *timed('aiJson', '학습자 답 "I am happy" 를 고쳐라. JSON만: {"ok":true,"fixed":"..."}'))
print(' 아주 짧은 질문(aiText):', *timed('aiText', 'Reply with just OK'))
try:
    call(url, 'aiVision', 'ping', [])
    print('사진 읽기: 응답 이상(빈 사진에 답함)')
except Exception as e:
    m = str(e)
    print('사진 읽기:', '❌ 서버에 아직 없음 (Apps Script 새 배포 필요)' if 'unknown_fn' in m else '✅ 있음' if 'no_image' in m else '확인 불가 — ' + m)
try:
    print('기능 목록:', call(url, 'features'))
except Exception as e:
    print('기능 목록 확인 불가:', e)
ws = call(url, 'getWeeks') or {}
for wid in sorted(ws)[-8:]:
    w = ws[wid] or {}
    b = w.get('book')
    print(wid, w.get('prog') or 'ipt', '|', (w.get('title') or '')[:50], '| 교재:', ('있음 ' + str(b.get('lesson')) + '과 ' + str(b.get('en', ''))[:40]) if isinstance(b, dict) else '없음', '| 수정:', w.get('updated'), w.get('addedByName'))
