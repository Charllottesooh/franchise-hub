// 업무 동작: 화면 입력 → 점포/운영차수/변경이력/휴점이력 동시 갱신
import { state, commit, COLS } from './db.js';
import { addDays, seqId } from './util.js';
import { registerStore, findStoreByCode, updateStoreCode, markStoreDeleted, removeAutoStore } from './sijae.js';

const tenuresOf = id => state.tenures.filter(t => t.storeId === id).sort((a, b) => a.seq - b.seq);
const lastTenure = id => { const l = tenuresOf(id); return l[l.length - 1] || null; };
const ev = (storeId, date, type, before = '', after = '', note = '', amount = null) =>
  ({ col: 'events', data: { storeId, date, type, before, after, note, amount, source: '통합관리' } });

// 신규 점포 등록
export const isTemp = id => /^TMP-/.test(id || '');
export function nextTempId() {
  const n = state.stores.map(s => (s.id.match(/^TMP-(\d+)$/) || [])[1]).filter(Boolean).map(Number);
  return 'TMP-' + String((n.length ? Math.max(...n) : 0) + 1).padStart(3, '0');
}

// 매출시재 매장 목록에 등록 (실패해도 통합관리 등록은 유지, 점포 상세에서 다시 시도)
export async function syncToSijae(storeId) {
  const s = state.stores.find(x => x.id === storeId) || {};
  try {
    const r = await registerStore({ code: storeId, name: s.name, owner: s.currentOwner, bizNo: s.bizNo, address: s.address,
      note1: isTemp(storeId) ? '임시코드 — POS 매장코드 발급 후 통합관리에서 변경' : '' });
    await commit([{ col: 'stores', id: storeId, data: { sijaeStoreId: r.id, sijaeSync: r.existed ? '기존 매장과 연결' : '자동 등록' } }], '매출시재 매장 연결');
    return r;
  } catch (err) {
    await commit([{ col: 'stores', id: storeId, data: { sijaeSync: '실패: ' + (err.code || err.message) } }], '매출시재 매장 등록 실패');
    throw err;
  }
}

export async function createStore(f) {
  if (!f.id) f.id = nextTempId();
  if (state.stores.some(s => s.id === f.id)) throw new Error('이미 있는 점포ID입니다');
  const store = {
    name: f.name, region: f.region, address: f.address, area: f.area ?? null, areaSource: f.areaSource || '',
    firstContractDate: f.contractDate, baseDate: f.contractDate, baseDateNote: '가맹계약일',
    openDate: f.openDate || '', closeDate: '', status: f.openDate && f.openDate > f.contractDate ? '오픈예정' : '영업',
    storeType: '가맹점', disclosure: f.disclosure || '공개', excludeReason: f.excludeReason || '',
    currentOwner: f.owner, bizName: f.bizName || '', bizNo: f.bizNo || '', note: f.note || ''
  };
  const ops = [
    { col: 'stores', id: f.id, data: store },
    { col: 'tenures', id: seqId(f.id, 1), data: { storeId: f.id, seq: 1, owner: f.owner, bizName: f.bizName || '', bizNo: f.bizNo || '', startDate: f.contractDate, endDate: '', startReason: '신규', endReason: '', fee: f.fee ?? null, deposit: f.deposit ?? null, depositHandling: '신규납부', note: f.feeNote || '' } },
    ev(f.id, f.contractDate, '신규계약', '', f.owner, f.feeNote || '', f.fee ?? null)
  ];
  if (f.openDate) ops.push(ev(f.id, f.openDate, '오픈(내부)'));
  await commit(ops, '신규 점포 등록');
  try { await syncToSijae(f.id); return { sijae: true }; } catch (e) { console.error(e); return { sijae: false, error: e }; }
}

// 명의변경: 이전 차수 종료(변경일 전날) + 새 차수 생성
/* ---------- 운영차수 정리: 추가(소급)·수정·삭제 후 날짜·차수·현 점주 자동 연결 ---------- */
const CHANGE_REASONS = ['명의변경', '양도양수', '상속'];
const T_FIELDS = ['owner', 'bizName', 'bizNo', 'startDate', 'startReason', 'fee', 'deposit', 'depositHandling', 'note'];
// 차수 문서 ID: 기본은 점포ID-차수, 이미 쓰인 ID면 자동 ID
const newTenureId = (storeId, seq) => { const c = seqId(storeId, seq); return state.tenures.some(t => t.id === c) ? null : c; };

