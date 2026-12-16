// 서버 함수: 근무 기록 동기화 (DB 표)
//   GET  /api/sync?ws=demo&since=<rev>  → 지금 근무의 표 내용 { rev, rows: { 표: [행…] } } (바뀐 게 없으면 { rev, unchanged: true })
//   POST /api/sync  { ws, ops: [ { t:'upsert', table, row } | { t:'reset' } ] }  → { rev }
// 화면(js/store.js)은 기기에 먼저 저장하고, 바뀐 행만 보냅니다. 서버는 허용한 표·열만 받아 한 번에(트랜잭션) 기록합니다.
// 보호: 시연용 접근 코드(Secret DEMO_PASSCODE, 헤더 x-demo-passcode). 사람별 인증이 아닙니다(운영 전환 과제).
// DB 연결: 기관 내부 서버(server/server.mjs)가 env.DB로 넘김(SQLite). 표는 migrations/*.sql.

const WS_RE = /^[A-Za-z0-9_-]{1,40}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_BODY = 4000000;            // 요청 본문 글자 수 (사진 미리보기 몇 장 + 기록)
const MAX_OPS = 500;
const MAX_TEXT = 20000;              // 일반 글자 칸
const MAX_IMAGE = 400000;            // 사진 미리보기 · 서명 그림 (data URL)
const MAX_JSON = 60000;              // extra 등 JSON 칸

// 표 정의: 화면 쪽 이름 → DB 열. json은 JSON으로 저장할 칸, bool은 1/0, extra는 정의에 없는 나머지 칸을 모아 JSON으로 보관.
const T = {
  shifts: { pk: ['id'], ws: true, cols: ['id', 'ws', 'kind', 'plannedStaffId', 'actualStaffId', 'startedAt', 'endedAt', 'seq'], req: ['startedAt'] },
  rounds: { pk: ['shiftId', 'n'], cols: ['shiftId', 'n', 'startedAt', 'endedAt', 'endVia'], req: ['startedAt'] },
  visits: { pk: ['id'], cols: ['id', 'shiftId', 'roundN', 'ord', 'locId', 'roomId', 'at', 'via', 'result', 'incidentId'], json: ['checklist'], extra: true, req: ['at', 'roundN', 'ord'] },
  incidents: { pk: ['id'], cols: ['id', 'shiftId', 'no', 'type', 'source', 'locId', 'roomId', 'round', 'status', 'statusConfirmedAt', 'statusNote', 'staffId', 'createdAt'], extra: true, req: ['createdAt'] },
  incident_events: { pk: ['id'], parent: 'incident', cols: ['id', 'incidentId', 'ord', 'kind', 'at', 'staffId', 'text'], bool: ['done'], extra: true, req: ['kind', 'at', 'ord'] },
  incident_photos: { pk: ['incidentId', 'idx'], parent: 'incident', cols: ['incidentId', 'idx', 'data'], image: ['data'], req: ['data'] },
  hq_reports: { pk: ['shiftId', 'n'], cols: ['shiftId', 'n', 'sentAt', 'staffId', 'org', 'text', 'ackAt'], json: ['reply'], req: ['sentAt'] },
  hq_orders: { pk: ['id'], cols: ['id', 'shiftId', 'at', 'by', 'text', 'ackAt'], req: ['at'] },
  obits: { pk: ['id'], cols: ['id', 'shiftId', 'at', 'by', 'status', 'reviewedAt', 'reviewedBy'], extra: true, req: ['at'] },
  death_reports: { pk: ['id'], cols: ['id', 'shiftId', 'at', 'by', 'count'], extra: true, req: ['at'] },
  swap_requests: { pk: ['id'], ws: true, cols: ['id', 'ws', 'at', 'type', 'fromId', 'date', 'kind', 'toId', 'toDate', 'reason', 'status', 'answeredAt'], req: ['at'] },
  journals: { pk: ['shiftId'], cols: ['shiftId', 'text', 'savedAt', 'confirmedAt', 'recordsChangedAt'], json: ['aiDraft'] },
  journal_versions: { pk: ['shiftId', 'idx'], cols: ['shiftId', 'idx', 'text', 'confirmedAt'] },
  doc_extras: { pk: ['shiftId'], cols: ['shiftId', 'sign', 'otTime', 'items'], image: ['sign'] }
};
const COL_DB = { by: 'by_staff' }; // 예약어와 겹치는 이름
const INT_COLS = ['seq', 'n', 'roundN', 'ord', 'no', 'round', 'idx', 'count'];
const ID_COLS = ['id', 'shiftId', 'incidentId'];

