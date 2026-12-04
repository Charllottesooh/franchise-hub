// 평균매출액 산정 회차: 설정 → 대상 분류 → 비율 산정 → 결과 → 확정(잠금)
import { state, commit } from './db.js';
import { esc, fmt, today } from './util.js';
import { buildRows, ratioCandidates, applyRatio, results } from './runcalc.js';

const $ = s => document.querySelector(s);
const pct = v => (v === null || v === undefined) ? '-' : (v * 100).toFixed(2) + '%';
const won = v => (v === null || v === undefined) ? '-' : fmt(Math.round(v));
const chun = v => (v === null || v === undefined) ? '-' : fmt(Math.round(v / 1000));
const METHODS = { weighted: '가중평균 (Σ공급액 ÷ ΣPOS)', simple: '단순평균 (점포별 비율 평균)', median: '중앙값', manual: '직접 입력' };
let toastFn = () => {}, rowFilter = 'all';

/* ---------- 계산 ---------- */
const ovOf = run => { try { return run.overridesJson ? JSON.parse(run.overridesJson) : {}; } catch { return {}; } };
export function compute(run) {
  if (run.status === '확정' && run.confirmed) return { ...run.confirmed, locked: true };
  const rows = buildRows({ ...run, overrides: ovOf(run) }, state);
  const cand = ratioCandidates(rows, run.trim || 0);
  const ratio = run.method === 'manual' ? (Number(run.manualRatio) || 0) / 100 : cand[run.method || 'weighted'];
  applyRatio(rows, ratio);
  return { rows, cand, ratio, res: results(rows), locked: false };
}

/* ---------- 회차 목록 ---------- */
export function renderRuns(view, toast) {
  toastFn = toast || toastFn;
  const runs = [...state.runs].sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''));
  view.innerHTML = `
  <div class="page-head"><div><h1>평균매출액 산정</h1><div class="sub">회차별로 대상 점포·추정 비율을 정하고, 확정하면 결과가 잠겨 보관됩니다</div></div>
    <div class="acts"><button id="r_new" class="btn primary">+ 새 산정 회차</button></div></div>
  ${runs.length ? `<div class="tbl-wrap"><table><thead><tr><th>회차</th><th>구분</th><th>기간</th><th>기준일</th><th>자료</th><th class="num">산정 점포</th><th class="num">평균 연간매출(천원)</th><th class="num">적용 비율</th><th>상태</th></tr></thead><tbody>
    ${runs.map(r => { const c = compute(r); return `<tr class="click" data-id="${esc(r.id)}"><td><b>${esc(r.name)}</b></td><td>${esc(r.type)}</td><td>${esc(r.startMonth)} ~ ${esc(r.endMonth)}</td><td>${esc(r.refDate)}</td>
      <td>${r.source === 'annual' ? '연간 자료' : '월 매출'}</td><td class="num">${c.res.total.n}</td><td class="num"><b>${chun(c.res.total.avg)}</b></td><td class="num">${pct(c.ratio)}</td>
      <td>${r.status === '확정' ? '<span class="badge b-영업">확정</span>' : '<span class="badge b-휴점">작성 중</span>'}</td></tr>`; }).join('')}</tbody></table></div>`
    : `<div class="card empty">아직 산정 회차가 없습니다. "새 산정 회차"를 눌러 시작하세요.</div>`}`;
  view.querySelectorAll('tr[data-id]').forEach(tr => tr.onclick = () => { location.hash = '#/run/' + encodeURIComponent(tr.dataset.id); });
  $('#r_new').onclick = () => runForm();
}

