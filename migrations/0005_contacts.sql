-- 당직ON 관리자 '연락처' 화면용. 0004_admin.sql 다음에 한 번만 실행합니다(열 추가는 다시 실행하면 오류가 납니다).
-- 모든 데이터는 시연용 가상 데이터입니다.

-- 유관기관: 상황 태그(JSON 배열 · 앱 연락망 '상황별 바로 연결'에 쓰임)와 마지막 확인 시각
ALTER TABLE ref_agencies ADD COLUMN tags TEXT;
ALTER TABLE ref_agencies ADD COLUMN checked_at TEXT;
-- 원내 연락처: 마지막 확인 시각
ALTER TABLE ref_contacts ADD COLUMN checked_at TEXT;

-- 당직자가 앱 연락망에서 보낸 '번호 틀림' 신고. 관리자가 번호를 고치거나 확인하면 처리됨으로 바꿉니다.
CREATE TABLE IF NOT EXISTS contact_reports (
  ws           TEXT NOT NULL,
  id           TEXT NOT NULL,
  at           TEXT NOT NULL,
  kind         TEXT NOT NULL,      -- agency(유관기관) / contact(원내)
  target       TEXT NOT NULL,      -- ref_agencies.id 또는 ref_contacts.dept_id
  target_name  TEXT,
  phone        TEXT,               -- 신고 당시 번호
  note         TEXT,
  staff_id     TEXT,
  resolved_at  TEXT,
  PRIMARY KEY (ws, id)
);
CREATE INDEX IF NOT EXISTS idx_contact_reports_open ON contact_reports (ws, resolved_at);
