"""(임시 · 읽기만) 실제 사이트에서 최근 주차의 교재 상태 확인 — 닉네임 입력 없이 주차 자료만 읽음"""
import json, time
from playwright.sync_api import sync_playwright
out = {}
with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': 412, 'height': 860})
    ctx.add_init_script("try{localStorage.setItem('nick','홍길동')}catch(e){}")   # 점검용 이름(예전 점검과 같음)
    pg = ctx.new_page()
    pg.goto('https://junkim10293847.github.io/ipteuyoung/?t=%d' % int(time.time()))
    for _ in range(30):
        pg.wait_for_timeout(1000)
        if pg.evaluate("() => (window.__dataSrc==='firestore') && (weeks||[]).length>0"): break
    pg.wait_for_timeout(1500)
    out['weeks'] = pg.evaluate("""() => { try { return (weeks||[]).filter(w=>w.id>='2026-12-14').map(w => ({id:w.id, title:(w.title||'').slice(0,40), book: w.book ? {lesson:w.book.lesson, en:String(w.book.en||'').slice(0,40), pages:w.book.pages, enText:(w.book.enText||[]).length, patterns:(w.book.patterns||[]).length, dialogue:(w.book.dialogue||[]).length, comp:(w.book.comp||[]).length} : null, updated:w.updated})) } catch(e) { return 'ERR '+e } }""")
    out['src'] = pg.evaluate("() => window.__dataSrc || ''")
    out['ver'] = pg.evaluate("() => (document.getElementById('verBtn')||{}).textContent || ''")
    b.close()
txt = json.dumps(out, ensure_ascii=False, indent=1)
open('diag/ai_speed.txt', 'w').write(txt)
print(txt)
