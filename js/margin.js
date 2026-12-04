// 차액가맹금 · 공급가격: 산정 시 공급 품목(매출시재)과 구매 품목(매입관리)을 직접 체크해 계산
import { state, commit, bulkUpsert } from './db.js';
import { esc, fmt, today } from './util.js';
import { purchaseRows } from './myerp.js';
import { compute as computeRun } from './runs.js';

const $ = s => document.querySelector(s);
const won = v => (v === null || v === undefined || isNaN(v)) ? '-' : fmt(Math.round(v));
const chun = v => (v === null || v === undefined || isNaN(v)) ? '-' : fmt(Math.round(v / 1000));
let toastFn = () => {};
const UI = { tab: 'pick', qs: '', qp: '', onlySel: false };
const inPeriod = (m, run) => m >= run.startMonth && m <= run.endMonth;
const arr = v => { try { return Array.isArray(v) ? v : JSON.parse(v || '[]'); } catch { return []; } };

function salesProducts(run) {
  const m = {};
  for (const r of state.productMonthly) {
    if (!inPeriod(r.month, run)) continue;
    const o = m[r.productCode] || (m[r.productCode] = { code: r.productCode, name: r.productName, unit: r.unit, taxType: r.taxType, supply: 0, qty: 0, minPrice: null, maxPrice: null, months: 0 });
    o.supply += r.supply || 0; o.qty += r.qty || 0; o.months++; o.name = r.productName || o.name;
    if (r.minPrice !== null && r.minPrice !== undefined) o.minPrice = o.minPrice === null ? r.minPrice : Math.min(o.minPrice, r.minPrice);
    if (r.maxPrice !== null && r.maxPrice !== undefined) o.maxPrice = o.maxPrice === null ? r.maxPrice : Math.max(o.maxPrice, r.maxPrice);
  }
  return Object.values(m).sort((a, b) => b.supply - a.supply);
}
function purchaseItems(run) {
  const m = {};
  for (const r of state.purchaseMonthly) {
    if (!inPeriod(r.month, run)) continue;
    const o = m[r.itemKey] || (m[r.itemKey] = { key: r.itemKey, name: r.name, partner: r.partner, supply: 0, qty: 0, minPrice: null, maxPrice: null });
    o.supply += r.supply || 0; o.qty += r.qty || 0;
    if (r.minPrice !== null && r.minPrice !== undefined) o.minPrice = o.minPrice === null ? r.minPrice : Math.min(o.minPrice, r.minPrice);
    if (r.maxPrice !== null && r.maxPrice !== undefined) o.maxPrice = o.maxPrice === null ? r.maxPrice : Math.max(o.maxPrice, r.maxPrice);
  }
  return Object.values(m).sort((a, b) => b.supply - a.supply);
}

export function computeMargin(run) {
  if (run.status === '확정' && run.confirmed) return { ...run.confirmed, locked: true };
  const sp = salesProducts(run), pi = purchaseItems(run);
  const selS = new Set(arr(run.selSales)), selP = new Set(arr(run.selPurch));
  const sSum = sp.filter(x => selS.has(x.code)).reduce((t, x) => t + x.supply, 0);
  const pSum = pi.filter(x => selP.has(x.key)).reduce((t, x) => t + x.supply, 0);
  let n = Number(run.storeCount) || 0, avg = Number(run.avgSales) || 0, base = '직접 입력';
  if (run.baseRun) {
    const br = state.runs.find(r => r.id === run.baseRun);
    if (br) { const c = computeRun(br); n = c.res.total.n; avg = c.res.total.avg; base = `${br.name}${br.status === '확정' ? '' : ' (작성 중)'}`; }
  }
  const diff = sSum - pSum, per = n ? diff / n : null, ratio = per !== null && avg ? per / avg : null;
  // 공급가격 표: 선택된 공급 품목 중 공급액 상위 50%(누적)
  const chosen = sp.filter(x => selS.has(x.code));
  let cum = 0; const top = [];
  for (const x of chosen) { if (sSum && cum >= sSum * 0.5) break; top.push(x); cum += x.supply; }
  return { sp, pi, selS: [...selS], selP: [...selP], sSum, pSum, diff, n, avg, per, ratio, base, top, locked: false };
}