function relinkOps(storeId, list, origById) {
  const store = state.stores.find(x => x.id === storeId) || {};
  const sorted = list.slice().sort((a, b) => (a.startDate || '9999').localeCompare(b.startDate || '9999') || (a.seq || 0) - (b.seq || 0));
  const ops = [];
  sorted.forEach((t, i) => {
    const next = sorted[i + 1];
    const want = {
      seq: i + 1,
      endDate: next ? (next.startDate ? addDays(next.startDate, -1) : '') : (store.closeDate || ''),
      endReason: next ? (next.startReason || '') : (store.closeDate ? (store.closure?.endType || '폐점') : '')
    };
    if (t._new) {
      const data = { storeId, ...Object.fromEntries(T_FIELDS.map(k => [k, t[k] ?? (k === 'fee' || k === 'deposit' ? null : '')])), ...want };
      const id = newTenureId(storeId, i + 1);
      ops.push(id ? { col: 'tenures', id, data } : { col: 'tenures', data });
      return;
    }
    const o = origById[t.id] || {};
    const data = {};
    for (const k of T_FIELDS) if (k in t && t[k] !== o[k]) data[k] = t[k];
    for (const [k, v] of Object.entries(want)) if ((o[k] ?? '') !== v) data[k] = v;
    if (Object.keys(data).length) ops.push({ col: 'tenures', id: t.id, data });
  });
  const last = sorted[sorted.length - 1];
  if (last) {
    const sd = { currentOwner: last.owner || '', bizName: last.bizName || '', bizNo: last.bizNo || '' };
    if (Object.entries(sd).some(([k, v]) => (store[k] || '') !== v)) ops.push({ col: 'stores', id: storeId, data: sd });
  }
  return ops;
}
const origMap = storeId => Object.fromEntries(tenuresOf(storeId).map(t => [t.id, t]));
const changeEvent = (storeId, date) => state.events.find(e => e.storeId === storeId && CHANGE_REASONS.includes(e.type) && e.date === date);

export async function addTenure(storeId, f) {
  const cur = tenuresOf(storeId);
  if (cur.some(t => t.startDate === f.startDate)) throw new Error('같은 시작일의 차수가 이미 있습니다');
  const ops = relinkOps(storeId, [...cur, { _new: true, ...f }], origMap(storeId));
  if (CHANGE_REASONS.includes(f.startReason)) {
    const prev = cur.filter(t => (t.startDate || '') < f.startDate).sort((a, b) => a.startDate.localeCompare(b.startDate)).pop();
    ops.push(ev(storeId, f.startDate, '명의변경', prev?.owner || '', f.owner, f.note || '', f.fee ?? null));
  }
  await commit(ops, '운영차수 추가');
}

export async function editTenure(storeId, tid, f) {
  const cur = tenuresOf(storeId), old = cur.find(t => t.id === tid);
  if (cur.some(t => t.id !== tid && t.startDate === f.startDate)) throw new Error('같은 시작일의 차수가 이미 있습니다');
  const ops = relinkOps(storeId, cur.map(t => t.id === tid ? { ...t, ...f } : t), origMap(storeId));
  const e = changeEvent(storeId, old.startDate);
  if (e && (e.date !== f.startDate || e.after !== f.owner)) ops.push({ col: 'events', id: e.id, data: { date: f.startDate, after: f.owner } });
  await commit(ops, '운영차수 수정');
}

// 차수 삭제 (마지막 차수면 = 명의변경 취소 → 이전 점주가 현 점주로 복원)
export async function deleteTenure(storeId, tid) {
  const cur = tenuresOf(storeId), old = cur.find(t => t.id === tid);
  if (cur.length <= 1) throw new Error('차수가 하나뿐이라 삭제할 수 없습니다');
  const ops = [{ col: 'tenures', id: tid, del: true }, ...relinkOps(storeId, cur.filter(t => t.id !== tid), origMap(storeId))];
  const e = changeEvent(storeId, old.startDate);
  if (e) ops.push({ col: 'events', id: e.id, del: true });
  await commit(ops, '운영차수 삭제');
}

// 점포 하나의 운영차수 일괄 변경 → ops (명의변경 관리 화면 · 엑셀 정리용)
// ch: { updates: {차수ID: {필드}}, adds: [{필드}], deletes: [차수ID] }
export function tenureBatchOps(storeId, ch = {}) {
  const del = new Set(ch.deletes || []);
  const list = tenuresOf(storeId).filter(t => !del.has(t.id)).map(t => ch.updates?.[t.id] ? { ...t, ...ch.updates[t.id] } : t)
    .concat((ch.adds || []).map(a => ({ _new: true, ...a })));
  return [...[...del].map(id => ({ col: 'tenures', id, del: true })), ...relinkOps(storeId, list, origMap(storeId))];
}
export const relinkStoreOps = storeId => relinkOps(storeId, tenuresOf(storeId), origMap(storeId));