function runForm(run) {
  const y = new Date().getFullYear() - 1;
  const v = run || { name: `${y}년 정기`, type: '정기(연간)', year: y, startMonth: `${y}-01`, endMonth: `${y}-12`, refDate: `${y}-12-31`, source: 'annual', posField: 'posSupply', method: 'weighted', trim: 0 };
  const sel = (name, items, cur) => `<select name="${name}">${items.map(([k, l]) => `<option value="${k}" ${String(k) === String(cur) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  $('#modalBody').innerHTML = `<h3>${run ? '산정 설정 수정' : '새 산정 회차'}</h3><form id="rform"><div class="grid">
    <div class="full"><label>회차 이름 *</label><input name="name" value="${esc(v.name)}" required></div>
    <div><label>구분</label>${sel('type', [['정기(연간)', '정기(연간)'], ['분기', '분기'], ['광고용 시뮬레이션', '광고용 시뮬레이션'], ['기타', '기타']], v.type)}</div>
    <div><label>자료 기준 연도 (연간 자료 사용 시)</label><input name="year" type="number" value="${v.year}"></div>
    <div><label>산정 기간 시작 (YYYY-MM) *</label><input name="startMonth" value="${esc(v.startMonth)}" required pattern="\\d{4}-\\d{2}"></div>
    <div><label>산정 기간 종료 (YYYY-MM) *</label><input name="endMonth" value="${esc(v.endMonth)}" required pattern="\\d{4}-\\d{2}"></div>
    <div><label>기준일 *</label><input name="refDate" type="date" value="${esc(v.refDate)}" required></div>
    <div><label>매출 자료</label>${sel('source', [['annual', '연간 자료 (가맹거래사 산정자료)'], ['monthly', '월 매출 (POS 입력 + 매출시재 공급액)']], v.source)}</div>
    <div><label>월 매출 사용 시 POS 항목</label>${sel('posField', [['posSupply', 'POS 공급가액'], ['posActual', 'POS 실매출액']], v.posField)}</div>
    <div class="full"><label>메모</label><textarea name="note">${esc(v.note || '')}</textarea></div>
  </div><div class="actions"><button type="button" class="btn" onclick="closeModal()">취소</button><button class="btn primary">${run ? '저장' : '만들기'}</button></div></form>`;
  $('#modal').classList.remove('hidden');
  $('#rform').onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target)); f.year = Number(f.year);
    if (f.startMonth > f.endMonth) { alert('기간이 올바르지 않습니다'); return; }
    try {
      if (run) await commit([{ col: 'runs', id: run.id, data: f }], '산정 설정 수정');
      else {
        const id = 'run-' + Date.now().toString(36);
        await commit([{ col: 'runs', id, data: { ...f, method: 'weighted', trim: 0, overridesJson: '{}', status: '작성 중', createdAtIso: new Date().toISOString() } }], '산정 회차 생성');
        location.hash = '#/run/' + id;
      }
      document.getElementById('modal').classList.add('hidden'); toastFn('저장되었습니다');
    } catch (err) { alert('저장 실패: ' + err.message); }
  };
}

