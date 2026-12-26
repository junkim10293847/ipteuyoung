"""글꼴을 앱 안에 담기: 구글 글꼴(Noto Sans KR·Fraunces)을 fonts/ 에 받아 두고 fonts/fonts.css 를 만듦
   → 휴대폰이 글꼴을 앱과 함께 저장해 두어, 열 때마다 기본 글꼴 → 웹 글꼴로 바뀌며 화면이 흔들리던 문제를 없앰
   font-display: optional — 0.1초 안에 준비되면 처음부터 그 글꼴로, 아니면 이번에는 기본 글꼴로 끝까지(중간에 안 바뀜)"""
import hashlib, os, re, urllib.request
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'fonts')
URL = ('https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,700'
       '&family=Noto+Sans+KR:wght@400;500;700&display=optional')
UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': UA}), timeout=60).read()
os.makedirs(OUT, exist_ok=True)
css = get(URL).decode('utf-8')
urls = sorted(set(re.findall(r'url\((https://[^)]+\.woff2)\)', css)))
print('글꼴 조각', len(urls))
keep = set()
for u in urls:
    n = hashlib.sha1(u.encode()).hexdigest()[:12] + '.woff2'
    keep.add(n)
    p = os.path.join(OUT, n)
    if not os.path.exists(p):
        open(p, 'wb').write(get(u))
    css = css.replace(u, n)
css = css.replace('font-display: swap', 'font-display: optional')
open(os.path.join(OUT, 'fonts.css'), 'w', encoding='utf-8').write('/* scripts/fetch_fonts.py 로 만든 파일 — 직접 고치지 말 것 */\n' + css)
for f in os.listdir(OUT):
    if f.endswith('.woff2') and f not in keep:
        os.remove(os.path.join(OUT, f))
print('완료', sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT)) // 1024, 'KB')
