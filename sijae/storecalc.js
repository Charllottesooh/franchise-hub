// 가맹점수 보고 (순수 함수). 집계 기준은 통합관리 '연도별 현황'과 같고, 기준일만 연말이 아닌 마감일
// 보고 페이지는 로그인 없이 열리므로 점주명은 넣지 않음
import { operatingAt, ownerChangesFromTenures } from '../js/stats.js';
import { esc, dow } from './poscalc.js?v=20261231a';

const isFr = s => (s.storeType || '가맹점') === '가맹점';
const byName = (a, b) => (a.name || '').localeCompare(b.name || '', 'ko');
export function buildStores({ date: D, stores, tenures }) {
  const y = D.slice(0, 4), start = `${y}-01-01`, before = `${y - 1}-12-31`;
  const fr = stores.filter(isFr), pub = fr.filter(s => s.disclosure === '공개'), held = fr.filter(s => s.disclosure !== '공개');
  const byId = Object.fromEntries(pub.map(s => [s.id, s]));
  const row = s => ({ id: s.id, name: s.name || '', region: s.region || '', contract: s.firstContractDate || '', close: s.closeDate || '', end: s.closure?.endType || '', reason: s.excludeReason || '' });
  const list = (l, f) => l.filter(f).map(row).sort(byName);
  const opening = list(pub, s => operatingAt(s, before));
  const newOnes = list(pub, s => s.firstContractDate >= start && s.firstContractDate <= D).sort((a, b) => a.contract.localeCompare(b.contract));
  const closed = list(pub, s => s.closeDate && s.closeDate >= start && s.closeDate <= D).sort((a, b) => a.close.localeCompare(b.close));
  const total = list(pub, s => operatingAt(s, D));
  const changes = ownerChangesFromTenures(tenures, byId, start, D).map(c => ({ id: c.storeId, name: byId[c.storeId].name || '', region: byId[c.storeId].region || '', date: c.date, type: c.type })).sort((a, b) => a.date.localeCompare(b.date));
  return { date: D, year: +y, opening, newOnes, changes, closed, total,
    held: list(held, s => operatingAt(s, D)), heldClosed: list(held, s => s.closeDate && s.closeDate >= start && s.closeDate <= D),
    check: opening.length + newOnes.length - closed.length === total.length };
}
// 카드: 하늘색 머리띠, 줄 배경 없음, 항목별 글자색 (매출 카드와 구분)
export const STORE_CARD = { head: '#4AA8E0', stripe: false };
const COLOR = { total: '#111111', newOnes: '#D6337C', changes: '#2364C8', closed: '#C83232', held: '#6F7B8A' };
export const storeRows = r => [
  { label: '총 가맹점수', value: `${r.total.length}개`, note: `연초 ${r.opening.length}개`, color: COLOR.total },
  { label: '신규', value: `${r.newOnes.length}개`, note: `${r.year}년 누적`, color: COLOR.newOnes },
  { label: '명의변경', value: `${r.changes.length}건`, note: `${r.year}년 누적`, color: COLOR.changes },
  { label: '폐점', value: `${r.closed.length}개`, note: `${r.year}년 누적`, color: COLOR.closed },
  { label: '보류매장', value: `${r.held.length}개`, note: '정보공개서 미공개 · 총수 제외', color: COLOR.held }];

