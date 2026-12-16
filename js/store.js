// 데이터 저장 계층.
// 1) 기기(localStorage)에 먼저 저장합니다. 저장에 실패하면 바꾸기 전 상태로 되돌립니다(tx).
// 2) 서버 동기화를 켜면(js/config.js의 sync, 또는 기기별 '내 정보' 스위치) 바뀐 행만 '보낼 목록'에 쌓아
//    /api/sync(서버 DB)로 보내고, 몇 초마다 다른 기기의 기록을 받아 옵니다. 서버 저장이 실패해도 기기 기록은 남고 다시 보냅니다.
// 화면 코드는 Store 함수만 부르므로 저장 방식이 바뀌어도 그대로입니다.
(function () {
  var KEY = 'dangjikon:v2';

  // ---------- 기준 데이터 (직원 · 근무표 규칙 · 순찰 장소 · 연락처 · 대응 절차 · 운영 설정) ----------
  // 서버(DB ref_* 표, /api/ref)에서 받은 값을 이 기기에 저장해 두고, 앱을 열 때 js/data.js 값을 대신합니다.
  // 이 파일은 roster.js · ai.js · app.js보다 먼저 실행되므로 그 파일들이 처음부터 서버 값을 씁니다.
  // 받은 적이 없거나 서버가 안 되면 js/data.js 값을 그대로 씁니다.
  var REF_KEY = 'dangjikon:ref';
  var REF_FIELDS = ['staff', 'roster', 'contacts', 'agencies', 'deathGroups', 'locations', 'procedures', 'emergency', 'patrolRounds', 'hqReports', 'hqReportTimes', 'shiftTimes', 'commonItems', 'defaultDeptId', 'typeKeywords', 'photoItems', 'floorPlanEdits', 'floorPlanDefaults', 'floorMarks', 'chatFaq', 'extraTypes'];
  function refOk(d) { return d && Array.isArray(d.staff) && d.staff.length && Array.isArray(d.locations) && d.locations.length && d.roster && Array.isArray(d.roster.order); }
  var refCache = null;
  try { refCache = JSON.parse(localStorage.getItem(REF_KEY)); } catch (e) { refCache = null; }
  if (refCache && refOk(refCache.data)) {
    REF_FIELDS.forEach(function (k) { if (refCache.data[k] !== undefined && refCache.data[k] !== null) window.DEMO[k] = refCache.data[k]; });
  } else refCache = null;
  // 관리자가 더한 유형(extraTypes, 5개까지)은 기본 유형 뒤 · '기타' 앞에 (서버 functions/api/admin.js typesOf와 같은 순서)
  (function () {
    var D0 = window.DEMO, ex = Array.isArray(D0.extraTypes) ? D0.extraTypes : [];
    var base = (D0.issueTypes || []).filter(function (t) { return t !== '기타'; });
    ex = ex.filter(function (t) { return typeof t === 'string' && t && base.indexOf(t) < 0 && t !== '기타'; }).slice(0, 5);
    if (ex.length) D0.issueTypes = base.concat(ex, ['기타']);
  })();
  // 본부가 정한 정시보고 시각(서버가 아직 안 받은 것)은 이 기기 값으로
  try { var hqT = JSON.parse(localStorage.getItem('dangjikon:hqTimes')); if (Array.isArray(hqT) && hqT.length) window.DEMO.hqReportTimes = hqT; } catch (e) { /* 없음 */ }

  function empty() {
    return {
      session: null,      // { staffId, role, startedAt }
      shift: null,        // { plannedStaffId, actualStaffId, kind, startedAt }
      rounds: [],         // [{ n, startedAt, endedAt, visits:[{locId, at, via, result, incidentId, checklist}] }]
      incidents: [],      // 사건 (현장 발견 / 전화 수신)
      reports: [],        // 본부 정시보고 [{ n, sentAt, staffId, text, reply }]
      orders: [],         // 본부가 정시보고 전에 하달한 지시 [{ id, at, by, text, ackAt }]
      obits: [],          // 부고 보고 [{ id, at, by, staffId, kind, out, hall, burial, status, reviewedAt }]
      deaths: [],         // 사망자 보고 문자 [{ id, at(보낸 시각), by, diedAt, ward, cause, groups:[id], count }] — 환자 이름·등록번호는 받지 않음
      docExtra: null,
      swapReqs: [],       // 당직 교체 신청 [{ id, type:'mutual'|'one', fromId, date, kind, toId, toDate, reason, status:'동의 대기'|'동의'|'거절', at, answeredAt }]     // 제출 문서의 확인 필요 칸 { sign(그림), otTime, items }
      journal: null,      // { text, aiDraft, savedAt, confirmedAt, recordsChangedAt, confirmedVersions:[{text, confirmedAt}] }
      seq: 0
    };
  }

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return empty();
      return withIds(Object.assign(empty(), JSON.parse(raw)));
    } catch (e) {
      return empty();
    }
  }
  // 서버 표의 키로 쓰는 id가 없는 예전 기록에 id를 붙입니다.
  function withIds(st) {
    if (st.shift && !st.shift.id) st.shift.id = uid('s');
    (st.rounds || []).forEach(function (r) { (r.visits || []).forEach(function (v) { if (!v.id) v.id = uid('v'); }); });
    (st.incidents || []).forEach(function (i) { (i.events || []).forEach(function (e) { if (!e.id) e.id = uid('e'); }); });
    return st;
  }

  var state = load();

  function save(fromServer) {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch (e) {
      return false; // 저장 공간 초과(사진 과다) 등
    }
    if (!fromServer) Sync.track();
    return true;
  }

  // 이 기기의 기록을 지웁니다. 지우지 못했으면 false (화면 상태도 바꾸지 않음)
  // 다음 근무자에게 넘기는 인계: 근무 종료 때 인계사항 글과 끝나지 않은 특이사항만 이 기기에 따로 남깁니다.
  // 당직폰을 넘겨 쓰는 방식이라 같은 기기의 다음 로그인에서 할일 맨 위에 보이고, 다음 근무 종료 때 새것으로 바뀝니다.
  var HAND_KEY = 'dangjikon:handover';
  function handoverSnap(st) {
    var text = (st.journal && st.journal.text) || '', lines = String(text).split('\n'), take = false, out = [];
    lines.forEach(function (ln) {
      if (/^■/.test(ln)) { take = /인계사항/.test(ln); return; }
      if (take && ln.trim()) out.push(ln.replace(/\s+$/, ''));
    });
    return {
      shiftId: st.shift ? st.shift.id : null,
      from: { staffId: st.shift ? st.shift.actualStaffId : null, kind: st.shift ? st.shift.kind : '', endedAt: now() },
      text: out.join('\n'),
      open: st.incidents.filter(function (i) { return i.status !== '완료'; }).map(function (i) {
        return { no: i.no, type: i.type, locId: i.locId || null, placeText: i.placeText || '', createdAt: i.createdAt, progressNote: i.progressNote || '', statusNote: i.statusNote || '' };
      }),
      ackAt: null
    };
  }
  var HAND_MAX_AGE = 48 * 3600 * 1000;   // 이틀 넘게 지난 근무의 인계는 띄우지 않음 (서버 수신 · 기기 조회 공통)
  function handoverAged(h) { return !h || !h.from || !h.from.endedAt || Date.now() - new Date(h.from.endedAt).getTime() > HAND_MAX_AGE; }
  function handoverSig(h) { return JSON.stringify({ t: h.text || '', o: (h.open || []).map(function (o) { return [o.no, o.type, o.locId, o.placeText, o.progressNote, o.statusNote]; }) }); }
  function handoverGet() { try { return JSON.parse(localStorage.getItem(HAND_KEY)); } catch (e) { return null; } }
  function handoverSet(v) { try { if (v === null) localStorage.removeItem(HAND_KEY); else localStorage.setItem(HAND_KEY, JSON.stringify(v)); return true; } catch (e) { return false; } }
  // 서버가 내려준 '가장 최근에 끝난 근무의 인계'를 받습니다 (다른 기기에서 끝난 근무도 보이게).
  // 더 최근에 끝난 근무의 것은 새로 받고, 같은 근무의 것은 합칩니다:
  //   서버가 근무 종료 행을 보고서 · 특이사항보다 먼저 받은 중간 상태(빈 인계)를 먼저 받았더라도, 뒤에 보완된 내용이 오면 반영합니다.
  //   합칠 때 인계 글은 비어 있지 않은 쪽, 특이사항은 번호별로 합침(서버 값 우선). 내용이 그대로면 [확인함]을 유지하고, 바뀌면 다시 보이게 합니다.
  function handoverTake(h) {
    if (!h || !h.shiftId || !h.from || !h.from.endedAt) return false;
    if (handoverAged(h)) return false;
    if (state.shift && state.shift.id === h.shiftId) return false;
    var cur = handoverGet();
    var open = Array.isArray(h.open) ? h.open : [];
    if (cur && cur.shiftId === h.shiftId) {
      var byNo = {};
      (cur.open || []).forEach(function (o) { byNo[o.no] = o; });
      open.forEach(function (o) { byNo[o.no] = o; });
      var merged = { shiftId: cur.shiftId, from: cur.from, text: h.text || cur.text || '', open: Object.keys(byNo).map(function (k) { return byNo[k]; }).sort(function (a, b) { return a.no - b.no; }) };
      if (handoverSig(merged) === handoverSig(cur)) return false;
      merged.ackAt = null;
      return handoverSet(merged);
    }
    if (cur && cur.from && cur.from.endedAt && cur.from.endedAt > h.from.endedAt) return false;
    return handoverSet({ shiftId: h.shiftId, from: h.from, text: h.text || '', open: open, ackAt: null });
  }

  // 시연용 앞 근무자 인계 (가상, data.js demoHandover). 종료 시각은 오늘 오전 9시(9시 전이면 전날 9시) → 이틀 제한 안에 보임
  function demoHandover() {
    var d = window.DEMO && window.DEMO.demoHandover;
    if (!d) return null;
    var end = new Date(); if (end.getHours() < 9) end.setDate(end.getDate() - 1);
    end.setHours(9, 0, 0, 0);
    return {
      shiftId: 'demo-prev', from: { staffId: d.fromStaffId, kind: d.kind || '', endedAt: end.toISOString() },
      text: d.text || '', open: (d.open || []).map(function (o) {
        return { no: o.no, type: o.type, locId: o.locId || null, placeText: o.placeText || '', createdAt: end.toISOString(), progressNote: o.progressNote || '', statusNote: '' };
      }), ackAt: null, demo: true
    };
  }

  function clearLocal() {
    try { localStorage.removeItem(KEY); return localStorage.getItem(KEY) === null; } catch (e) { return false; }
  }

  function now() { return new Date().toISOString(); }
  function uid(prefix) { return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function curRound() {
    var r = state.rounds[state.rounds.length - 1];
    return r && !r.endedAt ? r : null;
  }
  // 잘못 기록되어 취소된 방문은 집계·판단에서 뺍니다 (기록 자체는 남김).
  function live(r) { return r ? r.visits.filter(function (v) { return !v.voided; }) : []; }
  // 장소마다 마지막 방문 하나씩 (같은 장소를 다시 찍으면 마지막 결과가 그 장소의 결과). 처음 방문한 순서대로.
  // 장소마다 마지막 방문 (1회차 실별 점검은 실마다 마지막 결과로 합친 사본 — js/forms.js RoomCheck)
  function lastVisits(r) {
    if (window.RoomCheck) return window.RoomCheck.lastOf(r);
    var by = {}, order = [];
    live(r).forEach(function (v) { if (!(v.locId in by)) order.push(v.locId); by[v.locId] = v; });
    return order.map(function (id) { return by[id]; });
  }
  function incident(id) { return state.incidents.find(function (i) { return i.id === id; }); }

  // 완료 확정 요건: '완료함'으로 기록한 실제 조치가 있거나, 단순 문의에 답변을 기록한 경우.
  // 조치 예정·연락만으로는 완료할 수 없습니다.
  // 방문 기록 하나 더하기 (tx 안에서 부름). 회차가 없으면 null
  function addVisit(locId, via, checklist) {
    var r = curRound();
    if (!r) return null;
    live(r).forEach(function (v) { if (v.result === null) v.result = 'ok'; });
    var v = { id: uid('v'), locId: locId, at: now(), via: via, result: null, incidentId: null, checklist: checklist || null };
    // 순찰 단위는 실: 실 하나를 적은 방문이면 그 실 id (서버 visits.room_id)
    var one = checklist && checklist.rooms && checklist.rooms.length === 1 ? checklist.rooms[0] : null;
    if (one && one.roomId) v.roomId = one.roomId;
    if (checklist && checklist.badItems.length) v.result = 'issue';
    else if (checklist) v.result = null; // 보안점검표 정상: 다음 스캔 때 확정
    r.visits.push(v);
    return v;
  }

  function canComplete(inc) {
    return (inc.events || []).some(function (e) {
      return (e.kind === 'action' && e.done === true) || (e.kind === 'answer' && inc.type === '환자·민원 문의');
    });
  }

  // 저장 실패 시 바로 앞 상태로 되돌립니다.
  // 기록이 바뀌면 보고서(초안·확정본)는 지우지 않고 '이후 기록 변경됨'만 표시합니다.
  function tx(fn, notRecord) {
    var backup = JSON.stringify(state);
    var result = fn();
    if (result === false) return false;
    if (!notRecord && state.journal && !state.journal.recordsChangedAt) state.journal.recordsChangedAt = now();
    if (!save()) { state = JSON.parse(backup); return false; }
    return result === undefined ? true : result;
  }

  // ---------- 서버 동기화 (서버 DB) ----------
  // 화면이 보는 state 모양은 그대로 두고, state를 표의 행으로 펼쳐 바뀐 행만 보냅니다.
  var Sync = (function () {
    var CFG = (window.AI_CONFIG && window.AI_CONFIG.sync) || {};
    var OUT_KEY = 'dangjikon:outbox', SENT_KEY = 'dangjikon:synced', REV_KEY = 'dangjikon:rev', SW_KEY = 'dangjikon:sync', PASS_KEY = 'dangjikon-ai-pass';
    var HELD_KEY = 'dangjikon:held', REJ_KEY = 'dangjikon:rejected';
    // 부모 표를 먼저 보내야 서버가 소속을 확인할 수 있습니다
    var ORDER = ['shifts', 'rounds', 'incidents', 'visits', 'incident_events', 'hq_reports', 'hq_orders', 'obits', 'death_reports', 'swap_requests', 'journals', 'journal_versions', 'doc_extras', 'incident_photos'];
    function ls(k, v) {
      try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; }
      return null;
    }
    // 저장이 됐는지 알려 주는 쓰기 (실패하면 false)
    function lsOk(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
    function readJson(k, d) { try { return JSON.parse(ls(k)) || d; } catch (e) { return d; } }
    var outbox = readJson(OUT_KEY, {});      // { '표|키': { table, h } } 또는 '!reset'. 행 내용(사진 포함)은 넣지 않습니다: 보낼 때 기기 기록에서 다시 만듭니다
    Object.keys(outbox).forEach(function (k) { if (outbox[k] && outbox[k].row) delete outbox[k].row; }); // 예전 형식(행 내용 포함) 정리
    var sent = readJson(SENT_KEY, {});       // { '표|키': 해시 } 서버와 같다고 알고 있는 행
    var rev = Number(ls(REV_KEY)) || 0;
    // 근무를 종료해 기기 기록에서 빠졌지만 서버가 아직 받지 않은 행 { '표|키': { table, row } }. 서버가 받으면 지웁니다.
    var held = readJson(HELD_KEY, {});
    // 서버가 받지 않은(거절한) 행 { '표|키': { h, error } }. 기기 기록에는 그대로 남기고, 내용이 바뀌면 다시 보냅니다.
    var rejected = readJson(REJ_KEY, {});
    var st = { lastOkAt: null, error: '', code: '', busy: false };
    var listeners = [];
    var timer = null, readyP = null, readyDone = null;

    function enabled() {
      var dev = ls(SW_KEY);
      if (dev === 'on') return true;
      if (dev === 'off') return false;
      return !!CFG.enabled;
    }
    function pass() { return ls(PASS_KEY) || ''; }
    function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return h + ':' + s.length; }
    function omit(o, keys) { var r = {}; Object.keys(o || {}).forEach(function (k) { if (keys.indexOf(k) < 0) r[k] = o[k]; }); return r; }

    // state → { '표|키': { table, row } }
    function flatten(s) {
      var rows = {};
      function add(table, key, row) { rows[table + '|' + key] = { table: table, row: row }; }
      (s.swapReqs || []).forEach(function (w) { add('swap_requests', w.id, w); });
      var sh = s.shift;
      if (!sh || !sh.id) return rows;
      var sid = sh.id;
      add('shifts', sid, { id: sid, kind: sh.kind, plannedStaffId: sh.plannedStaffId, actualStaffId: sh.actualStaffId, startedAt: sh.startedAt, endedAt: sh.endedAt || null, seq: s.seq || 0 });
      (s.rounds || []).forEach(function (r) {
        add('rounds', sid + ':' + r.n, { shiftId: sid, n: r.n, startedAt: r.startedAt, endedAt: r.endedAt || null, endVia: r.endVia || null });
        (r.visits || []).forEach(function (v, k) { add('visits', v.id, Object.assign(omit(v, []), { shiftId: sid, roundN: r.n, ord: k })); });
      });
      (s.incidents || []).forEach(function (i) {
        add('incidents', i.id, Object.assign(omit(i, ['events', 'photos']), { shiftId: sid }));
        (i.events || []).forEach(function (e, k) { add('incident_events', e.id, Object.assign(omit(e, []), { incidentId: i.id, ord: k })); });
        (i.photos || []).forEach(function (p, k) { add('incident_photos', i.id + ':' + k, { incidentId: i.id, idx: k, data: p }); });
      });
      (s.reports || []).forEach(function (r) { add('hq_reports', sid + ':' + r.n, Object.assign(omit(r, []), { shiftId: sid })); });
      (s.orders || []).forEach(function (o) { add('hq_orders', o.id, Object.assign(omit(o, []), { shiftId: sid })); });
      (s.obits || []).forEach(function (o) { add('obits', o.id, Object.assign(omit(o, []), { shiftId: sid })); });
      (s.deaths || []).forEach(function (d) { add('death_reports', d.id, Object.assign(omit(d, []), { shiftId: sid })); });
      var j = s.journal;
      if (j) {
        add('journals', sid, { shiftId: sid, text: j.text, aiDraft: j.aiDraft || null, savedAt: j.savedAt, confirmedAt: j.confirmedAt || null, recordsChangedAt: j.recordsChangedAt || null });
        (j.confirmedVersions || []).forEach(function (v, k) { add('journal_versions', sid + ':' + k, { shiftId: sid, idx: k, text: v.text, confirmedAt: v.confirmedAt }); });
      }
      if (s.docExtra) add('doc_extras', sid, { shiftId: sid, sign: s.docExtra.sign == null ? null : s.docExtra.sign, otTime: s.docExtra.otTime == null ? null : s.docExtra.otTime, items: s.docExtra.items == null ? null : s.docExtra.items });
      return rows;
    }

    // 표의 행 → state (서버에서 받은 것으로 기기 기록을 맞춤). 로그인 정보와 이 기기의 사진 원본은 유지합니다.
    function assemble(rows, local) {
      var s = empty();
      s.session = local.session;
      s.swapReqs = (rows.swap_requests || []).map(function (w) { return omit(w, []); });
      var sh = (rows.shifts || [])[0];
      if (!sh) return s;
      s.shift = { id: sh.id, kind: sh.kind, plannedStaffId: sh.plannedStaffId, actualStaffId: sh.actualStaffId, startedAt: sh.startedAt, endedAt: sh.endedAt || null };
      s.seq = sh.seq || 0;
      s.rounds = (rows.rounds || []).map(function (r) {
        var o = { n: r.n, startedAt: r.startedAt, endedAt: r.endedAt || null, visits: [] };
        if (r.endVia) o.endVia = r.endVia;
        o.visits = (rows.visits || []).filter(function (v) { return v.roundN === r.n; }).sort(function (a, b) { return a.ord - b.ord; })
          .map(function (v) { return omit(v, ['shiftId', 'roundN', 'ord']); });
        return o;
      });
      var localInc = {};
      (local.incidents || []).forEach(function (i) { localInc[i.id] = i; });
      s.incidents = (rows.incidents || []).map(function (i) {
        var o = omit(i, ['shiftId']);
        o.events = (rows.incident_events || []).filter(function (e) { return e.incidentId === i.id; }).sort(function (a, b) { return a.ord - b.ord; })
          .map(function (e) { return omit(e, ['incidentId', 'ord']); });
        var ph = (rows.incident_photos || []).filter(function (p) { return p.incidentId === i.id; }).sort(function (a, b) { return a.idx - b.idx; }).map(function (p) { return p.data; });
        var mine = localInc[i.id] && localInc[i.id].photos;
        o.photos = mine && mine.length >= ph.length ? mine : ph; // 찍은 기기는 원본을 계속 씁니다
        return o;
      });
      s.reports = (rows.hq_reports || []).map(function (r) { return omit(r, ['shiftId']); });
      s.orders = (rows.hq_orders || []).map(function (o) { return omit(o, ['shiftId']); });
      s.obits = (rows.obits || []).map(function (o) { return omit(o, ['shiftId']); });
      s.deaths = (rows.death_reports || []).map(function (d) { return omit(d, ['shiftId']); });
      var j = (rows.journals || [])[0];
      if (j) {
        s.journal = { text: j.text, aiDraft: j.aiDraft, savedAt: j.savedAt, confirmedAt: j.confirmedAt, recordsChangedAt: j.recordsChangedAt,
          confirmedVersions: (rows.journal_versions || []).sort(function (a, b) { return a.idx - b.idx; }).map(function (v) { return { text: v.text, confirmedAt: v.confirmedAt }; }) };
      }
      var d = (rows.doc_extras || [])[0];
      if (d) {
        s.docExtra = {};
        if (d.sign != null) s.docExtra.sign = d.sign;
        if (d.otTime != null) s.docExtra.otTime = d.otTime;
        if (d.items != null) s.docExtra.items = d.items;
      }
      return s;
    }

    function persist() {
      var ok = lsOk(OUT_KEY, JSON.stringify(outbox));
      ok = lsOk(SENT_KEY, JSON.stringify(sent)) && ok;
      ok = lsOk(REV_KEY, String(rev)) && ok;
      ok = lsOk(REJ_KEY, JSON.stringify(rejected)) && ok;
      ok = lsOk(HELD_KEY, JSON.stringify(held)) && ok;
      return ok;
    }
    function pending() { return Object.keys(outbox).length; }
    function rejCount() { return Object.keys(rejected).length; }
    function emit(kind) { listeners.forEach(function (f) { try { f(kind); } catch (e) {} }); }
    function setErr(code, msg) { var was = st.code; st.code = code; st.error = msg || ''; if (code !== was) emit('status'); }

    // 저장할 때마다: 서버가 아는 것과 다른 행만 보낼 목록에 넣습니다
    function track() {
      if (!enabled()) return;
      var rows = flatten(state);
      Object.keys(rows).forEach(function (k) {
        var h = hash(JSON.stringify(rows[k].row));
        if (sent[k] === h) { delete outbox[k]; delete rejected[k]; return; }
        if (rejected[k] && rejected[k].h === h) { delete outbox[k]; return; } // 서버가 받지 않은 내용 그대로면 다시 보내지 않음 (바뀌면 다시 보냄)
        delete rejected[k];
        outbox[k] = { table: rows[k].table, h: h };
      });
      persist();
      emit('status'); // 보낼 건수가 바뀌었음을 화면에 알림 (내 정보 연결 상태)
      schedule(300);
    }
    // 기록 한 줄의 서버 상태: off(서버 저장 꺼짐) · pending(아직 서버에 안 감) · rejected(서버가 받지 않음) · sent(서버에 저장됨) · none(없음)
    function rowState(k) {
      if (!enabled()) return 'off';
      if (rejected[k]) return 'rejected';
      var r = flatten(state)[k];
      if (!r) return 'none';
      return sent[k] === hash(JSON.stringify(r.row)) ? 'sent' : 'pending';
    }
    function afterClear(resetServer) {
      if (!enabled()) return;
      // 출입증(t1.…)으로 들어왔으면 서버는 지우지 않고 이 기기만 비웁니다 (서버 초기화는 데모 코드로만)
      if (resetServer && !/^t1\./.test(pass())) { outbox = { '!reset': { reset: true } }; held = {}; rejected = {}; }
      sent = {}; persist(); schedule(100);
    }
    // 근무 종료 직전: 서버로 아직 안 간 행(종료 시각 포함)과 서버가 받지 않은 행의 내용을 따로 보관합니다.
    // 보관하지 못하면 false를 돌려주고 아무것도 바꾸지 않습니다 (근무 종료를 하지 않음).
    function hold() {
      if (!enabled()) return { ok: true, undo: function () {} };
      var before = { held: JSON.stringify(held), outbox: JSON.stringify(outbox) };
      var rows = flatten(state);
      Object.keys(rows).forEach(function (k) {
        var h = hash(JSON.stringify(rows[k].row));
        if (sent[k] === h) return;
        held[k] = rows[k];
        if (!(rejected[k] && rejected[k].h === h)) outbox[k] = { table: rows[k].table, h: h };
      });
      function undo() { held = JSON.parse(before.held); outbox = JSON.parse(before.outbox); persist(); }
      if (!persist()) { undo(); return { ok: false, undo: function () {} }; }
      return { ok: true, undo: undo };
    }

    // 사진은 서버에 작게 줄여 보냅니다 (원본은 이 기기에만)
    var thumbs = {};
    function thumb(data) {
      if (!data || data.length < 150000 || typeof document === 'undefined') return Promise.resolve(data);
      if (thumbs[data.length + ':' + data.slice(-40)]) return Promise.resolve(thumbs[data.length + ':' + data.slice(-40)]);
      return new Promise(function (res) {
        var img = new Image();
        img.onload = function () {
          var k = Math.min(1, 640 / Math.max(img.width, img.height));
          var c = document.createElement('canvas');
          c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          var out = c.toDataURL('image/jpeg', 0.6);
          thumbs[data.length + ':' + data.slice(-40)] = out;
          res(out);
        };
        img.onerror = function () { res(data); };
        img.src = data;
      });
    }

    function call(method, body, q) {
      var ctrl = window.AbortController ? new AbortController() : null;
      var t = setTimeout(function () { if (ctrl) ctrl.abort(); }, 15000);
      return fetch((CFG.endpoint || '/api/sync') + (q || ''), {
        method: method,
        headers: { 'Content-Type': 'application/json', 'x-demo-passcode': pass() },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (res) {
        clearTimeout(t);
        return res.json().catch(function () { return {}; }).then(function (data) { return { status: res.status, data: data }; });
      });
    }

    // 보낼 목록 → 서버 (부모 표 먼저, 크기를 나눠서)
    function push() {
      var keys = Object.keys(outbox);
      if (!keys.length) return Promise.resolve(true);
      var reset = !!outbox['!reset'];
      // 기기 기록(state)이 원본입니다. 지금 기록으로 행을 만들고, 기록에서 없어진 행은 보낼 목록에서 뺍니다
      var now = flatten(state);
      var items = keys.filter(function (k) { return k !== '!reset'; }).map(function (k) {
        var src = now[k] || held[k]; // 근무를 종료했으면 보관해 둔 내용으로 보냅니다
        if (!src) { delete outbox[k]; return null; }
        var row = src.row;
        return { key: k, e: { table: src.table, row: row, h: hash(JSON.stringify(row)) } };
      }).filter(Boolean)
        .sort(function (a, b) { return ORDER.indexOf(a.e.table) - ORDER.indexOf(b.e.table); });
      if (!items.length && !reset) { persist(); return Promise.resolve(true); }
      return Promise.all(items.map(function (it) {
        if (it.e.table !== 'incident_photos') return Promise.resolve(it.e.row);
        return thumb(it.e.row.data).then(function (d) { return Object.assign({}, it.e.row, { data: d }); });
      })).then(function (rowsOut) {
        var batches = [], cur = [], size = 0;
        if (reset) cur.push({ op: { t: 'reset' }, key: '!reset' });
        items.forEach(function (it, n) {
          var op = { t: 'upsert', table: it.e.table, row: rowsOut[n] };
          var len = JSON.stringify(op).length;
          if (cur.length && (size + len > 900000 || cur.length >= 300)) { batches.push(cur); cur = []; size = 0; }
          cur.push({ op: op, key: it.key, h: it.e.h }); size += len;
        });
        if (cur.length) batches.push(cur);
        // 한 묶음 보내기. 서버가 묶음을 받지 않으면(400 · 403 · 409 · 413 · 422) 반으로 나눠 다시 보내서
        // 정상 행은 들어가게 하고, 끝까지 받지 않는 행만 '서버가 받지 않음'으로 남깁니다 (기기 기록은 그대로).
        function sendBatch(b) {
          return call('POST', { ws: CFG.workspace || 'demo', ops: b.map(function (x) { return x.op; }) }).then(function (r) {
            if (r.status === 200) {
              b.forEach(function (x) {
                if (x.key === '!reset') { delete outbox['!reset']; return; }
                sent[x.key] = x.h;
                delete rejected[x.key];
                if (held[x.key] && hash(JSON.stringify(held[x.key].row)) === x.h) delete held[x.key]; // 서버가 받았으니 보관본은 지움
                if (outbox[x.key] && outbox[x.key].h === x.h) delete outbox[x.key]; // 보내는 사이 또 바뀐 행은 남김
              });
              if (r.data.rev) rev = r.data.rev - 1; // 내 저장도 다른 기기 변경처럼 한 번 다시 받아 맞춥니다
              persist();
              return true;
            }
            if (r.status === 401) { setErr('code', '서버 접근 코드가 없거나 맞지 않습니다'); return false; }
            // 서버가 기록 내용을 받지 않은 경우만 (주소 없음 404 · 서버 준비 안 됨 503 등은 다시 보냄)
            if ([400, 403, 409, 413, 422].indexOf(r.status) >= 0) {
              if (b.length > 1) {
                var mid = Math.ceil(b.length / 2);
                return sendBatch(b.slice(0, mid)).then(function (ok) { return ok ? sendBatch(b.slice(mid)) : false; });
              }
              var x = b[0], msg = r.data.error || ('서버가 기록을 받지 않았습니다 (' + r.status + ')');
              if (x.key === '!reset') delete outbox['!reset'];
              else {
                rejected[x.key] = { h: x.h, error: msg };   // 기기 기록은 그대로 둡니다. sent에는 넣지 않습니다.
                if (outbox[x.key] && outbox[x.key].h === x.h) delete outbox[x.key];
              }
              persist();
              setErr('rejected', msg);
              return true;
            }
            setErr('server', r.data.error || ('서버 오류 ' + r.status));
            return false;
          });
        }
        var chain = Promise.resolve(true);
        batches.forEach(function (b) {
          chain = chain.then(function (okSoFar) { return okSoFar ? sendBatch(b) : false; });
        });
        return chain;
      });
    }

    // 서버 → 기기 (보낼 목록이 비었을 때만 덮어씁니다)
    function pull() {
      return call('GET', null, '?ws=' + encodeURIComponent(CFG.workspace || 'demo') + '&since=' + rev).then(function (r) {
        if (r.status === 401) { setErr('code', '서버 접근 코드가 없거나 맞지 않습니다'); return; }
        if (r.status !== 200) { setErr('server', r.data.error || ('서버 오류 ' + r.status)); return; }
        st.lastOkAt = new Date().toISOString();
        if (st.code !== 'rejected' || !rejCount()) setErr('', '');
        // 앞 근무의 인계는 근무 기록과 따로 받습니다 (보낼 기록이 남아 있어도 받음)
        var gotHand = handoverTake(r.data.handover);
        // 보낼 기록이나 서버가 받지 않은 기록이 있으면 서버 기록으로 덮어쓰지 않습니다 (기기 기록이 원본)
        if (r.data.unchanged || pending() || rejCount()) { emit(gotHand ? 'data' : 'status'); return; }
        var before = JSON.stringify(omit(state, ['session']));
        var next = withIds(assemble(r.data.rows || {}, state));
        var prevState = state;
        state = next;
        if (!save(true)) { state = prevState; setErr('storage', '기기 저장 공간이 부족해 서버 기록을 받지 못했습니다'); return; }
        rev = r.data.rev;
        var rows = flatten(next);
        sent = {};
        Object.keys(rows).forEach(function (k) { sent[k] = hash(JSON.stringify(rows[k].row)); });
        persist();
        if (gotHand || JSON.stringify(omit(state, ['session'])) !== before) emit('data');
        else emit('status');
      });
    }

    // 기준 데이터: 1분에 한 번 바뀌었는지 확인합니다. 바뀌면 이 기기에 저장하고 'ref'를 알립니다(앱이 다시 열어 반영).
    var lastRefAt = 0;
    function refPull() {
      if (Date.now() - lastRefAt < 60000) return;
      if (!pass()) return;   // 접근 코드를 넣기 전에는 받지 않음 (넣은 뒤 다음 동기화에서 바로 받음)
      return fetch('/api/ref?ws=' + encodeURIComponent(CFG.workspace || 'demo') + '&h=' + encodeURIComponent(refCache ? refCache.h : ''), {
        headers: { 'x-demo-passcode': pass() }, cache: 'no-store'
      }).then(function (res) { return res.status === 200 ? res.json() : null; }).then(function (r) {
        if (!r) return;   // 실패하면 1분 기다리지 않고 다음 동기화(몇 초 뒤)에 다시 받음
        lastRefAt = Date.now();
        if (r.unchanged) return;
        if (r.empty) {   // 서버 표가 비었으면 js/data.js 값으로
          if (refCache) { refCache = null; ls(REF_KEY, null); emit('ref'); }
          return;
        }
        if (!refOk(r.data)) return;
        refCache = { h: r.h, at: new Date().toISOString(), data: r.data };
        ls(REF_KEY, JSON.stringify(refCache));
        if (Array.isArray(r.data.chatFaq)) window.DEMO.chatFaq = r.data.chatFaq;   // 도우미 자료는 다시 열기 전에도 도우미에 바로
        emit('ref');
      }).catch(function () {});
    }

    // 다음 동기화가 끝나기를 기다리는 쪽 (로그인에서 접근 코드를 새로 넣은 직후 등). after: 기다리기 시작할 때까지 시작된 동기화 수
    var started = 0, waiters = [];
    function wake(id) { waiters = waiters.filter(function (w) { if (id === null || id > w.after) { w.f(); return false; } return true; }); }
    function cycle() {
      timer = null;
      if (!enabled()) { finishReady(); wake(null); return; }
      if (st.busy) { schedule(1000); return; }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) { setErr('offline', '인터넷 연결 없음'); schedule(CFG.pollMs || 5000); finishReady(); wake(null); return; }
      st.busy = true;
      var id = ++started;
      push().then(function (ok) { return ok ? pull() : null; }).then(refPull)
        .catch(function () { setErr('server', '서버에 연결하지 못했습니다'); })
        .then(function () { st.busy = false; finishReady(); wake(id); emit('status'); schedule(CFG.pollMs || 5000); });
    }
    function schedule(ms) {
      if (!enabled()) return;
      if (timer) { if (ms >= 1000) return; clearTimeout(timer); }
      timer = setTimeout(cycle, ms);
    }
    function finishReady() { if (readyDone) { readyDone(); readyDone = null; } }

    return {
      track: track,
      afterClear: afterClear,
      hold: hold,
      start: function () {
        readyP = new Promise(function (res) { readyDone = res; });
        if (enabled()) { track(); schedule(0); } else finishReady(); // 앱을 다시 열면 못 보낸 기록을 기기 기록에서 다시 찾습니다
        if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', function () { if (!document.hidden) schedule(0); });
        if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('online', function () { schedule(0); });
      },
      api: {
        enabled: enabled,
        // 기기별 켜기/끄기 (시연 당일 비상 스위치). null이면 설정 파일 값으로
        setEnabled: function (on) { ls(SW_KEY, on === null ? null : (on ? 'on' : 'off')); if (enabled()) { track(); schedule(0); } emit('status'); },
        status: function () { return { enabled: enabled(), pending: pending(), rejected: rejCount(), lastOkAt: st.lastOkAt, code: st.code, error: st.error, hasPass: !!pass() }; },
        // 처음 받아 오기를 기다립니다 (로그인 전에 다른 기기의 근무를 먼저 받기). 최대 ms
        ready: function (ms) { return Promise.race([readyP || Promise.resolve(), new Promise(function (r) { setTimeout(r, ms || 3000); })]); },
        now: function () { schedule(0); },
        // 정시보고 n회차가 서버에 저장됐는지 (화면 문구용)
        reportState: function (n) { var sh = state.shift; return sh && sh.id ? rowState('hq_reports|' + sh.id + ':' + n) : 'none'; },
        // 지금 바로 한 번 새로 동기화하고, 그 결과가 나올 때까지(최대 ms) 기다립니다. 이미 돌던 동기화 결과로 끝내지 않습니다.
        fresh: function (ms) {
          var after = started;
          var p = new Promise(function (f) { waiters.push({ after: after, f: f }); });
          schedule(0);
          return Promise.race([p, new Promise(function (r) { setTimeout(r, ms || 4000); })]);
        },
        onChange: function (f) { listeners.push(f); },
        // 본부 화면: 정시보고 시각 정하기. 이 기기에 먼저 반영하고, 서버 저장이 켜져 있으면 서버(기준 데이터)에도 보냄
        //   결과 { server: true } 또는 { server: false, reason }. 서버가 받으면 이 기기 임시 값은 지움
        setReportTimes: function (times) {
          var ok = /^([01]\d|2[0-3]):[0-5]\d$/;
          times = (times || []).filter(function (t, i, a) { return ok.test(t) && a.indexOf(t) === i; });
          if (!times.length || times.length > 12) return Promise.reject(new Error('정시보고 시각은 1~12개입니다'));
          window.DEMO.hqReportTimes = times.slice();   // 횟수는 당직마다 근무 시간 안의 시각 수(RepPlan)
          ls('dangjikon:hqTimes', JSON.stringify(times));
          if (refCache) { refCache.data.hqReportTimes = times.slice(); ls(REF_KEY, JSON.stringify(refCache)); }
          if (!enabled() || !pass()) return Promise.resolve({ server: false, reason: '서버 저장이 꺼져 있거나 접근 코드가 없어 이 기기에만 적용했습니다' });
          return fetch('/api/ref', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-demo-passcode': pass() }, body: JSON.stringify({ ws: CFG.workspace || 'demo', key: 'hqReportTimes', value: times }) })
            .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || ('서버 오류 ' + r.status)); return d; }); })
            .then(function () { ls('dangjikon:hqTimes', null); lastRefAt = 0; return { server: true }; },
              function (e) { return { server: false, reason: '서버에 저장하지 못해 이 기기에만 적용했습니다(' + e.message + ')' }; });
        }
      }
    };
  })();

  window.Store = {
    get: function () { return state; },
    sync: Sync.api,
    curRound: curRound,
    liveVisits: live,
    lastVisits: lastVisits,
    canComplete: canComplete,
    incident: incident,

    login: function (staff, plannedStaffId, kind) {
      return tx(function () {
        state.session = { staffId: staff.id, role: staff.role, startedAt: now() };
        if (staff.role === 'duty' && !state.shift) {
          state.shift = { id: uid('s'), plannedStaffId: plannedStaffId, actualStaffId: staff.id, kind: kind, startedAt: now() };
        }
      }, true); // 로그인·화면 전환은 기록 변경이 아닙니다
    },
    // 저장에 실패하면 로그인 상태를 되돌립니다 (tx가 이전 상태 복원)
    logout: function () { return tx(function () { state.session = null; }, true); },
    // 근무 종료: 서버에는 종료 시각을 남겨 기록을 보관하고, 이 기기의 기록은 비웁니다.
    // 서버로 아직 안 간 기록은 보관해 두었다가 연결되면 보냅니다. 보관하거나 지우지 못하면 false (근무를 종료하지 않음).
    endShift: function () {
      var prevEnd = state.shift ? state.shift.endedAt : null;
      if (state.shift) state.shift.endedAt = now();
      var snap = state.shift ? handoverSnap(state) : null;
      var hd = Sync.hold();
      if (!hd.ok) { if (state.shift) state.shift.endedAt = prevEnd; return false; }
      if (!clearLocal()) { hd.undo(); if (state.shift) state.shift.endedAt = prevEnd; return false; }
      // 기록을 비운 뒤(공간 확보) 인계를 남깁니다. 남기지 못해도 근무 기록은 서버에 보관되므로 종료는 그대로 진행합니다.
      if (snap) handoverSet(snap);
      state = empty();
      Sync.afterClear(false);
      return true;
    },
    // 시연 데이터 초기화: 데모 코드로 들어왔으면 서버(이 근무 공간)의 기록도 지웁니다 (출입증이면 이 기기만).
    // 기기 기록을 지우지 못하면 false (화면 상태도, 서버 초기화도 바꾸지 않음)
    // 초기화하면 시연용 '앞 근무자 인계'(data.js demoHandover)를 넣어 둡니다. 없으면 인계를 비웁니다.
    reset: function () { if (!clearLocal()) return false; handoverSet(demoHandover()); state = empty(); Sync.afterClear(true); return true; },
    // 앞 근무에서 넘어온 인계 (없으면 null). ack: 다음 근무자가 [확인함]을 누름
    handover: {
      get: function () { var h = handoverGet(); return handoverAged(h) ? null : h; },   // 이틀 지난 인계는 보이지 않음
      ack: function (staffId) { var h = handoverGet(); if (!h) return true; h.ackAt = now(); h.ackBy = staffId || null; return handoverSet(h); }
    },

    // ---------- 순찰 ----------
    startRound: function () {
      return tx(function () {
        if (curRound()) return false;
        state.rounds.push({ n: state.rounds.length + 1, startedAt: now(), endedAt: null, visits: [] });
      });
    },
    // QR 스캔 / 직접 선택: 직전 장소에 이상 등록이 없으면 '이상 없음'으로 확정합니다.
    visit: function (locId, via, checklist) {
      return tx(function () {
        var v = addVisit(locId, via, checklist);
        return v ? v.id : false;   // 저장한 방문 id (실별 점검의 이상 실을 특이사항에 연결할 때 씀)
      });
    },
    // QR 찍은 위치(GPS: 위도·경도·오차, 또는 못 받은 이유)를 방문 기록에 붙입니다.
    setVisitGps: function (roundN, visitId, gps) {
      return tx(function () {
        var r = state.rounds.find(function (x) { return x.n === roundN; });
        var v = r && r.visits.find(function (x) { return x.id === visitId; });
        if (!v) return false;
        v.gps = gps;
      });
    },
    // 이번 순찰 마치기: 마지막 장소 결과를 확정합니다.
    endRound: function (via) {
      return tx(function () {
        var r = curRound();
        if (!r) return false;
        live(r).forEach(function (v) { if (v.result === null) v.result = 'ok'; });
        r.endedAt = now();
        if (via) r.endVia = via;
      });
    },

    // ---------- 사건 ----------
    // check { locId, via, checklist }: 1회차 실 '이상' — 그 실 점검 기록과 특이사항을 한 tx로 저장(하나라도 안 되면 둘 다 되돌림)
    createIncident: function (data, check) {
      var created = null;
      var ok = tx(function () {
        if (check) {
          var cv = addVisit(check.locId, check.via, check.checklist);
          if (!cv) return false;
          data = Object.assign({}, data, { visitId: cv.id });
        }
        state.seq += 1;
        var inc = Object.assign({
          id: uid('i'), no: state.seq, createdAt: now(), staffId: state.session.staffId,
          status: '접수', statusConfirmedAt: null, events: []
        }, data);
        state.incidents.push(inc);
        // 현장 발견이면 해당 회차의 해당 장소 방문에 사건을 연결합니다.
        var r = state.rounds.find(function (x) { return x.n === inc.round; }) || curRound();
        if (inc.source === 'patrol' && r) {
          // 1회차 실별 점검: 이상으로 적은 그 실의 방문(visitId)에 연결. 없으면 그 장소의 마지막 방문
          var v = (inc.visitId && r.visits.find(function (x) { return x.id === inc.visitId && x.locId === inc.locId; })) ||
            live(r).reverse().find(function (x) { return x.locId === inc.locId; });
          if (v) {
            v.result = 'issue'; v.incidentId = inc.id;
            if (!inc.roomId && v.roomId) inc.roomId = v.roomId;   // 이상 실의 실 id를 사건에도 (서버 incidents.room_id)
          }
        }
        created = inc;
      });
      return ok ? created : null;
    },
    addEvent: function (incId, ev) {
      return tx(function () {
        var inc = incident(incId);
        if (!inc) return false;
        inc.events.push(Object.assign({ id: uid('e'), at: now(), staffId: state.session.staffId }, ev));
        if (inc.status === '접수') inc.status = '조치 중';
      });
    },
    // 통화 기록 보완: [전화]로 자동으로 남긴 발신 기록에 나중에 올린 그 통화의 요약 · 길이 · 부재중만 채웁니다
    fillCall: function (incId, evId, patch) {
      return tx(function () {
        var inc = incident(incId); if (!inc) return false;
        var e = inc.events.find(function (x) { return x.id === evId && x.kind === 'call'; }); if (!e) return false;
        if ('summary' in patch) e.summary = String(patch.summary || '').slice(0, 300);
        if ('durationSec' in patch) e.durationSec = Number(patch.durationSec) || 0;
        if ('missed' in patch) e.missed = !!patch.missed;
      });
    },
    // 사진 더하기 (보고서 항목 수정 화면에서). 원래 기록에 사진만 덧붙이고 다른 칸은 바꾸지 않습니다. 최대 max장
    addIncidentPhoto: function (incId, data, max) {
      return tx(function () {
        var inc = incident(incId);
        if (!inc || !data) return false;
        inc.photos = inc.photos || [];
        if (inc.photos.length >= (max || 3)) return false;
        inc.photos.push(data);
      }, true); // 사진은 보고서 글에 들어가지 않으므로 '기록이 바뀜' 안내는 띄우지 않습니다
    },
    // 장소 보완(장소 id · 장소 상태)과 사건 상세 '한 일' 진행 메모(progressNote, 보고서 인계에 씀)만 바꿀 수 있습니다
    updateIncident: function (incId, patch) {
      return tx(function () {
        var inc = incident(incId); if (!inc) return false;
        ['locId', 'placeStatus'].forEach(function (k) { if (k in patch) inc[k] = patch[k]; });
        if ('progressNote' in patch) inc.progressNote = String(patch.progressNote || '').slice(0, 1000);
      });
    },
    confirmStatus: function (incId, status, note) {
      return tx(function () {
        var inc = incident(incId);
        if (!inc) return false;
        if (status === '완료' && !canComplete(inc)) return false;
        inc.status = status;
        inc.statusConfirmedAt = now();
        inc.statusNote = note || '';
        inc.events.push({ id: uid('e'), at: now(), kind: 'status', text: '상태 확정: ' + status + (note ? ' · ' + note : ''), staffId: state.session.staffId });
      });
    },

    // ---------- 본부 정시보고 ----------
    sendReport: function (text) {
      return tx(function () {
        var n = state.reports.length + 1;
        var staff = DEMO.staff.find(function (s) { return s.id === state.session.staffId; });
        state.reports.push({ n: n, sentAt: now(), staffId: staff.id, org: staff.org, text: text, reply: null, ackAt: null });
      });
    },
    ackReport: function (n) {
      return tx(function () { var r = state.reports.find(function (x) { return x.n === n; }); if (!r) return false; r.ackAt = now(); });
    },

    // ---------- 본부 하달 지시 ----------
    sendOrder: function (text) {
      return tx(function () {
        state.orders = state.orders || [];
        state.orders.push({ id: uid('o'), at: now(), by: state.session.staffId, text: text, ackAt: null });
      });
    },
    ackOrder: function (id) {
      return tx(function () { var o = (state.orders || []).find(function (x) { return x.id === id; }); if (!o) return false; o.ackAt = now(); });
    },

    // ---------- 부고 (등록 · 본부 승인/반려 기록. 문자 발송은 하지 않음) ----------
    addObit: function (d) {
      var made = null;
      var ok = tx(function () {
        state.obits = state.obits || [];
        made = Object.assign({ id: uid('b'), at: now(), by: state.session.staffId, status: '승인 대기', reviewedAt: null, reviewedBy: null }, d);
        state.obits.push(made);
      }, true);
      return ok ? made : null;
    },
    reviewObit: function (id, status) {
      return tx(function () {
        var o = (state.obits || []).find(function (x) { return x.id === id; });
        if (!o || o.status !== '승인 대기') return false;
        o.status = status; o.reviewedAt = now(); o.reviewedBy = state.session.staffId;
      }, true);
    },

    // ---------- 사망자 보고 문자 (보낸 시각·받은 사람 수를 보고사항에 남김. 시연에서는 실제 문자를 보내지 않음) ----------
    addDeath: function (d) {
      var made = null;
      var ok = tx(function () {
        state.deaths = state.deaths || [];
        made = Object.assign({ id: uid('d'), at: now(), by: state.session.staffId }, d);
        state.deaths.push(made);
      });
      return ok ? made : null;
    },

    // ---------- 당직 교체 (상대 동의 → 근무표 바로 반영, 결재 없음) ----------
    addSwap: function (d) {
      var made = null;
      var ok = tx(function () {
        state.swapReqs = state.swapReqs || [];
        made = Object.assign({ id: uid('w'), at: now(), status: '동의 대기', answeredAt: null }, d);
        state.swapReqs.push(made);
      }, true);
      return ok ? made : null;
    },
    answerSwap: function (id, status) {
      return tx(function () {
        var s = (state.swapReqs || []).find(function (x) { return x.id === id; });
        if (!s || s.status !== '동의 대기') return false;
        s.status = status; s.answeredAt = now();
      }, true);
    },

    // ---------- 제출 문서의 확인 필요 칸 (서명 · 특근 시간 · 인계 물품) ----------
    setDocExtra: function (patch) {
      return tx(function () { state.docExtra = Object.assign({}, state.docExtra || {}, patch); }, true);
    },

    // ---------- 보고서 ----------
    // 초안 저장·확정. 새 초안(aiDraft 전달)이나 확정 시점에 '이후 기록 변경' 표시를 지웁니다.
    saveJournal: function (text, confirmed, aiDraft) {
      var backup = state.journal;
      var prev = state.journal || {};
      state.journal = {
        text: text,
        aiDraft: aiDraft != null ? aiDraft : prev.aiDraft || null,
        savedAt: now(),
        confirmedAt: confirmed ? now() : (prev.confirmedAt && text === prev.text ? prev.confirmedAt : null),
        recordsChangedAt: (confirmed || aiDraft != null) ? null : prev.recordsChangedAt || null,
        confirmedVersions: prev.confirmedVersions || []
      };
      if (!save()) { state.journal = backup; return false; } // 저장 실패 시 이전 상태로 되돌림
      return true;
    },
    // 확정 후 기록이 바뀌었을 때: 기존 확정본은 보존하고 최신 기록으로 새 초안을 만듭니다.
    redraftAfterConfirm: function (text, aiDraft) {
      var prev = state.journal;
      if (!prev || !prev.confirmedAt) return false;
      var versions = (prev.confirmedVersions || []).concat([{ text: prev.text, confirmedAt: prev.confirmedAt }]);
      state.journal = { text: text, aiDraft: aiDraft, savedAt: now(), confirmedAt: null, recordsChangedAt: null, confirmedVersions: versions };
      if (!save()) { state.journal = prev; return false; } // 저장 실패 시 확정본 상태로 되돌림
      return true;
    }
  };
  Sync.start();
})();
