// 2026 기초자료 일괄 업로드: 초기미수금(2025-12-31) · 1~5월 공급매출 · 1~5월 통장거래 · 통장 기초잔액 · POS 월매출
// 매출시재 원장(sales/deposit/stores/accounts)과 통합관리 posMonthly에 저장. 업로드 묶음ID로 되돌리기 가능
import { state, commit, bulkUpsert, getSetting } from './db.js';
import { toYMD, toNum, fmt, esc } from './util.js';
import { bulkSnapshot, bulkWrite, bulkRollback, importedDocs } from './sijae.js';

const FROM = '2026-01-01', TO = '2026-05-31';
const POS_MONTHS = Array.from({ length: 11 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
const ACC = { code: 'ACC001', bank: '기업', accNo: '148-023233-04-166' };
const EXAMPLE = 'V00000';
const SHEETS = { init: '초기미수금', sales: '매출(공급)', bank: '통장거래', open: '통장기초잔액', pos: 'POS월매출' };

let P = null;   // 검사 결과
const $ = s => document.querySelector(s);

export function bulkCardHtml() {
  return `<div class="card" id="b26"><h2>2026년 기초자료 일괄 업로드</h2>
  <p class="hint">"2026_기초자료_일괄업로드_양식.xlsx"를 올립니다. 먼저 <b>검사 결과</b>를 보여주고, 확인을 눌러야 저장됩니다.<br>
  저장 전 현재 초기미수금·통장 기초잔액을 자동 백업하며, 아래 <b>되돌리기</b>로 업로드 전 상태로 돌릴 수 있습니다.</p>
  <input type="file" id="b26file" accept=".xlsx,.xls" style="max-width:420px"> <span id="b26msg" class="hint"></span>
  <div id="b26out" style="margin-top:12px"></div><div id="b26hist" style="margin-top:10px"></div></div>`;
}

export function bindBulk(toast) {
  $('#b26file').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    msg('파일 확인 중… (매출시재 자료 조회)');
    try { P = await check(f); render(toast); msg(''); }
    catch (err) { console.error(err); msg(''); alert('검사 실패: ' + (err.code || err.message)); }
  });
  history(toast);
}

function msg(t) { const el = $('#b26msg'); if (el) el.textContent = t; }

function rowsOf(wb, key) {
  const name = wb.SheetNames.find(n => n.includes(SHEETS[key]));
  if (!name) return null;
  return XLSX.utils.sheet_to_json(wb.Sheets[name], { defval: '', raw: true });
}
const blank = v => v === '' || v === null || v === undefined;
const num = v => (blank(v) ? null : toNum(v));
const str = v => String(v ?? '').trim();
const nameKey = v => str(v).replace(/\(.*?\)/g, '').replace(/둘둘치킨/g, '').replace(/[\s\-_]+/g, '').replace(/점$/, '');

