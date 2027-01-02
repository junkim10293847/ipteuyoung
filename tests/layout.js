/* 배포 전 화면 모양 점검 — 고친 곳 때문에 '기존에 잘 되던 화면'이 깨지지 않았는지
   좁은 화면(폴드 바깥 373) · 일반(412) · 넓은 화면(820) × 보통 글씨 · 큰 글씨(휴대폰 글자 크기 키움) × 키보드 내림·올림 에서
   - 버튼 글씨가 버튼 가운데에 있는지(위·아래로 밀리지 않았는지), 버튼 밖으로 삐져나가지 않는지
   - 제목이 한 글자씩 세로로 쪼개지지 않는지
   - 화면이 옆으로 밀리지 않는지(가로 넘침)
   실행: node tests/layout.js [포트]  — 하나라도 깨지면 종료 코드 1 → 사이트에 올리지 않음 */
const {chromium}=require('playwright');const fs=require('fs');const path=require('path');
const ROOT=path.join(__dirname,'..');const PORT=process.argv[2]||8765;
const weeks=JSON.parse(fs.readFileSync(path.join(ROOT,'data/weeks.json'),'utf8'));
const WID=Object.keys(weeks).filter(k=>/^\d{4}-\d{2}-\d{2}$/.test(k)).sort().pop();
const hasBook=fs.existsSync(path.join(ROOT,'data/book/'+WID+'.json'))||!!weeks[WID].book;
const TWB=Object.keys(weeks).filter(k=>/^\d{4}-\d{2}-\d{2}$/.test(k)&&weeks[k].prog!=='gtv'&&(fs.existsSync(path.join(ROOT,'data/book/'+k+'.json'))||weeks[k].book)).sort().pop();   /* 교재가 있는 최근 입트영 주차 */
let failed=0;const out=[];
/* 스타일 주석(별표 주석)이 닫히지 않으면 그 뒤 화면 규칙이 통째로 꺼짐 (v304에서 아이패드 가로 나란히 보기가 꺼졌던 원인) */
{const h=fs.readFileSync(path.join(ROOT,'index.html'),'utf8');let bad=0;
 for(const m of h.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)){const css=m[1],base=m.index+m[0].indexOf(css);let i=0;
   while((i=css.indexOf('/*',i))>=0){const j=css.indexOf('*/',i+2),k=css.indexOf('/*',i+2);if(j<0||(k>=0&&k<j)){bad++;out.push(`❌ 스타일 주석이 닫히지 않음 (index.html ${h.slice(0,base+i).split('\n').length}번째 줄) — 뒤쪽 화면 규칙이 꺼짐`);break}i=j+2}}
 if(bad)failed+=bad;else out.push('✅ 스타일 주석 모두 닫힘')}
