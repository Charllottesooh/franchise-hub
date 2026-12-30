import { sijaeLogin, sijaeLogout } from './sijae.js';
import { purchaseLogin, purchaseLogout } from './myerp.js';
import { state, login, logout, watchAuth, subscribeAll, unsubscribeAll, bulkCreate, bulkUpsert, recentAudit, commit } from './db.js';
import * as A from './actions.js';
import { renderDisclosure } from './disclosure.js';
import { listSijaeStores } from './sijae.js';
import { movement, closeType } from './stats.js';
import { renderOwners } from './owners.js';
import { renderSales, refreshSales } from './sales.js';
import { renderRuns, renderRun } from './runs.js';
import { renderMarginList, renderMargin } from './margin.js';
import { renderContracts, renderInspections, renderTrainings } from './ops.js';
import { renderAds, renderAd } from './ads.js';
import { renderBackup, backupDue } from './backup.js';
import { bulkCardHtml, bindBulk } from './bulk2026.js';
import { REGIONS, STATUSES, DISCLOSURES, SUSPEND_MODES, toYMD, today, businessDays, tenureAt, sidoFromAddress,
  toNum, fmt, pyeong, esc, seqId, r2, fmtArea, daysBetween } from './util.js';

const $ = s => document.querySelector(s);
const view = $('#view');
let routeKey = '';

/* ---------- 공통 UI ---------- */
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 2200); }
function openModal(html) { $('#modalBody').innerHTML = html; $('#modal').classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); $('#modalBody').innerHTML = ''; }
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
window.closeModal = closeModal;

// 필드 스펙 → 폼 HTML. spec: [key, label, type, opts]
function formHtml(title, spec, values = {}, submitLabel = '저장') {
  const f = spec.map(([k, label, type = 'text', opts = {}]) => {
    if (type === 'sep') return '<div class="full sep"></div>';
    const v = values[k] ?? '';
    let input;
    if (type === 'select') input = `<select name="${k}">${(opts.blank ? ['<option value=""></option>'] : []).concat(opts.items.map(i => `<option ${String(i) === String(v) ? 'selected' : ''}>${esc(i)}</option>`)).join('')}</select>`;
    else if (type === 'textarea') input = `<textarea name="${k}">${esc(v)}</textarea>`;
    else input = `<input name="${k}" type="${type}" value="${esc(v)}" ${opts.required ? 'required' : ''} ${type === 'number' ? 'step="any"' : ''}>`;
    return `<div class="${opts.full ? 'full' : ''}"><label>${label}${opts.required ? ' *' : ''}</label>${input}${opts.hint ? `<div class="hint">${opts.hint}</div>` : ''}</div>`;
  }).join('');
  return `<h3>${title}</h3><form id="mform"><div class="grid${spec.some(x => x[2] === 'sep') ? ' g3' : ''}">${f}</div>
    <div class="actions"><button type="button" class="btn" onclick="closeModal()">취소</button><button class="btn primary" type="submit">${submitLabel}</button></div></form>`;
}
function readForm(spec) {
  const fd = new FormData($('#mform')); const o = {};
  for (const [k, , type] of spec) { if (type === 'sep') continue; const v = (fd.get(k) ?? '').toString().trim(); o[k] = type === 'number' ? (k === 'area' ? r2(toNum(v)) : toNum(v)) : type === 'date' ? toYMD(v) : v; }
  return o;
}
function bindForm(spec, handler) {
  $('#mform').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = e.submitter; btn.disabled = true;
    try { await handler(readForm(spec)); closeModal(); toast('저장되었습니다'); }
    catch (err) { console.error(err); alert('저장 실패: ' + (err.message || err)); btn.disabled = false; }
  });
}

/* ---------- 인증 ---------- */
$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault(); $('#loginErr').textContent = '';
  const email = $('#email').value.trim(), pw = $('#pw').value;
  try { await Promise.allSettled([sijaeLogin(email, pw), purchaseLogin(email, pw)]); await login(email, pw); }
  catch (err) { $('#loginErr').textContent = '로그인 실패: 이메일 또는 비밀번호를 확인하세요'; }
});
$('#logoutBtn').addEventListener('click', () => { if (confirm('로그아웃할까요?')) Promise.allSettled([sijaeLogout(), purchaseLogout()]).finally(logout); });

watchAuth(user => {
  $('#loading').classList.add('hidden');
  if (!user) { unsubscribeAll(); $('#app').classList.add('hidden'); $('#login').classList.remove('hidden'); return; }
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
  const nx = new URLSearchParams(location.search).get('next');
  if (nx && /^\/franchise-hub\/(sijae|purchase)\/$/.test(nx)) { location.replace(nx); return; }
  $('#who').textContent = user.email;
  setTimeout(async () => { const due = await backupDue(); if (due !== false) { const t = $('#toast'); t.innerHTML = `엑셀 백업 ${due ? '30일 경과 (마지막 ' + due + ')' : '기록 없음'} — <a href="#/backup" style="color:#fff;text-decoration:underline">백업하기</a>`; t.style.pointerEvents = 'auto'; t.classList.add('show'); setTimeout(() => { t.classList.remove('show'); t.style.pointerEvents = 'none'; }, 9000); } }, 2500);
  subscribeAll((col, err) => {
    if (err) { toast('데이터 불러오기 오류: ' + err.code); return; }
    const s = $('#sync'); s.textContent = state.pending ? '● 저장 대기 중' : '● 동기화됨'; s.className = 'sync ' + (state.pending ? 'wait' : 'ok');
    if (['stores', 'tenures', 'events', 'suspensions'].every(c => state.ready[c])) render(true);
  });
});

