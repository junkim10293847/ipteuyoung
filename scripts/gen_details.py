"""단어·숙어 '자세히' 설명을 미리 만들어 두기 (GitHub Actions에서 30분마다 실행)

앱에서 '자세히'를 누를 때 AI가 그제야 설명을 만들면 15~25초를 기다려야 함.
그래서 이번 주·다음 주 지문의 단어·숙어 중 아직 설명이 없는 것을 미리 만들어 주차 자료에 넣어 둠
→ 누르면 바로 보임. 앱과 똑같은 지시문(app.js의 DETAIL_EXAMPLE 포함)을 씀.

  python scripts/gen_details.py          # 실제 생성
  python scripts/gen_details.py --plan   # 만들 개수만 확인
"""
import datetime, json, os, re, sys, time, urllib.error, urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
MAX_PER_RUN = int(os.environ.get('MAX_DETAILS', '40'))   # 한 번에 최대 개수 (AI 하루 한도 보호)


sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import store  # noqa: E402


def api_url():
    src = open(os.path.join(ROOT, 'config.js'), encoding='utf-8').read()
    m = re.search(r'api\s*:\s*["\']([^"\']+)["\']', src)
    return m and m.group(1)


def call(url, fn, *args, timeout=150):
    """서버 호출. 주차 목록은 GET(앱 음성 생성과 같은 방식), 나머지는 POST. 구글 서버가 잠깐 오류를 내면 다시 시도"""
    if store.enabled() and fn in ('getWeeks', 'saveWeek'):   # 주차는 Firestore, AI는 그대로 Apps Script
        return store.get_weeks() if fn == 'getWeeks' else store.save_week(*args)
    last = None
    for t in range(3):
        try:
            if fn == 'getWeeks' and not args:
                req = urllib.request.Request(url + ('&' if '?' in url else '?') + 'fn=getWeeks', headers={'User-Agent': 'ipteuyoung-details'})
            else:
                body = json.dumps({'fn': fn, 'args': list(args)}).encode()
                req = urllib.request.Request(url, data=body, headers={'Content-Type': 'text/plain;charset=utf-8'})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                j = json.loads(r.read().decode('utf-8'))
            break
        except urllib.error.HTTPError as e:
            last = e; print(f'  서버 응답 오류({fn}, {t + 1}/3): {e}'); time.sleep(5 * (t + 1))
    else:
        raise last
    if isinstance(j, dict) and j.get('err'):
        raise RuntimeError(j['err'])
    return j.get('res') if isinstance(j, dict) and 'res' in j else j


def example():
    s = open(os.path.join(ROOT, 'app.js'), encoding='utf-8').read()
    m = re.search(r'const DETAIL_EXAMPLE=("(?:[^"\\]|\\.)*");', s)
    return json.loads(m.group(1)) if m else ''


