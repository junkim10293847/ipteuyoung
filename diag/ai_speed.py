"""AI 응답 속도 점검: Apps Script 서버(aiText)를 직접 불러 걸린 시간을 잰다"""
import json, time, urllib.request, re
api = re.search(r'api:\s*"([^"]+)"', open('config.js').read()).group(1)
def call(fn, *args):
    t = time.time()
    req = urllib.request.Request(api, data=json.dumps({'fn': fn, 'args': list(args)}).encode(), headers={'Content-Type': 'text/plain;charset=utf-8'})
    try:
        body = urllib.request.urlopen(req, timeout=120).read().decode()
    except Exception as e:
        body = 'ERR ' + str(e)
    return round(time.time() - t, 1), body[:160].replace('\n', ' ')
out = []
out.append(('features(서버 깨우기)',) + call('features'))
out.append(('features(두 번째)',) + call('features'))
short = 'at과 in 차이를 한국어 3문장으로 짧게 설명해 줘.'
for k in range(3):
    out.append((f'aiText 짧은 질문 {k+1}',) + call('aiText', short))
long_p = '다음 영어 문장을 첨삭해 줘. 한국어로 2~3문장 팁만.\n문제: 저는 제주도에 사는 대학생입니다.\n학생 답: I\'m a universal student living in Jeju\n' * 3
for k in range(2):
    out.append((f'aiText 첨삭형 {k+1}',) + call('aiText', long_p))
with open('diag/ai_speed.txt', 'w') as f:
    for o in out: f.write(f'{o[1]:>6}초  {o[0]}  | {o[2]}\n')
print(open('diag/ai_speed.txt').read())
