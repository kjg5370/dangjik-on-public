// 서버 함수: POST /api/ai  { task, payload }  (기관 내부 서버 server/server.mjs가 부름)
// 구조 전환: 기관 내부 모델(OpenAI 호환 주소)을 부릅니다. 설정은 .env(저장소에 올리지 않음, 예시 env.example).
//   AI_BASE_URL : 내부 모델 주소 (예: http://llm.내부:8000/v1 — vLLM · Ollama(/v1) · 기관 LLM 게이트웨이). 없으면 AI 기능 꺼짐(당직자가 직접 입력)
//   AI_MODEL    : 모델 이름 (내부 모델 서버에 등록된 이름, 필수)
//   AI_API_KEY  : 내부 모델 서버가 요구할 때만 (Authorization: Bearer)
//   AI_VISION   : 사진을 읽는 모델(VLM)이면 true. false면 사진 분석 · 평면도 초안은 부르지 않음(당직자가 직접 입력)
//   AI_JSON_MODE: schema(기본, response_format json_schema) | json(json_object만) | none(형식 지정 없이 글에서 JSON을 골라 읽음)
//   DEMO_PASSCODE : 시연용 접근 코드 (필수, Secret으로 등록). 요청 헤더 x-demo-passcode가 같아야 AI를 부릅니다.
//   ADMIN_PASSCODE: 관리자 코드. 관리자 페이지의 평면도 초안(task floorplan) · AI 편성(task rosterAi) · 도우미 자료 초안(task faqDraft)만 헤더 x-admin-passcode로 부를 수 있습니다.
//   AI_MODEL_FLOORPLAN: 평면도 초안에만 쓸 모델 (선택. 없으면 AI_MODEL → 기본 모델). 도면 읽기 정확도가 모자라면 이것만 올립니다.
//                   주소만 알고 들어온 사람이 우리 크레딧을 쓰지 못하게 막는 용도입니다. 사람별 인증이 아닙니다(운영 전환 과제).
// 로컬 시험: .env에 AI_BASE_URL을 가짜 응답 서버(tools/fake-ai.mjs)로 두고 node server/server.mjs.
//
// 입력 최소화: 기능마다 허용한 필드만 골라 AI에 보냅니다(나머지는 버림). 길이·개수를 넘으면 400으로 거절합니다.
// 이 검사는 개인정보 제거가 아닙니다. 허용 필드(메모·전사문·조치 문장 등)에도 개인정보가 들어 있을 수 있습니다.

const BASE_TYPES = ['출입문 미잠금', '전기·화재 위험', '누수', '시설 파손', '보안·출입', '환자·민원 문의', '기타'];
// 관리자가 더한 유형(설정 extraTypes, 5개까지)을 요청마다 읽어 기본 유형 뒤 · '기타' 앞에 붙입니다 (functions/api/admin.js typesOf와 같음)
let TYPES = BASE_TYPES;
async function loadTypes(db, ws) {
  let extra = [];
  try {
    const row = db ? await db.prepare('SELECT value FROM ref_settings WHERE ws = ? AND key = ?').bind(ws, 'extraTypes').first() : null;
    const v = row ? JSON.parse(row.value) : null;
    if (Array.isArray(v)) extra = v.filter((t) => typeof t === 'string' && t && t.length <= 12 && !BASE_TYPES.includes(t)).slice(0, 5);
  } catch (e) { /* 표가 없으면 기본 유형만 */ }
  return BASE_TYPES.slice(0, -1).concat(extra, ['기타']);
}
const STATUSES = ['접수', '조치 중', '미결', '완료'];
const INTENTS = ['procedure', 'todos', 'contacts', 'faq', 'facility', 'unknown'];   // faq: 관리자가 넣은 도우미 자료 중 하나 · facility: 지도 안전시설 위치(앱이 지도 표시로 답함)
const FACILITIES = ['exit', 'aed', 'hydrant'];
const NONE_ITEM = '해당 없음';   // 사진 분류 항목에 맞는 것이 없을 때
const ROSTER_KINDS = ['평일 숙직', '주말 일직', '주말 숙직'];
const ROSTER_GROUPS = ['일근', '간호 생활', '간호 외래'];

// 구조화 출력(JSON 스키마): 모델 답을 이 모양으로만 받습니다. 스키마에는 개인정보를 넣지 않습니다(이름·연락처 enum 금지).
const str_ = { type: 'string' };
const strList = { type: 'array', items: { type: 'string' } };
function obj_(props) { return { type: 'object', properties: props, required: Object.keys(props), additionalProperties: false }; }
function schemas() { return {
  photo: obj_({ observation: str_, type: { type: 'string', enum: TYPES }, basis: str_ }),
  call: obj_({ gist: str_, request: str_, type: { type: 'string', enum: TYPES }, placeText: str_, locId: { anyOf: [str_, { type: 'null' }] } }),
  chat: obj_({ intent: { type: 'string', enum: INTENTS }, type: { anyOf: [{ type: 'string', enum: TYPES }, { type: 'null' }] }, faqId: { anyOf: [str_, { type: 'null' }] }, facility: { anyOf: [{ type: 'string', enum: FACILITIES }, { type: 'null' }] }, summary: strList }),
  report: obj_({ text: str_ }),
  // 관리자 도우미 자료 초안: 답 글 · 관리자가 확인할 것
  faqDraft: obj_({ answer: str_, check: strList }),
  // 평면도 초안: 칸 20줄 × 16칸 (값: c s e w . R번호 O:이름), 확인할 칸 '열,행', 한 줄 메모
  floorplan: obj_({ rows: { type: 'array', items: strList }, unsure: strList, note: str_ }),
  // AI 편성: 관리자 규칙(글)대로 한 달 배정. 직원은 id로만(날짜 · id는 schemaOf에서 목록으로 좁힘)
  rosterAi: obj_({ assign: { type: 'array', items: obj_({ date: str_, kind: { type: 'string', enum: ROSTER_KINDS }, staffId: str_ }) }, summary: str_, notes: strList })
}; }
// 기능별 생각 깊이(effort)와 응답 한도. 분류·요약은 low, 사진·보고서는 medium으로 시작합니다(실측 후 조정).
const RUN = {
  photo: { effort: 'medium', max: 4000 },
  call: { effort: 'low', max: 3000 },
  chat: { effort: 'low', max: 1500 },
  faqDraft: { effort: 'low', max: 2500 },
  report: { effort: 'medium', max: 12000 },
  floorplan: { effort: 'medium', max: 16000 },
  rosterAi: { effort: 'medium', max: 16000 }
};

