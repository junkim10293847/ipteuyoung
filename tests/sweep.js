/* 전체 눌러 보기 점검: 주차마다 카드·도구·교재 화면(단어 창·문장 카드·문제)을 눌러 보며 오류가 나는지 확인
   사용: node tests/sweep.js [폭 412|820] [ko|en] [시작 위치(0=전체, -6=최근 6주)] */
const {chromium}=require('playwright');const fs=require('fs');const weeks=JSON.parse(fs.readFileSync('data/weeks.json','utf8'));
const ids=Object.keys(weeks).sort().slice(process.argv[4]?+process.argv[4]:-6);const W=+(process.argv[2]||412),EN=process.argv[3]==='en';
(async()=>{const b=await chromium.launch();const ctx=await b.newContext({viewport:{width:W,height:W>600?1180:860},isMobile:true,hasTouch:true});const pg=await ctx.newPage();
 const errs=[];let where='';pg.on('pageerror',e=>errs.push(where+' :: '+e.message));pg.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource|404|net::/.test(m.text()))errs.push(where+' :: console '+m.text().slice(0,160))});
 pg.on('dialog',d=>d.dismiss());
 await pg.route(/\.mp3(\?|$)/,r=>r.fulfill({status:404,body:''}));
 await pg.route(/script\.google/,async r=>{let body={};try{body=JSON.parse(r.request().postData()||'{}')}catch(_){}const fn=body.fn;let res=true;
   if(fn==='getWeeks')res=weeks;else if(fn==='features')res={ai:true,tts:true};else if(fn==='getProgress')res={exists:false};
   else if(fn==='aiText')res='핵심 답입니다.\nI decided to go. (나는 가기로 했다.)';else if(fn==='aiJson')res={ok:true,fixed:'Checked.',better:'',tip:'좋아요',score:90,items:[]};
   r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({res})})});
 if(EN)await pg.addInitScript(()=>localStorage.setItem('uiEn','true'));await pg.goto('http://localhost:'+(process.env.PORT||8765)+'/index.html');await pg.waitForTimeout(1500);
 if(await pg.isVisible('#nickInput')){await pg.fill('#nickInput','홍길동');await pg.press('#nickInput','Enter');await pg.waitForTimeout(1200)}
 await pg.evaluate(()=>{speak=()=>new Promise(r=>setTimeout(r,30));window.confirm=()=>false});
 const BAD=/삭제|delete|지우|다시 만들기|정리|관리|초기화|로그아웃|reset|올리기|업로드|사진/i;
 const clickAll=async(sel,max=3)=>{const n=Math.min(max,await pg.$$eval(sel,x=>x.length).catch(()=>0));for(let k=0;k<n;k++){const ok=await pg.evaluate(([s,k,bad])=>{const el=[...document.querySelectorAll(s)][k];if(!el)return false;if(new RegExp(bad,'i').test(el.textContent||''))return false;el.scrollIntoView({block:'center'});el.click();return true},[sel,k,BAD.source]).catch(()=>false);if(ok)await pg.waitForTimeout(120)}};
 let n=0;
 for(const id of ids){const w=weeks[id];if(!w||!w.sentences)continue;n++;
  where=id+' 카드';await pg.evaluate(i=>{curId=i;view='all';try{prog&&prog.cur}catch(_){}full();scrollTo(0,0)},id);await pg.waitForTimeout(400);
  await clickAll('li.card .play',2);await clickAll('li.card .write',2);await pg.evaluate(()=>{const t=document.querySelector('li.card textarea');if(t){t.value='I am a test.';t.dispatchEvent(new Event('input',{bubbles:true}))}});await clickAll('li.card .wr-check',1);
  await clickAll('li.card .vmore',3);await clickAll('li.card summary',3);
  where=id+' 한글 글·카드 창';await clickAll('#kpBox .kpsg-s',2);await clickAll('#list>li.kpg-cur .hideen',1);await clickAll('#list>li.kpg-cur .play',1);await clickAll('.kpg-bar .kpg-nav',2);await clickAll('.kpg-bar .kpg-back',1);
  where=id+' 도구';await clickAll('details.tool > summary',12);await clickAll('details.tool button:not(.danger)',8);
  await pg.evaluate(()=>{try{stop()}catch(_){}});
  if(await pg.$('.bk-open')){where=id+' 교재';await pg.click('.bk-open').catch(()=>{});await pg.waitForTimeout(400);
    await clickAll('.bk-nav button',6);
    for(const s of ['.bk-w','.bk-key','.bk-ks']){const m=Math.min(3,await pg.$$eval(s,x=>x.length));for(let k=0;k<m;k++){where=id+' 교재 '+s+k;await pg.evaluate(([s,k])=>{const e=document.querySelectorAll(s)[k];if(e){e.scrollIntoView({block:'center'});e.click()}},[s,k]);await pg.waitForTimeout(250);
      await clickAll('.bk-sheet .vmore',2);await clickAll('.bk-sheet [data-bkcn]',2);await clickAll('.bk-sheet .acts button',3);await pg.evaluate(()=>{const x=document.querySelector('.bk-sheet .bk-x');if(x)x.click()});await pg.waitForTimeout(150)}}
    where=id+' 교재 문제';await clickAll('[data-bkpk]',6);await pg.evaluate(()=>document.querySelectorAll('.gt-in,.bk-in input,input[data-bkv]').forEach(i=>{i.value='test';i.dispatchEvent(new Event('input',{bubbles:true}))}));await clickAll('[data-bkfc]',3);await clickAll('[data-bkc]',4);await clickAll('[data-bkansw]',2);await clickAll('[data-bkall]',1);await pg.waitForTimeout(200);await clickAll('[data-bkall]',1);await clickAll('[data-bkplay]',1);await clickAll('[data-bks]',3);
    await pg.evaluate(()=>{try{stop()}catch(_){};const c=document.querySelector('.bk-open.on,.bk-open');if(c&&bkOpen)c.click()});await pg.waitForTimeout(200)}
 }
 console.log('주차',n,'개 점검 · 오류',errs.length);const u=[...new Set(errs)];u.slice(0,40).forEach(e=>console.log(' -',e));await b.close()})();
