// DB 본인 계정 연결·잠금 안내 (매출시재, 매입관리 공용). 매입관리는 window.DBLOCK 으로 이름·위치 지정, 두 화면 모두 window._sjAuth 에 DB 로그인을 넣어 둠
import { getApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { initializeApp, deleteApp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js';
import { signInWithEmailAndPassword, initializeAuth, inMemoryPersistence, signInAnonymously } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import { getFirestore, getDocs, collection, query, limit } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

const P = window.DBLOCK || { name: '매출시재', done: 'sijae_dbLocked', host: '#content', col: 'stores' };
const DONE = P.done;
const mark = v => { try { return v === undefined ? localStorage.getItem(DONE) : localStorage.setItem(DONE, v); } catch { return null; } };
const box = document.createElement('div'); box.className = 'dr no-print'; box.id = 'dbLock';
document.querySelector(P.host).prepend(box);

const rules = uid => `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if request.auth != null
        && request.auth.uid == '${uid}';
    }
  }
}`;
const MSG = { 'auth/invalid-credential': `비밀번호가 맞지 않거나, ${P.name} Firebase에 계정이 아직 없습니다.`, 'auth/wrong-password': '비밀번호가 맞지 않습니다.', 'auth/user-not-found': `${P.name} Firebase에 계정이 아직 없습니다.`, 'auth/configuration-not-found': 'Firebase에서 Authentication을 시작하고 "이메일/비밀번호" 로그인을 켜주세요.', 'auth/operation-not-allowed': 'Firebase에서 "이메일/비밀번호" 로그인을 먼저 켜주세요.', 'auth/too-many-requests': '여러 번 실패해 잠시 막혔습니다. 몇 분 뒤 다시 시도해주세요.' };

// 외부인처럼 로그인 없이, 그리고 익명 로그인으로 읽어 보고 둘 다 거절되면 잠긴 것
async function isLocked() {
  const app = initializeApp(window._sjAuth.app.options, 'lock-check');
  try {
    const a = initializeAuth(app, { persistence: inMemoryPersistence });
    const open = () => getDocs(query(collection(getFirestore(app), P.col), limit(1))).then(() => true, e => { if (e.code === 'permission-denied') return false; throw e; });
    if (await open()) return false;
    try { await signInAnonymously(a); } catch (e) { if (/operation-not-allowed|admin-restricted|configuration-not-found/.test(e.code)) return true; throw e; }
    return !(await open());
  } finally { deleteApp(app).catch(() => {}); }
}
function connectForm(email) {
  box.innerHTML = `<div class="dr-warn"><b>${P.name} DB 본인 계정 연결</b><div>Firebase에 만든 계정으로 한 번만 연결하면 이 브라우저에서는 계속 유지됩니다.</div>
    <form id="lkForm" class="dr-alias"><input type="email" id="lkMail" value="${email.replace(/"/g, '&quot;')}" autocomplete="username" required><input type="password" id="lkPw" placeholder="비밀번호" autocomplete="current-password" required><button type="submit">연결</button></form><div id="lkErr" class="dr-red" aria-live="polite"></div></div>`;
  document.getElementById('lkForm').onsubmit = async e => {
    e.preventDefault(); const b = e.submitter, err = document.getElementById('lkErr'); if (b) b.disabled = true; err.textContent = '';
    try { await signInWithEmailAndPassword(window._sjAuth, document.getElementById('lkMail').value.trim(), document.getElementById('lkPw').value); location.reload(); }
    catch (x) { if (b) b.disabled = false; err.textContent = MSG[x.code] || `연결 실패: ${x.code || x.message}`; }
  };
}
function rulesBox(uid) {
  const text = rules(uid);
  box.innerHTML = `<div class="dr-note"><b>본인 계정 연결됨.</b> 마지막으로 아래 규칙을 Firebase에 게시하면 다른 사람은 접근할 수 없습니다.
    <pre class="dr-rules"></pre><button type="button" class="sub" id="lkCopy">규칙 복사</button> <button type="button" class="sub" id="lkCheck">게시했음, 잠겼는지 확인</button><div id="lkMsg" aria-live="polite"></div></div>`;
  box.querySelector('pre').textContent = text;
  document.getElementById('lkCopy').onclick = async e => { try { await navigator.clipboard.writeText(text); e.target.textContent = '복사됨'; } catch { getSelection().selectAllChildren(box.querySelector('pre')); } };
  document.getElementById('lkCheck').onclick = async e => {
    const m = document.getElementById('lkMsg'); e.target.disabled = true; m.textContent = '확인하는 중…';
    try {
      if (!(await isLocked())) { m.innerHTML = '<span class="dr-red">아직 외부에서 읽을 수 있습니다. 규칙을 게시했는지 확인하고 1분 뒤 다시 눌러주세요.</span>'; return; }
      await getDocs(query(collection(getFirestore(window._sjAuth.app), P.col), limit(1)));
      mark(uid); box.innerHTML = `<div class="dr-note"><b>잠금 완료.</b> 이제 본인 계정으로만 ${P.name} 자료를 보고 고칠 수 있습니다.</div>`;
    } catch (x) { m.innerHTML = '<span class="dr-red"></span>'; m.firstChild.textContent = x.code === 'permission-denied' ? '본인 계정도 막혀 있습니다. 규칙의 계정 번호가 위와 같은지 확인해주세요.' : `확인하지 못했습니다: ${x.code || x.message}`; }
    finally { e.target.disabled = false; }
  };
}
onAuthStateChanged(getAuth(getApp()), async u => {
  if (!u) return;
  for (let i = 0; i < 80 && !window._sjAuth; i++) await new Promise(r => setTimeout(r, 250));
  if (!window._sjAuth) return;
  await window._sjAuth.authStateReady();
  const s = window._sjAuth.currentUser;
  if (!s || s.isAnonymous) connectForm(u.email || ''); else if (mark() !== s.uid) rulesBox(s.uid);
});