async function check(file) {
  const wb = XLSX.read(await file.arrayBuffer());
  const snap = await bulkSnapshot(FROM, TO);
  const sStore = new Map(snap.stores.map(s => [str(s.code), s]));
  const hubIds = new Set(state.stores.map(s => s.id));
  const R = { snap, errors: [], warns: [], init: [], sales: [], bank: [], open: null, pos: [] };
  const err = (sh, i, t) => R.errors.push(`[${sh}] ${i}행: ${t}`);
  const hubName = new Map(state.stores.map(s => [s.id, s.name]));
  R.offList = new Map();   // 매출시재 매장 목록에 없지만 통합관리에는 있는 점포(폐점 후 삭제 등)
  const off = (code, nm) => { if (!hubName.has(code)) return null; R.offList.set(code, hubName.get(code)); return { name: hubName.get(code) || nm, off: true }; };

  // ① 초기미수금
  const ri = rowsOf(wb, 'init');
  if (!ri) R.warns.push('① 초기미수금 시트가 없어 초기미수금은 바꾸지 않습니다');
  else {
    const seen = new Set();
    ri.forEach((r, k) => {
      const i = k + 2, code = str(r['매장코드']); if (!code || code === EXAMPLE) return;
      const v = num(r['미수잔액_2025-12-31']);
      if (seen.has(code)) return err('초기미수금', i, `매장코드 ${code} 중복`); seen.add(code);
      const st = sStore.get(code);
      if (!st) {
        if (v === null) { R.skipInit = (R.skipInit || 0) + 1; return; }
        if (hubName.has(code)) { (R.skipInitList = R.skipInitList || []).push(`${hubName.get(code)}(${code}) ${fmt(v)}`); return; }
        return err('초기미수금', i, `매출시재·통합관리 모두에 없는 매장코드 ${code}`);
      }
      if (v === null && !blank(r['미수잔액_2025-12-31'])) return err('초기미수금', i, '금액이 숫자가 아님');
      R.init.push({ code, name: st.name, doc: st._doc, before: st.initBalance || 0, after: v ?? 0, blank: v === null });
    });
    const blanks = R.init.filter(x => x.blank).length;
    if (R.skipInitList) R.warns.push(`① 매출시재 매장 목록에 없는 점포 ${R.skipInitList.length}곳은 초기미수금을 저장하지 않습니다: ${R.skipInitList.join(', ')}`);
    if (R.skipInit) R.warns.push(`① 매출시재에 없고 금액도 빈 매장 ${R.skipInit}곳은 건너뜁니다`);
    if (blanks) R.warns.push(`① 금액이 빈 매장 ${blanks}곳은 0원으로 저장됩니다`);
    const missing = snap.stores.filter(s => !seen.has(str(s.code)) && (s.initBalance || 0) !== 0);
    if (missing.length) R.warns.push(`① 시트에 없는 매장 ${missing.length}곳은 지금 초기미수금(5/31 기준)이 그대로 남습니다: ${missing.slice(0, 10).map(s => `${s.name}(${s.code})`).join(', ')}${missing.length > 10 ? ' 외' : ''}`);
  }

  // ② 매출(공급)
  const rs = rowsOf(wb, 'sales') || [];
  rs.forEach((r, k) => {
    const i = k + 2, code = str(r['매장코드']);
    if (!code && blank(r['날짜']) && blank(r['출고합계금액'])) return;
    if (code === EXAMPLE) return;
    const date = toYMD(r['날짜']);
    if (!date) return err('매출', i, '날짜 형식 오류');
    if (date < FROM || date > TO) return err('매출', i, `${date}는 업로드 기간(${FROM}~${TO}) 밖`);
    const st = sStore.get(code) || off(code, str(r['매장명'])); if (!st) return err('매출', i, `매출시재·통합관리 모두에 없는 매장코드 ${code || '(빈칸)'}`);
    const price = num(r['출고공급가액']) ?? 0, vat = num(r['출고부가세']) ?? 0;
    let total = num(r['출고합계금액']); if (total === null) total = price + vat;
    if (!total && !price) { if (!(num(r['출고수량']) ?? 0)) { R.zeroSales = (R.zeroSales || 0) + 1; return; } return err('매출', i, '금액이 없음'); }
    const tax = str(r['과세구분']) || (vat > 0 ? '과세' : '면세');
    R.sales.push({ date, storeCode: code, storeName: st.name || str(r['매장명']), productCode: str(r['상품코드']), productName: str(r['상품명']), unit: str(r['단위']),
      inQty: num(r['입수']) ?? 0, outCount: num(r['출고횟수']) ?? 0, supply: num(r['단가']) ?? 0, outQty: num(r['출고수량']) ?? 0,
      outPrice: price, outVat: vat, outTotal: total, taxType: tax, note: str(r['비고']) });
  });
  if (R.zeroSales) R.warns.push(`② 수량·금액이 모두 0인 행 ${R.zeroSales}건은 건너뜁니다`);
  const salesDays = new Set(R.sales.map(x => x.date));
  if (R.sales.length && salesDays.size <= 2) R.warns.push(`② 매출이 ${[...salesDays].join(', ')} 하루(이틀)로 몰려 있습니다. 1~5월 합계라면 월별 공급매출(광고분담금·월 분석)은 5월에 모두 잡히고, 1~4월 말 시점 미수금은 맞지 않습니다. 5/31 이후 미수금과 연간 합계는 정확합니다`);
  dupWarn(R, R.sales, x => [x.date, x.storeCode, x.productCode, x.productName, x.outQty, x.outTotal].join('|'), '② 매출');
  if (snap.salesInRange.length) R.warns.push(`② 매출시재에 이미 ${FROM}~${TO} 매출 ${snap.salesInRange.length}건이 있습니다. 같은 자료라면 이중으로 들어갑니다`);

  // ③ 통장거래
  const rb = rowsOf(wb, 'bank') || [];
  rb.forEach((r, k) => {
    const i = k + 2, code = str(r['가맹점코드']);
    if (blank(r['일자']) && blank(r['입금']) && blank(r['출금'])) return;
    if (code === EXAMPLE) return;
    const date = toYMD(r['일자']);
    if (!date) return err('통장거래', i, '일자 형식 오류');
    if (date < FROM || date > TO) return err('통장거래', i, `${date}는 업로드 기간 밖`);
    const inAmt = num(r['입금']) ?? 0, outAmt = num(r['출금']) ?? 0;
    if (!inAmt && !outAmt) return err('통장거래', i, '입금·출금이 모두 비어 있음');
    if (inAmt && outAmt) return err('통장거래', i, '입금과 출금은 한 줄에 하나만');
    const type = str(r['비고유형']) || (inAmt ? '기타 입금' : '출금');
    let st = null;
    if (code) { st = sStore.get(code) || off(code, str(r['가맹점명'])); if (!st) return err('통장거래', i, `매출시재·통합관리 모두에 없는 가맹점코드 ${code}`); }
    if (type === '가맹점 입금' && !code) return err('통장거래', i, '가맹점 입금은 가맹점코드 필수');
    R.bank.push({ date, storeCode: code, storeName: st?.name || str(r['가맹점명']), noteType: type, inAmt, outAmt, detail: str(r['상세내역']), note: str(r['비고']) });
  });
  dupWarn(R, R.bank, x => [x.date, x.storeCode, x.inAmt, x.outAmt, x.detail, x.note].join('|'), '③ 통장거래');
  if (snap.depsInRange.length) R.warns.push(`③ 매출시재에 이미 ${FROM}~${TO} 통장 거래 ${snap.depsInRange.length}건이 있습니다. 같은 자료라면 이중으로 들어갑니다`);

  // ④ 통장 기초잔액
  const ro = rowsOf(wb, 'open') || [];
  const o = ro.find(r => str(r['계좌코드']) === ACC.code);
  const acc = snap.accounts.find(a => str(a.code) === ACC.code);
  if (o && !blank(o['잔액_2025-12-31'])) {
    const v = num(o['잔액_2025-12-31']);
    if (v === null) R.errors.push('[통장기초잔액] 잔액이 숫자가 아님');
    else if (!acc) R.errors.push(`[통장기초잔액] 매출시재에 계좌 ${ACC.code}가 없음`);
    else R.open = { doc: acc._doc, code: ACC.code, before: acc.curAmt || 0, after: v };
  } else if (R.bank.length) {
    // 계좌 잔액(현재잔액 칸)은 2026-05-31 기준 그대로 두고, 5/31에 '기초잔액 맞춤' 1건으로 1~5월 순입금을 상계 → 6/1 이후 잔액 유지
    if (!acc) R.errors.push(`[통장기초잔액] 매출시재에 계좌 ${ACC.code}가 없음`);
    else {
      const net = sum(R.bank, 'inAmt') - sum(R.bank, 'outAmt');
      R.adjust = { doc: acc._doc, alias: acc.alias || '', base: acc.curAmt || 0, net };
      R.warns.push(`④ ${ACC.code} 잔액 ${fmt(acc.curAmt || 0)}원은 2026-05-31 기준 그대로 둡니다. 2026-05-31에 "기초잔액 맞춤" ${net >= 0 ? '출금' : '입금'} ${fmt(Math.abs(net))}원 1건을 넣어 1~5월 업로드분을 상계합니다 (6/1 이후 잔액 변동 없음, 미수금 영향 없음)`);
    }
  }

  if (R.offList.size) R.warns.push(`매출시재 매장 목록에 없는 점포 ${R.offList.size}곳(폐점 후 삭제 등)의 매출·입금은 저장하지만 매출시재 미수금 화면에는 나오지 않습니다 (통합관리 공급매출 집계에는 반영): ${[...R.offList].map(([c, n]) => `${n}(${c})`).join(', ')}`);

  // 5/31 대조: 2025-12-31 미수 + 1~5월 매출 − 1~5월 입금 = 지금 초기미수금(5/31 기준)이어야 함
  if (R.init.length) {
    const add = (m, k, v) => m.set(k, (m.get(k) || 0) + v);
    const sm = new Map(), im = new Map();
    R.sales.forEach(x => add(sm, x.storeCode, x.outTotal)); R.bank.forEach(x => x.storeCode && add(im, x.storeCode, x.inAmt));
    R.recon = R.init.map(x => { const calc = x.after + (sm.get(x.code) || 0) - (im.get(x.code) || 0); return { ...x, sales: sm.get(x.code) || 0, income: im.get(x.code) || 0, calc, diff: calc - x.before }; });
    const bad = R.recon.filter(x => Math.abs(x.diff) >= 1);
    if (bad.length) R.warns.push(`5/31 대조 불일치 ${bad.length}곳 (아래 표 참고). 업로드하면 이 매장들의 6월 이후 미수금이 차이만큼 바뀝니다`);
    else R.warns.push('5/31 대조: 모든 매장이 지금 매출시재 초기미수금(5/31)과 일치합니다');
  }

  // ⑤ POS 월매출
  const rp = rowsOf(wb, 'pos') || [];
  const byName = new Map();
  for (const st of state.stores.filter(x => !x.closeDate || x.closeDate >= FROM)) { const k = nameKey(st.name); if (k) byName.set(k, byName.has(k) ? 'DUP' : st.id); }
  rp.forEach((r, k) => {
    const i = k + 2; let id = str(r['점포ID']); let m = str(r['연월']);
    if (!hubIds.has(id) && str(r['점포명'])) {   // 코드가 없으면 점포명으로 찾기 (공백·'점' 무시)
      const c = byName.get(nameKey(r['점포명']));
      if (c === 'DUP') return err('POS월매출', i, `점포명 "${str(r['점포명'])}"이 여러 점포와 같아 코드를 정할 수 없음 → 점포ID 입력 필요`);
      if (c) { id = c; R.posMatched = (R.posMatched || 0) + 1; }
      else return err('POS월매출', i, `점포명 "${str(r['점포명'])}"과 같은 점포가 통합관리에 없음 → 점포ID 입력 필요`);
    }
    if (r['연월'] instanceof Date) m = toYMD(r['연월']).slice(0, 7);
    m = m.replace('.', '-').replace(/^(\d{4})-(\d)$/, '$1-0$2');
    const vals = [['POS공급가액', 'posSupply'], ['POS부가세', 'posVat'], ['POS실매출액', 'posActual']].map(([c, f]) => [f, num(r[c]), r[c]]);
    if (vals.every(([, , raw]) => blank(raw))) return;
    if (!hubIds.has(id)) return err('POS월매출', i, `통합관리에 없는 점포ID ${id}`);
    if (!POS_MONTHS.includes(m)) return err('POS월매출', i, `연월 ${m} 오류 (2026-01~2026-11)`);
    const d = { id: `${id}_${m}`, storeId: id, month: m };
    for (const [f, v, raw] of vals) { if (blank(raw)) continue; if (v === null) return err('POS월매출', i, '금액이 숫자가 아님'); d[f] = Math.round(v); }
    R.pos.push(d);
  });
  if (R.posMatched) R.warns.push(`⑤ 점포ID 없이 점포명으로 찾은 행 ${R.posMatched}건`);
  const posOld = R.pos.filter(d => state.posMonthly.some(x => x.id === d.id)).length;
  if (posOld) R.warns.push(`⑤ 이미 값이 있는 점포·월 ${posOld}건은 엑셀 값으로 바뀝니다`);
  return R;
}