def prompt(s, v, ex):
    return f"""너는 한국 성인 학습자(중급)의 영어 암기를 돕는 노련한 강사다. 학습자가 아래 지문 문장을 통째로 외우고 있다. 문장 속 표현 하나를 깊이 이해하도록 설명한다.

[지문 문장] {s.get('en', '')}
[해석] {s.get('ko', '')}
[설명할 표현] {v.get('t', '')}
[간단한 뜻] {v.get('m', '')}

작성 규칙
- 모든 항목(core, usage, examples, similar, tip, quizzes, pos, forms, etym, senses)을 채운다.
- core: 핵심 의미와 뉘앙스, 주로 쓰이는 상황을 한국어 2문장으로.
- usage: 이 지문 문장 안에서 어떤 구조로, 무엇과 연결되어, 어떤 뜻으로 쓰였는지 문장 일부를 작은따옴표로 인용해 한국어 2문장으로.
- examples: 일상·업무 상황의 짧고 자연스러운 영어 예문 3개. en은 영어 알파벳으로, ko는 자연스러운 한국어 해석.
- similar: 비슷한 영어 표현 최대 3개. m에는 뜻과 함께 이 표현과의 차이(뉘앙스·격식·쓰임)를 한국어 1~2문장으로.
- tip: 외우는 요령과 학습자가 자주 하는 실수를 한국어 2문장으로.
- pos: 품사·형태를 한국어로 짧게(예: "동사", "명사", "형용사", "구동사(동사+부사)", "숙어(관용구)", "문법 패턴"). 동사면 자동사/타동사도.
- forms: 같은 뿌리의 다른 품사 형태(단어 가족) 2~4개 [{{"p":"동사","w":"paralyze","m":"마비시키다"}}]. 이 표현 자체의 형태는 빼고, 실제로 널리 쓰이는 형태만. 동사의 과거·과거분사가 불규칙이면 {{"p":"과거·과거분사","w":"went / gone","m":""}}도 넣는다. 숙어·문법 패턴은 핵심 단어 기준으로, 마땅한 것이 없으면 [].
- etym: 어원을 한국어 1~2문장으로. 단어는 뿌리(라틴어·고대 영어·프랑스어 등)와 원래 뜻, 숙어는 구성 단어의 원래 뜻에서 지금 뜻이 된 흐름. 확실히 아는 것만 쓰고, 확실하지 않으면 빈 문자열.
- senses: 이 표현(또는 핵심 단어)의 다른 뜻 1~3개 [{{"m":"다른 뜻(한국어)","en":"짧은 영어 예문","ko":"해석"}}]. 지문에서 쓰인 뜻은 빼고, 다른 뜻이 없으면 [].
- quizzes: 이 표현을 직접 써 보게 하는 확인 퀴즈 3개를 난이도 순서로 [{{"q":"...","a":"..."}}]. q는 한국어 지시, a는 영어 정답 한 문장. 세 문제는 문제 모양·주어·시제·장면이 모두 서로 달라야 한다(같은 틀 반복 금지). ① 쉬움(바로 말하기): 표현의 뜻만 묻지 말고, 표현이 들어간 완전한 짧은 한국어 문장(8~15자, 예: \'나는 다음 주에 복직해요\')을 영어로. 주어 I, 현재나 과거 평서문. q 예: "'(한국어)'를 영어로 말해 보세요." ② 보통(대화 속 대답): 짧은 상황과 상대의 말을 주고 이 표현으로 대답하게 한다. 주어는 he/she/we/they 중 하나, 시제는 미래(will·be going to)나 현재완료. q 예: "친구가 '요즘 회사 다시 나가?'라고 물어요. 이 표현을 써서 '응, 다음 달부터 다시 나가'라고 대답해 보세요." ③ 도전(응용): 다음 중 하나를 골라 바꿔 가며 낸다 — 상대에게 묻는 질문 만들기 / 부정문으로 말하기 / because·when·if 로 두 생각을 이어 한 문장 / 내 경험을 이 표현으로 한 문장. 20~35자 분량의 한국어 지시로 주고, a는 그에 맞는 영어 한 문장. a(정답)에는 표현을 반드시 넣고, 지문 문장을 그대로 베끼지 않는다.
- 영어를 한글 발음으로 적지 않는다. 존댓말(~입니다, ~합니다)로 쓴다.

[좋은 답의 예시] 지문 문장 "To make rice in a pot, first measure out 240 grams of rice for a family of four."의 표현 "To + 동사원형, ..."에 대한 답:
{ex}

위 예시와 같은 깊이·문체·분량으로, 같은 JSON 형태에 quizzes·pos·forms·etym·senses 항목을 더해 답한다."""


def norm(d):
    if isinstance(d, list):
        d = d[0] if d else {}
    if not isinstance(d, dict):
        d = {}
    pick = lambda *ks: next((d[k] if isinstance(d[k], str) else json.dumps(d[k], ensure_ascii=False) for k in ks if d.get(k)), '')
    ex = d.get('examples') if isinstance(d.get('examples'), list) else []
    sim = d.get('similar') if isinstance(d.get('similar'), list) else []
    return {'core': pick('core', 'meaning'), 'usage': pick('usage', 'in_sentence', 'usage_in_sentence'), 'tip': pick('tip', 'tips', 'memory_tip'),
            'examples': [{'en': str(x.get('en', '')), 'ko': str(x.get('ko', ''))} for x in ex[:3] if isinstance(x, dict)],
            'similar': [{'t': str(x.get('t', x.get('expression', ''))), 'm': str(x.get('m', x.get('meaning', '')))} for x in sim[:3] if isinstance(x, dict)],
            **qfields(d), **winfo(d)}


def winfo(d):
    o = {}
    if isinstance(d.get('pos'), str):
        o['pos'] = d['pos'].strip()
    if isinstance(d.get('etym'), str):
        o['etym'] = d['etym'].strip()
    if isinstance(d.get('forms'), list):
        o['forms'] = [{'p': str(x.get('p') or x.get('pos') or '').strip(), 'w': str(x.get('w') or x.get('word') or '').strip(), 'm': str(x.get('m') or x.get('meaning') or '').strip()}
                      for x in d['forms'][:5] if isinstance(x, dict) and (x.get('w') or x.get('word'))]
    if isinstance(d.get('senses'), list):
        o['senses'] = [{'m': str(x.get('m') or x.get('meaning') or '').strip(), 'en': str(x.get('en') or '').strip(), 'ko': str(x.get('ko') or '').strip()}
                       for x in d['senses'][:3] if isinstance(x, dict) and (x.get('m') or x.get('meaning'))]
    return o


def qlist(d):
    qz = d.get('quizzes') if isinstance(d.get('quizzes'), list) else []
    out = [{'q': str(x.get('q') or x.get('quiz') or '').strip(), 'a': str(x.get('a') or x.get('answer') or '').strip()} for x in qz if isinstance(x, dict)]
    return [x for x in out if x['q']][:3]


def qfields(d):
    qz = qlist(d)
    if qz:
        return {'quiz': qz[0]['q'], 'quizAns': qz[0]['a'], 'quizzes': qz, 'quizV': 2}
    return {'quiz': str(d['quiz']).strip(), 'quizAns': str(d.get('quizAns') or d.get('answer') or '').strip()} if d.get('quiz') else {}


