"""새 주차 음성 자동 생성 (GitHub Actions에서 실행)

1) config.js의 Apps Script 주소에서 주차 목록을 받아
2) audio 폴더에 없는 음성(문장 3가지 목소리, 단어·숙어, 한 주 연속 듣기)만 만들고
3) audio/index.json(음성 목록)을 갱신합니다. 화면은 이 목록을 보고 음성을 자동으로 붙입니다.

  python scripts/gen_audio.py --plan   # 만들 개수만 계산 (모델 설치 전 빠른 확인)
  python scripts/gen_audio.py          # 실제 생성
"""
import json, os, re, subprocess, sys, urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
AUDIO = os.path.join(ROOT, 'audio')
SLOW = 0.8
import datetime as _dt
SLOW_FROM = (_dt.date.today() - _dt.timedelta(days=14)).isoformat()   # 최근 2주 주차부터 느린 음성 생성
VOICE = {'af': 'af_heart', 'am': 'am_michael', 'bf': 'bf_emma'}
PRAISE = {'praise-1.mp3': 'Perfect!', 'praise-2.mp3': 'Excellent!', 'praise-3.mp3': 'Awesome! You nailed it!',
          'praise-4.mp3': 'Wonderful!', 'praise-5.mp3': 'Great job!', 'praise-6.mp3': 'Fantastic!',
          'praise-7.mp3': 'Brilliant! Well done!', 'praise-8.mp3': 'Amazing!',
          'praise-fire.mp3': "Wow, you're on fire!", 'praise-close.mp3': 'So close! Almost perfect!',
          'praise-week.mp3': 'Congratulations! You memorized the whole passage. Amazing work!'}


def api_url():
    src = open(os.path.join(ROOT, 'config.js'), encoding='utf-8').read()
    m = re.search(r'api\s*:\s*["\']([^"\']+)["\']', src)
    url = m and m.group(1)
    if not url or not url.startswith('https://'):
        print('config.js에 Apps Script 주소가 아직 없습니다. 건너뜁니다.')
        return None
    return url


def get_weeks(url):
    if os.environ.get('WEEKS_JSON'):
        return json.load(open(os.environ['WEEKS_JSON'], encoding='utf-8'))
    if os.environ.get('FIREBASE_SERVICE_ACCOUNT', '').strip():   # Firestore로 옮긴 뒤
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import store
        return store.get_weeks()
    req = urllib.request.Request(url + ('&' if '?' in url else '?') + 'fn=getWeeks', headers={'User-Agent': 'ipteuyoung-audio'})
    import time
    last = None
    for t in range(4):                      # 구글 서버가 잠깐 응답하지 않을 때 대비해 다시 시도
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                j = json.loads(r.read().decode('utf-8'))
            break
        except Exception as e:
            last = e
            print(f'주차 목록 받기 실패({t + 1}/4): {e}')
            time.sleep(10 * (t + 1))
    else:
        print('서버가 응답하지 않아 이번 확인은 건너뜁니다. 15분 뒤 다시 확인합니다.')
        return None
    if j.get('err'):
        raise SystemExit('Apps Script 오류: ' + j['err'])
    return j.get('res') or {}


def clean(t):
    t = str(t or '')
    x = re.sub(r'\(.*?\)', '', t); x = re.sub(r'[가-힣~]+', '', x); x = re.sub(r'\+.*$', '', x).strip()
    return x or t


def book_terms(wid, w):
    """교재 파일(data/book/<주차>.json) 또는 앱에서 올린 교재(w.book)에 나오는 단어·숙어"""
    B = w.get('book') if isinstance(w.get('book'), dict) else None
    if B is None:
        p = os.path.join(os.path.dirname(AUDIO), 'data', 'book', wid + '.json')
        try:
            B = json.load(open(p, encoding='utf-8'))
        except Exception:
            return []
    L = list(B.get('brain') or []) + list(B.get('keys') or []) + list(B.get('dkeys') or []) + list(B.get('preview') or [])
    for p in B.get('parts') or []:
        L += list(p.get('keys') or [])
    out = [x[0] for x in L if isinstance(x, (list, tuple)) and x and x[0]]
    out += [p.get('p') for p in B.get('patterns') or [] if isinstance(p, dict) and p.get('p')]
    seen, res = set(), []
    for t in out:
        k = vkey(t)
        if k != 'x' and k not in seen:
            seen.add(k); res.append(t)
    return res


