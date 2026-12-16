// 서버 함수: 기준 데이터 (DB ref_* 표)
//   GET /api/ref?ws=demo&h=<받아 둔 해시>  → { h, data } (바뀐 게 없으면 { h, unchanged: true }, 표가 비었으면 { empty: true })
// data는 js/data.js(window.DEMO)와 같은 모양입니다: staff · roster · contacts · agencies · deathGroups · locations ·
//   procedures · emergency · patrolRounds · hqReports · hqReportTimes · commonItems · defaultDeptId
//   POST /api/ref { ws, key: 'hqReportTimes', value: ['22:00', …] } → 본부 화면에서 정한 하루 정시보고 시각 저장. 앱이 당직마다 근무 시간(shiftTimes) 안의 시각만 씀
// 앱은 이 값으로 js/data.js 값을 대신하고, 서버가 안 되면 js/data.js 값을 씁니다. 편성·대상자·제외일·운영 설정·순찰 구역은 관리자 페이지(admin.html, /api/admin)에서, 그 밖의 표는 D1 콘솔에서 고칩니다.
// 보호: 시연용 접근 코드(Secret DEMO_PASSCODE). 사람별 인증이 아닙니다(운영 전환 과제).

const WS_RE = /^[A-Za-z0-9_-]{1,40}$/;

// 실 고유 id 규칙 (migrations/0007 · js/app.js roomsOf와 같음)
function roomIdOf(locId, ord) { return 'r' + String(locId).replace(/^loc/, '') + String(ord + 1).padStart(2, '0'); }
function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}
function sameCode(a, b) {
  a = String(a || ''); b = String(b || '');
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

// 시연 기간 출입증(/api/login이 이름 · 생년월일을 확인하고 준 서명 토큰 't1.직원id.만료ms.서명')도 데모 코드 대신 받습니다. 서명 열쇠는 DEMO_PASSCODE
async function passOk(h, code) {
  h = String(h || '');
  if (!code) return false;
  if (sameCode(h, code)) return true;
  const p = h.split('.');
  if (p.length !== 4 || p[0] !== 't1' || !(+p[2] > Date.now())) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(p[0] + '.' + p[1] + '.' + p[2])))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return sameCode(p[3], sig);
}
// 짧은 해시 (바뀌었는지 확인용)
function hash(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + s.length.toString(36); }
function parse(v, d) { try { return JSON.parse(v); } catch (e) { return d; } }

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({ error: '데이터베이스(DB)가 연결되지 않았습니다' }, 503);
  if (!env.DEMO_PASSCODE) return json({ error: 'DEMO_PASSCODE 환경 변수가 없습니다' }, 503);
  if (!(await passOk(request.headers.get('x-demo-passcode'), env.DEMO_PASSCODE))) return json({ error: '접근 코드가 맞지 않습니다' }, 401);
  const url = new URL(request.url);
  const ws = url.searchParams.get('ws') || 'demo';
  if (!WS_RE.test(ws)) return json({ error: 'ws 형식 오류' }, 400);

  let data;
  try { data = await buildRef(env.DB, ws); } catch (e) {
    return json({ error: '기준 데이터 표가 없습니다 (migrations/0002_reference.sql 실행 필요)' }, 503);
  }
  if (!data) return json({ empty: true });
  const h = hash(JSON.stringify(data));
  if (url.searchParams.get('h') === h) return json({ h, unchanged: true });
  return json({ h, data });
}