export function renderMarginList(view, toast) {
  toastFn = toast || toastFn;
  const list = [...state.marginRuns].sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''));
  const pm = state.productMonthly.map(r => r.month), um = state.purchaseMonthly.map(r => r.month);
  const span = a => a.length ? `${a.reduce((x, y) => x < y ? x : y)} ~ ${a.reduce((x, y) => x > y ? x : y)}` : '없음';
  view.innerHTML = `
  <div class="page-head"><div><h1>차액가맹금 · 공급가격</h1><div class="sub">산정할 때마다 공급 품목과 구매 품목을 직접 체크해 계산합니다</div></div>
    <div class="acts"><button id="m_pull" class="btn">매입관리 불러오기</button><button id="m_new" class="btn primary">+ 새 산정</button></div></div>
  <div class="kpis" style="grid-template-columns:repeat(2,minmax(0,1fr))">
    <div class="kpi"><span>매출시재 품목별 출고 자료</span><b style="font-size:18px">${span(pm)}</b><small>월 매출 → "매출시재 공급액 불러오기"로 갱신</small></div>
    <div class="kpi"><span>매입관리 구매 자료</span><b style="font-size:18px">${span(um)}</b><small>"매입관리 불러오기"로 갱신 (읽기 전용)</small></div>
  </div>
  <p id="m_msg" class="note"></p>
  ${list.length ? `<div class="tbl-wrap"><table><thead><tr><th>산정</th><th>기간</th><th class="num">공급 품목</th><th class="num">구매 품목</th><th class="num">차액 합계</th><th class="num">점포</th><th class="num">가맹점당(천원)</th><th class="num">매출 대비</th><th>상태</th></tr></thead><tbody>
    ${list.map(r => { const c = computeMargin(r); return `<tr class="click" data-id="${esc(r.id)}"><td><b>${esc(r.name)}</b></td><td>${esc(r.startMonth)} ~ ${esc(r.endMonth)}</td><td class="num">${c.selS.length}</td><td class="num">${c.selP.length}</td>
      <td class="num">${won(c.diff)}</td><td class="num">${c.n || '-'}</td><td class="num"><b>${chun(c.per)}</b></td><td class="num">${c.ratio === null ? '-' : (c.ratio * 100).toFixed(2) + '%'}</td>
      <td>${r.status === '확정' ? '<span class="badge b-영업">확정</span>' : '<span class="badge b-휴점">작성 중</span>'}</td></tr>`; }).join('')}</tbody></table></div>`
    : '<div class="card empty">아직 산정이 없습니다.</div>'}`;
  view.querySelectorAll('tr[data-id]').forEach(tr => tr.onclick = () => { location.hash = '#/margin/' + encodeURIComponent(tr.dataset.id); });
  $('#m_new').onclick = () => form();
  $('#m_pull').onclick = async () => {
    const b = $('#m_pull'); b.disabled = true; $('#m_msg').textContent = '매입관리 읽는 중…';
    try {
      const { rows, tx } = await purchaseRows();
      await bulkUpsert('purchaseMonthly', rows, '매입관리 구매 자료 동기화', (a, n) => $('#m_msg').textContent = `저장 중 ${a}/${n}`);
      $('#m_msg').textContent = `완료 — 거래 ${fmt(tx)}건을 품목·월별 ${fmt(rows.length)}건으로 집계해 저장했습니다`;
    } catch (err) { console.error(err); $('#m_msg').textContent = '오류: ' + (err.code || err.message); }
    b.disabled = false;
  };
}

