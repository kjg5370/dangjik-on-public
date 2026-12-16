// 당직ON 서비스 워커: 네트워크 우선, 실패하면 저장해 둔 화면으로 엽니다 (발표장 인터넷 불안정 대비).
var CACHE = 'dangjikon-v142';
var FILES = [
  './', './index.html', './qr.html', './manifest.webmanifest',
  './css/style.css', './js/config.js', './js/data.js', './js/store.js', './js/roster.js', './js/journal.js', './js/forms.js', './js/ai.js', './js/floorplan.js', './js/map3d.js', './js/app.js',
  './vendor/jsQR.js', './vendor/qrcode.js', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).pathname.indexOf('/api/') === 0) return; // AI 호출·서버 저장(/api/sync)은 캐시하지 않음
  // 네트워크 우선이지만 4초 안에 응답이 없으면 저장해 둔 파일로 엽니다 (약한 신호에서 QR 주소로 열 때 멈추지 않게).
  // 저장본이 없으면 네트워크 응답을 계속 기다립니다. 늦게 온 응답은 다음을 위해 저장합니다.
  // 서버가 오류(503 등)로 답하면 저장본이 있을 때 저장본으로 엽니다 (없으면 오류 응답 그대로).
  var saved = Promise.resolve();
  var net = fetch(req).then(function (res) {
    if (res && res.ok && new URL(req.url).origin === self.location.origin) {
      var copy = res.clone();
      saved = caches.open(CACHE).then(function (c) { return c.put(req, copy); }).catch(function () {}); // 저장 공간 부족 등은 무시 (다음에 다시 저장)
    }
    return res;
  });
  // Cloudflare Pages는 /qr.html → /qr 처럼 주소를 넘깁니다(.html 생략). 넘겨받은 저장본은 화면 열기에 쓸 수 없어
  // (브라우저가 '리디렉션된 응답' 오류로 막음) 내용만 새 응답으로 옮겨서 냅니다.
  var cached = function () {
    return caches.match(req, { ignoreSearch: true }).then(function (r) {
      if (!r || !r.redirected) return r;
      return r.blob().then(function (b) { return new Response(b, { status: r.status, statusText: r.statusText, headers: r.headers }); });
    }).catch(function () { return null; });
  };
  e.respondWith(new Promise(function (resolve, reject) {
    var done = false;
    function finish(r) { if (!done && r) { done = true; resolve(r); } }
    var t = setTimeout(function () { cached().then(finish); }, 4000);
    net.then(function (r) {
      clearTimeout(t);
      // 정상 응답, 또는 주소 넘김(opaqueredirect: 브라우저가 새 주소로 다시 엶)은 그대로 씁니다
      if (r && (r.ok || r.type === 'opaqueredirect')) { finish(r); return; }
      cached().then(function (c) { finish(c || r); });
    }).catch(function () {
      clearTimeout(t);
      cached().then(function (r) { if (r) finish(r); else if (!done) { done = true; reject(new Error('offline')); } });
    });
  }));
  // 서비스 워커가 캐시 저장을 끝낼 때까지 살아 있게 합니다
  e.waitUntil(net.then(function () { return saved; }, function () {}));
});
