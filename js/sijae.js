// 매출시재(SIJAE-2607) 읽기 전용 연결: 출고 내역을 점포별·월별로 합산
// ※ 매출시재 DB 쓰기: 매장 등록·코드 변경, 그리고 2026 기초자료 일괄 업로드(bulk 함수들)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, signInAnonymously, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, collection, query, where, getDocs, doc, setDoc, serverTimestamp, limit, orderBy, writeBatch } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const SIJAE_CONFIG = {
  apiKey: 'AIzaSyCwczMPx-W07iuv3YCLtbymAjoPOb-xpP4',
  authDomain: 'sijae-202607.firebaseapp.com',
  projectId: 'sijae-202607',
  storageBucket: 'sijae-202607.firebasestorage.app',
  appId: '1:587529949522:web:408deca43deffdcc482a8b'
};

let sDb = null, sAuth = null;
const sijaeAuth = () => sAuth || (sAuth = getAuth(initializeApp(SIJAE_CONFIG, 'sijae-readonly')));
// 통합관리 로그인과 함께 매출시재 DB도 본인 계정으로 로그인 (계정이 없거나 비밀번호가 다르면 매출시재 화면에서 따로 연결)
export const sijaeLogin = (email, pw) => signInWithEmailAndPassword(sijaeAuth(), email, pw);
export const sijaeLogout = () => signOut(sijaeAuth());
async function conn() {
  if (sDb) return sDb;
  const auth = sijaeAuth(), app = auth.app;
  await auth.authStateReady();
  if (!auth.currentUser) await signInAnonymously(auth);
  sDb = getFirestore(app);
  return sDb;
}

// month: 'YYYY-MM' → { storeId: { supply, vat, total, taxable, exempt, lines } }
export async function monthlySupply(month) {
  const db = await conn();
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const snap = await getDocs(query(collection(db, 'sales'), where('date', '>=', `${month}-01`), where('date', '<=', `${month}-${last}`)));
  const out = {}, prod = {};
  snap.forEach(d => {
    const r = d.data();
    if (r._deleted || !r.storeCode) return;
    const pc = String(r.productCode || r.productName || '').trim();
    if (pc) {
      const p = prod[pc] || (prod[pc] = { name: r.productName || '', unit: r.unit || '', taxType: r.taxType || '', supply: 0, vat: 0, qty: 0, lines: 0, minPrice: null, maxPrice: null, stores: new Set() });
      const amt = Number(r.outPrice) || 0, q = Number(r.outQty) || 0;
      p.supply += amt; p.vat += Number(r.outVat) || 0; p.qty += q; p.lines++; p.stores.add(String(r.storeCode));
      const unit = Number(r.supply) || (q ? amt / q : 0);
      if (unit > 0) { p.minPrice = p.minPrice === null ? unit : Math.min(p.minPrice, unit); p.maxPrice = p.maxPrice === null ? unit : Math.max(p.maxPrice, unit); }
      if (r.productName) p.name = r.productName;
    }
    const k = String(r.storeCode).trim();
    const o = out[k] || (out[k] = { supply: 0, vat: 0, total: 0, taxable: 0, exempt: 0, lines: 0, name: r.storeName || '', byProduct: {} });
    const sup = Number(r.outPrice) || 0;
    o.supply += sup; o.vat += Number(r.outVat) || 0; o.total += Number(r.outTotal) || 0; o.lines++;
    if (pc) o.byProduct[pc] = Math.round(((o.byProduct[pc] || 0) + sup) * 100) / 100;
    if (r.taxType === '면세') o.exempt += sup; else o.taxable += sup;
  });
  for (const p of Object.values(prod)) p.stores = p.stores.size;
  return { stores: out, products: prod, docs: snap.size };
}

// 매출시재 매장(거래처) 전체 목록 (삭제분 제외) — 사업자번호 매치 등 조회용
export async function listSijaeStores() {
  const db = await conn();
  const snap = await getDocs(collection(db, 'stores'));
  return snap.docs.map(d => d.data()).filter(x => !x._deleted);
}

/* ---------- 매장(거래처) 자동 등록 ---------- */
// 매출시재 매장 문서 형식: 문서ID = String(id), id는 숫자. 변경분 동기화를 위해 _u(수정시각) 필수
export async function findStoreByCode(code) {
  const db = await conn();
  const snap = await getDocs(query(collection(db, 'stores'), where('code', '==', code)));
  const d = snap.docs.map(x => x.data()).find(x => !x._deleted);
  return d || null;
}

