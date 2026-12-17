/* Firebase 웹 앱 설정 — Firebase 콘솔 → ⚙ 프로젝트 설정 → 내 앱(</>) → 'SDK 설정 및 구성'의 firebaseConfig를 아래 null 자리에 붙여 넣기.
   이 값들은 비밀번호가 아니라 '어느 프로젝트인지' 가리키는 주소라서 공개돼도 됩니다. 실제 보호는 firestore.rules가 합니다.
   null이면 지금처럼 Apps Script 서버만 씁니다. */
window.APP_CONFIG = window.APP_CONFIG || {};
window.APP_CONFIG.firebase = null;
