// 서버 함수: POST /api/stt  (본문 = 녹음 파일 그대로, 헤더 x-demo-passcode)
// 통화 녹음을 글로 받아 적습니다(음성 인식 · STT). 받아 적은 글은 화면의 통화 내용 칸으로 돌려주고,
// 요약·장소·유형 정리는 기존 /api/ai(task call)가 합니다.
// 구조 전환: 기관 내부 Whisper 서버(OpenAI 호환 /audio/transcriptions — faster-whisper 서버 · whisper.cpp 서버 등)를 부릅니다.
//   STT_BASE_URL  : 내부 Whisper 서버 주소 (예: http://stt.내부:8000/v1). 없으면 받아 적기 꺼짐(글 칸에 직접 입력)
//   STT_MODEL     : 서버에 등록된 모델 이름 (선택, 기본 whisper-1 — 서버마다 이름이 다름)
//   STT_API_KEY   : 내부 서버가 요구할 때만 (Authorization: Bearer)
//   DEMO_PASSCODE : 접근 코드 (필수, /api/ai와 같은 값). 주소만 알고 들어온 사람이 서버를 쓰지 못하게 막는 용도
// 녹음 원본과 받아 적은 글은 서버에 저장하지 않습니다(이 함수는 전달만 함). 저장하는 것은 화면에서 확정한 요약뿐입니다.

const MAX_BYTES = 10 * 1024 * 1024;   // 10MB (wav 약 4분 · m4a·mp3 약 10분 이상)
const DEFAULT_MODEL = 'whisper-1';
const EXT = { 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'video/mp4': 'mp4', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/amr': 'amr', 'audio/3gpp': '3gp', 'audio/aac': 'aac', 'audio/flac': 'flac' };

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}

// 시연용 접근 코드 비교 (길이·내용과 무관하게 같은 시간이 걸리도록 끝까지 비교)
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
  if (!env.STT_BASE_URL) return json({ error: '음성 인식 서버(STT_BASE_URL)가 설정되지 않았습니다' }, 503);
  if (!env.DEMO_PASSCODE) return json({ error: 'DEMO_PASSCODE 환경 변수가 없습니다' }, 503);
  if (!(await passOk(request.headers.get('x-demo-passcode'), env.DEMO_PASSCODE))) return json({ error: 'AI 접근 코드가 맞지 않습니다' }, 401);

  const type = String(request.headers.get('content-type') || '').toLowerCase();
  if (!/^(audio\/|video\/mp4|application\/octet-stream)/.test(type)) return json({ error: '녹음 파일 형식이 아닙니다' }, 415);
  if (+(request.headers.get('content-length') || 0) > MAX_BYTES) return json({ error: '녹음 파일이 너무 큽니다 (10MB까지)' }, 413);
  let buf;
  try { buf = new Uint8Array(await request.arrayBuffer()); } catch (e) { return json({ error: '요청 형식 오류' }, 400); }
  if (!buf.length) return json({ error: '녹음 파일이 비어 있습니다' }, 400);
  if (buf.length > MAX_BYTES) return json({ error: '녹음 파일이 너무 큽니다 (10MB까지)' }, 413);

  try {
    const mime = type.split(';')[0].trim();
    const form = new FormData();
    form.append('file', new Blob([buf], { type: mime }), 'call.' + (EXT[mime] || 'bin'));
    form.append('model', env.STT_MODEL || DEFAULT_MODEL);
    form.append('language', 'ko');
    form.append('response_format', 'json');
    const headers = env.STT_API_KEY ? { authorization: 'Bearer ' + env.STT_API_KEY } : {};
    const res = await fetch(String(env.STT_BASE_URL).replace(/\/+$/, '') + '/audio/transcriptions', { method: 'POST', headers, body: form, signal: AbortSignal.timeout(Number(env.STT_TIMEOUT_MS || 85000)) });
    if (!res.ok) return json({ error: '음성 인식 서버 오류 ' + res.status }, 502);
    const r = await res.json();
    const text = String((r && r.text) || '').replace(/\s+\n/g, '\n').trim().slice(0, 4000);
    if (!text) return json({ error: '녹음에서 말소리를 찾지 못했습니다' }, 422);
    return json({ text });
  } catch (e) {
    return json({ error: '음성 인식 실패' }, 502);
  }
}

export function onRequest() {
  return json({ error: 'POST only' }, 405);
}
