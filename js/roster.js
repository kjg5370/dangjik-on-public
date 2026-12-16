// 월별 당직 근무표 (시연용 계산)
// - 평일 숙직 / 주말 일직 / 주말 숙직 세 순번을 각각 독립적으로 돌립니다. 공휴일은 주말로 처리합니다.
// - 제외 기간에 걸린 직원은 그 차례를 건너뛰고 다음 사람이 들어갑니다.
// - 승인된 교체는 해당 날짜의 근무자만 바꾸고 양쪽의 이후 순번은 그대로 둡니다.
// - 관리자 페이지에서 확정한 달은 날짜별 편성(roster.days)을 그대로 씁니다 (순번 계산보다 먼저).
// - 날짜별 제외일(roster.off)과 직원별로 설 수 있는 당직(roster.kinds)은 순번 계산에서 건너뜁니다.
// 실제 운영에서는 서버가 확정한 최종 근무표(교체 결재 반영)를 내려받아 이 계산을 대신합니다.
(function () {
  var R = window.DEMO.roster;
  var KINDS = { weekday: ['평일 숙직'], weekend: ['주말 일직', '주말 숙직'] };
  var DAYS = ['일', '월', '화', '수', '목', '금', '토'];

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function key(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function day0(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function addDays(d, n) { var x = day0(d); x.setDate(x.getDate() + n); return x; }
  function isWeekend(d) { return d.getDay() === 0 || d.getDay() === 6 || R.holidays.indexOf(key(d)) >= 0; }

  var today = day0(new Date());
  var START = new Date(Math.min(new Date(today.getFullYear(), 0, 1), new Date(today.getFullYear(), today.getMonth() - 2, 1)));   // 계산 시작일 (올해 1월부터, '내 당직' 통계용)
  var END = new Date(today.getFullYear(), today.getMonth() + 4, 0);     // 계산 종료일

  var exclusions = R.exclusions.map(function (e) {
    return { staffId: e.staffId, from: key(addDays(today, e.from)), to: key(addDays(today, e.to)), reason: e.reason };
  });
  var offDays = R.off || [];                 // [{ staffId, date, reason }]
  var kindsOf = R.kinds || {};               // { staffId: ['평일 숙직', ...] } 없으면 모두 가능
  var fixedDays = R.days || {};              // { 'YYYY-MM-DD': { '평일 숙직': staffId } } 확정한 달만
  function excluded(staffId, k) {
    return exclusions.some(function (e) { return e.staffId === staffId && k >= e.from && k <= e.to; }) ||
      offDays.some(function (o) { return o.staffId === staffId && o.date === k; });
  }
  function canDo(staffId, kind) { var ks = kindsOf[staffId]; return !ks || ks.indexOf(kind) >= 0; }

  // 순번 하나를 시작 위치(offset)부터 돌려 날짜별 배정을 만듭니다.
  function runQueue(kind, offset) {
    var out = {}, p = offset, n = R.order.length;
    for (var d = new Date(START); d <= END; d = addDays(d, 1)) {
      var we = isWeekend(d);
      if ((kind === '평일 숙직') === we) continue;
      var k = key(d), tries = 0;
      while (n && (excluded(R.order[p % n], k) || !canDo(R.order[p % n], kind)) && tries < n) { p++; tries++; }
      var cand = n ? R.order[p % n] : null;
      // 한 바퀴 돌아도 설 수 있는 사람이 없으면 미배정으로 둡니다 (제외일·설 수 있는 당직을 어기고 배정하지 않음)
      if (!cand || excluded(cand, k) || !canDo(cand, kind)) { out[k] = null; continue; }
      out[k] = cand;
      p++;
    }
    return out;
  }

  // 시연 편의: 오늘 해당 순번의 당직자가 anchorStaffId가 되도록 시작 위치를 고릅니다.
  function anchored(kind, fallback) {
    var tk = key(today);
    for (var o = 0; o < R.order.length; o++) {
      var q = runQueue(kind, o);
      if (q[tk] === R.anchorStaffId) return q;
    }
    return runQueue(kind, fallback);
  }

  var todayKinds = isWeekend(today) ? KINDS.weekend : KINDS.weekday;
  var queues = {
    '평일 숙직': todayKinds[0] === '평일 숙직' ? anchored('평일 숙직', 0) : runQueue('평일 숙직', 2),
    '주말 일직': todayKinds[0] === '주말 일직' ? anchored('주말 일직', 0) : runQueue('주말 일직', 1),
    '주말 숙직': runQueue('주말 숙직', 3)
  };

  // 승인된 교체 반영
  var swaps = {};
  R.swaps.forEach(function (s) {
    var d = addDays(today, s.offset), k = key(d);
    var kind = (isWeekend(d) ? KINDS.weekend : KINDS.weekday)[0];
    var from = queues[kind][k];
    if (!from) return;
    // 시연 데이터의 대체자가 원래 근무자와 같으면 다음 순번 직원으로 바꿔 예시를 보여줍니다.
    // 제외 기간에 걸린 직원은 대체자가 될 수 없습니다.
    var to = s.to, i = R.order.indexOf(from);
    for (var t = 0; (to === from || excluded(to, k)) && t < R.order.length; t++) to = R.order[(i + 1 + t) % R.order.length];
    swaps[k + '|' + kind] = { from: from, to: to, reason: s.reason, approvedBy: s.approvedBy };
  });

  // 당직자끼리 신청하고 상대가 '동의'한 교체 (결재 없이 바로 반영)
  function userSwaps() {
    try { return ((window.Store && window.Store.get().swapReqs) || []).filter(function (s) { return s.status === '동의'; }); } catch (e) { return []; }
  }
  // raw: 관리자 자동 편성용 (확정 편성을 빼고 순번 계산만)
  function assignment(d, raw) {
    var k = key(d);
    var list = (isWeekend(d) ? KINDS.weekend : KINDS.weekday).map(function (kind) {
      var fixed = !raw && fixedDays[k] && fixedDays[k][kind];
      if (fixed) return { kind: kind, staffId: fixed, swap: null, fixed: true };
      var sw = raw ? null : swaps[k + '|' + kind];
      return { kind: kind, staffId: sw ? sw.to : queues[kind][k], swap: sw || null };
    });
    if (raw) return list;
    // 시연 편의: 오늘 첫 당직(평일 숙직 · 주말 일직)은 매일 anchorStaffId(오숙직). 확정 편성 · 결재 교체보다 먼저 (당직자끼리 동의한 교체는 아래에서 그대로 반영)
    if (k === key(today) && R.anchorStaffId && list[0] && list[0].staffId !== R.anchorStaffId) {
      list.forEach(function (x) { if (x.staffId === R.anchorStaffId) x.staffId = list[0].staffId; });   // 같은 날 다른 당직에 들어가 있었으면 자리를 맞바꿈
      list[0] = { kind: list[0].kind, staffId: R.anchorStaffId, swap: null, fixed: list[0].fixed };
    }
    userSwaps().forEach(function (s) {
      list.forEach(function (x) {
        if (x.kind !== s.kind || x.user) return;
        if (s.date === k && x.staffId === s.fromId) { x.staffId = s.toId; x.user = s; }
        else if (s.type === 'mutual' && s.toDate === k && x.staffId === s.toId) { x.staffId = s.fromId; x.user = s; }
      });
    });
    return list;
  }

  window.Roster = {
    today: today,
    key: key,
    dayName: function (d) { return DAYS[d.getDay()]; },
    isWeekend: isWeekend,
    exclusions: exclusions,
    // 오늘 최종 근무표
    todayDuties: function () { return assignment(today); },
    // 해당 직원이 오늘 당직자인지 (해당 근무 종류 반환)
    todayDutyOf: function (staffId) {
      var a = assignment(today).find(function (x) { return x.staffId === staffId; });
      return a ? a.kind : null;
    },
    // 월별 근무표: [{ date, key, weekend, holiday, duties:[{kind, staffId, swap}] }]
    month: function (y, m, opt) {
      var out = [], raw = !!(opt && opt.raw);
      for (var d = new Date(y, m, 1); d.getMonth() === m; d = addDays(d, 1)) {
        out.push({ date: new Date(d), key: key(d), weekend: isWeekend(d), holiday: R.holidays.indexOf(key(d)) >= 0, duties: assignment(d, raw) });
      }
      return out;
    },
    inRange: function (y, m) { var f = new Date(y, m, 1); return f >= START && f <= END; },
    covers: function (d) { return day0(d) >= START && day0(d) <= END; },
    assignment: function (d) { return assignment(day0(d)); },
    isExcluded: function (staffId, k) { return excluded(staffId, k); }
  };
})();