export async function changeOwner(storeId, f) {
  const prev = lastTenure(storeId);
  const seq = (prev?.seq || 0) + 1;
  const ops = [];
  if (prev) ops.push({ col: 'tenures', id: prev.id, data: { endDate: addDays(f.date, -1), endReason: '명의변경' } });
  const nid = newTenureId(storeId, seq);
  ops.push({ col: 'tenures', ...(nid ? { id: nid } : {}), data: { storeId, seq, owner: f.owner, bizName: f.bizName || '', bizNo: f.bizNo || '', startDate: f.date, endDate: '', startReason: f.reason || '명의변경', endReason: '', fee: f.fee ?? null, deposit: f.deposit ?? null, depositHandling: f.depositHandling || '', note: f.note || '' } });
  ops.push({ col: 'stores', id: storeId, data: { currentOwner: f.owner, bizName: f.bizName || '', bizNo: f.bizNo || '' } });
  ops.push(ev(storeId, f.date, '명의변경', prev?.owner || '', f.owner, f.note || '', f.fee ?? null));
  await commit(ops, '명의변경');
}

// 휴점 등록. 재개점일이 있고 '기산일 재설정'이면 영업기산일을 재개점일로 변경
export async function addSuspension(storeId, f) {
  const store = state.stores.find(s => s.id === storeId);
  const ops = [{ col: 'suspensions', data: { storeId, start: f.start, end: f.end || '', reason: f.reason || '', mode: f.mode } },
    ev(storeId, f.start, '휴점', '', '', `${f.reason || ''} / ${f.mode}`)];
  const sdata = {};
  if (f.end) {
    ops.push(ev(storeId, f.end, '재개점'));
    if (f.mode === '기산일 재설정') { sdata.baseDate = f.end; sdata.baseDateNote = `휴점 후 재개점일로 재설정 (이전: ${store.baseDate || '-'})`; }
  } else sdata.status = '휴점';
  if (store.status === '휴점' && f.end) sdata.status = '영업';
  if (Object.keys(sdata).length) ops.push({ col: 'stores', id: storeId, data: sdata });
  await commit(ops, '휴점 등록');
}

// 휴점 종료(재개점) 처리
export async function endSuspension(susp, endDate) {
  const store = state.stores.find(s => s.id === susp.storeId);
  const sdata = { status: '영업' };
  if (susp.mode === '기산일 재설정') { sdata.baseDate = endDate; sdata.baseDateNote = `휴점 후 재개점일로 재설정 (이전: ${store.baseDate || '-'})`; }
  await commit([
    { col: 'suspensions', id: susp.id, data: { end: endDate } },
    { col: 'stores', id: susp.storeId, data: sdata },
    ev(susp.storeId, endDate, '재개점')
  ], '재개점');
}

// 폐점 (예정일이 미래면 '폐점예정')
export async function closeStore(storeId, f, todayYmd) {
  const prev = lastTenure(storeId);
  const future = f.date > todayYmd;
  const closure = { lastDealDate: f.lastDealDate || '', unpaid: f.unpaid ?? null, deposit: f.deposit ?? null,
    offsetDate: f.offsetDate || '', offsetAmount: f.offsetAmount ?? null, returnAmount: f.returnAmount ?? null, returnDate: f.returnDate || '',
    unpaidRemain: f.unpaidRemain ?? null, reason: f.reason || '', note: f.note || '', endType: f.endType || '계약해지' };
  const ops = [{ col: 'stores', id: storeId, data: { closeDate: f.date, status: future ? '폐점예정' : '폐점', closure } }];
  if (prev && !prev.endDate) ops.push({ col: 'tenures', id: prev.id, data: { endDate: f.date, endReason: f.endType || '폐점' } });
  ops.push(ev(storeId, f.date, future ? '폐점예정' : '폐점', prev?.owner || '', '', f.note || ''));
  await commit(ops, '폐점');
}

