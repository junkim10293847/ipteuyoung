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
    const bt=document.getElementById('brandT');if(bt&&vis(bt)){const lh=parseFloat(getComputedStyle(bt).lineHeight)||40;if(bt.getBoundingClientRect().height>lh*2.2)bad.push('제목이 여러 줄로 쪼개짐')}
    document.querySelectorAll('.bk-ic.go,.bk-ic.mic').forEach(b=>{if(!vis(b))return;const c=getComputedStyle(b);if(c.backgroundImage==='none'&&/rgba\(0, 0, 0, 0\)|transparent/.test(c.backgroundColor))bad.push(`교재 버튼 '${b.getAttribute('aria-label')||b.textContent.trim()}' 배경이 사라져 안 보임`)});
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
    const tag=`${W}px${big?' 큰 글씨':''}`;
    await check(pg,`${tag} 카드`);
    await pg.click('#list li.card .acts .write').catch(()=>{});await pg.waitForTimeout(300);await check(pg,`${tag} 카드 써보기`);
    await pg.evaluate(()=>document.documentElement.classList.add('kb-up'));await pg.waitForTimeout(150);await check(pg,`${tag} 카드 써보기·키보드`);
    await pg.evaluate(()=>document.documentElement.classList.remove('kb-up'));
    if(hasBook){
      await pg.evaluate(()=>{const x=document.querySelector('.wr-x');if(x)x.click()});await pg.waitForTimeout(200);
      const op=await pg.$('.bk-open');if(op){await op.click();await pg.waitForTimeout(400);await check(pg,`${tag} 교재`);
        const s=await pg.$('.bk-ks');if(s){await pg.evaluate(()=>document.getElementById('bkp1').scrollIntoView());await s.click();await pg.waitForTimeout(400);
          await check(pg,`${tag} 문장 카드 창`);
          await pg.click('#bkCardSlot .acts .write').catch(()=>{});await pg.waitForTimeout(300);await check(pg,`${tag} 문장 카드 창 써보기`);
          await pg.evaluate(()=>document.documentElement.classList.add('kb-up'));await pg.waitForTimeout(150);await check(pg,`${tag} 문장 카드 창 써보기·키보드`);
          /* 채점을 누르면 결과가 창 안 보이는 자리에 나와야 함 (창 맨 위로 튀면 실패) */
          const ta=await pg.$('#bkCardSlot .wr textarea');if(ta){await ta.focus();await ta.fill('He would give you a warm smile and only say what needed to be said.');
            /* 키보드가 올라와 창이 작아진 상태(--vvh 430)에서 채점 → 키보드가 내려감 */
            await pg.evaluate(()=>document.documentElement.style.setProperty('--vvh','430px'));
            await pg.click('#bkCardSlot .acts .wr-check');await pg.evaluate(()=>document.documentElement.classList.remove('kb-up'));await pg.waitForTimeout(1500);
            const v=await pg.evaluate(()=>{const sh=document.querySelector('.bk-sheet'),res=sh&&sh.querySelector('#bkCardSlot .wr-res');if(!res)return 'none';const b=sh.getBoundingClientRect(),r=res.getBoundingClientRect(),h=sh.querySelector('.bk-sh-h').offsetHeight;return (r.top>=b.top+h-2&&r.top<b.bottom-30)?'ok':`top=${Math.round(r.top-b.top)} sheet=${Math.round(b.height)}`});
            if(v==='ok')out.push(`✅ ${tag} 문장 카드 창 채점 결과 보임`);else{failed++;out.push(`❌ ${tag} 문장 카드 창 채점 결과가 안 보임 (${v})`)}}}}}
    await ctx.close()}
  /* 아이패드 모양: 세로는 떠 있는 카드가 좌우 가득, 가로는 문장 카드가 교재 오른쪽에 나란히 */
  const TW=Object.keys(weeks).filter(k=>/^\d{4}-\d{2}-\d{2}$/.test(k)&&weeks[k].prog!=='gtv'&&(fs.existsSync(path.join(ROOT,'data/book/'+k+'.json'))||weeks[k].book)).sort().pop();
  if(TW){for(const [W,H,tag] of [[820,1180,'아이패드 세로'],[1180,820,'아이패드 가로']]){
    const ctx=await b.newContext({viewport:{width:W,height:H},isMobile:true,hasTouch:true});const pg=await ctx.newPage();
    await pg.route(/\.mp3(\?|$)/,r=>r.fulfill({status:404,body:''}));await pg.route(/fonts\.(googleapis|gstatic)\.com/,r=>r.fulfill({status:200,body:''}));
    await pg.route(/script\.google/,async r=>{let body={};try{body=JSON.parse(r.request().postData()||'{}')}catch(_){}const res=body.fn==='getWeeks'?weeks:body.fn==='getProgress'?{exists:false}:true;r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({res})})});
    await pg.goto(`http://localhost:${PORT}/index.html`);await pg.waitForTimeout(1400);
    if(await pg.isVisible('#nickInput')){await pg.fill('#nickInput','홍길동');await pg.press('#nickInput','Enter');await pg.waitForTimeout(1200)}
    await pg.evaluate(w=>{curId=w;full()},TW);await pg.waitForTimeout(500);await pg.click('.bk-open');await pg.waitForTimeout(500);
    await pg.evaluate(()=>{const e=document.querySelectorAll('.bk-ks')[1]||document.querySelector('.bk-ks');e.scrollIntoView({block:'center'});e.click()});await pg.waitForTimeout(700);
    const r=await pg.evaluate(()=>{const s=document.querySelector('.bk-sheet');if(!s)return null;const b=s.getBoundingClientRect();return {l:Math.round(b.left),r:Math.round(b.right),w:Math.round(b.width)}});
    const ok=r&&(W<1000?(r.w>=W-30):(r.r>=W-24&&r.l>W*.5));
    if(ok)out.push(`✅ ${tag} 문장 카드 ${W<1000?'좌우 가득':'교재 오른쪽 나란히'} (${r.l}~${r.r})`);else{failed++;out.push(`❌ ${tag} 문장 카드 모양이 다름 ${JSON.stringify(r)}`)}
    await ctx.close()}}
  await b.close();console.log(out.join('\n'));console.log(failed?`\n화면 모양 점검 ${failed}곳 실패`:`\n화면 모양 점검 모두 통과`);process.exit(failed?1:0)})();