def good(d):
    return len(d['core']) >= 20 and len(d['usage']) >= 20 and re.search(r'[A-Za-z]{2,}', d['usage']) \
        and sum(1 for x in d['examples'] if re.search(r'[A-Za-z]{3,}', x['en']) and x['ko']) >= 2 and d['tip']


def todo(weeks):
    """이번 주·다음 주(월요일이 2주 전 이후인 주차)의 설명 없는 단어·숙어"""
    since = (datetime.date.today() - datetime.timedelta(days=14)).isoformat()
    out = []
    for wid, w in sorted(weeks.items(), reverse=True):
        if not isinstance(w, dict) or wid < since:
            continue
        for i, s in enumerate(w.get('sentences') or []):
            for j, v in enumerate(s.get('vocab') or []):
                d = v.get('detail') or {}
                if v.get('t') and not (d.get('core') and d.get('usage')):
                    out.append((wid, i, j))
    return out


def flush(url, pend):
    """모아 둔 설명 저장: 저장 직전에 최신 자료를 다시 받아, 그사이 누가 고친 내용은 덮지 않고 설명만 끼워 넣음"""
    if not pend:
        return 0
    fresh = call(url, 'getWeeks') or {}
    n, touched = 0, set()
    for (wid, i, j), (t, d) in pend.items():
        try:
            fv = fresh[wid]['sentences'][i]['vocab'][j]
        except Exception:
            continue
        if fv.get('t') != t or (fv.get('detail') or {}).get('usage'):
            continue
        fv['detail'] = d; touched.add(wid); n += 1
    for wid in touched:
        call(url, 'saveWeek', wid, {'sentences': fresh[wid]['sentences']}, True)
    pend.clear()
    print(f'  → {n}개 저장')
    return n


LEVELS = '세 문제는 문제 모양·주어·시제·장면이 모두 서로 달라야 한다(같은 틀 반복 금지). ① 쉬움(바로 말하기): 표현의 뜻만 묻지 말고, 표현이 들어간 완전한 짧은 한국어 문장(8~15자, 예: \'나는 다음 주에 복직해요\')을 영어로. 주어 I, 현재나 과거 평서문. q 예: "\'(한국어)\'를 영어로 말해 보세요." ② 보통(대화 속 대답): 짧은 상황과 상대의 말을 주고 이 표현으로 대답하게 한다. 주어는 he/she/we/they 중 하나, 시제는 미래(will·be going to)나 현재완료. q 예: "친구가 \'요즘 회사 다시 나가?\'라고 물어요. 이 표현을 써서 \'응, 다음 달부터 다시 나가\'라고 대답해 보세요." ③ 도전(응용): 다음 중 하나를 골라 바꿔 가며 낸다 — 상대에게 묻는 질문 만들기 / 부정문으로 말하기 / because·when·if 로 두 생각을 이어 한 문장 / 내 경험을 이 표현으로 한 문장. 20~35자 분량의 한국어 지시로 주고, a는 그에 맞는 영어 한 문장. a(정답)에는 표현을 반드시 넣고, 지문 문장을 그대로 베끼지 않는다.'


WINFO_RULE = '- forms: 같은 뿌리의 다른 품사 형태(단어 가족) 2~4개 [{"p":"동사","w":"paralyze","m":"마비시키다"}]. 이 표현 자체의 형태는 빼고, 실제로 널리 쓰이는 형태만. 동사의 과거·과거분사가 불규칙이면 {"p":"과거·과거분사","w":"went / gone","m":""}도 넣는다. 숙어·문법 패턴은 핵심 단어 기준으로, 마땅한 것이 없으면 [].\n- pos: 품사·형태를 한국어로 짧게(예: "동사", "명사", "형용사", "구동사(동사+부사)", "숙어(관용구)", "문법 패턴"). 동사면 자동사/타동사도.\n- etym: 어원을 한국어 1~2문장으로. 단어는 뿌리(라틴어·고대 영어·프랑스어 등)와 원래 뜻, 숙어는 구성 단어의 원래 뜻에서 지금 뜻이 된 흐름. 확실히 아는 것만 쓰고, 확실하지 않으면 빈 문자열.\n- senses: 이 표현(또는 핵심 단어)의 다른 뜻 1~3개 [{"m":"다른 뜻(한국어)","en":"짧은 영어 예문","ko":"해석"}]. 지문에서 쓰인 뜻은 빼고, 다른 뜻이 없으면 [].'


def winfo_todo(weeks):
    """설명은 있는데 품사·어원·다른 뜻이 없는 단어·숙어 (최근 2주)"""
    since = (datetime.date.today() - datetime.timedelta(days=14)).isoformat()
    out = []
    for wid, w in sorted(weeks.items(), reverse=True):
        if not isinstance(w, dict) or wid < since:
            continue
        for i, s in enumerate(w.get('sentences') or []):
            for j, v in enumerate(s.get('vocab') or []):
                d = v.get('detail') or {}
                if v.get('t') and d.get('core') and ('pos' not in d or 'forms' not in d):
                    out.append((wid, i, j))
    return out


