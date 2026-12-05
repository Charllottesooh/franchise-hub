// 명의변경 관리: 전 점포 명의변경 목록 · 운영차수 점검 · 엑셀 일괄 정리
import { state, commit } from './db.js';
import { esc, fmt, toYMD, toNum, today } from './util.js';
import { ownerChangesFromTenures, OWNER_CHANGE_REASONS } from './stats.js';
import * as A from './actions.js';

const OV = { y: '', all: true };
const isFr = s => (s.storeType || '가맹점') === '가맹점';
const T_COLS = [['owner', '계약점주'], ['bizName', '사업자명의'], ['bizNo', '사업자번호'], ['startDate', '시작일'], ['startReason', '시작사유'],
  ['fee', '가맹비'], ['deposit', '보증금'], ['depositHandling', '보증금처리'], ['note', '비고']];

// 점포별 점검
function checkAll() {
  const out = [];
  const byStore = {};
  for (const t of state.tenures) (byStore[t.storeId] ||= []).push(t);
  for (const s of state.stores) {
    const list = (byStore[s.id] || []).slice().sort((a, b) => (a.startDate || '9999').localeCompare(b.startDate || '9999'));
    const add = (kind, msg, fix = false) => out.push({ s, kind, msg, fix });
    if (!list.length) { add('운영차수 없음', '차수 기록이 하나도 없습니다'); continue; }
    if (list.some(t => !t.startDate)) add('시작일 누락', list.filter(t => !t.startDate).map(t => `${t.seq}차 ${t.owner || ''}`).join(', '));
    const ops = A.relinkStoreOps(s.id);
    const tOps = ops.filter(o => o.col === 'tenures'), sOp = ops.find(o => o.col === 'stores');
    if (tOps.length) add('날짜·차수 연결', tOps.map(o => { const t = list.find(x => x.id === o.id); return `${t?.seq}차 ${t?.owner || ''}: ` + Object.entries(o.data).map(([k, v]) => `${({ seq: '차수', endDate: '종료일', endReason: '종료사유' })[k] || k} ${esc(t?.[k] ?? '') || '(빈칸)'}→${esc(v) || '(빈칸)'}`).join(', '); }).join(' / '), true);
    if (sOp) add('현 점주 불일치', `점포 현 점주 ${esc(s.currentOwner) || '(빈칸)'} ↔ 마지막 차수 ${esc(sOp.data.currentOwner)}`, true);
    const f = list[0];
    if (f.startReason && f.startReason !== '신규') add('1차 시작사유', `1차 시작사유가 "${esc(f.startReason)}"입니다 (보통 신규)`);
    if (s.firstContractDate && f.startDate && f.startDate !== s.firstContractDate) add('1차 시작일', `1차 시작일 ${esc(f.startDate)} ≠ 최초계약일 ${esc(s.firstContractDate)}`);
    const tDates = new Set(list.filter(t => OWNER_CHANGE_REASONS.includes(t.startReason)).map(t => t.startDate));
    const eDates = new Set(state.events.filter(e => e.storeId === s.id && OWNER_CHANGE_REASONS.includes(e.type)).map(e => e.date));
    const onlyEv = [...eDates].filter(d => !tDates.has(d)), onlyT = [...tDates].filter(d => !eDates.has(d));
    if (onlyEv.length) add('변경이력에만 있음', `명의변경 ${onlyEv.join(', ')} — 운영차수에 없음 (차수 추가 필요할 수 있음)`);
    if (onlyT.length) add('운영차수에만 있음', `명의변경 ${onlyT.join(', ')} — 변경이력에 없음 (참고용, 집계는 운영차수 기준)`);
  }
  return out;
}

