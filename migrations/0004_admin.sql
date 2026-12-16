-- 당직ON 관리자 페이지용 표 (날짜별 편성 · 날짜별 제외일 · 관리자 작업 기록)
-- 0002_reference.sql 다음에 실행합니다. 모든 데이터는 시연용 가상 데이터입니다.
-- 확정한 달의 편성만 앱 근무표에 쓰이고, 확정하지 않은 달은 기존 순번 규칙(ref_roster_order)으로 계산합니다.

-- 날짜별 편성 (관리자 '당직 편성'에서 저장)
CREATE TABLE IF NOT EXISTS ref_roster_days (
  ws        TEXT NOT NULL,
  date      TEXT NOT NULL,      -- YYYY-MM-DD
  kind      TEXT NOT NULL,      -- 평일 숙직 / 주말 일직 / 주말 숙직
  staff_id  TEXT NOT NULL,
  manual    INTEGER NOT NULL DEFAULT 0,   -- 관리자가 직접 지정한 칸
  PRIMARY KEY (ws, date, kind)
);

-- 달별 편성 상태 (초안 / 확정)
CREATE TABLE IF NOT EXISTS ref_roster_months (
  ws            TEXT NOT NULL,
  month         TEXT NOT NULL,  -- YYYY-MM
  status        TEXT NOT NULL,  -- 초안 / 확정
  confirmed_at  TEXT,
  updated_at    TEXT,
  PRIMARY KEY (ws, month)
);

-- 날짜별 제외일 (휴가 · 출장 · 교육 · 기타). 기존 ref_roster_exclusions(오늘 기준 며칠)와 함께 쓰입니다.
CREATE TABLE IF NOT EXISTS ref_roster_off (
  ws        TEXT NOT NULL,
  staff_id  TEXT NOT NULL,
  date      TEXT NOT NULL,      -- YYYY-MM-DD
  reason    TEXT,
  PRIMARY KEY (ws, staff_id, date)
);

-- 관리자 작업 기록 (언제 무엇을 바꾸거나 열었는지). 접속은 관리자 코드라 사람은 구분하지 않습니다(사람별 인증은 운영 전환 과제).
CREATE TABLE IF NOT EXISTS admin_log (
  ws      TEXT NOT NULL,
  id      TEXT NOT NULL,
  at      TEXT NOT NULL,
  action  TEXT NOT NULL,
  detail  TEXT,
  PRIMARY KEY (ws, id)
);
CREATE INDEX IF NOT EXISTS idx_admin_log_at ON admin_log (ws, at);