def make_winfo(url, weeks, jobs):
    made = 0
    for b in range(0, len(jobs), 6):
        part = jobs[b:b + 6]
        items = [{'n': n, 't': weeks[w]['sentences'][i]['vocab'][j].get('t', ''), 'm': weeks[w]['sentences'][i]['vocab'][j].get('m', ''),
                  'sentence': weeks[w]['sentences'][i].get('en', '')} for n, (w, i, j) in enumerate(part)]
        p = ('영어 학습자용 사전처럼, 아래 표현마다 품사·단어 가족·어원·다른 뜻을 정리한다.\n' + WINFO_RULE + '\n' + json.dumps(items, ensure_ascii=False) +
             '\nJSON만: {"items":[{"n":번호,"pos":"...","forms":[{"p":"...","w":"...","m":"..."}],"etym":"...","senses":[{"m":"...","en":"...","ko":"..."}]}]}')
        try:
            r = call(url, 'aiJson', p)
        except Exception as e:
            print(f'  품사·어원 실패 {e}')
            if 'rate_limited' in str(e):
                break
            continue
        got = {int(x.get('n', -1)): winfo(x) for x in (r if isinstance(r, list) else (r or {}).get('items', [])) if isinstance(x, dict) and isinstance(x.get('pos'), str)}
        fresh = call(url, 'getWeeks') or {}
        touched = set()
        for n, (wid, i, j) in enumerate(part):
            x = got.get(n)
            try:
                fv = fresh[wid]['sentences'][i]['vocab'][j]
            except Exception:
                continue
            d = fv.get('detail') or {}
            if not x or fv.get('t') != items[n]['t'] or not d.get('core') or ('pos' in d and 'forms' in d):
                continue
            x.setdefault('etym', ''); x.setdefault('senses', []); x.setdefault('forms', [])
            d.update({k: v for k, v in x.items() if k not in d or k == 'forms'}); fv['detail'] = d; touched.add(wid); made += 1
        for wid in touched:
            call(url, 'saveWeek', wid, {'sentences': fresh[wid]['sentences']}, True)
        weeks.update({k: fresh[k] for k in touched})
    print(f'품사·어원·다른 뜻 {made}개 저장')


def quiz_todo(weeks):
    """설명은 있는데 확인 퀴즈가 3단계(쉬움·보통·도전)로 갖춰지지 않은 단어·숙어 (최근 2주)"""
    since = (datetime.date.today() - datetime.timedelta(days=14)).isoformat()
    out = []
    for wid, w in sorted(weeks.items(), reverse=True):
        if not isinstance(w, dict) or wid < since:
            continue
        for i, s in enumerate(w.get('sentences') or []):
            for j, v in enumerate(s.get('vocab') or []):
                d = v.get('detail') or {}
                if v.get('t') and d.get('core') and (len(d.get('quizzes') or []) < 3 or (d.get('quizV') or 0) < 2):
                    out.append((wid, i, j))
    return out


def make_quizzes(url, weeks, jobs):
    """확인 퀴즈를 8개씩 한 번에 만들어, 최신 자료에 퀴즈만 끼워 넣어 저장"""
    made = 0
    for b in range(0, len(jobs), 5):
        part = jobs[b:b + 5]
        items = [{'n': n, 't': weeks[w]['sentences'][i]['vocab'][j].get('t', ''), 'm': weeks[w]['sentences'][i]['vocab'][j].get('m', ''),
                  'sentence': weeks[w]['sentences'][i].get('en', '')} for n, (w, i, j) in enumerate(part)]
        p = ('한국인 영어 학습자가 아래 표현들을 외웠다. 표현마다 직접 써 보게 하는 확인 퀴즈를 난이도별로 3개씩 만든다.\n'
             '규칙: q는 학습자에게 주는 한국어 지시, a는 그 표현을 꼭 쓰는 영어 정답 한 문장.\n'
             + LEVELS + '\n' + json.dumps(items, ensure_ascii=False) +
             '\nJSON만: {"items":[{"n":번호,"quizzes":[{"q":"...","a":"..."},{"q":"...","a":"..."},{"q":"...","a":"..."}]}]}')
        try:
            r = call(url, 'aiJson', p)
        except Exception as e:
            print(f'  퀴즈 실패 {e}')
            if 'rate_limited' in str(e):
                break
            continue
        got = {int(x.get('n', -1)): qlist(x) for x in (r if isinstance(r, list) else (r or {}).get('items', [])) if isinstance(x, dict) and qlist(x)}
        fresh = call(url, 'getWeeks') or {}
        touched = set()
        for n, (wid, i, j) in enumerate(part):
            x = got.get(n)
            try:
                fv = fresh[wid]['sentences'][i]['vocab'][j]
            except Exception:
                continue
            d = fv.get('detail') or {}
            if not x or fv.get('t') != items[n]['t'] or not d.get('core') or (len(d.get('quizzes') or []) >= 3 and (d.get('quizV') or 0) >= 2):
                continue
            if d.get('quiz'):   # 이미 있던 퀴즈는 ① 쉬움으로 그대로 둠
                x = [{'q': d['quiz'], 'a': d.get('quizAns', '')}] + x[1:]
            d['quizzes'] = x; d['quiz'] = x[0]['q']; d['quizAns'] = x[0]['a']; d['quizV'] = 2; fv['detail'] = d
            touched.add(wid); made += 1
        for wid in touched:
            call(url, 'saveWeek', wid, {'sentences': fresh[wid]['sentences']}, True)
        weeks.update({k: fresh[k] for k in touched})
    print(f'확인 퀴즈(3단계) {made}개 표현 저장')


