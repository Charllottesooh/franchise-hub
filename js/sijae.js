// 매출시재(SIJAE-2607) 읽기 전용 연결: 출고 내역을 점포별·월별로 합산
// ※ 매출시재 DB에는 절대 쓰지 않음 (조회만)
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, signInAnonymously } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, collection, query, where, getDocs } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

const SIJAE_CONFIG = {
  apiKey: 'AIzaSyCwczMPx-W07iuv3YCLtbymAjoPOb-xpP4',
  authDomain: 'sijae-202607.firebaseapp.com',
  projectId: 'sijae-202607',
  storageBucket: 'sijae-202607.firebasestorage.app',
  appId: '1:587529949522:web:408deca43deffdcc482a8b'
};

let sDb = null;
async function conn() {
  if (sDb) return sDb;
  const app = initializeApp(SIJAE_CONFIG, 'sijae-readonly');
  const auth = getAuth(app);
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
  const out = {};
  snap.forEach(d => {
    const r = d.data();
    if (r._deleted || !r.storeCode) return;
    const k = String(r.storeCode).trim();
    const o = out[k] || (out[k] = { supply: 0, vat: 0, total: 0, taxable: 0, exempt: 0, lines: 0, name: r.storeName || '' });
    const sup = Number(r.outPrice) || 0;
    o.supply += sup; o.vat += Number(r.outVat) || 0; o.total += Number(r.outTotal) || 0; o.lines++;
    if (r.taxType === '면세') o.exempt += sup; else o.taxable += sup;
  });
  return { stores: out, docs: snap.size };
}
