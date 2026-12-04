// 5단계 운영: 계약·갱신 알림, 분기 점검, 교육 이수
import { state, commit } from './db.js';
import { REGIONS, esc, fmt, today, daysBetween, addDays, toNum } from './util.js';

const $ = s => document.querySelector(s);
let toastFn = () => {};
const addYears = (ymd, n) => { const [y, m, d] = ymd.split('-').map(Number); const t = new Date(Date.UTC(y + n, m - 1, d)); if (t.getUTCMonth() !== m - 1) t.setUTCDate(0); return t.toISOString().slice(0, 10); };
const operating = (s, d) => (!s.firstContractDate || s.firstContractDate <= d) && !(s.closeDate && s.closeDate <= d) && s.status !== '오픈예정';
const curTenure = id => state.tenures.filter(t => t.storeId === id).sort((a, b) => a.seq - b.seq).pop() || null;

function modal(html) { $('#modalBody').innerHTML = html; $('#modal').classList.remove('hidden'); }
function close() { $('#modal').classList.add('hidden'); }
const sel = (name, items, cur, blank) => `<select name="${name}">${blank ? '<option value=""></option>' : ''}${items.map(i => `<option ${String(i) === String(cur ?? '') ? 'selected' : ''}>${esc(i)}</option>`).join('')}</select>`;
const opt = (items, v) => `<option value="">전체</option>` + items.map(i => `<option ${i === v ? 'selected' : ''}>${i}</option>`).join('');

/* =====================================================================
   5-1 계약 · 갱신
   ===================================================================== */
const C = { ref: today(), win: '180', q: '', region: '' };

// 계약 정보: 운영차수의 contractStart(기본=차수 시작일), contractEnd(확정값이 있으면 사용, 없으면 3년 주기 자동 계산)
export function contractInfo(s, ref) {
  const t = curTenure(s.id);
  const start = t?.contractStart || t?.startDate || s.firstContractDate;
  if (!start) return null;
  let end = t?.contractEnd || '', auto = false, cycle = t?.renewalCount ?? null;
  if (!end) {
    auto = true; let k = 1; end = addDays(addYears(start, 3), -1);
    while (end < ref) { k++; end = addDays(addYears(start, 3 * k), -1); }
    cycle = k - 1;
  }
  const rightEnd = addDays(addYears(start, 10), -1);       // 갱신요구권: 최초 계약일부터 10년
  const dday = daysBetween(ref, end);
  let stage = '정상';
  if (dday < 0) stage = '만료(갱신 미처리)';
  else if (dday <= 90) stage = '만료 임박 (D-90 이내)';
  else if (dday <= 180) stage = '갱신요구 기간 (D-180~D-90)';
  return { t, start, end, auto, cycle, rightEnd, rightOver: rightEnd < end, dday, stage };
}

