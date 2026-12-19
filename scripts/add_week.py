"""data/pending/<주차>.json의 주차를 서버(Apps Script)에 등록 — 이미 같은 주차가 있으면 건너뜀(덮어쓰지 않음)
GitHub Actions '새 주차 넣기'에서 실행"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gen_details import api_url, call  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main():
    url = api_url()
    pend = os.path.join(ROOT, 'data', 'pending')
    weeks = call(url, 'getWeeks') or {}
    for fn in sorted(os.listdir(pend)) if os.path.isdir(pend) else []:
        if not fn.endswith('.json'):
            continue
        d = json.load(open(os.path.join(pend, fn), encoding='utf-8'))
        wid, rec = d['id'], d['week']
        if wid in weeks:
            print(f'{wid}: 이미 있음 ({weeks[wid].get("title")}) — 건너뜀')
            continue
        call(url, 'saveWeek', wid, rec, False)
        print(f'{wid}: 등록 완료 — {rec["title"]} ({len(rec["sentences"])}문장)')


if __name__ == '__main__':
    main()