GLOSS_PROMPT = """한국인 영어 학습자용 사전. 아래 문장마다, 단어(공백으로 나눈 조각)마다 '이 문장에서 쓰인 뜻'을 짧은 한국어로 준다.
규칙: 각 문장의 단어 수만큼 순서대로. 각 항목 [뜻, 품사, 기본형].
- 뜻: 12자 이내. 관사·전치사·조동사 같은 기능어는 역할을 짧게(예: "~에서", "부정관사(하나의)"). 고유명사는 "부산(도시 이름)"처럼.
- 품사: 명사/동사/형용사/부사/전치사/관사/대명사/접속사/조동사/고유명사/감탄사/숫자 중 하나.
- 기본형: 사전에 나오는 형태(showed→show). 구동사·숙어의 일부면 그 구 전체(예: "show up")와 그 구의 뜻을 쓴다. 단어 그대로면 "".
- 짧게: 뜻은 8자 안팎, 설명 문장 금지.
"""


def gloss_todo(weeks):
    """단어 눌러 뜻 보기용: 단어별 뜻(gl)이 없는 문장 (최근 주차부터)"""
    out = []
    for wid, w in sorted(weeks.items(), reverse=True):
        if not isinstance(w, dict):
            continue
        for i, s in enumerate(w.get('sentences') or []):
            en = (s.get('en') or '').strip()
            if en and not (isinstance(s.get('gl'), list) and len(s['gl']) == len(en.split(' '))):
                out.append((wid, i))
    return out


def make_gloss(url, weeks, jobs):
    made = 0
    for b in range(0, len(jobs), 1):   # 1문장씩: 답이 길어 잘리면(JSON 깨짐) 저장 못 하므로 짧게
        part = jobs[b:b + 1]
        items = [{'n': n, 'en': weeks[w]['sentences'][i]['en'], 'ko': weeks[w]['sentences'][i].get('ko', ''),
                  'words': weeks[w]['sentences'][i]['en'].split(' ')} for n, (w, i) in enumerate(part)]
        p = GLOSS_PROMPT + json.dumps(items, ensure_ascii=False) + '\nJSON만: {"items":[{"n":번호,"g":[["뜻","품사","기본형"], ...]}]}'
        try:
            r = call(url, 'aiJson', p)
        except Exception as e:
            print(f'  단어 뜻 실패 {e}')
            if 'rate_limited' in str(e):
                break
            continue
        got = {}
        for x in (r if isinstance(r, list) else (r or {}).get('items', [])):
            if isinstance(x, dict) and isinstance(x.get('g'), list):
                got[int(x.get('n', -1))] = [[str((e or [''])[0] if isinstance(e, list) else e or '')[:30], str(e[1] if isinstance(e, list) and len(e) > 1 else '')[:10], str(e[2] if isinstance(e, list) and len(e) > 2 else '')[:40]] for e in x['g']]
        fresh = call(url, 'getWeeks') or {}
        touched = set()
        for n, (wid, i) in enumerate(part):
            g = got.get(n)
            try:
                fs = fresh[wid]['sentences'][i]
            except Exception:
                continue
            if not g or fs.get('en') != items[n]['en'] or len(g) != len(items[n]['words']):
                continue
            fs['gl'] = g; touched.add(wid); made += 1
        for wid in touched:
            call(url, 'saveWeek', wid, {'sentences': fresh[wid]['sentences']}, True)
        weeks.update({k: fresh[k] for k in touched})
    print(f'단어 뜻(눌러 보기) {made}문장 저장')



# ---------- 📘 교재 보기: 교재의 단어·숙어·KEY EXPRESSIONS 중 카드에 없는 표현의 '자세히'를 미리 만들어 주차의 bookDet에 저장 ----------
# app.js의 bkNorm·bkKey·bkCtx와 같은 규칙 (앱에서 누르면 바로 보이도록)
def bk_norm(s):
    s = str(s or '').lower().replace('’', "'").replace('‘', "'")
    s = re.sub(r"\b(someone's|someone|somebody|something|one's)\b", ' ', s)
    s = re.sub(r'[~().,!?;:"-]', ' ', s)
    return re.sub(r'\s+', ' ', s).strip()


def bk_key(t):
    return 'bk' + re.sub(r'[^a-z0-9]+', '_', bk_norm(t))


def bk_p(s):
    return str(s).replace('**', '')


