-- 순찰 · 점검 단위를 구역(층)에서 실로: 실마다 고유 id (실 QR에 들어감), 방문 · 사건에 실 id
-- 한 번만 실행합니다 (ALTER TABLE ADD COLUMN은 두 번 실행하면 오류). 앱을 배포하기 전에 먼저 실행하세요.
--   기관 내부 서버를 켜면 차례로 자동 실행됩니다 (server/db.mjs)
-- 지난 기록은 지우지 않습니다. 예전 기록(실 id 없음)은 앱이 실 이름으로 찾아 읽습니다.

-- 1) 실 고유 id: 'r' + 층 번호 + 두 자리 순서 (예: loc1의 첫 실 → r101). js/data.js 기본값과 같은 규칙
ALTER TABLE ref_rooms ADD COLUMN id TEXT;
UPDATE ref_rooms SET id = 'r' || replace(loc_id, 'loc', '') || printf('%02d', ord + 1) WHERE id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_ref_rooms_id ON ref_rooms (ws, id);

-- 2) 순찰 방문 · 사건에 실 id (방문 하나 = 실 하나)
ALTER TABLE visits ADD COLUMN room_id TEXT;
ALTER TABLE incidents ADD COLUMN room_id TEXT;