/* ---------- 라우팅 ---------- */
function keepScroll(fn, on) {
  if (!on) return fn();
  const w = [...view.querySelectorAll('.tbl-wrap')].map(x => [x.scrollTop, x.scrollLeft]), y = window.scrollY;
  fn();
  view.querySelectorAll('.tbl-wrap').forEach((x, i) => { if (w[i]) { x.scrollTop = w[i][0]; x.scrollLeft = w[i][1]; } });
  window.scrollTo(0, y);
}
window.addEventListener('hashchange', () => { $('#side').classList.remove('open'); render(); });
$('#menuBtn').addEventListener('click', () => $('#side').classList.toggle('open'));
function render(fromData = false) {
  const h = location.hash || '#/list';
  const [, page, arg] = h.split('/');
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === page || (page === 'store' && a.dataset.nav === 'list') || (page === 'run' && a.dataset.nav === 'runs') || (page === 'ad' && a.dataset.nav === 'ads')));
  // 데이터 갱신으로 재렌더링될 때 입력 중인 필터 포커스 유지
  const key = h;
  if (fromData && key === routeKey && (page === 'import' || page === 'audit' || page === 'backup')) return;
  if (fromData && key === routeKey && page === 'margin' && !arg) return;
  if (fromData && key === routeKey && ['contracts', 'inspections', 'trainings', 'ad', 'ads'].includes(page) && ((document.activeElement?.type === 'text') || !$('#modal').classList.contains('hidden'))) return;
  if (fromData && key === routeKey && page === 'margin' && ((document.activeElement?.type === 'text' || document.activeElement?.type === 'search') || !$('#modal').classList.contains('hidden'))) return;
  if (fromData && key === routeKey && (page === 'sales' || page === 'run') && ((view.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') || !$('#modal').classList.contains('hidden'))) return;
  if (fromData && key === routeKey && page === 'list') { renderYear(); renderListBody(); return; }
  if (fromData && key === routeKey && page === 'owners' && (document.querySelector('#oPrev')?.innerHTML || !$('#modal').classList.contains('hidden'))) return;
  if (fromData && key === routeKey && page === 'sales') { refreshSales(); return; }
  routeKey = key;
  if (page === 'store') renderStore(decodeURIComponent(arg));
  else if (page === 'import') renderImport();
  else if (page === 'audit') renderAudit();
  else if (page === 'owners') renderOwners(view, toast);
  else if (page === 'disclosure') renderDisclosure(view);
  else if (page === 'sales') renderSales(view, toast);
  else if (page === 'runs') renderRuns(view, toast);
  else if (page === 'run') renderRun(view, decodeURIComponent(arg), toast);
  else if (page === 'margin' && arg) keepScroll(() => renderMargin(view, decodeURIComponent(arg), toast), fromData);
  else if (page === 'margin') renderMarginList(view, toast);
  else if (page === 'contracts') keepScroll(() => renderContracts(view, toast), fromData);
  else if (page === 'inspections') keepScroll(() => renderInspections(view, toast), fromData);
  else if (page === 'trainings') keepScroll(() => renderTrainings(view, toast), fromData);
  else if (page === 'ads') renderAds(view, toast);
  else if (page === 'backup') renderBackup(view, toast);
  else if (page === 'ad') keepScroll(() => renderAd(view, decodeURIComponent(arg), toast), fromData);
  else renderList();
}

/* ---------- 점포 목록 ---------- */
const F = { q: '', region: '', status: '', disclosure: '', cFrom: '', cTo: '', aMin: '', aMax: '', yMin: '', yMax: '', ref: today(), sort: 'firstContractDate', dir: -1 };

function enriched() {
  return state.stores.map(s => {
    const days = businessDays(s, state.suspensions, F.ref);
    return { ...s, days, years: days === null ? null : days / 365, py: pyeong(s.area) };
  });
}
function filtered() {
  const q = F.q.toLowerCase();
  return enriched().filter(s => {
    if (q && !(`${s.id} ${s.name} ${s.currentOwner} ${s.address}`.toLowerCase().includes(q))) return false;
    if (F.region && s.region !== F.region) return false;
    if (F.status && s.status !== F.status) return false;
    if (F.disclosure && s.disclosure !== F.disclosure) return false;
    const cy = (s.firstContractDate || '').slice(0, 4);
    if (F.cFrom && (!cy || cy < F.cFrom)) return false;
    if (F.cTo && (!cy || cy > F.cTo)) return false;
    if (F.aMin !== '' && !(s.area >= Number(F.aMin))) return false;
    if (F.aMax !== '' && !(s.area <= Number(F.aMax))) return false;
    if (F.yMin !== '' && !(s.years !== null && s.years >= Number(F.yMin))) return false;
    if (F.yMax !== '' && !(s.years !== null && s.years <= Number(F.yMax))) return false;
    return true;
  }).sort((a, b) => {
    const x = a[F.sort] ?? '', y = b[F.sort] ?? '';
    const c = (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'ko')) * F.dir;
    return c || ((b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));   // 같은 값이면 최근 등록 먼저
  });
}

const COLS = [['id', '점포ID'], ['name', '점포명'], ['region', '지역'], ['currentOwner', '현 점주'], ['status', '상태'], ['disclosure', '공개구분'],
  ['firstContractDate', '최초계약일'], ['baseDate', '영업기산일'], ['days', '영업일수', 'num'], ['area', '면적(㎡)', 'num'], ['py', '평', 'num'], ['closeDate', '폐점일']];

let showMore = false;
/* ---------- 사업자번호: 매출시재 거래처 자료로 채우기 ---------- */
const fmtBiz = v => { const d = String(v || '').replace(/\D/g, ''); return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}` : String(v || '').trim(); };
const nmKey = v => String(v || '').replace(/\s/g, '');
async function openBizMatch() {
  openModal('<h3>사업자번호 매치</h3><p class="hint">매출시재 거래처 목록을 불러오는 중…</p>');
  let sj;
  try { sj = await listSijaeStores(); } catch (e) { $('#modalBody').innerHTML = `<h3>사업자번호 매치</h3><p class="bad-t">매출시재 불러오기 실패: ${esc(e.code || e.message)}</p>`; return; }
  const byCode = new Map(sj.map(x => [String(x.code || '').trim(), x])), byId = new Map(sj.map(x => [String(x.id), x]));
  const has = state.stores.filter(s => (s.bizNo || '').trim());
  const rows = [], miss = [];
  for (const s of state.stores) {
    if ((s.bizNo || '').trim()) continue;
    const m = byCode.get(String(s.id).trim()) || (s.sijaeStoreId != null ? byId.get(String(s.sijaeStoreId)) : null);
    if (!m || !String(m.bizNo || '').trim()) { miss.push({ s, why: m ? '매출시재에도 사업자번호 없음' : '매출시재 거래처 없음' }); continue; }
    const same = !m.owner || nmKey(m.owner) === nmKey(s.currentOwner);
    rows.push({ s, m, biz: fmtBiz(m.bizNo), same });
  }
  const diff = rows.filter(r => !r.same).length;
  $('#modalBody').innerHTML = `<h3>사업자번호 매치 — 매출시재 거래처 기준</h3>
    <p class="hint">점포ID와 매출시재 가맹점코드가 같은 거래처의 사업자번호를 가져옵니다. 이미 사업자번호가 있는 점포(${has.length}곳)는 건드리지 않습니다.<br>
    대표자명이 다른 ${diff}곳은 점주 변경 등으로 다른 사람 번호일 수 있어 <b>체크 해제</b>해 두었습니다. 확인 후 직접 체크하세요.</p>
    <div class="tbl-wrap" style="max-height:420px;overflow:auto"><table><thead><tr><th><input type="checkbox" id="bmAll"></th><th>점포ID</th><th>점포명</th><th>현 점주</th><th>매출시재 대표자</th><th>사업자번호</th></tr></thead><tbody>
      ${rows.map((r, i) => `<tr><td><input type="checkbox" class="bmChk" value="${i}" ${r.same ? 'checked' : ''}></td><td>${esc(r.s.id)}</td><td>${esc(r.s.name)}</td><td>${esc(r.s.currentOwner)}</td><td class="${r.same ? '' : 'bad-t'}">${esc(r.m.owner || '-')}</td><td>${esc(r.biz)}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">가져올 항목이 없습니다</td></tr>'}
    </tbody></table></div>
    ${miss.length ? `<details style="margin-top:10px"><summary class="hint">매치 안 된 점포 ${miss.length}곳</summary><div class="hint" style="margin-top:6px;line-height:1.7">${miss.map(x => `${esc(x.s.id)} ${esc(x.s.name)} — ${x.why}`).join('<br>')}</div></details>` : ''}
    <p class="hint">현재 운영차수(종료일 없는 차수)의 사업자번호가 비어 있으면 함께 채웁니다.</p>
    <div class="actions"><button type="button" class="btn" onclick="closeModal()">취소</button><button class="btn primary" id="bmGo">선택 항목 저장</button></div>`;
  $('#bmAll').onchange = e => document.querySelectorAll('.bmChk').forEach(c => c.checked = e.target.checked);
  $('#bmGo').onclick = async () => {
    const sel = [...document.querySelectorAll('.bmChk:checked')].map(c => rows[+c.value]);
    if (!sel.length) { alert('선택된 점포가 없습니다'); return; }
    if (!confirm(`${sel.length}개 점포에 사업자번호를 저장합니다. 진행할까요?`)) return;
    const ops = [];
    for (const r of sel) {
      ops.push({ col: 'stores', id: r.s.id, data: { bizNo: r.biz } });
      const t = state.tenures.find(x => x.storeId === r.s.id && !x.endDate && !(x.bizNo || '').trim());
      if (t) ops.push({ col: 'tenures', id: t.id, data: { bizNo: r.biz } });
    }
    $('#bmGo').disabled = true;
    try { for (let i = 0; i < ops.length; i += 200) await commit(ops.slice(i, i + 200), '사업자번호 매치(매출시재)'); closeModal(); toast(`${sel.length}개 점포 사업자번호 저장`); }
    catch (e) { alert('저장 실패: ' + (e.code || e.message)); $('#bmGo').disabled = false; }
  };
}

/* ---------- 연도별 현황 (점포 목록 상단) ---------- */
const YV = { y: new Date().getFullYear(), all: false, open: '' };
function renderYear() {
  const el = $('#yearBox'); if (!el) return;
  const m = movement(state.stores, state.events, YV.y, 0, YV.all, state.tenures);
  const closed = [...m.ended, ...m.terminated];
  const byId = Object.fromEntries(state.stores.map(s => [s.id, s]));
  const cur = YV.y === new Date().getFullYear();
  const years = []; for (let y = new Date().getFullYear() + 1; y >= 2005; y--) years.push(y);
  const box = (k, label, n, sub, c) => `<div class="ykpi ${YV.open === k ? 'on' : ''}" data-yk="${k}" style="--c:${c}"><span>${label}</span><b>${n}</b><small>${sub}</small></div>`;
  const storeRows = list => list.slice().sort((a, b) => (a.name || '').localeCompare(b.name || '')).map(s => `<tr class="click" data-id="${esc(s.id)}"><td class="id">${esc(s.id)}</td><td><b>${esc(s.name)}</b></td><td>${esc(s.region)}</td><td>${esc(s.currentOwner)}</td><td>${esc(s.firstContractDate)}</td><td>${esc(s.closeDate)}</td><td>${s.closeDate ? esc(closeType(s)) : ''}</td></tr>`).join('');
  let detail = '';
  if (YV.open === 'changes') detail = `<table><thead><tr><th>일자</th><th>점포ID</th><th>점포명</th><th>구분</th><th>변경 전</th><th>변경 후</th><th>비고</th></tr></thead><tbody>${m.changes.slice().sort((a, b) => (a.date || '').localeCompare(b.date || '')).map(e => `<tr class="click" data-id="${esc(e.storeId)}"><td>${esc(e.date)}</td><td class="id">${esc(e.storeId)}</td><td><b>${esc(byId[e.storeId]?.name || '')}</b></td><td>${esc(e.type)}</td><td>${esc(e.before)}</td><td>${esc(e.after)}</td><td style="white-space:normal">${esc(e.note)}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">없음</td></tr>'}</tbody></table>`;
  else if (YV.open) { const list = { opening: m.opening, closing: m.closing, newOnes: m.newOnes, closed }[YV.open];
    detail = `<table><thead><tr><th>점포ID</th><th>점포명</th><th>지역</th><th>현 점주</th><th>최초계약일</th><th>폐점일</th><th>종료구분</th></tr></thead><tbody>${storeRows(list) || '<tr><td colspan="7" class="empty">없음</td></tr>'}</tbody></table>`; }
  const fx = m.opening.length + m.newOnes.length - closed.length;
  el.innerHTML = `<div class="year-card">
    <div class="yc-head"><div><h2>연도별 현황</h2><div class="hint">직영점 제외 · 숫자를 누르면 해당 점포 목록이 펼쳐집니다</div></div>
      <div class="yc-ctl"><select id="yv_y">${years.map(y => `<option value="${y}" ${y === YV.y ? 'selected' : ''}>${y}년</option>`).join('')}</select>
      <select id="yv_all">${[['0', '정보공개서 공개 대상만'], ['1', '전체 가맹점 (제외 점포 포함)']].map(([v, l]) => `<option value="${v}" ${(YV.all ? '1' : '0') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
    <div class="ykpis">
      ${box('opening', '연초 가맹점수', m.opening.length, `${YV.y - 1}-12-31 영업 중`, '#FFD54A')}
      ${box('newOnes', '신규', m.newOnes.length, '최초계약일 기준', '#FF8FB8')}
      ${box('changes', '명의변경', m.changes.length, m.changes.length === m.changesEv.length ? '운영차수 기준' : `운영차수 기준 · <span style="color:#FFB4B4">변경이력 ${m.changesEv.length}건과 다름</span>`, '#FFFFFF')}
      ${box('closed', '폐점', closed.length, `계약종료 ${m.ended.length} · 계약해지 ${m.terminated.length}`, '#FF5A5F')}
      ${box('closing', '총 가맹점수', m.closing.length, cur ? `${YV.y}-12-31 기준 · 현재 입력분` : `${YV.y}-12-31 영업 중`, '#FFD54A')}
    </div>
    <div class="yc-fx">연초 <b>${m.opening.length}</b> + 신규 <b>${m.newOnes.length}</b> − 폐점 <b>${closed.length}</b> = <b>${fx}</b>
      ${m.check ? '<span class="pill ok">✓ 연말과 일치</span>' : `<span class="pill bad">✗ 연말 ${m.closing.length}과 불일치 · 계약일·폐점일 누락 점포 확인</span>`}</div>
    ${detail ? `<div class="tbl-wrap yc-detail">${detail}</div>` : ''}</div>
  <div class="sec-label">점포 조회 <span>아래 필터 조건 기준</span></div>`;
  $('#yv_y').onchange = e => { YV.y = +e.target.value; renderYear(); };
  $('#yv_all').onchange = e => { YV.all = e.target.value === '1'; renderYear(); };
  el.querySelectorAll('[data-yk]').forEach(b => b.onclick = () => { YV.open = YV.open === b.dataset.yk ? '' : b.dataset.yk; renderYear(); });
  el.querySelectorAll('tr[data-id]').forEach(tr => tr.onclick = () => { location.hash = '#/store/' + encodeURIComponent(tr.dataset.id); });
}

function renderList() {
  const opt = (items, v) => `<option value="">전체</option>` + items.map(i => `<option ${i === v ? 'selected' : ''}>${i}</option>`).join('');
  view.innerHTML = `
  <div class="page-head">
    <div><h1>점포 목록</h1><div class="sub">점포를 누르면 상세 정보와 이력을 볼 수 있습니다</div></div>
    <div class="acts no-print"><button id="bizMatch" class="btn">사업자번호 매치(매출시재)</button><button id="xls" class="btn">엑셀 다운로드</button><button class="btn" onclick="window.print()">인쇄</button><button id="newStore" class="btn primary">+ 신규 점포 등록</button></div>
  </div>
  <div id="yearBox"></div>
  <div id="kpis"></div>
  <div class="filters no-print">
    <div class="frow">
      <div class="grow"><label>검색</label><input id="f_q" placeholder="점포명 · 점포ID · 점주 · 주소" value="${esc(F.q)}"></div>
      <div><label>지역</label><select id="f_region">${opt(REGIONS, F.region)}</select></div>
      <div><label>상태</label><select id="f_status">${opt(STATUSES, F.status)}</select></div>
      <div><label>공개구분</label><select id="f_disclosure">${opt(DISCLOSURES, F.disclosure)}</select></div>
      <div><label>영업일수 기준일</label><input id="f_ref" type="date" value="${F.ref}"></div>
      <div class="auto"><button id="f_more" class="btn">${showMore ? '상세 필터 ▴' : '상세 필터 ▾'}</button></div>
      <div class="auto"><button id="f_reset" class="btn ghost">초기화</button></div>
    </div>
    <div class="frow ${showMore ? '' : 'hidden'}" id="moreRow">
      <div><label>계약연도 (부터)</label><input id="f_cFrom" placeholder="예: 2010" value="${F.cFrom}"></div>
      <div><label>계약연도 (까지)</label><input id="f_cTo" placeholder="예: 2025" value="${F.cTo}"></div>
      <div><label>면적 ㎡ (이상)</label><input id="f_aMin" type="number" value="${F.aMin}"></div>
      <div><label>면적 ㎡ (이하)</label><input id="f_aMax" type="number" value="${F.aMax}"></div>
      <div><label>영업기간 년 (이상)</label><input id="f_yMin" type="number" value="${F.yMin}"></div>
      <div><label>영업기간 년 (이하)</label><input id="f_yMax" type="number" value="${F.yMax}"></div>
    </div>
  </div>
  <div id="listBody"></div>`;
  const bind = (id, k) => $('#' + id).addEventListener('input', e => { F[k] = e.target.value; renderListBody(); });
  [['f_q', 'q'], ['f_region', 'region'], ['f_status', 'status'], ['f_disclosure', 'disclosure'], ['f_cFrom', 'cFrom'], ['f_cTo', 'cTo'],
    ['f_aMin', 'aMin'], ['f_aMax', 'aMax'], ['f_yMin', 'yMin'], ['f_yMax', 'yMax']].forEach(([i, k]) => bind(i, k));
  $('#f_ref').addEventListener('change', e => { F.ref = toYMD(e.target.value) || today(); renderListBody(); });
  $('#f_more').addEventListener('click', () => { showMore = !showMore; $('#moreRow').classList.toggle('hidden', !showMore); $('#f_more').textContent = showMore ? '상세 필터 ▴' : '상세 필터 ▾'; });
  $('#f_reset').addEventListener('click', () => { Object.assign(F, { q: '', region: '', status: '', disclosure: '', cFrom: '', cTo: '', aMin: '', aMax: '', yMin: '', yMax: '' }); renderList(); });
  $('#newStore').addEventListener('click', newStoreForm);
  $('#bizMatch').onclick = openBizMatch;
  $('#xls').addEventListener('click', exportList);
  renderYear();
  renderListBody();
}

function renderListBody() {
  const el = $('#listBody'); if (!el) return;
  const rows = filtered();
  const op = rows.filter(r => r.days !== null);
  const pub = op.filter(r => r.disclosure === '공개' && (r.storeType || '가맹점') === '가맹점');   // 정보공개서와 같은 기준 (직영점 제외)
  const avgBase = pub.filter(r => r.status !== '폐점예정');   // 폐점예정 점포는 연말 기준 가맹점수에서 빠지므로 평균 산정에서도 제외
  const closingN = pub.length - avgBase.length;
  const avg = avgBase.length ? avgBase.reduce((a, r) => a + r.days, 0) / avgBase.length : 0;
  $('#kpis').innerHTML = `<div class="kpis one">
    <div class="kpi"><span>조회 점포</span><b>${rows.length}</b><small>필터 적용 결과</small></div>
    <div class="kpi"><span>기준일 영업 중</span><b>${op.length}</b><small>${F.ref}</small></div>
    <div class="kpi"><span>정보공개 대상</span><b>${pub.length}</b><small>제외 ${op.length - pub.length}곳</small></div>
    <div class="kpi accent"><span>평균 영업일수 (공개 대상)</span><b>${fmt(Math.round(avg * 10) / 10)}일</b><small>산정 ${avgBase.length}곳${closingN ? ` (폐점예정 ${closingN}곳 제외)` : ''} · 약 ${Math.floor(avg / 30.4)}개월</small></div>
    <div class="kpi"><span>휴점</span><b>${rows.filter(r => r.status === '휴점').length}</b><small>현재 상태 기준</small></div>
    <div class="kpi"><span>폐점</span><b>${rows.filter(r => r.status === '폐점').length}</b><small>폐점예정 ${rows.filter(r => r.status === '폐점예정').length}곳</small></div>
  </div>`;
  el.innerHTML = `
  <p class="note">영업일수 = 영업기산일(계약일)부터 기준일까지 · 휴점 '차감' 기간 제외 · 기준일 이전 폐점 점포는 공란</p>
  <div class="tbl-wrap"><table><thead><tr>${COLS.map(([k, l, c]) => `<th class="${c || ''}" data-sort="${k}">${l}${F.sort === k ? (F.dir > 0 ? ' ↑' : ' ↓') : ''}</th>`).join('')}</tr></thead>
  <tbody>${rows.length ? rows.map(r => `<tr class="click" data-id="${esc(r.id)}">
    <td class="id">${esc(r.id)}</td><td><b>${esc(r.name)}</b></td><td>${esc(r.region)}</td><td>${esc(r.currentOwner)}</td>
    <td><span class="badge b-${esc(r.status)}">${esc(r.status)}</span></td>
    <td>${r.disclosure === '공개' ? '<span class="muted">공개</span>' : `<span class="badge b-제외">제외</span>`}</td>
    <td>${esc(r.firstContractDate)}</td><td>${esc(r.baseDate)}</td><td class="num">${fmt(r.days)}</td>
    <td class="num">${fmtArea(r.area)}</td><td class="num">${r.py ?? ''}</td><td>${esc(r.closeDate)}</td></tr>`).join('')
    : `<tr><td colspan="${COLS.length}" class="empty">조건에 맞는 점포가 없습니다</td></tr>`}</tbody></table></div>`;
  el.querySelectorAll('th[data-sort]').forEach(th => th.addEventListener('click', () => {
    const k = th.dataset.sort; F.dir = F.sort === k ? -F.dir : 1; F.sort = k; renderListBody();
  }));
  el.querySelectorAll('tr[data-id]').forEach(tr => tr.addEventListener('click', () => { location.hash = '#/store/' + encodeURIComponent(tr.dataset.id); }));
}

function exportList() {
  const rows = filtered().map(r => ({
    점포ID: r.id, 점포명: r.name, 지역: r.region, 주소: r.address, 현점주: r.currentOwner, 사업자명의: r.bizName, 상태: r.status,
    공개구분: r.disclosure, 제외사유: r.excludeReason, 최초계약일: r.firstContractDate, 영업기산일: r.baseDate, [`영업일수(${F.ref})`]: r.days,
    '면적(㎡)': r2(r.area), 평: r.py, 면적근거: r.areaSource, 오픈일: r.openDate, 폐점일: r.closeDate, 가맹금: r.feeAmount, 가맹금예치일자: r.feeDepositDate, 가맹금모계좌수령일자: r.feeReceiveDate, 가맹금비고: r.feeNote, 보증금: r.depAmount, 보증금예치일자: r.depDepositDate, 보증금모계좌수령일자: r.depReceiveDate, 보증금비고: r.depNote, 비고: r.note, 내부메모: r.internalMemo
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), '점포');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(state.tenures.map(t => ({ 차수ID: t.id, 점포ID: t.storeId, 차수: t.seq, 계약점주: t.owner, 사업자명의: t.bizName, 시작일: t.startDate, 종료일: t.endDate, 시작사유: t.startReason, 종료사유: t.endReason, 비고: t.note }))), '운영차수');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(state.events.slice().sort((a, b) => (a.storeId + a.date).localeCompare(b.storeId + b.date)).map(e => ({ 점포ID: e.storeId, 일자: e.date, 유형: e.type, 변경전: e.before, 변경후: e.after, 금액: e.amount, 비고: e.note }))), '변경이력');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(state.suspensions.map(s => ({ 점포ID: s.storeId, 휴점시작: s.start, 재개점일: s.end, 사유: s.reason, 처리방식: s.mode }))), '휴점이력');
  XLSX.writeFile(wb, `가맹점목록_${today()}.xlsx`);
}

/* ---------- 신규 점포 ---------- */
function newStoreForm() {
  const spec = [['id', '매장코드 (POS)', 'text', { hint: 'POS 코드가 아직 없으면 비워두세요. 임시코드(TMP-###)로 등록되고, 나중에 점포 상세의 "매장코드 입력"으로 바꿉니다' }], ['name', '점포명', 'text', { required: true }],
    ['owner', '계약점주', 'text', { required: true }], ['bizName', '사업자명의 (다를 때만)'], ['bizNo', '사업자번호'],
    ['contractDate', '가맹계약일', 'date', { required: true }], ['openDate', '오픈일 (내부)', 'date'],
    ['address', '주소', 'text', { full: true }], ['region', '지역', 'select', { items: REGIONS, blank: true, hint: '비우면 주소에서 자동' }],
    ['area', '면적(㎡)', 'number'], ['areaSource', '면적근거', 'select', { items: ['영업신고증', '계약서', '추정'], blank: true }],
    ['fee', '가맹비(원)', 'number'], ['deposit', '보증금(원)', 'number'], ['feeNote', '가맹금 비고'],
    ['disclosure', '공개구분', 'select', { items: DISCLOSURES }], ['excludeReason', '제외사유'], ['note', '비고', 'textarea', { full: true }]];
  openModal(formHtml('신규 점포 등록', spec));
  bindForm(spec, async f => {
    if (!f.region) f.region = sidoFromAddress(f.address);
    if (f.disclosure !== '공개' && !f.excludeReason) throw new Error('정보공개서 제외 시 사유를 입력하세요');
    const r = await A.createStore(f);
    location.hash = '#/store/' + encodeURIComponent(f.id);
    setTimeout(() => toast(r.sijae ? `등록 완료 · 매출시재 매장 목록에도 등록됨 (${f.id})` : '통합관리 등록 완료 · 매출시재 등록 실패 → 점포 상세에서 다시 시도하세요'), 400);
  });
}

/* ---------- 점포 상세 ---------- */
const SUPPORT_TYPES = ['물품지원', '상품지원', '현금지원', '인테리어지원', '판촉물지원', '광고지원', '기타'];
// 폐점일(또는 기준일)까지 실제 영업일수와 차감된 휴점일수 — 표시 전용 (평균 계산은 businessDays 그대로)
function daysUntil(store, suspensions, endDate) {
  const base = store.baseDate;
  if (!base || !endDate || base > endDate) return null;
  let cut = 0;
  for (const x of suspensions) {
    if (x.storeId !== store.id || x.mode !== '영업일수 차감' || !x.start) continue;
    const from = x.start > base ? x.start : base;
    const to = x.end && x.end < endDate ? x.end : endDate;
    if (to > from) cut += daysBetween(from, to);
  }
  const total = daysBetween(base, endDate);
  return { total, cut, days: Math.max(0, total - cut) };
}
let storeTab = 'tenure';
function renderStore(id) {
  const s = state.stores.find(x => x.id === id);
  if (!s) { view.innerHTML = `<a class="crumb" href="#/list">← 점포 목록</a><div class="card empty">점포를 찾을 수 없습니다.</div>`; return; }
  const ref = F.ref;
  const days = businessDays(s, state.suspensions, ref);
  const tens = state.tenures.filter(t => t.storeId === id).sort((a, b) => a.seq - b.seq);
  const sus = state.suspensions.filter(x => x.storeId === id).sort((a, b) => (a.start || '').localeCompare(b.start || ''));
  const evs = state.events.filter(x => x.storeId === id).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const cl = s.closure || {};
  const sup = (s.supports || []).slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const tab = (k, l, n) => `<button data-tab="${k}" class="${storeTab === k ? 'on' : ''}">${l} <span class="muted">${n}</span></button>`;
  view.innerHTML = `
  <a class="crumb no-print" href="#/list">← 점포 목록</a>
  <div class="page-head">
    <div><h1>${esc(s.name)} <span class="badge b-${esc(s.status)}">${esc(s.status)}</span>${s.disclosure !== '공개' ? ' <span class="badge b-제외">정보공개서 제외</span>' : ''}</h1>
      <div class="sub">${esc(s.id)} · ${esc(s.region)} · 현 점주 ${esc(s.currentOwner)}</div></div>
    <div class="acts no-print">
      <button class="btn" id="bEdit">기본정보 수정</button><button class="btn" id="bOwner">명의변경</button>
      <button class="btn" id="bSusp">휴점 등록</button><button class="btn danger" id="bClose">폐점 처리</button>
      <button class="btn ${A.isTemp(s.id) ? 'primary' : 'ghost'}" id="bRename">${A.isTemp(s.id) ? '매장코드 입력' : '매장코드 변경'}</button><button class="btn ghost" onclick="window.print()">인쇄</button><button class="btn ghost danger" id="bDelStore">점포 삭제</button>
    </div>
  </div>
  <div class="detail-grid">
    <div>
    <div class="card"><h2>기본 정보</h2><dl class="kv">
      <dt>현 점주</dt><dd>${esc(s.currentOwner)} ${s.bizName ? `<span class="muted">(사업자명의 ${esc(s.bizName)})</span>` : ''}</dd>
      <dt>사업자번호</dt><dd>${esc(s.bizNo) || '-'}</dd>
      <dt>매출시재 매장</dt><dd>${s.sijaeStoreId ? `<span class="ok-t">연결됨</span> <span class="muted">${esc(s.sijaeSync || '')}</span>` : `<span class="muted">${esc(s.sijaeSync || '연결 정보 없음')}</span>`} ${s.status === '폐점' ? '' : `<button class="btn small no-print" id="bSijae">${s.sijaeStoreId ? '다시 확인' : '매출시재 확인·등록'}</button>`}</dd>
      <dt>주소</dt><dd>${esc(s.address) || '-'}</dd>
      <dt>지역</dt><dd>${esc(s.region) || '-'}</dd>
      <dt>면적</dt><dd>${fmtArea(s.area) || '-'}㎡ <span class="muted">(${pyeong(s.area) ?? '-'}평 · ${esc(s.areaSource) || '근거 없음'})</span></dd>
      <dt>오픈일(내부)</dt><dd>${esc(s.openDate) || '-'}</dd>
      ${s.disclosure !== '공개' ? `<dt>제외 사유</dt><dd>${esc(s.excludeReason)}</dd>` : ''}
      <dt>비고</dt><dd>${esc(s.note) || '-'}</dd>
    </dl></div>
    <div class="card"><h2>가맹금 · 보증금 <span class="cnt">현재 점주 기준</span><button class="btn small no-print" id="bMoney" style="margin-left:auto">수정</button></h2>
      <div class="tbl-wrap"><table><thead><tr><th>구분</th><th class="num">금액(원)</th><th>예치일자</th><th>모계좌 수령일자</th><th>비고 (승계·반환·면제 등 상세)</th></tr></thead><tbody>
        <tr><td><b>가맹금</b></td><td class="num">${fmt(s.feeAmount) || '<span class="muted">-</span>'}</td><td>${esc(s.feeDepositDate) || '-'}</td><td>${esc(s.feeReceiveDate) || '-'}</td><td style="white-space:normal;min-width:200px">${esc(s.feeNote) || ''}</td></tr>
        <tr><td><b>보증금</b></td><td class="num">${fmt(s.depAmount) || '<span class="muted">-</span>'}</td><td>${esc(s.depDepositDate) || '-'}</td><td>${esc(s.depReceiveDate) || '-'}</td><td style="white-space:normal;min-width:200px">${esc(s.depNote) || ''}</td></tr>
      </tbody></table></div></div>
    </div>
    <div>
      <div class="card"><h2>영업 기간</h2>
        ${(() => {
          const closed = s.closeDate && s.closeDate <= ref;
          const r = daysUntil(s, state.suspensions, closed ? s.closeDate : ref);
          if (!r) return `<div class="big-num">-</div><div class="hint" style="margin-bottom:14px">기준일 ${ref}</div>`;
          return `<div class="big-num">${fmt(r.days)}일${closed ? ' <span class="badge b-폐점" style="font-size:12px;vertical-align:middle">폐점일까지</span>' : ''}</div>
          <div class="hint" style="margin-bottom:14px">${closed ? `폐점일 ${esc(s.closeDate)}까지` : `기준일 ${ref}까지`} · 약 ${Math.floor(r.days / 30.4)}개월${r.cut ? ` · 전체 ${fmt(r.total)}일 − 휴점 차감 ${fmt(r.cut)}일` : ''}${closed ? '<br>폐점 점포는 기준일 평균 영업기간 계산에는 들어가지 않습니다' : ''}</div>`;
        })()}
        <dl class="kv"><dt>최초계약일</dt><dd>${esc(s.firstContractDate) || '-'}</dd>
          <dt>영업기산일</dt><dd>${esc(s.baseDate) || '-'} <div class="hint">${esc(s.baseDateNote)}</div></dd>
          <dt>폐점일</dt><dd>${esc(s.closeDate) || '-'}</dd></dl></div>
      ${s.closeDate ? `<div class="card"><h2>폐점 정산<button class="btn small no-print" id="bClosure" style="margin-left:auto">수정</button></h2><div class="cl-grid">
        <div><span>종료 구분</span><b>${esc(cl.endType) || '-'}</b></div><div><span>최종거래일</span><b>${esc(cl.lastDealDate) || '-'}</b></div><div><span>최종 미수금</span><b>${fmt(cl.unpaid) || '-'}</b></div>
        <div class="sep"></div>
        <div><span>보증금액</span><b>${fmt(cl.deposit) || '-'}</b></div><div><span>상계일자</span><b>${esc(cl.offsetDate) || '-'}</b></div><div><span>상계금액</span><b>${fmt(cl.offsetAmount) || '-'}</b></div>
        <div class="sep"></div>
        <div><span>반환금액</span><b>${fmt(cl.returnAmount) || '-'}</b></div><div><span>반환일자</span><b>${esc(cl.returnDate) || '-'}</b></div><div><span>잔여 미수금</span><b>${fmt(cl.unpaidRemain) || '-'}</b></div>
        <div class="sep"></div>
        <div class="full"><span>폐점사유</span><b>${esc(cl.reason) || '-'}</b></div>${cl.note ? `<div class="full"><span>비고</span><b style="white-space:pre-wrap">${esc(cl.note)}</b></div>` : ''}
      </div></div>` : ''}
    <div class="card"><h2>지원 이력 <span class="cnt">${sup.length}건${sup.length ? ' · 합계 ' + fmt(sup.reduce((a, x) => a + (Number(x.amount) || 0), 0)) + '원' : ''}</span><button class="btn small no-print" id="bSupAdd" style="margin-left:auto">추가</button></h2>
      ${sup.length ? `<div class="tbl-wrap"><table><thead><tr><th>일자</th><th>구분</th><th>내용(품목·수량)</th><th class="num">금액(원)</th><th>비고</th><th class="no-print"></th></tr></thead><tbody>
        ${sup.map(x => `<tr><td>${esc(x.date) || '-'}</td><td><b>${esc(x.type)}</b></td><td style="white-space:normal;min-width:120px">${esc(x.item)}</td><td class="num">${fmt(x.amount) || '-'}</td><td style="white-space:normal;min-width:140px">${esc(x.note)}</td>
          <td class="no-print" style="white-space:nowrap"><button class="btn small" data-sup-e="${esc(x.id)}">수정</button> <button class="btn small danger" data-sup-d="${esc(x.id)}">삭제</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="muted">지원 이력이 없습니다</div>'}</div>
    <div class="card"><h2>내부 메모 <span class="cnt">본부 내부용</span><button class="btn small no-print" id="bMemo" style="margin-left:auto">수정</button></h2>
      <div style="white-space:pre-wrap;line-height:1.6">${esc(s.internalMemo) || '<span class="muted">작성된 메모가 없습니다</span>'}</div></div>
    </div>
  </div>
  <div class="card">
    <div class="tabs">${tab('tenure', '운영차수', tens.length)}${tab('susp', '휴점이력', sus.length)}${tab('event', '변경이력', evs.length)}</div>
    <div class="tab-pane ${storeTab === 'tenure' ? '' : 'hidden'}" data-pane="tenure"><div class="tbl-wrap"><table><thead><tr><th>차수</th><th>계약점주</th><th>사업자명의</th><th>시작일</th><th>종료일</th><th>시작사유</th><th>종료사유</th><th class="num">가맹비</th><th class="num">보증금</th><th>보증금 처리</th><th>비고</th><th class="no-print"></th></tr></thead>
      <tbody>${tens.map(t => `<tr><td>${t.seq}차</td><td><b>${esc(t.owner)}</b></td><td>${esc(t.bizName)}</td><td>${esc(t.startDate)}</td><td>${esc(t.endDate) || '<span class="badge b-영업">운영 중</span>'}</td><td>${esc(t.startReason)}</td><td>${esc(t.endReason)}</td><td class="num">${fmt(t.fee)}</td><td class="num">${t.deposit != null && t.deposit !== '' ? fmt(t.deposit) : '<span class="bad-t">미입력</span>'}</td><td>${esc(t.depositHandling)}</td><td style="white-space:normal;min-width:160px">${esc(t.note)}</td>
        <td class="no-print" style="white-space:nowrap"><button class="btn small" data-edit-t="${esc(t.id)}">수정</button>${tens.length > 1 ? ` <button class="btn small danger" data-del-t="${esc(t.id)}">${t === tens[tens.length - 1] ? '명의변경 취소' : '삭제'}</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="12" class="empty">기록 없음</td></tr>'}</tbody></table></div><div class="no-print" style="display:flex;align-items:center;gap:10px;margin-top:10px;flex-wrap:wrap"><button class="btn small primary" id="bTenAdd">+ 차수 추가 (소급 입력)</button>
      <span class="hint">시작일 순서로 차수가 자동 정렬되고, 앞 차수 종료일(다음 차수 시작일 전날)과 현 점주가 자동으로 맞춰집니다. 마지막 차수의 "명의변경 취소"는 이전 점주로 되돌립니다.</span></div></div>
    <div class="tab-pane ${storeTab === 'susp' ? '' : 'hidden'}" data-pane="susp">${sus.length ? `<div class="tbl-wrap"><table><thead><tr><th>휴점시작</th><th>재개점일</th><th>사유</th><th>처리방식</th><th class="no-print"></th></tr></thead>
      <tbody>${sus.map(x => `<tr><td>${esc(x.start)}</td><td>${esc(x.end) || '<span class="badge b-휴점">휴점 중</span>'}</td><td>${esc(x.reason)}</td><td>${esc(x.mode)}</td>
        <td class="no-print">${x.end ? '' : `<button class="btn small" data-reopen="${esc(x.id)}">재개점</button> `}<button class="btn small danger" data-del-s="${esc(x.id)}">삭제</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">휴점 기록이 없습니다</div>'}</div>
    <div class="tab-pane ${storeTab === 'event' ? '' : 'hidden'}" data-pane="event"><div class="tbl-wrap"><table><thead><tr><th>일자</th><th>유형</th><th>변경 전</th><th>변경 후</th><th class="num">금액</th><th>비고</th><th class="no-print"></th></tr></thead>
      <tbody>${evs.map(e => `<tr><td>${esc(e.date)}</td><td><b>${esc(e.type)}</b></td><td>${esc(e.before)}</td><td>${esc(e.after)}</td><td class="num">${fmt(e.amount)}</td><td style="white-space:normal;min-width:240px">${esc(e.note)}</td>
        <td class="no-print"><button class="btn small danger" data-del-e="${esc(e.id)}">삭제</button></td></tr>`).join('') || '<tr><td colspan="7" class="empty">기록 없음</td></tr>'}</tbody></table></div></div>
  </div>`;

  view.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => {
    storeTab = b.dataset.tab;
    view.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('on', x === b));
    view.querySelectorAll('[data-pane]').forEach(p => p.classList.toggle('hidden', p.dataset.pane !== storeTab));
  });

  $('#bEdit').onclick = () => editStoreForm(s);
  if ($('#bSijae')) $('#bSijae').onclick = async () => {
    const b = $('#bSijae'); b.disabled = true;
    try { const r = await A.syncToSijae(id); toast(r.existed ? '매출시재에 이미 있는 매장과 연결했습니다' : '매출시재 매장 목록에 등록했습니다'); }
    catch (err) { alert('매출시재 등록 실패: ' + (err.code || err.message)); b.disabled = false; }
  };
  $('#bMoney').onclick = () => {
    const spec = [['feeAmount', '가맹금 금액(원)', 'number'], ['feeDepositDate', '가맹금 예치일자', 'date'], ['feeReceiveDate', '가맹금 모계좌 수령일자', 'date'], ['feeNote', '가맹금 비고 (면제·승계 등)', 'text', { full: true }],
      ['depAmount', '보증금 금액(원)', 'number'], ['depDepositDate', '보증금 예치일자', 'date'], ['depReceiveDate', '보증금 모계좌 수령일자', 'date'], ['depNote', '보증금 비고 (승계·반환·상계·소멸 등)', 'text', { full: true }]];
    openModal(formHtml(`가맹금 · 보증금 — ${esc(s.name)}`, spec, s)); bindForm(spec, f => A.updateRecord('stores', id, f));
  };
  $('#bMemo').onclick = () => {
    const spec = [['internalMemo', '내부 메모', 'textarea', { full: true }]];
    openModal(formHtml(`내부 메모 — ${esc(s.name)}`, spec, s)); bindForm(spec, f => A.updateRecord('stores', id, f));
  };
  $('#bOwner').onclick = () => {
    const spec = [['date', '변경일 (새 점주 적용일)', 'date', { required: true }], ['owner', '새 계약점주', 'text', { required: true }], ['bizName', '사업자명의 (다를 때만)'], ['bizNo', '사업자번호'],
      ['reason', '변경 유형', 'select', { items: ['명의변경', '양도양수', '상속'] }], ['fee', '가맹비(원)', 'number'], ['deposit', '보증금(원)', 'number'],
      ['depositHandling', '보증금 처리', 'select', { items: ['승계', '신규납부', '면제'], blank: true }], ['note', '비고', 'textarea', { full: true }]];
    openModal(formHtml(`명의변경 — ${esc(s.name)}`, spec)); bindForm(spec, f => A.changeOwner(id, f));
  };
  $('#bSusp').onclick = () => {
    const spec = [['start', '휴점 시작일', 'date', { required: true }], ['end', '재개점일 (모르면 비움)', 'date'], ['reason', '사유', 'text', { full: true }],
      ['mode', '처리방식', 'select', { items: SUSPEND_MODES, hint: '차감: 휴점일수를 영업일수에서 뺌 / 기산일 재설정: 재개점일부터 영업일수 다시 계산' }]];
    openModal(formHtml(`휴점 등록 — ${esc(s.name)}`, spec)); bindForm(spec, f => A.addSuspension(id, f));
  };
  $('#bClose').onclick = () => {
    const spec = [['date', '폐점일 (영업 종료일)', 'date', { required: true }], ['-', '', 'sep'],
      ['endType', '종료 구분 (정보공개서)', 'select', { items: ['계약해지', '계약종료'], hint: '계약종료: 계약기간 만료 / 계약해지: 기간 중 해지·폐점' }], ['lastDealDate', '최종거래일', 'date'], ['unpaid', '최종 미수금(원)', 'number'], ['-', '', 'sep'],
      ['deposit', '보증금액(원)', 'number'], ['offsetDate', '상계일자', 'date'], ['offsetAmount', '상계금액(원)', 'number'], ['-', '', 'sep'],
      ['returnAmount', '반환금액(원)', 'number'], ['returnDate', '반환일자', 'date'], ['unpaidRemain', '잔여 미수금(원)', 'number'], ['-', '', 'sep'],
      ['reason', '폐점사유', 'text', { full: true }], ['note', '비고', 'textarea', { full: true }]];
    openModal(formHtml(`폐점 처리 — ${esc(s.name)}`, spec, { ...(s.closure || {}), date: s.closeDate }, s.closeDate ? '수정 저장' : '저장')); bindForm(spec, f => A.closeStore(id, f, today()));
  };
  if ($('#bClosure')) $('#bClosure').onclick = () => {
    const spec = [['endType', '종료 구분 (정보공개서)', 'select', { items: ['계약해지', '계약종료'], hint: '계약종료: 계약기간 만료 / 계약해지: 기간 중 해지·폐점' }], ['lastDealDate', '최종거래일', 'date'], ['unpaid', '최종 미수금(원)', 'number'], ['-', '', 'sep'],
      ['deposit', '보증금액(원)', 'number'], ['offsetDate', '상계일자', 'date'], ['offsetAmount', '상계금액(원)', 'number'], ['-', '', 'sep'],
      ['returnAmount', '반환금액(원)', 'number'], ['returnDate', '반환일자', 'date'], ['unpaidRemain', '잔여 미수금(원)', 'number'], ['-', '', 'sep'],
      ['reason', '폐점사유', 'text', { full: true }], ['note', '비고', 'textarea', { full: true }]];
    openModal(formHtml(`폐점 정산 수정 — ${esc(s.name)}`, spec, s.closure || {}, '수정 저장'));
    bindForm(spec, f => A.updateRecord('stores', id, { closure: { ...(s.closure || {}), ...f } }));
  };
  const supSpec = [['date', '지원일자', 'date', { required: true }], ['type', '구분', 'select', { items: SUPPORT_TYPES }], ['amount', '금액(원)', 'number'],
    ['item', '내용 (품목·수량 등)', 'text', { full: true }], ['note', '비고', 'textarea', { full: true }]];
  const saveSup = list => A.updateRecord('stores', id, { supports: list });
  $('#bSupAdd').onclick = () => {
    openModal(formHtml(`지원 이력 추가 — ${esc(s.name)}`, supSpec, { date: today() }));
    bindForm(supSpec, f => saveSup([...(s.supports || []), { id: 'sp' + Date.now().toString(36), ...f }]));
  };
  view.querySelectorAll('[data-sup-e]').forEach(b => b.onclick = () => {
    const x = (s.supports || []).find(y => y.id === b.dataset.supE);
    openModal(formHtml(`지원 이력 수정 — ${esc(s.name)}`, supSpec, x, '수정 저장'));
    bindForm(supSpec, f => saveSup((s.supports || []).map(y => y.id === x.id ? { ...y, ...f } : y)));
  });
  view.querySelectorAll('[data-sup-d]').forEach(b => b.onclick = async () => {
    if (!confirm('이 지원 이력을 삭제할까요? (변경 기록에는 남습니다)')) return;
    await saveSup((s.supports || []).filter(y => y.id !== b.dataset.supD)); toast('삭제되었습니다');
  });
  $('#bDelStore').onclick = async () => {
    if (A.storeHasSales(id)) { alert('매출 자료가 있는 점포는 삭제할 수 없습니다.\n영업을 끝낸 점포는 "폐점 처리"를 사용해 주세요.'); return; }
    const typed = prompt(`"${s.name}" 점포와 운영차수·변경이력·휴점이력을 모두 삭제합니다.\n(변경 기록에는 남습니다)\n\n확인하려면 점포명을 그대로 입력하세요.`);
    if (typed === null) return;
    if (typed.trim() !== s.name) { alert('점포명이 일치하지 않아 취소했습니다'); return; }
    try {
      const r = await A.deleteStore(id); location.hash = '#/list';
      setTimeout(() => toast(`점포 삭제 완료 · 매출시재: ${r.sijae}`), 400);
    } catch (err) { alert('삭제 실패: ' + (err.code || err.message)); }
  };
  $('#bRename').onclick = () => {
    const spec = [['newId', 'POS 매장코드', 'text', { required: true, hint: '매출시재 매장 목록의 코드도 함께 바뀝니다. 매출시재에 이미 같은 코드가 있으면 그 매장과 연결합니다' }]];
    openModal(formHtml(`매장코드 ${A.isTemp(s.id) ? '입력' : '변경'} — ${esc(s.name)} (현재 ${esc(s.id)})`, spec, {}, '저장'));
    bindForm(spec, async f => {
      f.newId = f.newId.trim();
      const r = await A.renameStoreId(id, f.newId); location.hash = '#/store/' + encodeURIComponent(f.newId);
      setTimeout(() => toast(r.sijae ? '매장코드 변경 · 매출시재에도 반영됨' : '통합관리 변경 완료 · 매출시재 반영 실패 → 점포 상세에서 다시 시도'), 400);
    });
  };
  const tenSpec = [['startDate', '시작일', 'date', { required: true }], ['startReason', '시작사유', 'select', { items: ['신규', '명의변경', '양도양수', '상속'] }], ['owner', '계약점주', 'text', { required: true }],
    ['bizName', '사업자명의 (다를 때만)'], ['bizNo', '사업자번호'], ['fee', '가맹비(원)', 'number'], ['deposit', '보증금(원)', 'number'],
    ['depositHandling', '보증금 처리', 'select', { items: ['신규납부', '승계', '면제', '반환', '상계', '소멸(특약)'], blank: true }], ['note', '비고', 'textarea', { full: true, hint: '종료일·종료사유·차수 번호는 자동으로 맞춰집니다' }]];
  $('#bTenAdd').onclick = () => {
    openModal(formHtml(`운영차수 추가 — ${esc(s.name)}`, tenSpec, { startReason: '명의변경' }));
    bindForm(tenSpec, f => A.addTenure(id, f));
  };
  view.querySelectorAll('[data-edit-t]').forEach(b => b.onclick = () => {
    const t = tens.find(x => x.id === b.dataset.editT);
    openModal(formHtml(`운영차수 수정 — ${t.seq}차`, tenSpec, t, '수정 저장')); bindForm(tenSpec, f => A.editTenure(id, t.id, f));
  });
  view.querySelectorAll('[data-del-t]').forEach(b => b.onclick = async () => {
    const t = tens.find(x => x.id === b.dataset.delT), isLast = t === tens[tens.length - 1];
    const prev = tens[tens.indexOf(t) - 1];
    if (!confirm(isLast ? `${t.seq}차(${t.owner}) 명의변경을 취소합니다.\n현 점주가 ${prev?.owner || '이전 점주'}(으)로 돌아가고, 해당 명의변경 변경이력도 삭제됩니다. 진행할까요?`
      : `${t.seq}차(${t.owner}, ${t.startDate}~) 차수를 삭제합니다.\n앞뒤 차수 날짜가 자동으로 다시 연결됩니다. 진행할까요?`)) return;
    try { await A.deleteTenure(id, t.id); toast(isLast ? '명의변경을 취소했습니다' : '삭제되었습니다'); } catch (err) { alert(err.message); }
  });
  view.querySelectorAll('[data-reopen]').forEach(b => b.onclick = () => {
    const x = sus.find(y => y.id === b.dataset.reopen);
    const spec = [['end', '재개점일', 'date', { required: true }]];
    openModal(formHtml('재개점 처리', spec)); bindForm(spec, f => A.endSuspension(x, f.end));
  });
  view.querySelectorAll('[data-del-s]').forEach(b => b.onclick = async () => { if (confirm('이 휴점 기록을 삭제할까요? (변경 기록에는 남습니다)')) { await A.deleteRecord('suspensions', b.dataset.delS); toast('삭제되었습니다'); } });
  view.querySelectorAll('[data-del-e]').forEach(b => b.onclick = async () => { if (confirm('이 변경이력을 삭제할까요? (변경 기록에는 남습니다)')) { await A.deleteRecord('events', b.dataset.delE); toast('삭제되었습니다'); } });
}

function editStoreForm(s) {
  const spec = [['name', '점포명', 'text', { required: true }],
    ['currentOwner', '현 점주', 'text', { hint: '누락·오타 정정용. 점주가 실제로 바뀐 경우는 "명의변경" 버튼 사용' }], ['bizName', '사업자명의 (다를 때만)'],
    ['address', '주소', 'text', { full: true }], ['region', '지역', 'select', { items: REGIONS, blank: true }],
    ['area', '면적(㎡)', 'number'], ['areaSource', '면적근거', 'select', { items: ['2025 정보공개서 목록', '영업신고증', '계약서', '추정', '변동관리 입력값'], blank: true }],
    ['firstContractDate', '최초계약일', 'date'], ['baseDate', '영업기산일', 'date', { hint: '보통 계약일. 휴점 후 재설정 시 자동 변경' }], ['baseDateNote', '기산일 근거'],
    ['openDate', '오픈일(내부)', 'date'], ['closeDate', '폐점일', 'date', { hint: '폐점 정산까지 입력하려면 "폐점 처리" 사용' }], ['status', '상태', 'select', { items: STATUSES }], ['storeType', '점포구분', 'select', { items: ['가맹점', '직영점'] }],
    ['disclosure', '공개구분', 'select', { items: DISCLOSURES }], ['excludeReason', '제외사유'], ['bizNo', '사업자번호'], ['_changeDate', '변경 적용일 (면적·상호·주소 변경 시)', 'date'],
    ['note', '비고', 'textarea', { full: true }]];
  openModal(formHtml(`기본정보 수정 — ${esc(s.name)}`, spec, s));
  bindForm(spec, f => {
    if (f.disclosure !== '공개' && !f.excludeReason) throw new Error('정보공개서 제외 시 사유를 입력하세요');
    if (!f._changeDate) delete f._changeDate;
    return A.updateStore(s.id, f);
  });
}

/* ---------- 엑셀 업로드 (초기 데이터) ---------- */
function renderImport() {
  view.innerHTML = `<div class="page-head"><div><h1>엑셀 업로드</h1><div class="sub">초기 데이터 일괄 등록</div></div></div>${bulkCardHtml()}<div class="card"><h2>점포 마스터 초기 데이터</h2>
    <p class="hint">"가맹점마스터_초기데이터.xlsx" 형식(시트: 점포 / 운영차수 / 변경이력 / 휴점이력)을 올립니다.<br>
    <b>이미 등록된 점포ID·차수ID는 건너뜁니다</b> (기존 데이터를 덮어쓰지 않음). 변경이력·휴점이력은 점포가 처음 등록될 때만 함께 올라갑니다.</p>
    <input type="file" id="file" accept=".xlsx,.xls" style="max-width:420px">
    <div id="preview" style="margin-top:14px"></div></div>
    <div class="card"><h2>가맹금 · 보증금 · 내부 메모 일괄 수정</h2>
    <p class="hint">양식을 내려받아 고친 뒤 올리면 점포별로 바뀐 칸만 저장됩니다. 빈 칸은 그대로 둡니다(지우려면 점포 상세에서 수정).</p>
    <button id="mtpl" class="btn">양식 다운로드 (현재 값 포함)</button> <label class="btn" style="margin:0">수정 파일 올리기<input id="mfile" type="file" accept=".xlsx,.xls" hidden></label> <span id="mprog" class="hint"></span></div>
    <div class="card"><h2>연간 매출 자료 (정보공개서 산정자료)</h2>
    <p class="hint">시트 "연간매출" (점포ID, 연도, 산정구분, 매출근거, 본부공급가액, POS매출1, POS매출2, 반영개월, 연간매출액, 출처). 같은 점포·연도가 있으면 새 값으로 바뀝니다.</p>
    <input type="file" id="afile" accept=".xlsx,.xls" style="max-width:420px"><p id="aprog" class="hint"></p></div>`;
  bindBulk(toast);
  const MCOLS = [['feeAmount', '가맹금', 'n'], ['feeDepositDate', '가맹금예치일자', 'd'], ['feeReceiveDate', '가맹금모계좌수령일자', 'd'], ['feeNote', '가맹금비고', 't'],
    ['depAmount', '보증금', 'n'], ['depDepositDate', '보증금예치일자', 'd'], ['depReceiveDate', '보증금모계좌수령일자', 'd'], ['depNote', '보증금비고', 't'], ['internalMemo', '내부메모', 't']];
  $('#mtpl').onclick = () => {
    const rows = [...state.stores].sort((a, b) => a.name.localeCompare(b.name, 'ko')).map(s => ({ 점포ID: s.id, 점포명: s.name, 상태: s.status, 현점주: s.currentOwner, ...Object.fromEntries(MCOLS.map(([k, l]) => [l, s[k] ?? ''])) }));
    const ws = XLSX.utils.json_to_sheet(rows); ws['!cols'] = [10, 16, 8, 10, 12, 13, 16, 24, 12, 13, 16, 24, 30].map(w => ({ wch: w }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, '가맹금보증금'); XLSX.writeFile(wb, `가맹금보증금_${today()}.xlsx`);
  };
  $('#mfile').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    const wb = XLSX.read(await file.arrayBuffer());
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: true });
    const byId = new Map(state.stores.map(s => [s.id, s]));
    const ops = [];
    for (const r of rows) {
      const s = byId.get(String(r['점포ID'] || '').trim()); if (!s) continue;
      const d = {};
      for (const [k, l, t] of MCOLS) {
        const v = r[l]; if (v === '' || v === null || v === undefined) continue;
        const nv = t === 'n' ? toNum(v) : t === 'd' ? toYMD(v) : String(v).trim();
        if (nv === null || nv === '' || nv === (s[k] ?? '')) continue;
        d[k] = nv;
      }
      if (Object.keys(d).length) ops.push({ col: 'stores', id: s.id, data: d });
    }
    if (!ops.length) { alert('바뀐 내용이 없습니다'); return; }
    if (!confirm(`${ops.length}개 점포의 가맹금·보증금·메모를 수정합니다. 진행할까요?`)) return;
    try { for (let i = 0; i < ops.length; i += 200) await commit(ops.slice(i, i + 200), '가맹금·보증금 일괄 수정'); $('#mprog').textContent = `완료 — ${ops.length}개 점포 수정`; toast('저장되었습니다'); }
    catch (err) { $('#mprog').textContent = '오류: ' + err.message; }
  });
  $('#afile').addEventListener('change', async e => {
    const file = e.target.files[0]; if (!file) return;
    const wb = XLSX.read(await file.arrayBuffer());
    const ws = wb.Sheets['연간매출'] || wb.Sheets[wb.SheetNames[0]];
    const ids = new Set(state.stores.map(s => s.id));
    const rows = XLSX.utils.sheet_to_json(ws, { defval: '', raw: true }).filter(r => r['점포ID'] && r['연도']);
    const bad = rows.filter(r => !ids.has(String(r['점포ID']).trim())).map(r => r['점포ID']);
    const out = rows.filter(r => ids.has(String(r['점포ID']).trim())).map(r => ({
      id: `${String(r['점포ID']).trim()}_${r['연도']}`, storeId: String(r['점포ID']).trim(), storeName: r['점포명'] || '', year: Number(r['연도']),
      category: r['산정구분'] || '', basis: r['매출근거'] || '', supply: toNum(r['본부공급가액']), pos1: toNum(r['POS매출1']), pos2: toNum(r['POS매출2']),
      months: toNum(r['반영개월']), annualSales: toNum(r['연간매출액']), source: r['출처'] || ''
    }));
    if (!confirm(`${out.length}건을 저장합니다.${bad.length ? `\n점포ID를 찾지 못한 행 ${bad.length}건: ${bad.slice(0, 10).join(', ')}` : ''}`)) return;
    try { await bulkUpsert('annualSales', out, '연간 매출 자료 업로드', (a, b) => $('#aprog').textContent = `저장 중 ${a}/${b}`); $('#aprog').textContent = `완료 — ${out.length}건 저장`; toast('연간 자료 저장 완료'); }
    catch (err) { $('#aprog').textContent = '오류: ' + err.message; }
  });
  $('#file').addEventListener('change', async e => {
    const file = e.target.files[0]; if (!file) return;
    const wb = XLSX.read(await file.arrayBuffer(), { cellDates: false });
    const sh = n => wb.Sheets[n] ? XLSX.utils.sheet_to_json(wb.Sheets[n], { defval: '', raw: true }) : [];
    const exist = new Set(state.stores.map(s => s.id));
    const stores = sh('점포').filter(r => r['점포ID']).map(r => ({
      id: String(r['점포ID']).trim(), name: r['점포명'], region: r['지역'] || sidoFromAddress(r['주소']), address: r['주소'], area: r2(toNum(r['면적'])),
      areaSource: r['면적근거'] === '입력 필요' ? '' : r['면적근거'], firstContractDate: toYMD(r['최초계약일']), baseDate: toYMD(r['영업기산일']),
      baseDateNote: r['기산일근거'] === '입력 필요' ? '' : r['기산일근거'], openDate: toYMD(r['오픈일']), closeDate: toYMD(r['폐점일']),
      status: r['상태'] || '영업', storeType: r['점포구분'] || '가맹점', disclosure: r['공개구분'] || '공개', excludeReason: r['제외사유'],
      currentOwner: r['현점주'], bizName: r['사업자명의'], bizNo: '', note: r['비고']
    }));
    const newIds = new Set(stores.filter(s => !exist.has(s.id)).map(s => s.id));
    const tenures = sh('운영차수').filter(r => r['점포ID']).map(r => ({
      id: String(r['차수ID']), storeId: String(r['점포ID']), seq: Number(r['차수']), owner: r['계약점주'], bizName: r['사업자명의'],
      startDate: toYMD(r['시작일']), endDate: toYMD(r['종료일']), startReason: r['시작사유'], endReason: r['종료사유'], note: ''
    }));
    const events = sh('변경이력').filter(r => r['점포ID'] && newIds.has(String(r['점포ID']))).map(r => ({
      id: 'imp-' + r['이력ID'], storeId: String(r['점포ID']), date: toYMD(r['일자']), type: r['유형'], before: String(r['변경전'] ?? ''), after: String(r['변경후'] ?? ''),
      amount: toNum(r['금액_원문']), note: [r['비고'], r['금액_원문'] && toNum(r['금액_원문']) === null ? `금액: ${r['금액_원문']}` : ''].filter(Boolean).join(' / '), source: r['출처']
    }));
    const susp = sh('휴점이력').filter(r => r['점포ID'] && newIds.has(String(r['점포ID']))).map((r, i) => ({
      id: `imp-s-${r['점포ID']}-${i}`, storeId: String(r['점포ID']), start: toYMD(r['휴점시작']), end: toYMD(r['재개점일']), reason: r['사유'], mode: r['처리방식']
    }));
    $('#preview').innerHTML = `<div class="stats">
      <div class="stat"><b>${stores.length}</b><span>점포 (신규 ${newIds.size})</span></div>
      <div class="stat"><b>${tenures.length}</b><span>운영차수</span></div>
      <div class="stat"><b>${events.length}</b><span>변경이력</span></div>
      <div class="stat"><b>${susp.length}</b><span>휴점이력</span></div></div>
      <button id="doImport" class="btn primary">업로드 실행</button> <span id="prog" class="muted"></span>`;
    $('#doImport').onclick = async () => {
      $('#doImport').disabled = true;
      try {
        const r1 = await bulkCreate('stores', stores, (a, b) => $('#prog').textContent = `점포 ${a}/${b}`);
        const r2 = await bulkCreate('tenures', tenures, (a, b) => $('#prog').textContent = `운영차수 ${a}/${b}`);
        const r3 = await bulkCreate('events', events);
        const r4 = await bulkCreate('suspensions', susp);
        $('#prog').textContent = `완료 — 점포 ${r1.added}건 추가(${r1.skipped}건 건너뜀), 운영차수 ${r2.added}건, 변경이력 ${r3.added}건, 휴점이력 ${r4.added}건`;
        toast('업로드 완료');
      } catch (err) { console.error(err); $('#prog').textContent = '오류: ' + err.message; $('#doImport').disabled = false; }
    };
  });
}

/* ---------- 변경 기록 ---------- */
async function renderAudit() {
  view.innerHTML = `<div class="page-head"><div><h1>변경 기록</h1><div class="sub">최근 100건 · 모든 저장과 삭제가 자동 기록되며, 이 기록은 수정하거나 삭제할 수 없습니다</div></div></div><div id="aud" class="card">불러오는 중…</div>`;
  try {
    const list = await recentAudit(100);
    const short = j => { if (!j) return ''; try { const o = JSON.parse(j); return Object.entries(o).filter(([k]) => !['createdAt', 'updatedAt'].includes(k)).slice(0, 6).map(([k, v]) => `${k}: ${typeof v === 'object' ? '…' : v}`).join(', '); } catch { return ''; } };
    $('#aud').innerHTML = `<div class="tbl-wrap"><table><thead><tr><th>일시</th><th>작업</th><th>구분</th><th>대상</th><th>사유</th><th>변경 후 (요약)</th></tr></thead><tbody>
      ${list.map(a => `<tr><td>${a.at?.toDate ? a.at.toDate().toLocaleString('ko-KR') : ''}</td><td>${esc(a.action)}</td><td>${esc(a.col)}</td><td>${esc(a.docId)}</td><td>${esc(a.reason)}${a.count ? ` (${a.count}건)` : ''}</td>
      <td style="white-space:normal;max-width:520px" class="hint">${esc(short(a.after))}</td></tr>`).join('')}</tbody></table></div>`;
  } catch (err) { $('#aud').textContent = '불러오기 실패: ' + err.message; }
}
