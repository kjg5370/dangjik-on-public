-- 시연 당직자 고정: 오숙직(s6, 920815)을 오늘 당직자로, 순번은 김당직(s1) → 오숙직(s6) → 이순찰(s2)
-- 이미 운영 중인 DB에 한 번 실행합니다 (0003 전체 초기화 대신, 관리자가 고친 기준 데이터는 그대로 둠).
-- 관리자가 '확정'한 달은 확정 편성이 순번 계산보다 먼저라, 이번 달을 확정해 두었다면 관리자 페이지에서 그 달을 다시 편성해야 합니다.
INSERT OR REPLACE INTO ref_staff (ws, id, ord, name, grade, dept, birth, role, org)
  VALUES ('demo', 's6', 1, '오숙직', '주무관', '원무과', '920815', 'duty', '가상병원');
DELETE FROM ref_roster_order WHERE ws = 'demo' AND staff_id = 's6';
UPDATE ref_roster_order SET ord = ord + 1
  WHERE ws = 'demo' AND ord > (SELECT ord FROM ref_roster_order WHERE ws = 'demo' AND staff_id = 's1');
INSERT INTO ref_roster_order (ws, staff_id, ord)
  VALUES ('demo', 's6', (SELECT ord FROM ref_roster_order WHERE ws = 'demo' AND staff_id = 's1') + 1);
INSERT OR REPLACE INTO ref_settings (ws, key, value) VALUES ('demo', 'anchorStaffId', '"s6"');
