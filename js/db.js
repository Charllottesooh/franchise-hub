// Firebase 초기화 + 데이터 계층
// 원칙: 전체 덮어쓰기 금지. 모든 쓰기는 문서 단위 + 변경기록(auditLog) 동시 저장(원자적 batch)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, setPersistence, browserLocalPersistence }
  from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, onSnapshot,
  writeBatch, serverTimestamp, getDocs, query, orderBy, limit }
  from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const firebaseConfig = {
  apiKey: 'AIzaSyDLy5Di4cxl7TDGfhTIAjFm_jM9l3jC16A',
  authDomain: 'twotwo-franchise.firebaseapp.com',
  projectId: 'twotwo-franchise',
  storageBucket: 'twotwo-franchise.firebasestorage.app',
  messagingSenderId: '173837987439',
  appId: '1:173837987439:web:e87430b9123fea9c35a79a'
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
setPersistence(auth, browserLocalPersistence);
// Firestore 내장 오프라인 캐시(IndexedDB). 네트워크가 끊겨도 입력 가능, 복구 시 자동 동기화
export const fs = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

export const COLS = ['stores', 'tenures', 'events', 'suspensions', 'posMonthly', 'supplyMonthly', 'annualSales', 'runs', 'productMonthly', 'purchaseMonthly', 'marginRuns', 'inspections', 'trainings', 'adCampaigns'];
export const state = { stores: [], tenures: [], events: [], suspensions: [], posMonthly: [], supplyMonthly: [], annualSales: [], runs: [], productMonthly: [], purchaseMonthly: [], marginRuns: [], inspections: [], trainings: [], adCampaigns: [], ready: {}, pending: false };

export function login(email, pw) { return signInWithEmailAndPassword(auth, email, pw); }
export function logout() { return signOut(auth); }
export function watchAuth(cb) { return onAuthStateChanged(auth, cb); }

let unsubs = [];
export function subscribeAll(onChange) {
  unsubs.forEach(u => u()); unsubs = [];
  for (const c of COLS) {
    unsubs.push(onSnapshot(collection(fs, c), { includeMetadataChanges: true }, snap => {
      state[c] = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      state.ready[c] = true;
      state.pending = snap.metadata.hasPendingWrites;
      onChange(c);
    }, err => { console.error(c, err); onChange(c, err); }));
  }
}
export function unsubscribeAll() { unsubs.forEach(u => u()); unsubs = []; }

const clean = o => { const r = {}; for (const [k, v] of Object.entries(o)) if (v !== undefined && k !== 'id') r[k] = v; return r; };
const find = (c, id) => (state[c] || []).find(x => x.id === id) || null;

/**
 * ops: [{ col, id?, data?, del?:true, merge?:true }]
 * 하나의 batch로 원자적 저장. 각 op마다 auditLog 1건(수정 전/후) 함께 기록
 */
export async function commit(ops, reason = '') {
  const batch = writeBatch(fs);
  const uid = auth.currentUser?.uid || '';
  for (const op of ops) {
    const ref = op.id ? doc(fs, op.col, op.id) : doc(collection(fs, op.col));
    const before = op.id ? find(op.col, op.id) : null;
    let after = null, action;
    if (op.del) { batch.delete(ref); action = 'delete'; }
    else {
      const data = { ...clean(op.data), updatedAt: serverTimestamp() };
      if (!before) data.createdAt = serverTimestamp();
      batch.set(ref, data, { merge: true });   // merge: 지정 필드만 변경, 나머지 보존
      after = clean(op.data);
      action = before ? 'update' : 'create';
    }
    const audit = doc(collection(fs, 'auditLog'));
    batch.set(audit, {
      at: serverTimestamp(), uid, col: op.col, docId: ref.id, action, reason,
      before: before ? JSON.stringify(clean(before)) : null,
      after: after ? JSON.stringify(after) : null
    });
  }
  await batch.commit();
}

// 대량 등록(엑셀 업로드): 500건 제한 → 나눠서 저장. 기존 문서는 건너뜀(덮어쓰기 방지)
export async function bulkCreate(col, rows, onProgress) {
  const exist = new Set(state[col].map(x => x.id));
  const todo = rows.filter(r => r.id && !exist.has(r.id));
  for (let i = 0; i < todo.length; i += 200) {
    const batch = writeBatch(fs);
    for (const r of todo.slice(i, i + 200)) batch.set(doc(fs, col, r.id), { ...clean(r), createdAt: serverTimestamp(), updatedAt: serverTimestamp(), source: 'excel-import' });
    await batch.commit();
    onProgress && onProgress(Math.min(i + 200, todo.length), todo.length);
  }
  if (todo.length) {
    const b = writeBatch(fs);
    b.set(doc(collection(fs, 'auditLog')), { at: serverTimestamp(), uid: auth.currentUser?.uid || '', col, action: 'import', reason: '엑셀 업로드', count: todo.length, docId: '' });
    await b.commit();
  }
  return { added: todo.length, skipped: rows.length - todo.length };
}

export async function recentAudit(n = 100) {
  const s = await getDocs(query(collection(fs, 'auditLog'), orderBy('at', 'desc'), limit(n)));
  return s.docs.map(d => ({ id: d.id, ...d.data() }));
}

// 덮어쓰기 허용 대량 저장(월 매출 등 값 갱신용): 문서 단위 merge, 400건씩 나눠 저장, 묶음마다 변경 기록 1건
export async function bulkUpsert(col, rows, reason, onProgress) {
  for (let i = 0; i < rows.length; i += 400) {
    const part = rows.slice(i, i + 400);
    const batch = writeBatch(fs);
    for (const r of part) batch.set(doc(fs, col, r.id), { ...clean(r), updatedAt: serverTimestamp() }, { merge: true });
    batch.set(doc(collection(fs, 'auditLog')), { at: serverTimestamp(), uid: auth.currentUser?.uid || '', col, action: 'bulk-upsert', reason, count: part.length, docId: part.map(r => r.id).slice(0, 50).join(',') });
    await batch.commit();
    onProgress && onProgress(Math.min(i + 400, rows.length), rows.length);
  }
  return rows.length;
}

export async function getSetting(id) {
  const { getDoc } = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js');
  const s = await getDoc(doc(fs, 'settings', id));
  return s.exists() ? s.data() : null;
}
