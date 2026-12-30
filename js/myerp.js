// 매입관리(my-erp) 읽기 전용 연결: erp/main 문서 1건을 읽어 품목·거래처별 월 합계로 집계
// ※ 매입관리 DB에는 절대 쓰지 않음 (조회만)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, doc, getDoc } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const CFG = {
  apiKey: 'AIzaSyAOsLUnvj_rYH2-nRwm7ZkLJhxOTZE5S6g',
  authDomain: 'my-erp-e3c9d.firebaseapp.com',
  projectId: 'my-erp-e3c9d',
  storageBucket: 'my-erp-e3c9d.firebasestorage.app',
  messagingSenderId: '933731022336',
  appId: '1:933731022336:web:157b50bdfe104636ec8ae5'
};
let app = null, db = null;
// 앱 이름을 매입관리 화면과 같게 써서 본인 계정 로그인을 공유
const auth = () => getAuth(app || (app = initializeApp(CFG, 'myerp-readonly')));
export const purchaseLogin = (email, pw) => signInWithEmailAndPassword(auth(), email, pw);
export const purchaseLogout = () => signOut(auth());
const hash = s => { let h = 5381; for (const c of s) h = ((h << 5) + h + c.codePointAt(0)) >>> 0; return h.toString(36); };

export async function purchaseRows() {
  await auth().authStateReady();
  if (!db) db = getFirestore(app);
  const snap = await getDoc(doc(db, 'erp', 'main')).catch(e => {
    throw e.code === 'permission-denied' ? new Error('매입관리 화면에서 본인 계정을 먼저 연결해주세요') : e;
  });
  if (!snap.exists() || !snap.data().payload) throw new Error('매입관리 데이터를 찾지 못했습니다');
  const DB = JSON.parse(snap.data().payload);
  const pn = Object.fromEntries((DB.partners || []).map(p => [p.id, p.name || p.company || p.id]));
  const agg = {};
  for (const t of DB.transactions || []) {
    const month = String(t.date || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    const partner = pn[t.partner_id] || '';
    for (const i of t.items || []) {
      const name = String(i.name || '').trim(); if (!name) continue;
      const itemKey = hash(`${partner}|${name}`);
      const k = `${itemKey}_${month}`;
      const a = agg[k] || (agg[k] = { id: k, itemKey, name, partner, spec: i.spec || '', month, qty: 0, supply: 0, tax: 0, total: 0, lines: 0, minPrice: null, maxPrice: null });
      a.qty += Number(i.qty) || 0; a.supply += Number(i.supply) || 0; a.tax += Number(i.tax) || 0; a.total += Number(i.total) || 0; a.lines++;
      const p = Number(i.price) || 0;
      if (p > 0) { a.minPrice = a.minPrice === null ? p : Math.min(a.minPrice, p); a.maxPrice = a.maxPrice === null ? p : Math.max(a.maxPrice, p); }
    }
  }
  return { rows: Object.values(agg), tx: (DB.transactions || []).length };
}