// 기준 데이터 모으기 (js/data.js의 window.DEMO와 같은 모양). 표가 비었으면 null. 관리자 페이지(admin.js)도 씁니다.
export async function buildRef(db, ws) {
  const q = (sql) => db.prepare(sql).bind(ws).all().then((r) => r.results || []);
  let t;
  try {
    t = await Promise.all([
      q('SELECT * FROM ref_staff WHERE ws = ? ORDER BY ord'),
      q('SELECT * FROM ref_roster_order WHERE ws = ? ORDER BY ord'),
      q('SELECT * FROM ref_holidays WHERE ws = ? ORDER BY date'),
      q('SELECT * FROM ref_roster_exclusions WHERE ws = ? ORDER BY id'),
      q('SELECT * FROM ref_roster_swaps WHERE ws = ? ORDER BY day_offset'),
      q("SELECT * FROM ref_settings WHERE ws = ? AND key NOT LIKE 'floorDrawing:%'"),   // 도면 그림은 관리자 화면에서만
      q('SELECT * FROM ref_contacts WHERE ws = ? ORDER BY ord'),
      q('SELECT * FROM ref_agencies WHERE ws = ? ORDER BY ord'),
      q('SELECT * FROM ref_death_groups WHERE ws = ? ORDER BY ord'),
      q('SELECT * FROM ref_death_group_members WHERE ws = ? ORDER BY group_id, ord'),
      q('SELECT * FROM ref_locations WHERE ws = ? ORDER BY ord'),
      q('SELECT * FROM ref_rooms WHERE ws = ? ORDER BY loc_id, ord'),
      q('SELECT * FROM ref_procedures WHERE ws = ? ORDER BY rowid'),
      q('SELECT * FROM ref_emergency WHERE ws = ? ORDER BY rowid')
    ]);
  } catch (e) {
    throw e;
  }
  const [staff, order, holidays, excl, swaps, settings, contacts, agencies, groups, members, locs, rooms, procs, emerg] = t;
  if (!staff.length) return null;

  const set = {};
  settings.forEach((s) => { set[s.key] = parse(s.value, null); });
  const data = {
    staff: staff.map((s) => ({ id: s.id, grade: s.grade, name: s.name, dept: s.dept, birth: s.birth, role: s.role, org: s.org })),
    roster: {
      order: order.map((o) => o.staff_id),
      anchorStaffId: set.anchorStaffId || (order[0] && order[0].staff_id) || null,
      holidays: holidays.map((h) => h.date),
      exclusions: excl.map((e) => ({ staffId: e.staff_id, from: e.from_offset, to: e.to_offset, reason: e.reason })),
      swaps: swaps.map((w) => ({ offset: w.day_offset, to: w.to_staff_id, reason: w.reason, approvedBy: w.approved_by }))
    },
    contacts: contacts.map((c) => ({ deptId: c.dept_id, dept: c.dept, name: c.name, role: c.role, phone: c.phone })),
    agencies: agencies.map((a) => Object.assign({ id: a.id, name: a.name, desc: a.descr, phone: a.phone }, a.emergency ? { emergency: true } : {}, a.tags ? { tags: parse(a.tags, []) || [] } : {})),
    deathGroups: groups.map((g) => ({ id: g.id, name: g.name, members: members.filter((m) => m.group_id === g.id).map((m) => m.member) })),
    locations: locs.map((l) => ({
      id: l.id, name: l.name, place: l.place, deptId: l.dept_id,
      map: { x: l.map_x, y: l.map_y, w: l.map_w, h: l.map_h },
      // 실 고유 id (실 QR). 0007 전 표면 규칙으로 만듦: 'r' + 층 번호 + 두 자리 순서
      rooms: rooms.filter((r) => r.loc_id === l.id).map((r) => Object.assign({ id: r.id || roomIdOf(l.id, r.ord), name: r.name }, r.restricted ? { restricted: true } : {}, r.off ? { off: true } : {}))
    })),
    procedures: {},
    emergency: {}
  };
  // 관리자 페이지 표 (0004_admin.sql). 표가 없으면 건너뜁니다. 값이 있을 때만 넣어 data.js와 같은 모양을 유지합니다.
  //   roster.days  : 확정한 달의 날짜별 편성 { 'YYYY-MM-DD': { '평일 숙직': 's1' } }
  //   roster.off   : 날짜별 제외일 [{ staffId, date, reason }]
  //   roster.kinds : 직원별로 설 수 있는 당직 { s1: ['평일 숙직', ...] } (없으면 모두 가능)
  try {
    const [days, months, off] = await Promise.all([
      q('SELECT * FROM ref_roster_days WHERE ws = ? ORDER BY date, kind'),
      q("SELECT * FROM ref_roster_months WHERE ws = ? AND status = '확정'"),
      q('SELECT * FROM ref_roster_off WHERE ws = ? ORDER BY date, staff_id')
    ]);
    const okMonth = {};
    months.forEach((m) => { okMonth[m.month] = true; });
    const dmap = {};
    days.forEach((d) => { if (okMonth[d.date.slice(0, 7)]) { (dmap[d.date] = dmap[d.date] || {})[d.kind] = d.staff_id; } });
    if (Object.keys(dmap).length) data.roster.days = dmap;
    if (off.length) data.roster.off = off.map((o) => ({ staffId: o.staff_id, date: o.date, reason: o.reason }));
  } catch (e) { /* 0004_admin.sql 실행 전 */ }
  if (set.rosterKinds && typeof set.rosterKinds === 'object' && Object.keys(set.rosterKinds).length) data.roster.kinds = set.rosterKinds;
  procs.forEach((p) => { data.procedures[p.type] = { deptId: p.dept_id, steps: parse(p.steps, []) }; });
  emerg.forEach((e) => { data.emergency[e.type] = { label: e.label, phone: e.phone }; });
  ['patrolRounds', 'hqReports', 'hqReportTimes', 'shiftTimes', 'commonItems', 'defaultDeptId', 'typeKeywords', 'photoItems', 'floorPlanEdits', 'floorPlanDefaults', 'floorMarks', 'chatFaq', 'extraTypes'].forEach((k) => { if (set[k] !== undefined && set[k] !== null) data[k] = set[k]; });
  return data;
}