function snake(k) { return COL_DB[k] || k.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase()); }
function camel(k) { if (k === 'by_staff') return 'by'; return k.replace(/_([a-z])/g, (m, c) => c.toUpperCase()); }

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}
class Bad extends Error { constructor(msg, status) { super(msg); this.status = status || 400; } }

// 시연용 접근 코드 비교 (끝까지 비교)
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
async function guard(request, env) {
  if (!env.DB) return json({ error: '데이터베이스(DB)가 연결되지 않았습니다' }, 503);
  if (!env.DEMO_PASSCODE) return json({ error: 'DEMO_PASSCODE 환경 변수가 없습니다' }, 503);
  if (!(await passOk(request.headers.get('x-demo-passcode'), env.DEMO_PASSCODE))) return json({ error: '접근 코드가 맞지 않습니다' }, 401);
  return null;
}
// 서버 기록 전체 초기화는 데모 코드로만 받습니다 (출입증은 공개 예시 계정으로도 받으므로)
function isDemoCode(request, env) { return sameCode(request.headers.get('x-demo-passcode'), env.DEMO_PASSCODE); }

// 화면 행 → DB 행 (허용한 칸만, 크기 검사)
function toDb(table, row) {
  const t = T[table];
  if (!t) throw new Bad('알 수 없는 표: ' + table);
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Bad('행 형식 오류');
  const out = {};
  const known = new Set(t.cols.concat(t.json || [], t.bool || []));
  for (const k of t.cols) {
    let v = row[k];
    // 빈 글자('')는 '일부러 비움'(예: 종이에 직접 서명, 특근 없음)이라 그대로 보관합니다. 숫자 · id 칸의 빈 값은 없음(null)
    if (v === undefined || v === null || (v === '' && (INT_COLS.includes(k) || ID_COLS.includes(k)))) { out[snake(k)] = null; continue; }
    if (INT_COLS.includes(k)) {
      v = Number(v);
      if (!Number.isInteger(v) || v < 0 || v > 1e9) throw new Bad(table + '.' + k + ' 숫자 오류');
    } else {
      if (typeof v !== 'string') throw new Bad(table + '.' + k + ' 형식 오류');
      const max = (t.image || []).includes(k) ? MAX_IMAGE : MAX_TEXT;
      if (v.length > max) throw new Bad(table + '.' + k + ' 너무 깁니다', 413);
      if (ID_COLS.includes(k) && !ID_RE.test(v)) throw new Bad(table + '.' + k + ' id 형식 오류');
      if ((t.image || []).includes(k) && v !== '' && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) throw new Bad(table + '.' + k + ' 그림 형식 오류');
    }
    out[snake(k)] = v;
  }
  for (const k of t.json || []) {
    const s = row[k] == null ? null : JSON.stringify(row[k]);
    if (s && s.length > MAX_JSON) throw new Bad(table + '.' + k + ' 너무 깁니다', 413);
    out[snake(k)] = s;
  }
  for (const k of t.bool || []) out[snake(k)] = row[k] === true ? 1 : (row[k] === false ? 0 : null);
  if (t.extra) {
    const ex = {};
    for (const k of Object.keys(row)) if (!known.has(k)) ex[k] = row[k];
    const s = Object.keys(ex).length ? JSON.stringify(ex) : null;
    if (s && s.length > MAX_JSON) throw new Bad(table + '.extra 너무 깁니다', 413);
    out.extra = s;
  }
  for (const k of t.pk) if (out[snake(k)] == null) throw new Bad(table + ' 키(' + k + ')가 없습니다');
  for (const k of t.req || []) if (out[snake(k)] == null) throw new Bad(table + '.' + k + '가 없습니다');
  return out;
}

