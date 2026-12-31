// 일일마감 계산·보고서 (순수 함수, Firebase 의존 없음)
export const AR_BASE = '2026-01-01';          // 초기미수금 기준일(2025-12-31) 다음 날
export const AR_EXCLUDE = ['S09750'];         // 명동본점: 별도 관리 매장 → 미수금현황에서 제외
export const PAY = { cash: '단순현금', receipt: '현금영수', card: '신용카드', credit: '외상', ali: '알리페이', kakao: '카카오페이', tossCard: '토스페이카드', tossMoney: '토스페이머니', tossAcc: '토스페이계좌', online: '온라인결제', etc: '기타수단결제' };

const pad = n => String(n).padStart(2, '0');
export const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const utc = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
export const addDays = (s, n) => new Date(utc(s) + n * 864e5).toISOString().slice(0, 10);
export const gap = (a, b) => Math.round((utc(b) - utc(a)) / 864e5);
export const dow = s => '일월화수목금토'[new Date(utc(s)).getUTCDay()];
export const md = s => `${+s.slice(5, 7)}/${+s.slice(8)}`;
export const num = v => Math.round(v || 0).toLocaleString('ko-KR');
export const won = num;
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const squash = s => String(s ?? '').replace(/\s/g, '').toLowerCase();
export const shortName = s => String(s ?? '').replace(/^\s*둘둘치킨\s*-?\s*/, '').trim();
export const nameKey = s => squash(shortName(s)).replace(/-/g, '');
const N = v => typeof v === 'number' ? v : (Number(String(v ?? '').replace(/[^\d.-]/g, '')) || 0);
const add = (m, k, v) => m.set(k, (m.get(k) || 0) + v);

/* ---------- OKPOS 엑셀 읽기 ---------- */
export function parseOkpos(rows) {
  const title = squash(rows[0]?.[0]);
  if (/상품abc분석/.test(title)) throw new Error('상품 ABC 분석 파일은 일부 상품이 빠져 합계가 맞지 않습니다. OKPOS "상품별" 매출 화면에서 받은 파일을 올려주세요');
  const kind = title.includes('매장순위') ? 'stores' : /^상품별$|상품별매출현황/.test(title) ? 'items' : null;
  if (!kind) throw new Error('OKPOS 매장별매출분석 또는 상품별 매출 파일이 아닙니다');
  const line = rows.slice(0, 4).map(r => String(r?.[0] ?? '')).find(t => /\d{4}-\d{2}-\d{2}/.test(t)) || '';
  const ds = [...new Set(line.match(/\d{4}-\d{2}-\d{2}/g) || [])];
  if (!ds.length) throw new Error('파일에서 매출 날짜를 찾지 못했습니다');
  if (ds.length > 1) throw new Error(`기간 합계 파일입니다(${ds[0]} ~ ${ds[1]}). 하루씩 조회해서 받아주세요`);
  if (/총\s*1개점/.test(line)) throw new Error('한 매장만 조회한 파일입니다. 전체 매장으로 조회해서 받아주세요');
  const shop = line.match(/매장\s*:\s*([^,]+)/)?.[1].trim();
  if (shop && shop !== '전체') throw new Error(`한 매장(${shop})만 조회한 파일입니다. 매장을 "전체"로 조회해서 받아주세요`);
  const h = rows.findIndex(r => r.some(c => squash(c) === (kind === 'stores' ? '매장명' : '상품명')));
  if (h < 0) throw new Error('제목 줄을 찾지 못했습니다');
  const H = rows[h].map(squash), H2 = (rows[h + 1] || []).map(squash);
  const col = (...n) => { const i = H.findIndex(x => n.includes(x)); if (i < 0) throw new Error(`"${n[0]}" 칸이 없습니다. 파일 형식이 바뀌었는지 확인해주세요`); return i; };
  const total = rows.find((r, i) => i > h && squash(r[0]) === '합계');
  let out, net;
  if (kind === 'stores') {
    const c = { name: col('매장명'), gross: col('총매출액'), disc: col('총할인액'), net: col('실매출액'), supply: col('가액'), vat: col('부가세'), cnt: col('영수건수'), guests: col('객수') };
    const pay = Object.entries(PAY).map(([k, n]) => [k, H2.indexOf(n)]).filter(x => x[1] >= 0);
    out = rows.slice(h + 1).filter(r => /^\d+$/.test(String(r[0]).trim()) && r[c.name]).map(r => {
      const o = { name: String(r[c.name]).trim(), pay: {} };
      for (const k of ['gross', 'disc', 'net', 'supply', 'vat', 'cnt', 'guests']) o[k] = N(r[c[k]]);
      for (const [k, i] of pay) if (N(r[i])) o.pay[k] = N(r[i]);
      return o;
    });
    net = out.reduce((a, s) => a + s.net, 0);
    if (total && Math.abs(N(total[c.net]) - net) > 1) throw new Error(`합계가 맞지 않습니다(파일 합계 ${num(N(total[c.net]))}, 매장 합 ${num(net)}). 표시 매장 수를 늘려 다시 받아주세요`);
    if (!out.length) throw new Error('매장 매출이 한 건도 없습니다');
    return { kind, date: ds[0], stores: out, net };
  }
  const c = { code: col('상품코드'), name: col('상품명'), qty: col('수량', '판매수량'), net: col('실매출', '실매출액') };
  out = rows.slice(h + 1).filter(r => /^\d+$/.test(String(r[0]).trim()) && r[c.name]).map(r => ({ code: String(r[c.code]), name: String(r[c.name]).trim(), qty: N(r[c.qty]), net: N(r[c.net]) }));
  net = out.reduce((a, s) => a + s.net, 0);
  if (total && Math.abs(N(total[c.net]) - net) > 1) throw new Error(`합계가 맞지 않습니다(파일 합계 ${num(N(total[c.net]))}, 상품 합 ${num(net)})`);
  if (!out.length) throw new Error('상품 매출이 한 건도 없습니다');
  return { kind, date: ds[0], items: out, net };
}

