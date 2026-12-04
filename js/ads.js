// 5-4 광고분담금: 광고비 중 가맹점 부담분(기본 50%)을 기준기간 닭 공급액 비율로 나눔
import { state, commit } from './db.js';
import { REGIONS, esc, fmt, today, toNum } from './util.js';

const $ = s => document.querySelector(s);
let toastFn = () => {};
const won = v => (v === null || v === undefined || isNaN(v)) ? '-' : fmt(Math.round(v));
const arr = v => { try { return Array.isArray(v) ? v : JSON.parse(v || '[]'); } catch { return []; } };
const operatingAt = (s, d) => (!s.firstContractDate || s.firstContractDate <= d) && !(s.closeDate && s.closeDate <= d) && s.status !== '오픈예정';
const monthEnd = ym => { const [y, m] = ym.split('-').map(Number); return `${ym}-${new Date(Date.UTC(y, m, 0)).getUTCDate()}`; };
const UI = { tab: 'result', qp: '' };

function products(c) {
  const m = {};
  for (const r of state.productMonthly) {
    if (r.month < c.baseStart || r.month > c.baseEnd) continue;
    const o = m[r.productCode] || (m[r.productCode] = { code: r.productCode, name: r.productName, supply: 0 });
    o.supply += r.supply || 0;
  }
  return Object.values(m).sort((a, b) => b.supply - a.supply);
}

export function computeAd(c) {
  if (c.status === '확정' && c.confirmed) return { ...c.confirmed, locked: true };
  const prods = new Set(arr(c.products)), excluded = new Set(arr(c.excluded));
  const end = monthEnd(c.baseEnd);
  const cands = state.stores.filter(s => operatingAt(s, c.refDate || end) && (s.storeType || '가맹점') === '가맹점')
    .filter(s => c.scope !== '지역' || s.region === c.region);
  const base = new Map();
  for (const r of state.supplyMonthly) {
    if (r.month < c.baseStart || r.month > c.baseEnd || !r.byProduct) continue;
    let v = 0; for (const [k, a] of Object.entries(r.byProduct)) if (prods.has(k)) v += a;
    base.set(r.storeId, (base.get(r.storeId) || 0) + v);
  }
  const shareTotal = (Number(c.cost) || 0) * (1 - (Number(c.hqRatio) || 0) / 100);
  const rows = cands.map(s => ({ id: s.id, name: s.name, region: s.region, owner: s.currentOwner, base: base.get(s.id) || 0, part: !excluded.has(s.id) }));
  const sumBase = rows.filter(r => r.part).reduce((t, r) => t + r.base, 0);
  for (const r of rows) { r.ratio = r.part && sumBase ? r.base / sumBase : 0; r.amount = Math.round(shareTotal * r.ratio); }
  // 반올림 차이는 분담액이 가장 큰 점포에서 조정
  const diff = Math.round(shareTotal) - rows.reduce((t, r) => t + r.amount, 0);
  if (diff && rows.length) { const mx = rows.reduce((a, b) => b.amount > a.amount ? b : a); mx.amount += diff; }
  rows.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name, 'ko'));
  return { rows, sumBase, shareTotal, hqAmount: (Number(c.cost) || 0) - shareTotal, parts: rows.filter(r => r.part).length, noBase: rows.filter(r => r.part && !r.base).length, locked: false };
}

export function renderAds(view, toast) {
  toastFn = toast || toastFn;
  const list = [...state.adCampaigns].sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''));
  view.innerHTML = `
  <div class="page-head"><div><h1>광고분담금</h1><div class="sub">광고비의 가맹점 부담분(기본 50%)을 기준기간 닭 공급액(가맹본부 제공물품액) 비율로 나눕니다 · 지역 광고는 해당 지역 가맹점만</div></div>
    <div class="acts"><button id="a_new" class="btn primary">+ 새 광고·행사</button></div></div>
  ${list.length ? `<div class="tbl-wrap"><table><thead><tr><th>광고·행사</th><th>구분</th><th>기준기간</th><th class="num">총 광고비</th><th class="num">가맹점 부담 합계</th><th class="num">참여 점포</th><th>상태</th></tr></thead><tbody>
    ${list.map(c => { const r = computeAd(c); return `<tr class="click" data-id="${esc(c.id)}"><td><b>${esc(c.name)}</b></td><td>${esc(c.scope)}${c.scope === '지역' ? ' · ' + esc(c.region) : ''}</td><td>${esc(c.baseStart)} ~ ${esc(c.baseEnd)}</td>
      <td class="num">${won(c.cost)}</td><td class="num"><b>${won(r.shareTotal)}</b></td><td class="num">${r.parts}</td><td>${c.status === '확정' ? '<span class="badge b-영업">확정</span>' : '<span class="badge b-휴점">작성 중</span>'}</td></tr>`; }).join('')}</tbody></table></div>`
    : '<div class="card empty">등록된 광고·행사가 없습니다.</div>'}`;
  view.querySelectorAll('tr[data-id]').forEach(tr => tr.onclick = () => { location.hash = '#/ad/' + encodeURIComponent(tr.dataset.id); });
  $('#a_new').onclick = () => form();
}