export async function registerStore(info) {
  const db = await conn();
  const exist = await findStoreByCode(info.code);
  if (exist) return { id: exist.id, existed: true };
  const all = await getDocs(collection(db, 'stores'));
  const maxId = all.docs.reduce((m, d) => Math.max(m, Number(d.data().id) || Number(d.id) || 0), 0);
  const id = maxId + 1;
  await setDoc(doc(db, 'stores', String(id)), {
    id, code: info.code, name: info.name || '', owner: info.owner || '', bizNo: info.bizNo || '', bizType: '', bizItem: '',
    addr: info.address || '', email: '', virtualAccNo: '', parentAcc: '', limit: 0, initBalance: 0, status: '정상',
    note1: info.note1 || '', note2: '가맹점통합관리에서 자동 등록', _u: serverTimestamp()
  });
  return { id, existed: false };
}

export async function updateStoreCode(sid, newCode, note1) {
  const db = await conn();
  await setDoc(doc(db, 'stores', String(sid)), { code: newCode, note1: note1 || '', _u: serverTimestamp() }, { merge: true });
}

// 통합관리에서 자동 등록했고 매출 자료가 없는 매장만 삭제 표시. 그 외는 그대로 둠
export async function removeAutoStore(sid, code) {
  const db = await conn();
  const all = await getDocs(query(collection(db, 'stores'), where('id', '==', Number(sid))));
  const st = all.docs[0]?.data();
  if (!st || st._deleted) return '없음';
  if (st.note2 !== '가맹점통합관리에서 자동 등록') return '직접 등록 매장이라 유지';
  const sales = await getDocs(query(collection(db, 'sales'), where('storeCode', '==', st.code || code), limit(1)));
  if (sales.docs.some(d => !d.data()._deleted)) return '매출 자료가 있어 유지';
  await setDoc(doc(db, 'stores', String(sid)), { _deleted: true, _u: serverTimestamp() }, { merge: true });
  return '삭제됨';
}

export async function markStoreDeleted(sid) {
  const db = await conn();
  await setDoc(doc(db, 'stores', String(sid)), { _deleted: true, _u: serverTimestamp() }, { merge: true });
}

/* ---------- 2026 기초자료 일괄 업로드 ---------- */
export async function bulkSnapshot(from, to) {
  const db = await conn();
  const live = snap => snap.docs.map(d => ({ _doc: d.id, ...d.data() })).filter(x => !x._deleted);
  const [stores, accounts, sales, deps] = await Promise.all([
    getDocs(collection(db, 'stores')), getDocs(collection(db, 'accounts')),
    getDocs(query(collection(db, 'sales'), where('date', '>=', from), where('date', '<=', to))),
    getDocs(query(collection(db, 'deposit'), where('date', '>=', from), where('date', '<=', to)))]);
  const maxId = async col => { const q = await getDocs(query(collection(db, col), orderBy('id', 'desc'), limit(1))); return Number(q.docs[0]?.data().id) || 0; };
  return { stores: live(stores), accounts: live(accounts), salesInRange: live(sales), depsInRange: live(deps), maxSales: await maxId('sales'), maxDep: await maxId('deposit') };
}

async function writeChunks(items, onProgress, label) {
  const db = await conn();
  for (let i = 0; i < items.length; i += 400) {
    const b = writeBatch(db);
    for (const [col, id, data, merge] of items.slice(i, i + 400)) b.set(doc(db, col, String(id)), { ...data, _u: serverTimestamp() }, merge ? { merge: true } : {});
    await b.commit();
    onProgress && onProgress(`${label} ${Math.min(i + 400, items.length)}/${items.length}`);
  }
}

// items: [col, docId, data, merge]
export async function bulkWrite(items, onProgress, label = '매출시재 저장') { await writeChunks(items, onProgress, label); }

// 이어서 저장용: 이 묶음으로 이미 저장된 문서 (id → 핵심값)
export async function importedDocs(batchId) {
  const db = await conn(); const out = {};
  for (const col of ['sales', 'deposit']) {
    const snap = await getDocs(query(collection(db, col), where('importBatch', '==', batchId)));
    out[col] = new Map(snap.docs.map(d => d.data()).filter(x => !x._deleted).map(x => [Number(x.id), x]));
  }
  return out;
}

export async function bulkRollback(batchId, backup, onProgress) {
  const db = await conn();
  const items = [];
  for (const col of ['sales', 'deposit']) {
    const snap = await getDocs(query(collection(db, col), where('importBatch', '==', batchId)));
    snap.docs.forEach(d => items.push([col, d.id, { _deleted: true }, true]));
  }
  for (const s of backup.stores || []) items.push(['stores', s.doc, { initBalance: s.initBalance ?? 0 }, true]);
  for (const a of backup.accounts || []) items.push(['accounts', a.doc, { curAmt: a.curAmt ?? 0, ...('alias' in a ? { alias: a.alias } : {}) }, true]);
  await writeChunks(items, onProgress, '되돌리는 중');
  return items.length;
}
