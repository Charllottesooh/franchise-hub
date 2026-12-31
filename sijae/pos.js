// 가맹점 실제매출(OKPOS 엑셀) + 일일마감 보고
// - POS 자료는 통합관리 DB(twotwo-franchise, 본인 계정만 접근)에 날짜별 문서로 저장: posDaily / posItems / dailyClose
// - 출고·입금·미수금은 이 페이지에 이미 불러온 매출시재 자료(salesData/depData/storeData)를 읽기만 함
import { getApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, collection, doc, getDoc, getDocs, setDoc, addDoc, query, where, serverTimestamp }
  from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import * as C from './poscalc.js?v=20261231a';
import * as S from './storecalc.js?v=20261231a';

const { esc, won, num, addDays, dow, md } = C;
const $ = s => document.querySelector(s);
const auth = getAuth(getApp());
const db = getFirestore(getApp());

const M = { ready: null, stores: [], tenures: [], posMonthly: [], alias: {}, liquor: { add: [], remove: [] }, daily: new Map(), items: new Map(), closes: new Map() };
const V = { tab: 'date', from: '', to: '', q: '', noLiquor: true, rows: [] };
let D = '', lastReport = null, lastStores = null;

// 일일마감 보고 서버: 앱과 분리된 보고서 페이지를 만들고 카카오톡으로 보냄
const REPORT_URL = 'https://daily-closing-cui2vf7zcq-du.a.run.app';
async function callServer(path, body) {
  let r;
  try {
    r = await fetch(REPORT_URL + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken()}` }, body: JSON.stringify(body) });
  } catch { throw new Error('보고 서버에 연결하지 못했습니다. 서버 배포가 끝났는지 확인해주세요'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || `보고 서버 오류 ${r.status}`), { status: r.status });
  return d;
}
const yesterday = () => addDays(C.ymd(new Date()), -1);

/* ---------- 데이터 ---------- */
function init() {
  if (!M.ready) M.ready = (async () => {
    await new Promise(res => { const off = onAuthStateChanged(auth, u => { if (u) { off(); res(); } }); });
    const [st, tn, pm, al, lq] = await Promise.all([
      getDocs(collection(db, 'stores')), getDocs(collection(db, 'tenures')),
      getDocs(query(collection(db, 'posMonthly'), where('month', '>=', addDays(C.ymd(new Date()), -210).slice(0, 7)))),
      getDoc(doc(db, 'settings', 'posAlias')), getDoc(doc(db, 'settings', 'posLiquor'))]);
    M.stores = st.docs.map(d => ({ id: d.id, ...d.data() }));
    M.tenures = tn.docs.map(d => ({ id: d.id, ...d.data() }));
    M.posMonthly = pm.docs.map(d => d.data());
    M.alias = al.exists() ? (al.data().map || {}) : {};
    if (lq.exists()) M.liquor = { add: lq.data().add || [], remove: lq.data().remove || [] };
  })().catch(e => { M.ready = null; throw e; });
  return M.ready;
}
// 매출시재 자료(출고·입금)가 최신으로 불러와질 때까지 기다림
async function waitSijae() {
  for (let i = 0; i < 120; i++) {
    if (salesData.length && storeData.length && /반영|로드완료|오류|불일치/.test($('#fb-txt')?.textContent || '')) return;
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error('매출시재 자료를 불러오지 못했습니다. 새로고침(Ctrl+Shift+R) 후 다시 열어주세요');
}
async function loadRange(col, map, from, to) {
  const s = await getDocs(query(collection(db, col), where('date', '>=', from), where('date', '<=', to)));
  for (const k of [...map.keys()]) if (k >= from && k <= to) map.delete(k);
  s.docs.forEach(d => map.set(d.id, d.data()));
}
const audit = (col, docId, reason, count) => addDoc(collection(db, 'auditLog'),
  { at: serverTimestamp(), uid: auth.currentUser?.uid || '', col, action: 'pos-daily', reason, count: count || 0, docId });

/* ---------- 엑셀 업로드 ---------- */
async function upload(files, box, after) {
  box.innerHTML = '<div class="dr-note">파일을 읽는 중…</div>';
  try { await init(); } catch (e) { box.innerHTML = `<div class="dr-warn">자료를 불러오지 못했습니다: ${esc(e.message)}</div>`; return; }
  const out = [], unmatched = new Set(); let lastDate = '';
  for (const f of files) {
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
      const p = C.parseOkpos(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' }));
      if (p.kind === 'stores') {
        const stores = p.stores.map(s => ({ ...s, id: C.matchStore(s.name, M.stores, M.alias, p.date) }));
        stores.filter(s => !s.id).forEach(s => unmatched.add(s.name));
        const d = { date: p.date, stores, net: p.net, count: stores.length, file: f.name };
        await setDoc(doc(db, 'posDaily', p.date), { ...d, updatedAt: serverTimestamp() });
        M.daily.set(p.date, d);
        await audit('posDaily', p.date, '매장별 매출 업로드', stores.length);
        out.push(`<b>${p.date} (${dow(p.date)})</b> 매장별 매출 ${stores.length}곳 · ${won(p.net)}원 저장`);
      } else {
        const d = { date: p.date, items: p.items, net: p.net, count: p.items.length, file: f.name };
        await setDoc(doc(db, 'posItems', p.date), { ...d, updatedAt: serverTimestamp() });
        M.items.set(p.date, d);
        await audit('posItems', p.date, '상품별 매출 업로드', p.items.length);
        out.push(`<b>${p.date} (${dow(p.date)})</b> 상품별 매출 ${p.items.length}개 · ${won(p.net)}원 저장`);
      }
      if (p.date > lastDate) lastDate = p.date;
    } catch (e) { console.error(e); out.push(`<span class="dr-red"><b>${esc(f.name)}</b>: ${esc(e.message || e.code)}</span>`); }
  }
  box.innerHTML = `<div class="dr-note">${out.join('<br>')}</div>${unmatched.size ? aliasHtml([...unmatched]) : ''}`;
  bindAlias(box, after);
  if (after) await after(lastDate);
}
function aliasHtml(names) {
  const opts = [...M.stores].sort((a, b) => a.name.localeCompare(b.name, 'ko')).map(s => `<option value="${esc(s.id)}">${esc(s.name)} (${esc(s.id)}${s.closeDate ? ' · 폐점' : ''})</option>`).join('');
  return `<div class="dr-warn"><b>통합관리 점포와 이름이 다른 매장 ${names.length}곳</b> · 점포를 골라 저장하면 다음부터 자동으로 연결됩니다
    ${names.map(n => `<div class="dr-alias"><span>${esc(n)}</span><select data-alias="${esc(n)}"><option value="">점포 선택</option>${opts}</select></div>`).join('')}
    <button type="button" data-alias-save>연결 저장</button></div>`;
}
function bindAlias(box, after) {
  const b = box.querySelector('[data-alias-save]'); if (!b) return;
  b.onclick = async () => {
    const add = {}; box.querySelectorAll('[data-alias]').forEach(s => { if (s.value) add[C.nameKey(s.dataset.alias)] = s.value; });
    if (!Object.keys(add).length) { alert('연결할 점포를 선택해주세요.'); return; }
    b.disabled = true;
    try {
      M.alias = { ...M.alias, ...add };
      await setDoc(doc(db, 'settings', 'posAlias'), { map: M.alias, updatedAt: serverTimestamp() });
      for (const [date, d] of M.daily) {
        if (!d.stores.some(s => !s.id && add[C.nameKey(s.name)])) continue;
        const stores = d.stores.map(s => s.id ? s : { ...s, id: add[C.nameKey(s.name)] || '' });
        await setDoc(doc(db, 'posDaily', date), { stores }, { merge: true }); d.stores = stores;
      }
      box.innerHTML = '<div class="dr-note">점포 연결을 저장했습니다.</div>';
      if (after) await after('');
    } catch (e) { b.disabled = false; alert('저장 실패: ' + e.message); }
  };
}

/* ---------- 화면 1: 가맹점 실제매출 ---------- */
const TABS = { date: '날짜별', store: '매장별', cross: '매장×날짜', item: '항목(메뉴)별', pay: '결제수단별' };
async function showPos() {
  const el = $('#page-pos');
  if (!V.from) { V.to = yesterday(); V.from = V.to.slice(0, 8) + '01'; }
  el.innerHTML = `<div class="dr">
    <div class="filter-bar no-print">
      <input type="date" id="pv-from" value="${V.from}"><span>~</span><input type="date" id="pv-to" value="${V.to}">
      <input type="text" id="pv-q" placeholder="매장명 · 메뉴명 검색" value="${esc(V.q)}">
      <button class="search" id="pv-go">조회</button>
      <button id="pv-xl">엑셀 다운로드</button>
      <label class="dr-up">OKPOS 엑셀 업로드<input type="file" id="pv-file" accept=".xlsx,.xls" multiple hidden></label>
    </div>
    <div class="dr-hint no-print">OKPOS의 <b>매장별매출분석</b>과 <b>상품 ABC 분석</b>(매장 전체)을 <b>하루 단위로</b> 받아 올리세요. 여러 날짜 파일을 한 번에 선택할 수 있고, 같은 날짜는 새 파일로 바뀝니다.</div>
    <div id="pv-msg"></div>
    <div class="dr-tabs no-print">${Object.entries(TABS).map(([k, v]) => `<button data-t="${k}" class="${k === V.tab ? 'on' : ''}">${v}</button>`).join('')}
      <label id="pv-lqw"><input type="checkbox" id="pv-lq" ${V.noLiquor ? 'checked' : ''}> 주류·음료 제외</label></div>
    <div id="pv-body"></div></div>`;
  $('#pv-go').onclick = posLoad;
  $('#pv-q').onkeydown = e => { if (e.key === 'Enter') posLoad(); };
  $('#pv-xl').onclick = posExcel;
  $('#pv-lq').onchange = e => { V.noLiquor = e.target.checked; posBody(); };
  $('#pv-file').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) upload(f, $('#pv-msg'), async d => {
    if (d && (d < V.from || d > V.to)) { if (d < V.from) V.from = d; else V.to = d; $('#pv-from').value = V.from; $('#pv-to').value = V.to; }
    await posLoad(); }); };
  el.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { V.tab = b.dataset.t; el.querySelectorAll('[data-t]').forEach(x => x.classList.toggle('on', x === b)); posLoad(); });
  await posLoad();
}
async function posLoad() {
  V.from = $('#pv-from').value; V.to = $('#pv-to').value; V.q = $('#pv-q').value.trim();
  if (!V.from || !V.to || V.from > V.to) { $('#pv-body').innerHTML = '<div class="dr-warn">조회 기간을 확인해주세요.</div>'; return; }
  $('#pv-body').innerHTML = '<div class="dr-hint">불러오는 중…</div>';
  try {
    await init();
    await loadRange('posDaily', M.daily, V.from, V.to);
    if (V.tab === 'item') await loadRange('posItems', M.items, V.from, V.to);
    posBody();
  } catch (e) { console.error(e); $('#pv-body').innerHTML = `<div class="dr-warn">불러오지 못했습니다: ${esc(e.code || e.message)}</div>`; }
}
const inRange = map => [...map.values()].filter(d => d.date >= V.from && d.date <= V.to).sort((a, b) => a.date.localeCompare(b.date));
function posBody() {
  const el = $('#pv-body'); if (!el) return;
  $('#pv-lqw').style.display = V.tab === 'item' ? '' : 'none';
  const q = C.squash(V.q), hit = s => !q || C.squash(s).includes(q);
  const name = s => (M.stores.find(x => x.id === s.id)?.name) || C.shortName(s.name);
  const days = inRange(M.daily); let head = [], rows = [], foot = null, note = '';
  if (V.tab === 'item') {
    const idays = inRange(M.items);
    const all = C.mergeItems(idays.flatMap(d => d.items), M.liquor);
    const list = all.filter(i => hit(i.name) && !(V.noLiquor && i.kind));
    const t = list.reduce((a, i) => a + i.net, 0);
    head = ['순위', '메뉴', '수량', '실매출', '비중(%)', '분류'];
    rows = list.map((i, k) => [k + 1, i.name, i.qty, i.net, t ? +(i.net / t * 100).toFixed(1) : 0, i.kind]);
    foot = ['', `합계 ${list.length}개`, list.reduce((a, i) => a + i.qty, 0), t, '', ''];
    note = `등록된 날짜 ${idays.length}일 · 이름이 같은 메뉴는 코드가 달라도 합산 · 잘못 분류된 항목은 오른쪽 칸을 눌러 바꿀 수 있습니다`;
  } else if (V.tab === 'date') {
    const map = new Map(days.map(d => [d.date, d]));
    head = ['날짜', '요일', '매장수', '총매출', '할인', '실매출', '공급가액', '부가세', '영수건수', '건단가'];
    for (let d = V.to; d >= V.from; d = addDays(d, -1)) {
      const x = map.get(d);
      if (!x) { if (!q && d <= yesterday()) rows.push([d, dow(d), '미등록', '', '', '', '', '', '', '']); continue; }
      const s = C.sumStores(x.stores.filter(r => hit(name(r))));
      if (q && !s.n) continue;
      rows.push([d, dow(d), s.n, s.gross, s.disc, s.net, s.supply, s.vat, s.cnt, s.cnt ? Math.round(s.net / s.cnt) : 0]);
      if (rows.length > 800) break;
    }
    const s = C.sumStores(days.flatMap(d => d.stores).filter(r => hit(name(r))));
    foot = ['합계', '', '', s.gross, s.disc, s.net, s.supply, s.vat, s.cnt, s.cnt ? Math.round(s.net / s.cnt) : 0];
    note = `등록된 날짜 ${days.length}일`;
  } else {
    const by = new Map();
    for (const d of days) for (const s of d.stores) {
      if (!hit(name(s))) continue;
      const k = s.id || s.name; const o = by.get(k) || { id: s.id, name: name(s), list: [], byDate: {} };
      o.list.push(s); o.byDate[d.date] = s.net; by.set(k, o);
    }
    const list = [...by.values()].map(o => ({ ...o, s: C.sumStores(o.list) })).sort((a, b) => b.s.net - a.s.net);
    const T = C.sumStores(list.flatMap(o => o.list));
    if (V.tab === 'store') {
      head = ['순위', '매장코드', '매장명', '영업일수', '총매출', '할인', '실매출', '일평균', '영수건수', '건단가', '비중(%)'];
      rows = list.map((o, i) => [i + 1, o.id || '미연결', o.name, o.list.length, o.s.gross, o.s.disc, o.s.net, Math.round(o.s.net / o.list.length), o.s.cnt, o.s.cnt ? Math.round(o.s.net / o.s.cnt) : 0, T.net ? +(o.s.net / T.net * 100).toFixed(1) : 0]);
      foot = ['', '', `합계 ${list.length}곳`, '', T.gross, T.disc, T.net, '', T.cnt, T.cnt ? Math.round(T.net / T.cnt) : 0, ''];
    } else if (V.tab === 'cross') {
      const ds = days.map(d => d.date);
      head = ['매장명', '합계', ...ds.map(d => `${md(d)}(${dow(d)})`)];
      rows = list.map(o => [o.name, o.s.net, ...ds.map(d => o.byDate[d] ?? '')]);
      foot = ['합계', T.net, ...ds.map(d => list.reduce((a, o) => a + (o.byDate[d] || 0), 0))];
    } else {
      const ks = Object.keys(C.PAY).filter(k => list.some(o => o.list.some(s => s.pay?.[k])));
      const p = (l, k) => l.reduce((a, s) => a + (s.pay?.[k] || 0), 0);
      head = ['매장명', '실매출', ...ks.map(k => C.PAY[k])];
      rows = list.map(o => [o.name, o.s.net, ...ks.map(k => p(o.list, k))]);
      foot = ['합계', T.net, ...ks.map(k => p(list.flatMap(o => o.list), k))];
    }
    note = `등록된 날짜 ${days.length}일 · 배달매출은 집계되지 않습니다`;
  }
  V.rows = [head, ...rows, ...(foot ? [foot] : [])];
  const cell = (v, i) => typeof v === 'number' ? `<td class="num">${head[i].includes('%') ? v.toFixed(1) : num(v)}</td>`
    : `<td class="${v === '미등록' ? 'dr-red' : ''}">${esc(v)}</td>`;
  const isNum = i => rows.some(r => typeof r[i] === 'number');
  el.innerHTML = `<div class="dr-hint">${note}</div>${rows.length ? `<div class="dr-scroll"><table class="dr-t"><thead><tr>${head.map((h, i) => `<th class="${isNum(i) ? 'num' : ''}">${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${r.map((v, i) => V.tab === 'item' && i === 5 ? `<td><button type="button" class="dr-lq ${v ? 'on' : ''}" data-lq="${esc(r[1])}" data-on="${v ? 1 : ''}">${v || '메뉴 (제외하기)'}</button></td>` : cell(v, i)).join('')}</tr>`).join('')}
    <tr class="dr-sum">${foot.map(cell).join('')}</tr></tbody></table></div>` : '<div class="dr-empty">조회된 자료가 없습니다. OKPOS 엑셀을 먼저 업로드해주세요.</div>'}`;
  el.querySelectorAll('[data-lq]').forEach(b => b.onclick = () => toggleLiquor(b.dataset.lq, !b.dataset.on));
}
async function toggleLiquor(name, on) {
  const k = C.squash(name), L = { add: M.liquor.add.filter(x => x !== k), remove: M.liquor.remove.filter(x => x !== k) };
  if (on !== !!C.itemKind(name)) L[on ? 'add' : 'remove'].push(k);
  try { await setDoc(doc(db, 'settings', 'posLiquor'), { ...L, updatedAt: serverTimestamp() }); M.liquor = L; posBody(); }
  catch (e) { alert('저장 실패: ' + e.message); }
}
function saveXlsx(sheets, file) {
  const wb = XLSX.utils.book_new();
  for (const [n, rows] of sheets) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), n);
  XLSX.writeFile(wb, file);
}
function posExcel() { if (V.rows.length < 2) { alert('조회된 자료가 없습니다.'); return; } saveXlsx([[TABS[V.tab].replace(/[^가-힣]/g, ''), V.rows]], `실제매출_${TABS[V.tab].replace(/[^가-힣]/g, '')}_${V.from}_${V.to}.xlsx`); }

/* ---------- 화면 2: 일일마감 보고 ---------- */
async function showDaily() {
  if (!D) D = yesterday();
  $('#page-daily').innerHTML = `<div class="dr">
    <div class="filter-bar no-print">
      <button id="dl-prev" aria-label="이전 날짜">◀</button><input type="date" id="dl-date" value="${D}"><button id="dl-next" aria-label="다음 날짜">▶</button>
      <label class="dr-up">OKPOS 엑셀 업로드<input type="file" id="dl-file" accept=".xlsx,.xls" multiple hidden></label>
      <button id="dl-re">새로고침</button><button id="dl-print">인쇄</button><button id="dl-xl">엑셀 다운로드</button>
    </div>
    <div id="dl-msg"></div><div id="dl-check" class="no-print"></div><div id="dl-body"></div></div>`;
  const go = d => { D = d; $('#dl-date').value = d; $('#dl-msg').innerHTML = ''; dailyLoad(); };
  $('#dl-prev').onclick = () => go(addDays(D, -1)); $('#dl-next').onclick = () => go(addDays(D, 1));
  $('#dl-date').onchange = e => { if (e.target.value) go(e.target.value); };
  $('#dl-re').onclick = async e => { e.target.disabled = true; try { await loadFromFirebase(); await dailyLoad(); } finally { e.target.disabled = false; } };
  $('#dl-print').onclick = printReport; $('#dl-xl').onclick = reportExcel;
  $('#dl-file').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) upload(f, $('#dl-msg'), async d => { if (d) { D = d; $('#dl-date').value = d; } await dailyLoad(); }); };
  await dailyLoad();
}
async function dailyLoad() {
  const at = D; $('#dl-body').innerHTML = '<div class="dr-hint">불러오는 중…</div>'; $('#dl-check').innerHTML = '';
  try {
    await Promise.all([init(), waitSijae()]);
    const [, , c] = await Promise.all([loadRange('posDaily', M.daily, addDays(D, -35), D), loadRange('posItems', M.items, D, D), getDoc(doc(db, 'dailyClose', D))]);
    if (at !== D) return;
    if (c.exists()) M.closes.set(D, c.data()); else M.closes.delete(D);
  } catch (e) { console.error(e); $('#dl-body').innerHTML = `<div class="dr-warn">불러오지 못했습니다: ${esc(e.code || e.message)}</div>`; return; }
  const r = lastReport = C.buildReport({ date: D, stores: M.stores, posMonthly: M.posMonthly, daily: M.daily, items: M.items.get(D), liquor: M.liquor, sales: salesData, deps: depData, sijaeStores: storeData });
  lastStores = S.buildStores({ date: D, stores: M.stores, tenures: M.tenures });
  renderCheck(r); $('#dl-body').innerHTML = `<div class="dr-part no-print">카드 1 · 매출</div>${C.reportHtml(r)}<div class="dr-part no-print">카드 2 · 가맹점수</div>${S.storesHtml(lastStores)}`;
}
function renderCheck(r) {
  const c = M.closes.get(D), sig = C.signature(r), pend = readPending().length;
  const item = (ok, t, s) => `<div class="dr-ck ${ok ? 'ok' : 'no'}"><b>${ok ? '✓' : '!'} ${t}</b><span>${s}</span></div>`;
  const warns = [...r.warnings]; if (lastStores && !lastStores.check) warns.push('가맹점수 합계가 맞지 않습니다. 통합관리에서 계약일이나 폐점일이 빠진 점포를 확인해주세요'); if (pend) warns.push(`매출시재에 아직 저장되지 않은 자료가 ${pend}건 있습니다. 상단의 "미반영분 재전송"을 눌러주세요.`);
  const state = !c ? '<span class="dr-red">마감 전</span>' : c.sig === sig ? `<span class="dr-blue">마감 완료</span>` : '<span class="dr-red">마감 후 자료가 바뀌었습니다. 다시 마감해주세요</span>';
  const live = c?.shareUrl && c.shareUntil > Date.now();
  $('#dl-check').innerHTML = `<div class="dr-cks">
    ${item(r.pos.has, '매장 매출', r.pos.has ? `${r.pos.sum.n}곳 · ${won(r.pos.sum.net)}원` : '엑셀을 올려주세요')}
    ${item(r.items.has, '상품별 매출', r.items.has ? `${r.items.count}개 · ${won(r.items.net)}원` : '엑셀을 올려주세요')}
    ${item(r.ship.lines > 0, '출고', r.ship.lines ? `${r.ship.lines}건 · ${won(r.ship.total)}원` : '입력된 출고가 없습니다')}
    ${item(r.dep.count > 0, '입금', r.dep.count ? `${r.dep.count}건 · ${won(r.dep.total)}원` : '입력된 입금이 없습니다')}</div>
    ${warns.length ? `<div class="dr-warn"><b>확인할 내용</b>${warns.map(w => `<div>· ${esc(w)}</div>`).join('')}</div>` : ''}
    <div class="dr-close"><span>${D} (${dow(D)}) ${state}</span><div>
      <label>보고 페이지 유효기간 <select id="dl-days"><option value="7">7일</option><option value="15" ${c?.shareDays === 15 ? 'selected' : ''}>15일</option></select></label>
      <button type="button" class="sub" id="dl-save">저장만</button><button type="button" id="dl-close">${c ? '다시 마감하고 카톡 보내기' : '마감하고 카톡 보내기'}</button></div></div>
    ${live ? `<div class="dr-note dr-share"><span><b>보고 페이지</b> ${C.md(C.ymd(new Date(c.shareUntil)))}까지 열립니다 · <a href="${esc(c.shareUrl)}" target="_blank" rel="noopener">매출 열기</a>${c.shareUrlStores ? ` · <a href="${esc(c.shareUrlStores)}" target="_blank" rel="noopener">가맹점수 열기</a>` : ''}</span><span><button type="button" class="sub" data-copy="${esc(c.shareUrl)}">매출 주소 복사</button>${c.shareUrlStores ? `<button type="button" class="sub" data-copy="${esc(c.shareUrlStores)}">가맹점수 주소 복사</button>` : ''}<button type="button" class="sub" id="dl-stop">지금 닫기</button></span></div>` : ''}<div id="dl-send" aria-live="polite"></div>`;
  const run = async (e, send) => {
    const miss = [!r.pos.has && '매장 매출', !r.items.has && '상품별 매출', !r.ship.lines && '출고', !r.dep.count && '입금'].filter(Boolean);
    if (miss.length && !confirm(`${miss.join(', ')} 자료가 없습니다.\n없는 날이 맞으면 확인을 눌러 마감하세요.`)) return;
    const at = D, sr = lastStores, days = Number($('#dl-days').value), btns = [$('#dl-save'), $('#dl-close')]; btns.forEach(b => b.disabled = true);
    const say = (t, bad) => { const m = $('#dl-send'); if (m && D === at) m.innerHTML = `<div class="${bad ? 'dr-warn' : 'dr-note'}">${esc(t)}</div>`; };
    try {
      const data = { date: at, sig, posNet: r.pos.sum.net, posStores: r.pos.sum.n, ship: r.ship.total, dep: r.dep.total, ar: r.ar.total, json: JSON.stringify(r) };
      await setDoc(doc(db, 'dailyClose', at), { ...data, closedAt: serverTimestamp() }, { merge: true }); M.closes.set(at, { ...c, ...data });
      await audit('dailyClose', at, c ? '일일마감 다시 저장' : '일일마감 저장', 1);
      if (!send) { if (D === at) { renderCheck(r); say('마감을 저장했습니다. 카카오톡은 보내지 않았습니다.'); } return; }
      say('보고 페이지를 만들고 카카오톡으로 보내는 중…');
      const css = await fetch(new URL('pos.css?v=20261231a', import.meta.url)).then(x => x.ok ? x.text() : '').catch(() => '');
      const sales = { html: C.reportHtml(r), rows: C.cardRows(r), css };
      let res, old = false;
      try { res = (await callServer('/publish2', { date: at, days, reports: [{ kind: 'sales', ...sales }, { kind: 'stores', html: S.storesHtml(sr), rows: S.storeRows(sr), card: S.STORE_CARD, css }] })).results; }
      catch (e) { if (e.status !== 404) throw e; old = true; res = [await callServer('/publish', { report: r, ...sales, days })]; } // 서버 버전 3 배포 전에는 매출 카드만
      const p = res[0], p2 = res[1], fail = res.find(x => !x.sent);
      const share = { shareUrl: p.url, shareUrlStores: p2?.url || '', shareUntil: p.expiresAt, shareDays: days };
      await setDoc(doc(db, 'dailyClose', at), share, { merge: true }); M.closes.set(at, { ...M.closes.get(at), ...share });
      if (D === at) { renderCheck(r); fail ? say(`보고 페이지는 만들었지만 카카오톡 발송에 실패했습니다: ${fail.error}`, 1) : old ? say('매출 카드만 보냈습니다. 가맹점수 카드는 보고 서버 버전 3을 배포한 뒤부터 갑니다.', 1) : say('카카오톡으로 카드 2장을 보냈습니다.'); }
    } catch (err) { console.error(err); if (D === at) { renderCheck(r); say(`${M.closes.get(at)?.sig === sig ? '마감은 저장됐지만 보고를 보내지 못했습니다' : '마감 저장 실패'}: ${err.message}`, 1); } }
  };
  $('#dl-save').onclick = e => run(e, false); $('#dl-close').onclick = e => run(e, true);
  if (live) {
    document.querySelectorAll('#dl-check [data-copy]').forEach(b => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = '복사됨'; } catch { prompt('주소를 복사하세요', b.dataset.copy); } });
    $('#dl-stop').onclick = async e => {
      if (!confirm('보고 페이지를 지금 닫을까요?\n이미 전달한 주소도 바로 열리지 않습니다.')) return;
      e.target.disabled = true;
      try { await callServer('/revoke', { date: D }); await setDoc(doc(db, 'dailyClose', D), { shareUntil: 0 }, { merge: true }); M.closes.set(D, { ...M.closes.get(D), shareUntil: 0 }); renderCheck(r); }
      catch (err) { e.target.disabled = false; alert('닫지 못했습니다: ' + err.message); }
    };
  }
}
function printReport() {
  if (!lastReport) return;
  const w = window.open('', '_blank'); if (!w) { alert('팝업이 차단되어 인쇄 창을 열지 못했습니다.'); return; }
  w.document.write(`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>일일마감 보고 ${D}</title><link rel="stylesheet" href="${new URL('pos.css?v=20261231a', import.meta.url).href}"></head><body class="dr-print"><div class="dr">${C.reportHtml(lastReport)}<div style="break-before:page"></div>${S.storesHtml(lastStores).replaceAll('<details ', '<details open ')}</div></body></html>`);
  w.document.close(); w.onload = () => { w.focus(); w.print(); };
}
function reportExcel() { if (lastReport) saveXlsx([...C.reportSheets(lastReport), ...S.storeSheets(lastStores)], `일일마감_${D}.xlsx`); }

window.POS = { show(k) { const f = k === 'pos' ? showPos : showDaily; f().catch(e => { console.error(e); alert('화면을 열지 못했습니다: ' + e.message); }); } };
const open = { '#pos': 'pos', '#daily': 'daily' }[location.hash];
if (open) showPage(open, document.querySelector(`[data-pos="${open}"]`));
