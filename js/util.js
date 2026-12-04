// 순수 함수 모음 (Firebase 의존 없음)

export const REGIONS = ['서울','부산','대구','인천','광주','대전','울산','세종','경기','강원','충북','충남','전북','전남','경북','경남','제주'];
export const STATUSES = ['영업','휴점','폐점예정','폐점','오픈예정'];
export const DISCLOSURES = ['공개','정보공개서 제외'];
export const SUSPEND_MODES = ['영업일수 차감','기산일 재설정'];
export const EVENT_TYPES = ['신규계약','오픈(내부)','명의변경','휴점','재개점','폐점','폐점예정','면적변경','상호변경','주소변경','코드변경','정보수정'];

const pad = n => String(n).padStart(2, '0');

// 'YYYY-MM-DD' 정규화. Date, 엑셀 숫자, '2025/01/02', '2025.1.2' 모두 처리
export function toYMD(v) {
  if (v === null || v === undefined || v === '') return '';
  if (v instanceof Date && !isNaN(v)) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  if (typeof v === 'number') {               // 엑셀 일련번호
    const d = new Date(Math.round((v - 25569) * 86400000));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const m = String(v).trim().match(/^(\d{2,4})[-./](\d{1,2})[-./](\d{1,2})/);
  if (!m) return '';
  let y = Number(m[1]); if (y < 100) y += 2000;
  return `${y}-${pad(m[2])}-${pad(m[3])}`;
}

// UTC 기준 일수 계산 (시간대 영향 없음)
const dnum = ymd => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
export function daysBetween(a, b) { return dnum(b) - dnum(a); }
export function addDays(ymd, n) {
  const t = new Date((dnum(ymd) + n) * 86400000);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
export function today() { return toYMD(new Date()); }

/**
 * 영업일수 계산
 * - 영업기산일(baseDate)부터 기준일까지
 * - 기준일 이전에 폐점했으면 null (영업 중이 아님)
 * - '영업일수 차감' 휴점 기간은 기준일까지 겹치는 일수만큼 차감
 */
export function businessDays(store, suspensions, refDate) {
  const base = store.baseDate;
  if (!base || base > refDate) return null;
  if (store.closeDate && store.closeDate <= refDate) return null;
  let days = daysBetween(base, refDate);
  for (const s of suspensions) {
    if (s.storeId !== store.id || s.mode !== '영업일수 차감' || !s.start) continue;
    const from = s.start > base ? s.start : base;
    const to = s.end && s.end < refDate ? s.end : refDate;
    if (to > from) days -= daysBetween(from, to);
  }
  return Math.max(0, days);
}

// 기준일 시점의 점주(운영차수)
export function tenureAt(tenures, storeId, refDate) {
  const list = tenures.filter(t => t.storeId === storeId).sort((a, b) => a.seq - b.seq);
  return list.find(t => (!t.startDate || t.startDate <= refDate) && (!t.endDate || t.endDate >= refDate)) || list[list.length - 1] || null;
}

export function sidoFromAddress(addr) {
  const a = String(addr || '').trim();
  const map = [['서울','서울'],['부산','부산'],['대구','대구'],['인천','인천'],['광주','광주'],['대전','대전'],['울산','울산'],['세종','세종'],['경기','경기'],['강원','강원'],['충청북','충북'],['충북','충북'],['충청남','충남'],['충남','충남'],['전북','전북'],['전라북','전북'],['전남','전남'],['전라남','전남'],['경상북','경북'],['경북','경북'],['경상남','경남'],['경남','경남'],['제주','제주']];
  for (const [k, v] of map) if (a.startsWith(k)) return v;
  return '';
}

export const toNum = v => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/[^\d.-]/g, ''));
  return isFinite(n) && String(v).match(/\d/) ? n : null;
};
export const fmt = n => (n === null || n === undefined || n === '') ? '' : Number(n).toLocaleString('ko-KR');
export const pyeong = m2 => (m2 ? Math.round(m2 / 3.3058 * 10) / 10 : null);
export const r2 = v => (v === null || v === undefined || v === '' || isNaN(v)) ? null : Math.round(Number(v) * 100) / 100;
export const fmtArea = v => { const x = r2(v); return x === null ? '' : x.toFixed(2); };
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const seqId = (storeId, seq) => `${storeId}-${String(seq).padStart(2, '0')}`;

// 검색: 입력창은 다시 그리지 않고 표의 행만 숨김/표시 (한글 조합 입력이 끊기지 않도록)
export function liveFilter(input, rows, onChange) {
  if (!input) return;
  const apply = () => {
    const q = input.value.trim().toLowerCase();
    for (const tr of rows()) tr.style.display = !q || tr.textContent.toLowerCase().includes(q) ? '' : 'none';
  };
  input.addEventListener('input', () => { onChange && onChange(input.value); apply(); });
  apply();
}