// DB 행 → 화면 행
function fromDb(table, r) {
  const t = T[table];
  const o = {};
  for (const k of t.cols) if (k !== 'ws') o[k] = r[snake(k)] ?? null;
  for (const k of t.json || []) o[k] = r[snake(k)] ? JSON.parse(r[snake(k)]) : null;
  for (const k of t.bool || []) o[k] = r[snake(k)] === 1 ? true : (r[snake(k)] === 0 ? false : null);
  if (t.extra && r.extra) Object.assign(o, JSON.parse(r.extra));
  return o;
}

function upsertStmt(db, table, dbRow, now) {
  const t = T[table];
  const cols = Object.keys(dbRow).concat('updated_at');
  const vals = Object.values(dbRow).concat(now);
  const pk = t.pk.map(snake);
  const set = cols.filter((c) => !pk.includes(c)).map((c) => c + ' = excluded.' + c).join(', ');
  return db.prepare('INSERT INTO ' + table + ' (' + cols.join(', ') + ') VALUES (' + cols.map(() => '?').join(', ') + ') ON CONFLICT (' + pk.join(', ') + ') DO UPDATE SET ' + set).bind(...vals);
}

// 완료 확정 요건 (화면과 같은 규칙을 서버에서도 검사): '완료함' 조치가 있거나, 단순 문의에 답변이 있어야 '완료'
function canComplete(type, events) {
  return events.some((e) => (e.kind === 'action' && e.done === 1) || (e.kind === 'answer' && type === '환자·민원 문의'));
}

export async function onRequestGet({ request, env }) {
  const blocked = await guard(request, env); if (blocked) return blocked;
  const url = new URL(request.url);
  const ws = url.searchParams.get('ws') || 'demo';
  if (!WS_RE.test(ws)) return json({ error: 'ws 형식 오류' }, 400);
  const db = env.DB;
  const meta = await db.prepare('SELECT rev FROM ws_meta WHERE ws = ?').bind(ws).first();
  const rev = meta ? meta.rev : 0;
  if (url.searchParams.get('since') !== null && Number(url.searchParams.get('since')) === rev) return json({ rev, unchanged: true });

  const shift = await db.prepare('SELECT * FROM shifts WHERE ws = ? AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1').bind(ws).first();
  const rows = await shiftRows(db, ws, shift);
  const handover = await lastHandover(db, ws);
  return json({ rev, serverTime: new Date().toISOString(), rows, handover });
}

// 가장 최근에 끝난 근무의 인계: 보고서 '■ 인계사항' 칸 글 + 완료가 아닌 특이사항(한 일 포함).
// 다음 근무자가 다른 기기로 로그인해도 할일 맨 위 '인계받은 일'에 보이게 합니다. 화면 js/store.js의 handoverSnap과 같은 모양.
function handoverText(text) {
  let take = false; const out = [];
  for (const ln of String(text || '').split('\n')) {
    if (/^■/.test(ln)) { take = /인계사항/.test(ln); continue; }
    if (take && ln.trim()) out.push(ln.replace(/\s+$/, ''));
  }
  return out.join('\n');
}
async function lastHandover(db, ws) {
  const last = await db.prepare('SELECT * FROM shifts WHERE ws = ? AND ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 1').bind(ws).first();
  if (!last) return null;
  const [j, incs] = await Promise.all([
    db.prepare('SELECT text FROM journals WHERE shift_id = ?').bind(last.id).first(),
    db.prepare("SELECT * FROM incidents WHERE shift_id = ? AND (status IS NULL OR status != '완료') ORDER BY no").bind(last.id).all().then((r) => r.results || [])
  ]);
  return {
    shiftId: last.id,
    from: { staffId: last.actual_staff_id, kind: last.kind, endedAt: last.ended_at },
    text: handoverText(j && j.text),
    open: incs.map((r) => {
      const o = fromDb('incidents', r);
      return { no: o.no, type: o.type, locId: o.locId || null, placeText: o.placeText || '', createdAt: o.createdAt, progressNote: o.progressNote || '', statusNote: o.statusNote || '' };
    })
  };
}