def bk_ctx(w, B, t):
    ws = [x for x in bk_norm(t).split(' ') if len(x) > 2 and not re.match(r'^(the|that|to|be|and|off|out|for|with)$', x)]
    st = lambda x: x[:max(3, len(x) - 2)]
    ko = [x.get('ko') or '' for x in w.get('sentences') or [] if not x.get('isTitle')]
    L, n = [], 0
    for s in [s for par in B.get('enText') or [] for s in par]:
        L.append((bk_p(s), ko[n] if n < len(ko) else '')); n += 1
    L += [(bk_p(d[1]), d[2]) for d in B.get('dialogue') or [] if len(d) > 2]
    L += [(bk_p(e[0]), e[1]) for p in B.get('patterns') or [] for e in p.get('ex') or [] if len(e) > 1]
    L += [(bk_p(c[2]), c[0]) for c in B.get('comp') or [] if len(c) > 2]
    L += [(bk_p(e[0]), e[1]) for e in (B.get('tip') or {}).get('ex') or []]
    for e, k in L:
        if ws and all(st(x) in e.lower() for x in ws):
            return {'en': e, 'ko': k}
    first = bk_p(B['enText'][0][0]) if B.get('enText') and B['enText'][0] else B.get('en', '')
    return {'en': f"{first} (교재 {B.get('lesson', '')}과 \"{B.get('en', '')}\"의 브레인스토밍 단어 '{t}' — 이 주제에서 쓰는 말로 설명)",
            'ko': f"{B.get('ko', '')} — {(B.get('koText') or [''])[0].split('. ')[0]}."}


def book_todo(weeks):
    out = []
    books = {}
    bdir = os.path.join(ROOT, 'data', 'book')
    if os.path.isdir(bdir):
        for fn in sorted(os.listdir(bdir)):
            if fn.endswith('.json'):
                books[fn[:-5]] = json.load(open(os.path.join(bdir, fn), encoding='utf-8'))
    for wid, w in weeks.items():   # 앱에서 교재 사진으로 올린 교재가 우선
        if isinstance(w, dict) and isinstance(w.get('book'), dict):
            books[wid] = w['book']
    for wid, B in sorted(books.items()):
        w = weeks.get(wid)
        if not isinstance(w, dict):
            continue
        if B.get('type') == 'gtv':   # 귀트영: PART 1~3 본문·KEY PHRASES를 입트영 모양으로
            ps = [p for p in B.get('parts') or [] if p.get('en')]
            B = {**B, 'enText': [p['en'] for p in ps], 'koText': [' '.join(p.get('ko') or []) for p in ps],
                 'keys': [k for p in ps for k in p.get('keys') or []] + list(B.get('preview') or [])}
        B = {'enText': [], 'dialogue': [], 'patterns': [], 'comp': [], 'koText': [''], 'keys': [], 'dkeys': [], 'brain': [], 'lesson': '', 'en': '', 'ko': '', **B}
        B['tip'] = B.get('tip') or {'w': '', 'ex': []}
        voc = {bk_norm(v.get('t')) for s in w.get('sentences') or [] for v in s.get('vocab') or []}
        have = w.get('bookDet') or {}
        seen = set()
        for t, m in list(B.get('keys', [])) + list(B.get('dkeys', [])) + list(B.get('brain', [])) + ([[B['tip']['w'], B['tip'].get('sub', '')]] if B['tip'].get('w') else []):
            k = bk_key(t)
            if bk_norm(t) in voc or k in seen or (have.get(k) or {}).get('usage'):
                continue
            seen.add(k)
            out.append((wid, B, t, m, k))
    return out


def make_book(url, weeks, jobs):
    ex = example()
    pend = {}

    def save():
        if not pend:
            return
        fresh = call(url, 'getWeeks') or {}
        for wid, items in pend.items():
            bd = dict((fresh.get(wid) or {}).get('bookDet') or {})
            for k, d in items.items():
                if not (bd.get(k) or {}).get('usage'):
                    bd[k] = d
            call(url, 'saveWeek', wid, {'bookDet': bd}, True)
            print(f'  → {wid} 교재 설명 {len(items)}개 저장 (모두 {len(bd)}개)')
        pend.clear()

    n = 0
    for wid, B, t, m, k in jobs:
        t0 = time.time()
        try:
            c = bk_ctx(weeks[wid], B, t)
            d = norm(call(url, 'aiJson', prompt(c, {'t': t, 'm': m}, ex)))
            if not good(d):
                d2 = norm(call(url, 'aiJson', prompt(c, {'t': t, 'm': m}, ex) + '\n\n[주의] 직전 답에서 빠진 항목이 있었다. 모든 항목을 채워 다시 답한다.'))
                d = d2 if good(d2) else d
        except Exception as e:
            print(f'  교재 {t}: 실패 {e}')
            if 'rate_limited' in str(e):
                break
            continue
        if not (d['core'] and d['usage']):
            print(f'  교재 {t}: 내용 부족, 건너뜀'); continue
        pend.setdefault(wid, {})[k] = d; n += 1
        print(f'  교재 {t}: 완료 ({time.time() - t0:.0f}초)')
        if sum(len(x) for x in pend.values()) >= 5:
            save()
    save()
    return n

