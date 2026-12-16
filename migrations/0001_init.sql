-- 당직ON DB 표 (근무 기록을 종류별 표로 나눠 저장)
-- 화면(js/store.js)은 기기에 먼저 저장하고, 바뀐 행만 /api/sync로 보내 이 표들에 기록합니다.
-- 여러 기기(당직폰 · 본부 화면 · 근무표 조회)는 /api/sync에서 표를 모아 같은 기록을 받습니다.
-- 모든 데이터는 시연용 가상 데이터입니다. 실제 개인정보를 넣지 않습니다.
-- 열에 없는 부가 정보(장소 직접 입력, 메모, AI 결과 등)는 각 표의 extra(JSON)에 보관합니다.

-- 근무 공간(시연은 'demo' 하나)마다 바뀐 횟수. 다른 기기가 새 기록이 있는지 빠르게 확인하는 데 씁니다.
CREATE TABLE IF NOT EXISTS ws_meta (
  ws         TEXT PRIMARY KEY,
  rev        INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

-- 근무 (당직 1회)
CREATE TABLE IF NOT EXISTS shifts (
  id                TEXT PRIMARY KEY,
  ws                TEXT NOT NULL,
  kind              TEXT,                 -- 평일 숙직 등
  planned_staff_id  TEXT,                 -- 근무표 예정자
  actual_staff_id   TEXT,                 -- 실제 근무자
  started_at        TEXT NOT NULL,
  ended_at          TEXT,                 -- 근무 종료 시각 (종료한 근무는 기록 보관용으로 남음)
  seq               INTEGER NOT NULL DEFAULT 0, -- 사건 번호 발급용
  updated_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shifts_ws ON shifts (ws, ended_at, started_at);

-- 순찰 회차
CREATE TABLE IF NOT EXISTS rounds (
  shift_id    TEXT NOT NULL,
  n           INTEGER NOT NULL,
  started_at  TEXT NOT NULL,
  ended_at    TEXT,
  end_via     TEXT,                       -- QR / 직접 종료
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (shift_id, n)
);

-- 순찰 방문 (원기록: 스캔 시각·방식은 앱에서 고치지 않음)
CREATE TABLE IF NOT EXISTS visits (
  id           TEXT PRIMARY KEY,
  shift_id     TEXT NOT NULL,
  round_n      INTEGER NOT NULL,
  ord          INTEGER NOT NULL,          -- 회차 안 순서
  loc_id       TEXT,
  at           TEXT NOT NULL,
  via          TEXT,                      -- QR / 직접 선택
  result       TEXT,                      -- ok / issue / null(다음 스캔 때 확정)
  incident_id  TEXT,
  checklist    TEXT,                      -- 실별 보안점검표 (JSON)
  extra        TEXT,                      -- 취소·사후 입력·수정 이력 등 (JSON)
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_visits_shift ON visits (shift_id, round_n, ord);

-- 사건
CREATE TABLE IF NOT EXISTS incidents (
  id                   TEXT PRIMARY KEY,
  shift_id             TEXT NOT NULL,
  no                   INTEGER,
  type                 TEXT,
  source               TEXT,              -- patrol / photo / call
  loc_id               TEXT,
  round                INTEGER,
  status               TEXT,              -- 접수 / 조치 중 / 미결 / 완료
  status_confirmed_at  TEXT,
  status_note          TEXT,
  staff_id             TEXT,
  created_at           TEXT NOT NULL,
  extra                TEXT,              -- 장소 직접 입력, 문의 내용, AI 결과, 상태 종합 등 (JSON)
  updated_at           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_incidents_shift ON incidents (shift_id, no);

-- 사건 경과 (통화 · 현장 확인 · 조치 · 답변 · 상태 확정)
-- 통화 녹음 원본·전사문은 저장하지 않습니다(요약·시각·방향·길이만).
CREATE TABLE IF NOT EXISTS incident_events (
  id           TEXT PRIMARY KEY,
  incident_id  TEXT NOT NULL,
  ord          INTEGER NOT NULL,
  kind         TEXT NOT NULL,             -- call / visit / action / answer / status
  at           TEXT NOT NULL,
  staff_id     TEXT,
  text         TEXT,
  done         INTEGER,                   -- 조치: 1 완료함 / 0 예정·진행 중 / NULL
  extra        TEXT,                      -- 통화 방향·상대·부재중·요약·길이 등 (JSON)
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_incident ON incident_events (incident_id, ord);

-- 현장 사진 (서버에는 작게 줄인 미리보기만, 원본은 찍은 기기에만)
CREATE TABLE IF NOT EXISTS incident_photos (
  incident_id  TEXT NOT NULL,
  idx          INTEGER NOT NULL,
  data         TEXT NOT NULL,             -- data:image/jpeg;base64,... (미리보기)
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (incident_id, idx)
);

-- 본부 정시보고
CREATE TABLE IF NOT EXISTS hq_reports (
  shift_id    TEXT NOT NULL,
  n           INTEGER NOT NULL,
  sent_at     TEXT NOT NULL,
  staff_id    TEXT,
  org         TEXT,
  text        TEXT,
  reply       TEXT,                       -- 본부 회신 (JSON)
  ack_at      TEXT,
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (shift_id, n)
);

-- 본부가 하달한 지시
CREATE TABLE IF NOT EXISTS hq_orders (
  id          TEXT PRIMARY KEY,
  shift_id    TEXT NOT NULL,
  at          TEXT NOT NULL,
  by_staff    TEXT,
  text        TEXT,
  ack_at      TEXT,
  updated_at  TEXT NOT NULL
);

-- 부고 (본부 승인/반려 기록, 문자 발송 없음)
CREATE TABLE IF NOT EXISTS obits (
  id           TEXT PRIMARY KEY,
  shift_id     TEXT NOT NULL,
  at           TEXT NOT NULL,
  by_staff     TEXT,
  status       TEXT,                      -- 승인 대기 / 승인 / 반려
  reviewed_at  TEXT,
  reviewed_by  TEXT,
  extra        TEXT,                      -- 대상 직원·종류·발인·장지 등 (JSON)
  updated_at   TEXT NOT NULL
);

-- 사망자 보고 문자 (보낸 시각·받은 사람 수. 환자 이름·등록번호는 받지 않음)
CREATE TABLE IF NOT EXISTS death_reports (
  id          TEXT PRIMARY KEY,
  shift_id    TEXT NOT NULL,
  at          TEXT NOT NULL,
  by_staff    TEXT,
  count       INTEGER,
  extra       TEXT,                       -- 사망 시각·병동·원인·받는 그룹 (JSON)
  updated_at  TEXT NOT NULL
);

-- 당직 교체 신청 (근무 1회가 아니라 근무표 전체에 걸림)
CREATE TABLE IF NOT EXISTS swap_requests (
  id           TEXT PRIMARY KEY,
  ws           TEXT NOT NULL,
  at           TEXT NOT NULL,
  type         TEXT,                      -- mutual / one
  from_id      TEXT,
  date         TEXT,
  kind         TEXT,
  to_id        TEXT,
  to_date      TEXT,
  reason       TEXT,
  status       TEXT,                      -- 동의 대기 / 동의 / 거절
  answered_at  TEXT,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_swaps_ws ON swap_requests (ws, at);

-- 당직 보고서 (초안·확정)
CREATE TABLE IF NOT EXISTS journals (
  shift_id            TEXT PRIMARY KEY,
  text                TEXT,
  ai_draft            TEXT,               -- AI 초안 정보 (JSON)
  saved_at            TEXT,
  confirmed_at        TEXT,
  records_changed_at  TEXT,
  updated_at          TEXT NOT NULL
);

-- 이전 확정본 (확정 후 다시 작성하면 보존)
CREATE TABLE IF NOT EXISTS journal_versions (
  shift_id      TEXT NOT NULL,
  idx           INTEGER NOT NULL,
  text          TEXT,
  confirmed_at  TEXT,
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (shift_id, idx)
);

-- 제출 문서의 확인 필요 칸 (서명 · 특근 시간 · 인계 물품)
CREATE TABLE IF NOT EXISTS doc_extras (
  shift_id    TEXT PRIMARY KEY,
  sign        TEXT,                       -- 서명 그림 (data:image/png)
  ot_time     TEXT,
  items       TEXT,
  updated_at  TEXT NOT NULL
);