export const operating = (s, d) => (!s.firstContractDate || s.firstContractDate <= d) && !(s.closeDate && s.closeDate <= d) && s.status !== '오픈예정';
export function matchStore(name, stores, alias, date) {
  const k = nameKey(name); if (alias[k]) return alias[k];
  const c = stores.filter(s => nameKey(s.name) === k);
  if (c.length > 1) { const o = c.filter(s => operating(s, date)); return o.length === 1 ? o[0].id : ''; }
  return c[0]?.id || '';
}
export const sumStores = l => l.reduce((a, s) => { for (const k of ['gross', 'disc', 'net', 'supply', 'vat', 'cnt']) a[k] += s[k] || 0; a.n++; return a; }, { gross: 0, disc: 0, net: 0, supply: 0, vat: 0, cnt: 0, n: 0 });

/* ---------- 메뉴 ---------- */
const LIQ = /^양주|순하리|맥주|생맥|\d+cc|소주|참이슬|처음처럼|진로|좋은데이|잎새주|한라산|카스|테라|켈리|클라우드|크러시|한맥|하이트|카프리|버드와이저|코로나|호가든|스텔라|하이네켄|칭따오|칭다오|코젤|기네스|블랑|아사히|산토리|삿포로|하이볼|청하|매화수|막걸리|동동주|백세주|복분자|와인|사케|위스키|보드카|고량주|연태|칵테일|모히토|무알콜|논알콜/;
const LIQ_EXACT = /^(\(배\)|\(포장\))?(새로|린|대선|맥스|오비|ob)(\(.*\))?$/;
// 음료: 이름 전체가 음료일 때만 (치킨+음료 세트 메뉴는 메뉴로 남김)
const DRINK = /^(\(배\)|\(포장\)|\(포\))?(제로|코카|펩시|칠성)*(콜라|사이다|환타|파인환타|스프라이트|펩시|탐스|웰치스|밀키스|캔음료|음료|탄산|주스|쥬스|[가-힣]{1,5}(주스|쥬스|에이드|사이다)|갈아만든배|샤인봉봉|봉봉|토닉워터|우롱차|녹차|식혜|수정과|커피|아메리카노|생수|물|싱하레몬|핫식스|레드불|이온)(제로|수|류|추가|사이즈|size-?up|파인애플|오렌지|포도|유자|\d+(\.\d+)?(ml|l)?|\([^)]*\)|\/)*$/;
// 메뉴가 아닌 항목 (배달·포장비, 옵션·추가금, 이름 없는 항목)
const NOT_MENU = /^(배달앱|배달료|배달대행료|선결제\d*|배달팁|카드결제|직원호출|포장할인|물티슈|추가메뉴|추가|포장|천원추가|1인분|맛변경|기타\d*(\(.*\))?)$/;
export const itemKind = name => { const k = squash(name); return LIQ.test(k) || LIQ_EXACT.test(k) ? '주류' : DRINK.test(k) ? '음료' : ''; };
export function mergeItems(items, liquor) {
  const m = new Map();
  for (const i of items) {
    const k = squash(i.name); if (NOT_MENU.test(k)) continue;
    const o = m.get(k) || { name: i.name, qty: 0, net: 0, kind: liquor.add.includes(k) ? (itemKind(k) || '제외') : liquor.remove.includes(k) ? '' : itemKind(k) };
    o.qty += i.qty; o.net += i.net; m.set(k, o);
  }
  return [...m.values()].sort((a, b) => b.net - a.net || b.qty - a.qty);
}

