// 평균매출액 산정 계산 (순수 함수)
import { REGIONS } from './util.js';

export const monthsBetween = (a, b) => { // 'YYYY-MM' 포함 개월수
  const [y1, m1] = a.split('-').map(Number), [y2, m2] = b.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1) + 1;
};
export function monthList(a, b) {
  const out = []; let [y, m] = a.split('-').map(Number);
  for (let i = 0; i < monthsBetween(a, b); i++) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
}
const addMonths = (ym, n) => { let [y, m] = ym.split('-').map(Number); m += n; while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; } return `${y}-${String(m).padStart(2, '0')}`; };

/**
 * run: { startMonth, endMonth, refDate, source:'annual'|'monthly', year, posField, overrides:{id:{include:bool, reason}} }
 * data: { stores, annualSales, posMonthly, supplyMonthly }
 * 반환: rows[] (점포별 분류·매출)
 */
export function buildRows(run, data) {
  const { startMonth: a, endMonth: b } = run;
  const ms = monthList(a, b), N = ms.length;
  const periodStart = `${a}-01`;
  const cutoff = `${addMonths(a, 6)}-01`; // 기간 시작 후 6개월이 되는 날 이후 영업 개시 → 제외
  const ann = new Map((data.annualSales || []).filter(x => x.year === run.year).map(x => [x.storeId, x]));
  const pos = new Map((data.posMonthly || []).map(x => [x.id, x]));
  const sup = new Map((data.supplyMonthly || []).map(x => [x.id, x]));
  const rows = [];
  for (const s of data.stores) {
    if ((s.storeType || '가맹점') !== '가맹점') continue;
    // 매출 산정 기산일: 실제 오픈일 (없으면 계약일). 휴점 후 기산일을 재설정한 점포는 재개점일이 더 늦으므로 그 날짜
    const contractBase = s.baseDate || s.firstContractDate;
    const base = [s.openDate, contractBase].filter(Boolean).sort().pop();
    if (!base || base > run.refDate) continue;                        // 기준일까지 오픈 전
    if (s.closeDate && s.closeDate < periodStart) continue;          // 기간 전 폐점
    const r = { id: s.id, name: s.name, region: s.region || '', area: s.area ?? null, baseDate: base, baseKind: s.openDate && base === s.openDate ? '오픈일' : (s.baseDate && s.baseDate !== s.firstContractDate ? '재개점일' : '계약일'), contractDate: s.firstContractDate || '', closeDate: s.closeDate || '' };
    // 자동 분류
    let auto = '산정', why = '';
    if (s.disclosure !== '공개') { auto = '제외'; why = '정보공개서 제외 점포'; }
    else if (s.closeDate && s.closeDate <= run.refDate) { auto = '제외'; why = '기준일 이전 폐점'; }
    else if (base >= cutoff) { auto = '제외'; why = `영업 6개월 미만 (${base} ${s.openDate && base === s.openDate ? '오픈' : '개시'})`; }
    // 운영 개월수 (기간 내)
    const bm = base.slice(0, 7);
    r.opMonths = bm > a ? Math.max(0, monthsBetween(bm, b)) : N;
    // 매출 자료
    if (run.source === 'annual') {
      const x = ann.get(s.id);
      r.months = x?.months || r.opMonths;
      r.supply = x?.supply ?? null;
      r.pos = x?.pos1 ?? null;
      r.posConfirmed = !!(x && x.pos1 && !String(x.basis || '').includes('추정'));
    } else {
      let ps = 0, pm = 0, ss = 0, sm = 0;
      for (const m of ms) {
        const p = pos.get(`${s.id}_${m}`)?.[run.posField || 'posSupply'];
        if (typeof p === 'number' && p > 0) { ps += p; pm++; }
        const q = sup.get(`${s.id}_${m}`)?.supply;
        if (typeof q === 'number' && q > 0) { ss += q; sm++; }
      }
      r.pos = pm ? ps : null; r.supply = sm ? ss : null;
      r.posConfirmed = pm > 0;
      r.months = r.posConfirmed ? pm : (sm || r.opMonths);
    }
    if (auto === '산정' && !r.posConfirmed && !r.supply) { auto = '제외'; why = 'POS·공급액 자료 없음'; }
    const ov = run.overrides?.[s.id];
    r.autoInclude = auto === '산정'; r.autoReason = why;
    r.include = ov ? !!ov.include : r.autoInclude;
    r.reason = ov ? (ov.reason || '') : why;
    r.overridden = !!ov;
    rows.push(r);
  }
  return rows;
}

export function ratioCandidates(rows, trim = 0) {
  const pts = rows.filter(r => r.include && r.posConfirmed && r.pos > 0 && r.supply > 0).map(r => ({ id: r.id, supply: r.supply, pos: r.pos, ratio: r.supply / r.pos }));
  let use = pts;
  if (trim > 0 && pts.length > 4) {
    const sorted = [...pts].sort((x, y) => x.ratio - y.ratio); const k = Math.floor(pts.length * trim);
    use = sorted.slice(k, sorted.length - k);
  }
  const sum = (arr, f) => arr.reduce((t, x) => t + f(x), 0);
  const weighted = use.length ? sum(use, x => x.supply) / sum(use, x => x.pos) : null;
  const simple = use.length ? sum(use, x => x.ratio) / use.length : null;
  const sr = [...use].map(x => x.ratio).sort((x, y) => x - y);
  const median = sr.length ? (sr.length % 2 ? sr[(sr.length - 1) / 2] : (sr[sr.length / 2 - 1] + sr[sr.length / 2]) / 2) : null;
  return { n: use.length, total: pts.length, weighted, simple, median, points: pts };
}

export function applyRatio(rows, ratio) {
  for (const r of rows) {
    if (r.posConfirmed) { r.basis = 'POS 매출'; r.periodSales = r.pos; }
    else if (r.supply && ratio) { r.basis = `추정 (공급액÷${(ratio * 100).toFixed(2)}%)`; r.periodSales = r.supply / ratio; }
    else { r.basis = '자료 없음'; r.periodSales = null; }
    r.annual = r.periodSales !== null && r.months ? r.periodSales * 12 / r.months : null;
    r.per33 = r.annual !== null && r.area ? r.annual / (r.area / 3.3) : null;
  }
  return rows;
}

function stat(list) {
  const v = list.map(r => r.annual).filter(x => x !== null);
  const p = list.map(r => r.per33).filter(x => x !== null);
  return { n: v.length, avg: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null, max: v.length ? Math.max(...v) : null, min: v.length ? Math.min(...v) : null,
    per33: p.length ? p.reduce((a, b) => a + b, 0) / p.length : null, per33n: p.length };
}

export function results(rows) {
  const inc = rows.filter(r => r.include && r.annual !== null);
  const total = stat(inc);
  const byRegion = REGIONS.map(g => { const st = stat(inc.filter(r => r.region === g)); return { region: g, ...st, na: st.n > 0 && st.n < 5 }; }).filter(x => x.n > 0);
  return { total, byRegion };
}