function dupWarn(R, list, keyFn, label) {
  const c = new Map(); list.forEach(x => { const k = keyFn(x); c.set(k, (c.get(k) || 0) + 1); });
  const d = [...c.values()].filter(n => n > 1).length;
  if (d) R.warns.push(`${label}: 날짜·매장·금액이 똑같은 줄이 ${d}종 있습니다 (실제 같은 거래가 여러 번이면 그대로 두세요)`);
}

function reconHtml(R) {
  const bad = (R.recon || []).filter(x => Math.abs(x.diff) >= 1).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  if (!bad.length) return '';
  return `<details open style="margin:10px 0"><summary><b>5/31 대조 불일치 ${bad.length}곳</b> — 12/31 미수 + 1~5월 매출 − 1~5월 입금 ≠ 지금 초기미수금(5/31)</summary>
  <div class="tbl-wrap" style="max-height:320px"><table><thead><tr><th>매장</th><th class="num">12/31 미수</th><th class="num">1~5월 매출</th><th class="num">1~5월 입금</th><th class="num">계산 5/31</th><th class="num">지금 5/31</th><th class="num">차이</th></tr></thead><tbody>
  ${bad.map(x => `<tr><td>${esc(x.name)} <span class="muted">${esc(x.code)}</span></td><td class="num">${fmt(x.after)}</td><td class="num">${fmt(x.sales)}</td><td class="num">${fmt(x.income)}</td><td class="num">${fmt(x.calc)}</td><td class="num">${fmt(x.before)}</td><td class="num"><b>${fmt(x.diff)}</b></td></tr>`).join('')}
  </tbody></table></div></details>`;
}