const TASKS = {
  rosterAi: {
    system: '당신은 공공기관 당직 근무표 편성 보조 AI입니다. 관리자가 글로 적은 편성 규칙과 원기록(대상자 · 날짜 · 순번표)을 보고 한 달 근무표 초안을 만듭니다. 결정은 관리자가 확인한 뒤 합니다. ' +
      '반드시 지킬 것: ① days의 날짜마다 그날의 kinds(평일은 평일 숙직, 주말·공휴일은 주말 일직 + 주말 숙직)를 한 칸씩 모두 채웁니다. ② people의 id만 쓰고, 그 사람의 kinds에 있는 당직만 줍니다. ③ 같은 날 한 사람에게 두 당직을 주지 않습니다. ' +
      '되도록 지킬 것(관리자 규칙이 달리 말하면 관리자 규칙을 따름): 같은 사람이 이틀 연달아 서지 않게(prevDay는 지난달 마지막 날 근무자), 한 사람의 횟수와 주말 횟수가 고르게, ' +
      '관리자 규칙이 순서를 말하지 않으면 ranks(당직 종류별 순번표)의 차례대로 last(지난달 마지막으로 선 사람) 다음부터 이어 갑니다. group은 일근 · 간호 생활 · 간호 외래 구분입니다. ' +
      '관리자 규칙에 나오는 직원은 id로 바뀌어 있습니다. 지킬 수 없었던 규칙 · 관리자 규칙을 어떻게 해석했는지는 notes에 한 줄씩 적고, 직원은 id로만 가리킵니다. summary는 한두 문장입니다. 반드시 JSON만 출력합니다.',
    format: '{"assign":[{"date":"YYYY-MM-DD","kind":"평일 숙직|주말 일직|주말 숙직","staffId":"직원 id"}],"summary":"한두 문장","notes":["해석 · 못 지킨 규칙 한 줄"]}'
  },
  floorplan: {
    system: '당신은 병원 건물 도면을 순찰 지도용 칸 지도로 옮기는 AI입니다. 이미지는 도면 위에 가로 16칸 × 세로 20칸 격자를 그린 것이고, 위쪽 숫자가 열(1~16), 왼쪽 숫자가 행(1~20)입니다. ' +
      '칸마다 그 칸을 가장 많이 차지하는 공간을 값 하나로 적습니다: c=복도·홀·통로, s=계단, e=엘리베이터, w=화장실, .=건물 밖이나 비어 있는 곳. ' +
      '도면이 기준입니다. 도면에 그려진 방 하나는 그 방의 모든 칸을 같은 값 하나로 칠하고, 점검 실 목록에 맞추려고 방을 나누거나 합치지 않습니다. ' +
      '도면에 적힌 방 이름이 점검 실 목록의 이름과 같으면(띄어쓰기 정도만 다르면) 그 코드(R1, R2…)를 쓰고, 그렇지 않으면 "O:" 뒤에 도면에 적힌 이름 그대로 씁니다(이름이 안 보이면 "O:실"). ' +
      '예: 도면에 "외래 진료실" 방이 하나이고 목록에 "외래 진료실 1"~"외래 진료실 5"가 있으면, 그 방 전체를 "O:외래 진료실" 하나로 칠합니다. 계단 기호는 s입니다. ' +
      '한 방이 여러 칸이면 그 칸들을 모두 같은 값으로 칠해 이어지게 합니다. 도면에 없는 방이나 이름을 만들지 않습니다. ' +
      '경계가 애매하거나 글씨를 읽기 어려운 칸은 가장 그럴듯한 값을 적고 unsure에 "열,행"(예: "3,12")으로 넣습니다. rows는 정확히 20줄, 줄마다 정확히 16개입니다. 반드시 JSON만 출력합니다.',
    format: '{"rows":[["c","R1","O:병실 201", … 16개] … 20줄],"unsure":["열,행"],"note":"읽기 어려웠던 점 한 줄 (없으면 빈 문자열)"}'
  },
  photo: {
    system: '당신은 병원 당직 순찰 보조 AI입니다. 현장 사진과 당직자 메모를 보고, 관리자가 정한 분류 항목 중 가장 맞는 것 하나를 고릅니다. ' +
      '맞는 항목이 없으면 "해당 없음"을 고르고 이상 유형을 직접 고릅니다. observation은 무엇이 어떤 상태인지 핵심만 40자 이내로 씁니다. ' +
      '장소는 당직자가 현장에서 정한 것(QR 또는 직접 선택)이니 사진이 그 장소처럼 보이는지 따지지 않고, 장소와 맞지 않는다는 말을 observation · basis에 쓰지 않습니다. observation에는 사진 속 이상 상태만 씁니다. ' +
      '추측은 추측이라고 쓰고, 사진에 없는 내용은 지어내지 않습니다. 반드시 JSON만 출력합니다.',
    format: '{"item":"분류 항목 중 하나 또는 해당 없음","observation":"핵심 요약 40자 이내 (예: 행정실 캐비닛 문이 열린 채 잠기지 않음)","type":"이상 유형(목록 중 하나)","basis":"판단 근거 한 줄"}'
  },
  call: {
    system: '당신은 병원 당직실 통화 요약 AI입니다. 통화 전사본에서 문의 요지, 요청 사항, 유형, 언급된 장소를 뽑습니다. ' +
      '전사본에 없는 사실은 만들지 않고, 장소가 불명확하면 placeText를 빈 문자열로 둡니다. 반드시 JSON만 출력합니다.',
    format: '{"gist":"문의 요지 한 문장","request":"요청 사항","type":"유형(목록 중 하나)","placeText":"언급된 장소","locId":"등록 장소 id 또는 null"}'
  },
  chat: {
    system: '당신은 병원 당직 도우미입니다. 질문이 무엇을 묻는지 분류하고, 등록된 자료 안에서만 돕습니다. ' +
      'intent는 procedure(어떤 상황의 대응 절차), todos(지금 남은 할 일), contacts(비상연락망·전화번호), faq(도우미 자료 목록의 질문 중 하나와 같은 것을 물음), facility(비상구·제세동기(AED)·소화전이 어디 있는지 물음), unknown(그 밖) 중 하나입니다. ' +
      'facility이면 facility에 exit(비상구·대피로) · aed(제세동기·심장충격기) · hydrant(소화전·소화기) 중 하나를, 아니면 null을 넣습니다. 장비 조작법(예: 화재경보기 끄는 법)은 대응 절차가 아니므로 도우미 자료에 같은 질문이 있으면 faq, 없으면 unknown입니다. ' +
      'procedure이면 type에 유형 목록 중 하나를, 아니면 null을 넣습니다. faq이면 faqId에 도우미 자료의 id를, 아니면 null을 넣습니다. 도우미 자료와 뜻이 다르면 faq로 고르지 않습니다. 질문이 낱말 하나처럼 짧고(예: 화재경보기) 그 낱말을 다루는 도우미 자료가 있으면 그 자료를 고릅니다. ' +
      'procedure는 그 유형의 등록 절차 단계가 질문의 상황을 직접 다룰 때만 고릅니다. 유형 이름만 비슷하고 절차가 그 상황을 다루지 않으면(예: 등록 절차는 위험한 곳을 발견했을 때인데 질문은 화재경보기가 울릴 때) 도우미 자료에 맞는 것이 있으면 faq, 없으면 unknown입니다. ' +
      'summary: procedure일 때만, 등록 절차 단계를 이 질문의 장소에 맞게 2~3줄로 줄여 씁니다. 줄마다 짧은 명령형 한 문장입니다. 절차 단계가 무엇에 대한 조치인지(대상)는 그대로 두고 질문 속 다른 물건·장비에 옮겨 붙이지 않습니다. ' +
      '질문에 장소가 없거나 절차를 그대로 읽는 것과 다를 게 없으면 빈 목록입니다. ' +
      '등록 절차에 없는 조치·사람·부서·장소·물품을 새로 만들지 않고, 전화번호·숫자 코드는 쓰지 않습니다(화면이 원래 연락처를 따로 보여 줌). procedure가 아니면 빈 목록입니다. 반드시 JSON만 출력합니다.',
    format: '{"intent":"procedure|todos|contacts|faq|facility|unknown","type":"유형(목록 중 하나) 또는 null","faqId":"도우미 자료 id 또는 null","facility":"exit|aed|hydrant 또는 null","summary":["상황에 맞춘 절차 한 줄"]}'
  },
  // 도우미 자료 초안(관리자만): 답하지 못한 질문에 AI가 답 초안을 쓰고, 관리자가 고쳐 저장해야 당직자에게 보임
  faqDraft: {
    system: '당신은 병원 당직 도우미 자료를 쓰는 관리자를 돕습니다. 당직자가 물은 질문에 대한 답 초안을 씁니다. 이 초안은 관리자가 읽고 고친 뒤에만 당직자에게 보입니다. ' +
      '답은 당직자가 급할 때 바로 따라 할 수 있게 짧은 번호 줄(1. 2. 3.) 3~6줄, 줄마다 명령형 한 문장, 모두 400자 안으로 씁니다. ' +
      '등록 절차 · 담당 부서 · 기존 도우미 자료에 있는 내용을 먼저 쓰고, 없으면 병원 당직에서 일반적으로 하는 안전한 조치(예: 119 신고, 대피 안내, 담당 부서 연락, 특이사항 접수)를 씁니다. ' +
      '이 건물에만 해당하는 사실(장비 · 열쇠 · 수신기 위치, 버튼 이름, 비밀번호, 담당자 이름, 내선 · 전화번호)은 자료에 없으면 지어내지 말고 그 자리에 [확인 필요: 무엇] 으로 비워 둡니다(예: [확인 필요: 수신기 위치]). ' +
      'check에는 관리자가 확인하거나 채워야 할 것을 짧게 1~4개 씁니다. 반드시 JSON만 출력합니다.',
    format: '{"answer":"1. ...(줄바꿈)2. ...","check":["관리자가 확인할 것"]}'
  },
  report: {
    system: '당신은 공공기관 당직근무일지 작성 AI입니다. 주어진 원기록(순찰 회차 rounds, 실별 보안점검, 사건 incidents와 경과 events, 본부 지시 hq)만으로 ' +
      '개조식 초안을 씁니다. 시각은 원기록 그대로 쓰고, 원기록에 없는 사람 이름·연락처·물품·문서·사실은 만들지 않습니다. ' +
      'events의 action.done=true는 완료한 조치, false는 예정·진행 중이므로 구분해 씁니다. ' +
      '실제 「당직근무일지」 서식 칸에 맞춰 다음 제목 줄을 이 순서대로 쓰고, 각 제목 아래에 그 칸에 들어갈 내용을 씁니다. 제목 줄에는 제목만 쓰고 내용은 반드시 다음 줄부터 씁니다("■ 순찰 1회차 — 내용"처럼 한 줄에 붙이지 않음). 날짜·근무 종류·문서 이름 같은 머리 제목 줄은 쓰지 말고 첫 줄을 "■ 순찰 1회차"로 시작합니다: ' +
      '"■ 순찰 1회차"부터 rounds의 마지막 회차까지 회차마다 한 줄 제목("■ 순찰 N회차", 회차별 발견사실 및 처리개요), ' +
      // 칸 뜻: 지시받은사항 = 본부(상급)에서 받은 지시, 조치사항 = 그 지시에 대한 조치, 보고사항 = 본부에 보고할 만한 사항, 특이사항 = 사건 내용
      '"■ 지시받은사항"(hq.orders · hq.replyOrders의 본부 지시만 "HH:MM 지시 내용" 한 줄씩. 없으면 "해당 없음"), ' +
      '"■ 조치사항"(바로 위 지시받은사항 각각에 대해 당직자가 한 조치만 "HH:MM 조치 내용" 한 줄씩. 지시 확인 시각(ackAt)과 그 지시와 관련된 사건 조치만 씁니다. 지시가 없으면 "해당 없음". 순찰 중 발견한 사건의 조치는 여기 쓰지 않습니다), ' +
      '"■ 보고사항"(본부에 보고할 만한 중대한 사건만 짧게 씁니다. 사건을 모두 옮기지 않습니다(사건 내용은 특이사항 칸). 정시보고 실적 · 사망자 보고는 쓰지 않습니다. 넣는 것: ' +
      '사건 중 본부에 알려야 할 중대한 것(화재 · 전기 위험, 보안 사고 · 침입, 사람이 다침, 시설 큰 고장, 미결로 다음 근무까지 이어지는 것)만. 단순 문의나 그 자리에서 끝난 가벼운 일은 넣지 않습니다. ' +
      '중대한 사건은 사건마다 "번호) [유형] 장소 — 접수 경위 HH:MM" 한 줄로 시작하고 아래에 공백 3칸 들여 쓴 줄을 최대 3줄: "   조치: 핵심 조치 한 줄(20자 안팎)", 연락한 곳이 있을 때만 "   연락: 기관 — 결과 한 마디", 마지막 "   상태: 완료" 또는 "   상태: 미결" 또는 "   상태: 인계". 보고할 것이 없으면 "해당 없음"), ' +
      '"■ 인계사항"("1. 물품:", "2. 문서:", "3. 기타:" 세 줄, 물품은 "(당직자 기재)"), "■ 특이사항"(사건마다 한 줄 "- [유형] 장소 HH:MM 무엇이 있었는지 — 처리 결과(완료/미결)". 순찰에서 발견한 이상 · 전화 접수 · 문의를 모두 여기에 씁니다. 사망자 보고 문자 deaths도 여기에 "- HH:MM 사망자 보고 문자 N명에게 보냄" 한 줄씩(보낸 시각과 받은 사람 수만). 쓸 것이 없으면 "해당 없음"). ' +
      'omitted에 0보다 큰 값이 있으면 원기록 일부(오래된 사건·경과, 긴 글의 뒷부분 등)가 빠진 것이므로 빠진 내용을 추측해 채우지 않습니다. 반드시 JSON만 출력합니다.',
    format: '{"text":"보고서 전문(줄바꿈 포함)"}'
  }
};

