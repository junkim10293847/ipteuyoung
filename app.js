
/* ===== 서버 연결층: GitHub Pages 화면 ↔ Apps Script API(저장·AI) / 음성은 이 저장소의 audio 폴더 ===== */
(function(){
  const API=(window.APP_CONFIG||{}).api||'';
  const errCode=m=>/not_granted/.test(m)?'not_granted':/rate_limited/.test(m)?'rate_limited':/invalid_json/.test(m)?'invalid_json':/not_admin/.test(m)?'invalid_argument':'upstream_error';
  let nextLim=0;
  async function run(fn,...args){
    if(!API||/여기에/.test(API))throw{code:'upstream_error',message:'no_api'};
    const lim0=nextLim;nextLim=0;
    let j;
    for(let t=0;;t++){
      /* 구글 서버가 가끔 멈춘 듯 응답이 없을 때가 있어 20초(AI는 120초, 첨삭은 50초) 넘으면 끊음.
         답을 끝까지 다 받을 때까지 시간을 재야 함 — 휴대폰에서 응답 도중 연결이 멈추면 '첨삭 중…'이 끝나지 않던 문제 */
      const lim=lim0||(/^ai/.test(fn)?120000:fn==='saveWeek'?60000:20000);   /* 저장은 주차 파일을 백업하고 다시 쓰느라 오래 걸릴 때가 있어 60초 */
      const ac=typeof AbortController!=='undefined'?new AbortController():null;let tm,dead;
      const guard=new Promise((_,rej)=>{tm=setTimeout(()=>{dead=1;try{ac&&ac.abort()}catch(_){}rej({code:'network',message:'timeout'})},lim)});
      try{
        const r=await Promise.race([fetch(API,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({fn,args}),redirect:'follow',signal:ac?ac.signal:undefined}),guard]);
        try{j=await Promise.race([r.json(),guard])}catch(e){if(dead)throw e;throw{code:'upstream_error',message:'bad_response '+r.status}}
        clearTimeout(tm);break}
      catch(e){clearTimeout(tm);if(e&&e.code==='upstream_error')throw e;if(t>=1||/^ai/.test(fn)||(fn==='saveWeek'&&dead))throw{code:'network',message:String(e&&e.message||e)};await new Promise(z=>setTimeout(z,1200))}
    }
    if(j&&j.err)throw{code:errCode(j.err),message:j.err};
    return j?j.res:null;
  }
  window.__run=run;
  window.__features={ai:false,tts:true};
  const aiP=run('features').then(f=>{window.__features={...window.__features,...(f||{}),tts:true};return !!(f&&f.ai)}).catch(()=>false);
  let adminPw='';try{adminPw=localStorage.getItem('adminPw')||''}catch(e){}
  /* Firestore 저장층: config.js에 firebase 설정이 있으면 주차·진도를 Firestore에서 실시간으로 (없거나 아직 옮기기 전이면 지금처럼 Apps Script) */
  const FSCFG=(window.APP_CONFIG||{}).firebase,FSV=(()=>{try{return new URL(document.currentScript.src).searchParams.get('v')||''}catch(_){return ''}})();
  let FS=null,fsOn=false,fsOnSet;const fsOnP=new Promise(z=>fsOnSet=z);window.__dataSrc='server';
  const fsP=FSCFG&&FSCFG.projectId?import('./fsdata.js?v='+FSV).then(m=>m.init(FSCFG)).then(x=>(FS=x)).catch(e=>{console.warn('[firestore] 꺼짐',e);fsOnSet(false);return null}):(fsOnSet(false),Promise.resolve(null));
  const fsUse=async()=>(await fsOnP)&&FS;

  /* 음성 목록(audio/index.json): GitHub Actions가 새 음성을 만들 때마다 갱신 */
  let ix=new Set();window.__ixHas=n=>ix.has(n);
  async function loadIndex(){try{const r=await fetch('audio/index.json?t='+Date.now(),{cache:'no-store'});if(r.ok)ix=new Set(await r.json())}catch(e){}
    try{const r=await fetch('audio/longmap.json?t='+Date.now(),{cache:'no-store'});if(r.ok)window.LONGMAP=await r.json()}catch(e){}
    try{const r=await fetch('audio/lead.json?t='+Date.now(),{cache:'no-store'});if(r.ok)window.__lead=await r.json()}catch(e){}}
  const clean=t=>String(t||'').replace(/\(.*?\)/g,'').replace(/[가-힣~]+/g,'').replace(/\+.*$/,'').trim()||String(t||'');
  const vkey=t=>clean(t).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')||'x';
  function attach(all){
    const has=n=>ix.has(n)?'audio/'+n:'';
    Object.keys(all).forEach(id=>{
      const w=all[id];if(!w||!w.sentences)return;const wk='w'+id.replace(/-/g,'');
      w.sentences.forEach((s,i)=>{
        const p=String(i).padStart(2,'0');
        if(!s.audio)s.audio=has(`${wk}-s${p}.mp3`);
        const am=(s.alt&&s.alt.am)||has(`${wk}-m-s${p}.mp3`),bf=(s.alt&&s.alt.bf)||has(`${wk}-b-s${p}.mp3`);
        if(am||bf)s.alt={...(s.alt||{}),am,bf};
        (s.vocab||[]).forEach(v=>{if(!v.audio)v.audio=has('v-'+vkey(v.t)+'.mp3')});
      });
      if(!w.longAudio)w.longAudio=has(`${wk}-long2.mp3`);
    });
    return all;
  }

  /* 주차 데이터: 처음 불러오고 1분마다 새로고침 */
  let cache={},listeners=[],pollT=null;
  const snap=()=>({docs:Object.keys(cache).sort().reverse().map(id=>({id,exists:true,data:()=>cache[id]}))});
  const emit=()=>{listeners.forEach(l=>{try{l.next(snap())}catch(e){}})};
  /* 바뀐 게 없으면 화면을 다시 그리지 않고, 글을 쓰는 중이면 다 쓴 뒤에 반영 (아이패드에서 화면이 튀는 것 방지) */
  let lastSig='',pendingEmit=false;
  const typing=()=>{const a=document.activeElement;return !!(a&&(a.tagName==='TEXTAREA'||a.tagName==='INPUT'||a.isContentEditable))};
  /* 채점·첨삭 직후 몇 초는 새 자료가 와도 화면을 다시 그리지 않음 (다시 그리면 보던 곳이 흔들림) → 조용해지면 반영 */
  let pendT=null;
  function emitSafe(){const q=(window.__quietUntil||0)-Date.now();
    if(typing()||q>0){pendingEmit=true;clearTimeout(pendT);pendT=setTimeout(()=>{if(pendingEmit)emitSafe()},Math.max(q,0)+800);return}
    pendingEmit=false;emit()}
  document.addEventListener('focusout',()=>{if(pendingEmit){clearTimeout(pendT);pendT=setTimeout(()=>{if(pendingEmit&&!typing())emitSafe()},Math.max(400,(window.__quietUntil||0)-Date.now()+400))}});
  /* 연결이 잠깐 끊겨도(화면 꺼짐·절전·와이파이 전환) 이미 받은 주차는 그대로 두고 다음 확인 때 다시 시도 */
  let loadedOnce=false;
  const tries={has:()=>{try{const c=localStorage.getItem('weeksCache');return !!(c&&c.length>2)}catch(_){return false}}};
  async function refresh(force){
    for(let t=0;;t++){
      try{const _t0=performance.now();const [wk]=await Promise.all([run('getWeeks').then(v=>{if(window.__T&&!__T.marks.server)__T.marks.server=[_t0,performance.now(),JSON.stringify(v||{}).length];return v}),loadIndex()]);
        /* 서버가 잠깐 빈 목록을 주면(드라이브 일시 오류) 이미 가진 주차를 지우지 않고 오류로 보고 다시 시도 */
        if((!wk||!Object.keys(wk).length)&&(Object.keys(cache).length||tries.has()))throw{code:'upstream_error',message:'empty_weeks'};
        loadedOnce=true;const next=attach(wk||{}),sig=JSON.stringify(next);if(!force&&sig===lastSig)return;lastSig=sig;cache=next;try{if(Object.keys(next).length)localStorage.setItem('weeksCache',sig)}catch(_){};emitSafe();return}
      catch(e){
        if(loadedOnce)return;                                   // 이미 화면에 주차가 있으면 조용히 넘어감
        if(t<3){await new Promise(z=>setTimeout(z,2000*(t+1)));continue}   // 처음 열 때는 세 번 더 시도
        listeners.forEach(l=>l.err&&l.err(e));return;
      }
    }
  }
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&loadedOnce&&!fsOn)refresh()});
  function poll(){if(pollT||fsOn)return;pollT=setInterval(()=>{if(document.visibilityState==='visible'&&!fsOn)refresh()},60000)}
  function docRef(path){
    const p=path.split('/');
    if(p[0]==='weeks'){const id=p[1];return{
      get:async()=>{const fs=await fsUse();if(fs){const v=await fs.getWeek(id);if(v)cache[id]=attach({[id]:v})[id];return{exists:!!v,data:()=>cache[id]}}await refresh(true);return{exists:!!cache[id],data:()=>cache[id]}},
      set:async d=>{const fs=await fsUse();if(fs){if(!/^\d{4}-\d{2}-\d{2}$/.test(id))throw{code:'invalid_argument',message:'bad_id'};await fs.setWeek(id,d)}else await run('saveWeek',id,d,false);cache[id]=attach({[id]:d})[id];emit()},
      update:async d=>{const fs=await fsUse();if(fs)await fs.updateWeek(id,d).catch(e=>{throw{code:'upstream_error',message:String(e&&e.code||e)}});else await run('saveWeek',id,d,true);cache[id]=attach({[id]:{...cache[id],...d}})[id];emit()},
      delete:async()=>{const fs=await fsUse();if(fs){if(!(await run('checkAdmin',adminPw).catch(()=>false)))throw{code:'invalid_argument',message:'not_admin'};await fs.delWeek(id)}else await run('deleteWeek',id,adminPw);delete cache[id];emit()}}}
    const key=p[p.length-1];
    /* 진도: Firestore에 없으면 예전 서버(Apps Script)에서 한 번 가져와 옮겨 둠 */
    return{get:async()=>{const fs=await fsUse();if(fs){let d=await fs.getProg(key);if(!d){const r=await run('getProgress',key).catch(()=>null);if(r&&r.exists){d=r.data;fs.setProg(key,d).catch(()=>{})}}return{exists:!!d,data:()=>d}}
        const r=await run('getProgress',key);return{exists:r.exists,data:()=>r.data}},
      set:async d=>{const fs=await fsUse();return fs?fs.setProg(key,d):run('saveProgress',key,d)},update:async d=>{const fs=await fsUse();return fs?fs.setProg(key,d):run('saveProgress',key,d)},delete:async()=>{}};
  }
  const db={doc:docRef,collection:path=>({doc:id=>docRef(path+'/'+id),orderBy(){return this},
    onSnapshot(next,err){listeners.push({next,err});
      /* 지난번에 받아 둔 주차를 먼저 바로 보여 주고, 최신 자료는 뒤에서 받아 바꿔 끼움 */
      try{const c=localStorage.getItem('weeksCache');if(c&&!lastSig){cache=JSON.parse(c);lastSig=c;loadedOnce=true;setTimeout(()=>{try{next(snap())}catch(_){}} ,0)}}catch(_){}
      /* 이 사이트에 함께 올려 둔 주차 파일(data/weeks.json)을 먼저 받아 바로 보여 줌 — 구글 서버가 느려도 1초 안에 화면이 뜸.
         최신 내용은 아래 refresh()가 서버에서 받아 바꿔 끼움 */
      if(!lastSig)Promise.all([fetch('data/weeks.json?t='+Math.floor(Date.now()/60000),{cache:'no-store'}).then(r=>r.ok?r.json():null),loadIndex()]).then(([wk])=>{
        if(!wk||!Object.keys(wk).length||lastSig)return;const nx=attach(wk),sg=JSON.stringify(nx);cache=nx;lastSig=sg;loadedOnce=true;emitSafe()}).catch(()=>{});
      fsP.then(fs=>{if(!fs){refresh();poll();return}let first=true;
        fs.weeksListen((all,n)=>{
          if(!n){if(first){first=false;fsOnSet(false);refresh();poll()}return}          // 아직 옮기기 전 → 예전 서버
          if(!fsOn){fsOn=true;window.__dataSrc='firestore';clearInterval(pollT);fsOnSet(true)}first=false;
          loadIndex().then(()=>{loadedOnce=true;const nx=attach(all),sg=JSON.stringify(nx);if(sg===lastSig)return;lastSig=sg;cache=nx;try{localStorage.setItem('weeksCache',sg)}catch(_){};emitSafe()})},
          e=>{console.warn('[firestore] 주차 실시간 연결 오류',e);if(first){first=false;fsOnSet(false);refresh();poll()}});
      });return()=>{}}})};

  /* AI: Apps Script에 넣어 둔 Gemini 무료 키로 답함 */
  const flat=i=>typeof i==='string'?i:i.map(m=>(m.role==='assistant'?'[이전 답변] ':'')+m.content).join('\n\n');
  /* 내가 누른 요청(질문·첨삭)이 먼저: 뒤에서 도는 자동 작업(설명 미리 만들기·발음·해석 점검·끊어 읽기)은
     내 요청이 진행 중이거나 끝난 직후 20초 동안 쉬었다가 이어감 → AI 무료 한도를 서로 다투다 답이 늦던 문제 완화 */
  const fg={n:0,until:0};window.__fg=fg;
  const fgIdle=async()=>{while(fg.n>0||Date.now()<fg.until)await new Promise(z=>setTimeout(z,1000))};
  const prio=async(opts,fn)=>{if(opts.bg){await fgIdle();nextLim=opts.limit||0;return fn()}
    fg.n++;try{nextLim=opts.limit||0;return await fn()}finally{fg.n--;fg.until=Date.now()+20000}};
  const sample=async(input,opts={})=>{const text=await prio(opts,()=>run('aiText',flat(input)));if(opts.onText)opts.onText({text,delta:text});return{text,truncated:false}};
  sample.json=async(input,opts={})=>prio(opts,()=>run('aiJson',flat(input)));
  sample.vision=async(prompt,images,opts={})=>prio(opts,()=>run('aiVision',prompt,images));

  /* 회원 현황: Firestore면 진도 문서를 직접 모아 계산 (관리자 비밀번호 확인은 그대로 서버) */
  async function membersList(pw){const fs=await fsUse();if(!fs)return run('members',pw);
    if(!(await run('checkAdmin',pw).catch(()=>false)))throw{code:'invalid_argument',message:'not_admin'};
    return (await fs.listProg()).map(d=>{const done={};Object.keys(d.done||{}).forEach(w=>{done[w]=Object.keys(d.done[w]||{}).filter(k=>d.done[w][k]).length});
      let writes=0;Object.keys(d.weak||{}).forEach(w=>Object.keys(d.weak[w]||{}).forEach(i=>{writes+=(d.weak[w][i]||{}).n||0}));
      return{nick:d.nick||'',updated:d.updated||0,done,writes,tests:Object.keys(d.tests||{}).reduce((a,w)=>a+(d.tests[w]||[]).length,0),use:d.use||{}}}).sort((a,b)=>b.updated-a.updated)}
  const user={isOwner:async()=>adminPw?!!(await run('checkAdmin',adminPw).catch(()=>false)):false,id:async()=>'m',can:async()=>true,profiles:async()=>({})};
  window.claude={use:async n=>n==='db'?db:n==='user'?user:n==='sample'?sample:null};
  /* 음성 미리 받아 두기: 주차를 열면 문장 음성을 조용히 받아 메모리에 두고, 듣기를 누르면 바로 재생 */
  const AB=new Map(),AP=new Map(),ABB=new Map();
  window.__audPre=u=>{if(!u||AB.has(u)||AP.has(u))return AP.get(u);const p=fetch(u).then(r=>r.ok?r.blob():null).then(b=>{if(b&&b.size>500){ABB.set(u,b);AB.set(u,URL.createObjectURL(b))}}).catch(()=>{}).finally(()=>AP.delete(u));AP.set(u,p);return p};
  window.__audBlob=async u=>{if(!u)return null;if(!ABB.has(u)){const p=window.__audPre(u);if(p)await Promise.race([p,new Promise(r=>setTimeout(r,1500))])}return ABB.get(u)||null};
  window.__resolveAudio=async p=>{if(!p)return '';if(AB.has(p))return AB.get(p);const q=AP.get(p);if(q){await Promise.race([q,new Promise(r=>setTimeout(r,1500))]);if(AB.has(p))return AB.get(p)}return p};

  /* 관리자 로그인 (주차 삭제·다시 정리용) */
  document.addEventListener('click',async e=>{
    if(!e.target||e.target.id!=='adminBtn')return;
    if(adminPw){if(confirm('관리자 로그아웃할까요?')){try{localStorage.removeItem('adminPw')}catch(_){}location.reload()}return}
    const pw=prompt('관리자 비밀번호를 입력하세요');if(!pw)return;
    const ok=await run('checkAdmin',pw).catch(()=>false);
    if(ok){try{localStorage.setItem('adminPw',pw)}catch(_){}location.reload()}else alert('비밀번호가 맞지 않습니다.');
  });
  /* 기능별 사용 요약표: 몇 명이 썼는지 · 모두 합쳐 몇 번 */
  window.useTable=list=>{const has=list.some(m=>m.use&&Object.keys(m.use).length);
    if(!has)return `<p class="hint">기능별 사용 횟수는 v249부터 모으기 시작했어요.${list.some(m=>'use' in m)?' 회원들이 앱을 쓰면 여기에 쌓여요.':' 서버(Apps Script)에 새 Code.gs를 붙여 넣고 새 버전으로 배포하면 보여요.'}</p>`;
    const rows=Object.keys(USE_K).map(k=>{let p=0,n=0;list.forEach(m=>{const v=(m.use||{})[k]|0;if(v){p++;n+=v}});return {k,p,n}}).sort((a,b)=>b.p-a.p||b.n-a.n);
    const mx=Math.max(1,...rows.map(r=>r.p));
    return `<h3 class="use-h">기능별 사용 <small>몇 명이 · 모두 몇 번</small></h3><table class="use-t">${rows.map(r=>`<tr class="${r.p?'':'zero'}"><th>${USE_K[r.k]}</th><td><i style="width:${r.p/mx*100}%"></i></td><td>${r.p}명</td><td>${r.n}회</td></tr>`).join('')}</table>`};
  document.addEventListener('DOMContentLoaded',()=>{const b=document.getElementById('adminBtn');if(b&&adminPw)b.textContent='🔐 관리자 (로그인됨)';
    const mb=document.getElementById('membersBtn'),mp=document.getElementById('membersPanel');if(!mb||!adminPw)return;mb.hidden=false;
    mb.onclick=async()=>{
      if(!mp.hidden){mp.hidden=true;return}
      mp.hidden=false;mp.innerHTML='<p class="load">불러오는 중…</p>';
      try{
        const list=await membersList(adminPw),wk=(window.__weekTitles||{});
        const ago=t=>{const m=Math.round((Date.now()-t)/60000);return m<60?m+'분 전':m<1440?Math.round(m/60)+'시간 전':Math.round(m/1440)+'일 전'};
        const e=x=>String(x).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
        mp.innerHTML=`<h2>👥 회원 현황 <small>${list.length}명</small></h2><ol class="mem">${list.map(m=>{
          const d=Object.keys(m.done||{}).sort().reverse().filter(w=>m.done[w]).slice(0,2).map(w=>`${e(wk[w]||w)} ${m.done[w]}문장`).join(' · ');
          const u=m.use||{},us=Object.keys(USE_K).filter(k=>u[k]).sort((a,b)=>u[b]-u[a]).map(k=>`${USE_K[k]} ${u[k]}`).join(' · ');
          return `<li><b>${m.nick?e(m.nick):'(이름 미기록)'}</b><span>${ago(m.updated)} · 써보기 ${m.writes||0}회${m.tests?` · 모의 ${m.tests}회`:''}</span>${d?`<em>외움: ${d}</em>`:''}${us?`<em class="use">사용: ${us}</em>`:''}</li>`}).join('')}</ol>${useTable(list)}<p class="hint">'이름 미기록'은 이 기능을 넣기 전에 들어온 회원이에요. 다음에 앱을 열면 이름이 채워져요.</p>`;
      }catch(err){mp.innerHTML=`<p class="load" style="color:var(--warn)">${/not_admin/.test(err&&err.message||'')?'관리자 로그인이 필요해요.':'서버에 회원 현황 기능이 아직 없어요. Apps Script에 새 Code.gs를 붙여 넣고 새 버전으로 배포해 주세요.'}</p>`}
    }});
})();



const DAYS=['월','화','수','목','금'];
const AUDIO_TASK='trig_0121mtZ6m1EASHAa2FwWubGH';
let mcp=null, downloads=null, db=null, sample=null, weeks=[], curId=null, view=null, mode='full', vocOpen=false, loaded=false, dbFailed=false;
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const ls={get(k,d){try{const v=localStorage.getItem(k);return v?JSON.parse(v):d}catch(e){return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}};
/* 입트영·귀트영: 같은 구조, 주차만 따로. 귀트영 주차는 prog:'gtv' 표시 + 저장 번호를 그 주 일요일 날짜로(입트영은 월요일) 해서 겹치지 않게 */
const PROGS={ipt:{mark:'입',t:'입트영 스터디',s:'EBS 입이 트이는 영어 · 듣고 쓰고 외우기',doc:'입트영 주간 암기'},gtv:{mark:'귀',t:'귀트영 스터디',s:'EBS 귀가 트이는 영어 · 듣고 쓰고 외우기',doc:'귀트영 주간 암기'}};
let curProg=PROGS[ls.get('prog','ipt')]?ls.get('prog','ipt'):'ipt', allWeeks=[];
const progOf=w=>w&&w.prog==='gtv'?'gtv':'ipt';
const isG=()=>curProg==='gtv';
const weekIdFor=mon=>curProg==='gtv'?ymd(addDays(parse(mon),-1)):mon;
const lastKey=()=>curProg==='gtv'?'lastWeekGtv':'lastWeek';
const otherProg=wid=>{const w=allWeeks.find(x=>x.id===wid);return !!w&&progOf(w)!==curProg};
/* 귀트영은 아래 닉네임 사용자에게만 보임 (다른 멤버가 헷갈리지 않게). 사람을 늘리려면 이 목록에 닉네임 추가 */
const GTV_USERS=['배라'];
/* 2026-11-14: 모든 멤버에게 공개. 다시 일부에게만 보이게 하려면 GTV_ALL=false */
const GTV_ALL=true;
const canGtv=()=>{if(GTV_ALL)return true;try{return GTV_USERS.includes(String(nick||'').trim())}catch(_){return false}};
function ensureProg(){if(curProg!=='gtv'||canGtv())return;
  curProg='ipt';ls.set('prog','ipt');weeks=allWeeks.filter(w=>progOf(w)===curProg);
  const last=ls.get(lastKey(),null);if(!weeks.find(w=>w.id===curId)){curId=(weeks.find(w=>w.id===last)||weeks[0]||{}).id||null;view=curId?todayView(weeks.find(w=>w.id===curId)):null}}
const PALS={"indigo": ["인디고", "#5146a8", "#a59cf2"], "lavender": ["라벤더", "#7552bd", "#c3a8f5"], "navy": ["남색", "#26407a", "#93aaf0"], "ocean": ["바다", "#1f5fa8", "#7fb2f0"], "sky": ["하늘", "#2a7fb8", "#82c4f0"], "teal": ["청록", "#1f7a80", "#5cc1c6"], "mint": ["민트", "#12806a", "#5fd4b5"], "forest": ["숲", "#2e7a4b", "#7ccf97"], "olive": ["올리브", "#5f6e1f", "#c2d36e"], "sakura": ["벚꽃", "#c25b7a", "#f7a8bd"], "pink": ["핑크", "#c93c86", "#ff8fc8"], "rose": ["로즈", "#b03a6a", "#f08cb4"], "wine": ["와인", "#8c2a43", "#ec8ea4"], "sunset": ["노을", "#b4492b", "#f29a7a"], "cocoa": ["코코아", "#7a4f31", "#e0b48d"], "ink": ["먹", "#3a4556", "#aab6c8"]};
const PAL_DEF={ipt:'indigo',gtv:'rose'};
/* 🎲 매일 바뀜: 날짜로 그날의 색을 정함(하루 동안 같고, 어제와는 다르게) */
const PAL_KEYS=["indigo", "lavender", "navy", "ocean", "sky", "teal", "mint", "forest", "olive", "sakura", "pink", "rose", "wine", "sunset", "cocoa", "ink"];
function dailyPal(pr,d){d=d||new Date();const day=Math.floor((d.getTime()-d.getTimezoneOffset()*60000)/864e5);
  const h=n=>{let x=(n*2654435761+(pr==='gtv'?97:13))>>>0;x=(x^(x>>>15))>>>0;x=Math.imul(x,2246822519)>>>0;x=(x^(x>>>13))>>>0;return x%PAL_KEYS.length};
  let i=h(day);const y=h(day-1);if(i===y)i=(i+1)%PAL_KEYS.length;return PAL_KEYS[i]}
const palRaw=pr=>(prog&&prog.theme&&prog.theme[pr])||ls.get('pal_'+pr,null);
const palOf=pr=>{const v=palRaw(pr);if(v==='random')return dailyPal(pr);return PALS[v]?v:PAL_DEF[pr]};
function applyPal(){const r=document.documentElement,k=palOf(curProg);r.dataset.pal=k;
  const dark=r.dataset.theme==='dark'||(r.dataset.theme!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches),ix=dark?2:1;
  r.style.setProperty('--c-ipt',PALS[palOf('ipt')][ix]);r.style.setProperty('--c-gtv',PALS[palOf('gtv')][ix]);
  const m=document.querySelector('meta[name=theme-color]');if(m)m.content=PALS[k][1];palPopRender()}

/* 🎄 크리스마스 테마(베타): 관리자에게만 보이고, 🎄 버튼으로 켜고 끔. 배너 사진은 열 때마다 바뀜 */
const XMAS_PH=['holiday','records','fifth','cafe','chelsea','bluetree','subway'];let xSnow=null;
const XMAS_END=new Date(2027,0,16).getTime();   /* 크리스마스 시즌: 지금 ~ 2027년 1월 15일, 모든 멤버 */
const xmasOk=()=>Date.now()<XMAS_END;
function xmasApply(){const r=document.documentElement,on=xmasOk()&&ls.get('xmas',true)!==false,b=document.querySelector('.wrap>.brand'),btn=$('xmasBtn');
  if(btn){btn.hidden=!xmasOk();btn.setAttribute('aria-pressed',on)}
  const mt=document.querySelector('meta[name="theme-color"]');
  if(on){r.dataset.xmas='1';if(b&&!b.dataset.ph){const i=(ls.get('xmasI',-1)+1)%XMAS_PH.length;ls.set('xmasI',i);b.dataset.ph=XMAS_PH[i];b.style.setProperty('--xbg',`url(img/xmas/${XMAS_PH[i]}.webp)`)}
    if(mt){mt.dataset.o=mt.dataset.o||mt.content;mt.content='#1d2a24'}snowStart(b);try{actsDeco()}catch(_){}}
  else{const was=r.dataset.xmas==='1';delete r.dataset.xmas;snowStop();try{actsDeco()}catch(_){}if(mt&&mt.dataset.o)mt.content=mt.dataset.o}}
/* 제목·부제는 늘 한 줄 — 제목 칸 폭은 오른쪽 동그란 버튼을 뺀 나머지인데, 글씨 크기는 화면 폭에만 맞춰져 있어
   폰의 글꼴·글자 크기 설정에 따라 조금만 넓어져도 두 줄로 내려가던 문제: 넘치면 넘친 만큼만 글씨를 줄임
   (부제는 11px보다 작아져야 하면 예전처럼 두 줄) */
(function(){const fit=(el,min)=>{if(!el||!el.isConnected)return;el.style.fontSize='';el.classList.add('fit1');
    for(let n=0;n<4;n++){const W=el.clientWidth,S=el.scrollWidth;if(!W||S<=W+0.5)return;
      const f=parseFloat(getComputedStyle(el).fontSize)*Math.max(W-10,W*.9)/S*(n?0.98:1);   /* 줄일 때는 오른쪽 버튼과 살짝 띄움 */
      if(f<min){el.classList.remove('fit1');el.style.fontSize='';return}
      el.style.fontSize=f.toFixed(2)+'px'}};
  let q=0;const run=()=>{if(q)return;q=requestAnimationFrame(()=>{q=0;fit($('brandT'),15);fit($('brandS'),11)})};
  const go=()=>{const t=$('brandT'),s=$('brandS'),h=document.querySelector('.wrap>.brand');if(!t||!h){setTimeout(go,300);return}
    const mo=new MutationObserver(run);[t,s].forEach(e=>e&&mo.observe(e,{childList:true,characterData:true,subtree:true}));
    new MutationObserver(run).observe(document.documentElement,{attributes:true,attributeFilter:['data-xmas','data-prog','lang']});
    if(window.ResizeObserver)new ResizeObserver(run).observe(h);addEventListener('resize',run);
    try{document.fonts.ready.then(run);document.fonts.addEventListener('loadingdone',run)}catch(_){}run()};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',go);else go()})();
/* 🇺🇸 영어 메뉴 (테스트 · 관리자만): 켜 두면 en.js 를 불러 메뉴·버튼 글자만 영어로 바꿈. 끌 때는 새로 고침 */
function enApply(){const b=$('enBtn'),on=ls.get('uiEn',false)===true;if(b){b.hidden=false;b.setAttribute('aria-pressed',on);b.textContent=on?'한':'EN';b.title=on?'한국어 메뉴로':'English menus'}
  if(on&&!window.__enL){window.__enL=1;const sc=document.createElement('script'),v=(document.querySelector('script[src*="app.js?v="]')||{}).src||'';sc.src='en.js?v='+(v.split('v=')[1]||Date.now());document.head.appendChild(sc)}}
document.addEventListener('click',e=>{const t=e.target.closest&&e.target.closest('#enBtn');if(!t)return;e.preventDefault();const on=ls.get('uiEn',false)===true;ls.set('uiEn',!on);if(on)location.reload();else{enApply();toast('English menus on (test)')}});
/* 화면이 옆으로 밀려 있으면 바로 제자리로 (일부 폰 브라우저가 입력칸으로 스크롤하며 가로로 밀어 버림) */
(()=>{const fix=()=>{const se=document.scrollingElement||document.documentElement;if(se.scrollLeft)se.scrollLeft=0;if(document.body.scrollLeft)document.body.scrollLeft=0;if(window.scrollX)window.scrollTo(0,window.scrollY)};
  /* 스크롤하는 도중에 되돌리면(특히 아이패드) 손가락 스크롤이 끊기며 화면이 떨림 → 스크롤이 멈춘 뒤에만 한 번 */
  let hx=0;addEventListener('scroll',()=>{if(!window.scrollX&&!(document.scrollingElement||{}).scrollLeft)return;clearTimeout(hx);hx=setTimeout(fix,160)},{passive:true});addEventListener('resize',fix);
  /* 화면 속 상자(전체 지문 등)가 옆으로 밀린 경우도 제자리로: 가로 스크롤이 없는 상자인데 옆으로 밀렸으면 0으로 */
  const fixEl=el=>{if(!el||el===document||!el.scrollLeft)return;const ox=getComputedStyle(el).overflowX;if(ox==='auto'||ox==='scroll')return;el.scrollLeft=0};
  document.addEventListener('scroll',e=>fixEl(e.target),{capture:true,passive:true});
  const sweep=()=>{fix();document.querySelectorAll('.wrap,.wrap details,.wrap .passage,.wrap .card,.wrap .tool,.wrap .body,#list').forEach(fixEl)};
  document.addEventListener('focusin',()=>{setTimeout(sweep,60);setTimeout(sweep,400)});document.addEventListener('toggle',()=>setTimeout(sweep,60),true);addEventListener('resize',()=>setTimeout(sweep,60))})();
/* 쓰기 칸 ✕: 쓰기 닫기 (숨겨 둔 [써보기] 버튼을 대신 누름) */
document.addEventListener('click',e=>{const x=e.target.closest&&e.target.closest('.wr-x');if(!x)return;e.preventDefault();e.stopPropagation();const c=$('c'+x.dataset.i),wb=c&&c.querySelector('.acts .write');if(wb)wb.click()},true);
function snowStart(b){if(xSnow||!b||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const c=document.createElement('canvas');c.className='snow';c.setAttribute('aria-hidden','true');b.prepend(c);const g=c.getContext('2d');let W=0,H=0,vis=true,raf=0;
  const fit=()=>{const d=Math.min(2,devicePixelRatio||1);W=b.clientWidth;H=b.clientHeight;c.width=W*d;c.height=H*d;g.setTransform(d,0,0,d,0,0)};fit();
  const F=Array.from({length:46},()=>({x:Math.random()*W,y:Math.random()*H,r:.6+Math.random()*1.8,v:.18+Math.random()*.45,a:.35+Math.random()*.55,p:Math.random()*6.28}));
  const step=()=>{raf=0;if(!vis||document.hidden)return;g.clearRect(0,0,W,H);for(const f of F){f.y+=f.v;f.p+=.012;f.x+=Math.sin(f.p)*.25;if(f.y>H+3){f.y=-3;f.x=Math.random()*W}
      g.globalAlpha=f.a;g.beginPath();g.arc(f.x,f.y,f.r,0,6.283);g.fillStyle='#fff';g.fill()}raf=requestAnimationFrame(step)};
  const io=new IntersectionObserver(es=>{vis=es[0].isIntersecting;if(vis&&!raf)raf=requestAnimationFrame(step)});io.observe(b);
  const ro=new ResizeObserver(fit);ro.observe(b);const vc=()=>{if(!document.hidden&&!raf)raf=requestAnimationFrame(step)};document.addEventListener('visibilitychange',vc);
  xSnow={stop(){cancelAnimationFrame(raf);io.disconnect();ro.disconnect();document.removeEventListener('visibilitychange',vc);c.remove()}};raf=requestAnimationFrame(step)}


/* 카드 버튼 글자를 한 곳에서 정리 — 아이콘 없이 짧은 글자만, 늘 한 줄 (상태가 바뀌어 글자가 다시 써져도 자동으로 맞춤) */
let playKind=null;   /* 지금 소리 내는 버튼 {i,k} — 같은 버튼을 다시 누르면 정지 */
let preT=null;function audPreWeek(){clearTimeout(preT);preT=setTimeout(()=>{const w=weeks.find(x=>x.id===curId);if(!w||!window.__audPre)return;const vs=($('voiceSel')||{}).value||'af',L=[];
  (w.sentences||[]).forEach((s,i)=>{const u=(vs!=='af'&&s.alt&&s.alt[vs])||s.audio;if(u)L.push(u);const T=ttlOf(w,i);if(T){const tu=(vs!=='af'&&T.alt&&T.alt[vs])||T.audio;if(tu)L.push(tu)}});
  let k=0;const next=()=>{if(k>=L.length)return;const p=window.__audPre(L[k++]);(p&&p.then?p:Promise.resolve()).then(next)};next();next();next()},800)}
document.addEventListener('change',e=>{if(e.target&&e.target.id==='voiceSel')audPreWeek()});
document.addEventListener('pointerdown',e=>{const b=e.target.closest&&e.target.closest('.card .play');if(!b)return;const w=weeks.find(x=>x.id===curId),s=w&&w.sentences[+b.dataset.i];if(!s||!window.__audPre)return;const vs=($('voiceSel')||{}).value||'af';window.__audPre((vs!=='af'&&s.alt&&s.alt[vs])||s.audio)},true);
function actsDeco(){const mn=$('main');if(!mn)return;mn.querySelectorAll('.card .acts button').forEach(b=>{const c=b.classList,t=b.textContent,p=b.getAttribute('aria-pressed')==='true';let lb;
  const pl=b.closest('.card.playing'),i=pl?+pl.id.slice(1):-1,on=k=>pl&&playKind&&playKind.i===i&&playKind.k===k;
  if(c.contains('play')){lb=c.contains('looping')?'반복 중':on('play')?'■ 정지':'듣기'}
  else if(c.contains('slow')){lb=on('slow')?'■ 정지':'천천히'}
  else if(c.contains('hideen')){{const nb=b.clientWidth&&b.clientWidth<44?'':' ';lb=/보기|Show/.test(t)?'영어'+nb+'보기':'영어'+nb+'숨김'}}
  else if(c.contains('write')){const op=p||/접기|닫기|Close/.test(t);lb=op?'닫기':(/받아쓰기|Dictation/.test(t)?'받아쓰기':'써보기')}
  else if(c.contains('wr-check')){lb='채점'}
  else if(c.contains('wr-clear')){lb='지우기'}
  else if(c.contains('say')){lb=sayLabel(b.dataset.mic)}
  else return;
  if(window.__enT)lb=window.__enT(lb);if(t!==lb)b.textContent=lb})}
(()=>{const mn=$('main');if(!mn)return;let q=0;new MutationObserver(()=>{if(q)return;q=1;queueMicrotask(()=>{q=0;actsDeco();audPreWeek()})}).observe(mn,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['aria-pressed','class']})})();
function snowStop(){if(xSnow){xSnow.stop();xSnow=null}}
document.addEventListener('click',e=>{const t=e.target.closest&&e.target.closest('#xmasBtn');if(!t)return;e.preventDefault();ls.set('xmas',ls.get('xmas',true)===false);xmasApply();toast(ls.get('xmas',true)!==false?'🎄 크리스마스 테마를 켰어요':'크리스마스 테마를 껐어요')});
function palPopRender(){const pp=$('palPop');if(!pp||pp.hidden)return;const rnd=palRaw(curProg)==='random',k=palOf(curProg);
  const th=ls.get('scheme','auto');
  pp.innerHTML=`<div class="pal-th"><span>🌓 화면</span>${[['auto','자동'],['light','☀️ 밝게'],['dark','🌙 어둡게']].map(([v,n])=>`<button type="button" data-th="${v}" aria-pressed="${th===v}">${n}</button>`).join('')}</div><div class="pal-mode"><button type="button" data-pal="random" aria-pressed="${rnd}">🎲 매일 바뀜</button><button type="button" data-pal="${rnd?k:(PALS[palRaw(curProg)]?palRaw(curProg):k)}" class="pm-pick" aria-pressed="${!rnd}">🎨 직접 고르기</button></div>`+
  Object.entries(PALS).map(([id,[n,c]])=>`<button type="button" data-pal="${id}" aria-pressed="${!rnd&&id===k}"${rnd&&id===k?' class="today"':''}><i style="background:${c}"></i>${n}</button>`).join('')+
  (rnd?`<p class="pal-note">오늘의 색: <b>${PALS[k][0]}</b> · 내일은 다른 색으로 바뀌어요. 색을 누르면 직접 고르기로 바뀌어요.</p>`:'')}
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('#palPop [data-th]');if(!b)return;e.preventDefault();
  const v=b.dataset.th,r=document.documentElement;ls.set('scheme',v);if(v==='auto')delete r.dataset.theme;else r.dataset.theme=v;try{applyPal()}catch(_){palPopRender()}try{xmasApply()}catch(_){}
  toast(v==='auto'?'🌓 휴대폰 설정을 따라가요':v==='dark'?'🌙 어두운 화면으로 고정했어요':'☀️ 밝은 화면으로 고정했어요')});
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('#palBtn,#palPop [data-pal]');if(!b)return;e.preventDefault();
  const pp=$('palPop');if(b.id==='palBtn'){pp.hidden=!pp.hidden;palPopRender();return}
  const id=b.dataset.pal;if(!PALS[id]&&id!=='random')return;ls.set('pal_'+curProg,id);prog.theme={...(prog.theme||{}),[curProg]:id};try{saveProg()}catch(_){}
  applyPal();toast(id==='random'?'🎲 매일 색이 바뀌어요 · 오늘은 '+PALS[palOf(curProg)][0]:'🎨 '+PALS[id][0]+' 색으로 바꿨어요')});
/* 자정이 지나거나 다시 열었을 때 오늘의 색으로 */
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&palRaw(curProg)==='random')applyPal()});
try{matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>applyPal())}catch(_){}
function renderBrand(){ensureProg();const P=PROGS[curProg];{const g=document.querySelector('#progSw [data-prog="gtv"]');if(g)g.hidden=!canGtv()}document.documentElement.dataset.prog=curProg;applyPal();const t=$('brandT'),sb=$('brandS'),ap=$('addProg');if(ap)ap.textContent=P.t.replace(' 스터디','');if(t)t.textContent=P.t;if(sb)sb.textContent=P.s;document.title=P.doc;
  document.querySelectorAll('#progSw .brand-mark').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.prog===curProg)));
  /* 고른 쪽 동그라미가 앞(왼쪽)에 오게 */
  const sw=$('progSw'),a=sw&&sw.querySelector(`[data-prog="${curProg}"]`);if(sw&&a&&sw.firstElementChild!==a)sw.insertBefore(a,sw.firstElementChild)}

/* ---------- dates ---------- */
const pad=n=>String(n).padStart(2,'0');
const ymd=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const parse=s=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d)};
const addDays=(d,n)=>{const x=new Date(d);x.setDate(x.getDate()+n);return x};
const mondayOf=d=>{const x=new Date(d.getFullYear(),d.getMonth(),d.getDate());const w=(x.getDay()+6)%7;return addDays(x,-w)};
const md=d=>`${d.getMonth()+1}/${d.getDate()}`;
const today=()=>{const n=new Date();return new Date(n.getFullYear(),n.getMonth(),n.getDate())};

/* ---------- plan ---------- */
/* 주차 기준: 전주 토요일 스터디 다음 날(일) 시작 → 이번 주 토요일 스터디 */
const startOf=w=>addDays(parse(w.monday),-1), studyOf=w=>addDays(parse(w.monday),5), prevStudyOf=w=>addDays(parse(w.monday),-2);
/* 개인 학습 기록: 각자 계정의 비공개 공간(data/users/<id>)에 저장, 안 되면 이 기기에만 저장 */
let liveDb=false, readOnly=false, nick='', canWrite=true, prog={done:{},pace:{}}, progRef=null, progTimer=null, me=null, isOwner=false, userApi=null, names={};
/* 닉네임별 개인 기록: 이 기기에 닉네임 이름으로 저장 (Claude 로그인 시 계정에도 닉네임별로 저장) */
const progKey=()=>'prog:'+nick;
const hashNick=t=>{let h=5381;for(const ch of t)h=((h*33)^ch.codePointAt(0))>>>0;return h.toString(36)};
function loadLocalProg(){
  prog={done:{},pace:{},qa:{},marks:{},weak:{},tests:{}};
  try{
    let p=JSON.parse(localStorage.getItem(progKey())||'null');
    if(!p&&!localStorage.getItem('progMigrated')){
      const old=JSON.parse(localStorage.getItem('prog')||'null');
      if(old&&old.done)p=old;
      else{p={done:{},pace:{}};for(let n=0;n<localStorage.length;n++){const k=localStorage.key(n);if(k.startsWith('done:'))p.done[k.slice(5)]=JSON.parse(localStorage.getItem(k)||'{}');if(k.startsWith('pace:'))p.pace[k.slice(5)]=JSON.parse(localStorage.getItem(k)||'"auto"')}}
      localStorage.setItem('progMigrated','1');
    }
    if(p&&p.done)prog={done:p.done||{},pace:p.pace||{},qa:p.qa||{},marks:p.marks||{},weak:p.weak||{},tests:p.tests||{},wb:p.wb||{},mine:p.mine||{},cel:p.cel||{},dq:p.dq||{}};
  }catch(e){}
}
async function attachProgRef(){
  progRef=null;if(!(db&&me&&nick&&liveDb!==null))return;
  try{
    const ref=db.collection('data/users/'+me).doc('progress-'+hashNick(nick));
    const snap=await ref.get();
    if(snap.exists){const d=snap.data();prog={done:{...prog.done,...(d.done||{})},pace:{...prog.pace,...(d.pace||{})},qa:{...(d.qa||{}),...(prog.qa||{})},marks:{...(d.marks||{}),...(prog.marks||{})},weak:{...(d.weak||{}),...(prog.weak||{})},tests:{...(d.tests||{}),...(prog.tests||{})},sig:{...(d.sig||{}),...(prog.sig||{})},wb:mergeWb(d.wb,prog.wb),mine:{...(d.mine||{}),...(prog.mine||{})},cel:{...(d.cel||{}),...(prog.cel||{})},dq:{...(d.dq||{}),...(prog.dq||{})},hl:mergeWb(d.hl,prog.hl),theme:{...(d.theme||{}),...(prog.theme||{})},sum:{...(d.sum||{}),...(prog.sum||{})},gm:(()=>{const a=d.gm||{},b=prog.gm||{},o={...a};for(const k in b)o[k]=Math.max(o[k]|0,b[k]|0);return o})(),use:(()=>{const a=d.use||{},b=prog.use||{},o={...a};for(const k in b)o[k]=k==='since'?Math.min(o[k]||b[k],b[k]):Math.max(o[k]|0,b[k]|0);return o})()}}
    progRef=ref;reconcileProg();render();
    if(snap.exists||Object.keys(prog.done||{}).length)saveProg();   /* 오프라인·다른 기기에서 쌓인 기록을 합친 결과를 서버에 다시 저장 */
  }catch(e){progRef=null}
}
window.addEventListener('online',()=>{if(!progRef&&nick)attachProgRef()});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&!progRef&&nick&&db)attachProgRef()});
/* ===== 내 단어장: 단어·숙어 옆 ☆를 누르면 담김 (닉네임별 저장, 모든 주차를 한곳에서 관리) ===== */
const wbKey=t=>String(t||'').trim().toLowerCase().replace(/\s+/g,' ');
function mergeWb(a,b){const o={...(a||{})};Object.entries(b||{}).forEach(([k,v])=>{if(!o[k]||(v&&v.at||0)>=(o[k].at||0))o[k]=v});return o}
const wbHas=t=>{const e=(prog.wb||{})[wbKey(t)];return !!(e&&!e.off)};
const wbList=()=>Object.values(prog.wb||{}).filter(e=>e&&!e.off&&!otherProg(e.wid)).sort((a,b)=>b.at-a.at);
/* 한 주 문장을 모두 외우면(✓ 외움 전부) 한 번만 특별 축하 화면 */
function checkWeekDone(){try{
  const w=weeks.find(x=>x.id===curId);if(!w)return;prog.cel=prog.cel||{};if(prog.cel[w.id])return;
  const b=bodyOf(w),d=doneOf(w.id);if(!b.length||!b.every(i=>d[i]))return;
  prog.cel[w.id]=Date.now();setTimeout(()=>celebrateWeek(w),900);
}catch(_){}}
function celebrateWeek(w){
  const b=bodyOf(w),tests=((prog.tests||{})[w.id]||[]),best=tests.length?Math.max(...tests.map(t=>t.score)):null;
  const ov=document.createElement('div');ov.className='wk-cel';ov.setAttribute('role','dialog');
  ov.innerHTML=`<div class="wk-rain">${Array.from({length:36},(_,k)=>`<span style="left:${Math.random()*100}%;animation-delay:${(Math.random()*2.2).toFixed(2)}s;animation-duration:${(2.6+Math.random()*1.8).toFixed(2)}s">${(XM()?['❄️','🎄','⭐','🎁','🔔','✨','🦌']:['🎉','✨','⭐','🌟','🏆','💯','🎊'])[k%7]}</span>`).join('')}</div>
    <div class="wk-card"><div class="wk-trophy">🏆</div><b class="wk-h">이번 주 완주!</b><div class="wk-t">${esc(w.title||'')}</div>
      <div class="wk-stats"><span><b>${b.length}</b>문장 모두 외움</span>${best!=null?`<span>모의 테스트 최고 <b>${best}</b>점</span>`:''}</div>
      <p class="wk-msg">${esc(nick||'')}님, 한 주 지문을 끝까지 외웠어요. 토요일 테스트도 자신 있게!</p>
      <div class="wk-act"><button class="ghost" id="wkListen">▶ 전체 지문 듣기</button><button class="primary" id="wkClose">닫기</button></div></div>`;
  document.body.appendChild(ov);
  try{if(navigator.vibrate)navigator.vibrate([60,60,60,60,120])}catch(_){}
  setTimeout(()=>{try{const n='praise-week.mp3',t='Congratulations! You memorized the whole passage. Amazing work!';
    if(window.__ixHas&&window.__ixHas(n)){const a=new Audio('audio/'+n);a.play().catch(()=>ttsSpeak(t,1))}else ttsSpeak(t,1)}catch(_){}},500);
  const close=()=>{ov.classList.add('out');setTimeout(()=>ov.remove(),300)};
  ov.addEventListener('click',e=>{if(e.target.id==='wkClose'||e.target===ov)close();
    if(e.target.id==='wkListen'){close();setTimeout(()=>{const bx=$('psBox');if(bx){bx.open=true;bx.scrollIntoView({block:'start',behavior:'smooth'})}const lb=$('longBtn');if(lb)lb.click()},350)}});
}
/* 한 문장이라도 새로 외움이 되면 작게 축하: 카드에 '참 잘했어요' 도장 + 이번 주 몇 개째인지 알림 */
let lastDone={id:null,set:null};
function checkSmallWins(){try{
  const w=weeks.find(x=>x.id===curId);if(!w)return;const b=bodyOf(w),d=doneOf(w.id),now=new Set(b.filter(i=>d[i]));
  if(lastDone.id!==w.id||!lastDone.set){lastDone={id:w.id,set:now};return}
  const fresh=[...now].filter(i=>!lastDone.set.has(i));lastDone.set=now;if(!fresh.length)return;
  fresh.forEach((i,k)=>setTimeout(()=>stampCard(i),k*250));
  const n=now.size,N=b.length;if(n>=N)return;   // 다 외웠으면 큰 축하 화면이 대신 나옴
  const half=Math.ceil(N/2);
  const msg=n===1?'첫 문장 외움! 시작이 반이에요':n===half?'🎯 절반 달성! 이 속도면 충분해요':N-n===1?'🔥 이제 딱 1문장 남았어요!':N-n===2?'2문장만 더 하면 완주!':['좋아요! 하나씩 쌓이고 있어요','멋져요! 계속 가 봐요','착착 외우고 있어요','오늘도 한 걸음!'][n%4];
  setTimeout(()=>toast(`⭐ 이번 주 ${n}/${N} 외움 · ${msg}`),300);
}catch(_){}}
function stampCard(i){const c=$('c'+i);if(!c)return;stampOn(c);const n=c.querySelector('.num');if(n){n.classList.remove('bump');void n.offsetWidth;n.classList.add('bump')}}
/* 빨간 '참 잘했어요' 도장: 쾅 찍히며 카드가 살짝 흔들리고 2.4초 뒤 사라짐 (완벽할 때마다 매번) */
const XM=()=>document.documentElement.dataset.xmas==='1';
/* 🔔 크리스마스 종소리: 파일 없이 브라우저에서 바로 합성 */
let bellAC=null;
function jingle(){try{if(!XM())return;bellAC=bellAC||new (window.AudioContext||window.webkitAudioContext)();const ac=bellAC;if(ac.state==='suspended')ac.resume();
  /* 'Jingle Bells'(1857, 저작권 만료) 첫 마디 '징글 벨~'을 풍성한 교회 종 음색 + 썰매 방울로, 약 1.6초 */
  const t0=ac.currentTime+.02,cmp=ac.createDynamicsCompressor();cmp.threshold.value=-14;cmp.ratio.value=4;cmp.attack.value=.003;cmp.release.value=.2;
  const out=ac.createGain();out.gain.value=.26;out.connect(cmp);cmp.connect(ac.destination);
  const bell=(f,t,v,len)=>[[1,1,1],[2,.55,.75],[3,.32,.5],[4.2,.22,.35],[5.4,.14,.25],[.5,.35,1.2]].forEach(([m,a,d])=>[-3,3].forEach(dt=>{const o=ac.createOscillator(),g=ac.createGain();o.type='sine';o.frequency.value=f*m;o.detune.value=dt;
    const L=d*len;g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(a*v*.5,t+.004);g.gain.exponentialRampToValueAtTime(.0001,t+L);o.connect(g);g.connect(out);o.start(t);o.stop(t+L+.05)}));
  const E=659.25,G=783.99;
  bell(E,t0,1,.9);bell(E,t0+.2,1,.9);bell(E,t0+.4,1.15,1.6);bell(E*2,t0+.4,.35,1.2);bell(G,t0+.4,.45,1.4);   // 미-미-미~ (마지막은 화음으로 크게)
  const n=ac.createBuffer(1,Math.floor(ac.sampleRate*.08),ac.sampleRate),dt=n.getChannelData(0);for(let i=0;i<dt.length;i++)dt[i]=(Math.random()*2-1)*Math.pow(1-i/dt.length,2.2);
  const shake=(t,v)=>{[5200,7400,9800].forEach(fq=>{const b=ac.createBufferSource(),bp=ac.createBiquadFilter(),g=ac.createGain();b.buffer=n;bp.type='bandpass';bp.frequency.value=fq;bp.Q.value=6;g.gain.value=v;b.connect(bp);bp.connect(g);g.connect(out);b.start(t)})};
  for(let k=0;k<12;k++)shake(t0+k*.1,(k%2?1.1:1.8)*(k<8?1:1-(k-7)*.18));   // 썰매 방울 '찰-찰-찰-찰'
}catch(_){}}
function stampOn(el){
  if(!el||el.querySelector(':scope > .done-stamp'))return;
  if(getComputedStyle(el).position==='static')el.style.position='relative';
  const st=document.createElement('div');st.className='done-stamp';
  if(XM()){st.classList.add('xm');st.innerHTML=`<i></i><s class="be"></s><span>${['🎄','⭐','🔔','🎁','❄️','🦌','🍪'][Math.floor(Math.random()*7)]}</span><b>참 잘했어요</b><small>Merry Christmas</small><em class="bow">🎀</em>`}
  else st.innerHTML=`<i></i><span>${['💮','🌸','⭐','🍀','👍','💯','🏅'][Math.floor(Math.random()*7)]}</span><b>참 잘했어요</b>`;
  el.appendChild(st);if(st.classList.contains('xm'))setTimeout(jingle,180);el.classList.remove('thump');void el.offsetWidth;el.classList.add('thump');
  setTimeout(()=>{st.classList.add('fade');el.classList.remove('thump')},2400);setTimeout(()=>st.remove(),3000);
}
function saveProg(){checkWeekDone();checkSmallWins();
  try{localStorage.setItem(progKey(),JSON.stringify(prog))}catch(e){}
  if(!progRef)return;clearTimeout(progTimer);
  progTimer=setTimeout(()=>{progRef.set({done:prog.done,pace:prog.pace,qa:prog.qa||{},marks:prog.marks||{},weak:prog.weak||{},tests:prog.tests||{},sig:prog.sig||{},wb:prog.wb||{},mine:prog.mine||{},cel:prog.cel||{},dq:prog.dq||{},hl:prog.hl||{},sum:prog.sum||{},gm:prog.gm||{},use:prog.use||{},theme:prog.theme||{},nick:nick,updated:Date.now()}).catch(()=>{progRef=null})},600);
}
const doneOf=id=>prog.done[id]||{};
/* 공부 가능한 날: 배정 다음 날(일) ~ 테스트 전날(금) = 6일 */
const STUDY_DAYS=6;
const bodyCount=w=>(w.sentences||[]).filter(s=>!s.isTitle).length;
/* A. 테스트 전까지 못 끝내는 분량은 고를 수 없음 */
const paceOk=(w,p)=>Math.ceil(bodyCount(w)/p)<=STUDY_DAYS;
const paceOf=w=>{const p=prog.pace[w.id]||'auto';return p!=='auto'&&!paceOk(w,+p)?'auto':p};
function perDay(w){const p=paceOf(w);return p==='auto'?Math.max(1,Math.ceil(bodyCount(w)/STUDY_DAYS)):+p}
const chunk=(arr,n)=>{const o=[];for(let k=0;k<arr.length;k+=n)o.push(arr.slice(k,k+n));return o};
/* C. '남은 기간 맞춤': 오늘부터 금요일까지, 아직 암기 체크 안 한 문장만 고르게 다시 나눔 */
function autoInfo(w){
  const ti=Math.round((today()-startOf(w))/864e5);
  if(paceOf(w)!=='auto'||ti<0||ti>=STUDY_DAYS)return null;
  const body=w.sentences.map((_,i)=>i).filter(i=>!w.sentences[i].isTitle), done=doneOf(w.id);
  const rem=body.filter(i=>!done[i]), left=STUDY_DAYS-ti;
  return {ti,rem,left,per:rem.length?Math.ceil(rem.length/left):0};
}
function plan(w){
  const body=w.sentences.map((_,i)=>i).filter(i=>!w.sentences[i].isTitle);
  const p=paceOf(w);
  if(p!=='auto'){const d=chunk(body,+p);return d.length?d:[[]]}
  const base=chunk(body,Math.max(1,Math.ceil(body.length/STUDY_DAYS)));
  while(base.length<STUDY_DAYS)base.push([]);
  const a=autoInfo(w);
  if(!a){while(base.length>1&&!base[base.length-1].length)base.pop();return base}
  const days=base.slice(0,a.ti);
  for(let d=0;d<a.left;d++)days.push(a.per?a.rem.slice(d*a.per,(d+1)*a.per):[]);
  return days;
}
/* 2026-11-15: 하루 분량 나눠 외우기 없앰 — 늘 전체 문장 화면 */
function todayView(w){return 'all'}
const WD=['일','월','화','수','목','금','토'];
const mdw=d=>`${md(d)}(${WD[d.getDay()]})`;
function numLabel(w,i){const s=w.sentences;if(s[i].isTitle)return 'T';return s[0]?.isTitle?i:i+1}

/* ---------- render ---------- */
/* 입·귀 동그라미를 누르면 입트영 ↔ 귀트영 전환 (각자 마지막으로 보던 주차로) */
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('#progSw .brand-mark');if(!b)return;e.preventDefault();
  const p=b.dataset.prog;if(!PROGS[p]||p===curProg)return;
  try{stop()}catch(_){}{const la=$('longAudio');if(la)la.pause()}
  wbView=false;writeOpen.clear();revealed.clear();hiddenEn.clear();doneSeen.clear();hideSeed={};try{openDet.clear();openVoc.clear()}catch(_){}
  curProg=p;ls.set('prog',p);weeks=allWeeks.filter(w=>progOf(w)===curProg);
  const last=ls.get(lastKey(),null),thisMon=weekIdFor(ymd(mondayOf(today())));
  curId=(weeks.find(w=>w.id===last)||weeks.find(w=>w.id===thisMon)||weeks[0]||{}).id||null;
  view=curId?todayView(weeks.find(w=>w.id===curId)):null;
  $('addPanel').hidden=true;renderBrand();full();window.scrollTo(0,0);
  toast(PROGS[p].t.replace(' 스터디','')+(weeks.length?'로 바꿨어요':' — 아직 주차가 없어요. [+ 새 주차]로 지문을 올려 주세요'))});
function renderWeeks(){
  $('weekRow').innerHTML=`<button class="chip wbchip" id="wbChip" aria-pressed="${wbView}">⭐ 내 단어장${wbList().length?` <b>${wbList().length}</b>`:''}</button>`+weeks.map(w=>`<button class="chip" data-week="${esc(w.id)}" aria-pressed="${!wbView&&w.id===curId}" title="${esc(w.title)} · ${md(studyOf(w))} 테스트">${esc(w.title)}</button>`).join('')+'';{const ab=$('addBtn');if(ab)ab.hidden=!canWrite}
}
/* ✍ 써보기: 외운 문장을 직접 입력하고 원문과 단어 단위로 비교 (로그인 없이도 사용 가능) */
const writeOpen=new Set(), writeDraft={}, writeRes={};
const normTok=x=>x.toLowerCase().replace(/[’‘]/g,"'").replace(/[^a-z0-9']/g,'');
/* 숫자: 240 = two hundred forty = two hundred and forty, 21st = twenty-first — 같은 값이면 맞음 */
const NUM_ONES={zero:0,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19};
const NUM_TENS={twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90};
const NUM_ORD={first:1,second:2,third:3,fourth:4,fifth:5,sixth:6,seventh:7,eighth:8,ninth:9,tenth:10,eleventh:11,twelfth:12,thirteenth:13,fourteenth:14,fifteenth:15,sixteenth:16,seventeenth:17,eighteenth:18,nineteenth:19,twentieth:20,thirtieth:30,fortieth:40,fiftieth:50,sixtieth:60,seventieth:70,eightieth:80,ninetieth:90,hundredth:100,thousandth:1000};
const NUM_SCALE={hundred:100,thousand:1000,million:1e6,billion:1e9};
const numPart=p=>p in NUM_ONES||p in NUM_TENS||p in NUM_SCALE||p in NUM_ORD;
const isNumWord=w=>{const p=w.split('-');return p.every(numPart)&&p.length<=2};
/* 단어 묶음 → 값: 'two hundred forty' → 240, 'twenty-first' → 21(서수) */
function numVal(words){let total=0,cur=0,ord=false;
  for(const w of words)for(const p of w.split('-')){
    if(p in NUM_ONES)cur+=NUM_ONES[p];else if(p in NUM_TENS)cur+=NUM_TENS[p];
    else if(p in NUM_ORD){const v=NUM_ORD[p];ord=true;if(v>=100){cur=(cur||1)*v;}else cur+=v}
    else if(p==='hundred')cur=(cur||1)*100;else if(p in NUM_SCALE){total+=(cur||1)*NUM_SCALE[p];cur=0}
  }return {v:total+cur,ord}}
const ordSuf=n=>{const t=n%100;return t>=11&&t<=13?'th':['th','st','nd','rd'][n%10]||'th'};
/* 문장 → 토큰 [{t:보이는 글자, k:비교 키}] — 쉼표는 따로 한 토큰(빠지거나 더 쓰면 틀림) */
/* 줄임말과 풀어 쓴 말은 같은 것으로 채점: I'm = I am, don't = do not, can't = cannot = can not … */
const CONTR=(()=>{const m={"i'm":'i am',"let's":'let us',"can't":'can not','cannot':'can not',"won't":'will not',"shan't":'shall not',"ain't":'is not'};
  ['you','we','they'].forEach(p=>m[p+"'re"]=p+' are');
  ['he','she','it','that','there','what','who','where','here','how'].forEach(p=>m[p+"'s"]=p+' is');
  ['i','you','we','they','who','would','should','could','might','must'].forEach(p=>m[p+"'ve"]=p+' have');
  ['i','you','he','she','it','we','they','that','there','who'].forEach(p=>{m[p+"'ll"]=p+' will';m[p+"'d"]=p+' would'});
  ['do','does','did','is','are','was','were','have','has','had','would','should','could','must','need','might'].forEach(v=>m[v+"n't"]=v+' not');
  return m})();
const CONTR_PAIRS=new Set(Object.values(CONTR));
const coreOf=w=>String(w||'').toLowerCase().replace(/[’‘]/g,"'").replace(/^[^a-z0-9']+|[^a-z0-9']+$/g,'');
function tokenize(text){
  const raw=[];
  for(let w of (text||'').trim().split(/\s+/).filter(Boolean)){
    w=w.replace(/[’‘]/g,"'");
    const lead=[];while(/^[,，]/.test(w)){lead.push(',');w=w.slice(1)}
    let trail=[];const m=w.match(/^(.*?)([,，][^a-zA-Z0-9]*)$/);
    if(m&&m[1]){w=m[1];trail=[','];}
    /* 단어 사이 쉼표(apples,oranges) — 숫자 1,000 은 그대로 */
    const parts=w.split(/(?<![0-9])[,，]|[,，](?![0-9])/);
    lead.forEach(c=>raw.push(c));
    parts.forEach((p,i)=>{if(i)raw.push(',');if(p)raw.push(p)});
    trail.forEach(c=>raw.push(c));
  }
  const out=[];
  for(let i=0;i<raw.length;i++){
    const w=raw[i];
    if(w===','){out.push({t:',',k:','});continue}
    const core=w.toLowerCase().replace(/^[^a-z0-9$]+|[^a-z0-9%]+$/g,'');
    /* 숫자로 쓴 경우: 240, 1,000, $5, 30%, 21st */
    const dm=core.match(/^\$?([0-9][0-9,]*(?:\.[0-9]+)?)(st|nd|rd|th|%)?$/);
    if(dm){const v=dm[1].replace(/,/g,'');let t=w,pc=dm[2]==='%';
      if(!pc&&/^percent\b/i.test(raw[i+1]||'')){t+=' '+raw[++i];pc=true}
      out.push({t,k:'#'+v+(dm[2]&&!pc?'o':'')+(pc?'%':'')});continue}
    /* 영어로 쓴 숫자 묶음 (and 는 숫자 사이에서만) */
    if(isNumWord(core)){
      const grp=[w],ws=[core];let j=i+1;
      while(j<raw.length&&raw[j]!==','&&!/[.!?;:]$/.test(raw[j-1])){
        const c=raw[j].toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9-]+$/g,'');
        if(isNumWord(c)){grp.push(raw[j]);ws.push(c);j++;if(/[.!?;:]$/.test(raw[j-1]))break;continue}
        if(c==='and'&&j+1<raw.length){const c2=raw[j+1].toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9-]+$/g,'');
          if(isNumWord(c2)&&ws.some(x=>/hundred|thousand|million|billion/.test(x))){grp.push(raw[j]);j++;continue}}
        break}
      const {v,ord}=numVal(ws);let pc=false;
      if(/^percent\b/i.test(raw[j]||'')){grp.push(raw[j]);j++;pc=true}
      out.push({t:grp.join(' '),k:'#'+v+(ord?'o':'')+(pc?'%':'')});i=j-1;continue}
    {const c=coreOf(w);
      if(CONTR[c]){out.push({t:w,k:'~'+CONTR[c].replace(' ','_')});continue}
      const nx=raw[i+1];
      if(nx&&nx!==','&&!/[.!?;:]$/.test(w)){const pair=c+' '+coreOf(nx);if(CONTR_PAIRS.has(pair)){out.push({t:w+' '+nx,k:'~'+pair.replace(' ','_')});i++;continue}}}
    /* 14-month-old = fourteen-month-old: 하이픈 낱말 속 숫자 단어를 숫자로 */
    if(/-/.test(core)){const ps=core.split('-');let k=0;const nums=[];while(k<ps.length&&isNumWord(ps[k])){nums.push(ps[k]);k++}
      if(nums.length&&k<ps.length){const {v}=numVal(nums);out.push({t:w,k:v+ps.slice(k).join('')});continue}
      if(/^[0-9]+$/.test(ps[0])&&ps.length>1){out.push({t:w,k:ps[0]+ps.slice(1).join('')});continue}}
    out.push({t:w,k:normTok(w)});
  }
  return out.filter(o=>o.k);
}
/* 단어 정렬: 맞음 0, 철자 비슷하면 0.6, 다른 단어로 바꿈 1, 빠짐/더 씀 1 — 오타는 '바꿔 쓴 단어'로 짝지어짐 */
function charDist(a,b){const m=a.length,n=b.length,d=Array.from({length:m+1},(_,x)=>[x,...Array(n).fill(0)]);for(let y=1;y<=n;y++)d[0][y]=y;
  for(let x=1;x<=m;x++)for(let y=1;y<=n;y++)d[x][y]=Math.min(d[x-1][y]+1,d[x][y-1]+1,d[x-1][y-1]+(a[x-1]===b[y-1]?0:1));return d[m][n]}
const similar=(a,b)=>a&&b&&a[0]!=='#'&&b[0]!=='#'&&Math.max(a.length,b.length)>=4&&charDist(a,b)<=Math.ceil(Math.max(a.length,b.length)*0.4);
function alignWords(ans,usr){
  const A=ans.map(o=>o.k),U=usr.map(o=>o.k),n=A.length,m=U.length;
  const C=Array.from({length:n+1},()=>new Float32Array(m+1));
  for(let x=0;x<=n;x++)C[x][0]=x;for(let y=0;y<=m;y++)C[0][y]=y;
  const sc=(a,b)=>a===b?0:(a===','||b===',')?2:similar(a,b)?0.6:1;
  for(let x=1;x<=n;x++)for(let y=1;y<=m;y++)C[x][y]=Math.min(C[x-1][y-1]+sc(A[x-1],U[y-1]),C[x-1][y]+1,C[x][y-1]+1);
  const out=[];let x=n,y=m;
  while(x>0||y>0){
    if(x>0&&y>0&&Math.abs(C[x][y]-(C[x-1][y-1]+sc(A[x-1],U[y-1])))<1e-6){
      if(A[x-1]===U[y-1])out.push(['ok',ans[x-1].t,'',false,ans[x-1].k]);else out.push(['sub',usr[y-1].t,ans[x-1].t,similar(A[x-1],U[y-1]),ans[x-1].k]);x--;y--;
    }else if(x>0&&Math.abs(C[x][y]-(C[x-1][y]+1))<1e-6){out.push(['miss',ans[x-1].t,'',false,ans[x-1].k]);x--}
    else{out.push(['bad',usr[y-1].t,'',false,usr[y-1].k]);y--}
  }
  return out.reverse();
}
function gradeText(ansT,usrT,speech){
  const ans=tokenize(ansT), usr0=tokenize(usrT);
  if(!usr0.length)return null;
  /* 하이픈 없이 띄어 쓴 경우(14 month old)도 14-month-old 와 같게 */
  const hk=new Set(ans.filter(o=>/-/.test(o.t)).map(o=>o.k)),usr=[];
  for(let i=0;i<usr0.length;i++){let hit=null;
    if(hk.size)for(let n=2;n<=4&&i+n<=usr0.length&&!hit;n++){const seg=usr0.slice(i,i+n);if(seg.some(o=>o.k===','))break;
      const tk=tokenize(seg.map(o=>o.t.replace(/[.,!?;:]+$/,'')).join('-'));if(tk.length===1&&hk.has(tk[0].k))hit={t:seg.map(o=>o.t).join(' '),k:tk[0].k,n}}
    if(hit){usr.push({t:hit.t,k:hit.k});i+=hit.n-1}else usr.push(usr0[i])}
  const d=alignWords(ans,usr), isC=o=>o[4]===',';optCommas(d);
  /* 말하기로 채점: 말에는 쉼표가 없으니 쉼표는 보지 않음 */
  if(speech)d.forEach(e=>{if(e[4]===','&&(e[0]==='bad'||e[0]==='miss')){e[5]=e[0]==='bad'?'b':'m';e[0]='opt'}});
  const total=ans.length;
  const sub=d.filter(x=>x[0]==='sub'&&!x[3]).length, spell=d.filter(x=>x[0]==='sub'&&x[3]).length;
  const miss=d.filter(x=>x[0]==='miss'&&!isC(x)).length, bad=d.filter(x=>x[0]==='bad'&&!isC(x)).length;
  const cmiss=d.filter(x=>x[0]==='miss'&&isC(x)).length, cbad=d.filter(x=>x[0]==='bad'&&isC(x)).length;
  const okAll=d.filter(x=>x[0]==='ok'||(x[0]==='opt'&&x[5]==='m')).length;   /* 넣어도 빼도 되는 쉼표는 맞은 것으로 */
  const perfect0=okAll===total&&!sub&&!spell&&!miss&&!bad&&!cmiss&&!cbad;
  const score=perfect0?100:Math.min(99,total?Math.round(okAll/(total+bad+cbad)*100):0), perfect=okAll===total&&!sub&&!spell&&!miss&&!bad&&!cmiss&&!cbad;
  /* 단어는 다 맞고 쉼표만 틀림 → '거의 완벽' (외움 체크는 아직) */
  const almost=!perfect&&!sub&&!spell&&!miss&&!bad&&(cmiss+cbad)>0;
  return {d,score,sub,spell,miss,bad,cmiss,cbad,perfect,almost};
}
let sayNext=null;   /* 방금 [말하기]로 채운 카드 번호 → 이번 채점은 쉼표를 보지 않음 */
function grade(w,i){const T=ttlOf(w,i),sp=sayNext===i;sayNext=null;return gradeText((T?T.en+' ':'')+w.sentences[i].en,writeDraft[curId+'|'+i]||'',sp)}
/* 하이픈 낱말(fourteen-month-year ↔ 14-month-old)은 조각별로 비교해 틀린 조각만 표시 (숫자 단어 = 숫자) */
function hyDiff(x,y){if(!/-/.test(x)||!/-/.test(y))return '';
  const tail=String(x).match(/[^A-Za-z0-9'-]*$/)[0],xs=String(x).slice(0,x.length-tail.length).split('-'),ys=String(y).replace(/[^A-Za-z0-9'-]+$/,'').split('-');
  if(xs.length!==ys.length)return '';
  const key=p=>{const c=p.toLowerCase().replace(/[^a-z0-9']/g,'');return isNumWord(c)?String(numVal([c]).v):c};
  if(!xs.some((p,i)=>key(p)===key(ys[i])))return '';
  return xs.map((p,i)=>key(p)===key(ys[i])?`<span class="ok">${esc(p)}</span>`:`<span class="sub"><s>${esc(p)}</s>→<b>${esc(ys[i])}</b></span>`).join('<span class="ok">-</span>')+(tail?`<span class="ok">${esc(tail)}</span>`:'')}
/* 쉼표는 앞 단어에 붙여서 표시, 빠진 쉼표는 눈에 띄게 */
/* 쉼표를 틀렸을 때, 그 자리에 맞는 쉼표 규칙을 짧게 알려 줌 */
/* 넣어도 빼도 맞는 쉼표: 문장 맨 앞 부사·연결어 뒤(Especially, / However, / Of course,), 짧은 When/If… 절 뒤 — 틀림으로 세지 않음 */
const INTROW=/^(however|so|then|also|still|anyway|besides|meanwhile|finally|first|second|third|luckily|fortunately|unfortunately|actually|honestly|plus|now|well|yes|no|oh|instead|later|today|yesterday|recently|especially|usually|sometimes|personally|basically|originally|surprisingly|interestingly|naturally|obviously|generally|eventually|suddenly|thankfully|sadly|hopefully|clearly|frankly|lastly|additionally|moreover|furthermore|therefore|nowadays|lately|initially|currently|again)$/;
const INTRO2=/^(of course|in fact|after that|these days|for example|for instance|in addition|at first|in the end|at last|by the way|as a result|on the other hand|in short|to be honest|in my case|for me|back then|right now|last year|this year|last week|this week)$/;
function optCommas(d){const W=e=>String(e[0]==='bad'?e[1]:(e[0]==='sub'?e[2]:e[1])||'').toLowerCase().replace(/[^a-z']/g,'');
  const aw=[];d.forEach((e,n)=>{if(e[4]!==','&&e[0]!=='bad')aw.push({n,w:W(e)})});const first=aw.length?aw[0].w:'';
  let seenC=false;
  d.forEach((e,n)=>{if(e[4]!==','){return}
    if(e[0]==='ok'){seenC=true;return}if(e[0]!=='bad'&&e[0]!=='miss')return;
    const pre=aw.filter(o=>o.n<n),b=pre.length,pv=b?pre[b-1].w:'',pv2=b>1?pre[b-2].w+' '+pv:'',pv3=b>2?pre[b-3].w+' '+pv2:'';
    let opt=false;
    if(b===1&&INTROW.test(pv))opt=true;
    else if((b===2&&INTRO2.test(pv2))||(b===3&&INTRO2.test(pv3)))opt=true;
    else if(!seenC&&SUBW.test(first)&&b>=3&&b<=9&&!SUBW.test(pv))opt=true;   /* 짧은 When/If… 절 끝 */
    if(opt){e[5]=e[0]==='bad'?'b':'m';e[0]='opt'}
    seenC=true})}
const SUBW=/^(when|because|if|before|after|until|while|since|although|though|unless|as|once|whenever|where)$/;
const LINKW=/^(however|so|then|also|still|anyway|besides|meanwhile|finally|first|second|luckily|fortunately|unfortunately|actually|honestly|plus|now|well|yes|no|oh|instead|later|today|yesterday|recently)$/;
function commaTips(r){if(!r||!r.d)return '';const D=r.d,W=e=>String(e[0]==='bad'?e[1]:(e[1]||e[2])||'').toLowerCase().replace(/[^a-z']/g,'');
  const words=D.filter(e=>e[4]!==','&&e[0]!=='bad').map(W),first=words[0]||'',out=new Set();
  D.forEach((e,n)=>{if(e[4]!==','||e[0]==='ok'||e[0]==='opt')return;
    let nx='',pv='',before=0;for(let j=n+1;j<D.length;j++)if(D[j][4]!==','){nx=W(D[j]);break}
    for(let j=n-1;j>=0;j--)if(D[j][4]!==','){if(!pv)pv=W(D[j]);if(D[j][0]!=='bad')before++}
    if(e[0]==='bad'){
      if((SUBW.test(first)&&before>1&&!SUBW.test(nx))||(before<=2&&LINKW.test(pv)))out.add('이 쉼표는 써도 틀린 것은 아니에요. 문장 앞의 When/If… 절이나 연결어 뒤 쉼표는 원문처럼 짧은 문장에서는 생략하기도 해요.');
      else if(nx==='that')out.add('<b>that</b> 앞에는 쉼표를 찍지 않아요. (I think <u>that</u> …)');
      else if(SUBW.test(nx))out.add(`문장 뒤에 이어지는 <b>${nx}</b> 절 앞에는 보통 쉼표를 찍지 않아요. (I was happy <u>${nx}</u> …) — ${nx} 절이 문장 맨 앞에 올 때만 그 절 끝에 쉼표를 찍어요.`);
      else if(nx==='to'||nx==='and'&&before<4)out.add('짧은 말을 이어 줄 때(A and B, to + 동사)는 쉼표를 넣지 않아요.');
      else out.add('주어와 동사, 동사와 목적어 사이처럼 한 덩어리로 이어지는 말은 쉼표로 끊지 않아요.')}
    else{
      if(SUBW.test(first)&&before>1)out.add(`<b>${first[0].toUpperCase()+first.slice(1)}</b> …로 시작하는 절이 문장 앞에 오면, 그 절이 끝나는 곳에 쉼표를 찍어요. (<u>When I got home,</u> I …)`);
      else if(before<=2&&(LINKW.test(pv)||LINKW.test(first)))out.add('문장 맨 앞의 연결어·부사(However, So, Luckily, After that 등) 뒤에는 쉼표를 찍어요.');
      else if(/^(and|but|so|or|yet)$/.test(nx))out.add(`두 문장(주어+동사)을 <b>${nx}</b>로 이을 때는 ${nx} 앞에 쉼표를 찍어요. (I was tired<u>, ${nx}</u> I …)`);
      else if(/^(which|who|where)$/.test(nx))out.add(`앞말에 설명을 덧붙이는 <b>, ${nx}</b> 앞에는 쉼표를 찍어요.`);
      else if(/^(too|either)$/.test(nx))out.add(`문장 끝의 <b>${nx}</b> 앞에는 쉼표를 넣기도 해요(생략해도 됨).`);
      else out.add('이름을 부를 때(Lulu, …), 나열할 때(A, B, and C), 말을 덧붙일 때 쉼표를 찍어요.')}});
  return [...out]}
/* 문법 첨삭: 자주 틀리는 유형(관사·시제·단복수·3인칭 -s·전치사·숙어 어순)을 규칙으로 찾아 짧게 안내 */
const ARTW=/^(a|an|the)$/,PREPW=/^(in|on|at|to|for|with|by|of|from|about|into|onto|during|since|until|after|before|over|under)$/;
const DAYW=/^(monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekends?|weekdays?|christmas|birthday)s?$/,MONW=/^(january|february|march|april|may|june|july|august|september|october|november|december|spring|summer|fall|autumn|winter|morning|afternoon|evening|\d{4}s?)$/;
const PASTW=/^(ago|yesterday|last|once|then|earlier)$/,PRON3=/^(he|she|it|this|that|everyone|everybody|someone|somebody|nobody|everything|something|nothing|who)$/;
const PLUR=/^(two|three|four|five|six|seven|eight|nine|ten|\d+|many|some|these|those|several|few|both|all|various|other|lots|plenty|numerous)$/,PARTW=/^(up|out|off|on|down|back|in|away|over|around)$/,OBJP=/^(him|her|it|them|me|us|you)$/;
const IRR={went:'go',came:'come',saw:'see',took:'take',got:'get',had:'have',made:'make',was:'is',were:'are',brought:'bring',thought:'think',said:'say',told:'tell',found:'find',gave:'give',knew:'know',left:'leave',felt:'feel',kept:'keep',began:'begin',ate:'eat',bought:'buy',ran:'run',sat:'sit',wrote:'write',met:'meet',spent:'spend',taught:'teach',caught:'catch',heard:'hear',paid:'pay',sent:'send',slept:'sleep',lost:'lose',became:'become',fell:'fall',held:'hold',drove:'drive',chose:'choose',spoke:'speak',woke:'wake',did:'do',could:'can',would:'will'};
function grammarTips(r){if(!r||!r.d)return [];const L=x=>String(x||'').toLowerCase().replace(/[^a-z0-9']/g,'');
  const A=[],U=[],out=new Map();   /* A: 정답 쪽 단어열, U: 내가 쓴 단어열 */
  r.d.forEach((e,n)=>{if(e[4]===',')return;const t=e[0];if(t!=='bad')A.push({w:L(t==='sub'?e[2]:e[1]),t,u:t==='sub'?L(e[1]):'',n});if(t!=='miss')U.push(L(e[1]))});
  const all=A.map(o=>o.w),past=all.some(w=>PASTW.test(w)),add=(k,h)=>{if(!out.has(k))out.set(k,h)};
  A.forEach((o,i)=>{const pv=i?A[i-1].w:'',nx=A[i+1]?A[i+1].w:'',w=o.w,u=o.u;
    /* 관사 */
    if(o.t==='miss'&&ARTW.test(w))add('art-'+w,w==='the'?`<b>the</b>가 빠졌어요 — 앞에서 말했거나 서로 아는 <u>그</u> 대상 앞에는 the를 붙여요. (<u>the</u> ${esc(nx)})`:`<b>${w}</b>가 빠졌어요 — 셀 수 있는 명사 하나를 처음 말할 땐 a/an을 붙여요. (<u>${w}</u> ${esc(nx)})`);
    else if(o.t==='sub'&&ARTW.test(w)&&ARTW.test(u))add('art-s',(w==='an'||u==='an')&&w!=='the'&&u!=='the'?'모음 소리로 시작하는 말 앞에는 <b>an</b>, 나머지는 <b>a</b>예요. (<u>an</u> hour, <u>a</u> university)':`처음 말하는 하나는 <b>a</b>, 이미 아는 <u>그</u> 대상은 <b>the</b>예요. (${esc(u)} → <b>${w}</b>)`);
    else if(o.t==='sub'&&u&&w!==u&&!ARTW.test(w)){
      const base=IRR[w];
      /* 시제 */
      if((base&&(u===base||u===base+'s'||u===base+'es'))||(/ed$/.test(w)&&(u===w.slice(0,-2)||u===w.slice(0,-1)||u===w.slice(0,-2)+'s'||u===w.slice(0,-1)+'s'||(w.endsWith('ied')&&u===w.slice(0,-3)+'y')))){
        add('tense',past?`<b>ago·yesterday·last</b>처럼 과거를 나타내는 말이 있으면 동사도 과거형으로 써요. (${esc(u)} → <b>${w}</b>)`:`이야기가 지난 일이라면 동사도 과거형으로 맞춰요. (${esc(u)} → <b>${w}</b>)`)}
      else if((IRR[u]&&(w===IRR[u]||w===IRR[u]+'s'))||(/ed$/.test(u)&&(w===u.slice(0,-2)||w===u.slice(0,-1)||w+'ed'===u)))
        add('tense2',`지금도 그런 일·늘 하는 일은 현재형으로 써요. (${esc(u)} → <b>${w}</b>)`);
      /* 단수·복수 / 3인칭 -s */
      else if(w===u+'s'||w===u+'es'||(w.endsWith('ies')&&u===w.slice(0,-3)+'y')||(u==='have'&&w==='has')||(u==='do'&&w==='does')){
        if(PRON3.test(pv)||u==='have'||u==='do'||(pv&&!PLUR.test(pv)&&/^[A-Z]/.test(r.d[A[i-1].n][1]||'')&&i>1))add('s3',`주어가 he·she·it(또는 한 사람·한 개)이면 현재형 동사에 <b>-s</b>를 붙여요. (${esc(u)} → <b>${w}</b>)`);
        else if(PLUR.test(pv)||!PREPW.test(nx))add('pl',`둘 이상이면 명사 끝에 <b>-s</b>를 붙여요. (${esc(u)} → <b>${w}</b>)`)}
      else if(u===w+'s'||u===w+'es'||(u==='has'&&w==='have')||(u==='does'&&w==='do'))
        add('pl2',PLUR.test(pv)?`여기는 -s를 붙이지 않아요. (${esc(u)} → <b>${w}</b>)`:`I·you·we·they 뒤나 조동사(can·will·to) 뒤 동사, 하나뿐인 명사에는 <b>-s</b>를 붙이지 않아요. (${esc(u)} → <b>${w}</b>)`);
      /* 전치사 */
      else if(PREPW.test(w)&&PREPW.test(u)){
        if(w==='on'&&DAYW.test(nx))add('p-on','요일·날짜·특별한 날 앞에는 <b>on</b>을 써요. (<u>on</u> Monday, <u>on</u> my birthday)');
        else if(w==='in'&&(MONW.test(nx)||(nx==='the'&&A[i+2]&&MONW.test(A[i+2].w))))add('p-in','달·계절·연도·하루 중 시간대 앞에는 <b>in</b>을 써요. (<u>in</u> May, <u>in</u> the morning)');
        else if(w==='at'&&/^(night|noon|midnight|\d)/.test(nx))add('p-at','정확한 시각·밤·정오 앞에는 <b>at</b>을 써요. (<u>at</u> 7, <u>at</u> night)');
        else add('p-'+i,`<b>${esc(pv)} ${w}</b> ${esc(nx)} — 전치사는 앞뒤 말과 한 덩어리로 외워 두세요. (${esc(u)} → <b>${w}</b>)`)}}
    else if(o.t==='miss'&&PREPW.test(w)&&pv)add('pm-'+i,`<b>${w}</b>가 빠졌어요 — <u>${esc(pv)} ${w}</u>를 한 덩어리로 기억하세요.`);
    /* 숙어 어순: sign him up */
    if(OBJP.test(w)&&PARTW.test(nx)&&pv){const k=U.findIndex((x,j)=>x===pv&&U[j+1]===nx&&U[j+2]===w);
      if(k>=0)add('pv',`대명사(${w})는 <b>${esc(pv)} … ${nx}</b> 사이에 넣어요. (<u>${esc(pv)} ${w} ${nx}</u> ○ / ${esc(pv)} ${nx} ${w} ✕)`)}});
  return [...out.values()]}
function fixTips(r){const g=grammarTips(r),c=commaTips(r),all=[...g,...c].slice(0,4);
  return all.length?`<div class="cm-tip"><b class="cm-h">💡 고쳐 쓰기 팁</b><ul>${all.map(x=>`<li>${x}</li>`).join('')}</ul></div>`:''}
const diffHtml=r=>`<div class="wr-diff">${r.d.map(([t,x,y,s,k],n)=>{const sp=n&&k!==','?' ':'';
  if(t==='opt')return r.d[n][5]==='b'?`<span class="ok pun" title="넣어도 빼도 되는 쉼표">,</span>`:'';
  if(k===','&&t!=='ok')return t==='bad'?`<s class="bad pun" title="쉼표 더 씀 — 지우세요">,</s>`:`<span class="${t} pun" title="쉼표 빠짐">,</span>`;
  return sp+(t==='sub'?(hyDiff(x,y)||`<span class="sub"><s>${esc(x)}</s>→<b>${esc(y)}</b></span>`):`<span class="${t}">${esc(x)}</span>`)}).join('')}</div>${fixTips(r)}`;
const errCount=r=>[r.spell?`철자 ${r.spell}`:'',r.sub?`다른 단어 ${r.sub}`:'',r.miss?`빠짐 ${r.miss}`:'',r.bad?`더 씀 ${r.bad}`:'',r.cmiss?`쉼표 빠짐 ${r.cmiss}`:'',r.cbad?`쉼표 더 씀 ${r.cbad}`:''].filter(Boolean).join(' · ');
/* 4. 약점 기록: 써보기·모의 테스트 결과를 닉네임별로 누적 */
function recordWeak(wid,i,r,save=true){
  prog.weak=prog.weak||{};const W=prog.weak[wid]=prog.weak[wid]||{};
  const e=W[i]={...(W[i]||{n:0,best:0,words:{}})};e.words={...(e.words||{})};
  e.n=(e.n||0)+1;e.last=r.score;e.best=Math.max(e.best||0,r.score);e.at=Date.now();
  r.d.forEach(o=>{if(o[0]==='sub'||o[0]==='miss'){const k=(o[0]==='sub'?o[2]:o[1]).replace(/[.,!?;:"“”]+$/,'');if(o[4]!==','&&normTok(k))e.words[k]=(e.words[k]||0)+1}});
  if(save)saveProg();
}
const weakOf=(wid,i)=>((prog.weak||{})[wid]||{})[i];
/* 카드 하나의 상태(암기 완료·영어 가리기·써보기 기록)와 진행률만 그 자리에서 바꿈 */
function patchCardState(w,i){
  const c=$('c'+i);if(!c)return false;
  const dn=doneOf(w.id),hid=hiddenEn.has(i);
  c.classList.toggle('done',!!dn[i]);c.classList.toggle('en-off',hid);   /* 영어를 가리면 영어 줄을 통째로 숨김(회색 네모칸 없음) */
  {const k=document.querySelector(`#kpBox .kpsg-s[data-bkcard="${i}"]`);if(k)k.classList.toggle('kpsg-done',!!dn[i])}   /* 한글 전체 글의 외움 표시도 같이 */
  const en=c.querySelector('.en');if(en)en.innerHTML=wordsHtml(w.sentences[i].en,i);
  const tl=c.querySelector('.ttl'),T=ttlOf(w,i);if(tl&&T)tl.outerHTML=ttlHtml(T,i);
  const hb=c.querySelector('.hideen');if(hb){hb.setAttribute('aria-pressed',hid);hb.textContent=hid?'영어 보기':'영어 가리기'}
  const we=c.querySelector('.wr-en');if(we)we.hidden=hid;   /* 쓰는 칸 바로 위에도 영어를 보여 줘 키보드가 올라와도 보고 쓸 수 있게 */
  const mb=c.querySelector('.mark');if(mb){mb.setAttribute('aria-pressed',!!dn[i]);mb.textContent=dn[i]?'✓ 외움':'☐ 외움'}
  const e=weakOf(w.id,i),ob=c.querySelector('.wbadge');
  if(e){const sm=c.querySelector('details.voc>summary'),t=document.createElement('div');t.innerHTML=wbadgeHtml(e,!!sm);const nb=t.firstChild;if(ob)ob.replaceWith(nb);else if(sm)sm.appendChild(nb);else{const ko=c.querySelector('.ko');if(ko)ko.after(nb)}}
  const body=w.sentences.map((_,j)=>j).filter(j=>!w.sentences[j].isTitle),n=body.filter(j=>dn[j]).length;
  const pc=document.querySelector('.sumrow .pc');if(pc)pc.textContent=`${n}/${body.length} 암기`;
  const bar=document.querySelector('.sumrow .bar i');if(bar)bar.style.width=(body.length?n/body.length*100:0)+'%';
  return true;
}
/* 쓰기 칸에 커서를 둘 때 화면 위치는 앱이 건드리지 않고 브라우저 기본 동작에 맡김 (키보드가 가릴 때만 휴대폰이 알아서 한 번 올려 줌) */
/* 써보기 열기·접기: 그 카드 안에서만 쓰기 칸과 버튼을 넣고 빼기 (화면 다시 그리지 않음) */
/* 완벽 후 자동 접기: 키보드를 먼저 내리고(화면이 움직이는 원인) 다 내려간 뒤 카드 위치를 원래대로 맞추고,
   쓰기 칸은 툭 사라지지 않고 0.3초 동안 부드럽게 줄어들며 접힘 */
function foldWriteSmooth(w,i,done){
  const c=$('c'+i),wr=c&&c.querySelector('.wr');if(!c||!wr){done();return}
  const top0=c.getBoundingClientRect().top,ta=$('wr-'+i),hadFocus=ta&&document.activeElement===ta;
  const keep=()=>{const d=c.getBoundingClientRect().top-top0;if(Math.abs(d)>1)window.scrollBy(0,d)};
  if(hadFocus)ta.blur();
  setTimeout(()=>{
    keep();
    const btns=c.querySelectorAll('.acts .wr-check,.acts .wr-clear');
    wr.style.overflow='hidden';wr.style.height=wr.offsetHeight+'px';wr.style.transition='height .3s ease, opacity .25s ease, margin .3s ease';
    btns.forEach(b=>{b.style.transition='opacity .2s';b.style.opacity='0'});
    requestAnimationFrame(()=>{wr.style.height='0px';wr.style.opacity='0';wr.style.marginTop='0px'});
    setTimeout(()=>{done();keep()},320);
  },hadFocus?450:0);
}
function patchWriteOpen(w,i){
  const c=$('c'+i),acts=c&&c.querySelector('.acts'),wb=acts&&acts.querySelector('.write');if(!wb)return false;
  const open=writeOpen.has(i);
  wb.setAttribute('aria-pressed',open);wb.textContent=open?'✍ 접기':'✍ 써보기';
  acts.querySelectorAll('.wr-check,.wr-clear').forEach(x=>x.remove());
  const old=c.querySelector('.wr');if(old)old.remove();
  if(open){wb.insertAdjacentHTML('afterend',`<button class="primary wr-check" data-i="${i}">채점</button><button class="ghost wr-clear" data-i="${i}">다시 쓰기</button>`);acts.insertAdjacentHTML('afterend',writeHtml(w,i))}
  return true;
}
/* 채점·다시 쓰기 버튼을 눌러도 쓰기 칸의 입력 상태(키보드·펜)가 풀리지 않게 → 키보드가 닫히며 화면이 튀는 것 방지 */
document.addEventListener('pointerdown',e=>{const b=e.target.closest&&e.target.closest('.wr-check,.wr-clear,#mockPrev,#mockNext');if(b){const a=document.activeElement;if(a&&a.tagName==='TEXTAREA'&&!a.classList.contains('qa-in'))e.preventDefault()}},true);
document.addEventListener('mousedown',e=>{const b=e.target.closest&&e.target.closest('.wr-check,.wr-clear,#mockPrev,#mockNext');if(b){const a=document.activeElement;if(a&&a.tagName==='TEXTAREA'&&!a.classList.contains('qa-in'))e.preventDefault()}},true);
/* 100% 정답 축하: 결과 상자 튀어나옴 + 반짝이 + 카드 테두리 빛 + 짧은 진동·작은 '딩동' */
/* 완벽할 때: 예쁜 원어민 목소리 칭찬 + 큰 글씨 + 연속 완벽 카운트 */
let perfRun=0;const PRAISE_T=['Perfect!','Excellent!','Awesome! You nailed it!','Wonderful!','Great job!','Fantastic!','Brilliant! Well done!','Amazing!'];
function sayPraise(kind){
  const n=kind==='fire'?'praise-fire.mp3':kind==='close'?'praise-close.mp3':'praise-'+(1+Math.floor(Math.random()*8))+'.mp3';
  const txt=kind==='fire'?"Wow, you're on fire!":kind==='close'?'So close! Almost perfect!':PRAISE_T[+n.match(/\d+/)[0]-1];
  setTimeout(()=>{try{
    if(window.__ixHas&&window.__ixHas(n)){const a=new Audio('audio/'+n);a.volume=1;a.play().catch(()=>ttsSpeak(txt,1))}else ttsSpeak(txt,1);
  }catch(_){}},380);
  return txt}
function cheer(box,kind){
  if(!box)return;kind=kind||'perfect';
  if(kind==='perfect')perfRun++;else perfRun=0;
  const fire=kind==='perfect'&&perfRun>=3&&perfRun%3===0;
  const txt=sayPraise(fire?'fire':kind);
  const big=document.createElement('div');big.className='cheer-big';
  big.innerHTML=`<b>${esc(txt.split('!')[0])}!</b>${kind==='perfect'&&perfRun>=2?`<span>🔥 ${perfRun}연속 완벽</span>`:''}`;
  document.body.appendChild(big);setTimeout(()=>big.remove(),2300);
}
function celebrateBox(box){
  if(!box)return;setTimeout(()=>stampOn(box),150);const cf=document.createElement('div');cf.className='wr-confetti';
  cf.innerHTML=Array.from({length:12},(_,k)=>`<span style="left:${4+Math.random()*92}%;animation-delay:${(Math.random()*.35).toFixed(2)}s">${(XM()?['❄️','🎄','⭐','🎁','🔔']:['🎉','✨','⭐','🌟','💯'])[k%5]}</span>`).join('');
  box.style.position='relative';box.appendChild(cf);setTimeout(()=>cf.remove(),2200);
  try{if(navigator.vibrate)navigator.vibrate([30,40,30])}catch(_){}
  cheer(box);
}
function celebrate(i){
  const cd=$('c'+i),box=cd&&cd.querySelector('.wr-res.perfect');if(!box)return;
  cd.classList.remove('celebrate');void cd.offsetWidth;cd.classList.add('celebrate');setTimeout(()=>cd.classList.remove('celebrate'),1900);
  const cf=document.createElement('div');cf.className='wr-confetti';
  cf.innerHTML=Array.from({length:14},(_,k)=>`<span style="left:${4+Math.random()*92}%;animation-delay:${(Math.random()*.35).toFixed(2)}s">${(XM()?['❄️','🎄','⭐','🎁','🔔']:['🎉','✨','⭐','🌟','💯'])[k%5]}</span>`).join('');
  box.appendChild(cf);setTimeout(()=>cf.remove(),2200);
  try{if(navigator.vibrate)navigator.vibrate([30,40,30])}catch(_){}
  cheer(box);
}
function patchWriteRes(w,i){
  const c=$('c'+i),wr=c&&c.querySelector('.wr');if(!wr)return false;
  const tmp=document.createElement('div');tmp.innerHTML=writeHtml(w,i);
  const nr=tmp.querySelector('.wr-res'),old=wr.querySelector('.wr-res');
  if(old&&nr)old.replaceWith(nr);else if(nr)wr.appendChild(nr);else if(old)old.remove();
  return true;
}
function writeHtml(w,i){
  const key=curId+'|'+i, r=writeRes[key];
  return `<div class="wr"><button type="button" class="wr-x" data-i="${i}" aria-label="쓰기 닫기" title="닫기">✕</button>
    ${false&&!r?`<div class="wr-ko dict"><span>🎧</span>▶ 듣기·천천히로 몇 번이든 듣고, <b>들리는 대로</b> 받아쓰세요. 모르는 곳은 비워도 돼요.</div>`:`<div class="wr-ko"><span>한글</span>${(T=>T&&T.ko?`<b class="ttl-k">${esc(T.ko)}</b> · `:'')(ttlOf(w,i))}${esc(w.sentences[i].ko||'(해석 없음)')}</div>`}
    <div class="wr-ko wr-en"${hiddenEn.has(i)?' hidden':''}><span>영어</span>${(T=>T&&T.en?`<b>${esc(T.en)}</b> · `:'')(ttlOf(w,i))}${esc(w.sentences[i].en||'')}</div>
    <textarea id="wr-${i}" data-i="${i}" rows="2" placeholder="${false?'들리는 대로 영어로 받아쓰기':'영어로 써 보세요'}" autocapitalize="sentences" spellcheck="false">${esc(writeDraft[key]||'')}</textarea>
    ${r?`<div class="wr-res${r.perfect?' perfect':r.almost?' almost':''}"><div class="wr-score"><b>${r.perfect?'완벽해요! 🎉':r.almost?'거의 완벽! 단어는 모두 맞았어요 👍':`정확도 ${r.score}%`}</b>${r.perfect?'✓ 외움으로 표시했어요':r.almost?`<span class="al-note">쉼표 ${r.cmiss?r.cmiss+'곳 빠짐':''}${r.cmiss&&r.cbad?', ':''}${r.cbad?r.cbad+'곳 더 씀(빨간 줄 쉼표는 빼야 해요)':''} — 표시된 자리만 고치면 완벽이에요</span>`:[r.spell?`철자 틀림 ${r.spell}`:'',r.sub?`다른 단어 ${r.sub}`:'',r.miss?`빠진 단어 ${r.miss}`:'',r.bad?`더 쓴 단어 ${r.bad}`:'',r.cmiss?`쉼표 빠짐 ${r.cmiss}`:'',r.cbad?`쉼표 더 씀 ${r.cbad}`:''].filter(Boolean).map(x=>' · '+x).join('')}</div>
      ${diffHtml(r)}
</div>`:''}
  </div>`;
}
document.addEventListener('focusin',e=>{if(e.target.matches&&e.target.matches('textarea,.qa-form input'))document.body.classList.add('typing');const c=e.target.closest&&e.target.closest('li.card,details.tool');if(c&&c.id)window.__lastCard={id:c.id,at:Date.now()}});
/* 손가락(또는 마우스 휠)으로 화면을 움직인 시각 — 앱이 화면을 맞추거나 붙잡는 동작은 그 뒤로 멈춤 (사람이 움직이는 것과 다투지 않게) */
window.__handsAt=0;['touchmove','wheel'].forEach(ev=>addEventListener(ev,()=>{window.__handsAt=Date.now()},{passive:true,capture:true}));
/* 재생 중 '따라가기'는 손가락으로 화면을 움직인 뒤 5초 동안 쉼 — 위로 올려 다시 읽는 중에 화면을 끌고 가지 않게 */
function handsRecent(ms){return Date.now()-(window.__handsAt||0)<(ms||5000)}
/* 쓰기 칸을 누를 때 화면 맞춤 — '가려질 때만, 가려진 만큼만'
   · 칸(과 바로 아래 채점 버튼 줄)이 키보드에 가려질 때만 가려진 만큼 올림
   · 휴대폰이 너무 많이 올려 칸이 화면 위쪽으로 가 버렸을 때만, 처음 누른 자리(또는 키보드 바로 위)로 되돌림
   · 칸이 이미 잘 보이면 움직이지 않음 — 예전엔 칸을 늘 키보드 바로 위로 끌어내려, 아이패드에서 위쪽 빈칸을 누르면 화면이 크게 들썩였음
   · 애플 펜슬로 누르면(화면 키보드 없음) 움직이지 않음 · 손가락으로 화면을 움직이면 그때부터 손대지 않음
   · 문장 카드 페이지·교재 창 안의 칸은 따로 맞추므로 여기서는 건드리지 않음 */
(function(){const vv=window.visualViewport;if(!vv)return;let el=null,orig=null,at=0,lastH=0,tmr=null;
  /* 키보드가 없을 때의 화면 높이(H0)를 기억: 삼성 인터넷은 키보드가 올라오면 화면 높이 자체가 줄어들어서, 줄어든 높이와 비교하면 키보드를 못 알아챔 */
  let H0=window.innerHeight,ow=window.innerWidth;
  const typingNow=()=>{const a=document.activeElement;return !!(a&&a.tagName==='TEXTAREA'&&!a.classList.contains('qa-in'))};
  window.addEventListener('resize',()=>{if(window.innerWidth!==ow){ow=window.innerWidth;H0=window.innerHeight;return}if(!typingNow())H0=Math.max(window.innerHeight,vv.height)});
  const kbOpen=()=>vv.height<H0*0.85;
  const rkey=()=>'kbVis:'+Math.round(window.innerWidth/50);   // 접은 화면·펼친 화면·가로 화면마다 따로 기억
  const pen=()=>typeof penNow==='function'&&penNow();
  const mine=t=>!!(t&&t.matches&&t.matches('textarea:not(.qa-in)')&&!t.closest('.kpg-on,.bk-sheet'));
  const span=t=>{const w=t.closest('.wr'),bt=(w&&w.querySelector('.wr-btns'))||t;return{top:t.getBoundingClientRect().top,bot:bt.getBoundingClientRect().bottom}};   // 쓰기 칸 + 바로 아래 채점 버튼 줄
  /* 움직일 거리(+면 화면을 올림): 가려지면 가려진 만큼(칸 윗부분이 위로 잘리지 않는 범위), 너무 올라가 있으면 되돌림, 그 밖엔 0 */
  const need=(t,kbTop,topMin)=>{const s=span(t),line=kbTop-12;
    if(s.bot>line+2)return Math.max(0,Math.min(s.bot-line,s.top-topMin));
    const want=Math.min(orig!=null?orig:line,line);return s.bot<want-80?s.bot-want:0};
  const hands=()=>(window.__handsAt||0)>at;
  let rzAt=0;
  function fit(){if(!el||document.activeElement!==el||!mine(el)||hands()||pen()||!kbOpen())return;
    ls.set(rkey(),Math.round((vv.offsetTop+vv.height)/H0*1000)/1000);
    const d=need(el,vv.offsetTop+vv.height,vv.offsetTop+8);
    /* 되돌리기(내림)는 키보드 높이가 다 자리 잡은 뒤 한 번에 — 도중에 내렸다가 추천 단어 줄이 붙어 다시 올리는 들썩임 방지 */
    if(d<-4){const q=Date.now()-rzAt;if(q<450){clearTimeout(tmr);tmr=setTimeout(fit,460-q);return}}
    if(Math.abs(d)>4)window.scrollBy(0,d)}
  /* 키보드 높이는 늦게(추천 단어 줄·도구 줄이 붙으며) 한 번 더 바뀜 → 화면 '크기'가 바뀔 때마다 다시 확인 (손가락 스크롤에는 반응하지 않음) */
  const onResize=()=>{rzAt=Date.now();if(!el||document.activeElement!==el||Math.abs(vv.height-lastH)<4)return;lastH=vv.height;clearTimeout(tmr);tmr=setTimeout(fit,160)};
  vv.addEventListener('resize',onResize);window.addEventListener('resize',onResize);
  let pd=null,pu=0;document.addEventListener('pointerdown',e=>{pd={x:e.clientX,y:e.clientY}},true);
  document.addEventListener('pointerup',e=>{pu=pd&&Math.abs(e.clientX-pd.x)<=10&&Math.abs(e.clientY-pd.y)<=10?Date.now():0},true);
  document.addEventListener('focusin',e=>{const t=e.target;if(!mine(t))return;
    el=t;at=Date.now();lastH=vv.height;orig=span(t).bot;   /* 누른 자리 기억 — 이보다 아래로는 끌어내리지 않음 */
    [400,800,1300,2000,2800].forEach(ms=>setTimeout(fit,ms));
    /* 손가락으로 누른 순간(키보드가 올라오기 전): 이 화면에서 잰 키보드 높이로 보아 칸이 가려질 때만 미리 그만큼 올려 둠 → 한 번에 맞춤 */
    if(!pu||Date.now()-pu>700||!matchMedia('(pointer:coarse)').matches||kbOpen()||pen())return;pu=0;
    const ratio=+ls.get(rkey(),0);if(!(ratio>0.2&&ratio<0.85))return;
    const d=need(t,H0*ratio,8);if(d>8)window.scrollBy(0,d)},true);
})();
/* 쓰는 중(키보드가 올라온 상태)에 같은 카드의 듣기·천천히·영어 보기·다시 쓰기·외움을 눌러도 키보드가 내려가지 않게
   → 키보드가 내려가며 화면 크기가 바뀌어 화면이 움직이던 문제 방지 (접기·채점은 원래대로 키보드를 내림) */
(function(){const keep=e=>{const a=document.activeElement;if(!a||a.tagName!=='TEXTAREA'||a.classList.contains('qa-in'))return;
  const b=e.target.closest&&e.target.closest('button');if(!b)return;
  if(b.classList.contains('write')||b.classList.contains('wr-check'))return;
  const card=a.closest('li.card,.seq,.d-quiz,.qa,.mock');const inCard=card&&card.contains(b);const inDock=b.closest('.dock');
  if(inCard||inDock)e.preventDefault()};
  document.addEventListener('pointerdown',keep,true);document.addEventListener('mousedown',keep,true)})();
document.addEventListener('focusout',e=>{if(e.target.matches&&e.target.matches('textarea,.qa-form input'))setTimeout(()=>{const a=document.activeElement;if(!(a&&a.matches&&a.matches('textarea,.qa-form input')))document.body.classList.remove('typing')},150)});
document.addEventListener('input',e=>{const el=e.target;if(el.id&&el.id.startsWith('wr-')){writeDraft[curId+'|'+el.dataset.i]=el.value;try{actsDeco()}catch(_){}}});
const revealed=new Set(), hiddenEn=new Set(), doneSeen=new Set();
/* 어휘 가리기: 문장 속 핵심 단어·숙어를 뜻만 보이는 빈칸으로 가리고, 눌러서 확인 */
const vShown=new Set();
const vTok=x=>String(x||'').toLowerCase().replace(/[^a-z0-9']/g,'').replace(/'s$/,'');
const vSkip=/^(one's|ones|someone|somebody|something|sth|sb|oneself|a|an|the)$/;
const vSame=(a,b)=>{if(!a||!b)return false;if(a===b)return true;const n=Math.max(3,Math.min(a.length,b.length)-2);return a.length>=3&&b.length>=3&&a.slice(0,n)===b.slice(0,n)};
function vocabSpans(t,s){const toks=t.split(' ').map(vTok),out=[];
  (s&&s.vocab||[]).forEach((v,k)=>{const vw=String(v.t||'').split(/\s+/).map(vTok).filter(x=>x&&!vSkip.test(x));if(!vw.length)return;
    for(let a=0;a<toks.length;a++){if(!vSame(toks[a],vw[0]))continue;let j=a,q=1,ok=true;
      while(q<vw.length){let f=-1;for(let z=j+1;z<=Math.min(toks.length-1,j+3);z++)if(vSame(toks[z],vw[q])){f=z;break}if(f<0){ok=false;break}j=f;q++}
      if(ok&&!out.some(o=>!(j<o.a||a>o.b))){out.push({a,b:j,k,m:String(v.m||'').split(/[,;·(]/)[0].trim().slice(0,14)});break}}});
  return out}

let revSeed='', hideSeed={}, seqPos=0, seqShow=false, seqHint=false, mock=null, seqAns={};
const toolOpen={};
document.addEventListener('toggle',e=>{const id=e.target.id;if(id==='seqBox'||id==='mockBox'||id==='weakBox'||id==='wbBox'||id==='sumBox'||id==='qqBox'||id==='mkBox'||id==='gsBox'||id==='dqaBox'||id==='dlgBox'||id==='vbBox'||id==='chatBox'||id==='gmBox')toolOpen[id]=e.target.open;if(id==='gmBox'){if(e.target.open)gmPatch();else if(gm.st==='play'){clearInterval(gmTick);gm={st:'idle'}}}if(id==='chatBox'&&e.target.open)chatPatch();if(id==='vbBox'&&e.target.open)vbPatch();if(id==='dlgBox'){if(e.target.open)dlgPatch();else dlgPlay=null}if(id==='dqaBox'&&e.target.open)dqaPatch();if((id==='gsBox'||id==='mkBox')&&e.target.open){const w=weeks.find(x=>x.id===curId);if(w){makeKey10(w);if(id==='gsBox'&&(!w.clues||mkItems(w).some(x=>!w.clues[x.i+'-'+x.j])))makeClues(w)}}if(id==='qqBox'&&e.target.open){const w=weeks.find(x=>x.id===curId);if(w&&!(w.qs&&w.qs.length))makeQs(w)}},true);
let psKo=false, psOpen=false;
document.addEventListener('toggle',e=>{if(e.target.id==='psBox')psOpen=e.target.open},true);
/* 내 표시(노랑·빨강): 문장에서 드래그해 고른 단어를 닉네임별로 저장 */
const marksOf=(wid,i)=>((prog.marks||{})[wid]||{})[i]||{};
function markPhrases(t,m){
  const ws=t.split(' '),out=[];let cur=null;
  ws.forEach((w,k)=>{const c=m[k];if(c&&cur&&cur.c===c&&cur.end===k-1){cur.words.push(w);cur.end=k}else if(c){cur={c,words:[w],end:k};out.push(cur)}else cur=null});
  return out.map(x=>({c:x.c,t:x.words.join(' ').replace(/[.,!?;:"“”]+$/,'').replace(/^["“]/,'')}));
}
/* 제목은 1번 문장 카드에 합쳐서 함께 외움: 카드 위쪽에 제목 줄, 듣기·써보기도 제목부터 */
function ttlOf(w,i){const t=w.sentences.findIndex(x=>x.isTitle);if(t<0)return null;const f=w.sentences.findIndex(x=>!x.isTitle);return i===f?w.sentences[t]:null}
/* 카드의 단어·숙어 목록: 1번 카드는 제목의 단어·숙어를 앞에 함께 (같은 표현은 한 번만) */
function vocItems(w,i){const s=w.sentences[i],out=[],seen=new Set();const T=ttlOf(w,i),ti=T?w.sentences.indexOf(T):-1;
  if(T)(T.vocab||[]).forEach((x,j)=>{const k=cleanTerm(x.t).toLowerCase();if(!seen.has(k)){seen.add(k);out.push({x,ii:ti,j})}});
  /* 문장 속에 나오는 순서대로 (숙어 첫 단어가 문장 몇 번째에 있는지 기준, 못 찾으면 맨 뒤) */
  const toks=String(s.en||'').split(' ').map(vTok),at=x=>{const vw=String(x.t||'').split(/\s+/).map(vTok).filter(z=>z&&!vSkip.test(z)&&/[a-z]/.test(z));if(!vw.length)return 1e3;const p=toks.findIndex(tk=>vSame(tk,vw[0]));return p<0?1e3:p};
  const mine=[];(s.vocab||[]).forEach((x,j)=>{const k=cleanTerm(x.t).toLowerCase();if(!seen.has(k)){seen.add(k);mine.push({x,ii:i,j,p:at(x)})}});
  mine.sort((A,B)=>A.p-B.p||A.j-B.j).forEach(o=>out.push(o));
  return out}
/* 최근 써보기 기록: 단어·숙어 줄이 있으면 그 줄 오른쪽 끝에, 없으면 해석 아래에 (줄 하나 절약) */
const wbadgeHtml=(e,inl)=>`<${inl?'span':'div'} class="wbadge${e.last===100?' good':''}">최근 써보기 ${e.last}% · ${e.n}회${e.best>e.last?` · 최고 ${e.best}%`:''}</${inl?'span':'div'}>`;
function ttlHtml(T,i){const hid=hiddenEn.has(i);return `<span class="ttl">${T.en.split(' ').map(x=>`<span class="w${hid?' hid':''}">${esc(x)}</span>`).join(' ')}</span>`}
/* 귀트영 끊어 읽기: 문장마다 AI가 의미 덩어리로 나눈 s.ch("A / B / C")를 보고 덩어리 끝 단어 뒤에 / 표시 */
function chunkEnds(t,ch){if(!ch||!isG())return null;const ws=t.split(' ');const parts=String(ch).split(/\s*\/\s*/).filter(Boolean);
  const norm=x=>x.toLowerCase().replace(/[^a-z0-9']/g,'');if(parts.join(' ').split(/\s+/).map(norm).join('|')!==ws.map(norm).join('|'))return null;
  const E=new Set();let n=0;parts.slice(0,-1).forEach(pt=>{n+=pt.split(/\s+/).length;E.add(n-1)});return E}
function wordsHtml(t,i){
  const hid=hiddenEn.has(i), m=marksOf(curId,i);
  const wk=isG()&&weeks.find(x=>x.id===curId),E=!hid&&wk&&wk.sentences[i]&&wk.sentences[i].en===t?chunkEnds(t,wk.sentences[i].ch):null;
  const sp=[];
  const ws=t.split(' '),out=[];
  for(let k=0;k<ws.length;k++){const g=sp.find(o=>o.a===k);
    if(g){const key=i+'-'+g.k,op=vShown.has(key),txt=ws.slice(g.a,g.b+1).join(' '),tail=txt.match(/[.,!?;:"”’)]+$/);
      out.push(`<span class="vbw"><button type="button" class="vb${op?' op':''}" data-vb="${key}">${op?esc(tail?txt.slice(0,-tail[0].length):txt):esc(g.m||'?')}</button>${tail?esc(tail[0]):''}</span>`);k=g.b;continue}
    out.push(`<span class="w${hid?' hid':''}" data-w="${k}">${esc(ws[k])}</span>${E&&E.has(k)?'<i class="cut"> /</i>':''}`)}
  return out.join(' ');
}
function render(){
  const main=$('main');
  if(!loaded){if(window.__snap)return;main.innerHTML=`<div class="empty-state"><b>주차 목록을 불러오는 중</b>잠시만 기다려 주세요.</div>`;return}
  if(dbFailed){main.innerHTML=`<div class="empty-state"><b>저장된 주차를 불러올 수 없습니다</b>잠시 후 다시 열어 주세요. 계속 안 되면 관리자에게 알려 주세요.</div>`;return}
  if(wbView){main.innerHTML=`<section class="wbpage"><h2>⭐ 내 단어장</h2><p class="meta">모든 주차에서 ☆로 담은 단어·숙어를 한곳에 모았어요. 최근에 담은 것부터 보여요.</p><div id="hlBody">${hlHtml()}</div><div id="wbBody">${wbHtml()}</div></section>`;return}
  const w=weeks.find(x=>x.id===curId);if(w){bkLoad(w.id);main.classList.toggle('bk-on',!!BOOK[w.id]&&bkOpen&&!kpgOn())}else main.classList.remove('bk-on');
  {const on=!!w&&kpgOn();main.classList.toggle('kpg-on',on);document.documentElement.classList.toggle('kpg',on)}   /* 문장 카드 페이지 */
  if(!w){main.innerHTML=`<div class="empty-state"><b>아직 등록된 주차가 없습니다</b>위의 '+ 새 주차'를 눌러 지문을 붙여 넣으면 월~금 분량이 자동으로 나뉩니다.</div>`;return}
  const days=plan(w), start=startOf(w), sat=studyOf(w), prev=prevStudyOf(w), tv=todayView(w), pace=paceOf(w), per=perDay(w);
  view='all';
  const done=doneOf(w.id);
  const by=(w.addedBy&&names[w.addedBy])||w.addedByName||'';
  const bodyIdx=w.sentences.map((_,i)=>i).filter(i=>!w.sentences[i].isTitle);
  let idx = view==='all'||view==='sat' ? bodyIdx : days[+view.slice(1)];
  /* 1. 어제 분량 자동 복습: 일차 화면에서 전날 문장을 영어 가린 채 위에 붙임 */
  const dn=view&&view[0]==='d'?+view.slice(1):-1, rev=dn>0?(days[dn-1]||[]):[];
  {const dn=doneOf(curId);Object.keys(dn).forEach(k=>{if(dn[k]&&!doneSeen.has(+k)){doneSeen.add(+k);hiddenEn.add(+k)}})}
  if(revSeed!==curId+'|'+view+'|'+pace){rev.forEach(j=>hiddenEn.add(j));revSeed=curId+'|'+view+'|'+pace}
  /* 화면에 처음 나오는 문장은 영어를 가린 상태로 시작 (보기를 누른 문장은 그대로 유지) */
  (idx||[]).concat(rev||[]).forEach(j=>{const hk=curId+'|'+j;if(!hideSeed[hk]){hideSeed[hk]=1;hiddenEn.add(j)}});
  /* 남은 기간 맞춤에서 이미 외운 문장은 건너뛰므로, 번호가 비는 이유를 알려 줌 */
  /* 일차 화면은 번호가 끊기지 않게: 어제 복습·오늘 문장·이미 외운 문장을 번호 순서대로 한 줄로 이어서 보여 줌 */
  const prevMax=rev.length?Math.max(...rev):-1;
  const dayAll=[...new Set([...rev,...idx])];
  const seq=(view&&view[0]==='d'&&dayAll.length)?bodyIdx.filter(j=>j>=Math.min(...dayAll)&&j<=Math.max(...dayAll)):idx;
  const roleOf=j=>idx.includes(j)?'today':rev.includes(j)?'rev':'skip';
  /* 전체 문장 화면: 오늘 외울 문장은 번호 옆에 작은 점 (외운 문장은 속이 빈 점) */
  const tvw=(view==='all'||view==='sat')?todayView(w):null,todaySet=new Set(tvw&&tvw[0]==='d'?(days[+tvw.slice(1)]||[]):[]);
  const nRev=seq.filter(j=>roleOf(j)==='rev').length,nSkip=seq.filter(j=>roleOf(j)==='skip').length,behind=idx.filter(j=>j<prevMax).length;
  const listIdx=(view&&view[0]==='d'&&(rev.length||nSkip))?['__H',...seq]:seq;
  const total=bodyIdx.length, nDone=bodyIdx.filter(i=>done[i]).length;
  const dTo=Math.round((sat-today())/864e5);
  const dLabel = dTo>0?`테스트까지 D-${dTo}`: dTo===0?'오늘 테스트':'테스트 완료 주차';
  const viewName = view==='all'?'전체 문장':view==='sat'?'테스트 복습':`${+view.slice(1)+1}일차 · ${mdw(addDays(start,+view.slice(1)))}`;
  const late=addDays(start,days.length-1)>=sat;
  const rng=d=>{const n=d.map(j=>numLabel(w,j)).filter(x=>x!=='T');return !n.length?'복습':n.length===1?n[0]:`${n[0]}–${n[n.length-1]}`};
  const missing=w.sentences.some(s=>!s.ko);
  const psHtml=`   <details class="passage" id="psBox"${psOpen?' open':''}>
     <summary><span class="ps-title">전체 지문 보기</span><span class="ps-sub">${w.sentences.filter(x=>!x.isTitle).length}문장</span>${w.longAudio?`<span class="ps-act"><button type="button" class="ghost" id="longRestart" aria-label="처음부터 듣기" title="처음부터"${longMid()?'':' hidden'}>↺ 처음</button><button type="button" class="ghost ps-long" id="longBtn">${longLabel()}</button></span>`:`<span class="ps-act"><button type="button" class="ghost ps-long" id="psAll">▶ 연속 듣기</button></span>`}</summary>
     ${w.longAudio?`<div class="ps-prog" id="longProg"${longPlaying()?'':' hidden'}><i></i></div>`:''}
     <div class="ps-head"><span></span><button class="alllink" id="psKo">${psKo?'해석 숨기기':'해석 보기'}</button></div>
     ${w.sentences.filter(x=>x.isTitle).map(x=>`<h3>${esc(x.en)}</h3>`).join('')}
     ${parasOf(w).map(g=>`<p class="ps-text">${g.map(j=>{const x=w.sentences[j];return `<span class="ps" data-ps="${j}">${(()=>{const m=marksOf(w.id,j);return x.en.split(' ').map((t,k)=>`<span class="pw${m[k]?' mk-y':''}" data-w="${k}">${esc(t)}</span>`).join(' ')})()}</span>${psKo&&x.ko?`<span class="ps-ko">${esc(x.ko)}</span>`:''}`}).join(' ')}</p>`).join('')}
     <p class="hint">문장을 누르면 그 문장을 들을 수 있습니다.</p>
   </details>`;
  /* 오늘 할 일: 처음 온 사람도 무엇을 하면 되는지 한눈에 — 버튼 하나로 오늘 첫 문장부터 시작 */
  let todoHtml='';
  if(false){
    const tIdx=tv==='sat'?bodyIdx:tv[0]==='d'?(days[+tv.slice(1)]||[]):[];
    const left=tIdx.filter(j=>!done[j]);
    const tName=tv==='sat'?'테스트 날 · 전체 복습':tv[0]==='d'?`${+tv.slice(1)+1}일차 · ${rng(tIdx)}번`:'';
    if(tIdx.length){
      todoHtml=left.length
        ?`<div class="todo"><div class="todo-h"><b>📖 오늘 할 일</b><span>${tName} · ${left.length}문장 남음</span></div>
           <div class="todo-steps">${false?'① ▶ 듣기 → ② 🎧 받아쓰기 → ③ / 끊어 읽기로 확인 <small>· 완벽하면 자동 외움 · 다 끝나면 🗣 요약해 말하기</small>':'① 듣기 → ② 떠올리기 → ③ ✍ 써보기 <small>· 완벽하면 자동 외움</small>'}</div>
           <button class="todo-go" id="todoGo">▶ 오늘 문장 시작하기</button></div>`
        :`<div class="todo done"><div class="todo-h"><b>🎉 오늘 분량 끝!</b><span>${tName}</span></div>
           <div class="todo-steps">${tv==='sat'?'테스트 잘 보세요!':'내일 분량을 미리 보거나 📝 모의 테스트로 전체를 점검해 보세요.'}</div></div>`;
    }
  }
  main.innerHTML=`${kpgOn()?kpgBarHtml(w):''}
   <header class="head">
     <div class="eyebrow">${mdw(prev)} 스터디에서 배정 → ${mdw(sat)} 오전 스터디 테스트</div>
     <h1${String(w.title||'').length>34?' class="long"':''}>${esc(w.title)}</h1>
     ${w.sentences.some(x=>!x.audio)?`<div class="pending"><span class="dot" aria-hidden="true"></span><div><b>${window.__features.tts?'🔊 원어민 음성 만드는 중':'🔊 기기 음성으로 재생 중'}</b><span>${window.__features.tts?'15~20분 안에 자동으로 원어민 음성이 붙습니다. 그동안은 휴대폰 기본 음성으로 읽어 줍니다.':'휴대폰 기본 음성으로 읽어 줍니다.'}</span></div></div>`:''}
     <p class="meta"><b>${dLabel}</b> · ${total}문장${by?` · ${esc(by)} 님이 등록`:''}</p>
     ${bookBarHtml(w)}
     ${todoHtml}
     ${psHtml}
     ${askAllHtml()}
   </header>
   ${bookPaneHtml(w)}
${readOnly?`<p class="ro">로그인 없이 보는 중입니다. 암기 기록은 이 기기에 저장되고, 새 주차 추가는 Claude에 로그인한 멤버가 할 수 있습니다.</p>`:''}
   <p class="hint press"><span>💡 ▶ 듣기·연속 듣기를 <b>1초 누르면</b> 계속 반복합니다</span><button class="alllink" id="hideAll">${idx.every(j=>hiddenEn.has(j))?"영어 모두 보기":"영어 모두 가리기"}</button></p>
   <ol id="list">
    ${listIdx.map(i=>{if(i==='__H')return `<li class="revhead"><b>📖 오늘 ${idx.length}문장${nRev?` · 🔁 어제 복습 ${nRev}`:''}${nSkip?` · ✓ 이미 외움 ${nSkip}`:''}</b><span>번호 순서대로 이어서 보여 줘요.${nRev?' 어제 복습 문장은 영어를 가려 두었어요.':''}${behind?` 앞에서 아직 못 외운 ${behind}문장도 오늘 분량에 넣었어요.`:''}</span></li>`;if(i==='__R')return `<li class="revhead"><b>🔁 어제 복습 · ${rev.length}문장</b><span>영어를 가려 두었어요. 한글만 보고 말해 본 뒤 '영어 보기'로 확인하세요.</span></li>`;if(i==='__S')return '';if(i==='__T'){const behind=idx.filter(j=>j<prevMax).length;return `<li class="revhead today"><b>📖 오늘 문장 · ${idx.length}문장</b>${behind?`<span>앞에서 아직 못 외운 ${behind}문장을 먼저 넣었어요.</span>`:''}</li>`+skipHtml};const s=w.sentences[i];const v=s.vocab||[];return `
     <li class="card${done[i]?' done':''}${hiddenEn.has(i)?' en-off':''}${kpgOn()&&kpgCard===i?' kpg-cur':''}" id="c${i}">
       <span class="num" data-ri="${i}">${numLabel(w,i)}${todaySet.has(i)?`<i class="tdot${done[i]?' got':''}" title="${done[i]?'오늘 외울 문장 · 외움 완료':'오늘 외울 문장'}"></i>`:''}</span>
       ${(view&&view[0]==='d'&&listIdx[0]==='__H')?(r=>r==='rev'?'<span class="ctag rev">🔁 어제 복습</span>':r==='skip'?'<span class="ctag skip">✓ 이미 외움</span>':'<span class="ctag today">📖 오늘</span>')(roleOf(i)):''}${(T=>T?`<div class="enw">${ttlHtml(T,i)}<div class="en" data-i="${i}">${wordsHtml(s.en,i)}</div></div>`:`<div class="en" data-i="${i}">${wordsHtml(s.en,i)}</div>`)(ttlOf(w,i))}
       <div class="ko${s.ko?'':' empty'}">${(T=>T&&T.ko?`<b class="ttl-k">${esc(T.ko)}</b> · `:'')(ttlOf(w,i))}${s.ko?esc(s.ko):'해석 없음'}</div>
       ${(()=>{const e=weakOf(w.id,i);return e&&!vocItems(w,i).length?wbadgeHtml(e):''})()}

       ${(()=>{const vl=vocItems(w,i);return vl.length?`<details class="voc" data-i="${i}"${vocOpen||openVoc.has(i)?' open':''}><summary>단어·숙어 ${vl.length}${(e=>e?wbadgeHtml(e,1):'')(weakOf(w.id,i))}</summary><dl>${vl.map(({x,ii,j})=>{const k=ii+'-'+j,op=openDet.has(k);return `<div class="vi"><dt><button class="vplay${x.audio?'':' waiting'}" data-t="${esc(x.t)}" data-a="${esc(x.audio||'')}" aria-label="${esc(x.t)} 듣기">${x.audio?'🔊':'⏳'}</button>${esc(x.t)}<button class="wbstar${wbHas(x.t)?' on':''}" data-wb="${ii}-${j}" aria-pressed="${wbHas(x.t)}" aria-label="내 단어장에 담기">${wbHas(x.t)?'★':'☆'}</button></dt><dd>${esc(x.m)} <button class="vmore" data-k="${k}" aria-expanded="${op}">${op?'접기 ▴':'자세히 ▾'}</button></dd>${op?`<div class="vdet">${detHtml(x.detail,k)}</div>`:''}</div>`}).join('')}</dl></details>`:''})()}
       <div class="acts">
         <button class="play" data-i="${i}">▶ 듣기</button><button class="say" data-i="${i}" data-mic="wr-${i}" data-say="${i}">말하기</button>
         <button class="write" data-i="${i}" aria-pressed="${writeOpen.has(i)}">${writeOpen.has(i)?"✍ 접기":"✍ 써보기"}</button>${writeOpen.has(i)?`<button class="primary wr-check" data-i="${i}">채점</button><button class="ghost wr-clear" data-i="${i}">다시 쓰기</button>`:''}
         <button class="hideen" data-i="${i}" aria-pressed="${hiddenEn.has(i)}">${hiddenEn.has(i)?"영어 보기":"영어 가리기"}</button>
       </div>
       ${writeOpen.has(i)?writeHtml(w,i):''}
     </li>`}).join('')}
   </ol>
   <p class="tools-h">📚 외우는 순서 <span>단어·숙어 → 표현 → 내 문장 → 대답 → 요약 → 대화 → 빈칸 쓰기</span></p>
   <details class="tool" id="dqaBox"${toolOpen.dqaBox?' open':''}><summary><span class="t-title"><i class="tn">1</i>✏️ 확인 퀴즈 모아 풀기</span><span class="t-sub">이번 주 단어·숙어 퀴즈를 한 문제씩 연속으로</span></summary><div id="dqaBody">${toolOpen.dqaBox?dqaHtml(w):''}</div></details>
   <details class="tool" id="gsBox"${toolOpen.gsBox?' open':''}><summary><span class="t-title"><i class="tn">2</i>🎯 영어로 설명하고 맞히기</span><span class="t-sub">핵심 표현 10개 · 설명 듣고 맞히기 / 내가 설명하기</span></summary><div id="gsBody">${gsHtml(w)}</div></details>
   <details class="tool" id="mkBox"${toolOpen.mkBox?' open':''}><summary><span class="t-title"><i class="tn">3</i>✏️ 숙어로 문장 만들기</span><span class="t-sub">이번 주 핵심 표현 10개로 내 문장 말하고 첨삭 받기</span></summary><div id="mkBody">${mkHtml(w)}</div></details>
   <details class="tool" id="qqBox"${toolOpen.qqBox?' open':''}><summary><span class="t-title"><i class="tn">4</i>❓ 질문에 답하기</span><span class="t-sub">질문을 듣고 외운 문장으로 대답하기</span></summary><div id="qqBody">${qqHtml(w)}</div></details>
   <details class="tool" id="sumBox"${toolOpen.sumBox?' open':''}><summary><span class="t-title"><i class="tn">5</i>🗣 듣고 요약해 말하기</span><span class="t-sub">지문을 듣고 영어 3문장으로 요약 · 놓친 내용과 표현 첨삭</span></summary><div id="sumBody">${sumHtml(w)}</div></details>
   <details class="tool" id="dlgBox"${toolOpen.dlgBox?' open':''}><summary><span class="t-title"><i class="tn">6</i>🎭 그림 속 대화</span><span class="t-sub">명화 인물의 대화 듣고 역할 맡아 말하기</span></summary><div id="dlgBody">${toolOpen.dlgBox?dlgHtml(w):''}</div></details>
   <details class="tool" id="vbBox"${toolOpen.vbBox?' open':''}><summary><span class="t-title"><i class="tn">7</i>🔎 빈칸 채워 쓰기</span><span class="t-sub">한글 보고 가린 영어를 직접 써서 채우기</span></summary><div id="vbBody">${toolOpen.vbBox?vbHtml(w):''}</div></details>
   <details class="tool" id="gmBox"${toolOpen.gmBox?' open':''}><summary><span class="t-title"><i class="tn">8</i>${XM()?'🎄':'⚡'} 단어 스피드 게임</span><span class="t-sub">60초 · 4가지 문제 · 콤보·피버 · 틀리면 정답 알려 줌</span></summary><div id="gmBody">${toolOpen.gmBox?gmHtml(w):''}</div></details>
   <div class="howto"><b>✏️ 형광펜 사용법</b><span>문장 카드나 전체 지문에서 외울 단어·숙어를 <b>길게 눌러 선택</b>하면 아래에 <b>[형광펜]</b> 버튼이 나옵니다. 표시한 표현은 <b>전체 지문</b>에서 노랑으로 보이고, 지우려면 다시 선택해 [지우기]를 누르세요. 표시는 나만 볼 수 있습니다.</span></div>
   <p class="note">외움 표시와 써보기 기록은 <b>${esc(nick||'나')} 님만 보는 개인 기록</b>입니다. 지문·해석·단어 설명은 모임 전체가 함께 봅니다.</p>
   <p class="note">${(()=>{const vm=w.sentences.reduce((n,x)=>n+(x.vocab||[]).filter(v=>!v.audio).length,0),sOk=!!w.longAudio&&w.sentences.every(x=>x.audio&&x.alt);return sOk&&vm?`문장 음성은 준비돼 있습니다. 새로 정리된 단어·숙어 ${vm}개의 원어민 음성은 15~20분 안에 자동으로 만들어지고, 그동안은 기기 음성으로 재생됩니다.`:''})()||(hasAudio(w)?'원어민 스타일 음성 파일로 재생됩니다. 소리가 작으면 미디어 볼륨을 올려 주세요.':w.audioRequested?'원어민 음성을 자동으로 만드는 중입니다(저장 후 15~20분). 그동안은 기기 음성으로 재생됩니다.':'원어민 음성을 자동으로 만드는 중입니다(저장 후 15~20분). 그동안은 기기 음성으로 재생됩니다. 다 만들어지면 새로고침 시 자동으로 바뀝니다.')}</p>
   <p class="status" id="wStatus"></p>
   ${(isOwner||(me&&w.addedBy===me&&missing))?`<details class="admin"><summary>⚙ 관리</summary><div class="tools">
     ${missing?`<button id="regen">해석·단어 자동 정리</button>`:`<button id="regen">해석·단어 다시 만들기</button>`}
     <span id="regenConfirm" class="confirm" hidden>모두의 해석·단어 설명이 새로 바뀝니다. 계속할까요? <button id="regenYes" class="danger">다시 만들기</button> <button id="regenNo">취소</button></span>
     <button id="delAsk">이 주차 삭제</button>
     <span id="delConfirm" class="confirm" hidden>이 주차를 모두의 학습장에서 지웁니다. <button id="delYes" class="danger">삭제 확인</button> <button id="delNo">취소</button></span>
   </div></details>`:''}`;
}
/* 한글 보고 영어로 말하기: 교재 한글 면처럼 해석을 이어진 글로 보여 주고, 문장을 누르면 그 문장 카드가 아래에서 올라옴 (문장이 많아도 화면이 길어지지 않게)
   카드는 목록에 숨겨 두고 창 안으로 옮겨 쓰므로 듣기·말하기·써보기·영어 보기·단어가 카드와 똑같이 동작 */
/* 문장 카드 페이지: 한글 전체 글에서 문장을 누르면 창이 아니라 그 문장 카드만 있는 한 장짜리 화면으로 바뀜
   (창은 키보드가 올라오면 좁아져 위가 가려졌음 — 페이지는 화면 전체를 쓰고, 쓰기·키보드는 예전 카드 목록과 똑같이 동작)
   위 고정 줄: ‹ 전체 글 · 문장 n / 전체 · 이전 ‹ › 다음. 휴대폰 '뒤로'도 전체 글로 돌아감 */
let kpgCard=null,kpgW=null,kpgY=0,kpgLast=null,kpgFresh=0;   /* kpgLast: 전체 글로 돌아왔을 때 방금 본 문장을 살짝 표시 */
const kpgOn=()=>kpgCard!=null&&kpgW===curId;   /* 앱 화면·교재 화면 모두 */
function kpgBarHtml(w){const ids=bkSentIdx(w),n=ids.indexOf(kpgCard),p=ids[n-1],q=ids[n+1];
  return `<div class="kpg-bar" id="kpgBar"><button type="button" class="kpg-back" data-kpgx="1" aria-label="${bkOpen?'교재로':'전체 글로'}">${bkOpen?'‹ 교재':'‹ 전체 글'}</button>
    <div class="kpg-t"><b>문장 ${n+1}</b> <small>/ ${ids.length}</small></div>
    <button type="button" class="kpg-nav" ${p==null?'disabled':`data-kpg="${p}"`} aria-label="이전 문장">‹</button><button type="button" class="kpg-nav" ${q==null?'disabled':`data-kpg="${q}"`} aria-label="다음 문장">›</button></div>`}
function kpgOpen(i,fromList){try{stop()}catch(_){}kpgFresh=1;if(fromList){kpgY=window.scrollY;try{history.pushState({kpg:1},'')}catch(_){}}
  if(kpgCard!=null)bkVocClose(kpgCard);kpgCard=i;kpgW=curId;bkVocClose(i);render();window.scrollTo(0,0)}
function kpgExit(viaBtn){if(kpgCard==null)return;try{stop()}catch(_){}const i=kpgCard;bkVocClose(i);kpgCard=null;kpgLast=i;render();const y=kpgY;window.scrollTo(0,y);requestAnimationFrame(()=>window.scrollTo(0,y));
  if(viaBtn){try{if(history.state&&history.state.kpg)history.back()}catch(_){}}}
addEventListener('popstate',()=>{if(kpgCard!=null)kpgExit(false)});
function kpHtml(w,done,todaySet){const first=w.sentences.findIndex(x=>!x.isTitle),T=first>=0?ttlOf(w,first):null;
  const sp=i=>{const s=w.sentences[i];return `<span class="kpsg-s${done[i]?' kpsg-done':''}${todaySet.has(i)?' kpsg-today':''}${(kpgCard!=null?kpgCard:kpgLast)===i?' kpsg-sel':''}" role="button" tabindex="0" data-bkcard="${i}"><sup class="kpsg-n">${numLabel(w,i)}</sup>${s.ko?esc(s.ko):'<i class="kpsg-none">해석 준비 중</i>'}</span>`};
  return `<section class="kpsg" id="kpBox"><div class="kpsg-h"><b>한글 보고 영어로 말하기</b><span>문장을 누르면 카드가 떠요</span></div>
    ${T&&T.ko?`<h3 class="kpsg-ttl" role="button" tabindex="0" data-bkcard="${first}">${esc(T.ko)}</h3>`:''}
    ${parasOf(w).map(g=>`<p class="kpsg-p">${g.map(sp).join(' ')}</p>`).join('')}</section>`}
/* 화면 붙잡기: 지정한 요소가 화면에서 보이는 위치를 ms 동안 그대로 유지 (키보드가 내려가거나 내용이 바뀌어도) */
/* 창(문장 카드 창·교재 창) 안의 요소는 뒤 화면을 스크롤해도 움직이지 않으므로 붙잡지 않음 — 예전엔 뒤 화면이 끝까지 밀렸다가 되돌아오며 들썩였음 */
function holdAnchor(el,ms){if(!el||(el.closest&&el.closest('.bk-sheet,.kpg-on')))return null;const y0=el.getBoundingClientRect().top,t0=Date.now(),end=t0+(ms||800);
  const fix=()=>{if(!el.isConnected||(window.__handsAt||0)>t0)return;const d=el.getBoundingClientRect().top-y0;if(Math.abs(d)>1)window.scrollBy(0,d)};
  const vv=window.visualViewport,on=()=>fix();if(vv){vv.addEventListener('resize',on);vv.addEventListener('scroll',on)}window.addEventListener('resize',on);
  const loop=()=>{fix();if(Date.now()<end)requestAnimationFrame(loop);else{if(vv){vv.removeEventListener('resize',on);vv.removeEventListener('scroll',on)}window.removeEventListener('resize',on)}};requestAnimationFrame(loop);return fix}
function stay(i,fn,after){const id=typeof i==='string'?i:'c'+i;const c=$(id);const top=c?c.getBoundingClientRect().top:null,t0=Date.now();const a=document.activeElement;if(a&&a.blur&&a!==document.body)a.blur();fn();const fix=()=>{const n=$(id);if(n&&top!=null&&(window.__handsAt||0)<=t0&&!n.closest('.bk-sheet,.kpg-on')){const d=n.getBoundingClientRect().top-top;if(Math.abs(d)>1)window.scrollBy(0,d)}};fix();requestAnimationFrame(fix);setTimeout(()=>{fix();if(after)after()},350);setTimeout(fix,700)}
function full(){if(curProg==='gtv'&&!canGtv())ensureProg();renderBrand();renderWeeks();render();if(typeof prefetchDetails==='function')prefetchDetails();
  try{const w=weeks.find(x=>x.id===curId);if(w&&db&&!readOnly&&canWrite&&!rsTried[w.id]&&fragmented(w)){rsTried[w.id]=1;setTimeout(()=>resplitWeek(w),300)}}catch(_){}}
const missing0=w=>w.sentences.some(x=>!x.ko);
/* 단어·숙어 '자세히': Claude가 핵심 의미·쓰임·예문·비슷한 표현·팁을 만들고 주차 데이터에 저장 */
const openVoc=new Set(), openDet=new Set(), detBusy={}, detErr={};
document.addEventListener('toggle',e=>{const d=e.target;if(d.classList&&d.classList.contains('voc')){const i=+d.dataset.i;d.open?openVoc.add(i):openVoc.delete(i)}},true);
/* 단어·숙어 바로 질문: 답은 닉네임별 개인 기록에 저장 */
const qaLive={}, qaDraft={}, qaJust={}, qaOpen=new Set(), qaItem={};
/* 답 끝의 '확인 퀴즈'에 바로 써서 첨삭 받기 */
const qzBusy={};
/* 답 끝의 '퀴즈 정답:' 줄은 화면에서 빼고 따로 저장 → 첨삭을 누르면 정답과 바로 비교 */
function qzSplit(t){t=String(t||'');const m=t.match(/\n?\s*퀴즈\s*정답\s*[:：]\s*([^\n]+)\s*$/);return m?{a:t.slice(0,m.index).trimEnd(),ans:m[1].trim().replace(/^["'“]|["'”]$/g,'')}:{a:t,ans:''}}
/* 정답이 없는 예전 퀴즈: 화면에 보이면 뒤에서 조용히 정답을 받아 둠 */
const qzAnsBusy=new Set();
function qzEnsure(x,key,i){if(!x||x.qzA||!sample||qzAnsBusy.has(key+'#'+i))return;qzAnsBusy.add(key+'#'+i);
  sample.json(`영어 학습 퀴즈의 모범 답을 만든다.\n앞의 설명 주제: ${x.q}\n퀴즈: ${qzText(x.a)}\n퀴즈가 요구하는 뜻을 가장 자연스럽고 흔한 영어 한 문장으로. JSON만: {"answer":"..."}`,{bg:true,limit:40000})
   .then(j=>{const s=String(j&&j.answer||'').trim();if(s){x.qzA=s;try{saveProg()}catch(_){}}}).catch(()=>{}).finally(()=>qzAnsBusy.delete(key+'#'+i))}
function qzText(a){const m=String(a||'').match(/(?:확인\s*퀴즈|Quiz)\s*[:：]\s*([^\n]+)/i);return m?m[1].trim():''}
/* 첨삭 버튼: 기다리는 중에는 '첨삭 중… N초', 12초가 지나면 다시 누를 수 있게 풀어 둠 (휴대폰 연결이 멈춰도 갇히지 않게) */
const BUSY_RETRY=12000;
const busyBtn=(b,label)=>{if(!b)return {dis:'',txt:label};const sec=Math.round((Date.now()-b)/1000);return Date.now()-b<BUSY_RETRY?{dis:' disabled',txt:`첨삭 중… ${sec}초`}:{dis:'',txt:`첨삭 중… ${sec}초 · 다시 누르기`}};
setInterval(()=>{document.querySelectorAll('[data-busy0]').forEach(el=>{const b=+el.dataset.busy0,r=busyBtn(b,'');el.textContent=r.txt;el.disabled=!!r.dis})},1000);
function qzHtml(x,key,i,shown){const q=qzText(shown||x.a);if(!q)return '';if(!x.qzA)setTimeout(()=>qzEnsure(x,key,i),0);const z=x.qz,b=(z&&z.ans)?0:qzBusy[key+'#'+i],bb=busyBtn(b,'첨삭 받기');
  return `<div class="qz"><div class="qz-h">✏️ 확인 퀴즈 풀기</div>
    <input class="qz-in" id="qz-${i}" data-qk="${esc(key)}" data-i="${i}" autocomplete="off" autocorrect="off" autocapitalize="sentences" spellcheck="false" placeholder="여기에 영어로 써 보세요" value="${esc(z&&z.u||'')}">
    <div class="seq-act">${micBtn('qz-'+i)}<button type="button" class="primary qz-go" data-qk="${esc(key)}" data-i="${i}"${bb.dis}${b?` data-busy0="${b}"`:''}>${bb.txt}</button>${z?`<button type="button" class="ghost qz-re" data-qk="${esc(key)}" data-i="${i}">↺ 다시 하기</button>`:''}</div>
    ${z&&z.err?`<p class="load">${esc(z.err)}</p>`:''}
    ${z&&z.ans?(()=>{const r=gradeText(z.ans,z.u),ok=r.perfect||z.ok;
      return `<div class="seq-r ${ok?'ok':''}"><b>${r.perfect?'✅ 완벽해요':z.ok?'✅ 뜻은 맞아요 — 정답 예와 비교해 보세요':'✏️ 정답과 비교해 보세요'}</b>${diffHtml(r)}${z.better&&z.better!==z.ans?`<em>더 자연스럽게: ${esc(z.better)}</em>`:''}${z.tip?`<em>${esc(z.tip)}</em>`:''}${!r.perfect&&!z.tip&&qzBusy[key+'#'+i]?'<em class="qz-wait">AI 조언 받는 중…</em>':''}</div>`})():''}
    ${z&&!z.ans&&z.fixed?`<div class="seq-r ${z.ok?'ok':''}"><b>${z.ok?'✅ 맞았어요':z.pre?'🔎 모범 답과 비교 · AI 첨삭을 기다리는 중':'✏️ 이렇게 고쳐 보세요'}</b>${z.ok?`<div class="wr-diff">${esc(z.fixed)}</div>`:diffHtml(gradeText(z.fixed,z.u))}${z.better&&z.better!==z.fixed?`<em>더 자연스럽게: ${esc(z.better)}</em>`:''}${z.tip?`<em>${esc(z.tip)}</em>`:''}</div>`:''}
  </div>`}
const qaRe=el=>{const q=el.closest('.qa');if(q)q.outerHTML=qaHtml(q.dataset.k,q.dataset.t||undefined,q.dataset.p||undefined)};
document.addEventListener('click',async e=>{
  const zq=e.target.closest&&e.target.closest('.qz-go,.qz-re');
  if(zq){e.preventDefault();e.stopPropagation();const k=zq.dataset.qk,i=+zq.dataset.i,arr=(prog.qa&&prog.qa[k])||[],x=arr[i];if(!x)return;
    if(zq.classList.contains('qz-re')){delete x.qz;delete qzBusy[k+'#'+i];saveProg();qaRe(zq);return}
    const inp=zq.closest('.qz').querySelector('.qz-in'),u=(inp?inp.value:'').trim();if(!u){toast('먼저 써 보거나 🎤로 말해 보세요');return}
    if(!sample){x.qz={u,err:'AI 기능이 켜져 있어야 첨삭할 수 있어요.'};qaRe(zq);return}
    micStop();const myT=Date.now();
    if(x.qzA){const r=gradeText(x.qzA,u);x.qz={u,ans:x.qzA,ok:r.perfect};saveProg();
      if(r.perfect){delete qzBusy[k+'#'+i];qaRe(zq);const rb=document.querySelector(`.qz-in[data-qk="${CSS.escape(k)}"][data-i="${i}"]`);const box=rb&&rb.closest('.qz').querySelector('.seq-r');if(box)celebrateBox(box);return}
      qzBusy[k+'#'+i]=myT;qaRe(zq);
      /* 정답과 다르면 AI 조언을 뒤에서 이어 받음 (뜻이 맞는 다른 표현인지도 판단) */
      sample.json(`너는 한국인 초보 영어 학습자를 다정하게 가르치는 영어 강사다.\n퀴즈: ${qzText(x.a)}\n모범 답: ${x.qzA}\n학습자의 답: ${u}\n(음성 인식이라 철자가 이상할 수 있다.)\n- "ok": 모범 답과 단어는 달라도 퀴즈의 뜻을 문법적으로 맞게 표현했으면 true.\n- "better": 학습자 답을 살린 자연스러운 문장(모범 답과 같으면 빈 문자열).\n- "tip": 무엇이 다르고 왜 그런지 한국어 한 문장.\nJSON만: {"ok":false,"better":"...","tip":"..."}`,{modelTier:'default',limit:50000})
        .then(j=>{if(qzBusy[k+'#'+i]!==myT||!x.qz||x.qz.u!==u)return;x.qz={...x.qz,ok:!!(j&&j.ok),better:String(j&&j.better||'').trim(),tip:String(j&&j.tip||'').trim()}})
        .catch(()=>{})
        .finally(()=>{if(qzBusy[k+'#'+i]!==myT)return;delete qzBusy[k+'#'+i];try{saveProg()}catch(_){}const h=document.querySelector(`.qz-go[data-qk="${CSS.escape(k)}"][data-i="${i}"]`);const q=h&&h.closest('.qa');if(q)q.outerHTML=qaHtml(q.dataset.k,q.dataset.t||undefined,q.dataset.p||undefined)});
      return}
    qzBusy[k+'#'+i]=myT;x.qz={u};qaRe(zq);
    const prompt=`너는 한국인 초보 영어 학습자를 다정하게 가르치는 영어 강사다.
앞서 학습자가 한 질문: ${x.q}
그에 대한 설명 끝에 낸 확인 퀴즈: ${qzText(x.a)}
학습자의 답: ${u}
(답은 음성 인식으로 받아 적어 철자가 이상하거나 한국어가 섞였을 수 있다. 뜻을 짐작해 고친다.)
규칙:
- "ok": 퀴즈가 요구한 뜻과 표현을 맞게, 문법적으로 자연스럽게 썼으면 true (대소문자·마침표는 무시).
- "fixed": 학습자 답을 최대한 살려 가장 적게 고친 올바른 영어 문장. ok면 다듬은 학습자 문장.
- "better": 원어민이 더 자연스럽게 말하는 문장 (fixed와 같으면 빈 문자열).
- "tip": 무엇을 왜 고쳤는지 한국어 한 문장 (ok면 칭찬 한 마디).
- "answer": 이 퀴즈의 모범 답 영어 한 문장.
JSON만 답한다: {"ok":true,"fixed":"...","better":"...","tip":"...","answer":"..."}`;
    let fresh=null;
    try{const j=await sample.json(prompt,{modelTier:'default',limit:50000});const fixed=String(j?.fixed||'').trim();if(!fixed)throw{code:'invalid_json'};
      x.qz={u,ok:!!j.ok,fixed,better:String(j.better||'').trim(),tip:String(j.tip||'').trim()};if(j.answer&&!x.qzA)x.qzA=String(j.answer).trim();fresh=x.qz.ok}
    catch(err){x.qz={u,err:err&&err.code==='rate_limited'?'요청이 많습니다. 잠시 후 다시 눌러 주세요.':err&&err.code==='network'?'답이 늦어 멈췄어요. [첨삭 받기]를 다시 눌러 주세요.':'첨삭을 받지 못했습니다. 다시 눌러 주세요.'}}
    if(qzBusy[k+'#'+i]!==myT)return;   /* 그사이 다시 눌렀으면 이 늦은 답은 버림 */
    delete qzBusy[k+'#'+i];try{saveProg()}catch(_){}
    const host=document.querySelector(`.qz-go[data-qk="${CSS.escape(k)}"][data-i="${i}"]`)||document.querySelector(`.qa[data-k]`);
    if(host){const q=host.closest('.qa');if(q){q.outerHTML=qaHtml(q.dataset.k,q.dataset.t||undefined,q.dataset.p||undefined)}}
    if(fresh){const rb=document.querySelector(`.qz-in[data-qk="${CSS.escape(k)}"][data-i="${i}"]`);const box=rb&&rb.closest('.qz').querySelector('.seq-r');if(box)celebrateBox(box)}
    return}
  const b=e.target.closest&&e.target.closest('.qa-tg,.qa-it,.qa-del');if(!b)return;e.preventDefault();e.stopPropagation();
  const k=b.dataset.qk;
  if(b.classList.contains('qa-tg')){qaOpen.has(k)?qaOpen.delete(k):qaOpen.add(k);qaRe(b);return}
  const i=+b.dataset.i;
  if(b.classList.contains('qa-it')){qaItem[k+'#'+i]=b.dataset.o!=='1';qaRe(b);return}
  const arr=(prog.qa&&prog.qa[k])||[];if(!arr[i])return;
  if(!confirm('이 질문과 답을 지울까요?\n\nQ. '+arr[i].q.slice(0,60)))return;
  arr.splice(i,1);prog.qa[k]=arr;Object.keys(qaItem).forEach(x=>{if(x.startsWith(k+'#'))delete qaItem[x]});
  if(qaJust[k]&&i===arr.length)delete qaJust[k];
  saveProg();qaRe(b);toast('질문을 지웠어요');
},true);
const qaKey=k=>{const p=String(k).split('~');return p.length>1?p[0]+'|'+p[1]:curId+'|'+k};
const qaSplit=k=>{const p=String(k).split('~');return p.length>1?{wid:p[0],k:p[1]}:{wid:curId,k}};
/* 질문 기록의 언어 — 영어 메뉴에서 받은 답은 영어로 저장됨. 지금 화면 언어와 다르면 그 언어로 옮겨 보여 주고,
   한 번 옮긴 글은 기록에 함께 저장(x.tr)해서 다음부터는 바로 보임 */
function qaLang(x){if(x.lang)return x.lang;const a=String(x.a||''),h=(a.match(/[가-힣]/g)||[]).length,l=(a.match(/[A-Za-z]/g)||[]).length;return h<l*0.05?'en':'ko'}
const qaTrBusy={},qaTrErr={};
function qaShown(x,key,i){const want=uiEnOn()?'en':'ko';if(qaLang(x)===want)return{a:x.a,note:''};
  const t=x.tr&&x.tr[want];if(t)return{a:t,note:''};const id=key+'#'+i+'>'+want,ko=want==='ko';
  if(qaTrErr[id])return{a:x.a,note:`<p class="load qa-trn">${ko?'한국어로 바꾸지 못했어요.':'Could not translate it.'} <button type="button" class="vmore qa-trre" data-qk="${esc(key)}" data-i="${i}">${ko?'다시 바꾸기':'Try again'}</button></p>`};
  if(!qaTrBusy[id]&&sample&&!readOnly)setTimeout(()=>qaTrans(x,key,i,want),0);
  return{a:x.a,note:`<p class="load qa-trn">${ko?'한국어로 바꾸는 중…':'Translating into English…'} <span class="det-t" data-t0="${qaTrBusy[id]||Date.now()}">0초</span></p>`}}
function qaBody(x,key,i){const s=qaShown(x,key,i);return `<div class="qa-body" data-qb="${esc(key+'#'+i)}"><div class="qa-a">${esc(s.a)}</div>${s.note}${qzHtml(x,key,i,s.a)}</div>`}
function qaTrans(x,key,i,want){const id=key+'#'+i+'>'+want;if(qaTrBusy[id]||!sample)return;qaTrBusy[id]=Date.now();delete qaTrErr[id];
  const prompt=want==='ko'?`아래는 한국 성인 영어 학습자의 질문에 영어로 쓴 답이다. 같은 내용을 한국어 설명으로 자연스럽게 옮긴다.
규칙:
- 설명 문장은 한국어로 쓴다. 영어 단어·표현·예문은 영어 그대로 둔다.
- 영어 예문 줄에는 바로 뒤에 괄호로 한국어 해석을 붙인다. 예: It is important for all three of us to cross the finish line together. (우리 셋이 함께 결승선을 통과하는 것이 중요하다.)
- 'Quiz:'로 시작하는 줄은 '확인 퀴즈: '로 시작하는 한국어 문장으로 바꾼다.
- 줄 나눔과 순서는 원문 그대로. 옮긴 답만 쓰고 다른 말은 붙이지 않는다.

[질문] ${x.q}
[영어 답]
${x.a}`:`Below is a Korean explanation answering an adult English learner's question. Rewrite the same content in clear, simple English (CEFR B1), like a learner's English-English dictionary.
Rules:
- Keep English words, phrases and example sentences as they are. Drop the Korean translations in brackets.
- If a line starts with '확인 퀴즈:', start it with 'Quiz: ' and write the quiz in English.
- Keep the same line breaks and order. Output only the rewritten answer, nothing else.

[Question] ${x.q}
[Korean answer]
${x.a}`;
  sample(prompt,{cache:false,limit:90000})   /* 기록을 펼친 사람이 기다리는 일이라 바로 (뒤로 미루지 않음) */
   .then(r=>{const s=qzSplit(String(r&&r.text||'').trim()).a;if(s.length<20)throw 0;x.tr=Object.assign({},x.tr||{},{[want]:s});try{saveProg()}catch(_){}})
   .catch(()=>{qaTrErr[id]=1})
   .finally(()=>{delete qaTrBusy[id];qaTrPatch(key,i)})}
/* 옮긴 글이 오면 그 기록의 답 부분만 바꿔 끼움 — 그 안에서 쓰는 중이면 다 쓴 뒤에 */
function qaTrPatch(key,i){document.querySelectorAll('.qa-body').forEach(el=>{if(el.dataset.qb!==key+'#'+i)return;
  if(el.contains(document.activeElement)){el.addEventListener('focusout',()=>setTimeout(()=>qaTrPatch(key,i),60),{once:true});return}
  const x=((prog.qa&&prog.qa[key])||[])[i];if(x)el.outerHTML=qaBody(x,key,i)})}
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('.qa-trre');if(!b)return;e.preventDefault();e.stopPropagation();   /* vmore 모양을 빌려 써서, 단어 '자세히' 버튼 처리로 넘어가지 않게 */
  const key=b.dataset.qk,i=+b.dataset.i;Object.keys(qaTrErr).forEach(id=>{if(id.startsWith(key+'#'+i+'>'))delete qaTrErr[id]});qaTrPatch(key,i)},true);
function qaHtml(k,title,ph){
  const key=qaKey(k), all=(prog.qa&&prog.qa[key])||[], live=qaLive[key];
  /* 질문 기록은 접어 두고, 방금 받은 답만 펼쳐 보여 줌 (기록이 계속 늘어나 화면이 길어지는 것 방지) */
  const just=qaJust[key]&&all.length?[all[all.length-1]]:[], old=just.length?all.slice(0,-1):all;
  /* 질문 하나하나 펼치기·접기·삭제 (방금 받은 답은 펼친 채로) */
  const one=x=>{const i=all.indexOf(x),ik=key+'#'+i,isJ=just.includes(x),o=ik in qaItem?qaItem[ik]:isJ;
    return `<div class="qa-item"><div class="qa-q"><span>Q. ${esc(x.q)}</span><button type="button" class="vmore qa-it" data-qk="${esc(key)}" data-i="${i}" data-o="${o?1:0}">${o?'접기 ▴':'펼치기 ▾'}</button><button type="button" class="qa-del" data-qk="${esc(key)}" data-i="${i}" aria-label="이 질문 삭제">삭제</button></div>${o?qaBody(x,key,i):''}</div>`};
  const op=qaOpen.has(key);
  const tg=old.length?`<button type="button" class="vmore qa-tg" data-qk="${esc(key)}">${op?'기록 접기 ▴':`${just.length?'이전 ':''}질문 기록 ${old.length} ▾`}</button>`:'';
  const items=(old.length&&op?`<div class="qa-old">${old.map(one).join('')}</div>`:'')+just.map(one).join('')
    +(detErr['qa'+key]?`<p class="load" style="color:var(--bad,#b3261e)">${esc(detErr['qa'+key])}</p>`:'')
    +(live?`<div class="qa-item"><div class="qa-q">Q. ${esc(live.q)}</div><div class="qa-a" id="qaLive-${esc(k)}">${live.a?esc(live.a):`생각하는 중… <span class="det-t" data-t0="${live.t0||Date.now()}">0초</span>`}</div></div>`:'');
  const off=!sample||readOnly;
  return `<div class="qa" data-k="${esc(k)}" data-t="${esc(title||'')}" data-p="${esc(ph||'')}"><div class="qa-hd"><h4>${title||'궁금한 점 바로 묻기'}</h4>${tg}</div>${items}
    ${off?`<p class="load">AI 질문 기능은 관리자가 Gemini 키를 넣으면 쓸 수 있습니다.</p>`:
    `<form class="qa-form" data-k="${esc(k)}" autocomplete="off"><textarea id="qaIn-${esc(k)}" class="qa-in" data-k="${esc(k)}" rows="1" enterkeyhint="send" autocomplete="off" autocorrect="off" name="q-${Date.now()}" maxlength="300" placeholder="${esc(ph||'예: get stressed out과 be stressed는 뭐가 달라요?')}"${live?' disabled':''}>${esc(qaDraft[key]||'')}</textarea><button class="primary" type="submit"${live?' disabled':''}>질문</button></form>`}</div>`;
}
/* 전체 지문 아래 '영어 무엇이든 묻기': 지문과 상관없는 영어 질문도 바로 답함 */
function askAllHtml(){return `<div class="askall" id="qaAllBox">${qaHtml('all','💬 영어 무엇이든 묻기','예: fill up과 be full은 어떻게 달라요?')}</div>`}
function patchAskAll(){const b=$('qaAllBox');if(b)b.outerHTML=askAllHtml()}
/* 질문 칸: 글이 길어지면 줄이 바뀌며 아래로 늘어남(최대 5줄, 그 뒤는 칸 안에서 넘겨 봄). 키보드의 보내기(Enter)=질문, Shift+Enter=줄바꿈 */
const qaFit=el=>{if(!el||(window.CSS&&CSS.supports&&CSS.supports('field-sizing','content')))return;el.style.height='auto';el.style.height=Math.min(el.scrollHeight+2,parseFloat(getComputedStyle(el).maxHeight)||1e9)+'px'};
document.addEventListener('input',e=>{const el=e.target;if(el.id&&el.id.startsWith('qaIn-')){qaDraft[qaKey(el.dataset.k)]=el.value;qaFit(el)}});
document.addEventListener('focusin',e=>{const t=e.target;if(t&&t.classList&&t.classList.contains('qa-in'))qaFit(t)});
document.addEventListener('keydown',e=>{const t=e.target;if(!t||!t.classList||!t.classList.contains('qa-in')||e.key!=='Enter'||e.shiftKey||e.isComposing||e.keyCode===229)return;
  e.preventDefault();const f=t.closest('form');if(f){if(f.requestSubmit)f.requestSubmit();else f.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))}});
document.addEventListener('submit',async e=>{
  const f=e.target.closest&&e.target.closest('.qa-form');if(!f)return;e.preventDefault();
  const k=f.dataset.k,key=qaKey(k),inp=$('qaIn-'+k),q=(inp&&inp.value||'').trim();if(!q||qaLive[key])return;
  const sp=qaSplit(k),w=weeks.find(x=>x.id===sp.wid);if(!w)return;
  const prev=((prog.qa&&prog.qa[key])||[]).slice(-4);
  if(k==='all'){askAll(w,k,key,q,prev);return}
  /* 교재 단어(브레인스토밍 등, 문장 단어 목록에 없는 것): 교재 속 문장을 바탕으로 답하고 '자세히' 창을 새로 그림 */
  let s,v,d,rc;const bkW=/^bk/.test(sp.k)&&bkDet&&BOOK[w.id];
  if(bkW){const B=BOOK[w.id],c=bkCtx(w,B,bkDet.t);s={en:c.en,ko:c.ko};v={t:bkDet.t,m:bkDet.m||''};d=(w.bookDet||{})[sp.k]||{};rc=()=>{try{bkSheetRefresh()}catch(_){}}}
  else{const [i,j]=sp.k.split('-').map(Number);s=w.sentences[i];v=s&&s.vocab&&s.vocab[j];if(!v)return;d=v.detail||{};rc=()=>{if(wbView)wbPatch();else renderCard(i);if(bkDet)try{bkSheetRefresh()}catch(_){}}}
  const prompt=`너는 한국 성인 학습자의 영어 암기를 20년 넘게 도와 온 노련한 영어 강사다. 학습자는 아래 지문 문장을 토요일 테스트 전까지 통째로 외워야 한다.

[지문 문장] ${s.en}
[해석] ${s.ko||''}
[질문한 표현] ${v.t} — ${v.m}
${d.core?'[핵심 의미] '+d.core:''}
${(d.similar||[]).length?'[비슷한 표현] '+d.similar.map(x=>x.t).join(', '):''}
${prev.length?'[이전 대화]\n'+prev.map(x=>'Q: '+x.q+'\nA: '+x.a).join('\n'):''}
[새 질문] ${q}

답하는 방법:
1. 먼저 질문의 진짜 의도를 파악한다. 뜻·뉘앙스 차이, 쓰임, 문법, 발음, "잘 안 외워진다"(암기 도움) 중 무엇인지에 맞춰 답한다.
2. 첫 줄에 질문에 대한 핵심 답을 한 문장으로 말한다.
3. 암기가 어렵다는 질문이면: 단어의 이미지나 어원으로 연상 고리를 하나 주고, 지문 문장 속 덩어리(예: "drain the water")를 그대로 보여 주며, 자주 함께 쓰는 짝꿍 표현 2개와 마지막 줄에 스스로 확인할 짧은 퀴즈 1개를 준다.
4. 영어 예문과 표현은 반드시 영어 알파벳으로 쓰고, 바로 뒤에 괄호로 자연스러운 한국어 해석을 붙인다. 영어를 한글 발음으로 옮겨 적지 않는다(발음을 물었을 때만 발음 표기).
5. 예문은 일상에서 실제로 쓰는 자연스러운 문장 1~2개로, 지문 상황(요리 등)과 연결되면 더 좋다.
6. 전체 5~8줄, 한 줄에 한 가지 내용. 마크다운 기호(#, *, -, **)와 번호 목록 없이 줄바꿈만 사용한다. 군더더기 인사말은 쓰지 않는다. 존댓말로 쓴다.

[좋은 답의 예시] 표현 "measure out — 계량하다", 질문 "measure랑 measure out은 뭐가 달라요?"
measure는 '재다' 자체이고, measure out은 필요한 양만큼 재어서 덜어 두는 동작까지 포함합니다.
그래서 길이나 키를 잴 때는 measure만 쓰고, 요리 재료를 정량만큼 덜 때는 measure out을 씁니다.
Measure the table before you buy a tablecloth. (식탁보를 사기 전에 테이블을 재 보세요.)
Measure out two cups of flour. (밀가루 두 컵을 계량해 덜어 두세요.)
지문의 'first measure out 240 grams of rice'도 쌀을 정량만큼 덜어 놓는 장면이라 out이 붙었습니다.
확인 퀴즈: '설탕 한 스푼을 계량해 덜어 두세요'를 영어로 말해 보세요.
퀴즈 정답: Measure out a spoonful of sugar.

위 예시처럼 질문에 정확히 답하되, 예시의 내용을 그대로 베끼지 않는다.
확인 퀴즈를 냈다면 맨 마지막 줄에 '퀴즈 정답: '과 모범 답 영어 한 문장을 쓴다(화면에는 숨겨 채점에만 씀).${uiEnOn()?`

[IMPORTANT] The learner is using the English menus. Write the whole answer in clear, simple English (CEFR B1), like a learner's English-English dictionary. Do not use Korean and do not add Korean translations in brackets. Keep the same line structure; if you give a quiz, start that line with 'Quiz: ' and still end with the line '퀴즈 정답: ' + the model answer.`:''}`;
  delete detErr['qa'+key];const t0=Date.now();qaLive[key]={q,a:'',t0};qaDraft[key]='';rc();
  try{
    const onText=({text})=>{text=qzSplit(text).a;qaLive[key].a=text;const el=$('qaLive-'+k);if(el)el.textContent=text};
    /* 60초 넘게 답이 없으면 끊고 다시 질문하게 안내 (예전엔 최대 4분까지 '생각하는 중…'에 머묾) */
    let text;
    try{({text}=await sample(prompt,{cache:false,onText,limit:45000}))}
    catch(e1){if(!(e1&&e1.code==='network'))throw e1;   /* 45초 안에 답이 없으면 알아서 한 번 더 물어봄 */
      qaLive[key].a='';qaLive[key].t0=Date.now();{const el=$('qaLive-'+k);if(el)el.innerHTML=`한 번 더 물어보는 중… <span class="det-t" data-t0="${Date.now()}">0초</span>`}
      ({text}=await sample(prompt,{cache:false,onText,limit:45000}))}
    if((!/[A-Za-z]{3,}/.test(text)||text.length<60)&&Date.now()-t0<25000){const r2=await sample(prompt+'\n\n[주의] 직전 답에 영어 예문이 없거나 너무 짧았다. 규칙대로 다시 답한다.',{cache:false,onText,limit:30000}).catch(()=>null);if(r2&&r2.text)text=r2.text}
    const sp=qzSplit(text);prog.qa=prog.qa||{};const arr=(prog.qa[key]||[]).concat([sp.ans?{q,a:sp.a,qzA:sp.ans,lang:qaLang({a:sp.a})}:{q,a:sp.a,lang:qaLang({a:sp.a})}]).slice(-8);prog.qa[key]=arr;qaJust[key]=1;saveProg();
  }catch(err){
    const msg=err&&err.code==='not_granted'?'AI 키가 설정되지 않아 답할 수 없습니다. 관리자에게 알려 주세요.':err&&err.code==='rate_limited'?'요청이 많습니다. 1분 뒤 다시 질문해 주세요.':err&&err.code==='network'?'답이 늦어 멈췄어요. [질문]을 다시 눌러 주세요. (질문은 그대로 남겨 뒀어요)':'답을 만들지 못했습니다. 다시 질문해 주세요. ('+String(err&&err.message||'').slice(0,60)+')';
    qaDraft[key]=q;detErr['qa'+key]=msg;
  }
  delete qaLive[key];rc();
});
async function askAll(w,k,key,q,prev){
  const body=w.sentences.filter(x=>!x.isTitle).map((x,n)=>`${n+1}. ${x.en}${x.ko?' ('+x.ko+')':''}`).join('\n');
  const ttl=(w.sentences.find(x=>x.isTitle)||{}).en||w.title||'';
  const prompt=`너는 한국 성인 학습자의 영어 공부를 20년 넘게 도와 온 노련한 영어 강사다. 학습자는 이번 주 아래 지문을 외우고 있다.

[이번 주 지문] ${ttl}
${body}
${prev.length?'[이전 대화]\n'+prev.map(x=>'Q: '+x.q+'\nA: '+x.a).join('\n'):''}
[새 질문] ${q}

답하는 방법:
1. 질문은 지문 속 표현일 수도, 지문과 상관없는 영어 질문(단어 뜻, 문법, 뉘앙스 차이, 발음, "이 말을 영어로 어떻게 해요?", 작문 첨삭, 공부 방법)일 수도 있다. 무엇이든 그 의도에 맞춰 정확히 답한다.
2. 첫 줄에 핵심 답을 한 문장으로 말한다.
3. 질문이 지문과 관련 있으면 해당 문장 번호와 덩어리 표현을 짚어 연결해 준다. 관련 없으면 억지로 연결하지 않는다.
4. 영어 문장을 고쳐 달라는 질문이면: 고친 문장을 먼저 쓰고, 바뀐 부분과 이유를 짧게 설명한다.
5. 영어 예문과 표현은 반드시 영어 알파벳으로 쓰고, 바로 뒤 괄호에 자연스러운 한국어 해석을 붙인다. 영어를 한글 발음으로 옮겨 적지 않는다(발음을 물었을 때만 발음 표기).
6. 실제로 쓰는 자연스러운 예문 1~2개를 준다.
7. 전체 4~8줄, 한 줄에 한 가지 내용. 마크다운 기호(#, *, -, **)와 번호 목록 없이 줄바꿈만 사용한다. 인사말 없이 존댓말로 쓴다.`;
  delete detErr['qa'+key];qaLive[key]={q,a:'',t0:Date.now()};qaDraft[key]='';patchAskAll();
  try{
    const onText=({text})=>{qaLive[key].a=text;const el=$('qaLive-'+k);if(el)el.textContent=text};
    const {text}=await sample(prompt,{cache:false,onText,limit:60000});
    delete qaLive[key];prog.qa=prog.qa||{};prog.qa[key]=((prog.qa[key]||[]).concat([{q,a:text,lang:qaLang({a:text})}])).slice(-20);qaJust[key]=1;saveProg();
  }catch(err){
    qaDraft[key]=q;detErr['qa'+key]=err&&err.code==='rate_limited'?'요청이 많습니다. 1분 뒤 다시 질문해 주세요.':err&&err.code==='network'?'답이 늦어 멈췄어요. [질문]을 다시 눌러 주세요.':'답을 만들지 못했습니다. 다시 질문해 주세요.';
  }
  delete qaLive[key];patchAskAll();
}
/* 단어·숙어 설명마다 '확인 퀴즈' — 한 번 만든 퀴즈는 주차에 저장(모두 함께), 내 답과 첨삭은 닉네임별 저장 */
const dqBusy={};let dqErr={};
function dqLoc(k){const p=String(k).split('~');const wid=p.length>1?p[0]:curId,ij=p.length>1?p[1]:String(k);const [i,j]=ij.split('-').map(Number);
  const w=weeks.find(x=>x.id===wid);const v=w&&w.sentences[i]&&w.sentences[i].vocab&&w.sentences[i].vocab[j];return v?{w,i,j,v,key:wid+'|'+i+'-'+j}:null}
/* 확인 퀴즈 3단계: ① 쉬움 ② 보통 ③ 도전 — 단계마다 내 답·첨삭은 따로 저장(1단계 키는 예전과 같음) */
const DQ_LV=['① 쉬움','② 보통','③ 도전'],dqLv={},dqTried=new Set();   /* 자동 만들기는 표현마다 한 번만 (실패해도 계속 되풀이하지 않게) */
const quizzesOf=d=>d?(Array.isArray(d.quizzes)&&d.quizzes.length?d.quizzes:(d.quiz?[{q:d.quiz,a:d.quizAns||''}]:[])):[];
const lvKey=(key,lv)=>key+(lv>1?'#'+lv:'');
function dqHtml(k,pre){const L=dqLoc(k);if(!L||!L.v.detail)return '';const QZ=quizzesOf(L.v.detail),D=prog.dq||{};
  const mk=dqBusy[L.key+'#mk'];
  if(!dqFull(L.v.detail)&&!mk&&!dqErr[L.key]&&!dqTried.has(L.key)&&sample&&!readOnly&&!(document.activeElement&&document.activeElement.classList&&document.activeElement.classList.contains('qz-in')))setTimeout(()=>makeDq(k),0);
  if(!QZ.length)return `<div class="d-quiz"><h4>확인 퀴즈</h4>${dqErr[L.key]?`<p class="load">${esc(dqErr[L.key])}</p>`:''}<button type="button" class="ghost dq-make" data-dk="${esc(k)}"${mk?' disabled':''}>${mk||(!dqErr[L.key]&&sample)?'확인 퀴즈 만드는 중…':'✏️ 이 표현으로 확인 퀴즈 풀기'}</button></div>`;
  let lv=dqLv[L.key];if(!lv){lv=1;for(let n=1;n<=QZ.length;n++){if(!(D[lvKey(L.key,n)]||{}).ok){lv=n;break}if(n===QZ.length)lv=1}}lv=Math.min(lv,QZ.length);
  const Q=QZ[lv-1],lk=lvKey(L.key,lv),z0=D[lk]||null,z=z0&&(z0.q?z0.q===Q.q:!(lv>1&&(L.v.detail.quizV||0)>=2))?z0:null,b=dqBusy[lk],id=(pre||'dq-')+lk.replace(/[^a-z0-9]/gi,'_');
  const tabs=QZ.length>1||mk?`<div class="dq-lvs">${QZ.map((_,n)=>{const zz=D[lvKey(L.key,n+1)];return `<button type="button" class="dq-lv${n+1===lv?' on':''}" data-dk="${esc(k)}" data-lv="${n+1}">${DQ_LV[n]}${zz&&zz.ok?' ✓':''}</button>`}).join('')}${QZ.length<3&&mk?'<span class="load">더 만드는 중…</span>':''}</div>`:'';
  return `<div class="d-quiz"><h4>확인 퀴즈</h4>${tabs}<p>${esc(Q.q)}</p>
    <input class="qz-in" id="${id}" data-dk="${esc(k)}" data-lv="${lv}" autocomplete="off" autocorrect="off" autocapitalize="sentences" spellcheck="false" placeholder="여기에 영어로 써 보세요" value="${esc(z&&z.u||'')}">
    <div class="seq-act">${micBtn(id)}${(()=>{const bb=busyBtn(b,'첨삭 받기');return `<button type="button" class="primary dq-go" data-dk="${esc(k)}" data-lv="${lv}"${bb.dis}${b?` data-busy0="${b}"`:''}>${bb.txt}</button>`})()}${z?`<button type="button" class="ghost dq-re" data-dk="${esc(k)}" data-lv="${lv}">↺ 다시 하기</button>`:''}${z&&z.ok&&lv<QZ.length?`<button type="button" class="ghost dq-lv" data-dk="${esc(k)}" data-lv="${lv+1}">다음 단계 ▶</button>`:''}</div>
    ${z&&z.err?`<p class="load">${esc(z.err)}</p>`:''}
    ${z&&z.fixed?`<div class="seq-r ${z.ok?'ok':''}"><b>${z.ok?'✅ 맞았어요':z.pre?'🔎 모범 답과 비교 · AI 첨삭을 기다리는 중':'✏️ 이렇게 고쳐 보세요'}</b>${z.ok?`<div class="wr-diff">${esc(z.fixed)}</div>`:diffHtml(gradeText(z.fixed,z.u))}${z.better&&z.better!==z.fixed?`<em>더 자연스럽게: ${esc(z.better)}</em>`:''}${z.tip?`<em>${esc(z.tip)}</em>`:''}</div>`:''}
    ${z&&!z.ok&&Q.a?`<details class="dq-ans"><summary>모범 답 보기</summary>${esc(Q.a)}</details>`:''}
  </div>`}
/* 확인 퀴즈 만들기: 단계가 3개가 안 되면 자동으로 (있던 1단계는 그대로 두고 ②·③을 채움) */
const dqFull=d=>quizzesOf(d).length>=3&&(d.quizV||0)>=2;   /* 3단계 + 다양한 문제 모양(2판) */
async function makeDq(k,force){const L=dqLoc(k);const mkk=L&&L.key+'#mk';if(!L||!sample||readOnly||dqBusy[mkk]||dqFull(L.v.detail)||(dqTried.has(L.key)&&!force))return;
    dqTried.add(L.key);const had=quizzesOf(L.v.detail).length;dqBusy[mkk]=1;delete dqErr[L.key];if(!had)dqRefresh(k);
    try{const old=quizzesOf(L.v.detail);
      const j=await sample.json(`한국인 영어 학습자가 아래 표현을 외웠다. 이 표현을 직접 써 보게 하는 '확인 퀴즈'를 난이도별로 3개 만든다.
[표현] ${L.v.t} — ${L.v.m||''}
[지문 문장] ${L.w.sentences[L.i].en}
${old[0]?`[이미 있는 ① 쉬움 퀴즈] ${old[0].q}\n`:''}규칙: q는 학습자에게 주는 한국어 지시, a는 그 표현을 꼭 쓰는 영어 정답 한 문장.
세 문제는 문제 모양·주어·시제·장면이 모두 서로 달라야 한다(같은 틀 반복 금지). ① 쉬움(바로 말하기): 표현의 뜻만 묻지 말고, 표현이 들어간 완전한 짧은 한국어 문장(8~15자, 예: '나는 다음 주에 복직해요')을 영어로. 주어 I, 현재나 과거 평서문. q 예: "'(한국어)'를 영어로 말해 보세요." ② 보통(대화 속 대답): 짧은 상황과 상대의 말을 주고 이 표현으로 대답하게 한다. 주어는 he/she/we/they 중 하나, 시제는 미래(will·be going to)나 현재완료. q 예: "친구가 '요즘 회사 다시 나가?'라고 물어요. 이 표현을 써서 '응, 다음 달부터 다시 나가'라고 대답해 보세요." ③ 도전(응용): 다음 중 하나를 골라 바꿔 가며 낸다 — 상대에게 묻는 질문 만들기 / 부정문으로 말하기 / because·when·if 로 두 생각을 이어 한 문장 / 내 경험을 이 표현으로 한 문장. 20~35자 분량의 한국어 지시로 주고, a는 그에 맞는 영어 한 문장. a(정답)에는 표현을 반드시 넣고, 지문 문장을 그대로 베끼지 않는다.
JSON만: {"quizzes":[{"q":"...","a":"..."},{"q":"...","a":"..."},{"q":"...","a":"..."}]}`,{modelTier:'default',limit:60000});
      let qz=(Array.isArray(j?.quizzes)?j.quizzes:[]).map(x=>({q:String(x&&(x.q||x.quiz)||'').trim(),a:String(x&&(x.a||x.answer)||'').trim()})).filter(x=>x.q).slice(0,3);
      if(!qz.length&&j?.quiz)qz=[{q:String(j.quiz).trim(),a:String(j.answer||'').trim()}];
      if(!qz.length)throw{code:'invalid_json'};
      if(old[0])qz[0]=old[0];
      L.v.detail={...L.v.detail,quizzes:qz,quiz:qz[0].q,quizAns:qz[0].a,quizV:2};
      const cur=weeks.find(x=>x.id===L.w.id);if(cur&&cur.sentences[L.i]&&cur.sentences[L.i].vocab[L.j])cur.sentences[L.i].vocab[L.j].detail=L.v.detail;
      try{await db.doc('weeks/'+L.w.id).update({sentences:JSON.parse(JSON.stringify((cur||L.w).sentences))})}catch(_){}
    }catch(err){if(!quizzesOf(L.v.detail).length)dqErr[L.key]='퀴즈를 만들지 못했어요. 다시 눌러 주세요.'}
    delete dqBusy[mkk];dqRefresh(k)}   /* 이미 풀던 퀴즈가 있으면 바뀐 게 있을 때만 다시 그림 (입력 중인 칸이 사라지지 않게) */
/* 🎭 그림 속 대화 (시험 기능): 저작권이 끝난 명화 속 두 인물이 이번 주 주제로 이번 주 표현을 써서 대화
   대본은 AI가 만들어 주차에 저장(w.dlg), 원어민 음성은 서버가 인물마다 다른 목소리로 만듦(audio/d-xxxx.mp3, 없으면 기기 음성) */
const DLG_USERS=['배라'];
const canDlg=()=>true;   /* 모든 사용자에게 열림 */
const CAST={
  mona:{name:'Mona',voice:'bf_isabella',g:'f',p:'calm, wise, gently curious; asks thoughtful questions',f:[.50,.26,.46,1.49,0.2],art:'레오나르도 다빈치 「모나리자」'},
  pearl:{name:'Griet',voice:'af_bella',g:'f',p:'shy but curious young woman; shares honest feelings',f:[.48,.45,.62,1.184,0.22],art:'페르메이르 「진주 귀걸이를 한 소녀」'},
  vincent:{name:'Vincent',voice:'am_michael',g:'m',p:'passionate, emotional painter; speaks with energy',f:[.52,.45,.62,1.264,0.3],art:'반 고흐 「자화상」'},
  rembrandt:{name:'Rembrandt',voice:'bm_lewis',g:'m',p:'warm, experienced old man; gives life advice',f:[.45,.27,.36,1.206,0.16],art:'렘브란트 「두 개의 원이 있는 자화상」'},
  ermine:{name:'Cecilia',voice:'bf_emma',g:'f',p:'elegant and witty; likes jokes',f:[.47,.25,.40,1.344,0.16],art:'레오나르도 다빈치 「흰 족제비를 안은 여인」'},
  milkmaid:{name:'Maria',voice:'af_nicole',g:'f',p:'hard-working and practical; talks about daily life',f:[.60,.24,.30,1.122,0.12],art:'페르메이르 「우유를 따르는 여인」'},
  castiglione:{name:'Baldassare',voice:'bm_george',g:'m',p:'polite gentleman; gives kind advice',f:[.55,.34,.50,1.244,0.22],art:'라파엘로 「발다사레 카스틸리오네의 초상」'},
  blueboy:{name:'Jonathan',voice:'am_adam',g:'m',p:'cheerful teenage boy; very curious',f:[.49,.135,.22,1.454,0.08],art:'게인즈버러 「파란 옷을 입은 소년」'},
  /* 밝은 톤 인물 */
  lebrun:{name:'Elisabeth',voice:'bf_lily',g:'f',p:'cheerful, sociable painter; loves fashion, friends and parties',f:[.48,.33,.20,1.388,0.13],art:'비제 르브룅 「밀짚모자를 쓴 자화상」'},
  samary:{name:'Jeanne',voice:'af_sarah',g:'f',p:'lively young actress; laughs easily and loves stories',f:[.52,.35,.31,1.24,0.23],art:'르누아르 「잔 사마리의 초상」'},
  roulin:{name:'Joseph',voice:'am_eric',g:'m',p:'friendly postman and proud family man; loves a good chat',f:[.53,.38,.30,1.224,0.22],art:'반 고흐 「우편배달부 조제프 룰랭」'},
  cavalier:{name:'Willem',voice:'bm_daniel',g:'m',p:'confident, playful gentleman; teases friends with a smile',f:[.46,.30,.22,1.218,0.2],art:'프란스 할스 「웃고 있는 기사」'},
  cassatt:{name:'Lydia',voice:'af_heart',g:'f',p:'warm, modern young woman; enjoys theater and city life',f:[.37,.27,.21,1.378,0.2],art:'메리 커샛 「진주 목걸이를 한 여인」'},
  armand:{name:'Armand',voice:'am_liam',g:'m',p:'shy but honest young man; thinking about his future',f:[.485,.42,.22,1.206,0.24],art:'반 고흐 「아르망 룰랭의 초상」'}};
const fnv=s=>{let h=0x811c9dc5;for(const b of new TextEncoder().encode(s)){h^=b;h=Math.imul(h,0x01000193)>>>0}return h.toString(16).padStart(8,'0')};
const dlgName=(voice,en)=>'d-'+fnv(voice+'|'+en)+'.mp3';
let dlgBusy=0,dlgErr='',dlgPlay=null,dlgRole='',dlgShowEn=true;
/* 공부 순서: ① 듣기 → ② 한 줄씩 따라 말하기(채점) → ③ 한 사람 역할 맡아 말하기(채점) */
let dlgStep=1,dlgPos=0,dlgRes={},dlgInV={},dlgFlow=0;
const DLG_GUIDE={1:'두 사람의 대화를 자막과 함께 끝까지 들어 보세요. 모르는 표현은 아래 대본에서 확인해요.',
  2:'한 줄씩 듣고 🎤 말하기를 눌러 똑같이 따라 말해요. 말한 영어를 원문과 비교해 채점해요.',
  3:'한 사람 역할을 맡아요. 내 차례에는 한글만 보고 영어로 말하면 채점한 뒤 원어민 발음을 들려줘요.'};
function dlgPick(w,prev){let ks=Object.keys(CAST);const rd=ks.filter(k=>ANIM&&ANIM.has(k+'-cut.png'));if(rd.length>=4&&rd.some(k=>CAST[k].g==='f')&&rd.some(k=>CAST[k].g==='m'))ks=rd;   /* 움직이는 영상이 준비된 인물 중에서 */let seed=0;for(const c of (w.id+(prev||'')))seed=(seed*31+c.charCodeAt(0))>>>0;
  const fs=ks.filter(k=>CAST[k].g==='f'),ms=ks.filter(k=>CAST[k].g==='m');let a=fs[seed%fs.length],b=ms[(seed>>>3)%ms.length];
  if(prev&&prev===a+'|'+b){a=fs[(seed+1)%fs.length]}return [a,b]}
async function makeDlg(w){if(dlgBusy||!sample||readOnly)return;dlgBusy=Date.now();dlgErr='';dlgPatch();
  const [a,b]=dlgPick(w,w.dlg&&(w.dlg.a+'|'+w.dlg.b)),A=CAST[a],B=CAST[b];
  const keys=keyTen(w).map(k=>{const [i,j]=String(k).split('-').map(Number);const v=w.sentences[i]&&(w.sentences[i].vocab||[])[j];return v?cleanTerm(v.t):''}).filter(Boolean).slice(0,10);
  const text=w.sentences.filter(x=>!x.isTitle).map(x=>x.en).join(' ');
  try{const j=await sample.json(`Write a short, natural spoken English dialogue for Korean beginner-intermediate learners.
Two characters from famous old paintings talk as if they were real friends today:
A = ${A.name} (${A.p})
B = ${B.name} (${B.p})
Topic: the same topic as this week's study passage, retold as their own lives and opinions.
[Passage title] ${w.title}
[Passage] ${text}
[This week's key expressions] ${keys.join(' / ')}
Rules:
- 10 to 12 lines, alternating A and B, each line 6~18 words, everyday spoken English (contractions OK).
- Naturally use at least 5 of the key expressions, in their correct meaning. "x" = the ONE key expression from the list used in that line, copied exactly from the list; "" if the line uses none. Never put ordinary words in "x".
- Keep it warm and a little fun, matching each character's personality. No stage directions.
- "ko": natural Korean translation of the line.
JSON only: {"lines":[{"who":"A","en":"...","ko":"...","x":"..."}]}`,{modelTier:'default',limit:90000});
    const kl=keys.map(k=>k.toLowerCase());
    const L=(Array.isArray(j&&j.lines)?j.lines:[]).map(x=>{const xx=String(x.x||'').split(/[,/]/).map(t=>t.trim()).find(t=>kl.includes(t.toLowerCase()))||'';return {who:/^b/i.test(String(x.who||''))?'b':'a',en:String(x.en||'').trim(),ko:String(x.ko||'').trim(),x:xx}}).filter(x=>x.en).slice(0,14);
    if(L.length<4)throw{code:'invalid_json'};
    L.forEach(x=>{x.audio=dlgName(CAST[x.who==='a'?a:b].voice,x.en)});
    const dlg={a,b,lines:L,at:Date.now(),by:nick||''};dlgPos=0;dlgRes={};dlgInV={};dlgRole='';const cur=weeks.find(x=>x.id===w.id)||w;w.dlg=cur.dlg=dlg;
    try{await db.doc('weeks/'+w.id).update({dlg,sentences:JSON.parse(JSON.stringify(cur.sentences))})}catch(_){}   /* 문장도 같이 보내야 서버가 음성 만들기를 바로 시작 */
  }catch(e){dlgErr=e&&e.code==='network'?'답이 늦어 멈췄어요. 다시 눌러 주세요.':'대화를 만들지 못했어요. 다시 눌러 주세요.'}
  dlgBusy=0;dlgPatch()}
function dlgHtml(w){const D=w.dlg;
  if(!D||!D.lines)return `<div class="dlg"><p class="hint">명화 속 두 인물이 이번 주 주제로, 이번 주 표현을 섞어 영어로 대화해요. 듣고 따라 하거나 한 사람 역할을 맡아 말해 보세요.</p>
    ${dlgErr?`<p class="load">${esc(dlgErr)}</p>`:''}<button class="primary" id="dlgMake"${dlgBusy?' disabled':''}>${dlgBusy?`대화 만드는 중… <span class="det-t" data-t0="${dlgBusy}">0초</span>`:'🎭 대화 만들기'}</button></div>`;
  const P=k=>CAST[k]||{name:k,art:''},av=k=>`<img class="dlg-av" src="img/paint/${k}-face.jpg" alt="${esc(P(k).name)}" loading="lazy">`;
  const ready=D.lines.filter(x=>window.__ixHas&&window.__ixHas(x.audio)).length;
  return `<div class="dlg">
    ${canScene(D)?dlgScene(D):`<div class="dlg-stage" id="dlgStage">${[D.a,D.b].map(k=>`<button class="dlg-who${dlgRole===k?' on':''}" data-role="${k}" title="이 사람 역할 맡기">${dlgFrame(k)}<b>${esc(P(k).name)}</b><small>${esc(P(k).art)}</small></button>`).join('')}</div>`}
    <div class="dlg-steps">${[[1,'① 듣기'],[2,'② 따라 말하기'],[3,'③ 역할 말하기']].map(([n,t])=>`<button class="${dlgStep===n?'on':''}" data-dstep="${n}">${n===1&&dlgStep===1&&dlgPlay?'■ 멈춤':t}</button>`).join('')}</div>
    <p class="hint">${DLG_GUIDE[dlgStep]}${ready<D.lines.length?` · 원어민 음성 준비 중(${ready}/${D.lines.length}), 그동안은 기기 음성`:''}</p>
    ${dlgStep===2?'':`<div class="dlg-sub" id="dlgSub"><span class="s-ko">${dlgStep===1?'▶ 대화 듣기를 누르면 두 사람이 이야기를 시작해요':'…'}</span></div>`}
    ${dlgStep===1?`<div class="seq-act"><button class="primary" id="dlgGo">${dlgPlay?'■ 멈춤':'▶ 대화 듣기'}</button><button class="ghost" id="dlgEn">${dlgShowEn?'영어 가리기':'영어 보기'}</button></div>`:`<div id="dlgPr">${dlgPrHtml(w)}</div>`}
    ${dlgErr?`<p class="load">${esc(dlgErr)}</p>`:''}
    <details class="dlg-script"${dlgStep===1?' open':''}><summary>📜 대본 전체 보기 (${D.lines.length}줄)</summary>
    <ol class="dlg-lines">${D.lines.map((x,n)=>{const k=x.who==='a'?D.a:D.b;
      return `<li class="dlg-l ${x.who}" data-n="${n}">${av(k)}<div class="dlg-b"><span class="dlg-n">${esc(P(k).name)}</span>
        <div class="dlg-en${dlgShowEn||dlgStep!==1?'':' hid'}">${esc(x.en)}</div><div class="dlg-ko">${esc(x.ko)}</div>${x.x?`<span class="dlg-x">${esc(x.x)}</span>`:''}</div>
        <button class="dlg-say" data-n="${n}" aria-label="이 줄 듣기">🔊</button></li>`}).join('')}</ol></details>
    <div class="seq-act"><button class="ghost" id="dlgNew"${dlgBusy?' disabled':''}>${dlgBusy?'새로 만드는 중…':'↻ 다른 인물로 새 대화'}</button></div>
    <p class="hint">그림: ${[D.a,D.b].map(k=>esc(P(k).art)).join(', ')} — 저작권이 끝난 공공 그림(위키미디어 공용)</p></div>`}
/* 그림 크게 보기: 얼굴(f=[가로 중심, 세로 중심, 얼굴 너비, 그림 세로/가로 비율])이 틀 가운데 오도록 */
/* 움직이는 인물 영상(img/anim/{인물}-idle.mp4 가만히, -talk.mp4 말할 때)이 있으면 그림 위에 겹쳐 재생 */
let ANIM=null;
function animLoad(){if(ANIM)return;ANIM=new Set();fetch('img/anim/index.json',{cache:'no-cache'}).then(r=>r.ok?r.json():[]).then(a=>{if(Array.isArray(a)&&a.length){ANIM=new Set(a);if($('dlgStage')&&!dlgPlay)dlgPatch()}}).catch(()=>{})}
function dlgFrame(k){const c=CAST[k]||{},f=c.f||[.5,.3,.5,1.3],H=4/3;animLoad();
  const IW=Math.max(.56/f[2],1,H/f[3]);let L=.5-f[0]*IW,T=.42*H-f[1]*IW*f[3];L=Math.min(0,Math.max(1-IW,L));T=Math.min(0,Math.max(H-IW*f[3],T));
  const st=`width:${(IW*100).toFixed(1)}%;left:${(L*100).toFixed(1)}%;top:${(T/H*100).toFixed(1)}%`;
  const vid=t=>ANIM&&ANIM.has(`${k}-${t}.mp4`)?`<video class="dlg-vid ${t}" src="img/anim/${k}-${t}.mp4" muted playsinline loop preload="auto"${t==='idle'?' autoplay':''} style="${st}" oncanplay="this.classList.add('on')"></video>`:'';
  return `<span class="dlg-fr"><span class="dlg-mv"><span class="dlg-tk"><img src="img/paint/${k}.jpg" alt="${esc(c.name||k)}" draggable="false" style="${st}">${vid('idle')}${vid('talk')}</span></span><span class="dlg-wave"><i></i><i></i><i></i><i></i></span><span class="dlg-mic">🎤 내 차례 — 말해 보세요</span></span>`}
/* 한 장면 보기: 명화 배경(img/paint/bg-*.jpg) 위에 오려 낸 두 인물(img/paint/{인물}-cut.png)을 마주 세움.
   움직이는 영상은 {인물}-{idle|talk}-a.mp4 (위=영상, 아래=흑백 가림판)를 캔버스에서 합쳐 인물만 그림 */
const BGS=[['cafe','50% 66%','고흐 「밤의 카페 테라스」'],['bridge','50% 50%','모네 「수련 연못 위의 다리」'],['room','40% 62%','하메르스호이 「햇빛이 드는 실내」'],['delft','50% 60%','페르메이르 「델프트 풍경」'],
  ['poppy','50% 62%','모네 「양귀비 들판」'],['almond','50% 45%','고흐 「꽃 피는 아몬드 나무」'],['wheat','50% 55%','고흐 「사이프러스가 있는 밀밭」'],['garden','50% 55%','모네 「생타드레스의 정원」'],['wave','50% 50%','호쿠사이 「가나가와 앞바다의 큰 파도」']];
let dlgBg=-1;
const canScene=D=>!!(ANIM&&ANIM.has(D.a+'-cut.png')&&ANIM.has(D.b+'-cut.png'));
function scPerson(k,side){const c=CAST[k]||{},f=c.f||[.5,.3,.5,1.3],H=.625,fx=side==='a'?.28:.72,fy=.40*H;
  /* 얼굴 크기를 맞추고 몸이 장면 아래까지 닿게. 얼굴 근처에서 잘린 초상(진주 귀걸이 소녀·고흐)은 너무 커지지 않게 얼굴을 조금 낮춤 */
  /* 두 사람 얼굴 크기를 똑같이(진주 귀걸이 소녀 크기 기준) 맞추고, 몸이 장면 아래까지 닿도록 필요하면 얼굴 위치만 낮춤 */
  const PW=.10/(f[4]||f[2]*.5),fy2=Math.max(fy,H+.02-(1-f[1])*PW*f[3]),L=fx-f[0]*PW,T=fy2-f[1]*PW*f[3];
  const vid=t=>ANIM.has(`${k}-${t}-a.mp4`)?`<video class="dlg-vid ${t}" src="img/anim/${k}-${t}-a.mp4" muted playsinline loop preload="auto"${t==='idle'?' autoplay':''}></video>`:'';
  return `<button class="dlg-who sc-p ${side}${dlgRole===k?' on':''}" data-role="${k}" title="이 사람 역할 맡기" style="left:${(L*100).toFixed(1)}%;top:${(T/H*100).toFixed(1)}%;width:${(PW*100).toFixed(1)}%;aspect-ratio:1/${f[3]}"><span class="dlg-mv"><span class="dlg-tk"><img src="img/paint/${k}-cut.png" alt="${esc(c.name||k)}" draggable="false"><canvas width="240" height="${Math.round(240*f[3])}"></canvas></span></span>${vid('idle')}${vid('talk')}</button>`}
function dlgScene(D){if(dlgBg<0){let h=0;for(const ch of D.a+D.b)h=(h*31+ch.charCodeAt(0))>>>0;dlgBg=4+h%(BGS.length-4)}   /* 처음엔 밝은 배경 중에서 */
  const b=BGS[dlgBg%BGS.length],A=CAST[D.a]||{},B=CAST[D.b]||{},tag=(k,s)=>`<span class="sc-tag ${s}" data-role="${k}"><b>${esc((CAST[k]||{}).name||k)}</b><span class="dlg-wave"><i></i><i></i><i></i><i></i></span><span class="dlg-mic">🎤 내 차례</span></span>`;
  setTimeout(scLoop,0);
  return `<div class="dlg-scene" id="dlgStage"><img class="sc-bg" src="img/paint/bg-${b[0]}.jpg" style="object-position:${b[1]}" alt="">${scPerson(D.a,'a')}${scPerson(D.b,'b')}${tag(D.a,'a')}${tag(D.b,'b')}<button class="sc-chg" id="dlgBgChg" title="배경 바꾸기">🖼 배경</button></div>
    <p class="sc-cr">${esc(A.name||'')} — ${esc(A.art||'')} · ${esc(B.name||'')} — ${esc(B.art||'')} · 배경 — ${esc(b[2])}</p>`}
let scRaf=0;
/* 입 움직임을 실제 목소리에 맞춤: 음성 파일의 소리 크기(0.04초 단위)를 미리 재 두고, 소리가 클 때만 '말하기' 영상을 섞어 보여 줌 */
const dlgEnvC={};let dlgAC=null,dlgSpk=null,dlgSyn=0;
async function dlgEnv(url){if(!url||dlgEnvC[url])return;dlgEnvC[url]='x';
  try{const u=await window.__resolveAudio(url);const r=await fetch(u);if(!r.ok)throw 0;const b=await r.arrayBuffer();dlgAC=dlgAC||new (window.AudioContext||window.webkitAudioContext)();
    const buf=await new Promise((ok,no)=>{const p=dlgAC.decodeAudioData(b,ok,no);if(p&&p.catch)p.catch(no)});   /* 읽을 수 없는 파일이면 조용히 넘어감(예전엔 처리 안 된 오류가 남음) */const d=buf.getChannelData(0),st=Math.round(buf.sampleRate*.04),n=Math.ceil(d.length/st),e=new Float32Array(n);let mx=1e-4;
    for(let i=0;i<n;i++){let q=0;const a=i*st,z=Math.min(d.length,a+st);for(let j=a;j<z;j+=4)q+=d[j]*d[j];e[i]=Math.sqrt(q/Math.max(1,(z-a)/4));if(e[i]>mx)mx=e[i]}
    for(let i=0;i<n;i++)e[i]/=mx;dlgEnvC[url]=e}catch(_){}}
function dlgMouth(k){if(!dlgSpk||dlgSpk.k!==k)return 0;const e=dlgSpk.url&&dlgEnvC[dlgSpk.url];
  if(e&&e!=='x'){if(player.paused)return 0;const i=Math.floor((player.currentTime-(player.__pre||0))/.04),v=Math.max(e[i]||0,e[i+1]||0);return Math.min(1,Math.max(0,(v-.1)/.3))}
  return dlgSyn}
/* WebGL: 위쪽(색)·아래쪽(가림판)을 합쳐 인물만 그리고, 가만히/말하기 영상을 입 크기만큼 섞음 */
function glInit(cv){let gl=null;try{gl=cv.getContext('webgl',{premultipliedAlpha:true,alpha:true,antialias:false})   /* 아이패드 사파리는 premultiplied 방식만 제대로 합성함 */}catch(_){}if(!gl)return null;
  const sh=(t,src)=>{const x=gl.createShader(t);gl.shaderSource(x,src);gl.compileShader(x);return x},pr=gl.createProgram();
  gl.attachShader(pr,sh(gl.VERTEX_SHADER,'attribute vec2 p;varying vec2 u;void main(){u=vec2(p.x*.5+.5,.5-p.y*.5);gl_Position=vec4(p,0.,1.);}'));
  gl.attachShader(pr,sh(gl.FRAGMENT_SHADER,'precision mediump float;varying vec2 u;uniform sampler2D A,B;uniform float m;void main(){vec2 c=vec2(u.x,u.y*.5),k=vec2(u.x,.5+u.y*.5);vec3 col=mix(texture2D(A,c).rgb,texture2D(B,c).rgb,m);float al=mix(texture2D(A,k).r,texture2D(B,k).r,m);al=clamp((al-.1)*1.2,0.,1.);gl_FragColor=vec4(col*al,al);}'));
  gl.linkProgram(pr);if(!gl.getProgramParameter(pr,gl.LINK_STATUS))return null;gl.useProgram(pr);
  const bf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,bf);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
  const loc=gl.getAttribLocation(pr,'p');gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
  const tex=()=>{const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,1,1,0,gl.RGB,gl.UNSIGNED_BYTE,new Uint8Array(3));return t};
  const tA=tex(),tB=tex();gl.uniform1i(gl.getUniformLocation(pr,'A'),0);gl.uniform1i(gl.getUniformLocation(pr,'B'),1);
  return {gl,tA,tB,um:gl.getUniformLocation(pr,'m')}}
function glDraw(g,va,vb,m){const gl=g.gl;gl.viewport(0,0,gl.canvas.width,gl.canvas.height);
  gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,g.tA);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,va);
  gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,g.tB);if(vb&&m>.01)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,vb);
  gl.uniform1f(g.um,vb&&m>.01?m:0);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);gl.drawArrays(gl.TRIANGLE_STRIP,0,4)}
function scLoop(){cancelAnimationFrame(scRaf);const st=$('dlgStage');if(!st||!st.classList.contains('dlg-scene'))return;
  const w=weeks.find(x=>x.id===curId);if(w&&w.dlg)w.dlg.lines.forEach(x=>{if(window.__ixHas&&window.__ixHas(x.audio))dlgEnv('audio/'+x.audio)});
  const ps=[...st.querySelectorAll('.sc-p')].map(p=>{const cv=p.querySelector('canvas');cv.width=360;cv.height=Math.round(360*cv.height/240);
    return {p,k:p.dataset.role,cv,g:glInit(cv),iv:p.querySelector('.dlg-vid.idle'),tv:p.querySelector('.dlg-vid.talk'),m:0,last:-1,ctx:null,off:null}});
  if(!ps.some(o=>o.iv))return;
  const tick=()=>{if(!st.isConnected)return;
    for(const o of ps){const iv=o.iv;if(!iv||iv.readyState<2)continue;
      const tgt=dlgMouth(o.k),tv=o.tv&&!o.tv.paused&&o.tv.readyState>=2?o.tv:null;o.m+=((tv?tgt:0)-o.m)*.45;if(o.m<.005)o.m=0;
      if(tv&&Math.abs(tv.currentTime-iv.currentTime)>.15&&!tv.seeking)try{tv.currentTime=iv.currentTime}catch(_){}
      const key=iv.currentTime+o.m*7;if(key===o.last)continue;o.last=key;
      try{if(o.g)glDraw(o.g,iv,tv,o.m);
        else{/* WebGL이 안 되는 기기: 캔버스로 합성 (입 섞기 없이) */const W=o.cv.width,H=o.cv.height,v=o.m>.5&&tv?tv:iv;
          if(!o.off){o.off=document.createElement('canvas');o.off.width=W;o.off.height=H*2;o.ox=o.off.getContext('2d',{willReadFrequently:true});o.ctx=o.cv.getContext('2d')}
          o.ox.drawImage(v,0,0,W,H*2);const a=o.ox.getImageData(0,0,W,H),mm=o.ox.getImageData(0,H,W,H).data,d=a.data;for(let i=3;i<d.length;i+=4)d[i]=mm[i-3];o.ctx.putImageData(a,0,0)}
        o.cv.classList.add('on')}catch(_){return}}
    scRaf=requestAnimationFrame(tick)};
  scRaf=requestAnimationFrame(tick)}
/* 말하는 동안 고개·몸이 말소리 리듬에 맞춰 살짝 움직임 (음절마다 높낮이를 바꿔 자연스럽게) */
let dlgTalkRaf=0;
function dlgTalk(k,url){cancelAnimationFrame(dlgTalkRaf);dlgSpk=k?{k,url:url||''}:null;dlgSyn=0;document.querySelectorAll('.dlg-tk').forEach(e=>e.style.transform='');
  document.querySelectorAll('#dlgStage [data-role]').forEach(b=>{const on=!!k&&b.dataset.role===k;b.classList.toggle('spk',on);
    /* 가만히(idle)·말하기(talk) 영상은 고개 움직임이 같은 순서라, 같은 시점으로 맞춰 바꾸면 입만 움직이기 시작하는 것처럼 이어짐 */
    const v=b.querySelector('.dlg-vid.talk'),iv=b.querySelector('.dlg-vid.idle');
    const sc=!!b.closest('.dlg-scene');
    if(v){try{if(on){clearTimeout(v._st);if(iv&&iv.duration)v.currentTime=iv.currentTime%(v.duration||1e9);else if(v.duration)v.currentTime=Math.random()*v.duration*.8;v.play().catch(()=>{})}
      else if(!v.paused){clearTimeout(v._st);if(sc)v._st=setTimeout(()=>{try{v.pause()}catch(_){}},500);else{if(iv)iv.currentTime=v.currentTime%(iv.duration||1e9);v.pause()}}}catch(_){}}
    if(iv&&iv.paused)iv.play().catch(()=>{})});
  if(!k)return;
  const el=document.querySelector(`#dlgStage .dlg-who[data-role="${k}"] .dlg-tk`);if(!el)return;
  const sv=!!el.closest('[data-role]').querySelector('.dlg-vid.talk'),G=sv||matchMedia('(prefers-reduced-motion:reduce)').matches?0:1;   /* 영상이 있으면 몸을 따로 흔들지 않음 */   /* 영상이 있으면 몸 흔들림은 약하게 */
  let amp=0,tgt=0,next=0,t0=performance.now(),side=Math.random()<.5?-1:1;
  const step=t=>{if(t>next){const pause=Math.random()<.12;tgt=pause?0:.35+Math.random()*.65;next=t+(pause?260:90+Math.random()*90);if(Math.random()<.05)side=-side}
    amp+=(tgt-amp)*.28;dlgSyn=amp;const s=(t-t0)/1000;
    if(G)el.style.transform=`translateY(${(-amp*3*G).toFixed(2)}px) rotate(${((side*Math.sin(s*1.3)*1.1+(amp-.5)*.7)*G).toFixed(2)}deg) scale(${(1+(amp*.028+Math.sin(s*.9)*.006)*G).toFixed(4)})`;
    dlgTalkRaf=requestAnimationFrame(step)};dlgTalkRaf=requestAnimationFrame(step)}
const dlgLK=(D,n)=>D.lines[n].who==='a'?D.a:D.b;
/* 말로 하면 쉼표·줄임말이 달라지므로 채점 전에 맞춰 줌 (I'm = I am …) */
const dlgNorm=t=>String(t||'').replace(/[’‘]/g,"'").replace(/,/g,'').replace(/\bcan't\b/gi,'can not').replace(/\bwon't\b/gi,'will not').replace(/n't\b/gi,' not')
  .replace(/'m\b/gi,' am').replace(/'re\b/gi,' are').replace(/'ll\b/gi,' will').replace(/'ve\b/gi,' have').replace(/'d\b/gi,' would');
function dlgResHtml(r,x){return `<div class="wr-res${r.perfect?' perfect':r.almost?' almost':''}"><div class="wr-score"><b>${r.perfect?'🎉 완벽해요!':r.score>=80?`👍 ${r.score}점`:`${r.score}점 · 한 번 더 해 볼까요?`}</b></div>${r.perfect?'':diffHtml(r)}${dlgStep===3?`<div class="s-en">정답: ${esc(x.en)}</div>`:''}</div>`}
function dlgPrHtml(w){const D=w.dlg,N=D.lines.length,P=k=>CAST[k]||{name:k};
  if(dlgStep===3&&!dlgRole)return `<div class="dlg-pr"><b>누구 역할을 맡을까요?</b><div class="seq-act">${[D.a,D.b].map(k=>`<button class="primary" data-drole="${k}">🎭 ${esc(P(k).name)}</button>`).join('')}</div><p class="hint">장면 속 인물을 눌러도 돼요.</p></div>`;
  if(dlgPos>=N){const sc=Object.values(dlgRes).map(r=>r.score),avg=sc.length?Math.round(sc.reduce((a,b)=>a+b,0)/sc.length):0;
    return `<div class="dlg-pr"><b>🎉 끝까지 했어요!</b><p>${sc.length?`말한 ${sc.length}줄 평균 <b>${avg}점</b>`:'채점한 줄이 없어요.'}</p><div class="seq-act"><button class="primary" id="dlgAgain">새로 섞어서 다시</button>${dlgStep===2?'<button class="ghost" data-dstep="3">③ 역할 말하기로 →</button>':''}</div></div>`}
  const x=D.lines[dlgPos],k=dlgLK(D,dlgPos),mine=dlgStep===2||k===dlgRole,r=dlgRes[dlgPos];
  if(!mine)return `<div class="dlg-pr"><div class="dlg-pr-h"><b>${dlgPos+1}/${N}</b> ${esc(P(k).name)}의 말을 들어 보세요…</div><div class="seq-act"><button class="ghost" id="dlgCont">▶ 이어서</button></div></div>`;
  return `<div class="dlg-pr">
    <div class="dlg-pr-h"><b>${dlgPos+1}/${N}</b> ${esc(P(k).name)} ${dlgStep===2?'· 듣고 똑같이 따라 말하기':'· 🎤 내 차례 — 한글을 보고 영어로'}</div>
    ${dlgStep===2?`<div class="s-en${dlgShowEn?'':' hid'}">${esc(x.en)}</div>`:''}<div class="s-ko">${esc(x.ko)}</div>${x.x?`<span class="dlg-x">${esc(x.x)}</span>`:''}
    <div class="seq-act">${micBtn('dlgIn')}<button class="ghost" id="dlgHear">🔊 ${dlgStep===3&&!r?'정답 듣기':'다시 듣기'}</button>${dlgStep===2?`<button class="ghost" id="dlgEn">${dlgShowEn?'영어 가리기':'영어 보기'}</button>`:''}</div>
    <textarea id="dlgIn" rows="2" placeholder="🎤 말하기를 누르고 영어로 말하세요 (직접 써도 돼요)">${esc(dlgInV[dlgPos]||'')}</textarea>
    <div class="seq-act"><button class="primary" id="dlgChk">채점</button><button class="ghost" id="dlgPrev"${dlgPos?'':' disabled'}>◀ 이전</button><button class="ghost" id="dlgNext">${dlgPos+1<N?'다음 ▶':'마치기 ▶'}</button></div>
    ${r?dlgResHtml(r,x):''}</div>`}
function dlgPrPatch(){const b=$('dlgPr'),w=weeks.find(x=>x.id===curId);if(b&&w&&w.dlg)b.innerHTML=dlgPrHtml(w)}
async function dlgGo(n,play=true){const w=weeks.find(x=>x.id===curId);if(!w||!w.dlg)return;const D=w.dlg,my=++dlgFlow;
  try{stop()}catch(_){}dlgPos=Math.max(0,n);dlgPrPatch();
  if(dlgPos>=D.lines.length){dlgMark(-1);return}
  const k=dlgLK(D,dlgPos),rate=+$('rate').value||1;
  if(dlgStep===3&&k!==dlgRole){dlgMark(dlgPos);await dlgSay(w,dlgPos,rate);if(my!==dlgFlow)return;await new Promise(r=>setTimeout(r,350));if(my!==dlgFlow)return;dlgGo(dlgPos+1);return}
  if(dlgStep===3){dlgMark(dlgPos,'mine');return}
  dlgMark(dlgPos);if(play)await dlgSay(w,dlgPos,rate)}
function dlgCheck(){const w=weeks.find(x=>x.id===curId),i=$('dlgIn');if(!w||!w.dlg||!i)return;const u=i.value.trim();
  if(!u){toast('먼저 🎤 말하기를 누르고 영어로 말해 보세요');return}
  const x=w.dlg.lines[dlgPos],r=gradeText(dlgNorm(x.en),dlgNorm(u));if(!r)return;dlgRes[dlgPos]=r;dlgInV[dlgPos]=u;dlgPrPatch();
  if(dlgStep===3){const n=dlgPos,my=++dlgFlow;dlgMark(n,'reveal');dlgSay(w,n,+$('rate').value||1).then(()=>{if(my===dlgFlow)dlgMark(n,'reveal')})}}
function dlgPatch(){const b=$('dlgBody'),w=weeks.find(x=>x.id===curId);if(b&&w&&!wbView){const y=$('dlgBox')?$('dlgBox').getBoundingClientRect().top:0;b.innerHTML=dlgHtml(w);const d=$('dlgBox')?$('dlgBox').getBoundingClientRect().top-y:0;if(Math.abs(d)>1)scrollBy(0,d)}}
async function dlgSay(w,n,rate){const D=w.dlg,x=D.lines[n];const k=x.who==='a'?D.a:D.b;
  const url=window.__ixHas&&window.__ixHas(x.audio)?'audio/'+x.audio:'';if(url)dlgEnv(url);
  dlgTalk(k,url);try{await dlgSay0(w,x,k,rate,url)}finally{dlgTalk(null)}}
/* 기기 음성 고르기: 여자 인물은 여자 목소리, 남자 인물은 남자 목소리.
   같은 성별 두 사람이면 서로 다른 목소리(없으면 높낮이를 달리)로 */
const V_FEM=/female|woman|samantha|zira|aria|jenny|karen|moira|tessa|serena|kate|susan|hazel|libby|sonia|emma|ava|allison|victoria|google us english|-x-(tpf|sfg|tpc|gba|gbc|gbg|fis|aua|auc)-|#female/i;
const V_MAL=/\bmale\b|\bman\b|david|daniel|fred|alex|mark|guy|ryan|george|thomas|arthur|oliver|aaron|-x-(iom|iol|tpd|gbb|gbd|rjs|aub|aud)-|#male/i;
const vGender=v=>{const n=(v.name||'')+' '+(v.voiceURI||'');return V_FEM.test(n)?'f':V_MAL.test(n)?'m':''};
function dlgVoice(w,x,k){const c=CAST[k]||{},D=w.dlg||{},vs=speechSynthesis.getVoices().filter(v=>/^en/i.test(v.lang));
  const gb=c.voice&&c.voice[0]==='b',same=(CAST[D.a]||{}).g===(CAST[D.b]||{}).g,second=same&&x.who==='b';
  const pref=l=>l.slice().sort((p,q)=>((gb?/GB/i:/US/i).test(q.lang)-(gb?/GB/i:/US/i).test(p.lang)));
  let L=pref(vs.filter(v=>vGender(v)===c.g)),known=!!L.length;
  if(!L.length)L=pref(vs.filter(v=>vGender(v)!==(c.g==='m'?'f':'m')));if(!L.length)L=vs;
  const v=L.length?L[(second?1:0)%L.length]:(voice||null);
  /* 성별을 알 수 있는 목소리를 못 찾으면 높낮이로 구분 */
  let pitch=known?1:(c.g==='m'?0.72:1.3);if(second&&(!known||L.length<2))pitch*=c.g==='m'?0.85:1.12;
  return {v,pitch:Math.max(0.5,Math.min(2,pitch))}}
async function dlgSay0(w,x,k,rate,url){
  if(url){const ok=await playUrl(url,rate);if(ok)return;if(dlgSpk)dlgSpk.url=''}
  /* 기기 음성: 영어 목소리를 꼭 지정 (지정하지 않으면 한국어 기본 음성이 골라져 소리가 안 나는 휴대폰이 있음) */
  if(!('speechSynthesis' in window))return;
  const c=CAST[k]||{},pv=dlgVoice(w,x,k),pick=pv.v;
  try{speechSynthesis.cancel()}catch(_){}await new Promise(r=>setTimeout(r,80));   /* 취소 직후 바로 말하면 무시되는 기기가 있어 잠깐 쉼 */
  await new Promise(res=>{let done=false;const fin=()=>{if(!done){done=true;clearTimeout(t);res()}};
    const t=setTimeout(fin,Math.max(4000,x.en.split(' ').length*900/rate));   /* 끝 신호가 안 오는 기기 대비 */
    try{const u=new SpeechSynthesisUtterance(x.en);u.lang=pick?pick.lang:'en-US';if(pick)u.voice=pick;u.rate=rate;u.pitch=pv.pitch;u.onend=fin;u.onerror=fin;speechSynthesis.speak(u)}catch(_){fin()}})}
function dlgMark(n,mode,noScroll){document.querySelectorAll('.dlg-l').forEach(li=>{li.classList.toggle('now',+li.dataset.n===n);if(+li.dataset.n===n&&mode)li.dataset.mode=mode;else delete li.dataset.mode});
  const st=$('dlgStage'),sub=$('dlgSub'),w=weeks.find(x=>x.id===curId),D=w&&w.dlg,x=D&&D.lines[n];
  if(st){st.classList.toggle('live',n>=0);const k=x?(x.who==='a'?D.a:D.b):'';st.querySelectorAll('[data-role]').forEach(b=>b.classList.toggle('mytn',mode==='mine'&&b.dataset.role===k));
    const showEn=mode==='reveal'||(dlgStep===1?dlgShowEn:dlgStep===3?k!==dlgRole:true);
    if(sub)sub.innerHTML=x?(mode==='mine'?`<span class="s-ko">🎤 ${esc(x.ko)}</span><span class="s-ko">영어로 말해 보세요</span>`:`<span class="s-en">${showEn?esc(x.en):'🔊 …'}</span><span class="s-ko">${esc(x.ko)}</span>`):`<span class="s-ko">${dlgStep===1?'▶ 대화 듣기를 누르면 두 사람이 이야기를 시작해요':'…'}</span>`;
    if(n>=0&&!noScroll&&!handsRecent()){const r=st.getBoundingClientRect();if(r.top<50||r.top>innerHeight*.4)scrollBy({top:r.top-60,behavior:'smooth'})}return}
  const li=document.querySelector(`.dlg-l[data-n="${n}"]`);if(li&&!noScroll&&!handsRecent()){const r=li.getBoundingClientRect(),dk=document.querySelector('.dock'),bot=dk?dk.getBoundingClientRect().top:innerHeight;if(r.bottom>bot-10||r.top<60)scrollBy({top:r.top-(bot/2),behavior:'smooth'})}}
async function dlgRun(w){const my={};dlgPlay=my;dlgPatch();const rate=+$('rate').value||1;
  try{for(let n=0;n<w.dlg.lines.length;n++){if(dlgPlay!==my)return;const x=w.dlg.lines[n],k=x.who==='a'?w.dlg.a:w.dlg.b;
    dlgMark(n);
    await dlgSay(w,n,rate);await new Promise(r=>setTimeout(r,350))}}
  finally{if(dlgPlay===my){dlgPlay=null;dlgMark(-1);dlgPatch()}}}
document.addEventListener('click',e=>{const t=e.target.closest&&e.target.closest('#dlgMake,#dlgNew,#dlgGo,#dlgEn,#dlgBgChg,.dlg-who,.dlg-say,[data-dstep],[data-drole],#dlgChk,#dlgNext,#dlgPrev,#dlgHear,#dlgCont,#dlgAgain');if(!t)return;e.preventDefault();
  const w=weeks.find(x=>x.id===curId);if(!w)return;
  if(t.id==='dlgMake'||t.id==='dlgNew'){dlgPlay=null;makeDlg(w);return}
  if(t.id==='dlgEn'){dlgShowEn=!dlgShowEn;if(dlgStep===1)dlgPatch();else dlgPrPatch();return}
  if(t.dataset.dstep){const again=dlgStep===1&&t.dataset.dstep==='1'&&dlgPlay;dlgPlay=null;dlgFlow++;try{stop()}catch(_){}try{speechSynthesis.cancel()}catch(_){}
    dlgStep=+t.dataset.dstep;dlgPos=0;dlgRes={};dlgInV={};dlgPatch();dlgMark(-1);
    if(dlgStep===1){if(!again)dlgRun(w)}   /* ① 듣기를 누르면 바로 대화 시작 (재생 중에 다시 누르면 멈춤) */
    else if(dlgStep===2||(dlgStep===3&&dlgRole))dlgGo(0);return}
  if(t.dataset.drole){dlgRole=t.dataset.drole;dlgPos=0;dlgRes={};dlgInV={};dlgPatch();dlgGo(0);return}
  if(t.id==='dlgChk'){dlgCheck();return}
  if(t.id==='dlgNext'){dlgGo(dlgPos+1);return}
  if(t.id==='dlgPrev'){dlgGo(dlgPos-1);return}
  if(t.id==='dlgCont'||t.id==='dlgAgain'){if(t.id==='dlgAgain'){dlgRes={};dlgInV={}}dlgGo(t.id==='dlgAgain'?0:dlgPos);return}
  if(t.id==='dlgHear'){dlgFlow++;try{stop()}catch(_){}const n=dlgPos;dlgMark(n,dlgStep===3?'reveal':'');dlgSay(w,n,+$('rate').value||1);return}
  if(t.id==='dlgBgChg'){dlgBg=(dlgBg+1)%BGS.length;if(!dlgPlay)dlgPatch();else{const st=$('dlgStage'),b=BGS[dlgBg],im=st&&st.querySelector('.sc-bg');if(im){im.src='img/paint/bg-'+b[0]+'.jpg';im.style.objectPosition=b[1]}}return}
  if(t.classList.contains('dlg-who')){if(dlgStep===3&&dlgRole===t.dataset.role)return;dlgRole=t.dataset.role;dlgStep=3;dlgPlay=null;dlgFlow++;try{stop()}catch(_){}dlgPos=0;dlgRes={};dlgInV={};dlgPatch();dlgGo(0);return}
  if(t.id==='dlgGo'){dlgFlow++;if(dlgPlay){dlgPlay=null;try{stop()}catch(_){}try{speechSynthesis.cancel()}catch(_){}dlgPatch();return}try{stop()}catch(_){}dlgRun(w);return}
  if(t.classList.contains('dlg-say')){try{stop()}catch(_){}dlgPlay=null;dlgFlow++;const g=$('dlgGo');if(g)g.textContent='▶ 대화 듣기';const n=+t.dataset.n;dlgMark(n,'',true);dlgSay(w,n,+$('rate').value||1).then(()=>dlgMark(-1,'',true));return}});   /* 대본 줄의 🔊: 그 자리에서 듣기 (화면 이동 없음) */

/* ✏️ 확인 퀴즈 모아 풀기: 이번 주 모든 단어·숙어의 확인 퀴즈를 한 문제씩 (퀴즈 화면·첨삭·기록은 설명 속 퀴즈와 같은 것을 씀) */
let dqaPos=0;
const dqaItems=w=>{const L=[];w.sentences.forEach((s,i)=>(s.vocab||[]).forEach((v,j)=>{if(v&&v.t&&v.detail&&v.detail.core)L.push({i,j,v})}));return L};
function dqaHtml(w){const L=dqaItems(w);if(!L.length)return `<p class="hint" style="margin-top:10px">아직 설명이 만들어진 단어·숙어가 없어요. 단어·숙어 '자세히'가 만들어지면 여기에 모여요.</p>`;
  const p=Math.max(0,Math.min(dqaPos,L.length-1)),it=L[p],k=it.i+'-'+it.j,D=prog.dq||{};
  const lks=L.flatMap(x=>quizzesOf(x.v.detail).map((_,n)=>lvKey(w.id+'|'+x.i+'-'+x.j,n+1)));const ok=lks.filter(q=>(D[q]||{}).ok).length,tried=lks.filter(q=>(D[q]||{}).fixed).length;
  return `<div class="seq dqa"><div class="seq-step">${p+1} / ${L.length}${tried?` · 맞힘 ${ok}/${tried}`:''}${lks.length?` · 전체 ${lks.length}문제`:''}</div>
    <div class="dqa-t"><b>${esc(it.v.t)}</b> <span>${esc(it.v.m||'')}</span> <small>· ${it.i+1}번 문장</small></div>
    ${dqHtml(k,'dqa-')}
    <div class="seq-act"><button class="ghost" id="dqaPrev"${p===0?' disabled':''}>◀ 이전</button><button class="primary" id="dqaNext">${p===L.length-1?'처음부터':'다음 ▶'}</button>${tried<L.length?`<button class="ghost" id="dqaSkip">안 푼 문제로</button>`:''}</div></div>`}
/* 7. 빈칸 암기: 한글 문장을 보고 영어 빈칸을 직접 써서 채우기 (핵심 어휘만 / 문장 전체), 길이 보기·말하기 */
let vbPos=0,vbKnow={},vbMode='v',vbLen=false,vbVal={},vbDone=null,vbSeed=0,vbOrd={};
try{vbMode=localStorage.getItem('vbMode')||'v'}catch(_){}if(vbMode==='a')vbMode='w';if(!/^[vw]$/.test(vbMode))vbMode='v';   /* '단어 전부'는 '문장 전체 쓰기'로 합침 */
const vbNorm=x=>String(x||'').toLowerCase().replace(/[’‘]/g,"'").replace(/[^a-z0-9' ]/g,' ').replace(/\s+/g,' ').trim();
function vbList(w){const L=[];w.sentences.forEach((x,i)=>{if(x.isTitle||!x.en)return;const sp=vocabSpans(x.en,x);if(vbMode!=='v'||sp.length)L.push({i,sp})});
  /* 순서대로가 아니라 섞어서 — 같은 회차·모드에서는 순서 유지, 모드를 바꾸거나 다시 하면 새로 섞음 */
  const key=w.id+'|'+vbMode+'|'+L.length+'|'+vbSeed;if(vbOrd.key!==key){const o=L.map((_,k)=>k);for(let k=o.length-1;k>0;k--){const j=Math.floor(Math.random()*(k+1));[o[k],o[j]]=[o[j],o[k]]}vbOrd={key,o}}
  return vbOrd.o.map(k=>L[k])}
/* 이 문장에서 가릴 칸: 핵심 어휘 모드면 단어·숙어 덩어리, 전체 모드면 모든 단어 */
function vbSlots(x,it){const ws=x.en.split(' '),S=[];
  if(vbMode==='a'){ws.forEach((t,k)=>{const m=t.match(/^(["“‘(]*)(.*?)([.,!?;:"”’)]*)$/);if(m[2])S.push({a:k,b:k,pre:m[1],ans:m[2],tail:m[3]})});return S}
  it.sp.forEach(g=>{const txt=ws.slice(g.a,g.b+1).join(' '),m=txt.match(/^(["“‘(]*)(.*?)([.,!?;:"”’)]*)$/);S.push({a:g.a,b:g.b,pre:m[1],ans:m[2],tail:m[3]})});return S.sort((p,q)=>p.a-q.a)}
const vbHint=a=>a.split(' ').map(t=>t.replace(/[a-zA-Z0-9]/g,'_')).join('  ');
function vbHtml(w){const L=vbList(w);
  const tabs=`<div class="dlg-steps vb-tabs"><button class="${vbMode==='v'?'on':''}" data-vbm="v">핵심 어휘</button><button class="${vbMode==='w'?'on':''}" data-vbm="w">✍ 문장 전체 쓰기</button></div>`;
  if(!L.length)return tabs+'<p class="hint">이번 주 문장에서 가릴 단어·숙어를 찾지 못했어요.</p>';
  if(vbPos>=L.length){const n=Object.values(vbKnow).filter(Boolean).length;return tabs+`<div class="vbq"><b>🎉 ${L.length}문장 끝!</b><p>한 번에 맞힌 문장 ${n}/${L.length}</p><div class="seq-act"><button class="primary" id="vbAgain">새로 섞어서 다시</button></div></div>`}
  const it=L[vbPos],x=w.sentences[it.i],ws=x.en.split(' '),S=vbSlots(x,it),out=[];let n=0;
  if(vbMode==='w'){const r=vbDone&&vbDone.w;
    return tabs+`<div class="vbq"><div class="vbq-h"><b>${vbPos+1}/${L.length}</b><span class="bar"><i style="width:${vbPos/L.length*100}%"></i></span></div>
    <div class="vbq-ko">${esc(x.ko||'')}</div>
    <textarea id="vbW" class="vb-w" rows="3" placeholder="한글을 보고 영어 문장 전체를 써 보세요" autocapitalize="sentences" spellcheck="false">${esc(vbVal.w||'')}</textarea>
    ${r?`<div class="wr-res${r.perfect?' perfect':r.almost?' almost':''}"><div class="wr-score"><b>${r.perfect?'🎉 완벽해요!':r.score>=80?`👍 ${r.score}점`:`${r.score}점 · 정답과 비교해 보세요`}</b></div>${r.perfect?'':diffHtml(r)}</div>`:''}
    <div class="vbq-tool">${micBtn('vbW')}<button class="ghost" id="vbHear">🔊 듣기</button></div>
    <div class="vbq-act">${r?`<button class="ghost" id="vbRetry">다시 쓰기</button><button class="primary" id="vbNext">다음 문제 ▶</button>`:`<button class="ghost" id="vbShow">정답 보기</button><button class="primary" id="vbChk">✓ 확인</button>`}</div></div>`}
  for(let k=0;k<ws.length;k++){const g=S.find(o=>o.a===k);
    if(!g){out.push(esc(ws[k]));continue}
    const id=n++,v=vbVal[id]||'',st=vbDone&&vbDone[id],ch=vbMode==='a'?5:8;   /* 길이 힌트가 되지 않게 칸 크기는 같게 */
    out.push(`<span class="vbw">${esc(g.pre)}${st?(st.ok?`<span class="vb-a ok">${esc(g.ans)}</span>`:`${v.trim()?`<span class="vb-a no">${esc(v)}</span>`:''}<span class="vb-c">${esc(g.ans)}</span>`):
      `<input class="vb-in" data-vbi="${id}" value="${esc(v)}" style="width:${Math.max(ch,v.length+2)}ch" autocomplete="off" autocapitalize="off" spellcheck="false" >`}${esc(g.tail)}</span>`);k=g.b}
  const fin=!!vbDone,allOk=fin&&Object.values(vbDone).every(z=>z.ok);
  return tabs+`<div class="vbq"><div class="vbq-h"><b>${vbPos+1}/${L.length}</b><span class="bar"><i style="width:${vbPos/L.length*100}%"></i></span></div>
    <div class="vbq-ko">${esc(x.ko||'')}</div>
    <div class="vbq-en${vbMode==='a'?' all':''}">${out.join(' ')}</div>
    ${fin?`<p class="vb-r ${allOk?'ok':''}">${allOk?'🎉 정답!':'✏️ 노란 밑줄이 정답이에요 — 소리 내어 읽어 보세요'}</p>`:''}
    <textarea id="vbSay" hidden></textarea>
    <div class="vbq-tool">${fin?'':micBtn('vbSay')}<button class="ghost" id="vbHear">🔊 듣기</button></div>
    <div class="vbq-act">${fin?`<button class="ghost" id="vbRetry">다시 쓰기</button><button class="primary" id="vbNext">다음 문제 ▶</button>`:`<button class="ghost" id="vbShow">정답 보기</button><button class="primary" id="vbChk">✓ 확인</button>`}</div></div>`}

/* ===== 8. 단어 스피드 게임: 60초 · 문제 유형 4가지(뜻→영어 / 영어→뜻 / 듣고 뜻 / 문장 빈칸) · 콤보·피버·빠른 정답 보너스
   · 틀리면 시간을 멈추고 정답과 발음을 보여 준 뒤, 그 단어는 몇 문제 뒤 다시 나옴 · (크리스마스) 맞힐 때마다 트리 장식 ===== */
const GM_SEC=60,GM_ORN=10,GM_FEVER=5;
let gm={st:'idle'},gmTick=null,gmLock=0,gmScope='w';try{gmScope=localStorage.getItem('gmScope')==='a'?'a':'w'}catch(_){}
function gmPool(scope){const out=[],seen=new Set();(scope==='a'?weeks:weeks.filter(x=>x.id===curId)).forEach(w=>(w.sentences||[]).forEach(s=>{
  const sp=s.en?vocabSpans(s.en,s):[],ws=s.en?s.en.split(' '):[];
  (s.vocab||[]).forEach((v,k)=>{const t=cleanTerm(String(v.t||'')),m=String(v.m||'').trim(),key=t.toLowerCase();if(!t||!m||seen.has(key))return;seen.add(key);
    const g=sp.find(o=>o.k===k);let bl=null;
    if(g){const mm=ws.slice(g.a,g.b+1).join(' ').match(/^(["“‘(]*)(.*?)([.,!?;:"”’)]*)$/);if(mm&&mm[2])bl={pre:ws.slice(0,g.a).join(' ')+(g.a?' ':'')+mm[1],ans:mm[2],post:mm[3]+(g.b<ws.length-1?' ':'')+ws.slice(g.b+1).join(' '),ko:s.ko||''}}
    out.push({t,m,a:v.audio||'',bl})})}));return out}
const gmBest=s=>((prog.gm||{})[s]|0);
function gmShuf(a){for(let k=a.length-1;k>0;k--){const j=Math.floor(Math.random()*(k+1));[a[k],a[j]]=[a[j],a[k]]}return a}
const GM_TY={ko:'이 뜻의 영어는?',en:'이 영어의 뜻은?',ear:'듣고 뜻을 고르세요',bl:'빈칸에 들어갈 표현은?'};
function gmNext(){const P=gm.pool;
  let qi;const due=gm.redo.findIndex(r=>r.at<=gm.n);if(due>=0){qi=gm.redo[due].i;gm.redo.splice(due,1)}
  else{if(!gm.bag||!gm.bag.length)gm.bag=gmShuf(P.map((_,k)=>k));qi=gm.bag.pop();if(gm.q&&P.length>1&&qi===gm.q.i&&gm.bag.length)qi=gm.bag.pop()}
  const v=P[qi];
  /* 처음 3문제는 쉬운 '뜻→영어', 그다음부터 네 유형을 섞음 (빈칸은 문장에서 찾은 표현만) */
  const tys=gm.n<3?['ko']:['ko','en','ear',...(v.bl?['bl','bl']:[])];const ty=tys[Math.floor(Math.random()*tys.length)];
  const lab=ty==='en'||ty==='ear'?(x=>x.m):ty==='bl'?(x=>x.bl?x.bl.ans:x.t):(x=>x.t);
  const ds=gmShuf(P.map((_,k)=>k).filter(k=>k!==qi&&P[k].m!==v.m&&lab(P[k]).toLowerCase()!==lab(v).toLowerCase()&&(ty!=='bl'||P[k].bl))).slice(0,3);
  if(ds.length<3)ds.push(...gmShuf(P.map((_,k)=>k).filter(k=>k!==qi&&!ds.includes(k)&&lab(P[k])!==lab(v))).slice(0,3-ds.length));
  gm.q={i:qi,v,ty,o:gmShuf([qi,...ds]).map(k=>({k,txt:lab(P[k])})),pick:-1,t0:Date.now()};
  if(ty==='ear'||ty==='en')setTimeout(()=>gmSay(v),180)}
function gmSay(v){try{stop();speak(v.t,1,wordUrl(v.a,v.t))}catch(_){}}
function gmSfx(ok){try{bellAC=bellAC||new (window.AudioContext||window.webkitAudioContext)();const ac=bellAC;if(ac.state==='suspended')ac.resume();const t=ac.currentTime+.01;
  (ok?[[988,0],[1480,.07]]:[[196,0],[147,.09]]).forEach(([f,d])=>{const o=ac.createOscillator(),g=ac.createGain();o.type=ok?'sine':'triangle';o.frequency.value=f;
    g.gain.setValueAtTime(0,t+d);g.gain.linearRampToValueAtTime(ok?.16:.12,t+d+.012);g.gain.exponentialRampToValueAtTime(.0008,t+d+(ok?.32:.22));o.connect(g).connect(ac.destination);o.start(t+d);o.stop(t+d+.36)})}catch(_){}}
function gmStart(){const pool=gmPool(gmScope);if(pool.length<4){toast('단어가 4개 이상 있어야 게임을 할 수 있어요');return}
  gm={st:'play',pool,score:0,combo:0,maxCombo:0,hearts:3,ok:0,n:0,orn:0,trees:0,miss:[],redo:[],fast:0,end:Date.now()+GM_SEC*1000,q:null,bag:null,pop:''};gmNext();gmPatch();
  clearInterval(gmTick);gmTick=setInterval(gmTime,200)}
function gmLeft(){return gm.paused!=null?gm.paused:Math.max(0,gm.end-Date.now())}
function gmTime(){if(gm.st!=='play'){clearInterval(gmTick);return}const left=gmLeft(),T=$('gmT'),B=$('gmBar');
  if(T)T.textContent=Math.ceil(left/1000);if(B){B.style.width=Math.min(100,left/(GM_SEC*10))+'%';B.classList.toggle('hot',left<10000)}if(left<=0&&!gmLock&&gm.paused==null)gmOver()}
function gmOver(){clearInterval(gmTick);gm.st='over';prog.gm=prog.gm||{};const b=gmBest(gmScope);gm.rec=gm.score>b&&gm.score>0;if(gm.rec){prog.gm[gmScope]=gm.score;saveProg()}gmPatch();
  if(gm.rec){const s=document.querySelector('#gmBody .gm-end');if(s)celebrateBox(s)}}
function gmPick(k){const q=gm.q;if(gm.st!=='play'||!q||q.pick>=0||gmLock)return;q.pick=k;const ok=q.o[k].k===q.i;gm.n++;
  if(ok){gm.ok++;gm.combo++;gm.maxCombo=Math.max(gm.maxCombo,gm.combo);
    const fast=Date.now()-q.t0<2500,fever=gm.combo>GM_FEVER;let pts=10+Math.min(gm.combo-1,5)*2+(fast?5:0);if(fever)pts*=2;gm.score+=pts;if(fast)gm.fast++;
    const pop=[`+${pts}`];if(fast)pop.push('⚡ 빠름');if(gm.combo%5===0){gm.end+=3000;pop.push('⏱ +3초')}if(gm.combo===GM_FEVER+1)pop.push('🔥 피버 ×2');gm.pop=pop.join(' · ');
    gm.orn++;if(gm.orn>=GM_ORN){gm.trees++;gm.lit=1;try{jingle()}catch(_){}}
    gmSfx(true);gmPatch();gmLock=1;
    setTimeout(()=>{gmLock=0;gm.pop='';if(gm.st!=='play')return;if(gm.lit){gm.lit=0;gm.orn=0}if(Date.now()>=gm.end){gmOver();return}gmNext();gmPatch()},gm.lit?1100:420);return}
  /* 틀림: 시간을 멈추고 정답·발음을 보여 줌. 이 단어는 3문제 뒤에 다시 나옴 */
  gm.combo=0;gm.hearts--;if(!gm.miss.some(x=>x.t===q.v.t))gm.miss.push(q.v);gm.redo.push({i:q.i,at:gm.n+3});
  try{if(navigator.vibrate)navigator.vibrate(60)}catch(_){}
  gm.paused=Math.max(0,gm.end-Date.now());gmSfx(false);gmPatch();setTimeout(()=>{if(gm.st==='play'&&gm.q===q)gmSay(q.v)},350)}
function gmCont(){if(gm.st!=='play'||gm.paused==null)return;gm.end=Date.now()+gm.paused;gm.paused=null;if(gm.hearts<=0||gm.end<=Date.now()){gmOver();return}gmNext();gmPatch()}
function gmTree(){const n=gm.orn||0,lit=gm.lit;
  const P=[[60,44],[48,60],[73,63],[40,80],[60,77],[82,84],[33,101],[52,98],[71,103],[88,101]],C=['#c8323c','#e3b860','#3f7fbf','#c8323c','#e3b860','#d9d9d9','#3f7fbf','#c8323c','#e3b860','#3f7fbf'];
  return `<svg class="gm-tree${lit?' lit':''}" viewBox="0 0 120 130" aria-hidden="true">
  <path d="M60 14 L94 58 H80 L104 92 H86 L114 122 H6 L34 92 H16 L40 58 H26 Z" fill="#1f5a43"/><path d="M60 14 L94 58 H80 L104 92 H86 L114 122 H60 Z" fill="#000" opacity=".12"/>
  <rect x="53" y="120" width="14" height="9" rx="2" fill="#7a5230"/>
  ${P.map(([x,y],k)=>k<n?`<circle class="orn" cx="${x}" cy="${y}" r="6.6" fill="${C[k]}"/><circle cx="${x-2}" cy="${y-2.2}" r="1.9" fill="#fff" opacity=".7"/>`:`<circle cx="${x}" cy="${y}" r="3.6" fill="none" stroke="#fff" stroke-opacity=".3" stroke-dasharray="2 2"/>`).join('')}
  <path class="star" d="M60 2 l3.5 7.2 7.9 1.1 -5.7 5.6 1.4 7.8 -7.1 -3.7 -7.1 3.7 1.4 -7.8 -5.7 -5.6 7.9 -1.1z"/></svg>`}
function gmQ(q){const v=q.v;
  if(q.ty==='en')return `<b class="en">${esc(v.t)}</b><button type="button" class="gm-say" data-gmsay="1" aria-label="발음 듣기">🔊</button>`;
  if(q.ty==='ear')return `<button type="button" class="gm-ear" data-gmsay="1" aria-label="다시 듣기">🔊<small>다시 듣기</small></button>`;
  if(q.ty==='bl'){const b=v.bl;return `<p class="gm-bl">${esc(b.pre)}<i class="${q.pick>=0?'on':''}">${q.pick>=0?esc(b.ans):''}</i>${esc(b.post)}</p>${b.ko?`<small class="gm-blko">${esc(b.ko)}</small>`:''}`}
  return `<b>${esc(v.m)}</b>`}
function gmHtml(w){const xm=XM(),cw=gmPool('w').length,ca=gmPool('a').length;
  const scope=`<div class="dlg-steps gm-scope"><button class="${gmScope==='w'?'on':''}" data-gms="w">이번 주 <small>${cw}개</small></button><button class="${gmScope==='a'?'on':''}" data-gms="a">전체 주차 <small>${ca}개</small></button></div>`;
  if(gm.st==='play'){const q=gm.q,left=gmLeft(),fever=gm.combo>=GM_FEVER,wrong=gm.paused!=null;
    return `<div class="gm gm-play${xm?' xm':''}${fever?' fever':''}"><div class="gm-hud"><span class="gm-hearts">${[0,1,2].map(k=>`<i class="${k<gm.hearts?'on':''}">♥</i>`).join('')}</span><b class="gm-score">${gm.score}</b><span class="gm-time${wrong?' pz':''}"><span id="gmT">${Math.ceil(left/1000)}</span>초${wrong?' ⏸':''}</span></div>
    <div class="gm-track"><i id="gmBar" class="${left<10000?'hot':''}" style="width:${Math.min(100,left/(GM_SEC*10))}%"></i></div>
    ${xm?`<div class="gm-stage">${gmTree()}<div class="gm-tc">${gm.trees?`🎄 × ${gm.trees}`:''}<small>${gm.orn}/${GM_ORN} 장식</small></div>${gm.pop?`<div class="gm-pop">${esc(gm.pop)}</div>`:''}</div>`:`<div class="gm-lv"><i style="width:${gm.orn/GM_ORN*100}%"></i></div>${gm.pop?`<div class="gm-pop flat">${esc(gm.pop)}</div>`:''}`}
    <div class="gm-q ty-${q.ty}"><span>${GM_TY[q.ty]}</span>${gmQ(q)}${gm.combo>=2?`<em class="gm-combo">${fever?'🔥 ':''}${gm.combo} COMBO</em>`:''}</div>
    ${wrong?`<div class="gm-ans"><span>정답</span><div><button type="button" class="vplay" data-t="${esc(q.v.t)}" data-a="${esc(q.v.a)}" aria-label="듣기">🔊</button><b>${esc(q.v.t)}</b></div><p>${esc(q.v.m)}</p>${q.ty==='bl'?`<small>문장 속에서는 <b>${esc(q.v.bl.ans)}</b></small>`:''}<em>이 단어는 조금 뒤에 다시 나와요</em></div>`:''}
    <div class="gm-opts${q.ty==='en'||q.ty==='ear'?' ko':''}">${q.o.map((o,k)=>{const cls=q.pick<0?'':o.k===q.i?' ok':k===q.pick?' no':' dim';return `<button type="button" class="gm-o${cls}" data-gmo="${k}">${esc(o.txt)}</button>`}).join('')}</div>
    <div class="gm-foot">${wrong?`<button type="button" class="primary" id="gmCont">${gm.hearts<=0?'결과 보기':'계속 ▶'}</button>`:`<button type="button" class="ghost" id="gmQuit">그만하기</button>`}</div></div>`}
  if(gm.st==='over'){const acc=gm.n?Math.round(gm.ok/gm.n*100):0;
    return `<div class="gm gm-end${xm?' xm':''}"><div class="gm-big"><small>${gm.hearts<=0?'하트를 모두 썼어요':'시간 끝!'}</small><b>${gm.score}</b><span>${gm.rec?'🏆 새 최고 기록!':`최고 기록 ${gmBest(gmScope)}`}</span></div>
    <div class="gm-stats"><div><b>${gm.ok}</b><small>맞힘</small></div><div><b>${acc}%</b><small>정확도</small></div><div><b>${gm.maxCombo}</b><small>최대 콤보</small></div>${xm?`<div><b>${gm.trees}</b><small>완성한 트리</small></div>`:`<div><b>${gm.fast}</b><small>빠른 정답</small></div>`}</div>
    ${gm.miss.length?`<div class="gm-miss"><p>틀린 단어 ${gm.miss.length}개</p>${gm.miss.map(v=>`<div><button class="vplay" data-t="${esc(v.t)}" data-a="${esc(v.a)}" aria-label="듣기">🔊</button><b>${esc(v.t)}</b><span>${esc(v.m)}</span></div>`).join('')}</div>`:gm.n?`<p class="gm-perfect">하나도 안 틀렸어요 ✨</p>`:''}
    ${scope}<div class="seq-act"><button class="primary" id="gmGo">다시 하기</button></div></div>`}
  return `<div class="gm gm-idle${xm?' xm':''}">${xm?`<div class="gm-stage">${gmTree()}</div>`:''}
    <div class="gm-rules"><div><i>🎯</i><span><b>4가지 문제</b>뜻·영어·듣기·빈칸</span></div>
    <div><i>🔥</i><span><b>콤보·피버</b>${GM_FEVER}연속부터 점수 2배</span></div>
    <div><i>⚡</i><span><b>빠른 정답</b>2.5초 안에 +5점</span></div>
    <div><i>♥</i><span><b>하트 3개</b>틀리면 정답 알려 줌</span></div></div>
    ${scope}<div class="gm-bestline">최고 기록 <b>${gmBest(gmScope)}</b></div>
    <div class="seq-act"><button class="primary" id="gmGo">시작</button></div></div>`}
function gmPatch(){const b=$('gmBody'),w=weeks.find(x=>x.id===curId);if(!b||!w)return;b.innerHTML=gmHtml(w)}
document.addEventListener('click',e=>{const t=e.target.closest&&e.target.closest('#gmBody button');if(!t||t.classList.contains('vplay'))return;e.preventDefault();
  if(t.dataset.gms){gmScope=t.dataset.gms;try{localStorage.setItem('gmScope',gmScope)}catch(_){}gmPatch();return}
  if(t.id==='gmGo'){gmStart();return}
  if(t.id==='gmCont'){gmCont();return}
  if(t.dataset.gmsay&&gm.q){gmSay(gm.q.v);return}
  if(t.id==='gmQuit'){clearInterval(gmTick);gm={st:'idle'};gmPatch();return}
  if(t.dataset.gmo!=null)gmPick(+t.dataset.gmo)});
/* ===== 8. 그림 속 인물과 대화: 6번 명화 인물이 대화 상대 · 내 수준(입문~상급)에 맞춰 이번 주 주제로 자유 대화 · 내가 말할 때마다 첨삭 ===== */
const CHAT_LV=[['입문','A1: very short simple sentences (5-8 words), basic everyday words, one simple question'],['초급','A2: short sentences (8-12 words), common words, simple past/present, one clear question'],['중급','B1: natural sentences (12-18 words), some idioms, ask for reasons or experiences'],['상급','B2+: rich natural English, idioms and phrasal verbs, ask for opinions and comparisons']];
const CHAT_TURNS=6;let chatBusy=0,chatErr='',chatKo={};
const chatLv=()=>{const v=+ls.get('chatLvl',1);return v>=0&&v<4?v:1};
function chatOf(w){prog.chat=prog.chat||{};const c=prog.chat[w.id];return c&&c.k?c:null}
function chatNew(w,k){const ks=Object.keys(CAST);k=k||(w.dlg&&w.dlg.a)||ls.get('chatWho','')||'roulin';if(!CAST[k])k=ks[0];ls.set('chatWho',k);prog.chat=prog.chat||{};prog.chat[w.id]={k,lv:chatLv(),m:[],done:0};chatKo={};saveProg();return prog.chat[w.id]}
const chatKeys=w=>{const s=new Set(),o=[];w.sentences.forEach(x=>(x.vocab||[]).forEach(v=>{const t=cleanTerm(v.t);if(t&&!s.has(t.toLowerCase())){s.add(t.toLowerCase());o.push(t)}}));return o.slice(0,14)};
function chatHtml(w){const c=chatOf(w),lv=chatLv(),me=(c?c.m.filter(x=>x.r==='me').length:0);
  const pick=`<select id="chatWho" aria-label="대화 상대">${Object.keys(CAST).map(k=>`<option value="${k}"${c&&c.k===k?' selected':''}>${esc(CAST[k].name)} · ${esc(CAST[k].art.replace(/^.*「|」.*$/g,''))}</option>`).join('')}</select>`;
  const lvb=`<div class="chat-lv">${CHAT_LV.map((l,i)=>`<button type="button" data-clv="${i}" aria-pressed="${i===lv}">${l[0]}</button>`).join('')}</div>`;
  if(!c)return `<div class="chat-start"><p class="chat-g">명화 속 인물이 이번 주 지문 이야기로 말을 걸어요. 영어로 대답하면 한 번씩 고쳐 주고, ${CHAT_TURNS}번 주고받으면 정리해 줘요.</p>
    <label class="chat-row">대화 상대 ${pick.replace('id="chatWho"','id="chatWho0"')}</label><div class="chat-row">내 수준 ${lvb}</div>
    <button type="button" class="primary" id="chatGo"${sample?'':' disabled'}>대화 시작</button>${sample?'':'<p class="load">AI 기능이 켜져 있어야 대화할 수 있어요.</p>'}</div>`;
  const P=CAST[c.k]||{name:c.k,art:''};
  const msgs=c.m.map((x,i)=>x.r==='ai'?`<div class="chat-l ai"><img class="dlg-av" src="img/paint/${c.k}-face.jpg" alt=""><div class="chat-b"><span class="chat-en">${esc(x.en)}</span>${chatKo[i]&&x.ko?`<span class="chat-ko">${esc(x.ko)}</span>`:''}<span class="chat-a"><button type="button" class="linkish" data-csay="${i}">듣기</button>${x.ko?`<button type="button" class="linkish" data-cko="${i}">${chatKo[i]?'해석 닫기':'해석'}</button>`:''}</span></div></div>`
    :`<div class="chat-l me"><div class="chat-b"><span class="chat-en">${esc(x.en)}</span>${x.fb?chatFb(x):''}</div></div>`).join('');
  const sum=c.sum?`<div class="chat-sum"><b>대화 정리</b>${c.sum.good?`<p>👍 ${esc(c.sum.good)}</p>`:''}${c.sum.fix?`<p>✏️ ${esc(c.sum.fix)}</p>`:''}${(c.sum.try||[]).length?`<p>💡 다음에 써 볼 표현: ${c.sum.try.map(t=>`<b>${esc(t)}</b>`).join(' · ')}</p>`:''}</div>`:'';
  const wait=chatBusy?`<div class="chat-l ai"><img class="dlg-av" src="img/paint/${c.k}-face.jpg" alt=""><div class="chat-b chat-typing"><i></i><i></i><i></i> <span class="det-t" data-t0="${chatBusy}">0초</span></div></div>`:'';
  return `<div class="chat-hd"><img class="dlg-av" src="img/paint/${c.k}-face.jpg" alt=""><span><b>${esc(P.name)}</b><small>${esc(P.art)} · ${CHAT_LV[c.lv][0]} · ${me}/${CHAT_TURNS}</small></span><button type="button" class="ghost" id="chatReset">새 대화</button></div>
    <div class="chat-list">${msgs}${wait}</div>${chatErr?`<p class="load">${esc(chatErr)}</p>`:''}${sum}
    ${c.done?'':`<textarea id="chatIn" rows="2" placeholder="영어로 대답해 보세요 (🎤로 말해도 돼요)" autocapitalize="sentences" spellcheck="false"${chatBusy?' disabled':''}></textarea>
    <div class="seq-act">${micBtn('chatIn')}<button type="button" class="primary" id="chatSend"${chatBusy?' disabled':''}>보내기</button></div>`}`}
function chatFb(x){const f=x.fb;let h='';
  if(f.fix&&dlgNorm(f.fix)!==dlgNorm(x.en)){h+=diffHtml(gradeText(f.fix,x.en))}else h+='<em class="chat-ok">✅ 문법이 자연스러워요</em>';
  if(f.better&&dlgNorm(f.better)!==dlgNorm(f.fix||x.en))h+=`<em>더 자연스럽게: ${esc(f.better)}</em>`;
  if(f.tip)h+=`<em>${esc(f.tip)}</em>`;if((f.used||[]).length)h+=`<em class="chat-star">⭐ 이번 주 표현을 썼어요: ${f.used.map(esc).join(', ')}</em>`;
  return `<div class="chat-fb">${h}</div>`}
function chatPatch(){const b=$('chatBody'),w=weeks.find(x=>x.id===curId);if(!b||!w)return;b.innerHTML=chatHtml(w);const L=b.querySelector('.chat-list');if(L)L.scrollTop=L.scrollHeight}
function chatCtx(w,c){const P=CAST[c.k];const body=w.sentences.filter(x=>!x.isTitle).map(x=>x.en).join(' ').slice(0,1400);const ttl=(w.sentences.find(x=>x.isTitle)||{}).en||w.title||'';
  return `너는 명화 ${P.art}의 인물 "${P.name}"이다. 성격: ${P.p}. 한국인 영어 학습자와 영어로 수다를 떠는 대화 상대다.
학습자가 이번 주 외우는 지문: [${ttl}] ${body}
이번 주 핵심 표현: ${chatKeys(w).join(', ')}
학습자 수준: ${CHAT_LV[c.lv][1]}
규칙: 대화는 지문의 주제와 이어지되 학습자 자신의 경험·생각을 묻는다. 한 번에 1~2문장, 끝은 질문 하나. 가끔 핵심 표현을 자연스럽게 섞는다. 그림 속 인물답게 말투에 개성을 살린다. 이모지·마크다운 금지.`}
async function chatAsk(w,first){const c=chatOf(w);if(!c||!sample)return;chatErr='';chatBusy=Date.now();chatPatch();const my=chatBusy;
  const hist=c.m.map(x=>(x.r==='ai'?c.k:'Learner')+': '+x.en).join('\n'),last=c.m[c.m.length-1],meN=c.m.filter(x=>x.r==='me').length,end=!first&&meN>=CHAT_TURNS;
  const prompt=chatCtx(w,c)+(first?`\n\n대화를 시작한다. 반갑게 인사하고 지문 주제와 이어지는 쉬운 첫 질문을 한다.\nJSON만: {"reply":"영어","ko":"자연스러운 한국어 해석"}`
   :`\n\n지금까지 대화:\n${hist}\n\n학습자의 마지막 말(음성 인식이라 철자가 이상할 수 있음): ${last.en}
1) 학습자의 마지막 말을 첨삭한다: "fix"=뜻을 살려 가장 적게 고친 올바른 문장(맞으면 그대로), "better"=원어민이 더 자연스럽게 말하는 문장(같으면 빈 문자열), "tip"=무엇을 왜 고쳤는지 한국어 한 문장(맞으면 짧은 칭찬), "used"=학습자가 쓴 이번 주 핵심 표현 목록.
2) ${end?'대화를 따뜻하게 마무리하는 한마디(질문 없이)를 "reply"에 쓰고, "sum"에 정리: {"good":"잘한 점 한국어 한 문장","fix":"가장 고칠 점 한국어 한 문장","try":["다음에 써 볼 영어 표현 2개"]}':'학습자 말에 공감하며 반응하고 이어지는 질문 하나를 "reply"에 쓴다.'}
JSON만: {"fix":"...","better":"...","tip":"...","used":[],"reply":"...","ko":"reply의 한국어 해석"${end?',"sum":{"good":"...","fix":"...","try":["...","..."]}':''}}`);
  try{const j=await sample.json(prompt,{modelTier:'default',limit:60000});if(chatBusy!==my||chatOf(w)!==c)return;
    const reply=String(j&&j.reply||'').trim();if(!reply)throw{code:'invalid_json'};
    if(!first&&last&&last.r==='me')last.fb={fix:String(j.fix||'').trim(),better:String(j.better||'').trim(),tip:String(j.tip||'').trim(),used:Array.isArray(j.used)?j.used.slice(0,4).map(String):[]};
    c.m.push({r:'ai',en:reply,ko:String(j.ko||'').trim()});if(end){c.done=1;c.sum=j.sum&&typeof j.sum==='object'?{good:String(j.sum.good||''),fix:String(j.sum.fix||''),try:(j.sum.try||[]).slice(0,3).map(String)}:null}
    saveProg();chatBusy=0;chatPatch();chatSpeak(w,c.m.length-1);if(end){const s=document.querySelector('#chatBody .chat-sum');if(s)celebrateBox(s)}}
  catch(err){if(chatBusy!==my)return;chatBusy=0;chatErr=err&&err.code==='rate_limited'?'요청이 많아요. 잠시 뒤 [보내기]를 다시 눌러 주세요.':'답이 늦어 멈췄어요. [보내기]를 다시 눌러 주세요.';
    if(!first&&last&&last.r==='me'){c.m.pop();chatDraft=last.en}chatPatch()}}
let chatDraft='';
function chatSpeak(w,i){const c=chatOf(w);if(!c||!c.m[i])return;try{stop()}catch(_){}dlgSay0(w,{en:c.m[i].en,who:'a'},c.k,1,'')}
document.addEventListener('click',e=>{const t=e.target.closest&&e.target.closest('#chatBody button');if(!t)return;const w=weeks.find(x=>x.id===curId);if(!w)return;e.preventDefault();
  if(t.dataset.clv!=null){ls.set('chatLvl',+t.dataset.clv);const c=chatOf(w);if(c&&!c.m.some(x=>x.r==='me'))c.lv=+t.dataset.clv;chatPatch();return}
  if(t.id==='chatGo'){const s=$('chatWho0');chatNew(w,s&&s.value);chatAsk(w,true);return}
  if(t.id==='chatReset'){if(chatOf(w)&&chatOf(w).m.length>1&&!confirm('지금 대화를 지우고 새로 시작할까요?'))return;delete prog.chat[w.id];chatBusy=0;chatErr='';saveProg();chatPatch();return}
  if(t.dataset.csay!=null){chatSpeak(w,+t.dataset.csay);return}
  if(t.dataset.cko!=null){const i=+t.dataset.cko;chatKo[i]=!chatKo[i];chatPatch();return}
  if(t.id==='chatSend'){const ta=$('chatIn'),u=(ta?ta.value:'').trim();if(!u){toast('먼저 영어로 써 보거나 🎤로 말해 보세요');return}
    micStop();const c=chatOf(w);if(!c||chatBusy)return;c.m.push({r:'me',en:u});chatDraft='';saveProg();chatAsk(w,false)}});
document.addEventListener('change',e=>{if(e.target.id!=='chatWho')return;const w=weeks.find(x=>x.id===curId);if(!w)return;const c=chatOf(w);
  if(c&&c.m.some(x=>x.r==='me')&&!confirm('대화 상대를 바꾸면 새 대화로 시작해요. 바꿀까요?')){e.target.value=c.k;return}chatNew(w,e.target.value);chatAsk(w,true)});
function vbPatch(focus){const b=$('vbBody'),w=weeks.find(x=>x.id===curId);if(!b||!w)return;b.innerHTML=vbHtml(w);
  if(focus){const f=[...b.querySelectorAll('.vb-in')].find(e=>!e.value);if(f)try{f.focus({preventScroll:true})}catch(_){}}}
function vbCheck(show){const w=weeks.find(x=>x.id===curId);if(!w)return;const L=vbList(w),it=L[vbPos];if(!it)return;const S=vbSlots(w.sentences[it.i],it);
  if(vbMode==='w'){const ta=$('vbW'),x=w.sentences[it.i];if(ta)vbVal.w=ta.value;if(show)vbVal.w=vbVal.w||'';const u=show?'':String(vbVal.w||'').trim();
    if(!u&&!show){toast('먼저 영어 문장을 써 보세요');return}
    const r=gradeText(dlgNorm(x.en),dlgNorm(u||'-'));if(!r)return;vbDone={w:r};if(vbKnow[it.i]===undefined)vbKnow[it.i]=!show&&r.perfect;if(!show&&r.perfect&&!doneOf(w.id)[it.i]){prog.done[w.id]={...doneOf(w.id),[it.i]:true};doneSeen.add(it.i);saveProg();try{patchCardState(w,it.i)}catch(_){}}
    vbPatch();if(r.perfect)playOne(x,it.i,+$('rate').value||1,(stop(),token),true);return}
  document.querySelectorAll('#vbBody .vb-in').forEach(e=>vbVal[+e.dataset.vbi]=e.value);
  vbDone={};S.forEach((g,id)=>{vbDone[id]={ok:!show&&vbNorm(vbVal[id])===vbNorm(g.ans)}});
  if(vbKnow[it.i]===undefined)vbKnow[it.i]=!show&&Object.values(vbDone).every(z=>z.ok);
  vbPatch();if(Object.values(vbDone).every(z=>z.ok))playOne(w.sentences[it.i],it.i,+$('rate').value||1,(stop(),token),true)}
/* 말하기: 문장을 소리 내어 말하면, 빈칸 위치의 말을 알아들은 문장에서 찾아 채움 */
function vbVoice(){const w=weeks.find(x=>x.id===curId),ta=$('vbSay');if(!w||!ta)return;const said=vbNorm(ta.value).split(' ');ta.value='';
  const L=vbList(w),it=L[vbPos];if(!it)return;const x=w.sentences[it.i],S=vbSlots(x,it);
  if(vbMode==='a'){said.forEach((t,id)=>{if(id<S.length)vbVal[id]=t})}
  else S.forEach((g,id)=>{const aw=vbNorm(g.ans).split(' ');for(let a=0;a+aw.length<=said.length;a++){if(aw.every((q,z)=>vSame(said[a+z],q))){vbVal[id]=said.slice(a,a+aw.length).join(' ');break}}});
  vbPatch(true)}
document.addEventListener('keydown',e=>{const t=e.target;if(!t.classList||!t.classList.contains('vb-in')||e.key!=='Enter')return;e.preventDefault();
  const all=[...document.querySelectorAll('#vbBody .vb-in')],k=all.indexOf(t);if(k<all.length-1)all[k+1].focus();else vbCheck()});
document.addEventListener('input',e=>{const t=e.target;if(t.classList&&t.classList.contains('vb-in')){vbVal[+t.dataset.vbi]=t.value;t.style.width=Math.max(vbMode==='a'?5:8,t.value.length+2)+'ch'}   /* 쓰는 만큼 칸이 늘어나 앞글자가 가려지지 않게 */if(t.id==='vbW')vbVal.w=t.value});
document.addEventListener('click',e=>{const t=e.target.closest&&e.target.closest('#vbNext,#vbHear,#vbAgain,#vbChk,#vbShow,#vbRetry,#vbLenB,[data-vbm]');if(!t)return;e.preventDefault();
  const w=weeks.find(x=>x.id===curId);if(!w)return;const L=vbList(w),it=L[vbPos];
  if(t.dataset.vbm){vbMode=t.dataset.vbm;try{localStorage.setItem('vbMode',vbMode)}catch(_){}vbSeed++;vbPos=0;vbKnow={};vbVal={};vbDone=null;vbPatch();return}
  if(t.id==='vbAgain'){vbSeed++;vbPos=0;vbKnow={};vbVal={};vbDone=null;vbPatch();return}
  if(!it)return;
  if(t.id==='vbHear'){stop();const my=token;playOne(w.sentences[it.i],it.i,+$('rate').value||1,my,true);return}
  if(t.id==='vbLenB'){document.querySelectorAll('#vbBody .vb-in').forEach(e=>vbVal[+e.dataset.vbi]=e.value);vbLen=!vbLen;vbPatch();return}
  if(t.id==='vbChk'){vbCheck();return}
  if(t.id==='vbShow'){vbCheck(true);return}
  if(t.id==='vbRetry'){vbVal={};vbDone=null;vbPatch(true);return}
  if(t.id==='vbNext'){vbPos++;vbVal={};vbDone=null;vbPatch();const b=$('vbBox');if(b){const r=b.getBoundingClientRect();if(r.top<0)b.scrollIntoView({block:'start'})}}});

/* 외운 문장은 번호 색이 달라짐 · 그 번호를 누르면 '다시 외울까요?' → 외움 해제 */
document.addEventListener('click',e=>{const pop=document.querySelector('.redo-pop');
  const rb=e.target.closest&&e.target.closest('.card.done .num');
  if(pop&&!e.target.closest('.redo-pop')&&!rb){pop.remove();return}
  if(rb){e.preventDefault();e.stopPropagation();const c=rb.closest('.card');if(pop){const same=pop.parentNode===c;pop.remove();if(same)return}
    const p=document.createElement('div');p.className='redo-pop';p.dataset.ri=rb.dataset.ri;
    p.innerHTML='<b>다시 외울까요?</b><button type="button" class="go rp-yes">예</button><button type="button" class="rp-no">아니요</button>';
    c.appendChild(p);return}
  const y=e.target.closest&&e.target.closest('.rp-yes,.rp-no');if(!y)return;e.preventDefault();const p=y.closest('.redo-pop'),i=+p.dataset.ri;p.remove();if(y.classList.contains('rp-no'))return;
  const w=weeks.find(x=>x.id===curId);if(!w)return;const d={...doneOf(w.id)};delete d[i];hiddenEn.delete(i);doneSeen.delete(i);prog.done[w.id]=d;saveProg();
  if(!patchCardState(w,i))stay(i,render);toast('↺ 다시 외울 문장으로 돌렸어요. 써보기에서 완벽하게 쓰면 다시 외움이 돼요')},true);
function dqaPatch(){const b=$('dqaBody'),w=weeks.find(x=>x.id===curId);if(b&&w&&!wbView)b.innerHTML=dqaHtml(w)}
document.addEventListener('click',e=>{const t=e.target.closest&&e.target.closest('#dqaPrev,#dqaNext,#dqaSkip');if(!t)return;e.preventDefault();
  const w=weeks.find(x=>x.id===curId);if(!w)return;const L=dqaItems(w),p=Math.max(0,Math.min(dqaPos,L.length-1));try{micStop()}catch(_){}
  if(t.id==='dqaPrev')dqaPos=Math.max(0,p-1);else if(t.id==='dqaNext')dqaPos=p>=L.length-1?0:p+1;
  else{const D=prog.dq||{};const n=L.findIndex((x,ix)=>ix>p&&!(D[w.id+'|'+x.i+'-'+x.j]||{}).fixed);dqaPos=n>=0?n:Math.max(0,L.findIndex(x=>!(D[w.id+'|'+x.i+'-'+x.j]||{}).fixed))}
  const box=$('dqaBox'),y0=box?box.getBoundingClientRect().top:0;dqaPatch();if(box){const d=box.getBoundingClientRect().top-y0;if(Math.abs(d)>1)window.scrollBy(0,d)}});
function dqRefresh(k){const L=dqLoc(k);if(!L)return;if(L.w.id===curId&&!wbView)dqaPatch();if(wbView)wbPatch();else{if(L.w.id===curId)renderCard(L.i)}}
document.addEventListener('click',async e=>{
  const t=e.target.closest&&e.target.closest('.dq-make,.dq-go,.dq-re,.dq-lv');if(!t)return;e.preventDefault();e.stopPropagation();
  const k=t.dataset.dk,L0=dqLoc(k);if(!L0)return;prog.dq=prog.dq||{};
  if(t.classList.contains('dq-lv')){dqLv[L0.key]=+t.dataset.lv||1;try{micStop()}catch(_){}dqRefresh(k);return}
  const lv=+t.dataset.lv||1,Q=quizzesOf(L0.v.detail)[lv-1]||{q:L0.v.detail.quiz,a:L0.v.detail.quizAns},L={...L0,key:lvKey(L0.key,lv)};dqLv[L0.key]=lv;
  if(t.classList.contains('dq-re')){delete prog.dq[L.key];delete dqBusy[L.key];saveProg();dqRefresh(k);return}   /* 기다리던 첨삭도 취소(늦게 온 답은 버림) */
  if(!sample){dqErr[L.key]='AI 기능이 켜져 있어야 해요.';dqRefresh(k);return}
  if(t.classList.contains('dq-make')){makeDq(k,true);return}
  const inp=t.closest('.d-quiz').querySelector('.qz-in'),u=(inp?inp.value:'').trim();if(!u){toast('먼저 써 보거나 🎤로 말해 보세요');return}
  /* 바로 채점: 모범 답과 같으면(쉼표·대소문자 차이 정도) AI를 기다리지 않고 곧바로 정답 */
  if(Q.a){const r0=gradeText(Q.a,u,true);if(r0.perfect||r0.almost){prog.dq[L.key]={u,q:Q.q,ok:true,fixed:Q.a,better:'',tip:''};delete dqBusy[L.key];saveProg();dqRefresh(k);
    const el=document.querySelector(`.dq-go[data-dk="${CSS.escape(k)}"][data-lv="${lv}"]`);const box=el&&el.closest('.d-quiz').querySelector('.seq-r');if(box)celebrateBox(box);return}}
  micStop();const myT=Date.now();dqBusy[L.key]=myT;prog.dq[L.key]=Q.a?{u,q:Q.q,ok:false,fixed:Q.a,pre:1}:{u,q:Q.q};dqRefresh(k);let ok=false;   /* AI를 기다리는 동안 모범 답과 비교한 결과를 먼저 보여 줌 */
  try{const j=await sample.json(`너는 한국인 초보 영어 학습자를 다정하게 가르치는 영어 강사다.
[외운 표현] ${L.v.t} — ${L.v.m||''}
[확인 퀴즈] ${Q.q}
[모범 답] ${Q.a||''}
[학습자 답] ${u}
(음성 인식으로 받아 적어 철자가 이상하거나 한국어가 섞였을 수 있다. 뜻을 짐작해 고친다. 모범 답과 달라도 뜻이 맞고 표현을 맞게 썼으면 ok.)
"ok"(true/false), "fixed"(학습자 답을 가장 적게 고친 올바른 문장), "better"(더 자연스러운 문장, 같으면 빈 문자열), "tip"(한국어 한 문장).
JSON만: {"ok":true,"fixed":"...","better":"...","tip":"..."}`,{modelTier:'default',limit:75000});
    const fixed=String(j?.fixed||'').trim();if(!fixed)throw{code:'invalid_json'};
    prog.dq[L.key]={u,q:Q.q,ok:!!j.ok,fixed,better:String(j.better||'').trim(),tip:String(j.tip||'').trim()};ok=!!j.ok}
  catch(err){prog.dq[L.key]={u,err:err&&err.code==='network'?'답이 늦어 멈췄어요. [첨삭 받기]를 다시 눌러 주세요.':'첨삭을 받지 못했어요. 다시 눌러 주세요.'}}
  if(dqBusy[L.key]!==myT)return;   /* 그사이 다시 눌렀으면 이 늦은 답은 버림 */
  delete dqBusy[L.key];try{saveProg()}catch(_){}dqRefresh(k);
  if(ok){const el=document.querySelector(`.dq-go[data-dk="${CSS.escape(k)}"][data-lv="${lv}"]`);const box=el&&el.closest('.d-quiz').querySelector('.seq-r');if(box)celebrateBox(box)}
},true);
/* 첨삭을 기다리는 중에 답을 고쳐 쓰거나 지우면: 기다리던 첨삭은 버리고 버튼을 바로 '첨삭 받기'로 되돌림
   (예전엔 '첨삭 중… N초'가 계속 남고, 늦게 온 옛 답의 첨삭이 새로 쓴 답을 덮었음) */
document.addEventListener('input',e=>{const el=e.target;if(!el||!el.classList)return;let box=null,stale=false;
  if(el.classList.contains('qz-in')&&el.dataset.dk){const L0=dqLoc(el.dataset.dk);if(!L0)return;const key=lvKey(L0.key,+el.dataset.lv||1);if(!dqBusy[key])return;
    delete dqBusy[key];if(prog.dq&&prog.dq[key]&&prog.dq[key].pre){delete prog.dq[key];stale=true}box=el.closest('.d-quiz')}
  else if(el.classList.contains('qz-in')&&el.dataset.qk!=null){const kk=el.dataset.qk+'#'+el.dataset.i;if(!qzBusy[kk])return;delete qzBusy[kk];
    const x=((prog.qa&&prog.qa[el.dataset.qk])||[])[+el.dataset.i];if(x&&x.qz&&!x.qz.ans&&!x.qz.fixed&&!x.qz.err)delete x.qz;box=el.closest('.qz')}
  else if(el.id==='sumIn'){if(!sumBusy)return;sumBusy=0;box=el.closest('#sumBody')||el.parentElement}
  if(!box)return;const g=box.querySelector('.dq-go,.qz-go,#sumGo');if(g){g.removeAttribute('data-busy0');g.disabled=false;g.textContent='첨삭 받기'}
  if(stale)box.querySelectorAll('.seq-r,.dq-ans').forEach(x=>x.remove())});
/* 단어·숙어 정보: 품사(pos)·어원(etym)·다른 뜻(senses) */
function wordInfo(d){if(!d||typeof d!=='object')return {};const o={};
  if(typeof d.pos==='string')o.pos=d.pos.trim();if(typeof d.etym==='string')o.etym=d.etym.trim();
  if(Array.isArray(d.forms))o.forms=d.forms.slice(0,5).map(x=>({p:String(x&&(x.p||x.pos)||'').trim(),w:String(x&&(x.w||x.word)||'').trim(),m:String(x&&(x.m||x.meaning)||'').trim()})).filter(x=>x.w);
  if(Array.isArray(d.senses))o.senses=d.senses.slice(0,3).map(x=>({m:String(x&&(x.m||x.meaning)||'').trim(),en:String(x&&x.en||'').trim(),ko:String(x&&x.ko||'').trim()})).filter(x=>x.m);
  return o}
const wiTried=new Set();
/* 예전에 만든 설명에 품사·어원·다른 뜻이 없으면, 열었을 때 한 번만 뒤에서 채움 */
async function enrichWord(k,wbQ){const L=dqLoc(wbQ||k);if(!L||!sample||readOnly||!L.v.detail||('pos' in L.v.detail&&'forms' in L.v.detail)||wiTried.has(L.key))return;wiTried.add(L.key);
  try{const j=await sample.json(`영어 학습자용 사전처럼, 아래 표현의 품사·단어 가족·어원·다른 뜻을 정리한다.
[표현] ${L.v.t} — ${L.v.m||''}
[지문 문장] ${L.w.sentences[L.i].en}
- pos: 품사·형태를 한국어로 짧게(예: "동사", "명사", "형용사", "구동사(동사+부사)", "숙어(관용구)", "문법 패턴"). 동사면 자동사/타동사도.
- forms: 같은 뿌리의 다른 품사 형태(단어 가족) 2~4개 [{"p":"동사","w":"paralyze","m":"마비시키다"}]. 이 표현 자체의 형태는 빼고, 실제로 널리 쓰이는 형태만. 동사의 과거·과거분사가 불규칙이면 {"p":"과거·과거분사","w":"went / gone","m":""}도 넣는다. 숙어·문법 패턴은 핵심 단어 기준으로, 마땅한 것이 없으면 [].
- etym: 어원을 한국어 1~2문장으로. 단어는 뿌리(라틴어·고대 영어·프랑스어 등)와 원래 뜻, 숙어는 구성 단어의 원래 뜻에서 지금 뜻이 된 흐름. 확실히 아는 것만 쓰고, 확실하지 않으면 빈 문자열.
- senses: 이 표현(또는 핵심 단어)의 다른 뜻 1~3개 [{"m":"다른 뜻(한국어)","en":"짧은 영어 예문","ko":"해석"}]. 지문에서 쓰인 뜻은 빼고, 다른 뜻이 없으면 [].
JSON만: {"pos":"...","forms":[{"p":"...","w":"...","m":"..."}],"etym":"...","senses":[{"m":"...","en":"...","ko":"..."}]}`,{modelTier:'default',limit:60000,bg:true});
    const add=wordInfo(j||{});if(!('pos' in add))return;add.senses=add.senses||[];add.etym=add.etym||'';add.forms=add.forms||[];
    const keep=L.v.detail;L.v.detail={...add,...keep,forms:add.forms};const cur=weeks.find(x=>x.id===L.w.id);if(cur&&cur.sentences[L.i]&&cur.sentences[L.i].vocab[L.j])cur.sentences[L.i].vocab[L.j].detail=L.v.detail;
    try{await db.doc('weeks/'+L.w.id).update({sentences:JSON.parse(JSON.stringify((cur||L.w).sentences))})}catch(_){}
    const ae=document.activeElement;if(!(ae&&ae.classList&&ae.classList.contains('qz-in')))dqRefresh(wbQ||k)}catch(_){}}
function detHtml(d,k,wb,wbQ){
  /* 영어 메뉴: 영영사전 방식의 영어 설명(detEn)이 있으면 그것으로, 없으면 뒤에서 만들며 잠시 한국어 설명 */
  let enNote='';if(d&&uiEnOn()&&!wb&&/^(\d+-\d+|bk.+)$/.test(k)){const w=weeks.find(x=>x.id===curId),de=w&&(w.detEn||{})[k];
    if(de&&de.core){d=Object.assign({},d,{pos:de.pos,forms:de.forms||[],core:de.core,usage:de.usage,senses:de.senses||[],etym:de.etym,examples:de.examples||[],similar:de.similar||[],tip:de.tip})}
    else if(w){if(!enBusy[k]&&!enErr[k])setTimeout(()=>enGen(w,k),0);enNote=enErr[k]?`<p class="load">${esc(enErr[k])}</p>`:`<p class="load">Writing the English explanation… (usually 20–40 seconds). Showing the Korean one for now.</p>`}}
  if(d&&enNote)return enNote+detHtml0(d,k,wb,wbQ);
  return detHtml0(d,k,wb,wbQ)}
function detHtml0(d,k,wb,wbQ){
  if(!d){
    if(detBusy[k])return `<p class="load">자세한 설명을 만드는 중… <span class="det-t" data-t0="${detBusy[k]}"></span> (보통 20~60초)</p>`;
    if(detErr[k])return `<p class="load">${esc(detErr[k])}</p>`;
    return `<p class="load">불러오는 중…</p>`;
  }
  if(!('pos' in d)&&!detBusy[k])setTimeout(()=>enrichWord(k,wbQ),0);
  return `${pronHtml(k,wbQ)}${d.pos||(d.forms||[]).length?`<div class="d-pos">${d.pos?`<span>품사</span>${esc(d.pos)}`:''}${(d.forms||[]).length?`<div class="d-fms"><span>다른 형태</span>${d.forms.map(f=>`<em class="d-fm"><i>${esc(f.p)}</i><b>${esc(f.w)}</b>${f.m?` ${esc(f.m)}`:''}</em>`).join('')}</div>`:''}</div>`:''}${detBusy[k]?`<p class="load">설명을 더 보완하는 중… <span class="det-t" data-t0="${detBusy[k]}"></span></p>`:''}${d.core?`<div class="d-core"><h4>핵심 의미</h4><p>${esc(d.core)}</p></div>`:''}
   ${d.usage?`<div class="d-use"><h4>이 문장에서의 쓰임</h4><p>${esc(d.usage)}</p></div>`:''}
   ${(d.senses||[]).length?`<div class="d-sen"><h4>다른 뜻</h4><ul>${d.senses.map(x=>`<li><b>${esc(x.m)}</b>${x.en?`<div>${esc(x.en)}</div>`:''}${x.ko?`<div class="ko">${esc(x.ko)}</div>`:''}</li>`).join('')}</ul></div>`:''}
   ${d.etym?`<div class="d-ety"><h4>어원</h4><p>${esc(d.etym)}</p></div>`:''}
   ${(d.examples||[]).length?`<div class="d-ex"><h4>예문</h4><ul>${d.examples.map(x=>`<li>${esc(x.en)}<div class="ko">${esc(x.ko)}</div></li>`).join('')}</ul></div>`:''}
   ${(d.similar||[]).length?`<div class="d-sim"><h4>비슷한 표현</h4><div class="sim">${d.similar.map(x=>`<span><b>${esc(x.t)}</b> · ${esc(x.m)}</span>`).join('')}</div></div>`:''}
   ${d.tip?`<div class="d-tip"><h4>외우는 팁 · 주의할 점</h4><p>${esc(d.tip)}</p></div>`:''}
   ${dqHtml(wbQ||k)}
   ${wb?`${wbQ?qaHtml(wbQ):''}<button class="vmore vfold wbmore" data-wbk="${esc(wb)}" aria-expanded="true">▲ 접기</button>`:`${qaHtml(k)}
   <button class="vmore vfold" data-k="${k}" aria-expanded="true">▲ 접기</button>`}`;
}
const DETAIL_EXAMPLE="{\"core\": \"문장 맨 앞의 'To + 동사원형'은 '~하기 위해서, ~하려면'이라는 목적을 나타내며, 뒤에 이어지는 주절이 그 목적을 이루기 위한 방법이나 단계임을 알려 줍니다. 요리법, 사용 설명서, 업무 절차처럼 '어떻게 하는지'를 설명하는 글에서 자주 쓰입니다.\", \"usage\": \"이 문장에서는 'To make rice in a pot'이 문장 앞에서 목적 부사구로 쓰여 '솥밥을 지으려면'이라는 뜻이고, 뒤의 명령문 'first measure out...'이 그 목적을 달성하는 첫 단계입니다. 목적 부사구가 문장 앞에 오면 쉼표(,)로 주절과 구분합니다.\", \"examples\": [{\"en\": \"To log in, click the button at the top right.\", \"ko\": \"로그인하려면 오른쪽 위의 버튼을 클릭하세요.\"}, {\"en\": \"To save time, I usually prepare my lunch the night before.\", \"ko\": \"시간을 아끼려고 저는 보통 점심을 전날 밤에 준비해 둡니다.\"}, {\"en\": \"To join the meeting, you need to use this link.\", \"ko\": \"회의에 참여하려면 이 링크를 사용해야 합니다.\"}], \"similar\": [{\"t\": \"In order to + 동사원형\", \"m\": \"'~하기 위해서'라는 뜻으로 To보다 목적이 더 분명하고 격식 있는 느낌입니다. 보고서나 공식 문서에서 자주 씁니다.\"}, {\"t\": \"So as to + 동사원형\", \"m\": \"In order to와 비슷하지만 주로 글에서 쓰며, 일상 회화에서는 드뭅니다.\"}, {\"t\": \"If you want to + 동사원형, ...\", \"m\": \"'~하고 싶다면'이라는 뜻으로 상대방에게 말하듯 더 구어적이고 부드럽습니다.\"}], \"tip\": \"'To + 동사원형'이 문장 맨 앞에 오면 '~하려면'으로 해석하고, 쉼표 뒤에 그 목적을 이루는 방법이 나온다고 생각하면 쉽게 외워집니다. 이때 to 뒤에는 항상 동사원형이 오며, 'To making'처럼 -ing 형태를 쓰지 않도록 주의하세요.\"}";
/* 카드 하나만 다시 그리기: 전체를 다시 그리면 아이패드에서 화면이 튀므로 해당 카드만 교체 */
const rcLater=new Set();
addEventListener('pointerdown',()=>{window.__tapAt=Date.now()},true);
document.addEventListener('focusout',()=>{if(!rcLater.size)return;setTimeout(()=>{const a=document.activeElement;if(a&&/^(TEXTAREA|INPUT)$/.test(a.tagName))return;const L=[...rcLater];rcLater.clear();L.forEach(i=>renderCard(i))},250)});
function renderCard(i){
  {const w=weeks.find(x=>x.id===curId);if(w&&w.sentences[i]&&w.sentences[i].isTitle){const f=w.sentences.findIndex(x=>!x.isTitle);if(f>=0)i=f}}
  const real=$('main');if(!real||!real.querySelector('#c'+i)){render();return}
  /* 쓰는 중인 카드를 뒤에서 다시 그리면 쓰는 칸이 새로 바뀌며 키보드가 내려감 → 사용자가 누른 게 아니면(발음·해석 손질 같은 뒤 작업) 다 쓰고 칸을 벗어날 때 다시 그림 */
  {const a=document.activeElement,oc0=real.querySelector('#c'+i);if(oc0&&a&&oc0.contains(a)&&/^(TEXTAREA|INPUT)$/.test(a.tagName)&&Date.now()-(window.__tapAt||0)>1500){rcLater.add(i);return}}
  const tmp=document.createElement('div');tmp.style.display='none';
  real.id='main__real';tmp.id='main';document.body.appendChild(tmp);
  try{render()}finally{tmp.id='';real.id='main'}
  const nc=tmp.querySelector('#c'+i),oc=real.querySelector('#c'+i);
  if(nc&&oc)oc.replaceWith(nc);tmp.remove();
}
/* 발음: 자세히를 열면 맨 위에 [한글 발음]과 /발음기호/ 표시. 없으면 그 주차 단어·숙어 전체를 한 번에 만들어 저장(v.pron) */
const pronBusy={};
function pronV(k,wbQ){let wid=curId,ij=k;if(wbQ&&wbQ.includes('~')){[wid,ij]=wbQ.split('~')}
  const w=weeks.find(x=>x.id===wid);if(!w)return null;const [i,j]=String(ij).split('-').map(Number);const v=w.sentences[i]&&w.sentences[i].vocab&&w.sentences[i].vocab[j];return v?{w,v}:null}
function pronHtml(k,wbQ){const L=pronV(k,wbQ);if(!L)return '';const p=L.v.pron;
  if(!p){if(!pronBusy[L.w.id])setTimeout(()=>loadPron(L.w),0);return pronBusy[L.w.id]===-1?'':`<div class="d-pron"><span class="ipa">발음 표시 만드는 중…</span></div>`}
  if(!p.ipa&&!p.ko)return '';
  const kp=esc(p.ko||'').replace(/\*\*(.+?)\*\*/g,'<b>$1</b>');
  return `<div class="d-pron"><button class="vplay" data-t="${esc(L.v.t)}" data-a="${esc(L.v.audio||'')}" aria-label="발음 듣기">🔊</button>${p.ko?`<span class="kp">[${kp}]</span>`:''}${p.ipa?`<span class="ipa">${esc(p.ipa)}</span>`:''}</div>`}
async function loadPron(w){
  if(pronBusy[w.id]||!sample||readOnly){if(!sample||readOnly)pronBusy[w.id]=-1;return}
  const items=[];w.sentences.forEach((s,i)=>(s.vocab||[]).forEach((v,j)=>{if(!v.pron)items.push({i,j,t:v.t})}));if(!items.length)return;
  pronBusy[w.id]=Date.now();
  const prompt=`영어 단어·숙어 목록의 미국식 발음을 한국인 학습자용으로 적는다.
각 항목마다
- ipa: 사전식 IPA 발음기호를 슬래시로 감싸서 (예: /poʊstˈpɑːrtəm dɪˈpreʃən/). 강세 표시(ˈ) 포함.
- ko: 실제로 들리는 소리에 가깝게 한글로 (예: 포우스트**파**ː럼 디**프레**션). 각 단어의 강세 음절을 **굵게** 표시. 연음·약화는 실제 소리대로.
- '~', 'A', 'sb', 'sth' 같은 자리 표시는 빼고 영어 부분만 적는다.
- 한글 설명이나 문법 패턴처럼 발음할 영어가 없으면 ipa와 ko를 빈 문자열로.
목록:
${items.map((x,n)=>`${n+1}. ${x.t}`).join('\n')}

{"items":[{"n":1,"ipa":"...","ko":"..."}, ...]} 형태의 JSON으로만 답한다.`;
  try{let r=await sample.json(prompt,{modelTier:'default',bg:true});const arr=Array.isArray(r)?r:(r&&r.items)||[];
    let got=0;arr.forEach(o=>{const x=items[(+o.n||0)-1];if(!x)return;const pr={ipa:String(o.ipa||'').trim(),ko:String(o.ko||'').trim()};
      [w,weeks.find(y=>y.id===w.id)].forEach(y=>{const v=y&&y.sentences[x.i]&&y.sentences[x.i].vocab[x.j];if(v&&v.t===x.t)v.pron=pr});got++});
    if(!got)throw 0;
    const cur=weeks.find(y=>y.id===w.id)||w;try{await db.doc('weeks/'+w.id).update({sentences:JSON.parse(JSON.stringify(cur.sentences))})}catch(e){}
    delete pronBusy[w.id];
  }catch(e){pronBusy[w.id]=-1}
  if(wbView)wbPatch();else if(w.id===curId){const is=new Set([...openDet].map(k=>+String(k).split('-')[0]));is.forEach(i=>renderCard(i))}
}
/* 단어·숙어 '자세히' 만들기 규칙(카드와 교재 보기가 함께 씀) */

/* ---------- 영어 메뉴용 '자세히' (영영 학습자 사전 방식) — 서버 scripts/gen_details.py prompt_en 과 같은 내용 ---------- */
const uiEnOn=()=>{try{return ls.get('uiEn',false)===true}catch(_){return false}};
const enBusy={},enErr={};
function enPromptOf(s,v){return `You are an experienced ESL teacher writing an entry in a learner's English-English dictionary (in the spirit of Oxford Learner's, Cambridge and Longman learner dictionaries, but entirely in your own words) for an intermediate adult learner who is memorizing the passage sentence below.

[Passage sentence] ${s.en||''}
[Expression to explain] ${v.t||''}
[Short Korean gloss, for your reference only] ${v.m||''}

Rules
- Write everything in clear, simple English (CEFR B1 defining vocabulary). No Korean at all.
- Fill every field: pos, short, forms, core, usage, examples, similar, tip, etym, senses.
- pos: part of speech, short (e.g. "noun", "verb (transitive)", "phrasal verb (verb + adverb)", "idiom", "grammar pattern").
- short: a dictionary-style gloss of 3-10 words for the meaning used in the passage.
- forms: 2-4 word-family forms [{"p":"verb","w":"motivate","m":"to make someone want to do something"}]; leave out the expression itself; include irregular past forms of a verb as {"p":"past / past participle","w":"went / gone","m":""}; [] if none.
- core: a learner's-dictionary definition of the meaning used in the passage, plus when people typically use it, in 2 sentences.
- usage: how it works in THIS passage sentence: quote part of the sentence in single quotes and explain the structure and meaning, in 2 sentences.
- examples: 3 short, natural example sentences from daily life or work [{"en":"..."}].
- similar: up to 3 similar expressions [{"t":"...","m":"meaning and how it differs (nuance, formality, usage) in 1-2 sentences"}].
- tip: a memory tip and a common learner mistake, in 2 sentences.
- etym: word origin in 1-2 sentences (roots and original meaning); empty string if unsure.
- senses: 1-3 OTHER meanings of the expression or its key word [{"m":"definition","en":"short example"}]; exclude the passage meaning; [] if none.
Answer with one JSON object only.`}
function normEn(d){if(Array.isArray(d))d=d[0]||{};if(!d||typeof d!=='object')return {};const st=x=>String(x||'').trim(),A=x=>Array.isArray(x)?x:[];
  return {pos:st(d.pos),short:st(d.short),core:st(d.core),usage:st(d.usage),tip:st(d.tip),etym:st(d.etym),lang:'en',
    examples:A(d.examples).filter(x=>x&&x.en).slice(0,3).map(x=>({en:st(x.en),ko:''})),similar:A(d.similar).filter(x=>x&&x.t).slice(0,3).map(x=>({t:st(x.t),m:st(x.m)})),
    forms:A(d.forms).filter(x=>x&&x.w).slice(0,5).map(x=>({p:st(x.p),w:st(x.w),m:st(x.m)})),senses:A(d.senses).filter(x=>x&&x.m).slice(0,3).map(x=>({m:st(x.m),en:st(x.en),ko:''}))}}
const enGood=d=>d.core.length>=20&&d.usage.length>=20&&d.examples.length>=2&&!/[가-힣]/.test(JSON.stringify(d));
async function enGen(w,k){if(enBusy[k]||enErr[k]||(w.detEn||{})[k])return;
  let s,v;const m=k.match(/^(\d+)-(\d+)$/);
  if(m){s=w.sentences[+m[1]];v=s&&(s.vocab||[])[+m[2]]}else if(bkDet&&BOOK[w.id]&&bkKey(bkDet.t)===k){s=bkCtx(w,BOOK[w.id],bkDet.t);v={t:bkDet.t,m:bkDet.m||''}}
  if(!s||!v)return;
  const redraw=()=>{try{if(bkDet)bkSheetRefresh()}catch(_){}if(m)try{renderCard(+m[1])}catch(_){}};
  if(!sample||readOnly){enErr[k]='The English explanation is not ready yet.';redraw();return}
  enBusy[k]=Date.now();
  try{const pr=enPromptOf(s,v);let d=normEn(await sample.json(pr,{modelTier:'default'}));
    if(!enGood(d)){const d2=normEn(await sample.json(pr+'\n\n[Note] Your last answer missed some fields or contained Korean. Fill every field, in English only.',{modelTier:'default'}).catch(()=>({})));if(enGood(d2)||!d.core)d=d2}
    if(!d.core)throw{code:'invalid_json'};
    const cur=weeks.find(x=>x.id===w.id)||w,de=Object.assign({},cur.detEn||{},w.detEn||{},{[k]:d});w.detEn=de;cur.detEn=de;
    try{if(db&&canWrite)await db.doc('weeks/'+w.id).update({detEn:de})}catch(_){}
  }catch(e){enErr[k]=e&&e.code==='rate_limited'?'Too many requests. Please try again in a moment.':'Could not write the English explanation. Close and open it again.';setTimeout(()=>{delete enErr[k]},60000)}
  delete enBusy[k];redraw()}
function detPromptOf(s,v){return `너는 한국 성인 학습자(중급)의 영어 암기를 돕는 노련한 강사다. 학습자가 아래 지문 문장을 통째로 외우고 있다. 문장 속 표현 하나를 깊이 이해하도록 설명한다.

[지문 문장] ${s.en}
[해석] ${s.ko||''}
[설명할 표현] ${v.t}
[간단한 뜻] ${v.m}

작성 규칙
- 모든 항목(core, usage, examples, similar, tip, quizzes, pos, forms, etym, senses)을 채운다.
- core: 핵심 의미와 뉘앙스, 주로 쓰이는 상황을 한국어 2문장으로.
- usage: 이 지문 문장 안에서 어떤 구조로, 무엇과 연결되어, 어떤 뜻으로 쓰였는지 문장 일부를 작은따옴표로 인용해 한국어 2문장으로.
- examples: 일상·업무 상황의 짧고 자연스러운 영어 예문 3개. en은 영어 알파벳으로, ko는 자연스러운 한국어 해석.
- similar: 비슷한 영어 표현 최대 3개. m에는 뜻과 함께 이 표현과의 차이(뉘앙스·격식·쓰임)를 한국어 1~2문장으로.
- tip: 외우는 요령과 학습자가 자주 하는 실수를 한국어 2문장으로.
- pos: 품사·형태를 한국어로 짧게(예: "동사", "명사", "형용사", "구동사(동사+부사)", "숙어(관용구)", "문법 패턴"). 동사면 자동사/타동사도.
- forms: 같은 뿌리의 다른 품사 형태(단어 가족) 2~4개 [{"p":"동사","w":"paralyze","m":"마비시키다"}]. 이 표현 자체의 형태는 빼고, 실제로 널리 쓰이는 형태만. 동사의 과거·과거분사가 불규칙이면 {"p":"과거·과거분사","w":"went / gone","m":""}도 넣는다. 숙어·문법 패턴은 핵심 단어 기준으로, 마땅한 것이 없으면 [].
- etym: 어원을 한국어 1~2문장으로. 단어는 뿌리(라틴어·고대 영어·프랑스어 등)와 원래 뜻, 숙어는 구성 단어의 원래 뜻에서 지금 뜻이 된 흐름. 확실히 아는 것만 쓰고, 확실하지 않으면 빈 문자열.
- senses: 이 표현(또는 핵심 단어)의 다른 뜻 1~3개 [{"m":"다른 뜻(한국어)","en":"짧은 영어 예문","ko":"해석"}]. 지문에서 쓰인 뜻은 빼고, 다른 뜻이 없으면 [].
- quizzes: 이 표현을 직접 써 보게 하는 확인 퀴즈 3개를 난이도 순서로 [{"q":"...","a":"..."}]. q는 한국어 지시, a는 영어 정답 한 문장. 세 문제는 문제 모양·주어·시제·장면이 모두 서로 달라야 한다(같은 틀 반복 금지). ① 쉬움(바로 말하기): 표현의 뜻만 묻지 말고, 표현이 들어간 완전한 짧은 한국어 문장(8~15자, 예: '나는 다음 주에 복직해요')을 영어로. 주어 I, 현재나 과거 평서문. q 예: "'(한국어)'를 영어로 말해 보세요." ② 보통(대화 속 대답): 짧은 상황과 상대의 말을 주고 이 표현으로 대답하게 한다. 주어는 he/she/we/they 중 하나, 시제는 미래(will·be going to)나 현재완료. q 예: "친구가 '요즘 회사 다시 나가?'라고 물어요. 이 표현을 써서 '응, 다음 달부터 다시 나가'라고 대답해 보세요." ③ 도전(응용): 다음 중 하나를 골라 바꿔 가며 낸다 — 상대에게 묻는 질문 만들기 / 부정문으로 말하기 / because·when·if 로 두 생각을 이어 한 문장 / 내 경험을 이 표현으로 한 문장. 20~35자 분량의 한국어 지시로 주고, a는 그에 맞는 영어 한 문장. a(정답)에는 표현을 반드시 넣고, 지문 문장을 그대로 베끼지 않는다.
- 영어를 한글 발음으로 적지 않는다. 존댓말(~입니다, ~합니다)로 쓴다.

[좋은 답의 예시] 지문 문장 "To make rice in a pot, first measure out 240 grams of rice for a family of four."의 표현 "To + 동사원형, ..."에 대한 답:
${DETAIL_EXAMPLE}

위 예시와 같은 깊이·문체·분량으로, 같은 JSON 형태에 quizzes·pos·etym·senses 항목을 더해 답한다.`}
const normDet=d=>{
    if(Array.isArray(d))d=d[0]||{};
    if(d&&typeof d==='object'&&!d.core&&Object.keys(d).length===1&&typeof d[Object.keys(d)[0]]==='object')d=d[Object.keys(d)[0]];
    d=d||{};
    const pick=(...ks)=>{for(const k of ks){if(d[k])return typeof d[k]==='string'?d[k]:JSON.stringify(d[k])}return ''};
    return {core:pick('core','meaning','핵심 의미'),usage:pick('usage','in_sentence','sentence_usage','usage_in_sentence','이 문장에서의 쓰임'),tip:pick('tip','tips','memory_tip','외우는 팁'),
      examples:(Array.isArray(d.examples)?d.examples:[]).slice(0,3).map(x=>({en:String(x.en||x.english||''),ko:String(x.ko||x.korean||'')})),
      similar:(Array.isArray(d.similar)?d.similar:[]).slice(0,3).map(x=>({t:String(x.t||x.expression||''),m:String(x.m||x.meaning||'')})),
      ...wordInfo(d),
      ...(()=>{const qz=(Array.isArray(d.quizzes)?d.quizzes:[]).map(x=>({q:String(x&&(x.q||x.quiz)||'').trim(),a:String(x&&(x.a||x.answer)||'').trim()})).filter(x=>x.q).slice(0,3);
        if(qz.length)return {quiz:qz[0].q,quizAns:qz[0].a,quizzes:qz,quizV:2};return d.quiz?{quiz:String(d.quiz).trim(),quizAns:String(d.quizAns||d.answer||'').trim()}:{}})()};
  };
const detProbs=det=>{const p=[];
    if(det.core.length<20)p.push('core가 비었거나 너무 짧음');
    if(det.usage.length<20)p.push('usage가 비었거나 너무 짧음');
    else if(!/[A-Za-z]{2,}/.test(det.usage))p.push('usage에 지문 문장 일부를 영어로 인용하지 않음');
    if(det.examples.filter(x=>/[A-Za-z]{3,}/.test(x.en)&&x.ko).length<2)p.push('영어 예문(영어 알파벳)과 해석이 부족함');
    if(!det.tip)p.push('tip이 비었음');
    return p};
async function loadDetail(w,i,j,k,quiet){
  const rc=()=>{if(!quiet||openDet.has(k))renderCard(i)};
  const s=w.sentences[i],v=s.vocab[j];
  if(!sample||readOnly){if(quiet)return;detErr[k]='아직 만들어진 설명이 없습니다. 관리자가 AI 기능을 켜면 자세한 설명을 만들 수 있습니다.';renderCard(i);return}
  detBusy[k]=Date.now();delete detErr[k];rc();
  const basePrompt=detPromptOf(s,v),probs=detProbs;

  try{
    const put=async det=>{const cur=weeks.find(x=>x.id===w.id)||w;const sents=JSON.parse(JSON.stringify(cur.sentences));
      if(sents[i]&&sents[i].vocab[j]&&sents[i].vocab[j].t===v.t){sents[i].vocab[j].detail=det;w.sentences[i].vocab[j].detail=det;if(cur!==w&&cur.sentences[i]&&cur.sentences[i].vocab[j])cur.sentences[i].vocab[j].detail=det}
      try{await db.doc('weeks/'+w.id).update({sentences:sents})}catch(e){}};
    let det=normDet(await sample.json(basePrompt,{modelTier:'default',bg:!!quiet}));
    const pr=probs(det);
    /* 먼저 받은 설명을 바로 보여 주고, 빠진 항목이 있으면 뒤에서 한 번 더 받아 보완 */
    if(det.core||det.usage||det.examples.length){
      if(pr.length){detBusy[k]=Date.now();[w,weeks.find(x=>x.id===w.id)].forEach(x=>{const vv=x&&x.sentences[i]&&x.sentences[i].vocab[j];if(vv&&vv.t===v.t)vv.detail=det});rc();
        const d2=normDet(await sample.json(basePrompt+`\n\n[주의] 직전 답에서 다음이 부족했다: ${pr.join(', ')}. 이 점을 고쳐 모든 항목을 채워 다시 답한다.`,{modelTier:'default'}).catch(()=>({})));
        if(probs(d2).length<pr.length)det=d2}
    }else throw{code:'invalid_json'};
    delete detBusy[k];[w,weeks.find(x=>x.id===w.id)].forEach(x=>{const vv=x&&x.sentences[i]&&x.sentences[i].vocab[j];if(vv&&vv.t===v.t)vv.detail=det});rc();if(quiet)await put(det);else put(det);return true;
  }catch(e){
    delete detBusy[k];
    detErr[k]=e&&e.code==='not_granted'?'AI 기능이 꺼져 있어 설명을 만들 수 없습니다.':e&&e.code==='rate_limited'?'요청이 많습니다. 잠시 후 다시 눌러 주세요.':e&&e.code==='network'?'답이 너무 늦어 멈췄습니다. 접었다가 다시 눌러 주세요.':'설명을 만들지 못했습니다. 접었다가 다시 눌러 주세요.';
    if(quiet&&!openDet.has(k)){delete detErr[k];return false}
    rc();return false;
  }
}
/* 설명 미리 만들기: 주차를 열면 오늘 문장부터 단어·숙어 설명을 뒤에서 하나씩 만들어 저장 → 누르면 바로 보임 (한 번 만들면 모든 멤버가 같이 씀) */
let preRun=false;
function needDet(v){return !(v.detail&&v.detail.core&&v.detail.usage)}
async function prefetchDetails(){
  if(preRun)return;preRun=true;
  try{
    for(let n=0;n<60;n++){
      await new Promise(z=>setTimeout(z,n?1500:4000));
      if(document.visibilityState!=='visible'||!sample||readOnly||!(window.__features||{}).ai)break;
      const w=weeks.find(x=>x.id===curId);if(!w)break;
      if(fragmented(w)&&!rsTried[w.id]&&canWrite&&!readOnly){await resplitWeek(w);continue}
      if(missing0(w)){if(!autoTried[w.id])await autoEnrich(w);break}
      if(needFix(w)&&!fixTried[w.id]&&canWrite){await fixWeek(w);continue}
      if(!w.koChk&&!koTried[w.id]&&canWrite){await koCheck(w);continue}
      if(progOf(w)==='gtv'&&!w.chunked&&!chTried[w.id]&&canWrite){await chunkWeek(w);continue}
      const today=(()=>{try{const d=plan(w),v=todayView(w);return v&&v[0]==='d'?(d[+v.slice(1)]||[]):[]}catch(_){return []}})();
      const order=[...new Set([...today,...w.sentences.map((_,i)=>i)])];
      let job=null;
      for(const i of order){const vs=(w.sentences[i]&&w.sentences[i].vocab)||[];const j=vs.findIndex((v,jj)=>needDet(v)&&!detBusy[i+'-'+jj]&&!preFail[i+'-'+jj]);if(j>=0){job=[i,j];break}}
      if(!job)break;
      const [i,j]=job,k=i+'-'+j;
      const ok=await loadDetail(w,i,j,k,true);
      if(!ok){preFail[k]=1;if(Object.keys(preFail).length>=3)break}
    }
  }finally{preRun=false}
}
const preFail={};
setInterval(()=>{document.querySelectorAll('.det-t').forEach(el=>{const t0=+el.dataset.t0;if(t0>1e12)el.textContent=Math.round((Date.now()-t0)/1000)+'초'})},1000);
/* 한 주 연속 듣기: 전체 지문 줄의 버튼 하나로 재생/멈춤, 재생하면 지문을 펼쳐 지금 읽는 문장을 표시 */
const LONG_RATES=[0.75,0.85,1,1.1,1.25];
function longRate(){const e=$('rate'),r=e?+e.value:1;return r===1?'1.0':String(r)}
function longMid(){const a=$('longAudio');return !!(a&&a.src&&a.paused&&!a.ended&&a.currentTime>0.5)}
function longLabel(){const a=$('longAudio');if(a&&a.loop&&longPlaying())return '🔁 반복 중';return longPlaying()?'⏸ 멈춤':longMid()?'▶ 이어서':'▶ 연속 듣기'}
function longPlaying(){const a=$('longAudio');return !!(a&&!a.paused&&!a.ended)}
function longSync(){const a=$('longAudio'),b=$('longBtn'),pg=$('longProg');const on=longPlaying();
  if(b)b.textContent=longLabel();const rs=$('longRestart');if(rs)rs.hidden=!longMid();const bx=$('psBox');if(bx)bx.classList.toggle('lmid',longMid());
  if(pg){pg.hidden=!on&&!(a&&a.currentTime>0&&!a.ended);const i=pg.querySelector('i');if(i&&a&&a.duration)i.style.width=(a.currentTime/a.duration*100)+'%'}}
['play','pause','ended','timeupdate'].forEach(ev=>document.addEventListener(ev,e=>{if(e.target.id==='longAudio')longSync()},true));
document.addEventListener('click',e=>{
  const b=e.target.closest&&e.target.closest('#longBtn');
  if(b){e.preventDefault();e.stopPropagation();const w=weeks.find(x=>x.id===curId),a=$('longAudio');if(!w||!a)return;
    if(longPlaying()){a.pause();a.loop=false;return}
    const lm=longSig(w);let h=0;for(const c of (lm?lm.sig:w.sentences.map(s=>s.en).join('|')))h=(h*31+c.charCodeAt(0))>>>0;
    const src=new URL(w.longAudio+'?v='+h.toString(36),location.href).href;if(a.src!==src){a.src=src}
    a.playbackRate=+longRate();a.defaultPlaybackRate=+longRate();
    const box=$('psBox');if(box&&!box.open){box.open=true;psOpen=true}
    a.play().catch(()=>toast('재생하지 못했어요. 다시 눌러 주세요'));return}
  const rs=e.target.closest&&e.target.closest('#longRestart');
  if(rs){e.preventDefault();e.stopPropagation();const a=$('longAudio');if(a){a.currentTime=0;a.play().catch(()=>{})}return}
  const rb=e.target.closest&&e.target.closest('#longRate');
  if(rb){e.preventDefault();e.stopPropagation();const cur=+longRate(),n=LONG_RATES[(LONG_RATES.indexOf(cur)+1)%LONG_RATES.length];ls.set('longRate',n);
    rb.textContent=longRate()+'×';const a=$('longAudio');if(a){a.playbackRate=n;a.defaultPlaybackRate=n}toast('연속 듣기 속도 '+longRate()+'×');return}
  const pg=e.target.closest&&e.target.closest('#longProg');
  if(pg){const a=$('longAudio');if(a&&a.duration){const r=pg.getBoundingClientRect();a.currentTime=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width))*a.duration;longSync()}}
},true);
const hasAudio=w=>!!w.longAudio&&w.sentences.every(s=>s.audio&&s.alt&&s.alt.am&&s.alt.bf&&(s.vocab||[]).every(v=>v.audio));
async function requestAudio(w,st){st.className='status';st.textContent=window.__features.tts?'저장했습니다. 원어민 음성을 자동으로 만들고 있어요(15~20분). 그동안은 기기 음성으로 재생됩니다.':'저장했습니다. 기기 음성으로 재생됩니다.';return false}

/* ---------- speech ---------- */
let voice=null;
function pickVoice(){const v=speechSynthesis.getVoices();voice=v.find(x=>/en-US/i.test(x.lang)&&/Samantha|Google|Natural|Aria|Jenny/i.test(x.name))||v.find(x=>/^en-US/i.test(x.lang))||v.find(x=>/^en/i.test(x.lang))||null}
if('speechSynthesis' in window){pickVoice();speechSynthesis.onvoiceschanged=pickVoice}
let token=0;
const player=new Audio(); player.preload='auto';
let warned=false;
function warnNoAudio(){if(warned)return;warned=true;}
function ttsSpeak(text,rate){return new Promise(res=>{
  if(!('speechSynthesis' in window)){warnNoAudio();return res()}
  try{const u=new SpeechSynthesisUtterance(text);u.lang='en-US';if(voice)u.voice=voice;u.rate=rate;u.onend=res;u.onerror=()=>{warnNoAudio();res()};speechSynthesis.speak(u)}catch(e){warnNoAudio();res()}
})}
/* 쉬었다가 처음 틀 때 첫 소리 살리기 — 휴대폰 스피커·블루투스 이어폰은 몇 초 조용하면 잠들고, 다시 깨는 0.3~0.8초 동안 첫 소리를 작게 내거나 삼킴.
   2초 넘게 소리가 없었으면 같은 형식의 무음 조각을 그 파일 앞에 붙여(파일은 그대로, 틀 때만) 말소리 전에 약 0.5초 여유를 둠. 이어 들을 때는 예전처럼 0.22초 */
let audLast=0;const WAKE_IDLE=2000,WAKE_KEEP=.5,PADC=new Map();
const audMark=e=>{const a=e&&e.target;if(!a||a.muted||a.volume===0||(e.type==='timeupdate'&&a.paused))return;audLast=Date.now()};
['playing','timeupdate','ended','pause'].forEach(ev=>{player.addEventListener(ev,audMark);document.addEventListener(ev,audMark,true)});
async function mp3Pad(url,sec){const key=url+'|'+sec.toFixed(2);if(PADC.has(key))return PADC.get(key);
  const b=window.__audBlob&&await window.__audBlob(url);if(!b)return null;
  try{const u=new Uint8Array(await b.slice(0,4096).arrayBuffer());let i=0;
    if(u[0]===73&&u[1]===68&&u[2]===51)i=10+((u[6]&127)<<21|(u[7]&127)<<14|(u[8]&127)<<7|(u[9]&127))+(u[5]&16?10:0);
    const hd=j=>{if(j+4>u.length||u[j]!==255||(u[j+1]&224)!==224)return null;const v=(u[j+1]>>3)&3,l=(u[j+1]>>1)&3,bi=u[j+2]>>4,si=(u[j+2]>>2)&3;if(v===1||l!==1||!bi||bi===15||si===3)return null;
      const sr=[[11025,12000,8000],0,[22050,24000,16000],[44100,48000,32000]][v][si],br=(v===3?[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320]:[0,8,16,24,32,40,48,56,64,80,96,112,128,144,160])[bi]*1000,mono=(u[j+3]>>6)===3;
      return{sr,spf:v===3?1152:576,len:Math.floor((v===3?144:72)*br/sr)+((u[j+2]>>1)&1),side:v===3?(mono?17:32):(mono?9:17)}};
    let h=hd(i);if(!h)return null;const tg=String.fromCharCode(...u.slice(i+4+h.side,i+8+h.side));
    if(tg==='Xing'||tg==='Info'){i+=h.len;h=hd(i);if(!h)return null}   /* 첫 조각의 길이 정보는 빼고(무음이 앞에 오므로) 말소리 조각부터 이어 붙임 */
    const fl=h.len-((u[i+2]>>1)&1),fr=new Uint8Array(fl);fr[0]=255;fr[1]=u[i+1]|1;fr[2]=u[i+2]&253;fr[3]=u[i+3];   /* 같은 형식의 '소리 없음' 조각 */
    const n=Math.max(1,Math.ceil(sec*h.sr/h.spf)),sil=new Uint8Array(n*fl);for(let k=0;k<n;k++)sil.set(fr,k*fl);
    const out={url:URL.createObjectURL(new Blob([sil,b.slice(i)],{type:'audio/mpeg'})),dur:n*h.spf/h.sr};PADC.set(key,out);return out}catch(_){return null}}
async function playUrl(url,rate){const nm=String(url||'').split('/').pop().split('?')[0],L=(window.__lead||{})[nm],idle=Date.now()-audLast>WAKE_IDLE;
  const off=Math.max(0,(L|0)/100-(idle?WAKE_KEEP:.22));let pad=null;   /* 녹음 앞쪽 무음은 건너뛰되 이어 들을 땐 0.22초, 쉬었다 처음이면 0.5초를 남김 */
  if(idle){const need=WAKE_KEEP-(L!=null?L/100:.28)-.05;if(need>.1)pad=await mp3Pad(url,need)}   /* -0.05: 붙인 파일은 인코더 앞 여백(약 0.05초)이 그대로 남음 */
  url=pad?pad.url:await window.__resolveAudio(url);if(!url)return false;if(off>0&&!pad)url+='#t='+off.toFixed(2);player.__pre=pad?pad.dur:0;
return new Promise(res=>{
  let done=false,started=false;const fin=ok=>{if(done)return;done=true;player.onended=player.onerror=player.onpause=player.onplaying=null;res(ok)};
  player.onplaying=()=>{started=true};
  player.onended=()=>fin(true);player.onerror=()=>fin(false);player.onpause=()=>{if(started&&!player.ended)fin(true)};
  player.src=url;player.playbackRate=rate;try{player.preservesPitch=true}catch(e){}
  const p=player.play();if(p&&p.catch)p.catch(()=>fin(false));
})}
async function speak(text,rate,url){
  /* 천천히: 느린 속도로 따로 녹음한 파일(…-slow.mp3)이 있으면 그대로 재생 (브라우저로 늦추면 소리가 깨짐) */
  if(url&&rate<0.95){const sn=String(url).replace(/\.mp3$/,'-slow.mp3'),b=sn.split('/').pop();
    if(window.__ixHas&&window.__ixHas(b)){const ok=await playUrl(sn.includes('/')?sn:'audio/'+sn,1);if(ok)return}}
  if(url){const ok=await playUrl(url,rate);if(ok)return}
  else warnNoAudio();
  await ttsSpeak(text,rate);
}
const wait=s=>new Promise(r=>setTimeout(r,s*1000));
function hl(i,noScroll){document.querySelectorAll('.card').forEach(c=>c.classList.remove('playing'));if(i!=null){const c=$('c'+i);if(c){c.classList.add('playing');const r=c.getBoundingClientRect();if(!noScroll&&!handsRecent()&&!document.documentElement.classList.contains('kpg')&&(r.top<70||r.bottom>innerHeight-110))c.scrollIntoView({block:'center',behavior:'smooth'})}};kpHl(i,noScroll)}
function kpHl(i,noScroll){document.querySelectorAll('.kpsg-s.kpsg-play').forEach(x=>x.classList.remove('kpsg-play'));if(i==null)return;const k=document.querySelector(`#kpBox .kpsg-s[data-bkcard="${i}"]`);if(!k)return;k.classList.add('kpsg-play');
  if(noScroll||handsRecent()||bkCard!=null||document.querySelector('.bk-sheet'))return;const r=k.getBoundingClientRect(),H=(window.visualViewport||{}).height||innerHeight;if(r.top<70||r.bottom>H*.8)window.scrollTo({top:window.scrollY+r.top-H*.32,behavior:'smooth'})}
/* 듣기 버튼 3초 누르기 → 그 문장 무한 반복 (다시 누르거나 정지하면 멈춤) */
let loopIdx=null, pressTimer=null, suppressClick=false;
function setLoopUI(i,on){const b=document.querySelector(`#c${i} .play`);if(!b)return;b.classList.toggle('looping',on);b.textContent=on?'🔁 반복 중 · 탭하면 멈춤':'▶ 듣기'}
async function loopOne(i){
  const w=weeks.find(x=>x.id===curId);if(!w)return;
  stop();const my=token;loopIdx=i;setLoopUI(i,true);hl(i);
  const s=w.sentences[i],gap=+$('gap').value,rate=+$('rate').value;
  const vs=$('voiceSel').value,url=(vs!=='af'&&s.alt&&s.alt[vs])||s.audio;
  const la=$('longAudio');if(la&&!la.paused)la.pause();
  while(my===token){await speak(s.en,rate,url);if(my!==token)break;await wait(gap)}
}
document.addEventListener('pointerdown',e=>{
  const b=e.target.closest('.play');if(!b)return;
  clearTimeout(pressTimer);suppressClick=false;
  if(loopIdx===+b.dataset.i)return;
  b.classList.add('pressing');
  pressTimer=setTimeout(()=>{b.classList.remove('pressing');suppressClick=true;if(navigator.vibrate)try{navigator.vibrate(40)}catch(_){};loopOne(+b.dataset.i)},1000);
});
['pointerup','pointercancel','pointerleave'].forEach(ev=>document.addEventListener(ev,e=>{
  const b=e.target.closest&&e.target.closest('.play');clearTimeout(pressTimer);
  document.querySelectorAll('.play.pressing').forEach(x=>x.classList.remove('pressing'));
},true));
document.addEventListener('contextmenu',e=>{if(e.target.closest('.play'))e.preventDefault()});
function stop(){if(loopIdx!=null){const li=loopIdx;loopIdx=null;setLoopUI(li,false)}token++;try{player.pause()}catch(e){}if('speechSynthesis' in window)speechSynthesis.cancel();hl(null)}
async function playOne(s,i,rate,my,noScroll){
  const rep=+$('rep').value,gap=+$('gap').value; hl(i,noScroll);
  const la=$('longAudio');if(la&&!la.paused)la.pause();
  const vs=$('voiceSel').value, url=(vs!=='af'&&s.alt&&s.alt[vs])||s.audio;
  const wk=weeks.find(x=>x.id===curId),T=wk&&wk.sentences[i]===s?ttlOf(wk,i):null,tu=T&&((vs!=='af'&&T.alt&&T.alt[vs])||T.audio);
  for(let r=0;r<rep;r++){if(my!==token)return;if(T){await speak(T.en,rate,tu);if(my!==token)return;await wait(0.4)}await speak(s.en,rate,url);if(my!==token)return;await wait(gap)}
}
const cleanTerm=t=>t.replace(/\(.*?\)/g,'').replace(/[가-힣~]+/g,'').replace(/\+.*$/,'').trim();
/* 단어 발음 파일: 목소리 고르기(미국 여자·미국 남자·영국 여자)에 맞는 파일이 있으면 그것으로 */
const vKey=t=>cleanTerm(String(t||'')).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')||'x';
const ixHas=n=>!!(window.__ixHas&&window.__ixHas(n));
function wordUrl(url,t){let base=url?String(url).split('/').pop():'v-'+vKey(t)+'.mp3';if(!ixHas(base))return url||'';
  const vs=(($('voiceSel')||{}).value)||'af',alt=base.replace(/\.mp3$/,'-'+vs+'.mp3');return 'audio/'+(vs!=='af'&&ixHas(alt)?alt:base)}

/* ---------- 기능 사용 횟수 (회원별 숫자만 저장 → 관리자 👥 회원 현황에서 봄) ---------- */
const USE_K={book:'교재 모드',wtap:'단어 눌러 뜻',play:'듣기',show:'영어 보기',write:'써보기',say:'말하기',check:'채점',all:'연속 듣기',voc:'단어 듣기',quiz:'1 퀴즈',expl:'2 설명',mine:'3 내 문장',dq:'4 질문',sum:'5 요약',dlg:'6 그림 대화',vb:'7 빈칸',game:'8 게임',ask:'묻기'};
let useT=null;function useCount(k){if(!k)return;prog.use=prog.use||{};if(!prog.use.since)prog.use.since=Date.now();prog.use[k]=(prog.use[k]|0)+1;prog.use.last=Date.now();clearTimeout(useT);useT=setTimeout(saveProg,4000)}
document.addEventListener('click',e=>{const t=e.target.closest&&e.target.closest('button,summary');if(!t)return;const c=t.classList;let k=null;
  if(t.closest('.card .acts')){k=c.contains('play')?'play':c.contains('slow')?'slow':c.contains('hideen')?'show':c.contains('write')&&!writeOpen.has(+t.dataset.i)?'write':c.contains('say')&&micId!==t.dataset.mic?'say':c.contains('wr-check')?'check':null}
  else if(t.id==='psAll'||t.id==='longBtn')k='all';
  else if(c.contains('vplay'))k='voc';
  else if(t.id==='gmGo')k='game';
  else if(t.tagName==='BUTTON'&&t.closest('.qa-form'))k='ask';
  else if(t.tagName==='SUMMARY'){const d=t.parentElement;if(d&&!d.open)k={dqaBox:'quiz',gsBox:'expl',mkBox:'mine',qqBox:'dq',sumBox:'sum',dlgBox:'dlg',vbBox:'vb'}[d.id]||null}
  useCount(k)},true);
/* ---------- 단어 눌러 뜻 보기: 영어 문장(카드·전체 지문)의 단어를 누르면 작은 창에 발음·품사·이 문장에서의 뜻 ---------- */
const glMem={};   /* 주차|문장 → [[뜻,품사,기본형],...] (미리 만든 s.gl 이 없을 때 AI로 바로 찾은 것) */
const wpClean=t=>String(t||'').replace(/^[^A-Za-z0-9']+|[^A-Za-z0-9']+$/g,'');
function wpSay(t){const u0=wordUrl('',t);if(u0){try{stop();speak(t,1,u0)}catch(_){}return}wpSay0(t)}
function wpSay0(t){try{const ss=window.speechSynthesis;if(!ss)return;ss.cancel();const u=new SpeechSynthesisUtterance(t);u.lang='en-US';u.rate=.9;
  const v=ss.getVoices().find(x=>/^en[-_]US/i.test(x.lang)&&/female|samantha|google us|zira|aria|jenny/i.test(x.name))||ss.getVoices().find(x=>/^en[-_]US/i.test(x.lang));if(v)u.voice=v;ss.speak(u)}catch(_){}}
function wpLookup(w,i,k){const s=w.sentences[i],g=s.gl||glMem[w.id+'|'+i],word=wpClean(s.en.split(' ')[k]);
  if(g&&g[k])return {ko:g[k][0]||'',pos:g[k][1]||'',base:g[k][2]||''};
  const lw=word.toLowerCase(),v=(s.vocab||[]).find(x=>cleanTerm(String(x.t||'')).toLowerCase().split(/\s+/).includes(lw));
  return v?{ko:v.m||'',pos:'',base:cleanTerm(v.t)}:null}
async function wpFetch(w,i){const key=w.id+'|'+i;if(glMem[key]||w.sentences[i].gl)return true;if(!sample||!sample.json)return false;
  const s=w.sentences[i],ws=s.en.split(' ');
  const p=`한국인 영어 학습자용 사전. 아래 영어 문장의 단어마다 '이 문장에서 쓰인 뜻'을 짧은 한국어로 준다.
규칙: 단어 수만큼(${ws.length}개) 순서대로. 각 항목 [뜻, 품사, 기본형].
- 뜻: 12자 이내. 관사·전치사·조동사 같은 기능어는 역할을 짧게(예: "~에서", "부정관사(하나의)"). 고유명사는 "부산(도시 이름)"처럼.
- 품사: 명사/동사/형용사/부사/전치사/관사/대명사/접속사/조동사/고유명사/감탄사/숫자 중 하나.
- 기본형: 사전에 나오는 형태(showed→show). 구동사·숙어의 일부면 그 구 전체(예: "show up")와 그 뜻을 쓴다. 단어 그대로면 "".
- 짧게: 뜻은 8자 안팎, 설명 문장 금지.
문장: ${s.en}
해석: ${s.ko||''}
단어: ${JSON.stringify(ws)}
JSON만: {"g":[["뜻","품사","기본형"], ...]}`;
  try{const r=await sample.json(p),g=r&&(r.g||r.items);if(Array.isArray(g)&&g.length===ws.length){glMem[key]=g;return true}}catch(_){}return false}
let wpEl=null;
function wpClose(){if(wpEl){wpEl.remove();wpEl=null}document.querySelectorAll('.wtap').forEach(x=>x.classList.remove('wtap'))}
function wpOpen(span,w,i,k){wpClose();span.classList.add('wtap');const word=wpClean(span.textContent);if(!word)return;
  const el=document.createElement('div');el.className='wpop';el.setAttribute('role','dialog');wpEl=el;document.body.appendChild(el);
  const draw=(info,busy)=>{el.innerHTML=`<div class="wp-h">이 문장에서 쓰인 뜻</div>
    <div class="wp-row"><b class="wp-w">${esc(word)}</b>${info&&info.pos?`<span class="wp-pos">${esc(info.pos)}</span>`:''}<button type="button" class="wp-say" aria-label="발음 듣기">🔊</button></div>
    <div class="wp-ko">${busy?'<span class="wp-busy">뜻 찾는 중…</span>':info&&info.ko?esc(info.ko):'뜻을 찾지 못했어요'}</div>
    ${info&&info.base&&info.base.toLowerCase()!==word.toLowerCase()?`<div class="wp-base">기본형 · <b>${esc(info.base)}</b></div>`:''}
    <button type="button" class="wp-play">▶ 이 문장 듣기</button><i class="wp-arr"></i>`;place()};
  const place=()=>{const r=span.getBoundingClientRect(),vw=document.documentElement.clientWidth,pw=Math.min(340,vw-16);el.style.width=pw+'px';
    const h=el.offsetHeight,above=r.top>h+16;let x=r.left+r.width/2-pw/2;x=Math.max(8,Math.min(vw-pw-8,x));
    el.style.left=x+'px';el.style.top=(above?r.top-h-10:r.bottom+10)+'px';el.classList.toggle('below',!above);
    const a=el.querySelector('.wp-arr');if(a)a.style.left=Math.max(14,Math.min(pw-14,r.left+r.width/2-x))+'px'};
  el.addEventListener('click',e=>{e.stopPropagation();if(e.target.closest('.wp-say'))wpSay(word);
    else if(e.target.closest('.wp-play')){wpClose();stop();const my=token;playOne(w.sentences[i],i,+$('rate').value||1,my,true)}});
  const info=wpLookup(w,i,k);draw(info,!info);wpSay(word);useCount('wtap');
  if(!info||!(w.sentences[i].gl||glMem[w.id+'|'+i]))wpFetch(w,i).then(ok=>{if(wpEl!==el)return;const n=wpLookup(w,i,k);if(n||!info)draw(n||info,false)})}
document.addEventListener('click',e=>{
  if(wpEl&&!e.target.closest('.wpop')&&!e.target.closest('.en .w,.ps .pw')){wpClose()}
  const sp=e.target.closest&&e.target.closest('.en[data-i] .w[data-w],.ps[data-ps] .pw[data-w]');if(!sp||sp.classList.contains('hid'))return;
  const sl=window.getSelection();if(sl&&!sl.isCollapsed)return;
  const w=weeks.find(x=>x.id===curId);if(!w)return;const host=sp.closest('.en[data-i],.ps[data-ps]'),i=+(host.dataset.i!=null?host.dataset.i:host.dataset.ps);
  if(!w.sentences[i]||!w.sentences[i].en)return;e.preventDefault();e.stopPropagation();wpOpen(sp,w,i,+sp.dataset.w)},true);
addEventListener('scroll',()=>{if(wpEl)wpClose()},{passive:true});addEventListener('resize',()=>{if(wpEl)wpClose()});
/* ---------- 📘 교재 그대로 보기 (모든 기기·회원): 입트영 교재 한 과를 교재 쪽 순서·모양 그대로 — 073 브레인스토밍 · 074 스피치 · 075 본문 · 076 패턴 · 077 대화 · 078 영작 ---------- */
const BOOK={},bkTry={};let bkOpen=false;const bkRes={},bkVal={};
function bkLoad(id){const wk=weeks.find(x=>x.id===id),sb=wk&&wk.book&&typeof wk.book==='object'?wk.book:null;if(sb&&bkMatch(sb,wk)!==0){if(BOOK[id]&&BOOK[id].__src===sb)return;BOOK[id]=bkFix(sb);BOOK[id].__src=sb;return}
  if(sb&&BOOK[id]&&BOOK[id].__src===sb)delete BOOK[id];   /* 다른 과 교재가 잘못 들어간 주차는 그 주차 원래 교재를 보여 줌 */
  if(bkTry[id])return;bkTry[id]=1;fetch('data/book/'+encodeURIComponent(id)+'.json?t='+Date.now(),{cache:'no-store'}).then(r=>r.ok?r.json():null).then(d=>{if(d&&!BOOK[id]){BOOK[id]=bkFix(d);if(id===curId)render()}}).catch(()=>{})}
let bkPlayTok=0;
function bkSay(t,who){const vs=who==='B'?'am':who==='A'?'af':((($('voiceSel')||{}).value)||'af'),n='b-'+fnv(vs+'|'+String(t).trim())+'.mp3';
  if(ixHas(n)){try{stop()}catch(_){}return speak(t,1,'audio/'+n)}
  return new Promise(res=>{const ss=window.speechSynthesis;if(!ss)return res();bkSay0(t,who,res)})}
function bkSay0(t,who,res){try{const ss=window.speechSynthesis;ss.cancel();const u=new SpeechSynthesisUtterance(t);u.lang='en-US';u.rate=.95;
  const vs=ss.getVoices().filter(x=>/^en[-_](US|GB)/i.test(x.lang));const f=vs.find(x=>/female|samantha|zira|aria|jenny|google us english/i.test(x.name)),m=vs.find(x=>/male|david|guy|daniel|alex|fred|google uk english male/i.test(x.name)&&!/female/i.test(x.name));
  u.voice=(who==='B'?(m||vs[1]):(f||vs[0]))||null;if(who==='B'&&!m)u.pitch=.8;u.onend=u.onerror=()=>res();ss.speak(u)}catch(_){res()}}
const bkB=s=>esc(s).replace(/\*\*(.+?)\*\*/g,'<b>$1</b>'),bkP=s=>String(s).replace(/\*\*/g,'');
const BKI={"hp":"<svg viewBox=\"0 0 24 24\" width=\"22\" height=\"22\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 15v-3a8 8 0 0 1 16 0v3\"/><rect x=\"3\" y=\"14\" width=\"4.5\" height=\"6.5\" rx=\"1.6\"/><rect x=\"16.5\" y=\"14\" width=\"4.5\" height=\"6.5\" rx=\"1.6\"/></svg>","mic": "<svg viewBox=\"0 0 24 24\" width=\"22\" height=\"22\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect x=\"9\" y=\"3\" width=\"6\" height=\"11\" rx=\"3\"/><path d=\"M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21\"/></svg>", "ok": "<svg viewBox=\"0 0 24 24\" width=\"22\" height=\"22\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M5 12.5l4.5 4.5L19 7.5\"/></svg>", "stop": "<svg viewBox=\"0 0 24 24\" width=\"22\" height=\"22\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect x=\"7\" y=\"7\" width=\"10\" height=\"10\" rx=\"2.5\" fill=\"currentColor\" stroke=\"none\"/></svg>", "play": "<svg viewBox=\"0 0 24 24\" width=\"22\" height=\"22\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M8 5.5v13l10.5-6.5z\" fill=\"currentColor\"/></svg>", "sp": "<svg viewBox=\"0 0 24 24\" width=\"22\" height=\"22\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 5h16v11H10l-5 4v-4H4z\"/><path d=\"M8 9.5h8M8 12.5h5\"/></svg>", "pt": "<svg viewBox=\"0 0 24 24\" width=\"22\" height=\"22\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M12 3.5l8.5 4.7L12 13 3.5 8.2z\"/><path d=\"M3.5 12.5L12 17.3l8.5-4.8M3.5 16.4L12 21.2l8.5-4.8\"/></svg>", "dl": "<svg viewBox=\"0 0 24 24\" width=\"22\" height=\"22\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M3.5 4.5h11v8h-7l-4 3.2z\"/><path d=\"M10 15.5v1.5h6.5l4 3.2V9.5h-3\"/></svg>", "cp": "<svg viewBox=\"0 0 24 24\" width=\"22\" height=\"22\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 20h4.2L19.5 8.7l-4.2-4.2L4 15.8z\"/><path d=\"M13.6 6.2l4.2 4.2\"/></svg>"};
const bkSec=(ic,a,b)=>`<div class="bk-sec"><i aria-hidden="true"><span>${BKI[ic]||ic}</span></i><h3><b>${a}</b> ${b}</h3></div>`;
/* 교재 요일 (과마다 다름: 14과 Mon., 24과 Thu. …) — 동그라미 강조와 쪽 아래 'Thursday 24' */
const BK_DAYS=[['M','Mon.','Monday'],['T','Tue.','Tuesday'],['W','Wed.','Wednesday'],['T','Thu.','Thursday'],['F','Fri.','Friday'],['S','Sat.','Saturday']];
const bkDayIdx=B=>{const d=String(B.day||'Mon').toLowerCase().slice(0,2);const i=['mo','tu','we','th','fr','sa'].indexOf(d);return i<0?0:i};
const bkFoot=(n,B,left)=>!n?'':`<footer class="bk-foot ${left?'l':'r'}">${left?`<b>${String(n).padStart(3,'0')}</b><span>입이 트이는 영어</span>`:`<span>${esc(BK_DAYS[bkDayIdx(B)][2])} ${B.lesson}</span><b>${String(n).padStart(3,'0')}</b>`}</footer>`;
function bkResHtml(key,ans){const r=bkRes[key];if(!r)return '';if(r.busy)return '<div class="bk-res">첨삭 중…</div>';if(r.fb)return `<div class="bk-res fb">${r.fb}</div>`;
  return `<div class="bk-res ${r.ok?'ok':''}"><b>${r.ok?'🎉 맞았어요':r.score+'점'}</b><div class="bk-ans">정답 · <button type="button" class="bk-say" data-bks="${esc(ans)}">${esc(ans)} 🔊</button></div></div>`}
/* 교재의 빈 줄 = 바로 쓰는 칸. 🎤로 말하면 자동 채점 */
const bkClr=key=>`<button type="button" class="bk-clr" data-bkclr="${key}" aria-label="모두 지우기" title="모두 지우기">✕</button>`;   /* 쓴 글 모두 지우기 (글이 있을 때만 칸 안 오른쪽에) */
function bkLine(key,ans,ph,ai){return `<div class="bk-ln"><span class="bk-tw${bkVal[key]?' has-txt':''}"><textarea id="bk-${key}" rows="1" data-bkv="${key}" placeholder="${esc(ph||'')}">${esc(bkVal[key]||'')}</textarea>${bkClr(key)}</span>${bkBtns(key,ans,ai)}</div><div class="bk-r" id="bkr-${key}">${bkResHtml(key,ans)}</div>`}
const bkBtns=(key,ans,ai)=>`<button type="button" class="bk-ic mic" data-ico="1" data-mic="bk-${key}" aria-label="말하기">${BKI.mic}</button>${ai?`<button type="button" class="bk-ic go txt" data-bkq="${key.slice(1)}" aria-label="첨삭">첨삭</button>`:`<button type="button" class="bk-ic go" data-bkc="${key}" data-ans="${esc(ans)}" aria-label="채점">${BKI.ok}</button>`}`;
/* 패턴 빈칸: 문장 속 빈칸 자리가 바로 쓰는 칸 (줄을 따로 늘리지 않음) */
function bkInline(key,ans,pre,post){return `<div class="bk-fill">${pre?`<span class="bk-ft">${esc(pre)}</span>`:''}<span class="bk-inw"><span class="bk-tw${bkVal[key]?' has-txt':''}"><textarea id="bk-${key}" class="bk-inl" rows="1" data-bkv="${key}" placeholder="빈칸" aria-label="빈칸에 들어갈 말">${esc(bkVal[key]||'')}</textarea>${bkClr(key)}</span>${post&&/^[.,!?…]+$/.test(post.trim())?`<span class="bk-ft p">${esc(post.trim())}</span>`:''}</span>${post&&!/^[.,!?…]+$/.test(post.trim())?`<span class="bk-ft">${esc(post)}</span>`:''}<span class="bk-btns">${bkBtns(key,ans)}</span></div><div class="bk-r" id="bkr-${key}">${bkResHtml(key,ans)}</div>`}
function bookBarHtml(w){const B=BOOK[w.id];if(!B)return bkCanUp()?`<button type="button" class="bk-open up" data-bkup="1">📷 교재 사진 올리기 <small>교재 그대로 보기 만들기</small></button>${bkUpMini(w)}${bkUpHtml(w)}`:'';if(!bkOpen&&bkUpOpen())return bookBarHtml0(w,B)+bkUpMini(w)+bkUpHtml(w);return bookBarHtml0(w,B)+bkUpMini(w)}
function bookBarHtml0(w,B){
  return `<button type="button" class="bk-open${bkOpen?' on':''}" data-bkopen="1">${bkOpen?'← 앱 화면으로':`📘 교재 그대로 보기 <small>${B.type==='gtv'?esc(BK_DAYS[bkDayIdx(B)][2])+' '+esc(B.lesson):B.lesson+'과'} · p.${String(B.pages[0]).padStart(3,'0')}–${String(B.pages[B.pages.length-1]).padStart(3,'0')}</small>`}</button>`}
function bookPaneHtml(w){const B=BOOK[w.id];if(!B||!bkOpen)return '';if(B.type==='gtv')return gtvPaneHtml(w,B);const pg=B.pages,P=i=>pg[i]?String(pg[i]).padStart(3,'0'):['표지','스피치','본문','패턴','대화','영작'][i];
  const HAS=[B.brain.length||B.en,B.koText.length||B.questions.length,B.enText.length,B.patterns.length,B.dialogue.length,B.comp.length||B.tip.w];
  const sents=w.sentences.filter(x=>!x.isTitle);let k=0;const G=B.brainG||[B.brain.length];let gi=0;
  const brain=G.map((n,g)=>{const ws=B.brain.slice(gi,gi+=n);return `<div class="bk-bg ${g%2?'l':'r'}">${ws.map(([e,m])=>`<button type="button" class="bk-w" data-bkw="${esc(e)}" data-m="${esc(m)}"><b>${esc(e)}</b> <span>${esc(m)}</span></button>`).join('')}</div>`}).join('');
  const keys=ks=>`<div class="bk-key"><div class="bk-keyh"><b>KEY</b> EXPRESSIONS</div><ul>${ks.map(([e,m])=>`<li><button type="button" class="bk-w" data-bkw="${esc(e)}" data-m="${esc(m)}"><b>${esc(e)}</b> <span>${esc(m)}</span></button></li>`).join('')}</ul></div>`;
  return `<section class="bk-book">
  <nav class="bk-nav">${[0,1,2,3,4,5].filter(i=>HAS[i]).map(i=>`<button type="button" data-bkgo="${i}">${P(i)}</button>`).join('')}</nav>
  ${HAS[0]?`<article class="bk-page" id="bkp0"><div class="bk-up"><b>upgrade</b> your speaking skills</div>
    <div class="bk-days">${BK_DAYS.map((d,i)=>{const on=i===bkDayIdx(B);return `<span class="${on?'on':''}">${on?d[1]:d[0]}</span>`}).join('')}</div>
    <div class="bk-no">${B.lesson}</div><div class="bk-kt">${esc(B.ko)}</div><div class="bk-src">🌱 「${esc(B.src||'')}」</div>
    <h2 class="bk-big">${esc(B.en)}</h2><div class="bk-week">${esc(B.week||'')}</div>
    <div class="bk-brain"><span class="bk-lbl">BRAINSTORMING</span>${brain}</div>${bkFoot(pg[0],B,0)}</article>`:''}
  ${HAS[1]?`<article class="bk-page" id="bkp1">${bkSec('sp','Speech','Practice')}
    <div class="bk-note"><h4>${esc(B.ko)}</h4>${bkKoHtml(w,B)}
      <small class="bk-tipln">문장을 누르면 그 문장 카드가 열려요 — 한글만 보고 영어로 말해 보세요</small></div>
    <div class="bk-sg"><span>STUDY GROUP</span><span>QUESTIONS</span></div>
    <ol class="bk-qs">${B.questions.map((q,n)=>`<li><button type="button" class="bk-w q" data-bks="${esc(q)}"><i>${n+1}</i>${esc(q)}</button>${bkLine('q'+n,'','이번 주 표현으로 답해 보세요',1)}</li>`).join('')}</ol>${bkFoot(pg[1],B,1)}</article>`:''}
  ${HAS[2]?`<article class="bk-page" id="bkp2"><div class="bk-up"><b>upgrade</b> your speaking skills</div>
    <div class="bk-tbox"><h4>${esc(B.en)}<button type="button" class="bk-ic go" data-bkall="1" aria-label="본문 전체 듣기">${BKI.play}</button></h4>${B.enText.map(par=>`<p>${par.map(s=>{const i=k++;return `<span class="bk-s" data-bksent="${i}">${bkB(s)}</span>`}).join(' ')}</p>`).join('')}</div>
    ${keys(B.keys)}${bkFoot(pg[2],B,0)}</article>`:''}
  ${HAS[3]?`<article class="bk-page" id="bkp3">${bkSec('pt','Pattern','Practice')}${B.patterns.map((p,n)=>`<div class="bk-pat"><div class="bk-ph"><i>${n+1}</i><b>${esc(p.p)}</b> <span>${esc(p.ko)}</span></div>
    <ul><li><small>${esc(p.q.ko)}</small>${bkInline('p'+n,p.q.blank,p.q.pre,p.q.post)}</li>
    ${p.ex.map(([e,m])=>`<li><small>${esc(m)}</small><button type="button" class="bk-w e" data-bks="${esc(bkP(e))}">${bkB(e)}</button></li>`).join('')}</ul></div>`).join('')}${bkFoot(pg[3],B,1)}</article>`:''}
  ${HAS[4]?`<article class="bk-page" id="bkp4">${bkSec('dl','Dialogue','Practice')}<button type="button" class="bk-ic wide" data-bkplay="1">${BKI.play}<span>대화 듣기</span></button>
    <div class="bk-dlg">${B.dialogue.map(([who,e])=>`<button type="button" class="bk-dl" data-bks="${esc(bkP(e))}" data-who="${who}"><i>${who}</i><span>${bkB(e)}</span></button>`).join('')}</div>
    <div class="bk-dko">${B.dialogue.map(([who,e,m],n)=>`<p class="bk-kop" data-bkko="d${n}"><i>${who}</i><span>${esc(m)}<span class="bk-enp">${esc(bkP(e))}</span></span></p>`).join('')}<small class="bk-tipln">한글 줄을 누르면 영어가 나와요</small></div>
    ${keys(B.dkeys)}${bkFoot(pg[4],B,0)}</article>`:''}
  ${HAS[5]?`<article class="bk-page" id="bkp5">${bkSec('cp','Composition','Practice')}<ol class="bk-comp">${B.comp.map(([m,h,a],n)=>`<li><div class="bk-ch"><i>${n+1}</i><span>${esc(m)}</span><small>(${esc(h)})</small></div>${bkLine('c'+n,a,'')}</li>`).join('')}</ol>
    ${B.tip.w?`<div class="bk-voc"><span class="bk-vt">VOCABULARY<br>TIPS!</span><h4><button type="button" class="bk-w tw" data-bkw="${esc(B.tip.w)}" data-m="${esc(B.tip.sub)}">${esc(B.tip.w)}</button><small>${esc(B.tip.sub)}</small></h4><p>${esc(B.tip.body)}</p>${B.tip.ex.map(([e,m])=>`<button type="button" class="bk-w e" data-bks="${esc(bkP(e))}">• ${bkB(e)}<small>${esc(m)}</small></button>`).join('')}</div>`:''}
    ${B.comp.length?`<div class="bk-answ" data-bkansw="1"><div class="bk-keyh">🔑 <b>ANSWERS</b> <small>눌러서 보기</small></div><ol>${B.comp.map(c=>`<li>${bkB(c[3]||c[2])}</li>`).join('')}</ol></div>`:''}${bkFoot(pg[5],B,1)}</article>`:''}
  ${bkCanUp()?`<button type="button" class="bk-reup" data-bkup="1">📷 교재 사진 다시 올리기</button>`:''}${bkSheetHtml(w)}${bkCardSheetHtml(w)}${bkUpHtml(w)}</section>`}
/* ---------- 귀트영 교재 그대로 보기 (표지·PART 1~3·이해 문제·빈칸 채우기, 교재 6쪽 순서) ---------- */
const bkPick={},bkFill={};
const gtvFoot=(n,B)=>!n?'':n%2?`<footer class="bk-foot r"><span>${esc(BK_DAYS[bkDayIdx(B)][2])} <b class="l">${esc(B.lesson)}</b></span><b>${n}</b></footer>`:`<footer class="bk-foot l"><b>${n}</b><span>귀가 트이는 영어</span></footer>`;
const gtvHead=t=>`<div class="gt-h"><span class="gt-hi">${BKI.hp}</span><h3>${t}</h3></div>`;
function gtvEn(p,base){let n=0;return p.en.map((e,j)=>`<span class="bk-s" data-bksent="${base+j}">${esc(e).replace(/\*\*(.+?)\*\*/g,(_,x)=>`<sup>${++n}</sup><b>${x}</b>`)}</span>`).join(' ')}
function gtvPick(key,v,ans,label,txt){const c=bkPick[key],on=c===v;const cls=c==null?'':v===ans?' ok':on?' bad':'';return `<button type="button" class="gt-o${on?' on':''}${cls}" data-bkpk="${key}" data-v="${v}">${label}${txt?`<span>${esc(txt)}</span>`:''}</button>`}
function gtvFillHtml(t,n){let j=0;const R=bkFill[n]||{};
  return t.split(/(\{\{.+?\}\})/).map(x=>{const m=x.match(/^\{\{(.+?)\}\}$/);if(!m)return bkB(x);const k=j++,key='f'+n+'_'+k,r=R[k];
    return `<span class="gt-bw"><input class="gt-in${r==null?'':r?' ok':' bad'}" id="bk-${key}" data-bkv="${key}" value="${esc(bkVal[key]||'')}" style="width:${Math.max(5,m[1].length+2)}ch" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="빈칸">${r===false?`<em>${esc(m[1])}</em>`:''}</span>`}).join('')}
function gtvPaneHtml(w,B){const pg=B.pages||[],parts=(B.parts||[]).filter(p=>p&&p.en&&p.en.length),ids=bkSentIdx(w),P=i=>pg[i]?String(pg[i]).padStart(3,'0'):['표지','PART 1','PART 2','PART 3','문제','빈칸'][i];
  const cq=B.cq||[],fill=B.fill||[],chk=B.check||[],pv=B.preview||[];
  const HAS=[1,parts[0],parts[1],parts[2],cq.length,fill.length];let base=0;
  const kw=([e,m])=>`<button type="button" class="bk-w" data-bkw="${esc(e)}" data-m="${esc(m)}"><b>${esc(e)}</b> <span>${esc(m)}</span></button>`;
  const partPage=(p,i)=>{const b0=base;base+=p.en.length;const a=b0,z=base-1;
    return `<article class="bk-page gt" id="bkp${i+1}">${gtvHead('Listening <b>PRACTICE</b>')}${i===0?`<h2 class="gt-t2">${esc(B.en)}</h2>`:''}
    <div class="gt-part"><span><b>PART</b> ${String(i+1).padStart(2,'0')}</span><button type="button" class="bk-ic go" data-bkall="${a}-${z}" aria-label="PART ${i+1} 듣기">${BKI.play}</button></div>
    <p class="gt-en">${gtvEn(p,b0)}</p>
    <p class="gt-ko">${p.ko.map((k,j)=>{const ci=ids[b0+j];return ci==null?esc(k):`<span class="bk-ks${(bkCard===ci||kpgLast===ci)?' on':''}" role="button" tabindex="0" data-bkcard="${ci}">${esc(k)}</span>`}).join(' ')}</p>
    <small class="bk-tipln">영어 문장을 누르면 듣기 · 한글 문장을 누르면 문장 카드</small>
    <div class="gt-kp"><div class="gt-kph"><b>KEY</b> PHRASES</div><ol>${(p.keys||[]).map(x=>`<li>${kw(x)}</li>`).join('')}</ol></div>${gtvFoot(pg[i+1],B)}</article>`};
  return `<section class="bk-book gtv">
  <nav class="bk-nav">${[0,1,2,3,4,5].filter(i=>HAS[i]).map(i=>`<button type="button" data-bkgo="${i}">${P(i)}</button>`).join('')}</nav>
  <article class="bk-page gt" id="bkp0"><div class="gt-up">UPGRADE YOUR LISTENING COMPREHENSION</div>
    <div class="gt-cv"><div class="gt-badge"><small>${esc(BK_DAYS[bkDayIdx(B)][2])}</small><b>${esc(B.lesson)}</b></div><div class="gt-cat">${(B.cat||[]).map((c,i)=>`<span class="${i?'on':''}">${esc(c)}</span>`).join('')}</div></div>
    <h2 class="gt-t">${esc(B.en)}</h2><div class="gt-kt">${esc(B.ko)}</div>
    ${pv.length?`<div class="gt-pv"><div class="gt-pvh"><span>KEY PHRASE</span><b>PREVIEW</b></div><ul>${pv.map(x=>`<li>${kw(x)}</li>`).join('')}</ul></div>`:''}
    ${chk.length?`<div class="gt-ck"><div class="gt-ckh"><span>Listening</span><b>check-up</b><small>스크립트 없이 듣고 TRUE / FALSE를 골라 보세요</small></div>
      <button type="button" class="bk-ic wide go" data-bkall="0-${ids.length-1}">${BKI.play}<span>전체 듣기</span></button>
      <ol>${chk.map(([q,a],n)=>`<li><span>${esc(q)}</span><span class="gt-tf">${gtvPick('t'+n,'T',a,'T')}${gtvPick('t'+n,'F',a,'F')}</span></li>`).join('')}</ol></div>`:''}
    ${gtvFoot(pg[0],B)}</article>
  ${parts.map(partPage).join('')}
  ${cq.length?`<article class="bk-page gt" id="bkp4"><div class="gt-sec"><span>COMPREHENSION</span><b>QUESTIONS</b></div>
    <ol class="gt-cq">${cq.map((c,n)=>`<li><div class="gt-q"><i>${n+1}</i>${esc(c.q)}</div><div class="gt-os">${(c.o||[]).map((o,j)=>gtvPick('c'+n,String(j),String(c.a),`<i>${'abcd'[j]}</i>`,o)).join('')}</div></li>`).join('')}</ol>${gtvFoot(pg[4],B)}</article>`:''}
  ${fill.length?`<article class="bk-page gt" id="bkp5"><div class="gt-sec f"><span>FILL IN THE</span><b>BLANKS</b><span class="gt-hi">${BKI.hp}</span></div>
    <div class="gt-fb"><h4>✎ ${esc(B.en)}</h4>${fill.map((t,n)=>{const p=parts[n],a=p?ids.indexOf(ids[0])+parts.slice(0,n).reduce((s,x)=>s+x.en.length,0):0;
      return `<div class="gt-fp"><i>${n+1}</i><p>${gtvFillHtml(t,n)}</p><div class="gt-fbt">${p?`<button type="button" class="bk-ic" data-bkall="${a}-${a+p.en.length-1}" aria-label="PART ${n+1} 듣기">${BKI.play}</button>`:''}<button type="button" class="bk-ic go" data-bkfc="${n}" aria-label="채점">${BKI.ok}</button></div></div>`}).join('')}</div>
    <div class="bk-answ" data-bkansw="1"><div class="bk-keyh">🔑 <b>ANSWERS</b> <small>눌러서 보기</small></div><ol class="gt-an">
      ${chk.length?`<li><b>Listening check-up</b> ${chk.map((c,n)=>`${n+1}. ${c[1]}`).join('&nbsp; ')}</li>`:''}
      ${cq.length?`<li><b>Comprehension</b> ${cq.map((c,n)=>`${n+1} ${'abcd'[c.a]}`).join('&nbsp; ')}</li>`:''}
      <li><b>Fill in the blanks</b>${fill.map((t,n)=>`<br>${n+1} ${(t.match(/\{\{(.+?)\}\}/g)||[]).map(x=>esc(x.slice(2,-2))).join(' / ')}`).join('')}</li></ol></div>${gtvFoot(pg[5],B)}</article>`:''}
  ${bkSheetHtml(w)}${bkCardSheetHtml(w)}</section>`}
document.addEventListener('click',e=>{const t=e.target.closest&&e.target.closest('[data-bkpk],[data-bkfc]');if(!t||!t.closest('#main'))return;e.preventDefault();
  if(t.dataset.bkpk){const k=t.dataset.bkpk;bkPick[k]=bkPick[k]===t.dataset.v?undefined:t.dataset.v;const box=t.parentNode;
    box.querySelectorAll('[data-bkpk]').forEach(b=>{const v=b.dataset.v,c=bkPick[k];b.classList.toggle('on',c===v);b.classList.remove('ok','bad')});
    const w=weeks.find(x=>x.id===curId),B=w&&BOOK[w.id];if(!B||bkPick[k]==null)return;const n=+k.slice(1),ans=k[0]==='t'?B.check[n][1]:String(B.cq[n].a);
    box.querySelectorAll('[data-bkpk]').forEach(b=>{if(b.dataset.v===ans)b.classList.add('ok');else if(b.dataset.v===bkPick[k])b.classList.add('bad')});
    if(bkPick[k]===ans)celebrateBox(t);return}
  if(t.dataset.bkfc!=null){const n=+t.dataset.bkfc,w=weeks.find(x=>x.id===curId),B=w&&BOOK[w.id];if(!B)return;const as=(B.fill[n].match(/\{\{(.+?)\}\}/g)||[]).map(x=>x.slice(2,-2));
    const nm=x=>String(x||'').toLowerCase().replace(/[’‘]/g,"'").replace(/[^a-z0-9' -]/g,'').trim();
    if(!as.some((_,j)=>nm(bkVal['f'+n+'_'+j]))){toast('빈칸을 먼저 채워 보세요');return}
    bkFill[n]={};as.forEach((a,j)=>{const u=nm(bkVal['f'+n+'_'+j]);if(u)bkFill[n][j]=u===nm(a)});const p=t.closest('.gt-fp');if(p)p.querySelector('p').innerHTML=gtvFillHtml(B.fill[n],n);
    if(as.every((_,j)=>bkFill[n][j]))celebrateBox(p);useCount('check')}});
/* 교재의 단어·숙어·KEY EXPRESSIONS를 누르면 카드의 '자세히'와 똑같은 설명을 아래에서 올라오는 창으로.
   이번 주 카드에 있는 표현이면 카드의 설명(발음·퀴즈·질문 포함)을 그대로 쓰고, 없는 표현은 같은 방식으로 새로 만들어 주차에 저장(모두 함께 씀) */
let bkDet=null;const bkWarm={};
const bkNorm=s=>String(s||'').toLowerCase().replace(/[’‘]/g,"'").replace(/\b(someone's|someone|somebody|something|one's)\b/g,' ').replace(/[~().,!?;:"-]/g,' ').replace(/\s+/g,' ').trim();
const bkKey=t=>'bk'+bkNorm(t).replace(/[^a-z0-9]+/g,'_');
function bkVocLoc(w,t){const n=bkNorm(t);for(let i=0;i<w.sentences.length;i++){const vs=w.sentences[i].vocab||[];for(let j=0;j<vs.length;j++)if(bkNorm(vs[j].t)===n)return {i,j,v:vs[j]}}return null}
function bkCtx(w,B,t){const ws=bkNorm(t).split(' ').filter(x=>x.length>2&&!/^(the|that|to|be|and|off|out|for|with)$/.test(x)),st=x=>x.slice(0,Math.max(3,x.length-2));
  const ko=w.sentences.filter(x=>!x.isTitle).map(x=>x.ko||'');let n=0;
  const L=[...B.enText.flat().map(s=>[bkP(s),ko[n++]||'']),...B.dialogue.map(d=>[bkP(d[1]),d[2]]),...B.patterns.flatMap(p=>p.ex.map(e=>[bkP(e[0]),e[1]])),...B.comp.map(c=>[bkP(c[2]),c[0]]),...(B.tip.ex||[]).map(e=>[bkP(e[0]),e[1]])];
  const f=ws.length&&L.find(([e])=>ws.every(x=>e.toLowerCase().includes(st(x))));
  return f?{en:f[0],ko:f[1]}:{en:`${bkP((B.enText[0]||[B.en])[0]||'')} (교재 ${B.lesson}과 "${B.en}"의 브레인스토밍 단어 '${t}' — 이 주제에서 쓰는 말로 설명)`,ko:`${B.ko} — ${String(B.koText[0]||'').split('. ')[0]}.`}}
function bkLoc(w,t,m){const L=bkVocLoc(w,t);if(L)return {k:L.i+'-'+L.j,d:L.v.detail,t:L.v.t,m:L.v.m,a:L.v.audio||'',L};const k=bkKey(t),vn='v-'+(cleanTerm(t).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')||'x')+'.mp3';return {k,d:(w.bookDet||{})[k],t,m,a:window.__ixHas&&window.__ixHas(vn)?'audio/'+vn:''}}
async function bkGen(w,B,t,m,quiet){const k=bkKey(t);if(detBusy[k]||(w.bookDet||{})[k])return;
  if(!sample||readOnly){if(!quiet){detErr[k]='아직 만들어진 설명이 없습니다.';bkSheetRefresh()}return}
  detBusy[k]=Date.now();delete detErr[k];if(!quiet)bkSheetRefresh();
  try{const c=bkCtx(w,B,t),pr=detPromptOf(c,{t,m});let d=normDet(await sample.json(pr,{modelTier:'default',bg:!!quiet}));
    if(!(d.core||d.usage||d.examples.length))throw{code:'invalid_json'};
    const p=detProbs(d);if(p.length){const d2=normDet(await sample.json(pr+`\n\n[주의] 직전 답에서 다음이 부족했다: ${p.join(', ')}. 이 점을 고쳐 모든 항목을 채워 다시 답한다.`,{modelTier:'default',bg:!!quiet}).catch(()=>({})));if(detProbs(d2).length<p.length)d=d2}
    const cur=weeks.find(x=>x.id===w.id)||w;const bd=Object.assign({},cur.bookDet||{},w.bookDet||{},{[k]:d});w.bookDet=bd;cur.bookDet=bd;
    try{if(db&&canWrite)await db.doc('weeks/'+w.id).update({bookDet:bd})}catch(_){}
  }catch(e){if(!quiet)detErr[k]=e&&e.code==='rate_limited'?'요청이 많습니다. 잠시 후 다시 눌러 주세요.':'설명을 만들지 못했어요. 닫았다가 다시 눌러 주세요.'}
  delete detBusy[k];bkSheetRefresh()}
function bkDetOpen(w,t,m){const B=BOOK[w.id];if(bkLockY==null)bkLockY=window.scrollY;bkDet={t,m};const o=bkLoc(w,t,m);openDet.delete(o.k);render();
  if(o.L){if(needDet(o.L.v)&&!detBusy[o.k])loadDetail(w,o.L.i,o.L.j,o.k)}else if(!o.d)bkGen(w,B,t,m)}
function bkSheetBody(w){const o=bkLoc(w,bkDet.t,bkDet.m);return detHtml(o.d,o.k)}
function bkSheetHtml(w){if(!bkDet)return '';const o=bkLoc(w,bkDet.t,bkDet.m);
  return `<div class="bk-shade" data-bkx="1"></div><div class="bk-sheet" role="dialog" aria-label="${esc(o.t)} 자세히">
    <div class="bk-sh-h"><button type="button" class="vplay" data-t="${esc(o.t)}" data-a="${esc(o.a)}" aria-label="${esc(o.t)} 듣기">🔊</button>
      <div class="bk-sh-t"><b>${esc(o.t)}</b><span>${esc((uiEnOn()&&((w.detEn||{})[o.k]||{}).short)||o.m)}</span></div>
      ${o.L?`<button class="wbstar${wbHas(o.t)?' on':''}" data-wb="${o.k}" aria-pressed="${wbHas(o.t)}" aria-label="내 단어장에 담기">${wbHas(o.t)?'★':'☆'}</button>`:''}
      <button type="button" class="bk-x" data-bkx="1" aria-label="닫기">✕</button></div>
    <div class="bk-sh-b vdet" id="bkSheetB">${detHtml(o.d,o.k)}</div></div>`}
function bkSheetRefresh(){if(!bkDet||!bkOpen)return;const w=weeks.find(x=>x.id===curId),b=$('bkSheetB'),sh=document.querySelector('.bk-sheet');if(!w||!b)return;const st=sh?sh.scrollTop:0;b.innerHTML=bkSheetBody(w);if(sh)sh.scrollTop=st}
/* 이번 주 카드에 없는 교재 표현은 교재를 열면 뒤에서 미리 하나씩 만들어 둠 (한 번 만들면 모두 함께 씀) */
async function bkPrewarm(w,B){if(bkWarm[w.id]||!sample||readOnly)return;bkWarm[w.id]=1;
  const L=[...B.keys,...B.dkeys,...B.brain,...(B.tip.w?[[B.tip.w,B.tip.sub]]:[])];for(const [t,m] of L){if(!bkOpen)break;if(bkVocLoc(w,t)||(w.bookDet||{})[bkKey(t)])continue;await bkGen(w,B,t,m,true)}}
{const _rc=renderCard;renderCard=function(i){_rc(i);bkSheetRefresh();if(bkCard===i&&Date.now()-bkResAt<4000)bkShowRes()}}
/* 문장 카드 창에서 채점을 누르면: 키보드가 내려가며 창 높이가 바뀌어도 채점 결과가 보이는 자리로 (창 맨 위로 튀지 않게) */
var bkResAt=0;
document.addEventListener('pointerdown',e=>{if(e.target.closest&&e.target.closest('.bk-sheet .wr-check'))bkResAt=Date.now()},true);
document.addEventListener('click',e=>{if(e.target.closest&&e.target.closest('.bk-sheet .wr-check')){bkResAt=Date.now();setTimeout(bkShowRes,60)}},true);
function bkShowRes(){const go=()=>{const sh=document.querySelector('.bk-sheet'),res=sh&&sh.querySelector('#bkCardSlot .wr-res'),ta=sh&&sh.querySelector('#bkCardSlot .wr textarea');if(!sh||!(res||ta))return;
  const b=sh.getBoundingClientRect(),vv=window.visualViewport,vb=vv?vv.height+vv.offsetTop:innerHeight,bot=Math.min(b.bottom,vb)-12,head=(sh.querySelector('.bk-sh-h')||{}).offsetHeight||0,top=b.top+head+8;
  const first=(ta||res).getBoundingClientRect(),last=(res||ta).getBoundingClientRect();
  let d=0;if(last.bottom>bot)d=last.bottom-bot;if(first.top-d<top)d=first.top-top;if(Math.abs(d)>2)sh.scrollTop+=d};
  [0,120,350,700,1100].forEach(ms=>setTimeout(go,ms))}
/* 창 안의 '▲ 접기'는 창 닫기로 */
document.addEventListener('click',e=>{const t=e.target.closest&&e.target.closest('.bk-sheet .vfold');if(!t)return;e.stopPropagation();e.preventDefault();bkDet=null;render()},true);
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&bkDet){bkDet=null;render()}});
/* 074 스피치: 한글 본문을 문장마다 누르면, 그 문장의 학습 카드(가린 영어·해석·단어·숙어·듣기·말하기·써보기·영어 보기)가 아래에서 올라옴.
   카드 목록의 진짜 카드를 창 안으로 옮겨 쓰므로 모든 기능이 카드와 똑같이 동작 */
let bkCard=null;
const bkKoSplit=t=>String(t).split(/(?<=[.!?])\s+(?=\S)/).filter(Boolean);
const bkSentIdx=w=>w.sentences.map((s,i)=>s.isTitle?-1:i).filter(i=>i>=0);
function bkKoHtml(w,B){const ids=bkSentIdx(w);let k=0;
  return B.koText.map((p,pi)=>`<p class="bk-kp">${bkKoSplit(p).map((s,j)=>{const i=ids[k];k+=Math.max(1,+(((B.koMap||[])[pi]||[])[j])||1);return i==null?esc(s):`<span class="bk-ks${(bkCard===i||kpgLast===i)?' on':''}" role="button" tabindex="0" data-bkcard="${i}">${esc(s)}</span>`}).join(' ')}</p>`).join('')}
function bkCardSheetHtml(w){if(bkCard==null)return '';const ids=bkSentIdx(w),n=ids.indexOf(bkCard);if(n<0)return '';
  const nav=(d,lbl,arw)=>{const x=ids[n+d];return `<button type="button" class="bk-cnav" ${x==null?'disabled':`data-bkcard="${x}"`} aria-label="${lbl}">${arw}</button>`};
  return `<div class="bk-shade" data-bkcx="1"></div><div class="bk-sheet bk-csheet" role="dialog" aria-label="문장 ${n+1} 카드">
    <div class="bk-sh-h">${nav(-1,'이전 문장','‹')}<div class="bk-sh-t"><b>문장 ${n+1} <small>/ ${ids.length}</small></b><span>한글을 보고 영어로 말해 보세요</span></div>${nav(1,'다음 문장','›')}<button type="button" class="bk-x" data-bkcx="1" aria-label="닫기">✕</button></div>
    <ol class="bk-cslot" id="bkCardSlot"></ol></div>`}
/* 문장 카드 창을 열고 닫을 때 그 카드의 단어·숙어와 '자세히'는 접어 둠 (다시 들어가면 항상 닫힌 상태) */
function bkVocClose(i){if(i==null)return;openVoc.delete(i);[...openDet].forEach(k=>{if(+String(k).split('-')[0]===i)openDet.delete(k)})}
function bkCardMount(){if(bkCard==null)return;const m=$('main');if(!m)return;const slot=m.querySelector('#bkCardSlot'),c=m.querySelector('#list>#c'+bkCard);if(slot&&c&&c.parentNode!==slot){slot.innerHTML='';slot.appendChild(c)}}
/* 창이 떠 있는 동안 뒤 교재 화면 위치를 고정하고, 닫으면 보던 자리 그대로 */
/* 교재 본문 이어 듣기 상태 */
const bkAll={tok:0,key:''};
const BK_STOP='<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2.2" fill="currentColor"/></svg>';
function bkAllBtn(key,on){document.querySelectorAll(`[data-bkall="${key}"]`).forEach(b=>{if(on&&!b.classList.contains('playing')){b._h=b.innerHTML;b.innerHTML=b.innerHTML.replace(/<svg[\s\S]*?<\/svg>/,BK_STOP).replace('전체 듣기','멈춤');b.classList.add('playing');b.setAttribute('aria-label','멈춤')}
  else if(!on&&b.classList.contains('playing')){b.innerHTML=b._h||b.innerHTML;b.classList.remove('playing');b.setAttribute('aria-label','듣기')}})}
function bkAllStop(){const k=bkAll.key;bkAll.tok=0;bkAll.key='';try{stop()}catch(_){}document.querySelectorAll('.bk-s.on').forEach(x=>x.classList.remove('on'));if(k)bkAllBtn(k,false)}
/* 읽는 문장이 화면 위(고정 목차 아래)나 아래쪽 1/4로 나가면 부드럽게 따라감 — 화면 안에 있으면 움직이지 않음 */
function bkFollow(el){try{if(handsRecent())return;const nav=document.querySelector('.bk-nav'),top=(nav?nav.getBoundingClientRect().bottom:0)+16,r=el.getBoundingClientRect(),H=(window.visualViewport||{}).height||innerHeight;
  if(r.top<top||r.bottom>H*.78)window.scrollTo({top:window.scrollY+r.top-Math.max(top,H*.3),behavior:'smooth'})}catch(_){}}
const BK_SIDE_MQ={matches:false};   /* 아이패드 가로 나란히 보기는 끔 — 가로도 세로처럼 카드를 좌우 가득 (다시 켜려면 미디어 조건으로 되돌림) */
const bkSide=()=>BK_SIDE_MQ.matches&&bkOpen&&bkCard!=null&&!bkDet&&!bkUpOpen();   /* 아이패드 가로: 문장 카드를 교재 옆에 두고 교재는 계속 스크롤 */
let bkLockY=null;
/* 아이패드·아이폰: 창이 떠 있는 동안 뒤 화면(body)을 제자리에 '고정'
   — 키보드로 쓸 때 사파리가 커서를 보이게 하려고 화면을 밀고, 앱이 되돌리며 서로 싸우던(화면이 위아래로 들썩이던) 문제를 없앰 */
const IS_IOS=/iP(hone|ad|od)/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
let bkLockedY=null;
function bkBodyLock(on,y){const b=document.body,R=document.documentElement;if(!b)return;
  if(on&&bkLockedY==null){bkLockedY=y||0;b.style.position='fixed';b.style.top=(-bkLockedY)+'px';b.style.left='0';b.style.right='0';b.style.width='100%';R.classList.add('bk-locked')}
  else if(!on&&bkLockedY!=null){const yy=bkLockedY;bkLockedY=null;b.style.position=b.style.top=b.style.left=b.style.right=b.style.width='';R.classList.remove('bk-locked');window.scrollTo(0,yy)}}
let bkWasSide=false;
{const _r=render;render=function(){const sheet=bkCard!=null||(bkOpen&&!!bkDet)||bkUpOpen();if((sheet&&(bkLockY==null||bkSide()))||bkWasSide)bkLockY=window.scrollY;bkWasSide=sheet&&bkSide();const y=bkLockY;
  /* 창이 이미 떠 있는 채로 화면을 다시 그릴 때: 올라오는 효과를 다시 틀지 않고, 창 안 스크롤 위치도 그대로(아이패드에서 창이 들썩이던 원인) */
  const old=document.querySelector('.bk-sheet'),oldKey=old&&old.getAttribute('aria-label'),oldTop=old?old.scrollTop:0;
  const x=_r.apply(this,arguments);try{bkCardMount()}catch(_){}
  const nw=document.querySelector('.bk-sheet');if(old&&nw){nw.classList.add('still');const sh=document.querySelector('.bk-shade');if(sh)sh.classList.add('still');if(nw.getAttribute('aria-label')===oldKey)nw.scrollTop=oldTop}
  if(bkPendA&&bkOpen){const a=bkPendA,el=a.id?document.getElementById(a.id):null;if(el||!a.id){bkPendA=null;setTimeout(()=>scrollToAnchor(a),0)}}
  if(IS_IOS){const lockNow=sheet&&!bkSide();if(lockNow){bkBodyLock(true,y);return x}if(bkLockedY!=null){bkBodyLock(false);if(!sheet)bkLockY=null;return x}}
  if(y!=null&&(bkOpen||bkUpOpen()||sheet===false||bkCard!=null)){window.scrollTo(0,y);if(!sheet)bkLockY=null}else bkLockY=null;return x}}
/* 아이패드 가로: 문장 카드가 교재 옆에 붙거나 떨어질 때 교재 폭이 바뀌어도, 누른 문장(또는 보던 쪽)이 화면의 같은 자리에 그대로 있게 */
let bkLastSideCard=null;
const bkSideDom=()=>BK_SIDE_MQ.matches&&!!document.querySelector('#main .bk-sheet.bk-csheet');   /* 화면에 실제로 나란히 보기가 그려져 있는지 */
{const _r2=render;render=function(){const before=bkSideDom(),card=bkCard!=null?bkCard:bkLastSideCard;let sel=null,top0=0;
  if(BK_SIDE_MQ.matches&&bkOpen){let el=card!=null&&document.querySelector(`#main .bk-ks[data-bkcard="${card}"]`);
    if(el){const r=el.getBoundingClientRect();if(r.bottom<0||r.top>innerHeight)el=null}
    if(!el)el=[...document.querySelectorAll('#main .bk-page')].find(e=>e.getBoundingClientRect().bottom>60);
    if(el){sel=el.matches('.bk-ks')?`#main .bk-ks[data-bkcard="${el.dataset.bkcard}"]`:'#'+el.id;top0=el.getBoundingClientRect().top}}
  const x=_r2.apply(this,arguments);const after=bkSideDom();if(after)bkLastSideCard=bkCard;else if(before)bkLastSideCard=null;
  if(sel&&before!==after){const el=document.querySelector(sel);if(el){const d=el.getBoundingClientRect().top-top0;if(Math.abs(d)>2){window.scrollBy(0,d);if(bkLockY!=null&&after)bkLockY=window.scrollY}}}
  return x}}
const bkSheetOn=()=>bkLockY!=null&&(bkCard!=null||(bkOpen&&bkDet)||bkUpOpen())&&!bkSide();
/* 창 머리 높이를 재 두고(--bkhh) 문장 카드의 버튼 줄(듣기·말하기·써보기, 쓰는 중엔 지우기·채점)을 그 바로 아래에 붙여 둠
   — 키보드가 올라와 창이 좁아지고 쓰는 칸 쪽으로 넘어가도 버튼이 위로 잘려 안 보이던 문제 */
const bkHeadRO=window.ResizeObserver?new ResizeObserver(()=>bkHeadVar()):null;
function bkHeadVar(){const sh=document.querySelector('#main .bk-sheet'),h=sh&&sh.querySelector('.bk-sh-h');if(!sh||!h)return;const v=h.offsetHeight+'px';if(sh.style.getPropertyValue('--bkhh')!==v)sh.style.setProperty('--bkhh',v)}
{const _r4=render;render=function(){const x=_r4.apply(this,arguments);if(document.getElementById('main__real'))return x;   /* 카드 하나만 다시 그리는 중(임시 화면)에는 건너뜀 */
  try{bkHeadVar();const h=document.querySelector('#main .bk-sheet .bk-sh-h');if(bkHeadRO&&h){bkHeadRO.disconnect();bkHeadRO.observe(h)}}catch(_){}return x}}
/* 앱 화면(교재 아님): 한글 글의 문장을 누르면 그 문장 카드 페이지로, 위 줄의 ‹ 전체 글 · ‹ › 로 돌아가기·넘기기 */
let bkCardW=null;
document.addEventListener('click',e=>{const t=e.target.closest&&e.target.closest('[data-bkcard],[data-kpg],[data-kpgx]');if(!t||!t.closest('#main'))return;   /* 교재 화면의 한글 문장도 페이지로 */
  e.preventDefault();e.stopImmediatePropagation();
  if(t.dataset.kpgx){kpgExit(true);return}
  const i=+(t.dataset.kpg!=null?t.dataset.kpg:t.dataset.bkcard);if(i>=0)kpgOpen(i,t.dataset.kpg==null)},true);
/* 다른 주차로 가면 떠 있던 문장 카드 창·페이지는 닫음 */
{const _r3=render;render=function(){if(bkCard!=null&&bkCardW!=null&&bkCardW!==curId)bkCard=null;if(kpgCard!=null&&kpgW!==curId)kpgCard=null;return _r3.apply(this,arguments)}}
let bkSnapT=0;addEventListener('scroll',()=>{if(bkLockedY!=null||!bkSheetOn()||Math.abs(window.scrollY-bkLockY)<=2)return;clearTimeout(bkSnapT);bkSnapT=setTimeout(()=>{if(bkSheetOn()&&Math.abs(window.scrollY-bkLockY)>2)window.scrollTo(0,bkLockY)},180)},{passive:true});
/* 창이 떠 있을 때 뒤 화면이 손가락에 끌려 움직이지 않게(아이패드·아이폰): 창 바깥을 끌거나, 창 안이 더 움직일 곳이 없을 때의 끌기만 막음.
   애플 펜슬 손글씨(stylus)와 창 안 스크롤·쓰기 칸 스크롤은 그대로 */
{let y0=0,x0=0,tgt=null;
 document.addEventListener('touchstart',e=>{if(!bkSheetOn())return;const t=e.touches[0];y0=t?t.clientY:0;x0=t?t.clientX:0;tgt=e.target},{passive:true});
 document.addEventListener('touchmove',e=>{if(!bkSheetOn()||e.touches.length!==1)return;const t=e.touches[0];if(t.touchType==='stylus')return;
   const sh=document.querySelector('.bk-sheet');if(!sh)return;const dy=t.clientY-y0,dx=t.clientX-x0;
   let el=tgt&&tgt.nodeType===1?tgt:null;if(!el||!sh.contains(el)){e.preventDefault();return}
   if(Math.abs(dx)>Math.abs(dy))return;   /* 옆으로 넘기는 건 그대로 */
   for(;el&&el!==document.body;el=el.parentElement){const cs=getComputedStyle(el);if(/(auto|scroll)/.test(cs.overflowY)&&el.scrollHeight>el.clientHeight+1){
       const atTop=el.scrollTop<=0,atBot=el.scrollTop+el.clientHeight>=el.scrollHeight-1;if((dy>0&&!atTop)||(dy<0&&!atBot))return}
     if(el===sh)break}
   e.preventDefault()},{passive:false})}
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&kpgCard!=null){kpgExit(true);return}if(e.key==='Escape'&&bkCard!=null){bkCard=null;render()}else if(e.key==='Enter'&&e.target&&e.target.dataset&&e.target.dataset.bkcard!=null){e.target.click()}});
/* ---------- 📷 교재 사진 올리기: 교재 6쪽 사진 → AI가 쪽마다 글을 그대로 옮김 → 이 주차의 '교재 그대로 보기'로 저장 (모두 함께 봄) ---------- */
function bkFix(d){const B=Object.assign({},d||{}),A=x=>Array.isArray(x)?x:[];
  if(B.type==='gtv'){const ps=A(B.parts).filter(p=>p&&A(p.en).length),seen={};B.parts=ps;B.enText=ps.map(p=>A(p.en));B.koText=ps.map(p=>A(p.ko).join(' '));B.keys=[...ps.flatMap(p=>A(p.keys)),...A(B.preview)].filter(x=>Array.isArray(x)&&x[0]&&!seen[bkNorm(x[0])]&&(seen[bkNorm(x[0])]=1));B.day=B.day||'Fri.'}
  B.brain=A(B.brain).filter(x=>Array.isArray(x)&&x[0]);B.koText=A(B.koText).filter(Boolean);B.enText=A(B.enText).map(p=>A(p).filter(Boolean)).filter(p=>p.length);
  B.keys=A(B.keys).filter(x=>Array.isArray(x)&&x[0]);B.dkeys=A(B.dkeys).filter(x=>Array.isArray(x)&&x[0]);B.questions=A(B.questions).filter(Boolean);
  B.patterns=A(B.patterns).filter(p=>p&&p.p).map(p=>({p:p.p,ko:p.ko||'',q:Object.assign({ko:'',pre:'',blank:'',post:''},p.q||{}),ex:A(p.ex).filter(x=>Array.isArray(x)&&x[0])}));
  B.dialogue=A(B.dialogue).filter(x=>Array.isArray(x)&&x[1]).map(x=>[/B/i.test(x[0])?'B':'A',x[1],x[2]||'']);
  B.comp=A(B.comp).filter(x=>Array.isArray(x)&&x[0]).map(x=>[x[0],x[1]||'',x[2]||'',x[3]||'']);
  B.tip=Object.assign({w:'',sub:'',body:'',ex:[]},B.tip||{});B.tip.ex=A(B.tip.ex).filter(x=>Array.isArray(x)&&x[0]);
  B.pages=A(B.pages).concat([0,0,0,0,0,0]).slice(0,6);B.lesson=B.lesson||'';B.ko=B.ko||'';B.en=B.en||'';B.src=B.src||'';B.day=B.day||'Mon.';
  if(!A(B.brainG).length){const n=B.brain.length,a=Math.round(n*.3);B.brainG=n>=6?[a,n-2*a,a]:[n]}return B}
const bkCanUp=()=>!readOnly&&canWrite&&!!sample;
let bkUp=null;   // {files:[{url,b64}], busy, step, total, err, done, wid(주차), shut(창 닫고 뒤에서 읽는 중), res(쪽별 결과), errs, hold(주차와 달라 보여 확인 기다리는 교재)}
function bkUpOpen(){return !!bkUp&&!bkUp.shut}   /* 교재 사진 창이 떠 있는지 — 창을 닫고 뒤에서 읽는 중이면 false */
/* 교재 읽기는 창을 닫아도 계속: 창을 닫으면 교재 바에 '읽는 중 n/6'만 보이고 다 되면 알림.
   앱을 닫았다 다시 열어도 이 기기에 남겨 둔 사진과 이미 읽은 쪽으로 이어서 읽음 (하루 안) */
const bkIdb=(()=>{let p=null;const open=()=>p||(p=new Promise((ok,no)=>{try{const r=indexedDB.open('ipt-book',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)}catch(e){no(e)}}));
  const tx=(m,f)=>open().then(d=>new Promise((ok,no)=>{const x=d.transaction('kv',m),q=f(x.objectStore('kv'));x.oncomplete=()=>ok(q&&q.result);x.onerror=()=>no(x.error)}));
  return{get:k=>tx('readonly',s=>s.get(k)).catch(()=>null),set:(k,v)=>tx('readwrite',s=>s.put(v,k)).catch(()=>{}),del:k=>tx('readwrite',s=>s.delete(k)).catch(()=>{})}})();
bkIdb.del('hold');   /* v320 '넣기 전에 확인'에서 남겨 둔 교재는 지움 — 이제 다른 과는 다음 주차로 저절로 들어감 */
/* 읽은 교재가 이 주차와 같은 과인지: 1 같음 · 0 다름(예: 07과 교재를 01과 주차에 올림) · -1 알 수 없음(제목이 없거나 한글·영어라 비교할 게 없음)
   교재의 영어·한글 제목을 주차 이름·첫 줄 제목과 같은 글자(영어는 영어끼리, 한글은 한글끼리)로만 비교 */
function bkMatch(B,w){const n=s=>String(s||'').toLowerCase().replace(/\*\*/g,'').replace(/[^a-z0-9가-힣]+/g,' ').trim(),ko=s=>/[가-힣]/.test(s);
  const tt=((w&&w.sentences)||[]).find(x=>x.isTitle),bt=[B&&B.en,B&&B.ko].map(n).filter(x=>x.length>=4),wt=[w&&w.title!=='제목 없음'?w.title:'',tt&&tt.en].map(n).filter(x=>x.length>=4);
  const sim=(a,b)=>{const s=a.length<b.length?a:b,l=s===a?b:a;if(s.length>=8&&l.includes(s))return 1;
    const A=new Set(a.split(' ').filter(x=>x.length>2)),W=[...new Set(b.split(' ').filter(x=>x.length>2))];return A.size&&W.length?W.filter(x=>A.has(x)).length/Math.max(A.size,W.length):0};
  let any=0;for(const a of bt)for(const b of wt){if(ko(a)!==ko(b))continue;any=1;if(sim(a,b)>=0.5)return 1}return any?0:-1}
const bkSatTxt=d=>`${d.getMonth()+1}/${d.getDate()}(토)`;
/* 다른 과 교재를 넣을 주차: 같은 과 주차가 있으면 그 주차(hit), 없으면 가장 늦은 주차의 다음 토요일(오늘 이후 첫 토요일보다 이르지 않게), 그 날짜가 차 있으면 그다음 빈 토요일 */
function bkTarget(B,prog){const ws=allWeeks.filter(x=>progOf(x)===prog);
  const hit=B?ws.filter(x=>bkMatch(B,x)===1).sort((a,b)=>a.id<b.id?1:-1)[0]:null;
  let last=null;ws.forEach(x=>{const s=addDays(parse(x.monday||x.id),5);if(!last||s>last)last=s});
  const t=today();let sat=addDays(t,(6-t.getDay()+7)%7||7);if(last&&addDays(last,7)>sat)sat=addDays(last,7);
  const idOf=s=>ymd(addDays(s,prog==='gtv'?-6:-5));
  for(let k=0;k<80&&allWeeks.some(x=>x.id===idOf(sat));k++)sat=addDays(sat,7);
  return {hit:hit||null,sat,mon:ymd(addDays(sat,-5)),wid:idOf(sat)}}
/* 창을 닫은 채 끝나면 화면 전체를 다시 그림 — 쓰는 중이면 다 쓴 뒤에 */
function bkRerender(){const a=document.activeElement;if(a&&/^(TEXTAREA|INPUT)$/.test(a.tagName)&&a.closest('#main')){a.addEventListener('blur',()=>setTimeout(bkRerender,60),{once:true});return}render()}
/* 읽은 쪽 수가 바뀔 때: 창이 떠 있으면 창을, 닫혀 있으면 교재 바의 작은 표시만 바꿈 (공부 중인 화면은 다시 그리지 않음) */
function bkUpPaint(){const U=bkUp;if(!U)return;if(!U.shut){render();return}document.querySelectorAll('.bk-upmini b').forEach(b=>b.textContent=`${Math.min(U.step,U.total)}/${U.total}`)}
/* 교재 바 아래 작은 표시: 뒤에서 읽는 중 · 확인 필요 · 실패 — 누르면 창을 다시 엶 */
function bkUpMini(w){const a=bkAutoMini(w),U=bkUp;if(!U||!U.shut||U.wid!==w.id)return a;
  if(U.busy)return a+`<button type="button" class="bk-upmini" data-bkupshow="1"><i aria-hidden="true"></i>📷 교재 읽는 중 <b>${Math.min(U.step,U.total)}/${U.total}</b><small>창을 닫아도 계속돼요</small></button>`;
  if(U.err)return a+`<button type="button" class="bk-upmini warn" data-bkupshow="1">⚠️ 교재를 읽지 못했어요<small>눌러서 다시</small></button>`;return a}
const BK_KINDS=['cover','speech','passage','pattern','dialogue','composition'];
const BK_PROMPT=`이 사진은 EBS 라디오 교재 「입이 트이는 영어(입트영)」의 한 쪽(또는 펼친 두 쪽)이다. 사진 속 글을 한 글자도 바꾸거나 줄이지 말고 그대로 옮겨, 아래 모양의 JSON 하나로 답한다. 안 보이는 항목은 빈 값으로 둔다. 교재에서 굵게 인쇄된 표현은 **로 감싼다. 사진이 두 쪽이면 pages에 두 개를 넣는다.
{"pages":[{"no":쪽 번호 숫자(예 75),"kind":"cover|speech|passage|pattern|dialogue|composition", …kind별 항목}]}
kind별 항목:
- cover (큰 과 번호·한글 제목·영어 제목·BRAINSTORMING): "lesson":"과 번호 숫자","day":"강조된 요일(예 Mon.)","ko":"한글 제목","src":"「」 안의 출처 문장","en":"영어 제목","week":"예 Third WEEK","brain":[["영어 단어","뜻"],…]
- speech (Speech Practice 노트의 한글 글·STUDY GROUP QUESTIONS): "ko":"노트 제목","koText":["문단1 전체","문단2 전체",…],"questions":["영어 질문1",…]
- passage (영어 본문 상자·KEY EXPRESSIONS): "en":"본문 제목","enText":[["1문단 1문장","1문단 2문장",…],["2문단 1문장",…]] (문장마다 나눔),"keys":[["표현","뜻"],…]
- pattern (Pattern Practice ①②③): "patterns":[{"p":"패턴 표현","ko":"패턴 뜻","q":{"ko":"빈칸 문제 위의 한국어","pre":"빈칸 앞 영어","blank":"빈칸 정답(패턴 표현을 문장에 맞게 바꾼 말)","post":"빈칸 뒤 영어(마침표 포함)"},"ex":[["예문(패턴 부분은 **)","예문 위의 한국어"],…]}]
- dialogue (Dialogue Practice): "dialogue":[["A 또는 B","영어 대사(굵은 표현은 **)","아래 한국어 대화의 같은 순서 줄"],…],"dkeys":[["표현","뜻"],…]
- composition (Composition Practice·VOCABULARY TIPS·ANSWERS): "comp":[["한국어 문장","괄호 속 힌트","ANSWERS의 같은 번호 영어 정답"],…],"tip":{"w":"단어","sub":"단어 아래 부제","body":"설명 본문","ex":[["영어 예문(그 단어는 **)","해석"],…]}`;
function bkUpHtml(w){if(!bkUpOpen()||(bkUp.wid&&bkUp.wid!==w.id))return '';const U=bkUp,f=U.files;
  const body=U.auto?bkAutoBody():U.busy?`<div class="bk-upprog"><b>교재를 읽는 중… ${U.step}/${U.total}</b><div class="bk-upbar"><i style="width:${Math.round(100*U.step/Math.max(1,U.total))}%"></i></div><small>쪽마다 10~30초 걸려요. 창을 닫아도 계속 읽고, 다 되면 알려 드려요.</small></div><button type="button" class="bk-upno" data-bkupx="1">창 닫고 계속 공부하기</button>`
   :U.done?`<div class="bk-upok">✅ 교재 보기를 만들었어요</div><button type="button" class="bk-upgo" data-bkupx="open">📘 교재 그대로 보기 열기</button>`
   :`<p class="bk-uptxt">교재 한 과의 <b>6쪽(브레인스토밍 ~ 영작·정답)</b>을 찍어 올려 주세요. 순서는 상관없고, 두 쪽을 펼쳐 한 장에 찍어도 됩니다. 위에서 평평하게, 글자가 잘리지 않게 찍으면 가장 정확해요.</p>
     <div class="bk-upgrid">${f.map((x,i)=>`<div class="bk-upth"><img src="${x.url}" alt="사진 ${i+1}"><button type="button" data-bkuprm="${i}" aria-label="사진 빼기">✕</button></div>`).join('')}
       <label class="bk-upadd">＋<span>사진 고르기</span><input type="file" id="bkUpIn" accept="image/*" multiple hidden></label></div>
     ${U.err?`<p class="bk-uperr">${esc(U.err)}</p>`:''}
     <button type="button" class="bk-upgo" data-bkupgo="1" ${f.length?'':'disabled'}>교재 만들기${f.length?` (${f.length}장)`:''}</button>
     <small class="bk-upnote">같은 과면 이 주차${BOOK[w.id]?' 교재 보기를 새로 바꾸고':'에 넣고'}, 다른 과면 <b>${bkSatTxt(bkTarget(null,progOf(w)).sat)} 주차</b>로 새로 만들어요.</small>`;
  const hd=U.auto?[bkAuto&&bkAuto.kind==='attach'?'📘 같은 과 주차에 넣기':'📘 다음 주차 만들기',bkAuto?bkLessonTxt(bkAuto.B):'']:['📷 교재 사진 올리기',w.title||w.id];
  return `<div class="bk-shade" data-bkupx="1"></div><div class="bk-sheet bk-upsheet" role="dialog" aria-label="${hd[0].slice(2)}"><div class="bk-sh-h"><div class="bk-sh-t"><b>${hd[0]}</b><span>${esc(hd[1])}</span></div><button type="button" class="bk-x" data-bkupx="1" aria-label="닫기">✕</button></div><div class="bk-upbody">${body}</div></div>`}
/* 사진을 긴 쪽 1800px JPEG로 줄여 보냄 (글자는 또렷, 크기는 장당 0.3~0.7MB) */
function bkShrink(file){return new Promise((ok,no)=>{const u=URL.createObjectURL(file),im=new Image();im.onload=()=>{const s=Math.min(1,1800/Math.max(im.width,im.height)),c=document.createElement('canvas');c.width=Math.round(im.width*s);c.height=Math.round(im.height*s);
  c.getContext('2d').drawImage(im,0,0,c.width,c.height);URL.revokeObjectURL(u);const d=c.toDataURL('image/jpeg',.86);ok({url:d,b64:d.split(',')[1]})};im.onerror=()=>{URL.revokeObjectURL(u);no(new Error('이미지를 열 수 없어요'))};im.src=u})}
document.addEventListener('change',async e=>{const t=e.target;if(!t||t.id!=='bkUpIn'||!bkUp)return;const fs=[...(t.files||[])].slice(0,12);bkUp.err='';
  for(const f of fs){try{bkUp.files.push(await bkShrink(f))}catch(x){bkUp.err=x.message}}bkUp.files=bkUp.files.slice(0,12);render()});
function bkMerge(res){const B={pages:[0,0,0,0,0,0]};const put=(k,v)=>{if(v==null||v===''||(Array.isArray(v)&&!v.length))return;if(Array.isArray(B[k])&&Array.isArray(v))B[k]=B[k].concat(v);else if(B[k]==null||B[k]==='')B[k]=v};
  res.flatMap(r=>Array.isArray(r&&r.pages)?r.pages:r&&r.kind?[r]:[]).forEach(p=>{const ki=BK_KINDS.indexOf(String(p.kind||'').toLowerCase());if(ki<0)return;const no=parseInt(p.no,10);if(no>0&&!B.pages[ki])B.pages[ki]=no;
    if(ki===0){['lesson','day','src','week','en'].forEach(k=>put(k,p[k]!=null?String(p[k]):''));put('ko',p.ko);put('brain',p.brain)}
    if(ki===1){put('ko',p.ko);put('koText',p.koText);put('questions',p.questions)}
    if(ki===2){put('en',p.en);put('enText',p.enText);put('keys',p.keys)}
    if(ki===3)put('patterns',p.patterns);
    if(ki===4){put('dialogue',p.dialogue);put('dkeys',p.dkeys)}
    if(ki===5){put('comp',p.comp);if(p.tip&&p.tip.w&&!B.tip)B.tip=p.tip}});
  /* 쪽 번호가 일부만 읽히면 앞뒤 쪽에서 채움 (교재는 6쪽 연속) */
  const k0=B.pages.findIndex(n=>n>0);if(k0>=0)B.pages=B.pages.map((n,i)=>n||B.pages[k0]-k0+i);
  B.comp=(B.comp||[]).map(c=>[c[0],c[1]||'',String(c[2]||'').replace(/\*\*/g,''),c[2]||'']);
  return bkFix(B)}
async function bkUpRun(w,resume){const U=bkUp;U.busy=1;U.err='';U.wid=w.id;U.total=U.files.length;U.res=U.res||{};U.errs=[];U.step=Object.keys(U.res).length;bkUpPaint();
  if(!resume){bkIdb.set('job',{wid:w.id,at:Date.now(),files:U.files.map(f=>f.b64)});bkIdb.set('jobres',{wid:w.id,res:{}})}
  const q=U.files.map((x,i)=>i).filter(i=>!(i in U.res));
  const one=async i=>{try{U.res[i]=await sample.vision(BK_PROMPT,[{mime:'image/jpeg',data:U.files[i].b64}],{limit:170000});
      bkIdb.set('jobres',{wid:w.id,res:U.res})}catch(e){U.errs.push(e)}finally{U.step++;bkUpPaint()}};
  await Promise.all([0,1].map(async()=>{while(q.length)await one(q.shift())}));
  const B=bkMerge(Object.keys(U.res).sort((a,b)=>a-b).map(k=>U.res[k]));U.busy=0;
  if(!B.enText.length&&!B.koText.length&&!B.patterns.length&&!B.dialogue.length){const e=U.errs[0]||{};bkIdb.del('job');bkIdb.del('jobres');
    const m=String(e.message||e.code||'');
    U.err=/unknown_fn/.test(m)?'서버에 사진 읽기 기능이 아직 없어요. 관리자가 Apps Script를 새 버전으로 배포하면 됩니다.':e.code==='rate_limited'||/rate_limited/.test(m)?'오늘 AI 사용량이 많아요. 잠시 후 다시 해 주세요.'
      :e.code==='network'||/timeout|network|Failed to fetch/i.test(m)?`AI 서버가 제시간에 답하지 않았어요(${U.errs.length}장). 인터넷을 확인하고 잠시 후 다시 해 주세요.`
      :/busy|overloaded|upstream/i.test(m)?'AI 서버가 붐벼서 읽지 못했어요. 잠시 후 다시 해 주세요.':/image_too_large/.test(m)?'사진이 너무 커요. 다시 골라 주세요.'
      :`교재 글을 읽지 못했어요. 사진을 더 밝고 평평하게 찍어 다시 올려 주세요.${m?' ('+m.slice(0,40)+')':''}`;bkUpEnd('fail');return}
  bkIdb.del('job');bkIdb.del('jobres');
  if(bkMatch(B,w)===0){U.auto=1;U.busy=0;if(U.shut)bkUp=null;bkAutoGo(B,{prog:progOf(w)});return}   /* 이 주차와 다른 과 → 같은 과 주차에, 없으면 다음 주차를 저절로 만들어 넣음 (이 주차 교재는 그대로) */
  await bkUpSave(w,B)}
/* 창을 닫고 공부하는 중이면, 쓰기 칸에서 손을 뗀 뒤에 저장 (저장하면 화면을 다시 그려서 쓰던 칸이 닫히지 않게) */
async function bkIdle(){for(let n=0;n<600;n++){const a=document.activeElement;if(!(!bkUpOpen()&&a&&/^(TEXTAREA|INPUT)$/.test(a.tagName)&&a.type!=='file'&&a.closest('#main')))return;await new Promise(ok=>a.addEventListener('blur',()=>setTimeout(ok,300),{once:true}))}}
async function bkUpSave(w,B){const U=bkUp||{};B=Object.assign({},B);delete B.__src;const save=JSON.parse(JSON.stringify(B));await bkIdle();
  try{await db.doc('weeks/'+w.id).update({book:save})}catch(e){U.err='교재는 다 읽었는데 저장하지 못했어요. '+saveErrText(e);bkUpEnd('fail');return}
  const cur=weeks.find(x=>x.id===w.id)||w;cur.book=save;w.book=save;BOOK[w.id]=bkFix(save);BOOK[w.id].__src=save;delete bkWarm[w.id];U.done=1;useCount('bookup');
  if(U.errs&&U.errs.length)toast(`${U.total}장 중 ${U.errs.length}장은 읽지 못했어요 — 빠진 쪽은 다시 올리면 채워져요`);bkUpEnd('done')}
/* 끝났을 때: 창이 떠 있으면 창에 결과, 창을 닫았으면 알림과 교재 바 표시 */
function bkUpEnd(kind){const U=bkUp;if(!U)return;if(!U.shut){render();return}const w=weeks.find(x=>x.id===U.wid)||{};
  if(kind==='done'){bkUp=null;setTimeout(()=>toast(`✅ '${w.title||''}' 교재 보기를 만들었어요`),U.errs&&U.errs.length?3200:0)}
  else toast('⚠️ '+U.err);
  bkRerender()}
/* 📘 이 주차와 다른 과 교재 → 같은 과 주차에 넣고, 없으면 다음 주차를 저절로 만듦
   교재 영어 본문으로 지문을 만들고 해석·단어를 정리해 교재 보기와 함께 저장 (창을 닫아도 계속, 앱을 닫았다 열면 이어서)
   다른 주차에 잘못 들어간 교재(srcId)는 제 주차로 옮긴 뒤 그 주차에서 빼서 원래 교재가 다시 보이게 */
let bkAuto=null,bkAutoQ=Promise.resolve();
const bkTitleOf=B=>String(B&&(B.en||B.ko)||'').replace(/\*\*/g,'').trim();
const bkLessonTxt=B=>`${B&&B.lesson?B.lesson+'과 ':''}${bkTitleOf(B)||'교재'}`;
const bkWkSat=id=>{const x=allWeeks.find(y=>y.id===id);return x?bkSatTxt(addDays(parse(x.monday||x.id),5)):id};
const bkAutoTid=A=>A.kind==='attach'&&A.tgt.hit?A.tgt.hit.id:A.tgt.wid;
function bkAutoGo(B,o){if(bkAuto&&/done|fail/.test(bkAuto.stage))bkAuto=null;bkAutoQ=bkAutoQ.then(()=>bkAutoRun(B,o||{})).catch(()=>{});return bkAutoQ}
function bkSetBook(id,save){const x=allWeeks.find(y=>y.id===id);if(x)x.book=save;BOOK[id]=bkFix(save);BOOK[id].__src=x?x.book:save;delete bkWarm[id]}
/* 저장 직전에 서버에서 주차 목록을 새로 받아, 그 날짜가 그사이 차 있으면 다음 빈 토요일로(같은 과가 생겼으면 거기에) — 남의 주차를 덮어쓰지 않게 */
async function bkFreeSlot(A){for(let k=0;k<8;k++){const r=await db.doc('weeks/'+A.tgt.wid).get().catch(()=>null);if(!r||!r.exists)return;
  const x=r.data();if(x&&bkMatch(A.B,x)===1){A.tgt=Object.assign({},A.tgt,{hit:x});return}
  const s=addDays(A.tgt.sat,7);A.tgt={hit:null,sat:s,mon:ymd(addDays(s,-5)),wid:ymd(addDays(s,A.prog==='gtv'?-6:-5))}}}
async function bkAutoRun(B,o){const prog=o.prog||curProg,save=JSON.parse(JSON.stringify(B||{}));delete save.__src;
  const A=bkAuto={B:save,prog,srcId:o.srcId||'',stage:'prep',n:0,m:1,err:'',note:'',kind:'new',tgt:bkTarget(save,prog),tries:o.tries|0,quiet:0};
  if(A.tgt.hit)A.kind='attach';
  bkIdb.set('auto',{B:save,prog,srcId:A.srcId,at:Date.now(),tries:A.tries});bkAutoPaint(1);
  try{const put=async id=>{await bkIdle();await db.doc('weeks/'+id).update({book:save});bkSetBook(id,save)};
    const same=h=>h&&h.book&&typeof h.book==='object'&&String(h.book.en||'')===String(save.en||'')&&JSON.stringify(h.book.enText||[])===JSON.stringify(save.enText||[]);
    if(A.kind==='attach'){A.stage='save';bkAutoPaint();if(same(A.tgt.hit))A.quiet=!!o.resume&&!A.srcId;else await put(A.tgt.hit.id)}
    else{const raw=(save.enText||[]).map(p=>(Array.isArray(p)?p:[p]).join(' ')).join('\n\n').replace(/\*\*/g,'').trim();
      if(!raw)throw{code:'no_text'};
      const {title,sentences}=splitText(raw,bkTitleOf(save));
      A.stage='enrich';A.m=Math.max(1,Math.ceil(sentences.length/6));bkAutoPaint();
      let final=sentences;try{final=await enrich(sentences,m=>{const k=/\((\d+)\/(\d+)\)/.exec(m);if(k){A.n=+k[1];A.m=+k[2];bkAutoPaint()}})}catch(e){A.note=errCopy(e&&e.code)}
      A.n=A.m;A.stage='save';bkAutoPaint();await bkFreeSlot(A);
      if(A.tgt.hit){A.kind='attach';await put(A.tgt.hit.id)}
      else{const rec={title,monday:A.tgt.mon,sentences:final,updated:Date.now(),book:save};if(prog==='gtv')rec.prog='gtv';if(me)rec.addedBy=me;if(nick)rec.addedByName=nick;
        await bkIdle();await db.doc('weeks/'+A.tgt.wid).set(rec);bkSetBook(A.tgt.wid,save)}}
    if(A.srcId){const s=allWeeks.find(x=>x.id===A.srcId);if(s&&s.book){await bkIdle();await db.doc('weeks/'+A.srcId).update({book:null})}
      const s2=allWeeks.find(x=>x.id===A.srcId);if(s2)s2.book=null;delete BOOK[A.srcId];delete bkTry[A.srcId];delete bkWarm[A.srcId];A.quiet=0}
    A.stage='done';bkIdb.del('auto');useCount('bookauto');
  }catch(e){A.stage='fail';A.quiet=0;A.err=e&&e.code==='no_text'?'사진에서 영어 본문을 찾지 못했어요. 본문(영어 지문) 쪽 사진이 들어갔는지 확인해 주세요.':saveErrText(e);
    if(++A.tries>=3)bkIdb.del('auto');else bkIdb.set('auto',{B:save,prog,srcId:A.srcId,at:Date.now(),tries:A.tries})}
  if(A.quiet){if(bkAuto===A)bkAuto=null;return}
  bkAutoPaint(1);bkAutoToast()}
/* 진행 표시: 올리기 창이 떠 있으면 창을, 닫혀 있으면 교재 바 아래 작은 표시만 바꿈 */
function bkAutoPaint(force){if(!bkAuto)return;if(bkUp&&bkUp.auto&&!bkUp.shut){render();return}
  const el=[...document.querySelectorAll('.bk-upmini.auto')];if(force||!el.length){bkRerender();return}
  const h=bkAutoMini(weeks.find(x=>x.id===curId)||{});el.forEach(b=>{b.outerHTML=h})}
function bkAutoMini(w){const A=bkAuto;if(!A||A.quiet||(bkUp&&bkUp.auto&&!bkUp.shut))return '';const T=A.tgt||{},d=T.sat?bkSatTxt(T.sat):'',hit=A.kind==='attach'&&T.hit,lz=A.B.lesson?A.B.lesson+'과':'교재';
  if(A.stage==='done'){if(A.seen||(w&&w.id===bkAutoTid(A))){A.seen=1;return ''}
    return `<button type="button" class="bk-upmini auto ok" data-bkauto="open">✅ ${hit?`'${esc(T.hit.title||'')}' 주차에 ${esc(lz)} 교재를 넣었어요`:`${esc(lz)}로 ${d} 주차를 만들었어요`}<small>열기</small></button>`}
  if(A.stage==='fail')return `<button type="button" class="bk-upmini auto warn" data-bkauto="show">⚠️ ${hit?'교재를 넣지':d+' 주차를 만들지'} 못했어요<small>눌러서 확인</small></button>`;
  const st=A.stage==='enrich'?(A.n?`해석·단어 ${A.n}/${A.m}`:'해석·단어 정리 중'):A.stage==='save'?'저장 중':'';
  return `<button type="button" class="bk-upmini auto" data-bkauto="show"><i aria-hidden="true"></i><span>📘 ${hit?`같은 과 주차에 ${esc(lz)} 교재 넣는 중`:`${esc(lz)}${A.srcId?'를':'로'} ${d} 주차${A.srcId?'로 옮기는':' 만드는'} 중`}${st?` · <b>${st}</b>`:''}</span><small>${A.srcId?'잘못 들어간 교재 정리':'창을 닫아도 계속돼요'}</small></button>`}
function bkAutoBody(){const A=bkAuto;if(!A)return `<div class="bk-upprog"><b>준비하는 중…</b></div>`;
  const T=A.tgt||{},d=T.sat?bkSatTxt(T.sat):'',hit=A.kind==='attach'&&T.hit,nm=esc(bkLessonTxt(A.B)),tts=window.__features&&window.__features.tts;
  if(A.stage==='done')return `<div class="bk-updone"><b>✅ ${hit?`'${esc(T.hit.title||'')}' 주차에 교재 보기를 넣었어요`:`${d} 주차를 만들었어요`}</b><p>${hit?`${nm} 교재 보기를 그 주차에 넣었어요.`:`영어 지문·해석·단어·교재 보기까지 모두 넣었어요.${tts?' 원어민 음성은 15~20분 뒤에 들어가요.':''}`}${A.srcId?` ${esc(bkWkSat(A.srcId))} 주차 교재 보기는 원래대로 돌려 놓았어요.`:''}</p>${A.note?`<small>${esc(A.note)}</small>`:''}</div><button type="button" class="bk-upgo" data-bkauto="open">${hit?'그 주차 열기':`${d} 주차 열기`}</button>`;
  if(A.stage==='fail')return `<div class="bk-upchk"><b>⚠️ ${hit?'교재를 넣지':d+' 주차를 만들지'} 못했어요</b><p>${esc(A.err)}</p></div><button type="button" class="bk-upgo" data-bkauto="retry">다시 하기</button>`;
  const pct=A.stage==='enrich'?Math.round(12+70*A.n/Math.max(1,A.m)):A.stage==='save'?90:6;
  return `<div class="bk-upprog"><span class="bk-upsub">${A.srcId?`${esc(bkWkSat(A.srcId))} 주차에 잘못 들어간 교재를 `:hit?'':'이 주차와 다른 과라서 '}${hit?`같은 과 주차('${esc(T.hit.title||'')}')에 교재 보기를 넣는 중…`:`<b>${d} 주차</b>로 ${A.srcId?'옮기는':'새로 만드는'} 중…`}</span><div class="bk-upbar"><i style="width:${pct}%"></i></div><small>${A.stage==='enrich'?`해석·단어 정리 ${A.n}/${A.m} · `:A.stage==='save'?'저장하는 중 · ':''}1분쯤 걸려요. 창을 닫아도 계속돼요.</small></div><button type="button" class="bk-upno" data-bkupx="1">창 닫고 계속 공부하기</button>`}
function bkAutoToast(){const A=bkAuto;if(!A||(bkUp&&bkUp.auto&&!bkUp.shut))return;const T=A.tgt||{},d=T.sat?bkSatTxt(T.sat):'',hit=A.kind==='attach'&&T.hit;
  if(A.stage==='done')toast(hit?`✅ '${T.hit.title||''}' 주차에 교재 보기를 넣었어요`:`✅ ${A.B.lesson?A.B.lesson+'과로 ':''}${d} 주차를 만들었어요`,4000);
  else if(A.stage==='fail')toast(`⚠️ ${hit?'교재를 넣지':d+' 주차를 만들지'} 못했어요 — 교재 바 아래 알림을 눌러 주세요`,4000)}
function bkAutoClick(k,w){const A=bkAuto;if(!A)return;
  if(k==='retry'){bkAutoGo(A.B,{prog:A.prog,srcId:A.srcId});if(bkUp&&bkUp.auto)render();return}
  if(k==='open'){const id=bkAutoTid(A),x=allWeeks.find(y=>y.id===id);A.seen=1;bkUp=null;bkOpen=false;if(!x){render();return}
    if(progOf(x)!==curProg){const b=document.querySelector(`#progSw .brand-mark[data-prog="${progOf(x)}"]`);if(b)b.click()}
    curId=id;view=todayView(x);ls.set(lastKey(),id);full();window.scrollTo({top:0});return}
  bkUp={files:[],busy:0,step:0,total:0,err:'',done:0,wid:w.id,shut:0,auto:1};if(bkLockY==null)bkLockY=window.scrollY;bkDet=null;bkCard=null;render()}
/* 다른 과 교재가 잘못 들어간 주차(예: 07과 교재를 01과 주차에 넣음): 그 주차를 올린 사람의 기기에서 한 번, 그 과를 제 주차로 옮기고 원래 주차는 제 교재로 */
const bkMoved={};
function bkMoveCheck(){if(!bkCanUp()||!db||!nick||(bkAuto&&!/done|fail/.test(bkAuto.stage)))return;
  const x=allWeeks.filter(y=>!bkMoved[y.id]&&y.book&&typeof y.book==='object'&&bkMatch(y.book,y)===0&&(y.addedByName||'')===nick).sort((a,b)=>a.id<b.id?-1:1)[0];
  if(x){bkMoved[x.id]=1;bkAutoGo(x.book,{prog:progOf(x),srcId:x.id})}}
function bkMoveSoon(){clearTimeout(window.__bkMoveT);window.__bkMoveT=setTimeout(()=>{try{bkMoveCheck()}catch(_){}},2500)}
/* 앱을 닫았다 다시 열었을 때 못 끝낸 교재 읽기를 이어서 (하루 안) */
async function bkJobResume(){if(bkUp||!bkCanUp())return;const j=await bkIdb.get('job');if(!j||!Array.isArray(j.files)||!j.files.length)return;const jr=await bkIdb.get('jobres');
  if(Date.now()-(j.at||0)>864e5){bkIdb.del('job');return}const w=weeks.find(x=>x.id===j.wid);if(!w)return;
  bkUp={files:j.files.map(b=>({url:'data:image/jpeg;base64,'+b,b64:b})),busy:0,step:0,total:j.files.length,err:'',done:0,wid:j.wid,shut:1,res:(jr&&jr.wid===j.wid&&jr.res)||{}};
  toast(`📷 '${w.title}' 교재 읽기를 이어서 해요`);bkUpRun(w,true)}
{let n=0;const T=setInterval(async()=>{if(++n>40){clearInterval(T);return}if(!(loaded&&weeks.length&&bkCanUp()&&db))return;clearInterval(T);
  const j=await bkIdb.get('auto');   /* 앱을 열 때: 못 끝낸 '다음 주차 만들기'를 이어서, 없으면 잘못 들어간 교재 확인, 못 끝낸 교재 읽기도 이어서 */
  if(j&&j.B&&Date.now()-(j.at||0)<3*864e5&&(j.tries|0)<3)bkAutoGo(j.B,{prog:j.prog,srcId:j.srcId,tries:j.tries,resume:1});else{if(j)bkIdb.del('auto');bkMoveSoon()}
  if(!bkUp)bkJobResume()},3000)}
function bkUpClick(t,w,e){
  if(t.dataset.bkup||t.dataset.bkupshow){e.preventDefault();
    if(bkUp&&bkUp.shut&&bkUp.busy&&bkUp.wid!==w.id){toast('다른 주차 교재를 읽는 중이에요 — 다 되면 다시 해 주세요');return true}
    if(bkUp&&bkUp.shut&&bkUp.wid===w.id&&(bkUp.busy||bkUp.err))bkUp.shut=0;   /* 뒤에서 읽던 창을 다시 엶 */
    else if(t.dataset.bkupshow)return true;
    else bkUp={files:[],busy:0,step:0,total:0,err:'',done:0};
    if(bkLockY==null)bkLockY=window.scrollY;bkDet=null;bkCard=null;render();return true}
  if(t.dataset.bkauto){e.preventDefault();bkAutoClick(t.dataset.bkauto,w);return true}
  if(t.dataset.bkupx){e.preventDefault();if(bkUp&&bkUp.busy){bkUp.shut=1;render();toast('창을 닫아도 계속 읽어요 · 다 되면 알려 드릴게요');return true}
    if(bkUp&&bkUp.auto){const A=bkAuto;bkUp=null;if(A&&A.stage==='done')A.seen=1;render();if(A&&!/done|fail/.test(A.stage))toast('창을 닫아도 계속 만들어요 · 다 되면 알려 드릴게요');return true}const go=t.dataset.bkupx==='open';bkUp=null;if(go){bkOpen=true;render();window.scrollTo({top:0});const B=BOOK[w.id];if(B)bkPrewarm(w,B)}else render();return true}
  if(t.dataset.bkuprm!=null){e.preventDefault();bkUp.files.splice(+t.dataset.bkuprm,1);render();return true}
  if(t.dataset.bkupgo){e.preventDefault();if(bkUp&&!bkUp.busy&&bkUp.files.length)bkUpRun(w);return true}
  return false}
/* 창 안에서 글을 쓸 때: 휴대폰 키보드가 올라오면 창을 키보드 위 보이는 곳에 맞추고, 쓰는 칸을 창 가운데로 */
(function(){const vv=window.visualViewport,R=document.documentElement.style;if(!vv)return;
  let pk=-1,pv=-1,raf=0;const set=()=>{if(raf)return;raf=requestAnimationFrame(()=>{raf=0;set0()})};
  let pt=-1;const set0=()=>{const kb=Math.max(0,Math.round(window.innerHeight-vv.height-vv.offsetTop)),vh=Math.round(vv.height),vt=Math.round(vv.offsetTop||0);if(Math.abs(kb-pk)<3&&Math.abs(vh-pv)<3&&Math.abs(vt-pt)<3)return;pt=vt;pk=kb;pv=vh;R.setProperty('--kb',kb+'px');R.setProperty('--vvh',vh+'px');R.setProperty('--vvt',Math.round(vv.offsetTop||0)+'px');document.documentElement.classList.toggle('kb-up',kb>Math.max(80,window.innerHeight*.22))};   /* 아이패드 펜 손글씨 때 아래에 뜨는 작은 도구 줄은 키보드로 보지 않음 */
  vv.addEventListener('resize',set);vv.addEventListener('scroll',set);addEventListener('resize',set);document.addEventListener('focusout',()=>[150,450,900].forEach(ms=>setTimeout(set,ms)));set()})();   /* 키보드가 내려간 뒤 창 높이가 작게 남지 않게 여러 번 다시 잼 */
function bkShowField(t){const sh=t&&t.closest&&t.closest('.bk-sheet');if(!sh)return;
  const a=t.getBoundingClientRect(),b=sh.getBoundingClientRect(),vv=window.visualViewport,vb=vv?vv.height+vv.offsetTop:innerHeight,head=(sh.querySelector('.bk-sh-h')||{}).offsetHeight||0;
  const cd=t.closest('.card'),ac=cd&&cd.querySelector(':scope>.acts'),ah=ac&&!ac.contains(t)&&getComputedStyle(ac).position==='sticky'?ac.offsetHeight:0;   /* 창 머리 아래 붙어 있는 버튼 줄 밑으로 */
  const top=b.top+head+ah,bot=Math.min(b.bottom,vb),want=top+(bot-top)*.42;if(a.top<top+8||a.bottom>bot-8)sh.scrollTop+=a.top+a.height/2-want}
/* 아이패드 펜(애플 펜슬 손글씨 입력): 글자가 들어올 때마다 칸을 옮기면 쓰는 도중 화면이 펜 아래에서 올라감
   → 화면 키보드가 실제로 올라와 칸을 가릴 때만 맞추고, 펜으로 누른 직후에는 움직이지 않음 */
let penAt=0;document.addEventListener('pointerdown',e=>{if(e.pointerType==='pen')penAt=Date.now()},true);
const penNow=()=>Date.now()-penAt<4000,kbUp=()=>document.documentElement.classList.contains('kb-up');
document.addEventListener('focusin',e=>{const t=e.target;if(!t||!/^(TEXTAREA|INPUT)$/.test(t.tagName)||!t.closest('.bk-sheet'))return;if(penNow())return;[60,350,700].forEach(ms=>setTimeout(()=>{if(document.activeElement===t&&!penNow())bkShowField(t)},ms))});
document.addEventListener('input',e=>{const t=e.target;if(t&&t.tagName==='TEXTAREA'&&t.closest&&t.closest('.bk-sheet')&&kbUp()&&!penNow())bkShowField(t)});
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('.bk-sheet .acts .write');if(!b)return;setTimeout(()=>{const ta=document.querySelector('#bkCardSlot textarea');if(ta)bkShowField(ta)},120)});
function bkPatch(){render()}
/* 교재 쓰는 칸: 글자만큼만 커짐 — 패턴 빈칸은 폭·높이 모두(지원 안 하는 브라우저는 글자 폭을 재서), 줄 칸은 높이만 */
const BK_FS=!!(window.CSS&&CSS.supports&&CSS.supports('field-sizing','content'));let bkCv=null;
function bkFit(t){if(!t)return;if(t.classList.contains('bk-inl')){if(BK_FS)return;const cs=getComputedStyle(t),f=t.closest('.bk-fill');bkCv=bkCv||document.createElement('canvas');const c=bkCv.getContext('2d');c.font=cs.font;
    const w=Math.ceil(c.measureText(t.value||t.placeholder||'').width)+parseFloat(cs.paddingLeft)+parseFloat(cs.paddingRight)+6,max=f?f.clientWidth-16:9999;t.style.width=Math.max(parseFloat(cs.fontSize)*5.5,Math.min(max,w))+'px'}
  t.style.height='auto';t.style.height=(t.scrollHeight+(parseFloat(getComputedStyle(t).borderBottomWidth)||0))+'px'}
document.addEventListener('input',e=>{const t=e.target;if(t&&t.dataset&&t.dataset.bkv){bkVal[t.dataset.bkv]=t.value;const tw=t.closest('.bk-tw');if(tw)tw.classList.toggle('has-txt',!!t.value);bkFit(t)}});
/* ✕ 모두 지우기: 쓴 글·채점 결과를 지우고 바로 다시 쓰게 칸에 커서 */
['pointerdown','mousedown'].forEach(ev=>document.addEventListener(ev,e=>{if(e.target.closest&&e.target.closest('[data-bkclr]'))e.preventDefault()},true));   /* 누를 때 쓰는 칸에서 커서가 빠지지 않게(키보드 유지) */
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-bkclr]');if(!b)return;e.preventDefault();e.stopPropagation();const key=b.dataset.bkclr,t=$('bk-'+key);
  bkVal[key]='';delete bkRes[key];const r=$('bkr-'+key);if(r)r.innerHTML='';if(t){t.value='';t.style.height='';if(!BK_FS||!t.classList.contains('bk-inl'))t.style.width='';bkFit(t);const tw=t.closest('.bk-tw');if(tw)tw.classList.remove('has-txt');try{t.focus({preventScroll:true})}catch(_){t.focus()}}},true);
{const _r6=render;render=function(){const L=document.querySelector('#main.kpg-on #list'),st=L?L.scrollTop:0;const x=_r6.apply(this,arguments);   /* 문장 카드 페이지: 다시 그려도 보던 위치 그대로 */
  if(!document.getElementById('main__real')){const L2=document.querySelector('#main.kpg-on #list');if(L2){if(kpgFresh)L2.scrollTop=0;else if(st)L2.scrollTop=st}kpgFresh=0}return x}}
{const _r5=render;render=function(){const x=_r5.apply(this,arguments);if(!BK_FS&&!document.getElementById('main__real'))try{document.querySelectorAll('#main .bk-inl').forEach(bkFit)}catch(_){}return x}}
document.addEventListener('click',async e=>{const t=e.target.closest&&e.target.closest('[data-bkopen],[data-bkgo],[data-bkw],[data-bkx],[data-bkcard],[data-bkcx],[data-bkup],[data-bkupx],[data-bkupgo],[data-bkuprm],[data-bkupshow],[data-bkauto],[data-bks],[data-bksent],[data-bkall],[data-bkko],[data-bkansw],[data-bkc],[data-bkplay],[data-bkq]');if(!t||!t.closest('#main'))return;
  const w=weeks.find(x=>x.id===curId);if(w&&bkUpClick(t,w,e))return;const B=w&&BOOK[w.id];if(!B)return;e.preventDefault();
  if(t.dataset.bkopen){bkOpen=!bkOpen;bkDet=null;bkCard=null;render();if(bkOpen){useCount('book');bkPrewarm(w,B)}window.scrollTo({top:0});return}
  if(t.dataset.bkgo!=null){const a=$('bkp'+t.dataset.bkgo);if(a)a.scrollIntoView({behavior:'smooth',block:'start'});return}
  if(t.dataset.bkw){bkDetOpen(w,t.dataset.bkw,t.dataset.m||'');return}
  if(t.dataset.bkcard!=null){if(bkLockY==null)bkLockY=window.scrollY;bkCard=+t.dataset.bkcard;bkCardW=curId;bkDet=null;bkVocClose(bkCard);render();return}
  if(t.dataset.bkcx){bkVocClose(bkCard);bkCard=null;render();return}
  if(t.dataset.bkx){bkDet=null;render();return}
  if(t.dataset.bkko!=null){t.classList.toggle('open');return}
  if(t.dataset.bkansw){t.classList.toggle('open');return}
  /* 본문 듣는 중에 문장을 누르면 멈춤, 멈춰 있을 때 누르면 그 문장만 듣기 */
  if(t.dataset.bksent!=null){if(bkAll.tok){bkAllStop();return}const s=w.sentences.filter(x=>!x.isTitle)[+t.dataset.bksent];if(!s)return;try{stop()}catch(_){}document.querySelectorAll('.bk-s.on').forEach(x=>x.classList.remove('on'));t.classList.add('on');await speak(s.en,1,s.audio||undefined);t.classList.remove('on');return}
  /* ▶ 본문 듣기: 다시 누르면 멈춤(■), 읽는 문장을 화면이 따라감 */
  if(t.dataset.bkall){const key=String(t.dataset.bkall);if(bkAll.tok){const same=bkAll.key===key;bkAllStop();if(same)return}
    const ss=w.sentences.filter(x=>!x.isTitle),rg=key.match(/^(\d+)-(\d+)$/),i0=rg?+rg[1]:0,i1=rg?Math.min(+rg[2],ss.length-1):ss.length-1;
    try{stop()}catch(_){}const my=bkAll.tok=Date.now(),tk=token;bkAll.key=key;
    for(let i=i0;i<=i1;i++){if(!bkOpen||bkAll.tok!==my)break;bkAllBtn(key,true);const els=document.querySelectorAll('.bk-s');els.forEach(x=>x.classList.remove('on'));const el=els[i];if(el){el.classList.add('on');bkFollow(el)}
      await speak(ss[i].en,1,ss[i].audio||undefined);if(bkAll.tok!==my)return;if(token!==tk)break;   /* 다른 듣기를 눌러 멈춘 경우 */if(i<i1)await new Promise(r=>setTimeout(r,250))}
    if(bkAll.tok===my)bkAllStop();return}
  if(t.dataset.bks){bkPlayTok++;bkSay(t.dataset.bks,t.dataset.who);return}
  if(t.dataset.bkplay){const my=++bkPlayTok;for(const [who,en] of B.dialogue){if(my!==bkPlayTok)return;await bkSay(bkP(en),who);if(my!==bkPlayTok)return;await new Promise(r=>setTimeout(r,450))}return}
  if(t.dataset.bkc){const key=t.dataset.bkc,ta=$('bk-'+key),u=(ta&&ta.value||'').trim();if(!u){toast('먼저 쓰거나 🎤로 말해 보세요');return}
    const r=gradeText(t.dataset.ans,u,!!t.dataset.sp);bkRes[key]={u,ok:r.perfect||r.almost,score:r.score,diff:diffHtml(r)};delete t.dataset.sp;
    const box=$('bkr-'+key);if(box){box.innerHTML=bkResHtml(key,t.dataset.ans);if(bkRes[key].ok){const rb=box.querySelector('.bk-res');if(rb)celebrateBox(rb)}}useCount('check');return}
  if(t.dataset.bkq!=null){const n=+t.dataset.bkq,key='q'+n,ta=$('bk-'+key),u=(ta&&ta.value||'').trim();if(!u){toast('먼저 쓰거나 🎤로 말해 보세요');return}
    const box=$('bkr-'+key);bkRes[key]={u,busy:1};if(box)box.innerHTML=bkResHtml(key);
    const p=`영어 스터디 질문에 대한 학습자의 답을 첨삭해 주세요. 한국어로, 짧고 친절하게.
질문: ${B.questions[n]}
학습자 답: ${u}
이번 주 표현: ${B.keys.map(x=>x[0]).concat(B.brain.map(x=>x[0])).join(', ')}
형식(HTML, <b>와 <br>만): 1) 고친 문장(자연스러운 영어) 2) 틀린 곳 1~3개 짧게 3) 이번 주 표현을 넣은 더 좋은 답 1문장.`;
    let fb='';try{fb=(await sample(p)).text}catch(_){}bkRes[key]={u,fb:fb?String(fb).replace(/<(?!\/?(b|br)\b)[^>]*>/g,''):'첨삭을 받지 못했어요. 다시 눌러 주세요.'};const b2=$('bkr-'+key);if(b2)b2.innerHTML=bkResHtml(key)}});

/* ---------- events ---------- */
document.addEventListener('click',async e=>{
  const ps=e.target.closest&&e.target.closest('.ps');
  if(ps){const w0=weeks.find(x=>x.id===curId);if(!w0)return;const sl=window.getSelection();if(sl&&!sl.isCollapsed)return;const j=+ps.dataset.ps;stop();const my=token;document.querySelectorAll('.ps.on').forEach(x=>x.classList.remove('on'));ps.classList.add('on');await playOne(w0.sentences[j],j,+$('rate').value,my,true);ps.classList.remove('on');if(my===token)hl(null);return}
  const t=e.target.closest('button,.en'); if(!t)return;
  const w=weeks.find(x=>x.id===curId);
  if(t.dataset.week){stop();wbView=false;writeOpen.clear();{const la=$('longAudio');if(la)la.pause()}revealed.clear();hiddenEn.clear();doneSeen.clear();hideSeed={};curId=t.dataset.week;view=todayView(weeks.find(x=>x.id===curId));ls.set(lastKey(),curId);$('addPanel').hidden=true;full();return}
  if(t.id==='addBtn'){openAdd();return}
  if(t.dataset.view){stop();view=view===t.dataset.view&&t.dataset.view==='all'?todayView(w):t.dataset.view;render();return}
  if(t.dataset.pace){stop();prog.pace[w.id]=t.dataset.pace;saveProg();view=todayView(w);render();return}
  if(t.dataset.mode){mode=mode===t.dataset.mode?'full':t.dataset.mode;revealed.clear();render();return}
  if(t.id==='vtog'){vocOpen=!vocOpen;t.setAttribute('aria-pressed',vocOpen);t.textContent=vocOpen?'단어·숙어 접기':'단어·숙어 펼치기';document.querySelectorAll('details.voc').forEach(d=>d.open=vocOpen);return}
  if(t.classList.contains('vmore')){
    const k=t.dataset.k,[i,j]=k.split('-').map(Number);
    if(openDet.has(k)){openDet.delete(k);renderCard(i);
      /* 아래쪽 접기를 누르면 설명이 사라지며 화면이 위로 당겨지므로, 그 단어 줄이 화면에 보이게 맞춤 */
      if(t.classList.contains('vfold')){const el=document.querySelector(`.vmore[data-k="${k}"]`);if(el){const r=el.getBoundingClientRect();if(r.top<60||r.bottom>innerHeight-140)el.scrollIntoView({block:'center'})}}
      return}
    openDet.add(k);openVoc.add(i);
    const v=w.sentences[i].vocab[j];
    /* 자세히를 누른 단어 줄이 화면에서 같은 자리에 그대로 있게: 카드를 다시 그리면 브라우저가 아래쪽 내용을 기준으로
       화면을 맞춰 설명 끝(접기)으로 밀려 내려가던 문제 방지 */
    const y0=t.getBoundingClientRect().top;
    if((!v.detail||!v.detail.usage||!v.detail.core)&&!detBusy[k])loadDetail(w,i,j,k);else renderCard(i);
    const pin=()=>{const el=document.querySelector(`.vmore[data-k="${k}"]:not(.vfold)`);if(!el)return;const d=el.getBoundingClientRect().top-y0;if(Math.abs(d)>2)window.scrollBy(0,d)};
    pin();requestAnimationFrame(pin);setTimeout(pin,120);
    return}
  if(t.classList.contains('vplay')){stop();speak(cleanTerm(t.dataset.t)||t.dataset.t,0.9,wordUrl(t.dataset.a,t.dataset.t));return}
  if(t.id==='todoGo'){
    const tv0=todayView(w),days0=plan(w),bi=w.sentences.map((_,k)=>k).filter(k=>!w.sentences[k].isTitle);
    const tIdx=tv0==='sat'?bi:tv0[0]==='d'?(days0[+tv0.slice(1)]||[]):bi,dn0=doneOf(w.id),first=tIdx.find(j=>!dn0[j]);
    if(view!==tv0){view=tv0;render()}
    if(first==null)return;
    const go=()=>{const c=$('c'+first);if(!c)return;c.scrollIntoView({block:'start',behavior:'smooth'});
      stop();const my=token;setTimeout(()=>{playOne(w.sentences[first],first,+$('rate').value,my,true)},500)};
    requestAnimationFrame(go);return}
  if(t.id==='psKo'){psKo=!psKo;render();return}
  if(t.id==='seqPrev'){micStop();seqPos=Math.max(0,seqPos-1);seqShow=false;seqHint=false;stay('seqBox',render);return}
  if(t.id==='seqNext'){const n=bodyOf(w).length;micStop();seqPos=seqPos>=n-1?0:seqPos+1;seqShow=false;seqHint=false;stay('seqBox',render);return}
  if(t.id==='seqShow'){seqShow=!seqShow;stay('seqBox',render);return}
  if(t.id==='seqRetry'){const ta=$('seqIn');if(ta)ta.value='';seqAns[curId+'|'+seqPos]='';const box=$('seqRes');if(box)box.innerHTML='';return}
  if(t.id==='seqCheck'){const j=+t.dataset.j,ta=$('seqIn'),v=ta?ta.value:'';if(!v.trim()){toast('먼저 써 보거나 🎤로 말해 보세요');return}
    micStop();const r=gradeText(w.sentences[j].en,v);recordWeak(w.id,j,r,false);if(r.perfect){prog.done[w.id]={...doneOf(w.id),[j]:true};if(w.id===curId)doneSeen.add(j)}saveProg();
    const box=$('seqRes');if(box)box.innerHTML=`<div class="seq-r ${r.perfect?'ok':''}"><b>${r.perfect?'🎉 완벽해요':r.almost?'거의 완벽 (쉼표만)':r.score+'%'}</b>${r.perfect?`<div class="wr-diff">${esc(w.sentences[j].en)}</div>`:`<em>${errCount(r)}</em>${diffHtml(r)}`}</div>`;if(box){const rb=box.querySelector('.seq-r');if(r.perfect)celebrateBox(rb);else{perfRun=0;if(r.almost)cheer(rb,'close')}}
    if(ta)ta.blur();return}
  if(t.id==='seqHint'){seqHint=!seqHint;render();return}
  if(t.id==='seqPlay'){const j=+t.dataset.j;stop();const my=token;await playOne(w.sentences[j],j,+$('rate').value,my);return}
  if(t.id==='mockStart'){mock={wid:w.id,pos:0,ans:[],res:null};toolOpen.mockBox=true;render();setTimeout(()=>{const m=$('mockIn');if(m)m.focus()},40);return}
  /* 끝내기: 쓰던 중이면 지금까지 쓴 문장만 채점해서 첨삭을 보여 줌 (아무것도 안 썼으면 그냥 닫음) */
  if(t.id==='mockClose'){
    if(mock&&!mock.res){const ta=$('mockIn');if(ta)mock.ans[mock.pos]=ta.value;if(mock.ans.some(a=>a&&a.trim())){gradeMock(w,true);return}}
    mock=null;render();return}
  if(t.id==='mockPrev'){mock.pos=Math.max(0,mock.pos-1);patchMockStep(w);return}
  if(t.id==='mockNext'){mock.pos++;patchMockStep(w);return}
  if(t.id==='mockGrade'){gradeMock(w,false);return}
  if(t.id==='weakReset'){if(t.dataset.sure){if(prog.weak)delete prog.weak[w.id];saveProg();render()}else{t.dataset.sure='1';t.textContent='한 번 더 누르면 초기화';}return}
  if(t.classList.contains('weakgo')){const j=+t.dataset.j;view='all';hiddenEn.delete(j);render();setTimeout(()=>{const c=$('c'+j);if(c){c.scrollIntoView({block:'center',behavior:'smooth'});c.classList.add('playing');setTimeout(()=>c.classList.remove('playing'),1500)}},60);return}
  if(t.id==='hideAll'){const ids=[...document.querySelectorAll('#list .card,#bkCardSlot .card')].map(c=>+c.id.slice(1));const allH=ids.every(j=>hiddenEn.has(j));ids.forEach(j=>allH?hiddenEn.delete(j):hiddenEn.add(j));
    /* 화면 전체를 다시 그리지 않고 카드마다 영어 부분만 바꿈 */
    ids.forEach(j=>patchCardState(w,j));t.textContent=allH?'영어 모두 가리기':'영어 모두 보기';return}
  if(t.id==='regen'){if(missing0(w)){regen(w);return}$('regenConfirm').hidden=false;t.hidden=true;return}
  if(t.id==='regenNo'){$('regenConfirm').hidden=true;$('regen').hidden=false;return}
  if(t.id==='regenYes'){$('regenConfirm').hidden=true;$('regen').hidden=false;regen(w);return}
  if(t.id==='mkAudio'){t.disabled=true;await requestAudio(w,$('wStatus'));t.disabled=false;return}
  if(t.id==='delAsk'){$('delConfirm').hidden=false;t.hidden=true;return}
  if(t.id==='delNo'){$('delConfirm').hidden=true;$('delAsk').hidden=false;return}
  if(t.id==='delYes'){try{await db.doc('weeks/'+w.id).delete();curId=null}catch(err){$('wStatus').textContent='삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.';$('wStatus').className='status err'}return}
  if(!w||t.dataset.i==null)return;
  if(t.classList.contains('en')){const sl=window.getSelection();if(sl&&!sl.isCollapsed)return}
  const i=+t.dataset.i, s=w.sentences[i];
  if(t.classList.contains('play')){
    if(suppressClick){suppressClick=false;return}
    if(loopIdx===i){stop();return}
  }
  if(t.classList.contains('mark')){const d={...doneOf(w.id)};if(d[i]){delete d[i];hiddenEn.delete(i);doneSeen.delete(i)}else{d[i]=true;doneSeen.add(i)}prog.done[w.id]=d;saveProg();if(!patchCardState(w,i))stay(i,render);return}
  if(t.classList.contains('write')){writeOpen.has(i)?writeOpen.delete(i):writeOpen.add(i);
    /* (귀트영도 입트영과 똑같이: 받아쓰기 자동 동작은 끔) */
    if(false&&writeOpen.has(i)&&!hiddenEn.has(i)){hiddenEn.add(i);const c=$('c'+i),en=c&&c.querySelector('.en'),hb=c&&c.querySelector('.hideen');if(en)en.innerHTML=wordsHtml(w.sentences[i].en,i);if(hb){hb.setAttribute('aria-pressed','true');hb.textContent='영어 보기'}}
    if(!patchWriteOpen(w,i))stay(i,render);
    if(false&&writeOpen.has(i)){stop();const my=token;playOne(w.sentences[i],i,+$('rate').value,my,true)}
    return}
  if(t.classList.contains('wr-clear')){
    const key=curId+'|'+i;delete writeDraft[key];delete writeRes[key];
    /* 다시 쓰기: 글과 결과만 그 자리에서 지움 (화면 다시 그리지 않음) */
    const ta=$('wr-'+i),cd=$('c'+i);if(ta&&cd){ta.value='';const rr=cd.querySelector('.wr-res');if(rr)rr.remove();ta.focus({preventScroll:true});try{actsDeco()}catch(_){}return}
    stay(i,render);return}
  if(t.classList.contains('wr-check')){
    const key=curId+'|'+i, r=grade(w,i);if(!r){const ta=$('wr-'+i);if(ta)ta.focus();return}
    /* 바뀌기 전에 쓰기 칸 위치를 붙잡음 (위에 '최근 써보기' 줄이 새로 생기거나 키보드가 내려가도 칸이 제자리) */
    const holdFix=holdAnchor($('wr-'+i)||$('c'+i),1100)||(()=>{});window.__quietUntil=Date.now()+6000;window.__lastCard={id:'c'+i,at:Date.now()};
    writeRes[key]=r;recordWeak(w.id,i,r,false);saveProg();
    if(r.perfect&&!doneOf(w.id)[i]){prog.done[w.id]={...doneOf(w.id),[i]:true};doneSeen.add(i);saveProg()}
    if(r.perfect)hiddenEn.add(i);
    /* 채점 결과만 그 자리 아래에 끼워 넣음 (화면 전체를 다시 그리지 않아 흔들림 없음) */
    const showRes=()=>{};   /* 화면은 움직이지 않음: 결과는 쓰기 칸 바로 아래에 나타남 */
    if(patchWriteRes(w,i)&&patchCardState(w,i)){holdFix();
      /* 키보드에 가려 결과가 안 보이는 문제: 채점하면 키보드를 내리고, 결과가 화면 아래(또는 아래 재생 막대 뒤)에 숨어 있으면 보이는 만큼만 살짝 올림 */
      /* 채점: 키보드를 내리되, 쓴 글 칸이 화면의 같은 자리에 그대로 있게 붙잡아 둠(키보드가 내려가며 화면이 튀지 않게).
         결과가 아래 재생 막대 뒤에 완전히 숨었을 때만, 결과 첫 줄이 보이는 만큼만 살짝 올림 */
      {const ta=$('wr-'+i);if(ta&&document.activeElement===ta)ta.blur();const g0=Date.now();
        setTimeout(()=>{const c=$('c'+i),rb=c&&c.querySelector('.wr-res');if(!rb||(window.__handsAt||0)>g0)return;const dk=document.querySelector('.dock'),dt=dk?dk.getBoundingClientRect().top:innerHeight,r=rb.getBoundingClientRect();
          if(r.top>dt-40)window.scrollBy({top:r.top-(dt-90),behavior:'smooth'})},950)}
      /* 100%면 '완벽해요'를 잠깐 보여 준 뒤 써보기를 자동으로 접음 (외움 체크는 이미 됨) */
      if(!r.perfect){perfRun=0;if(r.almost){const c=$('c'+i),bx=c&&c.querySelector('.wr-res');if(bx)cheer(bx,'close')}}
      if(r.perfect){celebrate(i);stampCard(i);setTimeout(()=>{if(!writeOpen.has(i))return;foldWriteSmooth(w,i,()=>{writeOpen.delete(i);delete writeDraft[key];delete writeRes[key];patchWriteOpen(w,i)})},3000)}
      return}
    stay(i,render,showRes);return}
  if(t.classList.contains('hideen')){hiddenEn.has(i)?hiddenEn.delete(i):hiddenEn.add(i);if(!patchCardState(w,i))stay(i,render);return}
  /* 듣기·천천히: 소리가 나오는 중에 같은 버튼을 다시 누르면 정지 */
  {const k=t.classList.contains('slow')?'slow':'play',c=$('c'+i);if(c&&c.classList.contains('playing')&&playKind&&playKind.i===i&&playKind.k===k){stop();return}playKind={i,k}}
  stop();playKind={i,k:t.classList.contains('slow')?'slow':'play'};const my=token;
  /* 카드 안의 듣기·천천히: 지금 보고 있는 카드라 화면을 옮기지 않음 (전체 듣기만 읽는 카드를 따라감) */
  await playOne(s,i,t.classList.contains('slow')?0.7:+$('rate').value,my,true);
  if(my===token)hl(null);
});
$('stop').onclick=()=>{stop();const la=$('longAudio');if(la)la.pause()};

/* ⏱ 열기 속도: 이번에 앱이 열린 단계별 시간 (내 휴대폰에서 직접 확인) */
(()=>{const mn=$('main');if(!mn||!window.__T)return;const T=__T;
  new MutationObserver((_,o)=>{if(mn.querySelector('li.card')&&!T.marks.first){T.marks.first=performance.now();o.disconnect()}}).observe(mn,{childList:true,subtree:true});
  const f=ms=>ms==null?'—':ms<1000?Math.round(ms)+'ms':(ms/1000).toFixed(1)+'초';
  function show(){const p=$('speedPop'),nav=performance.getEntriesByType('navigation')[0]||{},M=T.marks,rows=[];
    const R=T.reload,pre=R?Math.max(0,T.start-R.start):0;
    if(R)rows.push(['① 예전 버전으로 열림 → 새 버전 발견',pre,`v${R.from} → v${R.to}, 자동으로 다시 열었어요`]);
    rows.push([(R?'② ':'① ')+'앱 화면 파일 받기',nav.responseEnd,nav.transferSize===0?'휴대폰에 저장된 파일 사용':`인터넷에서 받음 ${Math.round((nav.encodedBodySize||0)/1024)}KB`]);
    rows.push([(R?'③ ':'② ')+'앱 준비(코드 읽기)',nav.domContentLoadedEventEnd&&nav.responseEnd?nav.domContentLoadedEventEnd-nav.responseEnd:null,'']);
    rows.push([(R?'④ ':'③ ')+'첫 화면(문장 카드) 표시',M.first,'저장해 둔 주차 자료로 먼저 그림']);
    rows.push([(R?'⑤ ':'④ ')+'서버에서 최신 주차 자료 받기',M.server?M.server[1]-M.server[0]:null,M.server?`${(M.server[2]/1048576).toFixed(2)}MB · 화면 뒤에서 받아요`:'아직 받는 중']);
    const total=pre+(M.first||0),max=Math.max(...rows.map(r=>r[1]||0),1);
    p.innerHTML=`<h4>⏱ 이번 열기: 화면이 뜨기까지 <b>${f(total)}</b></h4>`+rows.map(([n,ms,sub])=>`<div class="sp-r${ms>1500?' slow':''}"><span>${n}${sub?`<br><small>${sub}</small>`:''}</span><b>${f(ms)}</b></div><div class="sp-bar"><i style="width:${Math.min(100,(ms||0)/max*100)}%"></i></div>`).join('')+
      `<small>${navigator.connection&&navigator.connection.effectiveType?'연결: '+navigator.connection.effectiveType+' · ':''}이 화면을 캡처해 보내 주시면 원인을 바로 볼 수 있어요</small>`;p.hidden=false}
  document.addEventListener('click',e=>{if(e.target&&e.target.id==='speedBtn'){e.preventDefault();const p=$('speedPop');if(!p.hidden){p.hidden=true;return}show()}});
})();
/* 아래 고정 바 대신: 속도·반복·목소리·쉼은 '전체 지문 보기' 안에, 재생 중에만 작은 ■ 정지 버튼 */
(()=>{const mn=$('main'),ctl=$('psCtl');if(!mn||!ctl)return;
  try{const r=ls.get('rateSel',null);if(r&&[...$('rate').options].some(o=>o.value===String(r)))$('rate').value=String(r)}catch(_){}
  const place=()=>{const bx=$('psBox');if(!bx){if(ctl.parentNode!==$('ctlHold'))$('ctlHold').appendChild(ctl);return}const hd=bx.querySelector('.ps-head');if(hd&&ctl.parentNode!==bx)hd.after(ctl)};
  new MutationObserver(place).observe(mn,{childList:true,subtree:true});place();
  $('rate').addEventListener('change',e=>{ls.set('rateSel',e.target.value);const a=$('longAudio');if(a){a.playbackRate=+e.target.value;a.defaultPlaybackRate=+e.target.value}});
  document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('#psAll,#stopFab');if(!b)return;e.preventDefault();e.stopPropagation();if(b.id==='psAll'){if(playKind&&playKind.k==='all'&&(allLoop||document.querySelector('.card.playing'))){allLoop=false;$('stop').click();playKind=null}else{$('all').click();playKind={i:-1,k:'all'}}}else $('stop').click()},true);
  setInterval(()=>{const b=$('psAll');if(!b)return;const on=!!(playKind&&playKind.k==='all'&&document.querySelector('.card.playing'));const l=on?(allLoop?'🔁 반복 중':'■ 멈춤'):'▶ 연속 듣기';if(b.textContent!==l)b.textContent=l},400)})();

try{const sv=localStorage.getItem('voice');if(sv)$('voiceSel').value=sv}catch(e){}
$('voiceSel').onchange=e=>{try{localStorage.setItem('voice',e.target.value)}catch(_){}};
document.addEventListener('play',e=>{if(e.target.id==='longAudio')stop()},true);
/* 연속 듣기와 전체 지문 맞추기: 지금 재생 중인 문장을 지문에서 표시 (화면은 움직이지 않음) */
const durCache={};
function durOf(u){if(!u)return Promise.resolve(0);if(durCache[u]!=null)return Promise.resolve(durCache[u]);return new Promise(res=>{const a=new Audio();a.preload='metadata';a.onloadedmetadata=()=>{durCache[u]=isFinite(a.duration)?a.duration:0;res(durCache[u])};a.onerror=()=>res(0);a.src=u})}
let longMap=null,longMapFor='';
/* 연속 듣기 파일 안 문장별 시간: 음성을 만들 때 잰 정확한 시간표(audio/longmap.json)를 우선 사용.
   휴대폰이 mp3 길이를 어림짐작하면 뒤로 갈수록 표시가 어긋나던 문제 방지 */
const longName=w=>String(w.longAudio||'').split('/').pop().split('?')[0];
function longSig(w){const lm=window.LONGMAP&&window.LONGMAP[longName(w)];return lm&&Array.isArray(lm.d)&&lm.d.length===w.sentences.filter(s=>(s.en||'').trim()).length?lm:null}
async function buildLongMap(w){const key=w.id+'|'+w.longAudio+'|'+!!longSig(w);if(longMapFor===key)return longMap;longMapFor=key;
  const lm=longSig(w);if(lm){let t=0;const sum=lm.d.reduce((x,y)=>x+y,0),f=lm.total&&sum?lm.total/sum:1;const idx=w.sentences.map((s,j)=>j).filter(j=>(w.sentences[j].en||'').trim());longMap=lm.d.map((d,k)=>{const r=[t,t+d*f,idx[k]];t+=d*f;return r});return longMap}
  const ds=await Promise.all(w.sentences.map(s=>durOf(s.audio)));let t=0;longMap=ds.map((d,j)=>{const r=[t,t+d,j];t+=d;return r});return longMap}
document.addEventListener('timeupdate',async e=>{
  if(e.target.id!=='longAudio')return;const w=weeks.find(x=>x.id===curId);if(!w)return;
  const map=await buildLongMap(w),t=e.target.currentTime;const hit=map&&map.find(r=>t>=r[0]&&t<r[1]);
  const j=hit?hit[2]:-1;const cur=document.querySelector('.ps.on');
  if(cur&&+cur.dataset.ps===j)return;if(cur)cur.classList.remove('on');
  if(j>=0){const el=document.querySelector(`.ps[data-ps="${j}"]`);if(el)el.classList.add('on')}
  try{const pb=$('psBox');kpHl(j>=0?j:null,!!(pb&&pb.open))}catch(_){}   /* 한글 전체 글에서도 읽는 문장 표시 — 영어 지문을 펼쳐 읽는 중이면 화면은 그대로 */
},true);
document.addEventListener('ended',e=>{if(e.target.id==='longAudio')try{kpHl(null)}catch(_){}},true);
document.addEventListener('play',e=>{if(e.target.id==='longAudio'){const w=weeks.find(x=>x.id===curId);if(w)buildLongMap(w)}},true);
document.addEventListener('ended',e=>{if(e.target.id==='longAudio'){const c=document.querySelector('.ps.on');if(c)c.classList.remove('on')}},true);

/* ▶ 연속 듣기를 1초 누르면 지문 전체를 계속 반복 (원어민 이어 붙인 음성이면 그대로 반복, 없으면 문장을 차례로 반복) · 다시 탭하면 멈춤 */
let allLoop=false,lpT=null,lpSup=false;
document.addEventListener('pointerdown',e=>{const b=e.target.closest&&e.target.closest('#longBtn,#psAll');if(!b)return;clearTimeout(lpT);lpSup=false;
  if((b.id==='longBtn'&&longPlaying())||(b.id==='psAll'&&allLoop))return;b.classList.add('pressing');
  lpT=setTimeout(()=>{b.classList.remove('pressing');if(navigator.vibrate)try{navigator.vibrate(40)}catch(_){}
    if(b.id==='longBtn'){const a=$('longAudio');lpSup=false;b.click();lpSup=true;if(a){a.loop=true;longSync()}toast('🔁 지문 전체를 계속 반복해요 · 다시 누르면 멈춤')}
    else{lpSup=true;allLoop=true;playKind={i:-1,k:'all'};$('all').click();toast('🔁 지문 전체를 계속 반복해요 · 다시 누르면 멈춤')}},1000)},true);
['pointerup','pointercancel','pointerleave'].forEach(ev=>document.addEventListener(ev,()=>{clearTimeout(lpT);document.querySelectorAll('#longBtn.pressing,#psAll.pressing').forEach(x=>x.classList.remove('pressing'))},true));
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('#longBtn,#psAll');if(!b||!lpSup)return;lpSup=false;e.preventDefault();e.stopImmediatePropagation()},true);
document.addEventListener('contextmenu',e=>{if(e.target.closest&&e.target.closest('#longBtn,#psAll'))e.preventDefault()});
$('all').onclick=async()=>{
  const w=weeks.find(x=>x.id===curId); if(!w)return;
  stop();const my=token;const rate=+$('rate').value;
  const ids=[...document.querySelectorAll('#list .card,#bkCardSlot .card')].map(c=>+c.id.slice(1)).sort((a,b)=>a-b);
  do{for(const i of ids){if(my!==token)return;await playOne(w.sentences[i],i,rate,my)}if(allLoop&&my===token)await wait(+$('gap').value+1)}while(allLoop&&my===token);
  if(my===token)hl(null);allLoop=false;
};

/* 저장이 안 될 때 서버가 알려 준 이유를 사람 말로 — 이유를 알아야 고칠 수 있음 */
function saveErrText(e){const m=String(e&&(e.message||e.code)||e||'');
  return /quota|storage|용량/i.test(m)?'구글 드라이브 저장 공간이 가득 찼어요. 드라이브 휴지통을 비우면 다시 저장돼요.'
    :/lock/i.test(m)?'다른 저장이 끝나기를 기다리다 시간이 지났어요. 잠시 후 다시 눌러 주세요.'
    :/timeout/i.test(m)?'서버가 1분 안에 답하지 않았어요. 잠시 후 다시 눌러 주세요.'
    :/not_found/.test(m)?'서버에 이 주차가 없어요. 화면을 새로 고친 뒤 다시 해 주세요.'
    :/setup_needed|read_failed/.test(m)?'서버의 자료 폴더를 찾지 못했어요. 관리자 확인이 필요해요.'
    :`서버가 저장을 받지 않았어요${m?' ('+m.slice(0,80)+')':''}. 잠시 후 다시 눌러 주세요.`}
/* ---------- add week ---------- */
function openAdd(){
  const p=$('addPanel');p.hidden=false;
  /* 테스트 날짜 기본값: 오늘 이후 첫 토요일 (토요일에 등록하면 다음 주 토요일) */
  if(!$('fDate').value){const t=today(),d=(6-t.getDay()+7)%7||7;$('fDate').value=ymd(addDays(t,d))}
  $('fStatus').textContent='';$('fStatus').className='status';
  p.scrollIntoView({block:'start',behavior:'smooth'});
}
$('fCancel').onclick=()=>{$('addPanel').hidden=true};
/* 교재 표시 정리: 'PART 01' 같은 부(部) 제목 줄은 문장이 아니라 문단 나누기로, 단어 번호 위첨자(¹²³)는 지움 */
const PART_RE=/^(part|파트)\s*0*\d+\s*[.:]?$|^제?\s*\d+\s*부$/i;
const SUP_RE=/\s?[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g;
const unSup=t=>String(t||'').replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g,'').replace(/\s{2,}/g,' ').trim();
/* 제목 알아보기: 문장 끝에 마침표가 있어도, 단어 대부분이 대문자로 시작하면(기사 제목 꼴) 제목으로 봄 */
const TT_SMALL=/^(a|an|the|of|for|to|in|on|and|or|but|nor|with|at|by|from|as|vs\.?|into|over|amid|per)$/i;
const titleLike=t=>{const ws=String(t||'').trim().replace(/[.!]$/,'').split(/\s+/).filter(Boolean);if(ws.length<2||ws.length>16)return false;
  const big=ws.filter(x=>!TT_SMALL.test(x));return big.length>=2&&big.filter(x=>/^["“‘'(]?[A-Z0-9]/.test(x)).length/big.length>=0.8};
const noTitleFix=w=>!w.sentences.some(x=>x.isTitle)&&w.sentences.length>2&&titleLike(w.sentences[0].en);
const noWkTitle=w=>(!w.title||w.title==='제목 없음')&&w.sentences.some(x=>x.isTitle);
const needFix=w=>noTitleFix(w)||noWkTitle(w)||w.sentences.some(x=>!x.isTitle&&PART_RE.test(String(x.en||'').trim())||/[⁰¹²³⁴⁵⁶⁷⁸⁹]/.test(x.en||'')||/[⁰¹²³⁴⁵⁶⁷⁸⁹]/.test(x.ch||''));
const fixTried={};
async function fixWeek(w){fixTried[w.id]=1;const cur=weeks.find(y=>y.id===w.id)||w;
  const hasPart=cur.sentences.some(x=>!x.isTitle&&PART_RE.test(String(x.en||'').trim()));
  const out=[];let nextStart=false;
  cur.sentences.forEach(x=>{if(!x.isTitle&&PART_RE.test(String(x.en||'').trim())){nextStart=true;return}
    const o={...x,en:unSup(x.en)};if(o.ch)o.ch=unSup(o.ch);
    if(!o.isTitle&&hasPart){if(nextStart&&out.some(y=>!y.isTitle))o.pStart=true;else delete o.pStart}
    if(!o.isTitle&&nextStart)nextStart=false;out.push(o)});
  /* 문장이 바뀐 것은 음성을 새로 만들도록 기존 음성 연결을 뗌 */
  out.forEach(o=>{const orig=cur.sentences.find(y=>y.en&&unSup(y.en)===o.en&&y.en!==o.en);if(orig){delete o.audio;delete o.alt}});
  if(!out.some(o=>o.isTitle)&&out.length>2&&titleLike(out[0].en)){out[0].isTitle=true;delete out[0].pStart;if(out[1])delete out[1].pStart}   /* 긴 제목을 첫 문장으로 잘못 넣은 주차 바로잡기 */
  const tt=out.find(o=>o.isTitle),upd={sentences:JSON.parse(JSON.stringify(out))};
  if(tt&&(!cur.title||cur.title==='제목 없음'))upd.title=String(tt.en||'').replace(/\.$/,'');   /* 주차 이름도 제목으로 */
  [w,cur].forEach(y=>{y.sentences=out;if(upd.title)y.title=upd.title});
  try{await db.doc('weeks/'+w.id).update(upd)}catch(e){}
  if(w.id===curId)full()}
function splitText(raw,title){
  /* PART 줄은 빼고, 그 다음 줄부터 새 문단(PART가 있으면 PART 기준으로만 문단을 나눔) */
  const L0=[];let mark=false,blank=false;
  raw.replace(/\r/g,'').split('\n').map(x=>unSup(x)).forEach(l=>{if(!l){blank=true;return}if(PART_RE.test(l)){mark=true;return}L0.push({l,p:mark,b:blank});mark=false;blank=false});
  /* PDF·잡지에서 복사해 줄 끝마다 줄바꿈이 들어간 글: 문장이 안 끝난 줄은 다음 줄과 이어 붙임.
     문단은 빈 줄·PART, 또는 문장이 끝난 짧은 줄(문단 마지막 줄) 뒤에서만 나눔 */
  const END=/[.!?]["”’)]?$/,wrapped=L0.length>=4&&L0.filter(x=>!END.test(x.l)).length>=L0.length*0.3;
  const med=(()=>{const s=L0.map(x=>x.l.length).sort((p,q)=>p-q);return s[Math.floor(s.length/2)]||0})();
  const L=[];L0.forEach((x,i)=>{const prev=L[L.length-1],pl=L0[i-1];
    if(wrapped&&prev&&!x.p&&!x.b&&(!END.test(prev.l)||pl.l.length>=med*0.75)){prev.l+=' '+x.l;return}
    L.push({l:x.l,p:x.p||(wrapped&&x.b)})});
  const hasPart=/\n\s*(part|파트)\s*0*\d+|\n\s*제?\s*\d+\s*부\s*\n/i.test('\n'+raw.replace(/\r/g,''));
  let t=title.trim(), out=[];
  if(L.length>1&&!L[0].p&&((!/[.!?"”]$/.test(L[0].l)&&L[0].l.split(' ').length<=10)||titleLike(L[0].l))){if(!t)t=L[0].l.replace(/\.$/,'');L.shift()}
  const starts=new Set();
  for(const x of L){if(!hasPart||x.p)starts.add(out.length);out.push(...x.l.split(/(?<=[.!?]["”]?)\s+(?=[A-Z"“])/).map(y=>y.trim()).filter(Boolean))}
  const sentences=[];
  if(t)sentences.push({en:t,ko:'',vocab:[],isTitle:true});
  /* 붙여 넣은 글의 줄바꿈(문단)을 기억해 전체 지문을 문단으로 나눠 보여 줌 */
  out.forEach((en,n)=>sentences.push(n>0&&starts.has(n)&&(L.length>1)?{en,ko:'',vocab:[],pStart:true}:{en,ko:'',vocab:[]}));
  return {title:t||'제목 없음',sentences};
}
async function enrich(sentences,onStatus){
  if(!sample)throw {code:'unavailable'};
  const prompt=`다음은 한국인 성인 학습자가 일주일 동안 암기할 영어 지문의 문장 목록(JSON 배열, 순서대로)이다.
각 문장마다:
- "ko": 자연스러운 한국어 해석 한 문장. 원문에 있는 뜻만 옮긴다. 원문에 없는 대조('~이 아니라'), 강조, 추측, 설명을 덧붙이지 않고, 원문의 내용을 빼지도 않는다. 숫자·기간·고유명사는 원문 그대로.
- "vocab": 외워야 할 핵심 단어·숙어·문법 패턴 2~6개.${curProg==='gtv'?' (이 지문은 뉴스·시사 듣기 교재다. 시사 어휘와 자주 함께 쓰이는 단어 묶음(예: raise concerns, in a bid to, impose sanctions) 위주로 고른다.)':''} 각 항목은 {"t": 영어 표현(문형이면 '사역동사 make + 사람 + 동사원형'처럼 써도 됨), "m": 한국어 뜻과 필요한 경우 괄호 안 짧은 설명}
첫 항목이 제목이면 제목도 똑같이 처리한다. 입력과 같은 순서, 같은 개수로 답한다.
Reply with only JSON in this shape: {"items":[{"ko":"...","vocab":[{"t":"...","m":"..."}]}]}

문장 목록:
${JSON.stringify(sentences.map(s=>s.en))}`;
  /* 한 번에 다 보내면 답이 길어 중간에 잘려(JSON이 깨져) 정리가 통째로 실패할 때가 있음 → 6문장씩 나눠 2개씩 함께 보내고, 깨지면 그 묶음만 한 번 더 */
  const all=sentences.map(s=>s.en),N=6,parts=[];for(let i=0;i<all.length;i+=N)parts.push(all.slice(i,i+N));
  const head=prompt.slice(0,prompt.lastIndexOf('문장 목록:'))+'문장 목록:\n',out=new Array(parts.length);let done=0,lastErr=null;
  onStatus(`해석과 단어·숙어를 정리하는 중… (30초~1분)`);
  const one=async k=>{for(let a=0;a<2;a++){try{const r=await sample.json(head+JSON.stringify(parts[k]),{modelTier:'default'});const it=Array.isArray(r?.items)?r.items:[];if(it.length>=parts[k].length||a===1){out[k]=it;break}}catch(e){lastErr=e;if(a===1||(e&&e.code!=='invalid_json'))break}}
    done++;if(parts.length>1)onStatus(`해석과 단어·숙어를 정리하는 중… (${done}/${parts.length})`)};
  const q=parts.map((_,k)=>k);await Promise.all([0,1].map(async()=>{while(q.length)await one(q.shift())}));
  if(out.every(x=>!x)&&lastErr)throw lastErr;
  const items=[];parts.forEach((p,k)=>{for(let i=0;i<p.length;i++)items.push((out[k]||[])[i]||{})});
  return sentences.map((s,i)=>({...s,ko:String(items[i]?.ko||''),vocab:Array.isArray(items[i]?.vocab)?items[i].vocab.filter(v=>v&&v.t).map(v=>({t:String(v.t),m:String(v.m||'')})):[]}));
}
const errCopy=c=>({not_granted:'AI 기능이 꺼져 있어 해석·단어 자동 정리를 건너뛰었습니다. 관리자가 나중에 정리할 수 있습니다.',rate_limited:'요청이 많아 잠시 후 다시 시도해 주세요.',invalid_json:'정리 결과를 읽지 못했습니다. 다시 시도해 주세요.',unavailable:'자동 정리를 쓸 수 없는 환경입니다.'}[c]||'자동 정리에 실패했습니다. 나중에 \'해석·단어 자동 정리\'로 다시 시도할 수 있습니다.');
$('fSave').onclick=async()=>{
  const st=$('fStatus'),btn=$('fSave');
  const raw=$('fText').value.trim(), date=$('fDate').value;
  if(!raw){st.textContent='영어 지문을 붙여 넣어 주세요.';st.className='status err';return}
  if(!date){st.textContent='스터디 토요일을 선택해 주세요.';st.className='status err';return}
  if(!db){st.textContent='저장소에 연결되지 않아 저장할 수 없습니다.';st.className='status err';return}
  const pd=parse(date); if(pd.getDay()!==6){st.textContent='스터디 날짜는 토요일로 선택해 주세요.';st.className='status err';return}
  const mon=ymd(addDays(pd,-5)),wid=weekIdFor(mon);
  const ex=allWeeks.find(x=>x.id===wid);
  if(ex&&!confirm(`${pd.getMonth()+1}/${pd.getDate()} 테스트 주차에는 이미 "${ex.title}" 지문이 있어요.\n\n덮어쓰면 그 지문과 음성은 사라집니다. 정말 바꿀까요?\n(새 지문이면 '취소'를 누르고 다음 주 토요일을 고르세요)`)){st.textContent='날짜를 다시 골라 주세요.';st.className='status err';return}
  const {title,sentences}=splitText(raw,$('fTitle').value);
  btn.disabled=true;st.className='status';
  let final=sentences, note='';
  try{final=await enrich(sentences,m=>st.textContent=m)}catch(e){note=' '+errCopy(e.code)}
  try{
    st.textContent='저장하는 중…';
    const rec={title,monday:mon,sentences:final,updated:Date.now()};if(curProg==='gtv')rec.prog='gtv';if(me)rec.addedBy=me;if(nick)rec.addedByName=nick;
    await db.doc('weeks/'+wid).set(rec);
    curId=wid;view=todayView(rec);ls.set(lastKey(),wid);
    $('fText').value='';$('fTitle').value='';$('fDate').value='';
    $('addPanel').hidden=true; st.textContent='';
    full();
    if(note){$('wStatus').textContent='저장했습니다.'+note;$('wStatus').className='status err'}
    else requestAudio({id:wid,title},$('wStatus'));
  }catch(e){st.textContent=e.code==='quota_exceeded'?'저장 공간이 가득 찼습니다. 오래된 주차를 삭제해 주세요.':'저장하지 못했습니다. '+saveErrText(e);st.className='status err'}
  finally{btn.disabled=false}
};

/* 줄바꿈이 많은 글로 등록돼 문장이 중간에서 잘린 주차: 한 번 자동으로 문장을 다시 이어 나누고 해석·단어를 다시 정리해 저장 */
const rsTried={};const SEND=/[.!?]["”’)]?$/;
function fragmented(w){const b=w.sentences.filter(x=>!x.isTitle&&x.en);const f=b.filter(x=>!SEND.test(x.en.trim()));return f.length>=3&&f.length>=b.length*0.25}
async function resplitWeek(w){rsTried[w.id]=1;
  const ttl=w.sentences.filter(x=>x.isTitle),b=w.sentences.filter(x=>!x.isTitle&&x.en);
  const med=(()=>{const s=b.map(x=>x.en.length).sort((p,q)=>p-q);return s[Math.floor(s.length/2)]||0})();
  const out=[];let buf='',para=false,prevShortEnd=true;
  const flush=()=>{if(!buf)return;buf.split(/(?<=[.!?]["”’)]?)\s+(?=[A-Z"“‘(])/).map(y=>y.trim()).filter(Boolean).forEach((en,k)=>out.push(k===0&&para&&out.length?{en,ko:'',vocab:[],pStart:true}:{en,ko:'',vocab:[]}));buf='';para=false};
  b.forEach(x=>{const t=x.en.trim();if(!buf)para=prevShortEnd;buf=(buf?buf+' ':'')+t;prevShortEnd=SEND.test(t)&&t.length<med*0.75;if(SEND.test(t))flush()});flush();
  if(out.length<2||out.length>=b.length)return;
  /* AI 없이 바로 이어 붙여 저장 → 해석·단어는 비어 있으니 자동 정리(autoEnrich)가 이어서 채움 */
  const clean=[...ttl.map(t=>{const o={en:t.en,ko:t.ko||'',vocab:t.vocab||[],isTitle:true};if(t.audio)o.audio=t.audio;if(t.alt)o.alt=t.alt;return o}),...out];
  try{await db.doc('weeks/'+w.id).update({sentences:clean,longAudio:'',chunked:false,koChk:false,updated:Date.now()});
    const cw=weeks.find(x=>x.id===w.id)||w;cw.sentences=clean;cw.longAudio='';cw.chunked=false;cw.koChk=false;
    if(prog.done)delete prog.done[w.id];if(prog.weak)delete prog.weak[w.id];saveProg();autoTried[w.id]=0;
    if(curId===w.id)keepScroll(full);toast('줄바꿈 때문에 잘렸던 문장을 다시 이어 붙였어요 · 해석·단어는 곧 자동으로 채워져요')}catch(_){rsTried[w.id]=0}}
async function regenCore(w,onStatus){
    const s=await enrich(w.sentences.map(x=>({en:x.en,isTitle:!!x.isTitle})),onStatus);
    const known={};w.sentences.forEach(x=>(x.vocab||[]).forEach(v=>{if(v.audio)known[cleanTerm(v.t).toLowerCase()]=v.audio}));
    const clean=s.map((x,i)=>{const old=w.sentences[i];
      const o={en:x.en,ko:x.ko,vocab:x.vocab.map(v=>{const a=known[cleanTerm(v.t).toLowerCase()];return a?{...v,audio:a}:v})};
      if(x.isTitle)o.isTitle=true;if(old.audio)o.audio=old.audio;if(old.alt)o.alt=old.alt;if(old.pStart)o.pStart=true;return o});
    if(!clean.some(x=>x.ko))throw{code:'invalid_json'};
    await db.doc('weeks/'+w.id).update({sentences:clean,updated:Date.now()});
    return clean;
}
/* 새 주차 저장 때 AI 정리가 실패해 해석·단어가 비어 있으면, 그 주차를 여는 멤버 기기에서 한 번 자동으로 다시 정리 */
const autoTried={};
/* 해석 점검: 주차마다 한 번, 영어 원문과 한국어 해석을 대조해 원문에 없는 말을 덧붙였거나(예: '두 달이 아니라 두 주')
   빠뜨리거나 뜻이 틀린 해석만 고쳐 저장 → 모든 멤버에게 고친 해석이 보임 */
const koTried={},chTried={};
/* 귀트영 끊어 읽기 만들기: 주차마다 한 번, 모든 문장을 의미 덩어리로 나눠 s.ch에 저장 */
async function chunkWeek(w){
  chTried[w.id]=1;const list=w.sentences.map((x,n)=>({n,en:x.en})).filter(x=>x.en);if(!list.length)return;
  const prompt=`영어 뉴스 듣기를 연습하는 한국인 학습자를 위해, 각 문장을 앞에서부터 순서대로 이해할 수 있는 의미 덩어리(sense group)로 나눈다.
규칙: 원문 단어와 문장부호를 하나도 바꾸거나 빼거나 더하지 말고, 덩어리 사이에만 " / "를 넣는다. 한 덩어리는 보통 2~6단어. 주어부 / 동사부 / 목적어·보어 / 전치사구 / 접속사·관계사절 앞에서 끊는다. 아주 짧은 문장은 그대로 둬도 된다.
${JSON.stringify(list)}
{"items":[{"n":번호,"ch":"덩어리 / 덩어리 / ..."}]} 형태의 JSON으로만 답한다.`;
  try{const r=await sample.json(prompt,{modelTier:'default',bg:true});const it=(r&&Array.isArray(r.items))?r.items:[];
    const cur=weeks.find(y=>y.id===w.id)||w;let got=0;
    it.forEach(o=>{const n=+o.n,ch=String(o.ch||'').trim();const sn=cur.sentences[n];if(!sn||!ch||!chunkEnds(sn.en,ch)&&ch.indexOf('/')>=0)return;[w,cur].forEach(y=>{if(y.sentences[n])y.sentences[n].ch=ch});got++});
    if(!got)return;w.chunked=cur.chunked=Date.now();
    try{await db.doc('weeks/'+w.id).update({sentences:JSON.parse(JSON.stringify(cur.sentences)),chunked:w.chunked})}catch(e){}
    if(w.id===curId&&!wbView)cur.sentences.forEach((sn,n)=>{const c=$('c'+n),en=c&&c.querySelector('.en');if(en)en.innerHTML=wordsHtml(sn.en,n)});
  }catch(e){}
}
async function koCheck(w){
  koTried[w.id]=1;const list=w.sentences.map((x,n)=>({n,en:x.en,ko:x.ko||''})).filter(x=>x.en&&x.ko);if(!list.length)return;
  const prompt=`너는 꼼꼼한 영한 번역 검수자다. 아래는 영어 원문과 한국어 해석 쌍이다.
해석이 다음 중 하나에 해당하는 것만 골라 고친다.
- 원문에 없는 내용(대조 '~이 아니라', 강조, 추측, 부연 설명)을 덧붙임
- 원문의 내용 일부를 빠뜨림
- 뜻·숫자·기간·시제·주어를 잘못 옮김
- 한국어로 매우 어색함
문제없는 항목은 답에 넣지 않는다. 고칠 때는 원문 뜻 그대로 자연스러운 한국어 한 문장으로.
${JSON.stringify(list)}
{"fix":[{"n":번호,"ko":"고친 해석","why":"짧은 이유"}]} 형태의 JSON으로만 답한다. 고칠 것이 없으면 {"fix":[]}.`;
  try{const r=await sample.json(prompt,{modelTier:'default',bg:true});const fx=(r&&Array.isArray(r.fix))?r.fix:[];
    const cur=weeks.find(y=>y.id===w.id)||w;const changed=[];
    fx.forEach(o=>{const n=+o.n,ko=String(o.ko||'').trim();if(!ko||!cur.sentences[n]||ko===cur.sentences[n].ko)return;
      [w,cur].forEach(y=>{if(y.sentences[n])y.sentences[n].ko=ko});changed.push(n)});
    w.koChk=cur.koChk=Date.now();
    try{await db.doc('weeks/'+w.id).update({sentences:JSON.parse(JSON.stringify(cur.sentences)),koChk:w.koChk})}catch(e){}
    if(w.id===curId&&!wbView)changed.forEach(n=>{if(document.getElementById('c'+n))renderCard(n)});
  }catch(e){}
}
async function autoEnrich(w){
  if(!w||!missing0(w)||autoTried[w.id]||!sample||readOnly||!canWrite||!(window.__features||{}).ai)return;
  autoTried[w.id]=1;
  try{await regenCore(w,()=>{});toast('해석과 단어·숙어를 자동으로 정리했어요')}catch(e){}
}
async function regen(w){
  const st=$('wStatus'),btn=$('regen');btn.disabled=true;st.className='status';
  try{
    const clean=await regenCore(w,m=>st.textContent=m);
    st.textContent='해석과 단어·숙어를 다시 정리했습니다.';
    if(clean.some(x=>x.vocab.some(v=>!v.audio)))requestAudio(w,st);
  }catch(e){st.textContent=errCopy(e.code);st.className='status err';btn.disabled=false}
}
/* ---------- boot ---------- */
render();
/* 닉네임 첫 화면 */
function nicks(){try{return JSON.parse(localStorage.getItem('nicks')||'[]')}catch(e){return[]}}
function showGate(){
  const g=$('gate');g.hidden=false;
  const list=nicks();
  $('nickList').innerHTML=list.length?list.map(n=>`<button type="button" data-nick="${esc(n)}">${esc(n)}</button>`).join(''):'';
  $('nickInput').value='';setTimeout(()=>{try{$('nickInput').focus()}catch(e){}},50);
}
function setNick(n){
  nick=n;setTimeout(()=>{try{xmasApply()}catch(_){}},0);try{localStorage.setItem('nick',n);const l=nicks().filter(x=>x!==n);l.unshift(n);localStorage.setItem('nicks',JSON.stringify(l.slice(0,8)))}catch(e){}
  $('gate').hidden=true;hiddenEn.clear();doneSeen.clear();hideSeed={};$('who').hidden=false;$('whoName').textContent=n;
  loadLocalProg();attachProgRef();full();
}
$('gateForm').addEventListener('submit',e=>{e.preventDefault();const v=$('nickInput').value.trim();if(!v){$('gateMsg').textContent='닉네임을 입력해 주세요.';$('gateMsg').className='status err';return}setNick(v)});
$('nickList').addEventListener('click',e=>{const b=e.target.closest('[data-nick]');if(b)setNick(b.dataset.nick)});
$('nickChange').onclick=()=>{stop();showGate()};
try{nick=localStorage.getItem('nick')||''}catch(e){}
if(nick){$('who').hidden=false;$('whoName').textContent=nick;loadLocalProg()}else showGate();
/* 드래그 선택 → 표시 도구 막대 */
let mkSel=null;
function readSel(){
  const sel=window.getSelection();if(!sel||sel.isCollapsed||!sel.rangeCount)return null;
  const r=sel.getRangeAt(0),a=r.commonAncestorContainer,el=(a.nodeType===1?a:a.parentElement);
  const en=el&&el.closest&&el.closest('.en,.ps');if(!en)return null;
  const inPs=en.classList.contains('ps'), i=inPs?+en.dataset.ps:+en.dataset.i;if(!inPs&&hiddenEn.has(i))return null;
  const ks=[...en.querySelectorAll('[data-w]')].filter(sp=>r.intersectsNode(sp)).map(sp=>+sp.dataset.w);
  return ks.length?{i,ks}:null;
}
document.addEventListener('selectionchange',()=>{clearTimeout(window.__mkT);window.__mkT=setTimeout(()=>{mkSel=readSel();$('mkbar').hidden=!mkSel},120)});
$('mkbar').addEventListener('pointerdown',e=>e.preventDefault());
$('mkbar').addEventListener('click',e=>{
  const b=e.target.closest('[data-mk]');if(!b||!mkSel||!curId)return;
  const c=b.dataset.mk;prog.marks=prog.marks||{};const wk=prog.marks[curId]=prog.marks[curId]||{};
  const m=wk[mkSel.i]={...(wk[mkSel.i]||{})};
  mkSel.ks.forEach(k=>{if(c==='x')delete m[k];else m[k]=c});
  if(!Object.keys(m).length)delete wk[mkSel.i];
  saveProg();try{window.getSelection().removeAllRanges()}catch(_){}
  /* 화면 전체를 다시 그리지 않고 그 문장(카드·전체 지문)의 단어 색만 바꿈 → 아이패드에서 화면이 움직이지 않음 */
  const mi=mkSel.i,wk0=weeks.find(x=>x.id===curId);
  mkSel=null;$('mkbar').hidden=true;
  if(wk0){
    const mm=marksOf(curId,mi);
    document.querySelectorAll(`.ps[data-ps="${mi}"] [data-w]`).forEach(sp=>sp.classList.toggle('mk-y',!!mm[+sp.dataset.w]));
    if(!patchCardState(wk0,mi)&&!document.querySelector(`.ps[data-ps="${mi}"]`))render();
  }else render();
  toast(c==='x'?'표시를 지웠어요':'맨 아래 전체 지문에 노랑으로 표시했어요');
});
function toast(m,ms){let t=$('toast');if(!t){t=document.createElement('div');t.id='toast';t.className='toast';document.body.appendChild(t)}t.textContent=m;t.classList.add('on');clearTimeout(window.__tT);window.__tT=setTimeout(()=>t.classList.remove('on'),ms||1800)}
/* 2. 순서 연결 연습 */
/* 전체 지문 문단 나누기: 붙여 넣을 때의 문단(pStart)을 쓰고, 없으면 글자 수가 비슷하게 3문단으로 나눔 */
function parasOf(w){
  const b=w.sentences.map((_,i)=>i).filter(i=>!w.sentences[i].isTitle);if(!b.length)return [];
  if(b.some((i,n)=>n>0&&w.sentences[i].pStart)){const g=[];b.forEach((i,n)=>{if(!g.length||(n>0&&w.sentences[i].pStart))g.push([]);g[g.length-1].push(i)});return g}
  const k=Math.min(3,Math.max(1,Math.floor(b.length/2)));if(k<2)return [b];
  const len=b.map(i=>w.sentences[i].en.length),tot=len.reduce((a,c)=>a+c,0);
  const g=[[]];let acc=0;
  b.forEach((i,n)=>{const target=tot*g.length/k;if(g.length<k&&g[g.length-1].length&&acc+len[n]/2>target&&b.length-n>=k-g.length)g.push([]);g[g.length-1].push(i);acc+=len[n]});
  return g}
const bodyOf=w=>w.sentences.map((_,i)=>i).filter(i=>!w.sentences[i].isTitle);
function seqHtml(w){
  const b=bodyOf(w);if(!b.length)return '';
  const p=Math.max(0,Math.min(seqPos,b.length-1)), j=b[p], cur=w.sentences[j];
  const ttl=w.sentences.find(x=>x.isTitle), prev=p===0?(ttl?ttl.en:'(시작)'):w.sentences[b[p-1]].en;
  return `<div class="seq">
    <div class="seq-step">${p+1} / ${b.length}</div>
    <div class="seq-prev"><span>${p===0?'제목':'앞 문장'}</span>${esc(prev)}</div>
    <div class="seq-q"><span>다음 문장은?</span>${seqShow?`<b>${esc(cur.en)}</b><em>${esc(cur.ko||'')}</em>`:seqHint?`<em>힌트: ${esc(cur.ko||'')}</em>`:`<em class="dim">써 보거나 🎤로 말해 본 뒤 채점하세요</em>`}</div>
    <textarea id="seqIn" rows="2" placeholder="다음 문장을 영어로 써 보세요" autocapitalize="sentences" spellcheck="false">${esc(seqAns[w.id+'|'+p]||'')}</textarea>
    <div class="seq-act">${micBtn('seqIn')}<button class="primary" id="seqCheck" data-j="${j}">채점</button><button class="ghost" id="seqRetry">↺ 다시 하기</button></div>
    <div id="seqRes"></div>
    <div class="seq-act">
      <button class="ghost" id="seqPrev"${p===0?' disabled':''}>◀ 이전</button>
      ${seqShow?'':`<button class="ghost" id="seqHint">${seqHint?'힌트 숨기기':'한글 힌트'}</button>`}
      <button class="ghost" id="seqShow">${seqShow?'정답 숨기기':'정답 보기'}</button>
      ${seqShow?`<button class="ghost" id="seqPlay" data-j="${j}">▶ 듣기</button>`:''}
      <button class="primary" id="seqNext">${p===b.length-1?'처음부터':'다음 ▶'}</button>
    </div></div>`;
}
/* 2-1. 질문에 답하기: 지문 문장마다 '그 문장이 답이 되는 쉬운 영어 질문'을 AI가 한 번 만들어 주차에 저장 → 질문을 듣고 외운 문장으로 대답 */
let qqPos=0,qqShow=false,qqKo=false,qqBusy={},qqErr={};const qqAns={};
function qqList(w){const qs=w.qs||[];return qs.filter(q=>q&&w.sentences[q.i]&&!w.sentences[q.i].isTitle)}
async function makeQs(w){
  if(qqBusy[w.id]||!sample)return;qqBusy[w.id]=1;delete qqErr[w.id];qqPatch();
  const b=bodyOf(w);
  const prompt=`다음은 한국인 초보 영어 학습자가 외우는 지문의 문장 목록이다(JSON 배열, 순서대로).
각 문장마다, 그 문장을 그대로 말하면 자연스러운 대답이 되는 짧고 쉬운 영어 질문을 하나씩 만든다.
- 질문은 지문 속 화자("I")에게 묻는 말투로, 대부분 you를 써서 묻는다. 예: "When did your daughter start her exams?"
- 쉬운 단어로 5~12단어. 대답 문장의 핵심 표현을 질문에 그대로 쓰지 않는다(정답을 알려 주지 않게).
- 인용문이나 이어지는 짧은 문장도 앞뒤 흐름에 맞는 질문을 만든다.
- "ko": 질문의 자연스러운 한국어 뜻.
입력과 같은 순서, 같은 개수로 답한다.
Reply with only JSON: {"items":[{"q":"...","ko":"..."}]}

문장 목록:
${JSON.stringify(b.map(i=>w.sentences[i].en))}`;
  try{
    const res=await sample.json(prompt,{modelTier:'default'});const it=Array.isArray(res?.items)?res.items:[];
    const qs=b.map((i,n)=>({i,q:String(it[n]?.q||'').trim(),ko:String(it[n]?.ko||'').trim()})).filter(x=>x.q);
    if(!qs.length)throw{code:'invalid_json'};
    w.qs=qs;{const cur=weeks.find(x=>x.id===w.id);if(cur)cur.qs=qs}
    try{await db.doc('weeks/'+w.id).update({qs})}catch(_){}
  }catch(e){qqErr[w.id]=e&&e.code==='rate_limited'?'요청이 많습니다. 잠시 후 다시 열어 주세요.':'질문을 만들지 못했습니다. 아래 버튼으로 다시 시도해 주세요.'}
  delete qqBusy[w.id];qqPatch();
}
function qqPatch(){const b=$('qqBody'),w=weeks.find(x=>x.id===curId);if(b&&w)b.innerHTML=qqHtml(w)}
function qqHtml(w){
  const L=qqList(w);
  if(!L.length){
    if(qqBusy[w.id])return `<p class="load" style="margin-top:10px">이 지문으로 질문을 만드는 중… (20~40초)</p>`;
    if(!sample)return `<p class="hint" style="margin-top:10px">AI 기능이 켜져 있어야 질문을 만들 수 있어요.</p>`;
    return `<div class="seq">${qqErr[w.id]?`<p class="load">${esc(qqErr[w.id])}</p>`:'<p class="hint">펼치면 이 지문으로 질문을 만들어요.</p>'}<div class="seq-act"><button class="primary" id="qqMake">질문 만들기</button></div></div>`}
  const p=Math.max(0,Math.min(qqPos,L.length-1)),Q=L[p],s=w.sentences[Q.i],key=w.id+'|'+Q.i;
  return `<div class="seq">
    <div class="seq-step">${p+1} / ${L.length}</div>
    <div class="seq-q qq-q"><span>질문 <button class="vplay" id="qqSay" aria-label="질문 듣기">🔊</button></span><b>${esc(Q.q)}</b>${qqKo&&Q.ko?`<em>${esc(Q.ko)}</em>`:''}</div>
    <textarea id="qqIn" rows="2" placeholder="외운 문장으로 대답해 보세요" autocapitalize="sentences" spellcheck="false">${esc(qqAns[key]||'')}</textarea>
    <div class="seq-act">${micBtn('qqIn')}<button class="primary" id="qqCheck">채점</button><button class="ghost" id="qqRetry">↺ 다시 하기</button></div>
    <div id="qqRes"></div>
    ${qqShow?`<div class="seq-q"><span>정답 (${numLabel(w,Q.i)}번)</span><b>${esc(s.en)}</b><em>${esc(s.ko||'')}</em></div>`:''}
    <div class="seq-act">
      <button class="ghost" id="qqPrev"${p===0?' disabled':''}>◀ 이전</button>
      <button class="ghost" id="qqKo">${qqKo?'뜻 숨기기':'한글 뜻'}</button>
      <button class="ghost" id="qqShow">${qqShow?'정답 숨기기':'정답 보기'}</button>
      ${qqShow?`<button class="ghost" id="qqPlay">▶ 듣기</button>`:''}
      <button class="primary" id="qqNext">${p===L.length-1?'처음부터':'다음 ▶'}</button>
    </div></div>`;
}
document.addEventListener('input',e=>{if(e.target.id==='qqIn'){const w=weeks.find(x=>x.id===curId);if(!w)return;const L=qqList(w),Q=L[Math.min(qqPos,L.length-1)];if(Q)qqAns[w.id+'|'+Q.i]=e.target.value}});
document.addEventListener('click',async e=>{
  const t=e.target.closest&&e.target.closest('#qqMake,#qqSay,#qqCheck,#qqPrev,#qqNext,#qqKo,#qqShow,#qqPlay,#qqRetry');if(!t)return;
  e.preventDefault();e.stopPropagation();
  const w=weeks.find(x=>x.id===curId);if(!w)return;const L=qqList(w);
  if(t.id==='qqMake'){makeQs(w);return}
  const p=Math.max(0,Math.min(qqPos,L.length-1)),Q=L[p];if(!Q)return;const s=w.sentences[Q.i];
  if(t.id==='qqSay'){stop();ttsSpeak(Q.q,+$('rate').value*0.95);return}
  if(t.id==='qqPlay'){stop();const my=token;await playOne(s,Q.i,+$('rate').value,my,true);return}
  if(t.id==='qqRetry'){const ta=$('qqIn');if(ta)ta.value='';qqAns[w.id+'|'+Q.i]='';const box=$('qqRes');if(box)box.innerHTML='';return}
  if(t.id==='qqKo'){qqKo=!qqKo;qqPatch();return}
  if(t.id==='qqShow'){qqShow=!qqShow;qqPatch();return}
  if(t.id==='qqPrev'||t.id==='qqNext'){micStop();qqPos=t.id==='qqPrev'?Math.max(0,p-1):(p>=L.length-1?0:p+1);qqShow=false;qqPatch();
    const nw=qqList(w)[qqPos];if(nw){stop();ttsSpeak(nw.q,+$('rate').value*0.95)}return}
  if(t.id==='qqCheck'){const ta=$('qqIn'),v=ta?ta.value:'';if(!v.trim()){toast('먼저 써 보거나 🎤로 말해 보세요');return}
    micStop();const r=gradeText(s.en,v);recordWeak(w.id,Q.i,r,false);saveProg();
    const box=$('qqRes');if(box)box.innerHTML=`<div class="seq-r ${r.perfect?'ok':''}"><b>${r.perfect?'🎉 완벽해요':r.almost?'거의 완벽 (쉼표만)':r.score+'%'}</b>${r.perfect?`<div class="wr-diff">${esc(s.en)}</div>`:`<em>${errCount(r)}</em>${diffHtml(r)}`}</div>`;if(box){const rb=box.querySelector('.seq-r');if(r.perfect)celebrateBox(rb);else{perfRun=0;if(r.almost)cheer(rb,'close')}}
    if(ta)ta.blur();return}
},true);
/* 2-2. 숙어로 문장 만들기: 이번 주 단어·숙어로 '내 문장'을 만들어 말하거나 쓰고 AI가 짧게 첨삭 (오늘 문장 표현부터) */
let mkPos=0,mkBusy=false,mkErr='',mkRes=null,mkHint=false;const mkDraft={};
/* 이번 주 핵심 표현 10개: AI가 한 번 골라 주차에 저장(모두 같이), 고르기 전에는 여러 단어로 된 숙어를 우선 */
function allItems(w){const out=[],seen=new Set();w.sentences.forEach((s,i)=>(s.vocab||[]).forEach((v,j)=>{const k=cleanTerm(v.t).toLowerCase();if(v.t&&!seen.has(k)){seen.add(k);out.push({i,j,v})}}));return out}
function keyTen(w){const A=allItems(w);const ok=Array.isArray(w.key10)?w.key10.filter(k=>A.some(x=>x.i+'-'+x.j===k)):[];
  if(ok.length>=Math.min(10,A.length))return ok.slice(0,10);
  const sc=x=>{const n=cleanTerm(x.v.t).split(/\s+/).length;return (n>1?100:0)+Math.min(n,4)*5+cleanTerm(x.v.t).length*.1};
  return A.slice().sort((a,b)=>sc(b)-sc(a)).slice(0,10).map(x=>x.i+'-'+x.j)}
const key10Busy={};
async function makeKey10(w){
  if(Array.isArray(w.key10)&&w.key10.length||key10Busy[w.id]||!sample)return;const A=allItems(w);if(A.length<=10)return;key10Busy[w.id]=1;
  try{const j=await sample.json(`한국인 초보 영어 학습자가 이번 주 지문에서 꼭 외워야 할 핵심 단어·숙어 10개를 고른다.
기준: ${progOf(w)==='gtv'?'뉴스·시사에서 자주 나오는 어휘와 함께 쓰이는 단어 묶음(collocation) 우선,':'일상 회화에서 자주 쓰고 다른 문장에도 활용하기 좋은 숙어·구동사·덩어리 표현 우선,'} 너무 쉬운 단어(예: yesterday, daughter)나 지문에만 쓰이는 고유한 단어는 제외.
번호 목록 중 10개의 번호만 중요한 순서대로 고른다.
${A.map((x,n)=>n+'. '+x.v.t+' — '+(x.v.m||'')).join('\n')}
JSON만: {"pick":[번호,...]}`,{modelTier:'default'});
    const pick=(Array.isArray(j?.pick)?j.pick:[]).map(Number).filter(n=>A[n]).slice(0,10).map(n=>A[n].i+'-'+A[n].j);
    if(pick.length>=5){w.key10=pick;{const cur=weeks.find(x=>x.id===w.id);if(cur)cur.key10=pick}try{await db.doc('weeks/'+w.id).update({key10:pick})}catch(_){}}
  }catch(_){}
  delete key10Busy[w.id];gsOrder=null;mkPatch();gsPatch();
}
function mkItems(w){const K=new Set(keyTen(w));
  const today=(()=>{try{const d=plan(w),v=todayView(w);return v&&v[0]==='d'?(d[+v.slice(1)]||[]):[]}catch(_){return []}})();
  const A=allItems(w).filter(x=>K.has(x.i+'-'+x.j)).map(x=>({...x,today:today.includes(x.i)}));
  const ord=[...K];return A.sort((a,b)=>(b.today-a.today)||(ord.indexOf(a.i+'-'+a.j)-ord.indexOf(b.i+'-'+b.j)))}
const mkKey=(w,it)=>w.id+'|'+it.i+'-'+it.j;
function mkPatch(){const b=$('mkBody'),w=weeks.find(x=>x.id===curId);if(b&&w)b.innerHTML=mkHtml(w)}
function mkHtml(w){
  const L=mkItems(w);if(!L.length)return `<p class="hint" style="margin-top:10px">이 주차에는 아직 단어·숙어가 없어요.</p>`;
  const p=Math.max(0,Math.min(mkPos,L.length-1)),it=L[p],k=mkKey(w,it),s=w.sentences[it.i],mine=((prog.mine||{})[k]||[]);
  const res=mkRes&&mkRes.k===k?mkRes:null;
  return `<div class="seq">
    <div class="seq-step">${p+1} / ${L.length}${it.today?' · 📖 오늘':''}</div>
    <div class="seq-q mk-q"><span>이 표현으로 내 문장 만들기 <button class="vplay" id="mkSay" aria-label="듣기">🔊</button></span><b>${esc(it.v.t)}</b><em>${esc(it.v.m||'')}</em></div>
    ${mkHint?`<div class="seq-prev"><span>지문에서는 이렇게 썼어요</span>${esc(s.en)}<em style="font-style:normal;font-size:.84rem">${esc(s.ko||'')}</em></div>`:''}
    <textarea id="mkIn" rows="2" placeholder="예: 내 생활·일·가족 이야기로 한 문장" autocapitalize="sentences" spellcheck="false">${esc(mkDraft[k]||'')}</textarea>
    <div class="seq-act">${micBtn('mkIn')}<button class="primary" id="mkCheck"${mkBusy?' disabled':''}>${mkBusy?'첨삭 중…':'첨삭 받기'}</button><button class="ghost" id="mkRetry">↺ 다시 하기</button></div>
    ${mkErr?`<p class="load">${esc(mkErr)}</p>`:''}
    ${res?`<div class="seq-r ${res.ok?'ok':''}"><b>${res.ok?'✅ 자연스러워요':'✏️ 이렇게 고쳐 보세요'}</b>${res.ok?`<div class="wr-diff">${esc(res.fixed)}</div>`:diffHtml(gradeText(res.fixed,res.user))}${res.better&&res.better!==res.fixed?`<em>더 자연스럽게: ${esc(res.better)}</em>`:''}${res.tip?`<em>${esc(res.tip)}</em>`:''}<div class="seq-act"><button class="ghost" id="mkPlay">▶ 고친 문장 듣기</button></div></div>`:''}
    ${(()=>{const nk=x=>String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim(),seen=new Set(),uq=mine.slice().reverse().filter(x=>{const t=nk(x.fixed);if(seen.has(t))return false;seen.add(t);return true});
      return uq.length?`<details class="mk-mine"><summary>📒 이 표현으로 만든 내 문장 ${uq.length}</summary>${uq.map(x=>`<div class="mk-line">${esc(x.fixed)}</div>`).join('')}</details>`:''})()}
    <div class="seq-act">
      <button class="ghost" id="mkPrev"${p===0?' disabled':''}>◀ 이전</button>
      <button class="ghost" id="mkHintBtn">${mkHint?'힌트 숨기기':'지문 문장 힌트'}</button>
      <button class="primary" id="mkNext">${p===L.length-1?'처음부터':'다음 ▶'}</button>
    </div></div>`;
}
document.addEventListener('input',e=>{if(e.target.id==='mkIn'){const w=weeks.find(x=>x.id===curId);if(!w)return;const L=mkItems(w),it=L[Math.min(mkPos,L.length-1)];if(it)mkDraft[mkKey(w,it)]=e.target.value}});
document.addEventListener('click',async e=>{
  const t=e.target.closest&&e.target.closest('#mkSay,#mkCheck,#mkRetry,#mkPrev,#mkNext,#mkHintBtn,#mkPlay');if(!t)return;
  e.preventDefault();e.stopPropagation();
  const w=weeks.find(x=>x.id===curId);if(!w)return;const L=mkItems(w),p=Math.max(0,Math.min(mkPos,L.length-1)),it=L[p];if(!it)return;const k=mkKey(w,it),s=w.sentences[it.i];
  if(t.id==='mkSay'){stop();speak(cleanTerm(it.v.t)||it.v.t,0.9,wordUrl(it.v.audio,it.v.t));return}
  if(t.id==='mkPlay'){if(mkRes&&mkRes.fixed){stop();ttsSpeak(mkRes.fixed,+$('rate').value)}return}
  if(t.id==='mkHintBtn'){mkHint=!mkHint;mkPatch();return}
  if(t.id==='mkRetry'){micStop();mkDraft[k]='';mkRes=null;mkErr='';mkPatch();return}
  if(t.id==='mkPrev'||t.id==='mkNext'){micStop();mkPos=t.id==='mkPrev'?Math.max(0,p-1):(p>=L.length-1?0:p+1);mkRes=null;mkErr='';mkHint=false;mkPatch();return}
  if(t.id==='mkCheck'){
    const ta=$('mkIn'),u=(ta?ta.value:'').trim();if(!u){toast('먼저 써 보거나 🎤로 말해 보세요');return}
    if(!sample){mkErr='AI 기능이 켜져 있어야 첨삭할 수 있어요.';mkPatch();return}
    micStop();mkBusy=true;mkErr='';mkRes=null;mkDraft[k]=u;mkPatch();
    const prompt=`너는 한국인 초보 영어 학습자의 영작을 다정하게 고쳐 주는 영어 강사다.
학습자가 아래 표현을 써서 자기 문장을 만들었다.
[표현] ${it.v.t} — ${it.v.m||''}
[지문에서 쓰인 문장] ${s.en}
[학습자 문장] ${u}
(학습자 문장은 한국어가 섞였거나 음성 인식으로 받아 적어 철자가 이상할 수 있다. 뜻을 짐작해 고친다.)
규칙:
- "ok": 문법과 뜻이 자연스럽고 표현을 맞게 썼으면 true (사소한 대소문자·마침표는 무시).
- "fixed": 학습자의 뜻을 최대한 살려, 가장 적게 고친 올바른 영어 문장 하나. ok면 학습자 문장을 다듬어 그대로.
- "better": 원어민이 더 자연스럽게 말하는 문장 하나 (fixed와 같으면 빈 문자열).
- "tip": 무엇을 왜 고쳤는지 한국어 한 문장 (ok면 칭찬 한 마디와 함께 다음에 써 볼 만한 활용 한 가지).
JSON만 답한다: {"ok":true,"fixed":"...","better":"...","tip":"..."}`;
    try{
      const j=await sample.json(prompt,{modelTier:'default',limit:50000});
      const fixed=String(j?.fixed||'').trim();if(!fixed)throw{code:'invalid_json'};
      mkRes={k,user:u,ok:!!j.ok,fixed,better:String(j.better||'').trim(),tip:String(j.tip||'').trim(),fresh:1};
      prog.mine=prog.mine||{};{const nk=x=>String(x||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();prog.mine[k]=((prog.mine[k]||[]).filter(x=>nk(x.fixed)!==nk(fixed)).concat([{u,fixed,at:Date.now()}])).slice(-10)}saveProg();
    }catch(err){mkErr=err&&err.code==='rate_limited'?'요청이 많습니다. 잠시 후 다시 눌러 주세요.':err&&err.code==='network'?'답이 늦어 멈췄습니다. 다시 눌러 주세요.':'첨삭을 받지 못했습니다. 다시 눌러 주세요.'}
    mkBusy=false;mkPatch();if(mkRes&&mkRes.fresh){delete mkRes.fresh;if(mkRes.ok){const rb=document.querySelector('#mkBody .seq-r');celebrateBox(rb)}}return}
},true);
/* 2-3. 영어로 설명하고 맞히기 (토요일 스터디 게임 연습)
   맞히기: AI가 만든 쉬운 영어 설명을 듣고 어떤 표현인지 맞힘 / 설명하기: 표현을 쓰지 않고 영어로 설명하면 AI가 듣는 사람이 되어 맞혀 봄 */
const gsSeen=new Set(),gsGot=new Set();let gsAuto=null;let gsMode='guess',gsPos=0,gsOrder=null,gsHint=0,gsShow=false,gsRes=null,gsBusy=false,gsErr='',gsScore={ok:0,tried:0},gsClueBusy={},gsClueErr={},gsTimer=null,gsLeft=0;const gsDraft={};
function gsItems(w){const L=mkItems(w);if(!gsOrder||gsOrder.wid!==w.id||gsOrder.n!==L.length){const idx=L.map((_,k)=>k);for(let k=idx.length-1;k>0;k--){const r=Math.floor(Math.random()*(k+1));[idx[k],idx[r]]=[idx[r],idx[k]]}gsOrder={wid:w.id,n:L.length,idx}}return gsOrder.idx.map(k=>L[k])}
/* 🎯 게임용 영어 설명 (v2): 학습자 사전(옥스퍼드·롱맨·케임브리지 학습자용) 방식으로 깊이 있게
   def 사전식 정의 · use 쓰는 상황 · ex 빈칸 예문 · syn 비슷한 말/반대말 · pos 품사 · reg 말투 · col 함께 쓰는 말 · nu 뉘앙스(한국어) · ex2 예문 2개
   4개씩 나눠 만들어 주차에 저장(w.clue2) — 예전 한 줄 설명(w.clues)은 새 설명이 생기기 전까지만 사용 */
const clueOf=(w,k)=>{const c2=(w.clue2||{})[k];if(c2&&c2.def)return c2;const c=(w.clues||{})[k];return c?{def:c,old:true}:null};
const gsClueTried=new Set();   /* 자동으로 새로 만들기는 주차마다 한 번만 */
async function makeClues(w,force){
  if(gsClueBusy[w.id]||!sample)return;gsClueTried.add(w.id);gsClueBusy[w.id]=1;delete gsClueErr[w.id];gsPatch();
  const all=mkItems(w),L=all.filter(x=>force||!((w.clue2||{})[x.i+'-'+x.j]||{}).def);
  try{
    for(let b=0;b<L.length;b+=4){const part=L.slice(b,b+4);
      const res=await sample.json(`한국인 영어 학습자 모임에서 '영어로 설명하고 맞히기' 게임을 한다. 설명을 듣고 표현을 맞혀야 하므로, 학습자용 영영사전(Oxford Learner's, Longman, Cambridge 학습자 사전) 수준으로 정확하고 섬세하게 풀어 준다. 사전 문장을 그대로 베끼지 말고 쉬운 말로 다시 쓴다.
표현마다 아래 항목을 만든다.
- "def": 영영사전식 정의 2~3문장(25~45단어). 핵심 의미 → 어떤 느낌·정도인지 → 주로 누가/무엇이 하는지까지. 중학~고1 수준 단어.
- "use": 이 표현을 쓰는 구체적인 상황 한 문장(영어). 예: "You might say this when ..."
- "ex": 표현 자리를 ____ 로 비운 자연스러운 영어 예문 하나.
- "syn": 비슷한 말 1~2개와(있으면) 반대말 1개. 예: "similar: resume, go back / opposite: quit"
- "pos": 품사·형태 (예: "phrasal verb", "idiom", "noun phrase", "verb + to-infinitive")
- "reg": 말투 (예: "informal, spoken", "neutral", "formal, news")
- "col": 자주 함께 쓰는 말 2~3개 배열 (예: ["return to work after maternity leave","be ready to return to work"])
- "nu": 한국어 2~3문장. 비슷한 표현과의 차이, 한국인이 자주 틀리는 점(전치사·관사·시제 등).
- "ex2": 실제로 쓰는 예문 2개 [{"en":"...","ko":"..."}]
규칙: def·use·syn·ex 에는 표현에 들어 있는 단어(관사·전치사·대명사 제외)를 절대 쓰지 않는다(비슷한 말에도 같은 단어 금지, 예: nap time → nap 금지). ex2·col 에는 써도 된다. 숙어는 pos를 idiom, 동사+부사/전치사 덩어리는 phrasal verb로 구분한다.
입력과 같은 순서, 같은 개수로 답한다.
JSON만: {"items":[{"def":"...","use":"...","ex":"...","syn":"...","pos":"...","reg":"...","col":["..."],"nu":"...","ex2":[{"en":"...","ko":"..."}]}]}
표현 목록: ${JSON.stringify(part.map(x=>x.v.t+' ('+(x.v.m||'')+')'))}
${part.some(x=>w.sentences[x.i])?'참고(지문 속 문장): '+JSON.stringify(part.map(x=>(w.sentences[x.i]||{}).en||'')):''}`,{modelTier:'default',limit:90000});
      const it=Array.isArray(res?.items)?res.items:[];const add={};
      part.forEach((x,n)=>{const o=it[n];if(o&&o.def)add[x.i+'-'+x.j]={def:String(o.def).trim(),use:String(o.use||'').trim(),ex:String(o.ex||'').trim(),syn:String(o.syn||'').trim(),pos:String(o.pos||'').trim(),reg:String(o.reg||'').trim(),col:Array.isArray(o.col)?o.col.slice(0,3).map(String):[],nu:String(o.nu||'').trim(),ex2:Array.isArray(o.ex2)?o.ex2.slice(0,2).filter(e=>e&&e.en):[]}});
      if(!Object.keys(add).length)throw{code:'invalid_json'};
      const cur=weeks.find(x=>x.id===w.id)||w;const c2={...(cur.clue2||{}),...add};[w,cur].forEach(y=>y.clue2=c2);
      try{await db.doc('weeks/'+w.id).update({clue2:c2})}catch(_){}
      gsPatch()}
  }catch(e){gsClueErr[w.id]='설명을 만들지 못했어요. 아래 버튼으로 다시 시도해 주세요.'}
  delete gsClueBusy[w.id];gsPatch();
}
/* 힌트는 쉬운 순서가 아니라 '점점 결정적인' 순서: 상황 → 빈칸 예문 → 비슷한 말 → 한국어 뜻 → 글자 모양 */
function gsHints(C,it){const H=[];if(C&&C.use)H.push(['상황',C.use]);if(C&&C.ex)H.push(['빈칸 예문',C.ex]);if(C&&C.syn)H.push(['비슷한 말',C.syn]);H.push(['뜻',it.v.m||'']);H.push(['모양',gsMask(it.v.t)]);return H}
/* 📖 사전 노트: 맞히거나 정답을 보면 펼쳐짐 */
function gsNote(C,it){if(!C||C.old)return '';
  return `<div class="gs-note hl-zone"><div class="gs-nh">📖 사전 노트 · <b>${esc(it.v.t)}</b>${C.pos?` <i>${esc(C.pos)}</i>`:''}${C.reg?` <i>${esc(C.reg)}</i>`:''}</div>
    ${C.col&&C.col.length?`<div><span>자주 함께 쓰는 말</span>${C.col.map(x=>`<p>${esc(x)}</p>`).join('')}</div>`:''}
    ${C.nu?`<div><span>뉘앙스 · 주의할 점</span><p>${esc(C.nu)}</p></div>`:''}
    ${C.ex2&&C.ex2.length?`<div><span>예문</span>${C.ex2.map(e=>`<p><button class="vplay" data-t="${esc(e.en)}" data-a="" aria-label="예문 듣기">🔊</button> ${esc(e.en)}${e.ko?`<br><small>${esc(e.ko)}</small>`:''}</p>`).join('')}</div>`:''}
    <em>다 읽었으면 [다음 ▶]을 눌러 넘어가요</em></div>`}
function gsPatch(){const b=$('gsBody'),w=weeks.find(x=>x.id===curId);if(b&&w)b.innerHTML=gsHtml(w)}
const gsNorm=t=>cleanTerm(String(t||'')).toLowerCase().replace(/\b(someone|something|somebody|sb|sth|one's|ones)\b/g,' ').replace(/[^a-z0-9 ]+/g,' ').replace(/\s+/g,' ').trim();
function gsMatch(term,ans){const T=gsNorm(term).split(' ').filter(x=>x.length>2||gsNorm(term).split(' ').length===1),A=gsNorm(ans).split(' ');if(!T.length)return false;
  return T.every(t=>A.some(a=>a===t||(t.length>4&&a.slice(0,t.length-2)===t.slice(0,t.length-2))||(a.length>3&&t.startsWith(a.slice(0,4))&&Math.abs(a.length-t.length)<=3)))}
function gsMask(t){return cleanTerm(t).split(' ').map(w=>w.length<=2?w:w[0]+'_'.repeat(w.length-1)).join(' ')}
function gsHtml(w){
  const L=gsItems(w);if(!L.length)return `<p class="hint" style="margin-top:10px">이 주차에는 아직 단어·숙어가 없어요.</p>`;
  const tabs=`<div class="gs-tabs"><button class="${gsMode==='guess'?'on':''}" id="gsTabG">👂 듣고 맞히기</button><button class="${gsMode==='explain'?'on':''}" id="gsTabE">🗣 내가 설명하기</button></div>`;
  const p=Math.max(0,Math.min(gsPos,L.length-1)),it=L[p],key=w.id+'|'+it.i+'-'+it.j;
  const nav=`<div class="seq-act"><button class="ghost" id="gsPrev"${p===0?' disabled':''}>◀ 이전</button><button class="primary" id="gsNext">${p===L.length-1?'처음부터':'다음 ▶'}</button></div>`;
  if(gsMode==='guess'){
    const C=clueOf(w,it.i+'-'+it.j),clue=C&&C.def;
    if(C&&C.old&&!gsClueBusy[w.id]&&!gsClueErr[w.id]&&!gsClueTried.has(w.id)&&toolOpen.gsBox&&sample)setTimeout(()=>makeClues(w),0);   /* 예전 한 줄 설명 → 깊이 있는 설명으로 자동 새로 만들기 */
    if(!clue){
      if(gsClueBusy[w.id])return tabs+`<p class="load" style="margin-top:10px">게임용 영어 설명을 만드는 중… (20~60초)</p>`;
      return tabs+`<div class="seq">${gsClueErr[w.id]?`<p class="load">${esc(gsClueErr[w.id])}</p>`:'<p class="hint">이 주차의 게임용 영어 설명을 먼저 만들어요.</p>'}<div class="seq-act"><button class="primary" id="gsMake"${sample?'':' disabled'}>설명 만들기</button></div></div>`}
    const res=gsRes&&gsRes.key===key?gsRes:null;
    return tabs+`<div class="seq">
      <div class="seq-step">${p+1} / ${L.length}${gsScore.tried?` · 맞힘 ${gsScore.ok}/${gsScore.tried}`:''}</div>
      <div class="seq-q gs-clue"><span>영어 설명${C.pos?` · <i>${esc(C.pos)}</i>`:''} <button class="vplay" id="gsSay" aria-label="설명 듣기">🔊</button></span><b>${esc(clue)}</b>
        ${gsHints(C,it).slice(0,gsHint).map((h,n)=>`<em class="gs-h"><span>힌트 ${'①②③④⑤'[n]} ${h[0]}</span> ${esc(h[1])}</em>`).join('')}
        ${C.old&&gsClueBusy[w.id]?'<em class="load">더 자세한 설명으로 새로 만드는 중…</em>':''}</div>
      <input class="qz-in" id="gsIn" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="영어로 쓰면 바로 채점돼요" value="${esc(gsDraft[key]||'')}">
      <div class="seq-act">${micBtn('gsIn')}<button class="ghost" id="gsCheck"${gsGot.has(key)?' disabled':''}>${gsGot.has(key)?'✓ 맞힘':'채점'}</button>${gsHint<gsHints(C,it).length?`<button class="ghost" id="gsHintBtn">💡 힌트 ${gsHint+1}/${gsHints(C,it).length}</button>`:''}<button class="ghost" id="gsShowBtn">정답 보기</button></div>
      ${res?`<div class="seq-r ${res.ok?'ok':''}"><b>${res.ok?'🎉 정답!':'🤔 아쉬워요, 다시 해 보세요'}</b>${res.ok?`<div class="wr-diff">${esc(it.v.t)} · ${esc(it.v.m||'')}</div>`:''}</div>`:''}
      ${gsShow&&!(res&&res.ok)?`<div class="seq-q"><span>정답</span><b>${esc(it.v.t)}</b><em>${esc(it.v.m||'')}</em></div>`:''}
      ${(gsShow||(res&&res.ok))?gsNote(C,it):''}
      ${nav}</div>`;
  }
  const res=gsRes&&gsRes.key===key?gsRes:null;
  return tabs+`<div class="seq">
    <div class="seq-step">${p+1} / ${L.length}${gsScore.tried?` · AI가 맞힘 ${gsScore.ok}/${gsScore.tried}`:''}</div>
    <div class="seq-q gs-card"><span>이 표현을 <b>쓰지 말고</b> 영어로 설명해 보세요</span><b class="gs-term">${esc(it.v.t)}</b><em>${esc(it.v.m||'')}</em>
      <div class="gs-timer"><button class="ghost" id="gsTime">${gsLeft>0?`⏱ ${gsLeft}초`:'⏱ 60초 타이머'}</button></div></div>
    <textarea id="gsEx" rows="2" placeholder="예: It means ... / You do this when ..." autocapitalize="sentences" spellcheck="false">${esc(gsDraft['ex|'+key]||'')}</textarea>
    <div class="seq-act">${micBtn('gsEx')}<button class="primary" id="gsJudge"${gsBusy?' disabled':''}>${gsBusy?'AI가 듣는 중…':'AI가 맞혀 보기'}</button><button class="ghost" id="gsExRe">↺ 다시 하기</button></div>
    ${gsErr?`<p class="load">${esc(gsErr)}</p>`:''}
    ${res?`<div class="seq-r ${res.ok?'ok':''}"><b>${res.ok?'🎉 AI가 맞혔어요!':'🤔 AI는 다른 걸 떠올렸어요'}</b><em>AI의 추측: <b>${esc(res.guess||'?')}</b></em>${res.used?`<em>⚠️ 설명에 정답 단어가 들어 있어요. 게임에서는 반칙!</em>`:''}${res.fixed?`<em>고친 설명: ${esc(res.fixed)}</em>`:''}${res.better?`<em>이렇게 설명해도 좋아요: ${esc(res.better)}</em>`:''}${res.tip?`<em>${esc(res.tip)}</em>`:''}</div>`:''}
    ${nav}</div>`;
}
document.addEventListener('input',e=>{const id=e.target.id;if(id!=='gsIn'&&id!=='gsEx')return;const w=weeks.find(x=>x.id===curId);if(!w)return;const L=gsItems(w),it=L[Math.min(gsPos,L.length-1)];if(!it)return;const key=w.id+'|'+it.i+'-'+it.j;gsDraft[id==='gsIn'?key:'ex|'+key]=e.target.value;
  /* 쓰면 바로 채점: 맞으면 즉시, 아니면 손을 멈추고 1.5초 뒤 (정답 확인을 따로 누르지 않아도 됨) */
  if(id==='gsIn'&&!gsGot.has(key)){clearTimeout(gsTypeT);const v=e.target.value.trim(),cl=()=>{const b=$('gsCheck');if(b&&!b.disabled)b.click()};
    if(v&&gsMatch(it.v.t,v))cl();else if(v.replace(/\s/g,'').length>=Math.max(2,Math.round(String(it.v.t).replace(/\s/g,'').length*.6)))gsTypeT=setTimeout(()=>{const i2=$('gsIn');if(i2&&i2.value.trim()===v&&document.activeElement===i2)cl()},1500)}});
let gsTypeT=0;
document.addEventListener('keydown',e=>{if(e.target.id==='gsIn'&&e.key==='Enter'){e.preventDefault();const b=$('gsCheck');if(b)b.click()}});
document.addEventListener('click',async e=>{
  const t=e.target.closest&&e.target.closest('#gsTabG,#gsTabE,#gsMake,#gsSay,#gsCheck,#gsHintBtn,#gsShowBtn,#gsPrev,#gsNext,#gsTime,#gsJudge,#gsExRe');if(!t)return;
  e.preventDefault();e.stopPropagation();const w=weeks.find(x=>x.id===curId);if(!w)return;
  const L=gsItems(w),p=Math.max(0,Math.min(gsPos,L.length-1)),it=L[p],key=it?w.id+'|'+it.i+'-'+it.j:'';
  const reset=()=>{gsHint=0;gsShow=false;gsRes=null;gsErr='';clearInterval(gsTimer);gsLeft=0;clearTimeout(gsAuto);micStop()};
  if(t.id==='gsTabG'||t.id==='gsTabE'){gsMode=t.id==='gsTabG'?'guess':'explain';reset();gsScore={ok:0,tried:0};gsSeen.clear();gsGot.clear();gsPatch();if(gsMode==='guess'&&!w.clue2)makeClues(w);return}
  if(t.id==='gsMake'){makeClues(w);return}
  if(!it)return;
  if(t.id==='gsPrev'||t.id==='gsNext'){gsPos=t.id==='gsPrev'?Math.max(0,p-1):(p>=L.length-1?0:p+1);reset();gsPatch();
    if(gsMode==='guess'){const n2=gsItems(w)[gsPos],c=n2&&clueOf(w,n2.i+'-'+n2.j);if(c&&c.def){stop();ttsSpeak(c.def,+$('rate').value*0.95)}}return}
  if(t.id==='gsSay'){const c=clueOf(w,it.i+'-'+it.j);if(c&&c.def){stop();ttsSpeak(c.def,+$('rate').value*0.95)}return}
  if(t.id==='gsHintBtn'){gsHint=Math.min(gsHints(clueOf(w,it.i+'-'+it.j),it).length,gsHint+1);gsPatch();return}
  if(t.id==='gsShowBtn'){gsShow=!gsShow;gsPatch();return}
  if(t.id==='gsCheck'){if(gsGot.has(key))return;const v=(($('gsIn')||{}).value||'').trim();if(!v){toast('먼저 써 보거나 🎤로 말해 보세요');return}
    micStop();const ok=gsMatch(it.v.t,v);
    if(!gsSeen.has(key)){gsSeen.add(key);gsScore.tried++}   // 한 문제는 한 번만 점수에 셈
    if(ok){gsGot.add(key);gsScore.ok++}
    gsRes={key,ok};gsPatch();
    const rb=document.querySelector('#gsBody .seq-r');
    if(ok){celebrateBox(rb);clearTimeout(gsAuto);const C0=clueOf(w,it.i+'-'+it.j);if(!C0||C0.old)gsAuto=setTimeout(()=>{const nb=$('gsNext');if(nb&&gsRes&&gsRes.key===key)nb.click()},2600)}   // 사전 노트가 있으면 다 읽고 직접 넘어감
    else{perfRun=0;const inp=$('gsIn');if(inp){try{inp.focus({preventScroll:true});const n=inp.value.length;inp.setSelectionRange(n,n)}catch(_){}}}   /* 틀리면 이어서 고쳐 쓰도록 커서를 끝에 */return}
  if(t.id==='gsTime'){clearInterval(gsTimer);gsLeft=60;gsPatch();gsTimer=setInterval(()=>{gsLeft--;const b=$('gsTime');if(b)b.textContent=gsLeft>0?`⏱ ${gsLeft}초`:'⏰ 시간 끝!';if(gsLeft<=0){clearInterval(gsTimer);try{if(navigator.vibrate)navigator.vibrate([200,100,200])}catch(_){}}},1000);return}
  if(t.id==='gsExRe'){micStop();gsDraft['ex|'+key]='';gsRes=null;gsErr='';gsPatch();return}
  if(t.id==='gsJudge'){const ex=(($('gsEx')||{}).value||'').trim();if(!ex){toast('먼저 영어로 설명을 써 보거나 🎤로 말해 보세요');return}
    if(!sample){gsErr='AI 기능이 켜져 있어야 해요.';gsPatch();return}
    micStop();clearInterval(gsTimer);gsLeft=0;gsBusy=true;gsErr='';gsRes=null;gsDraft['ex|'+key]=ex;gsPatch();
    const cands=L.map(x=>x.v.t);
    try{const j=await sample.json(`영어 스터디 게임: 한 사람이 어떤 영어 표현을 직접 말하지 않고 영어로 설명하면, 듣는 사람이 그 표현을 맞힌다.
너는 듣는 사람이다. 아래 설명만 듣고 이번 주 표현 후보 중에서 무엇인지 맞혀 본다(설명이 모호하면 가장 가까운 것을 고르거나 후보에 없는 표현을 말해도 된다).
[이번 주 표현 후보] ${JSON.stringify(cands)}
[설명 (초보 학습자가 말하거나 썼음, 음성 인식 오류가 있을 수 있음)] ${ex}
그다음 선생님 입장에서 평가한다. 정답 표현은 "${it.v.t}" (${it.v.m||''})이다.
- "guess": 설명만 듣고 네가 떠올린 표현 (후보 중 하나면 그대로).
- "ok": guess가 정답과 같은 표현이면 true.
- "used": 설명에 정답 표현의 핵심 단어(관사·전치사 제외)를 그대로 썼으면 true.
- "fixed": 학습자 설명을 가장 적게 고친 올바른 영어 (문법이 맞으면 그대로).
- "better": 듣는 사람이 바로 맞힐 수 있는 쉬운 영어 설명 한두 문장 (정답 단어 쓰지 않기).
- "tip": 한국어 한 문장 조언 (잘했으면 칭찬).
JSON만: {"guess":"...","ok":true,"used":false,"fixed":"...","better":"...","tip":"..."}`,{modelTier:'default'});
      const ok=!!j?.ok||gsMatch(it.v.t,String(j?.guess||''));
      gsRes={key,ok:ok&&!j?.used,guess:String(j?.guess||'').trim(),used:!!j?.used,fixed:String(j?.fixed||'').trim()===ex?'':String(j?.fixed||'').trim(),better:String(j?.better||'').trim(),tip:String(j?.tip||'').trim()};
      if(!gsSeen.has('ex|'+key)){gsSeen.add('ex|'+key);gsScore.tried++}if(gsRes.ok&&!gsGot.has('ex|'+key)){gsGot.add('ex|'+key);gsScore.ok++}
    }catch(err){gsErr=err&&err.code==='rate_limited'?'요청이 많습니다. 잠시 후 다시 눌러 주세요.':'AI가 답하지 못했어요. 다시 눌러 주세요.'}
    gsBusy=false;gsPatch();if(gsRes&&gsRes.ok){celebrateBox(document.querySelector('#gsBody .seq-r'))}return}
},true);
/* 3. 모의 테스트 */
/* 모의 테스트 이전/다음: 화면을 다시 그리지 않고 글자만 바꿔 키보드·스크롤이 그대로 유지되게 */
function patchMockStep(w){
  const box=document.querySelector('#mockBox .mock'),ta=$('mockIn');
  if(!box||!ta){stay('mockBox',render);return}
  const b=bodyOf(w),k=mock.pos,j=b[k];
  box.querySelector('.seq-step').textContent=`${k+1} / ${b.length}`;
  box.querySelector('.mk-ko').textContent=w.sentences[j].ko||'(해석 없음)';
  ta.value=mock.ans[k]||'';
  const pv=$('mockPrev');if(pv)pv.disabled=k===0;
  const nx=$('mockNext')||$('mockGrade');
  if(nx){const last=k===b.length-1;nx.id=last?'mockGrade':'mockNext';nx.textContent=last?'채점':'다음 ▶'}
  if(document.activeElement===ta){try{ta.setSelectionRange(ta.value.length,ta.value.length)}catch(_){}}
}
function gradeMock(w,partial){
  const b=bodyOf(w);let upto=b.length-1;
  if(partial){upto=-1;mock.ans.forEach((a,k)=>{if(a&&a.trim())upto=Math.max(upto,k)})}
  mock.upto=upto;mock.partial=partial&&upto<b.length-1;
  mock.res=b.map((j,k)=>k<=upto?gradeText(w.sentences[j].en,mock.ans[k]||''):null);
  b.forEach((j,k)=>{const r=mock.res[k];if(r)recordWeak(w.id,j,r,false);if(r&&r.perfect){prog.done[w.id]={...doneOf(w.id),[j]:true};if(w.id===curId)doneSeen.add(j)}});
  const n=upto+1,avg=Math.round(mock.res.slice(0,n).reduce((a,r)=>a+(r?r.score:0),0)/Math.max(1,n));
  prog.tests=prog.tests||{};prog.tests[w.id]=((prog.tests[w.id]||[]).concat([{at:Date.now(),score:avg,n,of:b.length}])).slice(-20);
  saveProg();render();setTimeout(()=>{const m=$('mockBox');if(m)m.scrollIntoView({block:'start',behavior:'smooth'})},40);
}
/* 🗣 듣고 요약해 말하기 (귀트영): 지문 전체를 듣고 영어 3문장 요약 → AI가 내용(핵심을 잡았는지)·표현을 첨삭 */
let sumBusy=0;
function sumHtml(w){prog.sum=prog.sum||{};const z=prog.sum[w.id]||{},r=z.res,bb=busyBtn(sumBusy||0,'첨삭 받기');
  return `<div class="mock"><p>① 위의 <b>▶ 연속 듣기</b>로 지문 전체를 들어요 (영어는 안 보고). ② 기억나는 내용을 <b>영어 3문장</b>으로 요약해 써 보거나 🎤로 말해요. ③ 첨삭 받기 → 놓친 핵심과 더 자연스러운 표현을 알려 줘요.</p>
    <textarea id="sumIn" rows="4" placeholder="예: The article is about ... / It says that ... / In the end, ..." autocapitalize="sentences" spellcheck="false">${esc(z.u||'')}</textarea>
    <div class="seq-act">${micBtn('sumIn')}<button type="button" class="primary" id="sumGo"${bb.dis}${sumBusy?` data-busy0="${sumBusy}"`:''}>${bb.txt}</button><button type="button" class="ghost" id="sumRe">↺ 다시 하기</button></div>
    ${z.err?`<p class="hint">${esc(z.err)}</p>`:''}
    ${r?`<div class="sum-res"><div class="sc">내용 ${esc(String(r.score||0))}점 · ${esc(r.verdict||'')}</div>
      ${(r.got||[]).length?`<div><b>잡은 핵심</b><ul class="ok">${r.got.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>`:''}
      ${(r.miss||[]).length?`<div><b>놓친 핵심</b><ul class="miss">${r.miss.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>`:''}
      ${r.fixed?`<div class="box"><b>내 요약 고친 문장</b>${esc(r.fixed)}</div>`:''}
      ${r.model?`<div class="box hl-zone"><b>모범 요약 <button class="vplay" data-t="${esc(r.model)}" data-a="" aria-label="모범 요약 듣기">🔊</button></b>${esc(r.model)}</div>`:''}
      ${r.tip?`<p class="hint">💡 ${esc(r.tip)}</p>`:''}</div>`:''}
  </div>`}
function sumPatch(){const b=$('sumBody'),w=weeks.find(x=>x.id===curId);if(b&&w)b.innerHTML=sumHtml(w)}
document.addEventListener('click',async e=>{const t=e.target.closest&&e.target.closest('#sumGo,#sumRe');if(!t)return;e.preventDefault();
  const w=weeks.find(x=>x.id===curId);if(!w)return;prog.sum=prog.sum||{};
  if(t.id==='sumRe'){sumBusy=0;delete prog.sum[w.id];saveProg();sumPatch();return}
  const u=($('sumIn')||{}).value||'';if(!u.trim()){toast('먼저 써 보거나 🎤로 말해 보세요');return}
  if(sumBusy&&Date.now()-sumBusy<BUSY_RETRY)return;
  try{micStop()}catch(_){}const myT=Date.now();sumBusy=myT;prog.sum[w.id]={u};sumPatch();
  const passage=w.sentences.filter(x=>!x.isTitle).map(x=>x.en).join(' ');
  try{const j=await sample.json(`너는 한국인 초중급 영어 학습자를 다정하게 가르치는 영어 듣기 강사다.
학습자가 아래 지문을 듣고 영어로 요약했다.
지문 제목: ${w.title}
지문: ${passage}
학습자 요약: ${u}
할 일:
- 지문의 핵심 내용 3~5개를 정하고, 학습자가 잡은 것(got)과 놓친 것(miss)을 한국어로 짧게 적는다.
- score: 내용을 얼마나 잡았는지 0~100.
- verdict: 한 줄 한국어 평가(칭찬 먼저).
- fixed: 학습자 요약의 문법·표현만 자연스럽게 고친 영어(내용은 학습자 것 유지). 고칠 게 없으면 원문 그대로.
- model: 초중급 학습자가 말할 수 있는 쉬운 영어 3문장 모범 요약.
- tip: 다음에 더 잘 듣기 위한 한국어 팁 한 문장.
JSON만: {"score":0,"verdict":"...","got":["..."],"miss":["..."],"fixed":"...","model":"...","tip":"..."}`,{modelTier:'default',limit:60000});
    if(sumBusy!==myT)return;prog.sum[w.id]={u,res:j||{},at:Date.now()};
  }catch(err){if(sumBusy!==myT)return;prog.sum[w.id]={u,err:err&&err.code==='network'?'답이 늦어 멈췄어요. [첨삭 받기]를 다시 눌러 주세요.':'첨삭을 받지 못했어요. 다시 눌러 주세요.'}}
  sumBusy=0;try{saveProg()}catch(_){}sumPatch();
  const r=prog.sum[w.id].res;if(r&&+r.score>=80){const box=document.querySelector('#sumBody .sum-res');if(box)celebrateBox(box)}
});
function mockHtml(w){
  const b=bodyOf(w), hist=((prog.tests||{})[w.id]||[]).slice(-3).reverse();
  const histHtml=hist.length?`<div class="mk-hist">최근 기록: ${hist.map(h=>`<span>${new Date(h.at).toLocaleDateString('ko-KR',{month:'numeric',day:'numeric'})} <b>${h.score}점</b></span>`).join(' ')}</div>`:'';
  if(!mock||mock.wid!==w.id)return `<div class="mock"><p>토요일 테스트처럼 <b>한글 해석만 보고 ${b.length}문장을 순서대로</b> 써 봅니다. 마지막에 문장별 결과와 총점을 보여주고, 틀린 부분은 '내 약점'에 쌓입니다.</p><p class="hint">🎤 말하기 버튼을 누르고 영어로 말하면 글자로 바뀌어 들어가요. 말하기 테스트 연습도 됩니다.</p>${histHtml}<button class="primary" id="mockStart">테스트 시작</button></div>`;
  if(mock.res){
    const n=(mock.upto!=null?mock.upto:b.length-1)+1,shown=b.slice(0,n);
    const avg=Math.round(mock.res.slice(0,n).reduce((a,r)=>a+(r?r.score:0),0)/Math.max(1,n)), perfect=mock.res.filter(r=>r&&r.perfect).length;
    return `<div class="mock"><div class="mk-total"><b>${avg}점</b><span>완벽 ${perfect} / ${n}문장${mock.partial?` <small>(전체 ${b.length}문장 중 ${n}문장까지 채점)</small>`:''}</span></div>
      <ol class="mk-list">${shown.map((j,k)=>{const r=mock.res[k];return `<li class="${r&&r.perfect?'ok':''}"><div class="mk-h"><span>${numLabel(w,j)}번</span><b>${r?(r.almost?'거의 완벽':r.score+'%'):'미작성'}</b>${r&&!r.perfect?`<em>${errCount(r)}</em>`:''}</div>${r?(r.perfect?`<div class="wr-diff">${esc(w.sentences[j].en)}</div>`:diffHtml(r)):`<div class="wr-diff">${esc(w.sentences[j].en)}</div>`}</li>`}).join('')}</ol>
      ${histHtml}<div class="seq-act"><button class="primary" id="mockStart">다시 도전</button><button class="ghost" id="mockClose">닫기</button></div></div>`;
  }
  const k=mock.pos, j=b[k];
  return `<div class="mock"><div class="seq-step">${k+1} / ${b.length}</div>
    ${isG()?`<div class="mk-ko"><button class="play" data-i="${j}">▶ 듣기</button> <button class="slow" data-i="${j}">▶ 천천히</button> <small>들리는 대로 받아쓰기</small></div>`:`<div class="mk-ko">${esc(w.sentences[j].ko||'(해석 없음)')}</div>`}
    <textarea id="mockIn" rows="3" placeholder="영어 문장을 써 보세요" autocapitalize="sentences" spellcheck="false">${esc(mock.ans[k]||'')}</textarea>
    <div class="seq-act">${micBtn('mockIn')}</div>
    <div class="seq-act"><button class="ghost" id="mockPrev"${k===0?' disabled':''}>◀ 이전</button>
    ${k===b.length-1?`<button class="primary" id="mockGrade">채점</button>`:`<button class="primary" id="mockNext">다음 ▶</button>`}
    <button class="ghost" id="mockClose">끝내기</button></div></div>`;
}
/* 4. 내 약점 */
let wbHide=true,wbView=false;const wbShown=new Set();const wbOpen=new Set();
/* 단어장 표현이 들어 있는 주차·문장·단어 위치 찾기 (자세히 설명을 같이 쓰려고) */
function wbLoc(e){const k=wbKey(e.t),ws=[weeks.find(x=>x.id===e.wid),...weeks].filter(Boolean);
  for(const w of ws)for(let i=0;i<w.sentences.length;i++){const vs=w.sentences[i].vocab||[];const j=vs.findIndex(v=>wbKey(v.t)===k);if(j>=0)return {w,i,j,v:vs[j],dk:'wb:'+w.id+':'+i+'-'+j}}
  return null}
/* 🖍 형광펜: 설명(자세히·질문 답변) 글을 손가락으로 선택 → [🖍 형광펜] 누르면 칠해지고 단어장 화면 맨 위에 모임
   칠한 곳을 누르면 [형광펜 지우기]. 기록은 prog.hl {id:{t,wid,wt,at,off?}} 로 서버에 저장 */
const HL_ZONE='.qa-a,.vdet,.qz,.hl-zone';
const hlList=()=>Object.values(prog.hl||{}).filter(e=>e&&!e.off&&e.t&&!otherProg(e.wid)).sort((a,b)=>b.at-a.at);
const hlId=t=>wbKey(t.replace(/\s+/g,' ').trim().slice(0,120));
function hlHtml(){const L=hlList();if(!L.length)return '';
  return `<details class="hlbox"${hlBoxOpen?' open':''}><summary>🖍 형광펜 모음 <b>${L.length}</b></summary><ul class="hl-list">${L.map(e=>`<li><span class="hl-t">${esc(e.t)}</span><button class="hl-x" data-hlk="${esc(hlId(e.t))}">지우기</button><span class="hl-m">${esc(e.wt||'')}${e.q?' · '+esc(e.q):''}</span></li>`).join('')}</ul></details>`}
let hlBoxOpen=false;
function hlPatch(){const b=$('hlBody');if(b)b.innerHTML=hlHtml()}
function hlPaint(root){const L=hlList();if(!L.length)return;
  (root.matches&&root.matches(HL_ZONE)?[root]:[]).concat([...root.querySelectorAll(HL_ZONE)]).forEach(z=>{
    if(z.closest('mark.hl')&&z!==z.closest(HL_ZONE))return;
    for(const e of L){const t=e.t.replace(/\s+/g,' ').trim();if(!t)continue;
      const tw=document.createTreeWalker(z,NodeFilter.SHOW_TEXT,{acceptNode:n=>n.parentElement.closest('button,textarea,input,mark.hl')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});
      const ns=[];let all='';for(let n;(n=tw.nextNode());){ns.push([n,all.length]);all+=n.data}
      const norm=all.replace(/\s/g,' ');const at=norm.indexOf(t);if(at<0)continue;const end=at+t.length;
      for(let k=ns.length-1;k>=0;k--){const [n,o]=ns[k],a=Math.max(at,o),b=Math.min(end,o+n.data.length);if(a>=b)continue;
        let m=n;if(b-o<n.data.length)m.splitText(b-o);if(a>o)m=m.splitText(a-o);
        const mk=document.createElement('mark');mk.className='hl';mk.dataset.hlk=hlId(t);m.parentNode.insertBefore(mk,m);mk.appendChild(m)}}})}
(function(){let busy=false;const mo=new MutationObserver(ms=>{if(busy)return;busy=true;mo.disconnect();
    try{for(const m of ms)for(const n of m.addedNodes)if(n.nodeType===1)hlPaint(n)}finally{busy=false;mo.observe(document.body,{childList:true,subtree:true})}});
  const go=()=>{hlPaint(document.body);mo.observe(document.body,{childList:true,subtree:true})};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',go);else go();
  let btn=null,sel=null;
  const hide=()=>{if(btn){btn.remove();btn=null}};
  const show=(txt,cls,fn)=>{hide();btn=document.createElement('button');btn.type='button';btn.className='hlbtn'+(cls?' '+cls:'');btn.textContent=txt;{const d=document.querySelector('.dock');if(d&&d.offsetHeight)btn.style.bottom=(d.offsetHeight+14)+'px'}
    btn.addEventListener('pointerdown',e=>e.preventDefault());btn.addEventListener('mousedown',e=>e.preventDefault());
    btn.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();const f=fn;hide();f()});document.body.appendChild(btn)};
  const save=()=>{if(!sel)return;const {t,z}=sel;sel=null;prog.hl=prog.hl||{};const k=hlId(t);
    const w=weeks.find(x=>x.id===curId)||{};const qi=z.closest('.qa-item');const q=qi?(qi.querySelector('.qa-q span,.qa-q')||{}).textContent:'';
    const vh=z.closest('li')&&z.closest('li').querySelector('.vt b,.wb-t b,.vt');
    prog.hl[k]={t,wid:w.id||'',wt:wbView?'내 단어장':(w.title||''),q:(q||'').replace(/^Q\.\s*/,'').replace(/(접기|펼치기)[▴▾ ]*|삭제/g,'').trim().slice(0,60)||(vh?vh.textContent.trim().slice(0,40):''),at:Date.now()};
    try{getSelection().removeAllRanges()}catch(_){}saveProg();hlPaint(document.body);hlPatch();
    toast(hlList().length===1?'🖍 칠했어요 · 맨 위 [⭐ 내 단어장]에서 모아 봐요':'🖍 칠했어요')};
  document.addEventListener('selectionchange',()=>{const s=getSelection();const t=s&&!s.isCollapsed&&s.rangeCount?(String(s)||s.getRangeAt(0).toString()).replace(/\s+/g,' ').trim():'';
    if(!t||t.length<2){sel=null;if(btn&&!btn.classList.contains('del'))hide();return}
    const n=s.anchorNode&&(s.anchorNode.nodeType===1?s.anchorNode:s.anchorNode.parentElement);const z=n&&n.closest(HL_ZONE);
    const f=s.focusNode&&(s.focusNode.nodeType===1?s.focusNode:s.focusNode.parentElement);
    if(!z||!f||!z.contains(f)){sel=null;hide();return}
    sel={t:t.slice(0,400),z};if(!btn||btn.classList.contains('del'))show('🖍 형광펜',null,save)});
  document.addEventListener('click',e=>{const m=e.target.closest&&e.target.closest('mark.hl');
    const x=e.target.closest&&e.target.closest('.hl-x');
    const del=k=>{const e0=(prog.hl||{})[k];if(!e0)return;prog.hl[k]={...e0,off:true,at:Date.now()};saveProg();
      document.querySelectorAll('mark.hl').forEach(mk=>{if(mk.dataset.hlk===k){mk.replaceWith(...mk.childNodes)}});hlPatch();toast('형광펜을 지웠어요')};
    if(x){e.preventDefault();e.stopPropagation();del(x.dataset.hlk);return}
    if(m&&!(getSelection()&&!getSelection().isCollapsed)){const k=m.dataset.hlk;show('형광펜 지우기','del',()=>del(k));return}
    if(btn&&!(btn.contains(e.target)))hide()},true);
  document.addEventListener('toggle',e=>{if(e.target.classList&&e.target.classList.contains('hlbox'))hlBoxOpen=e.target.open},true);
})();
function wbHtml(){const L=wbList();
  if(!L.length)return `<p class="hint" style="margin-top:10px">단어·숙어 목록에서 표현 옆 <b>☆</b>를 누르면 여기에 모입니다. 주차가 바뀌어도 계속 남아요.</p>`;
  return `<div class="wb"><div class="wb-top"><span>${L.length}개</span><button class="ghost" id="wbHideBtn">${wbHide?'뜻·문장 보기':'뜻·문장 가리기'}</button></div>
    <ul class="wb-list">${L.map(e=>{const k=esc(wbKey(e.t)),loc=wbLoc(e),op=wbOpen.has(wbKey(e.t));
      const hid=wbHide&&!op;
      return `<li class="${hid?'hid':''}"><div class="wb-h"><button class="vplay" data-t="${esc(e.t)}" data-a="${esc(e.a||'')}" aria-label="듣기">🔊</button>
        <span class="wb-t"><b>${esc(e.t)}</b>${hid?'':`<span class="wb-m">${esc(e.m||'')}</span>`}</span>
        <button class="vmore wbmore" data-wbk="${k}" aria-expanded="${op}">${op?'접기 ▴':'자세히 ▾'}</button><button class="wbstar on" data-wbk="${k}" aria-label="단어장에서 빼기">★</button></div>
      ${op&&loc?`<div class="vdet">${detHtml(loc.v.detail&&(loc.v.detail.core||loc.v.detail.usage)?loc.v.detail:null,loc.dk,wbKey(e.t),loc.w.id+'~'+loc.i+'-'+loc.j)}</div>`:''}
      ${e.en?`<div class="wb-s">${esc(e.en)}${e.wt?` <span>· ${esc(e.wt)}</span>`:''}</div>`:''}</li>`}).join('')}</ul></div>`}
function wbPatch(){const b=$('wbBody');if(b)b.innerHTML=wbHtml();const c=$('wbChip');if(c)c.innerHTML='⭐ 내 단어장'+(wbList().length?` <b>${wbList().length}</b>`:'')}
function wbStars(t){const on=wbHas(t);document.querySelectorAll('.wbstar[data-wb]').forEach(b=>{const w=weeks.find(x=>x.id===curId);if(!w)return;const [i,j]=b.dataset.wb.split('-').map(Number);const v=w.sentences[i]&&w.sentences[i].vocab[j];if(v&&wbKey(v.t)===wbKey(t)){b.classList.toggle('on',on);b.textContent=on?'★':'☆';b.setAttribute('aria-pressed',on)}})}
document.addEventListener('click',e=>{
  const s=e.target.closest&&e.target.closest('.wbstar');
  if(s){e.preventDefault();e.stopPropagation();prog.wb=prog.wb||{};
    if(s.dataset.wb){const w=weeks.find(x=>x.id===curId);if(!w)return;const [i,j]=s.dataset.wb.split('-').map(Number),sn=w.sentences[i],v=sn&&sn.vocab[j];if(!v)return;
      const k=wbKey(v.t);
      if(wbHas(v.t)){prog.wb[k]={...prog.wb[k],off:true,at:Date.now()};toast('내 단어장에서 뺐어요')}
      else{prog.wb[k]={t:v.t,m:v.m||'',a:v.audio||'',en:sn.en,wid:w.id,wt:w.title||'',at:Date.now()};toast('⭐ 담았어요 · 맨 위 [⭐ 내 단어장]에서 모아 봐요')}
      saveProg();wbStars(v.t);wbPatch();return}
    if(s.dataset.wbk){const k=s.dataset.wbk,e0=prog.wb[k];if(!e0)return;prog.wb[k]={...e0,off:true,at:Date.now()};saveProg();wbStars(e0.t);wbPatch();toast('내 단어장에서 뺐어요');return}
  }
  if(e.target.closest&&e.target.closest('#wbChip')){e.preventDefault();e.stopPropagation();stop();wbView=!wbView;renderWeeks();render();window.scrollTo(0,0);return}
  const mo=e.target.closest&&e.target.closest('.wbmore');
  if(mo){e.preventDefault();e.stopPropagation();const k=mo.dataset.wbk,ent=(prog.wb||{})[k];if(!ent)return;
    if(wbOpen.has(k)){wbOpen.delete(k);wbPatch();
      if(mo.classList.contains('vfold')){const el=document.querySelector(`.wbmore[data-wbk="${CSS.escape(k)}"]`);if(el){const r=el.getBoundingClientRect();if(r.top<60||r.bottom>innerHeight-140)el.scrollIntoView({block:'center'})}}
      return}
    wbOpen.add(k);const L=wbLoc(ent);
    if(L&&!(L.v.detail&&L.v.detail.core&&L.v.detail.usage)&&!detBusy[L.dk]){const pr=loadDetail(L.w,L.i,L.j,L.dk,true);wbPatch();pr.then(ok=>{if(!ok)detErr[L.dk]=sample?'설명을 만들지 못했습니다. 접었다가 다시 눌러 주세요.':'AI 기능이 꺼져 있어 설명을 만들 수 없습니다.';wbPatch()})}else wbPatch();
    return}
  if(e.target.id==='wbHideBtn'){wbHide=!wbHide;wbPatch();return}
  
},true);
function weakHtml(w){
  const W=(prog.weak||{})[w.id]||{}, b=bodyOf(w);
  const rows=b.filter(j=>W[j]&&W[j].last<100).sort((x,y)=>W[x].last-W[y].last);
  const words={};b.forEach(j=>{const e=W[j];if(e&&e.words)for(const k in e.words)words[k]=(words[k]||0)+e.words[k]});
  const top=Object.entries(words).sort((a,b)=>b[1]-a[1]).slice(0,10);
  const tried=b.filter(j=>W[j]).length, mastered=b.filter(j=>W[j]&&W[j].last===100).length;
  if(!tried)return `<p class="hint">아직 기록이 없어요. '✍ 써보기'나 '📝 모의 테스트'를 하면 자동으로 쌓입니다.</p>`;
  return `<div class="weak"><div class="mk-total"><b>${mastered}/${b.length}</b><span>최근 써보기 100% 문장 · ${tried}문장 연습함</span></div>
    ${rows.length?`<div class="wk-sec">다시 볼 문장</div><ul class="wk-list">${rows.map(j=>`<li><button class="weakgo" data-j="${j}"><span>${numLabel(w,j)}번</span><b>${W[j].last}%</b><em>${esc(w.sentences[j].en)}</em></button></li>`).join('')}</ul>`:`<p class="hint">연습한 문장은 최근에 모두 100%를 받았어요 👏</p>`}
    ${top.length?`<div class="wk-sec">자주 틀린 단어</div><div class="wk-words">${top.map(([k,n])=>`<span>${esc(k)}<i>${n}</i></span>`).join('')}</div>`:''}
    <button class="ghost" id="weakReset">기록 초기화</button></div>`;
}
document.addEventListener('input',e=>{if(e.target.id==='dlgIn')dlgInV[dlgPos]=e.target.value;if(e.target.id==='mockIn'&&mock)mock.ans[mock.pos]=e.target.value;if(e.target.id==='seqIn'&&curId!=null)seqAns[curId+'|'+seqPos]=e.target.value});
/* 🎤 말하기: 브라우저 음성 인식(영어)으로 말한 내용을 입력칸에 넣음. 지원 안 하는 브라우저는 키보드 마이크 안내 */
const SR=window.SpeechRecognition||window.webkitSpeechRecognition;let micRec=null,micId=null,micState='',micFail=0,micDog=null;
const MIC_GUIDE='입력칸을 누른 뒤 키보드의 🎤(마이크) 버튼을 눌러 영어로 말하세요.\n※ 키보드를 영어로 바꾼 뒤(🌐) 마이크를 눌러야 영어로 받아 적어요.';
function micLabel(id){return micId!==id?'🎤 말하기':micState==='wait'?'⏳ 마이크 켜는 중…':'● 말하세요 · 멈추기'}
function micBtn(id){return `<button class="ghost mic${micId===id?' on':''}" data-mic="${id}">${micLabel(id)}</button>`}
const sayLabel=id=>micId!==id?'말하기':micState==='wait'?'켜는 중':'● 듣는 중';
function micUI(){document.querySelectorAll('[data-mic]').forEach(b=>{b.classList.toggle('on',b.dataset.mic===micId);if(b.dataset.ico!=null){b.innerHTML=b.dataset.mic===micId?(micState==='wait'?'<span class="mw">…</span>':BKI.stop):BKI.mic;return}const L=b.dataset.say!=null?sayLabel(b.dataset.mic):micLabel(b.dataset.mic);b.textContent=window.__enT?window.__enT(L):L})}
function micStop(){clearTimeout(micDog);const r=micRec;micRec=null;micId=null;micState='';if(r){try{r.abort()}catch(_){}}micUI()}
function micGiveUp(ta,why){micStop();micFail++;
  if(micFail>=2){alert('이 휴대폰 브라우저에서는 바로 말하기가 잘 안 돼요.\n\n'+MIC_GUIDE);if(ta)ta.focus()}
  else toast(why+' 한 번 더 눌러 보세요')}
/* 안드로이드에서도 잘 되도록: 한 번에 한 문장씩 듣고(말을 멈추면 자동 종료), 켜지지 않거나 못 알아들으면 키보드 마이크로 안내 */
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-mic]');if(!b)return;e.preventDefault();e.stopPropagation();
  const id=b.dataset.mic;if(micId===id){if(micRec){try{micRec.stop()}catch(_){micStop()}}else micStop();return}micStop();
  /* 카드의 [말하기]: 쓰기 칸이 닫혀 있으면 열고, 새로 말한 문장으로 칸을 채운 뒤 끝나면 바로 채점 */
  const sayI=b.dataset.say!=null?+b.dataset.say:null;
  if(sayI!=null&&!$(id)){const w=weeks.find(x=>x.id===curId);if(!w)return;writeOpen.add(sayI);if(!patchWriteOpen(w,sayI))stay(sayI,render)}
  const ta=$(id);if(!ta)return;
  if(!SR){alert('이 브라우저는 바로 말하기를 지원하지 않아요.\n\n'+MIC_GUIDE);ta.focus();return}
  const base=sayI!=null?'':ta.value.trim();let got=false;const r=new SR();r.lang='en-US';r.interimResults=true;r.continuous=false;r.maxAlternatives=1;
  r.onstart=()=>{if(micRec!==r)return;micState='on';micUI();clearTimeout(micDog);micDog=setTimeout(()=>{if(micRec===r&&!got)micGiveUp(ta,'소리가 들리지 않았어요.')},9000)};
  r.onresult=ev=>{if(micRec!==r)return;let txt='';for(let i=0;i<ev.results.length;i++)txt+=ev.results[i][0].transcript+' ';txt=txt.replace(/\s+/g,' ').trim();if(!txt)return;
    got=true;micFail=0;txt=txt.charAt(0).toUpperCase()+txt.slice(1);ta.value=(base?base+' ':'')+txt;ta.dispatchEvent(new Event('input',{bubbles:true}))};
  r.onerror=ev=>{if(micRec!==r)return;const e2=ev.error;
    if(e2==='not-allowed'||e2==='service-not-allowed'){micStop();alert('마이크 사용이 막혀 있어요.\n\n주소창 옆 자물쇠(또는 ⋮ 메뉴) → 권한 → 마이크 허용 후 다시 눌러 주세요.\n\n또는 '+MIC_GUIDE);return}
    if(e2==='aborted')return;micGiveUp(ta,e2==='no-speech'?'소리가 들리지 않았어요.':e2==='network'?'인터넷 연결이 약해요.':'잘 못 알아들었어요.')};
  r.onend=()=>{if(micRec!==r)return;if(!got){micGiveUp(ta,'잘 못 알아들었어요.');return}micStop();if(id==='dlgIn')setTimeout(dlgCheck,50);if(id==='vbSay')setTimeout(vbVoice,50);if(id==='vbW')setTimeout(()=>vbCheck(),50);if(id==='gsIn')setTimeout(()=>{const b=$('gsCheck');if(b&&!b.disabled)b.click()},50);if(/^bk-[pc]\d+$/.test(id))setTimeout(()=>{const b=document.querySelector(`[data-bkc="${id.slice(3)}"]`);if(b){b.dataset.sp='1';b.click()}},60);if(sayI!=null)setTimeout(()=>{sayNext=sayI;const k=document.querySelector('#c'+sayI+' .wr-check');if(k)k.click()},60)};
  micRec=r;micId=id;micState='wait';micUI();
  micDog=setTimeout(()=>{if(micRec===r&&micState==='wait')micGiveUp(ta,'마이크가 켜지지 않았어요.')},4000);
  try{r.start()}catch(_){micGiveUp(ta,'마이크가 켜지지 않았어요.')}
},true);
/* 같은 날짜 주차에 다른 지문을 새로 올리면, 예전 지문의 외움·써보기·형광펜·질문 기록이 따라오지 않게 정리 */
function weekSig(w){const t=w.sentences.map(x=>x.en||'').join('\n');let h=5381;for(let k=0;k<t.length;k++)h=((h*33)^t.charCodeAt(k))>>>0;return h.toString(36)+'.'+w.sentences.length}
function staleByWords(w){
  const W=(prog.weak||{})[w.id];if(!W)return false;let n=0,bad=0;
  Object.keys(W).forEach(i=>{const s=w.sentences[+i],ws=Object.keys((W[i]||{}).words||{});if(!ws.length)return;n++;
    const nz=x=>String(x).toLowerCase().replace(/[’‘]/g,"'"),en=s?nz(s.en||''):'';if(!ws.some(x=>en.includes(nz(x))))bad++});
  return n>0&&bad/n>=0.5;
}
function reconcileProg(){
  if(!weeks.length)return false;prog.sig=prog.sig||{};let ch=false;
  weeks.forEach(w=>{
    const sg=weekSig(w),old=prog.sig[w.id];
    const stale=(old!=null&&old!==sg)||staleByWords(w);
    if(old===sg&&!stale)return;
    if(stale){
      ['done','weak','tests','marks'].forEach(k=>{if(prog[k]&&prog[k][w.id]){delete prog[k][w.id]}});
      if(prog.qa)Object.keys(prog.qa).forEach(k=>{if(k.startsWith(w.id+'|'))delete prog.qa[k]});
      if(w.id===curId){try{hiddenEn.clear();doneSeen.clear()}catch(_){}}
    }
    prog.sig[w.id]=sg;ch=true;
  });
  if(ch)saveProg();return ch;
}
function applyWeeks(list){
  const nw=list.filter(w=>w.monday&&Array.isArray(w.sentences));
  /* 내용이 화면과 같으면(내가 방금 저장한 것 등) 다시 그리지 않음 → 화면 튐 방지 */
  try{if(loaded&&!dbFailed&&JSON.stringify(nw)===JSON.stringify(allWeeks)){allWeeks=nw;weeks=nw.filter(w=>progOf(w)===curProg);return}}catch(_){}
  allWeeks=nw;weeks=nw.filter(w=>progOf(w)===curProg);loaded=true;dbFailed=false;reconcileProg();try{bkMoveSoon()}catch(_){}try{window.__weekTitles=Object.fromEntries(nw.map(w=>[w.id,w.title]))}catch(_){}
  if(!weeks.find(w=>w.id===curId)){
    const last=ls.get(lastKey(),null), thisMon=weekIdFor(ymd(mondayOf(today())));
    curId=(weeks.find(w=>w.id===last)||weeks.find(w=>w.id===thisMon)||weeks[0]||{}).id||null;
    view=curId?todayView(weeks.find(w=>w.id===curId)):null;
  }
  if(!view&&curId)view=todayView(weeks.find(w=>w.id===curId));
  const first=!applyWeeks.done;applyWeeks.done=true;
  if(first&&restoreUi()){full();scrollToAnchor(uiSaved.a);return}
  if(first){full();return}
  keepScroll(full);   // 다른 창에 갔다 오는 사이 내용이 바뀌어도 보던 자리 그대로
}
/* ===== 창을 나갔다 들어와도 보던 화면 그대로 =====
   휴대폰은 다른 앱을 쓰는 동안 메모리가 모자라면 이 페이지를 지웠다가 돌아올 때 처음부터 다시 엶.
   그래서 화면을 떠날 때 보던 주차·일차·위치·쓰던 글·열어 둔 연습을 저장해 두고, 다시 열리면 그대로 되살림 (3시간 안) */
const UI_KEY='uiState';let uiSaved=null;
/* 교재 보기에서는 지금 보던 교재 쪽(073~078)과 그 위치를 기억 */
var bkPendA=null;
function bkAnchor(){for(const e of document.querySelectorAll('#main .bk-page')){const r=e.getBoundingClientRect();if(r.bottom>60)return{id:e.id,off:Math.round(r.top)}}return{y:Math.round(scrollY)}}
function topAnchor(){const els=[...document.querySelectorAll('#main li.card,#main details.tool')];
  for(const e of els){const r=e.getBoundingClientRect();if(r.bottom>60)return{id:e.id,off:Math.round(r.top)}}return{y:Math.round(scrollY)}}
function scrollToAnchor(a){if(!a)return;try{history.scrollRestoration='manual'}catch(_){}const t0=Date.now();
  const go=()=>{if((window.__handsAt||0)>t0)return;const e=a.id&&$(a.id);if(e)window.scrollBy(0,e.getBoundingClientRect().top-a.off);else if(a.y!=null)window.scrollTo(0,a.y)};
  go();requestAnimationFrame(go);setTimeout(go,250);setTimeout(go,800)}
function keepScroll(fn){let a=topAnchor();const lc=window.__lastCard,el=lc&&Date.now()-lc.at<120000&&$(lc.id);
  if(el){const r=el.getBoundingClientRect();if(r.bottom>0&&r.top<innerHeight)a={id:lc.id,off:Math.round(r.top)}}   /* 지금 쓰던 카드를 기준으로 제자리 */
  fn();scrollToAnchor(a)}
function saveUi(){if(!loaded||!curId)return;try{
  if(mock){const ta=$('mockIn');if(ta&&!mock.res)mock.ans[mock.pos]=ta.value}
  try{const mn=$('main');if(mn&&mn.querySelector('li.card'))localStorage.setItem('uiSnap',JSON.stringify({main:mn.innerHTML.replace(/(<details class="voc"[^>]*?) open=""/g,'$1'),cls:mn.className,week:($('weekRow')||{}).innerHTML||'',y:Math.round(scrollY)}))}catch(_){}
  const bko=typeof bkOpen!=='undefined'&&bkOpen;localStorage.setItem(UI_KEY,JSON.stringify({at:Date.now(),curId,view,a:bko?bkAnchor():topAnchor(),bk:bko?{open:1,card:bkCard}:null,wo:[...writeOpen].filter(i=>{const d=writeDraft[curId+'|'+i];return d&&d.trim()&&!(writeRes[curId+'|'+i]||{}).perfect}),wd:writeDraft,to:toolOpen,mock,seqPos,seqAns,vo:[...openVoc],wbv:wbView}))}catch(_){}}
function restoreUi(){try{const u=JSON.parse(localStorage.getItem(UI_KEY)||'null');
  if(!u||Date.now()-u.at>7*864e5||!weeks.find(w=>w.id===u.curId))return false;   /* 일주일 안에 다시 열면 떠났던 자리 그대로 */
  uiSaved=u;curId=u.curId;view=u.view||view;wbView=!!u.wbv;
  if(u.bk&&u.bk.open){bkOpen=true;bkCard=null;bkPendA=u.a}
  Object.assign(writeDraft,u.wd||{});(u.wo||[]).forEach(i=>{const d=writeDraft[u.curId+'|'+i];if(d&&d.trim())writeOpen.add(i)});Object.assign(toolOpen,u.to||{});
  if(u.mock&&u.mock.wid===curId)mock=u.mock;seqPos=u.seqPos||0;Object.assign(seqAns,u.seqAns||{});/* 단어·숙어 창은 다시 열면 항상 닫힌 채로 */
  return true}catch(_){return false}}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')saveUi()});
window.addEventListener('pagehide',saveUi);
/* 로그인 없이 여는 사람용: 주차 내용을 함께 실어 둔 공개 사본(data/weeks.json) */
async function loadPublic(final){if(final&&!liveDb){loaded=true;dbFailed=true;full()}}
(async()=>{
  const c=window.claude;
  if(!c){loadPublic(true);return}
  c.use('sample').then(s=>{sample=s}).catch(()=>{});
  db=await c.use('db').catch(()=>null);
  if(!db){loadPublic(true);return}
  userApi=await c.use('user').catch(()=>null);
  if(userApi){
    try{me=await userApi.id()}catch(e){}
    /* 관리자 확인은 서버에 물어봐야 해서 느림 → 기다리지 않고 지난번 결과로 바로 시작, 확인되면 조용히 반영 */
    isOwner=ls.get('isOwner',false)===true;xmasApply();enApply();
    userApi.isOwner().then(v=>{v=!!v;ls.set('isOwner',v);if(v!==isOwner){isOwner=v;xmasApply();enApply();if(loaded)keepScroll(full)}}).catch(()=>{});
  }
  attachProgRef();
  db.collection('weeks').orderBy('monday','desc').onSnapshot(snap=>{
    liveDb=true;readOnly=false;canWrite=true;
    if(userApi)userApi.can('data.write').then(cw=>{if(cw===false&&canWrite){canWrite=false;full()}}).catch(()=>{});
    const list=snap.docs.map(d=>({id:d.id,...d.data()}));
    const ids=[...new Set(list.map(w=>w.addedBy).filter(x=>x&&!(x in names)))];
    if(ids.length&&userApi&&userApi.profiles)userApi.profiles(ids).then(ps=>{ids.forEach(id=>{names[id]=(ps&&ps[id]&&ps[id].name)||''});render()}).catch(()=>{});
    applyWeeks(list);
  },()=>{liveDb=false;db=null;loadPublic(true)});
})();

/* ===== 앱으로 설치 — 누구나 버튼 하나로 =====
   · 카톡 안에서 열면: 자동으로 바깥 브라우저로 옮겨 열림
   · 갤럭시: [앱 설치하기] 한 번 → 설치 창 (설치가 안 되는 창이면 같은 버튼이 크롬으로 열어 줌)
   · 아이폰·아이패드: 그림으로 2단계 안내 */
(function(){
  if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
  /* 새 버전 확인: version.txt(작은 파일)를 인터넷에서 확인해, 지금 화면보다 새 버전이 있으면 저장된 화면을 바꿔 두고
     쓰는 중이 아니면 바로 새로 열어 적용 (아이패드처럼 예전 화면이 오래 남는 기기 대비) */
  async function chkVer(){try{
    const cur=+((document.querySelector('.ver')||{}).textContent||'').replace(/\D/g,'');
    const r=await fetch('version.txt?fresh='+Date.now(),{cache:'no-store'});if(!r.ok)return;const nv=+(await r.text()).trim();
    if(!(nv>cur))return;
    try{const t=JSON.parse(sessionStorage.getItem('verTried')||'{}');if(t.v>=nv&&Date.now()-t.at<120000)return;sessionStorage.setItem('verTried',JSON.stringify({v:nv,at:Date.now()}))}catch(_){}   // 같은 버전으로 계속 새로 여는 것 방지(2분 뒤엔 다시 시도)
    const base=new URL('./',location.href).href,res=await fetch(base+'?fresh='+Date.now(),{cache:'no-store'});
    if(res.ok&&'caches' in window){const ks=await caches.keys();await Promise.all(ks.map(k=>caches.open(k).then(c=>c.put(base,res.clone()))))}
    const busy=()=>{const a=document.activeElement;return (a&&a.closest&&a.closest('#main')&&(a.tagName==='TEXTAREA'||a.tagName==='INPUT')&&a.value)||(typeof mock!=='undefined'&&mock&&!mock.res&&mock.ans.some(x=>x))};
    /* 새 화면 주소(?fresh=…)로 바로 열면 저장된 예전 화면을 거치지 않고 인터넷에서 새 버전을 받음 */
    const go=()=>{if(busy()){setTimeout(go,5000);return}try{saveUi();sessionStorage.setItem('verDone',nv);sessionStorage.setItem('verGo',JSON.stringify({from:cur,to:nv,start:(window.__T||{}).start||Date.now(),shown:(window.__T&&__T.marks.first)||0,at:Date.now()}))}catch(_){}location.replace(base+'?fresh='+Date.now())};
    setTimeout(go,800);
  }catch(_){}}
  /* 버전 번호를 누르면: 휴대폰에 저장된 화면을 모두 지우고 인터넷에서 최신 버전을 바로 받음 (아이패드 등에서 예전 화면이 남을 때) */
  document.addEventListener('click',async e=>{if(!(e.target&&(e.target.id==='verBtn'||e.target.id==='verTop')))return;e.target.textContent='최신 버전 받는 중…';
    try{try{saveUi()}catch(_){}if('caches' in window){const ks=await caches.keys();await Promise.all(ks.map(k=>caches.delete(k)))}
      if(navigator.serviceWorker){const rs=await navigator.serviceWorker.getRegistrations();await Promise.all(rs.map(r=>r.unregister()))}}catch(_){}
    location.replace(new URL('./',location.href).href+'?fresh='+Date.now())});
  chkVer();document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')chkVer()});
  setInterval(()=>{if(document.visibilityState==='visible')chkVer()},15*60000);   // 켜 둔 채로 있어도 15분마다 확인
  /* 새 버전으로 바뀐 뒤: 주소의 ?fresh 를 지우고 짧게 알림 */
  if(/[?&]fresh=/.test(location.search)){try{history.replaceState(null,'',location.pathname+location.hash)}catch(_){}}
  try{sessionStorage.removeItem('verDone')}catch(_){}
  const ua=navigator.userAgent||'',standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
  if(standalone)return;
  const isKakao=/KAKAOTALK/i.test(ua),isIOS=/iPhone|iPad|iPod/.test(ua)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1),isAndroid=/Android/i.test(ua);
  const isIPad=/iPad/.test(ua)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  /* 카톡 안에서 처음 열면 바로 바깥 브라우저(크롬/사파리)로 */
  /* 카톡 안에서도 그대로 다 쓸 수 있으므로 억지로 다른 브라우저로 옮기지 않음. 설치 안내도 카톡 안에서는 안 띄움 */
  if(isKakao||/; wv\)|NAVER\(inapp|Instagram|FBAN|FBAV|Line\/|BAND\//i.test(ua))return;
  /* 처음 온 날은 안내 없이 바로 쓰게 하고, 두 번째 방문부터 작게 한 번 안내 */
  let visits=0;try{const d=new Date().toDateString(),last=localStorage.getItem('visitDay');visits=+(localStorage.getItem('visits')||0);if(last!==d){visits++;localStorage.setItem('visits',visits);localStorage.setItem('visitDay',d)}}catch(_){}
  if(visits<2)return;
  return;   /* 앱 설치 안내는 잠시 끔 (나중에 다시 검토) */
  let off=false;try{off=localStorage.getItem('instOff')==='1'}catch(_){}
  if(off)return;
  let deferred=null;
  const toChrome=()=>{const u=location.href.replace(/^https?:\/\//,'');location.href='intent://'+u+'#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url='+encodeURIComponent(location.href)+';end'};
  const close=()=>{try{localStorage.setItem('instOff','1')}catch(_){}document.querySelectorAll('.install-slot').forEach(x=>x.innerHTML='')};
  const render=html=>document.querySelectorAll('.install-slot').forEach(sl=>{sl.innerHTML=html;
    const g=sl.querySelector('.go');if(g)g.onclick=act;const x=sl.querySelector('.x');if(x)x.onclick=close});
  async function act(){
    if(deferred){deferred.prompt();const r=await deferred.userChoice.catch(()=>null);deferred=null;if(r&&r.outcome==='accepted')document.querySelectorAll('.install-slot').forEach(x=>x.innerHTML='');return}
    if(isKakao){location.href='kakaotalk://web/openExternal?url='+encodeURIComponent(location.href);return}
    if(isAndroid&&isInApp){toChrome();return}
  }
  const btnCard=(sub)=>`<div class="inst big"><button type="button" class="x" aria-label="닫기">✕</button><span class="ic">입</span><b class="t">입트영을 앱으로 설치</b><span class="s">${sub}</span><button type="button" class="go">📲 앱 설치하기</button></div>`;
  const iosCard=()=>`<div class="inst big ios"><button type="button" class="x" aria-label="닫기">✕</button><span class="ic">입</span><b class="t">입트영을 앱으로 설치</b>
    <ol class="steps"><li><span class="k">1</span>${isIPad?'화면 <b>오른쪽 위</b>':'화면 <b>맨 아래</b>'} 공유 버튼 <span class="shr">⬆︎</span> 누르기</li><li><span class="k">2</span><b>홈 화면에 추가</b> 누르기 → <b>추가</b></li></ol>
    ${isKakao?'<p class="s">카톡 안이면 먼저 오른쪽 아래 <b>⋯ → Safari로 열기</b></p>':''}</div>`;
  window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferred=e;render(btnCard('버튼을 누르고 <b>설치</b>만 누르면 끝'))});
  window.addEventListener('appinstalled',()=>document.querySelectorAll('.install-slot').forEach(x=>x.innerHTML=''));
  const isSamsung=/SamsungBrowser/i.test(ua),isInApp=isKakao||/; wv\)|NAVER\(inapp|Instagram|FBAN|FBAV|Line\/|BAND\//i.test(ua);
  const stepCard=(items,foot)=>`<div class="inst big ios"><button type="button" class="x" aria-label="닫기">✕</button><span class="ic">입</span><b class="t">입트영을 앱으로 설치</b><ol class="steps">${items.map((t,k)=>`<li><span class="k">${k+1}</span>${t}</li>`).join('')}</ol>${foot?`<p class="s">${foot}</p>`:''}</div>`;
  const ready=()=>{
    if(isIOS){render(iosCard());return}
    if(!isAndroid)return;
    /* 삼성 인터넷: 주소창의 '입' 아이콘이 설치 버튼 (다른 브라우저로 넘기지 않음 → '열기' 선택창 반복 방지) */
    if(isSamsung){setTimeout(()=>{if(!deferred)render(stepCard(['주소창 오른쪽 <span class="shr">입</span> 아이콘 누르기','<b>설치</b> 누르기'],'아이콘이 안 보이면 아래 <b>≡ → 현재 페이지 추가 → 홈 화면</b>'))},800);return}
    /* 카톡 등 앱 안 미리보기 창에서만 크롬으로 넘김 */
    if(isInApp){render(btnCard('버튼을 누르면 크롬이 열려요. 거기서 한 번 더 누르면 설치돼요'));return}
    /* 크롬: 설치 창이 바로 안 뜨면 메뉴로 안내 */
    setTimeout(()=>{if(!deferred)render(stepCard(['오른쪽 위 <b>⋮</b> 누르기','<b>앱 설치</b> 또는 <b>홈 화면에 추가</b> 누르기'],'이미 설치했다면 홈 화면·앱 목록에서 <b>입트영</b>을 찾아 여세요'))},1500);
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ready);else ready();
})();