function form(run) {
  const y = new Date().getFullYear();
  const v = run || { name: `${y}년 차액가맹금`, startMonth: `${y}-01`, endMonth: `${y}-12`, baseRun: '', storeCount: '', avgSales: '' };
  const runs = state.runs.filter(r => r.status === '확정').concat(state.runs.filter(r => r.status !== '확정'));
  $('#modalBody').innerHTML = `<h3>${run ? '설정 수정' : '새 차액가맹금 산정'}</h3><form id="mform2"><div class="grid">
    <div class="full"><label>이름 *</label><input name="name" value="${esc(v.name)}" required></div>
    <div><label>기간 시작 (YYYY-MM) *</label><input name="startMonth" value="${esc(v.startMonth)}" pattern="\\d{4}-\\d{2}" required></div>
    <div><label>기간 종료 (YYYY-MM) *</label><input name="endMonth" value="${esc(v.endMonth)}" pattern="\\d{4}-\\d{2}" required></div>
    <div class="full"><label>점포 수 · 평균매출액 기준</label><select name="baseRun"><option value="">직접 입력</option>${runs.map(r => `<option value="${esc(r.id)}" ${r.id === v.baseRun ? 'selected' : ''}>${esc(r.name)} (${r.status})</option>`).join('')}</select>
      <div class="hint">평균매출액 산정 회차를 고르면 그 회차의 산정 점포 수(6개월 이상 운영)와 평균매출액을 씁니다</div></div>
    <div><label>점포 수 (직접 입력 시)</label><input name="storeCount" type="number" value="${esc(v.storeCount)}"></div>
    <div><label>평균매출액(원) (직접 입력 시)</label><input name="avgSales" type="number" value="${esc(v.avgSales)}"></div>
  </div><div class="actions"><button type="button" class="btn" onclick="closeModal()">취소</button><button class="btn primary">${run ? '저장' : '만들기'}</button></div></form>`;
  $('#modal').classList.remove('hidden');
  $('#mform2').onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    if (f.startMonth > f.endMonth) { alert('기간이 올바르지 않습니다'); return; }
    try {
      if (run) await commit([{ col: 'marginRuns', id: run.id, data: f }], '차액가맹금 설정 수정');
      else { const id = 'mg-' + Date.now().toString(36); await commit([{ col: 'marginRuns', id, data: { ...f, selSales: '[]', selPurch: '[]', status: '작성 중', createdAtIso: new Date().toISOString() } }], '차액가맹금 산정 생성'); location.hash = '#/margin/' + id; }
      $('#modal').classList.add('hidden'); toastFn('저장되었습니다');
    } catch (err) { alert('저장 실패: ' + err.message); }
  };
}

