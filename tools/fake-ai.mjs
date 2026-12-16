// 가짜 내부 모델 서버 (개발 · 점검용, 비용 없음). 실제 내부 모델 대신 같은 모양(OpenAI 호환)으로 답합니다.
//   POST /v1/chat/completions      → response_format의 JSON 스키마에 맞는 시험 답 (스키마가 없으면 {"text": …})
//   POST /v1/audio/transcriptions  → 고정 시험 문장
// 실행: node tools/fake-ai.mjs   (기본 http://127.0.0.1:8790)
// .env 예: AI_BASE_URL=http://127.0.0.1:8790/v1  AI_MODEL=fake  AI_VISION=true  STT_BASE_URL=http://127.0.0.1:8790/v1
import http from 'node:http';

const PORT = Number(process.env.FAKE_AI_PORT || 8790);
const SAY = '시험 응답입니다(가짜 AI)';

// JSON 스키마 → 그 모양의 시험 값 (enum은 첫 값, null 허용이면 null, 배열은 빈 배열)
function sample(s) {
  if (!s || typeof s !== 'object') return null;
  if (Array.isArray(s.enum)) return s.enum[0];
  if (s.anyOf) { const nn = s.anyOf.find((x) => x.type !== 'null'); return s.anyOf.some((x) => x.type === 'null') ? null : sample(nn); }
  switch (s.type) {
    case 'object': { const o = {}; for (const [k, v] of Object.entries(s.properties || {})) o[k] = sample(v); return o; }
    case 'array': return [];
    case 'string': return SAY;
    case 'number': case 'integer': return 0;
    case 'boolean': return false;
    default: return null;
  }
}

function body(req) { return new Promise((res) => { const c = []; req.on('data', (x) => c.push(x)); req.on('end', () => res(Buffer.concat(c))); }); }
function send(res, obj) { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); }

http.createServer(async (req, res) => {
  const b = await body(req);
  if (req.method === 'POST' && req.url.endsWith('/chat/completions')) {
    let r = {}; try { r = JSON.parse(b.toString('utf8')); } catch (e) { /* 빈 요청 */ }
    const schema = r.response_format && r.response_format.json_schema && r.response_format.json_schema.schema;
    const out = schema ? sample(schema) : { text: SAY };
    console.log('[fake-ai] chat', r.model, (r.response_format && r.response_format.json_schema && r.response_format.json_schema.name) || '-');
    return send(res, { id: 'fake', object: 'chat.completion', model: r.model || 'fake', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(out) } }] });
  }
  if (req.method === 'POST' && req.url.endsWith('/audio/transcriptions')) {
    console.log('[fake-ai] stt', b.length + ' bytes');
    return send(res, { text: '여보세요, 2층 병동 복도 천장에서 물이 샙니다. 확인 부탁드립니다. (가짜 받아 적기)' });
  }
  res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"error":"not found"}');
}).listen(PORT, '127.0.0.1', () => console.log('가짜 AI 서버: http://127.0.0.1:' + PORT + '/v1'));