// 근무 하나의 표 내용 (화면 행 모양). 관리자 페이지(functions/api/admin.js)의 '당직 결과 조회'도 씁니다.
export async function shiftRows(db, ws, shift) {
  const rows = {};
  rows.shifts = shift ? [fromDb('shifts', shift)] : [];
  const sid = shift ? shift.id : '';
  const q = (sql, ...b) => db.prepare(sql).bind(...b).all().then((r) => r.results || []);
  const [rounds, visits, incidents, events, photos, reports, orders, obits, deaths, swaps, journals, versions, docs] = await Promise.all([
    q('SELECT * FROM rounds WHERE shift_id = ? ORDER BY n', sid),
    q('SELECT * FROM visits WHERE shift_id = ? ORDER BY round_n, ord', sid),
    q('SELECT * FROM incidents WHERE shift_id = ? ORDER BY no', sid),
    q('SELECT e.* FROM incident_events e JOIN incidents i ON i.id = e.incident_id WHERE i.shift_id = ? ORDER BY e.incident_id, e.ord', sid),
    q('SELECT p.* FROM incident_photos p JOIN incidents i ON i.id = p.incident_id WHERE i.shift_id = ? ORDER BY p.incident_id, p.idx', sid),
    q('SELECT * FROM hq_reports WHERE shift_id = ? ORDER BY n', sid),
    q('SELECT * FROM hq_orders WHERE shift_id = ? ORDER BY at', sid),
    q('SELECT * FROM obits WHERE shift_id = ? ORDER BY at', sid),
    q('SELECT * FROM death_reports WHERE shift_id = ? ORDER BY at', sid),
    q('SELECT * FROM swap_requests WHERE ws = ? ORDER BY at', ws),
    q('SELECT * FROM journals WHERE shift_id = ?', sid),
    q('SELECT * FROM journal_versions WHERE shift_id = ? ORDER BY idx', sid),
    q('SELECT * FROM doc_extras WHERE shift_id = ?', sid)
  ]);
  const map = { rounds, visits, incidents, incident_events: events, incident_photos: photos, hq_reports: reports, hq_orders: orders, obits, death_reports: deaths, swap_requests: swaps, journals, journal_versions: versions, doc_extras: docs };
  for (const k of Object.keys(map)) rows[k] = map[k].map((r) => fromDb(k, r));
  return rows;
}

