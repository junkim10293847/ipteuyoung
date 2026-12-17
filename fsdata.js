/* ===== Firestore 저장층 (config.js에 firebase 설정이 있을 때만 쓰임) =====
 * - 주차: weeks/{주차id}, 진도: progress/{키}
 * - Firestore는 '배열 안의 배열'을 못 담아서, 문서의 맨 위 항목마다 JSON 글자로 바꿔 저장 (항목 단위 덮어쓰기는 그대로)
 * - 로그인 없이 쓰되, 익명 로그인으로 보안 규칙(firestore.rules)을 통과한 앱만 읽고 씀
 * - 주차 삭제는 지우지 않고 _deleted 표시만 (실수로 지워도 되살릴 수 있게)
 */
const V = '10.12.2', G = 'https://www.gstatic.com/firebasejs/' + V + '/';

const enc = d => { const o = {}; Object.keys(d || {}).forEach(k => { if (k && d[k] !== undefined) o[k] = JSON.stringify(d[k]); }); return o; };
const dec = d => { const o = {}; Object.keys(d || {}).forEach(k => { const v = d[k]; if (typeof v === 'string') { try { o[k] = JSON.parse(v); } catch (e) { o[k] = v; } } else o[k] = v; }); return o; };

export async function init(cfg) {
  const [{ initializeApp }, A, F] = await Promise.all([import(G + 'firebase-app.js'), import(G + 'firebase-auth.js'), import(G + 'firebase-firestore.js')]);
  const app = initializeApp(cfg);
  const auth = A.getAuth(app);
  await Promise.race([
    (auth.currentUser ? Promise.resolve() : A.signInAnonymously(auth)),
    new Promise((_, no) => setTimeout(() => no(new Error('auth_timeout')), 15000))]);
  const db = F.getFirestore(app);
  const wref = id => F.doc(db, 'weeks', id), pref = k => F.doc(db, 'progress', k);
  return {
    /* 주차 전체를 실시간으로: 바뀌면 바로 cb(전체) */
    weeksListen(cb, err) {
      return F.onSnapshot(F.collection(db, 'weeks'), s => {
        const all = {};
        s.forEach(d => { const v = dec(d.data()); if (!v._deleted) all[d.id] = v; });
        cb(all, s.size);
      }, e => err && err(e));
    },
    async getWeek(id) { const s = await F.getDoc(wref(id)); const v = s.exists() ? dec(s.data()) : null; return v && !v._deleted ? v : null; },
    setWeek: (id, d) => F.setDoc(wref(id), enc(Object.assign({}, d, { _deleted: false }))),
    updateWeek: (id, d) => F.updateDoc(wref(id), enc(d)),
    delWeek: id => F.updateDoc(wref(id), enc({ _deleted: true, _deletedAt: Date.now() })),
    async getProg(k) { const s = await F.getDoc(pref(k)); return s.exists() ? dec(s.data()) : null; },
    setProg: (k, d) => F.setDoc(pref(k), enc(d)),
    async listProg() { const s = await F.getDocs(F.collection(db, 'progress')); const out = []; s.forEach(d => out.push(dec(d.data()))); return out; }
  };
}
