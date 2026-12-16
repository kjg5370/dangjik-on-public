// 당직ON 관리자 페이지 ('AdminHome · AdminResults · AdminRoster · AdminPeople · AdminSettings')
// - 홈 · 당직 결과 조회 · 당직 편성 · 대상자 · 설정 (해시 주소 #/home 등)
// - 읽기·저장: /api/admin (functions/api/admin.js). 저장한 기준 데이터는 앱이 /api/ref로 1분 안에 받습니다.
// - 근무표 계산은 앱과 같은 js/roster.js를 씁니다 (자동 편성 = 앱의 순번 규칙 결과).
// - 서식 미리보기는 앱과 같은 js/forms.js를 씁니다.
// 접속 방법: 관리자 코드(Secret ADMIN_PASSCODE, 이 창에서만 기억). 사람별 인증은 운영 전환 과제입니다.
(function () {
  var D = window.DEMO;
  var CFG = (window.AI_CONFIG && window.AI_CONFIG.sync) || {};
  var WS = CFG.workspace || 'demo';
  var PASS_KEY = 'dangjikon-admin-pass';
  var KINDS = ['평일 숙직', '주말 일직', '주말 숙직'];
  var DAYS = ['일', '월', '화', '수', '목', '금', '토'];
  var root = document.getElementById('admin');
  var toastEl = document.getElementById('adToast');

  var data = { ref: null, summary: null, shifts: null, shift: {}, log: null };
  var ui = {
    resSel: null, resPage: 0, resQ: '', resZoom: 1,
    month: null, drafts: {}, sel: null, swap: false, armed: '',
    pMonth: null, pQ: '',
    sec: 0, vals: {}, zoneForm: null, zoneDel: null
  };

  // ---------- 도구 ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function keyOf(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function dateOf(k) { var a = k.split('-'); return new Date(+a[0], +a[1] - 1, +a[2]); }
  function monthKey(y, m) { return y + '-' + pad(m + 1); }
  function T(iso) { if (!iso) return ''; var d = new Date(iso); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function md(iso) { var d = new Date(iso); return (d.getMonth() + 1) + '.' + d.getDate() + ' (' + DAYS[d.getDay()] + ')'; }
  function staff(id) { return (D.staff || []).find(function (s) { return s.id === id; }) || { name: id || '-', dept: '', grade: '' }; }
  function nameOf(id) { return staff(id).name; }
  function $(sel) { return root.querySelector(sel); }
  function $all(sel) { return Array.prototype.slice.call(root.querySelectorAll(sel)); }
  function on(sel, ev, fn) { $all(sel).forEach(function (el) { el.addEventListener(ev, function (e) { fn.call(el, e, el); }); }); }
  var toastT = 0;
  function toast(msg) { toastEl.textContent = msg; toastEl.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove('show'); }, 3200); }
  function icon(n) {
    var P = {
      home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
      doc: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h7"/>',
      cal: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
      people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c1-3.5 3.5-5.5 6.5-5.5s5.5 2 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5c2 .7 3.2 2.6 3.5 5.5"/>',
      phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
      gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>'
    };
    return '<svg viewBox="0 0 24 24" aria-hidden="true">' + P[n] + '</svg>';
  }

  // ---------- 서버 ----------
  function pass() { try { return sessionStorage.getItem(PASS_KEY) || ''; } catch (e) { return ''; } }
  function setPass(v) { try { if (v) sessionStorage.setItem(PASS_KEY, v); else sessionStorage.removeItem(PASS_KEY); } catch (e) {} }
  function api(method, query, body) {
    return fetch('/api/admin' + (query ? '?' + query : ''), {
      method: method, cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'x-admin-passcode': pass() },
      body: body ? JSON.stringify(Object.assign({ ws: WS }, body)) : undefined
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (d) {
        if (res.status === 401) { setPass(''); showLogin('관리자 코드가 맞지 않습니다.'); throw new Error('401'); }
        if (!res.ok) throw new Error(d.error || ('서버 오류 ' + res.status));
        return d;
      });
    });
  }
  function getView(view, extra) { return api('GET', 'ws=' + encodeURIComponent(WS) + '&view=' + view + (extra || '')); }
  function save(body, okMsg) {
    return api('POST', '', body).then(function (r) { if (okMsg) toast(okMsg); return loadRef().then(function () { return r; }); })
      .catch(function (e) { if (e.message !== '401') toast('저장하지 못했습니다: ' + e.message); throw e; });
  }

  // 기준 데이터를 받아 앱 데이터(DEMO)를 맞추고 근무표 계산(js/roster.js)을 다시 돌립니다
  function loadRef() {
    return getView('ref').then(function (r) {
      data.ref = r;
      if (r.app) Object.keys(r.app).forEach(function (k) { D[k] = r.app[k]; });
      return new Promise(function (res) {
        var s = document.createElement('script');
        s.src = 'js/roster.js'; s.onload = function () { s.remove(); res(); }; s.onerror = function () { s.remove(); res(); };
        document.body.appendChild(s);
      });
    });
  }

  // ---------- 들어가기 (관리자 코드) ----------
  function showLogin(err) {
    root.innerHTML =
      '<div class="ad-login"><form class="ad-login-box" id="adLogin" novalidate>' +
      '<div class="ad-brand"><span class="ad-logo">ON</span><strong>당직ON 관리자</strong></div>' +
      '<label class="ad-field"><span>관리자 코드</span><input id="adPass" type="password" autocomplete="off" placeholder="팀에서 받은 관리자 코드" required></label>' +
      '<p class="ad-err" role="alert">' + esc(err || '') + '</p>' +
      '<button class="ad-btn ad-primary" type="submit">들어가기</button>' +
      '<p class="ad-note">관리자 코드를 아는 사람만 들어옵니다. 코드는 이 창을 닫으면 잊습니다. 운영할 때는 사람별 로그인(기관 계정 연동 등)으로 바꿉니다.</p>' +
      '</form></div>';
    var inp = document.getElementById('adPass'); inp.focus();
    document.getElementById('adLogin').addEventListener('submit', function (e) {
      e.preventDefault();
      if (!inp.value.trim()) return;
      setPass(inp.value.trim());
      start();
    });
  }
  function start() {
    root.innerHTML = '<p class="ad-loading">불러오는 중…</p>';
    loadRef().then(function () { route(); }).catch(function (e) { if (e.message !== '401') root.innerHTML = '<div class="ad-login"><div class="ad-login-box"><p class="ad-err">' + esc(e.message) + '</p><button class="ad-btn" id="adRetry">다시 시도</button></div></div>'; var b = document.getElementById('adRetry'); if (b) b.onclick = start; });
  }

  // ---------- 틀 ----------
  // 메뉴 줄이기(B안): 대상자 · 자동 편성 규칙은 '당직 편성' 안의 탭(#/people · #/rules)으로
  var NAV = [['home', '홈', 'home'], ['results', '당직 결과 조회', 'doc'], ['roster', '당직 편성', 'cal'], ['contacts', '연락처', 'phone'], ['settings', '설정', 'gear']];
  var ROSTER_TABS = [['roster', '편성'], ['people', '대상자'], ['rules', '편성 규칙']];
  function frame(cur, title, sub, actions, body) {
    if (cur === 'people' || cur === 'rules' || cur === 'roster') {
      body = '<nav class="ad-pgtabs" aria-label="당직 편성 화면">' + ROSTER_TABS.map(function (t) {
        return '<a href="#/' + t[0] + '"' + (t[0] === cur ? ' aria-current="page"' : '') + '>' + t[1] + '</a>';
      }).join('') + '</nav>' + body;
      cur = 'roster';
    }
    var swapN = data.summary ? data.summary.swapsPending : 0, repN = data.summary ? data.summary.reportsOpen || 0 : 0;
    root.innerHTML =
      '<div class="ad-shell"><aside class="ad-side"><div class="ad-brand"><span class="ad-logo">ON</span><strong>당직ON 관리자</strong></div>' +
      '<nav aria-label="관리자 메뉴">' + NAV.map(function (n) {
        return '<a href="#/' + n[0] + '"' + (n[0] === cur ? ' aria-current="page"' : '') + '>' + icon(n[2]) + '<span>' + n[1] + '</span>' +
          (n[0] === 'roster' && swapN ? '<b class="ad-badge" aria-label="동의 대기 교체 ' + swapN + '건">' + swapN + '</b>' : '') +
          (n[0] === 'contacts' && repN ? '<b class="ad-badge" aria-label="번호 틀림 신고 ' + repN + '건">' + repN + '</b>' : '') + '</a>';
      }).join('') + '</nav>' +
      '<div class="ad-me"><span>관리자 코드로 접속</span><b>관리자</b><button type="button" id="adOut">나가기</button></div></aside>' +
      '<div class="ad-main"><header class="ad-head"><h1>' + esc(title) + '</h1><span class="ad-sub">' + esc(sub || '') + '</span><div class="ad-actions">' + (actions || '') + '</div></header>' +
      '<main class="ad-body">' + body + '</main></div></div>';
    document.getElementById('adOut').addEventListener('click', function () { setPass(''); data = { ref: null, summary: null, shifts: null, shift: {}, log: null }; showLogin(''); });
  }

  // ---------- 근무표 (앱과 같은 계산) ----------
  function savedMonth(mk) {
    var days = {}, manual = {};
    (data.ref.days || []).forEach(function (d) { if (d.date.slice(0, 7) === mk) { (days[d.date] = days[d.date] || {})[d.kind] = d.staff_id; if (d.manual) manual[d.date + '|' + d.kind] = true; } });
    return Object.keys(days).length ? { days: days, manual: manual } : null;
  }
  function monthInfo(mk) { return (data.ref.months || []).find(function (m) { return m.month === mk; }) || null; }
  function rawMonth(y, m) {
    var out = {};
    if (!window.Roster || !Roster.inRange(y, m)) return out;
    Roster.month(y, m, { raw: true }).forEach(function (d) { out[d.key] = {}; d.duties.forEach(function (x) { if (x.staffId) out[d.key][x.kind] = x.staffId; }); });
    return out;
  }
  // 그 달의 편성: 고치는 중(초안) → 저장한 편성 → 순번 계산
  function planOf(y, m) {
    var mk = monthKey(y, m);
    if (ui.drafts[mk]) return ui.drafts[mk];
    var s = savedMonth(mk);
    return s ? { days: JSON.parse(JSON.stringify(s.days)), manual: Object.assign({}, s.manual), dirty: false } : { days: rawMonth(y, m), manual: {}, dirty: false, auto: true };
  }
  function isWeekendKey(k) { var d = dateOf(k); return d.getDay() === 0 || d.getDay() === 6 || (D.roster.holidays || []).indexOf(k) >= 0; }
  function kindsOfDay(k) { return isWeekendKey(k) ? ['주말 일직', '주말 숙직'] : ['평일 숙직']; }
  function canDo(id, kind) { var ks = (data.ref.settings.rosterKinds || {})[id]; return !ks || ks.indexOf(kind) >= 0; }
  function rules() { return Object.assign({ gap: 2, maxN: 10, weekSplit: true }, data.ref.settings.rosterRules || {}); }
  function counts(plan) {
    var c = {}; data.ref.order.forEach(function (id) { c[id] = 0; });
    Object.keys(plan.days).forEach(function (k) { Object.keys(plan.days[k]).forEach(function (kind) { var id = plan.days[k][kind]; c[id] = (c[id] || 0) + 1; }); });
    return c;
  }

  // ---------- 순번표 (예전 '당직근무편성 순위표') ----------
  // 세 순위표(평일 숙직 · 주말·공휴일 숙직 · 주말·공휴일 일직)를 표마다 따로 무작위로 만들어 고정합니다(설정 rosterRank).
  // 칸마다 구분(일반 · 간호 생활병동 · 간호 외래)이 고정되고, 간호사가 바뀌면 그 구분 칸에 새 사람만 바꿔 넣습니다.
  // 달은 순번대로 채우고 지난달 마지막 사람 다음부터 이어 갑니다. 이틀 연달아 서게 되면 그 표의 다음 사람과 차례를 바꾸고,
  // 밀린 사람은 다음 차례에 먼저 섭니다. 편성에서 빠진 사람 칸은 건너뛰고(뒤 순번이 당겨짐), 새로 넣은 사람은 맨 뒤 칸.
  // 항상 지키는 규칙: 설 수 있는 당직 · 같은 날 일직과 숙직을 한 사람에게 주지 않음. 휴가 · 출장은 편성에서 빼지 않고 편성 뒤 당직자끼리 교체로 맞춥니다(제외일 뺌).
  var GROUPS = ['일반', '생활병동', '외래'];
  var GROUP_LABEL = { '일반': '일근', '생활병동': '간호 생활', '외래': '간호 외래' };   // 화면 이름(저장 값은 일반 · 생활병동 · 외래)
  var KIND_TITLE = { '평일 숙직': '평일 숙직', '주말 숙직': '주말·공휴일 숙직', '주말 일직': '주말·공휴일 일직' };
  function groupOf(id) { var g = ((data.ref.settings || {}).rosterGroup || {})[id]; return GROUPS.indexOf(g) > 0 ? g : '일반'; }
  // 저장한 순번표를 지금 대상자에 맞춤: 빠진 사람 칸은 빈 칸, 새로 포함한 사람은 그 구분으로 맨 뒤 칸
  function rankTables(src) {
    var s = src || (data.ref.settings || {}).rosterRank;
    if (!s || !s.tables) return null;
    var order = data.ref.order, out = {};
    KINDS.forEach(function (kd) {
      var seen = {};
      var t = (s.tables[kd] || []).map(function (x) {
        var id = x && x.id && order.indexOf(x.id) >= 0 && !seen[x.id] ? x.id : null;
        if (id) seen[id] = true;
        return { g: x && GROUPS.indexOf(x.g) >= 0 ? x.g : '일반', id: id };
      });
      order.forEach(function (id) { if (!seen[id] && canDo(id, kd)) t.push({ g: groupOf(id), id: id, added: true }); });
      out[kd] = t;
    });
    return { at: s.at || null, tables: out };
  }
  function shuffle(a) { for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), x = a[i]; a[i] = a[j]; a[j] = x; } return a; }
  // 표 하나: 구분마다 사람을 섞고, 구분이 표 전체에 고르게 퍼지게 놓음 (구분 안 k번째 사람을 (k + 무작위) / 인원 자리에)
  function randomTable(kd) {
    var by = {}, items = [];
    data.ref.order.forEach(function (id) { if (canDo(id, kd)) (by[groupOf(id)] = by[groupOf(id)] || []).push(id); });
    Object.keys(by).forEach(function (g) { shuffle(by[g].slice()).forEach(function (id, k, a) { items.push({ g: g, id: id, key: (k + Math.random()) / a.length }); }); });
    items.sort(function (x, y) { return x.key - y.key; });
    return items.map(function (x) { return { g: x.g, id: x.id }; });
  }
  // 그 달 첫날 상태: 표마다 지난달 마지막으로 선 사람 다음 칸부터, 지난달 마지막 날 근무자(이틀 연속 확인용)
  function rankStart(y, m, rk) {
    var pd = new Date(y, m, 0), pp = planOf(pd.getFullYear(), pd.getMonth()), st = { ptr: {}, pend: {}, prev: [] };
    var lastDay = pp.days[keyOf(pd)] || {};
    st.prev = Object.keys(lastDay).map(function (kd) { return lastDay[kd]; }).filter(Boolean);
    KINDS.forEach(function (kd) {
      var last = null, t = rk.tables[kd] || [], idx = -1;
      Object.keys(pp.days).sort().forEach(function (k) { if (pp.days[k][kd]) last = pp.days[k][kd]; });
      t.forEach(function (x, i) { if (x.id && x.id === last) idx = i; });
      st.ptr[kd] = idx >= 0 ? idx + 1 : 0; st.pend[kd] = [];
    });
    return st;
  }
  // 한 달 채우기. opt.plain: 차례를 바꾸지 않고 이틀 연속 수만 셈(순번표 고를 때)
  function rankFill(y, m, rk, st, opt) {
    st = st || rankStart(y, m, rk); opt = opt || {};
    var out = {}, clash = 0, prev = st.prev || [];
    for (var d = new Date(y, m, 1); d.getMonth() === m; d.setDate(d.getDate() + 1)) {
      var k = keyOf(d), today = [];
      out[k] = {};
      kindsOfDay(k).forEach(function (kd) {
        var t = rk.tables[kd] || [], n = t.length, pend = st.pend[kd], pick = null;
        if (!n) return;
        var can = function (id) { return id && canDo(id, kd) && today.indexOf(id) < 0; };
        var rest = function (id) { return prev.indexOf(id) < 0; };   // 전날 서지 않음
        var tryPick = function (strict) {
          for (var i = 0; i < pend.length; i++) if (can(pend[i]) && (!strict || rest(pend[i]))) { pick = pend.splice(i, 1)[0]; return true; }
          var skipped = [];
          for (var j = 0; j < n; j++) {
            var x = t[(st.ptr[kd] + j) % n];
            if (!can(x.id)) continue;   // 빈 칸 · 설 수 없음 · 같은 날: 그 차례는 건너뜀(당김)
            if (strict && !rest(x.id)) { skipped.push(x.id); continue; }
            pick = x.id; st.ptr[kd] = (st.ptr[kd] + j + 1) % n;
            Array.prototype.push.apply(pend, skipped);   // 이틀 연속이라 밀린 사람은 다음 차례에 먼저
            return true;
          }
          return false;
        };
        if (!(opt.plain ? false : tryPick(true))) tryPick(false);
        if (pick) { out[k][kd] = pick; today.push(pick); if (!rest(pick)) clash++; }
      });
      prev = today;
    }
    st.prev = prev;
    return { days: out, clash: clash, st: st };
  }
  function rankMonth(y, m) { var rk = rankTables(); return rk ? rankFill(y, m, rk).days : null; }
  // 무작위 순번표 여러 벌 중, 이번 달부터 석 달을 순번대로 채웠을 때 이틀 연속이 가장 적은 것
  function makeRank(y, m) {
    var best = null, bestN = Infinity;
    for (var i = 0; i < 80 && bestN > 0; i++) {
      var cand = { at: new Date().toISOString(), tables: {} }, st = null, n = 0;
      KINDS.forEach(function (kd) { cand.tables[kd] = randomTable(kd); });
      for (var j = 0; j < 3; j++) { var d = new Date(y, m + j, 1), r = rankFill(d.getFullYear(), d.getMonth(), cand, st, { plain: true }); n += r.clash; st = r.st; }
      if (n < bestN) { best = cand; bestN = n; }
    }
    return best;
  }
  // ---------- AI 편성: 관리자가 글로 적은 규칙대로 AI가 한 달을 짜서 초안으로 채움 ----------
  // 이름은 보내지 않음(규칙 글의 이름도 직원 id로 바꿔 보냄). 서버가 필수 규칙(대상자 · 설 수 있는 당직 · 같은 날 두 번)을 다시 걸러 냄.
  // 반영은 관리자가 확인한 뒤 [초안 저장] · [확정]. 기다리는 동안 그 달 편성을 바꿨으면 AI 결과를 넣지 않음.
  var GROUP_AI = { '일반': '일근', '생활병동': '간호 생활', '외래': '간호 외래' };
  // 글 속 직원 id → 이름 (id 앞뒤가 다른 영문 · 숫자면 바꾸지 않음: s1이 s10 안에서 바뀌지 않게)
  function idsToNames(t) {
    (data.ref.order || []).forEach(function (id) {
      var n = nameOf(id); if (!n || n === id) return;
      t = t.replace(new RegExp('(^|[^A-Za-z0-9_-])' + id.replace(/[-]/g, '\-') + '(?![A-Za-z0-9_-])', 'g'), function (m0, pre) { return pre + n; });
    });
    return t;
  }
  function namesToIds(t) {
    (data.ref.order || []).map(function (id) { return [nameOf(id), id]; }).filter(function (x) { return x[0] && x[0] !== x[1]; })
      .sort(function (a, b) { return b[0].length - a[0].length; }).forEach(function (x) { t = t.split(x[0]).join(x[1]); });
    return t;
  }
  function aiPlanInput(y, m, text) {
    var RK = rankTables(), pd = new Date(y, m, 0), pp = planOf(pd.getFullYear(), pd.getMonth()), last = {}, days = [];
    KINDS.forEach(function (kd) { last[kd] = null; Object.keys(pp.days).sort().forEach(function (k) { if (pp.days[k][kd]) last[kd] = pp.days[k][kd]; }); });
    var lastDay = pp.days[keyOf(pd)] || {};
    for (var d = new Date(y, m, 1); d.getMonth() === m; d.setDate(d.getDate() + 1)) {
      var k = keyOf(d);
      days.push({ date: k, weekday: DAYS[d.getDay()], holiday: (D.roster.holidays || []).indexOf(k) >= 0, kinds: kindsOfDay(k) });
    }
    var ranks = {}; KINDS.forEach(function (kd) { ranks[kd] = RK ? RK.tables[kd].map(function (x) { return x.id; }).filter(Boolean) : data.ref.order.slice(); });
    return {
      month: monthKey(y, m), text: namesToIds(text),
      people: data.ref.order.map(function (id) { return { id: id, group: GROUP_AI[groupOf(id)], kinds: ((data.ref.settings.rosterKinds || {})[id] || KINDS) }; }),
      days: days, ranks: ranks, last: last,
      prevDay: Object.keys(lastDay).map(function (kd) { return lastDay[kd]; }).filter(Boolean)
    };
  }
  function aiPlanCard(mk) {
    var st = (ui.aiPlan || {})[mk] || {}, live = !!(window.AI_CONFIG || {}).endpoint;
    var txt = ui.aiRule != null ? ui.aiRule : ((data.ref.settings || {}).rosterAiText || '');
    return '<section class="ad-card ad-aiplan"><div class="ad-card-h"><h2>AI 편성</h2><span class="ad-aitag">LLM · Claude</span></div>' +
      '<textarea class="ad-in" id="aiRule" rows="4" maxlength="1000" aria-label="AI 편성 규칙" placeholder="예: 순번표 차례를 따르되 주말은 한 사람이 한 달에 두 번까지만. 간호 외래는 평일 숙직만. 김당직은 둘째 주 금요일에 넣지 말아 줘."' + (st.busy ? ' disabled' : '') + '>' + esc(txt) + '</textarea>' +
      '<button type="button" class="ad-btn ad-primary ad-btn-wrap" id="aiPlanBtn"' + (st.busy || !live ? ' disabled' : '') + '>' + (st.busy ? 'AI가 근무표를 짜는 중… (1분쯤)' : 'AI로 ' + (+mk.slice(5)) + '월 편성') + '</button>' +
      (live ? '' : '<p class="ad-warn">AI가 연결되어 있지 않습니다(js/config.js endpoint).</p>') +
      (st.err ? '<p class="ad-warn" role="alert">' + esc(st.err) + '</p>' : '') +
      (st.done ? '<div class="ad-rule-res" role="status"><b>AI 편성 결과를 초안으로 넣었습니다</b>' + (st.summary ? '<p>' + esc(st.summary) + '</p>' : '') +
        ((st.empty || st.dropped) ? '<p class="ad-warn">' + (st.empty ? '비어 있는 칸 ' + st.empty + '개' : '') + (st.empty && st.dropped ? ' · ' : '') + (st.dropped ? '규칙에 어긋나 버린 배정 ' + st.dropped + '개' : '') + ' — 날짜를 눌러 직접 채워 주세요.</p>' : '') +
        (st.notes && st.notes.length ? '<ul>' + st.notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul>' : '') +
        '<p class="ad-muted">달력과 \'확인할 것\'을 보고 고친 뒤 [초안 저장]이나 [확정]을 눌러야 반영됩니다.</p></div>' : '') +
      '<p class="ad-muted small">AI가 이 달 근무표를 짜서 초안으로 채웁니다. 이름은 보내지 않고 직원 번호로 바꿔 보냅니다. 누를 때마다 AI 호출 비용이 듭니다.</p></section>';
  }

  function rankSaveVal(rk) { var o = { at: rk.at || new Date().toISOString(), tables: {} }; KINDS.forEach(function (kd) { o.tables[kd] = (rk.tables[kd] || []).map(function (x) { return { g: x.g, id: x.id || null }; }); }); return o; }
  // 순번표 보기 · 칸 바꾸기 창
  function rankDialog() {
    var RK = ui.rankDraft, kd = ui.rankTab || KINDS[0], t = RK.tables[kd], people = data.ref.order;
    return '<div class="ad-modal" id="rankModal"><div class="ad-dialog ad-rankdlg" role="dialog" aria-modal="true" aria-labelledby="rankT">' +
      '<div class="ad-card-h"><h2 id="rankT">순번표</h2><span class="ad-muted">칸의 구분은 고정 · 사람이 바뀌면 같은 구분의 사람으로 바꿔 넣습니다</span><button type="button" class="ad-x" id="rankClose" aria-label="닫기">×</button></div>' +
      '<div class="ad-seg" role="tablist">' + KINDS.map(function (k) { return '<button type="button" role="tab" data-rtab="' + k + '" aria-selected="' + (k === kd) + '" aria-pressed="' + (k === kd) + '">' + KIND_TITLE[k] + ' · ' + RK.tables[k].length + '칸</button>'; }).join('') + '</div>' +
      '<div class="ad-scroll ad-ranklist">' + (t.length ? t.map(function (x, i) {
        var opts = people.filter(function (id) { return groupOf(id) === x.g && canDo(id, kd); });
        if (x.id && opts.indexOf(x.id) < 0) opts.unshift(x.id);
        return '<div class="ad-rankrow"><b class="num">' + (i + 1) + '</b><span class="ad-pill ' + (x.g === '일반' ? 'info' : 'warn') + '">' + GROUP_LABEL[x.g] + '</span>' +
          '<select class="ad-in" data-rslot="' + i + '" aria-label="' + (i + 1) + '번 칸 사람"><option value="">(빈 칸 · 건너뜀)</option>' +
          opts.map(function (id) { return '<option value="' + esc(id) + '"' + (id === x.id ? ' selected' : '') + '>' + esc(nameOf(id)) + '</option>'; }).join('') + '</select>' +
          (x.id && groupOf(x.id) !== x.g ? '<small class="bad">구분 다름</small>' : x.added ? '<small class="ad-muted">새로 포함 · 맨 뒤</small>' : !x.id ? '<small class="ad-muted">건너뜀(당김)</small>' : '<small></small>') + '</div>';
      }).join('') : '<p class="ad-muted">이 당직을 설 수 있는 대상자가 없습니다.</p>') + '</div>' +
      '<div class="ad-actions"><span class="ad-muted">같은 표에 이미 있는 사람을 고르면 두 칸이 서로 바뀝니다.</span><button type="button" class="ad-btn" id="rankCancel">닫기</button>' +
      '<button type="button" class="ad-btn ad-primary" id="rankSave"' + (ui.rankDirty ? '' : ' disabled') + '>저장하고 이 달 다시 채우기</button></div></div></div>';
  }

  // 확인할 것: 간격 · 설 수 없는 당직 · 같은 날 두 번 · 최대 횟수
  function warnings(plan) {
    var R = rules(), out = [], last = {}, c = counts(plan);
    Object.keys(plan.days).sort().forEach(function (k) {
      var ids = [];
      // 순번 규칙으로 채울 수 없던 칸 (설 수 있는 당직 때문에 설 사람이 없음)
      kindsOfDay(k).forEach(function (kind) { if (!plan.days[k][kind]) out.push({ k: k, text: kind + ' 비어 있음 · 설 수 있는 사람이 없어 직접 지정 필요' }); });
      Object.keys(plan.days[k]).forEach(function (kind) {
        var id = plan.days[k][kind]; ids.push(id);
        if (!canDo(id, kind)) out.push({ k: k, text: nameOf(id) + ' · ' + kind + '을(를) 설 수 없음' });
        if (last[id]) { var gap = Math.round((dateOf(k) - dateOf(last[id])) / 864e5); if (gap > 0 && gap < R.gap) out.push({ k: k, text: nameOf(id) + ' · 간격 ' + gap + '일 (최소 ' + R.gap + '일)' }); }
      });
      if (R.weekSplit && ids.length === 2 && ids[0] === ids[1]) out.push({ k: k, text: nameOf(ids[0]) + ' · 같은 날 일직·숙직' });
      ids.forEach(function (id) { last[id] = k; });
    });
    Object.keys(c).forEach(function (id) { if (c[id] > R.maxN) out.push({ k: null, text: nameOf(id) + ' · 한 달 ' + c[id] + '회 (최대 ' + R.maxN + '회)' }); });
    return out;
  }

  // QR 위치 확인: 지도에서 기준 좌표 고르기 (Leaflet + OpenStreetMap, 키 없음. [지도]를 누를 때만 불러옴)
  var LEAFLET = {
    css: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', cssI: 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=',
    js: 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js', jsI: 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo='
  };
  var leafletP = null;
  function loadLeaflet() {
    if (window.L && window.L.map) return Promise.resolve();
    if (leafletP) return leafletP;
    leafletP = new Promise(function (res, rej) {
      var c = document.createElement('link'); c.rel = 'stylesheet'; c.href = LEAFLET.css; c.integrity = LEAFLET.cssI; c.crossOrigin = '';
      document.head.appendChild(c);
      var s = document.createElement('script'); s.src = LEAFLET.js; s.integrity = LEAFLET.jsI; s.crossOrigin = '';
      s.onload = function () { if (window.L && window.L.map) res(); else rej(new Error('지도')); };
      s.onerror = function () { s.remove(); rej(new Error('지도')); };
      document.head.appendChild(s);
    });
    leafletP.catch(function () { leafletP = null; });
    return leafletP;
  }
  // 지도 창: start {lat,lng}(없으면 서울시청 근처), r 허용 반경, others [{lat,lng,t}] 이미 정한 다른 좌표(옅게). 고르면 onPick({lat,lng})
  function geoMapPick(title, start, r, others, onPick) {
    var DEF = { lat: 37.5665, lng: 126.978 };
    var pos = start ? { lat: start.lat, lng: start.lng } : null, map = null, mk = null, ring = null;
    var box = document.createElement('div');
    box.className = 'ad-modal';
    box.innerHTML = '<div class="ad-dialog ad-geomap" role="dialog" aria-modal="true" aria-labelledby="gmT">' +
      '<h2 id="gmT">' + esc(title) + ' · 지도에서 고르기</h2>' +
      '<p class="ad-muted">지도를 눌러 QR을 붙인 자리를 고르세요. 핀을 끌어서 옮길 수 있습니다. 파란 원은 허용 반경(' + r + 'm)입니다.</p>' +
      '<div class="ad-gm-map" id="gmMap"><p class="ad-muted">지도를 불러오는 중…</p></div>' +
      '<div class="ad-actions"><span id="gmPos" class="num">' + (pos ? esc(pos.lat + ', ' + pos.lng) : '아직 고르지 않음') + '</span>' +
      '<button type="button" class="ad-btn" id="gmHere">내 위치로 이동</button>' +
      '<button type="button" class="ad-btn" id="gmCancel">취소</button>' +
      '<button type="button" class="ad-btn ad-primary" id="gmOk"' + (pos ? '' : ' disabled') + '>이 위치로 정하기</button></div></div>';
    document.body.appendChild(box);
    var prevFocus = document.activeElement;
    function close() { document.removeEventListener('keydown', onKey); if (map) map.remove(); box.remove(); if (prevFocus && prevFocus.focus) prevFocus.focus(); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    box.addEventListener('click', function (e) { if (e.target === box) close(); });
    box.querySelector('#gmCancel').addEventListener('click', close);
    box.querySelector('#gmOk').addEventListener('click', function () { if (!pos) return; close(); onPick(pos); });
    box.querySelector('#gmCancel').focus();
    function setPos(ll, pan) {
      pos = { lat: Math.round(ll.lat * 1e6) / 1e6, lng: Math.round(ll.lng * 1e6) / 1e6 };
      box.querySelector('#gmPos').textContent = pos.lat + ', ' + pos.lng;
      box.querySelector('#gmOk').disabled = false;
      if (!map) return;
      if (!mk) {
        mk = L.marker([pos.lat, pos.lng], { draggable: true, keyboard: true, title: title + ' 기준 위치' }).addTo(map);
        mk.on('dragend', function () { setPos(mk.getLatLng(), false); });
        ring = L.circle([pos.lat, pos.lng], { radius: r, color: '#4f7dff', weight: 2, fillOpacity: 0.15 }).addTo(map);
      } else { mk.setLatLng([pos.lat, pos.lng]); ring.setLatLng([pos.lat, pos.lng]); }
      if (pan) map.panTo([pos.lat, pos.lng]);
    }
    box.querySelector('#gmHere').addEventListener('click', function () {
      var b = this;
      if (!navigator.geolocation) { toast('이 기기에서는 위치를 받을 수 없습니다.'); return; }
      b.disabled = true;
      navigator.geolocation.getCurrentPosition(function (p) {
        b.disabled = false;
        if (map) map.setView([p.coords.latitude, p.coords.longitude], 18);
        setPos({ lat: p.coords.latitude, lng: p.coords.longitude }, false);
        toast('내 위치로 옮겼습니다 (오차 ' + Math.round(p.coords.accuracy || 0) + 'm). 맞는 자리로 핀을 옮겨 주세요.');
      }, function (e) { b.disabled = false; toast(e && e.code === 1 ? '위치 권한이 없습니다. 지도를 직접 눌러 골라 주세요.' : '위치를 받지 못했습니다. 지도를 직접 눌러 골라 주세요.'); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
    });
    loadLeaflet().then(function () {
      if (!document.body.contains(box)) return;
      var el = box.querySelector('#gmMap'); el.innerHTML = '';
      var c = pos || (others[0] ? { lat: others[0].lat, lng: others[0].lng } : DEF);
      map = L.map(el, { zoomControl: true }).setView([c.lat, c.lng], pos || others.length ? 18 : 16);
      // 위성 사진: 지도 데이터에 건물이 없는 곳도 실제 건물이 보임 (Esri World Imagery · 키 없음)
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, maxNativeZoom: 19, attribution: 'Tiles &copy; Esri — Source: Esri, Maxar, Earthstar Geographics' }).addTo(map);
      others.forEach(function (o) { L.circleMarker([o.lat, o.lng], { radius: 6, color: '#ffffff', weight: 2, fillColor: '#8a93a6', fillOpacity: 0.9 }).bindTooltip(o.t).addTo(map); });
      if (pos) setPos(pos, false);
      map.on('click', function (e) { setPos(e.latlng, false); });
      setTimeout(function () { if (map) map.invalidateSize(); }, 50);
    }, function () {
      var el = box.querySelector('#gmMap');
      if (el) el.innerHTML = '<p class="ad-err">지도를 불러오지 못했습니다. 인터넷 연결을 확인하거나 좌표를 직접 적어 주세요.</p>';
    });
  }
  // QR 위치 확인 · 폰으로 등록: QR을 붙인 자리에서 관리자 페이지로 QR을 찍으면 그 자리 GPS를 그 실(예전 층 QR이면 층) 기준 좌표로 바로 저장합니다.
  //   GPS는 최대 8초 받아 가장 정확한 값(오차 15m 이하면 바로)을 씁니다. 등록마다 서버에 저장(op settings geo)하고, [되돌리기]로 앞 값으로 돌립니다.
  function geoScan(onClose) {
    var saved = (data.ref.settings || {}).geo || {};
    var G = { r: saved.r || 50, pts: Object.assign({}, saved.pts || {}) };
    var idx = {}, roomIds = [];
    data.ref.locations.forEach(function (l) {
      idx[l.id] = { label: l.name + ' (층 전체)' };
      fpRoomsOf(l).forEach(function (x) { if (!x.id || x.off) return; idx[x.id] = { label: l.name.replace(/ 구역$/, '') + ' · ' + x.name, restricted: x.restricted }; if (!x.restricted) roomIds.push(x.id); });
    });
    var box = document.createElement('div');
    box.className = 'ad-qrscan';
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'qsT');
    box.innerHTML = '<div class="ad-qs-top"><b id="qsT">QR 찍어 위치 등록</b><span id="qsCount" class="num"></span><button type="button" class="ad-btn" id="qsClose">닫기</button></div>' +
      '<div class="ad-qs-cam"><video id="qsVideo" playsinline muted></video><div class="ad-qs-frame" aria-hidden="true"></div></div>' +
      '<p class="ad-qs-status" id="qsStatus" role="status" aria-live="polite">카메라를 켜는 중…</p>' +
      '<p class="ad-qs-help">QR을 붙인 자리에 서서 찍어 주세요. 찍으면 그 자리 GPS가 그 실의 기준 좌표로 바로 저장됩니다. 이미 넣은 실도 찍으면 새 위치로 바뀝니다.</p>' +
      '<ol class="ad-qs-log" id="qsLog" aria-label="이번에 등록한 실"></ol>';
    document.body.appendChild(box);
    var video = box.querySelector('#qsVideo'), status = box.querySelector('#qsStatus'), logEl = box.querySelector('#qsLog');
    var stream = null, raf = 0, watch = null, gpsT = 0, closed = false, state = 'scan', last = { id: '', at: 0 }, detector = null, log = [];
    var canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
    function setStatus(t, k) { status.textContent = t; status.className = 'ad-qs-status' + (k ? ' is-' + k : ''); }
    function count() { box.querySelector('#qsCount').textContent = '실 ' + roomIds.filter(function (id) { return G.pts[id]; }).length + ' / ' + roomIds.length; }
    function drawLog() {
      logEl.innerHTML = log.map(function (e, i) {
        return '<li class="' + (e.undone ? 'is-undone' : e.acc > 50 ? 'is-warn' : '') + '"><b>' + esc(e.label) + '</b><span>' +
          (e.undone ? '되돌림' : '오차 ' + e.acc + 'm' + (e.acc > 50 ? ' · 오차가 커요. 창가 쪽에서 다시 찍어 보세요' : '') + (e.prev ? ' · 앞 위치를 바꿈' : '')) + '</span>' +
          (e.undone ? '' : '<button type="button" class="ad-link" data-qsundo="' + i + '">되돌리기</button>') + '</li>';
      }).join('');
      logEl.querySelectorAll('[data-qsundo]').forEach(function (b) { b.addEventListener('click', function () { undo(+b.dataset.qsundo); }); });
      count();
    }
    function put() { return api('POST', '', { op: 'settings', values: { geo: { r: G.r, pts: G.pts } } }); }
    function undo(i) {
      var e = log[i]; if (!e || e.undone) return;
      var cur = G.pts[e.id];
      if (e.prev) G.pts[e.id] = e.prev; else delete G.pts[e.id];
      put().then(function () { e.undone = true; if (last.id === e.id) last = { id: '', at: 0 }; drawLog(); setStatus(e.label + ' 등록을 되돌렸습니다. 다시 찍으면 새로 등록합니다.'); },
        function (err) { if (cur) G.pts[e.id] = cur; if (err.message !== '401') setStatus('되돌리지 못했습니다: ' + err.message, 'bad'); });
    }
    function close() {
      if (closed) return; closed = true;
      cancelAnimationFrame(raf); clearTimeout(gpsT);
      if (watch !== null && navigator.geolocation) navigator.geolocation.clearWatch(watch);
      if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
      document.removeEventListener('keydown', onKey);
      box.remove();
      onClose(log.some(function (e) { return !e.undone; }));
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    box.querySelector('#qsClose').addEventListener('click', close);
    box.querySelector('#qsClose').focus();
    count();
    // QR 글자 → 실 id (앱과 같은 규칙: …#/room/r101 · DANGJIKON:r101 · 예전 층 QR …#/check/loc1)
    function idOf(text) {
      if (/#\/office\b/.test(text) || text === 'DANGJIKON:office') return { office: true };
      var m = /#\/room\/([A-Za-z0-9_-]+)/.exec(text) || /#\/check\/([A-Za-z0-9_-]+)/.exec(text) || /^DANGJIKON:([A-Za-z0-9_-]+)$/.exec(text);
      return m && idx[m[1]] ? { id: m[1] } : null;
    }
    function onCode(text) {
      var q = idOf(text);
      if (!q) { setStatus('당직ON 순찰 QR이 아니거나 지금 순찰 구역에 없는 실입니다.', 'warn'); return; }
      if (q.office) { setStatus('당직실 QR은 위치 확인에 쓰지 않습니다. 실 QR을 찍어 주세요.', 'warn'); return; }
      var it = idx[q.id];
      if (q.id === last.id) {   // 방금 등록한 QR이 아직 화면에 있음: 다른 QR을 찍거나 [되돌리기] 뒤에 다시 등록
        if (Date.now() - last.at > 3000) setStatus('방금 등록한 실입니다. 다음 QR을 찍어 주세요.', 'ok');
        return;
      }
      if (it.restricted) { setStatus(it.label + '은(는) 출입 제한 실이라 위치 확인을 하지 않습니다.', 'warn'); return; }
      last = { id: q.id, at: Date.now() };
      if (navigator.vibrate) navigator.vibrate(60);
      locate(q.id, it.label);
    }
    // GPS: 가장 정확한 값을 최대 8초 모음
    function locate(id, label) {
      if (!navigator.geolocation) { setStatus('이 기기에서는 위치를 받을 수 없습니다.', 'bad'); return; }
      state = 'gps';
      var best = null, fin = false;
      setStatus(label + ' — 위치를 잡는 중… 잠시 그 자리에 있어 주세요.');
      function done() {
        if (fin) return; fin = true;   // GPS 답이 늦게 더 와도 한 번만 저장
        clearTimeout(gpsT); if (watch !== null) { navigator.geolocation.clearWatch(watch); watch = null; }
        if (closed) return;
        if (!best) { state = 'scan'; last = { id: '', at: 0 }; tick(); setStatus('위치를 받지 못했습니다. 위치 권한을 확인하고 다시 찍어 주세요.', 'bad'); return; }
        var prev = G.pts[id] || null, p = { lat: Math.round(best.latitude * 1e6) / 1e6, lng: Math.round(best.longitude * 1e6) / 1e6 }, acc = Math.round(best.accuracy || 0);
        G.pts[id] = p;
        setStatus(label + ' — 저장하는 중…');
        put().then(function () {
          log.unshift({ id: id, label: label, acc: acc, prev: prev });
          drawLog(); state = 'scan';
          setStatus('✓ ' + label + ' 등록 (오차 ' + acc + 'm). 다음 QR을 찍어 주세요.', acc > 50 ? 'warn' : 'ok');
          tick();
        }, function (err) {
          if (prev) G.pts[id] = prev; else delete G.pts[id];
          state = 'scan'; last = { id: '', at: 0 };
          if (err.message !== '401') setStatus('저장하지 못했습니다: ' + err.message + ' — 다시 찍어 주세요.', 'bad');
          tick();
        });
      }
      watch = navigator.geolocation.watchPosition(function (pos) {
        if (fin) return;
        var c = pos.coords;
        if (!best || c.accuracy < best.accuracy) best = c;
        setStatus(label + ' — 위치를 잡는 중… 오차 ' + Math.round(best.accuracy) + 'm');
        if (best.accuracy <= 15) done();
      }, function (e) {
        if (e && e.code === 1 && !fin) { best = null; done(); setStatus('위치 권한이 없습니다. 브라우저에서 위치를 허용해 주세요.', 'bad'); }
      }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
      gpsT = setTimeout(done, 8000);
    }
    function tick() {
      if (closed || state !== 'scan' || !stream) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(function () {
        if (closed || state !== 'scan') return;
        if (!(video.readyState >= 2 && video.videoWidth)) { tick(); return; }
        if (detector) {
          detector.detect(video).then(function (codes) {
            var t = (codes || []).map(function (c) { return c.rawValue || ''; }).filter(Boolean)[0];
            if (t && state === 'scan') onCode(t);
            tick();
          }, function () { detector = null; tick(); });   // 내장 인식기가 안 되면 jsQR로
          return;
        }
        if (typeof jsQR === 'function') {
          var sc = Math.min(1, 640 / video.videoWidth);
          canvas.width = Math.round(video.videoWidth * sc); canvas.height = Math.round(video.videoHeight * sc);
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          var img = ctx.getImageData(0, 0, canvas.width, canvas.height), code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
          if (code && code.data) onCode(code.data);
        }
        tick();
      });
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { setStatus('이 브라우저에서는 카메라를 쓸 수 없습니다. (https 주소인지 확인해 주세요.)', 'bad'); return; }
    if ('BarcodeDetector' in window) { try { detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch (e) { detector = null; } }
    if (!detector && typeof jsQR !== 'function') { setStatus('QR 인식 기능을 불러오지 못했습니다.', 'bad'); return; }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }).then(function (st) {
      if (closed) { st.getTracks().forEach(function (t) { t.stop(); }); return; }
      stream = st; video.srcObject = st;
      return Promise.resolve(video.play()).then(function () { setStatus('QR을 네모 안에 맞춰 주세요.'); tick(); });
    }).catch(function () { if (!closed) setStatus('카메라 권한이 없거나 카메라를 켤 수 없습니다.', 'bad'); });
  }

  // QR 위치 확인: 두 좌표 사이 거리(m)
  function distM(a1, o1, a2, o2) {
    var R = 6371000, rad = Math.PI / 180, dA = (a2 - a1) * rad, dO = (o2 - o1) * rad;
    var h = Math.sin(dA / 2) * Math.sin(dA / 2) + Math.cos(a1 * rad) * Math.cos(a2 * rad) * Math.sin(dO / 2) * Math.sin(dO / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  // 찍은 위치 판정: 실 기준 좌표(없으면 층 좌표)에서 허용 반경 안이면 '범위 안', 오차를 빼고도 반경 밖이면 '벗어남', 그 사이는 '판정 어려움'
  function geoJudge(v, g) {
    var geo = (data.ref.settings || {}).geo, pts = geo && geo.pts || {};
    var p = (v.roomId && pts[v.roomId]) || pts[v.locId];
    if (!p) return { t: '기준 없음', k: '' };
    var d = Math.round(distM(g.lat, g.lng, p.lat, p.lng)), r = (geo && geo.r) || 50, acc = Math.round(Number(g.acc) || 0);
    if (d <= r) return { t: '범위 안 · ' + d + 'm', k: 'ok' };
    if (d - acc > r) return { t: '벗어남 · ' + d + 'm', k: 'bad' };
    return { t: '판정 어려움 · ' + d + 'm', k: 'warn' };
  }
  // QR 찍은 위치 (GPS): 근무의 방문 기록 중 QR로 찍은 곳의 위도·경도·오차 · 기준 좌표와 비교한 판정 (보기 전용)
  function gpsTable(st) {
    var rows = [], nOut = 0;
    st.rounds.forEach(function (r) {
      (r.visits || []).forEach(function (v) {
        if (v.voided || !v.gps) return;
        var l = (data.ref.locations || []).find(function (x) { return x.id === v.locId; });
        var g = v.gps, has = g.lat !== undefined && g.lat !== null;
        var rm = l && v.roomId ? fpRoomsOf(l).filter(function (x) { return x.id === v.roomId; })[0] : null;   // 실 단위
        var ck = v.checklist && v.checklist.rooms && v.checklist.rooms.length === 1 ? v.checklist.rooms[0].room : '';
        var jd = has ? geoJudge(v, g) : null;
        if (jd && jd.k === 'bad') nOut++;
        rows.push('<tr' + (jd && jd.k === 'bad' ? ' class="is-out"' : '') + '><td>' + r.n + '회차</td><td class="num">' + esc(T(v.at)) + '</td><td>' + esc((l ? l.name : '삭제된 층') + (rm ? ' · ' + rm.name : ck ? ' · ' + ck : '')) + '</td><td class="num">' +
          (has ? esc(Number(g.lat).toFixed(6) + ', ' + Number(g.lng).toFixed(6)) + '</td><td class="num">' + esc(String(g.acc)) + 'm' : (g.s === 'denied' ? '위치 권한 없음' : 'GPS를 받지 못함') + '</td><td>') + '</td>' +
          '<td>' + (jd ? (jd.k ? '<span class="ad-pill ' + jd.k + '">' + esc(jd.t) + '</span>' : '<span class="ad-muted">' + esc(jd.t) + '</span>') : '') + '</td></tr>');
      });
    });
    return '<details class="ad-vers ad-gps"' + (rows.length ? ' open' : '') + '><summary>QR 찍은 위치 (GPS) ' + rows.length + '건' + (nOut ? ' · <b class="bad">기준에서 벗어남 ' + nOut + '건</b>' : '') + '</summary>' +
      (rows.length ? '<table class="ad-gtable"><thead><tr><th>회차</th><th>시각</th><th>실</th><th>위도, 경도</th><th>오차</th><th>판정</th></tr></thead><tbody>' + rows.join('') + '</tbody></table>' +
        '<p class="ad-muted">판정은 설정 › 순찰 › QR 위치 확인의 기준 좌표 · 허용 반경으로 합니다. 건물 안 GPS는 오차가 커서 참고용입니다.</p>' : '<p class="ad-muted">QR로 찍은 위치 기록이 없습니다.</p>') + '</details>';
  }

  // ---------- 화면: 홈 ----------
  function assemble(rows) {
    var s = { shift: null, rounds: [], incidents: [], reports: [], orders: [], obits: [], deaths: [], journal: null, docExtra: null, swapReqs: [] };
    function omit(o, ks) { var r = {}; Object.keys(o || {}).forEach(function (k) { if (ks.indexOf(k) < 0) r[k] = o[k]; }); return r; }
    var sh = (rows.shifts || [])[0]; if (!sh) return s;
    s.shift = { id: sh.id, kind: sh.kind, plannedStaffId: sh.plannedStaffId, actualStaffId: sh.actualStaffId, startedAt: sh.startedAt, endedAt: sh.endedAt || null };
    s.rounds = (rows.rounds || []).map(function (r) {
      return { n: r.n, startedAt: r.startedAt, endedAt: r.endedAt || null, endVia: r.endVia,
        visits: (rows.visits || []).filter(function (v) { return v.roundN === r.n; }).sort(function (a, b) { return a.ord - b.ord; }).map(function (v) { return omit(v, ['shiftId', 'roundN', 'ord']); }) };
    });
    s.incidents = (rows.incidents || []).map(function (i) {
      var o = omit(i, ['shiftId']);
      o.events = (rows.incident_events || []).filter(function (e) { return e.incidentId === i.id; }).sort(function (a, b) { return a.ord - b.ord; }).map(function (e) { return omit(e, ['incidentId', 'ord']); });
      o.photos = (rows.incident_photos || []).filter(function (p) { return p.incidentId === i.id; }).map(function (p) { return p.data; });
      return o;
    });
    s.reports = (rows.hq_reports || []).map(function (r) { return omit(r, ['shiftId']); });
    s.orders = (rows.hq_orders || []).map(function (o) { return omit(o, ['shiftId']); });
    s.obits = (rows.obits || []).map(function (o) { return omit(o, ['shiftId']); });
    s.deaths = (rows.death_reports || []).map(function (d) { return omit(d, ['shiftId']); });
    var j = (rows.journals || [])[0];
    if (j) s.journal = { text: j.text, savedAt: j.savedAt, confirmedAt: j.confirmedAt, confirmedVersions: (rows.journal_versions || []).map(function (v) { return { text: v.text, confirmedAt: v.confirmedAt }; }) };
    var d = (rows.doc_extras || [])[0];
    if (d) s.docExtra = { sign: d.sign, otTime: d.otTime, items: d.items };
    return s;
  }
  function screenHome() {
    getView('summary').then(function (sm) {
      data.summary = sm;
      var st = sm.rows ? assemble(sm.rows) : null;
      var t = Roster.today, tk = keyOf(t);
      var duty = Roster.todayDuties();
      var nR = D.patrolRounds, nH = window.RepPlan ? window.RepPlan.count(st && st.shift && st.shift.kind) : D.hqReports;
      var kpis = [];
      if (st && st.shift) {
        var ended = st.rounds.filter(function (r) { return r.endedAt; }).length;
        // 같은 장소를 다시 찍었으면 마지막 결과만 셉니다 (당직자 앱 회차 기록과 같게)
        var bad = st.rounds.reduce(function (n, r) {
          var by = {}; r.visits.forEach(function (v) { if (!v.voided) by[v.locId] = v; });
          return n + Object.keys(by).filter(function (k) { return by[k].result === 'issue'; }).length;
        }, 0);
        var open = st.incidents.filter(function (i) { return i.status !== '완료'; });
        kpis.push({ l: '오늘 당직', v: nameOf(st.shift.actualStaffId), s: st.shift.kind + ' · ' + T(st.shift.startedAt) + ' 시작', c: '', h: '#/results' });
        kpis.push({ l: '순찰', v: ended + ' / ' + nR + '회', s: st.rounds.length ? (ended === st.rounds.length ? '' : st.rounds.length + '회차 진행 중 · ') + '이상 ' + bad + '곳' : '시작 전', c: bad ? 'bad' : 'ok', h: '#/results' });
        kpis.push({ l: '정시보고', v: st.reports.length + ' / ' + nH + '회', s: st.reports.length ? '마지막 ' + T(st.reports[st.reports.length - 1].sentAt) : '보고 전', c: '', h: '#/results' });
        kpis.push({ l: '미결 · 진행 사건', v: open.length + '건', s: open.length ? open[0].type + (open.length > 1 ? ' 외' : '') : '없음', c: open.length ? 'bad' : 'ok', h: '#/results' });
      } else {
        kpis.push({ l: '오늘 당직', v: duty.map(function (x) { return nameOf(x.staffId); }).join(' · ') || '-', s: duty.map(function (x) { return x.kind; }).join(' · ') + ' · 근무 시작 전', c: '', h: '#/roster' });
        kpis.push({ l: '순찰', v: '0 / ' + nR + '회', s: '근무 시작 전', c: '', h: '#/results' });
        kpis.push({ l: '정시보고', v: '0 / ' + nH + '회', s: '근무 시작 전', c: '', h: '#/results' });
        kpis.push({ l: '미결 · 진행 사건', v: '0건', s: '없음', c: 'ok', h: '#/results' });
      }
      var todos = [];
      if (sm.swapsPending) todos.push({ c: 'bad', t: '당직 교체 ' + sm.swapsPending + '건이 상대 동의를 기다리고 있습니다.', go: '편성 보기', h: '#/roster' });
      var nx = new Date(t.getFullYear(), t.getMonth() + 1, 1), nmk = monthKey(nx.getFullYear(), nx.getMonth()), ni = monthInfo(nmk);
      if (!ni || ni.status !== '확정') todos.push({ c: 'warn', t: (nx.getMonth() + 1) + '월 편성이 확정되지 않았습니다.' + (ni ? ' (초안 저장됨)' : ''), go: '편성하기', h: '#/roster?m=' + nmk });
      (sm.recent || []).forEach(function (r) { if (r.versions > 0) todos.push({ c: 'warn', t: md(r.started_at) + ' ' + r.kind + ' 보고서가 저장 뒤 ' + r.versions + '회 수정되었습니다.', go: '결과 보기', h: '#/results?id=' + r.id }); });
      var unsaved = (sm.recent || []).filter(function (r) { return r.ended_at && !r.confirmed_at; });
      unsaved.forEach(function (r) { todos.push({ c: 'bad', t: md(r.started_at) + ' ' + r.kind + ' 보고서가 저장되지 않은 채 근무가 끝났습니다.', go: '결과 보기', h: '#/results?id=' + r.id }); });
      if (!unsaved.length && (sm.recent || []).some(function (r) { return r.ended_at; })) todos.push({ c: 'ok', t: '끝난 근무의 보고서가 모두 저장되었습니다.', go: '목록', h: '#/results' });
      var y = t.getFullYear(), m = t.getMonth(), plan = planOf(y, m);
      var first = new Date(y, m, 1).getDay(), cells = '';
      for (var b = 0; b < first; b++) cells += '<span class="ad-cal-blank"></span>';
      for (var d = new Date(y, m, 1); d.getMonth() === m; d.setDate(d.getDate() + 1)) {
        var k = keyOf(d), who = Object.keys(plan.days[k] || {}).map(function (kind) { return nameOf(plan.days[k][kind]); }).join('·');
        var past = k < tk;
        cells += '<a class="ad-cal-d' + (k === tk ? ' is-today' : (isWeekendKey(k) ? ' is-we' : '')) + '" href="' + (past || k === tk ? '#/results' : '#/roster?m=' + monthKey(y, m)) + '" aria-label="' + esc((d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + who) + '"><b>' + d.getDate() + '</b>' +
          // 주말·공휴일은 일직 / 숙직을 두 줄로
          Object.keys(plan.days[k] || {}).map(function (kind) { return '<span>' + esc(nameOf(plan.days[k][kind])) + '</span>'; }).join('') + '</a>';
      }
      var mi = monthInfo(monthKey(y, m));
      frame('home', '관리자 홈', md(t.toISOString()) + ' · 근무 공간 ' + WS,
        '<a class="ad-btn" href="#/results">결과 조회</a><a class="ad-btn ad-primary" href="#/roster">편성하기</a>',
        '<div class="ad-col"><div class="ad-kpis">' + kpis.map(function (x) {
          return '<a class="ad-kpi" href="' + x.h + '"><span>' + esc(x.l) + '</span><b>' + esc(x.v) + '</b><small class="' + x.c + '">' + esc(x.s) + '</small></a>';
        }).join('') + '</div>' +
        '<div class="ad-row"><section class="ad-card"><h2>처리할 것</h2>' + (todos.length ? todos.map(function (x) {
          return '<a class="ad-todo" href="' + x.h + '"><i class="dot-' + x.c + '"></i><span>' + esc(x.t) + '</span><b>' + esc(x.go) + ' ›</b></a>';
        }).join('') : '<p class="ad-muted">처리할 것이 없습니다.</p>') + '</section>' +
        '<section class="ad-card ad-wide"><div class="ad-card-h"><h2>' + (m + 1) + '월 편성</h2><span class="ad-pill ' + (mi && mi.status === '확정' ? 'ok' : 'warn') + '">' + (mi ? mi.status : '순번 계산') + '</span><a href="#/roster">편성 화면 ›</a></div>' +
        '<div class="ad-cal-h">' + DAYS.map(function (x, i) { return '<span class="' + (i === 0 ? 'sun' : i === 6 ? 'sat' : '') + '">' + x + '</span>'; }).join('') + '</div><div class="ad-cal">' + cells + '</div></section></div></div>');
    }).catch(fail);
  }
  function fail(e) { if (e && e.message !== '401') { root.innerHTML = '<div class="ad-login"><div class="ad-login-box"><p class="ad-err">' + esc(e.message) + '</p><button class="ad-btn" id="adRetry">다시 시도</button></div></div>'; document.getElementById('adRetry').onclick = route; } }

  // ---------- 화면: 당직 결과 조회 ----------
  function screenResults(q) {
    (data.shifts ? Promise.resolve(data.shifts) : getView('shifts').then(function (r) { data.shifts = r.list; return r.list; })).then(function (list) {
      if (q.id) ui.resSel = q.id;
      if (!ui.resSel && list.length) ui.resSel = list[0].id;
      function tag(r) {
        if (r.confirmed_at) return ['저장됨' + (r.versions ? ' · 수정 ' + r.versions + '회' : ''), 'ok'];
        return r.ended_at ? ['저장 안 됨', 'bad'] : ['작성 중', 'warn'];
      }
      var qq = ui.resQ.trim();
      var rows = list.filter(function (r) { return !qq || (md(r.started_at) + r.kind + nameOf(r.actual_staff_id) + staff(r.actual_staff_id).dept).indexOf(qq) >= 0; });
      var cur = list.find(function (r) { return r.id === ui.resSel; });
      frame('results', '당직 결과 조회', '근무별 당직근무일지 · 보안점검표 (실제 인쇄 모양)',
        '<button type="button" class="ad-btn" id="resReload">새로 고침</button>' + (cur ? '<button type="button" class="ad-btn ad-primary" id="resPrint">인쇄 · PDF 저장</button>' : ''),
        '<div class="ad-row ad-fill"><section class="ad-card ad-list"><label class="ad-search"><input type="search" id="resQ" placeholder="날짜 · 이름 · 부서 검색" value="' + esc(ui.resQ) + '" aria-label="날짜 · 이름 · 부서 검색"></label>' +
        '<div class="ad-scroll">' + (rows.length ? rows.map(function (r) {
          var tg = tag(r);
          return '<button type="button" class="ad-res' + (r.id === ui.resSel ? ' is-on' : '') + '" data-id="' + esc(r.id) + '" aria-pressed="' + (r.id === ui.resSel) + '"><span><b>' + esc(md(r.started_at) + ' ' + r.kind) + '</b><small>' + esc(nameOf(r.actual_staff_id) + ' · ' + staff(r.actual_staff_id).dept) + (r.incidents ? ' · 특이사항 ' + r.incidents + '건' : '') + '</small></span><i class="ad-pill ' + tg[1] + '">' + esc(tg[0]) + '</i></button>';
        }).join('') : '<p class="ad-muted">' + (list.length ? '찾는 근무가 없습니다.' : '서버에 저장된 근무 기록이 없습니다.') + '</p>') + '</div></section>' +
        '<section class="ad-card ad-preview" id="resView">' + (cur ? '<p class="ad-muted">불러오는 중…</p>' : '<p class="ad-muted">왼쪽에서 근무를 고르세요.</p>') + '</section></div>');
      on('#resQ', 'input', function () { ui.resQ = this.value; var pos = this.selectionStart; screenResults({}); var i = document.getElementById('resQ'); i.focus(); i.setSelectionRange(pos, pos); });
      on('.ad-res', 'click', function () { ui.resSel = this.dataset.id; ui.resPage = 0; ui.resZoom = 1; ui.resPan = null; screenResults({}); });
      on('#resReload', 'click', function () { data.shifts = null; data.shift = {}; screenResults({}); });
      if (!cur) return;
      (data.shift[cur.id] ? Promise.resolve(data.shift[cur.id]) : getView('shift', '&id=' + encodeURIComponent(cur.id)).then(function (r) { data.shift[cur.id] = assemble(r.rows); return data.shift[cur.id]; })).then(function (st) {
        var text = st.journal ? st.journal.text : '';
        var html = Forms.printHtml(st, text);
        var tg = tag(cur);
        // 쪽 수는 내용에 따라 달라짐(보고사항이 길면 '일지 1쪽 별지'): 탭 · 가로/세로를 서식 쪽에서 읽음
        var tmp = document.createElement('div'); tmp.innerHTML = html;
        var pages = Array.prototype.slice.call(tmp.querySelectorAll('.fp-page'));
        var pageTabs = pages.map(function (p) { return p.getAttribute('data-tab') || ''; }), pageKinds = pages.map(function (p) { return p.getAttribute('data-k') || ''; });
        if (ui.resPage >= pages.length) ui.resPage = 0;
        var box = document.getElementById('resView'); if (!box) return;
        box.innerHTML = '<div class="ad-card-h"><h2>' + esc(md(cur.started_at) + ' ' + cur.kind + ' · ' + nameOf(cur.actual_staff_id)) + '</h2><span class="ad-pill ' + tg[1] + '">' + esc(tg[0]) + (st.journal && st.journal.confirmedAt ? ' ' + T(st.journal.confirmedAt) : '') + '</span></div>' +
          (text ? '' : '<p class="ad-warn">보고서가 아직 없어 서술 칸이 비어 있습니다. 순찰·보안점검·연락 기록만 채워집니다.</p>') +
          '<div class="ad-tabs" role="tablist">' + pageTabs.map(function (l, i) { return '<button type="button" role="tab" data-p="' + i + '" aria-selected="' + (i === ui.resPage) + '">' + esc(l) + '</button>'; }).join('') +
          '<span class="ad-zoom"><button type="button" id="zOut" aria-label="축소">−</button><button type="button" id="zFit" aria-label="화면에 맞춤">' + (ui.resZoom === 1 ? '맞춤' : Math.round(ui.resZoom * 100) + '%') + '</button><button type="button" id="zIn" aria-label="확대">+</button></span></div>' +
          '<div class="ad-stage' + (ui.resZoom > 1 ? ' is-zoom' : '') + '" id="resStage"' + (ui.resZoom > 1 ? ' title="끌어서 움직이기"' : '') + '><div class="ad-paper" id="resPaper"><div class="print-area dv-inner" id="resInner"></div></div></div>' +
          // 색 안내: 미리보기에서만 칠하고 인쇄본에는 색이 빠집니다
          '<p class="ad-legend">' + [
            '<b>미리보기 표시:</b> <span class="lg-auto">파란 글씨 = 기록에서 자동 작성</span> · <span class="lg-need">노란 칸 = 당직자 확인 필요</span> · 인쇄본에는 색 표시가 빠집니다',
            '순찰 칸 4개 = 순찰 1~4회차 기록 · 연락사항 = 통화 기록(녹음 원본·받아쓴 글 없이 요약만) · 비고 = 정시보고와 본부 지시. <span class="lg-auto">파란 글씨 = 자동 작성</span>, <span class="lg-blank">회색 = 아직 기록 없음</span>',
            '<b>미리보기 표시:</b> <span class="lg-auto">파란 글씨 = 1회차 순찰 보안점검에서 자동 작성</span> · <span class="lg-need">노란 칸 = 아직 점검 전</span> · <span class="lg-gray">회색 = 보호(통제)구역</span>'
          ][{ j1: 0, j2: 1, ck: 2 }[pageKinds[ui.resPage]] || 0] + '</p>' +
          (st.journal && st.journal.confirmedVersions && st.journal.confirmedVersions.length ? '<details class="ad-vers"><summary>수정 전 보고서 ' + st.journal.confirmedVersions.length + '건</summary>' + st.journal.confirmedVersions.map(function (v) { return '<p class="ad-muted">' + esc(T(v.confirmedAt)) + ' 저장</p><pre>' + esc(v.text) + '</pre>'; }).join('') + '</details>' : '') +
          gpsTable(st);
        var page = pages[ui.resPage];
        var inner = document.getElementById('resInner'); if (page) inner.appendChild(page);
        // 서식 한 장을 A4 비율로 고정합니다 (1쪽 · 2쪽 가로 1123×794, 보안점검표 세로 794×1123).
        // 공란이어도 종이 크기는 같고, 한 장보다 긴 내용은 미리보기에서 잘립니다(인쇄본은 그대로). 회색 영역 안에 꽉 차게 맞춥니다.
        var land = !page || page.classList.contains('fp-land'), pw = land ? 1123 : 794, ph = land ? 794 : 1123;
        inner.style.width = pw + 'px'; inner.style.height = ph + 'px'; inner.style.overflow = 'hidden';
        var stage = document.getElementById('resStage'), paper = document.getElementById('resPaper');
        paper.style.width = '0px'; paper.style.height = '0px'; // 회색 영역 크기를 서식 크기와 상관없이 재기 위해 잠시 접음
        var availW = stage.clientWidth - 32, availH = stage.clientHeight - 32;
        var fit = Math.min(1, availW / pw, availH > 240 ? availH / ph : 1), sc = fit * ui.resZoom;
        inner.style.transform = 'scale(' + sc + ')';
        paper.style.width = Math.ceil(pw * sc) + 'px'; paper.style.height = Math.ceil(ph * sc) + 'px';
        // 확대했을 때 마우스(터치 포함)로 끌어서 움직이기: 종이를 옮기고 회색 영역 밖으로는 못 나가게
        ui.resPan = ui.resPan || { x: 0, y: 0 };
        if (ui.resZoom > 1) {
          var pan = ui.resPan, drag = null;
          var clamp = function () {
            var minX = Math.min(0, stage.clientWidth - 32 - paper.offsetWidth), minY = Math.min(0, stage.clientHeight - 32 - paper.offsetHeight);
            pan.x = Math.max(minX, Math.min(0, pan.x)); pan.y = Math.max(minY, Math.min(0, pan.y));
            paper.style.transform = 'translate(' + pan.x + 'px, ' + pan.y + 'px)';
          };
          clamp();
          stage.addEventListener('pointerdown', function (e) {
            if (e.button) return;
            e.preventDefault();
            try { stage.setPointerCapture(e.pointerId); } catch (err) { /* 무시 */ }
            drag = { id: e.pointerId, x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
            stage.classList.add('is-drag');
          });
          stage.addEventListener('pointermove', function (e) {
            if (!drag || drag.id !== e.pointerId) return;
            pan.x = drag.px + e.clientX - drag.x; pan.y = drag.py + e.clientY - drag.y; clamp();
          });
          var up = function (e) {
            if (!drag) return;
            try { stage.releasePointerCapture(e.pointerId); } catch (err) { /* 무시 */ }
            drag = null; stage.classList.remove('is-drag');
          };
          stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
        } else { ui.resPan = { x: 0, y: 0 }; paper.style.transform = ''; }
        on('.ad-tabs [data-p]', 'click', function () { ui.resPage = +this.dataset.p; ui.resZoom = 1; ui.resPan = null; screenResults({}); });
        on('#zIn', 'click', function () { ui.resZoom = Math.min(4, ui.resZoom + 0.5); ui.resPan = null; screenResults({}); });
        on('#zOut', 'click', function () { ui.resZoom = Math.max(1, ui.resZoom - 0.5); ui.resPan = null; screenResults({}); });
        on('#zFit', 'click', function () { ui.resZoom = 1; ui.resPan = null; screenResults({}); });
        var pb = document.getElementById('resPrint');
        if (pb) pb.onclick = function () { document.getElementById('printArea').innerHTML = html; window.print(); };
      }).catch(function (e) { var box = document.getElementById('resView'); if (box && e.message !== '401') box.innerHTML = '<p class="ad-err">' + esc(e.message) + '</p>'; });
    }).catch(fail);
  }

  // ---------- 화면: 당직 편성 ----------
  function monthChoices() { var t = Roster.today, out = []; for (var i = -1; i <= 3; i++) { var d = new Date(t.getFullYear(), t.getMonth() + i, 1); if (Roster.inRange(d.getFullYear(), d.getMonth())) out.push(monthKey(d.getFullYear(), d.getMonth())); } return out; }
  function screenRoster(q) {
    var t = Roster.today;
    if (q.m) ui.month = q.m;
    if (!ui.month) { var nx = new Date(t.getFullYear(), t.getMonth() + 1, 1); ui.month = monthKey(nx.getFullYear(), nx.getMonth()); }
    var ms = monthChoices(); if (ms.indexOf(ui.month) < 0) ui.month = ms[1] || ms[0];
    var y = +ui.month.slice(0, 4), m = +ui.month.slice(5) - 1, mk = ui.month;
    var plan = planOf(y, m), info = monthInfo(mk), warns = warnings(plan), c = counts(plan), R = rules();
    var people = data.ref.order;
    var max = 0; Object.keys(c).forEach(function (id) { if (c[id] > max) max = c[id]; });
    var warnDays = {}; warns.forEach(function (w) { if (w.k) warnDays[w.k] = true; });
    // 편성 달력은 선 있는 표 모양, 빈 날(달 앞뒤)도 같은 칸 크기로 채움
    var first = new Date(y, m, 1).getDay(), cells = '', nDays = new Date(y, m + 1, 0).getDate();
    for (var b = 0; b < first; b++) cells += '<span class="ad-tblank" aria-hidden="true"></span>';
    for (var d = new Date(y, m, 1); d.getMonth() === m; d.setDate(d.getDate() + 1)) {
      var k = keyOf(d), ks = kindsOfDay(k), dd = plan.days[k] || {}, man = ks.some(function (kd) { return plan.manual[k + '|' + kd]; });
      var hol = (D.roster.holidays || []).indexOf(k) >= 0;
      var tagT = warnDays[k] ? '확인 필요' : (man ? '수동 지정' : (hol ? '공휴일' : ''));
      cells += '<button type="button" class="ad-day' + (ui.sel === k ? ' is-sel' : '') + (isWeekendKey(k) ? ' is-we' : '') + (warnDays[k] ? ' is-warn' : (man ? ' is-man' : '')) + (k === keyOf(t) ? ' is-today' : '') + '" data-k="' + k + '" aria-pressed="' + (ui.sel === k) + '" aria-label="' +
        esc((d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + ks.map(function (kd) { return kd + ' ' + nameOf(dd[kd]); }).join(', ') + (tagT ? ', ' + tagT : '')) + '">' +
        '<b class="' + (d.getDay() === 0 || hol ? 'sun' : d.getDay() === 6 ? 'sat' : '') + '">' + d.getDate() + '</b>' +
        ks.map(function (kd) { return '<span>' + (ks.length > 1 ? (kd === '주말 일직' ? '일 ' : '숙 ') : '') + esc(dd[kd] ? nameOf(dd[kd]) : '비어 있음') + '</span>'; }).join('') +
        (tagT ? '<i>' + tagT + '</i>' : '') + '</button>';
    }
    for (var e2 = (first + nDays) % 7; e2 && e2 < 7; e2++) cells += '<span class="ad-tblank" aria-hidden="true"></span>';
    var status = plan.dirty ? '저장 전 변경 있음' : (info ? info.status + (info.status === '확정' && info.confirmed_at ? ' · ' + md(info.confirmed_at) : '') : '순번 계산 (저장 전)');
    var stCls = plan.dirty ? 'warn' : (info && info.status === '확정' ? 'ok' : 'warn');
    var side = '';
    if (ui.sel && plan.days[ui.sel] !== undefined) {
      var sk = ui.sel, sks = kindsOfDay(sk);
      side += '<section class="ad-card ad-selbox"><div class="ad-card-h"><h2>' + esc(md(dateOf(sk).toISOString())) + ' ' + (sks.length > 1 ? '주말·공휴일' : '평일') + '</h2><button type="button" class="ad-x" id="selClose" aria-label="선택 해제">×</button></div>' +
        sks.map(function (kd) {
          return '<p class="ad-k">' + kd + ' · 지금 ' + esc(nameOf(plan.days[sk][kd])) + '</p><div class="ad-pick">' + people.map(function (id) {
            var no = !canDo(id, kd);
            return '<button type="button" data-kind="' + kd + '" data-id="' + id + '" aria-pressed="' + (plan.days[sk][kd] === id) + '"' + (no ? ' class="is-dim"' : '') + '><span>' + esc(nameOf(id)) + '</span><small>' + (no ? '불가' : c[id] + '회') + '</small></button>';
          }).join('') + '</div>';
        }).join('') +
        '<button type="button" class="ad-btn" id="swapBtn">' + (ui.swap ? '바꿀 날짜를 누르세요 (취소)' : '다른 날과 바꾸기') + '</button></section>';
    }
    var RK = rankTables(), gN = { '일반': 0, '생활병동': 0, '외래': 0 };
    people.forEach(function (id) { gN[groupOf(id)]++; });
    side += '<section class="ad-card"><div class="ad-card-h"><h2>순번표</h2>' + (RK ? '<button type="button" class="ad-link" id="rankOpen">보기 · 칸 바꾸기 ›</button>' : '') + '</div>' +
      (RK ? [['만든 날', RK.at ? md(RK.at) : '-'], ['평일 숙직', RK.tables['평일 숙직'].length + '칸'], ['주말·공휴일 숙직', RK.tables['주말 숙직'].length + '칸'], ['주말·공휴일 일직', RK.tables['주말 일직'].length + '칸'],
          ['구분', GROUPS.map(function (g) { return GROUP_LABEL[g] + ' ' + gN[g]; }).join(' · ')]].map(function (r) {
          return '<p class="ad-kv"><span>' + r[0] + '</span><b>' + esc(r[1]) + '</b></p>';
        }).join('') : '<p class="ad-warn">순번표가 아직 없습니다. [순번표 만들기]를 누르면 세 순위표를 무작위로 만들어 고정합니다. 당직 편성 › 대상자 탭에서 구분(일근 · 간호 생활 · 간호 외래)을 먼저 정해 주세요.</p>') +
      '<p class="ad-muted small">순번대로 채우고 지난달 마지막 사람 다음부터 이어 갑니다. 이틀 연달아 서게 되면 그 표의 다음 사람과 차례를 바꿉니다. 휴가는 편성 뒤 당직자끼리 교체합니다.</p>' +
      (RK ? '<button type="button" class="ad-btn ad-primary" id="autoBtn2">순번표로 다시 채우기</button>' : '') +
      '<button type="button" class="ad-btn ad-btn-wrap' + (ui.armed === 'rank' ? ' ad-danger' : '') + '" id="rankMake">' + (ui.armed === 'rank' ? '한 번 더 누르면 새로 만듦 (지금 순번표 바뀜)' : RK ? '순번표 새로 만들기 (무작위)' : '순번표 만들기 (무작위)') + '</button></section>';
    var maxC = 0; people.forEach(function (id) { if ((c[id] || 0) > maxC) maxC = c[id] || 0; });
    side += '<section class="ad-card"><div class="ad-card-h"><h2>1인당 횟수</h2><span class="ad-muted">' + (m + 1) + '월</span></div>' + people.map(function (id) {
        var v = c[id] || 0, w = maxC ? 15 + Math.round(v / maxC * 85) : 15;
        return '<p class="ad-bar"><span>' + esc(nameOf(id)) + '</span><i><b style="width:' + w + '%"></b></i><small>' + v + '회 · ' + esc(GROUP_LABEL[groupOf(id)]) + '</small></p>';
      }).join('') + '</section>';   // AI 편성 검토는 뺌(순번표 + 확인할 것으로 충분)
    side = aiPlanCard(mk) + side;   // AI 편성(글로 규칙 → 초안)
    side +=
      '<section class="ad-card"><h2 class="' + (warns.length ? 'bad' : 'ok') + '">' + (warns.length ? '확인할 것 ' + warns.length + '건' : '확인할 것 없음') + '</h2>' +
      warns.slice(0, 12).map(function (w) { return '<button type="button" class="ad-warnrow" data-k="' + (w.k || '') + '">' + (w.k ? esc(w.k.slice(5).replace('-', '.')) + ' ' : '') + esc(w.text) + (w.k ? ' <b>보기 ›</b>' : '') + '</button>'; }).join('') +
      (data.summary && data.summary.swapsPending ? '<p class="ad-muted small">당직자 앱에서 상대 동의를 기다리는 교체 ' + data.summary.swapsPending + '건은 동의되면 근무표에 바로 반영됩니다.</p>' : '') + '</section>';
    frame('roster', '당직 편성', '자동으로 채우고 날짜를 눌러 조정 · 확정하면 앱 근무표에 반영',
      '<button type="button" class="ad-btn" id="autoBtn">자동 편성</button>' +
      (RK ? '<button type="button" class="ad-btn" id="rankOpen2">' + icon('gear') + '순번표</button>' : '') +
      // 확정한 달은 초안으로 저장하지 않습니다 (앱에 공표된 근무표가 사라지지 않게). 고친 내용은 확정으로만 반영
      (info && info.status === '확정' ? '' : '<button type="button" class="ad-btn" id="draftBtn"' + (plan.dirty || plan.auto ? '' : ' disabled') + '>초안 저장</button>') +
      '<button type="button" class="ad-btn ad-primary" id="okBtn">' + (ui.armed === 'ok' ? '한 번 더 누르면 확정' : '확정') + '</button>',
      '<div class="ad-row ad-fill"><section class="ad-col ad-grow"><div class="ad-monthbar">' + ms.map(function (x) {
        return '<button type="button" data-m="' + x + '" aria-pressed="' + (x === mk) + '">' + (+x.slice(5)) + '월</button>';
      }).join('') + '<span class="ad-pill ' + stCls + '">' + esc(status) + '</span><span class="ad-muted">' + (ui.swap ? '바꿀 날짜를 누르세요' : '날짜를 눌러 사람 지정 · 다른 날과 바꾸기') + '</span></div>' +
      '<div class="ad-cal-h ad-cal-h0">' + DAYS.map(function (x, i) { return '<span class="' + (i === 0 ? 'sun' : i === 6 ? 'sat' : '') + '">' + x + '</span>'; }).join('') + '</div><div class="ad-cal ad-cal-big ad-caltable">' + cells + '</div>' +
      (info && info.status === '확정' && plan.dirty ? '<p class="ad-warn">이미 확정한 달입니다. 고친 내용은 ‘확정’을 눌러야 앱에 반영되고, 그 전까지 앱은 지금 확정본을 씁니다.</p>' : '') +
      '<p class="ad-muted small">확정하면 1분 안에 당직자 앱 근무표에 반영됩니다. 확정하지 않은 달은 앱에서 순번 규칙으로 계산합니다. 직원 알림(공지) 발송은 아직 연결하지 않았습니다.</p></section>' +
      '<aside class="ad-col ad-aside">' + side + '</aside></div>' + (ui.rankDraft ? rankDialog() : ''));
    function draft() { var p = ui.drafts[mk] || { days: JSON.parse(JSON.stringify(plan.days)), manual: Object.assign({}, plan.manual) }; p.dirty = true; ui.drafts[mk] = p; return p; }
    on('[data-m]', 'click', function () { ui.month = this.dataset.m; ui.sel = null; ui.swap = false; ui.armed = ''; screenRoster({}); });
    on('.ad-day', 'click', function () {
      var k2 = this.dataset.k;
      if (ui.swap && ui.sel && ui.sel !== k2) {
        if (isWeekendKey(ui.sel) !== isWeekendKey(k2)) { toast('평일과 주말·공휴일은 서로 바꿀 수 없습니다.'); return; }
        var p = draft(), a = p.days[ui.sel], z = p.days[k2];
        p.days[ui.sel] = z; p.days[k2] = a;
        kindsOfDay(k2).forEach(function (kd) { p.manual[k2 + '|' + kd] = true; p.manual[ui.sel + '|' + kd] = true; });
        ui.sel = null; ui.swap = false;
      } else { ui.sel = ui.sel === k2 ? null : k2; ui.swap = false; }
      ui.armed = ''; screenRoster({});
    });
    on('#selClose', 'click', function () { ui.sel = null; ui.swap = false; screenRoster({}); });
    on('#swapBtn', 'click', function () { ui.swap = !ui.swap; screenRoster({}); });
    on('.ad-pick button', 'click', function () { var p = draft(); p.days[ui.sel][this.dataset.kind] = this.dataset.id; p.manual[ui.sel + '|' + this.dataset.kind] = true; ui.armed = ''; screenRoster({}); });
    on('.ad-warnrow', 'click', function () { if (this.dataset.k) { ui.sel = this.dataset.k; ui.swap = false; screenRoster({}); } });
    function refill(msg) { var days = rankMonth(y, m); if (!days) return false; ui.drafts[mk] = { days: days, manual: {}, dirty: true }; ui.sel = null; ui.armed = ''; toast(msg || (mk.slice(5) + '월을 순번표로 다시 채웠습니다. 초안 저장이나 확정을 눌러야 반영됩니다.')); screenRoster({}); return true; }
    function auto() { if (!refill()) toast('순번표가 없습니다. 오른쪽 [순번표 만들기]를 먼저 눌러 주세요.'); }
    // AI 편성
    on('#aiRule', 'input', function () { ui.aiRule = this.value; });
    on('#aiPlanBtn', 'click', function () {
      var text = (ui.aiRule != null ? ui.aiRule : ((data.ref.settings || {}).rosterAiText || '')).trim(), CFG = window.AI_CONFIG || {};
      ui.aiPlan = ui.aiPlan || {};
      if (!text) { ui.aiPlan[mk] = { err: '편성 규칙을 글로 적어 주세요.' }; screenRoster({}); return; }
      if (!people.length) { ui.aiPlan[mk] = { err: '편성 대상자가 없습니다.' }; screenRoster({}); return; }
      var sent = JSON.stringify(planOf(y, m).days), st = ui.aiPlan[mk] = { busy: true };
      screenRoster({});
      api('POST', '', { op: 'settings', values: { rosterAiText: text } }).then(function () { data.ref.settings.rosterAiText = text; }, function () {});   // 규칙 글은 다음에 다시 쓰게 저장(실패해도 진행)
      fetch(CFG.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-passcode': pass() }, body: JSON.stringify({ task: 'rosterAi', payload: aiPlanInput(y, m, text) }) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || ('AI 오류 ' + r.status)); return d; }); })
        .then(function (d) {
          if (ui.aiPlan[mk] !== st) return;
          if (!d || !d.days) throw new Error('결과 형식 오류');
          if (JSON.stringify(planOf(y, m).days) !== sent) { ui.aiPlan[mk] = { err: '기다리는 동안 이 달 편성을 바꿔서 AI 결과를 넣지 않았습니다. 다시 눌러 주세요.' }; }
          else {
            var days = {};
            for (var dd = new Date(y, m, 1); dd.getMonth() === m; dd.setDate(dd.getDate() + 1)) { var k = keyOf(dd); days[k] = Object.assign({}, d.days[k] || {}); }
            ui.drafts[mk] = { days: days, manual: {}, dirty: true }; ui.sel = null; ui.armed = '';
            ui.aiPlan[mk] = { done: true, summary: idsToNames(d.summary || ''), notes: (d.notes || []).map(idsToNames), empty: d.empty || 0, dropped: d.dropped || 0 };
            toast(mk.slice(5) + '월을 AI 편성으로 채웠습니다. 확인한 뒤 초안 저장이나 확정을 눌러야 반영됩니다.');
          }
          if (location.hash.indexOf('#/roster') === 0 && ui.month === mk) screenRoster({});
        }).catch(function (e) {
          if (ui.aiPlan[mk] !== st) return;
          ui.aiPlan[mk] = { err: 'AI 편성을 하지 못했습니다(' + e.message + '). 지금 편성은 그대로입니다. 순번표로 채우거나 직접 지정해 주세요.' };
          if (location.hash.indexOf('#/roster') === 0 && ui.month === mk) screenRoster({});
        });
    });
    // 순번표: 만들기(무작위) · 보기 · 칸 바꾸기
    on('#rankMake', 'click', function () {
      if (RK && ui.armed !== 'rank') { ui.armed = 'rank'; screenRoster({}); setTimeout(function () { if (ui.armed === 'rank') { ui.armed = ''; if (location.hash.indexOf('#/roster') === 0) screenRoster({}); } }, 4000); return; }
      if (!people.length) { toast('편성 대상자가 없습니다. 당직 편성 › 대상자 탭에서 포함해 주세요.'); return; }
      var nr = makeRank(y, m);
      save({ op: 'settings', values: { rosterRank: rankSaveVal(nr) } }, '').then(function () { refill('순번표를 무작위로 만들고 ' + mk.slice(5) + '월을 채웠습니다. 초안 저장이나 확정을 눌러야 반영됩니다.'); }, function () {});
    });
    on('#rankOpen, #rankOpen2', 'click', function () { ui.rankDraft = JSON.parse(JSON.stringify(rankTables())); ui.rankTab = KINDS[0]; ui.rankDirty = false; screenRoster({}); });
    function rankClose() { ui.rankDraft = null; ui.rankDirty = false; screenRoster({}); }
    on('#rankClose, #rankCancel', 'click', rankClose);
    on('#rankModal', 'click', function (e) { if (e.target === this) rankClose(); });
    on('[data-rtab]', 'click', function () { ui.rankTab = this.dataset.rtab; screenRoster({}); });
    on('[data-rslot]', 'change', function () {
      var t = ui.rankDraft.tables[ui.rankTab || KINDS[0]], i = +this.dataset.rslot, v = this.value || null;
      var j = v ? t.findIndex(function (x, n) { return n !== i && x.id === v; }) : -1;
      if (j >= 0) t[j].id = t[i].id;   // 같은 표에 이미 있는 사람: 두 칸을 서로 바꿈
      t[i].id = v; ui.rankDirty = true; screenRoster({});
    });
    on('#rankSave', 'click', function () {
      save({ op: 'settings', values: { rosterRank: rankSaveVal(ui.rankDraft) } }, '').then(function () {
        ui.rankDraft = null; ui.rankDirty = false;
        refill('순번표를 저장하고 ' + mk.slice(5) + '월을 다시 채웠습니다. 초안 저장이나 확정을 눌러야 반영됩니다.');
      }, function () {});
    });
    on('#autoBtn', 'click', auto); on('#autoBtn2', 'click', auto);
    function send(status) {
      var p = ui.drafts[mk] || plan;
      return save({ op: 'month', month: mk, days: p.days, manual: p.manual, status: status }, mk.slice(5) + '월 편성을 ' + (status === '확정' ? '확정했습니다. 앱 근무표에 1분 안에 반영됩니다.' : '초안으로 저장했습니다.'))
        .then(function () { delete ui.drafts[mk]; ui.armed = ''; screenRoster({}); }, function () {});
    }
    on('#draftBtn', 'click', function () { send('초안'); });
    on('#okBtn', 'click', function () {
      if (ui.armed !== 'ok') { ui.armed = 'ok'; screenRoster({}); setTimeout(function () { if (ui.armed === 'ok') { ui.armed = ''; if (location.hash.indexOf('#/roster') === 0) screenRoster({}); } }, 4000); return; }
      if (warns.length) toast('확인할 것 ' + warns.length + '건이 남아 있지만 확정합니다.');
      send('확정');
    });
  }

  // ---------- 화면: 대상자 (제외일 화면은 뺌 — 휴가 · 출장은 편성 뒤 당직자끼리 교체) ----------
  function screenPeople() {
    var t = Roster.today;
    if (!ui.pMonth) { var nx = new Date(t.getFullYear(), t.getMonth() + 1, 1); ui.pMonth = monthKey(nx.getFullYear(), nx.getMonth()); }
    var mk = ui.pMonth, y = +mk.slice(0, 4), m = +mk.slice(5) - 1;
    var all = data.ref.staff.filter(function (s) { return s.role === 'duty'; });
    var AF = ui.addForm;   // 대상자 추가 칸
    var order = data.ref.order, plan = planOf(y, m), c = counts(plan), kinds = data.ref.settings.rosterKinds || {};
    var qq = ui.pQ.trim();
    // 일근 · 간호 생활 · 간호 외래는 탭마다 따로 된 표. 추가는 지금 탭의 표로 들어가고, 표 사이로 옮기지 않음(인사이동은 삭제 후 그 표에 추가)
    var tab = GROUPS.indexOf(ui.pTab) >= 0 ? ui.pTab : '일반', gCnt = {};
    GROUPS.forEach(function (g) { gCnt[g] = 0; });
    all.forEach(function (s) { gCnt[groupOf(s.id)]++; });
    var rows = all.filter(function (s) { return groupOf(s.id) === tab && (!qq || (s.name + s.dept + s.grade).indexOf(qq) >= 0); });
    frame('people', '당직 편성', '대상자 · 일근 · 간호 생활 · 간호 외래 탭 · 바꾸면 바로 저장',
      '<a class="ad-btn" href="#/roster?m=' + mk + '">편성 보기</a>',
      '<div class="ad-row ad-fill"><section class="ad-card ad-grow">' +
      '<div class="ad-ptabs" role="tablist" aria-label="대상자 표">' + GROUPS.map(function (g) {
        return '<button type="button" role="tab" data-ptab="' + g + '" aria-selected="' + (g === tab) + '">' + GROUP_LABEL[g] + ' <small>' + gCnt[g] + '명</small></button>';
      }).join('') + '</div>' +
      '<div class="ad-card-h"><h2>' + GROUP_LABEL[tab] + ' 대상자</h2><span class="ad-muted">' + gCnt[tab] + '명 · 편성 포함 ' + all.filter(function (s) { return groupOf(s.id) === tab && order.indexOf(s.id) >= 0; }).length + '명</span>' +
      '<label class="ad-search ad-search-s"><input type="search" id="pQ" placeholder="이름 · 부서 검색" value="' + esc(ui.pQ) + '" aria-label="이름 · 부서 검색"></label>' +
      '<button type="button" class="ad-btn ad-primary" id="sAdd"' + (AF ? ' disabled' : '') + '>+ ' + GROUP_LABEL[tab] + ' 추가</button></div>' +
      (AF ? '<form class="ad-zform ad-sform" id="sForm" novalidate aria-label="' + GROUP_LABEL[tab] + ' 추가"><h3>' + GROUP_LABEL[tab] + ' 대상자 추가</h3>' +
        '<label>이름<input class="ad-in" id="sName" value="' + esc(AF.name) + '" maxlength="20" placeholder="예: 홍길동" autocomplete="off"></label>' +
        '<label>직급<input class="ad-in" id="sGrade" value="' + esc(AF.grade) + '" maxlength="20" placeholder="예: 주무관"></label>' +
        '<label>부서<input class="ad-in" id="sDept" value="' + esc(AF.dept) + '" maxlength="40" placeholder="예: 총무과"></label>' +
        '<label>생년월일 6자리 <small class="ad-muted">(앱 로그인용)</small><input class="ad-in" id="sBirth" type="password" inputmode="numeric" maxlength="6" value="' + esc(AF.birth) + '" placeholder="예: 900115" autocomplete="off"></label>' +
        '<p class="ad-muted ad-wide">추가하면 편성에 포함되고 순번표 맨 뒤 칸(후순위)에 들어갑니다.</p>' +
        '<p class="ad-err ad-wide" id="sErr" role="alert"></p><div class="ad-actions ad-wide"><button type="button" class="ad-btn" id="sCancel">취소</button><button type="submit" class="ad-btn ad-primary">추가</button></div></form>' : '') +
      '<div class="ad-monthbar"><span class="ad-muted">횟수 기준 달</span>' + monthChoices().map(function (x) { return '<button type="button" data-pm="' + x + '" aria-pressed="' + (x === mk) + '">' + (+x.slice(5)) + '월</button>'; }).join('') + '</div>' +
      '<div class="ad-table ad-peopletable" role="table" aria-label="' + GROUP_LABEL[tab] + ' 대상자 표"><div class="ad-tr ad-th" role="row"><span role="columnheader">포함</span><span role="columnheader">이름 · 직급</span><span role="columnheader">부서</span><span role="columnheader">설 수 있는 당직</span><span role="columnheader">' + (m + 1) + '월</span><span role="columnheader">관리</span></div>' +
      rows.map(function (s) {
        var inc = order.indexOf(s.id) >= 0, ks = kinds[s.id] || KINDS;
        return '<div class="ad-tr' + (inc ? '' : ' is-out') + '" role="row">' +
          '<span role="cell"><button type="button" role="switch" class="ad-sw" data-inc="' + s.id + '" aria-checked="' + inc + '" aria-label="' + esc(s.name + ' 편성 포함') + '"><i></i></button></span>' +
          '<span role="cell" class="ad-name"><b>' + esc(s.name) + '</b><small>' + esc(s.grade) + '</small></span>' +
          '<span role="cell">' + esc(s.dept) + '</span>' +
          '<span role="cell" class="ad-chips">' + KINDS.map(function (kd) { var onK = ks.indexOf(kd) >= 0; return '<button type="button" data-kid="' + s.id + '" data-kind="' + kd + '" aria-pressed="' + onK + '">' + kd + '</button>'; }).join('') + '</span>' +
          '<span role="cell" class="num">' + (inc ? (c[s.id] || 0) + '회' : '—') + '</span>' +
          '<span role="cell"><button type="button" class="ad-btn' + (ui.sDel === s.id ? ' ad-danger' : '') + '" data-sdel="' + s.id + '" aria-label="' + esc(s.name + ' 삭제') + '">' + (ui.sDel === s.id ? '한 번 더' : '삭제') + '</button></span></div>';
      }).join('') + (rows.length ? '' : '<p class="ad-muted">' + (qq ? '찾는 대상자가 없습니다.' : GROUP_LABEL[tab] + ' 대상자가 없습니다. [+ ' + GROUP_LABEL[tab] + ' 추가]로 넣습니다.') + '</p>') + '</div>' +
      '<p class="ad-muted small">당직근무 면제(진료당직자 · 현업근무자 · 간호과 교대근무자 · 한시임기제 · 시간선택제 등)는 포함을 끕니다. 새로 포함한 사람은 순번표 맨 뒤 칸에 들어갑니다. 간호사는 인사이동이 잦아 간호 생활 · 간호 외래 표를 따로 둡니다. 바뀌면 나간 사람은 삭제하고 새 사람을 그 표에 추가한 뒤, 순번표의 같은 구분 칸에 넣습니다. ' +
      '포함을 끄면 자동 편성(순번)에서 빠집니다. 이미 저장한 편성은 그대로 두고 편성 화면의 \'확인할 것\'에 표시됩니다. 휴가 · 출장은 편성에서 빼지 않고 근무표가 나온 뒤 당직자끼리 교체합니다. 퇴직 · 전출은 [삭제]를 누릅니다(지난 기록의 이름은 남고, 로그인 · 편성 · 목록에서 빠짐).</p></section></div>');
    on('#pQ', 'input', function () { ui.pQ = this.value; var pos = this.selectionStart; screenPeople(); var i = document.getElementById('pQ'); i.focus(); i.setSelectionRange(pos, pos); });
    on('[data-pm]', 'click', function () { ui.pMonth = this.dataset.pm; screenPeople(); });
    // 대상자 추가 · 삭제
    function keepAdd() { if (!ui.addForm || !$('#sName')) return; ui.addForm = { name: $('#sName').value, grade: $('#sGrade').value, dept: $('#sDept').value, birth: $('#sBirth').value, g: tab }; }
    on('[data-ptab]', 'click', function () { ui.pTab = this.dataset.ptab; ui.addForm = null; ui.sDel = null; screenPeople(); });
    on('#sAdd', 'click', function () { ui.addForm = { name: '', grade: '', dept: '', birth: '', g: tab }; ui.sDel = null; screenPeople(); var n = $('#sName'); if (n) n.focus(); });
    on('#sCancel', 'click', function () { ui.addForm = null; screenPeople(); });
    on('#sForm', 'submit', function (e) {
      e.preventDefault(); keepAdd();
      var F = ui.addForm, err = $('#sErr');
      F.name = F.name.replace(/\s+/g, ''); F.grade = F.grade.trim(); F.dept = F.dept.trim(); F.birth = F.birth.trim();
      if (!F.name || !F.grade || !F.dept) { err.textContent = '이름 · 직급 · 부서를 모두 적어 주세요.'; return; }
      if (!/^\d{6}$/.test(F.birth)) { err.textContent = '생년월일은 숫자 6자리로 적어 주세요. (예: 900115)'; $('#sBirth').focus(); return; }
      api('POST', '', { op: 'staffAdd', name: F.name, grade: F.grade, dept: F.dept, birth: F.birth }).then(function (r) {
        var done = function () { ui.addForm = null; toast(F.name + '을(를) ' + GROUP_LABEL[F.g] + ' 대상자로 추가했습니다. 편성 순번표 맨 뒤에 들어갑니다.'); screenPeople(); };
        if (F.g === '일반' || !r.id) return loadRef().then(done);
        var o = Object.assign({}, data.ref.settings.rosterGroup || {}); o[r.id] = F.g;
        return save({ op: 'settings', values: { rosterGroup: o } }, '').then(done);
      }).catch(function (e2) { if (e2.message !== '401') { var er = $('#sErr'); if (er) er.textContent = '추가하지 못했습니다: ' + e2.message; } });
    });
    on('[data-sdel]', 'click', function () {
      var id = this.dataset.sdel;
      if (ui.sDel !== id) { ui.sDel = id; screenPeople(); setTimeout(function () { if (ui.sDel === id) { ui.sDel = null; if (location.hash.indexOf('#/people') === 0) screenPeople(); } }, 4000); return; }
      ui.sDel = null;
      save({ op: 'staffRemove', staffId: id }, nameOf(id) + '을(를) 대상자에서 삭제했습니다(퇴직 · 전출). 지난 기록의 이름은 남습니다.').then(screenPeople, function () { screenPeople(); });
    });
    on('[data-inc]', 'click', function () {
      var id = this.dataset.inc, inc = this.getAttribute('aria-checked') !== 'true';
      save({ op: 'include', staffId: id, include: inc }, nameOf(id) + (inc ? '을(를) 편성에 넣었습니다.' : '을(를) 편성에서 뺐습니다.')).then(screenPeople, function () {});
    });
    on('[data-kid]', 'click', function () {
      var id = this.dataset.kid, kd = this.dataset.kind, ks = (kinds[id] || KINDS).slice(), i = ks.indexOf(kd);
      if (i >= 0) ks.splice(i, 1); else ks.push(kd);
      if (!ks.length) { toast('설 수 있는 당직을 하나 이상 남겨 주세요.'); return; }
      save({ op: 'kinds', staffId: id, kinds: KINDS.filter(function (x) { return ks.indexOf(x) >= 0; }) }, nameOf(id) + ' · 설 수 있는 당직을 바꿨습니다.').then(screenPeople, function () {});
    });
  }

  // ---------- 화면: 설정 ----------
  function screenSettings() {
    var S0 = data.ref.settings || {};
    var V = ui.vals;
    function val(key, def) { return V[key] !== undefined ? V[key] : (S0[key] !== undefined && S0[key] !== null ? S0[key] : def); }
    var times = val('shiftTimes', { '평일 숙직': '18:00 ~ 09:00', '주말 일직': '09:00 ~ 18:00', '주말 숙직': '18:00 ~ 09:00' });
    var alerts = val('alerts', { swap: true, report: true });
    var rr = Object.assign({ gap: 2, maxN: 10, weekSplit: true }, val('rosterRules', {}));
    var geo = val('geo', null) || { r: 50, pts: {} };
    geo = { r: geo.r || 50, pts: Object.assign({}, geo.pts || {}) };
    var SECS = [
      { label: '당직 운영', sub: '시간 · 보고 · 순찰', keys: ['shiftTimes', 'hqReports', 'patrolRounds'] },
      { label: '순찰 구역 · QR', sub: data.ref.locations.length + '곳', zones: true },
      { label: '알림', sub: '관리자에게 보내기', keys: ['alerts'] },
      { label: '자동 편성 규칙', sub: '간격 · 최대 횟수', keys: ['rosterRules'] },
      { label: '관리자 계정', sub: '관리자 코드', keys: [] },
      { label: '보안 · 기록', sub: '관리자 코드 · 보관 · 작업 기록', keys: ['retentionYears', 'auditLog', 'openPeriod', 'aiDailyCap'] },
      // 연락처 탭에 있던 두 화면을 설정 목록 아래로 옮김 (연락처 보기 데이터를 씀)
      { label: '사진 분류 항목', sub: '현장 사진 AI 분류' + (data.contacts ? ' · ' + (Array.isArray(data.contacts.photoItems) ? data.contacts.photoItems : ((window.AI && AI.photoItemDefaults) || [])).length + '개' : ''), data: 'photo' },
      { label: '유형별 키워드', sub: '통화 · 도우미 AI 분류' + (data.contacts ? ' · ' + (data.contacts.types || []).length + '개' : ''), data: 'kw' },
      // 앱 순찰 지도의 층 평면도를 칸별로 칠함 (자동 배치 없음)
      { label: '순찰 평면도', sub: '층별 칸 칠하기 · 도면 밑그림 · AI 초안', plan: true },
      // QR 찍은 위치(GPS)를 견줄 기준 좌표 · 허용 반경 (판정은 당직 결과 조회에만)
      { label: 'QR 위치 확인', sub: '기준 좌표 · 허용 반경', keys: ['geo'], geo: true },
      // 당직 도우미가 답하지 못한 질문 → 관리자가 질문 · 답을 도우미 자료로 등록
      { label: '도우미 자료', sub: '자주 묻는 질문 · 답하지 못한 질문', data: 'chat' }
    ];
    // 설정 목록 5묶음: 쪽 번호(ui.sec)는 그대로 두고 묶음 안은 탭. 3 자동 편성 규칙은 '당직 편성 › 편성 규칙'(#/rules), 4 관리자 계정은 5에 합침
    var GRPS = [
      { label: '당직 운영', sub: '시간 · 보고 · 순찰 횟수', pages: [0] },
      { label: '순찰', sub: '구역 · QR · 평면도 · 위치 확인', pages: [1, 8, 9], tabs: ['구역 · QR', '평면도 · 안전시설', 'QR 위치 확인'] },
      { label: '알림', sub: '관리자에게 보내기', pages: [2] },
      { label: 'AI 분류', sub: '사진 분류 · 유형별 키워드 · 도우미 자료', pages: [6, 7, 10], tabs: ['사진 분류 항목', '유형별 키워드', '도우미 자료'] },
      { label: '보안 · 기록', sub: '관리자 코드 · 보관 · 작업 기록', pages: [5] }
    ];
    if (ui.sec >= SECS.length) ui.sec = 0;
    if (ui.rulesMode) ui.sec = 3;
    else if (ui.sec === 3) ui.sec = 0;
    else if (ui.sec === 4) ui.sec = 5;
    var sec = SECS[ui.sec];
    var grp = GRPS.filter(function (g) { return g.pages.indexOf(ui.sec) >= 0; })[0];
    var pgTabs = grp && grp.tabs ? '<div class="ad-ptabs ad-settabs" role="tablist" aria-label="' + esc(grp.label) + '">' + grp.pages.map(function (pg, i) {
      return '<button type="button" role="tab" data-sec="' + pg + '" aria-selected="' + (pg === ui.sec) + '">' + esc(grp.tabs[i]) + '</button>';
    }).join('') + '</div>' : '';
    // 사진 분류 항목 · 유형별 키워드: 연락처 데이터를 아직 안 받았으면 받아 와서 다시 그림
    if (sec.data && !data.contacts) {
      frame('settings', '설정', '근무 공간 ' + WS, '', '<p class="ad-loading">불러오는 중…</p>');
      getView('contacts').then(function (r) { data.contacts = r; if (location.hash.indexOf('#/settings') === 0 || !location.hash) screenSettings(); })
        .catch(function (e) { if (e.message !== '401') frame('settings', '설정', '', '', '<p class="ad-err">' + esc(e.message) + '</p>'); });
      return;
    }
    var dirty = (sec.keys || []).some(function (k) { return V[k] !== undefined; });
    function tg(id, label, help, onv) { return '<div class="ad-set"><span><b>' + label + '</b><small>' + help + '</small></span><button type="button" role="switch" class="ad-sw" data-tg="' + id + '" aria-checked="' + !!onv + '" aria-label="' + esc(label) + '"><i></i></button></div>'; }
    function stp(id, label, help, v, unit) { return '<div class="ad-set"><span><b>' + label + '</b><small>' + help + '</small></span><span class="ad-step"><button type="button" data-dec="' + id + '" aria-label="줄이기">−</button><b>' + v + unit + '</b><button type="button" data-inc2="' + id + '" aria-label="늘리기">+</button></span></div>'; }
    function fix(label, help, v) { return '<div class="ad-set"><span><b>' + label + '</b><small>' + help + '</small></span><span class="ad-pill">' + v + '</span></div>'; }
    var body = '';
    if (ui.sec === 0) {
      body = '<p class="ad-muted">정시보고·순찰 횟수는 저장하면 앱 할일·보고서에 바로 쓰입니다. 근무 시간은 본부가 정한 정시보고 시각을 당직마다 나누는 데 씁니다(근무 시간 안의 시각만 그 당직자에게).</p>' +
        KINDS.map(function (kd) { return '<div class="ad-set"><span><b>' + kd + ' 시간</b><small>시작 ~ 끝</small></span><input type="text" class="ad-in" data-time="' + kd + '" value="' + esc(times[kd] || '') + '" aria-label="' + kd + ' 시간" maxlength="20"></div>'; }).join('') +
        stp('hqReports', '정시보고 횟수', (Array.isArray(D.hqReportTimes) && D.hqReportTimes.length ? '본부가 정한 시각(' + D.hqReportTimes.join(', ') + ') 중 근무 시간 안의 시각 수를 쓰고, 안에 드는 시각이 없을 때만 이 횟수' : '본부에 보내는 하루 보고 횟수 (본부가 앱 본부 화면에서 시각을 정하면 근무 시간 안의 시각 수를 씀)'), val('hqReports', D.hqReports), '회') +
        stp('patrolRounds', '순찰 회차', '1회차는 보안점검표 작성 · 2회차부터 특이사항만', val('patrolRounds', D.patrolRounds), '회');
    } else if (ui.sec === 1) {
      var F = ui.zoneForm;
      var zoneFormHtml = function () {
        return '<form class="ad-zform' + (F.id ? ' is-inline' : '') + '" id="zForm" novalidate aria-label="' + (F.id ? '구역 수정' : '새 구역') + '"><h3>' + (F.id ? '구역 수정' : '새 구역') + '</h3>' +
          '<label>구역 이름<input class="ad-in" id="fName" value="' + esc(F.name) + '" placeholder="예: 재활 구역" maxlength="40"></label>' +
          '<label>건물 · 층<input class="ad-in" id="fPlace" value="' + esc(F.place) + '" placeholder="예: 본관 4층" maxlength="40"></label>' +
          '<label>담당 부서<select class="ad-in" id="fDept"><option value="">없음</option>' + data.ref.depts.map(function (d) { return '<option value="' + esc(d.id) + '"' + (d.id === F.deptId ? ' selected' : '') + '>' + esc(d.name) + '</option>'; }).join('') + '</select></label>' +
          '<div class="ad-wide ad-rooms"><div class="ad-rooms-h"><b>점검할 실</b><span class="ad-muted">' + F.rooms.filter(function (r) { return r.name.trim(); }).length + '실 · 보호(통제)구역인 실은 \'보호\', 공사 · 폐쇄로 지금 순찰하지 않는 실은 \'사용 안 함\'을 켜세요</span></div>' +
            F.rooms.map(function (r, i) {
              return '<div class="ad-room' + (r.off ? ' is-off' : '') + '"><span class="num">' + (i + 1) + '</span><input class="ad-in" data-rname="' + i + '" value="' + esc(r.name) + '" aria-label="' + (i + 1) + '번째 실 이름" placeholder="실 이름 (예: 재활치료실)" maxlength="40">' +
                '<button type="button" class="ad-prot" data-rprot="' + i + '" aria-pressed="' + !!r.restricted + '">보호</button>' +
                // 사용 안 함: 순찰 · 보안점검표 · 지도 · QR 인쇄에서 빠짐 (실 id · 지난 기록은 남음)
                '<button type="button" class="ad-prot ad-off" data-roff="' + i + '" aria-pressed="' + !!r.off + '" aria-label="' + (i + 1) + '번째 실 사용 안 함">사용 안 함</button>' +
                '<button type="button" class="ad-btn" data-rdel="' + i + '" aria-label="' + (i + 1) + '번째 실 빼기"' + (F.rooms.length > 1 ? '' : ' disabled') + '>×</button></div>';
            }).join('') +
            '<button type="button" class="ad-btn" id="rAdd"' + (F.rooms.length >= 60 ? ' disabled' : '') + '>+ 실 추가</button></div>' +
          '<p class="ad-err" id="fErr" role="alert"></p><div class="ad-actions"><button type="button" class="ad-btn" id="fCancel">취소</button><button type="submit" class="ad-btn ad-primary">' + (F.id ? '수정 저장' : '등록') + '</button></div></form>';
      };
      body = '<div class="ad-card-h"><p class="ad-muted">구역 ' + data.ref.locations.length + '곳 · 실 ' + data.ref.locations.reduce(function (n, l) { return n + l.rooms.length; }, 0) + '곳' + (function () { var n = data.ref.locations.reduce(function (s, l) { return s + l.rooms.filter(function (r) { return r.off; }).length; }, 0); return n ? '(사용 안 함 ' + n + '곳)' : ''; })() + '. 저장하면 앱 순찰 장소·보안점검표에 반영됩니다. 순찰 지도의 실 배치는 옆 [평면도 · 안전시설] 탭에서 칠합니다. 실 이름을 누르면 그 실 QR 한 장만 열립니다.</p>' +
        '<button type="button" class="ad-btn ad-primary" id="zAdd">+ 구역 등록</button></div>' +
        (F && !F.id ? zoneFormHtml() : '') +
        '<div class="ad-table ad-ztable" role="table" aria-label="순찰 구역"><div class="ad-tr ad-th" role="row"><span>구역</span><span>위치</span><span>실</span><span>보호(통제)구역</span><span>관리</span></div>' +
        data.ref.locations.map(function (l) {
          var prot = l.rooms.filter(function (r) { return r.restricted; }).length;
          var conf = ui.zoneDel === l.id;
          // 실 이름은 칩으로: 한 줄에 들어가는 만큼만 보이고 나머지는 '+N' (누르면 펼침 · 접기)
          var open = !!(ui.roomsOpen || {})[l.id], used = 0, shown = [];
          for (var ri = 0; ri < l.rooms.length; ri++) { var w = l.rooms[ri].name.length * 12 + 18; if (!open && ri > 0 && used + w > 250) break; shown.push(l.rooms[ri]); used += w + 4; }
          var more = l.rooms.length - shown.length;
          // 실 QR 하나씩 보기: 실 이름을 누르면 qr.html?room=실 id (보호 · 사용 안 함 실은 QR이 없어 누를 수 없음)
          //   실 id가 없는 예전 데이터는 qr.html과 같은 규칙(사용 안 함을 뺀 순서)으로 만듭니다.
          var qrIds = {};
          fpRoomsOf(l).filter(function (r) { return !r.off; }).forEach(function (r, k) { qrIds[r.name] = r.id || ('r' + String(l.id).replace(/^loc/, '') + String(k + 1).padStart(2, '0')); });
          return '<div class="ad-tr' + (conf ? ' is-del' : '') + '" role="row"><span><b>' + esc(l.name) + '</b><span class="ad-rchips' + (open ? ' is-open' : '') + '">' +
            shown.map(function (r) {
              var chip = '<i class="' + (r.off ? 'is-off' : r.restricted ? 'is-prot' : '') + '"' + (r.off ? ' title="사용 안 함"' : '') + '>' + esc(r.name) + (r.off ? ' · 사용 안 함' : '') + '</i>';
              var qid = r.id || qrIds[r.name];
              return r.off || r.restricted || !qid ? chip : '<a class="ad-rqr" href="qr.html?room=' + encodeURIComponent(qid) + '" target="_blank" rel="noopener" data-qr="1" title="' + esc(r.name) + ' QR 보기" aria-label="' + esc(r.name) + ' QR 보기">' + chip + '</a>';
            }).join('') +
            (more > 0 || open ? '<button type="button" data-rmore="' + esc(l.id) + '" aria-expanded="' + open + '" aria-label="' + esc(open ? l.name + ' 실 목록 접기' : l.name + ' 나머지 ' + more + '실 보기') + '">' + (open ? '접기' : '+' + more) + '</button>' : '') + '</span></span>' +
            '<span>' + esc(l.place || '') + '</span><span class="num">' + l.rooms.filter(function (r) { return !r.off; }).length + '실' + (l.rooms.length - l.rooms.filter(function (r) { return !r.off; }).length ? '<small class="ad-muted"> (+사용 안 함 ' + (l.rooms.length - l.rooms.filter(function (r) { return !r.off; }).length) + ')</small>' : '') + '</span><span>' + (prot ? prot + '실' : '없음') + '</span>' +
            '<span class="ad-acts">' + (conf ? '<b class="bad">삭제할까요?</b><button type="button" class="ad-btn ad-danger" data-zdel2="' + l.id + '">삭제</button><button type="button" class="ad-btn" data-zcancel="1">취소</button>'
              : '<button type="button" class="ad-btn' + (F && F.id === l.id ? ' ad-primary' : '') + '" data-zedit="' + l.id + '" aria-expanded="' + !!(F && F.id === l.id) + '">' + (F && F.id === l.id ? '저장하고 닫기' : '수정') + '</button><a class="ad-btn" href="qr.html?loc=' + encodeURIComponent(l.id) + '" target="_blank" rel="noopener" data-qr="1">QR</a><button type="button" class="ad-btn" data-zdel="' + l.id + '">삭제</button>') + '</span></div>' +
            // [수정]을 누르면 위에 고정된 폼 대신 그 구역 줄 바로 밑에 수정 창
            (F && F.id === l.id ? zoneFormHtml() : '');
        }).join('') + '</div>' +
        '<div class="ad-set"><span><b>당직실 QR</b><small>2~4회차 순찰 종료용 · 당직실에 붙임</small></span><a class="ad-btn" href="qr.html?loc=office" target="_blank" rel="noopener" data-qr="1">QR 인쇄</a><a class="ad-btn" href="qr.html" target="_blank" rel="noopener" data-qr="1">전체 QR 인쇄</a></div>';
    } else if (ui.sec === 2) {
      // '이상 발생'(이상은 당직자가 담당 연락 · 정시보고로 처리) · '편성 마감'(마감일 개념 없음) · '문자로도 받기'(문자 연동 없음)는 뺌
      body = '<p class="ad-warn">알림 발송은 아직 연결하지 않았습니다. 지금은 설정만 저장합니다.</p>' +
        tg('alerts.swap', '당직 교체 반영', '상대 동의로 근무표가 바뀌면 알림', alerts.swap) +
        tg('alerts.report', '보고서 미저장', '근무 종료 1시간 뒤에도 저장 안 되면 알림', alerts.report);
    } else if (ui.sec === 3) {
      body = '<p class="ad-muted">당직 편성 화면의 \'확인할 것\'이 이 규칙으로 표시됩니다. 자동 편성은 앱과 같은 순번 규칙으로 채웁니다.</p>' +
        stp('rosterRules.gap', '최소 간격', '같은 사람이 다시 서기까지 최소 날짜', rr.gap, '일') + stp('rosterRules.maxN', '1인 월 최대 횟수', '넘으면 확인할 것에 표시', rr.maxN, '회') +
        fix('공휴일 반영', '공휴일은 주말처럼 일직 + 숙직', '항상') + tg('rosterRules.weekSplit', '주말 일직·숙직 다른 사람', '같은 날 두 번 서면 확인할 것에 표시', rr.weekSplit) +
        fix('휴가·출장 자동 제외', '인사 시스템의 휴가·출장일 반영', '연동 전');
    } else if (ui.sec === 4) {
      body = '<p class="ad-warn">관리자 페이지는 관리자 코드(서버 .env의 ADMIN_PASSCODE)를 아는 사람이 들어와 모든 관리 기능을 씁니다. 사람별 로그인·권한 구분은 운영 전환 때 넣습니다.</p>' +
        fix('관리자 코드', '서버 .env 파일로 관리 · 코드와 커밋에 넣지 않음', '설정됨') +
        fix('사람별 관리자 계정', '기관 계정 연동', '운영 전환 과제');
    } else if (ui.sec === 5) {
      body = '<p class="ad-warn">관리자 페이지는 관리자 코드(서버 .env의 ADMIN_PASSCODE)를 아는 사람이 들어와 모든 관리 기능을 씁니다. 사람별 로그인·권한 구분은 운영 전환 때 넣습니다.</p>' +
        fix('관리자 코드', '서버 .env 파일로 관리 · 코드와 커밋에 넣지 않음', '설정됨') +
        fix('사람별 관리자 계정', '기관 계정 연동', '운영 전환 과제') +
        // 앱 열린 기간 · AI 하루 호출 상한 (서버 /api/login · /api/ai가 씀)
        (function () {
          var op = val('openPeriod', { from: '2026-12-09', to: '2026-12-14' }), cap = val('aiDailyCap', 300), cnt = S0.aiCount || {};
          var today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), used = cnt.d === today ? cnt.n || 0 : 0;
          return '<div class="ad-set"><span><b>앱 열린 기간</b><small>이 기간(한국 시간)에는 이름 · 생년월일 로그인만으로 서버 저장 · AI가 열립니다. 그 밖에는 데모 코드가 있어야 합니다. 예시 계정이 로그인 화면에 보이므로 기간을 짧게 두세요.</small></span>' +
            '<span class="ad-period"><input type="date" class="ad-in" data-period="from" value="' + esc(op.from) + '" aria-label="열린 기간 시작"> ~ <input type="date" class="ad-in" data-period="to" value="' + esc(op.to) + '" aria-label="열린 기간 끝"></span></div>' +
            stp('aiDailyCap', 'AI 하루 호출 상한', '오늘 ' + used + '번 사용 · 넘으면 그날은 AI를 부르지 않고 당직자가 직접 입력 (사진 · 통화 · 도우미 · 보고서 · 관리자 AI 모두 셈)', cap, '번');
        })() +
        stp('retentionYears', '당직 기록 보관 기간', '보고서·수정 이력 포함 (저장만 · 자동 삭제는 연결 전)', val('retentionYears', 5), '년') +
        tg('auditLog', '관리자 조회 기록 남기기', '누가 어떤 보고서를 열었는지 기록 (지금은 관리자 코드 단위)', val('auditLog', true)) +
        '<h3 class="ad-h3">최근 관리자 작업 기록</h3><div class="ad-scroll ad-log" id="logBox"><p class="ad-muted">불러오는 중…</p></div>';
    } else if (sec.geo) {
      // QR 위치 확인: 층마다 좌표 하나(그 층 모든 실에 씀) + 떨어진 실만 따로. '지금 위치'는 이 기기의 GPS로 채움
      var gIn = function (key, label, help) {
        var p = geo.pts[key];
        return '<div class="ad-set ad-geo-row"><span><b>' + esc(label) + '</b><small>' + esc(help) + '</small></span>' +
          '<input type="text" class="ad-in" data-geo="' + esc(key) + '" value="' + (p ? esc(p.lat + ', ' + p.lng) : '') + '" placeholder="위도, 경도 (예: 37.566500, 126.978000)" aria-label="' + esc(label) + ' 기준 좌표" inputmode="decimal" maxlength="40">' +
          '<button type="button" class="ad-btn" data-geomap="' + esc(key) + '" data-geolabel="' + esc(label) + '">지도</button>' +
          '<button type="button" class="ad-btn" data-geohere="' + esc(key) + '">지금 위치</button>' +
          '<button type="button" class="ad-btn" data-geodel="' + esc(key) + '"' + (p ? '' : ' disabled') + ' aria-label="' + esc(label) + ' 좌표 지우기">지우기</button></div>';
      };
      body = '<p class="ad-muted">순찰 때 QR을 찍은 순간의 폰 GPS 위치를 아래 기준 좌표와 견줘, 당직 결과 조회의 \'QR 찍은 위치\' 표에 범위 안 · 벗어남 · 판정 어려움을 표시합니다. 층 좌표 하나가 그 층 모든 실에 쓰이고, 떨어진 실만 따로 넣습니다. 당직자 화면에는 보이지 않습니다.</p>' +
        '<div class="ad-geo-scan"><button type="button" class="ad-btn ad-primary" id="geoScan"' + (dirty ? ' disabled' : '') + '>폰으로 QR 찍어 등록</button>' +
          '<span><b>가장 쉬운 방법</b> — 폰으로 이 페이지를 열고 QR을 붙인 자리마다 찍으면, 그 자리 GPS가 그 실 기준 좌표로 바로 저장됩니다. QR을 붙이면서 한 바퀴 돌면 끝납니다.' +
          (dirty ? ' <b class="bad">저장하지 않은 변경을 먼저 저장해 주세요.</b>' : '') + '</span></div>' +
        '<p class="ad-warn">건물 안에서는 GPS 오차가 수십 m라 같은 건물의 층 · 실을 가려내지는 못합니다. 건물 근처에서 찍었는지 보는 참고용입니다. 좌표는 폰으로 QR을 찍어 등록하거나, [지도]에서 QR을 붙인 자리를 누르거나, 지도 앱에서 복사해 붙입니다.</p>' +
        stp('geo.r', '허용 반경', '기준 좌표에서 이 거리 안이면 \'범위 안\' (오차를 빼고도 밖이면 \'벗어남\')', geo.r, 'm') +
        '<p class="ad-err" id="geoErr" role="alert"></p>' +
        data.ref.locations.map(function (l) {
          var rs = fpRoomsOf(l).filter(function (x) { return !x.restricted && !x.off && x.id; });   // 실 id가 있어야 (migrations/0007) · 사용 안 함 실 제외
          var nOwn = rs.filter(function (x) { return geo.pts[x.id]; }).length;
          var open = nOwn > 0 || !!(ui.geoOpen || {})[l.id];
          return '<div class="ad-geo-floor">' + gIn(l.id, l.name, (l.place || '') + ' · 층 기준 (그 층 모든 실)') +
            '<details class="ad-geo-rooms" data-geoopen="' + esc(l.id) + '"' + (open ? ' open' : '') + '><summary>실마다 따로 넣기' + (nOwn ? ' · ' + nOwn + '실' : '') + '</summary>' +
            rs.map(function (x) { return gIn(x.id, x.name, geo.pts[x.id] ? '이 실 좌표' : '비우면 층 좌표를 씀'); }).join('') + '</details></div>';
        }).join('');
    }
    // 사진 분류 항목 · 유형별 키워드: 가운데 표 + 오른쪽 칸 (디자인 GhAdminPhotoItems · GhAdminKeywords)
    var ds = sec.data === 'photo' ? photoSec(data.contacts) : sec.data === 'kw' ? kwSec(data.contacts) : sec.data === 'chat' ? chatSec(data.contacts) : sec.plan ? planSec() : null;
    var actionsHtml = (sec.keys && sec.keys.length ? '<button type="button" class="ad-btn" id="setReset"' + (dirty ? '' : ' disabled') + '>되돌리기</button><button type="button" class="ad-btn ad-primary" id="setSave"' + (dirty ? '' : ' disabled') + '>' + (dirty ? '저장' : '저장됨') + '</button>' : '');
    if (ui.rulesMode) frame('rules', '당직 편성', '자동 편성 규칙 · 자동 편성과 확인할 것에 씀', actionsHtml,
      '<div class="ad-row ad-fill"><section class="ad-card ad-grow"><h2>' + sec.label + '</h2>' + body + '</section></div>');
    else frame('settings', '설정', '근무 공간 ' + WS,
      (sec.keys && sec.keys.length ? '<button type="button" class="ad-btn" id="setReset"' + (dirty ? '' : ' disabled') + '>되돌리기</button><button type="button" class="ad-btn ad-primary" id="setSave"' + (dirty ? '' : ' disabled') + '>' + (dirty ? '저장' : '저장됨') + '</button>' : ''),
      '<div class="ad-row ad-fill"><nav class="ad-col ad-secnav" aria-label="설정 항목">' + GRPS.map(function (g) {
        var on = g === grp, to = on ? ui.sec : g.pages[0];
        return '<button type="button" data-sec="' + to + '" aria-pressed="' + on + '"><b>' + g.label + '</b><small>' + esc(g.sub) + '</small></button>';
      }).join('') + '</nav>' +
      (ds ? '<section class="ad-card ad-grow ad-setmain">' + pgTabs + ds.main + '</section><aside class="ad-col ad-aside ad-setside">' + ds.side + '</aside></div>'
        : '<section class="ad-card ad-grow">' + pgTabs + '<h2>' + sec.label + '</h2>' + body + '</section></div>'));
    if (ds) ds.bind();
    function setV(key, v) { ui.vals[key] = v; screenSettings(); }
    function getPath(path) { var a = path.split('.'); if (a.length === 1) return val(a[0], { aiDailyCap: 300 }[a[0]]); var o = a[0] === 'alerts' ? alerts : a[0] === 'geo' ? geo : rr; return o[a[1]]; }
    function setPath(path, v) {
      var a = path.split('.');
      if (a.length === 1) return setV(a[0], v);
      var base = a[0] === 'alerts' ? Object.assign({}, alerts) : a[0] === 'geo' ? Object.assign({}, geo) : Object.assign({}, rr);
      base[a[1]] = v; setV(a[0], base);
    }
    var LIM = { hqReports: [1, 6], patrolRounds: [1, 6], retentionYears: [1, 10], 'rosterRules.gap': [1, 14], 'rosterRules.maxN': [2, 12], 'geo.r': [10, 1000], aiDailyCap: [50, 2000] };
    var STEP = { 'geo.r': 10, aiDailyCap: 50 };
    on('[data-sec]', 'click', function () {
      if (ui.fp && (ui.fp.dirty || ui.fp.fitDirty) && SECS[ui.sec] && SECS[ui.sec].plan && +this.dataset.sec !== ui.sec && !confirm('저장하지 않은 평면도 변경이 있습니다. 버리고 넘어갈까요?')) return;
      ui.sec = +this.dataset.sec; ui.zoneForm = null; ui.zoneDel = null; ui.pi = null; ui.kw = null; ui.fp = null; screenSettings();
    });
    on('[data-tg]', 'click', function () { setPath(this.dataset.tg, !getPath(this.dataset.tg)); });
    on('[data-dec]', 'click', function () { var k = this.dataset.dec; setPath(k, Math.max(LIM[k][0], getPath(k) - (STEP[k] || 1))); });
    on('[data-inc2]', 'click', function () { var k = this.dataset.inc2; setPath(k, Math.min(LIM[k][1], getPath(k) + (STEP[k] || 1))); });
    // QR 위치 확인: 좌표 칸 · 지금 위치 · 지우기 · 실 목록 펼침 기억
    function setGeoPt(key, p) { var o = { r: geo.r, pts: Object.assign({}, geo.pts) }; if (p) o.pts[key] = p; else delete o.pts[key]; setV('geo', o); }
    on('[data-geo]', 'change', function () {
      var t = this.value.trim(), m = /^(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(t);
      if (!t) { setGeoPt(this.dataset.geo, null); return; }
      var lat = m ? Number(m[1]) : NaN, lng = m ? Number(m[2]) : NaN;
      if (!m || Math.abs(lat) > 90 || Math.abs(lng) > 180) { $('#geoErr').textContent = '좌표는 \'위도, 경도\'로 적어 주세요. 예: 37.566500, 126.978000'; this.focus(); return; }
      setGeoPt(this.dataset.geo, { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 });
    });
    on('[data-geodel]', 'click', function () { setGeoPt(this.dataset.geodel, null); });
    on('[data-geomap]', 'click', function () {
      var key = this.dataset.geomap, start = geo.pts[key];
      if (!start) {   // 실 좌표가 없으면 그 층 좌표에서 시작
        var f = data.ref.locations.filter(function (l) { return fpRoomsOf(l).some(function (x) { return x.id === key; }); })[0];
        if (f && geo.pts[f.id]) start = geo.pts[f.id];
      }
      var names = {};
      data.ref.locations.forEach(function (l) { names[l.id] = l.name; fpRoomsOf(l).forEach(function (x) { if (x.id) names[x.id] = l.name + ' · ' + x.name; }); });
      var others = Object.keys(geo.pts).filter(function (k) { return k !== key; }).map(function (k) { return { lat: geo.pts[k].lat, lng: geo.pts[k].lng, t: names[k] || k }; });
      geoMapPick(this.dataset.geolabel, start, geo.r, others, function (p) { setGeoPt(key, p); toast('지도에서 고른 위치를 넣었습니다. 저장을 눌러야 반영됩니다.'); });
    });
    on('[data-geohere]', 'click', function () {
      var key = this.dataset.geohere, b = this;
      if (!navigator.geolocation) { toast('이 기기에서는 위치를 받을 수 없습니다. 좌표를 직접 적어 주세요.'); return; }
      b.disabled = true; b.textContent = '받는 중…';
      navigator.geolocation.getCurrentPosition(function (pos) {
        var c = pos.coords;
        toast('지금 위치를 넣었습니다 (오차 ' + Math.round(c.accuracy || 0) + 'm). 저장을 눌러야 반영됩니다.');
        setGeoPt(key, { lat: Math.round(c.latitude * 1e6) / 1e6, lng: Math.round(c.longitude * 1e6) / 1e6 });
      }, function (e) {
        b.disabled = false; b.textContent = '지금 위치';
        toast(e && e.code === 1 ? '위치 권한이 없습니다. 브라우저에서 위치를 허용하거나 좌표를 직접 적어 주세요.' : '위치를 받지 못했습니다. 좌표를 직접 적어 주세요.');
      }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
    });
    on('#geoScan', 'click', function () {
      geoScan(function (changed) { if (!changed) return; loadRef().then(function () { toast('폰으로 찍어 등록한 위치를 반영했습니다.'); screenSettings(); }, function () {}); });
    });
    root.querySelectorAll('[data-geoopen]').forEach(function (d) { d.addEventListener('toggle', function () { ui.geoOpen = ui.geoOpen || {}; ui.geoOpen[d.dataset.geoopen] = d.open; }); });
    on('[data-period]', 'change', function () {
      var o = Object.assign({ from: '2026-12-09', to: '2026-12-14' }, val('openPeriod', {})); o[this.dataset.period] = this.value;
      if (!o.from || !o.to || o.from > o.to) { toast('시작 날짜가 끝 날짜보다 늦거나 비었습니다.'); screenSettings(); return; }
      setV('openPeriod', { from: o.from, to: o.to });
    });
    on('[data-time]', 'change', function () { var o = Object.assign({}, times); o[this.dataset.time] = this.value.trim(); setV('shiftTimes', o); });
    on('#setReset', 'click', function () { (sec.keys || []).forEach(function (k) { delete ui.vals[k]; }); screenSettings(); });
    on('#setSave', 'click', function () {
      var values = {};
      (sec.keys || []).forEach(function (k) { if (ui.vals[k] !== undefined) values[k] = ui.vals[k]; });
      save({ op: 'settings', values: values }, sec.label + ' 설정을 저장했습니다.').then(function () { Object.keys(values).forEach(function (k) { delete ui.vals[k]; }); screenSettings(); }, function () {});
    });
    // 순찰 구역
    // QR 인쇄: 지금 관리자 기준 데이터의 구역(새로 만든 구역 포함)을 qr.html에 넘깁니다 (같은 주소의 브라우저 저장소)
    on('[data-qr]', 'click', function () {
      try { localStorage.setItem('dangjikon:qr-locs', JSON.stringify({ at: new Date().toISOString(), locations: data.ref.locations.map(function (l) { return { id: l.id, name: l.name, place: l.place || '', rooms: fpRoomsOf(l).filter(function (r) { return !r.off; }) }; }) })); } catch (e) { /* 저장 못 하면 qr.html이 앱 기준 데이터나 data.js를 씀 */ }
    });
    on('#zAdd', 'click', function () { ui.zoneForm = { id: '', name: '', place: '', deptId: '', rooms: [{ name: '', restricted: false }] }; ui.zoneDel = null; screenSettings(); });
    // 실 줄 편집: 글자는 그때그때 담아 두고(다시 그리지 않음), 추가 · 보호 · 빼기만 다시 그립니다
    function keepForm() { var F = ui.zoneForm; if (!F || !$('#fName')) return; F.name = $('#fName').value; F.place = $('#fPlace').value; F.deptId = $('#fDept').value; }
    on('[data-rname]', 'input', function () { ui.zoneForm.rooms[+this.dataset.rname].name = this.value; });
    on('[data-rprot]', 'click', function () { keepForm(); var r = ui.zoneForm.rooms[+this.dataset.rprot]; r.restricted = !r.restricted; screenSettings(); });
    on('[data-roff]', 'click', function () { keepForm(); var r = ui.zoneForm.rooms[+this.dataset.roff]; r.off = !r.off; screenSettings(); });
    on('[data-rdel]', 'click', function () { keepForm(); ui.zoneForm.rooms.splice(+this.dataset.rdel, 1); screenSettings(); });
    on('#rAdd', 'click', function () { keepForm(); ui.zoneForm.rooms.push({ name: '', restricted: false }); screenSettings(); var ins = root.querySelectorAll('[data-rname]'); if (ins.length) ins[ins.length - 1].focus(); });
    on('[data-rmore]', 'click', function () { ui.roomsOpen = ui.roomsOpen || {}; ui.roomsOpen[this.dataset.rmore] = !ui.roomsOpen[this.dataset.rmore]; screenSettings(); });
    on('[data-zedit]', 'click', function () {
      var l = data.ref.locations.find(function (x) { return x.id === this.dataset.zedit; }, this);
      if (ui.zoneForm && ui.zoneForm.id === l.id) { submitZone(); return; }   // 수정 중에 한 번 더 누르면 저장하고 닫기
      ui.zoneForm = { id: l.id, name: l.name, place: l.place || '', deptId: l.deptId || '', rooms: l.rooms.map(function (r) { return { id: r.id, name: r.name, restricted: !!r.restricted, off: !!r.off }; }) }; ui.zoneDel = null; screenSettings();
    });
    on('#fCancel', 'click', function () { ui.zoneForm = null; screenSettings(); });
    on('#zForm', 'submit', function (e) { e.preventDefault(); submitZone(); });
    function submitZone() {
      keepForm();
      var F = ui.zoneForm; F.name = F.name.trim(); F.place = F.place.trim();
      var rooms = F.rooms.map(function (r) { return Object.assign(r.id ? { id: r.id } : {}, { name: r.name.trim(), restricted: !!r.restricted }, r.off ? { off: true } : {}); }).filter(function (r) { return r.name; });   // 실 id 유지 · 사용 안 함
      var dup = rooms.map(function (r) { return r.name; }).filter(function (n, i, a) { return a.indexOf(n) !== i; })[0];
      if (dup) { $('#fErr').textContent = '같은 실 이름이 두 번 있습니다: ' + dup; return; }
      if (!F.name || !F.place || !rooms.length) { $('#fErr').textContent = '구역 이름, 건물 · 층, 점검할 실을 모두 적어 주세요.'; return; }
      if (!/\d+층/.test(F.place)) { $('#fErr').textContent = '건물 · 층에 층수(예: 4층)를 넣어야 순찰 지도에 보입니다.'; return; }
      save({ op: 'zone', loc: { id: F.id || undefined, name: F.name, place: F.place, deptId: F.deptId || null, rooms: rooms } }, F.name + (F.id ? ' 구역을 수정했습니다.' : ' 구역을 등록했습니다.') + ' 앱 순찰 장소에 1분 안에 반영됩니다.')
        .then(function () { ui.zoneForm = null; screenSettings(); }, function () {});
    }
    on('[data-zdel]', 'click', function () { ui.zoneDel = this.dataset.zdel; ui.zoneForm = null; screenSettings(); });
    on('[data-zcancel]', 'click', function () { ui.zoneDel = null; screenSettings(); });
    on('[data-zdel2]', 'click', function () {
      var l = data.ref.locations.find(function (x) { return x.id === ui.zoneDel; });
      save({ op: 'zoneDelete', id: ui.zoneDel }, (l ? l.name : '구역') + '을(를) 삭제했습니다. 앱 순찰 장소에서 빠집니다.').then(function () { ui.zoneDel = null; screenSettings(); }, function () {});
    });
    if (ui.sec === 5) getView('log').then(function (r) {
      var box = document.getElementById('logBox'); if (!box) return;
      var NAME = { settings: '설정', include: '편성 포함', kinds: '설 수 있는 당직', off: '제외일', month: '편성', zone: '순찰 구역', zoneDelete: '구역 삭제', view: '결과 조회', contact: '원내 연락처', contactDelete: '연락처 삭제', agency: '유관기관', agencyDelete: '기관 삭제', contactCheck: '번호 확인', staffAdd: '대상자 추가', staffRemove: '대상자 삭제', reportResolve: '신고 처리', typeLink: '유형 키워드 · 연락처', typeAdd: '유형 추가', typeDelete: '유형 빼기', photoItems: '사진 분류 항목', floorPlan: '순찰 평면도', floorMarks: '안전시설 표시', floorPlanDefault: '기본 평면도', floorDrawing: '평면도 도면', chatFaq: '도우미 자료', chatMiss: '답하지 못한 질문' };
      box.innerHTML = r.list.length ? r.list.map(function (x) { return '<p><span class="num">' + esc(md(x.at) + ' ' + T(x.at)) + '</span><b>' + esc(NAME[x.action] || x.action) + '</b><span>' + esc(x.detail || '') + '</span></p>'; }).join('') : '<p class="ad-muted">기록이 없습니다.</p>';
    }).catch(function () {});
  }


  // ---------- 화면: 연락처 (원내 연락처 · 유관기관) ----------
  // AI 번호 확인 없이 관리자가 직접 적고 고칩니다. '마지막 작성일' = 마지막으로 저장(또는 확인)한 날(checked_at).
  // 줄마다 · 등록 버튼 옆에 수정 · 삭제. [수정]을 누르면 오른쪽에 수정 창이 열리고(상세 칸은 숨김) 버튼이 '저장하고 닫기'로 바뀝니다.
  // 번호 틀림 신고(당직자가 앱 연락망에서 보냄)는 화면에 자리가 없어 '마지막 작성일' 칸 아래 한 줄과 상세 칸에 작게 남기고, [처리함]으로 닫습니다.
  // 고쳐서 저장해도 그 연락처의 신고는 처리됨이 됩니다(서버). 앱 연락망에는 /api/ref로 1분 안에 반영됩니다.
  // 112 · 119 긴급 신고 번호는 고칠 수도 지울 수도 없습니다(서버에서도 막음).
  var OLD_DAYS = 180;
  function ctState(x, reps) {
    var open = reps.filter(function (r) { return !r.resolvedAt; }).length;
    var days = x.checkedAt ? Math.floor((Date.now() - new Date(x.checkedAt).getTime()) / 864e5) : null;
    return { open: open, days: days, old: !x.emergency && (days === null || days > OLD_DAYS) };
  }
  function ymd(iso) { var d = new Date(iso); return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate()); }
  function screenContacts() {
    var c = ui.ct = ui.ct || { tab: 1, filter: '전체', view: '', sel: '', form: null, delAsk: '' };
    if (c.tab !== 0 && c.tab !== 1) c.tab = 1;
    (data.contacts ? Promise.resolve(data.contacts) : getView('contacts').then(function (r) { data.contacts = r; return r; })).then(function (cd) {
      var tags = cd.tags || [], isC = c.tab === 0, kind = isC ? 'contact' : 'agency';
      function repsOf(k, id) { return (cd.reports || []).filter(function (r) { return r.kind === k && r.target === id; }); }
      var list = (isC ? cd.contacts : cd.agencies).map(function (x) {
        var reps = repsOf(kind, x.id);
        return Object.assign({ kind: kind, reps: reps, st: ctState(x, reps) }, x);
      });
      var nOld = list.filter(function (x) { return x.st.old; }).length, nWrong = list.filter(function (x) { return x.st.open; }).length;
      var rows = list.filter(function (x) {
        if (!isC && c.filter !== '전체' && (x.tags || []).indexOf(c.filter) < 0) return false;
        if (c.view === 'old' && !x.st.old) return false;
        if (c.view === 'wrong' && !x.st.open) return false;
        return true;
      });
      var cur = list.filter(function (x) { return x.id === c.sel; })[0] || null;
      var F = c.form, editing = F && F.id ? F.id : '';
      function nm(x) { return isC ? x.dept + (x.name ? ' · ' + x.name : '') : x.name; }
      function editBtn(x, cls) {
        var on = !!x && editing === x.id;
        return '<button type="button" class="ad-btn ' + (cls || '') + (on ? ' ad-on' : '') + '" data-cedit="' + esc(x ? x.id : '') + '"' + (x && !x.emergency ? ' aria-expanded="' + on + '"' : ' disabled') + '>' + (on ? '저장하고 닫기' : '수정') + '</button>';
      }
      function delBtn(x, cls, longT) {
        var ask = !!x && c.delAsk === x.id;
        return '<button type="button" class="ad-btn ad-del ' + (cls || '') + (ask ? ' is-ask' : '') + '" data-cdel="' + esc(x ? x.id : '') + '"' + (x && !x.emergency ? '' : ' disabled') + '>' + (ask ? (longT ? '한 번 더 누르면 삭제' : '다시 눌러 삭제') : '삭제') + '</button>';
      }
      // 마지막 작성일 = 날짜 · 작성자. 사람별 로그인이 없어 작성자는 '관리자'로 표시합니다(사람별 기록은 운영 전환 과제).
      function atCell(x) {
        var t = x.emergency ? '고정' : (x.checkedAt ? ymd(x.checkedAt) : '기록 없음');
        var sub = x.st.open ? '<small class="bad">번호 틀림 신고 ' + x.st.open + '</small>' : (x.st.old && x.st.days !== null ? '<small class="warn">' + x.st.days + '일 지남</small>' : (x.checkedAt && !x.emergency ? '<small>관리자</small>' : ''));
        return '<span class="num">' + esc(t) + '</span>' + sub;
      }
      var kpi = function (key, label, n, sub) {
        var on = c.view === key;
        return '<button type="button" class="ad-kpi ad-ckpi" data-view="' + key + '" aria-pressed="' + on + '"><span>' + label + '</span><b class="' + (n ? (key === 'wrong' ? 'bad' : 'warn') : 'ok') + '">' + n + '건</b><small>' + sub + '</small></button>';
      };
      var head = isC ? ['부서', '이름 · 업무', '번호', '마지막 작성일', '관리'] : ['기관', '상황', '대표번호', '마지막 작성일', '관리'];
      var table = '<div class="ad-table ad-ctable" role="table" aria-label="' + (isC ? '원내 연락처' : '유관기관') + '"><div class="ad-tr ad-th" role="row">' + head.map(function (h) { return '<span role="columnheader">' + h + '</span>'; }).join('') + '</div>' +
        (rows.length ? rows.map(function (x) {
          var first = isC ? '<b>' + esc(x.dept) + '</b>' : '<b>' + esc(x.name) + '</b>' + (x.descr ? '<small>' + esc(x.descr) + '</small>' : '');
          var second = isC ? esc((x.name || '') + (x.role ? ' · ' + x.role : '')) : esc(x.emergency ? '긴급' : ((x.tags || []).join(' · ') || '—'));
          return '<div class="ad-tr' + (x.id === c.sel ? ' is-sel' : '') + '" role="row" data-crow="' + esc(x.id) + '">' +
            '<button type="button" role="cell" class="ad-cpick" data-sel="' + esc(x.id) + '" aria-pressed="' + (x.id === c.sel) + '">' + first + '</button>' +
            '<span role="cell">' + second + '</span><span role="cell" class="num">' + esc(x.phone || '') + '</span>' +
            '<span role="cell" class="ad-cat">' + atCell(x) + '</span>' +
            '<span role="cell" class="ad-acts">' + editBtn(x) + delBtn(x) + '</span></div>';
        }).join('') : '<p class="ad-muted">' + (c.view ? '이 조건에 맞는 연락처가 없습니다.' : (isC ? '등록된 연락처가 없습니다.' : '이 상황에 등록된 기관이 없습니다.')) + '</p>') + '</div>';
      var side;
      if (F) {
        var fc = F.kind === 'contact';
        side = '<form class="ad-cform" id="ctForm" novalidate><div class="ad-card-h"><h2>' + (F.id ? (fc ? '원내 연락처 수정' : '유관기관 수정') : (fc ? '원내 연락처 등록' : '유관기관 등록')) + '</h2><button type="button" class="ad-x" id="cfClose" aria-label="닫기">×</button></div>' +
          '<label>' + (fc ? '고칠 연락처' : '고칠 기관') + '<select class="ad-in" id="cfPick"><option value="">' + (fc ? '새 연락처 등록' : '새 기관 등록') + '</option>' +
            list.filter(function (x) { return !x.emergency; }).map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === F.id ? ' selected' : '') + '>' + esc(nm(x) + ' · ' + (x.phone || '')) + '</option>'; }).join('') + '</select></label>' +
          (fc
            ? '<label>부서<input class="ad-in" id="cfA" maxlength="40" value="' + esc(F.dept || '') + '" placeholder="예: 시설관리팀"></label>' +
              '<label>이름 · 직급<input class="ad-in" id="cfB" maxlength="40" value="' + esc(F.name || '') + '" placeholder="예: 윤시설"></label>' +
              '<label>업무<input class="ad-in" id="cfC" maxlength="60" value="' + esc(F.role || '') + '" placeholder="예: 시설 담당"></label>' +
              '<label>전화번호<input class="ad-in num" id="cfP" maxlength="20" inputmode="tel" value="' + esc(F.phone || '') + '" placeholder="000-0000-0000"></label>'
            : '<label>기관 이름<input class="ad-in" id="cfA" maxlength="60" value="' + esc(F.name || '') + '" placeholder="예: 시민수도사업소 급수팀"></label>' +
              '<label>대표번호<input class="ad-in num" id="cfP" maxlength="20" inputmode="tel" value="' + esc(F.phone || '') + '" placeholder="000-0000-0000"></label>' +
              '<div class="ad-cf-tags"><span>상황 태그</span><div class="ad-chips">' + tags.map(function (t) {
                return '<button type="button" data-tag="' + esc(t) + '" aria-pressed="' + ((F.tags || []).indexOf(t) >= 0) + '">' + esc(t) + '</button>';
              }).join('') + '</div></div>' +
              '<label>설명 (선택)<input class="ad-in" id="cfC" maxlength="80" value="' + esc(F.descr || '') + '" placeholder="예: 24시간 · 감염병 신고"></label>') +
          '<p class="ad-err" id="cfErr" role="alert"></p>' +
          '<button type="submit" class="ad-btn ad-primary ad-block">' + (F.id ? '저장' : '등록') + '</button>' +
          (F.id ? '<button type="button" class="ad-btn ad-del ad-block' + (c.delAsk === F.id ? ' is-ask' : '') + '" data-cdel="' + esc(F.id) + '">' + (c.delAsk === F.id ? '한 번 더 누르면 삭제' : (fc ? '이 연락처 삭제' : '이 기관 삭제')) + '</button>' : '') +
          '</form>';
      } else if (cur) {
        var openR = cur.reps.filter(function (r) { return !r.resolvedAt; });
        side = '<div class="ad-cside"><div class="ad-card-h"><h2>' + esc(nm(cur)) + '</h2></div>' +
          '<dl class="ad-kv">' + (isC ? '<dt>업무</dt><dd>' + esc(cur.role || '—') + '</dd>' : '<dt>설명</dt><dd>' + esc(cur.descr || '—') + '</dd><dt>상황</dt><dd>' + esc(cur.emergency ? '긴급' : ((cur.tags || []).join(' · ') || '태그 없음')) + '</dd>') +
          '<dt>' + (isC ? '번호' : '대표번호') + '</dt><dd class="num"><b>' + esc(cur.phone || '') + '</b></dd>' +
          '<dt>마지막 작성일</dt><dd>' + (cur.emergency ? '고정' : (cur.checkedAt ? esc(ymd(cur.checkedAt)) + (cur.st.old ? ' (' + cur.st.days + '일 지남)' : '') : '기록 없음')) + '</dd>' +
          (cur.emergency ? '' : '<dt>작성자</dt><dd>' + (cur.checkedAt ? '관리자' : '—') + '</dd>') +
          '<dt>번호 틀림 신고</dt><dd>' + (openR.length ? openR.map(function (r) {
            return '<span class="ad-crep"><span><b>' + esc((r.staffId ? nameOf(r.staffId) || '당직자' : '당직자') + ' · ' + md(r.at) + ' ' + T(r.at)) + '</b>' +
              (r.note ? '<small>“' + esc(r.note) + '”</small>' : '') + (r.phone && r.phone !== cur.phone ? '<small>신고 당시 번호 <span class="num">' + esc(r.phone) + '</span></small>' : '') + '</span>' +
              '<button type="button" class="ad-btn" data-resolve="' + esc(r.id) + '">처리함</button></span>';
          }).join('') : '<span class="ad-muted">없음</span>') + '</dd></dl>' +
          (cur.emergency ? '<p class="ad-muted small">112 · 119 긴급 신고 번호는 고칠 수 없습니다.</p>' :
            '<div class="ad-cacts"><button type="button" class="ad-btn ad-primary" data-cedit="' + esc(cur.id) + '">고치기</button>' + delBtn(cur, '', true) + '</div>') +
          '</div>';
      } else {
        side = '<p class="ad-muted">왼쪽 목록에서 연락처를 고르세요.</p>';
      }
      var dbOk = cd.ready !== false;
      frame('contacts', '연락처', '',
        '<span class="ad-hsel">' + (cur ? '선택: ' + esc(nm(cur)) : '목록에서 ' + (isC ? '연락처를' : '기관을') + ' 고르세요') + '</span>' +
        editBtn(cur) + delBtn(cur, '', true) +
        '<button type="button" class="ad-btn ad-primary" id="cAdd">+ ' + (isC ? '원내 연락처 등록' : '유관기관 등록') + '</button>',
        '<div class="ad-kpis ad-ckpis">' + kpi('old', '오래된 번호 (' + OLD_DAYS + '일)', nOld, '마지막 작성 ' + OLD_DAYS + '일 지남 · 기록 없음') + kpi('wrong', '번호 틀림 신고 (당직자 앱)', nWrong, '당직자가 앱 연락망에서 신고') + '</div>' +
        '<div class="ad-row ad-fill"><section class="ad-card ad-grow"><div class="ad-card-h"><div class="ad-tabs" role="tablist" aria-label="연락처 종류">' +
        [['원내 연락처', cd.contacts.length + '곳'], ['유관기관', cd.agencies.length + '곳']].map(function (t, i) { return '<button type="button" role="tab" data-ctab="' + i + '" aria-selected="' + (i === c.tab) + '">' + t[0] + ' <small>' + t[1] + '</small></button>'; }).join('') + '</div>' +
        (c.view ? '<button type="button" class="ad-btn ad-mini" id="cViewAll">' + (c.view === 'wrong' ? '번호 틀림 신고' : '오래된 번호') + '만 보는 중 ×</button>' : '') +
        // DB 연결 상태: 점 하나 (초록 = 연락처 표 연결됨, 빨강 = 번호 틀림 신고 표 없음 · migrations/0005_contacts.sql 실행 필요)
        '<span class="ad-db" role="status" title="' + (dbOk ? 'DB 연결 정상' : 'DB 표 없음 · migrations/0005_contacts.sql 실행 필요') + '"><i class="' + (dbOk ? 'ok' : 'bad') + '" aria-hidden="true"></i><b>' + (dbOk ? 'DB 연결 정상' : 'DB 표 없음') + '</b></span></div>' +
        (!isC ? '<div class="ad-chips ad-cchips" role="group" aria-label="상황으로 거르기">' + ['전체'].concat(tags).map(function (t) { return '<button type="button" data-filter="' + esc(t) + '" aria-pressed="' + (c.filter === t) + '">' + esc(t) + '</button>'; }).join('') + '</div>' : '') +
        table +
        // 원내(기관번호) 탭은 원래 인사DB를 보기만 하지만 우리는 연동이 없어 관리자가 직접 고칩니다. '정정 요청'은 보낼 곳이 없어 넣지 않음
        (isC ? '<p class="ad-muted small">인사DB 연동은 운영 전환 과제입니다. 지금은 관리자가 직접 적고 고칩니다.</p>' : '') + '</section>' +
        '<section class="ad-card ad-cpanel' + (F ? ' ad-selbox' : '') + '">' + side + '</section></div>');
      function redraw() { screenContacts(); }
      function reload() { data.contacts = null; if (data.summary) getView('summary').then(function (s) { data.summary = s; }).catch(function () {}); redraw(); }
      // 수정 창의 글자를 담아 둡니다 (다시 그려도 적던 내용이 남게)
      function keepCf() {
        var f = c.form; if (!f || !$('#cfA')) return;
        if (f.kind === 'contact') { f.dept = $('#cfA').value; f.name = $('#cfB').value; f.role = $('#cfC').value; }
        else { f.name = $('#cfA').value; f.descr = $('#cfC').value; }
        f.phone = $('#cfP').value;
      }
      function formOf(x) {
        return x.kind === 'contact' ? { kind: 'contact', id: x.id, dept: x.dept, name: x.name, role: x.role, phone: x.phone }
          : { kind: 'agency', id: x.id, name: x.name, descr: x.descr, phone: x.phone, tags: (x.tags || []).slice() };
      }
      function submitCt() {
        keepCf();
        var f = c.form; if (!f) return;
        var fc = f.kind === 'contact';
        var A = String((fc ? f.dept : f.name) || '').trim(), B = fc ? String(f.name || '').trim() : '', C = String((fc ? f.role : f.descr) || '').trim(), P = String(f.phone || '').trim();
        var err = $('#cfErr');
        if (!A || (fc && !B) || !P) { if (err) err.textContent = fc ? '부서, 이름, 전화번호를 넣어 주세요.' : '기관 이름과 대표번호를 넣어 주세요.'; return; }
        if (!/^[0-9][0-9-]{1,19}$/.test(P)) { if (err) err.textContent = '전화번호는 숫자와 - 만 적어 주세요.'; return; }
        var body = fc ? { op: 'contact', contact: { id: f.id || undefined, dept: A, name: B, role: C, phone: P } } : { op: 'agency', agency: { id: f.id || undefined, name: A, descr: C, phone: P, tags: f.tags || [] } };
        save(body, (f.id ? '저장했습니다. 마지막 작성일을 오늘로 바꿨고, ' : '등록했습니다. ') + '앱 연락망에 1분 안에 반영됩니다.').then(function (r) { c.form = null; c.delAsk = ''; c.sel = r.id || f.id; reload(); }, function () {});
      }
      on('[data-ctab]', 'click', function () { c.tab = +this.dataset.ctab; c.sel = ''; c.form = null; c.delAsk = ''; c.filter = '전체'; redraw(); });
      on('[data-view]', 'click', function () { c.view = c.view === this.dataset.view ? '' : this.dataset.view; keepCf(); redraw(); });
      on('#cViewAll', 'click', function () { c.view = ''; keepCf(); redraw(); });
      on('[data-filter]', 'click', function () { c.filter = this.dataset.filter; keepCf(); redraw(); });
      on('[data-sel]', 'click', function () { if (c.form) keepCf(); c.sel = this.dataset.sel; c.delAsk = ''; redraw(); });
      on('[data-crow]', 'click', function (e) { if (e.target.closest('button, a')) return; if (c.form) keepCf(); c.sel = this.dataset.crow; c.delAsk = ''; redraw(); });
      on('#cAdd', 'click', function () { c.form = isC ? { kind: 'contact' } : { kind: 'agency', tags: [] }; c.delAsk = ''; redraw(); var a = $('#cfA'); if (a) a.focus(); });
      on('[data-cedit]', 'click', function () {
        var id = this.dataset.cedit, x = list.filter(function (y) { return y.id === id; })[0];
        if (!x || x.emergency) return;
        if (c.form && c.form.id === id) { submitCt(); return; }   // 수정 중에 한 번 더 누르면 저장하고 닫기
        c.sel = id; c.form = formOf(x); c.delAsk = ''; redraw();
      });
      on('[data-cdel]', 'click', function () {
        var id = this.dataset.cdel, x = list.filter(function (y) { return y.id === id; })[0];
        if (!x || x.emergency) return;
        keepCf();
        if (c.delAsk !== id) {
          c.delAsk = id; redraw();
          setTimeout(function () { if (c.delAsk === id) { c.delAsk = ''; if (location.hash.indexOf('#/contacts') === 0) { keepCf(); redraw(); } } }, 4000);
          return;
        }
        save({ op: x.kind === 'contact' ? 'contactDelete' : 'agencyDelete', id: id }, nm(x) + '을(를) 삭제했습니다. 앱 연락망에서 1분 안에 빠집니다.')
          .then(function () { c.delAsk = ''; if (c.sel === id) c.sel = ''; if (c.form && c.form.id === id) c.form = null; reload(); }, function () { c.delAsk = ''; redraw(); });
      });
      on('#cfClose', 'click', function () { c.form = null; c.delAsk = ''; redraw(); });
      on('#cfPick', 'change', function () {
        var id = this.value, x = list.filter(function (y) { return y.id === id; })[0];
        c.form = x ? formOf(x) : (isC ? { kind: 'contact' } : { kind: 'agency', tags: [] }); c.delAsk = '';
        if (x) c.sel = x.id;
        redraw();
      });
      on('[data-tag]', 'click', function () {
        var t = this.dataset.tag, ts = c.form.tags = c.form.tags || [], i = ts.indexOf(t);
        if (i >= 0) ts.splice(i, 1); else ts.push(t);
        this.setAttribute('aria-pressed', String(i < 0));
      });
      on('#ctForm', 'submit', function (e) { e.preventDefault(); submitCt(); });
      on('[data-resolve]', 'click', function () { save({ op: 'reportResolve', id: this.dataset.resolve }, '번호 틀림 신고를 처리함으로 바꿨습니다.').then(reload, function () {}); });
    }).catch(function (e) { if (e.message !== '401') frame('contacts', '연락처', '', '', '<p class="ad-err">' + esc(e.message) + '</p>'); });
  }

  // ---------- 설정: 사진 분류 항목 · 유형별 키워드 (연락처 탭에서 설정 목록 아래로 옮김) ----------
  // 저장은 그대로 서버 op 'photoItems' · 'typeLink'를 씁니다. 연락처 보기(/api/admin view=contacts)의 데이터를 함께 씁니다.
  // ---------- 설정: 순찰 평면도 (16×20 · 도면 밑그림 · AI 초안) ----------
  // 층마다 고정 격자(가로 16 × 세로 20, 한 칸 약 3m)를 붓으로 칠합니다. 앱 순찰 지도는 칠한 그대로 그립니다(js/floorplan.js).
  // 저장은 층 단위(op floorPlan) · 저장 안 한 층은 기본 평면도(관리자가 정한 floorPlanDefaults → 없으면 js/data.js floorPlans)를 씁니다.
  // 도면(그림)을 올리면 칸 밑에 깔아 따라 칠할 수 있고, 'AI로 초안 칠하기'는 맞춘 도면을 격자와 함께 AI에 한 번 보내 칸 값을 받아 칠합니다.
  //   도면 그림은 관리자 화면에서만 씁니다(서버 floorDrawing:층, 앱에는 안 보냄). AI 초안은 저장 전까지 앱에 반영되지 않습니다.
  var FP_BASE = [['c', '복도'], ['s', '계단'], ['e', '엘리베이터'], ['w', '화장실'], ['.', '빈칸 · 지우기']];
  var FP_FIT0 = { x: 0, y: 0, w: 100, h: 100 };
  function fpEdits() { return (data.ref.settings && data.ref.settings.floorPlanEdits) || {}; }
  function fpDrawings() { return (data.ref.settings && data.ref.settings.floorDrawings) || {}; }
  // 기본 평면도: 관리자가 [이 평면도를 기본으로]로 정한 것 → 없으면 앱에 든 기본값(js/data.js floorPlans). [기본 평면도로]는 이리로 되돌림
  function fpDefaults() { return (data.ref.settings && data.ref.settings.floorPlanDefaults) || {}; }
  function fpBase(k) { return FloorPlan.cells(fpDefaults()[k]) || FloorPlan.cells(D.floorPlans && D.floorPlans[k]); }
  function fpPlan(k) { return FloorPlan.cells(fpEdits()[k]) || fpBase(k); }
  // 안전시설 표시: 저장한 그 층 표시(floorMarks, 빈 목록 = 없음) → 앱 기본값(js/data.js floorMarkDefaults). 칠한 평면도와 따로 저장(op floorMarks)
  var FP_MARK_T = ['exit', 'aed', 'hydrant'];
  function fpMarksSaved() { return (data.ref.settings && data.ref.settings.floorMarks) || {}; }
  function fpMarksOf(k) { var m = fpMarksSaved()[k]; return FloorPlan.marks(m !== undefined ? m : D.floorMarkDefaults && D.floorMarkDefaults[k]); }
  // 층(건물) 목록 = 순찰 구역의 '건물 · 층' (구역 하나 = 층 하나) + 이번에 [+ 층 · 건물 추가]로 연 층(저장하면 구역이 생김)
  function fpFloors() {
    var ks = {};
    data.ref.locations.forEach(function (l) { ks[FloorPlan.floorKey(l.place)] = 1; });
    (ui.fpExtra || []).forEach(function (k) { ks[k] = 1; });
    var out = Object.keys(ks).sort(FloorPlan.floorSort);
    return out.length ? out : ['본관 1층'];
  }
  function fpOpen(f, brush) {
    var dr = fpDrawings()[f];
    ui.fp = { floor: f, grid: (fpPlan(f) || FloorPlan.blank()).map(function (r) { return r.slice(); }), brush: brush || 'c', dirty: false, other: '',
      marks: fpMarksOf(f), mDirty: false, flags: {}, under: true, fitOpen: false, fit: Object.assign({}, (dr && dr.fit) || FP_FIT0), fitDirty: false, ai: '', aiMsg: '' };
    return ui.fp;
  }
  // 도면 그림은 층마다 한 번만 받아 둡니다 (ui.fpImg[층] = data URL · null 없음 · 'loading')
  function fpImgOf(f) {
    ui.fpImg = ui.fpImg || {};
    if (!fpDrawings()[f]) return null;
    if (ui.fpImg[f] === undefined) {
      ui.fpImg[f] = 'loading';
      getView('floorDrawing', '&floor=' + encodeURIComponent(f)).then(function (r) {
        ui.fpImg[f] = r.img || null;
        if (ui.fp && ui.fp.floor === f) screenSettings();
      }, function () { delete ui.fpImg[f]; });
    }
    return ui.fpImg[f];
  }
  // 올린 그림을 기기에서 줄여 JPEG data URL로 (긴 변 1600px부터, 서버 한도 안에 들 때까지 줄임)
  function fpShrink(file) {
    return new Promise(function (res, rej) {
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { rej(new Error('PNG · JPG · WEBP 그림만 올릴 수 있습니다. PDF는 그림으로 저장해 올려 주세요.')); return; }
      var rd = new FileReader();
      rd.onerror = function () { rej(new Error('파일을 읽지 못했습니다')); };
      rd.onload = function () {
        var im = new Image();
        im.onerror = function () { rej(new Error('그림을 열지 못했습니다')); };
        im.onload = function () {
          var side = 1600, q = 0.85, out = '';
          for (var i = 0; i < 8; i++) {
            var sc = Math.min(1, side / Math.max(im.naturalWidth, im.naturalHeight));
            var cv = document.createElement('canvas');
            cv.width = Math.max(1, Math.round(im.naturalWidth * sc)); cv.height = Math.max(1, Math.round(im.naturalHeight * sc));
            var cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(im, 0, 0, cv.width, cv.height);
            out = cv.toDataURL('image/jpeg', q);
            if (out.length <= 950000) { res(out); return; }
            side = Math.round(side * 0.8); q = Math.max(0.6, q - 0.05);
          }
          rej(new Error('그림이 너무 큽니다'));
        };
        im.src = rd.result;
      };
      rd.readAsDataURL(file);
    });
  }
  // 도면대로 순찰 구역 맞추기: 평면도에 칠한 실이 그 층 순찰 구역의 점검 실이 됩니다(보안점검표 · 앱 순찰 실이 따라 바뀜).
  //   기타 실(o:) → 같은 층 구역의 점검 실로 추가. 이름이 같은 실이 이미 있으면 그 실로 연결, 없으면 가장 가까운 점검 실 칸의 구역에 넣음
  //   (그 층에 칠한 점검 실이 없으면 첫 구역, 구역이 없으면 '○층 구역'을 새로 만듦)
  //   구역에는 있는데 평면도에 없는 실은 구역에서 삭제, 실이 하나도 안 남은 구역은 구역째 삭제(기록이 있는 구역은 서버가 막아 남김)
  // 실 고유 id(실 QR)를 지켜서 저장 (평면도로 구역을 바꿔도 남은 실은 같은 id). id 없는 새 실은 서버가 만듦
  function fpRoomsOf(l) { return (l.rooms || []).map(function (r) { return typeof r === 'string' ? { name: r, restricted: false } : Object.assign(r.id ? { id: r.id } : {}, { name: r.name, restricted: !!r.restricted }, r.off ? { off: true } : {}); }); }
  function fpKey(s) { return String(s || '').replace(/[\s·・.,()\[\]-]/g, '').toLowerCase(); }
  function fpZonePlan(k, grid) {
    var zones = data.ref.locations.filter(function (l) { return FloorPlan.floorKey(l.place) === k; });
    var drawn = {}, others = {}, rCells = [], zid = {};
    zones.forEach(function (l) { zid[l.id] = 1; });
    grid.forEach(function (row, y) { row.forEach(function (v, x) {
      var p = FloorPlan.parse(v);
      if (p.kind === 'room' && zid[p.locId]) { drawn[p.locId + '|' + p.room] = 1; rCells.push({ x: x, y: y, locId: p.locId }); }
      else if (p.kind === 'room' || p.kind === 'other') (others[p.name] = others[p.name] || []).push({ x: x, y: y });
    }); });
    var Z = zones.map(function (l) { var rs = fpRoomsOf(l); return { id: l.id, name: l.name, place: l.place || '', deptId: l.deptId || null, before: rs, keep: rs.filter(function (r) { return drawn[l.id + '|' + r.name]; }), add: [] }; });
    // 도면(AI 초안 · 붓)에서 구역 실로 칠했지만 구역 목록에 아직 없는 실 = 새 점검 실
    Object.keys(drawn).forEach(function (key) {
      var i = key.indexOf('|'), z = Z.filter(function (q) { return q.id === key.slice(0, i); })[0], n = key.slice(i + 1);
      if (z && !z.before.some(function (r) { return r.name === n; })) z.add.push({ name: n, restricted: false });
    });
    var map = {}, newZone = null;
    Object.keys(others).forEach(function (n) {
      var same = null;
      Z.forEach(function (z) { z.before.forEach(function (r) { if (!same && fpKey(r.name) === fpKey(n)) same = { z: z, r: r }; }); });
      if (same) { if (same.z.keep.indexOf(same.r) < 0) same.z.keep.push(same.r); map[n] = { z: same.z, name: same.r.name }; return; }
      var best = null, bd = 1e9;
      others[n].forEach(function (c) { rCells.forEach(function (r) { var d = Math.abs(r.x - c.x) + Math.abs(r.y - c.y); if (d < bd && Z.some(function (z) { return z.id === r.locId; })) { bd = d; best = r.locId; } }); });
      var z = best ? Z.filter(function (q) { return q.id === best; })[0] : Z[0];
      if (!z) { newZone = newZone || { id: '', name: k, place: k, deptId: null, before: [], keep: [], add: [], isNew: true }; z = newZone; }
      z.add.push({ name: n, restricted: false }); map[n] = { z: z, name: n };
    });
    Z.forEach(function (z) {
      z.after = z.keep.slice().sort(function (a, b) { return z.before.indexOf(a) - z.before.indexOf(b); }).concat(z.add);
      z.del = z.before.filter(function (r) { return z.after.indexOf(r) < 0; });
    });
    if (newZone) { newZone.after = newZone.add.slice(); newZone.del = []; }
    return { zones: Z, newZone: newZone, map: map };
  }
  // 도면이 기준: AI 초안에서 이름이 적힌 방은 기타 실이 아니라 바로 그 층 구역의 점검 실로 칠함(저장 때 구역에 추가됨).
  // 그 층에 구역이 하나도 없으면 기타 실로 두고, 저장 때 '○층 구역'을 새로 만들어 넣음
  function fpAsRooms(k, grid) {
    var plan = fpZonePlan(k, grid);
    return grid.map(function (row) { return row.map(function (v) {
      var p = FloorPlan.parse(v), m = p.kind === 'other' ? plan.map[p.name] : null;
      return m && m.z.id ? FloorPlan.roomVal(m.z.id, m.name) : v;
    }); });
  }
  function fpOrphansToOther(k, grid) {
    var have = {};
    data.ref.locations.forEach(function (l) { fpRoomsOf(l).forEach(function (r) { have[l.id + '|' + r.name] = 1; }); });
    return grid.map(function (row) { return row.map(function (v) {
      var p = FloorPlan.parse(v);
      return p.kind === 'room' && !have[p.locId + '|' + p.room] ? 'o:' + p.name : v;
    }); });
  }
  function fpZoneMsg(plan) {
    var lines = [];
    plan.zones.concat(plan.newZone ? [plan.newZone] : []).forEach(function (z) {
      if (!z.after.length) { lines.push('· ' + z.name + ': 구역 삭제 (도면에 실이 없음)'); return; }
      if (z.isNew) lines.push('· ' + z.name + ' 새로 만듦');
      if (z.add.length) lines.push('· ' + z.name + ' 실 추가: ' + z.add.map(function (r) { return r.name; }).join(', '));
      if (z.del.length) lines.push('· ' + z.name + ' 실 삭제: ' + z.del.map(function (r) { return r.name; }).join(', '));
    });
    return lines.join('\n');
  }
  function fpZoneApply(k, plan) {
    var notes = [], ids = {};
    function put(z) {
      return api('POST', '', { op: 'zone', loc: { id: z.id || undefined, name: z.name, place: z.place, deptId: z.deptId, rooms: z.after } })
        .then(function (r) { ids[z.name] = z.id || r.id; z.id = z.id || r.id; });
    }
    var steps = [];
    if (plan.newZone) steps.push(function () { plan.newZone.after = plan.newZone.add; return put(plan.newZone); });
    plan.zones.forEach(function (z) {
      if (!z.after.length) steps.push(function () {
        return api('POST', '', { op: 'zoneDelete', id: z.id }).catch(function (e) { if (e.message === '401') throw e; notes.push(z.name + '은(는) 지우지 못해 남겼습니다(' + e.message + ').'); });
      });
      else if (z.add.length || z.del.length) steps.push(function () { return put(z); });
    });
    return steps.reduce(function (p, f) { return p.then(f); }, Promise.resolve()).then(function () {
      var grid = P_gridMap(plan);
      return { grid: grid, notes: notes };
    });
    function P_gridMap(pl) {
      return ui.fp.grid.map(function (row) { return row.map(function (v) {
        var p = FloorPlan.parse(v), m = p.kind === 'other' || (p.kind === 'room' && !pl.zones.some(function (z) { return z.id === p.locId; })) ? pl.map[p.name] : null;
        return m && m.z.id ? FloorPlan.roomVal(m.z.id, m.name) : v;
      }); });
    }
  }
  // AI에 보낼 그림: 맞춘 도면 위에 16 × 20 격자와 열 · 행 번호를 그림 (도면이 격자와 같은 자리여야 칸을 맞게 읽음)
  function fpAiImage(src, fit) {
    return new Promise(function (res, rej) {
      var im = new Image();
      im.onerror = function () { rej(new Error('도면 그림을 열지 못했습니다')); };
      im.onload = function () {
        var C = FloorPlan.COLS, R = FloorPlan.ROWS, S = 40, L = 30, T = 26, cv = document.createElement('canvas');
        cv.width = L + C * S + 4; cv.height = T + R * S + 4;
        var g = cv.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
        g.save(); g.beginPath(); g.rect(L, T, C * S, R * S); g.clip();
        g.drawImage(im, L + fit.x / 100 * C * S, T + fit.y / 100 * R * S, fit.w / 100 * C * S, fit.h / 100 * R * S);
        g.restore();
        g.strokeStyle = 'rgba(220,30,30,.55)'; g.lineWidth = 1;
        for (var x = 0; x <= C; x++) { g.beginPath(); g.moveTo(L + x * S + 0.5, T); g.lineTo(L + x * S + 0.5, T + R * S); g.stroke(); }
        for (var y = 0; y <= R; y++) { g.beginPath(); g.moveTo(L, T + y * S + 0.5); g.lineTo(L + C * S, T + y * S + 0.5); g.stroke(); }
        g.fillStyle = '#c01818'; g.font = 'bold 13px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        for (x = 0; x < C; x++) g.fillText(String(x + 1), L + x * S + S / 2, T / 2);
        for (y = 0; y < R; y++) g.fillText(String(y + 1), L / 2, T + y * S + S / 2);
        res(cv.toDataURL('image/jpeg', 0.85));
      };
      im.src = src;
    });
  }
  function planSec() {
    var floors = fpFloors();
    if (!ui.fp || floors.indexOf(ui.fp.floor) < 0) fpOpen(floors[0]);
    var P = ui.fp, k = P.floor, FL = FloorPlan.floorLabel(k, true);
    var locs = data.ref.locations.filter(function (l) { return FloorPlan.floorKey(l.place) === k; });
    var used = {}; P.grid.forEach(function (row) { row.forEach(function (v) { used[v] = (used[v] || 0) + 1; }); });
    var others = {}; Object.keys(used).forEach(function (v) { if (v.indexOf('o:') === 0) others[v] = 1; });
    var basePlan = fpBase(k);
    if (basePlan) basePlan.forEach(function (row) { row.forEach(function (v) { if (v.indexOf('o:') === 0) others[v] = 1; }); });
    if (P.brush.indexOf('o:') === 0) others[P.brush] = 1;
    var locIdx = {}; data.ref.locations.forEach(function (l, i) { locIdx[l.id] = i % 6; });
    var hasDr = !!fpDrawings()[k], img = hasDr ? fpImgOf(k) : null, showUnder = hasDr && P.under && img && img !== 'loading';
    var aiOn = !!(window.AI_CONFIG || {}).endpoint;
    function deco(v, info) {
      var flag = info.x !== undefined && P.flags[info.x + ',' + info.y] ? ' fp-flag' : '';
      if (info.kind === 'room') {
        var l = data.ref.locations.find(function (x) { return x.id === info.locId; });
        var ok = l && (l.rooms || []).some(function (r) { return r.name === info.room; });
        return ok ? { cls: 'fpa-c' + locIdx[l.id] + flag, sub: l.name.replace(/ 구역$/, '') } : { cls: 'fpa-gone' + flag, sub: '지워진 실' };
      }
      if (info.kind === 'other') return { cls: 'fps-other' + flag, sub: '점검 안 함' };
      return flag ? { cls: flag.trim() } : {};
    }
    function gridHtml() { return FloorPlan.render(P.grid, deco, { editor: true, extra: FloorPlan.marksHtml(P.marks) }); }
    var anyDirty = P.dirty || P.mDirty;
    function underStyle() { return 'left:' + P.fit.x + '%;top:' + P.fit.y + '%;width:' + P.fit.w + '%;height:' + P.fit.h + '%'; }
    function brushBtn(v, label, extra) {
      return '<button type="button" class="ad-fpb' + (P.brush === v ? ' is-on' : '') + (extra || '') + '" data-fpb="' + esc(v) + '" aria-pressed="' + (P.brush === v) + '">' + esc(label) + '</button>';
    }
    function slider(id, label, val, min, max) {
      return '<label class="ad-fpsl"><span>' + label + ' <b id="' + id + 'V">' + val + '%</b></span><input type="range" id="' + id + '" min="' + min + '" max="' + max + '" step="0.5" value="' + val + '"></label>';
    }
    var saved = !!fpEdits()[k];
    // 저장한 평면도가 지금 기본 평면도와 같은지 (같으면 [이 평면도를 기본으로]를 끔)
    var isBase = saved && !!basePlan && JSON.stringify(FloorPlan.cells(fpEdits()[k])) === JSON.stringify(basePlan);
    var flagN = Object.keys(P.flags).length;
    var tools = '<div class="ad-fptools">' +
      '<input type="file" id="fpFile" accept="image/png,image/jpeg,image/webp" hidden>' +
      (hasDr
        ? '<button type="button" class="ad-btn" id="fpUnder" aria-pressed="' + !!P.under + '">밑그림 ' + (P.under ? '보기 ✓' : '숨김') + '</button>' +
          '<button type="button" class="ad-btn" id="fpFit" aria-expanded="' + !!P.fitOpen + '">위치 · 크기 맞추기</button>' +
          '<button type="button" class="ad-btn ad-fpai" id="fpAi"' + (P.ai === 'busy' || !aiOn || img === 'loading' ? ' disabled' : '') + '>' + (P.ai === 'busy' ? '도면 읽는 중…' : 'AI로 초안 칠하기') + '</button>' +
          '<span class="ad-fptools-r"><button type="button" class="ad-link" id="fpUp">도면 바꾸기</button> · <button type="button" class="ad-link" id="fpDel">도면 지우기</button></span>'
        : '<button type="button" class="ad-btn" id="fpUp">도면 올리기</button><span class="ad-muted small">층 도면 그림(PNG · JPG)을 올리면 칸 밑에 깔려 따라 칠하거나 AI 초안을 받을 수 있어요.</span>') +
      '</div>' +
      (hasDr && P.fitOpen ? '<div class="ad-fpfit"><p class="ad-muted small">도면의 건물 바깥벽이 격자 네 모서리에 오도록 맞춰 주세요. AI 초안도 이 맞춤대로 읽습니다.</p>' +
        slider('fpFx', '가로 위치', P.fit.x, -100, 100) + slider('fpFy', '세로 위치', P.fit.y, -100, 100) +
        slider('fpFw', '가로 크기', P.fit.w, 20, 300) + slider('fpFh', '세로 크기', P.fit.h, 20, 300) +
        '<div class="ad-pactions"><button type="button" class="ad-btn" id="fpFit0">처음 크기로</button><button type="button" class="ad-btn ad-primary" id="fpFitSave"' + (P.fitDirty ? '' : ' disabled') + '>맞춤 저장</button></div></div>' : '') +
      (P.aiMsg ? '<p class="' + (P.ai === 'fail' ? 'ad-warn' : 'ad-fpaimsg') + '" role="status">' + esc(P.aiMsg) + (flagN && P.ai === 'done' ? ' 남은 확인 칸 ' + flagN + '곳.' : '') + '</p>' : '') +
      (hasDr && !aiOn ? '<p class="ad-muted small">AI가 연결되어 있지 않아 초안은 쓸 수 없습니다(js/config.js endpoint). 밑그림을 보고 직접 칠해 주세요.</p>' : '');
    var main = '<div class="ad-card-h ad-sech"><h2>순찰 평면도</h2><span class="ad-pill">' + esc(FL) + '</span><span class="ad-muted small">' + (saved ? '관리자가 칠한 평면도' : '기본 평면도') + (anyDirty ? ' · <b class="bad">저장 안 한 변경 있음</b>' : '') + '</span></div>' +
      '<div class="ad-chips ad-fptabs" role="tablist" aria-label="층 · 건물">' + floors.map(function (f) { return '<button type="button" role="tab" data-fpf="' + esc(f) + '" aria-selected="' + (f === k) + '" aria-pressed="' + (f === k) + '">' + esc(FloorPlan.floorLabel(f, true)) + (fpDrawings()[f] ? ' · 도면' : '') + '</button>'; }).join('') +
        '<button type="button" class="ad-fpaddf" id="fpAddFloor">+ 층 · 건물 추가</button><button type="button" class="ad-link ad-fpdelf" id="fpDelFloor">' + esc(FL) + ' 삭제</button></div>' +
      (locs.length ? '' : '<p class="ad-fpaimsg">' + esc(FL) + '은(는) 아직 순찰 구역이 없습니다. 도면을 올리거나 실을 칠한 뒤 저장하면 \'' + esc(FL) + '\' 순찰 구역이 만들어지고 보안점검표 · QR에 나옵니다.</p>') +
      tools +
      '<p class="ad-muted small">오른쪽에서 붓을 고르고 칸을 누르거나 끌어서 칠합니다. 같은 붓으로 칠하고 붙은 칸이 한 방이 되고, 복도에 닿은 벽에 문이 그려집니다. 가로 16 × 세로 20칸(한 칸 약 3m).</p>' +
      '<div class="ad-fpwrap' + (showUnder ? ' has-under' : '') + '" id="fpStage">' +
      (showUnder ? '<div class="ad-fpunder" aria-hidden="true"><img class="fp-under" id="fpUnderImg" alt="" src="' + img + '" style="' + underStyle() + '"></div>' : '') +
      (hasDr && P.under && img === 'loading' ? '<p class="ad-muted small">도면을 불러오는 중…</p>' : '') +
      '<div id="fpEd">' + gridHtml() + '</div></div>';
    var side = '<section class="ad-card"><h2>붓 고르기</h2>' +
      '<div class="ad-fpbs">' + FP_BASE.map(function (b) { return brushBtn(b[0], b[1], ' fpb-' + FloorPlan.parse(b[0]).kind); }).join('') +
        '<button type="button" class="ad-fpb fpb-void ad-fpclear" id="fpClear">전체 지우기</button></div>' +
      '<h3 class="ad-h3">점검 실 <small class="ad-muted">도면에 칠한 실 = 순찰 구역 · 보안점검표의 실</small></h3>' +
      (locs.length ? locs.map(function (l) {
        var names = (l.rooms || []).map(function (r) { return typeof r === 'string' ? r : r.name; }), extra = {};
        Object.keys(used).forEach(function (v) { var p = FloorPlan.parse(v); if (p.kind === 'room' && p.locId === l.id && names.indexOf(p.room) < 0) extra[p.room] = 1; });
        return '<div class="ad-fpgrp"><b>' + esc(l.name) + '</b><div class="ad-fpbs">' + names.map(function (nm) {
          var v = FloorPlan.roomVal(l.id, nm);
          return brushBtn(v, nm + (used[v] ? '' : ' · 도면에 없음(저장 때 삭제)'), ' fpa-c' + locIdx[l.id] + (used[v] ? '' : ' is-miss'));
        }).concat(Object.keys(extra).map(function (nm) {
          return brushBtn(FloorPlan.roomVal(l.id, nm), nm + ' · 새 실(저장 때 추가)', ' fpa-c' + locIdx[l.id] + ' is-new');
        })).join('') + '</div></div>';
      }).join('') : '<p class="ad-muted small">아직 이 층 순찰 구역이 없습니다. 기타 실 붓으로 실을 칠하고 저장하면 \'' + esc(FL) + '\' 구역이 만들어집니다.</p>') +
      '<h3 class="ad-h3">기타 실 <small class="ad-muted">저장하면 가까운 구역의 점검 실로 추가</small></h3>' +
      '<div class="ad-fpbs">' + Object.keys(others).map(function (v) { return brushBtn(v, v.slice(2), ' fps-other'); }).join('') + '</div>' +
      '<div class="ad-kwadd"><input class="ad-in" id="fpOther" maxlength="20" placeholder="이름 넣어 추가 (예: 병실 203)" value="' + esc(P.other) + '"><button type="button" class="ad-btn" id="fpOtherAdd">붓으로</button></div>' +
      '<h3 class="ad-h3">안전시설 표시 <small class="ad-muted">고른 뒤 칸을 누르면 그 자리에 표시 · 앱 순찰 지도에 보임</small></h3>' +
      '<div class="ad-fpbs">' + FP_MARK_T.map(function (t) {
        var n = P.marks.filter(function (m) { return m.t === t; }).length;
        return '<button type="button" class="ad-fpb ad-fpmk' + (P.brush === 'm:' + t ? ' is-on' : '') + '" data-fpb="m:' + t + '" aria-pressed="' + (P.brush === 'm:' + t) + '"><i class="fp-mk fp-mk-' + t + ' is-lg">' + FloorPlan.markIcon(t) + '</i>' + esc(FloorPlan.MARKS[t].name) + (n ? ' <small>' + n + '</small>' : '') + '</button>';
      }).join('') +
        '<button type="button" class="ad-fpb ad-fpmk fpb-void' + (P.brush === 'm:del' ? ' is-on' : '') + '" data-fpb="m:del" aria-pressed="' + (P.brush === 'm:del') + '">표시 지우기</button></div>' +
      '</section>' +
      '<section class="ad-card"><p class="ad-err small" id="fpErr" role="alert"></p>' +
      '<div class="ad-pactions ad-fpact"><button type="button" class="ad-btn" id="fpUndo"' + (anyDirty ? '' : ' disabled') + '>되돌리기</button>' +
      '<button type="button" class="ad-btn" id="fpReset"' + (saved ? '' : ' disabled') + '>기본 평면도로</button><button type="button" class="ad-btn ad-primary" id="fpSave"' + (anyDirty ? '' : ' disabled') + '>저장</button></div>' +
      '<div class="ad-pactions ad-fpact"><button type="button" class="ad-btn" id="fpMakeBase"' + (saved && !P.dirty && !isBase ? '' : ' disabled') + '>이 평면도를 기본으로</button></div>' +
      '<p class="ad-muted small">' + (isBase ? '지금 저장한 평면도가 기본 평면도입니다.' : P.dirty ? '[이 평면도를 기본으로]는 저장한 뒤에 누를 수 있습니다.' : saved ? '[이 평면도를 기본으로]를 누르면 이 평면도가 기본 평면도가 되어, [기본 평면도로]를 눌러도 이 모양으로 돌아옵니다.' : '') + '</p>' +
      '<p class="ad-muted small">저장하면 앱 순찰 지도에 1분 안에 반영됩니다. 저장할 때 도면대로 순찰 구역을 맞출지 묻습니다(칠한 기타 실은 구역의 점검 실로 추가, 평면도에 없는 실 · 구역은 삭제 → 보안점검표도 따라 바뀜). 지도에 칠하지 않은 점검 실도 점검은 됩니다(앱 지도 아래 \'지도에 없는 실\'로 보임). 칸 크기는 실제 넓이가 아닌 가상 배치입니다.' +
      (flagN ? ' 주황 테두리 칸은 AI가 확인을 바란 칸입니다(칠하면 사라짐).' : '') + '</p></section>';
    function paint(x, y) {
      if (P.brush.indexOf('m:') === 0) {   // 안전시설 표시: 한 칸에 하나, 같은 표시를 다시 누르면 그대로
        var t = P.brush.slice(2), i = P.marks.findIndex(function (m) { return m.x === x && m.y === y; });
        if (t === 'del') { if (i < 0) return; P.marks.splice(i, 1); }
        else { if (i >= 0 && P.marks[i].t === t) return; if (i >= 0) P.marks.splice(i, 1); P.marks.push({ t: t, x: x, y: y }); }
        P.mDirty = true;
        var bx = document.getElementById('fpEd'); if (bx) bx.innerHTML = gridHtml();
        return;
      }
      var had = P.flags[x + ',' + y];
      if (P.grid[y][x] === P.brush && !had) return;
      P.grid[y][x] = P.brush; P.dirty = true; delete P.flags[x + ',' + y];
      var box = document.getElementById('fpEd'); if (box) box.innerHTML = gridHtml();
    }
    function bind() {
      on('[data-fpf]', 'click', function () {
        var f = this.dataset.fpf; if (f === P.floor) return;
        if ((P.dirty || P.mDirty || P.fitDirty) && !confirm('저장하지 않은 변경이 있습니다. 버리고 다른 층으로 갈까요?')) return;
        fpOpen(f, P.brush); screenSettings();
      });
      on('[data-fpb]', 'click', function () { P.brush = this.dataset.fpb; screenSettings(); });
      on('#fpOther', 'input', function () { P.other = this.value; });
      on('#fpOtherAdd', 'click', function () {
        var n = String($('#fpOther').value || '').trim().replace(/\|/g, ' ');
        if (!n) { $('#fpErr').textContent = '기타 실 이름을 적어 주세요.'; return; }
        P.brush = 'o:' + n; P.other = ''; screenSettings();
      });
      // 칠하기: 누르고 끌면 지나가는 칸을 칠함 (손가락 · 마우스 공통)
      var box = document.getElementById('fpEd'), down = false;
      function cellAt(e) { var el = document.elementFromPoint(e.clientX, e.clientY); return el && el.closest ? el.closest('#fpEd .fpc') : null; }
      if (box) {
        box.addEventListener('pointerdown', function (e) { var c = cellAt(e); if (!c) return; down = true; e.preventDefault(); paint(+c.dataset.x, +c.dataset.y); });
        box.addEventListener('pointermove', function (e) { if (!down) return; var c = cellAt(e); if (c) paint(+c.dataset.x, +c.dataset.y); });
        function up() { if (down) { down = false; screenSettings(); } }
        box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up); box.addEventListener('pointerleave', up);
        box.style.touchAction = 'none';
      }
      // 도면 올리기 · 바꾸기 · 지우기
      on('#fpUp', 'click', function () { $('#fpFile').click(); });
      on('#fpFile', 'change', function () {
        var f = this.files && this.files[0]; this.value = '';
        if (!f) return;
        fpShrink(f).then(function (url) {
          return save({ op: 'floorDrawing', floor: P.floor, img: url, fit: FP_FIT0 }, FL + ' 도면을 올렸습니다. 바깥벽이 격자 모서리에 오도록 맞춰 주세요.').then(function () {
            ui.fpImg = ui.fpImg || {}; ui.fpImg[P.floor] = url;
            P.under = true; P.fit = Object.assign({}, FP_FIT0); P.fitDirty = false; P.fitOpen = true; P.aiMsg = ''; P.ai = '';
            screenSettings();
          });
        }).catch(function (e) { if (e && e.message !== '401') { var er = $('#fpErr'); if (er) er.textContent = e.message; } });
      });
      on('#fpDel', 'click', function () {
        if (!confirm(FL + ' 도면 그림을 지울까요? 칠한 평면도는 그대로 둡니다.')) return;
        save({ op: 'floorDrawing', floor: P.floor, remove: true }, FL + ' 도면을 지웠습니다.').then(function () {
          if (ui.fpImg) delete ui.fpImg[P.floor];
          P.fitOpen = false; P.fitDirty = false; P.aiMsg = ''; P.flags = {};
          screenSettings();
        }, function () {});
      });
      on('#fpUnder', 'click', function () { P.under = !P.under; screenSettings(); });
      on('#fpFit', 'click', function () { P.fitOpen = !P.fitOpen; screenSettings(); });
      // 맞추기: 끌 때는 그림만 옮기고(다시 그리지 않음), 놓으면 버튼 상태를 갱신
      [['fpFx', 'x'], ['fpFy', 'y'], ['fpFw', 'w'], ['fpFh', 'h']].forEach(function (p) {
        on('#' + p[0], 'input', function () {
          P.fit[p[1]] = Number(this.value); P.fitDirty = true;
          var v = $('#' + p[0] + 'V'); if (v) v.textContent = this.value + '%';
          var im = $('#fpUnderImg'); if (im) im.setAttribute('style', underStyle());
          var sv = $('#fpFitSave'); if (sv) sv.disabled = false;
        });
      });
      on('#fpFit0', 'click', function () { P.fit = Object.assign({}, FP_FIT0); P.fitDirty = true; screenSettings(); });
      on('#fpFitSave', 'click', function () {
        save({ op: 'floorDrawing', floor: P.floor, fit: P.fit }, FL + ' 도면 맞춤을 저장했습니다.').then(function () { P.fitDirty = false; screenSettings(); }, function () {});
      });
      // AI 초안: 맞춘 도면 + 격자 그림과 이 층 점검 실 이름을 보내 20 × 16 칸 값을 받음. 실패하면 칠한 칸은 그대로
      on('#fpAi', 'click', function () {
        var CFG = window.AI_CONFIG || {};
        if (!CFG.endpoint || P.ai === 'busy') return;
        var src = ui.fpImg && ui.fpImg[P.floor];
        if (!src || src === 'loading') return;
        if (!confirm('맞춘 도면을 AI에 한 번 보내 이 층 칸을 새로 칠합니다(호출 비용 발생). 지금 칠한 칸은 초안으로 바뀌고, 저장 전까지 앱에는 반영되지 않습니다. 진행할까요?')) return;
        var rooms = [];
        locs.forEach(function (l) { (l.rooms || []).forEach(function (r) { rooms.push({ locId: l.id, name: typeof r === 'string' ? r : r.name }); }); });
        var f = P.floor;
        P.ai = 'busy'; P.aiMsg = '도면을 AI에 보내 칸을 읽고 있어요. 30초쯤 걸릴 수 있어요.'; screenSettings();
        fpAiImage(src, P.fit).then(function (pic) {
          return fetch(CFG.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-passcode': pass() },
            body: JSON.stringify({ task: 'floorplan', payload: { image: pic, floor: FL, rooms: rooms } }) })
            .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || ('AI 오류 ' + r.status)); return d; }); });
        }).then(function (d) {
          if (!ui.fp || ui.fp.floor !== f) return;
          var g = FloorPlan.cells({ cells: d.cells });
          if (!g) throw new Error('AI 답의 모양이 맞지 않습니다');
          var fl = {}; (d.unsure || []).forEach(function (u) { fl[u] = 1; });
          P.grid = fpAsRooms(f, g); P.flags = fl; P.dirty = true; P.ai = 'done';
          P.aiMsg = 'AI 초안을 칠했습니다. 도면에 적힌 실은 점검 실로 칠했고, 저장하면 순찰 구역 · 보안점검표가 도면대로 바뀝니다(도면에 없는 실은 삭제). 주황 테두리 칸을 확인하고 고친 뒤 저장해 주세요.' + (d.note ? ' (AI 메모: ' + d.note + ')' : '');
          screenSettings();
        }).catch(function (e) {
          if (!ui.fp || ui.fp.floor !== f) return;
          P.ai = 'fail'; P.aiMsg = 'AI 초안을 받지 못했습니다(' + e.message + '). 칠한 칸은 그대로입니다. 밑그림을 보고 직접 칠하거나 잠시 뒤 다시 시도하세요.';
          screenSettings();
        });
      });
      on('#fpUndo', 'click', function () { fpOpen(P.floor, P.brush); screenSettings(); });
      // 층 · 건물 추가: 이름만 정해 탭을 열고, 칠하고 저장하면 그 이름의 순찰 구역이 생김
      on('#fpAddFloor', 'click', function () {
        if ((P.dirty || P.mDirty) && !confirm('저장하지 않은 변경이 있습니다. 버리고 다른 층을 열까요?')) return;
        var n = prompt('추가할 층 · 건물 이름을 적어 주세요 (예: 본관 4층, 별관 2층, 주차동)', '');
        if (n === null) return;
        n = String(n).replace(/\|/g, ' ').trim().replace(/\s+/g, ' ');
        if (!n) return;
        if (n.length > 20) { alert('이름은 20자까지입니다.'); return; }
        ui.fpExtra = ui.fpExtra || [];
        if (fpFloors().indexOf(n) < 0) ui.fpExtra.push(n);
        fpOpen(n); screenSettings();
      });
      // 층 · 건물 삭제: 그 층 순찰 구역(실 · 보안점검표 · QR) · 칠한 평면도 · 도면 그림을 지움
      on('#fpDelFloor', 'click', function () {
        var zs = data.ref.locations.filter(function (l) { return FloorPlan.floorKey(l.place) === k; });
        if (!confirm(FL + '을(를) 삭제할까요?\n\n' + (zs.length ? '· 순찰 구역: ' + zs.map(function (l) { return l.name + '(실 ' + fpRoomsOf(l).length + '곳)'; }).join(', ') + ' — 보안점검표 · QR에서 빠집니다\n' : '') +
          (fpEdits()[k] ? '· 칠한 평면도\n' : '') + (fpMarksSaved()[k] ? '· 안전시설 표시\n' : '') + (fpDrawings()[k] ? '· 도면 그림\n' : '') + '\n되돌릴 수 없습니다.')) return;
        var notes = [], steps = zs.map(function (l) { return function () {
          return api('POST', '', { op: 'zoneDelete', id: l.id }).catch(function (e) { if (e.message === '401') throw e; notes.push(l.name + ': ' + e.message); });
        }; });
        if (fpEdits()[k]) steps.push(function () { return api('POST', '', { op: 'floorPlan', floor: k, reset: true }); });
        if (fpDefaults()[k]) steps.push(function () { return api('POST', '', { op: 'floorPlanDefault', floor: k, clear: true }); });
        if (fpDrawings()[k]) steps.push(function () { return api('POST', '', { op: 'floorDrawing', floor: k, remove: true }); });
        if (fpMarksSaved()[k]) steps.push(function () { return api('POST', '', { op: 'floorMarks', floor: k, remove: true }); });
        steps.reduce(function (p, f) { return p.then(f); }, Promise.resolve()).then(function () {
          ui.fpExtra = (ui.fpExtra || []).filter(function (x) { return x !== k; });
          if (ui.fpImg) delete ui.fpImg[k];
          return loadRef();
        }).then(function () {
          toast(notes.length ? FL + '의 일부를 지우지 못했습니다(' + notes.join(' · ') + ').' : FL + '을(를) 삭제했습니다. 앱 순찰 지도 · 보안점검표에서 1분 안에 빠집니다.');
          ui.fp = null; screenSettings();
        }, function (e) { if (e && e.message !== '401') toast('삭제하지 못했습니다: ' + e.message); });
      });
      // 전체 지우기: 이 층 칸을 모두 빈칸으로 (저장 전까지 앱에는 그대로, [되돌리기]로 취소)
      on('#fpClear', 'click', function () {
        if (!confirm(FL + ' 평면도의 칸을 모두 빈칸으로 지울까요? 저장하기 전에는 [되돌리기]로 되살릴 수 있습니다.')) return;
        P.grid = FloorPlan.blank().map(function (r) { return r.slice(); }); P.flags = {}; P.dirty = true; P.brush = '.';
        screenSettings();
      });
      on('#fpReset', 'click', function () {
        if (!confirm(FL + ' 평면도를 기본값으로 되돌릴까요? 칠한 내용이 지워집니다.')) return;
        save({ op: 'floorPlan', floor: P.floor, reset: true }, FL + ' 평면도를 기본값으로 되돌렸습니다.').then(function () { fpOpen(P.floor, P.brush); screenSettings(); }, function () {});
      });
      on('#fpMakeBase', 'click', function () {
        if (!confirm(FL + '의 지금 저장한 평면도를 기본 평면도로 정할까요?\n앞으로 [기본 평면도로]를 누르면 이 모양으로 돌아옵니다.')) return;
        save({ op: 'floorPlanDefault', floor: P.floor }, FL + ' 기본 평면도를 지금 평면도로 바꿨습니다.').then(function () { screenSettings(); }, function () {});
      });
      on('#fpSave', 'click', function () {
        var keepV = { under: P.under, fitOpen: P.fitOpen };
        function saveMarks() {
          return save({ op: 'floorMarks', floor: P.floor, marks: P.marks }, FL + ' 안전시설 표시를 저장했습니다(' + (P.marks.length ? P.marks.length + '개' : '표시 없음') + '). 앱에 1분 안에 반영됩니다.');
        }
        // 칸은 그대로고 표시만 바꿨으면 표시만 저장
        if (!P.dirty) {
          var b0 = $('#fpSave'); if (b0) b0.disabled = true;
          saveMarks().then(function () { fpOpen(P.floor, P.brush); Object.assign(ui.fp, keepV); screenSettings(); }, function (e) { if (b0) b0.disabled = false; var er0 = $('#fpErr'); if (er0 && e && e.message !== '401') er0.textContent = '저장하지 못했습니다: ' + e.message; });
          return;
        }
        var mChanged = P.mDirty;
        var plan = fpZonePlan(P.floor, P.grid), msg = fpZoneMsg(plan);
        var sync = msg && confirm('도면(칠한 평면도)대로 순찰 구역도 바꿀까요? 보안점검표 · 앱 순찰 실이 함께 바뀝니다.\n\n' + msg + '\n\n[취소]를 누르면 평면도만 저장합니다.');
        var btn = $('#fpSave'); if (btn) btn.disabled = true;
        (sync ? fpZoneApply(P.floor, plan) : Promise.resolve({ grid: fpOrphansToOther(P.floor, P.grid), notes: [] })).then(function (r) {
          return save({ op: 'floorPlan', floor: P.floor, cells: r.grid }, FL + ' 평면도를 저장했습니다' + (sync ? '(순찰 구역도 도면대로 바꿈)' : '') + '. 앱에 1분 안에 반영됩니다.' + (r.notes.length ? ' ' + r.notes.join(' ') : ''));
        }).then(function () { if (mChanged) return saveMarks(); }).then(function () { var keep = { under: P.under, fitOpen: P.fitOpen }; fpOpen(P.floor, sync && P.brush.indexOf('o:') === 0 ? 'c' : P.brush); Object.assign(ui.fp, keep); screenSettings(); },
          function (e) { if (btn) btn.disabled = false; if (sync) loadRef().then(function () { screenSettings(); var er2 = $('#fpErr'); if (er2 && e && e.message !== '401') er2.textContent = '저장하지 못했습니다: ' + e.message + ' (바뀐 구역은 순찰 구역 · QR에서 확인해 주세요)'; }); var er = $('#fpErr'); if (er && e && e.message !== '401') er.textContent = '저장하지 못했습니다: ' + e.message; });
      });
    }
    return { main: main, side: side, bind: bind };
  }
  function photoSec(cd) {
    var ptypes = cd.types || D.issueTypes || [], MAXP = 20;
    var saved = Array.isArray(cd.photoItems) ? cd.photoItems : ((window.AI && AI.photoItemDefaults) || []);
    if (!ui.pi) ui.pi = saved.map(function (x) { return { name: x.name, type: x.type, check: x.check || '' }; });
    var ckCols = D.commonItems || [];   // 보안점검표 칸
    var P = ui.pi;
    var opt = function (list, v) { return list.map(function (t) { return '<option' + (t === v ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join(''); };
    var main = '<div class="ad-card-h ad-sech"><h2>사진 분류 항목</h2><span class="ad-pill">' + P.length + '개</span><span class="ad-muted small">현장 사진을 볼 때 AI가 고르는 목록</span></div>' +
      '<div class="ad-table ad-ptable" role="table" aria-label="사진 분류 항목">' +
      (P.length ? '<div class="ad-tr ad-th" role="row"><span role="columnheader">항목 이름</span><span role="columnheader">유형</span><span role="columnheader">보안점검표 칸</span><span></span></div>' + P.map(function (x, i) {
        return '<div class="ad-tr" role="row"><span role="cell"><input class="ad-in" data-pin="' + i + '" maxlength="20" value="' + esc(x.name) + '" placeholder="예: 캐비닛 미시정" aria-label="' + (i + 1) + '번 항목 이름"></span>' +
          '<span role="cell"><select class="ad-in" data-pty="' + i + '" aria-label="' + (i + 1) + '번 유형">' + opt(ptypes, x.type) + '</select></span>' +
          '<span role="cell"><select class="ad-in" data-pck="' + i + '" aria-label="' + (i + 1) + '번 보안점검표 칸"><option value=""' + (x.check ? '' : ' selected') + '>—</option>' +
            ckCols.map(function (c) { return '<option value="' + esc(c) + '"' + (c === x.check ? ' selected' : '') + '>' + esc(c.replace(/ /g, '')) + '</option>'; }).join('') + '</select></span>' +
          '<button type="button" role="cell" class="ad-btn" data-pdel="' + i + '" aria-label="' + esc(x.name || (i + 1) + '번 항목') + ' 빼기">빼기</button></div>';
      }).join('') : '<p class="ad-muted">항목이 없습니다. 항목이 없으면 AI가 이상 유형만 고릅니다.</p>') + '</div>';
    var ex = P.filter(function (x) { return String(x.name || '').trim(); })[0];
    var side = '<section class="ad-card"><h2>이 목록은 어떻게 쓰이나요</h2>' +
      '<p class="ad-muted small">현장 사진을 분석할 때 이 목록을 함께 보내고, AI는 이 중 하나(맞는 게 없으면 ‘해당 없음’)를 고른 뒤 핵심 요약을 한 줄로 씁니다. 키워드는 사진에 보내지 않습니다.</p>' +
      '<p class="ad-muted small">고른 항목의 유형으로 대응 절차 · 담당 연락처가 연결됩니다. 최종 판단은 당직자가 합니다.</p>' +
      '<p class="ad-muted small"><b>보안점검표 칸</b>: 1회차 보안점검에서 실을 [이상]으로 찍으면 칸이 정해진 항목 중에서 AI가 고르고, 그 항목의 칸(예: 문단속상태)이 보안점검표에 ‘불량’으로 들어갑니다. 나머지 칸은 ‘정상’입니다. 칸이 정해진 항목이 없으면 AI가 보안점검표 칸 5개 중에서 바로 고릅니다.</p>' +
      '<p class="ad-muted small">항목은 ' + MAXP + '개까지, 이름은 20자까지입니다. 이름이 비슷한 항목이 많으면 AI가 헷갈릴 수 있습니다. ' + (Array.isArray(cd.photoItems) ? '지금은 관리자 지정 목록입니다.' : '지금은 기본 목록입니다.') + '</p>' +
      '<p class="ad-err small" id="piErr" role="alert"></p>' +
      '<div class="ad-pactions"><button type="button" class="ad-btn" id="piAdd"' + (P.length >= MAXP ? ' disabled' : '') + '>+ 항목 추가</button>' +
      '<button type="button" class="ad-btn" id="piReset">기본 목록으로</button><button type="button" class="ad-btn ad-primary" id="piSave">저장</button></div>' +
      '<p class="ad-muted small">저장하면 앱에 1분 안에 반영됩니다.</p></section>' +
      (ex ? '<section class="ad-card ad-piex"><h2>앱에 보이는 모습 (예)</h2><span class="ad-aitag">AI 권장</span><b>' + esc(ex.name) + '</b><span>유형 ' + esc(ex.type) + '</span><span class="ad-muted small">그 아래에 AI가 쓴 핵심 요약 한 줄</span></section>' : '');
    function bind() {
      on('[data-pin]', 'input', function () { ui.pi[+this.dataset.pin].name = this.value; $('#piErr').textContent = ''; });
      on('[data-pty]', 'change', function () { ui.pi[+this.dataset.pty].type = this.value; });
      on('[data-pck]', 'change', function () { ui.pi[+this.dataset.pck].check = this.value; });
      on('[data-pdel]', 'click', function () { ui.pi.splice(+this.dataset.pdel, 1); screenSettings(); });
      on('#piAdd', 'click', function () {
        if (ui.pi.length >= MAXP) return;
        ui.pi.push({ name: '', type: '보안·출입', check: '' }); screenSettings();
        var ins = root.querySelectorAll('[data-pin]'); if (ins.length) ins[ins.length - 1].focus();   // 다시 그린 뒤 새 칸으로
      });
      on('#piReset', 'click', function () {
        save({ op: 'photoItems', reset: true }, '사진 분류 항목을 기본 목록으로 되돌렸습니다.').then(function () { data.contacts = null; ui.pi = null; screenSettings(); }, function () {});
      });
      on('#piSave', 'click', function () {
        var items = ui.pi.map(function (x) { var o = { name: String(x.name || '').trim(), type: x.type }; if (x.check) o.check = x.check; return o; });
        var names = items.map(function (x) { return x.name; });
        var bad = items.filter(function (x) { return !x.name; }).length ? '이름이 빈 항목이 있습니다. 적거나 빼 주세요.'
          : names.some(function (n, i) { return names.indexOf(n) !== i; }) ? '같은 이름의 항목이 있습니다.'
          : names.indexOf('해당 없음') >= 0 ? '‘해당 없음’은 AI가 맞는 항목이 없을 때 쓰므로 이름으로 쓸 수 없습니다.' : '';
        if (bad) { $('#piErr').textContent = bad; return; }
        save({ op: 'photoItems', items: items }, '사진 분류 항목 ' + items.length + '개를 저장했습니다. 앱에 1분 안에 반영됩니다.').then(function () { data.contacts = null; ui.pi = null; screenSettings(); }, function () {});
      });
    }
    return { main: main, side: side, bind: bind };
  }
  // 도우미 자료: 답하지 못한 질문(서버가 모음, 많이 물은 순) → [자료로 추가] → 질문 · 답 저장. 앱 도우미는 AI가 질문에 맞는 자료를 고르면 이 답을 그대로 보여 줌
  function chatSec(cd) {
    var MAXF = 50;
    if (!ui.cf) ui.cf = { items: (cd.chatFaq || []).map(function (x) { return { q: x.q, a: x.a }; }), resolved: [] };
    var F = ui.cf, aiOn = !!(window.AI_CONFIG || {}).endpoint;
    var misses = (cd.chatMisses || []).filter(function (m) { return m && m.q && F.resolved.indexOf(m.q) < 0; })
      .sort(function (a, b) { return (b.n || 1) - (a.n || 1) || String(b.at).localeCompare(String(a.at)); });
    var dt = function (iso) { var d = new Date(iso); return isNaN(d) ? '' : (d.getMonth() + 1) + '.' + d.getDate(); };
    var main = '<div class="ad-card-h ad-sech"><h2>답하지 못한 질문</h2><span class="ad-pill">' + misses.length + '개</span><span class="ad-muted small">당직 도우미가 등록 자료에서 찾지 못한 질문 · 많이 물은 순</span></div>' +
      (misses.length ? '<ul class="ad-misses">' + misses.map(function (m, i) {
        return '<li><span><b>' + esc(m.q) + '</b><small>' + (m.n || 1) + '회 · 마지막 ' + dt(m.at) + '</small></span>' +
          '<span class="ad-pactions"><button type="button" class="ad-btn" data-cfai="' + i + '"' + (aiOn ? '' : ' disabled title="AI가 꺼져 있습니다"') + '>AI 초안</button><button type="button" class="ad-btn" data-cfadd="' + i + '">자료로 추가</button><button type="button" class="ad-btn" data-cfdel="' + i + '">지우기</button></span></li>';
      }).join('') + '</ul>' : '<p class="ad-muted">답하지 못한 질문이 없습니다.</p>') +
      '<div class="ad-card-h ad-sech ad-faqh"><h2>도우미 자료</h2><span class="ad-pill">' + F.items.length + '개</span></div>' +
      (F.items.length ? F.items.map(function (x, i) {
        return '<div class="ad-faq"><label>질문<input class="ad-in" data-cfq="' + i + '" maxlength="100" value="' + esc(x.q) + '" placeholder="예: 주차장 열쇠 위치"></label>' +
          '<label>답<textarea class="ad-in" data-cfa="' + i + '" maxlength="500" rows="' + Math.min(8, Math.max(2, String(x.a || '').split('\n').length + 1)) + '" placeholder="' + (x.busy ? 'AI가 초안을 쓰고 있어요…' : '예: 당직실 키박스 3번 칸. 쓰고 나면 대장에 적기') + '"' + (x.busy ? ' disabled' : '') + '>' + esc(x.a) + '</textarea></label>' +
          '<span class="ad-pactions"><button type="button" class="ad-btn" data-cfdraft="' + i + '"' + (aiOn && !x.busy ? '' : ' disabled') + ' aria-label="' + (i + 1) + '번 자료 AI 초안">AI 초안</button><button type="button" class="ad-btn" data-cfrm="' + i + '" aria-label="' + (i + 1) + '번 자료 빼기">빼기</button></span>' +
          (x.err ? '<p class="ad-err small ad-faqnote">' + esc(x.err) + '</p>' : '') +
          (x.check && x.check.length ? '<p class="ad-faqnote small"><b>AI 초안입니다. 확인하고 고친 뒤 저장하세요.</b>' + (String(x.a || '').indexOf('[확인 필요') >= 0 ? ' [확인 필요] 칸을 채워야 저장됩니다.' : '') + '<br>확인할 것: ' + x.check.map(esc).join(' · ') + '</p>' : '') + '</div>';
      }).join('') : '<p class="ad-muted">등록된 자료가 없습니다.</p>');
    var side = '<section class="ad-card"><h2>이 자료는 어떻게 쓰이나요</h2>' +
      '<p class="ad-muted small">당직자가 도우미에게 물으면 AI가 질문에 맞는 자료를 <b>고르기만</b> 하고, 화면에는 여기 적은 답을 그대로 보여 줍니다. AI가 답을 새로 지어내지 않습니다.</p>' +
      '<p class="ad-muted small">등록 절차 · 연락처 · 할 일 · 이 자료 어디에도 맞지 않는 질문은 [답하지 못한 질문]에 모입니다. 자주 묻는 것부터 [자료로 추가]하세요.</p>' +
      '<p class="ad-muted small"><b>[AI 초안]</b>은 등록 절차 · 부서 · 기존 자료와 일반 당직 조치로 답 초안을 써 줍니다(호출 비용 발생). 이 건물만의 위치 · 버튼 이름 · 번호는 지어내지 않고 <b>[확인 필요: …]</b>로 비워 두니, 채우고 고쳐서 저장해야 당직자에게 보입니다.</p>' +
      '<p class="ad-muted small">질문 글은 그대로 서버에 남습니다. 환자 이름 같은 개인정보가 들어 있으면 [지우기]로 지워 주세요.</p>' +
      '<p class="ad-err small" id="cfErr" role="alert"></p>' +
      '<div class="ad-pactions"><button type="button" class="ad-btn" id="cfNew"' + (F.items.length >= MAXF ? ' disabled' : '') + '>+ 자료 추가</button><button type="button" class="ad-btn ad-primary" id="cfSave">저장</button></div>' +
      '<p class="ad-muted small">자료는 ' + MAXF + '개까지, 질문 100자 · 답 500자까지입니다. 저장하면 앱에 1분 안에 반영됩니다.</p></section>';
    function bind() {
      on('[data-cfq]', 'input', function () { F.items[+this.dataset.cfq].q = this.value; $('#cfErr').textContent = ''; });
      on('[data-cfa]', 'input', function () { F.items[+this.dataset.cfa].a = this.value; $('#cfErr').textContent = ''; });
      on('[data-cfrm]', 'click', function () { F.items.splice(+this.dataset.cfrm, 1); screenSettings(); });
      // AI 초안: 답 칸을 AI 초안으로 채움(저장 전까지 앱에 안 보임). 화면을 옮겨도 결과는 그 자료에 들어감
      function draft(x) {
        if (!x.q.trim()) { $('#cfErr').textContent = '질문을 먼저 적어 주세요.'; return; }
        var pr = cd.procedures || [], ct = cd.contacts || [];
        var dept = function (id) { var k = ct.filter(function (c) { return c.id === id; })[0]; return k ? k.dept : ''; };
        var payload = {
          ws: WS, question: x.q.trim().slice(0, 100),
          procs: pr.filter(function (p) { return Array.isArray(p.steps) && p.steps.length; }).slice(0, 12).map(function (p) { return { type: p.type, steps: p.steps.slice(0, 8), dept: dept(p.deptId) }; }),
          depts: ct.map(function (c) { return c.dept; }).filter(function (d, i, a) { return d && a.indexOf(d) === i; }).slice(0, 60),
          faq: F.items.filter(function (y) { return y !== x && y.q && y.a && !y.busy; }).slice(0, 50).map(function (y) { return { q: String(y.q).trim().slice(0, 100), a: String(y.a).trim().slice(0, 500) }; })
        };
        x.busy = true; x.err = ''; x.check = null; screenSettings();
        fetch((window.AI_CONFIG || {}).endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-passcode': pass() }, body: JSON.stringify({ task: 'faqDraft', payload: payload }) })
          .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || ('AI 오류 ' + r.status)); return d; }); })
          .then(function (d) {
            if (!d || !d.answer) throw new Error('빈 답');
            x.a = d.answer; x.check = d.check && d.check.length ? d.check : ['내용이 이 병원에 맞는지'];
          })
          .catch(function (e) { x.err = 'AI 초안을 받지 못했습니다(' + e.message + '). 답을 직접 적어 주세요.'; })
          .then(function () { x.busy = false; if (ui.cf === F && root.querySelector('#cfSave')) screenSettings(); });
      }
      on('[data-cfdraft]', 'click', function () {
        var x = F.items[+this.dataset.cfdraft];
        if (String(x.a || '').trim() && !confirm('적어 둔 답을 AI 초안으로 바꿉니다. 진행할까요?')) return;
        draft(x);
      });
      on('[data-cfai]', 'click', function () {
        if (F.items.length >= MAXF) { $('#cfErr').textContent = '자료는 ' + MAXF + '개까지입니다.'; return; }
        var m = misses[+this.dataset.cfai], x = { q: m.q, a: '' };
        F.items.push(x); F.resolved.push(m.q); draft(x);
        toast('AI 초안을 아래 도우미 자료에 넣습니다. 확인하고 고친 뒤 [저장]하세요.');
      });
      on('#cfNew', 'click', function () {
        if (F.items.length >= MAXF) return;
        F.items.push({ q: '', a: '' }); screenSettings();
        var ins = root.querySelectorAll('[data-cfq]'); if (ins.length) ins[ins.length - 1].focus();
      });
      on('[data-cfadd]', 'click', function () {
        if (F.items.length >= MAXF) { $('#cfErr').textContent = '자료는 ' + MAXF + '개까지입니다.'; return; }
        var m = misses[+this.dataset.cfadd]; F.items.push({ q: m.q, a: '' }); F.resolved.push(m.q); screenSettings();
        var ta = root.querySelectorAll('[data-cfa]'); if (ta.length) ta[ta.length - 1].focus();   // 답 칸으로
        toast('아래 도우미 자료에 질문을 넣었습니다. 답을 적고 [저장]하세요.');
      });
      on('[data-cfdel]', 'click', function () {
        var m = misses[+this.dataset.cfdel];
        save({ op: 'chatMiss', resolved: [m.q] }, '답하지 못한 질문을 지웠습니다.').then(function () { var keep = F; data.contacts = null; ui.cf = keep; screenSettings(); }, function () {});
      });
      on('#cfSave', 'click', function () {
        var items = F.items.map(function (x) { return { q: String(x.q || '').trim(), a: String(x.a || '').trim() }; });
        if (F.items.some(function (x) { return x.busy; })) { $('#cfErr').textContent = 'AI 초안을 쓰는 중입니다. 끝난 뒤 저장해 주세요.'; return; }
        if (items.some(function (x) { return !x.q || !x.a; })) { $('#cfErr').textContent = '질문이나 답이 빈 자료가 있습니다. 적거나 빼 주세요.'; return; }
        var unfilled = items.filter(function (x) { return x.a.indexOf('[확인 필요') >= 0; })[0];
        if (unfilled) { $('#cfErr').textContent = '‘' + unfilled.q.slice(0, 20) + '’ 답에 [확인 필요] 칸이 남아 있습니다. 실제 내용으로 채워 주세요.'; return; }
        save({ op: 'chatFaq', items: items, resolved: F.resolved }, '도우미 자료 ' + items.length + '개를 저장했습니다. 앱에 1분 안에 반영됩니다.').then(function () { data.contacts = null; ui.cf = null; screenSettings(); }, function () {});
      });
    }
    return { main: main, side: side, bind: bind };
  }
  function kwSec(cd) {
    var types = cd.types || D.issueTypes || [], KD = (window.AI && AI.keywordDefaults) || {}, TK = cd.typeKeywords || {};
    var procOf = function (t) { return (cd.procedures || []).filter(function (p) { return p.type === t; })[0] || {}; };
    var kwOf = function (t) { return Array.isArray(TK[t]) ? TK[t] : (KD[t] || []); };
    var deptName = function (id) { var x = cd.contacts.filter(function (k) { return k.id === id; })[0]; return x ? x.dept + (x.name ? ' · ' + x.name : '') : ''; };
    var curT = ui.kw && types.indexOf(ui.kw.type) >= 0 ? ui.kw : null;
    var extra = cd.extraTypes || [], isExtra = function (t) { return extra.indexOf(t) >= 0; };
    var stepsOf = function (t) { var p = procOf(t); return Array.isArray(p.steps) ? p.steps : []; };
    var main = '<div class="ad-card-h ad-sech"><h2>유형별 키워드</h2><span class="ad-pill">' + types.length + '개</span><span class="ad-muted small">통화 내용 · 도우미 질문을 AI가 분류할 때 참고</span></div>' +
      // 유형 더하기 (5개까지, '기타' 앞에 붙음). 기본 7개는 뺄 수 없음
      '<form class="ad-typeadd" id="typeAddForm" novalidate><input class="ad-in" id="typeAddIn" maxlength="12" placeholder="새 유형 이름 (예: 의료기기 고장)" aria-label="새 유형 이름"' + (extra.length >= 5 ? ' disabled' : '') + '>' +
      '<button type="submit" class="ad-btn"' + (extra.length >= 5 ? ' disabled' : '') + '>유형 추가</button><small class="ad-muted">' + (extra.length >= 5 ? '더한 유형이 5개라 더 넣을 수 없습니다' : '더한 유형 ' + extra.length + ' / 5 · 기본 유형은 뺄 수 없습니다') + '</small><p class="ad-err small" id="typeAddErr" role="alert"></p></form>' +
      '<div class="ad-table ad-ktable" role="table" aria-label="유형별 키워드"><div class="ad-tr ad-th" role="row"><span role="columnheader">유형</span><span role="columnheader">키워드 (먼저 맞는 유형)</span><span role="columnheader">담당 연락처</span></div>' +
      types.map(function (t, i) {
        var ws = kwOf(t), own = Array.isArray(TK[t]);
        return '<button type="button" class="ad-tr' + (curT && curT.type === t ? ' is-sel' : '') + '" role="row" data-kt="' + esc(t) + '" aria-pressed="' + !!(curT && curT.type === t) + '"><span role="cell"><b>' + (t === '기타' ? '' : (i + 1) + '. ') + esc(t) + '</b>' + (isExtra(t) ? '<small class="own">관리자가 더한 유형</small>' : own ? '<small class="own">관리자 지정</small>' : (t === '기타' ? '<small>다른 유형에 안 맞을 때</small>' : '<small>기본값</small>')) + '</span>' +
          '<span role="cell" class="ad-rchips is-open">' + (t === '기타' ? '<small class="ad-muted">키워드 없음</small>' : (ws.length ? ws.map(function (w) { return '<i>' + esc(w) + '</i>'; }).join('') : '<small class="ad-muted">키워드 없음 · 이 유형으로 자동 분류 안 됨</small>')) + '</span>' +
          '<span role="cell">' + (procOf(t).deptId ? esc(deptName(procOf(t).deptId)) : '<small class="ad-muted">연결 안 됨</small>') + '</span></button>';
      }).join('') + '</div>';
    var side = '<section class="ad-card">' + (curT
      ? '<form class="ad-cform" id="kwForm" novalidate><h2>' + esc(curT.type) + '</h2>' +
        (curT.type === '기타' ? '<p class="ad-muted">기타는 다른 유형의 키워드에 안 맞을 때 정해지므로 키워드를 넣지 않습니다.</p>' :
          '<div class="ad-cf-tags"><span>키워드 <small>통화 내용 · 도우미 질문에 이 단어가 있으면 이 유형으로 분류 (사진은 ‘사진 분류 항목’)</small></span>' +
          '<div class="ad-kwlist">' + curT.words.map(function (w, i) { return '<span class="ad-kw">' + esc(w) + '<button type="button" data-kwdel="' + i + '" aria-label="' + esc(w) + ' 빼기">×</button></span>'; }).join('') + '</div>' +
          '<div class="ad-kwadd"><input class="ad-in" id="kwIn" maxlength="20" placeholder="키워드 입력 후 추가 (예: 물샘)" aria-label="키워드 입력"><button type="button" class="ad-btn" id="kwAdd">추가</button></div></div>') +
        '<label>담당 연락처<select class="ad-in" id="kwDept"><option value="">연결 안 함</option>' + cd.contacts.map(function (k) { return '<option value="' + esc(k.id) + '"' + (k.id === curT.deptId ? ' selected' : '') + '>' + esc(k.dept + (k.name ? ' · ' + k.name : '') + ' · ' + (k.phone || '')) + '</option>'; }).join('') + '</select>' +
        '<small class="ad-muted">앱의 특이사항 상세 · 당직 도우미 · 대응 절차에서 이 유형의 ‘담당 연락’으로 보입니다.</small></label>' +
        '<label>대응 절차 <small class="ad-muted">한 줄에 한 단계, 8단계까지 · 앱의 대응 절차 · 당직 도우미에 그대로 보임</small><textarea class="ad-in" id="kwSteps" rows="5" maxlength="1400">' + esc((curT.steps || []).join('\n')) + '</textarea></label>' +
        '<p class="ad-err small" id="kwErr" role="alert"></p>' +
        '<div class="ad-pactions">' + (isExtra(curT.type) ? '<button type="button" class="ad-btn ad-danger" id="typeDel">유형 빼기</button>' : '') + (curT.type !== '기타' && !isExtra(curT.type) ? '<button type="button" class="ad-btn" id="kwReset">키워드 기본값으로</button>' : '') + '<button type="button" class="ad-btn" id="kwCancel">취소</button><button type="submit" class="ad-btn ad-primary">저장</button></div>' +
        '<p class="ad-muted small">저장하면 앱에 1분 안에 반영됩니다. 이 키워드는 실제 AI(Claude)에 ‘관리자 지정 키워드’로 함께 보내 통화 내용 · 도우미 질문의 유형 분류를 돕습니다. 사진은 ‘사진 분류 항목’의 목록에서 고릅니다. 최종 유형은 AI 권장을 보고 당직자가 정합니다.</p></form>'
      : '<h2>키워드 · 담당 연락처</h2><p class="ad-muted">왼쪽에서 유형을 고르면 키워드와 담당 연락처를 고칠 수 있습니다. 키워드는 위 유형부터 먼저 맞춰 봅니다.</p>') + '</section>';
    function bind() {
      on('[data-kt]', 'click', function () { var t = this.dataset.kt; ui.kw = { type: t, words: kwOf(t).slice(), deptId: procOf(t).deptId || '', steps: stepsOf(t).slice() }; screenSettings(); });
      on('#typeAddForm', 'submit', function (e) {
        e.preventDefault();
        var n = $('#typeAddIn').value.trim();
        if (!n) { $('#typeAddErr').textContent = '유형 이름을 적어 주세요.'; return; }
        if (types.indexOf(n) >= 0) { $('#typeAddErr').textContent = '이미 있는 유형입니다.'; return; }
        save({ op: 'typeAdd', name: n }, n + ' 유형을 더했습니다. 키워드 · 담당 연락처 · 대응 절차를 적어 주세요.').then(function () { data.contacts = null; ui.kw = { type: n, words: [], deptId: '', steps: [] }; screenSettings(); }, function () {});
      });
      on('#typeDel', 'click', function () {
        if (!confirm(curT.type + ' 유형을 뺄까요? 키워드 · 대응 절차도 지워집니다. 이미 이 유형으로 적힌 특이사항은 그대로 남습니다.')) return;
        save({ op: 'typeDelete', name: curT.type }, curT.type + ' 유형을 뺐습니다.').then(function () { data.contacts = null; ui.kw = null; screenSettings(); }, function () {});
      });
      function keepSteps() { var s = $('#kwSteps'); if (s) curT.steps = s.value.split('\n'); }
      on('#kwCancel', 'click', function () { ui.kw = null; screenSettings(); });
      function addKw() {
        var inp = $('#kwIn'), w = inp.value.trim();
        if (!w) return;
        if (curT.words.indexOf(w) >= 0) { $('#kwErr').textContent = '이미 있는 키워드입니다.'; return; }
        if (curT.words.length >= 30) { $('#kwErr').textContent = '키워드는 30개까지입니다.'; return; }
        curT.deptId = $('#kwDept').value; keepSteps(); curT.words.push(w); screenSettings(); var ni = $('#kwIn'); if (ni) ni.focus();
      }
      on('#kwAdd', 'click', addKw);
      on('#kwIn', 'keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addKw(); } });
      on('[data-kwdel]', 'click', function () { curT.deptId = $('#kwDept').value; keepSteps(); curT.words.splice(+this.dataset.kwdel, 1); screenSettings(); });
      on('#kwReset', 'click', function () {
        save({ op: 'typeLink', type: curT.type, deptId: $('#kwDept').value || null, resetKeywords: true }, curT.type + ' 키워드를 기본값으로 되돌렸습니다.').then(function () { data.contacts = null; ui.kw = null; screenSettings(); }, function () {});
      });
      on('#kwForm', 'submit', function (e) {
        e.preventDefault();
        var steps = $('#kwSteps').value.split('\n').map(function (t) { return t.trim(); }).filter(Boolean);
        if (steps.length > 8 || steps.some(function (t) { return t.length > 160; })) { $('#kwErr').textContent = '대응 절차는 8단계까지, 한 단계에 160자까지입니다.'; return; }
        save({ op: 'typeLink', type: curT.type, deptId: $('#kwDept').value || null, keywords: curT.type === '기타' ? [] : curT.words, steps: steps }, curT.type + ' 키워드 · 담당 연락처 · 대응 절차를 저장했습니다. 앱에 1분 안에 반영됩니다.')
          .then(function () { data.contacts = null; ui.kw = null; screenSettings(); }, function () {});
      });
    }
    return { main: main, side: side, bind: bind };
  }

  // ---------- 주소 ----------
  function route() {
    if (!pass()) { showLogin(''); return; }
    if (!data.ref) { start(); return; }
    var h = location.hash.replace(/^#\/?/, ''), q = {}, i = h.indexOf('?');
    if (i >= 0) { h.slice(i + 1).split('&').forEach(function (p) { var kv = p.split('='); q[kv[0]] = decodeURIComponent(kv[1] || ''); }); h = h.slice(0, i); }
    var name = h || 'home';
    if (!data.summary && name !== 'home') getView('summary').then(function (s) { data.summary = s; }).catch(function () {});
    window.scrollTo(0, 0);
    if (name === 'results') screenResults(q);
    else if (name === 'roster') screenRoster(q);
    else if (name === 'people') screenPeople();
    else if (name === 'rules') { ui.rulesMode = true; screenSettings(); }
    else if (name === 'contacts') screenContacts();
    else if (name === 'settings') { ui.rulesMode = false; screenSettings(); }
    else screenHome();
  }
  window.addEventListener('hashchange', route);
  window.addEventListener('beforeunload', function (e) {
    var dirty = Object.keys(ui.drafts).some(function (k) { return ui.drafts[k].dirty; }) || Object.keys(ui.vals).length;
    if (dirty) { e.preventDefault(); e.returnValue = ''; }
  });
  route();
})();
