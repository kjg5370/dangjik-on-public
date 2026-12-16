-- 당직ON 기준 데이터 표 (직원 · 근무표 규칙 · 순찰 장소 · 연락처 · 대응 절차 · 운영 설정)
-- 앱은 /api/ref로 이 표들을 받아 js/data.js 값을 대신합니다. 표가 비었거나 서버가 안 되면 js/data.js 값을 씁니다.
-- 관리자 페이지(admin.html)에서 고칩니다. 모든 데이터는 시연용 가상 데이터입니다.
-- 초기 데이터는 0003_reference_seed.sql (js/data.js와 같은 내용).

CREATE TABLE IF NOT EXISTS ref_staff (
  ws     TEXT NOT NULL,
  id     TEXT NOT NULL,
  ord    INTEGER NOT NULL,
  name   TEXT NOT NULL,
  grade  TEXT,
  dept   TEXT,
  birth  TEXT,            -- 시연용 로그인 (생년월일 6자리, 가상)
  role   TEXT NOT NULL,   -- duty 당직자 / hq 본부
  org    TEXT,
  PRIMARY KEY (ws, id)
);

-- 근무표 순번 (평일 숙직 · 주말 일직 · 주말 숙직이 같은 순번을 따로 돕니다)
CREATE TABLE IF NOT EXISTS ref_roster_order (
  ws        TEXT NOT NULL,
  staff_id  TEXT NOT NULL,
  ord       INTEGER NOT NULL,
  PRIMARY KEY (ws, staff_id)
);

-- 공휴일 (주말처럼 일직 + 숙직)
CREATE TABLE IF NOT EXISTS ref_holidays (
  ws    TEXT NOT NULL,
  date  TEXT NOT NULL,    -- YYYY-MM-DD
  name  TEXT,
  PRIMARY KEY (ws, date)
);

-- 근무 제외 기간 (시연: 오늘 기준 며칠 뒤부터 며칠 뒤까지)
CREATE TABLE IF NOT EXISTS ref_roster_exclusions (
  ws           TEXT NOT NULL,
  id           TEXT NOT NULL,
  staff_id     TEXT NOT NULL,
  from_offset  INTEGER NOT NULL,
  to_offset    INTEGER NOT NULL,
  reason       TEXT,
  PRIMARY KEY (ws, id)
);

-- 결재로 승인된 교체 (시연: 오늘 기준 며칠 뒤). 앱 안의 교체 신청은 swap_requests 표
CREATE TABLE IF NOT EXISTS ref_roster_swaps (
  ws           TEXT NOT NULL,
  id           TEXT NOT NULL,
  day_offset   INTEGER NOT NULL,
  to_staff_id  TEXT NOT NULL,
  reason       TEXT,
  approved_by  TEXT,
  PRIMARY KEY (ws, id)
);

-- 운영 설정 (값은 JSON): anchorStaffId · patrolRounds · hqReports · commonItems · defaultDeptId
CREATE TABLE IF NOT EXISTS ref_settings (
  ws     TEXT NOT NULL,
  key    TEXT NOT NULL,
  value  TEXT NOT NULL,
  PRIMARY KEY (ws, key)
);

-- 부서별 원내 담당자 (가상 번호)
CREATE TABLE IF NOT EXISTS ref_contacts (
  ws       TEXT NOT NULL,
  dept_id  TEXT NOT NULL,
  ord      INTEGER NOT NULL,
  dept     TEXT NOT NULL,
  name     TEXT,
  role     TEXT,
  phone    TEXT,
  PRIMARY KEY (ws, dept_id)
);

-- 유관기관 (112 · 119 외 가상 번호)
CREATE TABLE IF NOT EXISTS ref_agencies (
  ws         TEXT NOT NULL,
  id         TEXT NOT NULL,
  ord        INTEGER NOT NULL,
  name       TEXT NOT NULL,
  descr      TEXT,
  phone      TEXT,
  emergency  INTEGER NOT NULL DEFAULT 0,   -- 1: 시연 중 실제로 걸지 않는 긴급 신고
  PRIMARY KEY (ws, id)
);

-- 사망자 보고 문자를 받는 그룹과 명단
CREATE TABLE IF NOT EXISTS ref_death_groups (
  ws    TEXT NOT NULL,
  id    TEXT NOT NULL,
  ord   INTEGER NOT NULL,
  name  TEXT NOT NULL,
  PRIMARY KEY (ws, id)
);
CREATE TABLE IF NOT EXISTS ref_death_group_members (
  ws        TEXT NOT NULL,
  group_id  TEXT NOT NULL,
  ord       INTEGER NOT NULL,
  member    TEXT NOT NULL,
  PRIMARY KEY (ws, group_id, ord)
);

-- 순찰 거점 (QR에는 거점 id) · 지도 위치(%)
CREATE TABLE IF NOT EXISTS ref_locations (
  ws       TEXT NOT NULL,
  id       TEXT NOT NULL,
  ord      INTEGER NOT NULL,
  name     TEXT NOT NULL,
  place    TEXT,
  dept_id  TEXT,
  map_x    REAL, map_y REAL, map_w REAL, map_h REAL,
  PRIMARY KEY (ws, id)
);

-- 1회차 보안점검 대상 실 (restricted 1: 보호(통제)구역, 점검 대상에서 제외)
CREATE TABLE IF NOT EXISTS ref_rooms (
  ws          TEXT NOT NULL,
  loc_id      TEXT NOT NULL,
  ord         INTEGER NOT NULL,
  name        TEXT NOT NULL,
  restricted  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ws, loc_id, ord)
);

-- 이상 유형별 대응 절차 (steps는 JSON 배열)
CREATE TABLE IF NOT EXISTS ref_procedures (
  ws       TEXT NOT NULL,
  type     TEXT NOT NULL,
  dept_id  TEXT,
  steps    TEXT NOT NULL,
  PRIMARY KEY (ws, type)
);

-- 긴급 신고가 필요한 유형 (시연에서는 실제로 걸지 않음)
CREATE TABLE IF NOT EXISTS ref_emergency (
  ws     TEXT NOT NULL,
  type   TEXT NOT NULL,
  label  TEXT NOT NULL,
  phone  TEXT NOT NULL,
  PRIMARY KEY (ws, type)
);
