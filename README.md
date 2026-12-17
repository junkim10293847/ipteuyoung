# 입트영 주간 암기

매주 토요일 스터디 지문을 문장별 원어민 음성으로 듣고, 써 보고, 단어·숙어를 AI에게 바로 물어보며 외우는 학습장입니다.

- **화면**: GitHub Pages (이 저장소) → `https://junkim10293847.github.io/ipteuyoung/`
- **저장·AI**: Google Apps Script (지문 공유, 닉네임별 진도, Gemini 무료 AI)
- **음성**: GitHub Actions가 15분마다 새 주차를 확인해 무료 오픈소스 음성(Kokoro)으로 자동 생성

## 처음 설정 (한 번만)

1. `apps-script/Code.gs`를 Apps Script 프로젝트에 붙여 넣고, `Seed` HTML 파일을 추가합니다.
2. 스크립트 속성에 `GEMINI_API_KEY`(Google AI Studio 무료 키)를 넣습니다.
3. `setup` 함수를 실행한 뒤 **웹 앱**으로 배포합니다. (실행: 나 / 액세스: 모든 사용자)
4. 이 저장소의 `config.js`에 웹 앱 URL(…/exec)을 붙여 넣습니다.
5. **Settings → Pages → Branch: main, / (root) → Save**를 누릅니다.

## 매주 할 일

화면에서 **+ 새 주차**를 누르고 지문을 붙여 넣으면 끝입니다. 해석·단어는 바로 정리되고, 원어민 음성은 15~20분 안에 붙습니다.
음성을 더 빨리 만들고 싶으면 **Actions → 음성 자동 생성 → Run workflow**를 누르세요.

## 참고

- 저장소에 60일 동안 변화가 없으면 GitHub가 15분 자동 확인을 멈춥니다. 그때는 Actions 탭에서 다시 켜면 됩니다.
- 지문과 진도는 이 저장소가 아니라 관리자의 구글 드라이브(`입트영 주간 암기` 폴더)에 저장됩니다.


## 고친 내용 올리는 방법 (배포 전 자동 점검)
1. 고친 내용은 **`dev` 가지**에 올립니다 (`git push origin HEAD:dev`).
2. GitHub Actions **「배포 전 자동 점검」**이 휴대폰 화면 크기로 주요 기능을 자동으로 눌러 봅니다 (`tests/smoke.js`).
   - 코드 문법, 첫 화면, 써보기·채점(화면 제자리), 숙어 확인 퀴즈 첨삭(입력칸 안정), 질문하기, 연습 도구 열고 닫기, 귀트영 전환, AI 요청 반복 여부
3. **모두 통과해야만** `main`에 합쳐져 실제 사이트가 바뀝니다. 하나라도 실패하면 사이트는 예전 버전 그대로입니다.
4. 음성·설명 자동 생성 작업은 지금처럼 `main`에 바로 저장합니다(자료만 바뀌고 앱 코드는 안 바뀜).
5. 점검 결과는 GitHub Actions의 각 실행 화면 요약(Summary)에서 ✅/❌로 볼 수 있습니다.

## Firestore로 데이터 옮기기 (선택)

주차·진도를 Apps Script(드라이브 파일) 대신 Firestore에 두면 저장·불러오기가 빨라지고, 다른 기기의 변경이 바로 보입니다. AI(첨삭·설명·사진 읽기)는 그대로 Apps Script를 씁니다.

1. Firebase 콘솔에서 프로젝트 만들기 → **Firestore Database** 만들기(위치 `asia-northeast3` 서울) → **Authentication → 로그인 방법 → 익명** 켜기
2. Firestore → **규칙** 탭에 저장소의 `firestore.rules` 내용을 붙여 넣고 게시
3. ⚙ 프로젝트 설정 → 내 앱 → 웹(</>) 앱 추가 → `firebaseConfig` 값을 `firebase-config.js`의 `null` 자리에 붙여 넣기 (비밀 값 아님)
4. ⚙ 프로젝트 설정 → 서비스 계정 → **새 비공개 키 생성** → 받은 JSON 파일 내용 전체를 GitHub 저장소 Settings → Secrets → Actions에 `FIREBASE_SERVICE_ACCOUNT`로 저장 (이건 비밀 — 저장소에 올리지 않기)
5. Actions 탭 → **Firestore로 옮기기 (한 번)** → Run workflow

옮기기 전까지는 앱이 저절로 예전 서버를 계속 씁니다. 진도는 각자 앱을 열 때 자동으로 옮겨집니다.
