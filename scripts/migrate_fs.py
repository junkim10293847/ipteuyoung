"""예전 서버(Apps Script)의 주차를 Firestore로 복사 (GitHub Actions 'Firestore로 옮기기')"""
import json, os, re, sys, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import store  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main():
    if not store.enabled():
        sys.exit('GitHub 저장소 Settings → Secrets에 FIREBASE_SERVICE_ACCOUNT를 먼저 넣어 주세요.')
    src = open(os.path.join(ROOT, 'config.js'), encoding='utf-8').read()
    url = re.search(r'api\s*:\s*["\']([^"\']+)["\']', src).group(1)
    req = urllib.request.Request(url + '?fn=getWeeks', headers={'User-Agent': 'ipteuyoung-migrate'})
    with urllib.request.urlopen(req, timeout=120) as r:
        old = json.loads(r.read().decode('utf-8')).get('res') or {}
    print(f'예전 서버 주차 {len(old)}개')
    if not old:
        sys.exit('예전 서버에서 주차를 받지 못했습니다.')
    have = store.get_weeks(include_deleted=True)
    n = 0
    for wid, w in sorted(old.items()):
        if not re.match(r'^\d{4}-\d{2}-\d{2}$', wid) or not isinstance(w, dict):
            continue
        cur = have.get(wid)
        if cur and (cur.get('updated') or 0) >= (w.get('updated') or 0):
            print(f'  {wid}: 이미 최신 — 건너뜀'); continue
        store.save_week(wid, w, False); n += 1
        print(f'  {wid}: 옮김 ({w.get("title", "")})')
    print(f'완료: {n}개 옮김. 이제 앱을 새로 열면 Firestore에서 읽습니다.')


if __name__ == '__main__':
    main()