// ---------- 입력 허용 목록·크기 검사 ----------
const MAX_BODY = { photo: 1500000, default: 100000 }; // 요청 본문 글자 수 (사진은 800px JPEG 3장 기준 여유 · 평면도 초안의 도면 1장도 photo 한도)

class Bad extends Error {}

function str(v, max) {
  if (v == null) return '';
  if (!['string', 'number', 'boolean'].includes(typeof v)) throw new Bad('형식 오류');
  v = String(v);
  if (v.length > max) throw new Bad('입력이 너무 깁니다');
  return v;
}
function list(v, max, fn) {
  if (v == null) return [];
  if (!Array.isArray(v)) throw new Bad('형식 오류');
  if (v.length > max) throw new Bad('항목이 너무 많습니다');
  return v.map(fn);
}
// 두 문장이 얼마나 같은 말인지(0~1): 공백 · 문장부호를 빼고 글자 두 개씩 묶음의 겹침(Dice)
function likeness(a, b) {
  const grams = (t) => { t = String(t || '').replace(/[\s.,·!?~()'"‘’“”-]/g, ''); const g = []; for (let i = 0; i < t.length - 1; i++) g.push(t.slice(i, i + 2)); return g; };
  const x = grams(a), y = grams(b);
  if (!x.length || !y.length) return 0;
  const left = y.slice(); let hit = 0;
  x.forEach((g) => { const i = left.indexOf(g); if (i >= 0) { hit++; left.splice(i, 1); } });
  return 2 * hit / (x.length + y.length);
}
function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
function one(v, allowed) { return allowed.includes(v) ? v : null; }
function bool3(v) { return v === true ? true : (v === false ? false : null); }
function num(v) { return Number.isFinite(v) ? v : null; }

function cleanEvent(e) {
  e = obj(e);
  const m = { kind: one(e.kind, ['visit', 'call', 'action', 'answer']), text: str(e.text, 300) };
  if (!m.kind) throw new Bad('경과 형식 오류');
  if (e.at != null) m.at = str(e.at, 5);
  if (m.kind === 'call') { m.dir = one(e.dir, ['in', 'out']); m.missed = e.missed === true; m.who = str(e.who, 30); }
  if (m.kind === 'action') m.done = bool3(e.done);
  return m;
}
// 클라이언트가 서버 한도 때문에 줄이거나 뺀 기록 수 (AI가 받은 기록이 전부가 아님을 알 수 있게)
function cleanOmitted(o) {
  o = obj(o);
  const n = (v) => (Number.isInteger(v) && v >= 0 && v < 100000 ? v : 0);
  return { incidents: n(o.incidents), orders: n(o.orders), deaths: n(o.deaths), events: n(o.events), checks: n(o.checks), texts: n(o.texts) };
}
// 관리자 지정 유형별 키워드(분류 참고): [{ type, words: [..] }] — 정해진 유형만, 개수·길이 제한
function cleanHints(v) { return list(v, 12, (h) => { h = obj(h); return { type: one(h.type, TYPES), words: list(h.words, 30, (w) => str(w, 20)) }; }).filter((h) => h.type && h.words.length); }
function cleanReason(x) { x = obj(x); return { loc: str(x.loc, 40), reason: str(x.reason, 200) }; }

const CLEAN = {
  rosterAi: (p) => {
    const id = (v) => { v = str(v, 64); if (!/^[A-Za-z0-9_-]{1,64}$/.test(v)) throw new Bad('직원 id 형식 오류'); return v; };
    const text = str(p.text, 1000).trim();
    if (!text) throw new Bad('편성 규칙을 적어 주세요');
    const people = list(p.people, 300, (x) => { x = obj(x); return { id: id(x.id), group: one(x.group, ROSTER_GROUPS) || '일근', kinds: list(x.kinds, 3, (k) => one(k, ROSTER_KINDS)).filter(Boolean) }; });
    if (!people.length) throw new Bad('편성 대상자가 없습니다');
    const days = list(p.days, 31, (d) => {
      d = obj(d); const date = str(d.date, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Bad('날짜 형식 오류');
      return { date, weekday: str(d.weekday, 1), holiday: d.holiday === true, kinds: list(d.kinds, 2, (k) => one(k, ROSTER_KINDS)).filter(Boolean) };
    });
    if (!days.length) throw new Bad('날짜가 없습니다');
    const ranks = {}, last = {}, r0 = obj(p.ranks), l0 = obj(p.last);
    ROSTER_KINDS.forEach((k) => { ranks[k] = list(r0[k], 300, id); last[k] = l0[k] ? id(l0[k]) : null; });
    return { month: str(p.month, 7), text, people, days, ranks, last, prevDay: list(p.prevDay, 3, id) };
  },
  photo: (p) => ({
    photos: list(p.photos, 3, (u) => {
      u = str(u, 480000);
      if (!/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(u)) throw new Bad('사진 형식 오류');
      return u;
    }),
    memo: str(p.memo, 1000),
    badItems: list(p.badItems, 60, (x) => str(x, 80)),
    locName: str(p.locName, 40),
    // 관리자 '사진 분류 항목' (항목 이름 · 유형). 사진은 키워드 대신 이 목록에서 고르게 합니다.
    items: list(p.items, 20, (x) => { x = obj(x); return { name: str(x.name, 20).trim(), type: one(x.type, TYPES) }; })
      .filter((x, i, a) => x.name && x.type && x.name !== NONE_ITEM && a.findIndex((y) => y.name === x.name) === i)
  }),
  floorplan: (p) => {
    const img = str(p.image, 1200000);
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(img)) throw new Bad('도면 그림 형식 오류');
    return {
      image: img, floor: str(p.floor, 20),
      // 이 층 점검 실 (구역 id · 실 이름). AI에는 R번호와 이름만 보냅니다.
      rooms: list(p.rooms, 80, (x) => { x = obj(x); const locId = str(x.locId, 64), name = str(x.name, 40).trim(); if (!/^[^|]+$/.test(locId) || !name) throw new Bad('실 형식 오류'); return { locId, name }; })
    };
  },
  call: (p) => ({
    transcript: str(p.transcript, 8000),
    locations: list(p.locations, 30, (l) => { l = obj(l); return { id: str(l.id, 20), name: str(l.name, 40), place: str(l.place, 40) }; }),
    hints: cleanHints(p.hints)
  }),
  chat: (p) => {
    const ws = str(p.ws, 40) || 'demo';
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(ws)) throw new Bad('ws 형식 오류');
    return {
      question: str(p.question, 300), hints: cleanHints(p.hints), ws,
      // 정리에 쓸 등록 자료: 유형별 절차 단계 · 담당 부서(이름 · 직책만, 전화번호는 보내지 않음) · 도우미 자료 질문(답은 보내지 않음)
      procs: list(p.procs, 12, (x) => { x = obj(x); return { type: one(x.type, TYPES), steps: list(x.steps, 8, (t) => str(t, 160)), dept: str(x.dept, 60) }; }).filter((x) => x.type),
      faq: list(p.faq, 60, (x) => { x = obj(x); return { id: str(x.id, 8), q: str(x.q, 100) }; }).filter((x) => x.id && x.q)
    };
  },
  faqDraft: (p) => {
    const q = str(p.question, 100).trim();
    if (!q) throw new Bad('질문이 없습니다');
    return {
      question: q,
      procs: list(p.procs, 12, (x) => { x = obj(x); return { type: one(x.type, TYPES), steps: list(x.steps, 8, (t) => str(t, 160)), dept: str(x.dept, 60) }; }).filter((x) => x.type),
      depts: list(p.depts, 60, (x) => str(x, 60)).filter(Boolean),
      faq: list(p.faq, 50, (x) => { x = obj(x); return { q: str(x.q, 100), a: str(x.a, 500) }; }).filter((x) => x.q && x.a)
    };
  },
  report: (p) => {
    const hq = obj(p.hq);
    const order = (o) => { o = obj(o); return { n: num(o.n), at: str(o.at, 5), text: str(o.text, 300), ackAt: o.ackAt ? str(o.ackAt, 5) : null }; };
    return {
      date: str(p.date, 20), shiftKind: str(p.shiftKind, 20), omitted: cleanOmitted(p.omitted),
      rounds: list(p.rounds, 6, (r) => { // 관리자 설정 순찰 회차 상한(6)과 같게
        r = obj(r);
        if (!r.done) return { n: num(r.n), done: false };
        return {
          n: num(r.n), done: true, startedAt: str(r.startedAt, 5), endedAt: r.endedAt ? str(r.endedAt, 5) : null, endViaQR: r.endViaQR === true,
          totalLocs: num(r.totalLocs), checkedLocs: num(r.checkedLocs),
          issues: list(r.issues, 20, (x) => { x = obj(x); return { loc: str(x.loc, 40), incidentNo: num(x.incidentNo) }; }),
          securityRooms: num(r.securityRooms),
          securityBad: list(r.securityBad, 60, (x) => str(x, 80)),
          voided: list(r.voided, 20, cleanReason), late: list(r.late, 20, cleanReason), edited: list(r.edited, 20, cleanReason)
        };
      }),
      incidents: list(p.incidents, 50, (i) => {
        i = obj(i);
        return {
          no: num(i.no), type: one(i.type, TYPES), place: str(i.place, 60), source: str(i.source, 10), round: num(i.round), at: str(i.at, 5),
          statement: str(i.statement, 300), photoObservation: str(i.photoObservation, 300),
          events: list(i.events, 30, cleanEvent),
          status: one(i.status, STATUSES), confirmed: i.confirmed === true, statusNote: str(i.statusNote, 200)
        };
      }),
      deaths: list(p.deaths, 10, (x) => { x = obj(x); return { at: str(x.at, 5), count: num(x.count) }; }),
      hq: { planned: num(hq.planned), sent: num(hq.sent), orders: list(hq.orders, 20, order), replyOrders: list(hq.replyOrders, 10, order) }
    };
  }
};

// ---------- AI 결과 제한 ----------
// 도우미는 분류만 받습니다(연락처·이름은 화면이 원기록에서 채움).
function limitOutput(task, out, input) {
  out = obj(out);
  if (task === 'rosterAi') {
    // 반드시 지킬 것을 서버에서 다시 검사: 없는 날짜 · 당직 · 사람, 설 수 없는 당직, 같은 칸 두 번, 같은 날 두 당직은 버림
    const ppl = {}, kindsOf = {}, days = {};
    input.people.forEach((x) => { ppl[x.id] = x; });
    input.days.forEach((d) => { kindsOf[d.date] = d.kinds; });
    let dropped = 0, empty = 0;
    (Array.isArray(out.assign) ? out.assign : []).forEach((a) => {
      a = obj(a);
      const ks = kindsOf[a.date], who = ppl[a.staffId];
      if (!ks || !ks.includes(a.kind) || !who || (who.kinds.length && !who.kinds.includes(a.kind))) { dropped++; return; }
      const d = days[a.date] = days[a.date] || {};
      if (d[a.kind] || Object.values(d).includes(a.staffId)) { dropped++; return; }
      d[a.kind] = a.staffId;
    });
    input.days.forEach((d) => d.kinds.forEach((k) => { if (!(days[d.date] || {})[k]) empty++; }));
    const lines = (v, n, len) => (Array.isArray(v) ? v : []).slice(0, n).map((x) => String(x || '').slice(0, len)).filter(Boolean);
    return { days, summary: String(out.summary || '').slice(0, 300), notes: lines(out.notes, 8, 200), dropped, empty };
  }
  if (task === 'faqDraft') {
    // 자료에 없는 세 자리 이상 숫자(내선 · 전화번호 · 코드)는 지어낸 것일 수 있어 [확인 필요]로 바꿈(119 · 112 등 자료 · 질문에 있는 숫자는 그대로)
    const NUM_RE = /\d+(?:-\d+)+|\d{3,}/g;
    const lines = (v, n, len) => (Array.isArray(v) ? v : []).slice(0, n).map((x) => String(x || '').trim().slice(0, len)).filter(Boolean);
    const known = ['119', '112'].concat((input.question + ' ' + JSON.stringify(input.procs) + ' ' + JSON.stringify(input.faq)).match(NUM_RE) || []);
    const fix = (t) => String(t || '').replace(NUM_RE, (d) => known.indexOf(d) >= 0 ? d : '[확인 필요: 번호]');
    const answer = fix(out.answer).trim().slice(0, 500);
    return { answer, check: lines(out.check, 4, 100).map(fix) };
  }
  if (task === 'chat') {
    let intent = one(out.intent, INTENTS) || 'unknown';
    const type = intent === 'procedure' ? one(out.type, TYPES) : null;
    const faqId = intent === 'faq' && (input.faq || []).some((f) => f.id === out.faqId) ? out.faqId : null;
    if (intent === 'faq' && !faqId) intent = 'unknown';   // 없는 자료를 고르면 모름으로
    const facility = intent === 'facility' ? one(out.facility, FACILITIES) : null;
    if (intent === 'facility' && !facility) intent = 'unknown';
    // 정리 줄: 절차일 때만 3줄까지. 세 자리 이상 숫자(전화번호 · 내선 · 코드)가 있으면 지어낸 번호일 수 있어 정리를 통째로 버림(절차 카드는 그대로)
    let summary = intent === 'procedure' && type ? (Array.isArray(out.summary) ? out.summary : []).slice(0, 3).map((x) => String(x || '').trim().slice(0, 90)).filter(Boolean) : [];
    const known = (input.question + ' ' + (input.procs || []).map((x) => x.steps.join(' ') + ' ' + x.dept).join(' ')).match(/\d{3,}/g) || [];   // 절차에 원래 있는 112 · 119 등은 허용
    if (summary.some((x) => /\d+-\d+/.test(x) || (x.match(/\d{3,}/g) || []).some((d) => known.indexOf(d) < 0))) summary = [];
    // 절차를 거의 그대로 되풀이하는 정리는 숨김(줄마다 가장 닮은 단계와 글자 두 개씩 묶음의 겹침이 0.6 이상이면 같은 말로 봄)
    const steps = ((input.procs || []).find((x) => x.type === type) || {}).steps || [];
    if (summary.length && steps.length && summary.every((x) => Math.max(...steps.map((t) => likeness(x, t))) >= 0.6)) summary = [];
    return { intent, type, faqId, facility, summary };
  }
  if (task === 'photo') {
    // 고른 항목의 유형을 그대로 씀
    const it = (input.items || []).find((x) => x.name === out.item);
    const res = { item: it ? it.name : null, observation: String(out.observation || '').slice(0, 80), type: one(out.type, TYPES) || '기타',
      basis: String(out.basis || '').slice(0, 200) };
    if (it) res.type = it.type;
    return res;
  }
  if (task === 'floorplan') {
    // 20 × 16으로 맞추고, 코드를 칸 값으로 바꿉니다. 모르는 값 · 빠진 칸은 빈칸으로 두고 확인할 칸에 넣습니다.
    const rows = Array.isArray(out.rows) ? out.rows : [], unsure = {}, cells = [];
    // 도면 글씨와 점검 실 이름이 띄어쓰기 · 가운뎃점 · 괄호만 다르면 같은 실로 봅니다(예: '영상 검사실' = '영상검사실').
    // 한쪽 이름이 다른 쪽에 들어 있는 실이 하나뿐일 때도 같은 실로 봅니다. 여러 실에 걸리면(예: '검사실' → 검사실 1 · 2) 기타 실로 두고 확인할 칸에 넣습니다.
    const key = (s) => String(s || '').replace(/[\s·・.,()\[\]-]/g, '').toLowerCase();
    const roomOf = (name) => {
      const k = key(name);
      if (!k) return null;
      const same = input.rooms.filter((r) => key(r.name) === k);
      if (same.length) return same[0];
      const nearOf = (q) => input.rooms.filter((r) => { const rk = key(r.name); return rk.length >= 2 && q.length >= 2 && (rk.includes(q) || q.includes(rk)); });
      let near = nearOf(k);
      // '원무과 · 수납'처럼 이름이 둘로 적힌 방은 조각마다 찾아 한 실에만 걸리면 그 실로
      if (!near.length) near = String(name).split(/[·・/,]/).map(key).filter(Boolean).reduce((a, q) => a.concat(nearOf(q)), []).filter((r, i, arr) => arr.indexOf(r) === i);
      return near.length === 1 ? near[0] : null;
    };
    const asRoom = (rm) => 'r:' + rm.locId + '|' + rm.name;
    for (let y = 0; y < 20; y++) {
      const r = Array.isArray(rows[y]) ? rows[y] : [], row = [];
      for (let x = 0; x < 16; x++) {
        const t = String(r[x] == null ? '' : r[x]).trim();
        let v = null;
        const rn = /^R\s*0*(\d+)$/i.exec(t);
        if (/^[cswe.]$/.test(t)) v = t;
        else if (rn && input.rooms[Number(rn[1]) - 1]) v = asRoom(input.rooms[Number(rn[1]) - 1]);
        else if (/^O:/i.test(t) || t.length >= 2) {
          const n = t.replace(/^O:/i, '').replace(/\|/g, ' ').trim().slice(0, 40), rm = roomOf(n);
          if (rm) v = asRoom(rm);
          else { v = 'o:' + (n || '실'); if (!/^O:/i.test(t)) unsure[x + ',' + y] = 1; }   // 'O:' 없이 이름만 온 칸은 확인할 칸
        }
        if (!v) { v = '.'; unsure[x + ',' + y] = 1; }
        row.push(v);
      }
      cells.push(row);
    }
    (Array.isArray(out.unsure) ? out.unsure : []).slice(0, 320).forEach((u) => {
      const m = /^\s*(\d+)\s*,\s*(\d+)\s*$/.exec(String(u));
      if (m && +m[1] >= 1 && +m[1] <= 16 && +m[2] >= 1 && +m[2] <= 20) unsure[(+m[1] - 1) + ',' + (+m[2] - 1)] = 1;
    });
    return { cells, unsure: Object.keys(unsure), note: String(out.note || '').slice(0, 200) };
  }
  return out;
}

// 사진: 관리자 항목 이름을 enum으로 넣어 그 안에서만 고르게 합니다 (요청마다 목록이 다를 수 있음)
function schemaOf(task, payload) {
  if (task === 'rosterAi') {   // 날짜 · 직원 id를 원기록 목록으로만 (id는 이름이 아님)
    const item = obj_({ date: { type: 'string', enum: payload.days.map((d) => d.date) }, kind: { type: 'string', enum: ROSTER_KINDS }, staffId: { type: 'string', enum: payload.people.map((x) => x.id) } });
    return obj_({ assign: { type: 'array', items: item }, summary: str_, notes: strList });
  }
  if (task !== 'photo' || !payload.items.length) return schemas()[task];
  const props = Object.assign({ item: { type: 'string', enum: payload.items.map((x) => x.name).concat([NONE_ITEM]) } }, schemas().photo.properties);
  return { type: 'object', properties: props, required: Object.keys(props), additionalProperties: false };
}

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}

function userContent(task, payload) {
  const content = [];
  if (task === 'photo') {
    payload.photos.forEach((url) => {
      const m = /^data:(image\/\w+);base64,(.+)$/.exec(url);
      if (m) content.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
    });
    content.push({ type: 'text', text: `장소: ${payload.locName}\n이상 체크 항목: ${payload.badItems.join(', ') || '없음'}\n메모: ${payload.memo || '없음'}` });
    if (payload.items.length) content.push({ type: 'text', text: `분류 항목(하나만 고르기, 맞는 것이 없으면 ${NONE_ITEM}): ` + payload.items.map((x) => x.name + '(' + x.type + ')').join(' / ') });
  } else if (task === 'rosterAi') {
    const { text, ...rest } = payload;
    content.push({ type: 'text', text: `관리자 편성 규칙:\n${text}\n\n원기록(JSON):\n${JSON.stringify(rest)}\n\n출력 형식: ${TASKS[task].format}` });
    return content;
  } else if (task === 'floorplan') {
    const m = /^data:(image\/\w+);base64,(.+)$/.exec(payload.image);
    if (m) content.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
    content.push({ type: 'text', text: `층: ${payload.floor}\n점검 실 목록(코드=이름): ` + (payload.rooms.length ? payload.rooms.map((r, i) => 'R' + (i + 1) + '=' + r.name).join(', ') : '없음') });
    content.push({ type: 'text', text: `출력 형식: ${TASKS[task].format}` });
    return content;
  } else if (task === 'call') {
    content.push({ type: 'text', text: `등록 장소: ${JSON.stringify(payload.locations)}\n통화 전사본:\n${payload.transcript}` });
  } else if (task === 'faqDraft') {
    content.push({ type: 'text', text: `당직자 질문: ${payload.question}` });
    content.push({ type: 'text', text: '등록 절차(유형: 단계 / 담당 부서): ' + (payload.procs.length ? payload.procs.map((x) => x.type + ': ' + x.steps.join(' → ') + (x.dept ? ' / ' + x.dept : '')).join(' | ') : '없음') });
    content.push({ type: 'text', text: '원내 부서: ' + (payload.depts.length ? payload.depts.join(', ') : '없음') });
    content.push({ type: 'text', text: '기존 도우미 자료(질문 → 답): ' + (payload.faq.length ? payload.faq.map((f) => f.q + ' → ' + f.a.replace(/\s+/g, ' ')).join(' / ') : '없음') });
  } else if (task === 'chat') {
    content.push({ type: 'text', text: `질문: ${payload.question}` });
    if (payload.procs.length) content.push({ type: 'text', text: '등록 절차(유형: 단계 / 담당 부서): ' + payload.procs.map((x) => x.type + ': ' + x.steps.join(' → ') + (x.dept ? ' / ' + x.dept : '')).join(' | ') });
    content.push({ type: 'text', text: '도우미 자료 목록(id: 질문): ' + (payload.faq.length ? payload.faq.map((f) => f.id + ': ' + f.q).join(' / ') : '없음') });
  } else {
    content.push({ type: 'text', text: `원기록(JSON):\n${JSON.stringify(payload)}` });
  }
  if (payload.hints && payload.hints.length) content.push({ type: 'text', text: '관리자 지정 유형별 키워드(분류 참고, 글에 이 단어가 있으면 그 유형일 가능성이 높음): ' + payload.hints.map((h) => h.type + ': ' + h.words.join(', ')).join(' / ') });
  content.push({ type: 'text', text: `유형 목록: ${TYPES.join(', ')}\n출력 형식: ${TASKS[task].format}` });
  return content;
}

// 도우미가 답하지 못한 질문: 관리자 페이지 '도우미 자료'에 많이 물은 순으로 보이게 설정 표(chatMisses)에 모읍니다 (질문 글 · 횟수 · 마지막 시각, 50개까지)
function missKey(q) { return String(q || '').replace(/[\s?!.,~·]/g, '').toLowerCase(); }
async function recordMiss(db, ws, question) {
  const q = String(question || '').trim().slice(0, 100), k = missKey(q);
  if (!db || !k) return;
  const row = await db.prepare('SELECT value FROM ref_settings WHERE ws = ? AND key = ?').bind(ws, 'chatMisses').first();
  let list = []; try { list = row ? JSON.parse(row.value) : []; } catch (e) { list = []; }
  if (!Array.isArray(list)) list = [];
  const now = new Date().toISOString(), hit = list.find((x) => x && missKey(x.q) === k);
  if (hit) { hit.n = (hit.n || 1) + 1; hit.at = now; hit.q = q; } else list.push({ q, n: 1, at: now });
  list.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  await db.prepare('INSERT INTO ref_settings (ws, key, value) VALUES (?, ?, ?) ON CONFLICT (ws, key) DO UPDATE SET value = excluded.value').bind(ws, 'chatMisses', JSON.stringify(list.slice(0, 50))).run();
}

// 하루 호출 수 세기: 설정 표 aiCount = { d: 'YYYY-MM-DD', n }. 상한에 다다랐으면 상한 값, 아니면 0 (세고 나서 부름)
async function overCap(db) {
  if (!db) return 0;
  const ws = 'demo';
  const rows = await db.prepare("SELECT key, value FROM ref_settings WHERE ws = ? AND key IN ('aiDailyCap', 'aiCount')").bind(ws).all();
  const set = {}; (rows.results || []).forEach((r) => { try { set[r.key] = JSON.parse(r.value); } catch (e) { /* 무시 */ } });
  const cap = Number.isInteger(set.aiDailyCap) ? set.aiDailyCap : 300;
  const d = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const n = set.aiCount && set.aiCount.d === d ? (set.aiCount.n || 0) : 0;
  if (n >= cap) return cap;
  await db.prepare('INSERT INTO ref_settings (ws, key, value) VALUES (?, ?, ?) ON CONFLICT (ws, key) DO UPDATE SET value = excluded.value').bind(ws, 'aiCount', JSON.stringify({ d, n: n + 1 })).run();
  return 0;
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

// ---------- 모델 부르기 ----------
// 답 글에서 JSON만 골라 읽기 (```json 울타리 · <think> 생각 글 · 앞뒤 설명이 붙어도)
function pickJson(text) {
  let t = String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  if (fence) t = fence[1].trim();
  try { return JSON.parse(t); } catch (e) { /* 아래에서 { … } 부분만 */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error('JSON 없음');
}
class ModelError extends Error { constructor(msg, status) { super(msg); this.status = status || 502; } }

// 기관 내부 모델 (OpenAI 호환 /chat/completions)
async function callOpenAI(env, task, payload) {
  const content = userContent(task, payload).map((c) => c.type === 'image'
    ? { type: 'image_url', image_url: { url: 'data:' + c.source.media_type + ';base64,' + c.source.data } }
    : { type: 'text', text: c.text });
  const mode = env.AI_JSON_MODE || 'schema';
  const req = {
    model: (task === 'floorplan' && env.AI_MODEL_FLOORPLAN) || env.AI_MODEL,
    max_tokens: RUN[task].max,
    temperature: 0.2,
    messages: [{ role: 'system', content: TASKS[task].system }, { role: 'user', content: content.every((c) => c.type === 'text') ? content.map((c) => c.text).join('\n\n') : content }]
  };
  if (mode === 'schema') req.response_format = { type: 'json_schema', json_schema: { name: task, schema: schemaOf(task, payload), strict: true } };
  else if (mode === 'json') req.response_format = { type: 'json_object' };
  if (mode !== 'schema') req.messages[0].content += ' 답은 아래 JSON 스키마를 따르는 JSON 하나만 씁니다: ' + JSON.stringify(schemaOf(task, payload));
  const headers = { 'content-type': 'application/json' };
  if (env.AI_API_KEY) headers.authorization = 'Bearer ' + env.AI_API_KEY;
  const ms = Number(env.AI_TIMEOUT_MS || 120000);
  const r = await fetch(String(env.AI_BASE_URL).replace(/\/+$/, '') + '/chat/completions', { method: 'POST', headers, body: JSON.stringify(req), signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new ModelError('AI 응답 오류 ' + r.status);
  const data = await r.json();
  const ch = (data.choices || [])[0] || {};
  if (ch.finish_reason === 'length') throw new ModelError('AI 응답이 길어 잘렸습니다');
  const msg = ch.message || {};
  if (msg.refusal) throw new ModelError('AI가 이 요청에 답하지 않았습니다');
  return pickJson(typeof msg.content === 'string' ? msg.content : (msg.content || []).map((c) => c.text || '').join(''));
}

export async function onRequestPost({ request, env, waitUntil }) {
  // 모델이 설정되지 않았으면 AI를 끕니다 (화면은 실패 안내 후 당직자가 직접 입력)
  if (!(env.AI_BASE_URL && env.AI_MODEL)) return json({ error: 'AI 모델이 설정되지 않았습니다 (AI_BASE_URL · AI_MODEL)' }, 503);
  // 접근 코드가 설정되지 않았으면 AI를 부르지 않습니다 (코드 없이 열려 크레딧이 쓰이는 일을 막음)
  if (!env.DEMO_PASSCODE) return json({ error: 'DEMO_PASSCODE 환경 변수가 없습니다' }, 503);
  const demoOk = await passOk(request.headers.get('x-demo-passcode'), env.DEMO_PASSCODE);
  const adminOk = !!env.ADMIN_PASSCODE && sameCode(request.headers.get('x-admin-passcode'), env.ADMIN_PASSCODE);
  if (!demoOk && !adminOk) return json({ error: 'AI 접근 코드가 맞지 않습니다' }, 401);

  let body, raw;
  try { raw = await request.text(); } catch (e) { return json({ error: '요청 형식 오류' }, 400); }
  if (raw.length > MAX_BODY.photo) return json({ error: '요청이 너무 큽니다' }, 413);
  try { body = JSON.parse(raw); } catch (e) { return json({ error: '요청 형식 오류' }, 400); }
  const { task } = body || {};
  if (!TASKS[task]) return json({ error: 'unknown task' }, 400);
  // 관리자 코드로는 평면도 초안 · AI 편성 · 도우미 자료 초안만, 이 셋은 관리자 코드로만 부릅니다
  const adminTask = task === 'floorplan' || task === 'rosterAi' || task === 'faqDraft';
  if (adminTask && !adminOk) return json({ error: '관리자 코드가 필요합니다' }, 401);
  if (!adminTask && !demoOk) return json({ error: 'AI 접근 코드가 맞지 않습니다' }, 401);
  if (task !== 'photo' && task !== 'floorplan' && raw.length > MAX_BODY.default) return json({ error: '요청이 너무 큽니다' }, 413);
  // 글만 읽는 내부 모델이면 사진 · 도면 기능은 부르지 않음
  if ((task === 'photo' || task === 'floorplan') && String(env.AI_VISION).toLowerCase() !== 'true') return json({ error: '이 AI 모델은 사진을 읽지 못합니다 (AI_VISION)' }, 501);

  let payload;
  const ws0 = obj(body.payload).ws;
  TYPES = await loadTypes(env.DB, typeof ws0 === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(ws0) ? ws0 : 'demo');
  try { payload = CLEAN[task](obj(body.payload)); } catch (e) {
    return json({ error: e instanceof Bad ? e.message : '요청 형식 오류' }, 400);
  }

  // AI 하루 호출 상한(관리자 설정 aiDailyCap, 기본 300번 · 한국 날짜 기준). 넘으면 부르지 않음(화면은 실패 안내 후 당직자가 직접 입력)
  try { const over = await overCap(env.DB); if (over) return json({ error: '오늘 AI 사용 한도(' + over + '번)에 다다랐습니다' }, 429); } catch (e) { /* 표가 없으면 세지 않음 */ }

  try {
    // 거절 · 잘림 · 형식 오류는 결과로 쓰지 않습니다 (화면은 원기록을 보존하고 실패 안내 후 당직자가 직접 입력). 재시도 · 다른 곳 전송은 하지 않습니다.
    let out;
    try { out = await callOpenAI(env, task, payload); } catch (e) {
      return json({ error: e instanceof ModelError ? e.message : (e && e.name === 'TimeoutError' ? 'AI 응답이 너무 늦습니다' : 'AI 응답을 읽지 못했습니다') }, e instanceof ModelError ? e.status : 502);
    }
    const result = limitOutput(task, out, payload);
    // 도우미가 답하지 못한 질문은 관리자 페이지에 모읍니다 (기록 실패는 답변에 영향 없음)
    if (task === 'chat' && result.intent === 'unknown') {
      const p = recordMiss(env.DB, payload.ws, payload.question).catch(() => {});
      if (typeof waitUntil === 'function') waitUntil(p); else await p;
    }
    return json(result);
  } catch (e) {
    return json({ error: 'AI 처리 실패' }, 500);
  }
}

// POST 외의 요청
export function onRequest() {
  return json({ error: 'POST only' }, 405);
}
