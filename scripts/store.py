"""주차 저장소 연결 (GitHub Actions용)
FIREBASE_SERVICE_ACCOUNT(GitHub Secrets)가 있으면 Firestore, 없으면 예전 Apps Script 서버.
Firestore 문서는 맨 위 항목마다 JSON 글자로 저장 (앱의 fsdata.js와 같은 규칙: Firestore가 '배열 안의 배열'을 못 담기 때문)
"""
import json
import os

_db = None


def enabled():
    return bool(os.environ.get('FIREBASE_SERVICE_ACCOUNT', '').strip())


def _client():
    global _db
    if _db is None:
        from google.cloud import firestore
        from google.oauth2 import service_account
        info = json.loads(os.environ['FIREBASE_SERVICE_ACCOUNT'])
        cred = service_account.Credentials.from_service_account_info(info)
        _db = firestore.Client(project=info['project_id'], credentials=cred)
    return _db


def enc(d):
    return {k: json.dumps(v, ensure_ascii=False) for k, v in (d or {}).items() if k and v is not None}


def dec(d):
    out = {}
    for k, v in (d or {}).items():
        if isinstance(v, str):
            try:
                out[k] = json.loads(v)
                continue
            except Exception:
                pass
        out[k] = v
    return out


def get_weeks(include_deleted=False):
    out = {}
    for doc in _client().collection('weeks').stream():
        v = dec(doc.to_dict())
        if v.get('_deleted') and not include_deleted:
            continue
        out[doc.id] = v
    return out


def save_week(wid, data, merge):
    ref = _client().collection('weeks').document(wid)
    if merge:
        ref.update(enc(data))          # 맨 위 항목만 바꿈 (Apps Script의 merge와 같음). 없는 주차면 오류
    else:
        d = dict(data)
        d['_deleted'] = False
        ref.set(enc(d))
    return True