export async function onRequestPost({ request, env }) {
  const blocked = await guard(request, env); if (blocked) return blocked;
  const db = env.DB;
  let body;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return json({ error: '요청이 너무 큽니다' }, 413);
    body = JSON.parse(raw);
  } catch (e) { return json({ error: '요청 형식 오류' }, 400); }
  const ws = (body && body.ws) || 'demo';
  if (!WS_RE.test(ws)) return json({ error: 'ws 형식 오류' }, 400);
  const ops = Array.isArray(body.ops) ? body.ops : null;
  if (!ops || ops.length > MAX_OPS) return json({ error: 'ops 형식 오류' }, 400);
  const now = new Date().toISOString();

  try {
    const stmts = [];
    const reset = ops.some((o) => o && o.t === 'reset');
    if (reset && !isDemoCode(request, env)) return json({ error: '서버 기록 초기화는 데모 코드로만 할 수 있습니다' }, 403);
    if (reset) {
      // 시연 데이터 초기화: 이 근무 공간의 기록을 모두 지웁니다
      const sids = 'SELECT id FROM shifts WHERE ws = ?';
      const incs = 'SELECT id FROM incidents WHERE shift_id IN (' + sids + ')';
      stmts.push(db.prepare('DELETE FROM incident_events WHERE incident_id IN (' + incs + ')').bind(ws));
      stmts.push(db.prepare('DELETE FROM incident_photos WHERE incident_id IN (' + incs + ')').bind(ws));
      for (const t of ['rounds', 'visits', 'incidents', 'hq_reports', 'hq_orders', 'obits', 'death_reports', 'journals', 'journal_versions', 'doc_extras']) {
        stmts.push(db.prepare('DELETE FROM ' + t + ' WHERE shift_id IN (' + sids + ')').bind(ws));
      }
      stmts.push(db.prepare('DELETE FROM shifts WHERE ws = ?').bind(ws));
      stmts.push(db.prepare('DELETE FROM swap_requests WHERE ws = ?').bind(ws));
    }

    // 행 검사 · 변환
    const ups = [];
    for (const o of ops) {
      if (!o || o.t === 'reset') continue;
      if (o.t !== 'upsert') throw new Bad('알 수 없는 작업');
      const table = o.table;
      if (!T[table]) throw new Bad('알 수 없는 표: ' + table);
      const row = Object.assign({}, o.row);
      if (T[table].ws) row.ws = ws;
      ups.push({ table, row: toDb(table, row), raw: o.row });
    }

    // 소속 확인: 근무 · 사건이 이 근무 공간 것이어야 합니다 (이번 요청에 함께 온 것 포함)
    const newShifts = new Set(ups.filter((u) => u.table === 'shifts').map((u) => u.row.id));
    const shiftIds = new Set();
    const incIds = new Set();
    for (const u of ups) {
      if (u.row.shift_id) shiftIds.add(u.row.shift_id);
      if (u.row.incident_id && T[u.table].parent === 'incident') incIds.add(u.row.incident_id);
    }
    const newIncs = new Map(ups.filter((u) => u.table === 'incidents').map((u) => [u.row.id, u.row.shift_id]));
    for (const id of incIds) {
      if (newIncs.has(id)) { shiftIds.add(newIncs.get(id)); continue; }
      const inc = reset ? null : await db.prepare('SELECT shift_id FROM incidents WHERE id = ?').bind(id).first();
      if (!inc) throw new Bad('없는 사건의 기록입니다', 409);
      shiftIds.add(inc.shift_id);
    }
    for (const id of shiftIds) {
      if (newShifts.has(id)) continue;
      const s = reset ? null : await db.prepare('SELECT ws FROM shifts WHERE id = ?').bind(id).first();
      if (!s) throw new Bad('없는 근무의 기록입니다', 409);
      if (s.ws !== ws) throw new Bad('다른 근무 공간의 기록입니다', 403);
    }
    // 이미 있는 근무 · 교체 신청을 다른 근무 공간에서 덮어쓰지 못하게 합니다
    for (const u of ups.filter((x) => x.table === 'shifts' || x.table === 'swap_requests')) {
      const cur = reset ? null : await db.prepare('SELECT ws FROM ' + u.table + ' WHERE id = ?').bind(u.row.id).first();
      if (cur && cur.ws !== ws) throw new Bad('다른 근무 공간의 기록입니다', 403);
    }

    // 완료 확정 요건 검사 (저장 계층에서도)
    for (const u of ups.filter((x) => x.table === 'incidents' && x.row.status === '완료')) {
      const evs = new Map();
      if (!reset) {
        const cur = await db.prepare('SELECT id, kind, done FROM incident_events WHERE incident_id = ?').bind(u.row.id).all();
        for (const e of cur.results || []) evs.set(e.id, e);
      }
      for (const e of ups.filter((x) => x.table === 'incident_events' && x.row.incident_id === u.row.id)) evs.set(e.row.id, e.row);
      if (!canComplete(u.row.type, Array.from(evs.values()))) throw new Bad('사건 #' + (u.row.no || '') + ': 완료한 조치(단순 문의는 답변) 기록이 없어 완료로 저장할 수 없습니다', 422);
    }

    for (const u of ups) stmts.push(upsertStmt(db, u.table, u.row, now));
    stmts.push(db.prepare('INSERT INTO ws_meta (ws, rev, updated_at) VALUES (?, 1, ?) ON CONFLICT (ws) DO UPDATE SET rev = rev + 1, updated_at = excluded.updated_at').bind(ws, now));
    await db.batch(stmts); // 한 번에(전부 저장되거나 전부 안 되거나)
    const meta = await db.prepare('SELECT rev FROM ws_meta WHERE ws = ?').bind(ws).first();
    return json({ rev: meta ? meta.rev : 0, saved: ups.length, serverTime: now });
  } catch (e) {
    if (e instanceof Bad) return json({ error: e.message }, e.status);
    return json({ error: '저장 실패' }, 500);
  }
}

export function onRequest() {
  return json({ error: '지원하지 않는 요청' }, 405);
}