function form(c) {
  const y = new Date().getFullYear(), pm = String(new Date().getMonth()).padStart(2, '0');
  const v = c || { name: '', scope: '전국', region: '', cost: '', hqRatio: 50, baseStart: `${y}-01`, baseEnd: `${y}-${pm === '00' ? '01' : pm}`, refDate: today(), note: '' };
  $('#modalBody').innerHTML = `<h3>${c ? '설정 수정' : '새 광고·행사'}</h3><form id="af"><div class="grid">
    <div class="full"><label>광고·행사명 *</label><input name="name" value="${esc(v.name)}" required placeholder="예: 2026 설 명절 TV 광고"></div>
    <div><label>구분</label><select name="scope">${['전국', '지역'].map(x => `<option ${x === v.scope ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
    <div><label>지역 (지역 광고일 때)</label><select name="region"><option value=""></option>${REGIONS.map(r => `<option ${r === v.region ? 'selected' : ''}>${r}</option>`).join('')}</select></div>
    <div><label>총 광고비(원, 부가세 제외) *</label><input name="cost" type="number" value="${esc(v.cost)}" required></div>
    <div><label>본사 부담 비율(%)</label><input name="hqRatio" type="number" value="${esc(v.hqRatio)}"><div class="hint">정보공개서 기준 50%</div></div>
    <div><label>분담 기준기간 시작 (YYYY-MM)</label><input name="baseStart" value="${esc(v.baseStart)}" pattern="\\d{4}-\\d{2}" required></div>
    <div><label>분담 기준기간 종료 (YYYY-MM)</label><input name="baseEnd" value="${esc(v.baseEnd)}" pattern="\\d{4}-\\d{2}" required></div>
    <div><label>대상 점포 기준일</label><input name="refDate" type="date" value="${esc(v.refDate)}"></div>
    <div class="full"><label>메모 (동의율, 공고일 등)</label><textarea name="note">${esc(v.note || '')}</textarea></div></div>
    <div class="actions"><button type="button" class="btn" onclick="closeModal()">취소</button><button class="btn primary">${c ? '저장' : '만들기'}</button></div></form>`;
  $('#modal').classList.remove('hidden');
  $('#af').onsubmit = async e => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); f.cost = toNum(f.cost); f.hqRatio = toNum(f.hqRatio) ?? 50;
    if (f.scope === '지역' && !f.region) { alert('지역을 고르세요'); return; }
    try {
      if (c) await commit([{ col: 'adCampaigns', id: c.id, data: f }], '광고분담 설정 수정');
      else {
        const id = 'ad-' + Date.now().toString(36);
        // 직전 산정에서 고른 닭 품목을 기본값으로
        const prev = [...state.adCampaigns].sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''))[0];
        await commit([{ col: 'adCampaigns', id, data: { ...f, products: prev?.products || '[]', excluded: '[]', status: '작성 중', createdAtIso: new Date().toISOString() } }], '광고분담 생성');
        location.hash = '#/ad/' + id;
      }
      $('#modal').classList.add('hidden'); toastFn('저장되었습니다');
    } catch (err) { alert('저장 실패: ' + err.message); }
  };
}

export function renderAd(view, id, toast) {
  toastFn = toast || toastFn;
  const c = state.adCampaigns.find(x => x.id === id);
  if (!c) { view.innerHTML = `<a class="crumb" href="#/ads">← 목록</a><div class="card empty">찾을 수 없습니다.</div>`; return; }
  const R = computeAd(c), L = R.locked;
  const prods = new Set(arr(c.products)), excluded = new Set(arr(c.excluded));
  const plist = products(c).filter(p => !UI.qp || `${p.code} ${p.name}`.toLowerCase().includes(UI.qp.toLowerCase()));
  view.innerHTML = `
  <a class="crumb no-print" href="#/ads">← 광고분담금 목록</a>
  <div class="page-head"><div><h1>${esc(c.name)} ${L ? '<span class="badge b-영업">확정 · 잠금</span>' : '<span class="badge b-휴점">작성 중</span>'}</h1>
    <div class="sub">${esc(c.scope)}${c.scope === '지역' ? ' · ' + esc(c.region) : ''} 광고 · 기준기간 ${esc(c.baseStart)} ~ ${esc(c.baseEnd)} · 본사 부담 ${c.hqRatio}%${c.note ? ' · ' + esc(c.note) : ''}</div></div>
    <div class="acts no-print">${L ? '' : '<button id="d_edit" class="btn">설정 수정</button>'}<button id="d_xls" class="btn">명세서 엑셀</button><button class="btn" onclick="window.print()">인쇄</button>
      ${L ? '' : '<button id="d_del" class="btn ghost danger">삭제</button><button id="d_ok" class="btn primary">확정 · 잠금</button>'}</div></div>
  <div class="kpis" style="grid-template-columns:repeat(5,minmax(0,1fr))">
    <div class="kpi"><span>총 광고비</span><b>${won(c.cost)}</b><small>원</small></div>
    <div class="kpi"><span>본사 부담</span><b>${won(R.hqAmount)}</b><small>원</small></div>
    <div class="kpi accent"><span>가맹점 부담 합계</span><b>${won(R.shareTotal)}</b><small>원</small></div>
    <div class="kpi"><span>참여 점포</span><b>${R.parts}</b><small>기준 공급액 없음 ${R.noBase}곳</small></div>
    <div class="kpi"><span>기준 닭 공급액 합계</span><b>${won(R.sumBase)}</b><small>원</small></div>
  </div>
  <div class="tabs no-print">${[['result', '점포별 분담액'], ['prod', `기준 품목 (닭) · ${prods.size}개 선택`]].map(([k, l]) => `<button data-at="${k}" class="${UI.tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
  ${UI.tab === 'result' ? `
  ${!prods.size ? '<div class="card empty">먼저 "기준 품목" 탭에서 닭 품목을 체크하세요.</div>' : ''}
  <div class="tbl-wrap"><table><thead><tr><th>점포</th><th>지역</th><th>점주</th><th class="num">기준 닭 공급액</th><th class="num">비율</th><th class="num">분담금(원)</th><th class="no-print">참여</th></tr></thead><tbody>
  <tr class="total"><td>합계</td><td></td><td></td><td class="num">${won(R.sumBase)}</td><td class="num">100%</td><td class="num">${won(R.shareTotal)}</td><td class="no-print"></td></tr>
  ${R.rows.map(r => `<tr><td><b>${esc(r.name)}</b> <span class="muted">${esc(r.id)}</span></td><td>${esc(r.region)}</td><td>${esc(r.owner)}</td><td class="num">${won(r.base)}</td><td class="num">${r.part ? (r.ratio * 100).toFixed(2) + '%' : '-'}</td><td class="num"><b>${r.part ? won(r.amount) : '불참'}</b></td>
    <td class="no-print">${L ? (r.part ? '✔' : '') : `<input type="checkbox" data-part="${esc(r.id)}" ${r.part ? 'checked' : ''} style="width:16px;height:16px">`}</td></tr>`).join('')}
  </tbody></table></div>` : `
  <div class="card"><h2>기준 품목 <span class="cnt">분담 기준이 되는 닭 품목을 체크하세요 (가맹본부 제공물품액)</span></h2>
    <div class="frow no-print" style="margin-bottom:10px"><div class="grow"><input id="d_qp" value="${esc(UI.qp)}" placeholder="품목명 검색 (예: 닭, 순살, 윙)"></div>${L ? '' : '<div class="auto"><button id="d_pall" class="btn small">보이는 품목 전체 선택</button> <button id="d_pnone" class="btn small ghost">해제</button></div>'}</div>
    <div class="tbl-wrap" style="max-height:60vh"><table><thead><tr><th></th><th>품목</th><th class="num">기준기간 출고 공급액</th></tr></thead><tbody>
    ${plist.map(p => `<tr><td>${L ? (prods.has(p.code) ? '✔' : '') : `<input type="checkbox" data-pr="${esc(p.code)}" ${prods.has(p.code) ? 'checked' : ''} style="width:16px;height:16px">`}</td><td><b>${esc(p.name)}</b> <span class="muted">${esc(p.code)}</span></td><td class="num">${won(p.supply)}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">기준기간 출고 자료가 없습니다. 월 매출에서 매출시재 공급액을 불러오세요.</td></tr>'}
    </tbody></table></div></div>`}`;
  view.querySelectorAll('[data-at]').forEach(b => b.onclick = () => { UI.tab = b.dataset.at; renderAd(view, id); });
  $('#d_xls').onclick = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['광고·행사', c.name], ['구분', c.scope + (c.scope === '지역' ? ' ' + c.region : '')], ['기준기간', `${c.baseStart} ~ ${c.baseEnd}`], ['총 광고비', c.cost], ['본사 부담 비율', `${c.hqRatio}%`], ['가맹점 부담 합계', Math.round(R.shareTotal)], ['산식', '가맹점 부담 합계 × (점포 기준 닭 공급액 ÷ 참여 점포 기준 닭 공급액 합계)']]), '요약');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(R.rows.map(r => ({ 점포ID: r.id, 점포명: r.name, 지역: r.region, 점주: r.owner, 기준닭공급액: Math.round(r.base), 비율: r.part ? r.ratio : '', 분담금: r.part ? r.amount : '불참' }))), '점포별 분담금');
    XLSX.writeFile(wb, `광고분담금_${c.name.replace(/[^\w가-힣-]/g, '_')}_${today()}.xlsx`);
  };
  if ($('#d_qp')) $('#d_qp').oninput = e => { UI.qp = e.target.value; const p = e.target.selectionStart; renderAd(view, id); const n = $('#d_qp'); n.focus(); n.setSelectionRange(p, p); };
  if (L) return;
  $('#d_edit').onclick = () => form(c);
  $('#d_del').onclick = async () => { if (confirm('삭제할까요? (변경 기록에는 남습니다)')) { await commit([{ col: 'adCampaigns', id, del: true }], '광고분담 삭제'); location.hash = '#/ads'; } };
  const saveP = () => commit([{ col: 'adCampaigns', id, data: { products: JSON.stringify([...prods]) } }], '광고분담 기준 품목');
  view.querySelectorAll('[data-pr]').forEach(cb => cb.onchange = () => { cb.checked ? prods.add(cb.dataset.pr) : prods.delete(cb.dataset.pr); saveP(); });
  if ($('#d_pall')) $('#d_pall').onclick = () => { plist.forEach(p => prods.add(p.code)); saveP(); };
  if ($('#d_pnone')) $('#d_pnone').onclick = () => { plist.forEach(p => prods.delete(p.code)); saveP(); };
  view.querySelectorAll('[data-part]').forEach(cb => cb.onchange = () => { cb.checked ? excluded.delete(cb.dataset.part) : excluded.add(cb.dataset.part); commit([{ col: 'adCampaigns', id, data: { excluded: JSON.stringify([...excluded]) } }], '광고분담 참여 점포'); });
  $('#d_ok').onclick = async () => {
    if (!prods.size) { alert('기준 품목을 먼저 선택하세요'); return; }
    if (!confirm(`가맹점 부담 합계 ${won(R.shareTotal)}원, 참여 ${R.parts}곳으로 확정합니다. 확정 후에는 수정할 수 없습니다.`)) return;
    await commit([{ col: 'adCampaigns', id, data: { status: '확정', confirmed: JSON.parse(JSON.stringify({ at: new Date().toLocaleString('ko-KR'), rows: R.rows, sumBase: R.sumBase, shareTotal: R.shareTotal, hqAmount: R.hqAmount, parts: R.parts, noBase: R.noBase })) } }], '광고분담 확정');
    toastFn('확정되었습니다');
  };
}
