// 순찰 지도 3D:
// 관리자가 칠한 칸 지도(js/floorplan.js, 16 × 20)에서 벽 · 문(열린 문짝) · 계단을 자동으로 세워 대각선에서 내려다보는 모형으로 그립니다.
//   - 기울기 고정(55도), ↺ ↻ 90도씩 돌리기. 한 손가락 · 마우스로 끌면 지도 가운데를 중심으로 아무 각도로나 돌림(땅 격자 · 방위 표시가 함께 돎).
//     두 손가락은 확대 · 옮기기, 마우스는 휠로 확대 · Shift+끌기로 옮기기. 카메라 쪽 앞벽은 낮게 깎아 방 안이 보이게(돌리면 깎이는 벽도 바뀜).
//   - 실 바닥 옅은 색 = 점검 상태. 이름표는 돌려도 정면을 보게 세움(누를 수 있는 실은 버튼 → onPick).
//   - 현재 위치 = 이번 회차에서 마지막으로 찍은 구역(GPS 아님). 거기서 가장 가까운 '점검 전' 실까지 복도 칸만 지나는 길을 점선으로.
//   - 확대(05-3b): 기본 125%, 두 손가락 벌리기 · 오므리기 / +− / 마우스 휠로 100~300%, 한 손가락으로 끌어 옮기기.
//   - 이름 정리(05-3b): 중요도(1 다음 · 조치중, 2 점검 전, 3 점검 끝, 4 병실 · 계단 등) — 100%는 1 · 2만, 150%는 3까지, 200% 이상은 전부.
//     (125%부터 3까지 보임)
//   - 평면 ↔ 3D 전환: 위에서 내려다본 평면 모습에서 비스듬히 기울어지며 들어오고, 평면으로 갈 때는 반대로 펴진 뒤 바뀜.
//     화면에서 이름끼리 겹치면 중요도 낮은(같으면 작은 실) 쪽을 숨김. 실보다 긴 이름은 줄여 쓰고 글자를 작게(원래 이름은 누르면 나오는 창에).
(function () {
  var COLS = 16, ROWS = 20, S = 21, MW = COLS * S, MH = ROWS * S;
  var WH = 26, WL = 5;                       // 벽 높이 · 앞벽(깎은) 높이 (px)
  var RZ = [-45, 45, 135, 225];              // 돌리기 4방향
  var TINT = { ok: '#CDEEDB', act: '#F6B8B1', fix: '#D6E2FA', todo: '#FFFFFF', now: '#EEF2FD', off: '#E3E6EC', other: '#F1F2F5' };   // 평면 지도 범례와 같은 색
  var ZMIN = 1, ZMAX = 3;
  var cur = null, keep = { ang: -45, z: 1.25 };   // 기본 확대 125% · 돌린 각도(도, 처음 -45 = 대각선)

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  // 이름 폭 어림(장면 px): 한글 1, 숫자 · 영문 0.6, 빈칸 0.3 글자 + 상태 점
  function estW(t, fs, dot) { var n = 0; for (var i = 0; i < t.length; i++) { var ch = t.charAt(i); n += ch === ' ' ? 0.3 : /[0-9A-Za-z]/.test(ch) ? 0.6 : 1; } return n * fs + (dot ? 11 : 0); }
  function camDir(rz) { var a = -rz * Math.PI / 180; return [-Math.sin(a), Math.cos(a)]; }

  // 칸 지도 → 블록(같은 값이면서 붙은 칸) · 문 · 이름 자리
  function blocksOf(g) {
    var FP = window.FloorPlan, id = [], out = [], y, x;
    for (y = 0; y < ROWS; y++) { id.push([]); for (x = 0; x < COLS; x++) id[y].push(0); }
    function at(x, y) { return x < 0 || y < 0 || x >= COLS || y >= ROWS ? undefined : g[y][x]; }
    for (y = 0; y < ROWS; y++) for (x = 0; x < COLS; x++) {
      if (id[y][x]) continue;
      var v = g[y][x], B = { v: v, cells: [], x1: x, y1: y, x2: x, y2: y }, st = [[x, y]];
      out.push(B); id[y][x] = out.length;
      while (st.length) {
        var c = st.pop(); B.cells.push(c);
        B.x1 = Math.min(B.x1, c[0]); B.y1 = Math.min(B.y1, c[1]); B.x2 = Math.max(B.x2, c[0]); B.y2 = Math.max(B.y2, c[1]);
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
          var nx = c[0] + d[0], ny = c[1] + d[1];
          if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS || id[ny][nx] || g[ny][nx] !== v) return;
          id[ny][nx] = out.length; st.push([nx, ny]);
        });
      }
      B.cells.sort(function (a, b) { return a[1] - b[1] || a[0] - b[0]; });
      var p = FP.parse(v); B.p = p;
      B.corr = FP.corrLike(v); B.void = p.kind === 'void';
      if (!B.corr && !B.void) for (var i = 0; i < B.cells.length && !B.door; i++) {
        var cx = B.cells[i][0], cy = B.cells[i][1];
        [[0, 1], [0, -1], [1, 0], [-1, 0]].some(function (d) {
          var n = at(cx + d[0], cy + d[1]);
          if (n !== undefined && FP.corrLike(n)) { B.door = { room: [cx, cy], corr: [cx + d[0], cy + d[1]] }; return true; }
          return false;
        });
      }
      B.rect = bigRect(B);
    }
    return { list: out, at: at };
  }
  // 블록 안 가장 큰 직사각형(이름 · 계단 자리)
  function bigRect(B) {
    var w = B.x2 - B.x1 + 1, h = B.y2 - B.y1 + 1, on = {}, best = { x: B.cells[0][0], y: B.cells[0][1], w: 1, h: 1 }, ba = 1;
    if (B.cells.length === w * h) return { x: B.x1, y: B.y1, w: w, h: h };
    B.cells.forEach(function (c) { on[c[0] + ',' + c[1]] = 1; });
    for (var y1 = B.y1; y1 <= B.y2; y1++) for (var x1 = B.x1; x1 <= B.x2; x1++) {
      if (!on[x1 + ',' + y1]) continue;
      var maxX = B.x2;
      for (var y2 = y1; y2 <= B.y2 && on[x1 + ',' + y2]; y2++) {
        var x2 = x1; while (x2 + 1 <= maxX && on[(x2 + 1) + ',' + y2]) x2++;
        maxX = x2;
        var a = (maxX - x1 + 1) * (y2 - y1 + 1);
        if (a > ba) { ba = a; best = { x: x1, y: y1, w: maxX - x1 + 1, h: y2 - y1 + 1 }; }
      }
    }
    return best;
  }
  // 복도 칸만 지나는 가장 짧은 길(BFS)
  function shortest(BK, from, isGoal) {
    var FP = window.FloorPlan, key = function (p) { return p[0] + ',' + p[1]; }, prev = {}, q = [from], hit = null;
    prev[key(from)] = null;
    while (q.length) {
      var c = q.shift();
      if (isGoal(c)) { hit = c; break; }
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
        var n = [c[0] + d[0], c[1] + d[1]], v = BK.at(n[0], n[1]);
        if (v === undefined || !FP.corrLike(v) || key(n) in prev) return;
        prev[key(n)] = c; q.push(n);
      });
    }
    if (!hit) return null;
    var path = []; for (var p = hit; p; p = prev[key(p)]) path.unshift(p);
    return path;
  }

  function stop() { if (cur) { cur.destroy(); cur = null; } }

  // opts: { grid, info(v, parsed) → { name, st, pick, aria }, here: 구역 id | null, onPick(pick), onFail(msg), onRoute(r | null), enter: 평면에서 넘어옴(기울어지며 들어옴) }
  function show(host, layer, opts) {
    stop();
    var FP = window.FloorPlan, g = opts.grid, BK = blocksOf(g), infos = {};
    function isVoid(v) { return v === undefined || FP.parse(v).kind === 'void'; }
    BK.list.forEach(function (B) { if (!B.void && !B.corr) infos[B.v] = infos[B.v] || opts.info(B.v, B.p) || {}; });
    var floors = '', walls = '', furn = '', labels = '', picks = [];   // picks: 바닥을 눌러 고를 수 있는 실(data-pk 번호)
    // 바닥: 복도는 흰색, 실은 점검 상태 옅은 색
    BK.list.forEach(function (B) {
      if (B.void) return;
      var inf = infos[B.v] || {}, bg = B.corr ? '#E7E9EE' : B.p.kind === 'stair' || B.p.kind === 'ev' || B.p.kind === 'wc' ? '#F4F5F7' : (TINT[inf.st] || TINT.other);
      var pk = inf.pick ? picks.push(inf.pick) - 1 : -1;
      B.cells.forEach(function (c) { floors += '<i' + (pk >= 0 ? ' data-pk="' + pk + '"' : '') + ' style="left:' + c[0] * S + 'px;top:' + c[1] * S + 'px;background:' + bg + '"></i>'; });
      if (B.p.kind === 'stair') {   // 계단: 단 6개
        var r = B.rect, L = r.x * S + 3, T = r.y * S + 3, W = r.w * S - 6, H = r.h * S - 6, n = 6;
        for (var i = 0; i < n; i++) furn += '<div class="m3c-bx" style="left:' + L + 'px;top:' + (T + i * H / n).toFixed(1) + 'px;width:' + W + 'px;height:' + (H / n).toFixed(1) + 'px;--bh:' + (3 + i * 3.5) + 'px"><i class="fs"></i><i class="fn"></i><i class="fe"></i><i class="fw"></i><i class="ft"></i></div>';
      }
    });
    // 벽 · 문: 서로 다른 칸이 맞닿은 변. 앞벽 여부는 돌리기 4방향마다 미리 계산(f0~f3)
    var doorKey = {}, doors = '';   // 문: 세운 문짝 대신 바닥에 문짝 선 · 열리는 길(호)만 그림 (세운 문짝이 빈 이름표처럼 보여서)
    BK.list.forEach(function (B) { if (B.door) doorKey[B.door.room.join(',') + '|' + B.door.corr.join(',')] = 1; });
    for (var y = 0; y < ROWS; y++) for (var x = 0; x < COLS; x++) {
      var v = g[y][x]; if (isVoid(v)) continue;
      [[0, -1], [0, 1], [-1, 0], [1, 0]].forEach(function (d) {
        var dx = d[0], dy = d[1], nv = BK.at(x + dx, y + dy);
        if (nv === v) return;
        var cA = FP.corrLike(v), cB = nv !== undefined && FP.corrLike(nv);
        if (cA && cB) return;
        if (cA && !isVoid(nv)) return;                                   // 복도 ↔ 실 벽은 실 쪽에서
        if (!cA && !cB && !isVoid(nv) && (dx < 0 || dy < 0)) return;       // 실 ↔ 실은 한 번만
        var room2 = !isVoid(nv) && !cB, front = '';
        RZ.forEach(function (rz, k) { var cd = camDir(rz), dot = dx * cd[0] + dy * cd[1]; if (dot > 0.3 || (room2 && dot < -0.3)) front += ' f' + k; });
        var mx = (x + 0.5 + dx * 0.5) * S, my = (y + 0.5 + dy * 0.5) * S, ang = dy !== 0 ? 0 : 90, ux = dy !== 0 ? 1 : 0, uy = dy !== 0 ? 0 : 1;
        function seg(c0, len, cls, a2) {
          walls += '<i class="w' + cls + front + '" style="left:' + (mx + ux * c0).toFixed(2) + 'px;top:' + (my + uy * c0).toFixed(2) + 'px;width:' + len.toFixed(2) + 'px;transform:rotateZ(' + (a2 === undefined ? ang : a2) + 'deg) rotateX(90deg)"></i>';
        }
        if (doorKey[x + ',' + y + '|' + (x + dx) + ',' + (y + dy)]) {
          seg(-S / 2, S * 0.22, ''); seg(S * 0.28, S * 0.22, '');
          // 경첩(문틈 한쪽 끝)에서 방 안쪽으로 열린 문짝 선 + 닫힌 자리까지 호
          var rr = S * 0.5, hx = mx - ux * S * 0.28, hy = my - uy * S * 0.28, ox = hx - dx * rr, oy = hy - dy * rr, ex = hx + ux * rr, ey = hy + uy * rr;
          var sw = ((-dx) * uy - (-dy) * ux) > 0 ? 1 : 0;
          doors += '<path class="dk" d="M' + hx.toFixed(1) + ' ' + hy.toFixed(1) + ' L' + ox.toFixed(1) + ' ' + oy.toFixed(1) + '"/><path class="da" d="M' + ox.toFixed(1) + ' ' + oy.toFixed(1) + ' A' + rr.toFixed(1) + ' ' + rr.toFixed(1) + ' 0 0 ' + sw + ' ' + ex.toFixed(1) + ' ' + ey.toFixed(1) + '"/>';
          return;
        }
        seg(-S / 2, S, isVoid(nv) ? ' o' : '');
      });
    }
    // 현재 위치 · 다음 실 · 길
    var start = null, route = null, nextB = null;
    if (opts.here) BK.list.some(function (B) { if (B.door && B.p.kind === 'room' && B.p.locId === opts.here) { start = B; return true; } return false; });
    if (start) {
      var goals = {};
      BK.list.forEach(function (B) { var inf = infos[B.v]; if (B.door && B !== start && inf && inf.pick && (inf.st === 'todo' || inf.st === 'now')) goals[B.door.corr.join(',')] = B; });
      var path = shortest(BK, start.door.corr, function (c) { return !!goals[c.join(',')]; });
      if (path) { nextB = goals[path[path.length - 1].join(',')]; route = [start.door.room].concat(path, [nextB.door.room]); }
    }
    var meters = route ? (route.length - 1) * 3 : 0, extra = doors ? '<svg class="m3c-doors" width="' + MW + '" height="' + MH + '" viewBox="0 0 ' + MW + ' ' + MH + '" aria-hidden="true">' + doors + '</svg>' : '';
    if (route) {
      var pts = route.map(function (c) { return [(c[0] + 0.5) * S, (c[1] + 0.5) * S]; });
      var turn = pts.filter(function (p, i) { return i === 0 || i === pts.length - 1 || !((pts[i - 1][0] === p[0] && p[0] === pts[i + 1][0]) || (pts[i - 1][1] === p[1] && p[1] === pts[i + 1][1])); });
      var dd = 'M' + turn.map(function (p) { return p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' L');
      extra += '<svg class="m3c-route" width="' + MW + '" height="' + MH + '" viewBox="0 0 ' + MW + ' ' + MH + '" aria-hidden="true"><path d="' + dd + '" stroke="#fff" stroke-width="7"/><path d="' + dd + '" stroke="#2449D8" stroke-width="4"/></svg>';
    }
    if (start) {
      var hx = (start.door.corr[0] + 0.5) * S, hy = (start.door.corr[1] + 0.5) * S;
      extra += '<span class="m3c-here" style="left:' + hx + 'px;top:' + hy + 'px"><i class="m3c-acc"></i><i class="m3c-dot"></i></span>';
      labels += '<div class="m3c-lb is-here" style="left:' + hx + 'px;top:' + hy + 'px"><span class="m3c-pin">현재 위치</span></div>';
    }
    // 안전시설 표시: 칸 가운데 세워 둔 작은 표지 (이름 겹침 숨기기와 따로)
    FP.marks(opts.marks).forEach(function (m) {
      var nm = FP.MARKS[m.t].name;
      extra += '<div class="m3c-mk" style="left:' + ((m.x + 0.5) * S) + 'px;top:' + ((m.y + 0.5) * S) + 'px"><span class="fp-mk fp-mk-' + m.t + '" role="img" aria-label="' + nm + '" title="' + nm + '">' + FP.markIcon(m.t) + '</span></div>';
    });
    // 이름표
    BK.list.forEach(function (B) {
      if (B.void || B.corr) return;
      var inf = infos[B.v] || {}, r = B.rect, fixed = ['stair', 'ev', 'wc'].indexOf(B.p.kind) >= 0;
      var cls = 'm3c-lb' + (B === nextB ? ' is-next' : '') + (inf.st === 'act' ? ' is-act' : '') + (fixed || !inf.st || inf.st === 'other' ? ' is-mu' : '');
      var pin = B === nextB ? '다음 · ' + meters + 'm' : inf.st === 'act' ? '조치중' : '';
      var dot = ['ok', 'act', 'fix', 'todo', 'now'].indexOf(inf.st) >= 0 ? '<i class="d-' + inf.st + '"></i>' : '';
      var full = inf.name || B.p.name || '', shown = full, fit = Math.max(r.w, r.h) * S * 0.95, small = false;
      if (estW(shown, 9.5, !!dot) > fit) { var ab = shown.replace(/\s*사무실$/, '').replace(/\s*준비실$/, '준비').trim(); if (ab) shown = ab; }
      if (estW(shown, 9.5, !!dot) > fit) small = true;
      var pri = B === nextB || inf.st === 'act' ? 1 : inf.st === 'todo' || inf.st === 'now' ? 2 : inf.st === 'ok' || inf.st === 'fix' ? 3 : 4;
      cls += ' p' + pri + (small ? ' sm' : '');
      var t = dot + esc(shown);
      labels += '<div class="' + cls + '"' + (shown !== full ? ' title="' + esc(full) + '"' : '') + ' style="left:' + ((r.x + r.w / 2) * S).toFixed(1) + 'px;top:' + ((r.y + r.h / 2) * S).toFixed(1) + 'px">' +
        (pin ? '<span class="m3c-pin">' + pin + '</span>' : '') +
        (inf.pick ? '<button type="button" class="m3c-t is-pick" data-loc="' + esc(inf.pick.loc) + '" data-s="' + esc(inf.pick.s) + '" data-room="' + esc(inf.pick.room) + '" aria-haspopup="dialog" aria-label="' + esc(inf.aria || inf.name) + '">' + t + '</button>'
          : '<span class="m3c-t">' + t + '</span>') + '</div>';
    });

    // 크기 맞춤: 마름모 폭(대각선)이 칸 폭에 맞게, 가운데
    var W = host.clientWidth || 340, H = host.clientHeight || 330;
    var sc = Math.min(W * 0.95 / ((COLS + ROWS) * S * 0.707), H * 0.95 / ((COLS + ROWS) * S * 0.707 * 0.574 + WH + 24));
    var ty = Math.round(H / 2 - MH / 2);   // 돌리는 중심(보는 곳)이 화면 한가운데에 오게
    // 카메라가 도는 모습: 건물 밖까지 넓은 바닥 격자(땅)를 깔아 돌릴 때 땅째 돌게 하고, 방위 표시(N)를 함께 돌림
    host.innerHTML = '<div class="m3c-wrap"><div class="m3c-scene">' +
      '<div class="m3c-ground" aria-hidden="true"></div>' +
      '<div class="m3c-fl">' + floors + '</div>' + extra + '<div class="m3c-walls">' + walls + '</div><div class="m3c-walls">' + furn + '</div>' + labels + '</div></div>' +
      '<div class="m3c-compass" aria-hidden="true"><i><b>N</b></i></div>' +
      '<p class="m3c-hint" aria-hidden="true">끌어서 돌리기 · 두 손가락으로 확대</p>' +
      '<div class="m3c-zoom" role="group" aria-label="확대"><button type="button" data-z="1" aria-label="확대">+</button><b></b><button type="button" data-z="-1" aria-label="축소">−</button></div>';
    if (layer) layer.innerHTML = '';
    // 보는 곳(tg, 지도 가운데에서 떨어진 장면 px): 화면 가운데에 오는 지도 위 점. 돌리기 · 확대는 이 점을 중심으로(카메라가 이 점을 보며 돎)
    var compass = host.querySelector('.m3c-compass i');
    var scene = host.querySelector('.m3c-scene'), zTxt = host.querySelector('.m3c-zoom b'), pan = { x: 0, y: 0 }, ptrs = {}, base = null, dt = 0, raf = 0, moved = false, down0 = null, flat = !!opts.enter, snapping = false, snapT = 0;
    function apply() {
      var z = keep.z;
      pan.x = Math.max(-MW / 2, Math.min(MW / 2, pan.x)); pan.y = Math.max(-MH / 2, Math.min(MH / 2, pan.y));
      // 앞벽 깎기는 4방향 중 가장 가까운 쪽 (끌어서 아무 각도로나 돌림)
      scene.className = 'm3c-scene r' + (((Math.round((keep.ang + 45) / 90) % 4) + 4) % 4) + ' zl' + (z < 1.25 ? 1 : z < 2 ? 2 : 3) + (base ? ' is-drag' : '') + (flat ? ' is-flat' : '') + (snapping ? ' is-snap' : '');
      // 평면 모습(전환 중): 기울기 0 · 돌리기 0 → 위에서 내려다본 평면도와 같은 방향
      scene.style.setProperty('--rx', flat ? '0deg' : '55deg');
      scene.style.setProperty('--rz', flat ? '0deg' : keep.ang.toFixed(1) + 'deg');
      scene.style.transform = 'translate(0px,' + ty + 'px) rotateX(var(--rx)) rotateZ(var(--rz)) scale(' + (sc * z).toFixed(3) + ') translate(' + (-pan.x).toFixed(1) + 'px,' + (-pan.y).toFixed(1) + 'px)';
      if (compass) { compass.style.transform = 'rotate(' + (flat ? 0 : keep.ang.toFixed(1)) + 'deg)'; compass.style.transition = base && !snapping ? 'none' : (snapping ? 'none' : ''); }
      zTxt.textContent = Math.round(z * 100) + '%';
      later();
    }
    // 겹치는 이름 숨기기: 화면에 그려진 이름 상자를 재서 중요도 · 큰 실 순으로 놓고, 먼저 놓인 이름과 겹치면 숨김
    function declutter() {
      var els = [].slice.call(scene.querySelectorAll('.m3c-lb'));
      els.forEach(function (e) { e.classList.remove('is-hid'); });
      var items = els.map(function (e) {
        var t = e.querySelector('.m3c-t'), r = t ? t.getBoundingClientRect() : null, p = +((/\bp(\d)/.exec(e.className) || [])[1] || 4);
        return { e: e, r: r, p: p, a: r ? r.width * r.height : 0 };
      }).filter(function (x) { return x.r && x.r.width > 0; });
      items.sort(function (a, b) { return a.p - b.p || b.a - a.a; });
      var placed = [];
      items.forEach(function (x) {
        var hit = placed.some(function (q) { return x.r.left < q.right + 2 && q.left < x.r.right + 2 && x.r.top < q.bottom + 1 && q.top < x.r.bottom + 1; });
        if (hit) x.e.classList.add('is-hid'); else placed.push(x.r);
      });
    }
    function later() {   // 바로 한 번, 돌리기 · 확대 움직임(0.7초)이 끝난 뒤 한 번 더. 끄는 중에는 화면 그릴 때마다
      clearTimeout(dt);
      if (base) { if (!raf) raf = requestAnimationFrame(function () { raf = 0; declutter(); }); return; }
      declutter(); dt = setTimeout(declutter, 760);
    }
    // 많이 돌린 뒤 각도 정리: 보이는 모습은 같게 두고 각도만 -180~180도 안으로(움직임 없이). 평면으로 갈 때 여러 바퀴 돌지 않게
    function snap() {
      clearTimeout(snapT);
      var n = ((keep.ang + 180) % 360 + 360) % 360 - 180;
      if (Math.abs(n - keep.ang) < 0.01) return;
      snapping = true;
      keep.ang = n; apply();
      scene.getBoundingClientRect(); if (compass) compass.getBoundingClientRect();
      snapping = false; if (compass) compass.style.transition = '';
      scene.classList.remove('is-snap');
    }
    function zoomTo(z) { z = Math.max(ZMIN, Math.min(ZMAX, Math.round(z * 100) / 100)); var k = z / keep.z; keep.z = z; apply(); }
    // 화면에서 끈 거리(px) → 지도 위 거리(장면 px): 확대 · 기울기 · 돌린 각도를 거꾸로 (원근은 무시한 어림)
    function toMap(dx, dy) {
      var s = sc * keep.z, rx = flat ? 0 : 55 * Math.PI / 180, a = (flat ? 0 : keep.ang) * Math.PI / 180;
      var x = dx / s, y = dy / Math.cos(rx) / s;
      return { x: x * Math.cos(a) + y * Math.sin(a), y: -x * Math.sin(a) + y * Math.cos(a) };
    }
    function touches() { return Object.keys(ptrs).map(function (i) { return ptrs[i]; }); }   // 길 좌표 변수 pts와 이름이 겹치지 않게
    function begin() {
      var p = touches(), n = p.length || 1;
      base = { x0: pan.x, y0: pan.y, a0: keep.ang, z: keep.z, n: p.length, rot: p.length === 1 && !shift, x: p.reduce(function (a, q) { return a + q.x; }, 0) / n, y: p.reduce(function (a, q) { return a + q.y; }, 0) / n,
        d: p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0 };
    }
    // 끌기: 한 손가락 · 마우스로 끌면 지도 가운데를 중심으로 돌림(옆으로 끈 만큼). 두 손가락은 확대 · 옮기기, 마우스는 Shift를 누르고 끌면 옮기기
    var shift = false, DEG_PX = 0.45;
    function onDown(e) {
      if (e.target.closest && e.target.closest('[data-z]')) return;      // 확대 버튼은 누르기만 (이름표 위에서 끌어도 돌림)
      if (e.pointerType === 'mouse') e.preventDefault();   // 글자 고르기 · 브라우저 끌어 놓기(금지 표시)로 새지 않게
      shift = !!e.shiftKey;
      try { host.setPointerCapture(e.pointerId); } catch (x) { /* 캡처 못 해도 끌기는 됨 */ }
      if (!Object.keys(ptrs).length) { moved = false; down0 = { x: e.clientX, y: e.clientY }; }
      ptrs[e.pointerId] = { x: e.clientX, y: e.clientY }; begin(); apply();
    }
    function onMove(e) {
      if (!ptrs[e.pointerId] || !base) return;
      ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
      if (down0 && Math.hypot(e.clientX - down0.x, e.clientY - down0.y) > 8) moved = true;   // 끌었으면 손 뗄 때 실을 고르지 않음
      var p = touches(); if (p.length !== base.n) { begin(); return; }
      var mx = p.reduce(function (a, q) { return a + q.x; }, 0) / p.length, my = p.reduce(function (a, q) { return a + q.y; }, 0) / p.length;
      if (base.rot) {   // 돌리기: 옆으로 끈 만큼 (오른쪽으로 끌면 시계 방향)
        keep.ang = base.a0 + (mx - base.x) * DEG_PX;
        apply(); return;
      }
      if (p.length > 1 && base.d) keep.z = Math.max(ZMIN, Math.min(ZMAX, base.z * Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) / base.d));
      var dm = toMap(mx - base.x, my - base.y);   // 지도를 끈 만큼 보는 곳은 반대로
      pan.x = base.x0 - dm.x; pan.y = base.y0 - dm.y;
      apply();
    }
    function onUp(e) {
      if (!ptrs[e.pointerId]) return; delete ptrs[e.pointerId];
      if (touches().length) begin(); else { var wasRot = base && base.rot; base = null; apply(); if (wasRot) { clearTimeout(snapT); snapT = setTimeout(snap, 760); } }
    }
    function onWheel(e) { e.preventDefault(); zoomTo(keep.z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); }
    function onClick(e) {
      var zb = e.target.closest && e.target.closest('[data-z]');
      if (zb) { zoomTo(keep.z + 0.25 * +zb.dataset.z); return; }
      if (moved) { moved = false; return; }   // 끌다가 손 뗀 것은 고르지 않음 (이름표 위에서 끌었어도)
      var b = e.target.closest && e.target.closest('[data-loc]');
      if (b) { if (opts.onPick) opts.onPick({ loc: b.dataset.loc, s: b.dataset.s, room: b.dataset.room }); return; }
      // 실 바닥을 눌러도 그 실을 고름. 칸을 끌 때 잡힌 곳이 아니라 누른 자리의 칸을 봄
      // 바닥 위에 벽 묶음 · 길 그림이 겹쳐 있어 겹친 요소를 모두 보고 바닥 칸을 찾음
      var f = (document.elementsFromPoint ? document.elementsFromPoint(e.clientX, e.clientY) : []).filter(function (x) { return x.dataset && x.dataset.pk !== undefined && host.contains(x); })[0];
      if (!f || !opts.onPick) return;
      var pk = picks[+f.dataset.pk];
      if (pk) opts.onPick({ loc: pk.loc, s: pk.s, room: pk.room });
    }
    var EV = [['click', onClick], ['pointerdown', onDown], ['pointermove', onMove], ['pointerup', onUp], ['pointercancel', onUp]];
    EV.forEach(function (p) { host.addEventListener(p[0], p[1]); });
    host.addEventListener('wheel', onWheel, { passive: false });
    host.addEventListener('dragstart', function (e) { e.preventDefault(); });   // 그림 · 글자 끌어 놓기 막음
    apply();
    // 평면에서 넘어왔으면 평면 모습으로 한 번 그린 뒤 다음 화면에서 기울임 (CSS transition .7s가 움직임을 만듦)
    if (flat) { scene.getBoundingClientRect(); requestAnimationFrame(function () { requestAnimationFrame(function () { flat = false; apply(); }); }); }
    if (opts.onRoute) opts.onRoute(nextB ? { name: nextB.p.name, meters: meters } : null);
    cur = {
      rotate: function (d) { keep.ang += 90 * d; apply(); clearTimeout(snapT); snapT = setTimeout(snap, 760); },
      flatten: function (done) { snap(); flat = true; apply(); setTimeout(done, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 560); },
      destroy: function () {
        clearTimeout(dt); clearTimeout(snapT); if (raf) cancelAnimationFrame(raf);
        EV.forEach(function (p) { host.removeEventListener(p[0], p[1]); });
        host.removeEventListener('wheel', onWheel);
        host.innerHTML = '';
      }
    };
  }

  window.Map3D = {
    show: show, stop: stop,
    rotate: function (d) { if (cur && cur.rotate) cur.rotate(d); },
    // 3D → 평면: 펴지는 움직임이 끝난 뒤 done (3D가 없으면 바로)
    flatten: function (done) { if (cur && cur.flatten) cur.flatten(done); else done(); }
  };
})();