# ---------- 🇬🇧 영어 메뉴용 '자세히': 영영사전(학습자 사전) 방식의 영어 설명을 주차의 detEn 에 저장 ----------
#  키는 앱과 같음: 문장 단어 '문장번호-단어번호', 교재 단어 bookDet 의 키
def prompt_en(s, v):
    return f"""You are an experienced ESL teacher writing an entry in a learner's English-English dictionary (in the spirit of Oxford Learner's, Cambridge and Longman learner dictionaries, but entirely in your own words) for an intermediate adult learner who is memorizing the passage sentence below.

[Passage sentence] {s.get('en', '')}
[Expression to explain] {v.get('t', '')}
[Short Korean gloss, for your reference only] {v.get('m', '')}

Rules
- Write everything in clear, simple English (CEFR B1 defining vocabulary). No Korean at all.
- Fill every field: pos, short, forms, core, usage, examples, similar, tip, etym, senses.
- pos: part of speech, short (e.g. "noun", "verb (transitive)", "phrasal verb (verb + adverb)", "idiom", "grammar pattern").
- short: a dictionary-style gloss of 3-10 words for the meaning used in the passage.
- forms: 2-4 word-family forms [{{"p":"verb","w":"motivate","m":"to make someone want to do something"}}]; leave out the expression itself; include irregular past forms of a verb as {{"p":"past / past participle","w":"went / gone","m":""}}; [] if none.
- core: a learner's-dictionary definition of the meaning used in the passage, plus when people typically use it, in 2 sentences.
- usage: how it works in THIS passage sentence: quote part of the sentence in single quotes and explain the structure and meaning, in 2 sentences.
- examples: 3 short, natural example sentences from daily life or work [{{"en":"..."}}].
- similar: up to 3 similar expressions [{{"t":"...","m":"meaning and how it differs (nuance, formality, usage) in 1-2 sentences"}}].
- tip: a memory tip and a common learner mistake, in 2 sentences.
- etym: word origin in 1-2 sentences (roots and original meaning); empty string if unsure.
- senses: 1-3 OTHER meanings of the expression or its key word [{{"m":"definition","en":"short example"}}]; exclude the passage meaning; [] if none.
Answer with one JSON object only."""


def norm_en(d):
    if isinstance(d, list):
        d = d[0] if d else {}
    if not isinstance(d, dict):
        return {}
    st = lambda x: str(x or '').strip()
    o = {'pos': st(d.get('pos')), 'short': st(d.get('short')), 'core': st(d.get('core')), 'usage': st(d.get('usage')), 'tip': st(d.get('tip')), 'etym': st(d.get('etym')),
         'examples': [{'en': st(x.get('en')), 'ko': ''} for x in (d.get('examples') or [])[:3] if isinstance(x, dict) and x.get('en')],
         'similar': [{'t': st(x.get('t')), 'm': st(x.get('m'))} for x in (d.get('similar') or [])[:3] if isinstance(x, dict) and x.get('t')],
         'forms': [{'p': st(x.get('p')), 'w': st(x.get('w')), 'm': st(x.get('m'))} for x in (d.get('forms') or [])[:5] if isinstance(x, dict) and x.get('w')],
         'senses': [{'m': st(x.get('m')), 'en': st(x.get('en')), 'ko': ''} for x in (d.get('senses') or [])[:3] if isinstance(x, dict) and x.get('m')],
         'lang': 'en'}
    return o


def good_en(d):
    hangul = re.compile(r'[가-힣]')
    txt = json.dumps(d, ensure_ascii=False)
    return len(d.get('core', '')) >= 20 and len(d.get('usage', '')) >= 20 and len(d.get('examples') or []) >= 2 and not hangul.search(txt)


def en_todo(weeks):
    since = (datetime.date.today() - datetime.timedelta(days=14)).isoformat()
    out = []
    for wid, w in sorted(weeks.items(), reverse=True):
        if not isinstance(w, dict) or wid < since:
            continue
        have = w.get('detEn') or {}
        for i, s in enumerate(w.get('sentences') or []):
            for j, v in enumerate(s.get('vocab') or []):
                k = f'{i}-{j}'
                if v.get('t') and k not in have:
                    out.append((wid, k, s, v))
        B = w.get('book') if isinstance(w.get('book'), dict) else None
        if B is None:
            try:
                B = json.load(open(os.path.join(ROOT, 'data', 'book', wid + '.json'), encoding='utf-8'))
            except Exception:
                B = None
        if B:
            if B.get('type') == 'gtv':
                ps = [p for p in B.get('parts') or [] if p.get('en')]
                B = {**B, 'enText': [p['en'] for p in ps], 'koText': [' '.join(p.get('ko') or []) for p in ps]}
            vt = {bk_norm(v.get('t', '')) for s in w.get('sentences') or [] for v in s.get('vocab') or []}
            for t, m in book_terms_all(B):
                k = bk_key(t)
                if k not in have and bk_norm(t) not in vt:   # 문장 단어와 같은 말은 문장 단어 설명을 씀
                    out.append((wid, k, bk_ctx(w, B, t), {'t': t, 'm': m}))
    today = datetime.date.today().isoformat()
    cur = max([x[0] for x in out if x[0] <= today] or [''])
    out.sort(key=lambda x: (x[0] != cur, x[0] < today, x[0]))   # 이번 주 먼저, 그다음 다음 주
    seen, res = set(), []
    for x in out:
        if (x[0], x[1]) not in seen:
            seen.add((x[0], x[1])); res.append(x)
    return res