/* ---------- 회차 상세 ---------- */
export function renderRun(view, id, toast) {
  toastFn = toast || toastFn;
  const run = state.runs.find(r => r.id === id);
  if (!run) { view.innerHTML = `<a class="crumb" href="#/runs">← 산정 회차 목록</a><div class="card empty">회차를 찾을 수 없습니다.</div>`; return; }
  const c = compute(run), R = c.res, locked = c.locked;
  const rows = c.rows;
  const inc = rows.filter(r => r.include), exc = rows.filter(r => !r.include);
  const est = inc.filter(r => !r.posConfirmed);
  const shown = rowFilter === 'inc' ? inc : rowFilter === 'exc' ? exc : rowFilter === 'est' ? est : rows;
  const cand = c.cand || {};
  view.innerHTML = `
  <a class="crumb no-print" href="#/runs">← 산정 회차 목록</a>
  <div class="page-head">
    <div><h1>${esc(run.name)} ${locked ? '<span class="badge b-영업">확정 · 잠금</span>' : '<span class="badge b-휴점">작성 중</span>'}</h1>
      <div class="sub">${esc(run.type)} · 기간 ${esc(run.startMonth)} ~ ${esc(run.endMonth)} · 기준일 ${esc(run.refDate)} · ${run.source === 'annual' ? `${run.year}년 연간 자료` : '월 매출 자료'}${locked ? ` · 확정 ${esc(run.confirmed.at || '')}` : ''}</div></div>
    <div class="acts no-print">
      ${locked ? '' : '<button id="r_edit" class="btn">설정 수정</button>'}
      <button id="r_xls" class="btn">엑셀 다운로드</button><button class="btn" onclick="window.print()">인쇄</button>
      <button id="r_copy" class="btn ghost">복제</button>
      ${locked ? '' : '<button id="r_del" class="btn ghost danger">삭제</button><button id="r_ok" class="btn primary">확정 · 잠금</button>'}
    </div>
  </div>

  <div class="kpis">
    <div class="kpi"><span>산정 점포</span><b>${R.total.n}</b><small>POS ${inc.length - est.length} · 추정 ${est.length}</small></div>
    <div class="kpi accent"><span>평균 연간 매출액</span><b>${chun(R.total.avg)}천원</b><small>${won(R.total.avg)}원</small></div>
    <div class="kpi"><span>상한 (최고)</span><b>${chun(R.total.max)}</b><small>천원</small></div>
    <div class="kpi"><span>하한 (최저)</span><b>${chun(R.total.min)}</b><small>천원</small></div>
    <div class="kpi"><span>3.3㎡당 평균</span><b>${chun(R.total.per33)}</b><small>천원 · 면적 있는 ${R.total.per33n}곳</small></div>
    <div class="kpi"><span>적용 추정 비율</span><b>${pct(c.ratio)}</b><small>${esc(METHODS[run.method || 'weighted'] || '')}</small></div>
  </div>

  <div class="detail-grid">
    <div class="card"><h2>지역별 결과 <span class="cnt">5곳 미만 지역은 정보공개서에 "해당없음"</span></h2>
      <div class="tbl-wrap"><table><thead><tr><th>지역</th><th class="num">점포</th><th class="num">평균(천원)</th><th class="num">상한</th><th class="num">하한</th><th class="num">3.3㎡당</th><th></th></tr></thead><tbody>
      <tr class="total"><td>전국</td><td class="num">${R.total.n}</td><td class="num">${chun(R.total.avg)}</td><td class="num">${chun(R.total.max)}</td><td class="num">${chun(R.total.min)}</td><td class="num">${chun(R.total.per33)}</td><td></td></tr>
      ${R.byRegion.map(g => `<tr><td>${esc(g.region)}</td><td class="num">${g.n}</td><td class="num">${chun(g.avg)}</td><td class="num">${chun(g.max)}</td><td class="num">${chun(g.min)}</td><td class="num">${chun(g.per33)}</td><td>${g.na ? '<span class="badge">해당없음</span>' : ''}</td></tr>`).join('')}
      </tbody></table></div></div>
    <div class="card"><h2>추정 비율 산정 <span class="cnt">POS 확인 점포 ${cand.n ?? '-'}곳 기준</span></h2>
      ${locked ? `<dl class="kv"><dt>적용 비율</dt><dd><b>${pct(c.ratio)}</b></dd><dt>방식</dt><dd>${esc(METHODS[run.method] || '')}</dd><dt>계산값</dt><dd>가중 ${pct(cand.weighted)} · 단순 ${pct(cand.simple)} · 중앙값 ${pct(cand.median)}</dd><dt>사유</dt><dd>${esc(run.ratioReason || '-')}</dd></dl>` : `
      <div class="tbl-wrap"><table><tbody>
        ${['weighted', 'simple', 'median'].map(k => `<tr><td><label style="display:flex;gap:8px;align-items:center;margin:0;color:var(--ink);font-size:13px"><input type="radio" name="rm" value="${k}" style="width:auto" ${(run.method || 'weighted') === k ? 'checked' : ''}>${METHODS[k]}</label></td><td class="num"><b>${pct(cand[k])}</b></td></tr>`).join('')}
        <tr><td><label style="display:flex;gap:8px;align-items:center;margin:0;color:var(--ink);font-size:13px"><input type="radio" name="rm" value="manual" style="width:auto" ${run.method === 'manual' ? 'checked' : ''}>직접 입력 (%)</label></td><td class="num"><input id="r_manual" style="width:100px;text-align:right" value="${esc(run.manualRatio ?? '')}" placeholder="25.6"></td></tr>
      </tbody></table></div>
      <div class="grid" style="margin-top:12px"><div><label>이상치 제외</label><select id="r_trim"><option value="0" ${!run.trim ? 'selected' : ''}>사용 안 함</option><option value="0.1" ${run.trim == 0.1 ? 'selected' : ''}>상·하위 10% 제외</option></select></div>
        <div class="full"><label>적용 사유 (근거자료에 남습니다)</label><input id="r_reason" value="${esc(run.ratioReason || '')}" placeholder="예: 포장·배달 매출 미포함을 고려해 보수적으로 25.6% 적용"></div></div>
      <div class="actions" style="border:0;margin-top:10px;padding-top:0"><button id="r_ratio" class="btn primary">비율 적용</button></div>`}
    </div>
  </div>

  <div class="card">
    <div class="tabs no-print">${[['all', '전체', rows.length], ['inc', '산정', inc.length], ['est', '추정 매출', est.length], ['exc', '제외', exc.length]].map(([k, l, n]) => `<button data-rf="${k}" class="${rowFilter === k ? 'on' : ''}">${l} <span class="muted">${n}</span></button>`).join('')}</div>
    <div class="tbl-wrap"><table><thead><tr><th>점포</th><th>지역</th><th>매출 기산일</th><th>분류</th><th>사유</th><th>매출근거</th><th class="num">POS 매출</th><th class="num">공급액</th><th class="num">개월</th><th class="num">연간 매출액</th><th class="num">3.3㎡당</th>${locked ? '' : '<th class="no-print"></th>'}</tr></thead><tbody>
    ${shown.map(r => `<tr><td><a href="#/store/${encodeURIComponent(r.id)}"><b>${esc(r.name)}</b></a> <span class="muted">${esc(r.id)}</span></td><td>${esc(r.region)}</td><td>${esc(r.baseDate)} <span class="muted">${esc(r.baseKind || '')}</span></td>
      <td>${r.include ? '<span class="badge b-영업">산정</span>' : '<span class="badge">제외</span>'}${r.overridden ? ' <span class="badge b-오픈예정">수동</span>' : ''}</td>
      <td style="white-space:normal;min-width:160px" class="hint">${esc(r.reason)}</td><td>${r.include ? esc(r.basis) : ''}</td>
      <td class="num">${won(r.pos)}</td><td class="num">${won(r.supply)}</td><td class="num">${r.months ?? ''}</td><td class="num"><b>${r.include ? won(r.annual) : ''}</b></td><td class="num">${r.include ? won(r.per33) : ''}</td>
      ${locked ? '' : `<td class="no-print"><button class="btn small" data-tg="${esc(r.id)}">${r.include ? '제외' : '포함'}</button>${r.overridden ? ` <button class="btn small ghost" data-rs="${esc(r.id)}">자동</button>` : ''}</td>`}</tr>`).join('')}
    </tbody></table></div>
  </div>`;

  view.querySelectorAll('[data-rf]').forEach(b => b.onclick = () => { rowFilter = b.dataset.rf; renderRun(view, id); });
  $('#r_xls').onclick = () => exportRun(run, c);
  $('#r_copy').onclick = async () => {
    const nid = 'run-' + Date.now().toString(36);
    const { id: _i, confirmed, status, createdAt, updatedAt, ...rest } = run;
    await commit([{ col: 'runs', id: nid, data: { ...rest, name: run.name + ' (복제)', status: '작성 중', createdAtIso: new Date().toISOString() } }], '산정 회차 복제');
    location.hash = '#/run/' + nid;
  };
  if (locked) return;
  $('#r_edit').onclick = () => runForm(run);
  $('#r_del').onclick = async () => { if (confirm('이 산정 회차를 삭제할까요? (변경 기록에는 남습니다)')) { await commit([{ col: 'runs', id, del: true }], '산정 회차 삭제'); location.hash = '#/runs'; } };
  $('#r_ratio').onclick = async () => {
    const method = view.querySelector('input[name="rm"]:checked')?.value || 'weighted';
    const manual = $('#r_manual').value.trim();
    if (method === 'manual' && !(Number(manual) > 0)) { alert('직접 입력 비율(%)을 넣으세요'); return; }
    await commit([{ col: 'runs', id, data: { method, manualRatio: manual === '' ? null : Number(manual), trim: Number($('#r_trim').value), ratioReason: $('#r_reason').value.trim() } }], '추정 비율 적용');
    toastFn('비율을 적용했습니다');
  };
  view.querySelectorAll('[data-tg]').forEach(b => b.onclick = async () => {
    const r = rows.find(x => x.id === b.dataset.tg);
    const reason = prompt(`${r.name}을(를) ${r.include ? '산정에서 제외' : '산정에 포함'}합니다. 사유를 입력하세요 (필수)`);
    if (!reason) return;
    await commit([{ col: 'runs', id, data: { overridesJson: JSON.stringify({ ...ovOf(run), [r.id]: { include: !r.include, reason } }) } }], '산정 대상 수동 변경');
  });
  view.querySelectorAll('[data-rs]').forEach(b => b.onclick = async () => {
    const ov = ovOf(run); delete ov[b.dataset.rs];
    await commit([{ col: 'runs', id, data: { overridesJson: JSON.stringify(ov) } }], '산정 대상 자동 분류로 되돌림');
  });
  $('#r_ok').onclick = async () => {
    if (run.method === 'manual' && !run.ratioReason) { alert('직접 입력 비율을 쓰는 경우 적용 사유를 먼저 저장하세요'); return; }
    if (!confirm(`확정하면 현재 결과(산정 ${R.total.n}곳, 평균 ${chun(R.total.avg)}천원, 비율 ${pct(c.ratio)})가 잠겨 보관되고 더 이상 수정할 수 없습니다.\n수정이 필요하면 "복제"로 새 회차를 만들어야 합니다.\n\n확정할까요?`)) return;
    const strip = rr => rr.map(({ id: i, name, region, area, baseDate, baseKind, contractDate, closeDate, include, reason, overridden, posConfirmed, pos, supply, months, basis, annual, per33 }) =>
      ({ id: i, name, region, area, baseDate, baseKind: baseKind || '', contractDate: contractDate || '', closeDate, include, reason, overridden, posConfirmed, pos, supply, months, basis: basis || '', annual, per33 }));
    const confirmed = { at: new Date().toLocaleString('ko-KR'), rows: strip(rows), ratio: c.ratio, cand: { n: cand.n, weighted: cand.weighted, simple: cand.simple, median: cand.median }, res: R };
    await commit([{ col: 'runs', id, data: { status: '확정', confirmed: JSON.parse(JSON.stringify(confirmed)) } }], '산정 회차 확정');
    toastFn('확정되었습니다');
  };
}

