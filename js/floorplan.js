// 순찰 평면도 (16×20): 층마다 고정 격자(가로 16 × 세로 20, 한 칸 약 3m)를 관리자가 칸별로 칠합니다. 자동 배치는 하지 않습니다.
// 앱 순찰 지도(js/app.js)와 관리자 '설정 › 순찰 › 평면도 · 안전시설'(js/admin.js)가 같이 씁니다.
// 칸 값: 'c' 복도 · 's' 계단 · 'e' 엘리베이터 · 'w' 화장실 · '.' 빈칸(건물 밖)
//        'r:구역id|실 이름' 점검 실(순찰 구역의 실) · 'o:이름' 기타 실(지도에만 보이고 점검 안 함)
// 저장 모양: { cells: [[칸 값 × 16] × 20] } (관리자가 저장한 것) 또는 { keys: {글자: 칸 값}, rows: ['A A B …' × 행] } (js/data.js 기본값)
//   예전 8 × 10 모양(기본값 · 예전에 저장한 평면도)은 읽을 때 한 칸을 2 × 2로 늘려 같은 모양으로 씁니다.
(function () {
  var COLS = 16, ROWS = 20, OLD_COLS = 8, OLD_ROWS = 10;
  var FIXED = { c: '복도', s: '계단', e: 'EV', w: '화장실', '.': '' };

  // 층 키 (층별 구역): 장소 이름 그대로 = 건물 + 층 (예: '본관 1층', 'A동 2층', '별관'). 순찰 구역 하나 = 층(건물) 하나
  function floorKey(place) { return String(place || '').trim().replace(/\s+/g, ' ') || '1층'; }
  function floorLabel(k) { return k; }
  // 정렬: 건물 이름(본관 먼저) → 층 번호(지하 B1은 1층 앞)
  function floorParts(k) {
    var m = /^(.*?)\s*(B?)(\d+)층$/.exec(k), b = m ? m[1] : k;
    return { b: b, main: /본관/.test(b) || b === '' ? 0 : 1, n: m ? (m[2] ? -Number(m[3]) : Number(m[3])) : 0 };
  }
  function floorSort(a, b) {
    var x = floorParts(a), y = floorParts(b);
    return x.main - y.main || (x.b < y.b ? -1 : x.b > y.b ? 1 : 0) || x.n - y.n;
  }

  // 저장 모양 → 20 × 16 칸 값 배열 (모양이 틀리면 null). 8 × 10이면 2배로 늘림
  function cells(p) {
    if (!p) return null;
    var g = null;
    if (Array.isArray(p.cells)) g = p.cells.map(function (r) { return Array.isArray(r) ? r.map(String) : []; });
    else if (Array.isArray(p.rows) && p.keys) g = p.rows.map(function (r) { return String(r).trim().split(/\s+/).map(function (t) { return FIXED[t] !== undefined ? t : (p.keys[t] || '.'); }); });
    if (!g) return null;
    if (g.length === OLD_ROWS && g.every(function (r) { return r.length === OLD_COLS; })) {
      var big = [];
      g.forEach(function (r) { var row = []; r.forEach(function (v) { row.push(v, v); }); big.push(row, row.slice()); });
      g = big;
    }
    if (g.length !== ROWS || g.some(function (r) { return r.length !== COLS; })) return null;
    return g;
  }
  function blank() { var g = []; for (var y = 0; y < ROWS; y++) { g.push([]); for (var x = 0; x < COLS; x++) g[y].push('.'); } return g; }

  // 칸 값 풀기: { kind: corr|stair|ev|wc|void|room|other, locId, room, name }
  function parse(v) {
    v = String(v || '.');
    if (v === 'c') return { kind: 'corr', name: '' };
    if (v === 's') return { kind: 'stair', name: '계단' };
    if (v === 'e') return { kind: 'ev', name: 'EV' };
    if (v === 'w') return { kind: 'wc', name: '화장실' };
    if (v.indexOf('r:') === 0) { var i = v.indexOf('|'); return { kind: 'room', locId: v.slice(2, i), room: v.slice(i + 1), name: v.slice(i + 1) }; }
    if (v.indexOf('o:') === 0) return { kind: 'other', name: v.slice(2) };
    return { kind: 'void', name: '' };
  }
  function roomVal(locId, room) { return 'r:' + locId + '|' + room; }
  // 복도처럼 그리는 칸: 복도, 이름에 '복도'가 들어간 실(예: 병동 복도 — 점검 실이지만 벽 없이 복도 모양)
  function corrLike(v) { var p = parse(v); return p.kind === 'corr' || ((p.kind === 'room' || p.kind === 'other') && /복도/.test(p.name)); }

  // 블록 안에서 가장 큰 직사각형(이름 자리). ㄱ자 · 링 모양 복도도 칸 밖에 이름이 뜨지 않게 합니다.
  function biggestRect(R) {
    var w = R.x2 - R.x1 + 1, h = R.y2 - R.y1 + 1, on = [], y, x;
    for (y = 0; y < h; y++) { on.push([]); for (x = 0; x < w; x++) on[y].push(0); }
    R.cells.forEach(function (c) { on[c[1] - R.y1][c[0] - R.x1] = 1; });
    if (R.cells.length === w * h) return { x: R.x1, y: R.y1, w: w, h: h };
    // 누적 합으로 사각형이 다 차 있는지 바로 확인
    var S = [];
    for (y = 0; y <= h; y++) { S.push([]); for (x = 0; x <= w; x++) S[y].push(y && x ? on[y - 1][x - 1] + S[y - 1][x] + S[y][x - 1] - S[y - 1][x - 1] : 0); }
    var best = { x: R.cells[0][0], y: R.cells[0][1], w: 1, h: 1 }, ba = 1;
    for (var y1 = 0; y1 < h; y1++) for (var x1 = 0; x1 < w; x1++) {
      if (!on[y1][x1]) continue;
      for (var y2 = y1; y2 < h; y2++) {
        if (!on[y2][x1]) break;
        for (var x2 = x1; x2 < w; x2++) {
          var a = (x2 - x1 + 1) * (y2 - y1 + 1);
          if (S[y2 + 1][x2 + 1] - S[y1][x2 + 1] - S[y2 + 1][x1] + S[y1][x1] !== a) break;
          if (a > ba) { ba = a; best = { x: R.x1 + x1, y: R.y1 + y1, w: x2 - x1 + 1, h: y2 - y1 + 1 }; }
        }
      }
    }
    return best;
  }

  // 그리기: deco(v, info) → { cls: 추가 클래스, tag: 'button'|'div', attrs: '추가 속성', sub: 이름 밑 작은 글, label: 이름 바꿔 보이기 }
  //   칸을 그릴 때 info에 x · y(칸 위치)가 들어 있고, 이름을 그릴 때는 없습니다.
  // opts.editor: 관리자 칠하기용(모든 칸을 버튼으로, 칸마다 data-x · data-y) · opts.under: 칸 아래 깔 것(도면 밑그림) · opts.extra: 칸 위에 얹을 것
  function render(g, deco, opts) {
    opts = opts || {};
    function at(x, y) { return x < 0 || y < 0 || x >= COLS || y >= ROWS ? '.' : g[y][x]; }
    // 블록: 같은 값이면서 상하좌우로 붙은 칸끼리만 한 덩어리. 떨어져 있으면 이름 · 문을 따로 붙입니다(예: 계단 두 곳).
    var blockOf = [], order = [];
    for (var y = 0; y < ROWS; y++) { blockOf.push([]); for (var x = 0; x < COLS; x++) blockOf[y].push(null); }
    for (y = 0; y < ROWS; y++) for (x = 0; x < COLS; x++) {
      if (blockOf[y][x]) continue;
      var v = g[y][x], R = { v: v, cells: [], x1: x, y1: y, x2: x, y2: y, door: null }, stack = [[x, y]];
      blockOf[y][x] = R; order.push(R);
      while (stack.length) {
        var c = stack.pop(), cx0 = c[0], cy0 = c[1];
        R.cells.push(c);
        R.x1 = Math.min(R.x1, cx0); R.y1 = Math.min(R.y1, cy0); R.x2 = Math.max(R.x2, cx0); R.y2 = Math.max(R.y2, cy0);
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
          var nx = cx0 + d[0], ny = cy0 + d[1];
          if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS || blockOf[ny][nx] || g[ny][nx] !== v) return;
          blockOf[ny][nx] = R; stack.push([nx, ny]);
        });
      }
      R.cells.sort(function (a, b) { return a[1] - b[1] || a[0] - b[0]; });   // 문은 위 왼쪽 칸부터 찾음
    }
    // 문: 실(점검 · 기타, 복도 모양 제외) 블록마다 복도 모양 칸에 닿는 첫 벽
    order.forEach(function (R) {
      var v = R.v, p = parse(v);
      if ((p.kind !== 'room' && p.kind !== 'other') || corrLike(v)) return;
      for (var i = 0; i < R.cells.length && !R.door; i++) {
        var cx = R.cells[i][0], cy = R.cells[i][1];
        [['b', 0, 1], ['t', 0, -1], ['r', 1, 0], ['l', -1, 0]].some(function (d) {
          if (corrLike(at(cx + d[1], cy + d[2]))) { R.door = { x: cx, y: cy, side: d[0] }; return true; }
          return false;
        });
      }
    });
    var W = 100 / COLS, H = 100 / ROWS, html = opts.under || '';
    for (y = 0; y < ROWS; y++) for (x = 0; x < COLS; x++) {
      var val = g[y][x], info = parse(val);
      info.x = x; info.y = y;
      var d = deco ? deco(val, info) || {} : {};
      var walls = '';
      if (info.kind !== 'void' || opts.editor) [['t', 0, -1], ['r', 1, 0], ['b', 0, 1], ['l', -1, 0]].forEach(function (s) {
        var nb = at(x + s[1], y + s[2]);
        if (nb === val) return;
        if (info.kind === 'void' && parse(nb).kind === 'void') return;
        walls += corrLike(val) && corrLike(nb) ? ' dw' + s[0] : ' w' + s[0];   // 복도끼리는 가는 점선, 나머지는 벽
      });
      var R2 = blockOf[y][x], door = R2.door && R2.door.x === x && R2.door.y === y ? '<span class="fpc-door is-' + R2.door.side + '" aria-hidden="true"></span>' : '';
      var tag = opts.editor ? 'button' : (d.tag || 'div');
      html += '<' + tag + (tag === 'button' ? ' type="button"' : '') + ' class="fpc fpc-' + info.kind + (corrLike(val) ? ' is-corr' : '') + walls + (d.cls ? ' ' + d.cls : '') + '"' +
        ' style="left:' + (x * W) + '%;top:' + (y * H) + '%;width:' + W + '%;height:' + H + '%"' +
        (opts.editor ? ' data-x="' + x + '" data-y="' + y + '"' : '') + (d.attrs || '') + '>' + door + '</' + tag + '>';
    }
    // 이름: 블록 안 가장 큰 사각형 가운데 (누르기는 칸이 받음). 가늘고 긴 곳(세로 복도)은 세로 글씨
    order.forEach(function (R) {
      var v = R.v, p = parse(v);
      var d = deco ? deco(v, p) || {} : {};
      var name = d.label !== undefined ? d.label : (p.kind === 'corr' ? '' : p.name);
      if (!name && !d.sub) return;
      var b = biggestRect(R), tall = b.h >= b.w * 3 && b.w <= 2;
      html += '<span class="fpl fpl-' + p.kind + (corrLike(v) ? ' is-corr' : '') + (tall ? ' is-tall' : '') + (d.lcls ? ' ' + d.lcls : '') + '" style="left:' + (b.x * W) + '%;top:' + (b.y * H) + '%;width:' + (b.w * W) + '%;height:' + (b.h * H) + '%" aria-hidden="true">' +
        (name ? '<b>' + esc(name) + '</b>' : '') + (d.sub ? '<small>' + esc(d.sub) + '</small>' : '') + '</span>';
    });
    return '<div class="fp-map' + (opts.editor ? ' is-editor' : '') + (opts.under ? ' has-under' : '') + '" style="aspect-ratio:' + COLS + ' / ' + ROWS + '">' + html + (opts.extra || '') + '</div>';
  }
  // 칸들의 가운데(%): 현재 위치 표시용
  function centerOf(g, test) {
    var n = 0, sx = 0, sy = 0;
    for (var y = 0; y < ROWS; y++) for (var x = 0; x < COLS; x++) if (test(g[y][x])) { n++; sx += x + 0.5; sy += y + 0.5; }
    return n ? { x: sx / n * 100 / COLS, y: sy / n * 100 / ROWS } : null;
  }
  // 안전시설 표시: 관리자가 층마다 칸 위에 찍는 비상구 · 제세동기 · 소화전. 칸 칠하기와 따로 저장(floorMarks { 층: [{ t, x, y }] })
  var MARKS = {
    exit: { name: '비상구', svg: '<path d="M4 3h9v18H4z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="16.5" cy="5.5" r="1.8"/><path d="M15 9l-2.5 4 2.5 1.5-1 5M15 9l3 2.5 2.5-.5M14 14l3.5 1.5 1 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' },
    aed: { name: '제세동기', svg: '<path d="M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z"/><path d="M13 7.5l-3 5h3l-2 4.5" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' },
    hydrant: { name: '소화전', svg: '<rect x="4" y="3" width="16" height="18" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="11" r="4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="11" r="1.4"/><path d="M8 18h8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' }
  };
  function markIcon(t) { var m = MARKS[t]; return m ? '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' + m.svg + '</svg>' : ''; }
  // 저장 모양 → [{ t, x, y }] (틀린 것은 버림, 칸 하나에 하나)
  function marks(list) {
    var seen = {};
    return (Array.isArray(list) ? list : []).filter(function (m) {
      if (!m || !MARKS[m.t] || !(m.x >= 0 && m.x < COLS && m.y >= 0 && m.y < ROWS) || m.x % 1 || m.y % 1 || seen[m.x + ',' + m.y]) return false;
      seen[m.x + ',' + m.y] = 1; return true;
    }).map(function (m) { return { t: m.t, x: m.x, y: m.y }; });
  }
  // 평면 지도 위에 얹을 표시 (render opts.extra로). 누르기는 칸이 받음
  function marksHtml(list) {
    var W = 100 / COLS, H = 100 / ROWS;
    return marks(list).map(function (m) {
      return '<span class="fp-mk fp-mk-' + m.t + '" style="left:' + ((m.x + 0.5) * W) + '%;top:' + ((m.y + 0.5) * H) + '%" title="' + MARKS[m.t].name + '" role="img" aria-label="' + MARKS[m.t].name + '">' + markIcon(m.t) + '</span>';
    }).join('');
  }
  // 범례: 이 층에 있는 표시 종류만
  function marksLegend(list) {
    var has = {}; marks(list).forEach(function (m) { has[m.t] = 1; });
    return Object.keys(MARKS).filter(function (t) { return has[t]; }).map(function (t) {
      return '<span><i class="fp-mk fp-mk-' + t + ' is-lg">' + markIcon(t) + '</i>' + MARKS[t].name + '</span>';
    }).join('');
  }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  window.FloorPlan = { COLS: COLS, ROWS: ROWS, floorKey: floorKey, floorLabel: floorLabel, floorSort: floorSort,
    cells: cells, blank: blank, parse: parse, roomVal: roomVal, corrLike: corrLike, render: render, centerOf: centerOf,
    MARKS: MARKS, markIcon: markIcon, marks: marks, marksHtml: marksHtml, marksLegend: marksLegend };
})();
