// 정보공개서 현황: Ⅱ-4 지역별 점포수, Ⅱ-5 가맹점 수 변동, Ⅱ-8 평균 영업기간
import { state } from './db.js';
import { REGIONS, esc, fmt, addDays } from './util.js';
import { periodRange, movement, regionCounts, avgDays, operatingAt } from './stats.js';

const D = { y: new Date().getFullYear() - 1, q: 0 };
const $ = s => document.querySelector(s);

// 선택 기간 포함 직전 3개 기간
function periods() {
  const out = [];
  let y = D.y, q = D.q;
  for (let i = 0; i < 3; i++) {
    out.unshift({ y, q, ...periodRange(y, q) });
    if (q) { q--; if (q === 0) { q = 4; y--; } } else y--;
  }
  return out;
}

const storeChip = s => `<a class="chip" href="#/store/${encodeURIComponent(s.id)}">${esc(s.name)} <small>${esc(s.region)}</small></a>`;
const nameOf = id => state.stores.find(s => s.id === id)?.name || id;

export function renderDisclosure(view) {
  const P = periods();
  const thisYear = new Date().getFullYear();
  const years = []; for (let y = thisYear; y >= 2023; y--) years.push(y);
  const unit = D.q ? '분기' : '연도';
  const mv = P.map(p => movement(state.stores, state.events, p.y, p.q, false, state.tenures));
  const rc = P.map(p => regionCounts(state.stores, p.end));
  const cur = mv[2], curP = P[2];
  const ad = avgDays(state.stores, state.suspensions, curP.end);
  const excluded = state.stores.filter(s => s.disclosure !== '공개' && operatingAt(s, curP.end));
  const noRegion = state.stores.filter(s => s.disclosure === '공개' && operatingAt(s, curP.end) && !REGIONS.includes(s.region));

  view.innerHTML = `
  <div class="page-head">
    <div><h1>정보공개서 현황</h1><div class="sub">가맹점 수 · 지역별 현황 · 평균 영업기간 (정보공개서 제외 점포는 집계에서 빠짐)</div></div>
    <div class="acts no-print"><button id="dxls" class="btn">엑셀 다운로드</button><button class="btn" onclick="window.print()">인쇄</button></div>
  </div>
  <div class="ctrl no-print">
    <div><label>연도</label><select id="d_y">${years.map(y => `<option ${y === D.y ? 'selected' : ''}>${y}</option>`).join('')}</select></div>
    <div><label>기간</label><select id="d_q">${['연간', '1분기', '2분기', '3분기', '4분기'].map((l, i) => `<option value="${i}" ${i === D.q ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="hint" style="flex:1">선택한 ${unit}를 포함해 직전 3개 ${unit}를 보여줍니다. 점포 수는 가맹계약일 기준입니다.</div>
  </div>

  <div class="kpis" style="grid-template-columns:repeat(4,minmax(0,1fr))">
    <div class="kpi"><span>${esc(curP.label)} 말 가맹점 수</span><b>${cur.closing.length}</b><small>기간 초 ${cur.opening.length}</small></div>
    <div class="kpi"><span>신규 개점</span><b>${cur.newOnes.length}</b><small>${esc(curP.start)} ~ ${esc(curP.end)}</small></div>
    <div class="kpi"><span>계약종료 · 해지</span><b>${cur.ended.length} · ${cur.terminated.length}</b><small>명의변경 ${cur.changes.length}</small></div>
    <div class="kpi accent"><span>평균 영업기간 (${esc(curP.end)})</span><b>${fmt(Math.round(ad.avg * 10) / 10)}일</b><small>약 ${Math.floor(ad.avg / 30.4)}개월 · ${ad.count}개점</small></div>
  </div>

  <div class="card"><h2>가맹점 수 변동 <span class="cnt">정보공개서 Ⅱ-5</span></h2>
    <div class="tbl-wrap"><table><thead><tr><th>기간</th><th class="num">기간 초</th><th class="num">신규 개점</th><th class="num">계약 종료</th><th class="num">계약 해지</th><th class="num">명의 변경</th><th class="num">기간 말</th><th>검증</th></tr></thead>
    <tbody>${P.map((p, i) => `<tr><td><b>${esc(p.label)}</b></td><td class="num">${mv[i].opening.length}</td><td class="num">${mv[i].newOnes.length}</td><td class="num">${mv[i].ended.length}</td><td class="num">${mv[i].terminated.length}</td><td class="num">${mv[i].changes.length}</td><td class="num"><b>${mv[i].closing.length}</b></td>
      <td>${mv[i].check ? '<span class="ok-t">일치</span>' : '<span class="bad-t">불일치</span>'}</td></tr>`).join('')}</tbody></table></div>
    <p class="note" style="margin-top:10px">검증: 기간 초 + 신규 − 종료 − 해지 = 기간 말. 명의변경은 운영차수(시작사유 명의변경·양도양수·상속) 기준이며, 휴점 후 기산일을 재설정한 명의변경은 신규로 보고 명의변경에서 뺍니다.</p>
  </div>

  <div class="card"><h2>지역별 가맹점 수 <span class="cnt">정보공개서 Ⅱ-4 · 각 기간 말 기준</span></h2>
    <div class="tbl-wrap"><table><thead><tr><th>지역</th>${P.map(p => `<th class="num">${esc(p.end)}</th>`).join('')}</tr></thead>
    <tbody><tr class="total"><td>전체</td>${rc.map(r => `<td class="num">${r.total}</td>`).join('')}</tr>
    ${REGIONS.map(g => `<tr><td>${g}</td>${rc.map(r => `<td class="num ${r.byRegion[g] ? '' : 'zero'}">${r.byRegion[g] || '-'}</td>`).join('')}</tr>`).join('')}
    ${rc.some(r => r.unknown) ? `<tr><td class="bad-t">지역 미입력</td>${rc.map(r => `<td class="num bad-t">${r.unknown || '-'}</td>`).join('')}</tr>` : ''}</tbody></table></div>
    ${noRegion.length ? `<p class="note" style="margin-top:10px">지역이 비어 있는 점포: ${noRegion.map(storeChip).join(' ')}</p>` : ''}
  </div>

  <div class="cols3">
    <div class="card"><h2>신규 개점 <span class="cnt">${esc(curP.label)} · ${cur.newOnes.length}곳</span></h2><div class="chips">${cur.newOnes.sort((a, b) => a.firstContractDate.localeCompare(b.firstContractDate)).map(storeChip).join('') || '<span class="muted">없음</span>'}</div></div>
    <div class="card"><h2>계약 종료 · 해지 <span class="cnt">${cur.ended.length + cur.terminated.length}곳</span></h2><div class="chips">${[...cur.ended, ...cur.terminated].map(storeChip).join('') || '<span class="muted">없음</span>'}</div></div>
    <div class="card"><h2>명의 변경 <span class="cnt">${cur.changes.length}건</span></h2><div class="chips">${cur.changes.map(e => `<a class="chip" href="#/store/${encodeURIComponent(e.storeId)}">${esc(nameOf(e.storeId))} <small>${esc(e.date)}</small></a>`).join('') || '<span class="muted">없음</span>'}</div></div>
  </div>

  <div class="card"><h2>정보공개서 제외 점포 <span class="cnt">내부 확인용 · ${esc(curP.end)} 영업 중 ${excluded.length}곳</span></h2>
    ${excluded.length ? `<div class="tbl-wrap"><table><thead><tr><th>점포</th><th>계약일</th><th>제외 사유</th></tr></thead><tbody>${excluded.map(s => `<tr><td>${storeChip(s)}</td><td>${esc(s.firstContractDate)}</td><td>${esc(s.excludeReason)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">없음</p>'}
  </div>`;

  $('#d_y').onchange = e => { D.y = Number(e.target.value); renderDisclosure(view); };
  $('#d_q').onchange = e => { D.q = Number(e.target.value); renderDisclosure(view); };
  $('#dxls').onclick = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(P.map((p, i) => ({ 기간: p.label, 기간초: mv[i].opening.length, 신규개점: mv[i].newOnes.length, 계약종료: mv[i].ended.length, 계약해지: mv[i].terminated.length, 명의변경: mv[i].changes.length, 기간말: mv[i].closing.length }))), '가맹점수변동');
    const rr = [{ 지역: '전체', ...Object.fromEntries(P.map((p, i) => [p.end, rc[i].total])) }, ...REGIONS.map(g => ({ 지역: g, ...Object.fromEntries(P.map((p, i) => [p.end, rc[i].byRegion[g]])) }))];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rr), '지역별');
    const det = [...cur.newOnes.map(s => ({ 구분: '신규', 점포ID: s.id, 점포명: s.name, 지역: s.region, 일자: s.firstContractDate })),
      ...cur.ended.map(s => ({ 구분: '계약종료', 점포ID: s.id, 점포명: s.name, 지역: s.region, 일자: s.closeDate })),
      ...cur.terminated.map(s => ({ 구분: '계약해지', 점포ID: s.id, 점포명: s.name, 지역: s.region, 일자: s.closeDate })),
      ...cur.changes.map(e => ({ 구분: '명의변경', 점포ID: e.storeId, 점포명: nameOf(e.storeId), 일자: e.date, 내용: `${e.before} → ${e.after}` }))];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(det), '상세');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([{ 기준일: curP.end, 점포수: ad.count, 평균영업일수: Math.round(ad.avg * 10) / 10, 개월: Math.floor(ad.avg / 30.4) }]), '평균영업기간');
    XLSX.writeFile(wb, `정보공개서현황_${curP.label.replace(/\s/g, '')}.xlsx`);
  };
}
