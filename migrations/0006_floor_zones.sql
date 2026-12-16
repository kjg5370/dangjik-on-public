-- 순찰 구역 = 층(건물) 하나. tools/floor-zones.mjs로 만든 일회용 SQL (근무 공간 demo)

-- 1) 순찰 기록 모두 지우기 (앱 데이터 초기화와 같음)
DELETE FROM incident_events WHERE incident_id IN (SELECT id FROM incidents WHERE shift_id IN (SELECT id FROM shifts WHERE ws = 'demo'));
DELETE FROM incident_photos WHERE incident_id IN (SELECT id FROM incidents WHERE shift_id IN (SELECT id FROM shifts WHERE ws = 'demo'));
DELETE FROM rounds WHERE shift_id IN (SELECT id FROM shifts WHERE ws = 'demo');
DELETE FROM visits WHERE shift_id IN (SELECT id FROM shifts WHERE ws = 'demo');
DELETE FROM incidents WHERE shift_id IN (SELECT id FROM shifts WHERE ws = 'demo');
DELETE FROM hq_reports WHERE shift_id IN (SELECT id FROM shifts WHERE ws = 'demo');
DELETE FROM hq_orders WHERE shift_id IN (SELECT id FROM shifts WHERE ws = 'demo');
DELETE FROM obits WHERE shift_id IN (SELECT id FROM shifts WHERE ws = 'demo');
DELETE FROM death_reports WHERE shift_id IN (SELECT id FROM shifts WHERE ws = 'demo');
DELETE FROM journals WHERE shift_id IN (SELECT id FROM shifts WHERE ws = 'demo');
DELETE FROM journal_versions WHERE shift_id IN (SELECT id FROM shifts WHERE ws = 'demo');
DELETE FROM doc_extras WHERE shift_id IN (SELECT id FROM shifts WHERE ws = 'demo');
DELETE FROM shifts WHERE ws = 'demo';
DELETE FROM swap_requests WHERE ws = 'demo';

-- 2) 순찰 구역 · 실을 층 구역으로
DELETE FROM ref_rooms WHERE ws = 'demo';
DELETE FROM ref_locations WHERE ws = 'demo';
INSERT INTO ref_locations (ws, id, ord, name, place, dept_id, map_x, map_y, map_w, map_h) VALUES ('demo', 'loc1', 0, '본관 1층', '본관 1층', 'd1', 4, 6, 44, 26);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc1', 0, '원무과 사무실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc1', 1, '외래 진료실 1', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc1', 2, '외래 진료실 2', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc1', 3, '외래 진료실 3', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc1', 4, '외래 진료실 4', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc1', 5, '외래 진료실 5', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc1', 6, '처치실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc1', 7, '검사실 1', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc1', 8, '검사실 2', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc1', 9, '영상검사실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc1', 10, '상담실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc1', 11, '의무기록실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc1', 12, '감염관리실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc1', 13, '재활치료실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc1', 14, '약제실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc1', 15, '조제실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc1', 16, '약품 보관실', 0);
INSERT INTO ref_locations (ws, id, ord, name, place, dept_id, map_x, map_y, map_w, map_h) VALUES ('demo', 'loc2', 1, '본관 2층', '본관 2층', 'd2', 52, 6, 44, 26);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc2', 0, '기관장실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc2', 1, '기획운영과 사무실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc2', 2, '총무과 사무실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc2', 3, '재정팀 사무실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc2', 4, '간호부 사무실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc2', 5, '회의실 1', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc2', 6, '회의실 2', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc2', 7, '문서고', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc2', 8, '자료실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc2', 9, '병동 복도', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc2', 10, '간호사실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc2', 11, '처치준비실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc2', 12, '휴게실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc2', 13, '린넨실', 0);
INSERT INTO ref_locations (ws, id, ord, name, place, dept_id, map_x, map_y, map_w, map_h) VALUES ('demo', 'loc3', 2, '본관 3층', '본관 3층', 'd6', 52, 68, 44, 26);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc3', 0, '전산실', 1);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc3', 1, '통신실', 1);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc3', 2, '전산팀 사무실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc3', 3, '교육실', 0);
INSERT INTO ref_locations (ws, id, ord, name, place, dept_id, map_x, map_y, map_w, map_h) VALUES ('demo', 'loc4', 3, '별관', '별관', 'd5', 4, 68, 44, 26);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc4', 0, '기계실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc4', 1, '시설팀 사무실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc4', 2, '전기실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc4', 3, '영양실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc4', 4, '세탁실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc4', 5, '창고 1', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc4', 6, '창고 2', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc4', 7, '복지팀 사무실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc4', 8, '보장구실', 0);
INSERT INTO ref_rooms (ws, loc_id, ord, name, restricted) VALUES ('demo', 'loc4', 9, '자원봉사실', 0);