function exportRun(run, c) {
  const wb = XLSX.utils.book_new();
  const R = c.res, cand = c.cand || {};
  const summary = [
    ['회차', run.name], ['구분', run.type], ['산정 기간', `${run.startMonth} ~ ${run.endMonth}`], ['기준일', run.refDate],
    ['매출 자료', run.source === 'annual' ? `${run.year}년 연간 자료` : '월 매출'], ['상태', run.status], ['확정일시', run.confirmed?.at || ''], [],
    ['산정 점포 수', R.total.n], ['평균 연간 매출액(원)', Math.round(R.total.avg || 0)], ['상한(원)', Math.round(R.total.max || 0)], ['하한(원)', Math.round(R.total.min || 0)], ['3.3㎡당 평균(원)', Math.round(R.total.per33 || 0)], [],
    ['추정 비율 산정 근거'], ['POS 확인 점포 수', cand.n], ['가중평균(Σ공급액÷ΣPOS)', cand.weighted], ['단순평균', cand.simple], ['중앙값', cand.median],
    ['적용 방식', METHODS[run.method || 'weighted']], ['적용 비율', c.ratio], ['적용 사유', run.ratioReason || '']
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summary), '요약');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([{ 지역: '전국', 점포수: R.total.n, 평균: Math.round(R.total.avg || 0), 상한: Math.round(R.total.max || 0), 하한: Math.round(R.total.min || 0), '3.3㎡당': Math.round(R.total.per33 || 0), 비고: '' },
    ...R.byRegion.map(g => ({ 지역: g.region, 점포수: g.n, 평균: Math.round(g.avg), 상한: Math.round(g.max), 하한: Math.round(g.min), '3.3㎡당': g.per33 ? Math.round(g.per33) : '', 비고: g.na ? '해당없음(5곳 미만)' : '' }))]), '지역별');
  const det = r => ({ 점포ID: r.id, 점포명: r.name, 지역: r.region, 계약일: r.contractDate || '', 매출기산일: r.baseDate, 기산일구분: r.baseKind || '', 폐점일: r.closeDate, 분류: r.include ? '산정' : '제외', 수동변경: r.overridden ? 'Y' : '', 사유: r.reason,
    매출근거: r.include ? r.basis : '', POS매출: r.pos === null ? '' : Math.round(r.pos), 공급액: r.supply === null ? '' : Math.round(r.supply), 반영개월: r.months, 연간매출액: r.include && r.annual !== null ? Math.round(r.annual) : '', '면적(㎡)': r.area, '3.3㎡당': r.include && r.per33 ? Math.round(r.per33) : '' });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(c.rows.filter(r => r.include).map(det)), '산정 점포');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(c.rows.filter(r => !r.include).map(det)), '제외 점포');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(c.rows.filter(r => r.include && !r.posConfirmed).map(det)), '매출확인불가(추정)');
  XLSX.writeFile(wb, `평균매출액산정_${run.name.replace(/[^\w가-힣-]/g, '_')}_${today()}.xlsx`);
}
