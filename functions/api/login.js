// 서버 함수: POST /api/login  { ws, name, birth }
// 시연 기간 출입: 관리자 설정 '앱 열린 기간'(openPeriod, 기본 2026-12-09 ~ 2026-12-14, 한국 시간) 안이면
//   이름 · 생년월일을 직원 표(ref_staff)와 맞춰 보고, 맞으면 기간 끝날 때까지 쓰는 출입증(서명 토큰)을 줍니다.
//   앱은 이 출입증을 데모 코드와 같은 헤더(x-demo-passcode)로 보내고, 서버 함수(sync · ref · ai · stt · contact-report)가 서명과 기한을 확인합니다.
//   기간 밖에는 출입증을 주지 않습니다(데모 코드로만 열림). 사람별 인증이 아닙니다(예시 계정이 화면에 보임 · 운영 전환 과제).
//   서명 열쇠는 Secret DEMO_PASSCODE를 씁니다(따로 비밀값을 두지 않음. 데모 코드를 바꾸면 이전 출입증은 모두 무효).
const WS_RE = /^[A-Za-z0-9_-]{1,40}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const OPEN_DEFAULT = { from: '2026-12-09', to: '2026-12-14' };

function json(body, status) {
  return new Response(JSON.stringify(body), { status: status || 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
async function sign(code, text) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function period(v) {
  return v && DAY_RE.test(v.from) && DAY_RE.test(v.to) && v.from <= v.to ? { from: v.from, to: v.to } : OPEN_DEFAULT;
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: '데이터베이스(DB)가 연결되지 않았습니다' }, 503);
  if (!env.DEMO_PASSCODE) return json({ error: 'DEMO_PASSCODE 환경 변수가 없습니다' }, 503);
  let b;
  try { const raw = await request.text(); if (raw.length > 2000) return json({ error: '요청이 너무 큽니다' }, 413); b = JSON.parse(raw); } catch (e) { return json({ error: '요청 형식 오류' }, 400); }
  const ws = String((b && b.ws) || 'demo');
  if (!WS_RE.test(ws)) return json({ error: 'ws 형식 오류' }, 400);
  const name = String((b && b.name) || '').replace(/\s+/g, '').slice(0, 40), birth = String((b && b.birth) || '');
  if (!name || !/^\d{6}$/.test(birth)) return json({ error: '이름과 생년월일 6자리를 보내 주세요' }, 400);
  try {
    const row = await env.DB.prepare('SELECT value FROM ref_settings WHERE ws = ? AND key = ?').bind(ws, 'openPeriod').first();
    let saved = null; try { saved = row ? JSON.parse(row.value) : null; } catch (e) { saved = null; }
    const per = period(saved);
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);   // 한국 시간 날짜
    if (today < per.from || today > per.to) return json({ closed: true, from: per.from, to: per.to }, 403);
    const s = await env.DB.prepare("SELECT id FROM ref_staff WHERE ws = ? AND REPLACE(name, ' ', '') = ? AND birth = ? AND role != 'left'").bind(ws, name, birth).first();
    if (!s) return json({ error: '등록된 직원 정보와 맞지 않습니다' }, 401);
    const exp = Date.parse(per.to + 'T23:59:59+09:00');
    const body = 't1.' + String(s.id).replace(/\./g, '') + '.' + exp;
    return json({ token: body + '.' + await sign(env.DEMO_PASSCODE, body), exp, from: per.from, to: per.to });
  } catch (e) {
    return json({ error: '기록 표가 없습니다 (migrations 실행 필요)' }, 503);
  }
}

export function onRequest() { return json({ error: 'POST only' }, 405); }