def book_lines(wid, w):
    """교재 보기에서 🔊로 읽는 문장 — 화면(app.js bkSay)과 같은 글자로"""
    B = w.get('book') if isinstance(w.get('book'), dict) else None
    if B is None:
        try:
            B = json.load(open(os.path.join(os.path.dirname(AUDIO), 'data', 'book', wid + '.json'), encoding='utf-8'))
        except Exception:
            return []
    P = lambda s: str(s or '').replace('**', '').strip()
    ALL = ('af', 'am', 'bf')
    out = [(P(q), ALL) for q in B.get('questions') or []]
    for p in B.get('patterns') or []:
        if not isinstance(p, dict):
            continue
        out += [(P((p.get('q') or {}).get('blank')), ALL)] + [(P(e[0]), ALL) for e in p.get('ex') or [] if e]
    out += [(P(c[2]), ALL) for c in B.get('comp') or [] if len(c) > 2]
    out += [(P(e[0]), ALL) for e in (B.get('tip') or {}).get('ex') or [] if e]
    out += [(P(d[1]), ('am',) if d[0] == 'B' else ('af',)) for d in B.get('dialogue') or [] if len(d) > 1]
    return [(t, v) for t, v in out if t]


def vkey(t):
    return re.sub(r'[^a-z0-9]+', '-', clean(t).lower()).strip('-') or 'x'


TEXTS = os.path.join(AUDIO, 'texts.json')
LONGMAP = os.path.join(AUDIO, 'longmap.json')   # 연속 듣기 파일 안에서 문장마다 몇 초인지(화면이 지금 읽는 문장을 정확히 표시)
ALL_LONGS = []
DLG_VOICE = {'mona': 'bf_isabella', 'pearl': 'af_bella', 'vincent': 'am_michael', 'rembrandt': 'bm_lewis', 'ermine': 'bf_emma',
             'milkmaid': 'af_nicole', 'castiglione': 'bm_george', 'blueboy': 'am_adam',
             'lebrun': 'bf_lily', 'samary': 'af_sarah', 'roulin': 'am_eric', 'cavalier': 'bm_daniel', 'cassatt': 'af_heart', 'armand': 'am_liam'}


def fnv(s):
    """화면(index.html)의 fnv와 같은 32비트 FNV-1a — 대화 음성 파일 이름"""
    h = 0x811c9dc5
    for b in s.encode('utf-8'):
        h ^= b
        h = (h * 0x01000193) & 0xffffffff
    return f'{h:08x}'


def load_longmap():
    try:
        return json.load(open(LONGMAP, encoding='utf-8'))
    except Exception:
        return {}


def longmap_missing(have):
    lm = load_longmap()
    return [ln for ln, src in ALL_LONGS if ln in have and lm.get(ln, {}).get('sig') != '|'.join(src)]


def dur(path):
    r = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path],
                       capture_output=True, text=True)
    try:
        return round(float(r.stdout.strip()), 3)
    except ValueError:
        return 0.0