export function renderMargin(view, id, toast) {
  toastFn = toast || toastFn;
  const run = state.marginRuns.find(r => r.id === id);
  if (!run) { view.innerHTML = `<a class="crumb" href="#/margin">← 목록</a><div class="card empty">산정을 찾을 수 없습니다.</div>`; return; }
  const c = computeMargin(run), L = c.locked;
  const selS = new Set(c.selS), selP = new Set(c.selP);
  const qs = UI.qs.toLowerCase(), qp = UI.qp.toLowerCase();
  const sp = c.sp.filter(x => (!qs || `${x.code} ${x.name}`.toLowerCase().includes(qs)) && (!UI.onlySel || selS.has(x.code)));
  const pi = c.pi.filter(x => (!qp || `${x.name} ${x.partner}`.toLowerCase().includes(qp)) && (!UI.onlySel || selP.has(x.key)));
  const box = (on, attr) => L ? (on ? '✔' : '') : `<input type="checkbox" ${attr} ${on ? 'checked' : ''} style="width:16px;height:16px">`;
  view.innerHTML = `
  <a class="crumb no-print" href="#/margin">← 차액가맹금 목록</a>
  <div class="page-head">
    <div><h1>${esc(run.name)} ${L ? '<span class="badge b-영업">확정 · 잠금</span>' : '<span class="badge b-휴점">작성 중</span>'}</h1>
      <div class="sub">기간 ${esc(run.startMonth)} ~ ${esc(run.endMonth)} · 점포 수·평균매출 기준: ${esc(c.base)}${L ? ` · 확정 ${esc(run.confirmed.at)}` : ''}</div></div>
    <div class="acts no-print">${L ? '' : '<button id="g_edit" class="btn">설정 수정</button>'}<button id="g_xls" class="btn">엑셀 다운로드</button><button class="btn" onclick="window.print()">인쇄</button>
      <button id="g_copy" class="btn ghost">복제</button>${L ? '' : '<button id="g_del" class="btn ghost danger">삭제</button><button id="g_ok" class="btn primary">확정 · 잠금</button>'}</div>
  </div>
  <div class="kpis">
    <div class="kpi"><span>선택 공급액 (매출시재)</span><b>${chun(c.sSum)}</b><small>천원 · ${c.selS.length}개 품목</small></div>
    <div class="kpi"><span>선택 구매액 (매입관리)</span><b>${chun(c.pSum)}</b><small>천원 · ${c.selP.length}개 품목</small></div>
    <div class="kpi"><span>차액 합계</span><b>${chun(c.diff)}</b><small>천원</small></div>
    <div class="kpi"><span>나눌 점포 수</span><b>${c.n || '-'}</b><small>6개월 이상 운영</small></div>
    <div class="kpi accent"><span>가맹점당 평균 차액가맹금</span><b>${chun(c.per)}천원</b><small>${won(c.per)}원</small></div>
    <div class="kpi"><span>평균매출액 대비</span><b>${c.ratio === null ? '-' : (c.ratio * 100).toFixed(2) + '%'}</b><small>평균매출 ${chun(c.avg)}천원</small></div>
  </div>
  <div class="tabs no-print">${[['pick', '품목 선택'], ['price', '공급가격 (상위 50%)']].map(([k, l]) => `<button data-mt="${k}" class="${UI.tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
  ${UI.tab === 'pick' ? `
  <div class="ctrl no-print"><label style="display:flex;gap:8px;align-items:center;margin:0"><input id="g_only" type="checkbox" style="width:16px;height:16px" ${UI.onlySel ? 'checked' : ''}>선택한 품목만 보기</label></div>
  <div class="detail-grid" style="grid-template-columns:1fr 1fr">
    <div class="card"><h2>공급 품목 (매출시재 출고) <span class="cnt">${c.sp.length}개 · 체크 ${c.selS.length}</span></h2>
      <div class="frow no-print" style="margin-bottom:10px"><div class="grow"><input id="g_qs" placeholder="품목코드 · 품목명 검색" value="${esc(UI.qs)}"></div>${L ? '' : '<div class="auto"><button id="g_sall" class="btn small">보이는 품목 전체 선택</button> <button id="g_snone" class="btn small ghost">해제</button></div>'}</div>
      <div class="tbl-wrap" style="max-height:60vh"><table><thead><tr><th></th><th>품목</th><th class="num">출고 공급액</th><th class="num">수량</th></tr></thead><tbody>
      ${sp.map(x => `<tr><td>${box(selS.has(x.code), `data-s="${esc(x.code)}"`)}</td><td><b>${esc(x.name)}</b> <span class="muted">${esc(x.code)}</span></td><td class="num">${won(x.supply)}</td><td class="num">${fmt(x.qty)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">기간 내 출고 자료가 없습니다. 월 매출에서 매출시재 공급액을 불러오세요.</td></tr>'}
      </tbody></table></div></div>
    <div class="card"><h2>구매 품목 (매입관리) <span class="cnt">${c.pi.length}개 · 체크 ${c.selP.length}</span></h2>
      <div class="frow no-print" style="margin-bottom:10px"><div class="grow"><input id="g_qp" placeholder="품목명 · 거래처 검색" value="${esc(UI.qp)}"></div>${L ? '' : '<div class="auto"><button id="g_pall" class="btn small">보이는 품목 전체 선택</button> <button id="g_pnone" class="btn small ghost">해제</button></div>'}</div>
      <div class="tbl-wrap" style="max-height:60vh"><table><thead><tr><th></th><th>품목</th><th>거래처</th><th class="num">구매 공급가액</th><th class="num">수량</th></tr></thead><tbody>
      ${pi.map(x => `<tr><td>${box(selP.has(x.key), `data-p="${esc(x.key)}"`)}</td><td><b>${esc(x.name)}</b></td><td>${esc(x.partner)}</td><td class="num">${won(x.supply)}</td><td class="num">${fmt(x.qty)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">기간 내 구매 자료가 없습니다. 목록 화면에서 "매입관리 불러오기"를 누르세요.</td></tr>'}
      </tbody></table></div></div>
  </div>` : `
  <div class="card"><h2>공급가격 현황 <span class="cnt">체크한 공급 품목 중 출고 공급액 누적 상위 50% · 정보공개서 Ⅴ-1</span></h2>
    <div class="tbl-wrap"><table><thead><tr><th>순위</th><th>품목</th><th>단위</th><th>과세</th><th class="num">출고 공급액</th><th class="num">비중</th><th class="num">단가 하한</th><th class="num">단가 상한</th></tr></thead><tbody>
    ${c.top.map((x, i) => `<tr><td>${i + 1}</td><td><b>${esc(x.name)}</b> <span class="muted">${esc(x.code)}</span></td><td>${esc(x.unit)}</td><td>${esc(x.taxType)}</td><td class="num">${won(x.supply)}</td><td class="num">${c.sSum ? (x.supply / c.sSum * 100).toFixed(1) + '%' : ''}</td><td class="num">${won(x.minPrice)}</td><td class="num">${won(x.maxPrice)}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">공급 품목을 먼저 체크하세요</td></tr>'}
    </tbody></table></div></div>`}
  <p class="note">산식: (체크한 공급 품목의 출고 공급액 − 체크한 구매 품목의 구매 공급가액) ÷ 점포 수. 모두 부가세 제외 금액입니다. 재고 시차(전년 구입분, 미공급분)로 오차가 생길 수 있습니다.</p>`;

  view.querySelectorAll('[data-mt]').forEach(b => b.onclick = () => { UI.tab = b.dataset.mt; renderMargin(view, id); });
  if ($('#g_only')) $('#g_only').onchange = e => { UI.onlySel = e.target.checked; renderMargin(view, id); };
  const keep = (sel, fn) => { const el = $(sel); if (!el) return; el.oninput = e => { fn(e.target.value); const pos = e.target.selectionStart; renderMargin(view, id); const n = $(sel); n.focus(); n.setSelectionRange(pos, pos); }; };
  keep('#g_qs', v => UI.qs = v); keep('#g_qp', v => UI.qp = v);
  $('#g_xls').onclick = () => exportMargin(run, c);
  $('#g_copy').onclick = async () => {
    const nid = 'mg-' + Date.now().toString(36); const { id: _i, confirmed, status, createdAt, updatedAt, ...rest } = run;
    await commit([{ col: 'marginRuns', id: nid, data: { ...rest, selSales: JSON.stringify(c.selS), selPurch: JSON.stringify(c.selP), name: run.name + ' (복제)', status: '작성 중', createdAtIso: new Date().toISOString() } }], '차액가맹금 복제');
    location.hash = '#/margin/' + nid;
  };
  if (L) return;
  $('#g_edit').onclick = () => form(run);
  $('#g_del').onclick = async () => { if (confirm('이 산정을 삭제할까요? (변경 기록에는 남습니다)')) { await commit([{ col: 'marginRuns', id, del: true }], '차액가맹금 삭제'); location.hash = '#/margin'; } };
  const save = async (s, p) => commit([{ col: 'marginRuns', id, data: { selSales: JSON.stringify([...s]), selPurch: JSON.stringify([...p]) } }], '차액가맹금 품목 선택');
  view.querySelectorAll('[data-s]').forEach(cb => cb.onchange = () => { cb.checked ? selS.add(cb.dataset.s) : selS.delete(cb.dataset.s); save(selS, selP); });
  view.querySelectorAll('[data-p]').forEach(cb => cb.onchange = () => { cb.checked ? selP.add(cb.dataset.p) : selP.delete(cb.dataset.p); save(selS, selP); });
  const bulk = (selId, set, list, keyF, on) => { const b = $(selId); if (b) b.onclick = () => { list.forEach(x => on ? set.add(keyF(x)) : set.delete(keyF(x))); save(selS, selP); }; };
  bulk('#g_sall', selS, sp, x => x.code, true); bulk('#g_snone', selS, sp, x => x.code, false);
  bulk('#g_pall', selP, pi, x => x.key, true); bulk('#g_pnone', selP, pi, x => x.key, false);
  $('#g_ok').onclick = async () => {
    if (!c.n) { alert('점포 수가 없습니다. 설정에서 기준 회차를 고르거나 점포 수를 입력하세요'); return; }
    if (!confirm(`확정하면 현재 결과(가맹점당 ${chun(c.per)}천원, 매출 대비 ${c.ratio === null ? '-' : (c.ratio * 100).toFixed(2) + '%'})와 선택 품목이 잠겨 보관됩니다.\n\n확정할까요?`)) return;
    const snap = { at: new Date().toLocaleString('ko-KR'), sp: c.sp, pi: c.pi, selS: c.selS, selP: c.selP, sSum: c.sSum, pSum: c.pSum, diff: c.diff, n: c.n, avg: c.avg, per: c.per, ratio: c.ratio, base: c.base, top: c.top };
    await commit([{ col: 'marginRuns', id, data: { status: '확정', confirmed: JSON.parse(JSON.stringify(snap)) } }], '차액가맹금 확정');
    toastFn('확정되었습니다');
  };
}

function exportMargin(run, c) {
  const wb = XLSX.utils.book_new();
  const selS = new Set(c.selS), selP = new Set(c.selP);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['산정', run.name], ['기간', `${run.startMonth} ~ ${run.endMonth}`], ['상태', run.status], ['확정일시', run.confirmed?.at || ''], ['점포 수·평균매출 기준', c.base], [],
    ['선택 공급액(원)', Math.round(c.sSum)], ['선택 구매액(원)', Math.round(c.pSum)], ['차액 합계(원)', Math.round(c.diff)], ['점포 수', c.n],
    ['가맹점당 평균 차액가맹금(원)', c.per === null ? '' : Math.round(c.per)], ['평균매출액(원)', Math.round(c.avg || 0)], ['평균매출액 대비 비율', c.ratio ?? ''], [],
    ['산식', '(체크한 공급 품목 출고 공급액 − 체크한 구매 품목 구매 공급가액) ÷ 점포 수, 부가세 제외']]), '요약');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(c.sp.map(x => ({ 반영: selS.has(x.code) ? 'O' : '', 품목코드: x.code, 품목명: x.name, 단위: x.unit, 과세: x.taxType, 출고공급액: Math.round(x.supply), 수량: x.qty, 단가하한: x.minPrice, 단가상한: x.maxPrice }))), '공급 품목');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(c.pi.map(x => ({ 반영: selP.has(x.key) ? 'O' : '', 품목명: x.name, 거래처: x.partner, 구매공급가액: Math.round(x.supply), 수량: x.qty, 단가하한: x.minPrice, 단가상한: x.maxPrice }))), '구매 품목');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(c.top.map((x, i) => ({ 순위: i + 1, 품목코드: x.code, 품목명: x.name, 단위: x.unit, 출고공급액: Math.round(x.supply), 비중: c.sSum ? x.supply / c.sSum : '', 단가하한: x.minPrice, 단가상한: x.maxPrice }))), '공급가격 상위50%');
  XLSX.writeFile(wb, `차액가맹금_${run.name.replace(/[^\w가-힣-]/g, '_')}_${today()}.xlsx`);
}
