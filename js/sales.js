// 월 매출: POS 매출(공급가액·부가세·실매출액) 입력 + 매출시재 출고 공급액 연동 + 연간 자료(가맹거래사)
import { state, commit, bulkUpsert } from './db.js';
import { REGIONS, esc, fmt, toNum, today } from './util.js';
import { monthlySupply } from './sijae.js';

const $ = s => document.querySelector(s);
const ITEMS = {
  posSupply: { label: 'POS 공급가액', col: 'posMonthly', edit: true },
  posVat: { label: 'POS 부가세', col: 'posMonthly', edit: true },
  posActual: { label: 'POS 실매출액', col: 'posMonthly', edit: true },
  supply: { label: '본부 출고 공급가액 (매출시재)', col: 'supplyMonthly', edit: false }
};
const S = { y: new Date().getFullYear(), item: 'posSupply', q: '', region: '', tab: 'month' };
const months = y => Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`);
const key = (id, m) => `${id}_${m}`;
// 기초자료 일괄 업로드로 여러 달 합계를 한 달에 넣은 경우 (본부 출고 공급가액)
const MERGED = { 2026: { into: '2026-05', from: ['2026-01', '2026-02', '2026-03', '2026-04'], note: '2026년 1~5월 본부 출고 매출은 월별 자료가 없어, 1~5월 합계를 5월분으로 합산하여 기초자료로 업로드했습니다 (2026-12-04 일괄 업로드). 1~4월 칸은 비어 있고 5월 칸이 1~5월 합계입니다.' } };
let toastFn = () => {};

function activeStores(y) {
  const a = `${y}-01-01`, b = `${y}-12-31`;
  const q = S.q.toLowerCase();
  return state.stores.filter(s => (!s.firstContractDate || s.firstContractDate <= b) && !(s.closeDate && s.closeDate < a))
    .filter(s => !q || `${s.id} ${s.name} ${s.currentOwner}`.toLowerCase().includes(q))
    .filter(s => !S.region || s.region === S.region)
    .sort((x, y2) => x.name.localeCompare(y2.name, 'ko'));
}
function valMap(col, field) {
  const m = new Map();
  for (const d of state[col]) m.set(d.id, d[field]);
  return m;
}

export function renderSales(view, toast) {
  toastFn = toast || toastFn;
  const years = []; for (let y = new Date().getFullYear(); y >= 2024; y--) years.push(y);
  view.innerHTML = `
  <div class="page-head">
    <div><h1>월 매출</h1><div class="sub">POS 매출은 직접 입력(또는 엑셀 업로드), 본부 출고 공급가액은 매출시재에서 불러옵니다</div></div>
    <div class="acts no-print">
      <button id="s_tpl" class="btn">엑셀 양식 다운로드</button>
      <label class="btn" style="margin:0">엑셀 업로드<input id="s_up" type="file" accept=".xlsx,.xls" hidden></label>
      <button id="s_sync" class="btn primary">매출시재 공급액 불러오기</button>
    </div>
  </div>
  <div class="tabs no-print">
    <button data-st="month" class="${S.tab === 'month' ? 'on' : ''}">월별 입력</button>
    <button data-st="annual" class="${S.tab === 'annual' ? 'on' : ''}">연간 자료 (정보공개서 산정자료)</button>
  </div>
  <div class="ctrl no-print">
    <div><label>연도</label><select id="s_y">${years.map(y => `<option ${y === S.y ? 'selected' : ''}>${y}</option>`).join('')}</select></div>
    ${S.tab === 'month' ? `<div><label>항목</label><select id="s_item">${Object.entries(ITEMS).map(([k, v]) => `<option value="${k}" ${k === S.item ? 'selected' : ''}>${v.label}</option>`).join('')}</select></div>` : ''}
    <div><label>지역</label><select id="s_region"><option value="">전체</option>${REGIONS.map(r => `<option ${r === S.region ? 'selected' : ''}>${r}</option>`).join('')}</select></div>
    <div style="flex:1;min-width:200px"><label>검색</label><input id="s_q" value="${esc(S.q)}" placeholder="점포명 · 점포ID · 점주"></div>
  </div>
  <div id="s_msg"></div>
  <div id="s_body"></div>`;
  view.querySelectorAll('[data-st]').forEach(b => b.onclick = () => { S.tab = b.dataset.st; renderSales(view); });
  $('#s_y').onchange = e => { S.y = Number(e.target.value); renderSales(view); };
  if ($('#s_item')) $('#s_item').onchange = e => { S.item = e.target.value; body(); };
  $('#s_region').onchange = e => { S.region = e.target.value; body(); };
  $('#s_q').oninput = e => { S.q = e.target.value; body(); };
  $('#s_tpl').onclick = downloadTemplate;
  $('#s_up').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) uploadExcel(f); };
  $('#s_sync').onclick = syncDialog;
  body();
}

export function refreshSales() {
  const w = document.querySelector('#s_body .tbl-wrap'); const st = w ? [w.scrollTop, w.scrollLeft] : null; const wy = window.scrollY;
  body();
  const w2 = document.querySelector('#s_body .tbl-wrap'); if (w2 && st) { w2.scrollTop = st[0]; w2.scrollLeft = st[1]; } window.scrollTo(0, wy);
}

function body() {
  if (S.tab === 'annual') return annualBody();
  const el = $('#s_body'); if (!el) return;
  const it = ITEMS[S.item], ms = months(S.y), stores = activeStores(S.y);
  if (!state.ready[it.col]) { el.innerHTML = `<div class="card empty">데이터를 불러오지 못했습니다. Firestore 보안 규칙이 새 버전으로 게시되었는지 확인하세요.</div>`; return; }
  const vm = valMap(it.col, S.item);
  const mg = S.item === 'supply' ? MERGED[S.y] : null;
  const merged = m => mg && mg.from.includes(m), into = m => mg && mg.into === m;
  const colTot = ms.map(() => 0); let grand = 0;
  const rows = stores.map(s => {
    let rt = 0;
    const cells = ms.map((m, i) => {
      const v = vm.get(key(s.id, m));
      if (typeof v === 'number') { rt += v; colTot[i] += v; }
      return it.edit
        ? `<td class="num cell"><input class="mcell" data-id="${esc(s.id)}" data-m="${m}" value="${typeof v === 'number' ? fmt(v) : ''}"></td>`
        : merged(m) && typeof v !== 'number' ? `<td class="num muted" title="${esc(mg.note)}" style="font-size:11px">5월 합산</td>`
        : `<td class="num"${into(m) ? ` title="${esc(mg.note)}"` : ''}>${typeof v === 'number' ? fmt(v) : ''}${into(m) && typeof v === 'number' ? '<div class="muted" style="font-size:10px">1~5월 합계</div>' : ''}</td>`;
    }).join('');
    grand += rt;
    return `<tr><td class="id">${esc(s.id)}</td><td><a href="#/store/${encodeURIComponent(s.id)}"><b>${esc(s.name)}</b></a>${s.closeDate ? ` <span class="badge b-폐점">${esc(s.closeDate.slice(0, 7))} 폐점</span>` : ''}</td>${cells}<td class="num"><b>${rt ? fmt(rt) : ''}</b></td></tr>`;
  }).join('');
  const filled = stores.filter(s => ms.some(m => typeof vm.get(key(s.id, m)) === 'number')).length;
  el.innerHTML = `
  ${mg ? `<p class="note" style="border-color:#C8102E"><b>※ 기초자료 안내</b> ${esc(mg.note)}</p>` : ''}
  <p class="note">${it.label} · ${stores.length}개 점포 중 ${filled}곳 입력됨 ${it.edit ? '· 칸을 고친 뒤 다른 칸으로 이동하면 바로 저장됩니다 (금액은 원 단위)' : '· 매출시재 출고 내역 합계 (읽기 전용)'}</p>
  <div class="tbl-wrap"><table class="mgrid"><thead><tr><th>점포ID</th><th>점포명</th>${ms.map(m => `<th class="num">${Number(m.slice(5))}월${into(m) ? '<br><span style="font-weight:400;font-size:10px">(1~5월 합계)</span>' : ''}</th>`).join('')}<th class="num">합계</th></tr></thead>
  <tbody><tr class="total"><td></td><td>합계</td>${colTot.map((v, i) => `<td class="num">${v ? fmt(v) : merged(ms[i]) ? '<span class="muted" style="font-size:11px">5월 합산</span>' : ''}</td>`).join('')}<td class="num">${fmt(grand)}</td></tr>${rows}</tbody></table></div>`;
  if (it.edit) el.querySelectorAll('.mcell').forEach(inp => {
    inp.onfocus = () => { inp.dataset.old = inp.value; inp.value = inp.value.replace(/,/g, ''); inp.select(); };
    inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } };
    inp.onblur = async () => {
      const raw = inp.value.trim(); const v = raw === '' ? null : toNum(raw);
      if (raw !== '' && v === null) { inp.value = inp.dataset.old || ''; toastFn('숫자만 입력하세요'); return; }
      const oldV = toNum(inp.dataset.old || '');
      inp.value = v === null ? '' : fmt(v);
      if (v === oldV) return;
      const id = key(inp.dataset.id, inp.dataset.m);
      try { await commit([{ col: 'posMonthly', id, data: { storeId: inp.dataset.id, month: inp.dataset.m, [S.item]: v } }], `월 매출 입력 (${ITEMS[S.item].label})`); inp.classList.add('saved'); setTimeout(() => inp.classList.remove('saved'), 900); }
      catch (err) { alert('저장 실패: ' + err.message); inp.value = inp.dataset.old || ''; }
    };
  });
}

/* ---------- 연간 자료 ---------- */
function annualBody() {
  const el = $('#s_body'); if (!el) return;
  const list = state.annualSales.filter(a => a.year === S.y)
    .map(a => ({ ...a, s: state.stores.find(x => x.id === a.storeId) || {} }))
    .filter(a => !S.region || a.s.region === S.region)
    .filter(a => !S.q || `${a.storeId} ${a.s.name || a.storeName}`.toLowerCase().includes(S.q.toLowerCase()))
    .sort((a, b) => (a.s.name || '').localeCompare(b.s.name || '', 'ko'));
  if (!list.length) { el.innerHTML = `<div class="card empty">${S.y}년 연간 자료가 없습니다. 엑셀 업로드 메뉴에서 "연간 매출 자료"를 올리세요.</div>`; return; }
  const calc = list.filter(a => a.category === '산정');
  const avg = calc.length ? calc.reduce((t, a) => t + (a.annualSales || 0), 0) / calc.length : 0;
  el.innerHTML = `
  <div class="kpis" style="grid-template-columns:repeat(4,minmax(0,1fr))">
    <div class="kpi"><span>등록 점포</span><b>${list.length}</b></div>
    <div class="kpi"><span>산정 대상</span><b>${calc.length}</b><small>POS ${calc.filter(a => !String(a.basis).includes('추정')).length} · 추정 ${calc.filter(a => String(a.basis).includes('추정')).length}</small></div>
    <div class="kpi accent"><span>평균 연간 매출액 (참고)</span><b>${fmt(Math.round(avg / 1000))}천원</b><small>산정 대상 단순 평균</small></div>
    <div class="kpi"><span>출처</span><b style="font-size:15px">${esc(list[0].source || '')}</b></div>
  </div>
  <div class="tbl-wrap"><table><thead><tr><th>점포</th><th>지역</th><th>산정구분</th><th>매출근거</th><th class="num">본부 공급가액</th><th class="num">POS 매출 ①</th><th class="num">POS 매출 ②</th><th class="num">반영개월</th><th class="num">연간 매출액(최종)</th></tr></thead>
  <tbody>${list.map(a => `<tr><td><a href="#/store/${encodeURIComponent(a.storeId)}"><b>${esc(a.s.name || a.storeName)}</b></a> <span class="muted">${esc(a.storeId)}</span></td><td>${esc(a.s.region || '')}</td>
    <td>${a.category === '산정' ? '<span class="badge b-영업">산정</span>' : `<span class="badge">${esc(a.category)}</span>`}</td><td>${esc(a.basis)}</td>
    <td class="num">${fmt(a.supply)}</td><td class="num">${fmt(a.pos1)}</td><td class="num">${fmt(a.pos2 === null ? null : Math.round(a.pos2))}</td><td class="num">${a.months ?? ''}</td><td class="num"><b>${fmt(a.annualSales === null ? null : Math.round(a.annualSales))}</b></td></tr>`).join('')}</tbody></table></div>`;
}

/* ---------- 엑셀 양식 · 업로드 ---------- */
function downloadTemplate() {
  const pm = new Map(state.posMonthly.map(d => [d.id, d]));
  const rows = [];
  for (const s of activeStores(S.y)) for (const m of months(S.y)) {
    const d = pm.get(key(s.id, m)) || {};
    rows.push({ 점포ID: s.id, 점포명: s.name, 연월: m, POS공급가액: d.posSupply ?? '', POS부가세: d.posVat ?? '', POS실매출액: d.posActual ?? '' });
  }
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = [{ wch: 10 }, { wch: 18 }, { wch: 9 }, { wch: 14 }, { wch: 12 }, { wch: 14 }];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'POS월매출');
  XLSX.writeFile(wb, `POS월매출_${S.y}.xlsx`);
}

async function uploadExcel(file) {
  const wb = XLSX.read(await file.arrayBuffer());
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: true });
  const ids = new Set(state.stores.map(s => s.id));
  const out = [], bad = [];
  for (const r of rows) {
    const id = String(r['점포ID'] || '').trim(); let m = String(r['연월'] || '').trim();
    if (/^\d{4}\.\d{1,2}$/.test(m)) m = m.replace('.', '-');
    m = m.replace(/^(\d{4})-(\d)$/, '$1-0$2');
    if (!id && !m) continue;
    if (!ids.has(id) || !/^\d{4}-\d{2}$/.test(m)) { bad.push(`${id || '(빈 ID)'} ${m}`); continue; }
    const d = { id: key(id, m), storeId: id, month: m };
    let any = false;
    for (const [col, f] of [['POS공급가액', 'posSupply'], ['POS부가세', 'posVat'], ['POS실매출액', 'posActual']]) {
      if (r[col] === '' || r[col] === null || r[col] === undefined) continue;
      const v = toNum(r[col]); if (v === null) continue; d[f] = v; any = true;
    }
    if (any) out.push(d);
  }
  if (!out.length) { alert('올릴 값이 없습니다.' + (bad.length ? `\n확인 필요: ${bad.slice(0, 10).join(', ')}` : '')); return; }
  if (!confirm(`${out.length}건을 저장합니다. 같은 점포·같은 월에 이미 값이 있으면 엑셀 값으로 바뀝니다.${bad.length ? `\n\n건너뛴 행 ${bad.length}건: ${bad.slice(0, 8).join(', ')}` : ''}\n\n진행할까요?`)) return;
  try { await bulkUpsert('posMonthly', out, 'POS 월매출 엑셀 업로드', (a, b) => msg(`저장 중… ${a}/${b}`)); msg(''); toastFn(`${out.length}건 저장 완료`); }
  catch (err) { alert('저장 실패: ' + err.message); }
}

function msg(t) { const el = $('#s_msg'); if (el) el.innerHTML = t ? `<p class="note"><b>${esc(t)}</b></p>` : ''; }

/* ---------- 매출시재 연동 ---------- */
function syncDialog() {
  const ms = months(S.y).filter(m => m <= today().slice(0, 7));
  const html = `<h3>매출시재 공급액 불러오기</h3>
    <p class="hint">매출시재의 출고 내역을 점포별·월별로 합산해 저장합니다. 매출시재 데이터는 <b>읽기만</b> 하고 바꾸지 않습니다.</p>
    <div class="grid"><div><label>시작 월</label><select id="sy_a">${ms.map(m => `<option>${m}</option>`).join('')}</select></div>
    <div><label>종료 월</label><select id="sy_b">${ms.map((m, i) => `<option ${i === ms.length - 1 ? 'selected' : ''}>${m}</option>`).join('')}</select></div></div>
    <p id="sy_log" class="hint" style="margin-top:12px;white-space:pre-line"></p>
    <div class="actions"><button class="btn" onclick="closeModal()">닫기</button><button id="sy_go" class="btn primary">불러오기</button></div>`;
  $('#modalBody').innerHTML = html; $('#modal').classList.remove('hidden');
  $('#sy_go').onclick = async () => {
    const a = $('#sy_a').value, b = $('#sy_b').value;
    const list = ms.filter(m => m >= a && m <= b);
    const log = t => { $('#sy_log').textContent += t + '\n'; };
    $('#sy_go').disabled = true;
    const known = new Set(state.stores.map(s => s.id));
    try {
      for (const m of list) {
        log(`${m} 조회 중…`);
        const { stores, products, docs } = await monthlySupply(m);
        const prows = Object.entries(products).map(([code, v]) => ({ id: `${code.replace(/[\/#?]/g, '_')}_${m}`, productCode: code, productName: v.name, unit: v.unit, taxType: v.taxType, month: m,
          supply: Math.round(v.supply), vat: Math.round(v.vat), qty: v.qty, lines: v.lines, stores: v.stores, minPrice: v.minPrice, maxPrice: v.maxPrice }));
        await bulkUpsert('productMonthly', prows, `매출시재 품목별 출고 동기화 ${m}`);
        const rows = Object.entries(stores).map(([id, v]) => ({ id: key(id, m), storeId: id, month: m, supply: Math.round(v.supply), vat: Math.round(v.vat), total: Math.round(v.total), taxable: Math.round(v.taxable), exempt: Math.round(v.exempt), lines: v.lines, byProduct: v.byProduct, syncedAt: new Date().toISOString(), known: known.has(id) }));
        await bulkUpsert('supplyMonthly', rows, `매출시재 공급액 동기화 ${m}`);
        const unknown = rows.filter(r => !r.known).map(r => `${r.storeId}(${stores[r.storeId].name})`);
        log(`  → 출고 ${fmt(docs)}건, ${rows.length}개 점포 · ${prows.length}개 품목 저장${unknown.length ? ` · 마스터에 없는 코드: ${unknown.join(', ')}` : ''}`);
      }
      log('완료'); toastFn('매출시재 공급액 불러오기 완료');
    } catch (err) {
      console.error(err);
      log('오류: ' + (err.code || err.message) + (String(err.code).includes('permission') ? '\n매출시재 DB 읽기 권한이 없습니다. 안내에 따라 매출시재 보안 규칙을 확인하세요.' : ''));
    }
    $('#sy_go').disabled = false;
  };
}
