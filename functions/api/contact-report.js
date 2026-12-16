// 서버 함수: 앱 연락망의 '번호 틀림 신고'
//   POST /api/contact-report { ws, kind: 'agency'|'contact', target, note, staffId }
// 관리자 페이지 '연락처'에 처리할 신고로 보입니다. 관리자가 번호를 고치거나 '확인함'을 누르면 처리됨으로 바뀝니다.
// 기관 이름·번호는 보낸 값이 아니라 서버 기준 데이터(ref_*)에서 찾아 남깁니다.
// 보호: 시연용 접근 코드(Secret DEMO_PASSCODE, 헤더 x-demo-passcode). 사람별 인증은 운영 전환 과제입니다.
// 표: migrations/0005_contacts.sql (contact_reports)

const WS_RE = /^[A-Za-z0-9_-]{1,40}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function json(body, status) {
  return new Response(JSON.stringify(body), { status: status || 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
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

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: '데이터베이스(DB)가 연결되지 않았습니다' }, 503);
  if (!env.DEMO_PASSCODE) return json({ error: 'DEMO_PASSCODE 환경 변수가 없습니다' }, 503);
  if (!(await passOk(request.headers.get('x-demo-passcode'), env.DEMO_PASSCODE))) return json({ error: '접근 코드가 맞지 않습니다' }, 401);
  let b;
  try {
    const raw = await request.text();
    if (raw.length > 4000) return json({ error: '요청이 너무 큽니다' }, 413);
    b = JSON.parse(raw);
  } catch (e) { return json({ error: '요청 형식 오류' }, 400); }
  const ws = b.ws || 'demo';
  if (!WS_RE.test(ws)) return json({ error: 'ws 형식 오류' }, 400);
  const kind = b.kind === 'contact' ? 'contact' : (b.kind === 'agency' ? 'agency' : '');
  const target = String(b.target || '');
  if (!kind || !ID_RE.test(target)) return json({ error: '신고할 연락처를 확인해 주세요' }, 400);
  const note = typeof b.note === 'string' ? b.note.trim().slice(0, 200) : '';
  const staffId = typeof b.staffId === 'string' && ID_RE.test(b.staffId) ? b.staffId : null;
  const db = env.DB;
  try {
    const row = kind === 'contact'
      ? await db.prepare('SELECT dept AS name, phone FROM ref_contacts WHERE ws = ? AND dept_id = ?').bind(ws, target).first()
      : await db.prepare('SELECT name, phone, emergency FROM ref_agencies WHERE ws = ? AND id = ?').bind(ws, target).first();
    if (!row) return json({ error: '서버에 없는 연락처입니다' }, 404);
    if (row.emergency) return json({ error: '112 · 119는 신고 대상이 아닙니다' }, 400);
    // 같은 연락처에 아직 처리 안 된 신고가 많으면 더 받지 않습니다 (도배 방지, 시연 범위)
    const open = await db.prepare('SELECT COUNT(*) AS n FROM contact_reports WHERE ws = ? AND resolved_at IS NULL').bind(ws).first();
    if (open && open.n >= 300) return json({ error: '처리 안 된 신고가 너무 많습니다' }, 429);
    const id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    await db.prepare('INSERT INTO contact_reports (ws, id, at, kind, target, target_name, phone, note, staff_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(ws, id, new Date().toISOString(), kind, target, row.name, row.phone, note || null, staffId).run();
    return json({ ok: true, id });
  } catch (e) {
    return json({ error: '신고 표가 없습니다 (migrations/0005_contacts.sql 실행 필요)' }, 503);
  }
}

export function onRequest() { return json({ error: '지원하지 않는 요청' }, 405); }
