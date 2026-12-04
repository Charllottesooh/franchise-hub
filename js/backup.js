// 6단계: 백업 — Firestore 자동 백업 현황 + 전체 엑셀/JSON 내려받기
import { state, COLS, commit, getSetting } from './db.js';
import { esc, today, daysBetween } from './util.js';

const $ = s => document.querySelector(s);
const NAMES = { stores: '점포', tenures: '운영차수', events: '변경이력', suspensions: '휴점이력', posMonthly: 'POS월매출', supplyMonthly: '공급액월별', annualSales: '연간매출',
  runs: '평균매출산정', productMonthly: '품목별출고', purchaseMonthly: '매입품목', marginRuns: '차액가맹금', inspections: '분기점검', trainings: '교육이수', adCampaigns: '광고분담' };

const flat = o => { const r = {}; for (const [k, v] of Object.entries(o)) { if (k === 'createdAt' || k === 'updatedAt') { r[k] = v?.toDate ? v.toDate().toISOString() : ''; continue; } r[k] = (v && typeof v === 'object') ? JSON.stringify(v) : v; } return r; };
const clean = v => JSON.parse(JSON.stringify(v, (k, x) => (x && typeof x === 'object' && typeof x.toDate === 'function') ? x.toDate().toISOString() : x));

export async function backupDue() {
  try { const s = await getSetting('backup'); return !s?.lastExcel || daysBetween(s.lastExcel, today()) >= 30 ? (s?.lastExcel || null) : false; } catch { return false; }
}

async function mark(kind) { await commit([{ col: 'settings', id: 'backup', data: { [kind]: today() } }], `백업 내려받기(${kind})`); }

export async function renderBackup(view, toast) {
  const s = await getSetting('backup').catch(() => null);
  view.innerHTML = `
  <div class="page-head"><div><h1>백업</h1><div class="sub">클라우드 자동 백업은 계속 돌아가고 있으며, 월 1회 엑셀 백업을 내 PC에 보관하길 권장합니다</div></div></div>
  <div class="detail-grid">
    <div class="card"><h2>자동 백업 (Firebase · 설정 완료)</h2><dl class="kv">
      <dt>시점 복구</dt><dd>최근 7일, 1분 단위로 되돌리기 가능</dd>
      <dt>일일 백업</dt><dd>매일 자동, 7일 보관</dd>
      <dt>주간 백업</dt><dd>매주 일요일 자동, 14주 보관</dd>
      <dt>삭제 방지</dt><dd>데이터베이스 삭제 방지 켜짐</dd>
      <dt>변경 기록</dt><dd>모든 저장·삭제 기록 (수정·삭제 불가)</dd></dl>
      <p class="hint" style="margin-top:12px">복구가 필요하면 날짜·시간과 대상을 알려주시면 됩니다. 백업에서 새 데이터베이스로 복원한 뒤 필요한 부분만 되살립니다.</p></div>
    <div class="card"><h2>내 PC에 내려받기</h2>
      <dl class="kv" style="margin-bottom:14px"><dt>마지막 엑셀 백업</dt><dd>${esc(s?.lastExcel || '없음')}</dd><dt>마지막 JSON 백업</dt><dd>${esc(s?.lastJson || '없음')}</dd></dl>
      <div class="tabs" style="border:0;gap:8px"><button id="b_x" class="btn primary">전체 엑셀 백업</button><button id="b_j" class="btn">전체 JSON 백업 (복원용)</button></div>
      <p class="hint">엑셀은 사람이 보는 용도, JSON은 문제가 생겼을 때 그대로 되살리는 용도입니다.</p></div>
  </div>
  <div class="card"><h2>데이터 현황</h2><div class="tbl-wrap"><table><thead><tr><th>구분</th><th class="num">건수</th></tr></thead><tbody>
    ${COLS.map(c => `<tr><td>${NAMES[c] || c}</td><td class="num">${(state[c] || []).length.toLocaleString('ko-KR')}</td></tr>`).join('')}</tbody></table></div></div>`;
  $('#b_x').onclick = async () => {
    const wb = XLSX.utils.book_new();
    for (const c of COLS) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet((state[c] || []).map(flat).map(r => { for (const k in r) if (typeof r[k] === 'string' && r[k].length > 32000) r[k] = r[k].slice(0, 32000) + '…(JSON 백업 참고)'; return r; })), NAMES[c] || c);
    XLSX.writeFile(wb, `가맹점통합관리_전체백업_${today()}.xlsx`);
    await mark('lastExcel'); toast('엑셀 백업을 내려받았습니다'); renderBackup(view, toast);
  };
  $('#b_j').onclick = async () => {
    const data = { exportedAt: new Date().toISOString(), project: 'twotwo-franchise', collections: Object.fromEntries(COLS.map(c => [c, clean(state[c] || [])])) };
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    a.download = `가맹점통합관리_전체백업_${today()}.json`; a.click(); URL.revokeObjectURL(a.href);
    await mark('lastJson'); toast('JSON 백업을 내려받았습니다'); renderBackup(view, toast);
  };
}
