// AI 연결 설정
// - endpoint를 비워 두면 AI를 부르지 않습니다(화면은 'AI가 연결되어 있지 않습니다' 안내 후 당직자가 직접 입력).
// - 기관 내부 서버(server/server.mjs)의 .env에 내부 모델 주소(AI_BASE_URL · AI_MODEL)를 넣으면 '/api/ai'가 내부 모델을 부릅니다.
//   (서버 함수: functions/api/ai.js, 점검: node tools/fake-ai.mjs 가짜 AI — docs/내부-서버-실행.md)
//   실제 AI 호출이 실패하면 원기록을 보존한 채 실패 안내만 보여 주고, 결과를 지어내지 않습니다.
//   서버에 Secret DEMO_PASSCODE도 등록하고, 시연 기기의 '내 정보'에서 같은 AI 접근 코드를 입력해야 실제 AI가 불립니다.
window.AI_CONFIG = {
  endpoint: '/api/ai',   // 기관 내부 모델 (서버 .env의 AI_BASE_URL · AI_MODEL). 비우면 AI 끔
  timeoutMs: 130000,     // 내부 모델은 느릴 수 있음 (서버 AI_TIMEOUT_MS 기본 120초보다 조금 길게)
  // 통화 녹음 받아 적기(음성 인식): 녹음 파일을 /api/stt(기관 내부 Whisper 서버, .env의 STT_BASE_URL)로 보내 받은 글을 바로 AI 통화 정리로 넘깁니다(실패할 때만 글 칸을 보임).
  // 비우면 '녹음 파일에서 받아 적기' 버튼을 숨깁니다. 접근 코드는 AI와 같은 값을 씁니다.
  sttEndpoint: '/api/stt',
  sttTimeoutMs: 90000,
  // 서버 DB(기관 내부 서버의 SQLite) 동기화. 기기에 먼저 저장하고 바뀐 기록을 /api/sync로 보냅니다.
  // 서버가 안 되면(표 없음 · 접근 코드 없음 · 인터넷 끊김) 기록은 기기에 남고 다시 보냅니다.
  // 기기마다 '내 정보'에서 켜고 끌 수 있습니다(시연 당일 비상 스위치). false면 모든 기기가 기기에만 저장합니다.
  sync: {
    enabled: true,
    endpoint: '/api/sync',
    workspace: 'demo',   // 근무 공간 (같은 값을 쓰는 기기끼리 기록을 공유)
    pollMs: 5000         // 다른 기기의 기록을 받아 오는 간격
  }
};