-- 3) 예전 구역 id로 칠한 평면도 지우기 (기본 평면도로)
DELETE FROM ref_settings WHERE ws = 'demo' AND key = 'floorPlanEdits';

-- 4) 도면 그림 층 이름 바꾸기 — 새 이름(본관 1층 등)이 이미 있으면 그것을 남기고 예전 이름(1 · 2 · 3)만 지움. 여러 번 실행해도 결과가 같음
UPDATE ref_settings SET key = 'floorDrawing:본관 1층' WHERE ws = 'demo' AND key = 'floorDrawing:1' AND NOT EXISTS (SELECT 1 FROM ref_settings WHERE ws = 'demo' AND key = 'floorDrawing:본관 1층');
DELETE FROM ref_settings WHERE ws = 'demo' AND key = 'floorDrawing:1';
UPDATE ref_settings SET value = json_set(value, '$."본관 1층"', json(json_extract(value, '$."1"'))) WHERE ws = 'demo' AND key = 'floorDrawings' AND json_extract(value, '$."1"') IS NOT NULL AND json_extract(value, '$."본관 1층"') IS NULL;
UPDATE ref_settings SET value = json_remove(value, '$."1"') WHERE ws = 'demo' AND key = 'floorDrawings' AND json_extract(value, '$."1"') IS NOT NULL;
UPDATE ref_settings SET key = 'floorDrawing:본관 2층' WHERE ws = 'demo' AND key = 'floorDrawing:2' AND NOT EXISTS (SELECT 1 FROM ref_settings WHERE ws = 'demo' AND key = 'floorDrawing:본관 2층');
DELETE FROM ref_settings WHERE ws = 'demo' AND key = 'floorDrawing:2';
UPDATE ref_settings SET value = json_set(value, '$."본관 2층"', json(json_extract(value, '$."2"'))) WHERE ws = 'demo' AND key = 'floorDrawings' AND json_extract(value, '$."2"') IS NOT NULL AND json_extract(value, '$."본관 2층"') IS NULL;
UPDATE ref_settings SET value = json_remove(value, '$."2"') WHERE ws = 'demo' AND key = 'floorDrawings' AND json_extract(value, '$."2"') IS NOT NULL;
UPDATE ref_settings SET key = 'floorDrawing:본관 3층' WHERE ws = 'demo' AND key = 'floorDrawing:3' AND NOT EXISTS (SELECT 1 FROM ref_settings WHERE ws = 'demo' AND key = 'floorDrawing:본관 3층');
DELETE FROM ref_settings WHERE ws = 'demo' AND key = 'floorDrawing:3';
UPDATE ref_settings SET value = json_set(value, '$."본관 3층"', json(json_extract(value, '$."3"'))) WHERE ws = 'demo' AND key = 'floorDrawings' AND json_extract(value, '$."3"') IS NOT NULL AND json_extract(value, '$."본관 3층"') IS NULL;
UPDATE ref_settings SET value = json_remove(value, '$."3"') WHERE ws = 'demo' AND key = 'floorDrawings' AND json_extract(value, '$."3"') IS NOT NULL;