def book_terms_all(B):
    L = list(B.get('brain') or []) + list(B.get('keys') or []) + list(B.get('dkeys') or []) + list(B.get('preview') or [])
    for p in B.get('parts') or []:
        L += list(p.get('keys') or [])
    L += [[p.get('p'), p.get('ko', '')] for p in B.get('patterns') or [] if isinstance(p, dict) and p.get('p')]
    return [(x[0], x[1] if len(x) > 1 else '') for x in L if isinstance(x, (list, tuple)) and x and x[0]]


def make_en(url, jobs):
    pend = {}
    def save():
        if not pend:
            return
        fresh = call(url, 'getWeeks') or {}
        for wid, add in pend.items():
            cur = dict((fresh.get(wid) or {}).get('detEn') or {})
            cur.update({k: v for k, v in add.items() if k not in cur})
            call(url, 'saveWeek', wid, {'detEn': cur}, True)
            print(f'  → {wid} 영어 설명 {len(add)}개 저장')
        pend.clear()
    n = 0
    for wid, k, s, v in jobs:
        try:
            d = norm_en(call(url, 'aiJson', prompt_en(s, v)))
            if not good_en(d):
                d2 = norm_en(call(url, 'aiJson', prompt_en(s, v) + '\n\n[Note] Your last answer missed some fields or contained Korean. Fill every field, in English only.'))
                d = d2 if good_en(d2) else d
        except Exception as e:
            print(f'  {wid} {v.get("t")}: 실패 {e}')
            if 'rate_limited' in str(e):
                break
            continue
        if not (d.get('core') and d.get('usage')):
            continue
        pend.setdefault(wid, {})[k] = d; n += 1
        print(f'  {wid} {k} {v.get("t")}: 영어 설명 완료')
        if sum(len(x) for x in pend.values()) >= 8:
            save()
    save()
    return n


def main():
    sys.stdout.reconfigure(line_buffering=True)
    url = api_url()
    if not url or not url.startswith('https://'):
        print('서버 주소 없음'); return
    weeks = call(url, 'getWeeks') or {}
    jobs = todo(weeks)
    qjobs = quiz_todo(weeks)
    print(f'설명이 없는 단어·숙어 {len(jobs)}개 (이번에 최대 {MAX_PER_RUN}개), 퀴즈가 없는 설명 {len(qjobs)}개')
    bjobs = book_todo(weeks)
    print(f'교재 보기 설명이 없는 표현 {len(bjobs)}개')
    if '--plan' in sys.argv:
        return
    if bjobs:
        make_book(url, weeks, bjobs[:40])
    if qjobs:
        make_quizzes(url, weeks, qjobs[:40])
    gjobs = gloss_todo(weeks)
    print(f'단어 뜻이 없는 문장 {len(gjobs)}개')
    if gjobs:
        make_gloss(url, weeks, gjobs[:int(os.environ.get('MAX_GLOSS', '30'))])
    wjobs = winfo_todo(weeks)
    print(f'품사·어원이 없는 설명 {len(wjobs)}개')
    if wjobs:
        make_winfo(url, weeks, wjobs[:60])
    ejobs = en_todo(weeks)
    print(f'영어 메뉴용 설명이 없는 표현 {len(ejobs)}개')
    if ejobs and '--no-en' not in sys.argv:
        make_en(url, ejobs[:int(os.environ.get('MAX_EN', '25'))])
    if not jobs:
        return
    ex = example()
    made, pend = 0, {}
    for wid, i, j in jobs[:MAX_PER_RUN]:
        s = weeks[wid]['sentences'][i]; v = s['vocab'][j]
        t0 = time.time()
        try:
            d = norm(call(url, 'aiJson', prompt(s, v, ex)))
            if not good(d):
                d2 = norm(call(url, 'aiJson', prompt(s, v, ex) + '\n\n[주의] 직전 답에서 빠진 항목이 있었다. 모든 항목을 채워 다시 답한다.'))
                d = d2 if good(d2) else d
        except Exception as e:
            print(f'  {wid} {v.get("t")}: 실패 {e}')
            if 'rate_limited' in str(e):
                break
            continue
        if not (d['core'] and d['usage']):
            print(f'  {wid} {v.get("t")}: 내용 부족, 건너뜀'); continue
        pend[(wid, i, j)] = (v.get('t'), d)
        print(f'  {wid} #{i} {v.get("t")}: 완료 ({time.time() - t0:.0f}초)')
        if len(pend) >= 5:
            made += flush(url, pend)
    made += flush(url, pend)
    print(f'설명 {made}개 저장')


if __name__ == '__main__':
    main()
