-- 실 '사용 안 함': 관리자 순찰 구역 [수정]에서 실마다 끌 수 있게 합니다.
-- 끈 실(off = 1)은 앱 순찰 · 보안점검표 · 순찰 지도 · QR 인쇄에서 빠지고, 이름 · 실 id · 지난 기록은 남습니다.
-- 운영 중인 DB에 한 번 실행합니다 (기관 내부 서버를 켜면 자동 실행).
ALTER TABLE ref_rooms ADD COLUMN off INTEGER NOT NULL DEFAULT 0;
