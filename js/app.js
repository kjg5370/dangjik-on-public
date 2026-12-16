// 당직ON 화면 로직 (해시 주소 기반 단일 페이지 웹앱)
(function () {
  var D = window.DEMO;
  var app = document.getElementById('app');
  var titleEl = document.getElementById('pageTitle');
  var backBtn = document.getElementById('backBtn');
  var toastEl = document.getElementById('toast');
  var tabbar = document.getElementById('tabbar');
  var metaEl = document.getElementById('appbarMeta');
  var fabEl = document.getElementById('fab');
  var menuFab = document.getElementById('menuFab');  // '전체 메뉴' (왼쪽 아래)
  var drawerEl = document.getElementById('drawer');
  var appbarEl = document.querySelector('.appbar');
  var MAX_PHOTOS = 3;
  var camera = { stream: null, raf: 0 };

  // ---------- 공통 도구 ----------
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function $(sel, root) { return (root || app).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || app).querySelectorAll(sel)); }
  function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }
  function S() { return Store.get(); }
  function staff(id) { return D.staff.find(function (s) { return s.id === id; }); }
  // 근무표 칸의 이름 (설 수 있는 사람이 없어 비어 있으면 '미배정')
  function dutyName(id) { var s = id && staff(id); return s ? s.name : '미배정'; }
  function me() { return staff(S().session.staffId); }
  function loc(id) { return D.locations.find(function (l) { return l.id === id; }); }
  // 구역 이름 (관리자가 구역을 지워도 지난 기록을 열 수 있게 '삭제된 구역'으로 표시)
  function locName(id) { var l = loc(id); return l ? l.name : '삭제된 구역'; }
  // 층(묶음)의 실 목록 ({ id, name, restricted, locId }). 순찰 · 점검 단위는 실 — 실 id는 실 QR에 들어감
  //   id가 없는 예전 기준 데이터는 규칙으로 만듦: 'r' + 층 번호 + 두 자리 순서 (migrations/0007 · functions/api/ref.js와 같음)
  function roomIdOf(locId, k) { return 'r' + String(locId).replace(/^loc/, '') + String(k + 1).padStart(2, '0'); }
  // 관리자가 '사용 안 함'으로 둔 실(off)은 순찰 · 보안점검표 · 지도에서 뺍니다 (roomsAll은 지난 기록 · QR 안내용으로 포함)
  function roomsAll(l) {
    return (l.rooms || []).map(function (x, k) {
      var o = typeof x === 'string' ? { name: x } : x;
      return { id: o.id || roomIdOf(l.id, k), name: o.name, restricted: !!o.restricted, off: !!o.off, locId: l.id };
    });
  }
  function roomsOf(l) { return roomsAll(l).filter(function (x) { return !x.off; }); }
  // 실 id → { l: 층, rm: 실 } (없으면 null). 사용 안 함 실도 찾음(rm.off)
  function roomById(rid) {
    for (var i = 0; i < D.locations.length; i++) {
      var rm = roomsAll(D.locations[i]).filter(function (x) { return x.id === rid; })[0];
      if (rm) return { l: D.locations[i], rm: rm };
    }
    return null;
  }

  // checklist = { rooms: [{ room, result: 'ok'|'bad', bad: [항목], overtime: 명 }], badItems: ['실 · 항목'] } (실 카드 · 이상 등록 화면에서 실마다 저장)
  var T = Journal.time;
  function dur(sec) { return Math.floor(sec / 60) + '분 ' + (sec % 60) + '초'; }

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(function () { toastEl.classList.remove('show'); }, 3000);
  }

  function chip(kind, text) {
    var icon = { ok: '✓', bad: '!', todo: '○', info: '•', warn: '!', ai: '✦' }[kind] || '';
    return '<span class="chip chip-' + kind + '"><span aria-hidden="true">' + icon + '</span> ' + esc(text) + '</span>';
  }
  // 화면 표시 이름. 저장 값은 그대로('조치 중' · '미결' · '접수' · '완료') 두고 '조치 중'만 '조치중'으로 보여 줍니다.
  // ('미결'은 일지·인계에서 쓰는 이름이라 예전에 저장된 값이면 그대로 보여 줍니다)
  function stLabel(st) { return st === '조치 중' ? '조치중' : st; }
  // 보고서 빈 서식: AI 초안을 만들지 못했을 때 칸 제목만 (인쇄 서식이 같은 제목으로 칸을 채움)
  function blankJournal() {
    var L = [];
    for (var n = 1; n <= D.patrolRounds; n++) L.push('■ 순찰 ' + n + '회차', '');
    L.push('■ 지시받은사항', '', '■ 조치사항', '', '■ 보고사항', '', '■ 인계사항', '1. 물품: (당직자 기재)', '2. 문서:', '3. 기타:', '', '■ 특이사항', '');
    return L.join('\n');
  }
  // AI를 부르지 못했을 때 안내 (모의 결과는 만들지 않음. 원기록은 그대로, 당직자가 직접 입력)
  function aiFailText(r) {
    if (!r || !r.failed) return '';
    if (r.error === 'passcode') return 'AI 접근 코드가 없거나 맞지 않아 AI를 부르지 못했습니다. 내 정보에서 접근 코드를 넣어 주세요. 직접 입력할 수 있습니다.';
    if (r.error === 'off') return 'AI가 연결되어 있지 않습니다. 직접 입력해 주세요.';
    return 'AI 연결에 실패했습니다. 잠시 뒤 다시 시도하거나 직접 입력해 주세요.';
  }
  function aiSource(r) {
    if (!r) return '';
    if (r.failed) return '<p class="ai-note">' + esc(aiFailText(r)) + '</p>';
    return omittedNote(r.omitted);
  }
  // 실제 AI에 보낼 때 서버 한도 때문에 줄이거나 뺀 기록이 있으면 알립니다 (원기록은 그대로 보존)
  function omittedNote(o) {
    if (!o) return '';
    var parts = [];
    if (o.incidents) parts.push('오래된 특이사항 ' + o.incidents + '건');
    if (o.events) parts.push('오래된 경과 ' + o.events + '건');
    if (o.orders) parts.push('본부 지시 ' + o.orders + '건');
    if (o.deaths) parts.push('사망자 보고 ' + o.deaths + '건');
    if (o.checks) parts.push('보안점검 불량 항목 ' + o.checks + '개');
    if (o.texts) parts.push('긴 글 ' + o.texts + '곳의 뒷부분');
    return parts.length ? '<p class="notice warn small">AI에는 기록 일부만 보냈습니다: ' + esc(parts.join(' · ')) + ' 제외. 빠진 내용은 원기록에서 확인해 반영하세요.</p>' : '';
  }
  function sourceOf(i, long) {
    if (i.source === 'call') return long ? '문의 전화' : '전화 접수';
    if (i.source === 'field') return '현장 사진 접수';
    return i.round + (long ? '회차 순찰 중 발견' : '회차 순찰');
  }

  // 시연용: 긴급 신고 버튼은 실제로 전화를 걸지 않습니다.
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('.emergency-call');
    if (b) toast('시연 모드: ' + b.dataset.label + ' 전화를 걸지 않았습니다. 운영 시 바로 연결됩니다.');
  });


  function stopCamera() {
    cancelAnimationFrame(camera.raf);
    if (camera.stream) {
      camera.stream.getTracks().forEach(function (t) { t.stop(); });
      camera.stream = null;
    }
  }

  // 사진을 최대 800px JPEG로 줄여 저장 공간을 아낍니다.
  function compressImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, 800 / Math.max(img.width, img.height));
        var c = document.createElement('canvas');
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.6));
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('이미지를 읽을 수 없습니다')); };
      img.src = url;
    });
  }

  // QR 내용에서 실 · 층을 찾습니다. 실 QR: 주소형 .../#/room/r101 또는 DANGJIKON:r101
  //   예전 층 QR(.../#/check/loc1 · DANGJIKON:loc1)은 1회차면 그 층 순찰 지도로 엽니다(실 목록 화면은 뺌). 결과 { roomId } 또는 { locId }
  function isOfficeQr(text) { return /#\/office\b/.test(text) || text === 'DANGJIKON:office'; }
  function parseQr(text) {
    var m = /#\/room\/([A-Za-z0-9_-]+)/.exec(text) || /#\/check\/([A-Za-z0-9_-]+)/.exec(text) || /^DANGJIKON:([A-Za-z0-9_-]+)$/.exec(text);
    if (!m) return null;
    if (roomById(m[1])) return { roomId: m[1] };
    return loc(m[1]) ? { locId: m[1] } : null;
  }

  // 두 번 눌러야 실행되는 버튼 (되돌리기 어려운 동작)
  function armed(btn, warnText, fn) {
    var orig = btn.textContent;
    btn.addEventListener('click', function () {
      if (!btn.dataset.armed) {
        btn.dataset.armed = '1';
        btn.textContent = warnText;
        setTimeout(function () { delete btn.dataset.armed; btn.textContent = orig; }, 4000);
        return;
      }
      fn();
    });
  }

  function busy(btn, on, text) {
    if (on) { btn.dataset.label = btn.textContent; btn.textContent = text || 'AI 분석 중…'; btn.disabled = true; btn.classList.add('loading'); }
    else { btn.textContent = btn.dataset.label || btn.textContent; btn.disabled = false; btn.classList.remove('loading'); }
  }

  // ---------- 순찰 공통 ----------
  // 장소 방문 처리: 1회차는 보안점검표, 2회차 이후는 스캔만으로 기록
  // ---------- QR 찍은 위치 (GPS) ----------
  // QR을 찍을 때 휴대폰 GPS 위치(위도·경도·오차)를 방문 기록에 남깁니다. 위치로 판정하거나 기록을 막지는 않습니다.
  // 건물 안 GPS는 오차가 클 수 있어 오차(m)를 함께 남깁니다. 구역 단위 확인(비콘·NFC)은 운영 전환 과제.
  var gpsWait = null;        // { locId, at, p } QR을 찍은 순간 시작한 위치 받기
  var gpsDeniedTold = false;
  function isQrVia(via) { return /^qr$/i.test(via || ''); }
  function gpsStart(locId) {
    if (!navigator.geolocation) { gpsWait = null; return; }
    if (gpsWait && gpsWait.locId === locId && Date.now() - gpsWait.at < 120000) return;
    var p = new Promise(function (res) {
      navigator.geolocation.getCurrentPosition(function (pos) {
        var c = pos.coords;
        res({ lat: Math.round(c.latitude * 1e6) / 1e6, lng: Math.round(c.longitude * 1e6) / 1e6, acc: Math.round(c.accuracy || 0), at: new Date(pos.timestamp || Date.now()).toISOString() });
      }, function (e) { res({ s: e && e.code === 1 ? 'denied' : 'none' }); }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
    });
    gpsWait = { locId: locId, at: Date.now(), p: p };
  }
  // 방금 저장한 방문 기록에 QR 찍은 위치를 붙입니다 (QR로 찍은 경우만).
  function gpsAttach(locId) {
    var w = gpsWait;
    if (!w || w.locId !== locId) return;
    gpsWait = null;
    var r = Store.curRound(); if (!r) return;
    var vs = Store.liveVisits(r).filter(function (v) { return v.locId === locId; }), v = vs[vs.length - 1];
    if (!v || !isQrVia(v.via)) return;
    var rn = r.n, vid = v.id;
    w.p.then(function (gps) {
      if (!Store.setVisitGps(rn, vid, gps)) return;
      if (gps.s === 'denied' && !gpsDeniedTold) { gpsDeniedTold = true; toast('위치 권한이 없어 QR 찍은 위치(GPS)를 기록하지 않습니다.'); }
    });
  }
  function gpsText(g) {
    if (!g) return '';
    if (g.lat !== undefined) return 'QR 찍은 위치 ' + g.lat.toFixed(6) + ', ' + g.lng.toFixed(6) + ' (오차 약 ' + g.acc + 'm)';
    return g.s === 'denied' ? 'QR 찍은 위치: 위치 권한 없음' : 'QR 찍은 위치: GPS를 받지 못함';
  }

  // 실 QR(또는 지도에서 고른 실): 1회차는 그 실 하나의 보안점검 화면으로. 2회차부터는 실 QR을 찍지 않음(안내만)
  function handleRoomVisit(rid, via) {
    var f = roomById(rid);
    if (!f) { toast('등록되지 않은 실입니다.'); go('#/patrol'); return; }
    if (f.rm.off) { toast(f.rm.name + '은(는) 지금 순찰하지 않는 실입니다(관리자가 사용 안 함으로 둠).'); go('#/patrol'); return; }
    var st = S();
    if (isQrVia(via)) { via = 'QR'; gpsStart(f.l.id); }
    if (!Store.curRound()) {
      if (st.rounds.length >= D.patrolRounds) { toast('오늘 ' + D.patrolRounds + '회 순찰을 모두 마쳤습니다.'); go('#/patrol'); return; }
      Store.startRound();
      toast(Store.curRound().n + '회차 순찰을 시작했습니다.');
    }
    var r = Store.curRound();
    if (r.n !== 1) { toast(r.n + '회차는 실 QR을 찍지 않습니다. 이상이 있을 때만 특이사항을 찍고, 당직실 QR로 마칩니다.'); go('#/patrol'); return; }
    if (f.rm.restricted) { toast(f.rm.name + '은(는) 보호(통제)구역이라 점검하지 않습니다.'); go('#/patrol'); return; }
    // QR로 찍었으면 찍은 시각(qa)을 넘겨 그 실 기록에 남김 → 보안점검표 '점검시간'
    go('#/check/' + f.l.id + '?via=' + encodeURIComponent(via) + '&room=' + encodeURIComponent(f.rm.name) + '&one=1' + (via === 'QR' ? '&qa=' + Date.now() : ''));
  }
  // 실 하나 점검의 초과근무자 이름. [이상] → 사진 화면으로 넘길 때 주소에 이름을 넣지 않고 여기 잠시 둠 { locId, room, names }
  var otPending = null;
  // QR 하나 처리: 실 QR → 그 실, 예전 층 QR → 그 층
  function handleQr(p, via) { if (p.roomId) handleRoomVisit(p.roomId, via); else handleVisit(p.locId, via); }

  // 한 층의 실을 한꺼번에 보는 화면은 없앰: 그 층 순찰 지도로 가서 실을 하나씩 고르거나 실 QR을 찍음
  function toFloorMap(locId) {
    var l = loc(locId);
    if (l) mapFloor = floorOf(l);
    toast((l ? l.name + ' · ' : '') + '실 QR을 찍거나 지도에서 실을 하나씩 골라 점검해 주세요.');
    go('#/map');
  }
  function handleVisit(locId, via) {
    var st = S();
    if (isQrVia(via)) { via = 'QR'; gpsStart(locId); }   // 카메라 앱으로 연 QR 주소(?via=qr)도 QR로 기록
    if (!Store.curRound()) {
      if (st.rounds.length >= D.patrolRounds) { toast('오늘 ' + D.patrolRounds + '회 순찰을 모두 마쳤습니다.'); go('#/patrol'); return; }
      Store.startRound();
      toast(Store.curRound().n + '회차 순찰을 시작했습니다.');
    }
    var r = Store.curRound();
    if (r.n === 1) { toFloorMap(locId); return; }   // 1회차는 실마다: 층을 고르면 그 층 지도에서 실을 고름(실 목록 화면 없음)
    var prev = Store.liveVisits(r).filter(function (v) { return v.result === null; })[0];
    if (!Store.visit(locId, via)) { toast('저장하지 못했습니다. 다시 시도해 주세요.'); return; }
    gpsAttach(locId);
    toast(locName(locId) + ' 스캔' + (prev ? ' · 직전 ' + locName(prev.locId) + ' 이상 없음 기록' : ''));
    go('#/patrol');
  }

  // 장소의 마지막 방문 (1회차 실별 점검은 실마다 마지막 결과로 합친 사본 · js/forms.js RoomCheck)
  function mergedVisit(r, locId) {
    var vs = r ? Store.liveVisits(r).filter(function (v) { return v.locId === locId; }) : [];
    return vs.length ? (window.RoomCheck ? RoomCheck.merge(vs) : vs[vs.length - 1]) : null;
  }
  // 1회차 실별 점검 결과: { 실 이름: { result, bad, overtime, at, vid, incidentId } }
  function roomChecks(r, locId) {
    var v = mergedVisit(r, locId), o = {};
    // 실 id가 있는 기록은 지금 실 이름으로 (관리자가 실 이름을 바꿔도 같은 실), 예전 기록은 적힌 이름 그대로
    (v && v.checklist && v.checklist.rooms || []).forEach(function (x) { var f = x.roomId ? roomById(x.roomId) : null; o[f && f.l.id === locId ? f.rm.name : x.room] = x; });
    return o;
  }
  function incById(id) { return id ? S().incidents.find(function (i) { return i.id === id; }) || null : null; }
  // 한 실에 이상이 여러 건일 수 있음: 그 실의 특이사항들 · 아직 안 끝난 첫 건(없으면 마지막 건)
  function roomIncs(x) { return (x && (x.incidentIds && x.incidentIds.length ? x.incidentIds : [x.incidentId]) || []).map(incById).filter(Boolean); }
  function roomOpenInc(x) { var a = roomIncs(x); return a.filter(function (i) { return i.status !== '완료'; })[0] || a[a.length - 1] || null; }
  function roomFixed(x) { var a = roomIncs(x); return a.length > 0 && a.every(function (i) { return i.status === '완료'; }); }
  // 실 하나의 상태 (실별 점검): off(보호구역) · todo · now · ok · act(이상 · 조치중) · fix(이상 · 해결)
  //   1회차는 그 실을 적은 마지막 결과, 2~4회차(실별 기록 없음)와 예전 구역 단위 기록은 구역 상태를 씁니다.
  function roomStateR(r, l, rm) {
    if (rm.restricted) return 'off';
    if (r && r.n === 1) {
      var x = roomChecks(r, l.id)[rm.name];
      if (x) { if (x.result !== 'bad') return 'ok'; return roomFixed(x) ? 'fix' : 'act'; }
      var v = mergedVisit(r, l.id);
      if (!(v && v.checklist && !(v.checklist.rooms || []).length && (v.checklist.badItems || []).length)) return 'todo';   // 예전 '이상 있음'(구역 전체) 기록만 구역 상태로
    }
    return zoneState(r, l.id);
  }
  function roundLocState(r, locId) {
    var v = mergedVisit(r, locId);
    if (!v) return 'todo';
    if (v.result === 'issue') return 'bad';
    if (v.result === null) return 'now';
    return 'ok';
  }
  var LOC_STATE = { ok: '이상 없음', bad: '이상', now: '현재 장소', todo: '' };

  // ---------- 실 단위 순찰 숫자 ----------
  // 점검 대상 실 수: 구역의 실 중 보호(통제)구역을 뺀 수 (보안점검표 화면의 '실 N곳'과 같음)
  function roomN(l) { return roomsOf(l).filter(function (x) { return !x.restricted; }).length; }
  // 이번 회차 '이상' 방문에 연결된 특이사항 (연결 전이면 null)
  function issueInc(r, locId) {
    var v = mergedVisit(r, locId);
    return v ? incById(v.incidentId) : null;
  }
  // 구역 상태: todo(점검 전) · now(지금 점검) · ok(정상) · act(이상 · 조치중) · fix(이상 · 해결)
  // 조치중 = 이상인데 연결된 특이사항이 아직 없거나 '완료'가 아님, 해결 = 연결된 특이사항이 '완료'
  function zoneState(r, locId) {
    var s = r ? roundLocState(r, locId) : 'todo';
    if (s !== 'bad') return s;
    // 실별 점검: 이상 실이 여럿이면 하나라도 조치중이면 조치중, 모두 완료면 해결
    var rc = r && r.n === 1 ? roomChecks(r, locId) : {}, bads = Object.keys(rc).filter(function (k) { return rc[k].result === 'bad'; });
    if (bads.length) return bads.every(function (k) { return roomFixed(rc[k]); }) ? 'fix' : 'act';
    var inc = issueInc(r, locId);
    return inc && inc.status === '완료' ? 'fix' : 'act';
  }
  // 회차의 실 단위 합계: { total, done, left, act, fix, leftZones }
  //   1회차(실별 점검): 실마다 셉니다. 점검 안 한 실이 하나라도 있는 구역이 leftZones, 조치중 · 해결도 실 수
  function roomStats(r) {
    var o = { total: 0, done: 0, left: 0, act: 0, fix: 0, leftZones: [] };
    D.locations.forEach(function (l) {
      if (r && r.n === 1) {
        var left = 0;
        roomsOf(l).forEach(function (rm) {
          var s1 = roomStateR(r, l, rm);
          if (s1 === 'off') return;
          o.total++;
          if (s1 === 'todo' || s1 === 'now') { left++; o.left++; } else o.done++;
          if (s1 === 'act') o.act++;
          if (s1 === 'fix') o.fix++;
        });
        if (left) o.leftZones.push(l);
        return;
      }
      var n = roomN(l), s = zoneState(r, l.id);
      o.total += n;
      if (s === 'todo') { o.left += n; o.leftZones.push(l); } else o.done += n;
      if (s === 'act') o.act++;
      if (s === 'fix') o.fix++;
    });
    return o;
  }
  // 받침에 따라 '을'/'를'
  function josaEul(word) {
    var c = String(word || '').charCodeAt(String(word || '').length - 1);
    if (!(c >= 0xac00 && c <= 0xd7a3)) return '을(를)';
    return (c - 0xac00) % 28 === 0 ? '를' : '을';
  }
  // 1회차 마치기 (모든 구역 점검 뒤 '1회차 마침 확인' 화면의 버튼): 종료 기록 방식은 그대로(경로 표시 없이 endRound)
  // 마치면 2회차 시작 화면(순찰)으로 갑니다. 1회차는 당직실 QR 없이 마칩니다.
  function endRound1() {
    var cur = Store.curRound();
    if (!cur) { go('#/patrol'); return; }
    if (!Store.endRound()) { toast('저장하지 못했습니다. 다시 시도해 주세요.'); return; }
    toast(cur.n + '회차 순찰을 마쳤습니다. 모든 장소를 점검했습니다.');
    go('#/patrol');
  }
  // 예/아니오 확인 창 (순찰 지도). o = { where, name, q, yes }
  function askBox(o) {
    var box = document.createElement('div');
    box.className = 'ask-modal';
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'askBoxQ');
    box.innerHTML = '<div class="ask-panel">' + (o.where ? '<span class="ask-where">' + esc(o.where) + '</span>' : '') +
      '<strong class="ask-name">' + esc(o.name) + '</strong><span class="ask-q" id="askBoxQ">' + esc(o.q) + '</span>' +
      '<div class="ask-btns"><button type="button" class="ask-no">' + esc(o.noLabel || '아니오') + '</button><button type="button" class="ask-yes">' + esc(o.yesLabel || '예') + '</button></div>' +
      (o.alt ? '<button type="button" class="link-btn ask-alt">' + esc(o.alt.label) + '</button>' : '') + '</div>';
    function close() { box.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    box.addEventListener('click', function (e) { if (e.target === box) close(); });
    box.querySelector('.ask-no').addEventListener('click', close);
    if (o.alt) box.querySelector('.ask-alt').addEventListener('click', function () { close(); o.alt.fn(); });
    box.querySelector('.ask-yes').addEventListener('click', function () { close(); o.yes(); });
    document.addEventListener('keydown', onKey);
    app.appendChild(box);
    box.querySelector('.ask-yes').focus();
  }

  // ---------- 화면 틀 ----------
  // 화면마다 chrome({...})으로 앱바·하단 탭·당직 도우미 버튼·앱바 오른쪽 표시를 정합니다.
  //   bar: 앱바 표시, tabs: 하단 탭, fab: 당직 도우미 버튼, meta: 앱바 오른쪽 HTML, ai: 'LLM · Claude' 표시(AI 연결된 때만), theme: ''|'navy'|'black'|'hq'
  // 화면 아래 고정 버튼은 class="dock" 상자에 넣으면 탭 위에 붙고, 도우미 버튼은 그 위로 올라갑니다.
  var ui = {};
  var backOverride = null;   // 한 화면 안에서 단계가 나뉠 때 앱바 '뒤로'가 이전 단계로 가게 합니다
  // 로그인 시작 애니메이션: 화면 가운데 큰 로고 → 달 · 당직 ON 스르륵 → 제자리로 → 이름 칸. 앱을 연 뒤 한 번만, 약 2.5초
  var loginIntroShown = false;
  function playLoginIntro() {
    if (loginIntroShown) return;
    loginIntroShown = true;
    var box = $('.login'), brand = $('.login-brand .brand');
    if (!box || !brand) return;
    try { if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return; } catch (e) { /* 설정을 못 읽으면 그대로 재생 */ }
    var r = brand.getBoundingClientRect();
    box.style.setProperty('--intro-y', Math.max(0, Math.round(window.innerHeight / 2 - (r.top + r.height / 2))) + 'px');
    box.classList.add('is-intro');
    setTimeout(function () { box.classList.remove('is-intro'); }, 2700);   // 끝나면 평소 화면과 같게
  }
  var lastHash = '#/home';   // 당직 도우미를 닫으면 돌아갈 화면
  var lastMain = '#/patrol'; // '내 정보'에서 뒤로 가면 돌아갈 탭 화면
  function resetChrome() { ui = { bar: true, tabs: true, staff: false, fab: true, menu: true, meta: '', ai: false, theme: '' }; backOverride = null; }
  function chrome(o) { Object.assign(ui, o || {}); }
  // 화면 안에서 단계 표시만 바꿀 때도 공통 버튼(내 정보 · 본부 로그아웃)은 함께 다시 그립니다
  function setMeta(html) { ui.meta = html; paintMeta(curName); }
  function counter(n, total, unit) { return '<span class="ab-count"><strong>' + n + '</strong><span> / ' + total + (unit || '') + '</span></span>'; }
  function pill(kind, text) { return '<span class="pill pill-' + kind + '">' + esc(text) + '</span>'; }
  // 사건 상태 표시: 당직자가 확정하기 전에는 '확정 전'
  function statusPill(i) {
    if (!i.statusConfirmedAt) return pill('warn', '확정 전');
    return pill({ '완료': 'ok', '미결': 'warn', '조치 중': 'info', '접수': 'todo' }[i.status] || 'todo', stLabel(i.status));
  }
  // 특이사항 이름
  function incName(i) { return '#' + i.no + ' ' + (i.type || '유형 미정'); }
  function placeName(i) {
    if (i.locId) return locName(i.locId);
    return i.placeText || '장소 미확인';
  }
  var ME_ON = ['patrol', 'home', 'incidents', 'journal', 'contacts'];
  var curName = '';          // 지금 그리는 화면 이름 (앱바 공통 버튼을 다시 그릴 때 씀)
  // 앱바 오른쪽: 화면이 정한 내용(ui.meta) + 공통 버튼
  function paintMeta(name) {
    var sess = S().session;
    var duty = !!sess && sess.role === 'duty';
    metaEl.innerHTML = ui.meta || '';
    // 앱바 '기기 저장 N'은 뺐습니다. 연결 상태는 내 정보에서 온라인 / 오프라인으로만 보여 줍니다
    // 당직 기능의 첫 화면(하단 탭 화면)에는 앱바 오른쪽에 '내 정보' 버튼을 둡니다 (근무 정보 · 근무표 · 로그아웃)
    if (duty && ui.bar && ui.tabs && ME_ON.indexOf(name) >= 0) metaEl.insertAdjacentHTML('beforeend', '<a class="ab-me" href="#/me" aria-label="내 정보 · 로그아웃">' + icon('person') + '</a>');
    // 본부 화면은 하단 탭이 없으므로 앱바 오른쪽에 로그아웃을 둡니다
    if (sess && sess.role === 'hq' && ui.bar) {
      metaEl.insertAdjacentHTML('beforeend', '<button type="button" class="ab-out" id="abLogout">로그아웃</button>');
      metaEl.querySelector('#abLogout').addEventListener('click', function () { if (!Store.logout()) { toast('로그아웃하지 못했습니다. 다시 시도해 주세요.'); return; } go('#/login'); });
    }
  }
  function applyChrome(name) {
    var sess = S().session;
    var duty = !!sess && sess.role === 'duty';
    appbarEl.hidden = !ui.bar;
    paintMeta(name);
    document.body.setAttribute('data-theme', ui.theme || '');
    if (ui.staff && sess) drawStaffTabs(name);
    else if (ui.tabs && duty) drawTabs(name); else tabbar.hidden = true;
    fabEl.hidden = !(ui.fab && duty);
    // 전체 메뉴 버튼: 당직자의 하단 탭 화면에만 (카메라·도우미 화면 제외)
    // 연락망 · 사망자 보고 · 문서 미리보기 · 순찰 지도 · 내 정보에는 두지 않습니다 (화면 아래 버튼과 겹침)
    menuFab.hidden = !(duty && ui.menu && ui.bar && !tabbar.hidden && !ui.staff && ui.theme !== 'dark' && ['contacts', 'death', 'me', 'map', 'chat'].indexOf(name) < 0);
    closeDrawer(true);
    layoutDock();
  }

  // ---------- 전체 메뉴 ('AllMenu'): 왼쪽에서 나오는 서랍. 모든 기능으로 바로 갑니다 ----------
  function openDrawer() {
    var st = S(), u = me() || {}, sh = st.shift;
    var orderN = allOrders(st).filter(function (o) { return !o.ackAt; }).length;
    var swapN = incomingSwaps().length;
    var lastR = st.rounds.length ? st.rounds[st.rounds.length - 1].n : 0;
    var pend = allOrders(st).filter(function (o) { return !o.ackAt; })[0];
    function row(label, href, ic, badge) {
      return '<a class="dr-row" href="' + href + '">' + icon(ic) + '<span>' + esc(label) + '</span>' +
        (badge ? '<b class="dr-badge num" aria-label="처리할 일 ' + badge + '건">' + badge + '</b>' : '<i aria-hidden="true">›</i>') + '</a>';
    }
    // 묶음 제목 글자는 빼고 묶음 사이에 얇은 구분선만 (첫 묶음 앞에는 없음)
    var nSec = 0;
    function sec() { return nSec++ ? '<hr class="dr-div">' : ''; }
    drawerEl.innerHTML = '<nav class="dr-panel" aria-label="전체 메뉴">' +
      '<div class="dr-head"><a class="dr-me" href="#/me"><span class="dr-av">' + icon('person') + '</span><span><strong>' + esc(u.name || '') + '</strong>' +
      '<span>' + esc([u.dept, sh && sh.kind].filter(Boolean).join(' · ')) + '</span></span></a>' +
      '<button type="button" class="dr-close" id="drClose" aria-label="전체 메뉴 닫기">✕</button></div>' +
      '<div class="dr-body">' +
      // 정리: 다른 곳에서 바로 보이는 항목은 뺌 — 순찰 시작 · 할일 · 특이사항 목록 · 보고서 · 연락망(하단 탭),
      //   QR 스캔(순찰 화면 · 지도), 특이사항 입력(특이사항 화면 버튼), 당직 도우미(노란 버튼)
      (Store.handover.get() ? sec() + row('인계받은 일', '#/home?ho=1', 'todo') : '') +
      sec() + row('순찰 지도', '#/map', 'map') + (lastR ? row('보안점검 결과', '#/round/1', 'todo') : '') +
      sec() + row('통화 기록', '#/call', 'wave') + (CallAuto.on ? row('통화 녹음함', '#/calls', 'wave') : '') +
      sec() + row('정시보고', '#/reports', 'report') +
        (allOrders(st).length ? row('본부 지시', '#/order/' + (pend || allOrders(st).slice(-1)[0]).id, 'send', orderN) : '') +
      sec() + row('부고 등록', '#/obit', 'report') + row('사망자 보고', '#/death', 'report') +
      sec() + row('당직표 조회', '#/roster', 'calendar') + row('내 당직', '#/mine', 'person') + row('당직 교체', '#/swap', 'swap', swapN) +
      '</div><div class="dr-foot is-one">' +
      '<button type="button" id="drOut">' + icon('arrow') + '로그아웃</button></div></nav>';
    drawerEl.hidden = false;
    menuFab.setAttribute('aria-expanded', 'true');
    document.body.classList.add('no-scroll');
    drawerEl.querySelector('#drClose').focus();
    drawerEl.querySelector('#drClose').addEventListener('click', function () { closeDrawer(); });
    drawerEl.querySelector('#drOut').addEventListener('click', function () {
      if (!Store.logout()) { toast('로그아웃하지 못했습니다. 다시 시도해 주세요.'); return; }
      closeDrawer(true); go('#/login');
    });
    // 같은 화면을 다시 누르면 hashchange가 없으므로 닫기만 합니다
    Array.prototype.forEach.call(drawerEl.querySelectorAll('a[href]'), function (a) {
      a.addEventListener('click', function () { if (a.getAttribute('href') === location.hash) closeDrawer(); });
    });
  }
  function closeDrawer(silent) {
    if (drawerEl.hidden) return;
    drawerEl.hidden = true; drawerEl.innerHTML = '';
    menuFab.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('no-scroll');
    if (!silent && !menuFab.hidden) menuFab.focus();
  }
  menuFab.addEventListener('click', openDrawer);
  drawerEl.addEventListener('click', function (e) { if (e.target === drawerEl) closeDrawer(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !drawerEl.hidden) closeDrawer(); });
  // 화면 높이에 맞추기: '화면 높이 − N px'로 정한 빈 공간(버튼을 아래로 밀어 두는 칸)이 실제 폰의 앱바 · 탭 · 버튼 높이와 안 맞으면
  //   몇 px 넘쳐 스크롤 바가 생기고 화면이 움직임(폴드 등). 그린 뒤 넘친 만큼 그 빈 공간만 줄임(내용은 자르지 않음)
  var FILL_SEL = '.go, .go-r1, .start-wrap, .big-actions.fill, .chat, .login, .off-tiles, .swap-tiles';
  function fitFill() {
    var els = Array.prototype.slice.call(app.querySelectorAll(FILL_SEL));
    var fm = app.querySelector('.fp-map:not(.is-editor)');   // 순찰 지도 평면도(가로 · 세로 비율 고정)
    if (!els.length && !fm) return;
    els.forEach(function (el) { el.style.minHeight = ''; });
    if (fm) fm.style.maxWidth = '';
    var over = Math.ceil(document.documentElement.scrollHeight - window.innerHeight);
    if (over <= 0) return;
    els.forEach(function (el) {
      if (over <= 0) return;
      var mh = parseFloat(getComputedStyle(el).minHeight) || 0;
      if (!mh) return;
      el.style.minHeight = '0px';
      var natural = el.getBoundingClientRect().height, cut = Math.min(Math.max(0, mh - natural), over);
      el.style.minHeight = (mh - cut) + 'px';
      over -= cut;
    });
    // 그래도 넘치면 평면도를 조금 줄임(세로 20칸 : 가로 16칸이라 세로를 over만큼 줄이려면 가로는 0.8배). 너무 작아지지 않게 260px까지만
    if (over > 0 && fm) {
      var fw = fm.getBoundingClientRect().width;
      if (fw > 260) fm.style.maxWidth = Math.max(260, Math.floor(fw - over * 0.8)) + 'px';
    }
  }
  function layoutDock() { layoutDock0(); fitFill(); }
  window.addEventListener('resize', function () { layoutDock(); });   // 폴드를 펴고 접을 때 · 화면 회전
  function layoutDock0() {
    var d = app.querySelector('.dock');
    if (kbOpen && d && !app.querySelector('.chat-foot')) {   // 키보드가 열린 동안: 아래 버튼은 내용 끝에 붙여 둠(입력 칸을 가리지 않게)
      d.style.bottom = ''; app.style.paddingBottom = '20px'; return;
    }
    var tabsH = tabbar.hidden || kbOpen ? 0 : tabbar.offsetHeight;
    var dh = d ? d.offsetHeight : 0;
    if (d) d.style.bottom = tabsH + 'px';
    var cf = app.querySelector('.chat-foot'); // 도우미 보조 질문·입력 칸은 하단 탭 바로 위에 붙입니다
    if (cf) { cf.style.bottom = tabsH + 'px'; app.style.paddingBottom = tabsH + 'px'; return; }
    app.style.paddingBottom = (tabsH + dh + (fabEl.hidden && menuFab.hidden ? 20 : 88)) + 'px';
    fabEl.style.bottom = (tabsH + dh + 14) + 'px';
    menuFab.style.bottom = (tabsH + dh + 14) + 'px';
  }
  if (window.ResizeObserver) new ResizeObserver(function () { layoutDock(); }).observe(app);

  // 휴대폰에서 입력 칸을 누르면 키보드와 함께 하단 탭 · 아래 고정 버튼([완료] 등)이 올라와 입력 칸을 가림.
  //   글 입력 칸에 초점이 있는 동안(터치 화면만) body.kb-open: 하단 탭 · 떠 있는 버튼은 숨기고, 아래 버튼은 내용 끝으로 내림(스크롤해서 누름)
  var kbOpen = false, kbT = 0;
  var KB_TOUCH = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  function isTyping(el) {
    if (!el || !el.tagName) return false;
    if (el.isContentEditable) return true;
    if (el.tagName === 'TEXTAREA') return !el.readOnly;
    if (el.tagName !== 'INPUT' || el.readOnly) return false;
    return /^(text|search|tel|email|url|number|password|)$/i.test(el.type || '');
  }
  function setKb(on) {
    if (on === kbOpen) return;
    kbOpen = on;
    document.body.classList.toggle('kb-open', on);
    layoutDock();
  }
  // 입력 중인 칸이 위 제목줄과 키보드 사이(실제로 보이는 곳)에 들어오게 화면을 맞춤.
  //   키보드가 올라오는 동안 화면 높이가 여러 번 바뀌므로, 초점이 갈 때 · 키보드 높이가 바뀔 때 · 글을 쓸 때마다 다시 맞춤
  function keepTyping() {
    var a = document.activeElement;
    if (!kbOpen || !isTyping(a)) return;
    var vv = window.visualViewport, r = a.getBoundingClientRect();
    var top = (vv ? vv.offsetTop : 0), bottom = top + (vv ? vv.height : window.innerHeight);
    var bar = appbarEl && !appbarEl.hidden ? appbarEl.getBoundingClientRect().bottom : 0;
    var lo = Math.max(top, bar) + 12, hi = bottom - 12;
    var dy = 0;
    if (r.bottom > hi) dy = r.height > hi - lo ? r.top - lo : r.bottom - hi;   // 칸이 보이는 곳보다 크면 칸 윗부분부터
    else if (r.top < lo) dy = r.top - lo;
    if (Math.abs(dy) > 2) window.scrollBy(0, dy);
  }
  if (KB_TOUCH) {
    document.addEventListener('focusin', function (e) {
      clearTimeout(kbT);
      if (!isTyping(e.target)) return;
      setKb(true);
      [60, 350, 700].forEach(function (ms) { setTimeout(keepTyping, ms); });   // 키보드가 다 올라온 뒤에도 한 번 더
    });
    // 다음 칸으로 넘어갈 때 잠깐 풀렸다 다시 걸리지 않게 조금 기다림
    document.addEventListener('focusout', function () { clearTimeout(kbT); kbT = setTimeout(function () { if (!isTyping(document.activeElement)) setKb(false); }, 150); });
    document.addEventListener('input', function (e) { if (kbOpen && e.target === document.activeElement) keepTyping(); });
    // 키보드만 내린 경우(초점은 그대로): 줄었던 화면 높이가 돌아오면 원래대로
    if (window.visualViewport) {
      var vvMax = window.visualViewport.height, kbLow = false;
      var onVv = function () {
        var h = window.visualViewport.height;
        if (h > vvMax) vvMax = h;
        if (h < vvMax - 150) {
          kbLow = true;
          if (!kbOpen && isTyping(document.activeElement)) setKb(true);
          keepTyping();
        } else if (kbLow) { kbLow = false; setKb(false); }
      };
      window.visualViewport.addEventListener('resize', onVv);
      window.visualViewport.addEventListener('scroll', function () { if (kbLow) keepTyping(); });
    }
  }

  // 본부 지시: 정시보고 전에 본부가 하달한 지시(orders) + 정시보고 회신 중 '지시'(reply)를 한 목록으로
  function allOrders(st) {
    return (st.orders || []).map(function (o) { return { id: o.id, kind: 'order', at: o.at, by: o.by, text: o.text, ackAt: o.ackAt }; })
      .concat(st.reports.filter(function (r) { return r.reply && r.reply.kind === 'order'; }).map(function (r) {
        return { id: 'r' + r.n, kind: 'reply', n: r.n, at: r.reply.at, by: r.reply.by, text: r.reply.text, ackAt: r.ackAt };
      }))
      .sort(function (p, q) { return p.at < q.at ? -1 : 1; });
  }
  function senderLine(id) { var s = staff(id) || {}; return [s.grade, s.dept, s.name].filter(Boolean).join(' · '); }
  // 부고 화면용: '기획운영과 주무관 김당직'
  function personLine(id) { var s = staff(id) || {}; return [s.dept, s.grade, s.name].filter(Boolean).join(' '); }

  // ---------- 화면들 ----------
  var screens = {};

  // 시연 기간 출입증: 서버(/api/login)가 이름 · 생년월일과 '앱 열린 기간'(관리자 설정, 기본 12.9~12.14)을 확인하면
  //   기간 끝까지 쓰는 출입증('t1.…')을 주고, 앱은 데모 코드 자리(같은 헤더)에 둡니다. 팀 데모 코드가 이미 있으면 받지 않습니다.
  function isTicket(p) { return /^t1\./.test(p || ''); }
  function ticketEnd(p) { var d = new Date(+String(p || '').split('.')[2]); return isNaN(d) ? '' : (d.getMonth() + 1) + '월 ' + d.getDate() + '일'; }
  function mdOf(day) { return day ? +day.slice(5, 7) + '.' + +day.slice(8, 10) : ''; }
  function getTicket(name, birth) {
    var p = AI.passcode.get(), CF = window.AI_CONFIG || {};
    if (p && !isTicket(p)) return Promise.resolve('code');
    if (!Store.sync.enabled() && !CF.endpoint) return Promise.resolve('off');
    var ctrl = window.AbortController ? new AbortController() : null, timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 5000);
    return fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', signal: ctrl ? ctrl.signal : undefined,
      body: JSON.stringify({ ws: (CF.sync && CF.sync.workspace) || 'demo', name: name, birth: birth }) })
      .then(function (res) {
        clearTimeout(timer);
        return res.json().catch(function () { return {}; }).then(function (d) {
          if (res.ok && d.token) return AI.passcode.set(d.token) ? 'ok' : 'fail';
          if (res.status === 403 && d.closed) { if (isTicket(AI.passcode.get())) AI.passcode.set(''); return { closed: true, from: d.from, to: d.to }; }
          return 'fail';
        });
      }).catch(function () { clearTimeout(timer); return 'fail'; });
  }

  // 로그인: 이름 → 생년월일 6자리. 시연용 간이 확인이며 실제 인증을 대신하지 않습니다.
  screens.login = function () {
    setTitle('당직ON', false);
    chrome({ bar: false, fab: false, theme: 'navy' });
    var todays = Roster.todayDuties();
    var who = null; // 1단계에서 찾은 직원(같은 이름이 여럿이면 여러 명)
    var codeAsk = null; // 시연 기간 밖이면 { from, to }: 데모 코드 칸을 보임

    // 시연 진행용 안내 (가상 생년월일)
    function hint() {
      var duty = todays.map(function (t) { return staff(t.staffId); }).filter(Boolean);
      var viewer = D.staff.filter(function (x) { return x.role === 'duty' && !Roster.todayDutyOf(x.id); })[0];
      var hq = D.staff.filter(function (x) { return x.role === 'hq'; })[0];
      var rows = duty.map(function (x) { return [x, '오늘 당직']; });
      if (viewer) rows.push([viewer, '근무표만 조회']);
      if (hq) rows.push([hq, '본부 당직']);
      return '<details class="login-hint"><summary>예시 계정 (가상)</summary>' +
        '<p>오늘 당직: ' + todays.map(function (t) { return esc(t.kind) + ' ' + esc(dutyName(t.staffId)); }).join(' · ') + ' · 오늘 당직자가 아니면 근무표만 볼 수 있습니다.</p><ul>' +
        rows.map(function (r) { return '<li><strong>' + esc(r[0].name) + '</strong> · ' + esc(r[0].birth) + ' · ' + esc(r[1]) + '</li>'; }).join('') +
        '</ul></details>';
    }

    function step1(prefill) {
      app.innerHTML =
        '<div class="login">' +
        '<div class="login-brand">' + brandMark() + '</div><h2 class="visually-hidden">당직ON 로그인</h2>' +
        '<form id="loginForm" class="login-form" novalidate>' +
        '<label class="login-field"><span>이름</span>' +
        '<input id="loginName" type="text" autocomplete="username" placeholder="예: 오숙직" required></label>' +
        '<p class="error" id="loginErr" role="alert"></p>' +
        '<button class="login-btn" type="submit">다음</button>' +
        '</form>' + hint() + '</div>';
      var inp = $('#loginName');
      if (prefill) inp.value = prefill;
      playLoginIntro();
      $('#loginForm').addEventListener('submit', function (e) {
        e.preventDefault();
        var name = inp.value.replace(/\s+/g, '');
        if (!name) { $('#loginErr').textContent = '이름을 입력해 주세요.'; inp.focus(); return; }
        var found = D.staff.filter(function (x) { return x.name === name && x.role !== 'left'; });   // 관리자에서 삭제(퇴직 · 전출)한 직원은 로그인 안 됨
        if (!found.length) { $('#loginErr').textContent = '등록된 직원 이름이 아닙니다. 이름을 다시 확인해 주세요.'; inp.focus(); return; }
        who = found;
        step2();
      });
    }

    function step2() {
      var name = who[0].name;
      app.innerHTML =
        '<div class="login">' +
        '<button type="button" class="login-back" id="backName">← 이름 다시 입력</button>' +
        '<p class="login-who">' + esc(name) + '님</p>' +
        '<form id="loginForm" class="login-form" novalidate>' +
        '<label class="login-field"><span>생년월일 6자리</span>' +
        '<input id="birth" class="birth-input" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="예: 900115" required></label>' +
        (codeAsk ? '<p class="login-note">지금은 시연 기간(' + esc(mdOf(codeAsk.from)) + ' ~ ' + esc(mdOf(codeAsk.to)) + ')이 아니어서 데모 코드가 있어야 서버 저장 · AI를 씁니다. 코드 없이 [로그인]하면 이 기기에만 저장합니다.</p>' +
          '<label class="login-field"><span>데모 코드</span><input id="passIn" class="birth-input" type="password" autocomplete="off" placeholder="팀에서 받은 코드"></label>' : '') +
        '<p class="error" id="loginErr" role="alert"></p>' +
        '<button class="login-btn" type="submit">로그인</button>' +
        '</form>' + hint() + '</div>';
      var inp = $('#birth');
      inp.addEventListener('input', function () { this.value = this.value.replace(/\D/g, '').slice(0, 6); });
      inp.focus();
      $('#backName').addEventListener('click', function () { step1(name); });
      $('#loginForm').addEventListener('submit', function (e) {
        e.preventDefault();
        var v = inp.value.trim();
        if (v.length !== 6) { $('#loginErr').textContent = '생년월일 6자리를 입력해 주세요. (예: 900115)'; inp.focus(); return; }
        var s = who.filter(function (x) { return x.birth === v; })[0];
        if (!s) { $('#loginErr').textContent = '생년월일이 맞지 않습니다.'; inp.value = ''; inp.focus(); return; }
        // 데모 코드를 새로 넣었으면 그 코드로 다시 동기화한 결과를 기다립니다 (코드 없이 먼저 돌았던 결과로 판단하지 않게)
        var typed = $('#passIn') ? $('#passIn').value.trim() : '';
        // 서버 저장이 켜져 있으면 다른 기기의 근무 기록을 먼저 받아 온 뒤 로그인합니다 (같은 근무를 두 번 만들지 않게)
        var btn = this.querySelector('.login-btn'); btn.disabled = true; btn.textContent = '불러오는 중…';
        if (typed) { AI.passcode.set(typed); Store.sync.fresh(4000).then(function () { finishLogin(s); }); return; }
        // 시연 기간이면 이름 · 생년월일로 출입증을 받아 서버 · AI에 연결. 기간 밖이면 데모 코드 칸을 한 번 보여 줌(그래도 비우면 이 기기에만 저장)
        getTicket(s.name, v).then(function (r) {
          if (r === 'ok') { Store.sync.fresh(4000).then(function () { finishLogin(s); }); return; }
          if (r && r.closed && !codeAsk) { codeAsk = r; step2(); $('#birth').value = v; $('#passIn').focus(); return; }
          Store.sync.ready(3000).then(function () { finishLogin(s); });
        });
      });
      function finishLogin(s, force) {
        if (s.role === 'hq') { Store.login(s); toast(s.name + '님, 로그인했습니다.'); go('#/hq'); return; }
        // 오늘 최종 근무표의 당직자만 당직 기능을 씁니다. 나머지는 근무표 조회만 합니다.
        var kind = Roster.todayDutyOf(s.id);
        if (kind) {
          // 안전장치: 서버 저장이 켜져 있는데 서버를 확인하지 못한 채 새 근무를 시작하려 하면 먼저 알립니다.
          // (다른 기기에서 이미 근무를 시작했다면 근무가 둘로 갈라져 기록이 합쳐지지 않을 수 있음. 이 기기로만 근무하면 그대로 진행해도 됨)
          if (!force && Store.sync.enabled() && !S().shift && !serverOk()) { offlineAsk(s); return; }
          // 이 기기에 다른 당직(예: 주말 일직)의 근무가 남아 있으면 이어 쓰지 않습니다.
          // 앞 근무 보고서가 저장돼 있으면 그 근무를 마치고(인계 남김) 시작, 아니면 앞 당직자가 마치게 합니다. 같은 당직명(대리 근무)은 그대로 이어 씁니다.
          // 당직명이 같아도 다른 날의 근무면 이어 쓰지 않습니다. 이어 쓰는 경우는
          //   같은 날 · 같은 당직(대리 근무) 또는 본인이 24시간 안에 다시 로그인(자정을 넘긴 숙직 포함)일 때뿐입니다.
          var sh = S().shift;
          if (sh && !sh.endedAt && !sameShift(sh, s, kind)) { shiftAsk(s, kind, sh); return; }
          if (!Store.login(s, s.id, kind)) { loginFail(); return; }
          toast(s.name + '님, 오늘 ' + kind + '입니다.');
          go('#/home');   // 로그인하면 첫 화면은 할일
        } else {
          if (!Store.login(Object.assign({}, s, { role: 'viewer' }))) { loginFail(); return; }
          toast('오늘 당직자가 아니어서 당직표 보기와 교체 신청만 됩니다.');
          go('#/off');
        }
      }
      // 가장 최근 동기화가 서버에 닿았는지 (예전에 한 번 닿았던 것은 따지지 않음)
      function serverOk() { var x = Store.sync.status(); return !!x.lastOkAt && ['offline', 'server', 'code'].indexOf(x.code) < 0; }
      function loginFail() { toast('로그인 정보를 저장하지 못했습니다. 저장 공간을 확인한 뒤 다시 시도해 주세요.'); step2(); }
      // 이 기기에 남은 근무를 이어 쓸지: 같은 당직명이고, 같은 날(대리 근무) 또는 본인의 24시간 안 근무
      function sameShift(sh, s, kind) {
        if (sh.kind !== kind) return false;
        if (Roster.key(new Date(sh.startedAt)) === Roster.key(Roster.today)) return true;
        return sh.actualStaffId === s.id && Date.now() - new Date(sh.startedAt).getTime() < 24 * 3600 * 1000;
      }
      // 앞 근무가 남아 있을 때 (당직명이 다르거나, 다른 날의 근무)
      function shiftAsk(s, kind, sh) {
        var prev = staff(sh.actualStaffId) || { name: '앞 당직자' };
        var saved = !!(S().journal && S().journal.confirmedAt);
        var d0 = new Date(sh.startedAt), past = Roster.key(d0) !== Roster.key(Roster.today);
        var label = (past ? (d0.getMonth() + 1) + '.' + d0.getDate() + ' ' : '') + sh.kind;
        app.innerHTML =
          '<div class="login"><div class="login-ask" role="alertdialog" aria-labelledby="askT" aria-describedby="askD">' +
          '<p class="login-ask-t" id="askT">' + esc(prev.name) + '님의 ' + esc(label) + ' 근무가 아직 끝나지 않았습니다</p>' +
          (saved
            ? '<p id="askD">보고서는 저장되어 있습니다. ' + esc(prev.name) + '님 근무를 마치고 ' + esc(s.name) + '님의 ' + esc(kind) + josaEul(kind) + ' 시작할까요?<br>인계사항과 끝나지 않은 특이사항은 할일 맨 위에 넘어옵니다.</p>' +
              '<button type="button" class="login-btn" id="askGo">근무 마치고 ' + esc(kind) + ' 시작</button>'
            // 지난 날의 근무는 앞 당직자가 없을 수 있으므로 보고서 없이도 마칠 수 있게 합니다(기록은 서버 · 관리자 결과 조회에 남음)
            : past
              ? '<p id="askD">보고서를 저장하지 않은 지난 근무입니다. 이 근무를 마치고 ' + esc(kind) + josaEul(kind) + ' 시작하면 보고서는 확정되지 않은 채로 남고, 기록은 관리자 결과 조회에서 볼 수 있습니다.</p>' +
                '<button type="button" class="login-btn" id="askGo">지난 근무 마치고 ' + esc(kind) + ' 시작</button>'
              : '<p id="askD">' + esc(prev.name) + '님이 보고서를 저장하고 근무 종료를 해야 ' + esc(kind) + josaEul(kind) + ' 시작할 수 있습니다.</p>') +
          '<button type="button" class="login-ask-go" id="askBack">돌아가기</button>' +
          '</div></div>';
        $('#askBack').addEventListener('click', function () { step1(); });
        if ($('#askGo')) armed($('#askGo'), '한 번 더 누르면 ' + prev.name + '님 근무를 마칩니다', function () {
          if (!Store.endShift()) { toast('앞 근무를 마치지 못했습니다. 저장 공간을 확인한 뒤 다시 시도해 주세요. 기록은 그대로입니다.'); return; }
          finishLogin(s, true);
        });
      }
      // 서버 연결 없이 시작할지 묻기: 원인(인터넷 없음 · 접근 코드 틀림 · 서버 응답 없음)을 나눠 보여 주고, 접근 코드를 그 자리에서 다시 넣을 수 있게
      function offlineAsk(s) {
        var x = Store.sync.status();
        var cause = navigator.onLine === false || x.code === 'offline' ? 'net' : (x.code === 'code' ? 'code' : 'server');
        // 글은 핵심만 — 원인 한 줄 + 할 일 한 줄. 코드 칸은 접근 코드 문제일 때만
        var head = cause === 'net' ? '인터넷 연결 없음' : cause === 'code' ? '접근 코드가 맞지 않음' : '서버 응답 없음';
        var why = cause === 'net' ? '와이파이 · 데이터를 확인해 주세요.' : cause === 'code' ? '접근 코드를 다시 넣어 주세요.' : '잠시 뒤 다시 시도해 주세요.';
        app.innerHTML =
          '<div class="login"><div class="login-ask" role="alertdialog" aria-labelledby="askT" aria-describedby="askW">' +
          '<p class="login-ask-t" id="askT">서버에 연결되지 않았습니다</p>' +
          '<p class="login-ask-why" id="askW"><b>' + head + '</b><br>' + why + '</p>' +
          (cause === 'code' ? '<label class="login-field"><span>접근 코드</span><input id="askPass" type="password" autocomplete="off" placeholder="팀에서 받은 코드"></label>' : '') +
          '<button type="button" class="login-btn" id="askRetry">다시 연결 시도</button>' +
          '<button type="button" class="login-ask-go" id="askGo">이 기기로 근무 시작</button>' +
          '<p class="login-ask-note">이 기기로 시작하면 기록은 기기에 저장되고, 연결되면 서버로 보냅니다.</p>' +
          '</div></div>';
        if ($('#askPass')) {
          $('#askPass').focus();
          $('#askPass').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); $('#askRetry').click(); } });
        } else $('#askRetry').focus();
        $('#askRetry').addEventListener('click', function () {
          var b = this, np = $('#askPass') ? $('#askPass').value.trim() : '';
          if (np && !AI.passcode.set(np)) { toast('접근 코드를 저장하지 못했습니다. 다시 시도해 주세요.'); return; }
          b.disabled = true; b.textContent = '연결하는 중…';
          // 새로 한 번 동기화해 본 결과로 다시 판단합니다(최대 5초). 연결되면 그대로 로그인, 아니면 원인을 새로 보여 줌
          Store.sync.fresh(5000).then(function () { finishLogin(s); });
        });
        $('#askGo').addEventListener('click', function () { finishLogin(s, true); });
      }
    }

    step1();
  };

  // 정시보고 문구: 그 보고 한 건이 서버에 저장된 뒤에만 '보냈습니다' (기기 저장 · 보내는 중 · 서버 거절을 구분).
  // '보냈습니다'는 본부가 볼 수 있는 서버에 저장됐다는 뜻이고, 본부가 읽고 확인했다는 뜻은 아닙니다(본부 회신이 오면 따로 표시).
  function repState(n) {
    var s = Store.sync.reportState(n), code = Store.sync.status().code;
    if (s === 'sent') return ['sent', n + '회차 보고를 보냈습니다', '본부 화면에서 볼 수 있습니다. 본부 회신이 오면 할일에 표시됩니다.'];
    if (s === 'off') return ['off', n + '회차 보고를 이 기기에만 저장했습니다', '서버 저장이 꺼져 있어 본부로 보내지 않습니다. 내 정보에서 서버 저장을 켜면 보냅니다.'];
    if (s === 'rejected') return ['rejected', '서버가 ' + n + '회차 보고를 받지 않았습니다', '보고는 이 기기에 남아 있습니다. 내 정보에서 이유를 확인하세요.'];
    if (code === 'code') return ['wait', n + '회차 보고를 이 기기에 저장했습니다', '접근 코드가 없어 본부로 보내지 못했습니다. 내 정보에서 접근 코드를 넣으면 보냅니다.'];
    if (code === 'offline' || code === 'server' || code === 'storage') return ['wait', n + '회차 보고를 이 기기에 저장했습니다', '인터넷(서버)에 연결되면 본부로 자동으로 보냅니다.'];
    return ['wait', n + '회차 보고를 본부로 보내는 중입니다', '서버에 저장되면 \'보냈습니다\'로 바뀝니다.'];
  }
  function repStateText(n) { return repState(n)[1]; }
  function repSubText(n) { return repState(n)[2]; }
  // 마지막 회차 화면: 모두 서버에 저장됐을 때만 '모두 보냈습니다'
  function repAllText() {
    var st = S(), left = st.reports.filter(function (r) { return repState(r.n)[0] !== 'sent'; }).length;
    return left ? '오늘 정시보고 ' + repN() + '회를 마쳤습니다. 아직 본부로 가지 않은 보고 ' + left + '건 · 각 보고의 상태를 확인하세요.' : '오늘 정시보고 ' + repN() + '회를 모두 보냈습니다.';
  }
  var REP_PILL = { sent: ['ok', '보냄'], wait: ['warn', '기기에 저장'], off: ['warn', '기기에만 저장'], rejected: ['bad', '서버 거절'] };

  // 로고: 초승달(야간 근무) + 노란 점(켜진 당직 램프) + 'ON' 알약
  function brandMark() {
    return '<div class="brand" aria-hidden="true">' +
      '<svg class="brand-icon" viewBox="0 0 112 112"><rect width="112" height="112" rx="28" fill="#1b2b5c"></rect>' +
      '<g class="brand-moon"><circle cx="52" cy="58" r="28" fill="#fff"></circle><circle cx="66" cy="48" r="25" fill="#1b2b5c"></circle></g>' +
      '<circle class="brand-sun" cx="80" cy="30" r="9" fill="#f5a524"></circle></svg>' +
      '<span class="brand-text"><span class="brand-word">당직</span><span class="brand-on">ON</span></span></div>';
  }

  // 할일: 한 일(시각) → 지금 할 일 → 다음 할 일을 한 줄 타임라인으로
  // 옛 홈의 기능(근무표 확인·사건 접수·정시보고·비상연락망·로그아웃·초기화)은 아래 '더 보기'에 있습니다.
  function todoItems() {
    var st = S();
    var cur = Store.curRound();
    var items = [];
    if (cur) {
      var seen = Store.liveVisits(cur).map(function (v) { return v.locId; }).filter(function (x, k, a) { return a.indexOf(x) === k; }).length;
      // 1회차는 실 단위 (점검한 실 / 전체 실)
      var rsT = cur.n === 1 ? roomStats(cur) : null;
      items.push({ label: cur.n + '회차 순찰 마치기', sub: rsT ? rsT.done + ' / ' + rsT.total + '실 점검' : seen + ' / ' + D.locations.length + '곳 점검', href: '#/patrol' });
    } else if (st.rounds.length < D.patrolRounds) {
      items.push({ label: (st.rounds.length + 1) + '회차 순찰 시작', href: '#/patrol' });
    }
    // 본부 지시 확인 · 정시보고는 순찰 중에도 '지금' 칸에서 바로 보이고 누를 수 있게 (now: true)
    allOrders(st).filter(function (o) { return !o.ackAt; }).forEach(function (o) {
      items.push({ label: '본부 지시 확인', tag: '새 지시', href: '#/order/' + o.id, ai: true, now: true });
    });
    if (st.reports.length < repN()) items.push({ label: '정시보고 ' + (st.reports.length + 1) + '회차' + (repTime(st.reports.length + 1) ? ' · ' + repTime(st.reports.length + 1) : ''), href: '#/reports', now: true });
    st.incidents.forEach(function (i) {
      if (!i.statusConfirmedAt) items.push({ label: incName(i) + ' 상태 확정', href: '#/incident/' + i.id });
    });
    (st.obits || []).filter(function (o) { return o.status === '반려'; }).forEach(function (o) {
      items.push({ label: '부고 반려 · 다시 확인', href: '#/obit/' + o.id });
    });
    var restStart = st.rounds.length + (cur ? 1 : 2);
    var rest = [];
    for (var n = restStart; n <= D.patrolRounds; n++) rest.push(n);
    if (rest.length) items.push({ label: '순찰 ' + rest.join(' · ') + '회차', dashed: true });
    var j = st.journal;
    if (!(j && j.confirmedAt && !j.recordsChangedAt)) items.push({ label: '보고서 저장 · 인계', href: '#/journal', last: true });
    return items;
  }
  function todoDone() {
    var st = S();
    var ev = [];
    var planned = staff(st.shift.plannedStaffId);
    ev.push({ at: st.shift.startedAt, label: '근무 시작 · ' + (planned.id === st.shift.actualStaffId ? '근무표 확인' : '근무표 예정자 다름'), bad: planned.id !== st.shift.actualStaffId });
    st.rounds.forEach(function (r) {
      ev.push({ at: r.startedAt, label: r.n + '회차 순찰 시작' });
      if (r.endedAt) ev.push({ at: r.endedAt, label: r.n + '회차 순찰 마침' });
    });
    st.incidents.forEach(function (i) {
      var st2 = i.statusConfirmedAt ? ' ' + stLabel(i.status) : '';
      if (i.source === 'patrol') ev.push({ at: i.createdAt, label: placeName(i) + ' 이상 → ' + incName(i) + st2, bad: true });
      else ev.push({ at: i.createdAt, label: incName(i) + ' ' + (i.source === 'call' ? '전화 접수' : '현장 사진 접수') + st2 });
    });
    allOrders(st).forEach(function (o) { if (o.ackAt) ev.push({ at: o.ackAt, label: '본부 지시 확인' }); });
    st.reports.forEach(function (r) { ev.push({ at: r.sentAt, label: '정시보고 ' + r.n + '회차 보냄' }); });
    (st.obits || []).forEach(function (o) { ev.push({ at: o.at, label: '부고 보고 · ' + obitTitle(o) }); });
    (st.deaths || []).forEach(function (x) { ev.push({ at: x.at, label: '사망자 보고 문자 · ' + x.count + '명' }); });
    if (st.journal && st.journal.confirmedAt) ev.push({ at: st.journal.confirmedAt, label: '보고서 저장' });
    return ev.sort(function (p, q) { return p.at < q.at ? -1 : 1; });
  }

  // 할일: 할 일 타임라인만 둡니다. 다른 기능은 들어가는 곳을 하나씩만 둡니다.
  //   사건 접수 → 사건 탭 · 정시보고·제출 문서 → 보고서 탭 · 비상연락망·부고·사망자 보고 → 연락망 탭 · 근무표·로그아웃·근무 종료 → 앱바 '내 정보'
  screens.home = function (p, query) {
    var items = todoItems();
    setTitle('할일', false);
    chrome({ tabs: true, meta: '<span class="ab-meta ab-left">남은 일 ' + items.length + '</span>' });
    var done = todoDone();
    var html = '<ol class="tl">' + done.map(function (e, k) {
      return '<li class="tl-row tl-done' + (k === 0 ? ' tl-first' : '') + '"><span class="tl-time num">' + T(e.at) + '</span><span class="tl-rail"><i class="' + (e.bad ? 'd-bad' : 'd-ok') + '"></i></span><span class="tl-text">' + esc(e.label) + '</span></li>';
    }).join('');
    // '지금' 칸 = 첫 할 일 + 바로 할 수 있는 본부 지시 확인 · 정시보고(작은 카드로 아래에 붙임)
    var nowExtra = items.slice(1).filter(function (x) { return x.now; });
    var later = items.slice(1).filter(function (x) { return !x.now; });
    function bodyOf(x) { return '<strong>' + esc(x.label) + '</strong>' + (x.tag ? pill('ai', x.tag) : '') + (x.sub ? '<span class="tl-sub">' + esc(x.sub) + '</span>' : ''); }
    if (items.length) {
      var x0 = items[0];
      var card0 = x0.href && !x0.dashed ? '<a class="tl-card" href="' + x0.href + '">' + bodyOf(x0) + '</a>' : '<span class="tl-card">' + bodyOf(x0) + '</span>';
      html += '<li class="tl-row tl-now' + (x0.ai ? ' tl-ai' : '') + '"><span class="tl-time">지금</span><span class="tl-rail"><i></i></span>' +
        (nowExtra.length ? '<div class="tl-stack">' + card0 + nowExtra.map(function (x) {
          return '<a class="tl-card tl-card-sub" href="' + x.href + '">' + bodyOf(x) + '<span class="tl-go" aria-hidden="true">›</span></a>';
        }).join('') + '</div>' : card0) + '</li>';
    }
    html += later.map(function (x, k) {
      var cls = (x.dashed ? 'tl-dash' : 'tl-next') + (x.last ? ' tl-last' : '');
      var card = x.href && !x.dashed ? '<a class="tl-card" href="' + x.href + '">' + bodyOf(x) + '<span class="tl-go" aria-hidden="true">›</span></a>' : '<span class="tl-card">' + bodyOf(x) + '</span>';
      return '<li class="tl-row ' + cls + (x.ai ? ' tl-ai' : '') + '"><span class="tl-time">' + (k === 0 ? '다음' : '') + '</span><span class="tl-rail"><i></i></span>' + card + '</li>';
    }).join('') + '</ol>';
    if (!items.length) html += '<p class="notice ok">오늘 할 일을 모두 마쳤습니다. 근무 종료는 오른쪽 위 사람 모양 버튼(내 정보)에 있습니다.</p>';
    var hd = Store.handover.get();
    app.innerHTML = handoverCard(query && query.ho) + (hd && hd.ackAt ? '<button type="button" class="ho-link" id="hoOpen"><span>인계받은 일</span><small>' + esc(handoverFrom(hd)) + '</small><i aria-hidden="true">›</i></button>' : '') + html;
    bindHandover();
    var ho = $('#hoOpen');
    if (ho) ho.addEventListener('click', function () { app.insertAdjacentHTML('afterbegin', handoverCard(true)); bindHandover(); });
  };
  // 인계 팝업 버튼: [확인함](처음) · [닫기](확인한 뒤 다시 열었을 때 — 할일 맨 위 줄 · 전체 메뉴)
  function bindHandover() {
    var hk = $('#hoAck'), hc = $('#hoClose');
    if (hk) { hk.focus(); hk.addEventListener('click', function () {
      if (!Store.handover.ack(S().session.staffId)) { toast('저장하지 못했습니다. 다시 시도해 주세요.'); return; }
      toast('인계를 확인했습니다.'); render();
    }); }
    if (hc) { hc.focus(); hc.addEventListener('click', function () {
      var pop = hc.closest('.ho-pop'); if (pop) pop.remove();
      if (/[?&]ho=/.test(location.hash)) history.replaceState(null, '', '#/home');   // 전체 메뉴로 열었으면 주소에서 빼서 다시 그려도 안 뜨게
    }); }
  }
  function handoverFrom(h) { var f = staff(h.from && h.from.staffId); return (f ? f.name + '님 · ' : '') + (h.from.kind || '') + ' ' + T(h.from.endedAt) + ' 종료'; }
  function hoPlace(o) { var l = o.locId ? loc(o.locId) : null; return l ? l.name : (o.placeText || '장소 미확인'); }
  function hoBody(h) {
    return (h.open.length ? '<ul class="ho-list">' + h.open.map(function (o) {
      return '<li><strong>#' + o.no + ' ' + esc(o.type) + '</strong> · ' + esc(hoPlace(o)) + (o.progressNote ? '<span>' + esc(o.progressNote) + '</span>' : '') + '</li>';
    }).join('') + '</ul>' : '<p class="ho-none">끝나지 않은 특이사항 없음</p>') +
      (h.text ? '<pre class="ho-text">' + esc(h.text) + '</pre>' : '');
  }
  // 앞 근무에서 넘어온 인계: 인계사항 글 + 끝나지 않은 특이사항. [확인함] 전까지 할일 맨 위에 보입니다.
  // again: 확인한 인계를 다시 열 때 — 같은 팝업에 확인 시각과 [닫기]
  function handoverCard(again) {
    var h = Store.handover.get();
    if (!h || (h.ackAt && !again)) return '';
    // 할일 위에 팝업으로 띄우고 [확인함] 전까지 닫지 않음
    return '<div class="ho-pop"><section class="ho-card" role="dialog" aria-modal="true" aria-labelledby="hoT">' +
      '<p class="ho-k">' + (h.ackAt ? '인계받은 일 · 확인함 ' + esc(T(h.ackAt)) : '인계받은 일 · 확인해 주세요') + '</p>' +
      '<p class="ho-t" id="hoT">' + esc(handoverFrom(h)) + '</p>' + hoBody(h) +
      (h.ackAt ? '<button type="button" class="btn btn-sub btn-block" id="hoClose">닫기</button>' : '<button type="button" class="btn btn-primary btn-block" id="hoAck">확인함</button>') +
      '</section></div>';
  }

  // 내 정보 연결 상태: 온라인 / 오프라인(인터넷 없음) / 서버 연결 안 됨(접근 코드 거절 · 서버 오류). 손볼 일이 있을 때만 한 줄 안내
  // '온라인'은 기록이 서버에 저장되고 있을 때만. 서버 저장을 껐으면 오프라인, 서버가 받지 않은 기록이 있으면 '일부 저장 안 됨'
  function netState() {
    var x = Store.sync.status();
    if (navigator.onLine === false || !x.enabled || x.code === 'offline') return 'offline';
    if (x.code === 'code' || x.code === 'server') return 'noserver';
    if (x.code === 'rejected' || x.rejected || x.code === 'storage') return 'partial';
    return 'online';
  }
  function netNote() {
    var x = Store.sync.status(), n = netState();
    if (!x.enabled) return '서버 저장을 꺼서 이 기기에만 저장합니다.';
    if (n === 'offline') return '인터넷 연결이 없습니다. 기록은 이 기기에 저장되고, 연결되면 자동으로 보냅니다.';
    if (x.code === 'code') return '서버가 이 기기의 접근 코드를 받지 않았습니다. 아래 접근 코드 칸을 지우고 다시 넣어 저장해 주세요. 그동안 기록은 이 기기에 저장됩니다.';
    if (x.code === 'server') return '서버에 연결하지 못했습니다. 기록은 이 기기에 저장되고, 연결되면 자동으로 보냅니다.';
    if (x.code === 'rejected' || x.rejected) return '서버가 받지 않은 기록이 ' + (x.rejected || '') + '건 있습니다. 이 기기에는 남아 있습니다.';
    if (x.code === 'storage') return '기기 저장 공간이 부족합니다.';
    return '';
  }
  function netPill() { var n = netState(); return n === 'online' ? pill('ok', '온라인') : pill('warn', n === 'offline' ? '오프라인' : n === 'partial' ? '일부 저장 안 됨' : '서버 연결 안 됨'); }
  function paintNet() {
    var p = document.getElementById('netPill'); if (p) p.innerHTML = netPill();
    var t = document.getElementById('syncText'); if (t) { t.textContent = netNote(); t.hidden = !t.textContent; }
  }
  window.addEventListener('online', paintNet);
  window.addEventListener('offline', paintNet);
  function syncCard() {
    var x = Store.sync.status(), note = netNote();
    return '<section class="card"><p class="row-between"><strong>연결 상태</strong><span id="netPill">' + netPill() + '</span></p>' +
      '<p class="muted small" id="syncText"' + (note ? '' : ' hidden') + '>' + esc(note) + '</p>' +
      // 시연 당일 비상용: 서버가 말썽이면 이 기기만 서버 저장을 끕니다
      '<button type="button" class="link-btn" id="syncToggle">' + (x.enabled ? '서버 저장 끄기 (이 기기만)' : '서버 저장 켜기 (이 기기만)') + '</button></section>';
  }

  // 내 정보: 근무 정보 · 근무표 · 근무 종료 · 로그아웃 (탭 화면 앱바 오른쪽 사람 모양 버튼으로 엽니다)
  screens.me = function () {
    var st = S(), u = me(), sh = st.shift;
    var planned = sh ? staff(sh.plannedStaffId) : null;
    setTitle('내 정보', true);
    var from = lastMain;
    backOverride = function () { go(from); };
    chrome({ fab: false });
    var canEnd = st.journal && st.journal.confirmedAt;
    app.innerHTML =
      '<section class="card"><p class="sec-title">' + esc(u.name) + ' <span class="muted small">' + esc(u.dept + ' · ' + u.grade) + '</span></p>' +
      (sh ? '<p class="muted">' + esc(Journal.date(sh.startedAt)) + ' · ' + esc(sh.kind) + '</p>' +
        '<p>' + (planned && planned.id === u.id ? chip('ok', '최종 근무표 당직자 확인') : chip('warn', '근무표 예정자 ' + (planned ? planned.name : '') + '와 다름 · 관리자 확인')) + '</p>' : '') +
      '<a class="btn btn-secondary btn-block" href="#/roster">' + icon('calendar') + '근무표 보기</a></section>' +
      // 근무 종료: 보고서를 확정한 뒤에만 할 수 있습니다
      (canEnd ? '<button type="button" class="btn btn-ghost btn-block" id="endBtn">근무 종료 (기록 초기화)</button>'
        : '<p class="muted small">근무 종료는 보고서를 저장한 뒤에 할 수 있습니다.</p>') +
      syncCard() +
      // 실제 AI 또는 서버 동기화를 켠 경우에만: 시연용 데모 코드 (사람별 인증이 아님). 시연 기간 출입증으로 연결됐으면 그 기한을 보이고 코드 칸은 접어 둠
      (AI.mode() === 'live' || Store.sync.enabled() ? (function () {
        var pc = AI.passcode.get(), tk = isTicket(pc);
        var field = '<label class="field"><span>데모 코드</span><input id="aiPass" type="password" autocomplete="off" value="' + (tk ? '' : esc(pc)) + '" placeholder="팀에서 받은 코드"></label>' +
          '<button type="button" class="btn btn-secondary btn-block" id="aiPassSave">코드 저장</button>';
        return '<section class="card">' + (tk
          ? '<p class="sec-title">서버 · AI 연결</p><p class="muted small">시연 기간 로그인으로 연결되어 있습니다 (' + esc(ticketEnd(pc)) + '까지). 기간이 지나면 데모 코드가 있어야 연결됩니다.</p><details class="me-code"><summary>데모 코드 넣기</summary>' + field + '</details>'
          : field + '<p class="muted small">이 기기에만 저장됩니다. 실제 AI와 서버 저장에 함께 씁니다. 시연 기간에는 이름 · 생년월일 로그인만으로 연결되고, 그 밖에는 이 코드가 있어야 합니다. 코드가 없거나 틀리면 AI는 쓸 수 없고(직접 입력), 기록은 이 기기에만 저장됩니다.</p>') + '</section>';
      })() : '') +
      '<button type="button" class="btn btn-primary btn-block btn-big" id="meLogout">로그아웃</button>' +
      '<p class="muted small">로그아웃해도 오늘 기록은 이 기기에 남고, 다시 로그인하면 이어서 씁니다.</p>' +
      '<div class="footer-actions"><button type="button" class="link-btn" id="meReset">데이터 초기화</button></div>';
    if ($('#aiPassSave')) $('#aiPassSave').addEventListener('click', function () {
      toast(AI.passcode.set($('#aiPass').value.trim()) ? '접근 코드를 저장했습니다.' : '저장하지 못했습니다. 다시 시도해 주세요.');
      Store.sync.now();
    });
    if ($('#syncToggle')) $('#syncToggle').addEventListener('click', function () {
      Store.sync.setEnabled(!Store.sync.enabled());
      toast(Store.sync.enabled() ? '서버 저장을 켰습니다.' : '서버 저장을 껐습니다. 이 기기에만 저장합니다.');
      render();
    });
    $('#meLogout').addEventListener('click', function () { if (!Store.logout()) { toast('로그아웃하지 못했습니다. 다시 시도해 주세요.'); return; } go('#/login'); });
    if ($('#endBtn')) armed($('#endBtn'), '모든 기록이 지워집니다 · 한 번 더 누르세요', function () {
      if (!Store.endShift()) { toast('근무를 종료하지 못했습니다. 저장 공간을 확인한 뒤 다시 시도해 주세요. 기록은 그대로입니다.'); return; }
      var sx = Store.sync.status();
      toast(sx.enabled && sx.pending ? '근무를 종료했습니다. 서버로 아직 안 간 기록 ' + sx.pending + '건은 연결되면 보냅니다.' : '근무를 종료했습니다. 수고하셨습니다.');
      go('#/login');
    });
    armed($('#meReset'), '한 번 더 누르면 모든 기록이 지워집니다', function () {
      if (!Store.reset()) { toast('이 기기의 기록을 지우지 못해 초기화하지 않았습니다. 서버 기록도 그대로입니다.'); return; }
      toast('데이터를 초기화했습니다.'); go('#/login');
    });
  };

  // 순찰: 시작 전에는 큰 원형 '순찰 시작', 순찰 중에는 '순찰 지도 보기' · 'QR 스캔' · '장소 직접 고르기'
  screens.patrol = function () {
    var st = S();
    var cur = Store.curRound();
    var u = me();
    var planned = staff(st.shift.plannedStaffId);
    chrome({ tabs: true });

    if (cur && cur.n >= 2) {
      // 2~4회차: 장소 QR 없이 특이사항만 촬영하고, 당직실 QR로 마칩니다
      setTitle(cur.n + '회차 순찰 중', false);
      chrome({ meta: '<span class="ab-meta"><strong class="ab-time num">' + T(cur.startedAt) + '</strong> 시작</span>' });
      var shots = st.incidents.filter(function (i) { return i.round === cur.n; }).length;
      app.innerHTML =
        '<div class="go">' +
        '<a class="big-act big-bad go-qr" href="#/new?round=' + cur.n + '">' + icon('camera') + '<span>특이사항 촬영</span><span class="big-sub">이상이 있을 때만 찍습니다' + (shots ? ' · 지금까지 ' + shots + '건' : '') + '</span></a>' +
        '<a class="big-act big-qr go-pick" href="#/scan?end=1">' + icon('home') + '<span>당직실 QR로 마치기</span><span class="big-sub">찍는 순간 종료 시각이 기록됩니다</span></a>' +
        '</div>' +
        '<div class="go-links"><a class="link-btn" href="#/round/' + cur.n + '">이번 회차 기록</a><a class="link-btn" href="#/map">순찰 지도</a></div>';
      return;
    }
    if (cur) {
      setTitle(cur.n + '회차 순찰 중', false);
      // 1회차는 모든 장소를 점검하면 '1회차 마침 확인' 화면(#/end1)에서 [1회차 마치기]로 끝냅니다
      // 점검표를 저장하지 않은 구역이 있으면 마침 화면으로 가지 않습니다 (roomStats가 그 구역을 남은 구역으로 셈)
      if (!roomStats(cur).leftZones.length) { go('#/end1'); return; }
      // 머리줄은 실 단위(점검한 실 / 전체 실), 지도 카드는 '남은 실 · 조치중'.
      var rs1 = roomStats(cur);
      chrome({ meta: counter(rs1.done, rs1.total, '실') });
      app.innerHTML =
        '<div class="go go-r1">' +
        '<a class="map-card" href="#/map"><span class="map-card-ic" aria-hidden="true">' + icon('map') + '</span>' +
        '<span class="map-card-t"><strong>순찰 지도 보기</strong><span>남은 실 <b class="c-lamp">' + rs1.left + '</b> · 조치중 <b class="c-bad">' + rs1.act + '</b></span></span>' +
        '<span class="map-card-go" aria-hidden="true">›</span></a>' +
        '<a class="big-act big-qr go-qr go-qr-solo" href="#/scan">' + icon('qr') + '<span>QR 스캔</span></a>' +
        '</div>' +
        // 순찰 중 화면은 지도와 QR 스캔만 둡니다. 이상은 보안점검 화면('이상 있음')에서 등록합니다.
        (planned.id === u.id ? '' : '<p>' + chip('warn', '근무표 예정자 ' + planned.name + '와 다름 · 관리자 확인') + '</p>');
      return;
    }

    setTitle('순찰', false);
    chrome({ meta: '<span class="ab-meta">' + esc(u.name) + ' · ' + esc(st.shift.kind) + '</span>' });
    var doneN = st.rounds.length;
    app.innerHTML =
      '<div class="start-wrap' + (st.rounds.length ? ' has-log' : '') + '">' +   // 회차 기록 카드가 [전체] · 도우미 버튼에 가리지 않게 높이를 줄임
      '<p class="start-count' + (doneN < D.patrolRounds ? ' is-up' : '') + '">오늘 순찰 <b>' + doneN + '</b> / ' + D.patrolRounds + '회</p>' +
      (doneN < D.patrolRounds
        ? '<button type="button" class="start-circle" id="startRound"><span class="sc-n">' + (doneN + 1) + '회차</span><span class="sc-t">순찰 시작</span></button>' +
          // 안내는 물결 애니메이션과 겹치지 않게 원 아래로 띄웁니다
          (doneN === 0 ? '<p class="start-note">1회차 순찰 시에는<br>각 실의 <b>보안점검표</b>를 작성해 주십시오.</p>' : '<p class="start-note">누르는 순간 시작 시각이 기록됩니다.<br>특이사항만 촬영하고, 당직실 QR을 찍으면 끝납니다.</p>')
        : '<p class="notice ok">오늘 ' + D.patrolRounds + '회 순찰을 모두 마쳤습니다.</p>') +
      // 근무표 예정자와 다르면 안내 (물결과 겹치지 않게 원 아래에 둡니다)
      (planned.id === u.id ? '' : '<p>' + chip('warn', '근무표 예정자 ' + planned.name + '와 다름 · 관리자 확인') + '</p>') +
      '</div>' +
      (st.rounds.length ? '<details class="card"><summary><strong>회차 기록 보기</strong></summary><ul class="list">' + st.rounds.map(function (x) {
        // 같은 장소를 다시 찍었으면 마지막 결과만 셉니다 (회차 기록 화면과 같게)
        var lvx = Store.lastVisits(x), bad2 = lvx.filter(function (v) { return v.result === 'issue'; }).length;
        return '<li><a class="list-item" href="#/round/' + x.n + '"><span><strong>' + x.n + '회차</strong><span class="muted small block">' + T(x.startedAt) + '~' + T(x.endedAt) + ' · ' + lvx.length + '곳 점검</span></span>' +
          '<span class="chips">' + (bad2 ? chip('bad', '이상 ' + bad2) : chip('ok', '이상 없음')) + '</span></a></li>';
      }).join('') + '</ul><a class="link-btn" href="#/map">순찰 지도 보기</a></details>' : '');
    var sr = $('#startRound');
    if (sr) sr.addEventListener('click', function () { Store.startRound(); toast(Store.curRound().n + '회차 순찰을 시작했습니다.'); render(); });
  };

  // 순찰 지도: 층 탭 → 층별 평면도에 구역 상태(정상 · 조치중 · 해결 · 점검 전 · 비대상)를 칠합니다.
  // 평면도 배치는 시연용 가상 배치입니다(구역 단위).
  // 이상 구역을 '조치중'(연결 특이사항 미완료)과 '해결'(완료)로 나누고, 누르기 전에 확인 창을 띄웁니다.
  //   점검 전 구역(회차 중) → 'QR 없이 직접 점검할까요?' → 예: 직접 선택, 조치중 구역 → 그 특이사항 화면, 해결 구역은 눌러도 반응 없음.
  var mapFloor = null; // 마지막으로 본 층 (화면 사이에서만 유지)
  // 지도 보기: 'flat'(칸 평면도, 기본) · '3d'(대각선 3D). 고른 쪽을 이 기기에 기억(저장 못 해도 동작)
  var mapEnter = false;   // 평면 → 3D로 바꾼 직후 한 번만 기울어지며 들어옴
  var mapView = (function () { try { return localStorage.getItem('dangjikon:mapview') === '3d' ? '3d' : 'flat'; } catch (e) { return 'flat'; } })();   // 기본은 평면(3D를 고르면 이 기기에 기억)
  // 층 키: 'n층'이면 'n', 층이 없으면 장소 이름(예: '별관'). 지도 탭은 숫자 층 먼저, 이름 층은 뒤 (js/floorplan.js)
  function floorOf(l) { return FloorPlan.floorKey(l.place); }
  var floorLabel = FloorPlan.floorLabel, floorSort = FloorPlan.floorSort;
  // 층 평면도: 관리자가 칠해 저장한 것(floorPlanEdits) → 관리자가 정한 기본 평면도(floorPlanDefaults) → 앱 기본값(js/data.js floorPlans) → 없으면 null
  function floorPlanOf(k) {
    var e = D.floorPlanEdits && D.floorPlanEdits[k], d = D.floorPlanDefaults && D.floorPlanDefaults[k];
    return FloorPlan.cells(e) || FloorPlan.cells(d) || FloorPlan.cells(D.floorPlans && D.floorPlans[k]);
  }
  // 안전시설 표시: 관리자가 저장한 그 층 표시(floorMarks, 빈 목록 = 없음) → 앱 기본값(js/data.js floorMarkDefaults)
  function floorMarksOf(k) {
    var m = D.floorMarks && D.floorMarks[k];
    return FloorPlan.marks(m !== undefined ? m : D.floorMarkDefaults && D.floorMarkDefaults[k]);
  }
  screens.map = function (p, query) {
    var gen0 = screenGen;
    var from = query && query.from && /^#\/(check\/|end1$)/.test(query.from) ? query.from : '';
    var st = S();
    var cur = Store.curRound();
    var r = cur || st.rounds[st.rounds.length - 1];
    function lastVisit(locId) { var vs = r ? Store.liveVisits(r).filter(function (v) { return v.locId === locId; }) : []; return vs[vs.length - 1]; }
    // 1회차 보안점검표를 '전체 정상'으로 저장한 구역은 다음 스캔 전이어도 정상으로 보입니다
    function zs(l) { var s = zoneState(r, l.id), v = lastVisit(l.id); return s === 'now' && v && v.checklist ? 'ok' : s; }
    var floors = {};
    D.locations.forEach(function (l) { var f = floorOf(l); (floors[f] = floors[f] || []).push(l); });
    var keys = Object.keys(floors).sort(floorSort);
    // 현재 위치: 이번 회차에서 마지막으로 찍은(고른) 장소
    var lastAll = r ? Store.liveVisits(r).slice(-1)[0] : null;
    var here = lastAll ? D.locations.find(function (l) { return l.id === lastAll.locId; }) : null;
    if (mapFloor === null || keys.indexOf(mapFloor) < 0) mapFloor = here ? floorOf(here) : keys[0];
    setTitle('순찰 지도', true);
    backOverride = function () { go(from || '#/patrol'); };
    if (r && r.n === 1) {
      // 1회차: 머리줄에 남은 실(노란 동그라미)과 점검한 실 / 전체 실
      var rs = roomStats(r);
      chrome({ fab: false, meta: '<span class="ab-rooms" role="status" aria-label="' + esc('남은 실 ' + rs.left + '곳, ' + rs.done + ' / ' + rs.total + '실 완료') + '">' +
        '<b class="ab-rooms-n num">' + rs.left + '</b><span class="ab-rooms-t"><b>실 남음</b><small class="num">' + rs.done + ' / ' + rs.total + ' 완료</small></span></span>' });
    } else {
      var seen = D.locations.filter(function (l) { return zs(l) !== 'todo'; }).length;
      chrome({ fab: false, meta: counter(seen, D.locations.length, '곳') });
    }

    // 실 상태: off(보호구역 · 제외) · todo · now · ok · act(이상 · 조치중) · fix(이상 · 해결)
    //   1회차는 마지막 보안점검표의 실별 결과(이상이면 그 실만 조치중/해결), 실별 결과가 없으면 구역 상태를 그 구역 실 모두에 씁니다.
    //   2~4회차는 실별 기록이 없어 구역 상태로 칠합니다.
    function roomState(l, rm, zst) {   // 1회차는 실마다(실별 점검), 2~4회차는 구역 상태
      if (r && r.n === 1) return roomStateR(r, l, rm);
      return rm.restricted ? 'off' : zst;
    }
    function floorRooms(k) {   // 층의 점검 대상 실 수 · 끝난 실 · 조치중 실
      var o = { total: 0, done: 0, act: 0 };
      floors[k].forEach(function (l) { var z = zs(l); roomsOf(l).forEach(function (rm) { var x = roomState(l, rm, z); if (x === 'off') return; o.total++; if (x !== 'todo' && x !== 'now') o.done++; if (x === 'act') o.act++; }); });
      return o;
    }

    // 평면도: 관리자가 칠한 칸 그대로(js/floorplan.js). 점검 실 칸은 점검 결과 색, 기타 실(병실 등)은 '점검 안 함', 복도 쪽 벽에 문.
    //   구역 · 실이 지워졌거나 이름이 바뀐 칸은 기타 실처럼 회색으로 보입니다. 지도에 안 칠한 점검 실은 지도 아래 목록으로.
    var STATE_T = { off: '제외', act: '조치중', fix: '해결', ok: '정상', now: '지금 점검 중', todo: '점검 전' };
    function roomRef(info) {   // 점검 실 칸 → { l, rm } (없으면 null)
      if (info.kind !== 'room') return null;
      var l = loc(info.locId), rm = l ? roomsOf(l).filter(function (x) { return x.name === info.room; })[0] : null;
      return l && rm ? { l: l, rm: rm } : null;
    }
    function pickable(cs) { var redoOk = (cs === 'ok' || cs === 'fix') && cur && cur.n === 1 && r === cur; return cs !== 'off' && ((cur && (cs === 'todo' || cs === 'now')) || (r && cs === 'act') || redoOk); }   // 해결된 실도 눌러 이상 하나 더
    function deco(v, info) {
      var ref = roomRef(info);
      if (!ref) {
        if (info.kind === 'room' || info.kind === 'other') return { cls: 'fps-other', sub: /복도/.test(info.name) ? '' : '점검 안 함' };
        return {};
      }
      var cs = roomState(ref.l, ref.rm, zs(ref.l)), pick = pickable(cs);
      var aria = ref.l.name + ' ' + ref.rm.name + ', ' + STATE_T[cs] + (pick ? (cs === 'act' ? ', 눌러서 조치 화면 열기' : cs === 'ok' ? ', 눌러서 다시 점검' : ', 눌러서 점검') : '');
      return { cls: 'fps-' + cs + (pick ? ' pm2-z' : ''), tag: pick ? 'button' : 'div', sub: STATE_T[cs], lcls: 'fpl-' + cs,
        attrs: (pick ? ' data-loc="' + ref.l.id + '" data-s="' + (cs === 'now' ? 'todo' : cs) + '" data-room="' + esc(ref.rm.name) + '" aria-haspopup="dialog"' : ' role="img"') +
          ' aria-label="' + esc(aria) + '" title="' + esc(ref.l.name + ' · ' + ref.rm.name) + '"' };
    }
    // 이 층 구역의 점검 실 중 평면도에 안 칠한 것
    function unplaced(k, g) {
      var on = {}; if (g) g.forEach(function (row) { row.forEach(function (v) { on[v] = 1; }); });
      var out = [];
      floors[k].forEach(function (l) { roomsOf(l).forEach(function (rm) { if (!on[FloorPlan.roomVal(l.id, rm.name)]) out.push({ l: l, rm: rm }); }); });
      return out;
    }
    function pickZone(locId, s, room) {
      var l = loc(locId);
      if (!l) return;
      // 1회차 실별 점검: 실을 누르면 그 층 보안점검 화면에서 그 실로 바로 갑니다
      function toCheck() {
        var c = Store.curRound();
        if (!c) { go('#/patrol'); return; }
        if (c.n === 1 && room) go('#/check/' + locId + '?via=' + encodeURIComponent('직접 선택') + '&room=' + encodeURIComponent(room) + '&one=1');
        else handleVisit(locId, '직접 선택');
      }
      if (s === 'todo') {
        askBox({ where: l.place && l.place !== l.name ? l.place + ' · ' + l.name : l.name, name: room || l.name, q: room ? '이 실을 점검합니까? QR 없이 보안점검으로 갑니다.' : 'QR 없이 ' + l.name + josaEul(l.name) + ' 직접 점검할까요?', yes: toCheck });
        return;
      }
      if (s === 'ok') {   // 정상으로 점검한 실: 잘못 눌렀으면 다시 점검 (앞 기록은 남고 새 결과가 마지막 결과)
        askBox({ where: l.place + ' · 정상', name: room || l.name, q: room ? '정상으로 점검을 마친 실입니다. 다시 점검하시겠습니까?' : '정상으로 점검을 마친 구역입니다. 다시 점검하시겠습니까?', noLabel: '취소', yesLabel: '다시 점검', yes: toCheck });
        return;
      }
      // 조치중: 연결된 특이사항 화면으로. 아직 기록 전이면(‘이상 있음’만 누름) 사진·내용 남기기 화면으로
      // 1회차 실별 점검: 그 실을 이상으로 적은 방문 · 그 실의 특이사항
      var rc = r && r.n === 1 && room ? roomChecks(r, locId)[room] : null;
      var inc = rc ? roomOpenInc(rc) : issueInc(r, locId);
      var what = rc ? room + ' 불량' : l.name + ' 이상';
      // 아직 특이사항을 남기지 않은 1회차 '이상'은 잘못 눌렀을 수 있으므로 '다시 점검'도 둡니다
      // (앞 기록은 고치지 않고 새 점검 기록을 더함 — 마지막 결과가 그 실의 결과)
      // 특이사항이 있는 이상 실(조치중 · 해결): 같은 실에 이상을 하나 더 등록 (특이사항이 따로 생기고 보안점검표 이상 칸은 합침)
      var more = inc && rc && cur && cur.n === 1 && r === cur
        ? { label: '+ 이 실 불량 추가하기', fn: function () { go('#/new/' + locId + '?check=' + encodeURIComponent(room) + '&via=' + encodeURIComponent('직접 선택') + '&one=1'); } } : null;
      var redo = !inc && cur && cur.n === 1 && r === cur
        ? { label: '잘못 눌렀어요 · 다시 점검', fn: toCheck } : more;
      var nInc = rc ? roomIncs(rc).length : 0;
      askBox({ where: l.place + (s === 'fix' ? ' · 해결' : ' · 조치중') + (nInc > 1 ? ' · 불량 ' + nInc + '건' : ''), name: inc ? incName(inc) : what, q: inc ? (inc.status === '완료' ? '해결된 특이사항입니다. 조치 화면을 열까요?' : '이 특이사항의 조치 화면을 열까요?') : '아직 기록이 없습니다. 사진 찍고 내용을 남길까요?', alt: redo, yes: function () {
        go(inc ? '#/incident/' + inc.id : '#/new/' + locId + '?round=' + r.n + '&bad=' + encodeURIComponent(what) + (rc ? '&v=' + rc.vid : ''));
      } });
    }
    // 3D 이름표가 쓰는 실 정보 (칸 값 → 이름 · 상태 · 누르면 갈 곳)
    function info3d(v, p) {
      var ref = roomRef(p);
      if (!ref) return { name: p.name, st: p.kind === 'room' || p.kind === 'other' ? 'other' : '' };
      var cs = roomState(ref.l, ref.rm, zs(ref.l)), pick = pickable(cs);
      return { name: ref.rm.name, st: cs, pick: pick ? { loc: ref.l.id, s: cs === 'now' ? 'todo' : cs, room: ref.rm.name } : null,
        aria: ref.l.name + ' ' + ref.rm.name + ', ' + STATE_T[cs] + (pick ? (cs === 'act' ? ', 눌러서 조치 화면 열기' : cs === 'ok' ? ', 눌러서 다시 점검' : ', 눌러서 점검') : '') };
    }
    function draw() {
      if (window.Map3D) Map3D.stop();
      var f = mapFloor, ls = floors[f], g = floorPlanOf(f);
      var is3d = mapView === '3d' && !!g && !!window.Map3D;
      var fr = floorRooms(f);
      var fix = ls.filter(function (l) { return zs(l) === 'fix'; }).length;
      var miss = unplaced(f, g);
      var mk = g ? floorMarksOf(f) : [];
      // 현재 위치: 마지막으로 찍은 구역의 칠한 칸들 가운데
      // 실 단위: 마지막으로 적은 실이 지도에 칠해져 있으면 그 실 칸 가운데, 아니면 그 층 칸들 가운데
      var hereRm = lastAll && lastAll.roomId ? roomById(lastAll.roomId) : null;
      var hp = here && g && floorOf(here) === f ? (hereRm && FloorPlan.centerOf(g, function (v) { var p = FloorPlan.parse(v); return p.kind === 'room' && p.locId === here.id && p.room === hereRm.rm.name; })) ||
        FloorPlan.centerOf(g, function (v) { var p = FloorPlan.parse(v); return p.kind === 'room' && p.locId === here.id; }) : null;
      // 아래 버튼: 회차 중이면 [QR 찍기] (1회차 마치기 화면에서 왔으면 그 화면으로 돌아가기)
      // 1회차 실을 모두 점검했으면 지도에서도 바로 [1회차 마치기] (QR 찍기 대신)
      var dock = from === '#/end1' ? '<a class="btn btn-primary btn-block btn-big" href="#/end1">마치기 화면으로</a>'
        : cur && cur.n === 1 && !roomStats(cur).leftZones.length ? '<a class="btn btn-primary btn-block btn-big" href="#/end1">' + cur.n + '회차 마치기</a>'
        : (cur ?'<a class="btn btn-primary btn-block btn-big pm2-qr" href="#/scan">' + icon('qr') + 'QR 찍기</a>' : '');
      app.innerHTML =
        '<div class="pm2-tabs" role="tablist" aria-label="층 선택">' + keys.map(function (k) {
          var kr = floorRooms(k);
          return '<button type="button" role="tab" class="pm2-tab" data-f="' + esc(k) + '" aria-selected="' + (k === f) + '"><b class="num">' + esc(floorLabel(k)) + '</b>' +
            '<span class="' + (kr.act ? 'is-bad' : '') + '">' + (kr.act ? '조치중 ' + kr.act : kr.done + '/' + kr.total) + '</span></button>';
        }).join('') + '</div>' +
        '<div class="pm2-cap"><strong>' + esc(floorLabel(f, true)) + esc(ls.map(function (l) { return l.name.replace(/ 구역$/, ''); }).filter(function (n) { return n !== floorLabel(f, true); }).map(function (n) { return ' · ' + n; }).join('')) + '</strong><span>' + fr.done + ' / ' + fr.total + '실' + (fr.act ? ' · 조치중 ' + fr.act : '') + (fix ? ' · 해결 ' + fix + '곳' : '') + '</span></div>' +
        (g ? '<div class="m3d-bar"><div class="m3d-seg" role="group" aria-label="지도 보기"><button type="button" data-view="flat" aria-pressed="' + !is3d + '">평면</button><button type="button" data-view="3d" aria-pressed="' + is3d + '">3D</button></div>' +
          (is3d ? '<div class="m3d-rot"><button type="button" data-rot="-1" aria-label="왼쪽으로 돌리기">↺</button><button type="button" data-rot="1" aria-label="오른쪽으로 돌리기">↻</button></div>' : '') + '</div>' : '') +
        (g && is3d ? '<div class="m3d" id="m3d"><div class="m3d-host"></div><div class="m3d-layer"></div><p class="m3d-wait">3D 지도를 그리는 중…</p></div><p class="m3d-guide" id="m3dGuide" hidden></p>' :
        g ? FloorPlan.render(g, deco, { extra: FloorPlan.marksHtml(mk) + (hp ? '<span class="fp-here' + (hp.x > 55 ? ' is-right' : '') + '" style="left:' + hp.x + '%;top:' + hp.y + '%"><i></i>현재 위치</span>' : '') })
          : '<p class="notice">이 층 평면도가 아직 없습니다. 관리자 페이지 \'설정 › 순찰 › 평면도 · 안전시설\'에서 칠하면 지도로 보입니다.</p>') +
        (miss.length ? '<div class="fp-miss"><p>' + (g ? '지도에 없는 실 ' : '이 층 실 ') + miss.length + '</p><div>' + miss.map(function (m) {
          var cs = roomState(m.l, m.rm, zs(m.l)), pick = pickable(cs);
          return '<' + (pick ? 'button type="button"' : 'span') + ' class="fp-chip fps-' + cs + (pick ? ' pm2-z' : '') + '"' + (pick ? ' data-loc="' + m.l.id + '" data-s="' + (cs === 'now' ? 'todo' : cs) + '" data-room="' + esc(m.rm.name) + '" aria-haspopup="dialog"' : '') + '>' + esc(m.rm.name) + ' <small>' + STATE_T[cs] + '</small></' + (pick ? 'button' : 'span') + '>';
        }).join('') + '</div></div>' : '') +
        '<div class="pm2-scale" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 2l6 19-6-5-6 5z"/></svg>N<span class="pm2-bar"></span>5m</div>' +
        '<div class="pm2-legend"><span><i class="lg2-ok"></i>정상</span><span><i class="lg2-bad"></i>조치중</span><span><i class="lg2-fix"></i>해결</span><span><i class="lg2-todo"></i>점검 전</span><span><i class="lg2-off"></i>제외</span>' + FloorPlan.marksLegend(mk) + '</div>' +
        (dock ? '<div class="dock">' + dock + '</div>' : '');
      layoutDock();
      $all('.pm2-tab').forEach(function (b) { b.addEventListener('click', function () { mapFloor = b.dataset.f; draw(); }); });
      $all('button.pm2-z').forEach(function (b) { b.addEventListener('click', function () { pickZone(b.dataset.loc, b.dataset.s, b.dataset.room); }); });
      $all('[data-view]').forEach(function (b) { b.addEventListener('click', function () {
        var to = b.dataset.view; if (to === mapView) return;
        try { localStorage.setItem('dangjikon:mapview', to); } catch (e) { /* 기억 못 해도 이번 화면은 바뀜 */ }
        // 평면 → 3D는 평면 모습에서 기울어지며 들어오고, 3D → 평면은 펴진 뒤 바뀜
        if (to === '3d') { mapView = to; mapEnter = true; draw(); }
        else Map3D.flatten(function () { if (!stillHere(gen0)) return; mapView = to; draw(); });
      }); });
      $all('[data-rot]').forEach(function (b) { b.addEventListener('click', function () { Map3D.rotate(+b.dataset.rot); }); });
      if (is3d) {
        var box3 = $('#m3d');
        Map3D.show(box3.querySelector('.m3d-host'), box3.querySelector('.m3d-layer'), {
          grid: g, here: here && floorOf(here) === f ? here.id : null, info: info3d, marks: mk,
          enter: mapEnter,
          onPick: function (pk) { pickZone(pk.loc, pk.s, pk.room); },
          onFail: function (msg) { toast(msg + ' 평면 지도로 봅니다.'); mapView = 'flat'; draw(); },
          onRoute: function (rt) {
            var w = box3.querySelector('.m3d-wait'); if (w) w.remove();
            var gd = $('#m3dGuide'); if (!gd) return;
            gd.hidden = !rt;
            if (rt) gd.innerHTML = '<b>다음 점검 · ' + esc(rt.name) + '</b><span>마지막으로 찍은 곳에서 복도 따라 약 ' + rt.meters + 'm</span>';
          }
        });
        mapEnter = false;
      }
    }
    draw();
  };

  screens.scan = function (p, query) {
    var endMode = !!(query && query.end === '1');
    setTitle('QR 스캔', true);
    chrome({ bar: false, theme: 'black', tabs: false, fab: false });
    var cur = Store.curRound();
    app.innerHTML =
      '<div class="scan-screen"><button type="button" class="cam-close scan-close" id="camClose" aria-label="닫기">✕</button>' +
      '<div class="scanner" id="scanner"><video id="video" playsinline muted></video><div class="scan-frame" aria-hidden="true"></div></div>' +
      '<p class="scan-guide">장소 QR을 네모 안에 맞추세요' + (cur ? ' · ' + cur.n + '회차' : '') + '</p>' +
      '<p class="scan-status" id="scanStatus" role="status" aria-live="polite">카메라를 켜는 중입니다…</p>' +
      // 장소 고르기 창 대신 순찰 지도로 가서 구역을 눌러 직접 고릅니다
      (endMode ? '<button type="button" class="scan-pick" id="endManual">QR이 안 되면 지금 시각으로 마치기</button>'
        : '<a class="scan-pick" id="pickBtn" href="#/map">' + icon('map') + '<span>QR이 안 되면 지도에서 장소 고르기</span></a>') +
      '</div>';
    $('#camClose').addEventListener('click', function () { go('#/patrol'); });
    if (endMode) {
      var rN = Store.curRound();
      if (!rN) { go('#/patrol'); return; }
      $('#camClose').insertAdjacentHTML('afterend', '<p class="scan-title">' + rN.n + '회차 · 순찰 마치기</p>');
      $('.scan-guide').innerHTML = '<span class="pill pill-lamp">' + icon('home') + '당직실</span><span class="block">당직실에 붙은 QR을 찍으면 ' + rN.n + '회차 순찰이 끝납니다</span>';
      armed($('#endManual'), '한 번 더 누르면 지금 시각으로 마칩니다', function () { finishRound('직접 종료'); });
    }

    var video = $('#video');
    var status = $('#scanStatus');
    var canvas = document.createElement('canvas');
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    function fail(msg) {
      $('#scanner').hidden = true;
      status.textContent = msg + (endMode ? ' 아래 버튼으로 지금 시각에 마쳐 주세요.' : ' 아래 버튼으로 지도에서 장소를 골라 주세요.');
      status.classList.add('warn');
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { fail('이 브라우저에서는 카메라를 쓸 수 없습니다. (https 주소인지 확인해 주세요.)'); return; }

    // QR 인식: 브라우저 내장 인식기(BarcodeDetector, 안드로이드 크롬 등)를 먼저 쓰고, 없거나 실패·지연되면 jsQR로 읽습니다.
    // gen: 이 화면의 번호(screenGen). 화면을 나갔다 다시 들어오면 이전 화면이 늦게 받은 카메라는 바로 끕니다.
    var gen = screenGen;
    var detector = null;
    var detecting = false;
    var myStream = null;
    function current() { return stillHere(gen); }
    function alive() { return current() && !!camera.stream && camera.stream === myStream; }
    function release(stream) {
      if (camera.stream === stream) { stopCamera(); return; }
      stream.getTracks().forEach(function (t) { t.stop(); });
    }

    qrDetector().then(function (d) {
      if (!current()) return;
      detector = d;
      if (!detector && typeof jsQR !== 'function') { fail('QR 인식 기능을 불러오지 못했습니다.'); return; }
      return navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
        .then(function (stream) {
          if (!current()) { release(stream); return; }
          if (camera.stream && camera.stream !== stream) stopCamera();
          camera.stream = stream;
          myStream = stream;
          video.srcObject = stream;
          return Promise.resolve(video.play()).then(function () {
            if (!alive()) return;
            status.textContent = 'QR코드를 찾는 중입니다…';
            tick();
          }, function () {
            release(stream);
            if (current()) fail('카메라 화면을 켤 수 없습니다.');
          });
        }, function () {
          if (current()) fail('카메라 권한이 없거나 카메라를 켤 수 없습니다.');
        });
    });

    // 읽은 글자 중 등록된 장소가 있으면 방문 처리하고 true를 돌려줍니다.
    function useCodes(texts) {
      if (!texts.length) return false;
      for (var i = 0; i < texts.length; i++) {
        if (endMode) { if (isOfficeQr(texts[i])) { finishRound('QR'); return true; } continue; }
        var pq = parseQr(texts[i]);
        if (pq) {
          if (navigator.vibrate) navigator.vibrate(80);
          stopCamera();
          handleQr(pq, 'QR');
          return true;
        }
      }
      status.textContent = endMode ? '당직실 QR이 아닙니다. 당직실에 붙은 QR을 찍어 주세요.' : '당직ON에 등록되지 않은 QR코드입니다.';
      return false;
    }

    function next() { if (alive()) camera.raf = requestAnimationFrame(tick); }

    function tick() {
      if (!alive() || detecting) return;
      if (!(video.readyState >= 2 && video.videoWidth)) { next(); return; }
      if (detector) {
        detecting = true;
        withTimeout(detector.detect(video), QR_DETECT_TIMEOUT).then(function (codes) {
          detecting = false;
          if (!alive()) return;
          if (useCodes((codes || []).map(function (c) { return c.rawValue || ''; }).filter(Boolean))) return;
          next();
        }, function () {
          // 내장 인식기가 이 기기에서 실패하거나 응답하지 않으면 jsQR로 바꾸고, 다음 스캔부터도 jsQR만 씁니다.
          detecting = false;
          detector = null;
          qrDetectorPromise = Promise.resolve(null);
          if (!alive()) return;
          if (typeof jsQR !== 'function') { stopCamera(); fail('QR 인식 기능을 쓸 수 없습니다.'); return; }
          next();
        });
        return;
      }
      var scale = Math.min(1, 640 / video.videoWidth);
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      var img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      var code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
      if (code && code.data && useCodes([code.data])) return;
      next();
    }
  };

  var QR_DETECT_TIMEOUT = 1500; // 내장 인식기가 이 시간(ms) 안에 답하지 않으면 jsQR로 바꿉니다.

  // 약속(Promise)이 ms 안에 끝나지 않으면 실패로 처리합니다.
  function withTimeout(p, ms) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject(new Error('timeout')); }, ms);
      Promise.resolve(p).then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
    });
  }

  // 브라우저 내장 QR 인식기를 한 번만 준비합니다. 지원하지 않거나 응답이 없으면 null.
  var qrDetectorPromise = null;
  function qrDetector() {
    if (!qrDetectorPromise) {
      qrDetectorPromise = Promise.resolve().then(function () {
        if (!('BarcodeDetector' in window) || typeof window.BarcodeDetector.getSupportedFormats !== 'function') return null;
        return withTimeout(window.BarcodeDetector.getSupportedFormats(), QR_DETECT_TIMEOUT).then(function (formats) {
          return formats && formats.indexOf('qr_code') >= 0 ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null;
        });
      }).catch(function () { return null; });
    }
    return qrDetectorPromise;
  }

  // 실 QR 주소(…#/room/r101?via=qr)를 폰 카메라 앱으로 연 경우: 그 실 점검으로
  screens.room = function (rid, query) { handleRoomVisit(rid, query && query.via ? query.via : 'QR'); };

  // QR 주소로 바로 들어온 경우 + 1회차 보안점검
  screens.check = function (id, query) {
    var l = loc(id);
    if (!l) { screens.notFound(); return; }
    var via = isQrVia(query.via) ? 'QR' : (query.via || 'QR');
    var cur = Store.curRound();
    if (!cur || cur.n !== 1 || !query.via) {
      // QR 주소로 직접 열린 경우: 순찰 기록 흐름으로 넘깁니다.
      if (!query.via) { handleVisit(id, 'QR'); return; }
      handleVisit(id, via); return;
    }
    setTitle('보안점검', true);
    chrome({ fab: false, menu: false });   // 실 버튼이 [전체] · 도우미 버튼에 가리지 않게
    if (isQrVia(via)) gpsStart(id);   // QR 주소로 바로 열린 1회차도 위치 기록
    // 실별 점검: 구역(층)을 통째로 고르지 않고 실마다 [정상] / [이상]을 누릅니다. 누를 때마다 그 실 기록이 저장됩니다.
    //   이상 실은 그 자리에서 [사진 찍고 기록] → 특이사항이 그 실에 연결. 잘못 눌렀으면 [다시]로 새 결과를 더함(앞 기록은 남음).
    //   이상 항목(점검 칸) · 초과근무자는 [자세히 입력]의 보안점검표에서 한 번에 (지금까지 적은 실 결과가 채워져 열림)
    var rs = roomsOf(l), nRooms = roomN(l), focus = query.room || '', redo = {};
    // 실 QR(또는 지도에서 고른 실)로 열면 그 실 하나만: 실 이름이 큰 카드 · [정상] [이상] · 초과근무자 → 다음 실 QR
    var oneRm = focus ? rs.filter(function (x) { return x.name === focus && !x.restricted; })[0] : null;
    if (!oneRm) { toFloorMap(l.id); return; }   // 실 목록(한 층 한꺼번에) 화면은 없음 — 실 하나만
    // 실 QR을 찍은 시각 (이 화면을 QR로 열었을 때만). 그 실을 적을 때 qrAt으로 남겨 보안점검표 '점검시간'에 씀
    var qa = Number(query.qa) || 0, qrAt = qa && Math.abs(Date.now() - qa) < 3 * 3600000 ? new Date(qa).toISOString() : null;
    var STT = { ok: '정상', act: '조치중', fix: '해결' };
    // 실 하나 점검: [정상] · [이상]을 크게, 아래 초과근무자 − N명 + 와 사람 수만큼 이름 칸(10자)
    //   → 보안점검표 초과근무자 · 일지 특근자현황. [정상]은 바로 저장, [이상]은 사진 화면으로(지금과 같음)
    var otNames = null;   // 실 하나 화면의 초과근무자 이름 (null이면 아직 안 읽음)
    function oneCardHtml(rm, i) {
      var x = roomChecks(Store.curRound(), l.id)[rm.name];
      if (otNames === null) {   // 다시 점검이면 앞 기록의 이름 · 인원으로 시작
        otNames = x && x.overtimeNames && x.overtimeNames.length ? x.overtimeNames.slice() : [];
        for (var q = otNames.length; q < Math.min(20, (x && x.overtime) || 0); q++) otNames.push('');
      }
      return '<section class="ck-big" aria-label="' + esc(rm.name + ' 점검 결과') + '"><p class="ck-big-k">점검 결과</p>' +
        '<div class="ck-big-two"><button type="button" class="ck-ok ck-big-ok" data-i="' + i + '"><span aria-hidden="true">✓</span>정상</button>' +
        '<button type="button" class="ck-bad ck-big-bad" data-i="' + i + '"><span aria-hidden="true">!</span>불량</button></div>' +
        '<div class="ck-ot2"><div class="ck-ot2-h"><span>초과근무자</span><span class="ck-ot2-step">' +
          '<button type="button" id="otDec" aria-label="초과근무자 한 명 줄이기"' + (otNames.length ? '' : ' disabled') + '>−</button>' +
          '<b class="num">' + otNames.length + '명</b>' +
          '<button type="button" id="otInc" aria-label="초과근무자 한 명 늘리기"' + (otNames.length >= 20 ? ' disabled' : '') + '>+</button></span></div>' +
        (otNames.length ? '<div class="ck-ot2-list">' + otNames.map(function (v, k) {
          return '<label><span class="num">' + (k + 1) + '</span><input type="text" class="ck-otn" data-k="' + k + '" value="' + esc(v) + '" maxlength="10" placeholder="이름 (예: 홍길동)" aria-label="초과근무자 ' + (k + 1) + ' 이름" autocomplete="off"></label>';
        }).join('') + '</div>' : '') +
        '</div></section>';
    }
    function rowHtml(rm, i) {
      if (rm.restricted) return '<li class="ck-r is-off"><span class="ck-rn">' + esc(rm.name) + '</span><span class="small muted">보호(통제)구역 · 점검 제외</span></li>';
      var cur2 = Store.curRound(), st1 = roomStateR(cur2, l, rm), x = roomChecks(cur2, l.id)[rm.name], incs = x ? roomIncs(x) : [], inc = incs[0] || null;
      var open = st1 === 'todo' || st1 === 'now' || redo[rm.name];
      var foc = rm.name === focus ? ' is-focus' : '';
      if (open) {
        // 실 카드: 실 이름 · 큰 [정상] [이상] · 초과근무자 (누를 때 같이 저장). [이상]은 바로 카메라 → AI가 점검 칸 5개 중 하나로 분류
        return '<li class="ck-r ck-card' + foc + '" data-room="' + esc(rm.name) + '"><span class="ck-rn">' + esc(rm.name) + '</span>' +
          '<span class="ck-two"><button type="button" class="ck-ok" data-i="' + i + '">정상</button><button type="button" class="ck-bad" data-i="' + i + '">불량</button></span>' +
          '<label class="room-ot small">초과근무자 <input type="number" inputmode="numeric" min="0" max="99" class="ck-ot" data-i="' + i + '" value="' + (x && x.overtime ? x.overtime : '') + '" aria-label="' + esc(rm.name) + ' 초과근무자 수"> 명</label></li>';
      }
      var side = st1 === 'act' && !inc
        ? '<a class="ck-rec" href="#/new/' + esc(id) + '?bad=' + encodeURIComponent(rm.name + ' 불량') + (x ? '&v=' + esc(x.vid) : '') + '">사진 찍고 기록</a>'
        : incs.map(function (i2) { return '<a class="ck-inc" href="#/incident/' + i2.id + '">#' + i2.no + ' 보기</a>'; }).join('') +
          // 같은 실에 문제가 또 있으면 이상 하나 더 (특이사항이 따로 생김)
          (incs.length && x.result === 'bad' && cur2 && cur2.n === 1 ? '<a class="ck-inc ck-more" href="#/new/' + esc(id) + '?check=' + encodeURIComponent(rm.name) + '&via=' + encodeURIComponent(via) + (oneRm ? '&one=1' + (qa ? '&qa=' + qa : '') : '') + '">+ 불량 추가</a>' : '');
      return '<li class="ck-r is-' + st1 + foc + '" data-room="' + esc(rm.name) + '"><span class="ck-rn">' + esc(rm.name) +
        '<small><span class="pill pill-' + (st1 === 'ok' ? 'ok' : st1 === 'fix' ? 'info' : 'bad') + '">' + STT[st1] + (x && x.bad && x.bad.length ? ' · ' + esc(x.bad.map(function (b) { return b.replace(/ 상태$/, ''); }).join(', ')) : '') + '</span> <span class="num">' + (x ? (x.qrAt ? 'QR ' + T(x.qrAt) : '시간 없음') : '') + '</span>' + (x && x.overtime ? ' · 초과 <span class="num">' + x.overtime + '</span>명' : '') + '</small></span>' +
        '<span class="ck-rb">' + side + (inc ? '' : '<button type="button" class="ck-again" data-i="' + i + '" aria-label="' + esc(rm.name + ' 다시 점검') + '">다시</button>') + '</span></li>';
    }
    function draw() {
      var cur2 = Store.curRound();
      var left = rs.filter(function (rm) { var s1 = roomStateR(cur2, l, rm); return s1 === 'todo' || s1 === 'now'; }).length;
      if (oneRm) {
        app.innerHTML =
          '<div class="place-card" role="group" aria-label="' + esc('점검 실 ' + oneRm.name + ', ' + l.name) + '">' +
          '<span class="place-card-t"><span class="place-card-k">점검 실</span><strong>' + esc(oneRm.name) + '</strong>' +
          '<span class="muted">' + esc(l.name) + ' · ' + (via === 'QR' ? 'QR 확인' : '직접 선택') + '</span></span></div>' +
          '<div id="ckChoice">' + (['todo', 'now'].indexOf(roomStateR(cur2, l, oneRm)) >= 0 || redo[oneRm.name] ? oneCardHtml(oneRm, rs.indexOf(oneRm)) : '<ul class="ck-list ck-one">' + rowHtml(oneRm, rs.indexOf(oneRm)) + '</ul>') +
          nextHtml() +
          '</div>';   // '실 목록 보기'는 뺌
        bind();
        layoutDock();
        return;
      }
      app.innerHTML =
        '<div class="place-card" role="group" aria-label="' + esc('점검 장소 ' + l.name + (l.place && l.place !== l.name ? ', ' + l.place : '')) + '">' +
        '<span class="place-card-t"><span class="place-card-k">점검 장소</span><strong>' + esc(l.name) + '</strong>' +
        '<span class="muted">' + (l.place && l.place !== l.name ? esc(l.place) + ' · ' : '') + (via === 'QR' ? 'QR 확인' : '직접 선택') + ' · 실 ' + nRooms + '곳' + (left ? ' · <span class="nowrap">남은 실 <b class="num">' + left + '</b></span>' : ' · 모두 점검') + '</span></span>' +
        '</div>' +   // [전체 정상]은 뺌 — 실마다 [정상] · [이상]을 눌러 점검
        '<div id="ckChoice"><div class="ck-head"><p class="check-q">실마다 점검 결과를 눌러 주세요</p></div>' +
        '<ul class="ck-list">' + rs.map(rowHtml).join('') + '</ul>' +
        nextHtml() + '</div>';
      bind();
      layoutDock();
    }
    function otOf(i) {
      if (oneRm && otNames && rs[Number(i)] === oneRm) return otNames.length;   // 실 하나 화면: 이름 칸 수 = 인원
      var el = $('.ck-ot[data-i="' + i + '"]'), n = el ? parseInt(el.value, 10) : 0; return n > 0 ? Math.min(n, 99) : 0;
    }
    function otNamesOf(rm) { return oneRm && otNames && rm === oneRm ? otNames.map(function (v) { return String(v || '').trim().slice(0, 10); }).filter(Boolean) : []; }
    function saveRoom(rm, bad, ot) {
      var row = { room: rm.name, roomId: rm.id, result: bad ? 'bad' : 'ok', bad: [] };   // 실 id
      if (ot) row.overtime = ot;
      var on = otNamesOf(rm); if (ot && on.length) row.overtimeNames = on;   // 초과근무자 이름 (보안점검표 · 일지 특근자)
      if (qrAt && oneRm && rm.id === oneRm.id) row.qrAt = qrAt;
      var vid = Store.visit(id, via, { rooms: [row], badItems: bad ? [rm.name + ' 불량'] : [] });
      if (!vid) { toast('저장하지 못했습니다. 다시 시도해 주세요.'); return; }
      gpsAttach(id);
      delete redo[rm.name]; focus = rm.name; otNames = null;
      if (bad) toast(rm.name + ' 불량으로 기록했습니다. 사진을 찍고 내용을 남겨 주세요.');
      else if (oneRm) toast(rm.name + ' 정상 · ' + hhmm() + ' 기록했습니다.');
      draw();
    }
    function bind() {
      $all('.ck-ok').forEach(function (b) { b.addEventListener('click', function () { saveRoom(rs[Number(b.dataset.i)], false, otOf(b.dataset.i)); }); });
      // [이상]: 기록은 사진 · 점검 칸을 정한 뒤 이상 등록 화면에서 (그냥 닫으면 그 실은 점검 전 그대로)
      $all('.ck-bad').forEach(function (b) { b.addEventListener('click', function () {
        var rm = rs[Number(b.dataset.i)], ot = otOf(b.dataset.i);
        otPending = ot ? { locId: id, room: rm.name, names: otNamesOf(rm) } : null;
        go('#/new/' + id + '?check=' + encodeURIComponent(rm.name) + (ot ? '&ot=' + ot : '') + '&via=' + encodeURIComponent(via) + (oneRm ? '&one=1' + (qa ? '&qa=' + qa : '') : ''));
      }); });
      $all('.ck-again').forEach(function (b) { b.addEventListener('click', function () { var rm = rs[Number(b.dataset.i)]; redo[rm.name] = true; focus = rm.name; otNames = null; draw(); }); });
      // 초과근무자 인원 −/+ · 이름 (이름은 칸에 적는 대로 담아 두고 다시 그리지 않음)
      var oi = $('#otInc'), od = $('#otDec');
      if (oi) oi.addEventListener('click', function () { if (otNames.length < 20) { otNames.push(''); draw(); var ins = $all('.ck-otn'); if (ins.length) ins[ins.length - 1].focus(); } });
      if (od) od.addEventListener('click', function () { if (otNames.length) { otNames.pop(); draw(); } });
      $all('.ck-otn').forEach(function (inp) { inp.addEventListener('input', function () { otNames[Number(inp.dataset.k)] = inp.value; }); });
      // 지도에서 누른 실(또는 방금 기록한 실)로: 화면 그리기가 맨 위로 올린 뒤에 그 실 카드를 가운데로 · [정상]에 초점
      var f = focus && $('.ck-r.is-focus');
      if (f) setTimeout(function () {
        if (!document.body.contains(f)) return;
        f.scrollIntoView({ block: 'center' });
        var b0 = f.querySelector('.ck-ok, .ck-again, a'); if (b0) b0.focus({ preventScroll: true });
      }, 0);
    }
    // 아래쪽 — 남은 실이 있으면 '미점검 실이 N개 있습니다 · 지도에서 보기 ›' + [다음 실 QR](QR 스캔), 모두 끝나면 [1회차 마치기]
    function nextHtml() {
      var cur2 = Store.curRound();
      var st2 = cur2 ? roomStats(cur2) : { left: 0, leftZones: [] };
      if (!cur2) return '';
      if (st2.leftZones.length) {
        var here = st2.leftZones.indexOf(l) >= 0;
        return '<a class="ck-leftline" href="#/map" aria-label="' + esc('미점검 실이 ' + st2.left + '개 있습니다, 지도에서 보기') + '">' +
          '<span>미점검 실이 <b class="num">' + st2.left + '</b>개 있습니다</span><span class="ck-leftline-go">지도에서 보기 ›</span></a>' +
          // 실 하나 화면은 언제나 [다음 실 QR], 층 실 목록은 이 층이 끝났을 때
          (here && !(oneRm && !redo[oneRm.name] && ['todo', 'now'].indexOf(roomStateR(cur2, l, oneRm)) < 0) ? '' : '<a class="btn btn-primary btn-block btn-big ck-nextzone" href="#/scan">' + icon('qr') + '다음 실 QR</a>');
      }
      return '<a class="btn btn-primary btn-block btn-big ck-nextzone" href="#/end1">' + cur2.n + '회차 마치기</a>';
    }
    draw();
  };

  // 1회차 보안점검을 모두 마친 화면 ('ScanEnd1'): 점검한 실 · 이상(조치중 · 해결) · 순찰 시각 → [1회차 마치기]
  // 모든 구역을 점검하면 순찰 화면이 이 화면으로 보냅니다. [1회차 마치기]는 예전 자동 종료와 같은 방식(endRound1)으로 기록하고 2회차 시작 화면으로 갑니다.
  // (뒤로 가기는 할일 화면 — 순찰 화면으로 가면 다시 이 화면으로 옵니다)
  screens.end1 = function () {
    var cur = Store.curRound();
    if (!cur || cur.n !== 1 || roomStats(cur).leftZones.length) { go('#/patrol'); return; }
    var rs = roomStats(cur);
    setTitle(cur.n + '회차 · 순찰 마치기', true);
    chrome({ tabs: false, fab: false });
    app.innerHTML =
      '<div class="end1">' +
      '<span class="done-mark end1-mark" aria-hidden="true">✓</span>' +
      '<p class="end1-t">' + cur.n + '회차 보안점검을 모두 마쳤습니다</p>' +
      '<div class="end1-card">' +
      '<div><span>점검한 실</span><b class="num">' + rs.done + ' <small>/ ' + rs.total + '</small></b></div>' +
      '<div><span>불량</span><span class="end1-pills">' + (rs.act || rs.fix
        ? (rs.act ? '<span class="pill pill-bad">조치중 ' + rs.act + '</span>' : '') + (rs.fix ? '<span class="pill pill-info">해결 ' + rs.fix + '</span>' : '')
        : '<span class="pill pill-ok">없음</span>') + '</span></div>' +
      '<div><span>순찰 시각</span><b class="num">' + T(cur.startedAt) + ' – ' + hhmm() + '</b></div>' +
      '</div>' +
      '<a class="end1-map" href="#/map?from=' + encodeURIComponent('#/end1') + '">지도에서 다시 보기 ›</a>' +
      '</div>' +
      '<div class="dock"><button type="button" class="btn btn-primary btn-block btn-big" id="end1Go">' + cur.n + '회차 마치기</button></div>';
    layoutDock();
    $('#end1Go').addEventListener('click', function () { endRound1(); });
  };

  // ---------- 현장 발견: 사진 찍기 → AI 분석 → 접수 ----------
  // 순찰 중 이상 등록(#/new/장소) 또는 순찰 외 현장 사진 접수(#/new)
  screens['new'] = function (id, query) {
    var l = id ? loc(id) : null;
    if (id && !l) { screens.notFound(); return; }
    var cur = null;
    if (l) {
      var rn = Number(query.round) || 0;
      cur = rn ? S().rounds.find(function (x) { return x.n === rn; }) : Store.curRound();
      if (!cur) { toast('순찰 중일 때 이상을 등록할 수 있습니다.'); go('#/patrol'); return; }
    } else if (query.round) {
      cur = S().rounds.find(function (x) { return x.n === Number(query.round); }) || null;
    }
    var gen = screenGen;
    var badItems = query.bad ? query.bad.split('|') : [];
    // 보안점검 [이상] (check=실 이름): 사진을 찍으면 AI가 점검 칸 5개(D.commonItems) 중 하나를 권장 → 당직자가 확정 → [접수] 때 그 실 '이상 · 칸'과 특이사항을 함께 기록
    var ckRoom = l && query.check ? query.check : '', ckOt = Math.max(0, Math.min(99, parseInt(query.ot, 10) || 0));
    var ckOtNames = otPending && l && otPending.locId === l.id && otPending.room === ckRoom ? otPending.names.slice(0, ckOt) : [];   // 초과근무자 이름
    var ckVia = query.via || '직접 선택', ckItem = '', ckTouched = false;
    var SEC_TYPE = { '최종퇴청자 보안점검': '보안·출입', '서류보관 상태': '보안·출입', '소등 상태': '전기·화재 위험', '화기단속 상태': '전기·화재 위험', '문단속 상태': '출입문 미잠금' };
    // 보안점검 [이상] 사진: 사진 분류 항목 중 보안점검표 칸이 정해진 것만 AI에 보내고, 고른 항목의 칸을 씀.
    //   칸이 정해진 항목이 하나도 없으면 예전처럼 보안점검표 칸 5개를 그대로 보냄
    function secItems() {
      var withCk = AI.photoItems().filter(function (x) { return x.check && D.commonItems.indexOf(x.check) >= 0; });
      return withCk.length ? withCk.map(function (x) { return { name: x.name, type: x.type }; }) : D.commonItems.map(function (n) { return { name: n, type: SEC_TYPE[n] || '보안·출입' }; });
    }
    function checkOfItem(name) {   // AI가 고른 항목 → 보안점검표 칸
      if (D.commonItems.indexOf(name) >= 0) return name;
      var it = AI.photoItems().filter(function (x) { return x.name === name; })[0];
      return it && it.check && D.commonItems.indexOf(it.check) >= 0 ? it.check : '';
    }
    if (ckRoom) badItems = [ckRoom + ' 불량'];
    var photos = [];
    var ai = null, analyzing = false, reqNo = 0, aiFail = '';
    // 장소 · 유형 (당직자가 고른 칸은 touched에 남아 AI가 덮어쓰지 않음)
    var v = { place: l ? l.id : '', free: '', type: '' }, touched = {};
    var sumVal = '', sumTouched = false;   // ② 요약: 당직자가 고치면 메모(memo)로 저장
    function curLoc() { return loc(v.place); }
    function closeTo() { return ckRoom ? '#/check/' + l.id + '?via=' + encodeURIComponent(ckVia) + '&room=' + encodeURIComponent(ckRoom) + '&one=1' + (query.qa ? '&qa=' + query.qa : '') : (l || cur) ? '#/patrol' : '#/incidents'; }
    var ckRm = ckRoom ? roomsOf(l).filter(function (x) { return x.name === ckRoom; })[0] : null;   // 이상 실의 실 id

    // 1) 사진 찍기: 휴대폰 카메라 화면 + 촬영 버튼 (카메라를 못 쓰면 사진 고르기)
    function shot() {
      stopCamera();
      backOverride = null;
      setTitle(ckRoom ? '불량 등록' : l ? '이상 등록' : '현장 사진 접수', true);
      chrome({ bar: false, theme: 'black', ai: false, tabs: false, fab: false }); applyChrome('new');   // 카메라 화면엔 도우미 버튼 숨김
      app.innerHTML =
        '<div class="cam">' +
        '<div class="cam-top"><button type="button" class="cam-close" id="camClose" aria-label="닫기">✕</button>' +
        '<span>' + (ckRoom ? '불량인 곳을 찍으세요' : '이상이 있는 곳을 찍으세요') + '</span></div>' +
        (!l && cur ? '<p class="cam-sub">' + cur.n + '회차 순찰 · 특이사항 촬영</p>' : '') +
        (l ? '<p class="cam-sub">' + esc(l.name) + ' · ' + cur.n + '회차' + (badItems.length ? ' · 보안점검 불량: ' + esc(badItems.join(', ')) : '') + '</p>' : '') +
        '<div class="cam-view"><video id="camVideo" playsinline muted></video><span class="cam-ph" id="camPh">카메라를 켜는 중입니다…</span></div>' +
        (photos.length ? '<div class="cam-thumbs">' + photos.map(function (p, n) { return '<img src="' + p + '" alt="찍은 사진 ' + (n + 1) + '">'; }).join('') + '<span>' + photos.length + ' / ' + MAX_PHOTOS + '장</span></div>' : '') +
        '<div class="cam-shutter-row"><button type="button" class="cam-shutter" id="shutter" aria-label="촬영"><span></span></button></div>' +
        '<div class="cam-alt"><label class="cam-link">' + icon('upload') + '<span>사진 고르기</span><input type="file" id="photoInput" accept="image/*" class="visually-hidden"></label>' +
        '<button type="button" class="cam-link" id="noPhoto">' + (photos.length ? '찍은 사진으로 분석' : '사진 없이 접수') + '</button></div>' +
        '</div>';
      $('#camClose').addEventListener('click', function () { if (photos.length) result(false); else go(closeTo()); });
      var video = $('#camVideo');
      var myStream = null;
      function alive() { return stillHere(gen) && camera.stream && camera.stream === myStream; }
      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }).then(function (stream) {
          if (!stillHere(gen) || !document.body.contains(video)) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
          stopCamera(); camera.stream = stream; myStream = stream;
          video.srcObject = stream;
          return Promise.resolve(video.play()).then(function () { if (alive()) $('#camPh').hidden = true; }, function () { stopCamera(); noCam(); });
        }, noCam);
      } else noCam();
      function noCam() { var ph = $('#camPh'); if (ph) ph.textContent = '카메라를 쓸 수 없습니다. 촬영 버튼이나 ‘사진 고르기’로 사진을 올려 주세요.'; }
      $('#shutter').addEventListener('click', function () {
        if (alive() && video.videoWidth) {
          var scale = Math.min(1, 800 / Math.max(video.videoWidth, video.videoHeight));
          var c = document.createElement('canvas');
          c.width = Math.round(video.videoWidth * scale); c.height = Math.round(video.videoHeight * scale);
          c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
          addPhoto(c.toDataURL('image/jpeg', 0.6));
        } else {
          var fi = $('#photoInput'); fi.setAttribute('capture', 'environment'); fi.click();
        }
      });
      $('#photoInput').addEventListener('change', function (e) {
        var file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!file) return;
        compressImage(file).then(addPhoto).catch(function () { toast('사진을 불러오지 못했습니다.'); });
      });
      $('#noPhoto').addEventListener('click', function () { result(photos.length > 0); });
    }
    function addPhoto(d) {
      if (!stillHere(gen)) return;
      if (photos.length >= MAX_PHOTOS) { toast('사진은 ' + MAX_PHOTOS + '장까지 첨부할 수 있습니다.'); return; }
      photos.push(d);
      result(true);
    }

    // 2) 현장 사진: ① 현장 사진 → ② AI 정리(요약 · 장소 · 유형) → [접수]
    //    분석하는 동안은 진행 표시, 실패할 때만 [AI로 다시 분석]이 보입니다. 요약 칸은 글자 수만큼 늘어납니다
    //    사진을 찍으면 AI 분석이 바로 돕니다. 당직자가 고른 칸과 고친 요약은 AI가 덮어쓰지 않습니다. 순찰 장소에서 열었으면 장소는 고정입니다.
    function result(runAi) {
      stopCamera();
      setTitle('현장 사진', true);
      chrome({ bar: true, theme: '', ai: true, tabs: true, fab: false, menu: false }); applyChrome('new');   // 접수 입력 화면엔 [전체] · 도우미 버튼 숨김(작성 칸과 겹침)
      backOverride = function () { photos = []; ai = null; shot(); };
      app.innerHTML =
        sxCard(1, '현장 사진',
          '<div class="sx-photo">' + (photos[0] ? '<img src="' + photos[0] + '" alt="찍은 사진">' + (photos.length > 1 ? '<span class="ai-photo-n">' + photos.length + '장</span>' : '') : '<span>사진 없음</span>') + '</div>' +
          (badItems.length ? '<p class="sx-bad">' + chip('bad', '보안점검 불량') + ' ' + esc(badItems.join(', ')) + '</p>' : '') +
          '<button type="button" class="sx-rec" id="retake">📷 사진 다시 찍기</button>') +
        '<button type="button" class="sx-ai" id="reAi" hidden>AI로 다시 분석 ↓</button>' +
        '<p class="error" id="aiErr" role="alert"></p>' +
        sxCard(2, 'AI 정리', (ckRoom ? '<div class="sx-ckitems" id="ckItems"></div>' : '') + '<textarea id="sum" class="sx-grow" rows="2" maxlength="300" placeholder="AI가 분석하면 요약이 들어갑니다. 직접 적어도 됩니다."></textarea><div id="pPick"></div>', { cls: 'is-ai', id: 'pRes' }) +
        '<div class="dock"><p class="error" id="incErr" role="alert"></p>' +
        '<button type="button" class="btn btn-primary btn-block btn-big" id="incSubmit">접수</button></div>';
      $('#sum').value = sumVal;
      $('#sum').addEventListener('input', function () { sumVal = this.value; sumTouched = true; $('#incErr').textContent = ''; autoGrow(this); });
      autoGrow($('#sum'));
      $('#retake').addEventListener('click', function () {
        photos = []; ai = null; aiFail = '';
        if (!sumTouched) sumVal = '';
        shot();
      });
      $('#reAi').addEventListener('click', analyze);
      $('#incSubmit').addEventListener('click', submit);
      drawCk(); drawPick(); drawState();
      if (runAi) analyze();
    }
    // 보안점검 점검 칸 고르기 (AI 권장이 먼저 골라지고, 당직자가 눌러 바꿈)
    function drawCk() {
      var el = $('#ckItems'); if (!el) return;
      el.innerHTML = '<p class="sx-ckq">' + esc(ckRoom) + ' · 불량 항목 <small>' + (ai && ai.item && !ckTouched ? 'AI 권장 · 눌러서 바꾸기' : '하나 고르기') + '</small></p>' +
        '<div class="sx-ckrow" role="radiogroup" aria-label="불량 항목">' + D.commonItems.map(function (n, k) {
          return '<button type="button" role="radio" aria-checked="' + (ckItem === n) + '" class="sx-ck' + (ckItem === n ? ' is-on' : '') + '" data-k="' + k + '">' + esc(n.replace(/ /g, '')) + '</button>';
        }).join('') + '</div>';
      $all('.sx-ck', el).forEach(function (b) { b.addEventListener('click', function () {
        ckItem = D.commonItems[Number(b.dataset.k)]; ckTouched = true;
        if (!touched.type && SEC_TYPE[ckItem]) { v.type = SEC_TYPE[ckItem]; drawPick(); }
        $('#incErr').textContent = ''; drawCk();
      }); });
    }
    function drawPick() {
      var el = $('#pPick'); if (!el) return;
      pickRow({ el: el, v: v, touched: touched, fixedPlace: !!l, onPick: function () { $('#incErr').textContent = ''; } });
    }
    function drawState() {
      var b = $('#reAi'); if (!b) return;
      b.disabled = analyzing;
      b.hidden = !analyzing && !aiFail;   // 분석 중(진행 표시) · 실패(다시 분석) 때만
      b.textContent = analyzing ? 'AI가 분석하는 중…' : 'AI로 다시 분석 ↓';
      $('#pRes').classList.toggle('is-off', analyzing);
      $('#aiErr').textContent = analyzing ? '' : aiFail;
    }
    function analyze() {
      var memo = sumTouched ? sumVal.trim() : '';
      if (!photos.length && !memo && !badItems.length) { aiFail = '사진을 찍거나 ② 칸에 내용을 적은 뒤 분석해 주세요.'; drawState(); return; }
      var my = ++reqNo;
      analyzing = true; aiFail = ''; drawState();
      AI.analyzePhoto({ photos: photos, photoCount: photos.length, memo: memo, badItems: badItems, locName: (curLoc() || {}).name || '', items: ckRoom ? secItems() : undefined })
        .then(function (r) {
          if (my !== reqNo || !stillHere(gen)) return;
          analyzing = false;
          if (r.failed) { ai = null; aiFail = aiFailText(r); drawState(); return; }
          ai = r; aiFail = '';
          // 당직자가 이미 고른 칸 · 고친 요약은 덮어쓰지 않습니다.
          if (!sumTouched) { sumVal = (r.item ? r.item + ' · ' : '') + (r.observation || ''); var s = $('#sum'); if (s) { s.value = sumVal; autoGrow(s); } }
          if (!touched.type && D.issueTypes.indexOf(r.type) >= 0) v.type = r.type;
          if (ckRoom && !ckTouched && checkOfItem(r.item)) ckItem = checkOfItem(r.item);
          drawCk(); drawPick(); drawState();
        });
    }
    function submit() {
      var err = $('#incErr');
      var memo = sumTouched ? sumVal.trim() : '';
      if (analyzing) { err.textContent = 'AI가 분석하는 중입니다. 잠시 뒤 다시 눌러 주세요.'; return; }
      if (ckRoom && !ckItem) { err.textContent = '불량 항목(점검 칸)을 하나 골라 주세요.'; var ci = $('#ckItems'); if (ci) ci.scrollIntoView({ block: 'center' }); return; }
      if (!v.type) { err.textContent = '유형을 골라 주세요.'; return; }
      if (!photos.length && !memo && !badItems.length) { err.textContent = '사진을 찍거나 ② 칸에 내용을 적어 주세요.'; return; }
      var pl = curLoc(), check = null;
      // 그 실 점검 결과 '이상 · 칸'(초과근무자 포함)과 특이사항을 한 번에 저장(하나가 안 되면 둘 다 되돌림 · 다시 눌러도 점검 기록이 겹치지 않음)
      if (ckRoom) {
        var row = { room: ckRoom, roomId: ckRm ? ckRm.id : undefined, result: 'bad', bad: [ckItem] };
        var qa2 = Number(query.qa) || 0;
        if (qa2 && Math.abs(Date.now() - qa2) < 3 * 3600000) row.qrAt = new Date(qa2).toISOString();   // 실 QR 찍은 시각
        if (ckOt) row.overtime = ckOt;
        if (ckOt && ckOtNames.length) row.overtimeNames = ckOtNames;
        check = { locId: l.id, via: ckVia, checklist: { rooms: [row], badItems: [ckRoom + ' · ' + ckItem] } };
        badItems = [ckRoom + ' · ' + ckItem];
      }
      var inc = Store.createIncident({
        source: (l || cur) ? 'patrol' : 'field', locId: pl ? pl.id : null, roomId: ckRm ? ckRm.id : null, round: cur ? cur.n : null, visitId: check ? null : (l && query && query.v) || null, type: v.type,
        placeStatus: pl ? 'registered' : 'unknown',
        photos: photos, memo: memo, badItems: badItems, photoAI: ai
      }, check);
      if (!inc) { err.textContent = check && !Store.curRound() ? '순찰 회차가 없어 저장하지 못했습니다. 순찰 화면에서 다시 시작해 주세요.' : '저장 공간이 부족해 저장하지 못했습니다. 사진 수를 줄여 주세요.'; return; }
      if (check) gpsAttach(l.id);
      acceptAsActing(inc);
      go('#/incident/' + inc.id + (ckRoom ? '?from=check' : ''));   // 보안점검에서 온 이상: 한 일을 적어야 나가고, 완료하면 순찰 지도로
    }

    shot();
  };

  // ---------- 통화 기록: 녹음 받아 적기(또는 직접 적기) → AI 정리 → 접수 ----------
  // 녹음 파일을 고르면 /api/stt(음성 인식)가 받아 적어 통화 내용 칸에 채웁니다. 당직자가 고친 뒤 'AI로 정리'를 누릅니다.
  // 휴대폰 통화 녹음 자동 수집은 아직 연결하지 않았습니다(웹앱은 녹음 폴더를 스스로 읽지 못함 · 안드로이드 앱 필요).
  // 녹음 파일과 통화 내용(받아 적은 글)은 AI 정리에만 쓰고 저장하지 않습니다. 요약과 통화 시각·방향·상대·길이만 남습니다.
  function audioDuration(f) {   // 녹음 길이(초). 못 읽으면 0
    return new Promise(function (res) {
      var u, a, ended = false;
      function done(v) { if (ended) return; ended = true; try { URL.revokeObjectURL(u); } catch (e) {} res(v); }
      try {
        u = URL.createObjectURL(f); a = document.createElement('audio'); a.preload = 'metadata';
        a.onloadedmetadata = function () { done(isFinite(a.duration) && a.duration > 0 ? Math.round(a.duration) : 0); };
        a.onerror = function () { done(0); };
        setTimeout(function () { done(0); }, 5000);
        a.src = u;
      } catch (e) { done(0); }
    });
  }
  function sttFailText(r) {
    if (r.error === 'passcode') return 'AI 접근 코드가 없거나 맞지 않아 받아 적지 못했습니다. 내 정보에서 접근 코드를 넣거나 통화 내용을 직접 적어 주세요.';
    if (r.error === 'off') return '음성 인식이 연결되어 있지 않습니다. 통화 내용을 직접 적어 주세요.';
    if (r.error === 'big') return '녹음 파일이 너무 큽니다(10MB까지). 통화 내용을 직접 적어 주세요.';
    if (/[가-힣]/.test(r.error || '') && r.error.indexOf('접근 코드') < 0) return r.error + '. 다시 고르거나 통화 내용을 직접 적어 주세요.';
    return '받아 적지 못했습니다. 다시 고르거나 통화 내용을 직접 적어 주세요.';
  }
  function hhmm(d) { d = d || new Date(); return (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes(); }
  function durPad(sec) { return Math.floor(sec / 60) + '분 ' + (sec % 60 < 10 ? '0' : '') + (sec % 60) + '초'; }   // '1분 05초'

  // ---------- 공통: ① 입력 카드 → [AI ↓] → ② AI 정리 카드 · 세 칸 고르기 · 아래에서 올라오는 창 ----------
  // 번호 카드. o = { cls: 'is-ai'(보라) · 'is-off'(흐리게), id, right(제목 오른쪽 글) }
  function sxCard(n, title, body, o) {
    o = o || {};
    return '<section class="sx-card' + (o.cls ? ' ' + o.cls : '') + '"' + (o.id ? ' id="' + o.id + '"' : '') + '>' +
      '<h2 class="sx-h"><i>' + n + '</i>' + esc(title) + (o.right ? '<span>' + esc(o.right) + '</span>' : '') + '</h2>' + body + '</section>';
  }
  // 아래에서 올라오는 창. o = { title, html, cls }. 화면(app) 안에 붙이므로 화면을 옮기면 함께 사라집니다. 돌려준 상자의 close로 닫습니다.
  function openSheet(o) {
    var box = document.createElement('div');
    box.className = 'sheet sx-sheet' + (o.cls ? ' ' + o.cls : '');
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
    if (o.title) box.setAttribute('aria-label', o.title);
    box.innerHTML = '<div class="sheet-panel">' +
      (o.title ? '<div class="row-between"><strong class="sheet-title">' + esc(o.title) + '</strong><button type="button" class="sheet-close" aria-label="닫기">✕</button></div>' : '') +
      o.html + '</div>';
    function close() { document.removeEventListener('keydown', onKey); if (box.parentNode) box.parentNode.removeChild(box); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    box.addEventListener('click', function (e) { if (e.target === box) close(); });
    var xb = box.querySelector('.sheet-close'); if (xb) xb.addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    app.appendChild(box);
    box.close = close;
    return box;
  }
  // ---------- 시간 고르기 (휴대폰 기본 날짜 · 시간 칸 대신) ----------
  // tpField(id, o): 숨은 입력 칸(id, 값은 'YYYY-MM-DDTHH:MM' 또는 'HH:MM') + 누르는 버튼. bindTp로 연결하면 누를 때 아래 창이 열림.
  //   o = { mode: 'datetime' | 'time', days: [앞 날 수, 뒤 날 수] (datetime: 기본 앞뒤 1년 — 따로 정하지 않음), step: 분 간격(기본 1분), now: [지금] 버튼, placeholder, label }
  //   창: 위에 고른 값 크게 · 날짜 칩(어제 · 오늘 · 내일 · 12.4(금)) · 시 · 분 두 줄 목록 · [지금] · [확인]. 확인하면 숨은 칸 값을 바꾸고 input · change를 알림
  var TP_DAYS = ['일', '월', '화', '수', '목', '금', '토'];
  var tpOpts = {};
  function tpPad(n) { return (n < 10 ? '0' : '') + n; }
  function tpDayKey(d) { return d.getFullYear() + '-' + tpPad(d.getMonth() + 1) + '-' + tpPad(d.getDate()); }
  // 보이는 글: '12월 1일 (화) 오전 6:35' · 시각만이면 '오후 10:30' (휠과 같은 모양)
  function tpHm(hh, mm) { var h = +hh; return (h < 12 ? '오전 ' : '오후 ') + (h % 12 || 12) + ':' + mm; }
  function tpText(v, mode) {
    if (!v) return '';
    if (mode === 'time') { var t = /^(\d{2}):(\d{2})$/.exec(v); return t ? tpHm(t[1], t[2]) : v; }
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v); if (!m) return v;
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    return (+m[1] !== new Date().getFullYear() ? m[1] + '년 ' : '') + (+m[2]) + '월 ' + (+m[3]) + '일 (' + TP_DAYS[d.getDay()] + ') ' + tpHm(m[4], m[5]);
  }
  function tpField(id, o) {
    o = o || {}; tpOpts[id] = o;
    var v = o.value || '';
    return '<input type="hidden" id="' + id + '" value="' + esc(v) + '">' +
      '<button type="button" class="tp-btn' + (v ? '' : ' is-empty') + '" data-tp="' + id + '" aria-haspopup="dialog"' + (o.label ? ' aria-label="' + esc(o.label + (v ? ', ' + tpText(v, o.mode) : ', 고르기')) + '"' : '') + '>' +
      icon('clock') + '<span class="tp-val">' + esc(v ? tpText(v, o.mode) : (o.placeholder || (o.mode === 'time' ? '시각 고르기' : '날짜 · 시각 고르기'))) + '</span><span class="tp-chev" aria-hidden="true">›</span></button>';
  }
  function bindTp(root) {
    (root || app).querySelectorAll('[data-tp]').forEach(function (b) { b.addEventListener('click', function () { openTp(b.dataset.tp, b); }); });
  }
  // 스크롤 휠(휴대폰 알람 시간처럼): [날짜] | 오전 · 오후 | 시(1~12) | 분 — 위아래로 굴려 가운데 줄에 맞추면 그 값. 눌러도 그 줄로 감
  var TP_ROW = 44;   // 휠 한 줄 높이(px). CSS .tp-wi 높이와 같음
  function openTp(id, btn) {
    var o = tpOpts[id] || {}, inp = document.getElementById(id); if (!inp) return;
    var mode = o.mode || 'datetime', step = o.step || 1, now = new Date();
    var m = mode === 'time' ? /^(\d{2}):(\d{2})$/.exec(inp.value) : /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(inp.value);
    var h0 = m ? +(mode === 'time' ? m[1] : m[2]) : now.getHours(), mi0 = m ? +(mode === 'time' ? m[2] : m[3]) : Math.floor(now.getMinutes() / step) * step;
    var day0 = mode === 'time' ? '' : (m ? m[1] : tpDayKey(now));
    var range = o.days || [-366, 366], days = [];   // 날짜 범위를 따로 정하지 않음(앞뒤 1년, 사실상 제한 없음)
    for (var k = range[0]; k <= range[1]; k++) { var dd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + k); days.push({ key: tpDayKey(dd), k: k, d: dd }); }
    if (day0 && !days.some(function (x) { return x.key === day0; })) { var p0 = day0.split('-'); days.push({ key: day0, k: null, d: new Date(+p0[0], +p0[1] - 1, +p0[2]) }); days.sort(function (a, b) { return a.key < b.key ? -1 : 1; }); }
    var mins = []; for (var q = 0; q < 60; q += step) mins.push(q);
    if (mins.indexOf(mi0) < 0) { mins.push(mi0); mins.sort(function (a, b) { return a - b; }); }
    function dayLabel(x) {
      if (x.k === 0) return '오늘'; if (x.k === -1) return '어제'; if (x.k === 1) return '내일';
      return (x.d.getFullYear() !== now.getFullYear() ? String(x.d.getFullYear()).slice(2) + '년 ' : '') + (x.d.getMonth() + 1) + '월 ' + x.d.getDate() + '일 (' + TP_DAYS[x.d.getDay()] + ')';   // 다른 해면 '25년 12월 1일 (월)'
    }
    // 열: { key, label, items: [{ v, t }], idx }
    var cols = [];
    if (mode !== 'time') cols.push({ key: 'd', label: '날짜', items: days.map(function (x) { return { v: x.key, t: dayLabel(x) }; }) });
    cols.push({ key: 'ap', label: '오전 · 오후', items: [{ v: 0, t: '오전' }, { v: 1, t: '오후' }] });
    cols.push({ key: 'h', label: '시', items: [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(function (h) { return { v: h % 12, t: String(h) }; }) });
    cols.push({ key: 'm', label: '분', items: mins.map(function (x) { return { v: x, t: tpPad(x) }; }) });
    function setIdx(key, v) { var c = cols.filter(function (x) { return x.key === key; })[0]; if (!c) return; var i = 0; c.items.forEach(function (it, n) { if (it.v === v) i = n; }); c.idx = i; }
    function setAll(dayKey, h, mi) { setIdx('d', dayKey); setIdx('ap', h >= 12 ? 1 : 0); setIdx('h', h % 12); setIdx('m', mi); }
    setAll(day0, h0, mi0);
    function cur(key) { var c = cols.filter(function (x) { return x.key === key; })[0]; return c ? c.items[c.idx].v : null; }
    function val() { var h = cur('h') + (cur('ap') ? 12 : 0); return (mode === 'time' ? '' : cur('d') + 'T') + tpPad(h) + ':' + tpPad(cur('m')); }
    function nice(v) { return tpText(v, mode); }
    var sh = openSheet({ title: o.label || (mode === 'time' ? '시각 고르기' : '날짜 · 시각 고르기'), cls: 'tp-sheet', html:
      '<p class="tp-now" aria-live="polite"></p>' +
      '<div class="tp-wheel' + (mode === 'time' ? ' is-time' : '') + '">' + cols.map(function (c) {
        return '<div class="tp-wcol tp-w-' + c.key + '" data-col="' + c.key + '" role="listbox" aria-label="' + c.label + '" tabindex="0">' +
          c.items.map(function (it, n) { return '<button type="button" class="tp-wi" role="option" data-n="' + n + '" tabindex="-1">' + esc(it.t) + '</button>'; }).join('') + '</div>';
      }).join('') + '<span class="tp-band" aria-hidden="true"></span></div>' +
      '<div class="tp-acts">' + (o.now === false ? '' : '<button type="button" class="btn btn-ghost" id="tpNow">지금</button>') + '<button type="button" class="btn btn-primary btn-big" id="tpOk">확인</button></div>' });
    var nowEl = sh.querySelector('.tp-now');
    function paint() {
      nowEl.textContent = nice(val());
      cols.forEach(function (c) {
        sh.querySelectorAll('[data-col="' + c.key + '"] .tp-wi').forEach(function (b, n) { b.classList.toggle('is-on', n === c.idx); b.setAttribute('aria-selected', String(n === c.idx)); });
      });
    }
    function scrollTo(c, smooth) {
      var el = sh.querySelector('[data-col="' + c.key + '"]');
      if (smooth) { c.lock = c.idx; clearTimeout(c.lockT); c.lockT = setTimeout(function () { c.lock = null; }, 700); }
      if (el.scrollTo) el.scrollTo({ top: c.idx * TP_ROW, behavior: smooth ? 'smooth' : 'auto' }); else el.scrollTop = c.idx * TP_ROW;
    }
    cols.forEach(function (c) {
      var el = sh.querySelector('[data-col="' + c.key + '"]'), t = 0;
      el.addEventListener('scroll', function () {   // 굴리는 동안 가운데 줄 값을 바로 보여 주고, 멈추면 그 줄에 딱 맞춤
        var n = Math.max(0, Math.min(c.items.length - 1, Math.round(el.scrollTop / TP_ROW)));
        if (c.lock != null) { if (n === c.lock) c.lock = null; return; }   // 눌러서 움직이는 중: 지나가는 줄 값으로 바꾸지 않음
        if (n !== c.idx) { c.idx = n; paint(); }
        clearTimeout(t); t = setTimeout(function () { if (Math.abs(el.scrollTop - c.idx * TP_ROW) > 1) scrollTo(c, true); }, 140);
      });
      el.querySelectorAll('.tp-wi').forEach(function (b) { b.addEventListener('click', function () { c.idx = +b.dataset.n; paint(); scrollTo(c, true); }); });
      el.addEventListener('keydown', function (e) {   // 키보드: ↑ ↓
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault(); c.idx = Math.max(0, Math.min(c.items.length - 1, c.idx + (e.key === 'ArrowDown' ? 1 : -1))); paint(); scrollTo(c, true);
      });
    });
    paint();
    setTimeout(function () { cols.forEach(function (c) { scrollTo(c, false); }); }, 0);
    var nb = sh.querySelector('#tpNow');
    if (nb) nb.addEventListener('click', function () {
      var n = new Date(), key = tpDayKey(n);
      var dc = cols.filter(function (x) { return x.key === 'd'; })[0];
      if (dc && !dc.items.some(function (it) { return it.v === key; })) { toast('오늘은 고를 수 있는 날짜 밖입니다.'); return; }
      var mi = n.getMinutes(), mc = cols.filter(function (x) { return x.key === 'm'; })[0];
      if (!mc.items.some(function (it) { return it.v === mi; })) mi = mc.items.reduce(function (a, it) { return it.v <= mi ? it.v : a; }, 0);   // 분 간격에 맞춰 내림
      setAll(key, n.getHours(), mi); paint(); cols.forEach(function (c) { scrollTo(c, true); });
    });
    sh.querySelector('#tpOk').addEventListener('click', function () {
      inp.value = val();
      if (btn) { btn.querySelector('.tp-val').textContent = tpText(inp.value, mode); btn.classList.remove('is-empty'); if (o.label) btn.setAttribute('aria-label', o.label + ', ' + tpText(inp.value, mode)); btn.removeAttribute('aria-invalid'); }
      inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true }));
      sh.close(); if (btn) btn.focus();
      if (o.onPick) o.onPick(inp.value);
    });
    var first = sh.querySelector('.tp-wcol'); if (first) first.focus({ preventScroll: true });
  }

  // 장소 · 유형 두 칸(같은 너비). 누르면 아래 창에서 고릅니다.
  // o = { el, v: { place(장소 id · 'free' · ''), free, type }, touched, fixedPlace(장소 고정), free(장소 '직접 입력' 허용), onPick(k) }
  // 당직자가 고른 칸은 touched[k]에 남겨 나중에 온 AI 결과가 덮어쓰지 않게 합니다.
  var PICK_LABEL = { place: '장소', type: '유형' };
  function pickRow(o) {
    var v = o.v;
    var place = v.place === 'free' ? v.free : (v.place ? locName(v.place) : '');
    var items = [['place', place], ['type', v.type]];
    o.el.innerHTML = '<div class="sx-pick">' + items.map(function (x) {
      var fixed = x[0] === 'place' && o.fixedPlace;
      return '<button type="button" class="sx-box' + (x[1] ? '' : ' is-empty') + '" data-k="' + x[0] + '"' + (fixed ? ' disabled' : '') +
        ' aria-label="' + esc(PICK_LABEL[x[0]] + ' ' + (x[1] || '미정') + (fixed ? '' : ' · 바꾸기')) + '"><small>' + PICK_LABEL[x[0]] + '</small><b>' + esc(x[1] || '미정') + '</b></button>';
    }).join('') + '</div>';
    $all('.sx-box', o.el).forEach(function (b) { b.addEventListener('click', function () { open(b.dataset.k); }); });
    function set(k, val, free) {
      v[k] = val; if (k === 'place') v.free = val === 'free' ? free : '';
      o.touched[k] = true;
      pickRow(o);
      if (o.onPick) o.onPick(k);
    }
    function open(k) {
      var list = k === 'place' ? D.locations.map(function (l) { return { v: l.id, t: l.name }; })
        : D.issueTypes.map(function (x) { return { v: x, t: x }; });
      var withFree = k === 'place' && o.free;
      var sh = openSheet({ title: PICK_LABEL[k], cls: 'sx-pick-sheet', html:
        '<div class="sx-opts">' + list.map(function (x, n) {
          return '<button type="button" class="sx-opt" data-n="' + n + '" aria-pressed="' + (x.v === v[k]) + '">' + esc(x.t) + '</button>';
        }).join('') + (withFree ? '<button type="button" class="sx-opt" id="sxFreeBtn" aria-pressed="' + (v.place === 'free') + '">직접 입력</button>' : '') + '</div>' +
        (withFree ? '<div class="sx-free" id="sxFreeRow"' + (v.place === 'free' ? '' : ' hidden') + '><input type="text" id="sxFree" maxlength="60" placeholder="예: 정문 주차장" value="' + esc(v.free) + '">' +
          '<button type="button" class="btn btn-primary" id="sxFreeOk">확인</button></div>' : '') });
      $all('.sx-opt[data-n]', sh).forEach(function (b) { b.addEventListener('click', function () { sh.close(); set(k, list[Number(b.dataset.n)].v); }); });
      if (withFree) {
        sh.querySelector('#sxFreeBtn').addEventListener('click', function () { sh.querySelector('#sxFreeRow').hidden = false; sh.querySelector('#sxFree').focus(); });
        sh.querySelector('#sxFreeOk').addEventListener('click', function () {
          var t = sh.querySelector('#sxFree').value.trim();
          if (!t) { sh.querySelector('#sxFree').focus(); return; }
          sh.close(); set('place', 'free', t);
        });
      }
    }
  }

  // 녹음 파일 올리기 버튼 (통화 기록 · 사건 상세 '통화 녹음' 공용). 음성 인식이 꺼져 있으면 빈 문자열
  function recBtnHtml(id) {
    return AI.sttOn() ? '<label class="sx-rec" id="' + id + 'Btn"><span id="' + id + 'Label"></span>' +
      '<input type="file" id="' + id + 'In" accept="audio/*,video/mp4,.m4a,.mp3,.wav,.aac,.amr,.3gp" class="visually-hidden"></label>' +
      '<p class="sx-file" id="' + id + 'Msg" role="status" aria-live="polite" hidden></p>' : '';
  }
  // AI 정리 칸: 글자 수만큼 높이를 늘림(스크롤 없음). 값을 코드로 넣은 뒤에도 불러 주세요
  function autoGrow(t) { if (!t) return; t.style.height = 'auto'; t.style.height = (t.scrollHeight + t.offsetHeight - t.clientHeight) + 'px'; }
  // st: { no, busy, msg, err, done, text } — 마지막으로 고른 녹음의 결과만 반영합니다.
  // o: { gen, box: => 통화 내용 textarea(없으면 null), onBusy(busy), onDone(초, 녹음 시각) }
  // 받아 적은 글을 그대로 두었으면 새 녹음 글로 바꾸고, 당직자가 적거나 고친 글이 있으면 지우지 않고 아래에 붙입니다.
  function bindRec(id, st, o) {
    function draw() {
      var btn = $('#' + id + 'Btn');
      if (btn) {
        btn.classList.toggle('is-busy', st.busy);
        $('#' + id + 'In').disabled = st.busy;
        $('#' + id + 'Label').textContent = st.busy ? '받아 적는 중…' : (st.done ? '🎙 다른 녹음 파일로 바꾸기' : '🎙 녹음 파일 올리기');
        var m = $('#' + id + 'Msg');
        m.textContent = st.msg; m.hidden = !st.msg; m.className = 'sx-file' + (st.err ? ' is-err' : '');
      }
      if (o.onBusy) o.onBusy(st.busy);
    }
    var inp = $('#' + id + 'In');
    if (inp) inp.addEventListener('change', function () {
      var f = this.files && this.files[0];
      this.value = '';
      if (f) use(f);
    });
    function use(f) {
      var my = ++st.no;
      st.busy = true; st.err = false; st.msg = '';
      draw();
      // 녹음 시각: 파일 시각이 최근 하루 안이면 그 시각(통화가 끝난 때), 아니면 지금
      var lm = f.lastModified || 0, at = lm && lm <= Date.now() + 60000 && Date.now() - lm < 86400000 ? new Date(lm) : new Date();
      Promise.all([AI.transcribe(f), audioDuration(f)]).then(function (x) {
        var r = x[0], sec = x[1];
        if (my !== st.no || !stillHere(o.gen)) return;
        var box = o.box();
        st.busy = false;
        if (r.failed) { st.err = true; st.msg = sttFailText(r); }
        else if (box) {
          var cur = box.value.trim(), keep = cur && cur !== st.text;
          box.value = (keep ? cur + '\n\n' : '') + r.text;
          st.text = keep ? '' : r.text.trim();
          st.done = true; st.err = false;
          st.msg = '✓ 통화 녹음 ' + hhmm(at) + (sec ? ' · ' + durPad(sec) : '') + ' — ' + (o.doneMsg || '받아 적었습니다. 틀린 곳을 고치세요.');
          o.onDone(sec, at);
        }
        draw();
      });
    }
    draw();
    return { use: use };
  }
  // AI 통화 요약 한 줄: '요지 · 요청: …'
  function callGistLine(r) { return (r.gist || '') + (r.request && r.request !== '없음' ? ' · 요청: ' + r.request : ''); }
  // 저장용 요약: 전사문에서 뽑은 문장(keyPoints)은 남기지 않습니다.
  function callSummaryOnly(r) {
    return r && { gist: r.gist, request: r.request, type: r.type, placeText: r.placeText, locId: r.locId, source: 'live' };
  }

  // ---------- 통화 녹음 자동 정리 (안드로이드 앱 안에서만. 웹 브라우저에서는 꺼져 있음) ----------
  // 근무 중이면 앱이 통화 녹음 폴더를 지켜보다(CallWatchService) 새 녹음이 생기면 알려 줌 → 받아 적기 · AI 정리를 미리 해 두고
  // "정리 끝" 알림 → 누르면 통화 기록(#/call?rec=id)이 채워진 채로 열림. 당직자는 확인하고 [접수]만 누름.
  // 받아 적은 글은 이 메모리(mem)에만 둠(저장하지 않음). 앱의 통화 녹음함에는 id · 시각 · 길이 · 상태만.
  // 앱을 다시 열어도 다시 받아 적지 않게 AI 요약(요지 · 요청 · 유형 · 장소)과 통화 시각 · 길이만 기기에 녹음 id별로 남김
  //   (접수하면 그 건, 근무 종료 · 로그아웃 때 전부, 하루 지난 것은 지움. 저장이 안 되면 메모리만으로 계속)
  var CallAuto = (function () {
    var cap = window.Capacitor;
    var on = !!(cap && typeof cap.nativePromise === 'function' && cap.isNativePlatform && cap.isNativePlatform());
    var mem = {}, jobs = {}, queue = Promise.resolve(), watching = null, subs = [];
    // 근무 세대. 로그아웃 · 근무 종료 · 다른 근무로 바뀌면 올림 → 진행 중이던 정리는 뒤 단계(AI 정리 · 기기 저장 · 알림)를 하지 않음
    var epoch = 0, STOP = { err: '근무가 바뀌어 통화 녹음 정리를 멈췄습니다.', stopped: true };
    var LABEL = { 'new': '새 녹음', working: '정리 중', ready: '정리됨', done: '접수함' };
    function nat(m, o) { return cap.nativePromise('CallRecordings', m, o || {}); }
    var KEY = 'dangjikon:callSum', DAY = 86400000;
    function loadSaved() {
      try {
        var o = JSON.parse(localStorage.getItem(KEY) || '{}') || {}, keep = {}, now = Date.now();
        Object.keys(o).forEach(function (id) { var x = o[id]; if (x && x.ai && now - (x.savedAt || 0) < DAY) keep[id] = x; });
        return keep;
      } catch (e) { return {}; }
    }
    function writeSaved(o) { try { if (Object.keys(o).length) localStorage.setItem(KEY, JSON.stringify(o)); else localStorage.removeItem(KEY); } catch (e) { /* 메모리만으로 계속 */ } }
    function keepSum(id, m) {   // AI 정리에 성공한 건만 (전사문 m.text는 넣지 않음)
      if (!m || m.err || !m.ai) return;
      var o = loadSaved();
      o[id] = { ai: callSummaryOnly(m.ai), sec: m.sec || 0, at: m.at ? new Date(m.at).toISOString() : null, savedAt: Date.now() };
      writeSaved(o);
    }
    function dropSum(id) { var o = loadSaved(); delete o[id]; writeSaved(o); }
    function dropAll() { epoch++; mem = {}; jobs = {}; queue = Promise.resolve(); try { localStorage.removeItem(KEY); } catch (e) { /* 없음 */ } }
    if (on) {   // 앱 시작: 저장해 둔 요약을 메모리로 (하루 지난 것은 여기서 지움)
      var saved = loadSaved();
      Object.keys(saved).forEach(function (id) { var x = saved[id]; mem[id] = { ai: x.ai, sec: x.sec || 0, at: x.at ? new Date(x.at) : null, saved: true }; });
      writeSaved(saved);
    }
    function onDuty() { var s = S(); return !!(s.session && s.session.role === 'duty' && s.shift && !s.shift.endedAt); }
    function shiftNow() { var s = S(); return onDuty() ? s.shift.id || '' : null; }
    function changed() { subs.forEach(function (f) { try { f(); } catch (e) { /* 화면이 바뀜 */ } }); }
    function setStatus(id, status) { return nat('setStatus', { id: id, status: status }).then(changed, changed); }
    function read(item) {
      return nat('read', { id: item.id }).then(function (r) {
        var bin = atob(r.data || ''), u = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        return new File([u], item.name || '통화 녹음.m4a', { type: r.mime || item.mime || 'audio/mp4', lastModified: item.date || Date.now() });
      });
    }
    // 녹음 1건: 받아 적기 → AI 정리. 같은 녹음은 한 번만(진행 중이면 그 결과를 같이 기다림)
    function process(item) {
      var id = item.id;
      if (mem[id] && !mem[id].err) return Promise.resolve(mem[id]);
      if (jobs[id]) return jobs[id];
      setStatus(id, 'working');
      var file = null, ep = epoch, sid = shiftNow();
      function stale() { return ep !== epoch || shiftNow() !== sid; }   // 이 근무가 끝났거나 바뀜
      var job = read(item).then(function (f) {
        if (stale()) return STOP;
        file = f;
        return Promise.all([AI.transcribe(f), audioDuration(f)]);
      }).then(function (x) {
        if (x === STOP || stale()) return STOP;   // 받아 적기가 근무 뒤에 끝남: AI 정리를 부르지 않음
        var r = x[0], sec = x[1] || Math.round((item.duration || 0) / 1000);
        var lm = item.date || 0, at = lm && lm <= Date.now() + 60000 && Date.now() - lm < 86400000 ? new Date(lm) : new Date();
        if (r.failed) return { err: sttFailText(r), sec: sec, at: at };
        return AI.summarizeCall({ transcript: r.text, locations: D.locations.map(function (l) { return { id: l.id, name: l.name, place: l.place }; }) })
          .then(function (a) { return { text: r.text, ai: a.failed ? null : a, aiErr: a.failed ? aiFailText(a) : '', sec: sec, at: at }; });
      }, function (e) { return { err: (e && e.message) || '녹음 파일을 읽지 못했습니다.' }; }).then(function (m) {
        file = null;
        if (jobs[id] === job) delete jobs[id];
        if (m === STOP || stale()) {   // 근무가 바뀜: 메모리 · 기기 저장 · 알림 없이 버림. 녹음함 상태만 '새 녹음'으로 되돌림(다음 근무에 다시 정리)
          nat('setStatus', { id: id, status: 'new' }).catch(function () {});
          return STOP;
        }
        mem[id] = m;
        keepSum(id, m);
        var ok = !m.err;
        setStatus(id, ok ? 'ready' : 'new').then(function () {
          // 알림은 건마다 띄우지 않음: 묶음 알림 하나를 고쳐 씀. 당직ON을 보고 있으면 앱 쪽에서 띄우지 않음
          //   (웹뷰의 document.hidden은 앱이 뒤에 있어도 false일 수 있어 보이는지 판단은 앱 쪽 MainActivity.visible로)
          notifyAll(id);
          if (!document.hidden && location.hash.indexOf('rec=' + id) < 0 && curName !== 'calls') toast(ok ? '통화 녹음을 정리했습니다. 통화 녹음함에서 확인 후 접수해 주세요.' : '통화 녹음을 받아 적지 못했습니다. 통화 녹음함에서 열어 직접 적어 주세요.');
        });
        return m;
      });
      jobs[id] = job;
      return job;
    }
    // 묶음 알림(고정 id 하나): 접수 안 한 정리된 건 + 받아 적지 못한 건 수, 본문은 가장 최근 정리된 건 요약 한 줄.
    //   소리 · 진동은 처음 뜰 때만(앱 쪽 setOnlyAlertOnce). 앱을 열면 앱 쪽에서 지움. 남은 건이 없으면 지움
    function notifyAll(lastId) {
      nat('inbox').then(function (r) {
        var items = (r && r.items) || [], ready = [], fail = [];
        items.forEach(function (it) {
          var m = mem[it.id];
          if (it.status === 'ready' && m && !m.err) ready.push(it);
          else if (it.status === 'new' && m && m.err) fail.push(it);
        });
        var n = ready.length + fail.length;
        if (!n) { nat('cancelSummary').catch(function () {}); return; }
        var last = ready.filter(function (it) { return it.id === lastId; })[0] || ready[0];
        var lm = last && mem[last.id];
        var title = ready.length ? '통화 녹음 ' + n + '건 정리됨 — 확인 후 접수' : '통화 녹음 ' + n + '건 — 받아 적지 못함';
        var text = (lm ? (lm.ai ? callGistLine(lm.ai) : '받아 적었습니다. AI 정리는 직접 해 주세요.') : '통화 녹음함에서 열어 직접 적어 주세요.') +
          (ready.length && fail.length ? ' · ' + fail.length + '건은 직접 적어 주세요' : '');
        var one = n === 1 ? (ready[0] || fail[0]) : null;
        nat('notifySummary', { title: title, text: text, hash: one ? '#/call?rec=' + one.id : '#/calls' }).catch(function () {});
      }, function () {});
    }
    // 근무 중이면 녹음함의 새 녹음을 차례로 정리
    function pump() {
      if (!on || !onDuty()) return;
      nat('inbox').then(function (r) {
        ((r && r.items) || []).slice().reverse().forEach(function (it) {
          if (it.status === 'done' || (mem[it.id] && !mem[it.id].err) || jobs[it.id]) return;
          if (it.status === 'new' && mem[it.id] && mem[it.id].err) return;   // 실패한 건 당직자가 열 때 다시
          queue = queue.then(function () { return onDuty() ? process(it) : null; }).catch(function () {});
        });
      }, function () {});
    }
    // 화면을 그릴 때마다: 근무 중이면 감시 켜기, 아니면 끄기 (근무 시작 · 종료 · 로그아웃과 연동)
    function sync() {
      if (!on) return;
      var want = onDuty();
      if (watching === 'denied' && want) return;   // 이번 실행에서 권한을 거부함 → 수동 목록만
      if (want === watching) return;
      watching = want;
      if (!want) dropAll();
      nat(want ? 'watchStart' : 'watchStop').then(function () { if (want) { pump(); askSetup(); } }, function (e) {   // 끌 때 묶음 알림도 앱 쪽에서 지움
        if (!want) return;
        watching = 'denied';
        toast(e && e.code === 'NOTIFY_DENIED' ? '알림 권한이 없어 통화 녹음 자동 정리를 켜지 않았습니다. 통화 기록에서 직접 고를 수 있습니다.'
          : '통화 녹음 자동 정리를 켜지 못했습니다. 통화 기록에서 직접 고를 수 있습니다.');
      });
    }
    // 감시가 잘 돌 조건 두 가지를 근무 시작 때 한 번에 안내(창 하나, 기기에서 한 번만):
    //   ① 배터리 '제한 없음' — 갤럭시 절전이 감시를 멈추지 않게 ② '다른 앱 위에 표시' — 통화가 끝나면 알림 없이 화면을 띄움.
    //   둘 다 당직ON 앱 정보 화면에 있어 [설정 열기] 하나로 보냄(최적화 무시 요청 창은 쓰지 않고 사용자가 직접 바꿈).
    //   아직 안 됐으면 통화 녹음함 위에 안내 줄이 계속 보임
    var SETUP_TIP = '폰을 껐다 켜면 당직ON을 한 번 열어야 통화 녹음 감시가 다시 켜집니다. (꺼져 있던 동안의 근무 중 녹음은 열 때 들어옵니다)';
    function setupMsg(r) {
      var need = [];
      if (!r.battery) need.push('· 배터리: 설정 › 애플리케이션 › 당직ON › 배터리 › 제한 없음 (절전 때문에 통화 녹음을 놓치지 않게)');
      if (!r.pop) need.push('· 다른 앱 위에 표시: 같은 화면의 \'다른 앱 위에 표시\' 허용 (통화가 끝나면 알림을 누르지 않아도 화면이 뜨게)');
      return need;
    }
    function askSetup() {
      var k = 'dangjikon:setupAsked';
      try { if (localStorage.getItem(k)) return; } catch (e) { return; }
      nat('setupStatus').then(function (r) {
        var need = r ? setupMsg(r) : [];
        if (!need.length) return;
        try { localStorage.setItem(k, '1'); } catch (e) { /* 다음에 다시 물음 */ }
        if (window.confirm('통화 녹음 자동 정리를 켰습니다. 근무 중 통화를 놓치지 않으려면 설정에서 아래를 바꿔 주세요.\n\n' + need.join('\n') +
          '\n\n' + SETUP_TIP + '\n\n[확인]을 누르면 당직ON 설정 화면을 엽니다.')) nat('openAppSettings').catch(function () {});
      }, function () {});
    }
    if (on) {
      window.addEventListener('dangjikonCallRec', function () {
        changed(); pump();
        if (!document.hidden && curName !== 'calls') toast('새 통화 녹음이 왔습니다. 받아 적고 정리해 둡니다. (통화 녹음함)');
      });
      // 알림을 누르거나 통화가 끝나 앱이 열림: 작성 중인 입력이 있으면 화면을 바꾸지 않고 안내만
      window.addEventListener('dangjikonOpen', function (e) {
        var h = e && (e.hash || (e.detail && e.detail.hash));
        if (!h || location.hash === h) return;
        if (formDirty()) { toast('새 통화 녹음이 있습니다. 작성 중인 내용을 마친 뒤 통화 녹음함에서 접수해 주세요.'); return; }
        go(h);
      });
      document.addEventListener('visibilitychange', function () { if (!document.hidden) { changed(); pump(); } });
      setTimeout(function () { nat('takeOpen').then(function (r) { if (r && r.hash) go(r.hash); }, function () {}); }, 0);
    }
    return {
      on: on, sync: sync, read: read, process: process, LABEL: LABEL, SETUP_TIP: SETUP_TIP, setupMsg: setupMsg,
      setup: function () { return nat('setupStatus'); },
      openSettings: function () { return nat('openAppSettings'); },
      inbox: function () { return nat('inbox').then(function (r) { return (r && r.items) || []; }); },
      get: function (id) { return mem[id]; },
      busy: function (id) { return !!jobs[id]; },
      done: function (id) { delete mem[id]; dropSum(id); return setStatus(id, 'done'); },
      // 화면이 바뀌면 저절로 빠지는 변경 알림
      watch: function (gen, f) { var g = function () { if (stillHere(gen)) f(); else subs = subs.filter(function (x) { return x !== g; }); }; subs.push(g); },
      // 파일 이름에서 상대(번호 · 이름)만: '통화 녹음 010-0000-0000_261202_093100.m4a' → '010-0000-0000'
      who: function (name) { return String(name || '').replace(/\.[^.]+$/, '').replace(/^통화\s*녹음[\s_]*/, '').replace(/_\d{6}_\d{4,6}$/, '').trim() || '통화'; }
    };
  })();

  // ---------- 통화 기록: ① 통화 내용 → [AI로 정리 ↓] → ② AI 정리(요약 · 장소 · 유형) → [접수] ----------
  // 걸려 온 전화(수신 · 상대 '문의자')를 접수합니다. 통화 시각은 녹음 파일 시각(없으면 지금), 길이는 녹음 파일에서 읽습니다.
  // 녹음 파일과 통화 내용(받아 적은 글)은 AI 정리에만 쓰고 저장하지 않습니다. 요약과 통화 시각·방향·상대·길이만 남습니다.
  screens.call = function (p, query) {
    var gen = screenGen;
    var recId = CallAuto.on && query && query.rec ? String(query.rec) : '';   // 통화 녹음함 · 알림에서 연 녹음
    var st = { no: 0, busy: false, msg: '', err: false, done: false, text: '' };   // 녹음 받아 적기 상태
    var rec = { sec: 0, at: null };
    var ai = null, aiText = '', reqNo = 0, summing = false;
    var v = { place: '', free: '', type: '' }, touched = {};
    // 받아 적기가 켜져 있으면 받아 적은 글 칸은 보이지 않고(글은 화면 안에서만 씀) AI 정리만 보임. 받아 적으면 바로 AI로 정리.
    //   AI 정리가 실패하면 받아 적은 글 칸과 [AI로 정리]를 다시 보여 직접 고치거나 다시 정리하게 함
    var hideTx = AI.sttOn();
    setTitle('통화 기록', true);
    chrome({ ai: true, fab: false, menu: false });   // 접수 입력 화면엔 [전체] · 도우미 버튼 숨김(작성 칸과 겹침)
    app.innerHTML =
      (CallAuto.on ? '<a class="sx-inbox-link" href="#/calls">📥 통화 녹음함</a>' : '') +
      sxCard(1, hideTx ? '통화 녹음' : '통화 내용', (CallAuto.on ? '<p class="sx-file" id="cAutoMsg" role="status" aria-live="polite"' + (recId ? '>통화 녹음을 불러오는 중…' : ' hidden>') + '</p>' : '') +
        (AI.sttOn() ? '<label class="sx-rec sx-rec-many" id="cManyBtn">📂 통화 녹음 불러오기 (최근 5건)' +
          '<input type="file" id="cManyIn" accept="audio/*,video/mp4,.m4a,.mp3,.wav,.aac,.amr,.3gp" multiple class="visually-hidden"></label>' +
          '<ul class="sx-calls" id="cCalls" hidden></ul>' : '') + recBtnHtml('cRec') +
        '<textarea id="ctext" rows="4" maxlength="4000" aria-label="받아 적은 통화 내용" placeholder="녹음을 올리면 받아 적은 글이 여기에 들어갑니다. 직접 적어도 됩니다."' + (hideTx ? ' hidden' : '') + '></textarea>') +
      '<button type="button" class="sx-ai" id="goAi" disabled' + (hideTx ? ' hidden' : '') + '>AI로 정리 ↓</button>' +
      '<p class="error" id="aiErr" role="alert"></p>' +
      sxCard(2, 'AI 정리', '<textarea id="csum" class="sx-grow" rows="2" maxlength="300" aria-label="통화 요약" placeholder="' +
          (hideTx ? '녹음을 고르면 AI가 정리해 여기에 넣습니다. 녹음이 없으면 통화 내용을 직접 적어 주세요.' : 'AI로 정리하면 요약이 여기에 들어갑니다') + '"></textarea><div id="cPick"></div>',
        { cls: 'is-ai' + (AI.mode() === 'live' && !hideTx ? ' is-off' : ''), id: 'cRes' }) +
      '<div class="dock"><p class="error" id="callErr" role="alert"></p>' +
      '<button type="button" class="btn btn-primary btn-block btn-big" id="callSubmit">접수</button></div>';
    function refresh() { $('#goAi').disabled = !$('#ctext').value.trim() || st.busy || summing || autoBusy; if (typeof drawCalls === 'function') drawCalls(); }
    function drawPick() { pickRow({ el: $('#cPick'), v: v, touched: touched, free: true, onPick: function () { $('#callErr').textContent = ''; } }); }
    $('#ctext').addEventListener('input', function () { refresh(); $('#callErr').textContent = ''; });
    function growSum() { var t = $('#csum'); if (!t) return; t.style.height = 'auto'; t.style.height = (t.scrollHeight + t.offsetHeight - t.clientHeight) + 'px'; }   // 글자 수만큼 칸 늘리기(스크롤 없음)
    $('#csum').addEventListener('input', function () { $('#callErr').textContent = ''; growSum(); });
    function showTx() { if (!hideTx) return; $('#ctext').hidden = false; $('#goAi').hidden = false; }
    var recUse = bindRec('cRec', st, {
      gen: gen,
      box: function () { return $('#ctext'); },
      onBusy: function () { refresh(); },
      doneMsg: hideTx ? '받아 적었습니다. AI가 정리합니다.' : '',
      onDone: function (sec, at) { rec.sec = sec; rec.at = at; if (hideTx) setTimeout(function () { if (stillHere(gen)) $('#goAi').click(); }, 0); }   // 통화 길이 · 시각은 마지막으로 받아 적은 녹음 것으로
    });
    // 통화 녹음 불러오기: 웹앱은 폰의 녹음 폴더를 스스로 읽지 못해, 녹음 파일들을 한 번에 고르면 그중 최근(파일 시각) 5건을 목록으로 보여 줌.
    //   누르면 그 녹음을 받아 적음. 고른 파일은 이 화면에서만 쓰고 저장하지 않음(받아 적기 때만 그 1건을 /api/stt로)
    var calls = [], picked = -1;
    function drawCalls() {
      var ul = $('#cCalls'); if (!ul || !calls) return;   // bindRec이 처음 그릴 때(목록 준비 전) 부를 수 있음
      ul.hidden = !calls.length;
      ul.innerHTML = calls.map(function (c, k) {
        var d = new Date(c.at || Date.now());
        return '<li><button type="button" class="sx-call-b' + (k === picked ? ' is-on' : '') + '" data-k="' + k + '"' + (st.busy || natBusy || autoBusy ? ' disabled' : '') + '>' +
          '<span class="num">' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + '</span>' +
          '<b>' + esc(String(c.name || '녹음').replace(/\.[^.]+$/, '')) + '</b>' +
          '<small class="num">' + (c.sec ? Math.floor(c.sec / 60) + ':' + String(Math.round(c.sec % 60)).padStart(2, '0') : '') + '</small></button></li>';
      }).join('');
      $all('.sx-call-b', ul).forEach(function (b) { b.addEventListener('click', function () {
        if (st.busy || natBusy || autoBusy) return;
        picked = Number(b.dataset.k); drawCalls();
        var c = calls[picked];
        // 앱: 이미 정리해 둔 녹음(메모리 · 기기 저장 요약)이면 다시 받아 적지 않고 그 결과로 채움
        var done = c.id && CallAuto.get(c.id);
        if (done && !done.err && done.ai) { recRef = c.id; autoFill(done); return; }
        recRef = ''; if ($('#cAutoMsg')) $('#cAutoMsg').hidden = true;
        if (c.f) { recUse.use(c.f); return; }
        natBusy = true; drawCalls();   // 앱: 고른 1건만 폰에서 읽어 받아 적기로 넘김
        natRead(c).then(function (f) {
          natBusy = false;
          if (!stillHere(gen)) return;
          c.f = f; recUse.use(f);
        }, function (e) {
          natBusy = false;
          if (!stillHere(gen)) return;
          drawCalls(); toast((e && e.message) || '녹음 파일을 읽지 못했습니다.');
        });
      }); });
    }
    var many = $('#cManyIn');
    if (many) many.addEventListener('change', function () {
      var fs = Array.prototype.slice.call(this.files || []);
      this.value = '';
      if (!fs.length) return;
      fs.sort(function (a, b) { return (b.lastModified || 0) - (a.lastModified || 0); });
      calls = fs.slice(0, 5).map(function (f) { return { f: f, name: f.name, at: f.lastModified, sec: 0 }; }); picked = -1;
      drawCalls();
      calls.forEach(function (c) { audioDuration(c.f).then(function (sec) { if (!stillHere(gen)) return; c.sec = sec || 0; drawCalls(); }); });
      if (fs.length > 5) toast('고른 녹음 ' + fs.length + '개 중 최근 5건을 보여 줍니다.');
    });
    // 안드로이드 앱(Capacitor, 별도 폴더 dangjik-on-android) 안에서는 폰의 통화 녹음 폴더에서 최근 5건을 바로 목록으로 띄움.
    //   네이티브 CallRecordings 플러그인이 없거나(웹) 실패하면 위의 [통화 녹음 불러오기]를 그대로 씀
    var natBusy = false, cap = window.Capacitor;
    var natOn = !!(many && CallAuto.on);
    function natRead(c) { return CallAuto.read({ id: c.id, name: c.name, mime: c.mime, date: c.at }); }
    if (natOn && !recId) {
      $('#cManyBtn').hidden = true;
      cap.nativePromise('CallRecordings', 'list', { limit: 5 }).then(function (r) {
        if (!stillHere(gen)) return;
        var items = (r && r.items) || [];
        if (!items.length) { $('#cManyBtn').hidden = false; toast('폰의 통화 녹음 폴더에 녹음이 없습니다.'); return; }
        calls = items.map(function (x) { return { f: null, id: x.id, name: x.name, at: x.date, mime: x.mime, sec: (x.duration || 0) / 1000 }; });
        picked = -1; drawCalls();
      }, function (e) {
        if (!stillHere(gen)) return;
        $('#cManyBtn').hidden = false;
        toast(e && e.code === 'PERMISSION_DENIED' ? '녹음 파일 권한이 없어 직접 골라야 합니다. (설정 → 앱 → 당직ON → 권한)' : '통화 녹음 목록을 읽지 못해 직접 골라야 합니다.');
      });
    }
    // 통화 녹음함 · 알림에서 연 녹음: 미리 정리해 둔 결과로 채움. 아직이면 지금 받아 적고 정리(진행 표시).
    //   당직자가 이미 적거나 고친 칸은 늦게 온 결과로 덮지 않음
    var autoBusy = false, recRef = '';   // recRef: 최근 5건에서 고른, 정리해 둔 녹음
    if (recId) {
      if (many) $('#cManyBtn').hidden = true;
      CallAuto.inbox().then(function (items) {
        if (!stillHere(gen)) return;
        var it = items.filter(function (x) { return String(x.id) === recId; })[0];
        if (!it) { $('#cAutoMsg').textContent = '통화 녹음함에 없는 녹음입니다. 직접 고르거나 적어 주세요.'; if (many) $('#cManyBtn').hidden = false; return; }
        calls = [{ f: null, id: it.id, name: it.name, at: it.date, mime: it.mime, sec: (it.duration || 0) / 1000 }]; picked = 0; drawCalls();
        var m = CallAuto.get(recId);
        if (m && !m.err) { autoFill(m); return; }
        autoBusy = true; refresh();
        $('#cAutoMsg').textContent = '받아 적고 AI로 정리하는 중… (끝나면 내용이 채워집니다)';
        CallAuto.process(it).then(function (r) { if (!stillHere(gen)) return; autoBusy = false; autoFill(r); refresh(); });
      }, function () { if (stillHere(gen)) $('#cAutoMsg').textContent = '통화 녹음함을 읽지 못했습니다. 직접 고르거나 적어 주세요.'; });
    }
    function autoFill(m) {
      var msg = $('#cAutoMsg');
      msg.hidden = false; msg.classList.remove('is-err');
      if (m.err) { msg.textContent = m.err; msg.classList.add('is-err'); return; }
      rec.sec = m.sec || 0; rec.at = m.at || null;
      var box = $('#ctext');
      if (m.text && !box.value.trim()) { box.value = m.text; st.text = m.text.trim(); st.done = true; }   // 전사문은 메모리에 있을 때만(기기 저장분엔 없음)
      msg.textContent = '✓ 통화 녹음 ' + (rec.at ? hhmm(rec.at) : '') + (rec.sec ? ' · ' + durPad(rec.sec) : '') + ' — ' + (m.saved ? '정리해 둔 결과입니다' : '받아 적고 정리했습니다') + '. 확인하고 [접수]를 눌러 주세요.';
      if (m.ai) applyAi(m.ai); else if (m.aiErr) { $('#aiErr').textContent = m.aiErr; $('#cRes').classList.remove('is-off'); if (m.text) showTx(); }
      $('#goAi').textContent = ai ? 'AI로 다시 정리 ↓' : 'AI로 정리 ↓';
    }
    // AI 정리 결과 넣기: 당직자가 직접 적거나 고친 요약 · 고른 칸은 덮어쓰지 않습니다.
    function applyAi(r) {
      ai = r;
      $('#cRes').classList.remove('is-off');
      var sm = $('#csum');
      if (!sm.value.trim() || sm.value === aiText) { aiText = callGistLine(r); sm.value = aiText; }
      growSum();
      if (!touched.place) {
        if (r.locId && loc(r.locId)) { v.place = r.locId; v.free = ''; }
        else if (r.placeText) { v.place = 'free'; v.free = String(r.placeText).slice(0, 60); }
      }
      if (!touched.type && D.issueTypes.indexOf(r.type) >= 0) v.type = r.type;
      drawPick();
    }
    $('#goAi').addEventListener('click', function () {
      var txt = $('#ctext').value.trim(), b = this;
      if (!txt || st.busy || summing || autoBusy) return;
      var my = ++reqNo;
      summing = true; b.textContent = 'AI가 정리하는 중…'; $('#aiErr').textContent = ''; refresh();
      AI.summarizeCall({ transcript: txt, locations: D.locations.map(function (l) { return { id: l.id, name: l.name, place: l.place }; }) })
        .then(function (r) {
          if (my !== reqNo || !stillHere(gen)) return;
          summing = false;
          $('#cRes').classList.remove('is-off');
          if (r.failed) { $('#aiErr').textContent = aiFailText(r) + (hideTx ? ' 받아 적은 글을 보고 ② 칸에 직접 적거나 다시 정리해 주세요.' : ''); showTx(); }
          else applyAi(r);
          b.textContent = ai ? 'AI로 다시 정리 ↓' : 'AI로 정리 ↓';
          refresh();
        });
    });
    $('#callSubmit').addEventListener('click', function () {
      var err = $('#callErr'), txt = $('#ctext').value.trim(), sum = $('#csum').value.trim();
      if (st.busy) { err.textContent = '녹음을 받아 적는 중입니다. 끝난 뒤 접수해 주세요.'; return; }
      if (summing || autoBusy) { err.textContent = 'AI가 정리하는 중입니다. 끝난 뒤 접수해 주세요.'; return; }
      if (!txt && !(hideTx && sum)) { if (hideTx) { err.textContent = '통화 녹음을 고르거나 ② 칸에 통화 내용을 적어 주세요.'; $('#csum').focus(); } else { err.textContent = '통화 내용을 올리거나 적어 주세요.'; $('#ctext').focus(); } return; }
      var miss = [];
      if (!v.place) miss.push('장소');
      if (!v.type) miss.push('유형');
      if (miss.length) { err.textContent = miss.join(' · ') + '을(를) 골라 주세요.'; return; }
      if (!sum) { err.textContent = '요약을 적어 주세요. AI로 정리하거나 ② 칸에 직접 적습니다.'; $('#cRes').classList.remove('is-off'); $('#csum').focus(); return; }
      var ev = { kind: 'call', dir: 'in', at: (rec.at || new Date()).toISOString(), counterpart: '문의자', summary: sum };
      if (rec.sec > 0) ev.durationSec = rec.sec;   // 마지막으로 받아 적은 녹음의 길이
      var inc = Store.createIncident({
        source: 'call', locId: v.place !== 'free' ? v.place : null,
        placeText: v.place === 'free' ? v.free : '',
        placeStatus: v.place === 'free' ? 'free' : 'registered',
        report: sum, type: v.type,
        callAI: callSummaryOnly(ai), events: [Object.assign({ id: 'e0' }, ev)]
      });
      if (!inc) { err.textContent = '저장하지 못했습니다. 다시 시도해 주세요.'; return; }
      acceptAsActing(inc);
      if (recId || recRef) CallAuto.done(recId || recRef);   // 통화 녹음함: 접수함 · 저장해 둔 요약 지움
      go('#/incident/' + inc.id);
    });
    drawPick();
  };

  // ---------- 통화 녹음함 (안드로이드 앱 안에서만): 근무 중 통화 녹음이 쌓임. 줄마다 [접수] → 통화 기록(정리된 내용) ----------
  screens.calls = function () {
    var gen = screenGen;
    setTitle('통화 녹음함', true);
    chrome({ fab: false, menu: false });
    if (!CallAuto.on) { app.innerHTML = '<p class="notice">통화 녹음함은 당직ON 안드로이드 앱에서만 씁니다. <a href="#/call">통화 기록</a>에서 녹음 파일을 올려 주세요.</p>'; return; }
    app.innerHTML = '<div class="sx-inbox-setup" id="cbSetup" hidden></div>' +
      '<p class="sx-inbox-hint" id="cbHint">근무 중 통화가 끝나면 녹음을 받아 적고 AI로 정리해 둡니다. 확인하고 접수해 주세요.<br><small>' + esc(CallAuto.SETUP_TIP) + '</small></p>' +
      '<ul class="sx-inbox" id="cbList"><li class="sx-inbox-empty">불러오는 중…</li></ul>';
    // 배터리 '제한 없음' · '다른 앱 위에 표시'가 아직이면 안내 줄 + [설정 열기] (설정에서 돌아오면 다시 확인)
    function drawSetup() {
      CallAuto.setup().then(function (r) {
        if (!stillHere(gen)) return;
        var need = CallAuto.setupMsg(r || {}), box = $('#cbSetup');
        box.hidden = !need.length;
        if (!need.length) return;
        box.innerHTML = '<p>통화 녹음을 놓치지 않게 설정을 바꿔 주세요.</p><ul>' + need.map(function (t) { return '<li>' + esc(t.replace(/^·\s*/, '')) + '</li>'; }).join('') + '</ul>' +
          '<button type="button" class="btn btn-secondary" id="cbSet">설정 열기</button>';
        $('#cbSet').addEventListener('click', function () { CallAuto.openSettings().catch(function () { toast('설정 화면을 열지 못했습니다. 설정 › 애플리케이션 › 당직ON에서 바꿔 주세요.'); }); });
      }, function () {});
    }
    function draw() {
      drawSetup();
      CallAuto.inbox().then(function (items) {
        if (!stillHere(gen)) return;
        var ul = $('#cbList');
        if (!items.length) { ul.innerHTML = '<li class="sx-inbox-empty">아직 이번 근무의 통화 녹음이 없습니다.</li>'; return; }
        ul.innerHTML = items.map(function (it) {
          var d = new Date(it.date || Date.now()), s = Math.round((it.duration || 0) / 1000);
          var m = CallAuto.get(it.id), stt = CallAuto.busy(it.id) ? 'working' : (it.status === 'ready' && !(m && !m.err) ? 'new' : it.status);
          var done = stt === 'done';
          return '<li class="sx-inbox-row is-' + esc(stt) + '">' +
            '<span class="num sx-inbox-at">' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hhmm(d) + '</span>' +
            '<span class="sx-inbox-who"><b>' + esc(CallAuto.who(it.name)) + '</b><small><span class="num">' + (s ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : '') + '</span> · ' +
              '<span class="sx-inbox-st">' + esc(CallAuto.LABEL[stt] || stt) + '</span></small></span>' +
            (done ? '<span class="sx-inbox-done">접수함</span>'
              : '<a class="btn btn-primary sx-inbox-go" href="#/call?rec=' + encodeURIComponent(it.id) + '">접수</a>') + '</li>';
        }).join('');
      }, function () { if (stillHere(gen)) $('#cbList').innerHTML = '<li class="sx-inbox-empty">통화 녹음함을 읽지 못했습니다.</li>'; });
    }
    CallAuto.watch(gen, draw);
    draw();
  };

  // 사건 접수: 접수 방법 고르기
  screens.intake = function () {
    setTitle('특이사항 입력', true);   // '순찰 외 기록' → '특이사항 입력'
    app.innerHTML =
      '<p class="q-title">어떻게 접수할까요?</p>' +
      '<div class="big-actions fill">' +
      '<a class="big-act big-photo" href="#/new">' + icon('camera') + '<span>현장 사진</span></a>' +
      '<a class="big-act big-qr" href="#/call">' + icon('phone') + '<span>통화 기록</span></a>' +
      '</div>';   // 아래 안내 글 뺌
  };

  // 사건 목록
  // 목록은 아직 안 끝난 건(조치중)만. 완료한 건은 아래 '완료 N건 보기'로 펼침. '순찰 계속하기' 카드는 뺌(순찰 탭으로)
  screens.incidents = function (p, query) {
    setTitle('특이사항', false);
    chrome({ tabs: true });
    var all = S().incidents.slice();
    var list = all.filter(function (i) { return i.status !== '완료'; });
    var done = all.filter(function (i) { return i.status === '완료'; });
    var showDone = !!(query && query.done);
    function rowHtml(i) {
      return '<li><a class="inc-row" href="#/incident/' + i.id + '"><span class="inc-row-t"><strong>#' + i.no + ' ' + esc(i.type) + '</strong>' +
        // 접수 경로 아이콘 (전화 = 통화 접수, 카메라 = 순찰 중 · 현장 사진)
        '<span class="inc-src">' + icon(i.source === 'call' ? 'phone' : 'camera') + esc(placeName(i)) + ' · ' + sourceOf(i) + ' · <span class="num">' + T(i.createdAt) + '</span></span></span>' + statusPill(i) + '</a></li>';
    }
    app.innerHTML =
      (!list.length
        ? '<div class="empty"><p>' + (done.length ? '조치중인 특이사항이 없습니다.' : '기록된 특이사항이 없습니다.') + '</p></div>'
        : '<ul class="inc-list">' + list.map(rowHtml).join('') + '</ul>') +
      (done.length ? (showDone
        ? '<p class="inc-done-h">완료 <span class="num">' + done.length + '</span>건 · <a href="#/incidents">접기</a></p><ul class="inc-list is-done">' + done.map(rowHtml).join('') + '</ul>'
        : '<a class="inc-done-more" href="#/incidents?done=1">완료 <span class="num">' + done.length + '</span>건 보기 ›</a>') : '') +
      '<div class="dock"><a class="btn btn-primary btn-block btn-big" href="#/intake">+ 특이사항 입력</a></div>';
  };

  var EV_LABEL = { call: '통화', visit: '현장 확인', action: '조치', answer: '답변', status: '상태 확정' };

  function timelineHtml(i) {
    return '<ol class="timeline">' +
      '<li><strong>' + T(i.createdAt) + ' 접수</strong><span class="block">' + sourceOf(i, true) + '</span></li>' +
      i.events.map(function (e) {
        var title = EV_LABEL[e.kind] || e.kind;
        if (e.kind === 'action') title = e.done === true ? (e.forced ? '조치 완료 (당직자 판단 · 예정 표현 포함)' : '조치 완료') : (e.done === false ? '조치 예정·진행 중' : '조치');
        if (e.kind === 'call') title = (e.dir === 'out' ? '발신' : '수신') + ' 통화' + (e.counterpart ? ' · ' + e.counterpart : '') + (e.missed ? ' · 부재중' : '');
        var sub = e.kind === 'call'
          ? (e.missed ? '연결 안 됨 (시도 이력)' : (e.summary || e.text || '') + (e.durationSec ? ' · ' + dur(e.durationSec) : ''))
          : (e.kind === 'visit' ? (e.locId ? locName(e.locId) + ' · ' : '') + e.text : e.text);
        return '<li class="ev-' + e.kind + '"><strong>' + T(e.at) + ' ' + esc(title) + '</strong><span class="block">' + esc(sub) + '</span></li>';
      }).join('') + '</ol>';
  }

  // 접수 내용 (사건 상세의 접힌 칸 안): 제보 · 메모 · 보안점검 이상 · 사진(2장째부터) · AI 분석 · AI 통화 요약
  function intakeHtml(i) {
    return '<div class="sx-intake">' +
      '<p class="muted small">' + sourceOf(i, true) + ' · <span class="num">' + T(i.createdAt) + '</span></p>' +
      (i.report ? '<p><strong>제보 내용:</strong> ' + esc(i.report) + '</p>' : '') +
      (i.memo ? '<p><strong>메모:</strong> ' + esc(i.memo) + '</p>' : '') +
      (i.statusNote ? '<p><strong>상태 메모:</strong> ' + esc(i.statusNote) + '</p>' : '') +
      (i.badItems && i.badItems.length ? '<p>' + chip('bad', '보안점검 불량') + ' ' + esc(i.badItems.join(', ')) + '</p>' : '') +
      (i.photos && i.photos.length > 1 ? '<div class="photos">' + i.photos.slice(1).map(function (p, n) { return '<div class="photo"><img src="' + p + '" alt="현장 사진 ' + (n + 2) + '"></div>'; }).join('') + '</div>' : '') +
      (i.photoAI ? '<p>' + pill('ai', 'AI 사진 분석') + ' ' + esc((i.photoAI.item ? i.photoAI.item + ' · ' : '') + (i.photoAI.observation || '')) + '</p>' : '') +
      (i.callAI ? '<p>' + pill('ai', 'AI 통화 요약') + ' ' + esc(callGistLine(i.callAI)) + '</p>' : '') +
      '</div>';
  }

  // 사건 상세: 사진 · 처리 경과(접힘) · 담당 연락 · '한 일' → [완료]
  // '한 일' 칸의 글은 사건의 진행 메모(progressNote)로 남고(처리 경과로 옮기지 않음), 다시 들어와도 보이며 보고서 인계에 쓰입니다.
  // [완료]를 누르면 그 글을 '완료함' 조치(단순 문의는 답변)로 기록하고 완료로 확정합니다(완료 확정 요건 그대로 · 최종 판단은 당직자).
  // '한 일' 문구 버튼: 유형별로 자주 쓰는 짧은 문구. 누르면 칸에 덧붙고 당직자가 고칩니다(AI 없음 · 당직자가 고른 것만 완료 근거).
  // '예정'이 들어간 문구는 [완료] 때 인계로 남길지 한 번 묻습니다.
  var DID_PHRASES = {
    '출입문 미잠금': ['잠금 조치함', '내부 이상 없음 확인', '사진 다시 찍음', '해당 부서에 익일 통보 예정'],
    '전기·화재 위험': ['전원 차단함', '주변 가연물 치움', '현장 다시 확인함', '시설관리팀 점검 예정'],
    '누수': ['받침 둠', '전기기기 치움', '밸브 잠금', '누수 멈춘 것 확인', '시설관리팀 수리 예정'],
    '시설 파손': ['통행 막음', '파손 범위 사진 남김', '시설관리팀 수리 예정'],
    '보안·출입': ['외부인 없음 확인', '출입문 잠금', '112 신고함', '기획운영과에 보고함'],
    '환자·민원 문의': ['문의 내용 안내함', '간호부 당직에 연결함', '담당 부서 안내함'],
    '기타': ['현장 확인함', '담당 부서에 연락함']
  };
  screens.incident = function (id, query) {
    var i = Store.incident(id);
    if (!i) { screens.notFound(); return; }
    var gen = screenGen;
    // 보안점검 [이상] → 사진 → [접수]로 온 건(from=check): 한 일을 적기 전에는 나갈 수 없고(뒤로 · 하단 메뉴 막음),
    //   [완료](또는 '인계로 남기기')하면 순찰 지도로 돌아감. 한 일을 적어 두면 뒤로도 순찰 지도로
    var fromCheck = !!(query && query.from === 'check') && i.status !== '완료';
    var isAsk = i.type === '환자·민원 문의';
    var proc = AI.procedureFor(i.type, i.locId);
    var ct = proc.contacts[0] && proc.contacts[0].contact;
    var cpName = ct ? ct.dept + ' ' + ct.name : '';
    var done = i.status === '완료';
    var doneEv = done ? i.events.filter(function (e) { return (e.kind === 'action' && e.done === true) || e.kind === 'answer'; }).slice(-1)[0] : null;
    setTitle(incName(i), true);
    if (fromCheck) chrome({ tabs: false, fab: false, menu: false });
    app.innerHTML =
      '<div class="sx-meta"><p>' + esc(placeName(i)) + ' · ' + sourceOf(i, true) + ' · <span class="num">' + T(i.createdAt) + '</span></p>' + statusPill(i) + '</div>' +
      (i.photos && i.photos.length ? '<div class="sx-shot"><img src="' + i.photos[0] + '" alt="현장 사진"></div>' : '') +
      '<details class="sx-log" id="incLog"></details>' +
      (ct ? '<div class="sx-call"><span><small>' + esc(i.type) + ' 담당 연락</small><b>' + esc(ct.dept + ' · ' + ct.name) + '</b></span>' +
        '<a class="sx-tel" id="incTel" href="tel:' + esc(ct.phone) + '" aria-label="' + esc(ct.dept + ' ' + ct.name + '에게 전화') + '">전화</a></div>' : '') +
      (done
        ? '<p class="sx-done">완료' + (doneEv && doneEv.forced ? ' (당직자 판단)' : '') + ' · ' + esc(doneEv ? doneEv.text || '' : '') + ' · <span class="num">' + T(doneEv ? doneEv.at : i.statusConfirmedAt) + '</span></p>'
        : '<div class="field sx-field"><span id="incDidL">한 일</span>' +
          '<div class="sx-phr" role="group" aria-label="한 일 문구 넣기">' + (DID_PHRASES[i.type] || DID_PHRASES['기타']).map(function (p) {
            return '<button type="button" class="sx-phr-b" data-p="' + esc(p) + '">+ ' + esc(p) + '</button>';
          }).join('') + '</div>' +
          '<textarea id="incDid" rows="3" maxlength="1000" aria-labelledby="incDidL" placeholder="' + (isAsk ? '예: 주말 면회 시간 10~17시 안내' : '예: 배관 밸브 잠그고 누수 멈춘 것 확인') + '">' + esc(i.progressNote || '') + '</textarea></div>' +
          '<div class="sx-links"><button type="button" class="sx-link" id="incRec">＋ 통화 녹음 (선택)</button>' +
          (i.statusConfirmedAt ? '' : '<button type="button" class="sx-link is-blue" id="incAct">조치중으로 확정</button>') + '</div>' +
          '<div class="dock"><p class="error" id="incErr" role="alert"></p>' +
          '<button type="button" class="btn btn-sub btn-block btn-big sx-keep" id="incKeep">인계로 남기기</button>' +
          '<button type="button" class="btn btn-primary btn-block btn-big" id="incDone">완료</button></div>');

    function drawLog() {
      var x = Store.incident(id), lg = $('#incLog');
      if (!x || !lg) return;
      var open = lg.open;
      lg.innerHTML = '<summary><span>처리 경과 · 접수 내용</span><span class="sx-cnt">기록 ' + (x.events.length + 1) + '건</span></summary>' + timelineHtml(x) + intakeHtml(x);
      lg.open = open;
    }
    drawLog();

    // [전화]: 담당 부서 발신 통화를 처리 경과에 자동으로 남기고 전화 걸기는 그대로 진행합니다 (통화 내용은 없음)
    var tel = $('#incTel');
    if (tel) tel.addEventListener('click', function () {
      if (ct) telLog('contact', ct.deptId);
      if (Store.addEvent(id, { kind: 'call', dir: 'out', counterpart: cpName, summary: '', missed: false })) drawLog();
      else toast('통화 기록을 저장하지 못했습니다.');
    });
    if (done) return;

    var did = $('#incDid'), saveT = 0;
    // '한 일'을 사건에 저장합니다 (입력을 멈추면 · 칸을 벗어나면). 실패하면 안내하고 글은 칸에 그대로 둡니다.
    function saveNote() {
      clearTimeout(saveT);
      var x = Store.incident(id), val = did.value.trim();
      if (!x || (x.progressNote || '') === val) return true;
      if (!Store.updateIncident(id, { progressNote: val })) { $('#incErr').textContent = '한 일을 저장하지 못했습니다. 저장 공간을 확인해 주세요.'; return false; }
      did.defaultValue = did.value;   // 저장한 글은 '입력 중'으로 보지 않음 (서버 동기화 새로 그리기)
      return true;
    }
    did.addEventListener('input', function () {
      $('#incErr').textContent = '';
      clearTimeout(saveT);
      saveT = setTimeout(function () { if (stillHere(gen)) saveNote(); }, 700);
    });
    did.addEventListener('change', saveNote);
    if (fromCheck) backOverride = function () {
      saveNote();
      $('#incErr').textContent = '한 일을 적고 [완료] 또는 [인계로 남기기]를 눌러 주세요.'; did.focus();
    };
    // 문구 버튼: 칸 끝에 ', 문구'로 덧붙이고 바로 저장 (같은 문구가 이미 있으면 덧붙이지 않음)
    $all('.sx-phr-b').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.dataset.p, cur = did.value.replace(/[\s,]+$/, '');
        if (cur.indexOf(p) < 0) did.value = cur ? cur + ', ' + p : p;
        $('#incErr').textContent = '';
        saveNote();
        did.focus(); did.setSelectionRange(did.value.length, did.value.length);
      });
    });

    // 완료: 한 일을 '완료한 조치(문의는 답변)'로 남기고 완료 확정. (예전 '그래도 완료' 기록의 forced 표시는 처리 경과 · 보고서에서 그대로 보임)
    function complete(t) {
      var err = $('#incErr'), x = Store.incident(id);
      var kind = isAsk ? 'answer' : 'action', last = x.events[x.events.length - 1];
      // 앞서 조치는 남겼지만 완료 확정을 저장하지 못했으면 같은 조치를 또 남기지 않습니다
      if (!(last && last.kind === kind && last.done === true && last.text === t)) {
        var dev = { kind: kind, done: true, text: t };
        if (!Store.addEvent(id, dev)) { err.textContent = '저장하지 못했습니다. 다시 시도해 주세요.'; return; }
      }
      if (!Store.confirmStatus(id, '완료', '')) { drawLog(); err.textContent = '한 일은 기록했지만 완료로 확정하지 못했습니다. 다시 눌러 주세요.'; return; }
      Store.updateIncident(id, { progressNote: '' });   // 완료된 건은 인계에서 빠지므로 남아도 쓰이지 않음
      toast(incName(x) + ' 완료로 확정했습니다.');
      if (fromCheck) { go('#/map'); return; }
      render();
    }
    // [인계로 남기기]: 다 못 끝낸 일 — 적은 한 일을 남기고 상태는 조치중(다음 근무자 인계). '예정 · 내일' 낱말로 묻던 창 대신 버튼으로
    $('#incKeep').addEventListener('click', function () {
      var t = did.value.trim();
      if (!t) { $('#incErr').textContent = '지금까지 한 일과 남은 일을 적어 주세요. 인계에 그대로 들어갑니다.'; did.focus(); return; }
      if (!saveNote()) return;
      var x = Store.incident(id);
      if (x && !x.statusConfirmedAt && !Store.confirmStatus(id, '조치 중', '')) { $('#incErr').textContent = '상태를 저장하지 못했습니다. 다시 시도해 주세요.'; return; }
      toast(incName(x) + ' 조치중으로 인계에 남겼습니다.');
      if (fromCheck) go('#/map'); else render();
    });
    // 접수 때 상태 확정을 저장하지 못한 건만: '조치중'으로 확정
    var act = $('#incAct');
    if (act) act.addEventListener('click', function () {
      if (!saveNote()) return;
      if (!Store.confirmStatus(id, '조치 중', '')) { $('#incErr').textContent = '상태를 저장하지 못했습니다. 다시 시도해 주세요.'; return; }
      toast(incName(i) + ' 조치중으로 확정했습니다.');
      render();
    });
    $('#incDone').addEventListener('click', function () {
      var t = did.value.trim();
      if (!t) { $('#incErr').textContent = '한 일을 적어야 완료됩니다.'; did.focus(); return; }
      if (!saveNote()) return;
      $('#incErr').textContent = '';
      complete(t);
    });

    // ＋ 통화 녹음: 통화 기록과 같은 틀(① 통화 내용 → [AI로 정리 ↓] → ② AI 정리)을 아래 창으로. 녹음 · 받아 적은 글은 저장하지 않습니다.
    $('#incRec').addEventListener('click', function () {
      var rs = { no: 0, busy: false, msg: '', err: false, done: false, text: '' }, recSec = 0, reqNo = 0, summing = false, aiText = '';
      // 통화 방향은 고르지 않고 정합니다 (고르기 버튼 없음):
      //   [전화]로 남긴 발신 기록 중 아직 내용이 없는 것(1시간 안)이 있으면 그 건 전화에 요약을 채우고, 없으면 받은 전화로 기록합니다.
      var xi = Store.incident(id);
      var pend = xi.events.filter(function (e) { return e.kind === 'call' && e.dir === 'out' && !e.summary && !e.missed && Date.now() - new Date(e.at).getTime() < 3600000; }).slice(-1)[0];
      var callKind = pend ? 'fill' : 'in';
      var hideTx = AI.sttOn();   // 통화 기록 화면과 같게: 받아 적은 글은 숨기고 받아 적으면 바로 AI 정리
      var sh = openSheet({ title: '통화 녹음', cls: 'sx-rec-sheet', html:
        sxCard(1, hideTx ? '통화 녹음' : '통화 내용', recBtnHtml('iRec') +
          '<textarea id="iRecTxt" rows="3" maxlength="4000" aria-label="받아 적은 통화 내용" placeholder="녹음을 올리면 받아 적은 글이 들어갑니다. 직접 적어도 됩니다."' + (hideTx ? ' hidden' : '') + '></textarea>') +
        '<button type="button" class="sx-ai" id="iRecAi" disabled' + (hideTx ? ' hidden' : '') + '>AI로 정리 ↓</button>' +
        '<p class="error" id="iRecAiErr" role="alert"></p>' +
        sxCard(2, 'AI 정리', '<textarea id="iRecSum" class="sx-grow" rows="2" maxlength="300" aria-label="통화 요약" placeholder="' +
            (hideTx ? '녹음을 올리면 AI가 정리해 여기에 넣습니다. 녹음이 없으면 통화 내용을 직접 적어 주세요.' : 'AI로 정리하면 요약이 들어갑니다') + '"></textarea>',
          { cls: 'is-ai' + (AI.mode() === 'live' && !hideTx ? ' is-off' : ''), id: 'iRecRes' }) +
        '<p class="error" id="iRecErr" role="alert"></p>' +
        '<button type="button" class="btn btn-primary btn-block btn-big" id="iRecSave">기록에 넣기</button>' });
      var txt = sh.querySelector('#iRecTxt'), sum = sh.querySelector('#iRecSum'), aiBtn = sh.querySelector('#iRecAi');
      function refresh() { aiBtn.disabled = !txt.value.trim() || rs.busy || summing; }
      txt.addEventListener('input', function () { refresh(); sh.querySelector('#iRecErr').textContent = ''; });
      sum.addEventListener('input', function () { sh.querySelector('#iRecErr').textContent = ''; autoGrow(sum); });
      bindRec('iRec', rs, {
        gen: gen,
        box: function () { return document.body.contains(txt) ? txt : null; },   // 창을 닫았으면 반영하지 않음
        onBusy: refresh,
        doneMsg: hideTx ? '받아 적었습니다. AI가 정리합니다.' : '',
        onDone: function (sec) { recSec = sec; if (hideTx) setTimeout(function () { if (document.body.contains(aiBtn)) aiBtn.click(); }, 0); }
      });
      aiBtn.addEventListener('click', function () {
        var t = txt.value.trim();
        if (!t || rs.busy || summing) return;
        var my = ++reqNo;
        summing = true; aiBtn.textContent = 'AI가 정리하는 중…'; sh.querySelector('#iRecAiErr').textContent = ''; refresh();
        if (hideTx) aiBtn.hidden = false;   // 정리하는 동안 진행 표시
        AI.summarizeCall({ transcript: t }).then(function (r) {
          if (my !== reqNo || !stillHere(gen) || !document.body.contains(sum)) return;
          summing = false;
          sh.querySelector('#iRecRes').classList.remove('is-off');
          if (r.failed) {
            sh.querySelector('#iRecAiErr').textContent = aiFailText(r) + (hideTx ? ' 받아 적은 글을 보고 ② 칸에 직접 적거나 다시 정리해 주세요.' : '');
            txt.hidden = false;   // 실패하면 받아 적은 글 칸 · [AI로 정리]를 보여 줌
          }
          // 당직자가 직접 적거나 고친 요약은 덮어쓰지 않습니다
          else if (!sum.value.trim() || sum.value === aiText) { aiText = callGistLine(r); sum.value = aiText; autoGrow(sum); }
          aiBtn.textContent = r.failed ? 'AI로 정리 ↓' : 'AI로 다시 정리 ↓';
          if (hideTx) aiBtn.hidden = !r.failed;
          refresh();
        });
      });
      sh.querySelector('#iRecSave').addEventListener('click', function () {
        var e2 = sh.querySelector('#iRecErr'), s = sum.value.trim();
        if (rs.busy) { e2.textContent = '녹음을 받아 적는 중입니다. 끝난 뒤 넣어 주세요.'; return; }
        if (summing) { e2.textContent = 'AI가 정리하는 중입니다. 끝난 뒤 넣어 주세요.'; return; }
        if (!s) { e2.textContent = txt.value.trim() ? '요약을 적어 주세요. AI로 정리하거나 ② 칸에 직접 적습니다.' : (hideTx ? '녹음을 올리거나 ② 칸에 통화 내용을 적어 주세요.' : '통화 내용을 올리거나 적어 주세요.'); sh.querySelector('#iRecRes').classList.remove('is-off'); return; }
        var ok;
        if (callKind === 'fill') {
          var patch = { summary: s }; if (recSec > 0) patch.durationSec = recSec;
          ok = Store.fillCall(id, pend.id, patch);
        } else {
          var ev = { kind: 'call', dir: 'in', counterpart: cpName, summary: s, missed: false };
          if (recSec > 0) ev.durationSec = recSec;   // 마지막으로 받아 적은 녹음의 길이
          ok = Store.addEvent(id, ev);
        }
        if (!ok) { e2.textContent = '저장하지 못했습니다. 다시 시도해 주세요.'; return; }
        sh.close();
        toast('통화 기록을 넣었습니다.');
        drawLog();
      });
      if (!hideTx) txt.focus();
    });
  };

  // [접수]를 누르면 당직자가 '조치중'으로 확정한 것으로 봅니다(접수 뒤 상태 확정을 또 하지 않음).
  // 끝나면 사건 화면 '한 일'을 적고 [완료]로 확정합니다(완료 확정 요건은 그대로). 확정을 저장하지 못하면 '확정 전'으로 남고 안내합니다.
  function acceptAsActing(inc) {
    if (Store.confirmStatus(inc.id, '조치 중', '')) toast(incName(inc) + ' 접수했습니다. 상태: 조치중');
    else toast(incName(inc) + ' 기록했습니다. 상태는 아직 확정 전입니다. 사건 화면에서 확정해 주세요.');
  }

  // ---------- 본부 정시보고 ----------
  function autoReportText() {
    var st = S();
    var done = st.rounds.filter(function (r) { return r.endedAt; }).length;
    var cur = Store.curRound();
    var open = st.incidents.filter(function (i) { return i.status !== '완료'; });
    var pend = open.filter(function (i) { return i.status === '미결'; }).length;
    var acked = allOrders(st).filter(function (o) { return o.ackAt; });
    return '순찰 ' + done + '회 완료' + (cur ? '(' + cur.n + '회차 진행 중)' : '') + '.\n' +
      (st.incidents.length ? '특이사항 ' + st.incidents.length + '건 기록' + (open.length ? ', ' + open.length + '건 진행 중' + (pend ? '(미결 ' + pend + ')' : '') + ': ' + open.map(function (i) { return placeName(i) + ' ' + i.type; }).join(', ') : ', 모두 완료') + '.\n' : '') +
      (acked.length ? '본부 지시 확인함: ' + acked[acked.length - 1].text + '\n' : '') +
      (open.length ? '' : '특이사항 없음.');
  }

  screens.reports = function (p, query) {
    var st = S();
    var hq = D.staff.find(function (s) { return s.role === 'hq'; });
    var sentN = Number(query.sent) || 0;
    if (sentN) {
      var r = st.reports.find(function (x) { return x.n === sentN; });
      setTitle('정시보고', false);
      chrome({ meta: counter(st.reports.length, repN(), '회') });
      app.innerHTML =
        '<div class="done-wrap"><span class="done-mark" aria-hidden="true">✓</span>' +
        '<p class="done-t" id="repState">' + esc(repStateText(sentN)) + '</p>' +
        '<p class="muted center"><span class="num">' + (r ? T(r.sentAt) : '') + '</span> · ' + esc(hq.dept + ' ' + hq.grade + ' ' + hq.name) + '</p>' +
        '<p class="muted center small" id="repSub">' + esc(repSubText(sentN)) + '</p></div>' +
        // 시연: 보낸 직후 바로 본부 화면으로 (README 시연 7단계)
        '<button type="button" class="btn btn-ghost btn-block" id="hqDemo">본부 화면 보기 (시연)</button>' +
        '<div class="dock"><a class="btn btn-primary btn-block btn-big" href="#/home">할일로 돌아가기</a></div>';
      $('#hqDemo').addEventListener('click', function () {
        if (!Store.login(D.staff.find(function (x) { return x.role === 'hq'; }))) { toast('화면을 바꾸지 못했습니다. 다시 시도해 주세요.'); return; }
        go('#/hq');
      });
      return;
    }
    var nextN = st.reports.length + 1;
    var orders = allOrders(st);
    var acked = orders.filter(function (o) { return o.ackAt; }).slice(-1)[0];
    var pendO = orders.filter(function (o) { return !o.ackAt; })[0];
    var past = st.reports.slice().reverse().map(function (r) {
      var by = r.reply ? staff(r.reply.by) : null;
      var rp = REP_PILL[repState(r.n)[0]];
      return '<li class="rep-past"><div class="row-between"><strong>' + r.n + '회차 · <span class="num">' + T(r.sentAt) + '</span></strong><span class="chips">' + pill(rp[0], rp[1]) + (r.reply ? ' ' + pill('ok', '본부 회신') : '') + '</span></div>' +
        '<p class="small">' + esc(r.text) + '</p>' +
        (r.reply ? '<p class="small"><strong>본부 ' + (r.reply.kind === 'order' ? '지시' : '확인') + ' · ' + esc(by.name) + ' · ' + T(r.reply.at) + '</strong> ' + esc(r.reply.text) +
          (r.reply.kind === 'order' ? (r.ackAt ? ' <span class="muted">(' + T(r.ackAt) + ' 확인함)</span>' : ' <a class="link-inline" href="#/order/r' + r.n + '">지시 확인하기</a>') : '') + '</p>' : '') + '</li>';
    }).join('');
    if (nextN > repN()) {
      setTitle('정시보고', true);
      app.innerHTML = '<p class="notice ok" id="repAll">' + esc(repAllText()) + '</p><ul class="rep-list">' + past + '</ul>' +
        '<button type="button" class="btn btn-ghost btn-block" id="hqDemo">본부 화면 보기 (시연)</button>';
    } else {
      setTitle('정시보고 ' + nextN + '회차', true);
      app.innerHTML =
        (repTime(nextN) ? '<p class="rep-due">' + icon('clock') + '<span>보고 시각 <b class="num">' + repTime(nextN) + '</b> <span class="muted">· 본부 지정 (' + esc(repKind()) + ' ' + repN() + '회: ' + esc(window.RepPlan.times(repKind()).join(', ')) + ')</span></span></p>' : '') +
        (acked ? '<a class="order-ok" href="#/order/' + acked.id + '"><span class="ok-dot" aria-hidden="true">✓</span><span><strong>본부 지시 확인함 · <span class="num">' + T(acked.ackAt) + '</span></strong><span>' + esc(senderLine(acked.by)) + '</span></span></a>' : '') +
        (pendO ? '<a class="order-new" href="#/order/' + pendO.id + '">' + pill('ai', '새 지시') + ' 본부 지시를 먼저 확인하세요 ›</a>' : '') +
        '<label class="rep-label" for="repText">본부로 보낼 내용 (자동 작성)</label>' +
        '<textarea id="repText" class="rep-box" rows="5">' + esc(autoReportText()) + '</textarea>' +
        '<p class="muted small">받는 사람: ' + esc(senderLine(hq.id)) + ' · 소속기관·당직자·보고 시각은 로그인 정보로 자동 기록됩니다.</p>' +
        (past ? '<details class="card"><summary><strong>보낸 정시보고 ' + st.reports.length + '건</strong></summary><ul class="rep-list">' + past + '</ul></details>' : '') +
        '<button type="button" class="btn btn-ghost btn-block" id="hqDemo">본부 화면 보기 (시연)</button>' +
        '<div class="dock"><p class="error" id="repErr" role="alert"></p><button type="button" class="btn btn-primary btn-block btn-big" id="repSend">본부에 보내기</button></div>';
      $('#repSend').addEventListener('click', function () {
        var t = $('#repText').value.trim();
        if (!t) { $('#repErr').textContent = '보고 내용을 적어 주세요.'; return; }
        if (!Store.sendReport(t)) { $('#repErr').textContent = '저장하지 못했습니다. 다시 시도해 주세요.'; return; }
        go('#/reports?sent=' + nextN);
      });
    }
    $('#hqDemo').addEventListener('click', function () {
      Store.login(D.staff.find(function (s) { return s.role === 'hq'; }));
      go('#/hq');
    });
  };

  // 본부 지시 확인: 보낸 사람 직급·부서·성명과 내용을 확인하고 체크해야 '지시 확인 완료'
  screens.order = function (id) {
    var st = S();
    var o = allOrders(st).find(function (x) { return x.id === id; });
    if (!o) { screens.notFound(); return; }
    var by = staff(o.by) || {};
    setTitle('본부 지시사항', true);
    chrome({ meta: '<span class="ab-meta"><span class="num">' + T(o.at) + '</span> 수신</span>' });
    app.innerHTML =
      '<div class="kv3"><div><span>직급</span><strong>' + esc(by.grade || '') + '</strong></div><div><span>부서</span><strong>' + esc(by.dept || '') + '</strong></div><div><span>성명</span><strong>' + esc(by.name || '') + '</strong></div></div>' +
      '<section class="order-box"><p class="order-k">지시 내용</p><p>' + esc(o.text) + '</p></section>' +
      (o.ackAt
        ? '<p class="notice ok">' + T(o.ackAt) + ' 지시 확인함</p><div class="dock"><a class="btn btn-primary btn-block btn-big" href="#/reports">정시보고로 가기</a></div>'
        : '<button type="button" class="ack-check" id="ackChk" aria-pressed="false"><span class="ack-box" aria-hidden="true"></span><span>보낸 사람의 직급·부서·성명과 지시 내용을 확인했습니다</span></button>' +
          '<div class="dock"><button type="button" class="btn btn-primary btn-block btn-big" id="ackBtn" disabled>지시 확인 완료</button></div>');
    var chk = $('#ackChk');
    if (chk) {
      chk.addEventListener('click', function () {
        var on = chk.getAttribute('aria-pressed') !== 'true';
        chk.setAttribute('aria-pressed', String(on));
        $('#ackBtn').disabled = !on;
      });
      $('#ackBtn').addEventListener('click', function () {
        var ok = o.kind === 'order' ? Store.ackOrder(o.id) : Store.ackReport(o.n);
        if (!ok) { toast('저장하지 못했습니다. 다시 시도해 주세요.'); return; }
        toast('본부 지시를 확인했습니다.');
        go('#/reports');
      });
    }
  };

  // 본부가 정한 정시보고 시각 (n회차, 없으면 '')
  function repKind() { var sh = S().shift; return sh ? sh.kind : ''; }
  function repTime(n) { return window.RepPlan.time(repKind(), n); }   // 그 당직의 n회차 시각 (근무 시간에 맞춰 나눈 것)
  function repN() { return window.RepPlan.count(repKind()); }   // 그 당직의 하루 정시보고 횟수
  var hqTimesDraft = null;   // 본부 화면에서 고치는 중인 정시보고 시각 (저장 전)
  // 본부 당직자 화면
  function hqBackDuty() {
    $('#backDuty').addEventListener('click', function () {
      var sh = S().shift;
      if (!sh) { Store.logout(); go('#/login'); return; }
      Store.login(staff(sh.actualStaffId));
      go('#/home');
    });
  }
  screens.hq = function (sub) {
    if (sub === 'obit') { hqObit(); return; }
    setTitle('지시사항 하달', false);
    chrome({ fab: false, theme: 'hq', meta: '<span class="pill pill-hq">본부 당직</span>' });
    var st = S();
    var u = me();
    var duty = st.shift ? staff(st.shift.actualStaffId) : null;
    var sent = (st.orders || []).slice().reverse();
    var obits = st.obits || [];
    var waitN = obits.filter(function (o) { return o.status === '승인 대기'; }).length;
    app.innerHTML =
      (obits.length ? '<a class="order-new" href="#/hq/obit">' + pill(waitN ? 'warn' : 'ok', '부고 승인') + ' ' + (waitN ? '승인 대기 ' + waitN + '건 · 문자 미리보기 확인 ›' : '보고된 부고 ' + obits.length + '건 보기 ›') + '</a>' : '') +
      '<section class="card"><p class="muted small">보내는 사람</p><p class="big-line"><strong>' + esc(senderLine(u.id)) + '</strong></p>' +
      '<p class="muted small">받는 곳: 소속기관 당직자 ' + esc(duty ? duty.name : '(근무 시작 전)') + '</p></section>' +
      hqTimesHtml() +
      '<label class="field"><span class="lbl-lg">지시사항</span><textarea id="orderText" rows="5" placeholder="예: 야간 강풍 예보가 있습니다. 순찰 때 창문·출입문 잠금을 중점 확인하고 1회 정시보고에 결과를 포함해 주세요."></textarea></label>' +
      '<p class="muted small">소속기관의 1회 정시보고 전에 보냅니다.</p>' +
      (sent.length ? '<details class="card" open><summary><strong>하달한 지시 ' + sent.length + '건</strong></summary><ul class="rep-list">' + sent.map(function (o) {
        return '<li class="rep-past"><div class="row-between"><strong class="num">' + T(o.at) + '</strong>' + (o.ackAt ? pill('ok', T(o.ackAt) + ' 확인') : pill('warn', '확인 전')) + '</div><p class="small">' + esc(o.text) + '</p></li>';
      }).join('') + '</ul></details>' : '') +
      '<button type="button" class="btn btn-ghost btn-block" id="backDuty">당직폰 화면으로 돌아가기 (시연)</button>' +
      '<div class="dock"><p class="error" id="ordErr" role="alert"></p><button type="button" class="btn btn-ai btn-block btn-big" id="ordSend">소속기관에 하달</button></div>';

    bindHqTimes();
    $('#ordSend').addEventListener('click', function () {
      var t = $('#orderText').value.trim();
      if (!t) { $('#ordErr').textContent = '지시사항을 적어 주세요.'; $('#orderText').focus(); return; }
      if (!Store.sendOrder(t)) { $('#ordErr').textContent = '저장하지 못했습니다. 다시 시도해 주세요.'; return; }
      toast('소속기관에 지시사항을 하달했습니다.');
      render();
    });
    hqBackDuty();
  };
  // [본부] 정시보고 시각 정하기: 회차마다 시각(시간 고르기 창) · 추가 · 빼기 → [저장]. 시각 수가 정시보고 횟수
  function hqTimesHtml() {
    var saved = Array.isArray(D.hqReportTimes) && D.hqReportTimes.length ? D.hqReportTimes : null;
    var td = hqTimesDraft || (saved ? saved.slice() : []);
    var dirty = !!hqTimesDraft;
    return '<section class="card hq-times-card"><div class="row-between"><strong>정시보고 시각</strong><span class="muted small">' + (saved ? '하루 시각 ' + saved.length + '개' : '시각 미정 · 하루 ' + D.hqReports + '회(관리자 설정)') + '</span></div>' +
      '<div class="hq-times">' + (td.length ? td.map(function (t, i) {
        return '<div class="hq-time-row"><b>' + (i + 1) + '회</b>' + tpField('hqT' + i, { mode: 'time', value: t, label: (i + 1) + '회 정시보고 시각', now: false, onPick: function (v) { var d = (hqTimesDraft || td).slice(); d[i] = v; hqTimesDraft = d; render(); } }) +
          '<button type="button" class="hq-time-del" data-tdel="' + i + '" aria-label="' + (i + 1) + '회 시각 빼기"' + (td.length <= 1 ? ' disabled' : '') + '>✕</button></div>';
      }).join('') : '<p class="muted small">아직 정한 시각이 없습니다. [+ 시각 추가]로 넣어 주세요.</p>') + '</div>' +
      '<div class="hq-time-acts"><button type="button" class="btn btn-ghost" id="hqTAdd"' + (td.length >= 12 ? ' disabled' : '') + '>+ 시각 추가</button>' +
      '<button type="button" class="btn btn-primary" id="hqTSave"' + (dirty && td.length ? '' : ' disabled') + '>' + (dirty ? '저장' : '저장됨') + '</button></div>' +
      (td.length ? '<p class="hq-split small">' + ['평일 숙직', '주말 일직', '주말 숙직'].map(function (kd) {
        var keep = D.hqReportTimes; D.hqReportTimes = td; var tt = window.RepPlan.times(kd); D.hqReportTimes = keep;   // 고치는 중인 목록으로 미리 보기
        return '<span><b>' + kd + '</b> ' + (tt.length ? tt.join(' · ') + ' (' + tt.length + '회)' : '근무 시간 안 시각 없음 → ' + D.hqReports + '회') + '</span>';
      }).join('') + '</p>' : '') +
      '<p class="muted small">하루 시각을 모두 넣으면 당직마다 근무 시간(관리자 설정 › 당직 운영) 안에 드는 시각만 그 당직자에게 보입니다(최대 12개).</p></section>';
  }
  function bindHqTimes() {
    bindTp();
    var cur = function () { return (hqTimesDraft || (Array.isArray(D.hqReportTimes) ? D.hqReportTimes : [])).slice(); };
    var add = $('#hqTAdd');
    if (add) add.addEventListener('click', function () {
      var d = cur(), last = d[d.length - 1], h = last ? (+last.slice(0, 2) + 4) % 24 : 22;
      var t = ('0' + h).slice(-2) + ':00'; while (d.indexOf(t) >= 0) { h = (h + 1) % 24; t = ('0' + h).slice(-2) + ':00'; }
      d.push(t); hqTimesDraft = d; render();
      setTimeout(function () { var b = $('[data-tp="hqT' + (d.length - 1) + '"]'); if (b) b.click(); }, 0);   // 넣자마자 시각 고르기 창
    });
    $all('[data-tdel]').forEach(function (b) { b.addEventListener('click', function () { var d = cur(); d.splice(+b.dataset.tdel, 1); hqTimesDraft = d; render(); }); });
    var sv = $('#hqTSave');
    if (sv) sv.addEventListener('click', function () {
      var d = cur();
      if (d.some(function (t, i) { return d.indexOf(t) !== i; })) { toast('같은 시각이 두 번 있습니다. 하나를 바꾸거나 빼 주세요.'); return; }
      sv.disabled = true; sv.textContent = '저장하는 중…';
      Store.sync.setReportTimes(d).then(function (r) {
        hqTimesDraft = null;
        toast('정시보고 시각을 저장했습니다 (' + d.join(', ') + '). 당직마다 근무 시간 안의 시각만 보입니다.' + (r.server ? '' : ' ' + r.reason));
        render();
      }, function (e) { sv.disabled = false; sv.textContent = '저장'; toast(e.message); });
    });
  }
  // [본부] 부고 승인 · 문자 미리보기
  function hqObit() {
    setTitle('부고 승인', true);
    backOverride = function () { go('#/hq'); };
    chrome({ fab: false, theme: 'hq', meta: '<span class="pill pill-hq">본부 당직</span>' });
    var obits = (S().obits || []).slice().reverse();
    app.innerHTML =
      (!obits.length ? '<p class="muted">보고된 부고가 없습니다.</p>' : obits.map(function (o) {
        return '<section class="card"><div class="row-between"><strong>' + esc(obitTitle(o)) + '</strong>' + pill(o.status === '승인' ? 'ok' : (o.status === '반려' ? 'bad' : 'warn'), o.status) + '</div>' +
          '<p class="muted small">보고: 소속기관 ' + esc(personLine(o.by)) + ' · ' + T(o.at) + '</p>' +
          '<p class="sms">' + esc(obitSms(o)).replace(/\n/g, '<br>') + '</p>' +
          '<p class="note-dash">승인 뒤 SMS 서버로 전 직원 발송 (MVP에서는 승인 기록만 남고 문자는 나가지 않습니다)</p>' +
          (o.status === '승인 대기' ? '<div class="btn-row2"><button type="button" class="btn btn-reject" data-ob="' + o.id + '" data-v="반려">반려</button><button type="button" class="btn btn-ai btn-big" data-ob="' + o.id + '" data-v="승인">승인</button></div>' : '') +
          '</section>';
      }).join('')) +
      '<button type="button" class="btn btn-ghost btn-block" id="backDuty">당직폰 화면으로 돌아가기 (시연)</button>';
    $all('[data-ob]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!Store.reviewObit(b.dataset.ob, b.dataset.v)) { toast('저장하지 못했습니다.'); return; }
        toast('부고를 ' + b.dataset.v + '했습니다.' + (b.dataset.v === '승인' ? ' (시연: 문자는 보내지 않습니다)' : ''));
        render();
      });
    });
    hqBackDuty();
  }

  // ---------- 부고 등록 → 본부 보고 · 승인 ----------
  // MVP 범위: 등록 · 본부 보고 · 본부 승인/반려 기록까지. 전 직원 문자 발송(SMS 서버)은 하지 않습니다.
  var OBIT_KINDS = ['부친상', '모친상', '빙부상', '빙모상', '조부상', '조모상', '배우자상', '본인상', '기타'];
  function obitTitle(o) { var s = staff(o.staffId) || {}; return [s.dept, s.name, s.grade, o.kind].filter(Boolean).join(' '); }
  function obitWhen(iso) {
    if (!iso) return '';
    var d = new Date(iso); var DAYS = ['일', '월', '화', '수', '목', '금', '토'];
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일(' + DAYS[d.getDay()] + ') ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }
  function obitSms(o) {
    return '[부고] ' + obitTitle(o) + '\n발인: ' + obitWhen(o.out) + '\n장례식장: ' + o.hall + '\n장지: ' + o.burial;
  }
  var obitDraft = null; // 작성 중인 부고 (화면 사이에서만 유지)
  // 저장할 부고 종류: [기타]면 직접 적은 글
  function obitKindOf(d) { return d.kind === '기타' ? (String(d.etc || '').trim().slice(0, 10) || '기타') : d.kind; }

  screens.obit = function (id) {
    if (id) { obitStatus(id); return; }
    var d = obitDraft = obitDraft || { step: 1, staffId: '', q: '', kind: '모친상', out: '', hall: '', burial: '' };
    var people = D.staff.filter(function (s) { return s.role === 'duty'; });
    if (d.step === 1) {
      setTitle('부고 등록', true);
      chrome({ meta: counter(1, 3) });
      backOverride = function () { obitDraft = null; go('#/contacts'); };
      var hits = d.q ? people.filter(function (s) { return s.name.indexOf(d.q) >= 0 || s.dept.indexOf(d.q) >= 0; }) : [];
      app.innerHTML =
        '<label class="q-label" for="who">부고 대상 직원</label>' +
        '<div class="search-box">' + icon('search') + '<input id="who" type="search" placeholder="이름 또는 부서로 찾기" value="' + esc(d.q) + '" autocomplete="off"></div>' +
        '<div id="hits">' + hitsHtml(hits) + '</div>' +
        '<p class="q-label">부고 종류</p>' +
        '<div class="kind-grid">' + OBIT_KINDS.map(function (k) { return '<button type="button" class="kind-btn" data-k="' + k + '" aria-pressed="' + (k === d.kind) + '">' + k + '</button>'; }).join('') + '</div>' +
        // [기타]를 누르면 종류를 직접 적는 칸(10자). 적은 글이 종류로 저장돼 보고 제목 · 문자에 들어감(예: 숙부상)
        '<label class="field ob-etc" id="obEtcBox"' + (d.kind === '기타' ? '' : ' hidden') + '><span>부고 종류 직접 입력</span><input id="obEtc" type="text" maxlength="10" value="' + esc(d.etc || '') + '" placeholder="예: 숙부상" autocomplete="off"></label>' +
        '<div class="dock"><p class="error" id="obErr" role="alert"></p><button type="button" class="btn btn-primary btn-block btn-big" id="obNext">다음</button></div>';
      function hitsHtml(h) {
        if (!d.q) return '';
        if (!h.length) return '<p class="hit-none">찾는 직원이 없습니다.</p>';
        return h.map(function (s) { return '<button type="button" class="hit' + (s.id === d.staffId ? ' is-sel' : '') + '" data-s="' + s.id + '">' + esc(s.name + ' · ' + s.dept + ' · ' + s.grade) + '</button>'; }).join('');
      }
      function bindHits() { $all('.hit').forEach(function (b) { b.addEventListener('click', function () { d.staffId = b.dataset.s; d.q = staff(d.staffId).name; $('#who').value = d.q; $('#hits').innerHTML = hitsHtml([staff(d.staffId)]); bindHits(); }); }); }
      $('#who').addEventListener('input', function () {
        d.q = this.value.trim(); d.staffId = '';
        var h = d.q ? people.filter(function (s) { return s.name.indexOf(d.q) >= 0 || s.dept.indexOf(d.q) >= 0; }) : [];
        if (h.length === 1 && h[0].name === d.q) d.staffId = h[0].id;
        $('#hits').innerHTML = hitsHtml(h); bindHits();
      });
      bindHits();
      $all('.kind-btn').forEach(function (b) { b.addEventListener('click', function () {
        d.kind = b.dataset.k; $all('.kind-btn').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
        $('#obEtcBox').hidden = d.kind !== '기타'; if (d.kind === '기타') $('#obEtc').focus();   // 다른 종류를 눌러도 적던 글은 남김
      }); });
      $('#obEtc').addEventListener('input', function () { d.etc = this.value; });
      $('#obNext').addEventListener('click', function () {
        if (!d.staffId) { $('#obErr').textContent = '부고 대상 직원을 찾아 골라 주세요.'; $('#who').focus(); return; }
        if (d.kind === '기타' && !String(d.etc || '').trim()) { $('#obErr').textContent = '부고 종류를 입력해 주세요.'; $('#obEtc').focus(); return; }
        d.step = 2; render();
      });
      return;
    }
    if (d.step === 2) {
      setTitle('부고 등록', true);
      chrome({ meta: counter(2, 3) });
      backOverride = function () { d.step = 1; render(); };
      app.innerHTML =
        '<div class="field-lg"><span>발인 일시</span>' + tpField('out', { mode: 'datetime', value: d.out, now: false, label: '발인 일시', placeholder: '발인 날짜 · 시각 고르기' }) + '</div>' +
        '<label class="field-lg"><span>장례식장 · 호실</span><input id="hall" type="text" value="' + esc(d.hall) + '" placeholder="예: ○○장례식장 3호실"></label>' +
        '<label class="field-lg"><span>장지</span><input id="burial" type="text" value="' + esc(d.burial) + '" placeholder="예: ○○추모공원"></label>' +
        '<p class="muted small">시연에서는 가상의 장례식장·장지를 적어 주세요.</p>' +
        '<div class="dock"><p class="error" id="obErr" role="alert"></p><button type="button" class="btn btn-primary btn-block btn-big" id="obNext">다음</button></div>';
      bindTp();
      $('#obNext').addEventListener('click', function () {
        d.out = $('#out').value; d.hall = $('#hall').value.trim(); d.burial = $('#burial').value.trim();
        if (!d.out || !d.hall) { $('#obErr').textContent = '발인 일시와 장례식장을 적어 주세요.'; return; }
        d.step = 3; render();
      });
      return;
    }
    setTitle('확인 후 보고', true);
    chrome({ meta: counter(3, 3) });
    backOverride = function () { d.step = 2; render(); };
    var u = me();
    app.innerHTML =
      '<p class="muted">아래 내용으로 본부에 보고하겠습니다</p>' +
      '<section class="obit-card"><div class="obit-band"><span>부고</span><strong>' + esc(obitTitle({ staffId: d.staffId, kind: obitKindOf(d) })) + '</strong></div>' +
      '<dl class="obit-kv"><dt>발인</dt><dd class="num">' + esc(obitWhen(d.out)) + '</dd><dt>장례식장</dt><dd>' + esc(d.hall) + '</dd><dt>장지</dt><dd>' + esc(d.burial || '-') + '</dd>' +
      '<dt>등록</dt><dd>' + esc(personLine(u.id)) + '</dd></dl></section>' +
      '<p class="muted small">본부가 승인하면 전 직원에게 부고 문자가 나갑니다. 문자 발송은 다음 단계에서 연결합니다.</p>' +
      '<div class="dock"><p class="error" id="obErr" role="alert"></p><button type="button" class="btn btn-primary btn-block btn-big" id="obSend">본부에 보고</button>' +
      '<button type="button" class="link-btn dock-link" id="obFix">내용 고치기</button></div>';
    $('#obFix').addEventListener('click', function () { d.step = 1; render(); });
    $('#obSend').addEventListener('click', function () {
      var o = Store.addObit({ staffId: d.staffId, kind: obitKindOf(d), out: d.out, hall: d.hall, burial: d.burial });
      if (!o) { $('#obErr').textContent = '저장하지 못했습니다. 다시 시도해 주세요.'; return; }
      obitDraft = null;
      go('#/obit/' + o.id);
    });
  };

  // 보고 완료 · 승인 대기 (상태 단계 표시)
  function obitStatus(id) {
    var o = (S().obits || []).find(function (x) { return x.id === id; });
    if (!o) { screens.notFound(); return; }
    setTitle('부고 보고', true);
    backOverride = function () { go('#/contacts'); };
    var appr = o.status === '승인', rej = o.status === '반려';
    app.innerHTML =
      '<p class="done-t left">' + (rej ? '본부가 반려했습니다' : '본부에 보고했습니다') + '</p>' +
      '<p class="muted">' + esc(obitTitle(o)) + ' · <span class="num">' + T(o.at) + '</span></p>' +
      '<ol class="steps">' +
      '<li class="st-done"><i>✓</i><span><strong>소속기관 등록 · 보고</strong><span>' + esc((staff(o.by) || {}).name || '') + ' · ' + T(o.at) + '</span></span></li>' +
      (appr ? '<li class="st-done"><i>✓</i><span><strong>본부 승인</strong><span>' + T(o.reviewedAt) + '</span></span></li>'
        : rej ? '<li class="st-bad"><i>!</i><span><strong>본부 반려</strong><span>' + T(o.reviewedAt) + ' · 내용을 확인해 다시 등록해 주세요</span></span></li>'
        : '<li class="st-cur"><i></i><span><strong>본부 승인 대기</strong><span>승인되면 할일에 알려 드립니다</span></span></li>') +
      '<li class="st-out"><i></i><span><strong>전 직원 부고 문자 발송</strong><span>본부 승인 후 발송 · 시연에서는 문자를 보내지 않습니다</span></span></li>' +
      '</ol>' +
      '<details class="card"><summary><strong>보고한 내용 · 문자 미리보기</strong></summary><p class="sms">' + esc(obitSms(o)).replace(/\n/g, '<br>') + '</p></details>' +
      (o.status === '승인 대기' ? '<button type="button" class="btn btn-ghost btn-block" id="hqObitDemo">본부 승인 화면 보기 (시연)</button>' : '') +
      '<div class="dock"><a class="btn btn-primary btn-block btn-big" href="#/contacts">연락망으로 돌아가기</a></div>';
    var hd = $('#hqObitDemo');
    if (hd) hd.addEventListener('click', function () {
      Store.login(D.staff.find(function (s) { return s.role === 'hq'; }));
      go('#/hq/obit');
    });
  }

  // ---------- 근무 완료: AI 보고서·인계사항 초안 ----------
  // ---------- 서식 인쇄: 실제 「당직근무일지」·「당직근무자 보안점검표」 모양 ----------
  // 서술 칸(발견사실·지시·조치·보고·인계·특이사항)은 확정한 보고서 글의 '■ 칸 이름' 아래 내용을,
  // 시각·이름·연락 칸은 원기록을 그대로 씁니다. 원기록에 없는 칸은 '해당 없음'·'입력 필요' 등을 적습니다.
  // 미리보기에서는 자동 작성 칸(auto)을 파란 글씨, 당직자 확인 칸(need)을 노란 바탕으로 보이고, 인쇄할 때는 색을 뺍니다(style.css).
  // 보고서 칸 나누기 · 서식 출력은 js/forms.js (관리자 페이지와 함께 씀)
  function reportSections(text) { return Forms.reportSections(text); }
  function reportItems(text) { return Forms.reportItems(text); }

  // ---------- 보고서: 시작 → 칸별 확인 → 확정 ----------
  // 보고서 탭 위쪽: 본부 정시보고
  // 보고서 시작 아이콘: 문서에 줄이 차례로 써지고 펜이 지나갑니다. 움직임 줄이기 설정이면 멈춤
  // 보고서 초안 만드는 동안 보이는 진행 창: 문서에 줄이 써지는 그림 · 흐르는 막대 · 단계 문구 · 지난 초.
  //   실제 진행률은 알 수 없어 단계 문구는 차례로 바뀌는 안내일 뿐입니다. 결과가 오면(실패 포함) 닫습니다.
  function draftWait(pr) {
    var steps = ['순찰 기록을 읽는 중', '특이사항을 정리하는 중', '정시보고 · 본부 지시를 모으는 중', '보고서 문장을 다듬는 중'];
    var el = document.createElement('div');
    el.className = 'dw-back';
    el.innerHTML = '<div class="dw-card" role="status" aria-live="polite">' +
      '<span class="dw-ic">' + RP_ICON + '</span>' +
      '<p class="dw-t">AI가 보고서 초안을 만드는 중</p>' +
      '<p class="dw-step" id="dwStep">' + steps[0] + '…</p>' +
      '<span class="dw-bar" aria-hidden="true"><i></i></span>' +
      '<p class="dw-sec muted small"><span class="num" id="dwSec">0</span>초 · 화면을 닫지 말고 기다려 주세요</p></div>';
    document.body.appendChild(el);
    var t0 = Date.now(), k = 0;
    var tick = setInterval(function () {
      var sec = Math.floor((Date.now() - t0) / 1000);
      var se = el.querySelector('#dwSec'); if (se) se.textContent = sec;
      if (sec > 0 && sec % 4 === 0 && k < steps.length - 1) { k++; var st = el.querySelector('#dwStep'); if (st) st.textContent = steps[k] + '…'; }
    }, 1000);
    function close() { clearInterval(tick); if (el.parentNode) el.parentNode.removeChild(el); }
    return Promise.resolve(pr).then(function (r) { close(); return r; }, function (e) { close(); throw e; });
  }
  var RP_ICON = '<svg class="ic rp-ic" aria-hidden="true" viewBox="0 0 24 24"><path d="M6 3h9l4 4v14H6z" style="fill:#fff"/><path d="M14 3v5h5"/>' +
    '<path class="rp-l rp-l1" d="M9 12h7"/><path class="rp-l rp-l2" d="M9 15h7"/><path class="rp-l rp-l3" d="M9 18h8"/>' +
    '<g class="rp-pen"><path d="M0 0l.4-1.6 4-4 1.2 1.2-4 4z" style="fill:#f5a524" stroke-width=".6"/></g></svg>';
  var reportChecks = null; // 보고서 확인: 칸별 확인 상태 (같은 AI 초안 동안만 유지)
  function reportHub() {
    var n = S().reports.length;
    // 제출 문서(미리보기 · 인쇄) 카드는 뺐습니다(디자인 '보관함'). 인쇄는 관리자 페이지 '당직 결과 조회'에서 합니다.
    return '<div class="hub2 is-one"><a class="hub-card" href="#/reports">' + icon('report') + '<span><strong>정시보고</strong><span>' + n + ' / ' + repN() + '회' + (n < repN() ? (repTime(n + 1) ? ' · 다음 ' + repTime(n + 1) : '') : ' 완료') + '</span></span></a></div>';
  }
  // ---------- 보고서 항목 수정 ('ReportItemEdit') ----------
  // 보고서 글 '■ 보고사항' 칸의 사건 묶음('번호) [유형] 장소 — 접수 경위 HH:MM' + 공백 들여쓴 줄)만 고칩니다.
  // 원기록(특이사항)은 바꾸지 않습니다. 보고서 글은 서버에도 그대로 저장되고, 저장 후 수정하면 수정 전 보고서가 남습니다.
  var ITEM_ROUTES = ['전화 접수', '순찰 중 발견', '현장 사진 접수', '본부 지시', '방문'];
  var ITEM_STATUS = ['완료', '미결', '인계'];
  function repSection(text, name) {
    var L = String(text || '').split('\n'), s = -1, e = L.length;
    for (var i = 0; i < L.length; i++) {
      if (/^■/.test(L[i])) { if (s >= 0) { e = i; break; } if (L[i].replace(/^■\s*/, '').trim() === name) s = i + 1; }
    }
    return { L: L, s: s, e: e };
  }
  // 보고사항 칸의 항목 묶음: [{ no, added, from, to(포함 안 함), lines }]
  function repBlocks(text) {
    var r = repSection(text, '보고사항'), out = [], cur = null;
    if (r.s < 0) return { r: r, blocks: out };
    for (var i = r.s; i < r.e; i++) {
      var ln = r.L[i], m = /^(추가 )?(\d+)\)\s/.exec(ln);
      if (m) { cur = { no: Number(m[2]), added: !!m[1], from: i, to: i + 1, lines: [ln] }; out.push(cur); continue; }
      if (cur && /^\s+\S/.test(ln)) { cur.to = i + 1; cur.lines.push(ln); continue; }
      cur = null;
    }
    return { r: r, blocks: out };
  }
  function findBlock(text, no, added) { return repBlocks(text).blocks.filter(function (b) { return b.no === no && b.added === !!added; })[0] || null; }
  function parseBlock(b) {
    var o = {};
    var h = /^(?:추가 )?\d+\)\s*\[(.*?)\]\s*(.*?)\s+—\s+(.*?)\s+(\d{1,2}:\d{2})\s*$/.exec(b.lines[0]);
    if (h) { o.title = h[1]; o.place = h[2]; o.route = h[3]; o.time = h[4]; }
    b.lines.slice(1).forEach(function (l) {
      var t = l.trim(), m;
      if ((m = /^연락:\s*(.*)$/.exec(t))) o.contact = m[1];
      else if ((m = /^조치:\s*(.*)$/.exec(t))) o.action = (o.action ? o.action + '\n' : '') + m[1];
      else if ((m = /^상태:\s*([^\s(—]+)/.exec(t))) o.status = m[1];
    });
    o.edited = b.lines.some(function (l) { return /\(보고서에서 고침\)/.test(l); });
    return o;
  }
  function blockLines(no, added, f) {
    var L = [(added ? '추가 ' : '') + no + ') [' + f.title + '] ' + f.place + ' — ' + f.route + ' ' + f.time];
    if (f.contact) L.push('   연락: ' + f.contact);
    String(f.action || '').split('\n').map(function (a) { return a.trim(); }).filter(Boolean).forEach(function (a) { L.push('   조치: ' + a); });
    L.push('   상태: ' + f.status + ' (보고서에서 고침)');
    return L;
  }
  // 묶음을 바꾸거나(f) 빼고(null) 새 보고서 글을 돌려줍니다. '특이사항 N건' 줄과 '■ 특이사항'의 '- #번호' 줄도 맞춥니다.
  function repApply(text, no, added, f) {
    var rb = repBlocks(text), r = rb.r, L = r.L.slice();
    if (r.s < 0) { // 보고사항 칸이 없으면 끝에 만듭니다
      if (!f) return text;
      L = L.concat(['', '■ 보고사항']); r = { s: L.length, e: L.length }; rb = { blocks: [] };
    }
    var b = rb.blocks.filter(function (x) { return x.no === no && x.added === !!added; })[0];
    var neu = f ? blockLines(no, added, f) : [];
    if (b) Array.prototype.splice.apply(L, [b.from, b.to - b.from].concat(neu));
    else if (f) {
      var last = rb.blocks[rb.blocks.length - 1];
      var at = last ? last.to : (/^특이사항 \d+건/.test(L[r.s] || '') ? r.s + 1 : r.s);
      Array.prototype.splice.apply(L, [at, 0].concat(neu));
    }
    var out = L.join('\n');
    var n2 = repBlocks(out).blocks.length;
    var r2 = repSection(out, '보고사항'), L2 = r2.L;
    if (r2.s >= 0 && /^특이사항 \d+건/.test(L2[r2.s] || '')) L2[r2.s] = L2[r2.s].replace(/^특이사항 \d+건( — 해당 없음)?/, '특이사항 ' + n2 + '건' + (n2 ? '' : ' — 해당 없음'));
    if (!f && !added) {
      var r3 = repSection(L2.join('\n'), '특이사항');
      if (r3.s >= 0) for (var i = r3.e - 1; i >= r3.s; i--) if (new RegExp('^- #' + no + ' ').test(r3.L[i])) r3.L.splice(i, 1);
      return r3.s >= 0 ? r3.L.join('\n') : L2.join('\n');
    }
    return L2.join('\n');
  }
  function contactLabel(c) { return c.name + ' (' + c.dept + ')'; }
  function itemDefaults(i) {
    var calls = i.events.filter(function (e) { return e.kind === 'call' && e.counterpart; });
    var ct = calls.length ? D.contacts.find(function (c) { return calls[0].counterpart.indexOf(c.dept) >= 0 || calls[0].counterpart.indexOf(c.name) >= 0; }) : null;
    var acts = i.events.filter(function (e) { return (e.kind === 'action' && e.done === true) || e.kind === 'answer'; }).map(function (e) { return e.text; });
    return {
      title: i.type || '유형 미정', place: placeName(i),
      route: i.source === 'call' ? '전화 접수' : (i.source === 'field' ? '현장 사진 접수' : '순찰 중 발견'),
      time: T(i.createdAt), contact: ct ? contactLabel(ct) : (calls.length ? calls[0].counterpart : ''),
      action: acts.join('\n'), status: i.status === '완료' && i.statusConfirmedAt ? '완료' : '미결'
    };
  }

  function reportItemEdit(query) {
    var st = S(), j = st.journal;
    if (!j || j.confirmedAt) { go('#/journal'); return; }
    var added = query.a != null, no = Number(added ? query.a : query.n);
    var inc = added ? null : st.incidents.find(function (x) { return x.no === no; });
    if (!added && !inc) { screens.notFound(); return; }
    if (added && !no) { no = repBlocks(j.text).blocks.filter(function (b) { return b.added; }).reduce(function (m, b) { return Math.max(m, b.no); }, 0) + 1; }
    var blk = findBlock(j.text, no, added);
    var f = Object.assign(inc ? itemDefaults(inc) : { title: '', place: '', route: '방문', time: T(new Date().toISOString()), contact: '', action: '', status: '미결' }, blk ? parseBlock(blk) : {});
    if (ITEM_ROUTES.indexOf(f.route) < 0) f.route = /순찰/.test(f.route) ? '순찰 중 발견' : (/전화/.test(f.route) ? '전화 접수' : (/사진/.test(f.route) ? '현장 사진 접수' : f.route));
    if (ITEM_STATUS.indexOf(f.status) < 0) f.status = '미결';
    var head = added ? '추가 항목' : '#' + no + ' ' + (inc.type || '');
    setTitle('보고서 항목 수정', true);
    backOverride = function () { go('#/journal'); };
    chrome({ fab: false, menu: false });
    var places = D.locations.map(function (l) { return l.name; });
    if (f.place && places.indexOf(f.place) < 0) places.unshift(f.place);
    var routes = ITEM_ROUTES.slice(); if (routes.indexOf(f.route) < 0) routes.unshift(f.route);
    var people = D.contacts.map(contactLabel); if (f.contact && people.indexOf(f.contact) < 0) people.unshift(f.contact);
    function sel(id, list, v, ph) { return '<select id="' + id + '">' + (ph ? '<option value="">' + esc(ph) + '</option>' : '') + list.map(function (x) { return '<option' + (x === v ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '</select>'; }
    var REQ = '<b class="req" aria-hidden="true">*</b>';
    app.innerHTML =
      '<p class="ri-head">' + esc(head) + (blk && parseBlock(blk).edited ? ' ' + pill('info', '보고서에서 고침') : '') + (!added && !blk ? ' ' + pill('info', '보고사항에 없음') : '') + '</p>' +
      '<form id="riForm" class="form-stack" novalidate>' +
      // 필수 칸은 칸마다 오류를 보여 줍니다 (빨간 테두리 + 칸 아래 안내)
      '<label class="field"><span>제목' + REQ + '</span><input id="riTitle" type="text" required aria-describedby="riTitleE" value="' + esc(f.title) + '" placeholder="예: 병동 누수"><span class="ri-err" id="riTitleE" role="alert" hidden></span></label>' +
      '<div class="ri-2"><label class="field"><span>장소' + REQ + '</span>' + sel('riPlace', places, f.place, '장소 고르기') + '<span class="ri-err" id="riPlaceE" role="alert" hidden></span></label>' +
      '<label class="field"><span>발생 시각' + REQ + '</span>' + tpField('riTime', { mode: 'time', value: /^\d{1,2}:\d{2}$/.test(f.time || '') ? ('0' + f.time).slice(-5) : '', label: '발생 시각' }) + '<span class="ri-err" id="riTimeE" role="alert" hidden></span></label></div>' +
      '<div class="ri-2"><label class="field"><span>접수 경로</span>' + sel('riRoute', routes, f.route) + '</label>' +
      '<label class="field"><span>연락한 사람</span>' + sel('riWho', people, f.contact, '없음') + '</label></div>' +
      '<div class="field"><span id="riStL">상태' + REQ + '</span><div class="ri-st" role="radiogroup" aria-labelledby="riStL">' + ITEM_STATUS.map(function (x) {
        return '<button type="button" role="radio" class="ri-stb" data-v="' + x + '" aria-checked="' + (x === f.status) + '">' + x + '</button>';
      }).join('') + '</div></div>' +
      '<label class="field"><span>조치 내용</span><textarea id="riAct" rows="4" placeholder="한 줄에 한 가지씩">' + esc(f.action) + '</textarea></label>' +
      // 사진: 보고서 글에는 들어가지 않으므로 원래 특이사항 기록에 더합니다. 최대 MAX_PHOTOS장
      (inc ? '<div class="field"><span id="riPhL">사진 <span id="riPhN">' + (inc.photos || []).length + '</span>장 <span class="muted small">(특이사항 기록에 함께 저장 · 제출 문서에는 들어가지 않음)</span></span><div class="ri-photos" id="riPhotos">' +
        (inc.photos || []).map(function (p, k) { return '<img src="' + p + '" alt="현장 사진 ' + (k + 1) + '">'; }).join('') +
        '<label class="ri-addph" id="riAddPh"' + ((inc.photos || []).length >= MAX_PHOTOS ? ' hidden' : '') + '><span aria-hidden="true">+</span><span class="visually-hidden">사진 추가</span><input type="file" id="riPhIn" accept="image/*" capture="environment" class="visually-hidden"></label>' +
        '</div></div>' : '') +
      '<p class="ri-note">' + (added ? '보고서에만 들어가는 항목이에요. 특이사항 기록은 만들지 않아요.' : '글은 보고서에만 반영돼요. <strong>특이사항 #' + no + '</strong> 원래 기록은 그대로 남고, 더한 사진만 기록에 함께 저장돼요.') + '</p>' +
      '<p class="error" id="riErr" role="alert"></p>' +
      (blk ? '<button type="button" class="btn btn-ghost btn-block ri-del" id="riDel">이 항목 보고서에서 빼기</button>' : '') +
      '</form>' +
      '<div class="dock ri-dock"><a class="btn btn-secondary" href="#/journal">취소</a><button type="button" class="btn btn-primary" id="riSave">저장</button></div>';
    var status = f.status;
    $all('.ri-stb').forEach(function (b) { b.addEventListener('click', function () {
      status = b.dataset.v; $all('.ri-stb').forEach(function (x) { x.setAttribute('aria-checked', String(x === b)); }); $('#riErr').textContent = '';
    }); });
    var phIn = $('#riPhIn');
    if (phIn) phIn.addEventListener('change', function () {
      var file = this.files && this.files[0]; this.value = '';
      if (!file) return;
      var gen0 = screenGen, incId = inc.id; // 시작한 화면·항목 (압축 중에 화면을 옮겨도 다른 화면을 바꾸지 않게)
      compressImage(file).then(function (d) { return d; }, function () { toast('사진을 불러오지 못했습니다.'); return null; }).then(function (d) {
        if (!d) return;
        // 사진은 원래 특이사항 기록에 바로 저장합니다 (보고서 글 저장과 별개). 화면을 옮겼어도 저장 결과는 알립니다.
        if (!Store.addIncidentPhoto(incId, d, MAX_PHOTOS)) { toast('사진을 더하지 못했습니다. 최대 ' + MAX_PHOTOS + '장이며, 저장 공간을 확인해 주세요.'); return; }
        var cur = Store.get().incidents.find(function (x) { return x.id === incId; });
        var n = (cur && cur.photos || []).length;
        var box = $('#riPhotos');
        if (stillHere(gen0) && box) {
          var img = document.createElement('img'); img.src = d; img.alt = '현장 사진 ' + n;
          box.insertBefore(img, $('#riAddPh'));
          $('#riPhN').textContent = n;
          if (n >= MAX_PHOTOS) $('#riAddPh').hidden = true;
        }
        toast('사진을 특이사항 #' + (cur ? cur.no : '') + ' 기록에 더했습니다.');
      });
    });
    bindTp();
    ['riTitle', 'riPlace', 'riTime'].forEach(function (id) {
      $('#' + id).addEventListener(id === 'riPlace' ? 'change' : 'input', function () { this.removeAttribute('aria-invalid'); $('#' + id + 'E').hidden = true; });
    });
    function write(nf, msg) {
      var cur = S().journal;
      if (!cur || cur.confirmedAt) { toast('보고서가 이미 저장되어 고칠 수 없습니다.'); go('#/journal'); return; }
      if (!Store.saveJournal(repApply(cur.text, no, added, nf), false)) { $('#riErr').textContent = '저장하지 못했습니다. 저장 공간을 확인해 주세요.'; return; }
      toast(msg); go('#/journal');
    }
    $('#riSave').addEventListener('click', function () {
      var nf = { title: $('#riTitle').value.trim(), place: $('#riPlace').value, time: $('#riTime').value, route: $('#riRoute').value,
        contact: $('#riWho').value, action: $('#riAct').value.trim(), status: status };
      var bad = [['riTitle', !nf.title, '제목을 입력해 주세요'], ['riPlace', !nf.place, '장소를 골라 주세요'], ['riTime', !/^\d{1,2}:\d{2}$/.test(nf.time), '발생 시각을 입력해 주세요']];
      bad.forEach(function (x) { var el = $('#' + x[0]), e2 = $('#' + x[0] + 'E'); el.setAttribute('aria-invalid', String(x[1])); e2.hidden = !x[1]; e2.textContent = x[1] ? x[2] : ''; });
      var first = bad.filter(function (x) { return x[1]; })[0];
      if (first) { $('#' + first[0]).focus(); $('#riErr').textContent = ''; return; }
      var err = '';
      // 완료 확정 요건: 보고서에서도 원기록이 완료로 확정되지 않은 사건은 '완료'로 쓸 수 없습니다
      if (!err && nf.status === '완료' && inc && !(inc.status === '완료' && inc.statusConfirmedAt)) err = '원기록이 완료로 확정되지 않았습니다. 특이사항 화면에서 완료한 조치를 기록하고 상태를 확정한 뒤 완료로 쓸 수 있습니다.';
      if (!err && nf.status === '완료' && !inc && !nf.action) err = '완료로 쓰려면 완료한 조치를 적어 주세요.';
      if (err) { $('#riErr').textContent = err; return; }
      write(nf, '보고서 항목을 고쳤습니다. 원래 기록은 그대로입니다.');
    });
    var del = $('#riDel');
    if (del) armed(del, '한 번 더 누르면 보고서에서 뺍니다', function () { write(null, '보고서에서 뺐습니다. 원래 기록은 그대로입니다.'); });
  }

  screens.journal = function (sub, query) {
    if (sub === 'item') { reportItemEdit(query || {}); return; }
    if (sub === 'sign') {   // 보고서 저장 전 확인: 4칸을 모두 확인하고 '저장'을 눌렀을 때만
      var jj = S().journal;
      if (!jj || jj.confirmedAt || !reportChecks || !reportChecks.ready) { go('#/journal'); return; }
      signStep(); return;
    }
    var st = S();
    var j = st.journal;
    var gen = screenGen;
    var unconfirmed = st.incidents.filter(function (i) { return !i.statusConfirmedAt; });
    var warn = [];
    if (st.rounds.filter(function (r) { return r.endedAt; }).length < D.patrolRounds) warn.push('순찰 ' + D.patrolRounds + '회 중 ' + st.rounds.filter(function (r) { return r.endedAt; }).length + '회 완료');
    if (st.reports.length < repN()) warn.push('정시보고 ' + st.reports.length + '/' + repN() + '회');
    if (unconfirmed.length) warn.push('상태 미확정 특이사항 ' + unconfirmed.map(function (i) { return '#' + i.no; }).join(', '));
    // 원기록 접는 칸은 디자인에 없어 뺐습니다(칸별 항목을 누르면 원래 기록으로 갑니다)

    // 1) 시작
    if (!j) {
      setTitle('보고서', false);
      chrome({ tabs: true });
      app.innerHTML = reportHub() +
        '<div class="report-start"><span class="rs-ic">' + RP_ICON + '</span>' +
        '<p class="report-start-t">아래의 당직 기록을 바탕으로<br>보고서 초안을 만들겠습니다</p>' +
        // 초안에 들어갈 기록 수 (순찰 · 특이사항 · 정시보고 · 본부 지시)
        '<div class="rs-stats">' + [[st.rounds.filter(function (r) { return r.endedAt; }).length, '회', '순찰'], [st.incidents.length, '건', '특이사항'],
          [st.reports.length, '회', '정시보고'], [allOrders(st).length, '건', '본부 지시']].map(function (x) {
          return '<span><b class="num">' + x[0] + '<small>' + x[1] + '</small></b><span>' + x[2] + '</span></span>';
        }).join('') + '</div>' +
        '<p class="muted small">시각·연락처는 원기록 그대로 씁니다.</p></div>' +
        (warn.length ? '<p class="notice warn small">' + esc(warn.join(' · ')) + '</p>' : '') +
        '<div class="dock"><button type="button" class="btn btn-ai btn-block btn-big" id="draftBtn">AI 초안 만들기</button></div>';
      $('#draftBtn').addEventListener('click', function () {
        var btn = this;
        busy(btn, true, 'AI가 보고서를 작성하는 중…');
        draftWait(AI.draftReport(S())).then(function (r) {
          if (!stillHere(gen)) return;
          if (r.failed) { toast(aiFailText(r) + ' ' + 'AI가 초안을 만들지 못해 빈 서식으로 시작합니다. 칸마다 직접 적어 주세요.'); r = { text: blankJournal(), failed: true, error: r.error }; }
          if (!Store.saveJournal(r.text, false, { source: r.failed ? 'blank' : 'live', failed: !!r.failed, error: r.error || null, omitted: r.omitted || null, at: new Date().toISOString() })) { busy(btn, false); toast('저장하지 못했습니다. 저장 공간을 확인해 주세요.'); return; }
          if (!r.failed) toast('보고서 초안을 만들었습니다. 칸마다 원기록과 대조해 확인해 주세요.');
          render();
        });
      });
      return;
    }

    var confirmed = j.confirmedAt;
    var changed = j.recordsChangedAt
      ? '<p class="notice warn small">' + (confirmed
          ? '저장(' + T(confirmed) + ') 이후 ' + T(j.recordsChangedAt) + '부터 기록이 바뀌었습니다. 저장한 보고서는 그대로 남습니다. 바뀐 기록을 반영하려면 ‘최신 기록으로 다시 작성’을 누르세요.'
          : '초안을 만든 뒤 ' + T(j.recordsChangedAt) + '부터 기록이 바뀌었습니다. 반영하려면 ‘AI로 다시 쓰기’를 누르세요.') + '</p>'
      : '';
    var versions = j.confirmedVersions || [];
    var prevConfirmed = versions.length
      ? '<details class="card"><summary><strong>수정 전 보고서 ' + versions.length + '건</strong></summary>' + versions.map(function (v) {
          return '<p class="muted small">' + T(v.confirmedAt) + ' 저장</p><pre class="journal-prev">' + esc(v.text) + '</pre>';
        }).join('') + '</details>'
      : '';
    var full = '<label class="field"><span class="visually-hidden">보고서 전체 내용</span><textarea id="journalText" class="journal" rows="18"' + (confirmed ? ' readonly' : '') + '>' + esc(j.text) + '</textarea></label>';

    // 3) 확정 완료
    if (confirmed) {
      setTitle('보고서', false);
      chrome({ tabs: true });
      app.innerHTML = reportHub() +
        changed +
        '<div class="done-wrap"><span class="done-mark" aria-hidden="true">✓</span><p class="done-t">저장했습니다</p>' +
        '<p class="muted"><span class="num">' + T(confirmed) + '</span> 저장 · 보관됨</p></div>' +
        (j.recordsChangedAt ? '<button type="button" class="btn btn-ai btn-block" id="redraftBtn">최신 기록으로 다시 작성</button>' : '') +
        '<details class="card"><summary><strong>저장한 보고서 보기</strong></summary>' + full + '</details>' +
        prevConfirmed +
        '<p class="muted small">인쇄본(당직근무일지 · 보안점검표)은 관리자 페이지 <a href="admin.html#/results" target="_blank" rel="noopener">‘당직 결과 조회’</a>에서 인쇄합니다.</p>';   // 관리자 당직 결과 조회로 바로 (관리자 코드 필요)
      var rd = $('#redraftBtn');
      if (rd) rd.addEventListener('click', function () {
        busy(rd, true, 'AI가 보고서를 다시 작성하는 중…');
        draftWait(AI.draftReport(S())).then(function (r) {
          if (!stillHere(gen)) return;
          if (r.failed) { toast(aiFailText(r) + ' ' + 'AI가 새 초안을 만들지 못해 저장했던 보고서 글로 새 초안을 엽니다. 바뀐 기록을 직접 고쳐 주세요.'); r = { text: (S().journal && S().journal.text) || blankJournal(), failed: true, error: r.error }; }
          if (!Store.redraftAfterConfirm(r.text, { source: r.failed ? 'blank' : 'live', failed: !!r.failed, error: r.error || null, omitted: r.omitted || null, at: new Date().toISOString() })) { busy(rd, false); toast('저장하지 못했습니다. 저장 공간을 확인한 뒤 다시 눌러 주세요.'); return; }
          if (!r.failed) toast('최신 기록으로 새 초안을 만들었습니다. 저장했던 보고서는 ‘수정 전 보고서’에 남습니다.');
          render();
        });
      });
      return;
    }

    // 2) 칸별 확인 ('보고서 확인'): 위 칸 단추(순찰 · 보고사항 · 지시 · 인계)로 한 칸씩 봅니다.
    //    ① 원기록(누르면 원래 기록으로 이동) → ([AI로 다시 쓰기 ↓]: 필요할 때만) → ② AI 초안(늘 고칠 수 있음) → [확인 · 다음 칸]. 모든 칸을 확인하면 저장 전 확인(서명)으로.
    //    원기록은 여기서 고치지 않습니다(원래 기록 화면에서 고침). 보고서에만 다르게 쓰려면 초안 글을 고칩니다. 확인한 칸을 고치면 확인이 풀립니다.
    setTitle('보고서 확인', true);
    backOverride = function () { go('#/home'); };
    var ckKey = (j.aiDraft && j.aiDraft.at) || '';
    if (!reportChecks || reportChecks.key !== ckKey) reportChecks = { key: ckKey, done: {}, open: 0 };
    var ta, segs = [];
    var STEP_GROUPS = [
      { title: '순찰', test: function (h) { return /^순찰/.test(h); } },
      { title: '보고사항', test: function (h) { return h === '보고사항' || h === '특이사항'; } },
      { title: '지시받은 사항', test: function (h) { return h === '지시받은사항' || h === '조치사항'; } },
      { title: '인계사항', test: function (h) { return h === '인계사항'; } }
    ];
    // 첫 서식 칸(■ 순찰 · 지시받은사항 · 조치사항 · 보고사항 · 인계사항 · 특이사항)보다 앞의 ■ 줄은 AI가 붙인 제목(예: '■ 2026-11-28(토) 주말 일직 당직근무일지')이라
    // 칸으로 세지 않습니다(글은 그대로 두고 화면에 칸만 안 만듦). 서식 인쇄도 칸 이름으로 고르므로 이 줄은 쓰지 않습니다.
    var FORM_SEC = /^■\s*(순찰|지시받은사항|조치사항|보고사항|인계사항|특이사항)/;
    function split() {
      var seen = false;
      // 예전에 받은 초안도 제목 줄에 붙은 내용('■ 순찰 1회차 — …')을 다음 줄로 옮겨 칸에 보이게
      if (window.Forms && Forms.fixHeads) { var fx = Forms.fixHeads(ta.value); if (fx !== ta.value) ta.value = fx; }
      segs = ta.value.split(/\n(?=■ )/).map(function (t) {
        if (FORM_SEC.test(t)) seen = true;
        return { text: t, sec: /^■ /.test(t) && seen };
      });
    }
    function parts(seg) {
      var nl = seg.text.indexOf('\n');
      return { head: nl < 0 ? seg.text : seg.text.slice(0, nl), body: nl < 0 ? '' : seg.text.slice(nl + 1).replace(/\s+$/, ''), tail: (seg.text.match(/\s*$/) || [''])[0] };
    }
    function secName(seg) { return parts(seg).head.replace(/^■\s*/, '').trim(); }
    function shown(name) { return name.replace('지시받은사항', '지시받은 사항'); }
    // 묶음에 없는 칸은 맨 끝에 한 칸씩 붙여 빠뜨리지 않습니다
    function groups() {
      var ls = segs.filter(function (x) { return x.sec; }), used = [];
      var gs = STEP_GROUPS.map(function (g) {
        return { title: g.title, segs: ls.filter(function (s) { var ok = g.test(secName(s)); if (ok) used.push(s); return ok; }) };
      });
      ls.forEach(function (s) { if (used.indexOf(s) < 0) gs.push({ title: shown(secName(s)), segs: [s] }); });
      return gs;
    }
    // 칸별 원기록 목록 (보기 전용)
    var CHIP = { ok: 'ok', wait: 'bad', info: 'info' };
    function incChip(i) {
      if (!i.statusConfirmedAt) return ['확정 전', 'wait'];
      return [stLabel(i.status), i.status === '완료' ? 'ok' : (i.status === '미결' ? 'wait' : 'info')];
    }
    var orders = allOrders(st);
    var openInc = st.incidents.filter(function (i) { return i.status !== '완료' || !i.statusConfirmedAt; });
    // QR 찍은 위치 (GPS): 보고서 확인 '순찰' 칸과 관리자 결과 조회에서만 보입니다 (보기 전용)
    function gpsItems() {
      var out = [];
      st.rounds.forEach(function (r) {
        Store.liveVisits(r).forEach(function (v) {
          if (!v.gps) return;
          out.push({ t: r.n + '회차 · ' + locName(v.locId) + ' QR', s: T(v.at) + ' · ' + gpsText(v.gps).replace(/^QR 찍은 위치:? ?/, ''), chip: v.gps.lat !== undefined ? '위치' : '위치 없음', k: 'info', href: '#/round/' + r.n });
        });
      });
      return out;
    }
    function recItems(k) {
      if (k === 0) return st.rounds.map(function (r) {
        var vs = Store.lastVisits(r), seen = {};
        vs.forEach(function (v) { seen[v.locId] = 1; });
        var bad = vs.filter(function (v) { return v.result === 'issue'; }).length;
        return { t: r.n + '회차 순찰', s: T(r.startedAt) + (r.endedAt ? '~' + T(r.endedAt) : ' 시작') + ' · 거점 ' + D.locations.length + '곳 중 ' + Object.keys(seen).length + '곳' + (bad ? ' · 이상 ' + bad + '곳' : ''),
          chip: r.endedAt ? '완료' : '진행 중', k: r.endedAt ? 'ok' : 'info', href: '#/round/' + r.n };
      }).concat(gpsItems());
      var rbs = repBlocks(ta ? ta.value : j.text).blocks;
      function blockOf(no, add) { return rbs.filter(function (b) { return b.no === no && b.added === add; })[0]; }
      if (k === 1) return st.incidents.map(function (i) {
        var c = incChip(i), b = blockOf(i.no, false), pb = b ? parseBlock(b) : null;
        // 보고사항은 본부에 보고할 만한 사건만 넣음(나머지는 특이사항 칸) → 보고사항에 없는 사건은 처리 상태 그대로 보임
        if (pb && pb.edited) c = [pb.status + ' · 고침', pb.status === '완료' ? 'ok' : 'wait'];
        return { t: pb && pb.edited ? '#' + i.no + ' ' + pb.title : incName(i), s: (pb && pb.edited ? pb.place + ' · ' + pb.time : placeName(i) + ' · ' + T(i.createdAt)), chip: c[0], k: c[1], href: '#/incident/' + i.id, edit: '#/journal/item?n=' + i.no };
      }).concat(rbs.filter(function (b) { return b.added; }).map(function (b) {
        var pb = parseBlock(b);
        return { t: '추가 · ' + (pb.title || b.lines[0]), s: (pb.place || '') + (pb.time ? ' · ' + pb.time : '') + ' · 보고서에만 있음', chip: pb.status || '추가', k: pb.status === '완료' ? 'ok' : 'info', href: '#/journal/item?a=' + b.no, edit: '#/journal/item?a=' + b.no };
      })).concat(st.reports.map(function (r) {
        return { t: '정시보고 ' + r.n + '회차', s: T(r.sentAt) + (r.reply ? ' · 본부 ' + (r.reply.kind === 'order' ? '지시' : '확인') : ''), chip: '보고', k: 'ok', href: '#/reports' };
      }));
      if (k === 2) return orders.map(function (o) {
        return { t: o.text, s: '본부 지시 · ' + T(o.at) + ' 수신', chip: o.ackAt ? '확인함' : '확인 필요', k: o.ackAt ? 'ok' : 'wait', href: '#/order/' + o.id };
      });
      if (k === 3) return openInc.map(function (i) {
        // 사건 상세 '한 일'에 적은 진행 메모(progressNote)가 있으면 그것을 보입니다
        return { t: incName(i), s: i.progressNote ? i.progressNote : placeName(i) + (i.statusNote ? ' · ' + i.statusNote : ''), chip: '인계', k: 'info', href: '#/incident/' + i.id, edit: '#/journal/item?n=' + i.no };
      });
      return [];
    }
    var need = openInc.map(function (i) { return { t: incName(i), chip: incChip(i)[0], href: '#/incident/' + i.id }; })
      .concat(orders.filter(function (o) { return !o.ackAt; }).map(function (o) { return { t: '본부 · ' + o.text, chip: '확인 필요', href: '#/order/' + o.id }; }));
    // 칸 단추 이름 (단순안: 순찰 · 보고사항 · 지시 · 인계)
    var STEP_SHORT = { '지시받은 사항': '지시', '인계사항': '인계' };

    app.innerHTML =
      changed +
      (warn.length ? '<p class="notice warn small">' + esc(warn.join(' · ')) + '</p>' : '') +
      // '확인 n / N'은 앱바에 두면 내 정보 단추와 함께 375px 화면을 넘어 칸 단추 위에 둡니다
      '<p class="sx-prog"><b id="rvCount"></b><span>' + (openInc.length ? '미결·진행 ' + openInc.length + '건' : '미결 없음') + '</span></p>' +
      '<div class="sx-steps" id="rvSteps" role="group" aria-label="보고서 칸"></div>' +
      '<div id="rvRec"></div>' +
      '<button type="button" class="sx-ai" id="rebuildBtn" hidden>AI로 다시 쓰기 ↓</button>' +
      '<div id="rvDraft"></div>' +
      (need.length ? '<p class="rv-cap">확인 필요 ' + need.length + '건</p><div class="ct-list">' + need.map(function (x) {
        return '<a class="ct-row" href="' + x.href + '"><span class="crow-t"><strong>' + esc(x.t) + '</strong></span>' + pill('bad', x.chip) + '<i class="ct-go" aria-hidden="true">›</i></a>';
      }).join('') + '</div>' : '') +
      // 칸별 글이 모이는 보고서 전체 글(textarea)은 숨겨 둡니다
      '<div hidden>' + full + '</div>' +
      // 서식 미리보기 · 인쇄는 앱에서 빼고 관리자 페이지 '당직 결과 조회'에서 합니다(디자인 '보관함')
      prevConfirmed +
      '<div class="dock"><div class="sx-dock-row"><button type="button" class="btn btn-sub btn-big" id="secPrev">이전 칸</button>' +
      '<button type="button" class="btn btn-primary btn-big" id="secNext">확인 · 다음 칸</button></div></div>';
    ta = $('#journalText');
    // 위 칸 단추 · '확인 n / N' (글을 고치는 중에도 초점을 잃지 않게 이것만 다시 그림)
    function drawSteps() {
      var gs = groups(), ck = reportChecks, k = ck.open;
      var nDone = gs.filter(function (g, n) { return ck.done[n]; }).length;
      $('#rvCount').textContent = '확인 ' + nDone + ' / ' + gs.length;
      $('#rvSteps').innerHTML = gs.map(function (g, n) {
        var on = n === k, ok = !!ck.done[n], name = STEP_SHORT[g.title] || g.title;
        return '<button type="button" class="sx-step' + (on ? ' is-on' : (ok ? ' is-done' : '')) + '" data-k="' + n + '"' + (on ? ' aria-current="step"' : '') +
          ' aria-label="' + esc(g.title + (ok ? ' · 확인함' : ' · 확인 전')) + '">' + (ok && !on ? '✓ ' : '') + esc(name) + '</button>';
      }).join('');
      $all('.sx-step').forEach(function (b) { b.addEventListener('click', function () {
        if (!saveSec()) return;
        reportChecks.open = Number(b.dataset.k); draw();
      }); });
    }
    function draw() {
      split();
      var gs = groups(), ck = reportChecks;
      if (!(ck.open >= 0 && ck.open < gs.length)) ck.open = 0;
      var k = ck.open, g = gs[k], items = recItems(k);
      drawSteps();
      $('#rvRec').innerHTML = sxCard(1, '원기록',
        '<div class="sx-list">' + (items.length ? items.map(function (it) {
          return '<div class="rv-item"><a class="rv-main" href="' + it.href + '" aria-label="' + esc(it.t + (it.href === it.edit ? ' 보고서 항목 수정' : ' 원래 기록 보기')) + '"><span><strong>' + esc(it.t) + '</strong><span>' + esc(it.s) + '</span></span>' + pill(CHIP[it.k], it.chip) + '</a>' +
            (it.edit ? '<a class="rv-edit" href="' + it.edit + '" aria-label="' + esc(it.t + ' 보고서에서만 고치기') + '">' + icon('pen') + '</a>' : '<i aria-hidden="true">›</i>') + '</div>';
        }).join('') : '<p class="muted small">이 칸에 들어갈 원기록이 없습니다.</p>') + '</div>' +
        (k === 1 ? '<a class="rv-add" href="#/journal/item?a=0">+ 항목 추가 <span>(보고서에만)</span></a>' : ''),
        { right: items.length ? items.length + '건' : '' });
      $('#rvDraft').innerHTML = sxCard(2, 'AI 초안',
        (g.segs.length ? g.segs.map(function (s, n) {
          var pt = parts(s), name = shown(secName(s));
          return (g.segs.length > 1 ? '<p class="sec-sub">' + esc(name) + '</p>' : '') +
            '<textarea class="sec-body" data-n="' + n + '" aria-label="' + esc(name) + ' 내용" rows="' + Math.min(12, Math.max(4, pt.body.split('\n').length + 1)) + '">' + esc(pt.body) + '</textarea>';
        }).join('') : '<p class="muted small">AI 초안에 이 칸이 없습니다. ‘AI로 다시 쓰기’를 눌러 주세요.</p>') +
        // 인계 물품은 이 칸의 '1. 물품:' 줄에서만 받습니다(저장 전 확인에서 따로 묻지 않음)
        (g.title === '인계사항' && !reportItems(ta.value) ? '<p class="notice warn small">‘1. 물품:’ 줄에 인계 물품을 적어 주세요. 없으면 ‘없음’이라고 적습니다. 그대로 두면 인쇄본에 ‘입력 필요’로 나옵니다.</p>' : '') +
        aiSource(j.aiDraft), { cls: 'is-ai' });
      // 확인한 칸의 글을 고치면 확인이 풀립니다. 칸을 벗어나면 저장
      $all('#rvDraft .sec-body').forEach(function (box) {
        box.addEventListener('input', function () { if (reportChecks.done[reportChecks.open]) { delete reportChecks.done[reportChecks.open]; drawSteps(); } });
        box.addEventListener('change', function () { saveSec(); });
      });
      // [AI로 다시 쓰기]는 사진 · 통화처럼 늘 두지 않고 필요할 때만 — AI 초안 실패(빈 서식) · 초안 뒤 기록이 바뀜 · 이 칸이 초안에 없음 · 다시 쓰는 중
      var rb = $('#rebuildBtn');
      if (rb && !rb.disabled) rb.hidden = !((j.aiDraft && j.aiDraft.failed) || j.recordsChangedAt || !g.segs.length);
      $('#secPrev').disabled = k === 0;
      // 마지막 칸이거나 다른 칸을 모두 확인했으면 '확인 · 저장으로'
      var othersDone = gs.every(function (x, n) { return n === k || ck.done[n]; });
      $('#secNext').textContent = k === gs.length - 1 || othersDone ? '확인 · 저장으로' : '확인 · 다음 칸';
      layoutDock();
    }
    // 지금 칸의 고친 글을 전체 초안에 넣고 저장합니다 (제목 줄과 칸 사이 빈 줄은 그대로)
    function saveSec() {
      var g = groups()[reportChecks.open]; if (!g) return true;
      var changedAny = false;
      $all('#rvDraft .sec-body').forEach(function (box) {
        var seg = g.segs[Number(box.dataset.n)]; if (!seg) return;
        var pt = parts(seg);
        var nv = box.value.replace(/\s+$/, '');
        var updated = pt.head + (nv ? '\n' + nv : '') + (pt.tail.indexOf('\n') >= 0 ? pt.tail : '');
        if (updated !== seg.text) { seg.text = updated; changedAny = true; }
      });
      if (!changedAny) return true;
      ta.value = segs.map(function (x) { return x.text; }).join('\n');
      if (!Store.saveJournal(ta.value, false)) { toast('고친 글을 저장하지 못했습니다. 저장 공간을 확인해 주세요.'); return false; }
      return true;
    }
    $('#secPrev').addEventListener('click', function () {
      if (!saveSec()) return;
      if (reportChecks.open > 0) { reportChecks.open--; draw(); window.scrollTo(0, 0); }
    });
    $('#secNext').addEventListener('click', function () {
      if (!saveSec()) return;
      var gs = groups(), ck = reportChecks;
      var k = ck.open;
      ck.done[k] = true;
      if (k < gs.length - 1 && !gs.every(function (x, n) { return ck.done[n]; })) { ck.open = k + 1; draw(); window.scrollTo(0, 0); return; }
      // 마지막 칸(또는 모든 칸 확인): 확인하지 않은 칸이 있으면 그 칸으로, 모두 확인했으면 '저장 전 확인'(당직자 서명)을 거쳐 저장합니다
      var left = -1; gs.forEach(function (g, n) { if (left < 0 && !ck.done[n]) left = n; });
      if (left >= 0) { ck.open = left; draw(); window.scrollTo(0, 0); toast('확인하지 않은 칸이 있습니다: ' + gs[left].title); return; }
      if (!ta.value.trim()) { toast('보고서 내용이 비어 있습니다.'); draw(); return; }
      reportChecks.ready = true;
      go('#/journal/sign');
    });
    armed($('#rebuildBtn'), '고친 내용이 사라집니다 · 한 번 더 누르세요', function () {
      var b = $('#rebuildBtn'); busy(b, true, 'AI가 다시 쓰는 중…');
      draftWait(AI.draftReport(S())).then(function (r) {
        if (!stillHere(gen)) return;
        if (r.failed) { toast(aiFailText(r)); busy(b, false); return; }   // 다시 쓰기 실패: 지금 고친 글을 그대로 둠
        if (!Store.saveJournal(r.text, false, { source: 'live', failed: false, error: null, omitted: r.omitted || null, at: new Date().toISOString() })) { busy(b, false); toast('저장하지 못했습니다. 저장 공간을 확인해 주세요.'); return; }
        toast('최신 기록으로 다시 작성했습니다.');
        render();
      });
    });
    draw();
  };

  // ---------- 보고서 저장 전 확인: 당직자 서명 ('34-2') ----------
  // 4칸을 모두 확인하고 '저장'을 누르면 서명 한 화면을 거쳐 보고서를 저장(확정)합니다.
  // 서명은 관리자 페이지 '당직 결과 조회' 인쇄본의 일지 ⑤ · 보안점검표 서명 칸에 들어갑니다.
  // 인계 물품은 보고서 인계사항 '1. 물품:' 줄, 특근 시간은 인쇄본에서 '해당 시 수기'로 둡니다.
  // (제출 문서 · 문서 미리보기 · 지난 근무 문서 화면은 디자인 확정에 따라 앱에서 지웠습니다. 인쇄는 관리자 페이지)
  function signStep() {
    var x = S().docExtra || {};
    var pad = null;
    setTitle('저장 전 확인', true);
    backOverride = function () { go('#/journal'); };
    chrome({ fab: false, menu: false });   // 전체 메뉴 버튼이 '서명 지우기'를 가리지 않게
    app.innerHTML =
      pill('warn', '당직근무일지 · ⑤ 서명') + '<p class="sec-title">당직자 서명</p>' +
      '<p class="muted">서명은 자동으로 넣지 않습니다. 보안점검표 서명 칸에도 같은 서명이 들어갑니다.</p>' +
      '<div class="sign-pad"><canvas id="signPad" aria-label="서명 칸"></canvas><span class="sign-ph" id="signPh"' + (x.sign ? ' hidden' : '') + '>여기에 서명하세요</span></div>' +
      '<button type="button" class="link-btn" id="signClear">서명 지우기</button>' +
      '<div class="dock"><button type="button" class="btn btn-primary btn-block btn-big" id="signSave">보고서 저장</button>' +
      '<button type="button" class="link-btn dock-link" id="signSkip">종이에 직접 서명하고 저장</button></div>';
    (function () {
      var c = $('#signPad'), ctx = c.getContext('2d'), drawing = false, inked = false;
      var w = c.parentNode.clientWidth, h = 280, dpr = window.devicePixelRatio || 1;
      c.width = w * dpr; c.height = h * dpr; c.style.width = w + 'px'; c.style.height = h + 'px';
      ctx.scale(dpr, dpr); ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.strokeStyle = '#0f1b3d';
      if (x.sign) { var img = new Image(); img.onload = function () { ctx.drawImage(img, 0, 0, w, h); }; img.src = x.sign; inked = true; }
      function pt(e) { var r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
      c.addEventListener('pointerdown', function (e) { drawing = true; inked = true; $('#signPh').hidden = true; c.setPointerCapture(e.pointerId); var p = pt(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); });
      c.addEventListener('pointermove', function (e) { if (!drawing) return; var p = pt(e); ctx.lineTo(p.x, p.y); ctx.stroke(); });
      c.addEventListener('pointerup', function () { drawing = false; });
      $('#signClear').addEventListener('click', function () { ctx.clearRect(0, 0, w, h); inked = false; $('#signPh').hidden = false; });
      pad = { data: function () { return inked ? c.toDataURL('image/png') : null; } };
    })();
    function save(paper) {
      var sign = paper ? '' : pad.data();
      if (!paper && !sign) { toast('서명을 하거나 ‘종이에 직접 서명하고 저장’을 눌러 주세요.'); return; }
      var j = S().journal, text = j ? j.text : '';
      if (!text.trim()) { toast('보고서 내용이 비어 있습니다.'); go('#/journal'); return; }
      if (!Store.setDocExtra({ sign: sign })) { toast('저장하지 못했습니다. 다시 시도해 주세요.'); return; }
      if (!Store.saveJournal(text, true)) { toast('저장하지 못했습니다. 저장 공간을 확인해 주세요.'); return; }
      reportChecks = null;
      toast('당직보고서를 저장했습니다.');
      go('#/journal');
    }
    $('#signSave').addEventListener('click', function () { save(false); });
    $('#signSkip').addEventListener('click', function () { save(true); });
    layoutDock();
  }

  // ---------- 회차별 순찰 기록 · 결과 수정 ----------
  // 기록이 있는 장소와 없는 장소를 한 목록·한 수정 화면으로 다룹니다.
  // 결과: 이상 없음 / 이상 / 방문 안 함  (1회차는 점검함(보안점검 항목) / 방문 안 함)
  var RESULT_LABEL = { ok: '이상 없음', issue: '이상', none: '방문 안 함', 'void': '방문 안 함', null: '현재 장소' };
  screens.round = function (n) {
    var r = S().rounds.find(function (x) { return x.n === Number(n); });
    if (!r) { screens.notFound(); return; }
    setTitle(r.n + '회차 순찰 기록', true);
    var isR1 = r.n === 1;

    function visitOf(lid) {
      var vs = Store.liveVisits(r).filter(function (v) { return v.locId === lid; });
      return vs[vs.length - 1] || null;
    }
    function historyOf(lid) {
      return r.visits.filter(function (v) { return v.locId === lid; })
        .reduce(function (a, v) { return a.concat(v.edits || []); }, [])
        .sort(function (a, b) { return a.at < b.at ? -1 : 1; });
    }
    function histLine(e) {
      var who = T(e.at) + ' ' + esc(staff(e.by).name) + ': ';
      var from = e.late ? '기록 없음' : (RESULT_LABEL[e.before.result] || '');
      var to = e['void'] ? '방문 안 함' : (RESULT_LABEL[e.after.result] || '');
      var items = (e.before.badItems || []).join() !== (e.after.badItems || []).join() && !e['void'] && !e.late
        ? ' (이상 항목: ' + esc((e.before.badItems || []).join(', ') || '없음') + ' → ' + esc((e.after.badItems || []).join(', ') || '없음') + ')' : '';
      return '<li>' + who + esc(from) + ' → ' + esc(to) + items + ' · 사유: ' + esc(e.reason) + '</li>';
    }

    function card(l) {
      var v = visitOf(l.id);
      var hist = historyOf(l.id);
      var status = !v ? chip('todo', '기록 없음') : (v.result === null ? chip('info', '현재 장소') : (v.result === 'issue' ? chip('bad', '이상') : chip('ok', '이상 없음')));
      var mark = v && v.late ? chip('warn', '사후 입력') : (hist.length ? chip('warn', '수정됨') : '');
      var inc = v && v.incidentId ? Store.incident(v.incidentId) : null;
      var html = '<li class="card visit' + (hist.length ? ' is-edited' : '') + '" id="v-' + l.id + '">' +
        '<div class="row-between"><strong>' + esc(l.name) + '</strong><span class="chips">' + status + (mark ? ' ' + mark : '') + '</span></div>' +
        '<p class="muted small">' + (v ? T(v.at) + ' · ' + esc(isQrVia(v.via) ? 'QR' : v.via) + (v.checklist ? ' · 보안점검표' : '') : '이번 회차 점검 기록이 없습니다') + '</p>' +
        (v && v.checklist && v.checklist.badItems.length ? '<p class="small">이상 항목: ' + esc(v.checklist.badItems.join(', ')) + '</p>' : '') +
        (v && v.note ? '<p class="small">메모: ' + esc(v.note) + '</p>' : '') +
        (inc ? '<p class="small"><a href="#/incident/' + inc.id + '">연결된 특이사항 ' + esc(incName(inc)) + '</a></p>' : '') +
        (hist.length ? '<details><summary class="small">수정 이력 ' + hist.length + '건</summary><ol class="small">' + hist.map(histLine).join('') + '</ol></details>' : '');
      return html + '</li>';
    }

    var live = Store.lastVisits(r);
    app.innerHTML =
      '<section class="card"><p>' + T(r.startedAt) + (r.endedAt ? '~' + T(r.endedAt) : ' · 진행 중') + ' · ' + live.length + '/' + D.locations.length + '곳 점검</p>' +
      (isR1 ? '<p class="muted small">1회차: 보안점검표 작성 회차</p>' : '') + '</section>' +
      '<ul class="visit-list">' + D.locations.map(card).join('') + '</ul>';
  };

  // ---------- 근무표 (모든 직원 조회 가능, 당일 당직자가 아니면 이 화면만) ----------
  // ---------- 로그인 뒤 갈림길 · 당직표 · 내 당직 · 당직 교체 ----------
  function md(d) { return (d.getMonth() + 1) + '.' + ('0' + d.getDate()).slice(-2); }
  function mdw(d) { return md(d) + ' (' + Roster.dayName(d) + ')'; }
  function parseKey(k) { var p = k.split('-'); return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])); }
  function myId() { return S().session.staffId; }
  function homeHash() { return S().session.role === 'duty' ? '#/home' : '#/off'; }
  // 직원의 당직 목록 [{ key, date, kind }] (오늘부터 n일)
  function dutiesFrom(staffId, fromDate, days) {
    var out = [];
    for (var i = 0; i < days; i++) {
      var d = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate() + i);
      if (!Roster.covers(d)) break;
      Roster.assignment(d).forEach(function (x) { if (x.staffId === staffId) out.push({ key: Roster.key(d), date: d, kind: x.kind }); });
    }
    return out;
  }
  // 나에게 온 교체 요청 (동의 대기)
  function incomingSwaps() { var id = myId(); return (S().swapReqs || []).filter(function (s) { return s.toId === id && s.status === '동의 대기'; }); }
  function swapCard() {
    var inc = incomingSwaps();
    return inc.length ? '<a class="order-new" href="#/swap/accept?id=' + inc[0].id + '">' + pill('warn', '교체 요청') + ' ' + esc(staff(inc[0].fromId).name) + '님의 당직 교체 요청 · 동의가 필요합니다 ›</a>' : '';
  }

  // [웹 로그인] 당직표 보기 · 교체 신청만
  screens.off = function () {
    var u = me();
    setTitle(u.name + '님', false);
    chrome({ fab: false, tabs: false, staff: true, meta: '<span class="ab-meta">' + esc(u.dept + ' · ' + u.grade) + '</span>' });
    var next = dutiesFrom(u.id, Roster.today, 120)[0];
    var todayKind = Roster.todayDutyOf(u.id);
    app.innerHTML =
      swapCard() +
      '<section class="card off-card"><p class="muted small">' + (todayKind ? '오늘은 ' + esc(todayKind) + '입니다' : '오늘은 당직이 아닙니다') + '</p>' +
      '<p class="muted">다음 당직</p><p class="off-next">' + (next ? '<span class="num">' + mdw(next.date) + '</span> ' + esc(next.kind) : '예정된 당직 없음') + '</p></section>' +
      '<p class="notice-dash">' + icon('phone') + '<span>당직 서기는 오늘 최종 근무표의 당직자만 할 수 있습니다. 지금은 당직표 보기와 교체 신청만 됩니다.</span></p>' +
      '<div class="big-actions fill off-tiles">' +
      '<a class="big-act big-qr" href="#/roster">' + icon('calendar') + '<span>당직표 보기</span></a>' +
      '<a class="big-act big-pick" href="#/swap">' + icon('swap') + '<span>당직 교체 신청</span></a>' +
      '</div>' +
      '<button type="button" class="link-btn" id="logoutBtn">로그아웃</button>';
    $('#logoutBtn').addEventListener('click', function () { if (!Store.logout()) { toast('로그아웃하지 못했습니다. 다시 시도해 주세요.'); return; } go('#/login'); });
  };

  // 당직표 (월별 달력)
  screens.roster = function (p, query) {
    var t = Roster.today;
    var ym = /^(\d{4})-(\d{2})$/.exec(query.m || '');
    var y = ym ? Number(ym[1]) : t.getFullYear(), m = ym ? Number(ym[2]) - 1 : t.getMonth();
    if (!Roster.inRange(y, m)) { y = t.getFullYear(); m = t.getMonth(); }
    var me0 = myId();
    var days = Roster.month(y, m);
    var tk = Roster.key(t);
    var sel = query.d && days.some(function (d) { return d.key === query.d; }) ? query.d : (y === t.getFullYear() && m === t.getMonth() ? tk : days[0].key);
    function ymKey(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2); }
    var prev = new Date(y, m - 1, 1), next = new Date(y, m + 1, 1);
    setTitle('당직표', true);
    backOverride = function () { go(homeHash()); };
    chrome({ fab: false, tabs: false, staff: true, meta: '<a class="ab-pill ab-lamp" href="#/mine">내 당직</a>' });
    var lead = days[0].date.getDay();
    var cells = '';
    for (var i = 0; i < lead; i++) cells += '<span class="cal-blank" aria-hidden="true"></span>';
    days.forEach(function (d) {
      var mine = d.duties.some(function (x) { return x.staffId === me0; });
      var swapped = d.duties.some(function (x) { return x.user || x.swap; });
      var cls = 'cal-day' + (mine ? ' is-mine' : (swapped ? ' is-swap' : (d.weekend ? ' is-we' : ''))) + (d.key === sel ? ' is-sel' : (d.key === tk ? ' is-today' : '')) +
        (d.date.getDay() === 0 || d.holiday ? ' is-sun' : (d.date.getDay() === 6 ? ' is-sat' : ''));
      var label = (d.date.getMonth() + 1) + '월 ' + d.date.getDate() + '일 ' + d.duties.map(function (x) { return x.kind.replace('평일 ', '').replace('주말 ', '') + ' ' + dutyName(x.staffId); }).join(', ');
      cells += '<button type="button" class="' + cls + '" data-k="' + d.key + '" aria-label="' + esc(label) + '" aria-pressed="' + (d.key === sel) + '">' +
        '<b class="num">' + d.date.getDate() + '</b>' + d.duties.map(function (x) {
          var nm = dutyName(x.staffId);
          return '<span class="cal-n' + (x.staffId === me0 ? ' is-me' : '') + '">' + (d.duties.length > 1 ? '<i>' + (x.kind.indexOf('일직') >= 0 ? '일' : '숙') + '</i>' : '') + esc(nm) + '</span>';
        }).join('') + '</button>';
    });
    var sd = days.find(function (d) { return d.key === sel; });
    var myDuty = sd.duties.find(function (x) { return x.staffId === me0; });
    var canSwap = myDuty && sel > tk; // 오늘 당직(이미 정해진 근무)은 교체하지 않습니다
    app.innerHTML =
      '<div class="cal-nav"><a class="arch-nav" href="#/roster?m=' + ymKey(prev) + '" aria-label="이전 달"' + (Roster.inRange(prev.getFullYear(), prev.getMonth()) ? '' : ' hidden') + '>‹</a>' +
      '<strong class="num">' + y + '년 ' + (m + 1) + '월</strong>' +
      '<a class="arch-nav" href="#/roster?m=' + ymKey(next) + '" aria-label="다음 달"' + (Roster.inRange(next.getFullYear(), next.getMonth()) ? '' : ' hidden') + '>›</a></div>' +
      '<div class="cal-head" aria-hidden="true"><span class="is-sun">일</span><span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span class="is-sat">토</span></div>' +
      '<div class="cal-grid">' + cells + '</div>' +
      '<div class="cal-legend"><span><i class="lg-mine"></i>내 당직</span><span><i class="lg-today"></i>오늘</span><span><i class="lg-swap"></i>교체됨</span><span><i class="lg-we"></i>주말·공휴일 = 일직 + 숙직</span></div>' +
      '<section class="cal-sel"><strong>' + mdw(sd.date) + ' ' + (sd.weekend ? '주말 일직 · 숙직' : '평일 숙직') + (sd.holiday ? ' · 공휴일' : '') + '</strong>' +
      sd.duties.map(function (x) {
        var who = dutyName(x.staffId) + (x.staffId === me0 ? ' (나)' : '');
        var sw = x.user ? ' · 교체됨 (' + staff(x.user.fromId === x.staffId ? x.user.toId : x.user.fromId).name + '과 ' + (x.user.type === 'mutual' ? '상호' : '일방') + ')' : (x.swap ? ' · 교체됨' : '');
        return '<span>' + esc(x.kind.replace('평일 ', '').replace('주말 ', '')) + ' ' + esc(who) + esc(sw) + '</span>';
      }).join('') + '</section>' +
      (Roster.exclusions.length ? '<p class="muted small">제외 기간: ' + Roster.exclusions.map(function (e) { return esc(staff(e.staffId).name) + ' ' + e.from.slice(5).replace('-', '.') + '~' + e.to.slice(5).replace('-', '.') + ' (' + esc(e.reason) + ')'; }).join(', ') + '</p>' : '') +
      '<div class="dock">' + (canSwap
        ? '<a class="btn btn-primary btn-block btn-big" href="#/swap?d=' + sel + '&k=' + encodeURIComponent(myDuty.kind) + '">이 당직 교체 신청</a>'
        : '<p class="dock-hint">' + (myDuty && sel === tk ? '오늘 당직은 교체할 수 없습니다' : '내 당직(내일부터)을 고르면 교체를 신청할 수 있습니다') + '</p>') + '</div>';
    $all('.cal-day').forEach(function (b) { b.addEventListener('click', function () { go('#/roster?m=' + y + '-' + ('0' + (m + 1)).slice(-2) + '&d=' + b.dataset.k); }); });
  };

  // 내 당직 (올해)
  screens.mine = function () {
    var u = me(), t = Roster.today, y = t.getFullYear();
    setTitle('내 당직', true);
    backOverride = function () { go('#/roster'); };
    chrome({ fab: false, tabs: false, staff: true, meta: '<span class="ab-count">' + y + '</span>' });
    var all = dutiesFrom(u.id, new Date(y, 0, 1), 366).filter(function (x) { return x.date.getFullYear() === y; });
    var tk = Roster.key(t);
    var rest = all.filter(function (x) { return x.key >= tk; }).concat(dutiesFrom(u.id, new Date(y + 1, 0, 1), 31));
    function cnt(k) { return all.filter(function (x) { return x.kind === k; }).length; }
    app.innerHTML =
      swapCard() +
      '<div class="stat3"><div><b class="num">' + cnt('평일 숙직') + '</b><span>평일 숙직</span></div><div class="is-we"><b class="num">' + cnt('주말 일직') + '</b><span>주말·공휴일 일직</span></div><div class="is-we"><b class="num">' + cnt('주말 숙직') + '</b><span>주말·공휴일 숙직</span></div></div>' +
      '<p class="mine-h">남은 당직</p>' +
      '<div class="mine-list">' + (rest.length ? rest.slice(0, 12).map(function (x, k) {
        var we = x.kind.indexOf('주말') >= 0;
        var hol = Roster.isWeekend(x.date) && x.date.getDay() !== 0 && x.date.getDay() !== 6;
        var tag = x.key === tk ? '오늘' : (k === 0 ? '다음' : (hol ? '공휴일' : ''));
        var tag0 = x.key === tk ? 'div' : 'a';
        return '<' + tag0 + ' class="mine-row' + (k === 0 ? ' is-next' : (we ? ' is-we' : '')) + '"' + (tag0 === 'a' ? ' href="#/swap?d=' + x.key + '&k=' + encodeURIComponent(x.kind) + '"' : '') + '>' +
          '<b class="num">' + md(x.date) + '</b><span class="mine-dow">' + Roster.dayName(x.date) + '</span><span class="mine-kind">' + esc(x.kind) + '</span>' +
          (tag ? pill(k === 0 ? 'blue' : 'bad', tag) : '') + (tag0 === 'a' ? '<span class="mine-swap">교체<i aria-hidden="true">›</i></span>' : '') + '</' + tag0 + '>';
      }).join('') : '<p class="muted">남은 당직이 없습니다.</p>') + '</div>';
  };

  // 당직 교체: 방식 → 상대 → 확인·사유 → 진행 상황 / 상대 동의
  var swapDraft = null;
  screens.swap = function (step, query) {
    if (step === 'sent') { swapSent(query.id); return; }
    if (step === 'accept') { swapAccept(query.id); return; }
    var u = me();
    if (!step) {
      if (!query.d) {
        // 교체 탭: 오늘 이후 가장 가까운 내 당직으로 시작합니다 (다른 날은 '다른 당직 고르기')
        var nx0 = dutiesFrom(u.id, Roster.today, 120).filter(function (x) { return x.key > Roster.key(Roster.today); })[0];
        if (!nx0) { swapNone(); return; }
        query = { d: nx0.key, k: nx0.kind };
      }
      swapDraft = { date: query.d, kind: query.k, type: '', toId: '', toDate: '', reason: '' };
    }
    var d = swapDraft;
    if (!d) { go('#/mine'); return; }
    var dt = parseKey(d.date);
    if (d.date <= Roster.key(Roster.today)) { toast('오늘·지난 당직은 교체할 수 없습니다.'); go('#/mine'); return; }
    chrome({ fab: false, tabs: false, staff: true });
    if (!step) {
      setTitle('당직 교체 신청', true);
      backOverride = function () { go('#/roster'); };
      app.innerHTML =
        swapCard() +
        '<section class="card swap-mine"><span class="muted small">바꿀 내 당직</span><strong><span class="num">' + mdw(dt) + '</span> ' + esc(d.kind) + '</strong>' +
        '<a class="swap-other" href="#/mine">다른 당직 고르기 ›</a></section>' +
        '<p class="q-title">어떻게 바꿀까요?</p>' +
        '<div class="big-actions fill swap-tiles">' +
        '<a class="big-act big-qr" href="#/swap/pick">' + icon('swap') + '<span>상호교체</span><span class="big-sub">서로의 당직 날짜를 맞바꿉니다</span></a>' +
        '<a class="big-act big-pick" href="#/swap/onepick">' + icon('arrow') + '<span>일방교체</span><span class="big-sub">다른 사람이 내 당직을 대신 섭니다</span></a></div>';
      return;
    }
    var others = D.staff.filter(function (s) { return s.role === 'duty' && s.id !== u.id; });
    if (step === 'pick' || step === 'onepick') {
      var mutual = step === 'pick';
      d.type = mutual ? 'mutual' : 'one';
      setTitle(mutual ? '상호교체' : '일방교체', true);
      setMeta(counter(1, 2));
      var opts = [];
      if (mutual) {
        // 같은 종류 당직을 가진 사람: 오늘 이후 가장 가까운 그 종류 당직
        others.forEach(function (s) {
          if (Roster.isExcluded(s.id, d.date)) return;
          // 오늘 당직(이미 정해진 근무)은 바꾸지 않고 내일부터 고릅니다
          var nx = dutiesFrom(s.id, Roster.today, 60).filter(function (x) { return x.kind === d.kind && x.key !== d.date && x.key > Roster.key(Roster.today) && !Roster.isExcluded(u.id, x.key); })[0];
          if (nx) opts.push({ s: s, date: nx.key });
        });
        opts.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
      } else {
        // 그날 당직이 없는 사람
        var busy = Roster.assignment(dt).map(function (x) { return x.staffId; });
        others.forEach(function (s) { if (busy.indexOf(s.id) < 0 && !Roster.isExcluded(s.id, d.date)) opts.push({ s: s }); });
      }
      if (!opts.some(function (o) { return o.s.id === d.toId; })) { d.toId = opts[0] ? opts[0].s.id : ''; d.toDate = opts[0] ? opts[0].date || '' : ''; }
      app.innerHTML =
        '<section class="swap-mine ' + (mutual ? 'is-blue' : 'is-line') + '"><span>' + (mutual ? '내 당직' : '넘길 내 당직') + '</span><strong><span class="num">' + mdw(dt) + '</span> ' + esc(d.kind) + '</strong></section>' +
        '<p class="q-label">' + (mutual ? '누구와 바꿀까요?' : '누가 대신 설까요?') + '</p>' +
        '<p class="muted small">' + (mutual ? '같은 종류(' + esc(d.kind) + ') 당직만 보여 줍니다' : '그날 당직이 없는 직원만 보여 줍니다') + '</p>' +
        '<div class="swap-opts">' + (opts.length ? opts.map(function (o) {
          return '<button type="button" class="swap-opt" data-s="' + o.s.id + '" data-d="' + (o.date || '') + '" aria-pressed="' + (o.s.id === d.toId) + '"><span><strong>' + esc(o.s.name) + '</strong><span>' + esc(o.s.dept + ' · ' + o.s.grade) + '</span></span>' +
            (o.date ? '<b class="num">' + mdw(parseKey(o.date)) + '</b>' : '') + '</button>';
        }).join('') : '<p class="muted">바꿀 수 있는 직원이 없습니다.</p>') + '</div>' +
        '<div class="dock"><button type="button" class="btn btn-primary btn-block btn-big" id="swNext"' + (opts.length ? '' : ' disabled') + '>다음</button></div>';
      $all('.swap-opt').forEach(function (b) { b.addEventListener('click', function () {
        d.toId = b.dataset.s; d.toDate = b.dataset.d;
        $all('.swap-opt').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
      }); });
      $('#swNext').addEventListener('click', function () { if (d.toId) go('#/swap/confirm'); });
      return;
    }
    if (step === 'confirm') {
      if (!d.toId) { go('#/mine'); return; }
      var mutual2 = d.type === 'mutual';
      var to = staff(d.toId);
      setTitle(mutual2 ? '상호교체 확인' : '일방교체 확인', true);
      setMeta(counter(2, 2));
      backOverride = function () { go(mutual2 ? '#/swap/pick' : '#/swap/onepick'); };
      var td = d.toDate ? parseKey(d.toDate) : null;
      app.innerHTML =
        (mutual2
          ? '<div class="swap-pair"><div><span>나 (' + esc(u.name) + ')</span><b class="num">' + md(dt) + '</b><span>(' + Roster.dayName(dt) + ') ' + esc(d.kind) + '</span></div><i aria-hidden="true">⇄</i>' +
            '<div><span>' + esc(to.name) + '</span><b class="num">' + md(td) + '</b><span>(' + Roster.dayName(td) + ') ' + esc(d.kind) + '</span></div></div>' +
            '<p class="swap-after">바뀐 뒤: ' + esc(u.name) + ' <strong class="num">' + mdw(td) + '</strong> · ' + esc(to.name) + ' <strong class="num">' + mdw(dt) + '</strong></p>'
          : '<section class="card swap-one"><p><b class="num">' + md(dt) + '</b> (' + Roster.dayName(dt) + ') ' + esc(d.kind) + '</p>' +
            '<p class="swap-arrow"><s>' + esc(u.name) + '</s> → <strong>' + esc(to.name) + '</strong></p></section>' +
            '<p class="swap-after">' + '이날 당직은 ' + esc(to.name) + ' 님이 맡습니다.<br>맞바꾸는 날 없이 한쪽만 바뀌는 교체입니다.</p>') +
        '<label class="field-lg"><span>사유</span><input id="reason" type="text" value="' + esc(d.reason) + '" placeholder="예: 출장, 교육, 개인 사정"></label>' +
        '<p class="muted small">결재 없이, 상대가 동의하면 근무표에 바로 반영됩니다.</p>' +
        '<div class="dock"><p class="error" id="swErr" role="alert"></p><button type="button" class="btn btn-primary btn-block btn-big" id="swSend">교체 신청</button></div>';
      $('#swSend').addEventListener('click', function () {
        d.reason = $('#reason').value.trim();
        if (!d.reason) { $('#swErr').textContent = '사유를 적어 주세요.'; $('#reason').focus(); return; }
        var made = Store.addSwap({ type: d.type, fromId: u.id, date: d.date, kind: d.kind, toId: d.toId, toDate: mutual2 ? d.toDate : '', reason: d.reason });
        if (!made) { $('#swErr').textContent = '저장하지 못했습니다. 다시 시도해 주세요.'; return; }
        swapDraft = null;
        go('#/swap/sent?id=' + made.id);
      });
    }
  };
  function swapNone() {
    setTitle('당직 교체 신청', true);
    chrome({ fab: false, tabs: false, staff: true });
    app.innerHTML = swapCard() + '<section class="card"><p>남은 당직이 없어 교체할 당직이 없습니다.</p></section>' +
      '<a class="btn btn-ghost btn-block" href="#/roster">당직표 보기</a>';
  }
  function swapById(id) { return (S().swapReqs || []).find(function (s) { return s.id === id; }); }
  function swapLine(s) {
    var a = parseKey(s.date);
    return s.type === 'mutual'
      ? '상호교체 · ' + mdw(a) + ' ⇄ ' + mdw(parseKey(s.toDate)) + ' · ' + staff(s.toId).name
      : '일방교체 · ' + mdw(a) + ' ' + s.kind + ' → ' + staff(s.toId).name;
  }
  function swapSent(id) {
    var s = swapById(id);
    if (!s) { screens.notFound(); return; }
    setTitle('교체 신청', false);
    chrome({ fab: false, tabs: false, staff: true });
    var to = staff(s.toId), from = staff(s.fromId);
    var ok = s.status === '동의', no = s.status === '거절';
    app.innerHTML =
      '<p class="done-t left">' + (ok ? '근무표에 반영했습니다' : (no ? '상대가 거절했습니다' : '신청했습니다')) + '</p>' +
      '<p class="muted">' + esc(swapLine(s)) + '</p>' +
      '<ol class="steps">' +
      '<li class="st-done"><i>✓</i><span><strong>신청</strong><span>' + esc(from.name) + ' · 사유: ' + esc(s.reason) + '</span></span></li>' +
      (ok ? '<li class="st-done"><i>✓</i><span><strong>' + esc(to.name) + ' 동의</strong><span>' + T(s.answeredAt) + '</span></span></li>'
        : no ? '<li class="st-bad"><i>!</i><span><strong>' + esc(to.name) + ' 거절</strong><span>' + T(s.answeredAt) + ' · 다른 사람에게 다시 신청해 주세요</span></span></li>'
        : '<li class="st-cur"><i></i><span><strong>동의 대기 중</strong><span>' + esc(to.name) + ' 님에게 동의 요청을 보냈습니다</span></span></li>') +
      '<li class="' + (ok ? 'st-done' : 'st-wait') + '"><i>' + (ok ? '✓' : '') + '</i><span><strong>근무표 반영</strong><span>' +
      (ok ? '그날 당직 기능은 ' + esc(to.name) + '님에게 열립니다' : '상대가 동의하면 바로 바뀌고, 그날 당직 기능은 바뀐 사람에게 열립니다') + '</span></span></li>' +
      '</ol>' +
      (s.status === '동의 대기' ? '<a class="btn btn-ghost btn-block" href="#/swap/accept?id=' + s.id + '">' + esc(to.name) + '님 화면 보기 (시연)</a>' : '') +
      '<div class="dock"><a class="btn btn-primary btn-block btn-big" href="' + homeHash() + '">처음으로</a></div>';
  }
  // 상대 직원 화면 (시연: 같은 기기에서 상대 화면을 보여 줍니다)
  function swapAccept(id) {
    var s = swapById(id);
    if (!s) { screens.notFound(); return; }
    var from = staff(s.fromId), to = staff(s.toId);
    setTitle('교체 요청', false);
    chrome({ fab: false, tabs: false, staff: true, meta: '<span class="ab-meta">' + esc(to.name) + '님 화면</span>' });
    var a = parseKey(s.date);
    app.innerHTML =
      '<p class="swap-ask">' + esc(from.name) + '님(' + esc(from.dept) + ')' + (s.type === 'mutual' ? '과<br>당직을 서로 바꿀까요?' : '의<br>당직 교체 요청에 동의하시겠습니까?') + '</p>' +
      '<dl class="swap-kv">' +
      (s.type === 'mutual'
        ? '<dt>내 당직</dt><dd><b class="num">' + md(parseKey(s.toDate)) + '</b> (' + Roster.dayName(parseKey(s.toDate)) + ') → <b class="num">' + md(a) + '</b> (' + Roster.dayName(a) + ')</dd><dt>종류</dt><dd>' + esc(s.kind) + ' 그대로</dd>'
        : '<dt>대신 설 당직</dt><dd><b class="num">' + md(a) + '</b> (' + Roster.dayName(a) + ') ' + esc(s.kind) + '</dd><dt>내 다른 당직</dt><dd>바뀌지 않음</dd><dt>방식</dt><dd>일방교체</dd>') +
      '<dt>사유</dt><dd>' + esc(s.reason) + '</dd></dl>' +
      (s.status === '동의 대기' ? '<p class="muted small">동의하면 근무표에 바로 반영됩니다.</p>' +
        '<div class="dock"><div class="btn-row2"><button type="button" class="btn btn-reject" id="swNo">거절</button><button type="button" class="btn btn-primary btn-big" id="swYes">동의</button></div></div>'
        : '<p class="notice">' + esc(s.status) + ' · ' + T(s.answeredAt) + '</p><div class="dock"><a class="btn btn-primary btn-block btn-big" href="#/swap/sent?id=' + s.id + '">진행 상황 보기</a></div>');
    function answer(v) {
      if (!Store.answerSwap(s.id, v)) { toast('저장하지 못했습니다. 다시 시도해 주세요.'); return; }
      toast(v === '동의' ? '동의했습니다. 근무표에 바로 반영됩니다.' : '거절했습니다.');
      go('#/swap/sent?id=' + s.id);
    }
    var y2 = $('#swYes'); if (y2) y2.addEventListener('click', function () { answer('동의'); });
    var n2 = $('#swNo'); if (n2) armed(n2, '한 번 더', function () { answer('거절'); });
  }

  // ---------- 2~4회차 순찰 종료 (당직실 QR) ----------
  function finishRound(via) {
    var r = Store.curRound();
    if (!r) { go('#/patrol'); return; }
    stopCamera();
    if (!Store.endRound(via)) { toast('저장하지 못했습니다. 다시 시도해 주세요.'); return; }
    if (navigator.vibrate) navigator.vibrate(80);
    go('#/roundend/' + r.n);
  }
  // 당직실 QR 주소로 바로 열린 경우
  screens.office = function () {
    var r = Store.curRound();
    if (r && r.n >= 2) { finishRound('QR'); return; }
    toast('진행 중인 2~4회차 순찰이 없습니다.');
    go('#/patrol');
  };
  screens.roundend = function (n) {
    var r = S().rounds.find(function (x) { return x.n === Number(n); });
    if (!r || !r.endedAt) { go('#/patrol'); return; }
    setTitle('순찰', false);
    chrome({ meta: counter(S().rounds.filter(function (x) { return x.endedAt; }).length, D.patrolRounds, '회') });
    var mins = Math.max(0, Math.round((new Date(r.endedAt) - new Date(r.startedAt)) / 60000));
    var shots = S().incidents.filter(function (i) { return i.round === r.n; }).length;
    app.innerHTML =
      '<div class="done-wrap"><span class="done-mark" aria-hidden="true">✓</span><p class="done-t">' + r.n + '회차 순찰을 마쳤습니다</p>' +
      '<div class="end-grid"><div><span>시작</span><b class="num">' + T(r.startedAt) + '</b></div><div><span>종료 · ' + (r.endVia === 'QR' ? '당직실 QR' : '직접 종료') + '</span><b class="num">' + T(r.endedAt) + '</b></div></div>' +
      '<p class="muted">순찰 ' + mins + '분 · 특이사항 촬영 ' + shots + '건</p></div>' +
      '<div class="dock"><a class="btn btn-primary btn-block btn-big" href="#/home">할일로 돌아가기</a></div>';
  };

  // ---------- 연락망 ----------
  // '연락망': 112·119 긴급 버튼 · 이름/부서 검색 · 상황별 바로 연결 · 탭(유관기관 / 원내 담당 / 문자 보고)
  var contactsUi = { tab: 1, hl: '', q: '' };
  // 방금 건 전화: 앱의 [전화] 버튼을 누른 기록. 번호 틀림 신고에서 '방금 건 전화'로 먼저 보여 줍니다. 이 기기에만 5곳까지
  var TEL_KEY = 'dangjikon:recentTel';
  function telRecent() { try { var a = JSON.parse(localStorage.getItem(TEL_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function telLog(kind, id) {
    if (!kind || !id) return;
    var a = telRecent().filter(function (x) { return !(x.k === kind && x.id === id); });
    a.unshift({ k: kind, id: id, at: Date.now() });
    try { localStorage.setItem(TEL_KEY, JSON.stringify(a.slice(0, 5))); } catch (e) { /* 못 남겨도 전화는 그대로 */ }
  }
  screens.contacts = function () {
    setTitle('연락망', false);
    chrome({ fab: false });
    var st = S(), cu = contactsUi;
    var emerg = (D.agencies || []).filter(function (a) { return a.emergency; });
    // 유관기관 id: 서버 기준 데이터의 id (data.js 기본값이면 초기값 SQL과 같은 a1, a2 … 순서)
    var org = (D.agencies || []).map(function (a, k) { return { a: a, id: a.id || 'a' + (k + 1) }; }).filter(function (x) { return !x.a.emergency; }).map(function (x) {
      return { id: x.id, kind: 'agency', name: x.a.name, desc: x.a.desc, num: x.a.phone, tags: x.a.tags || [] };
    });
    var hosp = D.contacts.map(function (c) { return { id: c.deptId, kind: 'contact', name: c.dept, desc: c.name + ' ' + c.role, num: c.phone }; });
    var waterDept = (D.procedures['누수'] || {}).deptId || '';
    // 상황별 관련 연락처 (데이터에 있는 것만): 이름·부서·설명으로 찾습니다
    // 관리자가 상황 태그를 단 유관기관을 먼저, 그다음 이름으로 찾은 곳 (같은 곳은 한 번만)
    function tagged(t) { return org.filter(function (c) { return c.tags.indexOf(t) >= 0; }); }
    function uniq(list) { return list.filter(function (c, i) { return c && list.indexOf(c) === i; }); }
    function pick(res) { var all = org.concat(hosp); return res.map(function (re) { return typeof re === 'string' ? all.filter(function (c) { return c.id === re; })[0] : all.filter(function (c) { return re.test(c.name + ' ' + c.desc); })[0]; }).filter(Boolean).filter(function (c, i, a) { return a.indexOf(c) === i; }); }
    var sits = [
      { label: '시설·누수', color: '#2449d8', tab: 1, hl: 'fac', rel: function () { return uniq(tagged('시설·누수').concat(pick([waterDept, /기획운영/]))); } },
      { label: '사망 관련', color: '#c0352b', tab: 2, hl: 'death', rel: function () { return uniq(tagged('사망').concat(pick([/장례/, /복지/, /원무/, /간호/]))); } },
      { label: '감염병', color: '#1f7a4d', tab: 0, hl: 'health', rel: function () { return uniq(tagged('감염병').concat(pick([/감염병|보건/, /간호/]))); } },
      { label: '보안', color: '#7a4f00', tab: 0, hl: 'police', rel: function () { return uniq(tagged('보안').concat(pick([/경찰서/, /기획운영/]))); } }
    ];
    var tabs = [['유관기관', org.length], ['원내 담당', hosp.length], ['문자 보고', 2]];
    var recent = (st.deaths || []).map(function (x) { return { at: x.at, href: '#/death/' + x.id, t: '사망자 보고', s: x.count + '명', st: '기록함' }; })
      .concat((st.obits || []).map(function (o) { return { at: o.at, href: '#/obit/' + o.id, t: '부고 · ' + obitTitle(o), s: '', st: o.status }; }))
      .sort(function (p, q) { return p.at < q.at ? 1 : -1; }).slice(0, 3);
    app.innerHTML =
      '<div class="ct-emerg">' + emerg.map(function (a) {
        return '<button type="button" class="ct-sos emergency-call" data-label="' + esc(a.desc) + '" aria-label="' + esc(a.phone + ' ' + a.name + ' 신고 전화') + '">' + icon('phone') +
          '<span><b class="num">' + esc(a.phone) + '</b><span>' + esc(a.name.replace(/\s*\(긴급\)/, ' 긴급')) + '</span></span></button>';
      }).join('') + '</div>' +
      '<label class="ct-search">' + icon('search') + '<input type="search" id="ctQ" aria-label="이름 · 부서 검색" placeholder="이름 · 부서 검색" value="' + esc(cu.q) + '" autocomplete="off"></label>' +
      '<p class="ct-cap">상황별 바로 연결</p>' +
      '<div class="ct-sits">' + sits.map(function (x, k) {
        return '<button type="button" class="ct-sit" data-sit="' + k + '" aria-pressed="false" style="--c:' + x.color + '"><i aria-hidden="true"></i>' + esc(x.label) + '</button>';
      }).join('') + '</div>' +
      '<div class="ct-tabs" role="tablist" aria-label="연락처 종류">' + tabs.map(function (t, k) {
        return '<button type="button" role="tab" class="ct-tab" data-tab="' + k + '" aria-selected="false">' + esc(t[0]) + ' <small class="num">' + t[1] + '</small></button>';
      }).join('') + '</div>' +
      '<div id="ctList"></div>' +
      '<button type="button" class="link-btn ct-wrong" id="ctWrong">번호가 틀렸나요? 신고하기</button>' +
      // 번호 틀림 신고: 관리자 페이지 '연락처'에 처리할 신고로 보입니다 (번호를 고치는 것은 관리자)
      '<div class="sheet" id="wrongSheet" role="dialog" aria-modal="true" aria-labelledby="wrongT" hidden><div class="sheet-panel">' +
      '<div class="row-between"><strong class="sheet-title" id="wrongT">번호 틀림 신고</strong><button type="button" class="sheet-close" id="wrongClose" aria-label="닫기">✕</button></div>' +
      // 긴 목록 대신 ① 방금 건 전화 ② 이름 · 부서 · 번호로 찾기 → 고르면 선택 카드 + [바꾸기]
      '<div class="field"><span id="wrongWhoL">어느 연락처인가요?</span><div class="wr-sel" id="wrongSel" hidden></div>' +
        '<div class="wr-find" id="wrongFind"><div id="wrongRecent"></div>' +
        '<label class="wr-q">' + icon('search') + '<input type="search" id="wrongQ" placeholder="다른 연락처: 이름 · 부서 · 번호로 찾기" aria-labelledby="wrongWhoL" autocomplete="off"></label>' +
        '<div id="wrongRes"></div></div></div>' +
      '<label class="field"><span>무엇이 틀렸나요? (선택)</span><textarea id="wrongNote" rows="2" maxlength="200" placeholder="예: 다른 부서로 연결됨, 없는 번호"></textarea></label>' +
      '<p class="error" id="wrongErr" role="alert"></p>' +
      '<button type="button" class="btn btn-primary btn-big" id="wrongSend">관리자에게 신고</button>' +
      '<p class="muted small">관리자가 번호를 확인해 고칩니다. 112 · 119는 신고 대상이 아닙니다.</p></div></div>';
    function draw() {
      var q = cu.q.trim();
      var sit = !q && cu.hl ? sits.filter(function (x) { return x.hl === cu.hl; })[0] : null;
      $('.ct-tabs').hidden = !!sit;
      $all('.ct-tab').forEach(function (b) { b.setAttribute('aria-selected', String(!q && Number(b.dataset.tab) === cu.tab)); });
      $all('.ct-sit').forEach(function (b) { var on = !!sit && sit === sits[Number(b.dataset.sit)]; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); });
      var box = $('#ctList');
      // 상황을 고르면 관련 연락처만 (탭 숨김) · 사망 관련은 문자 보고를 먼저
      if (sit) {
        var rel = sit.rel();
        box.innerHTML = '<div class="ct-sithead"><strong>' + esc(sit.label.slice(-2) === '관련' ? sit.label : sit.label + ' 관련') + '</strong><span class="muted">' + rel.length + '곳</span>' +
          '<button type="button" class="ct-clear" id="ctClear">전체 보기 ×</button></div>' +
          (sit.hl === 'death' ? '<a class="ct-msg is-hl" href="#/death">' + icon('report') + '<span><strong>사망자 보고 문자</strong><span>' +
            esc((D.deathGroups || []).map(function (g) { return g.name + ' ' + g.members.length + '명'; }).join(' · ')) + '</span></span><i aria-hidden="true">›</i></a>' +
            '<a class="ct-msg" href="#/obit">' + icon('report') + '<span><strong>부고 문자</strong><span>전 직원 문자 · 본부 승인 뒤 발송</span></span><i aria-hidden="true">›</i></a>' : '') +
          (rel.length ? '<div class="ct-list">' + rel.map(rowHtml).join('') + '</div>' : '<p class="muted">관련 연락처가 아직 등록되지 않았습니다.</p>') +
          '<p class="muted small">112 · 119를 뺀 번호는 모두 가상 번호입니다.</p>';
        $('#ctClear').addEventListener('click', function () { cu.hl = ''; draw(); });
        layoutDock(); return;
      }
      if (!q && cu.tab === 2) {
        box.innerHTML =
          '<a class="ct-msg' + (cu.hl === 'death' ? ' is-hl' : '') + '" href="#/death">' + icon('report') + '<span><strong>사망자 보고</strong><span>' +
            esc((D.deathGroups || []).map(function (g) { return g.name + ' ' + g.members.length + '명'; }).join(' · ')) + '</span></span><i aria-hidden="true">›</i></a>' +
          '<a class="ct-msg" href="#/obit">' + icon('report') + '<span><strong>부고 등록</strong><span>전 직원 문자 · 본부 승인 뒤 발송</span></span><i aria-hidden="true">›</i></a>' +
          '<p class="ct-cap">최근 보낸 문자</p>' +
          (recent.length ? '<div class="ct-list">' + recent.map(function (r) {
            var d = new Date(r.at);
            return '<a class="ct-row" href="' + r.href + '"><span class="crow-t"><strong>' + esc(r.t) + '</strong><span><span class="num">' + (d.getMonth() + 1) + '.' + d.getDate() + ' ' + T(r.at) + '</span> ' + esc(r.st) + (r.s ? ' · ' + esc(r.s) : '') + '</span></span><i class="ct-go" aria-hidden="true">›</i></a>';
          }).join('') + '</div>' : '<p class="muted small">아직 보낸 문자가 없습니다.</p>') +
          '<p class="muted small">시연에서는 실제 문자를 보내지 않고 기록만 남깁니다.</p>';
        layoutDock(); return;
      }
      var src = q ? org.concat(hosp).filter(function (c) { return (c.name + c.desc + c.num).indexOf(q) >= 0; }) : (cu.tab === 0 ? org : hosp);
      box.innerHTML = (q ? '<p class="ct-cap">검색 결과 <span class="num">' + src.length + '</span>곳</p>' : '') +
        (src.length ? '<div class="ct-list">' + src.map(rowHtml).join('') + '</div>' : '<p class="muted">찾는 연락처가 없어요. 다른 이름이나 부서로 찾아보세요.</p>') +
        (!q && cu.tab === 0 ? '<p class="muted small">112·119는 위 긴급 버튼으로 바로 걸 수 있어요.</p>' : '') +
        '<p class="muted small">112 · 119를 뺀 번호는 모두 가상 번호입니다. 시연 중 112·119는 실제로 걸리지 않습니다.</p>';
      layoutDock();
    }
    function rowHtml(c) {
      return '<div class="ct-row"><span class="crow-t"><strong>' + esc(c.name) + '</strong><span>' + esc(c.desc) + ' · <span class="num">' + esc(c.num) + '</span></span></span>' +
        '<a class="crow-btn ghost" href="sms:' + esc(c.num) + '" aria-label="' + esc(c.name + '에 문자') + '">' + icon('report') + '</a>' +
        '<a class="crow-btn" href="tel:' + esc(c.num) + '" data-ct="' + esc(c.kind + '|' + c.id) + '" aria-label="' + esc(c.name + '에 전화') + '">' + icon('phone') + '</a></div>';
    }
    $all('.ct-tab').forEach(function (b) { b.addEventListener('click', function () { cu.tab = Number(b.dataset.tab); cu.hl = ''; cu.q = ''; $('#ctQ').value = ''; draw(); }); });
    // 같은 상황을 다시 누르면 전체 보기로
    $all('.ct-sit').forEach(function (b) { b.addEventListener('click', function () { var x = sits[Number(b.dataset.sit)]; cu.hl = cu.hl === x.hl ? '' : x.hl; cu.tab = x.tab; cu.q = ''; $('#ctQ').value = ''; draw(); }); });
    $('#ctQ').addEventListener('input', function () { cu.q = this.value; cu.hl = ''; draw(); });
    var wsh = $('#wrongSheet'), wrongSel = null;   // 고른 연락처 { kind, id, label, num }
    // [전화]를 누르면 '방금 건 전화'에 남김
    $('#ctList').addEventListener('click', function (e) { var a = e.target.closest && e.target.closest('a[data-ct]'); if (a) { var kv = a.dataset.ct.split('|'); telLog(kv[0], kv[1]); } });
    var allCt = org.concat(hosp);
    function ctOf(kind, id) { return allCt.filter(function (c) { return c.kind === kind && c.id === id; })[0]; }
    function ctLabel(c) { return c.kind === 'contact' ? c.name + ' · ' + c.desc.split(' ')[0] : c.name; }
    function whenOf(at) { var m = Math.round((Date.now() - at) / 60000); return m < 1 ? '방금' : m < 60 ? m + '분 전' : T(new Date(at).toISOString()); }
    function optHtml(c, side) {
      return '<button type="button" class="wr-opt" data-k="' + esc(c.kind) + '" data-id="' + esc(c.id) + '"><span class="wr-t"><strong>' + esc(ctLabel(c)) + '</strong><span class="num">' + esc(c.num) + '</span></span>' + (side ? '<span class="wr-side">' + esc(side) + '</span>' : '') + '</button>';
    }
    function drawWrong() {
      var sel = $('#wrongSel'), find = $('#wrongFind');
      sel.hidden = !wrongSel; find.hidden = !!wrongSel;
      if (wrongSel) {
        sel.innerHTML = '<span class="wr-ok" aria-hidden="true">✓</span><span class="wr-t"><strong>' + esc(wrongSel.label) + '</strong><span class="num">' + esc(wrongSel.num) + '</span></span><button type="button" class="wr-change" id="wrongChange">바꾸기</button>';
        $('#wrongChange').addEventListener('click', function () { wrongSel = null; drawWrong(); $('#wrongQ').focus(); });
        return;
      }
      var q = $('#wrongQ').value.replace(/\s+/g, '').toLowerCase();
      var rec = q ? [] : telRecent().map(function (x) { var c = ctOf(x.k, x.id); return c ? { c: c, at: x.at } : null; }).filter(Boolean).slice(0, 2);
      $('#wrongRecent').innerHTML = rec.length ? '<p class="wr-cap">방금 건 전화</p>' + rec.map(function (r) { return optHtml(r.c, whenOf(r.at)); }).join('') : '';
      var hits = q ? allCt.filter(function (c) { return (c.name + c.desc + c.num + c.num.replace(/-/g, '')).replace(/\s+/g, '').toLowerCase().indexOf(q) >= 0; }) : [];
      $('#wrongRes').innerHTML = !q ? '' : !hits.length ? '<p class="muted small">찾는 연락처가 없습니다.</p>'
        : hits.slice(0, 3).map(function (c) { return optHtml(c, c.kind === 'agency' ? '유관기관' : '원내 담당'); }).join('') + (hits.length > 3 ? '<p class="muted small">그 밖에 ' + (hits.length - 3) + '곳 · 더 길게 입력해 좁혀 주세요</p>' : '');
      $all('#wrongFind .wr-opt').forEach(function (b) { b.addEventListener('click', function () {
        var c = ctOf(b.dataset.k, b.dataset.id); if (!c) return;
        wrongSel = { kind: c.kind, id: c.id, label: ctLabel(c), num: c.num };
        $('#wrongQ').value = ''; $('#wrongErr').textContent = ''; drawWrong();
      }); });
    }
    $('#wrongQ').addEventListener('input', drawWrong);
    $('#ctWrong').addEventListener('click', function () {
      $('#wrongErr').textContent = ''; wrongSel = null; $('#wrongQ').value = ''; drawWrong(); wsh.hidden = false;
      ($('#wrongFind .wr-opt') || $('#wrongQ')).focus();
    });
    $('#wrongClose').addEventListener('click', function () { wsh.hidden = true; $('#ctWrong').focus(); });
    wsh.addEventListener('click', function (e) { if (e.target === wsh) wsh.hidden = true; });
    $('#wrongSend').addEventListener('click', function () {
      var btn = this;
      if (!wrongSel) { $('#wrongErr').textContent = '신고할 연락처를 골라 주세요.'; $('#wrongQ').focus(); return; }
      var sync = (window.AI_CONFIG && window.AI_CONFIG.sync) || {};
      if (!sync.enabled) { $('#wrongErr').textContent = '서버에 연결하지 않는 기기라 신고를 보낼 수 없습니다. 관리자에게 직접 알려 주세요.'; return; }
      var sess = S().session || {};
      btn.disabled = true; btn.textContent = '보내는 중…';
      fetch('/api/contact-report', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-demo-passcode': AI.passcode.get() },
        body: JSON.stringify({ ws: sync.workspace || 'demo', kind: wrongSel.kind, target: wrongSel.id, note: $('#wrongNote').value.trim(), staffId: sess.staffId || '' }) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(r.status === 401 ? '접근 코드가 없거나 맞지 않습니다' : (d.error || '서버 오류 ' + r.status)); return d; }); })
        .then(function () { wsh.hidden = true; $('#wrongNote').value = ''; wrongSel = null; toast('번호 틀림을 관리자에게 신고했습니다.'); })
        .catch(function (e) { $('#wrongErr').textContent = '보내지 못했습니다: ' + (e.message === 'Failed to fetch' ? '인터넷 연결을 확인해 주세요' : e.message); })
        .then(function () { btn.disabled = false; btn.textContent = '관리자에게 신고'; });
    });
    draw();
  };

  // ---------- 사망자 보고 문자 ----------
  // 환자 이름·등록번호는 받지 않습니다. 보낸 시각·받은 사람 수는 당직근무일지 보고사항에 남습니다.
  // 발송 방식(당직폰 문자앱 / SMS 서버)은 결정 전이라 시연에서는 실제 문자를 보내지 않고 기록만 합니다.
  var deathDraft = null;
  function deathGroupsOf(ids) { return (D.deathGroups || []).filter(function (g) { return ids.indexOf(g.id) >= 0; }); }
  function deathCount(ids) { return deathGroupsOf(ids).reduce(function (s, g) { return s + g.members.length; }, 0); }
  function deathSms(d, by) {
    var u = staff(by) || {};
    return '[사망 보고]\n사망 시각: ' + obitWhen(d.diedAt) + '\n사망 장소: ' + d.ward + '\n사망 원인: ' + d.cause + '\n보고: 당직자 ' + [u.dept, u.name].filter(Boolean).join(' ');
  }
  screens.death = function (id) {
    if (id) { deathDone(id); return; }
    var d = deathDraft = deathDraft || { step: 1, diedAt: '', ward: '', cause: '', groups: (D.deathGroups || []).map(function (g) { return g.id; }) };
    chrome({ fab: false });
    if (d.step === 1) {
      setTitle('사망자 보고', true);
      chrome({ meta: counter(1, 2) });
      backOverride = function () { deathDraft = null; go('#/contacts'); };
      app.innerHTML =
        '<div class="form-stack">' +
        '<div class="field-lg"><span>사망 시각<b class="req" aria-hidden="true">*</b></span>' + tpField('dtime', { mode: 'datetime', value: d.diedAt, label: '사망 시각', placeholder: '사망 날짜 · 시각 고르기' }) + '</div>' +
        '<label class="field-lg"><span>사망 장소<b class="req" aria-hidden="true">*</b></span><input id="dward" type="text" required value="' + esc(d.ward) + '" placeholder="예: A동 2층 병동, 응급실"></label>' +
        '<label class="field-lg"><span>사망 원인<b class="req" aria-hidden="true">*</b></span><input id="dcause" type="text" required value="' + esc(d.cause) + '" placeholder="예: 호흡부전"></label>' +
        '<p class="muted small">환자 이름·등록번호는 문자에 넣지 않습니다.</p></div>' +
        '<div class="dock"><p class="error" id="dErr" role="alert"></p><button type="button" class="btn btn-primary btn-block btn-big" id="dNext">다음 · 받는 사람 확인</button></div>';
      bindTp();
      $('#dNext').addEventListener('click', function () {
        d.diedAt = $('#dtime').value; d.ward = $('#dward').value.trim(); d.cause = $('#dcause').value.trim();
        if (!d.diedAt || !d.ward || !d.cause) { $('#dErr').textContent = '사망 시각·장소·원인을 모두 적어 주세요.'; return; }
        d.step = 2; render();
      });
      return;
    }
    setTitle('받는 사람 · 미리보기', true);
    chrome({ meta: counter(2, 2) });
    backOverride = function () { d.step = 1; render(); };
    function draw() {
      var n = deathCount(d.groups);
      app.innerHTML =
        '<p class="sec-label">받는 그룹</p>' +
        (D.deathGroups || []).map(function (g) {
          var on = d.groups.indexOf(g.id) >= 0;
          return '<button type="button" class="grp-btn" data-g="' + g.id + '" aria-pressed="' + on + '"><span class="grp-box" aria-hidden="true">' + (on ? '✓' : '') + '</span>' +
            '<span class="crow-t"><strong>' + esc(g.name) + ' · ' + g.members.length + '명</strong><span>' + esc(g.members.join(' · ')) + '</span></span></button>';
        }).join('') +
        '<p class="sec-label">문자 미리보기</p>' +
        '<p class="sms">' + esc(deathSms(d, me().id)).replace(/\n/g, '<br>') + '</p>' +
        '<p class="muted small">시연에서는 실제 문자를 보내지 않고, 보낸 시각·받은 사람 수만 보고사항에 기록합니다.</p>' +
        '<div class="dock"><p class="error" id="dErr" role="alert"></p><button type="button" class="btn btn-primary btn-block btn-big" id="dSend"' + (n ? '' : ' disabled') + '>' + (n ? n + '명에게 문자 보내기' : '받는 그룹을 고르세요') + '</button></div>';
      $all('.grp-btn').forEach(function (b) {
        b.addEventListener('click', function () {
          var k = d.groups.indexOf(b.dataset.g);
          if (k >= 0) d.groups.splice(k, 1); else d.groups.push(b.dataset.g);
          draw(); layoutDock();
        });
      });
      $('#dSend').addEventListener('click', function () {
        var made = Store.addDeath({ diedAt: d.diedAt, ward: d.ward, cause: d.cause, groups: d.groups.slice(), count: deathCount(d.groups) });
        if (!made) { $('#dErr').textContent = '저장하지 못했습니다. 다시 시도해 주세요.'; return; }
        deathDraft = null;
        go('#/death/' + made.id);
      });
    }
    draw();
  };
  function deathDone(id) {
    var x = (S().deaths || []).find(function (r) { return r.id === id; });
    if (!x) { go('#/contacts'); return; }
    setTitle('사망자 보고', false);
    chrome({ fab: false });
    app.innerHTML =
      '<div class="done-wrap"><span class="done-mark" aria-hidden="true">✓</span><p class="done-t">' + x.count + '명에게 보낼 보고를 기록했습니다</p>' +
      '<p class="muted">' + esc(deathGroupsOf(x.groups).map(function (g) { return g.name + ' ' + g.members.length + '명'; }).join(' · ')) + ' · <span class="num">' + T(x.at) + '</span><br>당직근무일지 보고사항에 기록했습니다</p>' +
      '<p class="notice warn small">시연에서는 실제 문자를 보내지 않았습니다. 발송 방식(당직폰 문자앱 / SMS 서버)은 아직 정하지 않았습니다.</p></div>' +
      '<div class="dock"><a class="btn btn-primary btn-block btn-big" href="#/contacts">연락망으로 돌아가기</a></div>';
  }

  screens.notFound = function () {
    setTitle('찾을 수 없음', true);
    app.innerHTML = '<div class="empty"><p>요청한 화면을 찾을 수 없습니다.</p><a class="btn btn-primary" href="#/home">처음으로</a></div>';
  };

  // ---------- 당직 도우미 ----------
  // 절차표·비상연락망·할 일 목록 안에서만 안내합니다. 판단·확정은 당직자가 합니다. 대화는 이 화면을 연 동안만 남습니다.
  var chatLog = [];
  // 도우미 시설 위치: AI는 종류(비상구 · 제세동기 · 소화전)만 고르고, 위치는 지도의 안전시설 표시(관리자가 층마다 찍은 것)에서 만듭니다.
  //   표시 칸이 실이면 'OO 안', 아니면 가까운(3칸 안) 실 · 계단 · EV · 화장실 이름으로 'OO 앞(붙어 있음) / 근처'
  function markPlace(g, m) {
    var P = FloorPlan.parse, here = g && P(g[m.y][m.x]);
    if (!g) return '';
    if (here.kind === 'room' || here.kind === 'other') return here.name + (FloorPlan.corrLike(g[m.y][m.x]) ? '' : ' 안');   // 병동 복도처럼 복도 모양 실은 이름만
    for (var d = 1; d <= 3; d++) {
      for (var dy = -d; dy <= d; dy++) for (var dx = -d; dx <= d; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== d) continue;
        var x = m.x + dx, y = m.y + dy;
        if (y < 0 || y >= FloorPlan.ROWS || x < 0 || x >= FloorPlan.COLS) continue;
        var c = P(g[y][x]);
        if (c.kind === 'room' || c.kind === 'other' || c.kind === 'stair' || c.kind === 'ev' || c.kind === 'wc') return (c.kind === 'ev' ? '엘리베이터' : c.name) + (d === 1 ? ' 앞' : ' 근처');
      }
    }
    return '';
  }
  function facilityHtml(t) {
    var name = FloorPlan.MARKS[t].name, floors = {};
    D.locations.forEach(function (l) { floors[floorOf(l)] = 1; });
    var rows = Object.keys(floors).sort(floorSort).map(function (k) {
      var ms = floorMarksOf(k).filter(function (m) { return m.t === t; });
      if (!ms.length) return '';
      var g = floorPlanOf(k), seen = {}, at = [];
      ms.forEach(function (m) { var w = markPlace(g, m); if (w && !seen[w]) { seen[w] = 1; at.push(w); } });
      return '<li><span class="chat-fac-ic fp-mk fp-mk-' + t + ' is-lg" aria-hidden="true">' + FloorPlan.markIcon(t) + '</span><span class="chat-fac-t"><b>' + esc(floorLabel(k)) + '</b>' +
        '<small>' + esc((at.length ? at.join(' · ') : '위치 표시') + (ms.length > 1 ? ' (' + ms.length + '곳)' : '')) + '</small></span>' +
        '<button type="button" class="chat-fac-go" data-mapf="' + esc(k) + '">지도</button></li>';
    }).filter(Boolean);
    return rows.length
      ? '<p>' + name + ' 위치입니다. 순찰 지도에 표시된 곳 기준입니다.</p><ul class="chat-fac">' + rows.join('') + '</ul>'
      : '<p>순찰 지도에 표시된 ' + name + '가 없습니다. 관리자 페이지 ‘순찰 › 평면도 · 안전시설’에서 표시하면 여기서 찾을 수 있습니다.</p>';
  }
  function chatAnswerHtml(r) {
    if (r.facility) return facilityHtml(r.facility);
    // AI 정리(절차를 이 질문 상황에 맞게 2~3줄) → 등록 절차 · 연락처 원문. 도우미 자료는 관리자가 적은 답 그대로
    return (r.summary && r.summary.length ? '<div class="chat-ai"><span class="chat-ai-tag">AI 정리</span><ol>' + r.summary.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol></div>' : '') +
      (r.faqQ ? '<p class="chat-src">도우미 자료 · ' + esc(r.faqQ) + '</p>' : '') +
      (r.text ? '<p' + (r.faqQ ? ' class="chat-faq"' : '') + '>' + esc(r.text) + '</p>' : '') +
      (r.steps && r.steps.length ? '<ol>' + r.steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' : '') +
      (r.contacts && r.contacts.length ? r.contacts.map(function (c) { return '<p class="chat-contact">' + esc(c.dept + ' ' + c.name) + ' · <span class="num">' + esc(c.phone) + '</span> (가상 번호)</p>'; }).join('') : '') +
      (r.note ? '<p class="chat-note">' + esc(r.note) + '</p>' : '') +
      (r.failed ? '<p class="chat-note">' + esc(aiFailText(r)) + ' 아래 ‘지금 할 일’ · ‘비상연락망’은 할일 · 연락망 탭에서 볼 수 있습니다.</p>' : '');
  }
  screens.chat = function () {
    setTitle('당직 도우미', false);
    chrome({ bar: false, fab: false }); // 도우미 화면에도 하단 탭을 보입니다
    var gen = screenGen;
    if (!chatLog.length) chatLog.push({ me: false, html: '<p>무엇을 도와드릴까요?</p>' });
    app.innerHTML =
      '<div class="chat">' +
      '<div class="chat-head"><span class="chat-av" aria-hidden="true">' + icon('chat') + '</span><strong>당직 도우미</strong>' +
      '<button type="button" class="chat-close" id="chatClose" aria-label="닫기">✕</button></div>' +
      '<div class="chat-log" id="chatLog" aria-live="polite"></div>' +
      '<div class="chat-foot"><div class="chat-quick"><button type="button" class="chip-btn" data-q="지금 할 일">지금 할 일</button><button type="button" class="chip-btn" data-q="비상연락망">비상연락망</button></div>' +
      '<form class="chat-form" id="chatForm"><label class="visually-hidden" for="ask">질문</label>' +
      '<input id="ask" placeholder="질문을 입력하세요" autocomplete="off"><button class="chat-send" aria-label="보내기">' + icon('send') + '</button></form></div></div>';
    function draw() {
      var box = $('#chatLog');
      box.innerHTML = chatLog.map(function (m) { return '<div class="bubble ' + (m.me ? 'b-me' : 'b-bot') + '">' + m.html + '</div>'; }).join('');
      // 대화 칸이 아니라 화면 전체가 스크롤되므로, 새 답이 보이게 화면을 맨 아래로 내립니다
      var se = document.scrollingElement || document.documentElement;
      se.scrollTop = se.scrollHeight;
    }
    function ask(q) {
      q = String(q || '').trim(); if (!q) return;
      chatLog.push({ me: true, html: '<p>' + esc(q) + '</p>' });
      var wait = { me: false, html: '<p class="muted">찾는 중…</p>' };
      chatLog.push(wait); draw();
      AI.chat({ question: q, todos: todoItems().map(function (x) { return x.label + (x.sub ? ' (' + x.sub + ')' : ''); }) }).then(function (r) {
        wait.html = chatAnswerHtml(r);
        if (stillHere(gen)) draw();
      });
    }
    draw();
    $('#chatClose').addEventListener('click', function () { go(lastHash || '#/home'); });
    $('#chatLog').addEventListener('click', function (e) {   // 시설 위치 [지도]: 그 층 순찰 지도로
      var b = e.target.closest('[data-mapf]'); if (!b) return;
      mapFloor = b.dataset.mapf; go('#/map');
    });
    $all('.chip-btn').forEach(function (b) { b.addEventListener('click', function () { ask(b.dataset.q); }); });
    $('#chatForm').addEventListener('submit', function (e) { e.preventDefault(); var i = $('#ask'); ask(i.value); i.value = ''; i.focus(); });
  };

  // ---------- 아이콘 ----------
  var ICON = {
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',   // 시간 고르기
    home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
    patrol: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
    incident: '<path d="M12 3l10 18H2z"/><path d="M12 10v5"/><path d="M12 18v.5"/>',
    report: '<path d="M4 4h16v12H8l-4 4z"/>',
    journal: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/><path d="M9 13h7"/><path d="M9 17h7"/>',
    qr: '<path d="M4 4h6v6H4z"/><path d="M14 4h6v6h-6z"/><path d="M4 14h6v6H4z"/><path d="M14 14h2v2h-2z"/><path d="M18 18h2v2h-2z"/>',
    phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
    camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    map: '<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14"/><path d="M15 6v14"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
    wave: '<path d="M3 12h2"/><path d="M7 8v8"/><path d="M11 5v14"/><path d="M15 9v6"/><path d="M19 11v2"/>',
    upload: '<path d="M12 16V4"/><path d="M7 9l5-5 5 5"/><path d="M5 20h14"/>',
    chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8.5 10.5h.01"/><path d="M12 10.5h.01"/><path d="M15.5 10.5h.01"/>',
    send: '<path d="M4 12l16-8-6 16-3-7z"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18"/><path d="M8 3v4"/><path d="M16 3v4"/>',
    person: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
    swap: '<path d="M7 7h13l-4-4"/><path d="M17 17H4l4 4"/>',
    arrow: '<path d="M4 12h16"/><path d="M14 6l6 6-6 6"/>',
    pen: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>',
    home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
    todo: '<path d="M4 6l1.5 1.5L8 5"/><path d="M4 12l1.5 1.5L8 11"/><path d="M4 18l1.5 1.5L8 17"/><path d="M11 6h9"/><path d="M11 12h9"/><path d="M11 18h9"/>'
  };
  function icon(n) { return '<svg class="ic" aria-hidden="true" viewBox="0 0 24 24">' + ICON[n] + '</svg>'; }

  // 하단 탭 5개: 순찰 · 할일 · 사건 · 보고서 · 연락망. 정시보고·근무표는 할일에서 들어갑니다.
  var TABS = [['patrol', '순찰', '#/patrol', 'patrol'], ['todo', '할일', '#/home', 'todo'], ['incident', '특이사항', '#/incidents', 'incident'], ['journal', '보고서', '#/journal', 'journal'], ['contacts', '연락망', '#/contacts', 'phone']];
  var TAB_OF = { home: 'todo', patrol: 'patrol', scan: 'patrol', check: 'patrol', 'new': 'incident', intake: 'incident', incidents: 'incident', incident: 'incident', call: 'incident', reports: 'journal', journal: 'journal', contacts: 'contacts', death: 'contacts', roster: 'todo', round: 'patrol', map: 'patrol', order: 'todo', obit: 'contacts', roundend: 'patrol', office: 'patrol', end1: 'patrol' };
  // 근무표·교체 화면 하단 탭: 홈 · 당직표 · 내 당직 · 교체. 교체에는 동의를 기다리는 요청 수를 붙입니다.
  var STAFF_OF = { off: 'home', roster: 'roster', mine: 'mine', swap: 'swap' };
  function drawStaffTabs(name) {
    tabbar.hidden = false;
    tabbar.classList.add('is-staff');
    var act = STAFF_OF[name];
    var n = incomingSwaps().length;
    var items = [['home', '홈', homeHash(), 'home'], ['roster', '당직표', '#/roster', 'calendar'], ['mine', '내 당직', '#/mine', 'person'], ['swap', '교체', '#/swap', 'swap']];
    tabbar.innerHTML = items.map(function (t) {
      var badge = t[0] === 'swap' && n ? '<span class="tab-badge num" aria-hidden="true">' + n + '</span>' : '';
      var lbl = t[0] === 'swap' && n ? ' aria-label="교체 · 처리할 교체 ' + n + '건"' : '';
      return '<a href="' + t[2] + '"' + lbl + (act === t[0] ? ' aria-current="page"' : '') + '><span class="tab-ic">' + icon(t[3]) + badge + '</span><span>' + t[1] + '</span></a>';
    }).join('');
  }
  function drawTabs(name) {
    var sess = S().session;
    if (!sess || sess.role !== 'duty') { tabbar.hidden = true; return; }
    tabbar.hidden = false;
    tabbar.classList.remove('is-staff');
    var act = TAB_OF[name];
    tabbar.innerHTML = TABS.map(function (t) {
      return '<a href="' + t[2] + '"' + (act === t[0] ? ' aria-current="page"' : '') + '>' + icon(t[3]) + '<span>' + t[1] + '</span></a>';
    }).join('');
  }

  // ---------- 라우터 ----------
  function setTitle(t, showBack) {
    titleEl.textContent = t;
    document.title = t === '당직ON' ? '당직ON' : t + ' · 당직ON';
    backBtn.hidden = !showBack;
  }

  function currentRoute() {
    var h = location.hash.replace(/^#\/?/, '');
    var q = {};
    var qi = h.indexOf('?');
    if (qi >= 0) {
      h.slice(qi + 1).split('&').forEach(function (p) { var kv = p.split('='); q[kv[0]] = decodeURIComponent(kv[1] || ''); });
      h = h.slice(0, qi);
    }
    var parts = h.split('/');
    return { name: parts[0] || 'home', param: parts[1], query: q };
  }

  var BACK = { scan: '#/patrol', check: '#/patrol', room: '#/patrol', 'new': '#/patrol', incident: '#/incidents', call: '#/intake', calls: '#/home', intake: '#/incidents', death: '#/contacts', roster: '#/home', round: '#/patrol', reports: '#/journal', map: '#/patrol', order: '#/home', obit: '#/contacts', mine: '#/roster', swap: '#/mine', roundend: '#/patrol', end1: '#/home' };

  var screenGen = 0; // 화면이 바뀔 때마다 증가 (늦게 도착한 AI 응답 무시용)
  function stillHere(gen) { return gen === screenGen; }

  function render() {
    screenGen++;
    stopCamera();
    if (window.Map3D) Map3D.stop();
    var r = currentRoute();
    var sess = S().session;
    if (!sess && r.name !== 'login') {
      if (r.name === 'check' || r.name === 'room') sessionStorage.setItem('afterLogin', location.hash);   // QR 주소로 열었는데 로그인 전이면 로그인 뒤 그 QR로
      go('#/login');
      return;
    }
    // 로그인은 남았는데 근무 기록이 없음 = 다른 기기에서 근무를 마쳤거나 서버 기록이 초기화됨(서버는 안 끝난 근무만 보냄).
    // 근무 없이 당직 화면을 열면 멈추므로 다시 로그인하게 합니다. 로그인하면 새 근무가 시작됩니다
    if (sess && sess.role === 'duty' && !S().shift) {
      if (!Store.logout()) { app.innerHTML = '<p class="notice">근무 기록이 없어 다시 로그인해야 하지만, 기기 저장 공간 문제로 로그아웃하지 못했습니다. 앱을 다시 열어 주세요.</p>'; return; }
      toast('이 근무가 다른 기기에서 끝났거나 기록이 초기화되었습니다. 다시 로그인해 주세요.');
      go('#/login');
      return;
    }
    if (sess && r.name === 'login') { go(sess.role === 'hq' ? '#/hq' : (sess.role === 'viewer' ? '#/off' : '#/home')); return; }
    if (sess && sess.role === 'hq' && r.name !== 'hq') { go('#/hq'); return; }
    // 당일 당직자가 아닌 직원은 근무표만 볼 수 있습니다.
    if (sess && sess.role === 'viewer' && ['off', 'roster', 'mine', 'swap'].indexOf(r.name) < 0) { go('#/off'); return; }
    if (sess && sess.role === 'duty' && r.name === 'hq') { go('#/home'); return; }
    if (r.name === 'home' || r.name === 'patrol') {
      var after = sessionStorage.getItem('afterLogin');
      if (after) { sessionStorage.removeItem('afterLogin'); go(after); return; }
    }
    CallAuto.sync();   // 앱: 근무 중에만 통화 녹음 감시
    resetChrome();
    curName = r.name;
    if (r.name !== 'chat') lastHash = location.hash || '#/home';
    if (ME_ON.indexOf(r.name) >= 0) lastMain = location.hash;
    var fn = screens[r.name] || screens.notFound;
    fn(r.param, r.query);
    applyChrome(r.name);
    window.scrollTo(0, 0);
    app.focus({ preventScroll: true });
  }

  // 서버 저장: 다른 기기의 기록이 들어오면 화면을 새로 그립니다.
  // 입력 중이거나(글자를 쓰는 중·서명·카메라) 단계가 있는 화면이면 다시 그리지 않고, 다음에 화면을 옮길 때 반영됩니다.
  var SYNC_SAFE = ['home', 'patrol', 'map', 'round', 'incidents', 'incident', 'hq', 'reports', 'order', 'contacts', 'me', 'roster', 'mine', 'off', 'roundend', 'end1'];
  function formDirty() {
    var a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return true;
    return Array.prototype.some.call(app.querySelectorAll('input, textarea'), function (el) {
      return (el.type === 'checkbox' || el.type === 'radio') ? el.checked !== el.defaultChecked : el.value !== el.defaultValue;
    });
  }
  var lastSyncCode = '';
  var refReloadPending = false;
  window.addEventListener('hashchange', function () { if (refReloadPending && !formDirty()) location.reload(); });
  Store.sync.onChange(function (kind) {
    var x = Store.sync.status();
    if (x.code !== lastSyncCode) {
      // 로그인 전에는 띄우지 않습니다 (로그인 화면에 접근 코드 칸이 있고, 안내가 로고 위를 덮음)
      if (x.code === 'code' && S().session) toast('서버 저장 접근 코드가 필요합니다. 기록은 이 기기에 저장됩니다.');
      if (x.code === 'rejected') toast('서버가 일부 기록을 받지 않았습니다. 내 정보에서 확인하세요.');
      if ((x.code === 'offline' || x.code === 'server') && lastSyncCode !== 'offline' && lastSyncCode !== 'server' && S().session) toast((x.code === 'offline' ? '인터넷 연결이 없습니다.' : '서버에 연결하지 못했습니다.') + ' 기록은 이 기기에 저장되고, 연결되면 자동으로 보냅니다.');
      if ((lastSyncCode === 'offline' || lastSyncCode === 'server') && x.code === '' && x.lastOkAt) toast('다시 연결되어 기기에 저장한 기록을 서버로 보냈습니다.');
      lastSyncCode = x.code;
    }
    paintNet();
    var rs = document.getElementById('repState'); if (rs) { var rn = Number(currentRoute().query.sent) || 0; rs.textContent = repStateText(rn); document.getElementById('repSub').textContent = repSubText(rn); }
    var ra = document.getElementById('repAll'); if (ra) ra.textContent = repAllText();
    // 기준 데이터(직원 · 근무표 · 장소 등)가 바뀌면 다시 열어 반영합니다. 입력 중이면 화면을 옮길 때 반영합니다.
    if (kind === 'ref') {
      if (booting) { location.reload(); return; }   // 시작 로딩 중에 받은 최신 기준 데이터는 바로 다시 열어 반영
      if (!S().session || (SYNC_SAFE.indexOf(currentRoute().name) >= 0 && !formDirty())) { location.reload(); return; }
      refReloadPending = true;
      toast('기준 데이터가 바뀌었습니다. 화면을 옮기면 반영됩니다.');
      return;
    }
    if (kind !== 'data') return;
    if (booting) return;   // 시작 로딩 중에는 다 받은 뒤 한 번만 그림
    var r = currentRoute();
    if (!S().session || SYNC_SAFE.indexOf(r.name) < 0 || r.query.step || formDirty()) return;
    var y = window.scrollY;
    render();
    window.scrollTo(0, y);
  });

  backBtn.addEventListener('click', function () {
    if (backOverride) { backOverride(); return; }
    var r = currentRoute();
    if (r.name === 'new' && !r.param) { go('#/intake'); return; }
    go(BACK[r.name] || '#/home');
  });
  window.addEventListener('hashchange', render);
  // 시작 로딩: 근무 중이면 서버에서 최신 구역 · 평면도 · 기록을 확인한 뒤(최대 3초) 첫 화면을 그림.
  // 기준 데이터가 바뀌었으면 로딩 중에 다시 열어 반영 → 앱을 켤 때 옛 지도가 잠깐 보이지 않게. 인터넷이 없거나 늦으면 기기에 저장한 값으로 엶
  var booting = !!(S().session && Store.sync && Store.sync.ready);
  if (booting) {
    app.innerHTML = '<div class="boot" role="status" aria-live="polite"><div class="boot-mark">' + brandMark() + '</div><span class="boot-spin" aria-hidden="true"></span><p>최신 정보를 받는 중…</p></div>';
    Store.sync.ready(3000).then(function () { booting = false; render(); });
  } else render();
})();