// 기본정보 수정: 면적·상호·주소 변경은 변경이력 자동 생성
export async function updateStore(storeId, patch) {
  const s = state.stores.find(x => x.id === storeId);
  const ops = [{ col: 'stores', id: storeId, data: patch }];
  const d = patch._changeDate || new Date().toISOString().slice(0, 10);
  delete patch._changeDate;
  if ('area' in patch && patch.area !== s.area) ops.push(ev(storeId, d, '면적변경', s.area ?? '', patch.area ?? ''));
  if ('name' in patch && patch.name !== s.name) ops.push(ev(storeId, d, '상호변경', s.name, patch.name));
  if ('address' in patch && patch.address !== s.address) ops.push(ev(storeId, d, '주소변경', s.address, patch.address));
  // 현 점주·사업자명의 정정: 현재 운영차수에도 같이 반영 (명의변경 이력은 만들지 않음)
  if (('currentOwner' in patch && patch.currentOwner !== (s.currentOwner || '')) || ('bizName' in patch && patch.bizName !== (s.bizName || '')) || ('bizNo' in patch && patch.bizNo !== (s.bizNo || ''))) {
    const t = lastTenure(storeId);
    if (t) ops.push({ col: 'tenures', id: t.id, data: { owner: patch.currentOwner ?? t.owner, bizName: patch.bizName ?? t.bizName ?? '', bizNo: patch.bizNo ?? t.bizNo ?? '' } });
  }
  await commit(ops, '기본정보 수정');
}

// 점포ID 변경 (임시코드 → POS 코드). 관련 문서 모두 새 ID로 이전
export async function renameStoreId(oldId, newId) {
  if (!newId || state.stores.some(s => s.id === newId)) throw new Error('새 점포ID가 비었거나 이미 있습니다');
  const s = state.stores.find(x => x.id === oldId);
  const ops = [{ col: 'stores', id: newId, data: { ...s, id: undefined } }, { col: 'stores', id: oldId, del: true }];
  for (const t of tenuresOf(oldId)) {
    ops.push({ col: 'tenures', id: seqId(newId, t.seq), data: { ...t, id: undefined, storeId: newId } }, { col: 'tenures', id: t.id, del: true });
  }
  for (const e of state.events.filter(x => x.storeId === oldId)) ops.push({ col: 'events', id: e.id, data: { storeId: newId } });
  for (const x of state.suspensions.filter(x => x.storeId === oldId)) ops.push({ col: 'suspensions', id: x.id, data: { storeId: newId } });
  ops.push(ev(newId, new Date().toISOString().slice(0, 10), '코드변경', oldId, newId));
  await commit(ops, '점포ID 변경');
  // 매출시재 매장 코드도 변경. 이미 같은 코드로 직접 등록한 매장이 있으면 그 매장과 연결하고 임시 매장은 삭제 표시
  try {
    const exist = await findStoreByCode(newId);
    if (exist) {
      if (s.sijaeStoreId && Number(s.sijaeStoreId) !== Number(exist.id)) await markStoreDeleted(s.sijaeStoreId);
      await commit([{ col: 'stores', id: newId, data: { sijaeStoreId: exist.id, sijaeSync: '기존 매장과 연결' } }], '매출시재 매장 연결');
    } else if (s.sijaeStoreId) {
      await updateStoreCode(s.sijaeStoreId, newId, '');
      await commit([{ col: 'stores', id: newId, data: { sijaeSync: '코드 변경 반영' } }], '매출시재 매장 코드 변경');
    } else await syncToSijae(newId);
    return { sijae: true };
  } catch (e) { console.error(e); return { sijae: false, error: e }; }
}

// 점포 삭제 (잘못 등록·테스트용). 매출 자료가 있으면 삭제 불가 → 폐점 처리
const SALES_COLS = ['posMonthly', 'supplyMonthly', 'annualSales', 'productMonthly'];
const ofStore = (col, id) => (state[col] || []).filter(x => x.storeId === id || x.id.startsWith(id + '_') || (col === 'tenures' && x.id.startsWith(id + '-')));
export function storeHasSales(id) { return SALES_COLS.some(c => ofStore(c, id).length > 0); }
export async function deleteStore(id) {
  if (storeHasSales(id)) throw new Error('매출 자료가 있는 점포는 삭제할 수 없습니다. 폐점 처리를 해주세요');
  const s = state.stores.find(x => x.id === id);
  const ops = [{ col: 'stores', id, del: true }];
  for (const c of COLS) if (c !== 'stores') for (const x of ofStore(c, id)) ops.push({ col: c, id: x.id, del: true });
  await commit(ops, '점포 삭제');
  if (s?.sijaeStoreId) { try { return { sijae: await removeAutoStore(s.sijaeStoreId, id) }; } catch (e) { console.error(e); return { sijae: '확인 실패' }; } }
  return { sijae: '연결 없음' };
}

export async function deleteRecord(col, id) { await commit([{ col, id, del: true }], '기록 삭제'); }
export async function updateRecord(col, id, data) { await commit([{ col, id, data }], '기록 수정'); }
