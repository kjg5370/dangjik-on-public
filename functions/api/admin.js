// 서버 함수: 관리자 페이지 (admin.html)
//   GET  /api/admin?ws=demo&view=summary            → 관리자 홈 (오늘 근무 · 처리할 것)
//   GET  /api/admin?ws=demo&view=shifts             → 당직 결과 목록 (근무별 보고서 저장 상태)
//   GET  /api/admin?ws=demo&view=shift&id=<근무 id>  → 근무 하나의 기록 (서식 미리보기용, /api/sync와 같은 행 모양)
//   GET  /api/admin?ws=demo&view=ref                → 편성 · 대상자 · 설정 · 순찰 구역 (관리자가 고치는 기준 데이터)
//   GET  /api/admin?ws=demo&view=log                → 관리자 작업 기록 (최근 100건)
//   GET  /api/admin?ws=demo&view=contacts           → 원내 연락처 · 유관기관 · 번호 틀림 신고 (0005_contacts.sql)
//   POST /api/admin { ws, op, ... }                 → 기준 데이터 저장 (op: settings · include · kinds · off · month · zone · zoneDelete · contact · contactDelete · agency · agencyDelete · contactCheck · reportResolve)
// 저장한 기준 데이터는 /api/ref로 앱에 전해집니다 (앱은 1분 안에 받아 다시 엽니다).
// 보호: 관리자 코드(Secret ADMIN_PASSCODE, 헤더 x-admin-passcode). 시연 접근 코드(DEMO_PASSCODE)와 다릅니다.
//       접속 방법은 관리자 코드로 정했습니다. 사람별 인증(기관 계정 연동 등)은 운영 전환 과제입니다.
// 표: migrations/0002_reference.sql (ref_*) · 0004_admin.sql (ref_roster_days · ref_roster_months · ref_roster_off · admin_log) · 0005_contacts.sql (연락처 확인 · 번호 틀림 신고)

import { shiftRows } from './sync.js';
import { buildRef } from './ref.js';

const WS_RE = /^[A-Za-z0-9_-]{1,40}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
const KINDS = ['평일 숙직', '주말 일직', '주말 숙직'];
const MAX_BODY = 200000;
const MAX_DRAWING_BODY = 1100000;   // 도면 올리기(op floorDrawing)만: 기기에서 줄인 그림 1장(약 1MB 이하)
const DRAWING_MAX = 1000000;        // 도면 그림 data URL 글자 수 (DB 한 행이 너무 커지지 않게)
const OFF_REASONS = ['휴가', '출장', '교육', '기타'];
// 유관기관 상황 태그 = 앱 연락망 '상황별 바로 연결' 칩
const CONTACT_TAGS = ['시설·누수', '사망', '감염병', '보안'];
const PHONE_RE = /^[0-9][0-9-]{1,19}$/;
// 이상 유형 (js/data.js issueTypes · functions/api/ai.js TYPES와 같음)
const ISSUE_TYPES = ['출입문 미잠금', '전기·화재 위험', '누수', '시설 파손', '보안·출입', '환자·민원 문의', '기타'];
// 관리자가 더한 유형(설정 extraTypes, 5개까지): 기본 유형 뒤 · '기타' 앞에 붙습니다. 기본 7개는 지울 수 없습니다
const MAX_EXTRA_TYPES = 5;
function typesOf(set) {
  const extra = Array.isArray(set && set.extraTypes) ? set.extraTypes.filter((t) => typeof t === 'string' && t && !ISSUE_TYPES.includes(t)) : [];
  return ISSUE_TYPES.slice(0, -1).concat(extra.slice(0, MAX_EXTRA_TYPES), ['기타']);
}