const sum = (a, k) => a.reduce((s, x) => s + (Number(x[k]) || 0), 0);

function render(toast) {
  const R = P, ok = !R.errors.length;
  const bankStore = R.bank.filter(x => x.noteType === '가맹점 입금');
  $('#b26out').innerHTML = `
  <div class="tbl-wrap"><table><thead><tr><th>시트</th><th class="num">건수</th><th class="num">합계</th><th>저장 위치</th></tr></thead><tbody>
  <tr><td>① 초기미수금 (2025-12-31)</td><td class="num">${R.init.length}</td><td class="num">${fmt(sum(R.init, 'after'))} <span class="muted">(지금 ${fmt(sum(R.init, 'before'))})</span></td><td>매출시재 매장 초기미수금</td></tr>
  <tr><td>② 매출(공급) 1~5월</td><td class="num">${R.sales.length}</td><td class="num">${fmt(sum(R.sales, 'outTotal'))}</td><td>매출시재 매출내역</td></tr>
  <tr><td>③ 통장거래 1~5월</td><td class="num">${R.bank.length}</td><td class="num">입금 ${fmt(sum(R.bank, 'inAmt'))} · 출금 ${fmt(sum(R.bank, 'outAmt'))}<br><span class="muted">가맹점 입금 ${bankStore.length}건 ${fmt(sum(bankStore, 'inAmt'))}</span></td><td>매출시재 예금내역 (${ACC.bank} ${ACC.accNo})</td></tr>
  <tr><td>④ 통장 기초잔액</td><td class="num">${R.open || R.adjust ? 1 : 0}</td><td class="num">${R.open ? `${fmt(R.open.after)} <span class="muted">(지금 ${fmt(R.open.before)})</span>` : R.adjust ? `잔액 ${fmt(R.adjust.base)} 유지 (5/31 기준)<br><span class="muted">5/31 기초잔액 맞춤 ${fmt(-R.adjust.net)}</span>` : '-'}</td><td>${R.adjust ? '매출시재 예금내역 1건 + 계좌별명 표시' : '매출시재 계좌 기초잔액'}</td></tr>
  <tr><td>⑤ POS 월매출</td><td class="num">${R.pos.length}</td><td class="num">공급가 ${fmt(sum(R.pos, 'posSupply'))}</td><td>통합관리 월 매출</td></tr>
  </tbody></table></div>
  ${reconHtml(R)}
  ${R.errors.length ? `<div class="note" style="border-color:var(--err)"><b style="color:var(--err)">오류 ${R.errors.length}건 — 고친 뒤 다시 올려주세요 (저장 불가)</b><br>${R.errors.slice(0, 40).map(esc).join('<br>')}${R.errors.length > 40 ? '<br>…' : ''}</div>` : ''}
  ${R.warns.length ? `<div class="note"><b>확인 사항</b><br>${R.warns.map(esc).join('<br>')}</div>` : ''}
  ${ok ? `<p><button class="btn primary" id="b26go">검사 통과 · 저장하기</button> <button class="btn ghost" id="b26x">취소</button></p>` : ''}`;
  if (!ok) return;
  $('#b26x').onclick = () => { P = null; $('#b26out').innerHTML = ''; };
  $('#b26go').onclick = async () => {
    const prev = await getSetting('init2026');
    if (prev && prev.status === '저장 중') {
      if (!confirm(`이전 업로드(${prev.batchId})가 중간에 멈춘 상태입니다.\n\n[확인] 이어서 저장: 이미 들어간 자료는 건너뛰고 빠진 자료만 저장합니다 (같은 파일이어야 함)\n[취소] 중단`)) return;
      $('#b26go').disabled = true;
      try { await save(R, toast, prev); } catch (err) { console.error(err); alert('저장 중 오류: ' + (err.code || err.message) + '\n다시 파일을 올려 "이어서 저장"을 하면 빠진 부분만 저장됩니다.'); history(toast); }
      return;
    }
    if (prev && prev.status === '업로드됨' && !confirm('이미 업로드한 묶음이 있습니다. 같은 자료를 다시 올리면 이중으로 들어갑니다.\n그래도 진행할까요? (보통은 먼저 "되돌리기" 후 다시 올립니다)')) return;
    if (!confirm('매출시재 원장과 통합관리에 저장합니다. 진행할까요?')) return;
    $('#b26go').disabled = true;
    try { await save(R, toast); } catch (err) { console.error(err); alert('저장 중 오류: ' + (err.code || err.message) + '\n일부만 저장됐을 수 있습니다. 아래 "되돌리기"로 원래대로 돌린 뒤 다시 올려주세요.'); history(toast); }
  };
}