const td = v => `<td>${v ? esc(v) : '<span class="dr-mut">—</span>'}</td>`;
const tbl = (head, rows) => rows.length ? `<div class="dr-scroll"><table class="dr-t"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>` : '<div class="dr-empty">해당하는 가맹점이 없습니다.</div>';
const name = x => `<td><b>${esc(x.name)}</b></td>`;
const basic = l => tbl(['순번', '가맹점', '지역', '최초계약일'], l.map((x, i) => `<tr><td>${i + 1}</td>${name(x)}${td(x.region)}${td(x.contract)}</tr>`));
const closedT = l => tbl(['가맹점', '지역', '최초계약일', '폐점일', '구분'], l.map(x => `<tr>${name(x)}${td(x.region)}${td(x.contract)}${td(x.close)}${td(x.end || '미입력')}</tr>`));
const heldClosedT = l => tbl(['가맹점', '최초계약일', '폐점일', '미공개 사유'], l.map(x => `<tr>${name(x)}${td(x.contract)}${td(x.close)}<td class="dr-wrap">${esc(x.reason) || '—'}</td></tr>`));
const acc = (label, n, sub, body, color = COLOR.total) => `<details class="dr-acc"><summary style="color:${color}"><span>${label}<small>${sub}</small></span><b>${n}</b></summary><div>${body}</div></details>`;
export function storesHtml(r) {
  const n = k => r[k].length;
  return `<div class="dr-rep dr-sky">
  <header class="dr-top"><span>22 CHICKEN / FRANCHISE STATUS</span><span>가맹점수 보고 · ${r.date} (${dow(r.date)})</span></header>
  <div class="dr-hero"><div><div class="dr-brand">22 CHICKEN</div><h1>둘둘치킨<br>가맹점수 보고</h1><p>${r.date.replace(/-/g, '. ')} ${dow(r.date)}요일 기준</p></div>
    <div class="dr-card"><div class="dr-chead"><b>가맹점수[콩자]</b><span>${r.date} (${dow(r.date)})</span></div>${storeRows(r).map(x => `<div class="dr-crow" style="color:${x.color}"><span>${x.label}</span><b>${x.value}</b><small>${x.note}</small></div>`).join('')}</div></div>
  <section class="dr-sec"><div class="dr-no">01 / STORES</div><h2>가맹점 현황</h2><p class="dr-sub">항목을 누르면 해당 가맹점 목록이 펼쳐집니다.</p>
    <div class="dr-key"><b>집계</b><p>연초 ${n('opening')} + 신규 ${n('newOnes')} − 폐점 ${n('closed')} = 총 ${n('total')}개${r.check ? '' : ' <span class="dr-red">(합계가 맞지 않습니다. 계약일·폐점일을 확인해주세요)</span>'}. 명의변경은 점포가 이어지므로 총수에 영향이 없습니다.</p></div>
    ${acc('총 가맹점수', n('total') + '개', `${r.date} 영업 중`, basic(r.total))}
    ${acc('연초 가맹점수', n('opening') + '개', `${r.year - 1}-12-31 영업 중`, basic(r.opening))}
    ${acc('신규', n('newOnes') + '개', `${r.year}년 최초계약`, basic(r.newOnes), COLOR.newOnes)}
    ${acc('명의변경', n('changes') + '건', `${r.year}년 변경`, tbl(['가맹점', '지역', '변경일', '구분'], r.changes.map(x => `<tr>${name(x)}${td(x.region)}${td(x.date)}${td(x.type)}</tr>`)), COLOR.changes)}
    ${acc('폐점', n('closed') + '개', `${r.year}년 폐점`, closedT(r.closed), COLOR.closed)}
  </section>
  <section class="dr-sec"><div class="dr-no">02 / ON HOLD</div><h2>보류매장</h2><p class="dr-sub">정보공개서에 공개하지 않는 가맹점입니다. 총 가맹점수, 신규, 폐점에 포함하지 않습니다.</p>
    ${acc('영업 중 보류매장', n('held') + '개', '정보공개서 미공개', tbl(['가맹점', '지역', '최초계약일', '미공개 사유'], r.held.map(x => `<tr>${name(x)}${td(x.region)}${td(x.contract)}<td class="dr-wrap">${esc(x.reason) || '—'}</td></tr>`)), COLOR.held)}
    ${n('heldClosed') ? acc('올해 폐점한 보류매장', n('heldClosed') + '개', '정보공개서 미공개', heldClosedT(r.heldClosed), COLOR.held) : ''}
  </section>
  <footer class="dr-foot"><span>22 CHICKEN · FRANCHISE STATUS REPORT</span><span>${r.date}</span></footer></div>`;
}
export const storeSheets = r => [
  ['가맹점수', [['구분', '매장코드', '가맹점', '지역', '최초계약일', '변경·폐점일', '비고'],
    ...[['총 가맹점수', r.total], ['연초', r.opening], ['신규', r.newOnes], ['폐점', r.closed], ['보류(영업 중)', r.held], ['보류(올해 폐점)', r.heldClosed]].flatMap(([k, l]) => l.map(x => [k, x.id, x.name, x.region, x.contract, k === '연초' ? '' : x.close, k === '폐점' ? x.end : k.startsWith('보류') ? x.reason : ''])),
    ...r.changes.map(x => ['명의변경', x.id, x.name, x.region, '', x.date, x.type])]]];
