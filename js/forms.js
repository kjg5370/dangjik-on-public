// 당직ON 서식 출력 (당직근무일지 2쪽 + 당직근무자 보안점검표 1쪽) · 보고서 칸 나누기
// 앱(js/app.js)의 '제출 문서'와 관리자 페이지(admin.html)의 '당직 결과 조회'가 함께 씁니다.
// Forms.printHtml(state, text): state는 앱 기록(Store.get)과 같은 모양, text는 보고서 글
(function () {
  var D = window.DEMO;
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function T(iso) { if (!iso) return ''; var d = new Date(iso); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function staff(id) { return D.staff.find(function (x) { return x.id === id; }); }
  // 관리자가 '사용 안 함'으로 둔 실(off)은 보안점검표에서 뺌 (그 실에 남은 지난 점검 기록은 아래에서 적힌 이름으로 다시 붙음)
  function roomsOf(l) { return (l.rooms || []).map(function (x, k) { var o = typeof x === 'string' ? { name: x } : x; return { id: o.id || ('r' + String(l.id).replace(/^loc/, '') + String(k + 1).padStart(2, '0')), name: o.name, restricted: !!o.restricted, off: !!o.off }; }).filter(function (r) { return !r.off; }); }
  // 보안점검표 '점검시간': 실 QR을 찍은 시각(qrAt)만 적음. 다시 점검해도 QR로 다시 찍지 않으면 앞 QR 시각 그대로.
  //   QR을 한 번도 안 찍고(지도에서 직접 고름) 점검한 실은 '시간 없음'
  function ckTime(rr) {
    if (!rr) return '';
    return rr.qrAt ? T(rr.qrAt) : '시간 없음';
  }
  function live(r) { return r ? (r.visits || []).filter(function (v) { return !v.voided; }) : []; }
  // 1회차 실별 점검: 실마다 따로 점검해 방문 기록이 실 하나씩 쌓입니다.
  // 한 장소의 방문들을 합쳐 실마다 마지막 결과 하나로 (실 결과에 그 실을 적은 시각 at · 방문 vid · 연결된 특이사항 incidentId를 붙임).
  // 실 기록이 없으면(2~4회차, 예전 '이상 있음' 구역 기록) 마지막 방문 그대로입니다.
  function mergeLoc(vs) {
    var last = vs[vs.length - 1];
    if (!last) return null;
    var lastCk = null;
    vs.forEach(function (v) { if (v.checklist) lastCk = v; });
    if (!lastCk || !(lastCk.checklist.rooms && lastCk.checklist.rooms.length)) return last;
    var by = {}, order = [];
    vs.forEach(function (v) {
      (v.checklist && v.checklist.rooms || []).forEach(function (x) {
        if (!(x.room in by)) order.push(x.room);
        // 점검시간은 실 QR을 찍었을 때만: 다시 점검(QR 없이)해도 앞서 QR로 찍은 시각(qrAt)을 그대로 이어 받음
        var prev = by[x.room], prevQr = prev && prev.qrAt;
        by[x.room] = Object.assign({}, x, { at: v.at, via: v.via, vid: v.id, incidentId: v.incidentId || null, incidentIds: v.incidentId ? [v.incidentId] : [] });
        if (!x.qrAt && prevQr) by[x.room].qrAt = prevQr;
        // 같은 실에 이상을 하나 더 등록: 앞 이상과 합침(이상 칸은 모두, 특이사항은 여러 건). incidentId는 마지막 건
        if (prev && prev.result === 'bad' && x.result === 'bad') {
          var m = by[x.room];
          m.bad = (prev.bad || []).concat((x.bad || []).filter(function (b) { return (prev.bad || []).indexOf(b) < 0; }));
          m.incidentIds = (prev.incidentIds || []).concat(m.incidentIds.filter(function (id) { return (prev.incidentIds || []).indexOf(id) < 0; }));
          if (!m.incidentId) m.incidentId = prev.incidentId;
          if (!x.overtime && prev.overtime) { m.overtime = prev.overtime; if (prev.overtimeNames) m.overtimeNames = prev.overtimeNames; }
        }
      });
    });
    var rooms = order.map(function (k) { return by[k]; }), badItems = [], firstBad = null;
    rooms.forEach(function (x) {
      if (x.result !== 'bad') return;
      if (!firstBad) firstBad = x;
      if ((x.bad || []).length) x.bad.forEach(function (it) { badItems.push(x.room + ' · ' + it); }); else badItems.push(x.room + ' 이상');
    });
    return Object.assign({}, last, {
      checklist: { rooms: rooms, badItems: badItems },
      result: firstBad ? 'issue' : (last.result === 'issue' ? 'ok' : last.result),
      incidentId: firstBad ? firstBad.incidentId : last.incidentId
    });
  }
  // 장소마다 마지막 방문 하나씩 (같은 장소를 다시 찍으면 마지막 점검표가 그 장소의 기록) · 1회차 실별 기록은 실마다 합침
  function lastOf(r) {
    var by = {}, order = [];
    live(r).forEach(function (v) { if (!(v.locId in by)) { order.push(v.locId); by[v.locId] = []; } by[v.locId].push(v); });
    return order.map(function (k) { return mergeLoc(by[k]); });
  }
  window.RoomCheck = { merge: mergeLoc, lastOf: lastOf };

  // 정시보고 시각 나누기: 본부가 정한 하루 시각 목록(hqReportTimes)에서 그 당직의 근무 시간(shiftTimes, 관리자 설정) 안에 드는 시각만,
  //   근무 시작부터 차례대로. 예) 주말 일직 09:00~18:00 → 10:00 · 14:00 / 주말 숙직 18:00~09:00 → 22:30 · 02:00 · 06:00
  //   본부가 시각을 안 정했거나 근무 시간 안에 드는 시각이 없으면 관리자 설정 '정시보고 횟수'(hqReports)만 씀
  var SHIFT_DEF = { '평일 숙직': '18:00 ~ 09:00', '주말 일직': '09:00 ~ 18:00', '주말 숙직': '18:00 ~ 09:00' };
  function hm(t) { var m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '').trim()); return m ? (+m[1]) * 60 + (+m[2]) : null; }
  function repTimes(kind) {
    var all = Array.isArray(D.hqReportTimes) ? D.hqReportTimes : [];
    if (!all.length) return [];
    var r = String(((D.shiftTimes || {})[kind]) || SHIFT_DEF[kind] || '').split('~'), s = hm(r[0]), e = hm(r[1]);
    if (s === null || e === null) return all.slice();   // 근무 시간을 모르면 전부
    var len = (e - s + 1440) % 1440 || 1440;
    return all.map(function (t) { return { t: t, k: (hm(t) - s + 1440) % 1440 }; })
      .filter(function (x) { return x.k < len; }).sort(function (a, b) { return a.k - b.k; }).map(function (x) { return x.t; });
  }
  window.RepPlan = {
    times: repTimes,
    count: function (kind) { var t = repTimes(kind); return t.length || D.hqReports || 0; },
    time: function (kind, n) { return repTimes(kind)[n - 1] || ''; }
  };
  function personLine(id) { var x = staff(id) || {}; return [x.dept, x.grade, x.name].filter(Boolean).join(' '); }
  function allOrders(st) {
    return (st.orders || []).map(function (o) { return { id: o.id, kind: 'order', at: o.at, by: o.by, text: o.text, ackAt: o.ackAt }; })
      .concat((st.reports || []).filter(function (r) { return r.reply && r.reply.kind === 'order'; }).map(function (r) {
        return { id: 'r' + r.n, kind: 'reply', n: r.n, at: r.reply.at, by: r.reply.by, text: r.reply.text, ackAt: r.ackAt };
      }))
      .sort(function (p, q) { return p.at < q.at ? -1 : 1; });
  }

  // AI가 칸 제목 줄에 내용을 붙여 쓴 경우('■ 순찰 1회차 — 10:32~10:33, …' · '■ 보고사항: …') 제목과 내용을 두 줄로 나눕니다.
  //   서식 칸 이름일 때만 나눕니다(그 밖의 ■ 줄은 그대로).
  function fixHeads(text) {
    return String(text || '').split('\n').map(function (line) {
      var m = /^■\s*(순찰\s*\d+\s*회차|지시\s*받은\s*사항|조치\s*사항|보고\s*사항|인계\s*사항|특이\s*사항)\s*[—–:·\-]?\s*(\S.*)$/.exec(line);
      if (!m) return line;
      var t = m[1].replace(/\s+/g, '').replace(/^순찰(\d+)회차$/, '순찰 $1회차');
      return '■ ' + t + '\n' + m[2].replace(/\s+$/, '');
    }).join('\n');
  }
  function reportSections(text) {
    var sec = {}, key = null, any = false;
    fixHeads(text).split('\n').forEach(function (line) {
      var m = /^■\s*(.+?)\s*$/.exec(line);
      if (m) { key = m[1]; sec[key] = []; any = true; return; }
      if (key) sec[key].push(line);
    });
    if (!any) sec['보고사항'] = String(text || '').split('\n');
    Object.keys(sec).forEach(function (k) { sec[k] = sec[k].join('\n').replace(/^\n+|\n+$/g, ''); });
    return sec;
  }
  // 보고서 인계사항 '1. 물품:' 줄에 당직자가 적은 값 (비었거나 AI 초안의 자리표시 '(당직자 기재)'면 '')
  function reportItems(text) {
    var m = /^1\. 물품:(.*)$/m.exec(reportSections(text)['인계사항'] || '');
    var v = m ? m[1].trim() : '';
    return v === '(당직자 기재)' ? '' : v;
  }
  function printHtml(st, text) {
    var dx = st.docExtra || {};
    var signImg = dx.sign ? '<img class="fp-signimg" src="' + dx.sign + '" alt="서명">' : '';
    var sec = reportSections(text);
    var DAYS = ['일', '월', '화', '수', '목', '금', '토'];
    var d = new Date(st.shift ? st.shift.startedAt : Date.now());
    var dateStr = d.getFullYear() + '. ' + (d.getMonth() + 1) + '. ' + d.getDate() + '.(' + DAYS[d.getDay()] + '요일)';
    var duty = staff(st.shift ? st.shift.actualStaffId : st.session.staffId) || {};
    function hmK(iso) { var x = new Date(iso); return x.getHours() + '시 ' + x.getMinutes() + '분'; }
    function cell(t, cls) { var c = [cls, t ? 'auto' : ''].filter(Boolean).join(' '); return '<td' + (c ? ' class="' + c + '"' : '') + '>' + esc(t || '') + '</td>'; }
    function need(t) { return '<td class="need">' + esc(t) + '</td>'; }
    function pre(t) { return '<div class="fp-pre' + (t ? ' auto' : '') + '">' + esc(t || '') + '</div>'; }
    // 한글 원본 격자용: 칸 너비 · 합친 칸
    function cols(g) { return '<colgroup>' + g.map(function (w) { return '<col style="width:' + w + '%">'; }).join('') + '</colgroup>'; }
    function td(cs, rs, inner, cls) { return '<td' + (cs > 1 ? ' colspan="' + cs + '"' : '') + (rs > 1 ? ' rowspan="' + rs + '"' : '') + (cls ? ' class="' + cls + '"' : '') + '>' + inner + '</td>'; }
    function th(cs, rs, inner, cls) { return '<th' + (cs > 1 ? ' colspan="' + cs + '"' : '') + (rs > 1 ? ' rowspan="' + rs + '"' : '') + (cls ? ' class="' + cls + '"' : '') + '>' + inner + '</th>'; }
    function tx(t, cls) { return '<span class="' + [cls, t ? 'auto' : ''].filter(Boolean).join(' ') + '">' + esc(t || '') + '</span>'; }
    function needT(t) { return '<span class="need">' + esc(t) + '</span>'; }
    // 실 이름 → 소속 실과 ('기획운영과 사무실' → '기획운영과', 그 밖에는 장소 관리 부서)
    function deptOfRoom(room) {
      var m = /^(.+?(과|팀|부))\s*사무실$/.exec(room || '');
      if (m) return m[1];
      var l = D.locations.find(function (x) { return (x.rooms || []).some(function (y) { return (typeof y === 'string' ? y : y.name) === room; }); });
      var c = l && D.contacts.find(function (x) { return x.deptId === l.deptId; });
      return c ? c.dept : room;
    }

    // 1쪽
    var k;
    var ot = [];
    var r1 = st.rounds.find(function (r) { return r.n === 1; });
    if (r1) lastOf(r1).forEach(function (v) {
      (v.checklist && v.checklist.rooms || []).forEach(function (x) { if (x.overtime) ot.push(x); });
    });
    // 초과근무자 이름을 적었으면 인원수 칸에 '2명 (홍길동, 김철수)' (아래 otList)
    // 인계사항 물품: 보고서 인계사항 '1. 물품:' 줄에 적은 값(예전 기록은 docExtra.items), 없으면 '입력 필요'(노란 표시). 특근 시간은 앱에서 묻지 않아 '해당 시 수기'
    function handoverHtml() {
      var t = sec['인계사항'] || '1. 물품:\n2. 문서:\n3. 기타:';
      var items = reportItems(text) || dx.items || '';
      var lines = t.split('\n').map(function (ln) {
        if (/^1\. 물품:/.test(ln)) return items ? esc('1. 물품: ' + items) : esc('1. 물품: ') + '<span class="need">입력 필요</span>';
        return esc(ln);
      });
      return '<div class="fp-pre auto">' + lines.join('\n') + '</div>';
    }
    // 한글 원본(★당직근무일지.hwpx 1쪽)과 같은 격자: 큰 표 하나 · 24칸 너비(원본 칸 너비 비율) · 줄 높이(mm)
    var G1 = [3.89, 0.76, 8.09, 5.8, 1.53, 5.42, 2.29, 9.62, 10.0, 4.27, 2.29, 2.36, 4.97, 1.55, 2.34, 3.06, 2.36, 4.2, 3.49, 2.11, 5.94, 3.86, 2.71, 7.09];
    var DOC = [2, 2, 3, 2, 3, 2, 1];   // 문서처리상황 칸: ⑥종류 · 문서번호 · 수신처 · 제목 · ⑧접수 · ⑨인계 · ⑩비고 (24칸 중 9~23번)
    function docRow(i) { return i === 0 ? td(15, 1, needT('앱에 문서처리 기록 없음 · 해당 시 수기')) : DOC.map(function (n) { return td(n, 1, ''); }).join(''); }
    var otList = (function () {   // 특근자현황 4줄: [소속·실과, 인원수, 특근시간]
      var rows = ot.filter(Boolean).slice(0, 4).map(function (x, oi) {
        return [tx(deptOfRoom(x.room)), tx(x.overtime + '명' + (x.overtimeNames && x.overtimeNames.length ? ' (' + x.overtimeNames.join(', ') + ')' : ''), x.overtimeNames && x.overtimeNames.length ? 'small' : ''), oi === 0 ? (dx.otTime ? tx(dx.otTime) : needT('시간 해당 시 수기')) : ''];
      });
      if (!rows.length && dx.otTime) rows.push(['', '', tx(dx.otTime)]);
      while (rows.length < 4) rows.push(['', rows.length === 0 ? '외&nbsp;&nbsp;&nbsp;명' : '', '']);
      return rows;
    })();
    function otTr(k) { var r = otList[k]; return td(5, 1, r[0]) + td(5, 1, r[1]) + td(5, 1, r[2]); }
    // ⑱ 보고사항 칸(좁음)이나 ⑲ 인계사항이 길어 한 장을 넘으면 두 칸만 별지(다음 쪽)로 넘깁니다.
    //   글 폭으로 줄 수를 어림합니다: ⑱ 한 줄 12자 · ⑲ 한 줄 60자(9pt 기준), 칸마다 9줄까지 (A4 가로 한 장 남는 높이)
    function lineN(t, per) {
      return String(t || '').split('\n').reduce(function (n, ln) {
        var w = 0; for (var q = 0; q < ln.length; q++) w += ln.charCodeAt(q) > 255 ? 1 : 0.55;
        return n + Math.max(1, Math.ceil(w / per));
      }, 0);
    }
    var hoRaw = sec['인계사항'] || '1. 물품:\n2. 문서:\n3. 기타:';
    var spill = lineN(sec['보고사항'], 12) > 9 || lineN(hoRaw, 60) > 9;
    var spillNote = '<div class="fp-pre">※ 별지(1쪽 뒤)에 이어 적음</div>';
    var p1 = '<section class="fp-page fp-land fp-hw" data-tab="일지 1쪽" data-k="j1">' +
      '<h1 class="hw-title">당 직 근 무 일 지</h1>' +
      '<div class="hw-top"><p class="hw-date">' + esc(dateStr) + '</p>' +
      '<table class="hw-sign"><colgroup><col style="width:16%"><col style="width:28%"><col style="width:28%"><col style="width:28%"></colgroup>' +
      '<tr><th rowspan="2">결재</th><th>실무관</th><th>주무관</th><th>사무관</th></tr><tr class="hw-sbox"><td></td><td></td><td></td></tr></table></div>' +
      '<table class="hw hw1">' + cols(G1) +
      '<tr class="h13">' + th(1, 4, '당<br>직<br>자') + th(2, 1, '①<br>당직명') + th(2, 1, '②<br>소속') + th(2, 1, '③<br>직급') + th(1, 1, '④<br>성명') + th(1, 1, '⑤<br>서명') + th(15, 1, '문 서 처 리 상 황', 'sp') + '</tr>' +
      '<tr class="h65">' + td(2, 2, tx(st.shift ? st.shift.kind : '')) + td(2, 2, tx(duty.dept)) + td(2, 2, tx(duty.grade)) + td(1, 2, tx(duty.name)) + td(1, 2, signImg || needT('서명 필요')) +
        th(2, 2, '⑥<br>종류') + th(7, 1, '⑦ 발 송') + th(3, 2, '⑧<br>접수') + th(2, 2, '⑨<br>인계') + th(1, 2, '⑩<br>비고') + '</tr>' +
      '<tr class="h65">' + th(2, 1, '문서번호') + th(3, 1, '수신처') + th(2, 1, '제목') + '</tr>' +
      '<tr class="h155">' + td(2, 1, '') + td(2, 1, '') + td(2, 1, '') + td(1, 1, '') + td(1, 1, '') + docRow(0) + '</tr>' +
      '<tr class="h88">' + th(2, 3, '⑭<br>지시<br>받은<br>사항') + td(2, 3, pre(sec['지시받은사항']), 'l') + th(2, 3, '⑮<br>조치<br>사항') + td(3, 3, pre(sec['조치사항']), 'l') + docRow(1) + '</tr>' +
      '<tr class="h88">' + docRow(2) + '</tr>' +
      '<tr class="h88">' + docRow(3) + '</tr>' +
      '<tr class="h73">' + th(2, 6, '⑯<br>지시<br>한사<br>항') + td(2, 6, tx('해당 없음'), 'l') + th(2, 6, '⑰<br>조치<br>결과<br>확인') + td(3, 6, tx('해당 없음'), 'l') + th(15, 1, '특 근 자 현 황', 'sp') + '</tr>' +
      '<tr class="h64">' + th(5, 1, '⑪소속·실과') + th(5, 1, '⑫인 원 수') + th(5, 1, '⑬특근시간') + '</tr>' +
      '<tr class="h73">' + otTr(0) + '</tr><tr class="h73">' + otTr(1) + '</tr><tr class="h73">' + otTr(2) + '</tr><tr class="h73">' + otTr(3) + '</tr>' +
      '<tr class="h207">' + th(2, 1, '⑱<br>보고<br>사항') + td(2, 1, spill ? spillNote : pre(sec['보고사항']), 'l') + th(2, 1, '⑲<br>인계<br>사항') + td(18, 1, spill ? spillNote : handoverHtml(), 'l') + '</tr>' +
      '</table></section>';
    // 별지: ⑱ 보고사항 · ⑲ 인계사항만 (넓은 칸 두 줄)
    var p1b = spill ? '<section class="fp-page fp-land fp-hw" data-tab="일지 1쪽 별지" data-k="j1">' +
      '<h2 class="hw-sub">당직근무일지 (별지) · ' + esc(dateStr) + '</h2>' +
      '<table class="hw hw1b"><colgroup><col style="width:7%"><col style="width:93%"></colgroup>' +
      '<tr>' + th(1, 1, '⑱<br>보고<br>사항') + td(1, 1, pre(sec['보고사항']), 'l') + '</tr>' +
      '<tr>' + th(1, 1, '⑲<br>인계<br>사항') + td(1, 1, handoverHtml(), 'l') + '</tr></table></section>' : '';

    // 2쪽: 순찰점검사항 · 연락사항 · 비고
    function roundCell(n) {
      var r = st.rounds.find(function (x) { return x.n === n; });
      if (!r) return '<td class="fp-time muted">' + n + '회차 · 순찰 전</td><td colspan="2"></td><td class="hw-seal">㊞</td>';
      var tm = hmK(r.startedAt) + '부터\n' + (r.endedAt ? hmK(r.endedAt) + '까지' : '(진행 중)');
      var who = (staff(r.staffId || (st.shift && st.shift.actualStaffId)) || duty).name;
      return '<td class="fp-time auto">' + esc(tm) + '</td><td colspan="2" class="l">' + pre(sec['순찰 ' + n + '회차']) + '</td>' + '<td class="auto hw-seal">' + esc(who) + ' ㊞</td>';
    }
    var patRows = '';
    for (k = 1; k <= D.patrolRounds; k += 2) patRows += '<tr class="h220">' + roundCell(k) + (k + 1 <= D.patrolRounds ? roundCell(k + 1) : '<td></td><td colspan="2"></td><td></td>') + '</tr>';
    function contactOfText(t) { return D.contacts.find(function (c) { return t && (t.indexOf(c.dept) >= 0 || t.indexOf(c.name) >= 0); }); }
    var calls = [];
    st.incidents.forEach(function (i) {
      i.events.filter(function (e) { return e.kind === 'call'; }).forEach(function (e) { calls.push({ i: i, e: e }); });
    });
    calls.sort(function (a, b) { return a.e.at < b.e.at ? -1 : 1; });
    var callRows = calls.map(function (c) {
      var e = c.e, ct = contactOfText(e.counterpart);
      var other = { org: ct ? ct.dept : (e.counterpart || ''), pos: ct ? ct.dept + ' ' + ct.role : (e.counterpart || ''), name: ct ? ct.name : '' };
      var me2 = { pos: (duty.dept || '') + ' ' + (duty.grade || ''), name: duty.name || '' };
      var out = e.dir === 'out';
      var what = T(e.at) + ' ' + (out ? '발신' : '수신') + ' · #' + c.i.no + ' ' + c.i.type + (e.missed ? ' (부재중)' : (e.summary ? ' — ' + e.summary : ''));
      return '<tr class="h132">' + cell(what, 'l') + cell(other.org) + td(2, 1, tx(out ? other.pos : me2.pos)) + cell(out ? other.name : me2.name) + cell(out ? me2.name : (other.name || other.org)) +
        td(2, 1, tx(e.missed ? '부재중' : (c.i.type === '환자·민원 문의' ? '없음' : '있음'))) + '</tr>';
    }).join('');
    for (k = calls.length; k < 2; k++) callRows += '<tr class="h132"><td>&nbsp;</td><td></td><td colspan="2"></td><td></td><td></td><td colspan="2"></td></tr>';   // 원본은 2줄 (통화가 많으면 늘어남)
    var hqNames = allOrders(st).map(function (o) { return personLine(o.by); }).concat(st.reports.filter(function (r) { return r.reply; }).map(function (r) { return personLine(r.reply.by); }))
      .filter(function (n, i, a) { return n && a.indexOf(n) === i; });
    var orders = allOrders(st);
    var note = '■ 본부 당직보고시간: ' + (st.reports.map(function (r) { return T(r.sentAt) + ' (' + r.n + '/' + window.RepPlan.count(st.shift && st.shift.kind) + '회)'; }).join(', ') || '') + '\n' +
      '■ 본부 당직자: ' + hqNames.join(', ') + '\n' +
      '■ 지 시 사 항: ' + orders.map(function (o) { return o.text; }).join(' / ') + '\n' +
      '■ 특 이 사 항: ' + (sec['특이사항'] || '').replace(/^- /gm, '').split('\n').join(' / ');
    // 한글 원본 2쪽과 같은 격자: 제목까지 표 하나 · 8칸 너비 비율 · 연락사항 기본 2줄
    var G2 = [14.47, 13.7, 7.36, 14.09, 14.86, 17.57, 3.87, 14.09];
    var p2 = '<section class="fp-page fp-land fp-hw" data-tab="순찰점검 2쪽" data-k="j2"><table class="hw hw2">' + cols(G2) +
      '<tr class="h130"><td colspan="8" class="hw-cap">청사내의 순찰점검사항</td></tr>' +
      '<tr class="h170">' + th(1, 1, '①순찰시간') + th(2, 1, '②발견사실 및 처리개요') + th(1, 1, '③순찰자') + th(1, 1, '④순찰시간') + th(2, 1, '⑤발견사실 및 처리개요') + th(1, 1, '⑥순찰자') + '</tr>' +
      patRows +
      '<tr class="h132">' + th(1, 1, '⑦연락사항') + th(1, 1, '⑧연락기관') + th(2, 1, '⑨수화자소속·직명') + th(1, 1, '⑩수화자성명') + th(1, 1, '⑪송화자성명') + th(2, 1, '⑫이상유무') + '</tr>' +
      callRows +
      '<tr class="h412">' + th(1, 1, '⑬<br>비 고') + td(7, 1, pre(note), 'l') + '</tr></table></section>';

    // 3쪽: 당직근무자 보안점검표 (1회차 실별 기록)
    // 칸 제목은 실제 서식처럼 두 줄 (관리자가 새로 만든 항목은 이름 그대로), 결과는 정상 · 불량
    var SP = '&nbsp;';
    var CK_HEAD = { '최종퇴청자 보안점검': '최종퇴청자<br>보안점검', '서류보관 상태': '서류보관<br>상' + SP + SP + SP + SP + '태', '소등 상태': '소등상태', '화기단속 상태': '화기단속<br>상' + SP + SP + SP + SP + '태', '문단속 상태': '문단속<br>상' + SP + SP + '태' };
    var ckRows = '';
    // 기록 당시 구역·실을 지키기: 관리자가 지운 구역이나 이름을 바꾼 실도 그날 점검 기록이 있으면 표에 남깁니다.
    var ckLocs = D.locations.slice();
    live(r1).forEach(function (v) {
      if (v.checklist && v.checklist.rooms && !ckLocs.some(function (l) { return l.id === v.locId; })) ckLocs.push({ id: v.locId, name: '삭제된 구역', place: '', rooms: [] });
    });
    ckLocs.forEach(function (l) {
      var vs = r1 ? live(r1).filter(function (v) { return v.locId === l.id; }) : [];
      var v = vs.length ? mergeLoc(vs) : null;   // 실별 점검은 실마다 마지막 결과로 합침
      var byRoom = {};
      var rs = roomsOf(l);
      // 실 id가 있는 기록은 지금 실 이름으로 (실 이름을 바꿔도 같은 줄), 예전 기록은 적힌 이름
      (v && v.checklist && v.checklist.rooms || []).forEach(function (x) { var m = x.roomId && rs.filter(function (y) { return y.id === x.roomId; })[0]; byRoom[m ? m.name : x.room] = x; });
      Object.keys(byRoom).forEach(function (name) { if (!rs.some(function (x) { return x.name === name; })) rs.push({ name: name, restricted: false }); });
      if (!rs.length) return;
      rs.forEach(function (x, idx) {
        var head = idx === 0 ? '<th rowspan="' + rs.length + '" class="v">' + esc(l.place) + '<br>' + esc(l.name) + '</th>' : '';
        if (x.restricted) { ckRows += '<tr>' + head + cell(x.name, 'l') + '<td class="gray" colspan="6"></td>' + cell('보호(통제)구역', 'small') + '</tr>'; return; }
        var rr = byRoom[x.name];
        if (!v) { ckRows += '<tr>' + head + cell(x.name, 'l') + '<td class="need"></td><td class="need"></td><td class="need"></td><td class="need"></td><td class="need"></td><td class="need"></td><td class="need"></td></tr>'; return; }
        // 실별 점검에서 '이상'만 누르고 항목을 고르지 않은 실: 점검 칸을 묶어 '불량 · 항목 미기재' (정상으로 적지 않음)
        if (rr && rr.result === 'bad' && !(rr.bad || []).length) { ckRows += '<tr>' + head + cell(x.name, 'l') + '<td class="bad" colspan="' + D.commonItems.length + '">불량 · 항목 미기재</td>' + cell(ckTime(rr), rr.qrAt ? '' : 'small') + cell(rr.overtime ? rr.overtime + '명' : '') + '</tr>'; return; }
        ckRows += '<tr>' + head + cell(x.name, 'l') + D.commonItems.map(function (it) {
          return cell(rr ? ((rr.bad || []).indexOf(it) >= 0 ? '불량' : '정상') : '', rr && (rr.bad || []).indexOf(it) >= 0 ? 'bad' : '');
        }).join('') + cell(rr && v ? ckTime(rr) : '', rr && !rr.qrAt ? 'small' : '') + cell(rr && rr.overtime ? rr.overtime + '명' + (rr.overtimeNames && rr.overtimeNames.length ? ' ' + rr.overtimeNames.join(', ') : '') : '', rr && rr.overtimeNames && rr.overtimeNames.length ? 'small' : '') + '</tr>';
      });
    });
    var p3 = '<section class="fp-page" data-tab="보안점검표" data-k="ck"><div class="fp-head"><div><h1>당직근무자 보안점검표</h1>' +
      '<p>당직일자: ' + esc(dateStr) + '</p><p>당 직 명: ' + esc(st.shift ? st.shift.kind : '') + '   소속: ' + esc(duty.dept || '') + '   직급: ' + esc(duty.grade || '') + '   성명: ' + esc(duty.name || '') + '   ' + (signImg || '<span class="need">(서명 필요)</span>') + '</p></div>' +
      '<table class="fp-sign"><tr><th>실무관</th><th>주무관</th><th>사무관</th></tr><tr><td></td><td>전결</td><td></td></tr></table></div>' +
      '<table class="fp fp-ck"><tr><th>층</th><th>보안점검 대상 부서(실)명</th>' + D.commonItems.map(function (it) { return '<th>' + (CK_HEAD[it] || esc(it)) + '</th>'; }).join('') + '<th>점검시간</th><th>초과근무자</th></tr>' +
      ckRows + '</table>' +
      '<div class="fp-foot"><p><strong>※ 보안점검표 작성 시 유의사항</strong></p>' +
      '<p>1. 평일 숙직: e-사람 최종퇴청자 입력 현황과 대조해 누락·특이 실을 확인 (앱 연동 전, 수기 대조)</p>' +
      '<p>2. 휴일 일·숙직: 전 실 점검 후 결과를 기록해 다음 근무자에게 인계</p>' +
      '<p>3. 점검시간은 당직일지 순찰시간 중 1회 범위와 일치' + (r1 ? ' (1회차 순찰 ' + T(r1.startedAt) + '~' + (r1.endedAt ? T(r1.endedAt) : '진행 중') + ' → 자동으로 맞춤)' : '') + '</p></div></section>';
    return p1 + p1b + p2 + p3;
  }

  window.Forms = { printHtml: printHtml, reportSections: reportSections, reportItems: reportItems, fixHeads: fixHeads };
})();