function json(body, status) {
  return new Response(JSON.stringify(body), { status: status || 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
class Bad extends Error { constructor(msg, status) { super(msg); this.status = status || 400; } }
function sameCode(a, b) {
  a = String(a || ''); b = String(b || '');
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
function guard(request, env) {
  if (!env.DB) return json({ error: '데이터베이스(DB)가 연결되지 않았습니다' }, 503);
  if (!env.ADMIN_PASSCODE) return json({ error: '관리자 코드(ADMIN_PASSCODE)가 설정되지 않았습니다' }, 503);
  if (!sameCode(request.headers.get('x-admin-passcode'), env.ADMIN_PASSCODE)) return json({ error: '관리자 코드가 맞지 않습니다' }, 401);
  return null;
}
function parse(v, d) { try { return JSON.parse(v); } catch (e) { return d; } }
function str(v, max, name) {
  if (typeof v !== 'string') throw new Bad((name || '값') + ' 형식 오류');
  v = v.trim();
  if (!v || v.length > (max || 100)) throw new Bad((name || '값') + '을(를) 확인해 주세요');
  return v;
}
// 실 고유 id 규칙 (migrations/0007 · functions/api/ref.js와 같음)
function roomIdOf(locId, ord) { return 'r' + String(locId).replace(/^loc/, '') + String(ord + 1).padStart(2, '0'); }
function uid(p) { return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

async function settingsOf(db, ws) {
  // 도면 그림(floorDrawing:층)은 커서 빼고 읽습니다 (따로 view floorDrawing으로 한 장씩)
  const r = await db.prepare("SELECT key, value FROM ref_settings WHERE ws = ? AND key NOT LIKE 'floorDrawing:%'").bind(ws).all();
  const o = {}; (r.results || []).forEach((x) => { o[x.key] = parse(x.value, null); });
  return o;
}
async function log(db, ws, action, detail) {
  try {
    await db.prepare('INSERT INTO admin_log (ws, id, at, action, detail) VALUES (?, ?, ?, ?, ?)').bind(ws, uid('l'), new Date().toISOString(), action, detail ? String(detail).slice(0, 500) : null).run();
  } catch (e) { /* 0004_admin.sql 실행 전이면 기록 없이 진행 */ }
}

export async function onRequestGet({ request, env }) {
  const blocked = guard(request, env); if (blocked) return blocked;
  const url = new URL(request.url);
  const ws = url.searchParams.get('ws') || 'demo';
  if (!WS_RE.test(ws)) return json({ error: 'ws 형식 오류' }, 400);
  const db = env.DB;
  const q = (sql, ...b) => db.prepare(sql).bind(...b).all().then((r) => r.results || []);
  const view = url.searchParams.get('view') || 'summary';
  try {
    if (view === 'summary') {
      const shift = await db.prepare('SELECT * FROM shifts WHERE ws = ? AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1').bind(ws).first();
      const rows = shift ? await shiftRows(db, ws, shift) : null;
      const swaps = await q("SELECT COUNT(*) AS n FROM swap_requests WHERE ws = ? AND status = '동의 대기'", ws);
      let months = [];
      try { months = await q('SELECT month, status, confirmed_at FROM ref_roster_months WHERE ws = ? ORDER BY month', ws); } catch (e) { months = []; }
      const recent = await q(`SELECT s.id, s.kind, s.actual_staff_id, s.started_at, s.ended_at, j.confirmed_at,
          (SELECT COUNT(*) FROM journal_versions v WHERE v.shift_id = s.id) AS versions
        FROM shifts s LEFT JOIN journals j ON j.shift_id = s.id WHERE s.ws = ? ORDER BY s.started_at DESC LIMIT 14`, ws);
      let reportsOpen = 0;
      try { const rr = await q('SELECT COUNT(*) AS n FROM contact_reports WHERE ws = ? AND resolved_at IS NULL', ws); reportsOpen = rr[0] ? rr[0].n : 0; } catch (e) { /* 0005 실행 전 */ }
      return json({ rows, swapsPending: swaps[0] ? swaps[0].n : 0, reportsOpen, months, recent, settings: await settingsOf(db, ws) });
    }
    if (view === 'shifts') {
      const list = await q(`SELECT s.id, s.kind, s.actual_staff_id, s.planned_staff_id, s.started_at, s.ended_at, j.confirmed_at, j.saved_at,
          (SELECT COUNT(*) FROM journal_versions v WHERE v.shift_id = s.id) AS versions,
          (SELECT COUNT(*) FROM incidents i WHERE i.shift_id = s.id) AS incidents
        FROM shifts s LEFT JOIN journals j ON j.shift_id = s.id WHERE s.ws = ? ORDER BY s.started_at DESC LIMIT 200`, ws);
      return json({ list });
    }
    if (view === 'shift') {
      const id = url.searchParams.get('id') || '';
      if (!ID_RE.test(id)) return json({ error: 'id 형식 오류' }, 400);
      const shift = await db.prepare('SELECT * FROM shifts WHERE ws = ? AND id = ?').bind(ws, id).first();
      if (!shift) return json({ error: '없는 근무입니다' }, 404);
      const set = await settingsOf(db, ws);
      if (set.auditLog !== false) await log(db, ws, 'view', '당직 결과 조회 ' + id);
      return json({ rows: await shiftRows(db, ws, shift) });
    }
    if (view === 'ref') {
      const [staff, order, holidays, contacts, locs, rooms] = await Promise.all([
        q('SELECT id, name, grade, dept, role FROM ref_staff WHERE ws = ? ORDER BY ord', ws),
        q('SELECT staff_id FROM ref_roster_order WHERE ws = ? ORDER BY ord', ws),
        q('SELECT date, name FROM ref_holidays WHERE ws = ? ORDER BY date', ws),
        q('SELECT dept_id, dept FROM ref_contacts WHERE ws = ? ORDER BY ord', ws),
        q('SELECT * FROM ref_locations WHERE ws = ? ORDER BY ord', ws),
        q('SELECT * FROM ref_rooms WHERE ws = ? ORDER BY loc_id, ord', ws)
      ]);
      let days = [], months = [], off = [];
      try {
        [days, months, off] = await Promise.all([
          q('SELECT date, kind, staff_id, manual FROM ref_roster_days WHERE ws = ? ORDER BY date', ws),
          q('SELECT month, status, confirmed_at FROM ref_roster_months WHERE ws = ? ORDER BY month', ws),
          q('SELECT staff_id, date, reason FROM ref_roster_off WHERE ws = ? ORDER BY date', ws)
        ]);
      } catch (e) { return json({ error: '관리자 표가 없습니다 (migrations/0004_admin.sql 실행 필요)' }, 503); }
      return json({
        staff, order: order.map((o) => o.staff_id), holidays, depts: contacts.map((c) => ({ id: c.dept_id, name: c.dept })),
        locations: locs.map((l) => ({ id: l.id, name: l.name, place: l.place, deptId: l.dept_id,
          rooms: rooms.filter((r) => r.loc_id === l.id).map((r) => ({ id: r.id || roomIdOf(l.id, r.ord), name: r.name, restricted: !!r.restricted, off: !!r.off })) })),
        days, months, off, settings: await settingsOf(db, ws),
        app: await buildRef(db, ws)   // 앱이 받는 기준 데이터 (근무표 계산 · 서식 출력용)
      });
    }
    if (view === 'contacts') {
      const [contacts, agencies] = await Promise.all([
        q('SELECT * FROM ref_contacts WHERE ws = ? ORDER BY ord', ws),
        q('SELECT * FROM ref_agencies WHERE ws = ? ORDER BY ord', ws)
      ]);
      let reports = [], ready = true;
      try { reports = await q('SELECT * FROM contact_reports WHERE ws = ? AND (resolved_at IS NULL OR resolved_at > ?) ORDER BY at DESC LIMIT 200', ws, new Date(Date.now() - 30 * 864e5).toISOString()); }
      catch (e) { ready = false; }
      const procs = await q('SELECT type, dept_id, steps FROM ref_procedures WHERE ws = ?', ws);
      const set = await settingsOf(db, ws);
      return json({ ready, tags: CONTACT_TAGS, types: typesOf(set), extraTypes: typesOf(set).filter((t) => !ISSUE_TYPES.includes(t)), typeKeywords: set.typeKeywords || null, photoItems: Array.isArray(set.photoItems) ? set.photoItems : null,
        chatFaq: Array.isArray(set.chatFaq) ? set.chatFaq : [], chatMisses: Array.isArray(set.chatMisses) ? set.chatMisses : [],   // 도우미 자료 · 답하지 못한 질문
        procedures: procs.map((p) => ({ type: p.type, deptId: p.dept_id || null, steps: parse(p.steps, []) || [] })),
        contacts: contacts.map((c) => ({ id: c.dept_id, dept: c.dept, name: c.name, role: c.role, phone: c.phone, checkedAt: c.checked_at || null })),
        agencies: agencies.map((a) => ({ id: a.id, name: a.name, descr: a.descr, phone: a.phone, emergency: !!a.emergency, tags: parse(a.tags, []) || [], checkedAt: a.checked_at || null })),
        reports: reports.map((r) => ({ id: r.id, at: r.at, kind: r.kind, target: r.target, targetName: r.target_name, phone: r.phone, note: r.note, staffId: r.staff_id, resolvedAt: r.resolved_at })) });
    }
    if (view === 'floorDrawing') {
      // 순찰 평면도 밑그림 한 장 (관리자 화면에서만 씀 · 앱에는 보내지 않음)
      const floor = String(url.searchParams.get('floor') || '').trim();
      if (!floor || floor.length > 20) return json({ error: '층 이름이 없습니다' }, 400);
      const row = await db.prepare('SELECT value FROM ref_settings WHERE ws = ? AND key = ?').bind(ws, 'floorDrawing:' + floor).first();
      return json({ img: row ? parse(row.value, null) : null });
    }
    if (view === 'log') {
      return json({ list: await q('SELECT at, action, detail FROM admin_log WHERE ws = ? ORDER BY at DESC LIMIT 100', ws) });
    }
    return json({ error: '알 수 없는 보기' }, 400);
  } catch (e) {
    return json({ error: '기록 표가 없습니다 (migrations 실행 필요)' }, 503);
  }
}

// 설정에서 관리자가 바꿀 수 있는 값 (그 밖의 키는 받지 않음)
const SETTING_CHECK = {
  patrolRounds: (v) => Number.isInteger(v) && v >= 1 && v <= 6,
  hqReports: (v) => Number.isInteger(v) && v >= 1 && v <= 6,
  hqReportTimes: (v) => Array.isArray(v) && v.length >= 1 && v.length <= 12 && v.every((t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)),
  retentionYears: (v) => Number.isInteger(v) && v >= 1 && v <= 10,
  auditLog: (v) => typeof v === 'boolean',
  shiftTimes: (v) => v && typeof v === 'object' && Object.keys(v).every((k) => KINDS.includes(k) && typeof v[k] === 'string' && v[k].length <= 20),
  alerts: (v) => v && typeof v === 'object' && Object.keys(v).length <= 10 && Object.values(v).every((x) => typeof x === 'boolean'),
  // 자동 편성 점수 룰: { pts: {평일 숙직, 주말 일직, 주말 숙직, 공휴일 가산} (0~5, 0.5 단위), base, prio: [{ id, on, val? }] }
  rosterScore: (v) => !!v && typeof v === 'object' && Object.keys(v).every((k) => ['pts', 'base', 'prio'].includes(k)) &&
    !!v.pts && typeof v.pts === 'object' && Object.keys(v.pts).length === 4 &&
    ['평일 숙직', '주말 일직', '주말 숙직', '공휴일 가산'].every((k) => typeof v.pts[k] === 'number' && v.pts[k] >= 0 && v.pts[k] <= 5 && Number.isInteger(v.pts[k] * 2)) &&
    ['이번 달', '최근 3개월', '올해'].includes(v.base) &&
    Array.isArray(v.prio) && v.prio.length >= 1 && v.prio.length <= 4 &&
    v.prio.every((p, i, a) => p && ['score', 'gap', 'week', 'dept'].includes(p.id) && a.findIndex((q) => q && q.id === p.id) === i && typeof p.on === 'boolean' &&
      (p.val === undefined || (Number.isInteger(p.val) && p.val >= 1 && p.val <= 7))),
  rosterRules: (v) => v && typeof v === 'object' && Object.keys(v).length <= 10 && Object.values(v).every((x) => typeof x === 'boolean' || (Number.isInteger(x) && x >= 0 && x <= 31)),
  // AI 편성: 관리자가 마지막으로 적은 규칙 글(다시 쓰기 편하게)
  rosterAiText: (v) => typeof v === 'string' && v.length <= 1000,
  // 앱 열린 기간(이 기간엔 이름 · 생년월일만으로 서버 · AI 연결, 밖에는 데모 코드로만) · AI 하루 호출 상한
  openPeriod: (v) => !!v && typeof v === 'object' && Object.keys(v).every((k) => k === 'from' || k === 'to') &&
    /^\d{4}-\d{2}-\d{2}$/.test(v.from) && /^\d{4}-\d{2}-\d{2}$/.test(v.to) && v.from <= v.to,
  aiDailyCap: (v) => Number.isInteger(v) && v >= 10 && v <= 5000,
  // 순번표: 대상자 구분(일반은 적지 않음) · 세 순위표 칸 { g: 구분, id: 직원 id 또는 null(빈 칸) }
  rosterGroup: (v) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length <= 500 &&
    Object.keys(v).every((k) => /^[A-Za-z0-9_-]{1,64}$/.test(k) && ['생활병동', '외래'].includes(v[k])),
  rosterRank: (v) => !!v && typeof v === 'object' && Object.keys(v).every((k) => ['at', 'tables'].includes(k)) &&
    typeof v.at === 'string' && v.at.length <= 40 && !!v.tables && typeof v.tables === 'object' &&
    Object.keys(v.tables).every((k) => KINDS.includes(k) && Array.isArray(v.tables[k]) && v.tables[k].length <= 500 &&
      v.tables[k].every((x) => !!x && typeof x === 'object' && Object.keys(x).every((f) => f === 'g' || f === 'id') && ['일반', '생활병동', '외래'].includes(x.g) &&
        (x.id === null || (typeof x.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(x.id))))),
  // QR 위치 확인: { r: 허용 반경(m), pts: { 층 id 또는 실 id: { lat, lng } } } — 실 좌표가 없으면 그 층 좌표를 씀
  geo: (v) => !!v && typeof v === 'object' && Object.keys(v).every((k) => ['r', 'pts'].includes(k)) &&
    Number.isInteger(v.r) && v.r >= 10 && v.r <= 1000 &&
    !!v.pts && typeof v.pts === 'object' && !Array.isArray(v.pts) && Object.keys(v.pts).length <= 300 &&
    Object.keys(v.pts).every((k) => {
      const p = v.pts[k];
      return /^[A-Za-z0-9_-]{1,40}$/.test(k) && !!p && typeof p === 'object' && Object.keys(p).every((x) => x === 'lat' || x === 'lng') &&
        typeof p.lat === 'number' && p.lat >= -90 && p.lat <= 90 && typeof p.lng === 'number' && p.lng >= -180 && p.lng <= 180;
    })
};

export async function onRequestPost({ request, env }) {
  const blocked = guard(request, env); if (blocked) return blocked;
  const db = env.DB;
  let b;
  try {
    const raw = await request.text();
    if (raw.length > MAX_DRAWING_BODY) return json({ error: '요청이 너무 큽니다' }, 413);
    b = JSON.parse(raw);
    if (raw.length > MAX_BODY && !(b && b.op === 'floorDrawing')) return json({ error: '요청이 너무 큽니다' }, 413);
  } catch (e) { return json({ error: '요청 형식 오류' }, 400); }
  const ws = b.ws || 'demo';
  if (!WS_RE.test(ws)) return json({ error: 'ws 형식 오류' }, 400);
  const q = (sql, ...a) => db.prepare(sql).bind(...a).all().then((r) => r.results || []);
  const staffIds = async () => (await q("SELECT id FROM ref_staff WHERE ws = ? AND role != 'left'", ws)).map((x) => x.id);
  const putSetting = (key, value) => db.prepare('INSERT INTO ref_settings (ws, key, value) VALUES (?, ?, ?) ON CONFLICT (ws, key) DO UPDATE SET value = excluded.value').bind(ws, key, JSON.stringify(value));
  try {
    const op = b.op;
    if (op === 'settings') {
      const vals = b.values || {};
      const keys = Object.keys(vals);
      if (!keys.length) throw new Bad('바꿀 값이 없습니다');
      keys.forEach((k) => { if (!SETTING_CHECK[k] || !SETTING_CHECK[k](vals[k])) throw new Bad('설정 값을 확인해 주세요: ' + k); });
      await db.batch(keys.map((k) => putSetting(k, vals[k])));
      await log(db, ws, 'settings', keys.join(', '));
      return json({ ok: true });
    }
    if (op === 'include') {
      const id = str(b.staffId, 64, '직원');
      if (!(await staffIds()).includes(id)) throw new Bad('없는 직원입니다');
      const order = (await q('SELECT staff_id, ord FROM ref_roster_order WHERE ws = ? ORDER BY ord', ws));
      const has = order.some((o) => o.staff_id === id);
      if (b.include && !has) {
        const max = order.reduce((m, o) => Math.max(m, o.ord), 0);
        await db.prepare('INSERT INTO ref_roster_order (ws, staff_id, ord) VALUES (?, ?, ?)').bind(ws, id, max + 1).run();
      } else if (!b.include && has) {
        if (order.length <= 1) throw new Bad('편성 대상자는 한 명 이상이어야 합니다');
        await db.prepare('DELETE FROM ref_roster_order WHERE ws = ? AND staff_id = ?').bind(ws, id).run();
      }
      await log(db, ws, 'include', id + (b.include ? ' 포함' : ' 제외'));
      return json({ ok: true });
    }
    // 대상자 추가 · 삭제. 삭제는 role 'left'(퇴직 · 전출)로 남겨 지난 기록의 이름은 그대로 보이고, 로그인 · 편성 · 목록에서는 빠집니다
    if (op === 'staffAdd') {
      const name = str(b.name, 20, '이름').replace(/\s+/g, '');
      const grade = str(b.grade, 20, '직급'), dept = str(b.dept, 40, '부서');
      const birth = str(b.birth, 6, '생년월일');
      if (!/^\d{6}$/.test(birth)) throw new Bad('생년월일은 숫자 6자리입니다 (예: 900115)');
      const all = await q('SELECT id, name, birth, role, ord, org FROM ref_staff WHERE ws = ?', ws);
      if (all.some((s) => s.role !== 'left' && s.name === name && s.birth === birth)) throw new Bad('같은 이름 · 생년월일의 직원이 이미 있습니다');
      const id = uid('s'), ord = all.reduce((m, s) => Math.max(m, s.ord), -1) + 1;
      const org = (all.find((s) => s.role === 'duty') || {}).org || null;
      const order = await q('SELECT ord FROM ref_roster_order WHERE ws = ?', ws);
      const oo = order.reduce((m, o) => Math.max(m, o.ord), -1) + 1;
      await db.batch([
        db.prepare('INSERT INTO ref_staff (ws, id, ord, name, grade, dept, birth, role, org) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(ws, id, ord, name, grade, dept, birth, 'duty', org),
        db.prepare('INSERT INTO ref_roster_order (ws, staff_id, ord) VALUES (?, ?, ?)').bind(ws, id, oo)   // 새 인원은 후순위
      ]);
      await log(db, ws, 'staffAdd', name);
      return json({ ok: true, id });
    }
    if (op === 'staffRemove') {
      const id = str(b.staffId, 64, '직원');
      const s = (await q('SELECT id, name, role FROM ref_staff WHERE ws = ? AND id = ?', ws, id))[0];
      if (!s || s.role !== 'duty') throw new Bad('없는 직원입니다');
      const order = await q('SELECT staff_id FROM ref_roster_order WHERE ws = ?', ws);
      if (order.length === 1 && order[0].staff_id === id) throw new Bad('편성 대상자는 한 명 이상이어야 합니다');
      await db.batch([
        db.prepare("UPDATE ref_staff SET role = 'left' WHERE ws = ? AND id = ?").bind(ws, id),
        db.prepare('DELETE FROM ref_roster_order WHERE ws = ? AND staff_id = ?').bind(ws, id)
      ]);
      await log(db, ws, 'staffRemove', s.name);
      return json({ ok: true });
    }
    if (op === 'kinds') {
      const id = str(b.staffId, 64, '직원');
      if (!(await staffIds()).includes(id)) throw new Bad('없는 직원입니다');
      const kinds = Array.isArray(b.kinds) ? b.kinds.filter((k) => KINDS.includes(k)) : null;
      if (!kinds || !kinds.length) throw new Bad('설 수 있는 당직을 하나 이상 골라 주세요');
      const set = await settingsOf(db, ws);
      const rk = Object.assign({}, set.rosterKinds || {});
      if (kinds.length === KINDS.length) delete rk[id]; else rk[id] = kinds;
      await putSetting('rosterKinds', rk).run();
      await log(db, ws, 'kinds', id + ' ' + kinds.join('·'));
      return json({ ok: true });
    }
    if (op === 'off') {
      const id = str(b.staffId, 64, '직원');
      const date = String(b.date || '');
      if (!DATE_RE.test(date)) throw new Bad('날짜 형식 오류');
      if (!(await staffIds()).includes(id)) throw new Bad('없는 직원입니다');
      if (b.reason === null) await db.prepare('DELETE FROM ref_roster_off WHERE ws = ? AND staff_id = ? AND date = ?').bind(ws, id, date).run();
      else {
        if (!OFF_REASONS.includes(b.reason)) throw new Bad('사유를 골라 주세요');
        await db.prepare('INSERT INTO ref_roster_off (ws, staff_id, date, reason) VALUES (?, ?, ?, ?) ON CONFLICT (ws, staff_id, date) DO UPDATE SET reason = excluded.reason').bind(ws, id, date, b.reason).run();
      }
      await log(db, ws, 'off', id + ' ' + date + ' ' + (b.reason || '삭제'));
      return json({ ok: true });
    }
    if (op === 'month') {
      const month = String(b.month || '');
      if (!MONTH_RE.test(month)) throw new Bad('달 형식 오류');
      const status = b.status === '확정' ? '확정' : '초안';
      // 확정한 달을 초안으로 저장하면 앱에 공표된 근무표가 사라지므로 막습니다 (고친 내용은 다시 확정해야 반영)
      if (status === '초안') {
        let cur = null;
        try { cur = await db.prepare('SELECT status FROM ref_roster_months WHERE ws = ? AND month = ?').bind(ws, month).first(); } catch (e) { cur = null; }
        if (cur && cur.status === '확정') throw new Bad('이미 확정한 달은 초안으로 저장할 수 없습니다. 고친 편성은 \'확정\'해야 앱 근무표에 반영됩니다', 409);
      }
      const ids = await staffIds();
      const days = b.days || {}, manual = b.manual || {};
      const stmts = [db.prepare('DELETE FROM ref_roster_days WHERE ws = ? AND date LIKE ?').bind(ws, month + '-%')];
      let n = 0;
      for (const date of Object.keys(days)) {
        if (!DATE_RE.test(date) || date.slice(0, 7) !== month) throw new Bad('다른 달의 날짜가 있습니다: ' + date);
        for (const kind of Object.keys(days[date] || {})) {
          const sid = days[date][kind];
          if (!KINDS.includes(kind)) throw new Bad('당직 종류 오류: ' + kind);
          if (!ids.includes(sid)) throw new Bad('없는 직원입니다: ' + sid);
          stmts.push(db.prepare('INSERT INTO ref_roster_days (ws, date, kind, staff_id, manual) VALUES (?, ?, ?, ?, ?)').bind(ws, date, kind, sid, manual[date + '|' + kind] ? 1 : 0));
          if (++n > 100) throw new Bad('한 달 칸 수가 너무 많습니다');
        }
      }
      if (status === '확정' && !n) throw new Bad('편성이 비어 있어 확정할 수 없습니다');
      const now = new Date().toISOString();
      stmts.push(db.prepare('INSERT INTO ref_roster_months (ws, month, status, confirmed_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (ws, month) DO UPDATE SET status = excluded.status, confirmed_at = excluded.confirmed_at, updated_at = excluded.updated_at')
        .bind(ws, month, status, status === '확정' ? now : null, now));
      await db.batch(stmts);
      await log(db, ws, 'month', month + ' ' + status + ' · ' + n + '칸');
      return json({ ok: true, count: n });
    }
    if (op === 'zone') {
      const z = b.loc || {};
      const name = str(z.name, 40, '구역 이름'), place = str(z.place, 40, '건물 · 층');
      const rooms = Array.isArray(z.rooms) ? z.rooms : [];
      if (!rooms.length || rooms.length > 60) throw new Bad('점검할 실을 1~60곳 적어 주세요');
      // 실 고유 id(실 QR에 들어감)는 이름을 바꿔도 유지. 새 실은 새 id. 같은 근무 공간 안에서 겹치면 새로 만듦
      const allRooms = await q('SELECT * FROM ref_rooms WHERE ws = ?', ws).catch(() => []);
      const taken = new Set(allRooms.filter((r) => r.loc_id !== z.id).map((r) => r.id || roomIdOf(r.loc_id, r.ord)));
      const clean = rooms.map((r) => {
        let rid = r && typeof r.id === 'string' && ID_RE.test(r.id) ? r.id : '';
        if (!rid || taken.has(rid)) rid = uid('r');
        taken.add(rid);
        return { id: rid, name: str(r && r.name, 40, '실 이름'), restricted: !!(r && r.restricted), off: !!(r && r.off) };   // off: 사용 안 함
      });
      const depts = (await q('SELECT dept_id FROM ref_contacts WHERE ws = ?', ws)).map((x) => x.dept_id);
      const deptId = z.deptId && depts.includes(z.deptId) ? z.deptId : null;
      const locs = await q('SELECT id, ord FROM ref_locations WHERE ws = ?', ws);
      let id = z.id;
      if (id) { if (!locs.some((l) => l.id === id)) throw new Bad('없는 구역입니다'); }
      else id = uid('loc');
      if (!ID_RE.test(id)) throw new Bad('구역 id 형식 오류');
      const ord = z.id ? (locs.find((l) => l.id === id) || {}).ord : locs.reduce((m, l) => Math.max(m, l.ord), 0) + 1;
      const head = () => [
        db.prepare('INSERT INTO ref_locations (ws, id, ord, name, place, dept_id) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (ws, id) DO UPDATE SET name = excluded.name, place = excluded.place, dept_id = excluded.dept_id').bind(ws, id, ord, name, place, deptId),
        db.prepare('DELETE FROM ref_rooms WHERE ws = ? AND loc_id = ?').bind(ws, id)
      ];
      // '사용 안 함'(off) 칸은 migrations/0009. 칸이 아직 없으면 사용 안 함 실이 없을 때만 예전 방식으로 저장
      const withOff = () => db.batch(head().concat(clean.map((r, k) => db.prepare('INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted, id, off) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(ws, id, k, r.name, r.restricted ? 1 : 0, r.id, r.off ? 1 : 0))));
      const noOff = () => db.batch(head().concat(clean.map((r, k) => db.prepare('INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted, id) VALUES (?, ?, ?, ?, ?, ?)').bind(ws, id, k, r.name, r.restricted ? 1 : 0, r.id))));
      try {
        await withOff();
      } catch (e) {
        const m = String(e && e.message);
        if (/no column named off|has no column named off/i.test(m)) {
          if (clean.some((r) => r.off)) throw new Bad('실 사용 안 함 칸이 없습니다 (migrations/0009_room_off.sql 실행 필요)', 503);
          try { await noOff(); } catch (e2) {
            if (!/no column named id|has no column/i.test(String(e2 && e2.message))) throw e2;
            throw new Bad('실 고유 번호 표가 없습니다 (migrations/0007_room_unit.sql 실행 필요)', 503);
          }
        } else {
          if (!/no column named id|has no column/i.test(m)) throw e;
          throw new Bad('실 고유 번호 표가 없습니다 (migrations/0007_room_unit.sql 실행 필요)', 503);
        }
      }
      await log(db, ws, 'zone', (z.id ? '수정 ' : '등록 ') + name);
      return json({ ok: true, id });
    }
    if (op === 'zoneDelete') {
      const id = str(b.id, 64, '구역');
      const locs = await q('SELECT id, name FROM ref_locations WHERE ws = ?', ws);
      const z = locs.find((l) => l.id === id);
      if (!z) throw new Bad('없는 구역입니다');
      if (locs.length <= 1) throw new Bad('순찰 구역은 한 곳 이상이어야 합니다');
      // 순찰·특이사항 기록이 있는 구역은 지우지 않습니다 (지난 보고서·보안점검표가 이 구역을 가리킴). 이름·실은 '수정'으로 바꿉니다.
      let used = null;
      try {
        used = await db.prepare('SELECT 1 AS x FROM visits v JOIN shifts s ON s.id = v.shift_id WHERE s.ws = ? AND v.loc_id = ? UNION ALL SELECT 1 FROM incidents i JOIN shifts s ON s.id = i.shift_id WHERE s.ws = ? AND i.loc_id = ? LIMIT 1')
          .bind(ws, id, ws, id).first();
      } catch (e) { used = null; /* 기록 표(0001) 전이면 기록이 없는 것 */ }
      if (used) throw new Bad('순찰·특이사항 기록이 있는 구역이라 지울 수 없습니다. 이름이나 실은 \'수정\'으로 바꿔 주세요');
      await db.batch([
        db.prepare('DELETE FROM ref_rooms WHERE ws = ? AND loc_id = ?').bind(ws, id),
        db.prepare('DELETE FROM ref_locations WHERE ws = ? AND id = ?').bind(ws, id)
      ]);
      await log(db, ws, 'zoneDelete', z.name);
      return json({ ok: true });
    }
    // ---------- 연락처 (0005_contacts.sql) ----------
    const phoneOf = (v) => { const p = str(v, 20, '전화번호'); if (!PHONE_RE.test(p)) throw new Bad('전화번호는 숫자와 - 만 적어 주세요'); return p; };
    const now = new Date().toISOString();
    if (op === 'contact') {
      const c = b.contact || {};
      const dept = str(c.dept, 40, '부서'), name = str(c.name, 40, '이름'), role = c.role ? str(c.role, 60, '업무') : '', phone = phoneOf(c.phone);
      const rows = await q('SELECT dept_id, ord FROM ref_contacts WHERE ws = ?', ws);
      let id = c.id;
      if (id) { if (!rows.some((r) => r.dept_id === id)) throw new Bad('없는 연락처입니다'); }
      else { if (rows.length >= 200) throw new Bad('연락처가 너무 많습니다'); id = uid('d'); }
      if (!ID_RE.test(id)) throw new Bad('연락처 id 형식 오류');
      const ord = c.id ? rows.find((r) => r.dept_id === id).ord : rows.reduce((m, r) => Math.max(m, r.ord), 0) + 1;
      await db.batch([
        db.prepare('INSERT INTO ref_contacts (ws, dept_id, ord, dept, name, role, phone, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (ws, dept_id) DO UPDATE SET dept = excluded.dept, name = excluded.name, role = excluded.role, phone = excluded.phone, checked_at = excluded.checked_at').bind(ws, id, ord, dept, name, role, phone, now),
        db.prepare("UPDATE contact_reports SET resolved_at = ? WHERE ws = ? AND kind = 'contact' AND target = ? AND resolved_at IS NULL").bind(now, ws, id)
      ]);
      await log(db, ws, 'contact', (c.id ? '수정 ' : '등록 ') + dept + ' ' + name);
      return json({ ok: true, id });
    }
    if (op === 'contactDelete') {
      const id = str(b.id, 64, '연락처');
      const rows = await q('SELECT dept_id, dept FROM ref_contacts WHERE ws = ?', ws);
      const c = rows.find((r) => r.dept_id === id);
      if (!c) throw new Bad('없는 연락처입니다');
      // 순찰 구역 담당 · 대응 절차 · 기본 부서로 쓰는 연락처는 지우지 않습니다 (앱 화면에서 연락처가 비게 됨)
      const used = (await q('SELECT name FROM ref_locations WHERE ws = ? AND dept_id = ?', ws, id)).map((x) => x.name + ' 구역')
        .concat((await q('SELECT type FROM ref_procedures WHERE ws = ? AND dept_id = ?', ws, id)).map((x) => x.type + ' 대응 절차'));
      const set = await settingsOf(db, ws);
      if (set.defaultDeptId === id) used.push('기본 담당 부서');
      if (used.length) throw new Bad('쓰고 있는 연락처라 지울 수 없습니다: ' + used.slice(0, 4).join(', ') + '. 번호만 고치세요.');
      await db.prepare('DELETE FROM ref_contacts WHERE ws = ? AND dept_id = ?').bind(ws, id).run();
      await log(db, ws, 'contactDelete', c.dept);
      return json({ ok: true });
    }
    if (op === 'agency') {
      const a = b.agency || {};
      const name = str(a.name, 60, '기관 이름'), descr = a.descr ? str(a.descr, 80, '설명') : '', phone = phoneOf(a.phone);
      const tags = Array.isArray(a.tags) ? a.tags.filter((t, i, arr) => CONTACT_TAGS.includes(t) && arr.indexOf(t) === i) : [];
      const rows = await q('SELECT id, ord, emergency FROM ref_agencies WHERE ws = ?', ws);
      let id = a.id;
      if (id) { const cur = rows.find((r) => r.id === id); if (!cur) throw new Bad('없는 기관입니다'); if (cur.emergency) throw new Bad('112 · 119 긴급 신고 번호는 고칠 수 없습니다'); }
      else { if (rows.length >= 200) throw new Bad('유관기관이 너무 많습니다'); id = uid('a'); }
      if (!ID_RE.test(id)) throw new Bad('기관 id 형식 오류');
      const ord = a.id ? rows.find((r) => r.id === id).ord : rows.reduce((m, r) => Math.max(m, r.ord), 0) + 1;
      await db.batch([
        db.prepare('INSERT INTO ref_agencies (ws, id, ord, name, descr, phone, emergency, tags, checked_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?) ON CONFLICT (ws, id) DO UPDATE SET name = excluded.name, descr = excluded.descr, phone = excluded.phone, tags = excluded.tags, checked_at = excluded.checked_at').bind(ws, id, ord, name, descr, phone, JSON.stringify(tags), now),
        db.prepare("UPDATE contact_reports SET resolved_at = ? WHERE ws = ? AND kind = 'agency' AND target = ? AND resolved_at IS NULL").bind(now, ws, id)
      ]);
      await log(db, ws, 'agency', (a.id ? '수정 ' : '등록 ') + name);
      return json({ ok: true, id });
    }
    if (op === 'agencyDelete') {
      const id = str(b.id, 64, '기관');
      const cur = (await q('SELECT id, name, emergency FROM ref_agencies WHERE ws = ?', ws)).find((r) => r.id === id);
      if (!cur) throw new Bad('없는 기관입니다');
      if (cur.emergency) throw new Bad('112 · 119 긴급 신고 번호는 지울 수 없습니다');
      await db.prepare('DELETE FROM ref_agencies WHERE ws = ? AND id = ?').bind(ws, id).run();
      await log(db, ws, 'agencyDelete', cur.name);
      return json({ ok: true });
    }
    if (op === 'contactCheck') {
      // 번호가 맞는지 관리자가 확인함 → 마지막 확인 시각을 오늘로, 그 연락처의 번호 틀림 신고는 처리됨
      const kind = b.kind === 'contact' ? 'contact' : 'agency', id = str(b.id, 64, '연락처');
      const r = kind === 'contact'
        ? await db.prepare('UPDATE ref_contacts SET checked_at = ? WHERE ws = ? AND dept_id = ?').bind(now, ws, id).run()
        : await db.prepare('UPDATE ref_agencies SET checked_at = ? WHERE ws = ? AND id = ?').bind(now, ws, id).run();
      if (r && r.meta && r.meta.changes === 0) throw new Bad('없는 연락처입니다');
      await db.prepare('UPDATE contact_reports SET resolved_at = ? WHERE ws = ? AND kind = ? AND target = ? AND resolved_at IS NULL').bind(now, ws, kind, id).run();
      await log(db, ws, 'contactCheck', kind + ' ' + id);
      return json({ ok: true });
    }
    if (op === 'typeAdd' || op === 'typeDelete') {
      // 유형 더하기 · 빼기 (관리자가 더한 것만). 뺀 유형으로 이미 적힌 특이사항은 글자 그대로 남습니다
      const name = String(b.name || '').trim();
      const set = await settingsOf(db, ws);
      const all = typesOf(set), extra = all.filter((t) => !ISSUE_TYPES.includes(t));
      if (op === 'typeAdd') {
        if (!name || name.length > 12) throw new Bad('유형 이름은 1~12자입니다');
        if (/[|,]/.test(name)) throw new Bad('유형 이름에 | , 는 쓸 수 없습니다');
        if (all.includes(name)) throw new Bad('이미 있는 유형입니다');
        if (extra.length >= MAX_EXTRA_TYPES) throw new Bad('유형은 ' + MAX_EXTRA_TYPES + '개까지 더할 수 있습니다');
        await putSetting('extraTypes', extra.concat([name])).run();
      } else {
        if (ISSUE_TYPES.includes(name)) throw new Bad('기본 유형은 뺄 수 없습니다');
        if (!extra.includes(name)) throw new Bad('없는 유형입니다');
        if ((Array.isArray(set.photoItems) ? set.photoItems : []).some((x) => x && x.type === name)) throw new Bad('사진 분류 항목에서 이 유형을 쓰고 있습니다. 먼저 그 항목을 바꿔 주세요');
        const kw = Object.assign({}, set.typeKeywords || {}); delete kw[name];
        await db.batch([
          putSetting('extraTypes', extra.filter((t) => t !== name)),
          putSetting('typeKeywords', kw),
          db.prepare('DELETE FROM ref_procedures WHERE ws = ? AND type = ?').bind(ws, name)
        ]);
      }
      await log(db, ws, op, name);
      return json({ ok: true });
    }
    if (op === 'typeLink') {
      // 유형별 키워드(앱 모의 분류 · 도우미 질문 분류)와 담당 연락처(대응 절차의 담당 부서). steps를 보내면 대응 절차 단계도 바꿈(안 보내면 그대로)
      const type = String(b.type || '');
      if (!typesOf(await settingsOf(db, ws)).includes(type)) throw new Bad('없는 유형입니다');
      let steps = null;
      if (Array.isArray(b.steps)) {
        steps = b.steps.map((t) => String(t || '').trim()).filter(Boolean);
        if (steps.length > 8 || steps.some((t) => t.length > 160)) throw new Bad('대응 절차는 8단계까지, 한 단계에 160자까지입니다');
      }
      const words = Array.isArray(b.keywords) ? b.keywords.map((w) => String(w || '').trim()).filter((w, i, a) => w && a.indexOf(w) === i) : [];
      if (words.length > 30 || words.some((w) => w.length > 20)) throw new Bad('키워드는 30개까지, 한 개에 20자까지입니다');
      if (type === '기타' && words.length) throw new Bad('기타는 다른 유형에 맞지 않을 때 쓰므로 키워드를 넣지 않습니다');
      let deptId = b.deptId || null;
      if (deptId && !(await q('SELECT dept_id FROM ref_contacts WHERE ws = ? AND dept_id = ?', ws, deptId)).length) throw new Bad('없는 연락처입니다');
      const set = await settingsOf(db, ws);
      const kw = Object.assign({}, set.typeKeywords || {});
      if (b.resetKeywords) delete kw[type]; else if (type !== '기타') kw[type] = words;
      await db.batch([
        steps ? db.prepare('INSERT INTO ref_procedures (ws, type, dept_id, steps) VALUES (?, ?, ?, ?) ON CONFLICT (ws, type) DO UPDATE SET dept_id = excluded.dept_id, steps = excluded.steps').bind(ws, type, deptId, JSON.stringify(steps))
          : db.prepare("INSERT INTO ref_procedures (ws, type, dept_id, steps) VALUES (?, ?, ?, '[]') ON CONFLICT (ws, type) DO UPDATE SET dept_id = excluded.dept_id").bind(ws, type, deptId),
        putSetting('typeKeywords', kw)
      ]);
      await log(db, ws, 'typeLink', type + ' · 키워드 ' + (b.resetKeywords ? '기본값' : words.length + '개') + ' · ' + (deptId || '연락처 없음'));
      return json({ ok: true });
    }
    if (op === 'photoItems') {
      // 사진 분류 항목: 사진 AI 분석이 이 목록에서 하나를 고릅니다(항목의 유형을 씀). reset이면 앱 기본값으로
      let items = null;
      const TYPES_NOW = typesOf(await settingsOf(db, ws));
      if (!b.reset) {
        if (!Array.isArray(b.items) || b.items.length > 20) throw new Bad('항목은 20개까지입니다');
        items = b.items.map((x) => {
          x = x && typeof x === 'object' ? x : {};
          const name = String(x.name || '').trim();
          if (!name || name.length > 20) throw new Bad('항목 이름은 1~20자입니다');
          if (name === '해당 없음') throw new Bad('‘해당 없음’은 AI가 맞는 항목이 없을 때 쓰므로 이름으로 쓸 수 없습니다');
          if (!TYPES_NOW.includes(x.type)) throw new Bad(name + ': 없는 유형입니다');
          // 보안점검표 칸(선택): 이 항목을 고르면 1회차 보안점검표의 그 칸이 '이상'
          const check = x.check == null || x.check === '' ? '' : String(x.check).trim();
          if (check.length > 30) throw new Bad(name + ': 보안점검표 칸 이름이 깁니다');
          return check ? { name, type: x.type, check } : { name, type: x.type };
        });
        if (new Set(items.map((x) => x.name)).size !== items.length) throw new Bad('같은 이름의 항목이 있습니다');
      }
      await db.batch([items ? putSetting('photoItems', items) : db.prepare('DELETE FROM ref_settings WHERE ws = ? AND key = ?').bind(ws, 'photoItems')]);
      await log(db, ws, 'photoItems', items ? items.length + '개' : '기본값');
      return json({ ok: true });
    }
    if (op === 'chatFaq' || op === 'chatMiss') {
      // 도우미 자료: 질문 · 답 묶음(50개까지). 앱 도우미는 AI가 이 중 하나를 고르면 관리자가 적은 답을 그대로 보여 줌(AI가 답을 새로 쓰지 않음)
      //      resolved: 자료로 옮긴 '답하지 못한 질문'(chatMisses)을 함께 지움. chatMiss: 답하지 못한 질문만 지움
      const keyOf = (q) => String(q || '').replace(/[\s?!.,~·]/g, '').toLowerCase();
      const set = await settingsOf(db, ws);
      const done = (Array.isArray(b.resolved) ? b.resolved : []).slice(0, 60).map(keyOf).filter(Boolean);
      const misses = (Array.isArray(set.chatMisses) ? set.chatMisses : []).filter((m) => m && done.indexOf(keyOf(m.q)) < 0);
      const stmts = [putSetting('chatMisses', misses)];
      let items = null;
      if (op === 'chatFaq') {
        if (!Array.isArray(b.items) || b.items.length > 50) throw new Bad('도우미 자료는 50개까지입니다');
        items = b.items.map((x) => {
          x = x && typeof x === 'object' ? x : {};
          const q = String(x.q || '').trim(), a = String(x.a || '').trim();
          if (!q || q.length > 100) throw new Bad('질문은 1~100자입니다');
          if (!a || a.length > 500) throw new Bad((q.slice(0, 20)) + ': 답은 1~500자입니다');
          if (a.indexOf('[확인 필요') >= 0) throw new Bad(q.slice(0, 20) + ': 답에 [확인 필요] 칸이 남아 있습니다');   // AI 초안의 빈칸을 채워야 저장
          return { q, a };
        });
        stmts.push(putSetting('chatFaq', items));
      }
      await db.batch(stmts);
      await log(db, ws, op, items ? '자료 ' + items.length + '개' : '못 답한 질문 ' + done.length + '개 지움');
      return json({ ok: true });
    }
    if (op === 'floorPlan') {
      // 순찰 평면도(층별 16×20 칸): 관리자가 칠한 층만 floorPlanEdits에 저장하고, 나머지 층은 앱 기본값(js/data.js floorPlans)을 씀. reset이면 그 층을 기본값으로
      const floor = String(b.floor || '').trim();
      if (!floor || floor.length > 20) throw new Bad('층 이름이 없습니다');
      const set = await settingsOf(db, ws);
      const fp = Object.assign({}, set.floorPlanEdits || {});
      if (b.reset) delete fp[floor];
      else {
        const g = b.cells;
        if (!Array.isArray(g) || g.length !== 20 || g.some((r) => !Array.isArray(r) || r.length !== 16)) throw new Bad('평면도 모양이 맞지 않습니다 (가로 16 × 세로 20)');
        fp[floor] = { cells: g.map((r) => r.map((v) => {
          v = String(v == null ? '.' : v);
          if (!/^[cswe.]$/.test(v) && !/^r:[^|]{1,64}\|.{1,40}$/.test(v) && !/^o:.{1,40}$/.test(v)) throw new Bad('칸 값이 맞지 않습니다');
          return v;
        })) };
      }
      if (Object.keys(fp).length > 20) throw new Bad('층은 20개까지입니다');
      await db.batch([putSetting('floorPlanEdits', fp)]);
      await log(db, ws, 'floorPlan', floor + (b.reset ? ' · 기본값으로' : ' · 저장'));
      return json({ ok: true });
    }
    if (op === 'floorMarks') {
      // 안전시설 표시: 층마다 비상구 · 제세동기 · 소화전 칸 위치. 칠한 평면도와 따로 두어 [기본 평면도로]를 눌러도 남음. 저장 안 한 층은 앱 기본값(js/data.js floorMarkDefaults)
      const floor = String(b.floor || '').trim();
      if (!floor || floor.length > 20) throw new Bad('층 이름이 없습니다');
      const list = Array.isArray(b.marks) ? b.marks : [];
      if (list.length > 80) throw new Bad('안전시설 표시는 한 층에 80개까지입니다');
      const seen = {};
      const marks = list.map((m) => {
        const t = String((m && m.t) || ''), x = Number(m && m.x), y = Number(m && m.y);
        if (['exit', 'aed', 'hydrant'].indexOf(t) < 0 || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 15 || y < 0 || y > 19) throw new Bad('안전시설 표시 값이 맞지 않습니다');
        if (seen[x + ',' + y]) throw new Bad('한 칸에는 표시를 하나만 둘 수 있습니다');
        seen[x + ',' + y] = 1;
        return { t, x, y };
      });
      const set = await settingsOf(db, ws);
      const all = Object.assign({}, set.floorMarks || {});
      if (b.remove) delete all[floor]; else all[floor] = marks;   // 빈 목록도 남겨 '표시 없음'으로(기본 표시로 돌아가지 않게). 층 삭제 때만 remove
      if (Object.keys(all).length > 30) throw new Bad('층은 20개까지입니다');
      await db.batch([putSetting('floorMarks', all)]);
      await log(db, ws, 'floorMarks', floor + ' · ' + (marks.length ? '표시 ' + marks.length + '개' : '표시 없음'));
      return json({ ok: true });
    }
    if (op === 'floorPlanDefault') {
      // 기본 평면도 정하기: 그 층에 저장한 평면도를 기본 평면도로(floorPlanDefaults). clear면 앱에 든 기본값(js/data.js floorPlans)으로.
      // [기본 평면도로]는 이 기본 평면도로 되돌립니다. 앱 순찰 지도: 칠한 평면도 → 기본 평면도 → js/data.js 순서
      const floor = String(b.floor || '').trim();
      if (!floor || floor.length > 20) throw new Bad('층 이름이 없습니다');
      const set = await settingsOf(db, ws);
      const df = Object.assign({}, set.floorPlanDefaults || {});
      if (b.clear) delete df[floor];
      else {
        const cur = (set.floorPlanEdits || {})[floor];
        if (!cur || !Array.isArray(cur.cells)) throw new Bad('저장한 평면도가 없습니다. 먼저 저장해 주세요');
        df[floor] = { cells: cur.cells };
      }
      if (Object.keys(df).length > 20) throw new Bad('층은 20개까지입니다');
      await db.batch([putSetting('floorPlanDefaults', df)]);
      await log(db, ws, 'floorPlanDefault', floor + (b.clear ? ' · 처음 기본값으로' : ' · 기본 평면도로 정함'));
      return json({ ok: true });
    }
    if (op === 'floorDrawing') {
      // 순찰 평면도 밑그림(도면 그림): 층마다 1장. 그림은 floorDrawing:층, 맞춤(위치 · 크기 %)은 floorDrawings에 둡니다.
      //   { floor, img? (data URL), fit? {x,y,w,h}, remove? }  — 그림은 관리자 화면에서만 쓰고 앱에는 보내지 않습니다.
      const floor = String(b.floor || '').trim();
      if (!floor || floor.length > 20) throw new Bad('층 이름이 없습니다');
      const set = await settingsOf(db, ws);
      const all = Object.assign({}, set.floorDrawings || {});
      const stmts = [];
      if (b.remove) {
        delete all[floor];
        stmts.push(db.prepare('DELETE FROM ref_settings WHERE ws = ? AND key = ?').bind(ws, 'floorDrawing:' + floor));
      } else {
        const fit = b.fit || { x: 0, y: 0, w: 100, h: 100 };
        const okN = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
        if (!okN(fit.x, -100, 100) || !okN(fit.y, -100, 100) || !okN(fit.w, 20, 400) || !okN(fit.h, 20, 400)) throw new Bad('도면 맞춤 값을 확인해 주세요');
        if (b.img !== undefined) {
          if (typeof b.img !== 'string' || b.img.length > DRAWING_MAX || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(b.img)) throw new Bad('도면 그림 형식이나 크기가 맞지 않습니다');
          stmts.push(putSetting('floorDrawing:' + floor, b.img));
        } else if (!all[floor]) throw new Bad('먼저 도면을 올려 주세요');
        all[floor] = { fit: { x: Math.round(fit.x * 10) / 10, y: Math.round(fit.y * 10) / 10, w: Math.round(fit.w * 10) / 10, h: Math.round(fit.h * 10) / 10 }, at: now };
      }
      if (Object.keys(all).length > 20) throw new Bad('층은 20개까지입니다');
      stmts.push(putSetting('floorDrawings', all));
      await db.batch(stmts);
      await log(db, ws, 'floorDrawing', floor + (b.remove ? ' · 도면 지움' : b.img !== undefined ? ' · 도면 올림' : ' · 맞춤 저장'));
      return json({ ok: true });
    }
    if (op === 'reportResolve') {
      const id = str(b.id, 64, '신고');
      await db.prepare('UPDATE contact_reports SET resolved_at = ? WHERE ws = ? AND id = ? AND resolved_at IS NULL').bind(now, ws, id).run();
      await log(db, ws, 'reportResolve', id);
      return json({ ok: true });
    }
    throw new Bad('알 수 없는 작업');
  } catch (e) {
    if (e instanceof Bad) return json({ error: e.message }, e.status);
    return json({ error: '저장하지 못했습니다 (관리자 표가 없으면 migrations/0004_admin.sql 실행)' }, 503);
  }
}

export function onRequest() { return json({ error: '지원하지 않는 요청' }, 405); }
