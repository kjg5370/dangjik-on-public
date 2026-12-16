// 점검 기록으로 당직일지 초안을 만듭니다.
// 지금은 정해진 양식(템플릿)으로 작성하며, 다음 단계에서 AI 문장 작성을 붙입니다.
// AI 연결이 실패해도 이 템플릿 결과를 그대로 쓸 수 있습니다.
(function () {
  var DAYS = ['일', '월', '화', '수', '목', '금', '토'];

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function date(iso) {
    var d = new Date(iso);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '(' + DAYS[d.getDay()] + ')';
  }
  function time(iso) {
    var d = new Date(iso);
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function build(state, demo) {
    var staff = demo.staff.find(function (s) { return s.id === state.session.staffId; });
    var locs = demo.locations;
    var done = locs.filter(function (l) { return state.inspections[l.id]; });
    var todo = locs.filter(function (l) { return !state.inspections[l.id]; });
    var bad = done.filter(function (l) { return state.inspections[l.id].status === 'issue'; });
    var openIssues = state.issues.filter(function (i) { return i.status !== '완료'; });

    function locName(id) {
      var l = locs.find(function (x) { return x.id === id; });
      return l ? l.name + '(' + l.place + ')' : id;
    }
    function contactOf(id) {
      var l = locs.find(function (x) { return x.id === id; });
      return l && demo.contacts.find(function (c) { return c.deptId === l.deptId; });
    }

    var lines = [];
    lines.push('당직근무일지');
    lines.push('');
    lines.push('근무일: ' + date(state.session.startedAt) + '   근무자: ' + staff.name + '(' + staff.dept + ')');
    lines.push('근무 시작: ' + time(state.session.startedAt) + '   작성: ' + time(new Date().toISOString()));
    lines.push('');

    lines.push('1. 순찰 결과 (' + locs.length + '곳 중 ' + done.length + '곳 점검, 이상 ' + bad.length + '곳, 미점검 ' + todo.length + '곳)');
    done
      .slice()
      .sort(function (a, b) { return state.inspections[a.id].at < state.inspections[b.id].at ? -1 : 1; })
      .forEach(function (l) {
        var r = state.inspections[l.id];
        var line = '- ' + time(r.at) + ' ' + locName(l.id) + ': ';
        if (r.status === 'ok') {
          line += '이상 없음';
        } else {
          line += '이상 - ' + r.badItems.join(', ');
        }
        if (r.photos && r.photos.length) line += ' (사진 ' + r.photos.length + '장)';
        lines.push(line);
      });
    todo.forEach(function (l) { lines.push('- 미점검: ' + locName(l.id)); });
    lines.push('');

    lines.push('2. 이상 상황 및 조치');
    if (!state.issues.length) {
      lines.push('- 해당 없음');
    }
    state.issues.forEach(function (i, n) {
      var c = contactOf(i.locId);
      lines.push((n + 1) + ') [' + i.type + '] ' + locName(i.locId) + ' - 발견 ' + time(i.createdAt));
      if (i.memo) lines.push('   상황: ' + i.memo);
      if (c) lines.push('   보고 대상: ' + c.dept + ' ' + c.name + ' ' + c.role);
      i.history.slice(1).forEach(function (h) {
        lines.push('   ' + time(h.at) + ' ' + h.status + (h.text ? ': ' + h.text : ''));
      });
      lines.push('   현재 상태: ' + i.status);
    });
    lines.push('');

    lines.push('3. 인계 사항');
    var handover = 0;
    openIssues.forEach(function (i) {
      lines.push('- ' + locName(i.locId) + ' ' + i.type + ' 건이 \'' + i.status + '\' 상태이니 처리 결과를 확인 바랍니다.');
      handover++;
    });
    if (todo.length) {
      lines.push('- 미점검 장소(' + todo.map(function (l) { return l.name; }).join(', ') + ')를 확인 바랍니다.');
      handover++;
    }
    if (!handover) lines.push('- 특이사항 없음');

    return lines.join('\n');
  }

  window.Journal = { build: build, time: time, date: date };
})();