/* ---------- 보고서 계산 ---------- */
export function buildReport({ date: D, stores, posMonthly, daily, items, liquor, sales, deps, sijaeStores }) {
  const P = addDays(D, -1), W = addDays(D, -7), warnings = [];
  const hub = new Map(stores.map(s => [s.id, s])), sj = new Map(sijaeStores.map(s => [s.code, s]));
  const nm = (id, alt) => hub.get(id)?.name || shortName(sj.get(id)?.name || alt || id);
  const day = daily.get(D), pd = daily.get(P), wd = daily.get(W);
  const idx = d => new Map((d?.stores || []).map(s => [s.id || s.name, s]));
  const T = idx(day), TP = idx(pd), TW = idx(wd);

  // 매출시재: 매장별 집계를 한 번에
  const shipD = new Map(), shipP = new Map(), shipW = new Map(), depD = new Map(), depN = new Map(), arS = new Map(), arD = new Map(), arSP = new Map(), arDP = new Map(), last = new Map();
  const prod = new Map(), trend = new Map(); for (let i = 6; i >= 0; i--) trend.set(addDays(D, -i), 0);
  const m0 = D.slice(0, 8) + '01', pmEnd = addDays(m0, -1), pm0 = pmEnd.slice(0, 8) + '01', pmD = pm0.slice(0, 8) + pad(Math.min(+D.slice(8), +pmEnd.slice(8)));
  const ship = { lines: 0, total: 0, taxable: 0, exempt: 0, prev: 0, week: 0, mtd: 0, pmtd: 0 }; const badShip = new Set();
  for (const r of sales) {
    const v = r.outTotal || 0, k = r.storeCode, d = r.date;
    if (d >= AR_BASE && d <= D) { add(arS, k, v); if (d <= P) add(arSP, k, v); }
    if (trend.has(d)) trend.set(d, trend.get(d) + v);
    if (d >= m0 && d <= D) ship.mtd += v; if (d >= pm0 && d <= pmD) ship.pmtd += v;
    if (d === P) { add(shipP, k, v); ship.prev += v; } if (d === W) { add(shipW, k, v); ship.week += v; }
    if (d !== D) continue;
    ship.lines++; ship.total += v; add(shipD, k, v); if (r.taxType === '면세') ship.exempt += v; else ship.taxable += v;
    if (!sj.has(k)) badShip.add(`${r.storeName || ''}(${k || '코드 없음'})`);
    const pk = r.productCode || r.productName, o = prod.get(pk) || { name: r.productName || pk, unit: r.unit || '', qty: 0, total: 0, stores: new Set() };
    o.qty += r.outQty || 0; o.total += v; o.stores.add(k); prod.set(pk, o);
  }
  const dep = { count: 0, total: 0, prev: 0, week: 0, mtd: 0, list: [] };
  for (const r of deps) {
    const v = r.inAmt || 0, k = r.storeCode, d = r.date;
    if (sj.has(k)) {
      if (d >= AR_BASE && d <= D) { add(arD, k, v); if (d <= P) add(arDP, k, v); }
      if (v > 0 && d <= D && d > (last.get(k) || '')) last.set(k, d);
    }
    if (r.noteType !== '가맹점 입금' || !v) continue;
    if (d === D && !sj.has(k)) warnings.push(`입금 ${num(v)}원의 매장코드가 ${k ? `"${k}"로 매출시재에 없습니다` : '비어 있습니다'}. 미수금에서 빠집니다 (${r.detail || r.storeName || '내용 없음'})`);
    if (!sj.has(k)) continue;
    if (d === P) dep.prev += v; if (d === W) dep.week += v; if (d >= m0 && d <= D) dep.mtd += v;
    if (d === D) { dep.count++; dep.total += v; add(depD, k, v); add(depN, k, 1); }
  }
  if (badShip.size) warnings.push(`출고 자료의 매장코드가 매출시재에 없습니다: ${[...badShip].join(', ')}`);

  // 미수금
  const arOf = (s, a, b) => (s.initBalance || 0) + (a.get(s.code) || 0) - (b.get(s.code) || 0);
  const arAll = sijaeStores.map(s => ({ id: s.code, name: nm(s.code), status: s.status, limit: s.limit || 0, ar: arOf(s, arS, arD), prev: arOf(s, arSP, arDP), last: last.get(s.code) || '', days: last.get(s.code) ? gap(last.get(s.code), D) : null }));
  const arMap = new Map(arAll.map(a => [a.id, a]));
  const arL = arAll.filter(a => !AR_EXCLUDE.includes(a.id)).sort((a, b) => b.ar - a.ar);
  const ar = { list: arL.filter(a => a.ar), total: arL.reduce((t, a) => t + a.ar, 0), prev: arL.reduce((t, a) => t + a.prev, 0), plus: arL.filter(a => a.ar > 0).length, minus: arL.filter(a => a.ar < 0).length, over: arL.filter(a => a.limit > 0 && a.ar > a.limit).length };

  // 매장 매출 + 비교
  const since = addDays(D, -35), hist = new Set();
  for (const [d, x] of daily) if (d >= since && d < D) x.stores.forEach(s => s.id && hist.add(s.id));
  const mFrom = addDays(D, -120).slice(0, 7);
  for (const p of posMonthly) if (p.month >= mFrom && p.month <= D.slice(0, 7) && ((p.posActual || 0) > 0 || (p.posSupply || 0) > 0)) hist.add(p.storeId);
  const ops = stores.filter(s => operating(s, D)), ids = new Set(ops.map(s => s.id));
  const extra = [...T.values()].filter(s => !ids.has(s.id)).map(s => ({ id: s.id, name: shortName(s.name), k: s.id || s.name }));
  if (extra.some(e => !e.id)) warnings.push(`통합관리 점포와 연결되지 않은 POS 매장: ${extra.filter(e => !e.id).map(e => e.name).join(', ')}`);
  const all = [...ops.map(s => ({ id: s.id, name: s.name, k: s.id })), ...extra].map(s => {
    const t = T.get(s.k);
    return { id: s.id, name: s.name, state: t ? '' : !day ? '미등록' : hist.has(s.id) ? '당일 매출 없음' : '포스자료없음',
      net: t?.net ?? null, cnt: t?.cnt || 0, disc: t?.disc || 0, prev: TP.get(s.k)?.net ?? null, week: TW.get(s.k)?.net ?? null,
      ship: shipD.get(s.id) || 0, dep: depD.get(s.id) || 0, ar: AR_EXCLUDE.includes(s.id) ? null : (arMap.get(s.id)?.ar ?? 0) };
  }).sort((a, b) => (b.net ?? -1) - (a.net ?? -1) || a.state.localeCompare(b.state, 'ko') || a.name.localeCompare(b.name, 'ko'));
  const S = sumStores(day?.stores || []);
  const pay = Object.entries(PAY).map(([k, n]) => ({ name: n, v: (day?.stores || []).reduce((a, s) => a + (s.pay?.[k] || 0), 0) })).filter(x => x.v).sort((a, b) => b.v - a.v);
  const mt = [...daily].filter(([d]) => d >= m0 && d <= D);
  const merged = items ? mergeItems(items.items, liquor) : [];
  const food = merged.filter(i => !i.kind), foodNet = food.reduce((a, i) => a + i.net, 0);
  if (day && items && Math.abs(day.net - items.net) > 1) warnings.push(`매장별 합계(${num(day.net)})와 상품별 합계(${num(items.net)})가 다릅니다. 같은 시점에 받은 파일인지 확인해주세요`);

  const sk = new Set([...shipD.keys(), ...shipP.keys(), ...shipW.keys()]);
  ship.stores = shipD.size;
  ship.list = [...sk].map(k => ({ id: k, name: nm(k), now: shipD.get(k) ?? null, prev: shipP.get(k) ?? null, week: shipW.get(k) ?? null, pos: T.get(k)?.net ?? null })).sort((a, b) => (b.now ?? -1) - (a.now ?? -1) || (b.week || 0) - (a.week || 0));
  ship.products = [...prod.values()].map(p => ({ ...p, stores: p.stores.size })).sort((a, b) => b.total - a.total);
  ship.trend = [...trend].map(([d, v]) => ({ d, v }));
  dep.list = [...depD].map(([k, v]) => ({ id: k, name: nm(k), v, n: depN.get(k), ar: AR_EXCLUDE.includes(k) ? null : arMap.get(k)?.ar ?? 0 })).sort((a, b) => b.v - a.v);
  dep.stores = dep.list.length;
  return {
    date: D, prevDate: P, weekDate: W, warnings,
    pos: { has: !!day, sum: S, prev: pd ? pd.net : null, week: wd ? wd.net : null, mtd: mt.reduce((a, [, x]) => a + x.net, 0), mtdDays: mt.length, ops: ops.length, all, pay,
      none: all.filter(s => s.state === '포스자료없음').map(s => ({ id: s.id, name: s.name, ship: s.ship, last: arMap.get(s.id)?.last || '' })), zero: all.filter(s => s.state === '당일 매출 없음').map(s => ({ id: s.id, name: s.name, ship: s.ship, last: arMap.get(s.id)?.last || '' })) },
    items: { has: !!items, count: items?.items.length || 0, net: items?.net || 0, top: food.slice(0, 30), foodNet, liquorNet: merged.filter(i => i.kind === '주류').reduce((a, i) => a + i.net, 0), drinkNet: merged.filter(i => i.kind === '음료').reduce((a, i) => a + i.net, 0) },
    ship, dep, ar
  };
}
export const signature = r => [r.pos.sum.net, r.pos.sum.n, r.items.net, r.ship.lines, r.ship.total, r.dep.count, r.dep.total, r.ar.total].map(Math.round).join('|');