def update_longmap():
    lm, changed = load_longmap(), False
    for ln, src in ALL_LONGS:
        sig = '|'.join(src)
        if not os.path.exists(os.path.join(AUDIO, ln)) or lm.get(ln, {}).get('sig') == sig:
            continue
        files = [os.path.join(AUDIO, n) for n in src]
        if not all(os.path.exists(f) for f in files):
            continue
        lm[ln] = {'sig': sig, 'd': [dur(f) for f in files], 'total': dur(os.path.join(AUDIO, ln))}
        changed = True
    if changed:
        json.dump(lm, open(LONGMAP, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'), sort_keys=True)
        print('연속 듣기 문장 시간표 갱신')
WEEKS = os.path.join(os.path.dirname(AUDIO), 'data', 'weeks.json')


def save_weeks(weeks):
    """화면이 바로 열리도록 주차 목록을 이 사이트(GitHub Pages)에 정적 파일로도 둠. 바뀐 경우에만 씀"""
    os.makedirs(os.path.dirname(WEEKS), exist_ok=True)
    new = json.dumps(weeks, ensure_ascii=False, separators=(',', ':'), sort_keys=True)
    old = open(WEEKS, encoding='utf-8').read() if os.path.exists(WEEKS) else ''
    if new != old:
        open(WEEKS, 'w', encoding='utf-8').write(new)
        return True
    return False


def load_texts():
    try:
        return json.load(open(TEXTS, encoding='utf-8'))
    except Exception:
        return {}


def save_texts(t):
    new = json.dumps(t, ensure_ascii=False, sort_keys=True, indent=0)
    old = open(TEXTS, encoding='utf-8').read() if os.path.exists(TEXTS) else ''
    if new != old:
        open(TEXTS, 'w', encoding='utf-8').write(new)
        return True
    return False


ACR = re.compile(r'\b(?:[A-Za-z]\.){2,}|\b(?:Mrs?|Ms|Dr|St|vs|etc|No)\.|\be\.g\.|\bi\.e\.')
SAY_V = ' ⟨say1⟩'  # 약어 읽기 방식을 고친 판: 이 표시가 없는 예전 음성은 다시 만듦


def tkey(t):
    """texts.json 에 남길 값: 약어가 들어간 문장은 읽기 방식 판 번호를 붙여, 읽기 규칙이 바뀌면 다시 만들게 함"""
    return t + SAY_V if ACR.search(t or '') else t


ENGINE = 'k1-fp32-misaki'   # 음성 엔진 판 기록 (이미 만든 예전 음성은 다시 만들지 않고, 새로 만드는 음성부터 이 엔진 사용)
ENGINE_F = os.path.join(AUDIO, 'engine.json')


def load_engine():
    try:
        d = json.load(open(ENGINE_F, encoding='utf-8'))
        return set(d.get('files', [])) if d.get('engine') == ENGINE else set()
    except Exception:
        return set()


NEWV = None


def plan(weeks, have, texts=None):
    """화면이 찾을 음성 파일 중 없거나, 같은 이름인데 문장이 바뀐 것(같은 날짜에 새 지문을 올린 경우)을 고름.
    texts.json 에 파일별로 어떤 문장을 읽었는지 기록해 두고 비교함"""
    texts = {} if texts is None else texts
    jobs, longs = {}, []
    def stale(n, text):
        if n not in have:
            return False
        if ACR.search(text or ''):  # 약어 문장: 새 읽기 방식으로 만든 기록이 없으면 다시 만듦
            return texts.get(n) != tkey(text)
        return texts.get(n) not in (None, text)
    name = lambda path, default: os.path.basename(path) if path else default
    for wid, w in sorted(weeks.items()):
        if not isinstance(w, dict) or not w.get('sentences'):
            continue
        wk = 'w' + re.sub(r'\D', '', wid)
        src = []
        for i, s in enumerate(w['sentences']):
            en = (s.get('en') or '').strip()
            if not en:
                continue
            p = f'{i:02d}'
            alt = s.get('alt') or {}
            main = name(s.get('audio'), f'{wk}-s{p}.mp3')
            src.append(main)
            for n, v in ((main, 'af'), (name(alt.get('am'), f'{wk}-m-s{p}.mp3'), 'am'), (name(alt.get('bf'), f'{wk}-b-s{p}.mp3'), 'bf')):
                if n not in have or stale(n, en):
                    jobs[n] = (en, v)
                elif n not in texts:
                    texts[n] = tkey(en)
                # 🐢 천천히: 브라우저로 느리게 틀면 소리가 깨지므로, 처음부터 느린 속도(0.8)로 읽은 파일을 따로 만듦
                sn = n[:-4] + '-slow.mp3'
                if wid < SLOW_FROM and sn not in have:   # 지난 주차는 느린 음성을 새로 만들지 않음
                    continue
                if sn not in have or stale(sn, en) or n in jobs:
                    jobs[sn] = (en, v, SLOW)
                elif sn not in texts:
                    texts[sn] = tkey(en)
            for vc in s.get('vocab') or []:
                n = name(vc.get('audio'), f'v-{vkey(vc.get("t"))}.mp3')
                t = clean(vc.get('t'))
                if n not in have or stale(n, t):
                    jobs[n] = (t, 'af')
                elif n not in texts:
                    texts[n] = tkey(t)
                for v2 in ('am', 'bf'):   # 목소리 고르기(미국 남자·영국 여자)를 단어 발음에도
                    n2 = f'v-{vkey(vc.get("t"))}-{v2}.mp3'
                    if n2 not in have and n2 not in jobs:
                        jobs[n2] = (t, v2)
        # 📘 교재 그대로 보기의 단어(브레인스토밍·KEY EXPRESSIONS·패턴·귀트영 KEY PHRASES)도 원어민 음성으로
        #    (없으면 휴대폰 기계 음성으로 읽어서, 처음 누를 때와 다시 누를 때 소리 크기가 달랐음)
        for t in book_terms(wid, w):
            for v2 in ('af', 'am', 'bf'):
                n = f'v-{vkey(t)}.mp3' if v2 == 'af' else f'v-{vkey(t)}-{v2}.mp3'
                if n not in have and n not in jobs:
                    jobs[n] = (clean(t), v2)
        # 📘 교재 문장(스터디 질문·패턴 예문·대화·영작 정답·팁 예문): 대화는 A 여자·B 남자, 나머지는 고른 목소리
        for text, vs in book_lines(wid, w):
            for v2 in vs:
                n = 'b-' + fnv(v2 + '|' + text) + '.mp3'
                if n not in have and n not in jobs:
                    jobs[n] = (text, v2)
        dlg = w.get('dlg') or {}          # 🎭 그림 속 대화: 인물마다 다른 목소리
        cast = {'a': DLG_VOICE.get(dlg.get('a'), 'af_bella'), 'b': DLG_VOICE.get(dlg.get('b'), 'am_michael')}
        for ln_ in dlg.get('lines') or []:
            en = (ln_.get('en') or '').strip()
            if not en:
                continue
            v = cast.get(ln_.get('who'), 'af_heart')
            n = 'd-' + fnv(v + '|' + en) + '.mp3'
            if n not in have or stale(n, en):
                jobs[n] = (en, v)
        ln = name(w.get('longAudio'), f'{wk}-long2.mp3')
        sig = '|'.join(src)
        if src:
            ALL_LONGS.append((ln, src))
        if src and (ln not in have or any(n in jobs for n in src) or stale(ln, sig)):
            longs.append((ln, src))
        elif src and ln not in texts:
            texts[ln] = sig
    return jobs, longs


def write_index():
    names = sorted(f for f in os.listdir(AUDIO) if f.endswith('.mp3'))
    path = os.path.join(AUDIO, 'index.json')
    new = json.dumps(names, ensure_ascii=False, separators=(',', ':'))
    old = open(path, encoding='utf-8').read() if os.path.exists(path) else ''
    if new != old:
        open(path, 'w', encoding='utf-8').write(new)
        return True
    return False


def out(key, val):
    if os.environ.get('GITHUB_OUTPUT'):
        with open(os.environ['GITHUB_OUTPUT'], 'a') as f:
            f.write(f'{key}={val}\n')


def main():
    sys.stdout.reconfigure(line_buffering=True)  # GitHub 화면에 진행 상황이 실시간으로 보이게
    os.makedirs(AUDIO, exist_ok=True)
    url = api_url()
    if not url and not os.environ.get('WEEKS_JSON'):
        out('todo', 0); return
    weeks = get_weeks(url)
    if weeks is None:
        out('todo', 0); return
    if '--plan' in sys.argv and not os.environ.get('WEEKS_JSON') and weeks and save_weeks(weeks):
        out('data', 1)
    have = set(os.listdir(AUDIO))
    texts = load_texts()
    global NEWV
    NEWV = load_engine()
    jobs, longs = plan(weeks, have, texts)
    # 써보기 완벽할 때 들려줄 칭찬 음성 (미국 여성 목소리, 한 번만 만듦)
    for n, t in PRAISE.items():
        if n not in have:
            jobs[n] = (t, 'af')
    todo = len(jobs) + len(longs)
    print(f'만들 음성 {len(jobs)}개, 연속 듣기 {len(longs)}개')
    out('todo', todo)
    if '--plan' in sys.argv:
        if not todo and (write_index() | save_texts(texts) | bool(longmap_missing(have))):
            out('todo', 1)
        return
    sys.path.insert(0, os.path.dirname(__file__))
    from tts import synth, save_mp3
    GEN = set()
    import time
    t0, budget = time.time(), int(os.environ.get('MAX_SEC', '5400'))
    wk = lambda n: (re.search(r'w(\d{8})', n) or re.search(r'(\d+)', '0')).group(1)
    order = sorted(jobs.items(), key=lambda kv: ('-slow' in kv[0], -int(wk(kv[0]) or 0), kv[0]))   # 보통 속도 → 최근 주차 먼저
    for k, (name, job) in enumerate(order, 1):
        if time.time() - t0 > budget:
            print('시간이 다 되어 나머지는 다음 실행에서 만듭니다'); out('more', 1); break
        text, v = job[0], job[1]
        sp = job[2] if len(job) > 2 else 1.0
        print(f'[{k}/{len(jobs)}] {name}: {text[:60]}')
        save_mp3(synth(text, VOICE.get(v, v), sp), os.path.join(AUDIO, name), 64)
        NEWV.add(name)
        GEN.add(name)
        texts[name] = tkey(text)
        if k % 50 == 0:
            json.dump({'engine': ENGINE, 'files': sorted(NEWV)}, open(ENGINE_F, 'w'))
    json.dump({'engine': ENGINE, 'files': sorted(NEWV)}, open(ENGINE_F, 'w'))
    for ln, src in longs:
        GEN.add(ln)
        files = [os.path.join(AUDIO, n) for n in src if os.path.exists(os.path.join(AUDIO, n))]
        if len(files) != len(src):
            print('연속 듣기 건너뜀(문장 음성 부족):', ln); continue
        lst = os.path.join(AUDIO, '_list.txt')
        with open(lst, 'w') as f:
            for p in files:
                f.write(f"file '{p}'\n")
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', lst,
                        '-ar', '24000', '-ac', '1', '-b:a', '64k', os.path.join(AUDIO, ln)], check=True)
        os.remove(lst)
        texts[ln] = '|'.join(src)
        NEWV.add(ln)
        print('연속 듣기:', ln)
    json.dump({'engine': ENGINE, 'files': sorted(NEWV)}, open(ENGINE_F, 'w'))
    save_texts(texts)
    # 새로 만든 파일은 앞 무음을 이미 잘라 두므로, 예전 '앞 무음 건너뛰기' 값(audio/lead.json)에서 뺌
    lf = os.path.join(AUDIO, 'lead.json')
    if GEN and os.path.exists(lf):
        ld = json.load(open(lf)); n0 = len(ld)
        for n in GEN: ld.pop(n, None)
        if len(ld) != n0: json.dump(ld, open(lf, 'w'), separators=(',', ':'))
    update_longmap()
    write_index()


if __name__ == '__main__':
    main()
