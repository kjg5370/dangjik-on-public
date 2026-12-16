// AI 처리 계층
// - 사진 설명·유형 분류 / 통화 전사본 요약 / 보고서 초안 작성
// - window.AI_CONFIG.endpoint와 접근 코드가 있으면 서버 함수(functions/api/ai.js, 기관 내부 서버)를 호출합니다.
//   연결이 없거나 실패하면 모의 결과를 만들지 않고 { failed: true, error }를 돌려줍니다(화면은 안내하고 당직자가 직접 입력).
// - 연락처와 시각은 AI가 만들지 않고 원기록(Store)에서 가져옵니다.
(function () {
  var D = window.DEMO;
  var CFG = window.AI_CONFIG || {};

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function hm(iso) { var d = new Date(iso); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function locById(id) { return D.locations.find(function (l) { return l.id === id; }); }
  function locLabel(id) { var l = locById(id); return l ? l.name + '(' + l.place + ')' : ''; }

  // ---------- 서버 호출 ----------
  // AI 접근 코드: 이 기기에만 저장하고(기록 데이터와 별도) 요청 헤더로만 보냅니다. AI 입력에는 넣지 않습니다.
  var PASS_KEY = 'dangjikon-ai-pass';
  function getPass() { try { return localStorage.getItem(PASS_KEY) || ''; } catch (e) { return ''; } }
  function setPass(v) { try { if (v) localStorage.setItem(PASS_KEY, v); else localStorage.removeItem(PASS_KEY); return true; } catch (e) { return false; } }
  function live(task, payload) {
    if (!CFG.endpoint) return Promise.reject(new Error('no endpoint'));
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, CFG.timeoutMs || 30000);
    return fetch(CFG.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-demo-passcode': getPass() },
      body: JSON.stringify({ task: task, payload: payload }),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      clearTimeout(timer);
      if (res.status === 401) throw new Error('passcode');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (data) {
      if (!data || data.error) throw new Error((data && data.error) || 'empty');
      data.source = 'live';
      return data;
    });
  }

  // 실제 AI는 endpoint와 접근 코드가 모두 있을 때만 부릅니다. 없거나 실패하면 결과를 만들지 않고 실패를 돌려줍니다.
  //   error: 'off'(AI 연결 안 함) · 'passcode'(접근 코드 없음·틀림) · 그 밖(연결 실패 · 응답 오류)
  function run(task, payload) {
    if (!CFG.endpoint) return Promise.resolve({ failed: true, error: 'off' });
    if (!getPass()) return Promise.resolve({ failed: true, error: 'passcode' });
    return live(task, payload).catch(function (err) { return { failed: true, error: String(err.message || err) }; });
  }

  // 통화 녹음 받아 적기(음성 인식): 녹음 파일을 그대로 /api/stt로 보내 받아 적은 글만 받습니다. 파일은 어디에도 저장하지 않습니다.
  //   성공 { text } · 실패 { failed: true, error } ('off' · 'passcode' · 'big' · 그 밖)
  var STT_MAX = 10 * 1024 * 1024;
  function transcribe(file) {
    if (!CFG.sttEndpoint) return Promise.resolve({ failed: true, error: 'off' });
    if (!getPass()) return Promise.resolve({ failed: true, error: 'passcode' });
    if (!file || !file.size) return Promise.resolve({ failed: true, error: 'empty' });
    if (file.size > STT_MAX) return Promise.resolve({ failed: true, error: 'big' });
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, CFG.sttTimeoutMs || 90000);
    return fetch(CFG.sttEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream', 'x-demo-passcode': getPass() },
      body: file,
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      clearTimeout(timer);
      if (res.status === 401) throw new Error('passcode');
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || !data || data.error || !data.text) throw new Error((data && data.error) || ('HTTP ' + res.status));
        return { text: String(data.text) };
      });
    }).catch(function (err) { clearTimeout(timer); return { failed: true, error: String(err && err.name === 'AbortError' ? '시간 초과' : (err.message || err)) }; });
  }

  // ---------- 사진 분류 항목 (사진 AI가 이 중 하나를 고름) ----------
  // 관리자 페이지 '연락처 → 사진 분류 항목'에서 고친 값(D.photoItems)이 있으면 그것, 없으면 아래 기본값.
  // 사진 분석에는 키워드 대신 이 목록(항목 이름 · 유형)만 보냅니다. 고른 항목의 유형이 이상 유형이 됩니다.
  // check: 그 항목이 보안점검표의 어느 칸(D.commonItems)인지. 1회차 보안점검 [이상] 사진에서 AI가 이 항목을 고르면 그 칸이 정해짐
  var PHOTO_ITEMS_DEFAULT = [
    { name: '캐비닛 미시정', type: '보안·출입', check: '서류보관 상태' },
    { name: '책상 서류 방치', type: '보안·출입', check: '서류보관 상태' },
    { name: '창문 열림', type: '보안·출입', check: '문단속 상태' },
    { name: '외부인 출입 흔적', type: '보안·출입' },
    { name: '출입문 열림', type: '출입문 미잠금', check: '문단속 상태' },
    { name: '불 켜 둠', type: '전기·화재 위험', check: '소등 상태' },
    { name: '전열기 켜 둠', type: '전기·화재 위험', check: '화기단속 상태' },
    { name: '콘센트·전선 이상', type: '전기·화재 위험', check: '화기단속 상태' },
    { name: '연기·그을림', type: '전기·화재 위험', check: '화기단속 상태' },
    { name: '소화기·소화전 가림', type: '전기·화재 위험' },
    { name: '천장·배관 누수', type: '누수' },
    { name: '바닥 물 고임', type: '누수' },
    { name: '벽·바닥 파손', type: '시설 파손' },
    { name: '천장재 파손', type: '시설 파손' },
    { name: '조명 고장', type: '시설 파손' }
  ];
  function photoItems() {
    var v = D.photoItems;
    return (Array.isArray(v) ? v : PHOTO_ITEMS_DEFAULT).filter(function (x) { return x && x.name && x.type; })
      .map(function (x) { var o = { name: String(x.name).slice(0, 20), type: x.type }; if (x.check) o.check = String(x.check); return o; }).slice(0, 20);
  }

  // ---------- 유형별 키워드 (AI 분류 참고) ----------
  // 관리자 페이지 '연락처 → 유형별 키워드'에서 고친 값(D.typeKeywords)이 있으면 그것, 없으면 아래 기본값.
  // 실제 AI에 '관리자 지정 키워드'로 함께 보내 통화 내용 · 도우미 질문의 유형 분류를 돕습니다(최종 판단은 AI · 당직자). 사진은 위 사진 분류 항목을 씁니다.
  var KW_DEFAULT = {
    '누수': ['누수', '물이', '물샘', '젖', '새는', '샌다', '떨어지'],
    '전기·화재 위험': ['연기', '타는', '냄새', '스파크', '전열', '히터', '콘센트', '전기', '화재'],
    '출입문 미잠금': ['잠금', '잠기', '잠겨', '열려', '출입문', '문이'],
    '시설 파손': ['깨', '파손', '부서', '금이', '떨어져 나'],
    '보안·출입': ['외부인', '낯선', '침입', '수상'],
    '환자·민원 문의': ['면회', '몇 시', '시간', '문의', '알 수', '궁금', '안내']
  };
  function keywordsOf(type) { var k = D.typeKeywords; return k && Array.isArray(k[type]) ? k[type] : (KW_DEFAULT[type] || []); }
  function typeHints() {
    return (D.issueTypes || []).filter(function (t) { return t !== '기타'; })
      .map(function (t) { return { type: t, words: keywordsOf(t).slice(0, 30).map(function (w) { return String(w).slice(0, 20); }) }; })
      .filter(function (h) { return h.words.length; });
  }

  // 실제 AI는 질문의 종류(intent)와 유형만 돌려줍니다. 절차·연락처·할 일은 여기서 원기록으로 채웁니다.
  // 도우미 자료(관리자 '설정 › AI 분류 › 도우미 자료'): AI에는 id · 질문만 보내고, 고르면 관리자가 적은 답을 그대로 보여 줌
  function chatFaq() { return (Array.isArray(D.chatFaq) ? D.chatFaq : []).filter(function (x) { return x && x.q && x.a; }).slice(0, 50).map(function (x, i) { return { id: 'F' + (i + 1), q: String(x.q).slice(0, 100), a: String(x.a) }; }); }
  // 정리에 쓸 등록 절차: 유형별 단계 + 담당 부서(이름 · 직책). 전화번호는 보내지 않음
  function chatProcs() {
    return (D.issueTypes || []).filter(function (t) { return D.procedures && D.procedures[t]; }).map(function (t) {
      var p = D.procedures[t], c = p.deptId ? D.contacts.find(function (x) { return x.deptId === p.deptId; }) : null;
      return { type: t, steps: (p.steps || []).slice(0, 8).map(function (s) { return cut(s, 160); }), dept: c ? cut(c.dept + ' ' + c.name + ' ' + (c.role || ''), 60) : '' };
    });
  }
  function chatFromIntent(r, p) {
    var out;
    if (r.intent === 'faq') {
      var f = (p.faq || []).filter(function (x) { return x.id === r.faqId; })[0];
      if (f) { out = { text: f.a, faqQ: f.q }; out.source = r.source; return out; }
    }
    if (r.intent === 'todos') out = { text: (p.todos || []).length ? '지금 남은 일입니다.' : '남은 일이 없습니다.', steps: p.todos || [] };
    else if (r.intent === 'contacts') out = { text: '비상연락망입니다.', contacts: D.contacts };
    else if (r.intent === 'facility' && window.FloorPlan && FloorPlan.MARKS[r.facility]) out = { facility: r.facility };   // 위치는 화면(app.js)이 지도 안전시설 표시로 채움
    else if (r.intent === 'procedure' && D.issueTypes.indexOf(r.type) >= 0) {
      var pr = window.AI.procedureFor(r.type, null);
      out = { text: r.type + ' 대응 절차입니다.', steps: pr.steps, contacts: pr.contacts.map(function (x) { return x.contact; }), summary: (r.summary || []).slice(0, 3) };
    } else out = { text: '등록된 자료에서 찾지 못했습니다. 이 질문은 관리자에게 전달해 자료를 추가하도록 했습니다. 누수·화재·출입문·파손·외부인·민원 같은 상황, 비상구·제세동기·소화전 위치, ‘지금 할 일’, ‘비상연락망’으로 물어보세요.', missed: true };
    out.source = r.source;
    return out;
  }

  // ---------- AI에 보낼 최소 입력 ----------
  // 저장된 객체를 통째로 보내지 않고, 기능마다 필요한 필드만 골라 보냅니다.
  // 빼는 것: 직원 목록·생년월일, 로그인 정보, 서명, 부고, 교체 신청, 이전 보고서·확정본, 사진 원본, 메모, 직원 id, 통화 상대 이름.
  function cut(v, n) { return String(v == null ? '' : v).slice(0, n); }
  // 통화 상대는 부서까지만 보냅니다 (예: '시설관리팀 윤시설' → '시설관리팀').
  function whoOf(c) {
    if (!c) return '';
    var hit = D.contacts.find(function (x) { return c.indexOf(x.dept) === 0; });
    return hit ? hit.dept : (c === '문의자' ? '문의자' : '상대');
  }
  // 서버 한도 때문에 줄이거나 뺀 기록 수를 셉니다. 실제 AI 결과 화면에 '일부만 보냄'을 알리는 데 씁니다.
  function tally() { return { incidents: 0, orders: 0, deaths: 0, events: 0, checks: 0, texts: 0 }; }
  // 사진 AI 결과를 글로: '항목 · 핵심 요약'
  function photoText(p) { return p ? (p.item ? p.item + ' · ' : '') + (p.observation || '') : ''; }
  function cutT(v, n, t) { var s = String(v == null ? '' : v); if (s.length > n && t) t.texts++; return s.slice(0, n); }
  // 서버 한도(30건) 안에서 고르되, 완료 근거(마지막 '완료함' 조치·마지막 답변)는 오래됐어도 꼭 넣고 나머지는 최근 기록으로 채웁니다.
  var MAX_EVENTS = 30;
  function pickEvents(list) {
    if (list.length <= MAX_EVENTS) return list;
    var keep = {};
    function lastIdx(f) { for (var k = list.length - 1; k >= 0; k--) if (f(list[k])) return k; return -1; }
    [lastIdx(function (e) { return e.kind === 'action' && e.done === true; }), lastIdx(function (e) { return e.kind === 'answer'; })]
      .forEach(function (k) { if (k >= 0) keep[k] = true; });
    var room = MAX_EVENTS - Object.keys(keep).length;
    for (var k = list.length - 1; k >= 0 && room > 0; k--) if (!keep[k]) { keep[k] = true; room--; }
    return list.filter(function (e, k) { return keep[k]; }); // 원래 시각 순서 유지
  }
  function minEvents(inc, withTime, t) {
    var all = (inc.events || []).filter(function (e) { return ['visit', 'call', 'action', 'answer'].indexOf(e.kind) >= 0; });
    var picked = pickEvents(all);
    if (t) t.events += all.length - picked.length;
    return picked.map(function (e) {
      var m = { kind: e.kind, text: cutT(e.kind === 'call' ? (e.summary || e.text) : e.text, 300, t) };
      if (withTime) m.at = hm(e.at);
      if (e.kind === 'call') { m.dir = e.dir === 'out' ? 'out' : 'in'; m.missed = !!e.missed; m.who = whoOf(e.counterpart); }
      if (e.kind === 'action') m.done = e.done === true ? true : (e.done === false ? false : null);
      // [그래도 완료]: 예정 표현이 있었지만 당직자가 완료로 판단함 — 보고서 초안이 그렇게 적도록 알림
      if (e.forced) m.text = '(당직자 판단으로 완료 · 예정 표현 포함) ' + m.text;
      return m;
    });
  }
  function reportInput(st) {
    var t = tally();
    var DAYS = ['일', '월', '화', '수', '목', '금', '토'];
    var start = new Date(st.shift ? st.shift.startedAt : Date.now());
    function locName(id) { var l = locById(id); return l ? l.name : '삭제된 구역'; }
    function incPlace(i) { return i.locId ? locLabel(i.locId) : (cut(i.placeText, 60) || '장소 미확인'); }
    var rounds = [];
    for (var n = 1; n <= D.patrolRounds; n++) {
      var r = st.rounds.find(function (x) { return x.n === n; });
      if (!r) { rounds.push({ n: n, done: false }); continue; }
      var lvAll = r.visits.filter(function (v) { return !v.voided; });
      // 같은 장소를 다시 찍었으면 마지막 결과만 (회차 기록 화면 · 보안점검표 서식과 같게)
      var lv = window.Store && Store.lastVisits ? Store.lastVisits(r) : lvAll;
      var ck = lv.filter(function (v) { return v.checklist && v.checklist.rooms; });
      var reasons = function (list, pick) { return list.map(function (v) { return { loc: locName(v.locId), reason: cut(pick(v), 200) }; }); };
      rounds.push({
        n: n, done: true, startedAt: hm(r.startedAt), endedAt: r.endedAt ? hm(r.endedAt) : null, endViaQR: r.endVia === 'QR',
        totalLocs: D.locations.length, checkedLocs: lv.length,
        issues: lv.filter(function (v) { return v.result === 'issue'; }).map(function (v) {
          var inc = v.incidentId ? st.incidents.find(function (i) { return i.id === v.incidentId; }) : null;
          return { loc: locName(v.locId), incidentNo: inc ? inc.no : null };
        }),
        securityRooms: n === 1 ? ck.reduce(function (s, v) { return s + v.checklist.rooms.length; }, 0) : null,
        securityBad: n === 1 ? (function () { var all = ck.reduce(function (a, v) { return a.concat(v.checklist.badItems || []); }, []); t.checks += Math.max(0, all.length - 60); return all.slice(0, 60); })() : [],
        voided: reasons(r.visits.filter(function (v) { return v.voided; }), function (v) { return v.voided.reason; }),
        late: reasons(lvAll.filter(function (v) { return v.late; }), function (v) { return v.late.reason; }),
        edited: reasons(lvAll.filter(function (v) { return v.edits && v.edits.length && !v.late; }), function (v) { return v.edits[v.edits.length - 1].reason; })
      });
    }
    t.incidents = Math.max(0, st.incidents.length - 50);
    t.deaths = Math.max(0, (st.deaths || []).length - 10);
    t.orders = Math.max(0, (st.orders || []).length - 20);
    return {
      omitted: t,
      date: start.getFullYear() + '-' + pad(start.getMonth() + 1) + '-' + pad(start.getDate()) + '(' + DAYS[start.getDay()] + ')',
      shiftKind: st.shift ? st.shift.kind : '',
      rounds: rounds,
      // 서버 한도(50건)를 넘으면 오래된 것부터 빼고 최근 사건을 남깁니다 (사건은 오래된 순으로 쌓임)
      incidents: st.incidents.slice(-50).map(function (i) {
        return {
          no: i.no, type: i.type, place: incPlace(i), source: i.source, round: i.round || null, at: hm(i.createdAt),
          statement: i.source === 'call' ? cutT(i.report || (i.callAI && i.callAI.gist), 300, t) : '',
          photoObservation: cutT(photoText(i.photoAI), 300, t),
          events: minEvents(i, true, t),
          // 사건 상세 '한 일'(진행 메모 progressNote)은 인계에 쓰이도록 statusNote에 붙여 보냅니다
          // (서버 functions/api/ai.js가 정해진 칸만 받아 progressNote 칸을 따로 보내면 버려짐 · 서버 한도 200자)
          status: i.status, confirmed: !!i.statusConfirmedAt,
          statusNote: cutT([i.statusNote, i.progressNote && i.status !== '완료' ? '한 일(진행 중): ' + i.progressNote : ''].filter(Boolean).join(' · '), 200, t)
        };
      }),
      // 사망자 보고는 보낸 시각·받은 사람 수만 (병동·원인은 보내지 않음)
      deaths: (st.deaths || []).slice(-10).map(function (x) { return { at: hm(x.at), count: x.count }; }),
      hq: {
        planned: window.RepPlan ? window.RepPlan.count(st.shift && st.shift.kind) : D.hqReports, sent: st.reports.length,
        orders: (st.orders || []).slice(-20).map(function (o) { return { at: hm(o.at), text: cutT(o.text, 300, t), ackAt: o.ackAt ? hm(o.ackAt) : null }; }),
        replyOrders: st.reports.filter(function (r) { return r.reply && r.reply.kind === 'order'; }).map(function (r) {
          return { n: r.n, at: hm(r.reply.at), text: cutT(r.reply.text, 300, t), ackAt: r.ackAt ? hm(r.ackAt) : null };
        })
      }
    };
  }

  window.AI = {
    keywordDefaults: KW_DEFAULT,
    chat: function (p) {
      var faq = chatFaq();
      // 질문(공백 · 문장부호 뺀 2자 이상)이 도우미 자료 질문 하나에만 들어 있거나 그 반대면 AI 없이 그 답을 바로 (예: '화재경보기')
      var norm = function (t) { return String(t || '').replace(/[\s.,·!?~()'"‘’“”-]/g, '').toLowerCase(); };
      var nq = norm(p.question);
      if (nq.length >= 2) {
        var hit = faq.filter(function (f) { var nf = norm(f.q); return nf.indexOf(nq) >= 0 || nq.indexOf(nf) >= 0; });
        if (hit.length === 1) return Promise.resolve({ text: hit[0].a, faqQ: hit[0].q, source: 'faq' });
      }
      return run('chat', { question: cut(p.question, 300), hints: typeHints(), ws: (CFG.sync && CFG.sync.workspace) || 'demo', procs: chatProcs(), faq: faq.map(function (x) { return { id: x.id, q: x.q }; }) })
        .then(function (r) { return r.failed ? r : chatFromIntent(r, Object.assign({}, p, { faq: faq })); });
    },
    mode: function () { return CFG.endpoint && getPass() ? 'live' : 'off'; },   // off: AI 연결 안 함 또는 접근 코드 없음
    passcode: { get: getPass, set: setPass },
    // 사진: 키워드는 보내지 않고 사진 분류 항목만 보냅니다. 결과 { item(항목 이름 또는 null), observation(핵심 요약), type, basis }
    analyzePhoto: function (p) { return run('photo', { photos: p.photos, memo: p.memo, badItems: p.badItems, locName: p.locName, items: p.items || photoItems() }); },   // p.items: 보안점검에서는 점검 칸 5개
    photoItemDefaults: PHOTO_ITEMS_DEFAULT,
    photoItems: photoItems,
    summarizeCall: function (p) { return run('call', Object.assign({}, p, { hints: typeHints() })); },
    transcribe: transcribe,
    sttOn: function () { return !!CFG.sttEndpoint; },
    // 실제 AI 결과에는 '보낼 때 줄이거나 뺀 기록 수'(omitted)를 붙여 화면이 알릴 수 있게 합니다.
    draftReport: function (st) { var p = reportInput(st); return run('report', p).then(function (r) { if (!r.failed) { r.omitted = p.omitted; if (typeof r.text === 'string' && window.Forms && Forms.fixHeads) r.text = Forms.fixHeads(r.text); } return r; }); },   // 제목 줄에 붙은 내용은 다음 줄로
    // 대응 절차 연결은 AI가 아니라 관리자가 등록한 절차표를 그대로 씁니다.
    // 연락 대상: 유형 담당 부서 + 장소 관리 부서(서로 다를 때)를 근거와 함께 돌려줍니다.
    // 둘 다 없으면 당직 총괄 부서를 '임시'로 표시하고 unresolved로 알립니다.
    procedureFor: function (type, locId) {
      var p = D.procedures[type] || D.procedures['기타'];
      var l = locById(locId);
      var list = [];
      function add(deptId, basis) {
        var c = D.contacts.find(function (x) { return x.deptId === deptId; });
        if (c && !list.some(function (x) { return x.contact.deptId === deptId; })) list.push({ contact: c, basis: basis });
      }
      if (p.deptId) add(p.deptId, '유형 담당');
      if (l && l.deptId) add(l.deptId, '장소 관리');
      var unresolved = !list.length;
      if (unresolved) add(D.defaultDeptId, '임시 · 당직 총괄');
      return { steps: p.steps, contacts: list, contact: list[0] && list[0].contact, unresolved: unresolved, emergency: (D.emergency || {})[type] || null };
    }
  };
})();