export function renderContracts(view, toast) {
  toastFn = toast || toastFn;
  const q = C.q.toLowerCase();
  const rows = state.stores.filter(s => operating(s, C.ref))
    .filter(s => !q || `${s.id} ${s.name} ${s.currentOwner}`.toLowerCase().includes(q))
    .filter(s => !C.region || s.region === C.region)
    .map(s => ({ s, c: contractInfo(s, C.ref) })).filter(x => x.c)
    .filter(x => C.win === 'all' || x.c.dday <= Number(C.win))
    .sort((a, b) => a.c.dday - b.c.dday);
  const all = state.stores.filter(s => operating(s, C.ref)).map(s => contractInfo(s, C.ref)).filter(Boolean);
  view.innerHTML = `
  <div class="page-head"><div><h1>계약 · 갱신</h1><div class="sub">계약기간 3년, 갱신 시 3년 · 갱신요구권은 최초 계약일부터 10년 · 갱신요구 기간 D-180 ~ D-90</div></div>
    <div class="acts no-print"><button id="c_xls" class="btn">엑셀 다운로드</button><button class="btn" onclick="window.print()">인쇄</button></div></div>
  <div class="kpis" style="grid-template-columns:repeat(4,minmax(0,1fr))">
    <div class="kpi accent"><span>갱신요구 기간 (D-180~D-90)</span><b>${all.filter(c => c.dday > 90 && c.dday <= 180).length}</b><small>갱신 여부 확인·통지 필요</small></div>
    <div class="kpi"><span>만료 임박 (D-90 이내)</span><b>${all.filter(c => c.dday >= 0 && c.dday <= 90).length}</b></div>
    <div class="kpi"><span>갱신요구권 10년 경과</span><b>${all.filter(c => c.rightOver).length}</b><small>현 계약 만료 시점 기준</small></div>
    <div class="kpi"><span>계약일 자동 계산</span><b>${all.filter(c => c.auto).length}</b><small>만료일 확정 입력 권장</small></div>
  </div>
  <div class="ctrl no-print">
    <div><label>기준일</label><input id="c_ref" type="date" value="${C.ref}"></div>
    <div><label>만료까지</label><select id="c_win">${[['90', '90일 이내'], ['180', '180일 이내'], ['365', '1년 이내'], ['all', '전체']].map(([k, l]) => `<option value="${k}" ${C.win === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div><label>지역</label><select id="c_region">${opt(REGIONS, C.region)}</select></div>
    <div style="flex:1"><label>검색</label><input id="c_q" value="${esc(C.q)}" placeholder="점포명 · ID · 점주"></div>
  </div>
  <div class="tbl-wrap"><table><thead><tr><th>점포</th><th>현 점주</th><th>계약 기준일</th><th class="num">갱신</th><th>현 계약 만료일</th><th class="num">D-day</th><th>상태</th><th>갱신요구권 만료</th><th class="no-print"></th></tr></thead><tbody>
  ${rows.map(({ s, c }) => `<tr><td><a href="#/store/${encodeURIComponent(s.id)}"><b>${esc(s.name)}</b></a> <span class="muted">${esc(s.id)}</span></td><td>${esc(c.t?.owner || s.currentOwner)}</td>
    <td>${esc(c.start)}</td><td class="num">${c.cycle ?? '-'}회</td><td>${esc(c.end)} ${c.auto ? '<span class="badge">자동</span>' : '<span class="badge b-영업">확정</span>'}</td>
    <td class="num"><b>${c.dday < 0 ? 'D+' + (-c.dday) : 'D-' + c.dday}</b></td>
    <td>${c.stage.startsWith('갱신요구') ? `<span class="badge b-휴점">${c.stage}</span>` : c.stage.startsWith('만료') ? `<span class="badge b-폐점예정">${c.stage}</span>` : '<span class="muted">정상</span>'}</td>
    <td>${esc(c.rightEnd)} ${c.rightOver ? '<span class="badge b-제외">10년 경과</span>' : ''}</td>
    <td class="no-print"><button class="btn small" data-renew="${esc(s.id)}">갱신 처리</button> <button class="btn small ghost" data-cedit="${esc(s.id)}">계약 수정</button></td></tr>`).join('') || `<tr><td colspan="9" class="empty">조건에 맞는 점포가 없습니다</td></tr>`}
  </tbody></table></div>
  <p class="note" style="margin-top:10px">"자동"은 계약 기준일부터 3년 주기로 갱신됐다고 보고 계산한 만료일입니다. 실제 계약서와 다르면 "계약 수정"에서 확정값을 넣으세요. 명의변경 점포는 새 점주의 계약일(운영차수 시작일)을 기준으로 계산합니다.</p>`;
  $('#c_ref').onchange = e => { C.ref = e.target.value || today(); renderContracts(view); };
  $('#c_win').onchange = e => { C.win = e.target.value; renderContracts(view); };
  $('#c_region').onchange = e => { C.region = e.target.value; renderContracts(view); };
  $('#c_q').oninput = e => { C.q = e.target.value; const p = e.target.selectionStart; renderContracts(view); const n = $('#c_q'); n.focus(); n.setSelectionRange(p, p); };
  $('#c_xls').onclick = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map(({ s, c }) => ({ 점포ID: s.id, 점포명: s.name, 지역: s.region, 현점주: c.t?.owner || s.currentOwner, 계약기준일: c.start, 갱신횟수: c.cycle, 현계약만료일: c.end, 만료일구분: c.auto ? '자동' : '확정', 'D-day': c.dday, 상태: c.stage, 갱신요구권만료: c.rightEnd, 갱신요구권10년경과: c.rightOver ? 'Y' : '' }))), '계약갱신');
    XLSX.writeFile(wb, `계약갱신_${C.ref}.xlsx`);
  };
  view.querySelectorAll('[data-renew]').forEach(b => b.onclick = () => {
    const s = state.stores.find(x => x.id === b.dataset.renew), c = contractInfo(s, C.ref);
    if (!c.t) { alert('운영차수 정보가 없습니다. 점포 상세에서 확인하세요'); return; }
    const newStart = addDays(c.end, 1), newEnd = addDays(addYears(newStart, 3), -1);
    modal(`<h3>계약 갱신 — ${esc(s.name)}</h3><form id="cf"><div class="grid">
      <div><label>갱신일 (새 계약 시작)</label><input name="date" type="date" value="${newStart}" required></div>
      <div><label>새 계약 만료일</label><input name="end" type="date" value="${newEnd}" required></div>
      <div class="full"><label>비고</label><input name="note" placeholder="예: 갱신 계약서 체결, 조건 변경 없음"></div></div>
      ${c.rightOver ? '<p class="hint bad-t">이 점포는 갱신요구권(최초 계약일부터 10년) 기간이 지났습니다. 갱신 여부는 본부 판단입니다.</p>' : ''}
      <div class="actions"><button type="button" class="btn" onclick="closeModal()">취소</button><button class="btn primary">갱신 저장</button></div></form>`);
    $('#cf').onsubmit = async e => {
      e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
      try {
        await commit([{ col: 'tenures', id: c.t.id, data: { contractStart: c.start, contractEnd: f.end, renewalCount: (c.cycle || 0) + 1, lastRenewal: f.date } },
          { col: 'events', data: { storeId: s.id, date: f.date, type: '계약갱신', before: c.end, after: f.end, note: f.note, source: '통합관리' } }], '계약 갱신');
        close(); toastFn('갱신이 저장되었습니다');
      } catch (err) { alert('저장 실패: ' + err.message); }
    };
  });
  view.querySelectorAll('[data-cedit]').forEach(b => b.onclick = () => {
    const s = state.stores.find(x => x.id === b.dataset.cedit), c = contractInfo(s, C.ref);
    if (!c.t) { alert('운영차수 정보가 없습니다'); return; }
    modal(`<h3>계약 정보 수정 — ${esc(s.name)}</h3><form id="cf"><div class="grid">
      <div><label>계약 기준일 (갱신요구권 10년 기산)</label><input name="start" type="date" value="${c.start}" required></div>
      <div><label>현 계약 만료일 (확정)</label><input name="end" type="date" value="${c.auto ? '' : c.end}"><div class="hint">비우면 3년 주기 자동 계산</div></div>
      <div><label>갱신 횟수</label><input name="cnt" type="number" value="${c.cycle ?? 0}"></div></div>
      <div class="actions"><button type="button" class="btn" onclick="closeModal()">취소</button><button class="btn primary">저장</button></div></form>`);
    $('#cf').onsubmit = async e => {
      e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
      try { await commit([{ col: 'tenures', id: c.t.id, data: { contractStart: f.start, contractEnd: f.end || '', renewalCount: toNum(f.cnt) ?? 0 } }], '계약 정보 수정'); close(); toastFn('저장되었습니다'); }
      catch (err) { alert('저장 실패: ' + err.message); }
    };
  });
}

/* =====================================================================
   5-2 분기 점검 (청결 · 친절 · 품질 · 시설)
   ===================================================================== */
const ITEMS = [['clean', '매장 청결'], ['kind', '친절도'], ['quality', '품질 관리'], ['facility', '시설(튀김기)']];
const GRADES = ['양호', '보통', '미흡'];
const now = new Date();
const I = { y: now.getFullYear(), q: Math.floor(now.getMonth() / 3) + 1, f: '', region: '', qs: '' };
const qEnd = (y, q) => { const m = q * 3; return `${y}-${String(m).padStart(2, '0')}-${new Date(Date.UTC(y, m, 0)).getUTCDate()}`; };
const gBadge = g => g ? `<span class="badge ${g === '양호' ? 'b-영업' : g === '보통' ? 'b-휴점' : 'b-폐점예정'}">${g}</span>` : '<span class="muted">-</span>';

export function renderInspections(view, toast) {
  toastFn = toast || toastFn;
  const key = `${I.y}Q${I.q}`, end = qEnd(I.y, I.q);
  const map = new Map(state.inspections.filter(x => x.quarter === key).map(x => [x.storeId, x]));
  const qs = I.qs.toLowerCase();
  const stores = state.stores.filter(s => operating(s, end) && s.firstContractDate <= end)
    .filter(s => !I.region || s.region === I.region)
    .filter(s => !qs || `${s.id} ${s.name}`.toLowerCase().includes(qs))
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const list = stores.filter(s => I.f === 'done' ? map.has(s.id) : I.f === 'todo' ? !map.has(s.id) : I.f === 'bad' ? ITEMS.some(([k]) => map.get(s.id)?.[k] === '미흡') : true);
  const done = stores.filter(s => map.has(s.id)).length;
  const years = []; for (let y = now.getFullYear(); y >= 2026; y--) years.push(y);
  view.innerHTML = `
  <div class="page-head"><div><h1>분기 점검</h1><div class="sub">매장 청결 · 친절도 · 품질 관리 · 시설(튀김기) — 분기 1회, 가맹관리팀</div></div>
    <div class="acts no-print"><button id="i_xls" class="btn">엑셀 다운로드</button><button class="btn" onclick="window.print()">인쇄</button></div></div>
  <div class="kpis" style="grid-template-columns:repeat(4,minmax(0,1fr))">
    <div class="kpi accent"><span>${I.y}년 ${I.q}분기 점검률</span><b>${stores.length ? Math.round(done / stores.length * 100) : 0}%</b><small>${done} / ${stores.length}곳</small></div>
    <div class="kpi"><span>미점검</span><b>${stores.length - done}</b></div>
    <div class="kpi"><span>미흡 항목 있는 점포</span><b>${stores.filter(s => ITEMS.some(([k]) => map.get(s.id)?.[k] === '미흡')).length}</b></div>
    <div class="kpi"><span>점주 확인(서명) 완료</span><b>${[...map.values()].filter(x => x.signed).length}</b></div>
  </div>
  <div class="ctrl no-print">
    <div><label>연도</label><select id="i_y">${years.map(y => `<option ${y === I.y ? 'selected' : ''}>${y}</option>`).join('')}</select></div>
    <div><label>분기</label><select id="i_q">${[1, 2, 3, 4].map(q => `<option value="${q}" ${q === I.q ? 'selected' : ''}>${q}분기</option>`).join('')}</select></div>
    <div><label>보기</label><select id="i_f">${[['', '전체'], ['todo', '미점검'], ['done', '점검 완료'], ['bad', '미흡 있음']].map(([k, l]) => `<option value="${k}" ${I.f === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div><label>지역</label><select id="i_region">${opt(REGIONS, I.region)}</select></div>
    <div style="flex:1"><label>검색</label><input id="i_qs" value="${esc(I.qs)}" placeholder="점포명 · ID"></div>
  </div>
  <div class="tbl-wrap"><table><thead><tr><th>점포</th><th>지역</th><th>점검일</th><th>담당</th>${ITEMS.map(([, l]) => `<th>${l}</th>`).join('')}<th>점주 확인</th><th>비고</th><th class="no-print"></th></tr></thead><tbody>
  ${list.map(s => { const x = map.get(s.id); return `<tr><td><a href="#/store/${encodeURIComponent(s.id)}"><b>${esc(s.name)}</b></a></td><td>${esc(s.region)}</td><td>${esc(x?.date || '')}</td><td>${esc(x?.inspector || '')}</td>
    ${ITEMS.map(([k]) => `<td>${gBadge(x?.[k])}</td>`).join('')}<td>${x ? (x.signed ? '✔' : '<span class="bad-t">미서명</span>') : ''}</td><td style="white-space:normal;min-width:160px" class="hint">${esc(x?.note || '')}</td>
    <td class="no-print"><button class="btn small" data-insp="${esc(s.id)}">${x ? '수정' : '점검 입력'}</button></td></tr>`; }).join('') || '<tr><td colspan="11" class="empty">해당 점포가 없습니다</td></tr>'}
  </tbody></table></div>`;
  $('#i_y').onchange = e => { I.y = Number(e.target.value); renderInspections(view); };
  $('#i_q').onchange = e => { I.q = Number(e.target.value); renderInspections(view); };
  $('#i_f').onchange = e => { I.f = e.target.value; renderInspections(view); };
  $('#i_region').onchange = e => { I.region = e.target.value; renderInspections(view); };
  $('#i_qs').oninput = e => { I.qs = e.target.value; const p = e.target.selectionStart; renderInspections(view); const n = $('#i_qs'); n.focus(); n.setSelectionRange(p, p); };
  $('#i_xls').onclick = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(stores.map(s => { const x = map.get(s.id) || {}; return { 점포ID: s.id, 점포명: s.name, 지역: s.region, 점검일: x.date || '', 담당: x.inspector || '', ...Object.fromEntries(ITEMS.map(([k, l]) => [l, x[k] || ''])), 점주확인: x.signed ? 'Y' : '', 비고: x.note || '' }; })), `${I.y}년${I.q}분기`);
    XLSX.writeFile(wb, `분기점검_${I.y}Q${I.q}.xlsx`);
  };
  view.querySelectorAll('[data-insp]').forEach(b => b.onclick = () => {
    const s = state.stores.find(x => x.id === b.dataset.insp), x = map.get(s.id) || {};
    modal(`<h3>${I.y}년 ${I.q}분기 점검 — ${esc(s.name)}</h3><form id="if"><div class="grid">
      <div><label>점검일 *</label><input name="date" type="date" value="${esc(x.date || today())}" required></div>
      <div><label>담당자</label><input name="inspector" value="${esc(x.inspector || '')}"></div>
      ${ITEMS.map(([k, l]) => `<div><label>${l}</label>${sel(k, GRADES, x[k] || '양호')}</div><div><label>${l} 메모</label><input name="${k}Note" value="${esc(x[k + 'Note'] || '')}"></div>`).join('')}
      <div class="full"><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="signed" style="width:16px;height:16px" ${x.signed ? 'checked' : ''}>점주 확인 및 서명 완료 (관리표)</label></div>
      <div class="full"><label>비고 · 개선 요청</label><textarea name="note">${esc(x.note || '')}</textarea></div></div>
      <div class="actions"><button type="button" class="btn" onclick="closeModal()">취소</button><button class="btn primary">저장</button></div></form>`);
    $('#if').onsubmit = async e => {
      e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); f.signed = !!f.signed;
      try { await commit([{ col: 'inspections', id: `${s.id}_${key}`, data: { ...f, storeId: s.id, quarter: key } }], '분기 점검 입력'); close(); toastFn('저장되었습니다'); }
      catch (err) { alert('저장 실패: ' + err.message); }
    };
  });
}

