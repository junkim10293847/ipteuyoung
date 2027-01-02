/* 🇺🇸 English UI (테스트 · 관리자만): 메뉴·버튼·안내 문구만 영어로 바꾸고, 지문 해석·단어 뜻·설명(한국어 학습 내용)은 그대로 둠.
   화면이 새로 그려질 때마다 바뀐 부분만 다시 번역함 (MutationObserver) */
(function(){
const D={
'입트영 스터디':'Ipteuyoung Study','귀트영 스터디':'Gwiteuyoung Study','입트영':'Ipteuyoung','귀트영':'Gwiteuyoung',
'EBS 입이 트이는 영어 · 듣고 쓰고 외우기':'EBS Speaking English · Listen, write, memorize','EBS 귀가 트이는 영어 · 듣고 쓰고 외우기':'EBS Listening English · Listen, write, memorize',
'닉네임을 입력하세요':'Enter your nickname','외움 표시와 써보기 기록이 이 이름으로 따로 저장됩니다. 다른 멤버와 겹치지 않는 이름을 써 주세요.':'Your memorized marks and writing records are saved under this name. Pick a name no other member uses.',
'닉네임':'Nickname','시작하기':'Start','⏱ 열기 속도':'⏱ Load time','+ 새 주차':'+ New week','닉네임 변경':'Change name','새 주차 추가':'Add a new week',
'지문 제목':'Passage title','테스트하는 토요일 (배정받은 다음 주 토요일)':'Test Saturday (the Saturday after it is assigned)','영어 지문 (그대로 붙여넣기)':'English passage (paste as is)',
'저장하면 문장을 나누고 한국어 해석과 단어·숙어를 정리합니다(30초~1분). 원어민 음성(미국 여·남, 영국 여)은 15~20분 안에 자동으로 만들어져 붙고, 그 전까지는 기기 음성으로 재생됩니다.':'Saving splits the sentences and adds Korean translations and key words (30 s–1 min). Native audio (US female/male, UK female) is made automatically within 15–20 min; until then the device voice is used.',
'저장':'Save','닫기':'Close','주차 목록을 불러오는 중':'Loading weeks','잠시만 기다려 주세요.':'Just a moment, please.','🔐 관리자':'🔐 Admin','👥 회원 현황':'👥 Members',
'본 지문·해석·음성의 저작권은 EBS 「입이 트이는 영어」에 있습니다.':'Passages, translations and audio are © EBS.','스터디 구성원의 내부 학습용으로만 사용하며, 링크와 내용의 외부 공유를 삼가 주세요.':'For study-group use only. Please do not share the link or content outside.',
'형광펜':'Highlight','형광펜 지우기':'Erase highlight','▶ 전체 듣기':'▶ Play all','■ 정지':'■ Stop','속도':'Speed','반복':'Repeat','목소리':'Voice','미국 여성':'US female','미국 남성':'US male','영국 여성':'UK female','쉼':'Pause',
'⭐ 내 단어장':'⭐ My words','전체 지문 보기':'Full passage','↺ 처음':'↺ Restart','▶ 연속 듣기':'▶ Play through','해석 보기':'Show Korean','해석 숨기기':'Hide Korean','해석 숨김':'Hide Korean','문장을 누르면 그 문장을 들을 수 있습니다.':'Tap a sentence to hear it.',
'💬 영어 무엇이든 묻기':'💬 Ask anything about English','질문':'Ask','💡 ▶ 듣기·연속 듣기를':'💡 Hold ▶ Play / Play through for','1초 누르면':'1 second','계속 반복합니다':'to loop it',
'영어 모두 보기':'Show all English','영어 모두 숨김':'Hide all English','자세히 ▾':'More ▾','접기 ▴':'Less ▴','▲ 접기':'▲ Less','펼치기 ▾':'Open ▾','접기 ▾':'Less ▾',
'듣기':'Play','천천히':'Slow','영어 보기':'Show','영어 숨김':'Hide','영어보기':'Show','영어숨김':'Hide','써보기':'Write','채점':'Check','지우기':'Clear','이 문장에서 쓰인 뜻':'Meaning in this sentence','뜻 찾는 중…':'Looking it up…','▶ 이 문장 듣기':'▶ Play this sentence','뜻을 찾지 못했어요':'No meaning found','쓰기 닫기':'Close writing','말하기':'Speak','켜는 중':'Starting','● 듣는 중':'● Listening','반복 중':'Looping','한글':'Korean',
'📚 외우는 순서':'📚 Study order','단어·숙어 → 표현 → 내 문장 → 대답 → 요약 → 대화 → 빈칸 쓰기':'Words → Phrases → My sentence → Answer → Summary → Dialogue → Fill-in',
'✏️ 확인 퀴즈 모아 풀기':'✏️ Quick quiz','이번 주 단어·숙어 퀴즈를 한 문제씩 연속으로':"This week's word quiz, one question at a time",
'🎯 영어로 설명하고 맞히기':'🎯 Explain & guess in English','핵심 표현 10개 · 설명 듣고 맞히기 / 내가 설명하기':'10 key phrases · guess from a definition / explain it yourself',
'👂 듣고 맞히기':'👂 Listen & guess','🗣 내가 설명하기':'🗣 You explain','영어 설명 ·':'English definition ·','🎤 말하기':'🎤 Speak','정답 보기':'Show answer','◀ 이전':'◀ Prev','다음 ▶':'Next ▶',
'✏️ 숙어로 문장 만들기':'✏️ Make your own sentence','이번 주 핵심 표현 10개로 내 문장 말하고 첨삭 받기':"Use this week's 10 key phrases in your own sentences and get feedback",
'이 표현으로 내 문장 만들기':'Make a sentence with this phrase','첨삭 받기':'Get feedback','↺ 다시 하기':'↺ Try again','지문 문장 힌트':'Hint from the passage',
'❓ 질문에 답하기':'❓ Answer questions','질문을 듣고 외운 문장으로 대답하기':'Hear a question and answer with sentences you memorized','한글 뜻':'Korean',
'🗣 듣고 요약해 말하기':'🗣 Listen & summarize','지문을 듣고 영어 3문장으로 요약 · 놓친 내용과 표현 첨삭':'Summarize the passage in 3 English sentences · feedback on what you missed',
'① 위의':'① Use','로 지문 전체를 들어요 (영어는 안 보고). ② 기억나는 내용을':' above to hear the whole passage (without the English). ② Summarize what you remember in','영어 3문장':'3 English sentences',
'으로 요약해 써 보거나 🎤로 말해요. ③ 첨삭 받기 → 놓친 핵심과 더 자연스러운 표현을 알려 줘요.':' — write them or say them with 🎤. ③ Get feedback → see the key points you missed and more natural phrasing.',
'🎭 그림 속 대화':'🎭 Painting dialogue','명화 인물의 대화 듣고 역할 맡아 말하기':'Hear two painting characters talk, then play a role',
'명화 속 두 인물이 이번 주 주제로, 이번 주 표현을 섞어 영어로 대화해요. 듣고 따라 하거나 한 사람 역할을 맡아 말해 보세요.':"Two characters from famous paintings chat about this week's topic using this week's phrases. Shadow them or take one role.",
'🎭 대화 만들기':'🎭 Make a dialogue','🔎 빈칸 채워 쓰기':'🔎 Fill in the blanks','한글 보고 가린 영어를 직접 써서 채우기':'Read the Korean and type the hidden English','핵심 어휘':'Key words','✍ 문장 전체 쓰기':'✍ Whole sentence','🔊 듣기':'🔊 Play','✓ 확인':'✓ Check',
'🎄 단어 스피드 게임':'🎄 Word Speed Game','⚡ 단어 스피드 게임':'⚡ Word Speed Game','60초 · 4가지 문제 · 콤보·피버 · 틀리면 정답 알려 줌':'60 s · 4 question types · combos & fever · shows the answer when wrong',
'4가지 문제':'4 question types','뜻·영어·듣기·빈칸':'Meaning · English · Listening · Blank','콤보·피버':'Combo & fever','5연속부터 점수 2배':'Double points after 5 in a row','빠른 정답':'Fast answer','2.5초 안에 +5점':'+5 within 2.5 s',
'하트 3개':'3 hearts','틀리면 정답 알려 줌':'Shows the answer when wrong','이번 주':'This week','전체 주차':'All weeks','최고 기록':'Best','시작':'Start','그만하기':'Quit',
'이 뜻의 영어는?':'Which English matches?','이 영어의 뜻은?':'What does it mean?','듣고 뜻을 고르세요':'Listen and pick the meaning','빈칸에 들어갈 표현은?':'Which phrase fills the blank?','다시 듣기':'Replay',
'정답':'ANSWER','이 단어는 조금 뒤에 다시 나와요':"You'll see this one again soon",'계속 ▶':'Continue ▶','결과 보기':'See results','시간 끝!':"Time's up!",'하트를 모두 썼어요':'Out of hearts','🏆 새 최고 기록!':'🏆 New best!',
'맞힘':'Correct','정확도':'Accuracy','최대 콤보':'Max combo','완성한 트리':'Trees done','하나도 안 틀렸어요 ✨':'No mistakes ✨','다시 하기':'Play again','⚡ 빠름':'⚡ Fast','🔥 피버 ×2':'🔥 Fever ×2','⏱ +3초':'⏱ +3 s','문장 속에서는':'In the sentence:',
'✏️ 형광펜 사용법':'✏️ How to highlight','문장 카드나 전체 지문에서 외울 단어·숙어를':'On a sentence card or in the full passage,','길게 눌러 선택':'long-press to select','하면 아래에':'the words to memorize, and a',
'[형광펜]':'[Highlight]','버튼이 나옵니다. 표시한 표현은':'button appears. Highlighted phrases show in yellow in the','전체 지문':'full passage',
'에서 노랑으로 보이고, 지우려면 다시 선택해 [지우기]를 누르세요. 표시는 나만 볼 수 있습니다.':'. To remove one, select it again and tap [Erase]. Only you can see highlights.',
'외움 표시와 써보기 기록은':'Memorized marks and writing records are','입니다. 지문·해석·단어 설명은 모임 전체가 함께 봅니다.':'. Passages, translations and word notes are shared with the whole group.',
'원어민 스타일 음성 파일로 재생됩니다. 소리가 작으면 미디어 볼륨을 올려 주세요.':'Playing native-style audio. If it is quiet, turn up the media volume.',
'확인 퀴즈':'Quiz','한글 보고 영어로 말하기':'Korean → say it in English','‹ 전체 글':'‹ Passage','전체 글로':'Back to the passage','‹ 교재':'‹ Textbook','영어로 써 보세요':'Write it in English','교재로':'Back to the textbook','모두 지우기':'Clear all','문장을 누르면 카드가 떠요':'Tap a sentence to open its card','한글을 보고 영어로 말해 보세요':'Look at the Korean and say it in English','이전 문장':'Previous sentence','다음 문장':'Next sentence','해석 준비 중':'Translation coming','① 쉬움':'① Easy','② 보통':'② Medium','③ 도전':'③ Hard','첨삭 중…':'Checking…','🔎 모범 답과 비교 · AI 첨삭을 기다리는 중':'🔎 Compared with the model answer · waiting for AI feedback','✅ 맞았어요':'✅ Correct','✏️ 이렇게 고쳐 보세요':'✏️ Try it this way','모범 답 보기':'Show model answer','다음 단계 ▶':'Next level ▶','더 만드는 중…':'Making more…','답이 늦어 멈췄어요. [첨삭 받기]를 다시 눌러 주세요.':'The answer took too long. Tap [Get feedback] again.','첨삭을 받지 못했어요. 다시 눌러 주세요.':"Couldn't get feedback. Please tap again.",'안 푼 문제로':'Next unanswered',
'품사':'Part of speech','다른 형태':'Other forms','핵심 의미':'Core meaning','이 문장에서의 쓰임':'Use in this sentence','다른 뜻':'Other meanings','어원':'Origin','예문':'Examples','비슷한 표현':'Similar expressions','외우는 팁 · 주의할 점':'Memory tips · watch out','궁금한 점 바로 묻기':'Ask a question',
'🌓 화면':'🌓 Display','자동':'Auto','☀️ 밝게':'☀️ Light','🌙 어둡게':'🌙 Dark','🎲 매일 바뀜':'🎲 Daily shuffle','🎨 직접 고르기':'🎨 Pick a color',
'인디고':'Indigo','라벤더':'Lavender','남색':'Navy','바다':'Ocean','하늘':'Sky','청록':'Teal','민트':'Mint','숲':'Forest','올리브':'Olive','벚꽃':'Cherry','핑크':'Pink','로즈':'Rose','와인':'Wine','노을':'Sunset','코코아':'Cocoa','먹':'Ink',
'▶ 듣기·천천히로 몇 번이든 듣고,':'Listen with ▶ Play / Slow as often as you like, and','들리는 대로':'write down exactly what you hear','받아쓰세요. 모르는 곳은 비워도 돼요.':'. Leave gaps where you are unsure.','받아쓰기':'Dictation',
'설명을 만들지 못했어요. 아래 버튼으로 다시 시도해 주세요.':"Couldn't make the definitions. Try again with the button below.",'설명 만들기':'Make definitions','질문을 만들지 못했습니다. 아래 버튼으로 다시 시도해 주세요.':"Couldn't make the questions. Try again with the button below.",'질문 만들기':'Make questions',
'💡 고쳐 쓰기 팁':'💡 Fix-up tips','🎉 완벽해요!':'🎉 Perfect!','완벽해요! 🎉':'Perfect! 🎉','✓ 외움으로 표시했어요':'✓ Marked as memorized','거의 완벽! 단어는 모두 맞았어요 👍':'Almost perfect! All words right 👍','다시 외울까요?':'Study again?','예':'Yes','아니요':'No','⚙ 관리':'⚙ Manage','영어':'English','✨ 참 잘했어요':'✨ Well done',
'↺ 다시 외울 문장으로 돌렸어요. 써보기에서 완벽하게 쓰면 다시 외움이 돼요':'↺ Moved back to study. Write it perfectly to mark it memorized again','⭐ 담았어요 · 맨 위 [⭐ 내 단어장]에서 모아 봐요':'⭐ Saved · find it in [⭐ My words] at the top','내 단어장에서 뺐어요':'Removed from My words',
'단어가 4개 이상 있어야 게임을 할 수 있어요':'You need at least 4 words to play','먼저 써 보거나 🎤로 말해 보세요':'Write or say it with 🎤 first','먼저 영어 문장을 써 보세요':'Write an English sentence first','먼저 영어로 설명을 써 보거나 🎤로 말해 보세요':'Write or say your explanation first',
'먼저 영어로 써 보거나 🎤로 말해 보세요':'Write or say it in English first','먼저 🎤 말하기를 누르고 영어로 말해 보세요':'Tap 🎤 Speak and say it in English first','재생하지 못했어요. 다시 눌러 주세요':"Couldn't play. Tap again",'질문을 지웠어요':'Question deleted','형광펜을 지웠어요':'Highlight removed',
'🔁 지문 전체를 계속 반복해요 · 다시 누르면 멈춤':'🔁 Looping the whole passage · tap again to stop','🎄 크리스마스 테마를 켰어요':'🎄 Christmas theme on','크리스마스 테마를 껐어요':'Christmas theme off',
/* 속성(placeholder·title·aria-label) */
'초':'s','예: Rice in a Pot':'e.g. Rice in a Pot','첫 줄이 제목이면 자동으로 제목으로 인식합니다.\n문장은 마침표·물음표·느낌표 기준으로 자동 분리됩니다.':'If the first line is a title, it is used as the title.\nSentences are split at periods, question marks and exclamation marks.',
'예: fill up과 be full은 어떻게 달라요?':'e.g. How is "fill up" different from "be full"?','예: get stressed out과 be stressed는 뭐가 달라요?':'e.g. How is "get stressed out" different from "be stressed"?',
'예: The article is about ... / It says that ... / In the end, ...':'e.g. The article is about ... / It says that ... / In the end, ...',

'예: 홍길동':'e.g. 홍길동','지금 버전 · 눌러서 최신 버전 받기':'Current version · tap to update','눌러서 최신 버전 받기':'Tap to update','이번에 열린 속도 보기':'Show load time','크리스마스 테마 켜기/끄기 (베타 · 나만 보임)':'Christmas theme on/off','크리스마스 테마':'Christmas theme','색 고르기':'Colors','표시하기':'Highlight',
'처음부터':'From the start','처음부터 듣기':'Play from the start','내 단어장에 담기':'Save to My words','설명 듣기':'Play definition','영어로 쓰면 바로 채점돼요':'Type in English to check instantly','예: 내 생활·일·가족 이야기로 한 문장':'e.g. one sentence about your life, work or family',
'질문 듣기':'Play question','외운 문장으로 대답해 보세요':'Answer with sentences you memorized','여기에 영어로 써 보세요':'Write in English here','뜻을 떠올리며 영어 문장을 써 보세요 (키보드 마이크로 말해도 됩니다)':'Write the English sentence from memory (you can also use the keyboard mic)',
'발음 듣기':'Play pronunciation','한글을 보고 영어 문장 전체를 써 보세요':'Read the Korean and write the whole English sentence','들리는 대로 영어로 받아쓰기':'Write down the English you hear',
'영어 버전 (테스트) 끄기':'Switch back to Korean'};
const R=[
 [/^단어·숙어 (\d+)$/,'Words & phrases $1'],[/^(\d+)문장$/,'$1 sentences'],[/^· (\d+)문장 · (.+) 님이 등록$/,'· $1 sentences · added by $2'],[/^테스트까지 D-(\d+)$/,'D-$1 to the test'],[/^오늘 테스트!?$/,'Test today!'],
 [/^(\d+\/\d+)\(토\) 스터디에서 배정 → (\d+\/\d+)\(토\) 오전 스터디 테스트$/,'Assigned $1 (Sat) → test $2 (Sat) morning'],[/^(\d+) \/ (\d+) · 전체 (\d+)문제$/,'$1 / $2 · $3 questions in all'],[/^· (\d+)번 문장$/,'· sentence $1'],
 [/^(\d+)개$/,'$1'],[/^정확도 (\d+)%$/,'Accuracy $1%'],[/^(\d+)초$/,'$1 s'],[/^(\d+)\/(\d+) 장식$/,'$1/$2 ornaments'],[/^💡 힌트 (\d+)\/(\d+)$/,'💡 Hint $1/$2'],[/^최근 써보기 (\d+)% · (\d+)회(?: · 최고 (\d+)%)?$/,(m,a,b,c)=>`Last ${a}% · ${b}×${c?` · best ${c}%`:''}`],
 [/^(.+) 님만 보는 개인 기록$/,'private to $1'],[/^틀린 단어 (\d+)개$/,'Missed $1'],[/^👍 (\d+)점$/,'👍 $1 pts'],[/^(\d+)점 · 정답과 비교해 보세요$/,'$1 pts · compare with the answer'],[/^최고 기록 (\d+)$/,'Best $1'],
 [/^(.+) · (\d+\/\d+) 테스트$/,'$1 · test $2'],[/^(\d+) COMBO$/,'$1 COMBO'],
 [/^첨삭 중… (\d+)초$/,'Checking… $1s'],[/^첨삭 중… (\d+)초 · 다시 누르기$/,'Checking… $1s · tap to retry'],[/^① 쉬움 ✓$/,'① Easy ✓'],[/^② 보통 ✓$/,'② Medium ✓'],[/^③ 도전 ✓$/,'③ Hard ✓'],[/^더 자연스럽게: (.+)$/,'More natural: $1'],[/^문장 (\d+)$/,'Sentence $1'],[/^문장 (\d+) 카드$/,'Sentence $1 card']];
const HARD='script,style,textarea,[contenteditable]',SKIP='.ko,.kpsg-s,.kpsg-ttl,dd,.gm-q b,.gm-o,.gm-ans p,.gm-miss span,.gm-blko,.vbq-ko';   /* SKIP: 이 칸에 바로 들어 있는 글(해석·뜻)은 학습 내용이라 그대로 둠 */
const H=/[가-힣]/,RA=[[/^(.+) 듣기$/,'Play $1']];   /* RA: 속성(aria-label)에만 쓰는 규칙 */
function tr(s,attr){const t=s.trim();if(!t||!H.test(t))return null;let o=D[t];if(o==null)for(const [re,rep] of (attr?R.concat(RA):R)){if(re.test(t)){o=t.replace(re,rep);break}}
  if(o==null)return null;const lead=s.match(/^\s*/)[0],tail=s.match(/\s*$/)[0];return lead+o+tail}
function node(n){if(n.nodeType===3){const p=n.parentElement;if(!p||p.closest(HARD)||p.matches(SKIP))return;const o=tr(n.nodeValue);if(o!=null&&o!==n.nodeValue)n.nodeValue=o;return}
  if(n.nodeType!==1)return;if(n.matches&&n.matches('script,style'))return;
  for(const a of ['placeholder','title','aria-label']){const v=n.getAttribute&&n.getAttribute(a);if(v&&H.test(v)){const o=tr(v,1);if(o!=null)n.setAttribute(a,o)}}
  if(n.closest&&n.closest('textarea,[contenteditable]'))return;
  const tw=document.createTreeWalker(n,NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT);let x;while(x=tw.nextNode()){if(x.nodeType===3)node(x);else for(const a of ['placeholder','title','aria-label']){const v=x.getAttribute(a);if(v&&H.test(v)){const o=tr(v,1);if(o!=null)x.setAttribute(a,o)}}}}
window.__enT=s=>{const o=tr(s);return o==null?s:o};document.documentElement.lang='en';{const st=document.createElement('style');st.textContent=`.voc summary::after{content:'Open ▾'}.voc[open] summary::after{content:'Close ▴'}.dlg-l.mine .dlg-b::before{content:'🎤 Your turn'}`;document.head.appendChild(st)}document.documentElement.dataset.en='1';
node(document.body);
new MutationObserver(ms=>{for(const m of ms){if(m.type==='characterData')node(m.target);else if(m.type==='attributes')node(m.target);else m.addedNodes.forEach(node)}})
  .observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['placeholder','title','aria-label']});
window.__en=true;window.__enT=s=>{const o=tr(s);return o==null?s:o};
})();