const guard = e => { e.preventDefault(); e.returnValue = ''; };
async function save(R, toast, resume = null) {
  window.addEventListener('beforeunload', guard);
  msg('저장 중… 끝날 때까지 이 창을 닫거나 다른 화면으로 이동하지 마세요');
  try { await saveInner(R, toast, resume); } finally { window.removeEventListener('beforeunload', guard); }
}
async function saveInner(R, toast, resume) {
  const batchId = resume ? resume.batchId : 'init2026-' + Date.now();
  const at = resume ? resume.at : new Date().toISOString();
  // 1) 백업 먼저 기록 (되돌리기용) + 파일로도 내려받기
  const backup = {
    stores: R.init.map(x => ({ doc: x.doc, code: x.code, initBalance: x.before })),
    accounts: R.open ? [{ doc: R.open.doc, code: R.open.code, curAmt: R.open.before }] : R.adjust ? [{ doc: R.adjust.doc, code: ACC.code, curAmt: R.adjust.base, alias: R.adjust.alias }] : [],
    pos: R.pos.map(d => { const o = state.posMonthly.find(x => x.id === d.id); return o ? { id: d.id, posSupply: o.posSupply ?? null, posVat: o.posVat ?? null, posActual: o.posActual ?? null } : { id: d.id, isNew: true }; })
  };
  const counts = { init: R.init.length, sales: R.sales.length, bank: R.bank.length, open: R.open ? 1 : 0, pos: R.pos.length };
  let done = { sales: new Map(), deposit: new Map() }, sid = R.snap.maxSales, did = R.snap.maxDep;
  if (resume) {
    // 이미 저장된 문서로 시작 번호를 되찾고, 같은 파일인지 첫 행으로 확인
    done = await importedDocs(batchId);
    const chk = (m, list, f, maxNow, label) => {
      if (!m.size) return null;
      const ks = [...m.keys()], base = Math.min(...ks) - 1, top = Math.max(...ks);
      const same = i => list[i] && m.get(base + 1 + i) && f(m.get(base + 1 + i), list[i]);
      if (!same(0) || !same(top - base - 1)) throw new Error('이전에 올린 파일과 내용이 달라 이어서 저장할 수 없습니다. 되돌리기 후 다시 올려주세요');
      if (maxNow > top) throw new Error(`그 사이 매출시재에 새 ${label}이 입력되어 번호가 겹칠 수 있습니다. 되돌리기 후 다시 올려주세요`);
      return base;
    };
    const bs = chk(done.sales, R.sales, (a, b) => a.date === b.date && a.storeCode === b.storeCode && a.outTotal === b.outTotal, R.snap.maxSales, '매출');
    const bd = chk(done.deposit, R.bank, (a, b) => a.date === b.date && a.storeCode === b.storeCode && a.inAmt === b.inAmt, R.snap.maxDep, '입금');
    if (bs !== null) sid = bs; if (bd !== null) did = bd;
  } else {
  await commit([{ col: 'settings', id: 'init2026', data: { batchId, at, status: '저장 중', counts, backup: JSON.stringify(backup) } }], '2026 기초자료 업로드 시작');
  const blob = new Blob([JSON.stringify({ batchId, at, backup }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `업로드전백업_${batchId}.json`; a.click();
  }

  // 2) 매출시재 원장
  const items = [];
  for (const x of R.sales) { sid++; items.push(['sales', sid, { id: sid, ...x, importBatch: batchId }, false]); }
  for (const x of R.bank) {
    did++;
    items.push(['deposit', did, { id: did, date: x.date, code: ACC.code, bank: ACC.bank, accNo: ACC.accNo, storeCode: x.storeCode, storeName: x.storeName, noteType: x.noteType,
      prevBal: 0, inAmt: x.inAmt, outAmt: x.outAmt, finalBal: 0, detail: x.detail, note: x.note, modDate: '', importBatch: batchId }, false]);
  }
  if (R.adjust && R.adjust.net) {
    did++; const n = R.adjust.net;
    items.push(['deposit', did, { id: did, date: TO, code: ACC.code, bank: ACC.bank, accNo: ACC.accNo, storeCode: '', storeName: '', noteType: '기초잔액 맞춤',
      prevBal: 0, inAmt: n < 0 ? -n : 0, outAmt: n > 0 ? n : 0, finalBal: 0,
      detail: `[자동] 2026-01~05 업로드분 순입금 ${fmt(n)}원 상계. 이 줄 이후 잔액 = 2026-05-31 실제 잔액. 계좌 '현재잔액' 칸 ${fmt(R.adjust.base)}원은 2026-05-31 기준 잔액`,
      note: '기초자료 일괄업로드 ' + batchId, modDate: '', importBatch: batchId }, false]);
    const tag = '[잔액기준 2026-05-31]';
    if (!R.adjust.alias.includes(tag)) items.push(['accounts', R.adjust.doc, { alias: (R.adjust.alias ? R.adjust.alias + ' ' : '') + tag }, true]);
  }
  for (const x of R.init) items.push(['stores', x.doc, { initBalance: x.after }, true]);
  if (R.open) items.push(['accounts', R.open.doc, { curAmt: R.open.after }, true]);
  const todo = items.filter(([col, id]) => !(col === 'sales' && done.sales.has(Number(id))) && !(col === 'deposit' && done.deposit.has(Number(id))));
  await bulkWrite(todo, t => msg(t + ' … 창을 닫지 마세요'));

  // 3) 통합관리 POS
  if (R.pos.length) await bulkUpsert('posMonthly', R.pos, '2026 기초자료 업로드 (POS 월매출)', (n, t) => msg(`POS 저장 ${n}/${t}`));
  await commit([{ col: 'settings', id: 'init2026', data: { status: '업로드됨', doneAt: new Date().toISOString() } }], '2026 기초자료 업로드 완료');
  msg(''); P = null; $('#b26out').innerHTML = '';
  toast('업로드 완료'); history(toast);
  alert(`업로드 완료\n매출 ${counts.sales}건 · 통장 ${counts.bank}건 · 초기미수금 ${counts.init}곳 · POS ${counts.pos}건\n\n다음 할 일:\n1. 매출시재 → 미수금관리에서 조회 시작일을 2026-01-01로 놓고 확인\n2. 통합관리 → 월 매출 → "매출시재 불러오기"로 1~5월 공급매출 반영`);
}

async function history(toast) {
  const el = $('#b26hist'); if (!el) return;
  const h = await getSetting('init2026');
  if (!h) { el.innerHTML = ''; return; }
  const c = h.counts || {};
  el.innerHTML = `<p class="hint">최근 업로드: <b>${esc(h.batchId)}</b> · ${esc((h.at || '').slice(0, 16).replace('T', ' '))} · 상태 <b>${esc(h.status)}</b> ·
    매출 ${c.sales || 0} / 통장 ${c.bank || 0} / 초기미수금 ${c.init || 0} / POS ${c.pos || 0}
    ${h.status !== '되돌림' ? ` <button class="btn small danger" id="b26rb">되돌리기</button>` : ''}</p>`;
  if ($('#b26rb')) $('#b26rb').onclick = async () => {
    if (!confirm('이 묶음으로 올린 매출·통장 거래를 삭제 표시하고, 초기미수금·통장 기초잔액·POS 월매출을 업로드 전 값으로 되돌립니다. 진행할까요?')) return;
    try {
      const bk = JSON.parse(h.backup || '{}');
      const n = await bulkRollback(h.batchId, bk, msg);
      const restore = (bk.pos || []).filter(x => !x.isNew).map(({ id, ...v }) => ({ id, ...v }));
      const del = (bk.pos || []).filter(x => x.isNew).map(x => x.id);
      if (restore.length) await bulkUpsert('posMonthly', restore, '2026 기초자료 되돌리기 (POS 복원)');
      for (let i = 0; i < del.length; i += 200) await commit(del.slice(i, i + 200).map(id => ({ col: 'posMonthly', id, del: true })), '2026 기초자료 되돌리기 (POS 삭제)');
      await commit([{ col: 'settings', id: 'init2026', data: { status: '되돌림', rolledBackAt: new Date().toISOString() } }], '2026 기초자료 되돌리기');
      msg(''); toast(`되돌리기 완료 (매출시재 ${n}건 처리)`); history(toast);
    } catch (err) { console.error(err); alert('되돌리기 오류: ' + (err.code || err.message)); }
  };
}