const check=async(pg,tag)=>{
  const r=await pg.evaluate(()=>{const bad=[];
    const vis=e=>{const s=getComputedStyle(e);const b=e.getBoundingClientRect();return s.display!=='none'&&s.visibility!=='hidden'&&b.width>0&&b.height>0};
    document.querySelectorAll('#main .acts button, .bk-sheet .acts button').forEach(b=>{if(!vis(b))return;
      const R=document.createRange();R.selectNodeContents(b);const t=[...R.getClientRects()].filter(x=>x.width>0);if(!t.length)return;
      const br=b.getBoundingClientRect(),top=Math.min(...t.map(x=>x.top)),bot=Math.max(...t.map(x=>x.bottom));
      const dy=Math.round(((top+bot)/2)-((br.top+br.bottom)/2));
      if(Math.abs(dy)>4||top<br.top-1||bot>br.bottom+1)bad.push(`버튼 '${b.textContent.trim()}' 글씨가 ${dy>0?'아래':'위'}로 ${Math.abs(dy)}px 치우침`)
      const l=Math.min(...t.map(x=>x.left)),rr=Math.max(...t.map(x=>x.right));if(l<br.left-1||rr>br.right+1)bad.push(`버튼 '${b.textContent.trim()}' 글씨가 버튼 밖으로 잘림`);
      if(/^(닫기|Close)$/.test(b.textContent.trim())&&b.closest('.card')&&b.closest('.card').querySelector('.wr'))bad.push('써보기 중인데 숨겨야 할 닫기 버튼이 보임')});
    /* 제목은 늘 한 줄, 부제도 한 줄(글씨를 11px 밑으로 줄여야 할 때만 두 줄 허용 — fit1이 빠짐) */
    const bt=document.getElementById('brandT');if(bt&&vis(bt)){const lh=parseFloat(getComputedStyle(bt).lineHeight)||40;if(bt.getBoundingClientRect().height>lh*1.4)bad.push('제목이 두 줄 이상으로 나뉨')}
    const bs=document.getElementById('brandS');if(bs&&vis(bs)&&bs.classList.contains('fit1')){const lh=parseFloat(getComputedStyle(bs).lineHeight)||parseFloat(getComputedStyle(bs).fontSize)*1.5;if(bs.getBoundingClientRect().height>lh*1.4)bad.push('부제가 두 줄로 나뉨')}
    {const h=document.querySelector('.wrap>.brand');if(h&&vis(h)&&bt&&vis(bt)&&bt.scrollWidth>bt.clientWidth+1)bad.push('제목이 칸 밖으로 넘침')}
    document.querySelectorAll('.bk-ic.go,.bk-ic.mic,.bk-open.on').forEach(b=>{if(!vis(b))return;const c=getComputedStyle(b);if(c.backgroundImage==='none'&&/rgba\(0, 0, 0, 0\)|transparent/.test(c.backgroundColor))bad.push(`교재 버튼 '${b.getAttribute('aria-label')||b.textContent.trim()}' 배경이 사라져 안 보임`)});
    if(document.documentElement.scrollWidth>innerWidth+1)bad.push(`화면이 옆으로 ${document.documentElement.scrollWidth-innerWidth}px 넘침`);
    return bad});
  if(r.length){failed++;out.push(`❌ ${tag}: ${[...new Set(r)].join(' / ')}`)}else out.push(`✅ ${tag}`)};
