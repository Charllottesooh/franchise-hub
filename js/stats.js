// 정보공개서 현황 계산 (순수 함수)
import { businessDays, addDays, REGIONS } from './util.js';

// 기간: { y, q } q=0이면 연간, 1~4 분기
export function periodRange(y, q = 0) {
  if (!q) return { start: `${y}-01-01`, end: `${y}-12-31`, label: `${y}년` };
  const sm = (q - 1) * 3 + 1, em = sm + 2;
  const last = new Date(Date.UTC(y, em, 0)).getUTCDate();
  return { start: `${y}-${String(sm).padStart(2, '0')}-01`, end: `${y}-${String(em).padStart(2, '0')}-${last}`, label: `${y}년 ${q}분기` };
}

const isPublic = s => s.disclosure === '공개' && (s.storeType || '가맹점') === '가맹점';
// 기준일에 영업 중(계약일 ≤ 기준일 < 폐점일)
// 계약일이 비어 있는 과거 점포는 기준일 이전부터 영업한 것으로 간주
export const operatingAt = (s, d) => (!s.firstContractDate || s.firstContractDate <= d) && !(s.closeDate && s.closeDate <= d) && !(s.status === '오픈예정' && !s.firstContractDate);

export function closeType(s) {
  const t = s.closure?.endType || '';
  return t === '계약종료' ? '계약종료' : '계약해지';
}

// 휴점 후 기산일을 재설정한 명의변경은 '신규'로 보므로 명의변경 수에서 제외
function isCountedOwnerChange(e, s) {
  if (e.type !== '명의변경') return false;
  if (s.baseDate && s.firstContractDate && s.baseDate !== s.firstContractDate && e.date === s.baseDate) return false;
  return true;
}

// all=true: 정보공개서 공개구분과 관계없이 모든 가맹점(직영점 제외)
export function movement(stores, events, y, q = 0, all = false) {
  const { start, end } = periodRange(y, q);
  const pub = stores.filter(all ? (s => (s.storeType || '가맹점') === '가맹점') : isPublic);
  const before = addDays(start, -1);
  const byId = Object.fromEntries(pub.map(s => [s.id, s]));
  const opening = pub.filter(s => operatingAt(s, before));
  const closing = pub.filter(s => operatingAt(s, end));
  const newOnes = pub.filter(s => s.firstContractDate >= start && s.firstContractDate <= end);
  const closed = pub.filter(s => s.closeDate && s.closeDate >= start && s.closeDate <= end);
  const ended = closed.filter(s => closeType(s) === '계약종료');
  const terminated = closed.filter(s => closeType(s) === '계약해지');
  const changes = events.filter(e => byId[e.storeId] && e.date >= start && e.date <= end && isCountedOwnerChange(e, byId[e.storeId]));
  return { opening, newOnes, ended, terminated, changes, closing,
    check: opening.length + newOnes.length - ended.length - terminated.length === closing.length };
}

export function regionCounts(stores, d) {
  const pub = stores.filter(isPublic).filter(s => operatingAt(s, d));
  const m = Object.fromEntries(REGIONS.map(r => [r, 0]));
  let unknown = 0;
  for (const s of pub) { if (m[s.region] !== undefined) m[s.region]++; else unknown++; }
  return { total: pub.length, byRegion: m, unknown };
}

export function avgDays(stores, suspensions, d) {
  const pub = stores.filter(isPublic);
  const list = pub.map(s => businessDays(s, suspensions, d)).filter(x => x !== null);
  const avg = list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0;
  return { count: list.length, avg };
}