export function renderOwners(view, toast) {
  const byId = Object.fromEntries(state.stores.map(s => [s.id, s]));
  const scope = Object.fromEntries(state.stores.filter(s => isFr(s) && (OV.all || s.disclosure === '공개')).map(s => [s.id, s]));
  const changes = ownerChangesFromTenures(state.tenures, scope, OV.y ? `${OV.y}-01-01` : '0000-01-01', OV.y ? `${OV.y}-12-31` : '9999-12-31')
    .sort((a, b) => b.date.localeCompare(a.date));
  const years = []; for (let y = new Date().getFullYear() + 1; y >= 2005; y--) years.push(y);
  const issues = checkAll();
  const fixable = [...new Set(issues.filter(i => i.fix).map(i => i.s.id))];
  const kinds = {}; issues.forEach(i => kinds[i.kind] = (kinds[i.kind] || 0) + 1);

  view.innerHTML = `
  <div class="page-head"><div><h1>명의변경 관리</h1><div class="sub">명의변경 집계 기준: 운영차수 (시작사유 명의변경 · 양도양수 · 상속)</div></div>
    <div class="acts no-print"><button id="oX" class="btn">운영차수 엑셀 다운로드</button><label class="btn" style="margin:0">엑셀로 일괄 정리<input id="oF" type="file" accept=".xlsx,.xls" hidden></label></div></div>
  <div id="oPrev"></div>
  <div class="card"><h2>명의변경 목록 <span class="cnt">${changes.length}건</span>
    <select id="oY" style="width:auto;margin-left:auto"><option value="">전체 기간</option>${years.map(y => `<option ${String(y) === OV.y ? 'selected' : ''}>${y}</option>`).join('')}</select>
    <select id="oA" style="width:auto"><option value="1" ${OV.all ? 'selected' : ''}>전체 가맹점</option><option value="0" ${OV.all ? '' : 'selected'}>정보공개서 공개 대상만</option></select></h2>
    <div class="tbl-wrap" style="max-height:420px;overflow:auto"><table><thead><tr><th>일자</th><th>점포ID</th><th>점포명</th><th>구분</th><th>차수</th><th>변경 전</th><th>변경 후</th><th>공개구분</th><th>비고</th></tr></thead><tbody>
    ${changes.map(c => `<tr class="click" data-id="${esc(c.storeId)}"><td>${esc(c.date)}</td><td class="id">${esc(c.storeId)}</td><td><b>${esc(byId[c.storeId]?.name)}</b></td><td>${esc(c.type)}</td><td>${c.seq}차</td><td>${esc(c.before)}</td><td><b>${esc(c.after)}</b></td><td>${byId[c.storeId]?.disclosure === '공개' ? '<span class="muted">공개</span>' : '<span class="badge b-제외">제외</span>'}</td><td style="white-space:normal;min-width:160px">${esc(c.note)}</td></tr>`).join('') || '<tr><td colspan="9" class="empty">명의변경이 없습니다</td></tr>'}
    </tbody></table></div></div>
  <div class="card"><h2>운영차수 점검 <span class="cnt">${issues.length}건 · ${new Set(issues.map(i => i.s.id)).size}개 점포</span>
    ${fixable.length ? `<button id="oFix" class="btn small primary no-print" style="margin-left:auto">자동 연결 일괄 적용 (${fixable.length}개 점포)</button>` : ''}</h2>
    <div class="chips" style="margin-bottom:10px">${Object.entries(kinds).map(([k, n]) => `<span class="chip">${esc(k)} <small>${n}</small></span>`).join('') || '<span class="ok-t">문제 없음</span>'}</div>
    <p class="hint">"자동 연결"은 차수 번호·앞 차수 종료일·종료사유·현 점주만 맞춥니다. 나머지 항목은 점포 상세의 운영차수 탭에서 직접 확인해 주세요.</p>
    ${issues.length ? `<div class="tbl-wrap" style="max-height:480px;overflow:auto"><table><thead><tr><th>점포ID</th><th>점포명</th><th>상태</th><th>점검 항목</th><th>내용</th><th class="no-print"></th></tr></thead><tbody>
    ${issues.map(i => `<tr><td class="id">${esc(i.s.id)}</td><td><a href="#/store/${encodeURIComponent(i.s.id)}"><b>${esc(i.s.name)}</b></a></td><td><span class="badge b-${esc(i.s.status)}">${esc(i.s.status)}</span></td><td><b>${esc(i.kind)}</b></td><td style="white-space:normal;min-width:280px">${i.msg}</td>
      <td class="no-print">${i.fix ? `<button class="btn small" data-fix="${esc(i.s.id)}">자동 연결</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>`;

  $q('#oY').onchange = e => { OV.y = e.target.value; renderOwners(view, toast); };
  $q('#oA').onchange = e => { OV.all = e.target.value === '1'; renderOwners(view, toast); };
  view.querySelectorAll('tr[data-id]').forEach(tr => tr.onclick = () => { location.hash = '#/store/' + encodeURIComponent(tr.dataset.id); });
  view.querySelectorAll('[data-fix]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try { await commit(A.relinkStoreOps(b.dataset.fix), '운영차수 자동 연결'); toast('자동 연결했습니다'); } catch (e) { alert('실패: ' + (e.code || e.message)); b.disabled = false; }
  });
  if ($q('#oFix')) $q('#oFix').onclick = async () => {
    if (!confirm(`${fixable.length}개 점포의 차수 번호·종료일·종료사유·현 점주를 자동으로 맞춥니다. 진행할까요?`)) return;
    const ops = fixable.flatMap(id => A.relinkStoreOps(id));
    try { for (let i = 0; i < ops.length; i += 200) await commit(ops.slice(i, i + 200), '운영차수 자동 연결(일괄)'); toast(`${fixable.length}개 점포 정리 완료`); } catch (e) { alert('실패: ' + (e.code || e.message)); }
  };
  $q('#oX').onclick = exportTenures;
  $q('#oF').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) previewUpload(f, view, toast); };
}
const $q = sel => document.querySelector(sel);

function exportTenures() {
  const byId = Object.fromEntries(state.stores.map(s => [s.id, s]));
  const rows = state.tenures.slice().sort((a, b) => a.storeId.localeCompare(b.storeId) || (a.seq || 0) - (b.seq || 0)).map(t => ({
    차수ID: t.id, 점포ID: t.storeId, 점포명: byId[t.storeId]?.name || '', 차수: t.seq, 계약점주: t.owner || '', 사업자명의: t.bizName || '', 사업자번호: t.bizNo || '',
    시작일: t.startDate || '', 시작사유: t.startReason || '', '종료일(자동)': t.endDate || '', '종료사유(자동)': t.endReason || '',
    가맹비: t.fee ?? '', 보증금: t.deposit ?? '', 보증금처리: t.depositHandling || '', 비고: t.note || '', 삭제: '' }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), '운영차수');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['사용법'], ['· 기존 줄을 고치면 그 차수가 수정됩니다 (차수ID는 바꾸지 마세요)'], ['· 새 차수는 차수ID를 비우고 점포ID와 함께 줄을 추가하세요'], ['· 삭제할 차수는 "삭제" 칸에 Y'], ['· 차수·종료일·종료사유·현 점주는 시작일 순서로 자동 계산됩니다 (종료일 칸은 수정해도 반영 안 됨)'], ['· 시작사유: 신규 / 명의변경 / 양도양수 / 상속']]), '사용법');
  XLSX.writeFile(wb, `운영차수_${today()}.xlsx`);
}

async function previewUpload(file, view, toast) {
  const wb = XLSX.read(await file.arrayBuffer());
  const ws = wb.Sheets['운영차수'] || wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
  const tById = Object.fromEntries(state.tenures.map(t => [t.id, t]));
  const sIds = new Set(state.stores.map(s => s.id));
  const per = {}, errs = [];
  const val = (k, v) => k === 'fee' || k === 'deposit' ? toNum(v) : k === 'startDate' ? (toYMD(v) || '') : String(v ?? '').trim();
  rows.forEach((r, i) => {
    const line = i + 2, tid = String(r['차수ID'] || '').trim(), sid = String(r['점포ID'] || '').trim();
    const fields = Object.fromEntries(T_COLS.map(([k, l]) => [k, val(k, r[l])]));
    const isDel = /^y/i.test(String(r['삭제'] || '').trim());
    if (tid) {
      const t = tById[tid]; if (!t) { errs.push(`${line}행: 차수ID ${tid} 없음`); return; }
      const c = (per[t.storeId] ||= { updates: {}, adds: [], deletes: [] });
      if (isDel) { c.deletes.push(tid); return; }
      const diff = {}; for (const [k] of T_COLS) if ((t[k] ?? (k === 'fee' || k === 'deposit' ? null : '')) !== fields[k]) diff[k] = fields[k];
      if (Object.keys(diff).length) c.updates[tid] = diff;
    } else if (!isDel && (sid || fields.owner)) {
      if (!sIds.has(sid)) { errs.push(`${line}행: 점포ID ${sid || '(빈칸)'} 없음`); return; }
      if (!fields.startDate || !fields.owner) { errs.push(`${line}행: 새 차수는 시작일·계약점주 필수`); return; }
      (per[sid] ||= { updates: {}, adds: [], deletes: [] }).adds.push(fields);
    }
  });
  for (const [sid, c] of Object.entries(per)) if (!c.adds.length && !c.deletes.length && !Object.keys(c.updates).length) delete per[sid];
  const n = k => Object.values(per).reduce((a, c) => a + (k === 'updates' ? Object.keys(c.updates).length : c[k].length), 0);
  const el = document.querySelector('#oPrev');
  el.innerHTML = `<div class="card" style="border-color:var(--info)"><h2>엑셀 정리 미리보기 <span class="cnt">${esc(file.name)}</span></h2>
    <p>점포 <b>${Object.keys(per).length}</b>곳 · 수정 <b>${n('updates')}</b> · 추가 <b>${n('adds')}</b> · 삭제 <b>${n('deletes')}</b>${errs.length ? ` · <span class="bad-t">오류 ${errs.length}행 (건너뜀)</span>` : ''}</p>
    ${errs.length ? `<div class="hint" style="line-height:1.7;max-height:140px;overflow:auto">${errs.map(esc).join('<br>')}</div>` : ''}
    <p class="hint">적용하면 차수 번호·종료일·현 점주도 시작일 순서로 자동으로 맞춰집니다. 변경이력은 바뀌지 않습니다.</p>
    <div style="display:flex;gap:8px"><button class="btn" id="oCancel">취소</button><button class="btn primary" id="oApply" ${Object.keys(per).length ? '' : 'disabled'}>적용</button></div></div>`;
  $q('#oCancel').onclick = () => { el.innerHTML = ''; };
  $q('#oApply').onclick = async () => {
    if (!confirm(`${Object.keys(per).length}개 점포의 운영차수를 변경합니다. 진행할까요?`)) return;
    $q('#oApply').disabled = true;
    const ops = Object.entries(per).flatMap(([sid, c]) => A.tenureBatchOps(sid, c));
    try { for (let i = 0; i < ops.length; i += 200) await commit(ops.slice(i, i + 200), '운영차수 엑셀 정리'); el.innerHTML = ''; toast('적용했습니다'); }
    catch (e) { alert('실패: ' + (e.code || e.message)); $q('#oApply').disabled = false; }
  };
}