(async()=>{const b=await chromium.launch();
  for(const W of [373,412,820])for(const big of [false,true]){
    const ctx=await b.newContext({viewport:{width:W,height:860},hasTouch:true,isMobile:W<700});const pg=await ctx.newPage();
    await pg.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({status:200,body:''}));await pg.route(/\.mp3(\?|$)/,r=>r.fulfill({status:404,body:''}));
    await pg.route(/script\.google/,async r=>{let body={};try{body=JSON.parse(r.request().postData()||'{}')}catch(_){}const fn=body.fn;let res=true;
      if(fn==='getWeeks')res=weeks;else if(fn==='getProgress')res={exists:false};else if(fn==='features')res={ai:true,tts:true};r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({res})})});
    await pg.goto(`http://localhost:${PORT}/index.html`);await pg.waitForTimeout(1800);
    if(await pg.isVisible('#gate')){await pg.fill('#gate input','홍길동');await pg.press('#gate input','Enter');await pg.waitForTimeout(1200)}
    if(big)await pg.addStyleTag({content:'html{font-size:21px!important}'});   /* 휴대폰 '글자 크기 크게' 흉내 */
    await pg.evaluate(w=>{curId=w;full()},WID);await pg.waitForTimeout(700);
    await pg.evaluate(()=>{const s=document.querySelector('#kpBox .kpsg-s');if(s)s.click()});await pg.waitForTimeout(400);   /* 한글 전체 글 → 첫 문장 카드 페이지 */
    const tag=`${W}px${big?' 큰 글씨':''}`;
    await check(pg,`${tag} 카드`);
    await pg.click('#list li.card .acts .write').catch(()=>{});await pg.waitForTimeout(300);await check(pg,`${tag} 카드 써보기`);
    await pg.evaluate(()=>document.documentElement.classList.add('kb-up'));await pg.waitForTimeout(150);await check(pg,`${tag} 카드 써보기·키보드`);
    await pg.evaluate(()=>document.documentElement.classList.remove('kb-up'));
    if(TWB){
      await pg.evaluate(()=>{const x=document.querySelector('.wr-x');if(x)x.click()});await pg.waitForTimeout(200);
      await pg.evaluate(w=>{const b=document.querySelector('.kpg-back');if(b)b.click();curId=w;full();scrollTo(0,0)},TWB);await pg.waitForTimeout(600);
      const op=await pg.$('.bk-open');if(op){await op.click();await pg.waitForTimeout(400);await check(pg,`${tag} 교재`);
        const s=await pg.$('.bk-ks');if(s){await pg.evaluate(()=>document.getElementById('bkp1').scrollIntoView());await s.click();await pg.waitForTimeout(400);
          await check(pg,`${tag} 문장 카드 페이지`);
          await pg.click('#list>li.kpg-cur .acts .write').catch(()=>{});await pg.waitForTimeout(300);await check(pg,`${tag} 문장 카드 페이지 써보기`);
          await pg.evaluate(()=>document.documentElement.classList.add('kb-up'));await pg.waitForTimeout(150);await check(pg,`${tag} 문장 카드 페이지 써보기·키보드`);
          /* 채점을 누르면 결과가 화면 안에 보여야 함 */
          const ta=await pg.$('#list>li.kpg-cur .wr textarea');if(ta){await ta.focus();await ta.fill('He would give you a warm smile and only say what needed to be said.');
            await pg.click('#list>li.kpg-cur .acts .wr-check');await pg.evaluate(()=>document.documentElement.classList.remove('kb-up'));await pg.waitForTimeout(1500);
            const v=await pg.evaluate(()=>{const res=document.querySelector('#list>li.kpg-cur .wr-res');if(!res)return 'none';const r=res.getBoundingClientRect(),bar=document.querySelector('.kpg-bar').getBoundingClientRect();return (r.top>=bar.bottom-2&&r.top<innerHeight-30)?'ok':`top=${Math.round(r.top-b.top)} sheet=${Math.round(b.height)}`});
            if(v==='ok')out.push(`✅ ${tag} 문장 카드 페이지 채점 결과 보임`);else{failed++;out.push(`❌ ${tag} 문장 카드 페이지 채점 결과가 안 보임 (${v})`)}}}}}
    await ctx.close()}
  /* 아이패드 모양: 세로·가로 모두 떠 있는 카드가 좌우 가득 */
  const TW=Object.keys(weeks).filter(k=>/^\d{4}-\d{2}-\d{2}$/.test(k)&&weeks[k].prog!=='gtv'&&(fs.existsSync(path.join(ROOT,'data/book/'+k+'.json'))||weeks[k].book)).sort().pop();
  if(TW){for(const [W,H,tag] of [[820,1180,'아이패드 세로'],[1180,820,'아이패드 가로']]){
    const ctx=await b.newContext({viewport:{width:W,height:H},isMobile:true,hasTouch:true});const pg=await ctx.newPage();
    await pg.route(/\.mp3(\?|$)/,r=>r.fulfill({status:404,body:''}));await pg.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({status:200,body:''}));
    await pg.route(/script\.google/,async r=>{let body={};try{body=JSON.parse(r.request().postData()||'{}')}catch(_){}const res=body.fn==='getWeeks'?weeks:body.fn==='getProgress'?{exists:false}:true;r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({res})})});
    await pg.goto(`http://localhost:${PORT}/index.html`);await pg.waitForTimeout(1400);
    if(await pg.isVisible('#nickInput')){await pg.fill('#nickInput','홍길동');await pg.press('#nickInput','Enter');await pg.waitForTimeout(1200)}
    await pg.evaluate(w=>{curId=w;full()},TW);await pg.waitForTimeout(500);await pg.click('.bk-open');await pg.waitForTimeout(500);
    await pg.evaluate(()=>{const e=document.querySelectorAll('.bk-ks')[1]||document.querySelector('.bk-ks');e.scrollIntoView({block:'center'});e.click()});await pg.waitForTimeout(700);
    const r=await pg.evaluate(()=>{const c=document.querySelector('#list>li.kpg-cur');if(!c||!document.documentElement.classList.contains('kpg'))return null;const b=c.getBoundingClientRect(),wr=document.querySelector('.wrap'),cs=getComputedStyle(wr),inner=wr.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight);return {l:Math.round(b.left),r:Math.round(b.right),w:Math.round(b.width),inner:Math.round(inner)}});
    const ok=r&&r.w>=r.inner-24;
    if(ok)out.push(`✅ ${tag} 문장 카드 페이지 좌우 가득 (${r.l}~${r.r})`);else{failed++;out.push(`❌ ${tag} 문장 카드 페이지 모양이 다름 ${JSON.stringify(r)}`)}
    await ctx.close()}}
  /* 폴드 안쪽 화면 · 영어 메뉴 · 제목 글꼴이 더 넓게 그려지는 폰(글꼴·글자 크기 설정) 흉내: 제목·부제 한 줄 */
  for(const [lang,xm] of [['en',false],['ko',false],['en',true]]){const ctx=await b.newContext({viewport:{width:673,height:808},isMobile:true,hasTouch:true});
    await ctx.addInitScript(([lang,xm])=>{try{localStorage.setItem('uiEn',lang==='en'?'true':'false');localStorage.setItem('xmas',xm?'true':'false')}catch(_){}
      document.addEventListener('DOMContentLoaded',()=>{const s=document.createElement('style');s.textContent='html{font-size:20px!important}.brand-t,.brand-s{letter-spacing:.07em}';document.head.appendChild(s)})},[lang,xm]);
    const pg=await ctx.newPage();await pg.route(/\.mp3(\?|$)/,r=>r.fulfill({status:404,body:''}));
    await pg.route(/script\.google/,async r=>{let body={};try{body=JSON.parse(r.request().postData()||'{}')}catch(_){}const res=body.fn==='getWeeks'?weeks:body.fn==='getProgress'?{exists:false}:true;r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({res})})});
    await pg.goto(`http://localhost:${PORT}/index.html`);await pg.waitForTimeout(1600);
    if(await pg.isVisible('#nickInput')){await pg.fill('#nickInput','홍길동');await pg.press('#nickInput','Enter');await pg.waitForTimeout(1200)}
    await pg.waitForTimeout(500);await check(pg,`673px 넓은 제목 글꼴 ${lang==='en'?'영어':'한글'}${xm?' 크리스마스':''}`);await ctx.close()}
  /* 아이패드 화면 움직임: 교재 패턴 빈칸을 눌러도 화면이 들썩이지 않아야 함 (v316)
     아이패드처럼 키보드가 화면 크기는 그대로 두고 보이는 영역만 줄이는 방식을 흉내 냄 */
  if(TW){const ctx=await b.newContext({viewport:{width:820,height:1050},isMobile:true,hasTouch:true});
    await ctx.addInitScript(()=>{const f=new EventTarget();let kb=0;
      Object.defineProperties(f,{width:{get:()=>innerWidth},height:{get:()=>innerHeight-kb},offsetTop:{get:()=>0},offsetLeft:{get:()=>0},pageTop:{get:()=>scrollY},pageLeft:{get:()=>0},scale:{get:()=>1}});
      Object.defineProperty(window,'visualViewport',{configurable:true,get:()=>f});window.__kb=h=>{kb=h;f.dispatchEvent(new Event('resize'))};
      window.__ys=[];addEventListener('scroll',()=>window.__ys.push(Math.round(scrollY)),{passive:true})});
    const pg=await ctx.newPage();
    await pg.route(/\.mp3(\?|$)/,r=>r.fulfill({status:404,body:''}));await pg.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({status:200,body:''}));
    await pg.route(/script\.google/,async r=>{let body={};try{body=JSON.parse(r.request().postData()||'{}')}catch(_){}const res=body.fn==='getWeeks'?weeks:body.fn==='getProgress'?{exists:false}:true;r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({res})})});
    await pg.goto(`http://localhost:${PORT}/index.html`);await pg.waitForTimeout(1400);
    if(await pg.isVisible('#nickInput')){await pg.fill('#nickInput','홍길동');await pg.press('#nickInput','Enter');await pg.waitForTimeout(1200)}
    await pg.evaluate(w=>{curId=w;full()},TW);await pg.waitForTimeout(500);await pg.click('.bk-open');await pg.waitForTimeout(600);
    const S='#main .bk-inl';
    if(await pg.$(S)){
      const tapAt=async(pos,pen)=>{await pg.evaluate(([S,p])=>{const e=document.querySelector(S);scrollBy(0,e.getBoundingClientRect().top-innerHeight*p)},[S,pos]);await pg.waitForTimeout(400);
        const t0=await pg.evaluate(S=>{window.__ys.length=0;return Math.round(document.querySelector(S).getBoundingClientRect().top)},S);
        if(pen)await pg.evaluate(S=>{const e=document.querySelector(S),r=e.getBoundingClientRect(),o={bubbles:true,pointerType:'pen',clientX:r.left+6,clientY:r.top+6,isPrimary:true};e.dispatchEvent(new PointerEvent('pointerdown',o));e.dispatchEvent(new PointerEvent('pointerup',o));e.focus()},S);
        else{await pg.tap(S);await pg.waitForTimeout(280);await pg.evaluate(()=>__kb(330));await pg.waitForTimeout(420);await pg.evaluate(()=>__kb(375))}
        await pg.waitForTimeout(3000);
        const r=await pg.evaluate(S=>{const e=document.querySelector(S).getBoundingClientRect(),ys=window.__ys.slice();let turns=0;for(let k=2;k<ys.length;k++)if((ys[k]-ys[k-1])*(ys[k-1]-ys[k-2])<0)turns++;return{top:Math.round(e.top),bot:Math.round(e.bottom),vb:Math.round(visualViewport.height),n:ys.length,turns}},S);
        await pg.evaluate(()=>{const a=document.activeElement;if(a&&a.blur)a.blur();__kb(0)});await pg.waitForTimeout(400);return{t0,...r}};
      for(const [k,lab] of [[1,'처음'],[2,'두 번째']]){const r=await tapAt(.25);const ok=Math.abs(r.top-r.t0)<=4;
        if(ok)out.push(`✅ 아이패드 위쪽 패턴 빈칸을 눌러도 화면 그대로 (${lab})`);else{failed++;out.push(`❌ 아이패드 위쪽 패턴 빈칸을 누르면 화면이 움직임 (${lab}: ${r.t0}→${r.top}px, ${r.n}번)`)}}
      {const r=await tapAt(.3,true);if(Math.abs(r.top-r.t0)<=4)out.push('✅ 아이패드 애플 펜슬로 빈칸을 눌러도 화면 그대로');else{failed++;out.push(`❌ 아이패드 펜슬로 누르면 화면이 움직임 (${r.t0}→${r.top}px)`)}}
      {const r=await tapAt(.85);const ok=r.bot<=r.vb-4&&r.turns===0;
        if(ok)out.push(`✅ 아이패드 아래쪽 빈칸은 키보드 위로 한 번에 올라옴 (${r.t0}→${r.top}px)`);else{failed++;out.push(`❌ 아이패드 아래쪽 빈칸 맞춤이 이상함 ${JSON.stringify(r)}`)}}}
    await ctx.close()}
  await b.close();console.log(out.join('\n'));console.log(failed?`\n화면 모양 점검 ${failed}곳 실패`:`\n화면 모양 점검 모두 통과`);process.exit(failed?1:0)})();