/* ---------- 보고서 화면 ---------- */
const man = v => { const a = Math.round(Math.abs(v) / 1e4), e = Math.floor(a / 1e4), m = a % 1e4; return (v < 0 ? '−' : '') + (e ? `${e}억${m ? ' ' + num(m) + '만' : ''}` : `${num(m)}만`) + '원'; };
const diff = (a, b, label) => { if (b === null || b === undefined || !b) return `${label} 자료 없음`; const p = (a - b) / Math.abs(b) * 100; return `${label} ${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p).toFixed(1)}%`; };
const chg = v => v > 0 ? `${man(v)} 증가` : v < 0 ? `${man(-v)} 감소` : '변동 없음';
const c = v => v === null || v === undefined ? '<td class="num dr-mut">—</td>' : `<td class="num">${num(v)}</td>`;
const cd = (a, b) => { if (a === null || a === undefined || !b) return '<td class="num dr-mut">—</td>'; const p = (a - b) / Math.abs(b) * 100; return `<td class="num ${p < 0 ? 'dr-red' : 'dr-blue'}">${p > 0 ? '+' : ''}${p.toFixed(0)}%</td>`; };
const table = (head, rows, sum) => `<div class="dr-scroll"><table class="dr-t"><thead><tr>${head.map(h => h[0] === '#' ? `<th class="num">${h.slice(1)}</th>` : `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}${sum || ''}</tbody></table></div>`;
const kpi = (l, v, s, blue) => `<div class="dr-kpi"><span>${l}</span><b class="${blue ? 'dr-blue' : ''}">${v}</b><small>${s}</small></div>`;
const sec = (n, en, t, sub, body) => `<section class="dr-sec"><div class="dr-no">${n} / ${en}</div><h2>${t}</h2><p class="dr-sub">${sub}</p>${body}</section>`;
const bars = list => { const mx = Math.max(1, ...list.map(x => x.v)); return `<div class="dr-bars">${list.map((x, i) => `<div><em>${x.v ? num(Math.round(x.v / 1e4)) + '만' : '—'}</em><i class="${i === list.length - 1 ? 'on' : ''}" style="height:${Math.max(x.v > 0 ? 2 : 0, x.v / mx * 110)}px"></i><span>${md(x.d)} ${dow(x.d)}</span></div>`).join('')}</div>`; };

export const cardRows = r => [
  { label: '가맹점 매출', value: r.pos.has ? man(r.pos.sum.net) : '미등록', note: r.pos.has ? `${r.pos.sum.n}개 매장 · 배달매출 제외` : '엑셀 업로드 전' },
  { label: '가맹점 출고', value: man(r.ship.total), note: `${r.ship.stores}개 매장` },
  { label: '가맹점 입금', value: man(r.dep.total), note: `${r.dep.count}건` },
  { label: '미수금현황', value: man(r.ar.total), note: `전일보다 ${chg(r.ar.total - r.ar.prev)}` }];
export function cardHtml(r) {
  return `<div class="dr-card"><div class="dr-chead"><b>매출[콩자]</b><span>${r.date} (${dow(r.date)})</span></div>
    ${cardRows(r).map(x => `<div class="dr-crow"><span>${x.label}</span><b>${x.value}</b><small>${x.note}</small></div>`).join('')}</div>`;
}
export function reportHtml(r) {
  const p = r.pos, s = r.ship, d = r.dep, a = r.ar, wk = `지난주 ${dow(r.date)}요일 대비`;
  const memo = '<p class="dr-memo">* 배달매출 집계안됨 (OKPOS 포스 매출만 포함)</p>';
  const need = t => `<div class="dr-empty">${t} 엑셀이 아직 등록되지 않았습니다.</div>`;
  const top30 = p.all.filter(x => x.net !== null).slice(0, 30), topSum = top30.reduce((t, x) => t + x.net, 0);
  const stopped = a.list.filter(x => x.ar > 0 && x.status !== '폐업' && x.days !== null && x.days >= 14).sort((x, y) => y.days - x.days);
  const long = stopped[0];
  const noRows = (l, t) => l.map(x => `<tr><td><b>${esc(x.name)}</b></td><td>${t}</td>${c(x.ship || null)}<td>${x.last ? md(x.last) : '—'}</td></tr>`);
  return `<div class="dr-rep">
  <header class="dr-top"><span>22 CHICKEN / DAILY CLOSING</span><span>일일마감 보고 · ${r.date} (${dow(r.date)})</span></header>
  <div class="dr-hero"><div><div class="dr-brand">22 CHICKEN</div><h1>둘둘치킨<br>일일마감 보고</h1><p>${r.date.replace(/-/g, '. ')} ${dow(r.date)}요일 마감</p></div>${cardHtml(r)}</div>
  ${sec('01', 'OVERVIEW', '핵심 요약', '매출은 OKPOS 실매출, 출고·입금·미수금은 매출시재 기준입니다.', `
    <div class="dr-kpis">${kpi('가맹점 매출', p.has ? num(p.sum.net) + '원' : '미등록', p.has ? diff(p.sum.net, p.week, wk) : '엑셀 업로드 필요', 1)}${kpi('가맹점 출고', num(s.total) + '원', diff(s.total, s.week, wk), 1)}${kpi('가맹점 입금', num(d.total) + '원', diff(d.total, d.week, wk), 1)}${kpi('미수금', num(a.total) + '원', `전일보다 ${chg(a.total - a.prev)}`)}</div>
    <div class="dr-key"><b>핵심 요약</b><p>${p.has ? `${p.ops}개 가맹점 중 ${p.sum.n}곳에서 매출 ${man(p.sum.net)}이 집계됐고, 1위는 ${esc(p.all[0].name)} ${man(p.all[0].net)}입니다. ` : ''}출고 ${man(s.total)}, 입금 ${man(d.total)}으로 미수금은 전일보다 ${chg(a.total - a.prev)}했습니다.${long ? ` 미수금이 있는데 14일 이상 입금이 없는 영업 매장은 ${stopped.length}곳이며, 가장 오래된 곳은 ${esc(long.name)}(${long.days}일)입니다.` : ''}</p></div>`)}
  ${sec('02', 'STORE SALES', '가맹점 매출', `${p.has ? `평균 ${num(p.sum.net / p.sum.n)}원 · 영수 ${num(p.sum.cnt)}건 · 건단가 ${num(p.sum.net / (p.sum.cnt || 1))}원 · 할인 ${num(p.sum.disc)}원` : 'OKPOS 매장별매출분석 기준'}`, !p.has ? need('매장별매출분석') : `
    <div class="dr-kpis">${kpi('실매출', num(p.sum.net) + '원', diff(p.sum.net, p.prev, '전일 대비'), 1)}${kpi('매출 매장', `${p.sum.n}곳`, `영업 중 ${p.ops}곳`)}${kpi('당일 매출 없음', `${p.zero.length}곳`, '평소에는 자료가 있는 매장')}${kpi('이번 달 누적', num(p.mtd) + '원', `등록된 ${p.mtdDays}일 합계`)}</div>
    <h3>매장별 매출 상위 30</h3>${memo}
    ${table(['순위', '매장', '#실매출', '#비중', '#영수건수', '#건단가', '#전일 대비', `#${wk}`], top30.map((x, i) => `<tr><td>${i + 1}</td><td><b>${esc(x.name)}</b></td>${c(x.net)}<td class="num">${(x.net / p.sum.net * 100).toFixed(1)}%</td>${c(x.cnt)}${c(x.cnt ? x.net / x.cnt : null)}${cd(x.net, x.prev)}${cd(x.net, x.week)}</tr>`), `<tr class="dr-sum"><td></td><td>상위 ${top30.length}곳</td>${c(topSum)}<td class="num">${(topSum / p.sum.net * 100).toFixed(1)}%</td><td colspan="4"></td></tr>`)}
    <h3>전체 가맹점 비교 (${p.all.length}곳)</h3>${memo}
    ${table(['매장', '#매출', '#전일', '#지난주 같은 요일', '#출고', '#입금', '#미수금'], p.all.map(x => `<tr><td><b>${esc(x.name)}</b></td>${x.net === null ? `<td class="num ${x.state === '포스자료없음' ? 'dr-mut' : 'dr-red'}">${x.state === '포스자료없음' ? '[포스자료없음]' : x.state}</td>` : c(x.net)}${c(x.prev)}${c(x.week)}${c(x.ship || null)}${c(x.dep || null)}${x.ar === null ? '<td class="num dr-mut">별도 관리</td>' : c(x.ar)}</tr>`), `<tr class="dr-sum"><td>합계</td>${c(p.sum.net)}${c(p.prev)}${c(p.week)}${c(s.total)}${c(d.total)}<td></td></tr>`)}
    <h3>매출자료 없는 매장 (${p.zero.length + p.none.length}곳)</h3><p class="dr-sub">당일 매출 없음은 휴무이거나 포스 매출이 전송되지 않은 경우입니다. 포스자료없음은 최근 자료가 전혀 없는 매장입니다.</p>
    ${table(['매장', '구분', '#당일 출고', '마지막 입금'], [...noRows(p.zero, '<span class="dr-red">당일 매출 없음</span>'), ...noRows(p.none, '[포스자료없음]')])}
    <h3>결제수단</h3>${table(['결제수단', '#금액', '#비중'], p.pay.map(x => `<tr><td>${x.name}</td>${c(x.v)}<td class="num">${(x.v / p.sum.net * 100).toFixed(1)}%</td></tr>`))}`)}
  ${sec('03', 'MENU', '메뉴별 상위 30', r.items.has ? `주류·음료 제외, 메뉴만 집계 · 이름이 같은 메뉴는 합산 · 메뉴 ${num(r.items.foodNet)}원, 주류 ${num(r.items.liquorNet)}원, 음료 ${num(r.items.drinkNet)}원` : 'OKPOS 상품별 매출현황 기준', !r.items.has ? need('상품별 매출현황') : memo + table(['순위', '메뉴', '#수량', '#실매출', '#비중'], r.items.top.map((x, i) => `<tr><td>${i + 1}</td><td><b>${esc(x.name)}</b></td>${c(x.qty)}${c(x.net)}<td class="num">${(x.net / r.items.foodNet * 100).toFixed(1)}%</td></tr>`)))}
  ${sec('04', 'SHIPMENT', '가맹점 출고', `${s.stores}개 매장 · ${num(s.lines)}건 · 부가세 포함`, `
    <div class="dr-kpis">${kpi('출고 합계', num(s.total) + '원', diff(s.total, s.prev, '전일 대비'), 1)}${kpi('과세 품목', num(s.taxable) + '원', s.total ? `${(s.taxable / s.total * 100).toFixed(1)}%` : '—')}${kpi('면세 품목', num(s.exempt) + '원', s.total ? `${(s.exempt / s.total * 100).toFixed(1)}%` : '—')}${kpi('이번 달 누적', num(s.mtd) + '원', diff(s.mtd, s.pmtd, '지난달 같은 기간'))}</div>
    <h3>최근 7일 출고</h3>${bars(s.trend)}
    <h3>매장별 출고 (${s.stores}곳)</h3>${table(['순위', '매장', '#출고액', '#비중', '#전일', '#지난주 같은 요일', '#당일 매장매출'], s.list.filter(x => x.now !== null).map((x, i) => `<tr><td>${i + 1}</td><td><b>${esc(x.name)}</b></td>${c(x.now)}<td class="num">${(x.now / (s.total || 1) * 100).toFixed(1)}%</td>${c(x.prev)}${c(x.week)}${c(x.pos)}</tr>`), `<tr class="dr-sum"><td></td><td>합계</td>${c(s.total)}<td></td>${c(s.prev)}${c(s.week)}<td></td></tr>`)}
    ${s.list.some(x => x.now === null && x.week) ? `<h3>지난주 같은 요일에는 출고했지만 오늘은 없는 매장</h3>${table(['매장', '#지난주 같은 요일', '#전일'], s.list.filter(x => x.now === null && x.week).map(x => `<tr><td><b>${esc(x.name)}</b></td>${c(x.week)}${c(x.prev)}</tr>`))}` : ''}
    <h3>품목별 출고 상위 30</h3>${table(['순위', '품목', '#수량', '단위', '#매장수', '#금액', '#비중'], s.products.slice(0, 30).map((x, i) => `<tr><td>${i + 1}</td><td><b>${esc(x.name)}</b></td>${c(x.qty)}<td>${esc(x.unit)}</td>${c(x.stores)}${c(x.total)}<td class="num">${(x.total / (s.total || 1) * 100).toFixed(1)}%</td></tr>`))}`)}
  ${sec('05', 'DEPOSIT', '가맹점 입금', `${d.stores}개 매장 · ${d.count}건 · 이번 달 누적 ${num(d.mtd)}원`, table(['순위', '매장', '#입금액', '#건수', '#입금 후 미수금'], d.list.map((x, i) => `<tr><td>${i + 1}</td><td><b>${esc(x.name)}</b></td>${c(x.v)}${c(x.n)}${x.ar === null ? '<td class="num dr-mut">별도 관리</td>' : c(x.ar)}</tr>`), `<tr class="dr-sum"><td></td><td>합계</td>${c(d.total)}${c(d.count)}<td></td></tr>`))}
  ${sec('06', 'RECEIVABLES', '미수금현황', '명동본점은 별도 관리 매장이라 제외했습니다.', `
    <div class="dr-kpis">${kpi('미수금 합계', num(a.total) + '원', `전일보다 ${chg(a.total - a.prev)}`, 1)}${kpi('미수금 있는 매장', `${a.plus}곳`, '잔액 0원 초과')}${kpi('초과입금 매장', `${a.minus}곳`, '받을 돈보다 더 입금')}${kpi('한도 초과', `${a.over}곳`, '한도가 등록된 매장 기준')}</div>
    ${table(['매장', '#미수금', '#전일 대비', '#한도', '#한도 잔여', '마지막 입금', '#경과일'], a.list.map(x => `<tr><td><b>${esc(x.name)}</b>${x.status === '폐업' ? ' <span class="dr-mut">폐점</span>' : ''}</td>${c(x.ar)}${x.ar === x.prev ? '<td class="num dr-mut">—</td>' : `<td class="num ${x.ar > x.prev ? 'dr-red' : 'dr-blue'}">${x.ar > x.prev ? '+' : '−'}${num(Math.abs(x.ar - x.prev))}</td>`}${c(x.limit || null)}${x.limit ? `<td class="num ${x.limit < x.ar ? 'dr-red' : ''}">${num(x.limit - x.ar)}</td>` : c(null)}<td>${x.last ? md(x.last) : '—'}</td><td class="num ${x.days >= 14 && x.ar > 0 ? 'dr-red' : ''}">${x.days === null ? '—' : x.days + '일'}</td></tr>`), `<tr class="dr-sum"><td>합계</td>${c(a.total)}<td class="num">${num(a.total - a.prev)}</td><td colspan="4"></td></tr>`)}`)}
  <footer class="dr-foot"><span>22 CHICKEN · DAILY CLOSING REPORT</span><span>${r.date}</span></footer></div>`;
}
export function reportSheets(r) {
  const p = r.pos, s = r.ship;
  return [
    ['요약', [['기준일', r.date], ['가맹점 매출', p.sum.net], ['매출 매장수', p.sum.n], ['가맹점 출고', s.total], ['가맹점 입금', r.dep.total], ['미수금(명동본점 제외)', r.ar.total], ['비고', '배달매출 집계안됨']]],
    ['전체가맹점', [['매장코드', '매장', '매출', '구분', '영수건수', '할인', '전일', '지난주같은요일', '출고', '입금', '미수금'], ...p.all.map(x => [x.id, x.name, x.net ?? '', x.state === '포스자료없음' ? '[포스자료없음]' : x.state, x.cnt, x.disc, x.prev ?? '', x.week ?? '', x.ship, x.dep, x.ar ?? '별도 관리'])]],
    ['메뉴상위30', [['순위', '메뉴', '수량', '실매출'], ...r.items.top.map((x, i) => [i + 1, x.name, x.qty, x.net])]],
    ['매장별출고', [['매장코드', '매장', '출고액', '전일', '지난주같은요일'], ...s.list.map(x => [x.id, x.name, x.now ?? '', x.prev ?? '', x.week ?? ''])]],
    ['품목별출고', [['품목', '단위', '수량', '매장수', '금액'], ...s.products.map(x => [x.name, x.unit, x.qty, x.stores, x.total])]],
    ['입금', [['매장코드', '매장', '입금액', '건수'], ...r.dep.list.map(x => [x.id, x.name, x.v, x.n])]],
    ['미수금', [['매장코드', '매장', '상태', '미수금', '전일', '한도', '마지막입금', '경과일'], ...r.ar.list.map(x => [x.id, x.name, x.status, x.ar, x.prev, x.limit, x.last, x.days ?? ''])]]
  ];
}