/* =====================================================================
   5-3 교육 이수
   ===================================================================== */
const T = { f: '', qs: '' };
const TYPES = ['신규 교육', '양수인 교육', '추가 교육', '보수 교육'];

export function trainingStatus(s) {
  const t = curTenure(s.id); if (!t) return { ok: false, t: null };
  const recs = state.trainings.filter(x => x.storeId === s.id && x.date && x.date >= addDays(t.startDate || '1900-01-01', -120) && (x.type === '신규 교육' || x.type === '양수인 교육'));
  return { ok: recs.length > 0, t, last: recs.sort((a, b) => b.date.localeCompare(a.date))[0] };
}

export function renderTrainings(view, toast) {
  toastFn = toast || toastFn;
  const ref = today();
  const stores = state.stores.filter(s => operating(s, ref) || (s.status === '오픈예정'));
  const st = stores.map(s => ({ s, ...trainingStatus(s) }));
  const qs = T.qs.toLowerCase();
  const recs = [...state.trainings].sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    .filter(r => !qs || `${r.storeId} ${state.stores.find(s => s.id === r.storeId)?.name || ''} ${r.person}`.toLowerCase().includes(qs));
  const missing = st.filter(x => !x.ok && x.t && x.t.startDate >= '2024-01-01');
  view.innerHTML = `
  <div class="page-head"><div><h1>교육 이수</h1><div class="sub">신규 교육(교육비 2,200천원) · 양수인 교육 · 추가 교육(1,000천원, 점주 요청 시)</div></div>
    <div class="acts no-print"><button id="t_xls" class="btn">엑셀 다운로드</button><button id="t_new" class="btn primary">+ 교육 이수 등록</button></div></div>
  <div class="kpis" style="grid-template-columns:repeat(3,minmax(0,1fr))">
    <div class="kpi"><span>교육 기록</span><b>${state.trainings.length}</b></div>
    <div class="kpi accent"><span>교육 기록 없는 최근 점주</span><b>${missing.length}</b><small>2024년 이후 개점·명의변경 점포</small></div>
    <div class="kpi"><span>올해 교육</span><b>${state.trainings.filter(x => (x.date || '').startsWith(ref.slice(0, 4))).length}</b></div>
  </div>
  ${missing.length ? `<div class="card"><h2>교육 기록 확인 필요 <span class="cnt">현 점주 운영 시작(2024년 이후) 전후로 신규·양수인 교육 기록이 없음</span></h2><div class="chips">${missing.map(x => `<a class="chip" href="#/store/${encodeURIComponent(x.s.id)}">${esc(x.s.name)} <small>${esc(x.t.owner)} · ${esc(x.t.startDate)}</small></a>`).join('')}</div></div>` : ''}
  <div class="ctrl no-print"><div style="flex:1"><label>검색</label><input id="t_qs" value="${esc(T.qs)}" placeholder="점포명 · ID · 교육자"></div></div>
  <div class="tbl-wrap"><table><thead><tr><th>교육일</th><th>점포</th><th>교육 대상자</th><th>구분</th><th class="num">교육비</th><th>비고</th><th class="no-print"></th></tr></thead><tbody>
  ${recs.map(r => { const s = state.stores.find(x => x.id === r.storeId); return `<tr><td>${esc(r.date)}</td><td><a href="#/store/${encodeURIComponent(r.storeId)}"><b>${esc(s?.name || r.storeId)}</b></a></td><td>${esc(r.person)}</td><td>${esc(r.type)}</td><td class="num">${fmt(r.fee)}</td><td class="hint">${esc(r.note)}</td>
    <td class="no-print"><button class="btn small" data-ted="${esc(r.id)}">수정</button> <button class="btn small danger" data-tdel="${esc(r.id)}">삭제</button></td></tr>`; }).join('') || '<tr><td colspan="7" class="empty">교육 기록이 없습니다</td></tr>'}
  </tbody></table></div>`;
  $('#t_qs').oninput = e => { T.qs = e.target.value; const p = e.target.selectionStart; renderTrainings(view); const n = $('#t_qs'); n.focus(); n.setSelectionRange(p, p); };
  const form = r => {
    const v = r || { date: today(), type: '신규 교육' };
    const names = [...state.stores].sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    modal(`<h3>${r ? '교육 기록 수정' : '교육 이수 등록'}</h3><form id="tf"><div class="grid">
      <div class="full"><label>점포 *</label><select name="storeId" required>${names.map(s => `<option value="${esc(s.id)}" ${s.id === v.storeId ? 'selected' : ''}>${esc(s.name)} (${esc(s.id)})</option>`).join('')}</select></div>
      <div><label>교육일 *</label><input name="date" type="date" value="${esc(v.date)}" required></div>
      <div><label>구분</label>${sel('type', TYPES, v.type)}</div>
      <div><label>교육 대상자</label><input name="person" value="${esc(v.person || '')}" placeholder="점주 또는 직원 이름"></div>
      <div><label>교육비(원)</label><input name="fee" type="number" value="${esc(v.fee ?? '')}"></div>
      <div class="full"><label>비고</label><input name="note" value="${esc(v.note || '')}"></div></div>
      <div class="actions"><button type="button" class="btn" onclick="closeModal()">취소</button><button class="btn primary">저장</button></div></form>`);
    $('#tf').onsubmit = async e => {
      e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); f.fee = toNum(f.fee);
      try { await commit([{ col: 'trainings', id: r?.id, data: f }], r ? '교육 기록 수정' : '교육 이수 등록'); close(); toastFn('저장되었습니다'); }
      catch (err) { alert('저장 실패: ' + err.message); }
    };
  };
  $('#t_new').onclick = () => form();
  view.querySelectorAll('[data-ted]').forEach(b => b.onclick = () => form(state.trainings.find(x => x.id === b.dataset.ted)));
  view.querySelectorAll('[data-tdel]').forEach(b => b.onclick = async () => { if (confirm('이 교육 기록을 삭제할까요? (변경 기록에는 남습니다)')) { await commit([{ col: 'trainings', id: b.dataset.tdel, del: true }], '교육 기록 삭제'); toastFn('삭제되었습니다'); } });
  $('#t_xls').onclick = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(recs.map(r => ({ 교육일: r.date, 점포ID: r.storeId, 점포명: state.stores.find(s => s.id === r.storeId)?.name || '', 대상자: r.person, 구분: r.type, 교육비: r.fee, 비고: r.note }))), '교육이수');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(missing.map(x => ({ 점포ID: x.s.id, 점포명: x.s.name, 현점주: x.t.owner, 운영시작: x.t.startDate }))), '기록없음');
    XLSX.writeFile(wb, `교육이수_${today()}.xlsx`);
  };
}