// 본부 화면: 정시보고 시각 저장 (시연 접근 코드. 본부 사람별 권한은 운영 전환 과제)
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: '데이터베이스(DB)가 연결되지 않았습니다' }, 503);
  if (!env.DEMO_PASSCODE) return json({ error: 'DEMO_PASSCODE 환경 변수가 없습니다' }, 503);
  if (!(await passOk(request.headers.get('x-demo-passcode'), env.DEMO_PASSCODE))) return json({ error: '접근 코드가 맞지 않습니다' }, 401);
  let b;
  try { const raw = await request.text(); if (raw.length > 2000) throw new Error(); b = JSON.parse(raw); } catch (e) { return json({ error: '요청 형식 오류' }, 400); }
  const ws = (b && b.ws) || 'demo';
  if (!WS_RE.test(ws)) return json({ error: 'ws 형식 오류' }, 400);
  if (!b || b.key !== 'hqReportTimes') return json({ error: '바꿀 수 없는 항목' }, 400);
  const v = b.value;
  if (!Array.isArray(v) || v.length < 1 || v.length > 12 || !v.every((t) => typeof t === 'string' && TIME_RE.test(t)) || new Set(v).size !== v.length) {
    return json({ error: '정시보고 시각은 1~12개, 겹치지 않는 HH:MM입니다' }, 400);
  }
  const put = (k, val) => env.DB.prepare('INSERT INTO ref_settings (ws, key, value) VALUES (?, ?, ?) ON CONFLICT (ws, key) DO UPDATE SET value = excluded.value').bind(ws, k, JSON.stringify(val));
  try { await env.DB.batch([put('hqReportTimes', v)]); } catch (e) {   // 관리자 '정시보고 횟수'는 그대로 둠(근무 시간 안에 시각이 없을 때 씀)
    return json({ error: '기준 데이터 표가 없습니다 (migrations/0002_reference.sql 실행 필요)' }, 503);
  }
  return json({ ok: true });
}

export function onRequest() {
  return json({ error: '지원하지 않는 요청' }, 405);
}
