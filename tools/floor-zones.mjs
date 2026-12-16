// 순찰 구역을 층(건물) 단위로 바꾸는 일회용 SQL을 만듭니다 → migrations/0006_floor_zones.sql
//   node tools/floor-zones.mjs            → migrations/0006_floor_zones.sql
//   node tools/floor-zones.mjs --console  → DB 콘솔(sqlite3)용(주석 없음)을 화면에 출력
// 하는 일 (근무 공간 'demo'):
//   1) 순찰 기록을 모두 지움 (앱 '데이터 초기화'와 같음 · 예전 구역 id를 가리키는 기록이 남지 않게)
//   2) 순찰 구역 · 실을 js/data.js의 층 구역 4곳(본관 1층 · 본관 2층 · 본관 3층 · 별관)으로 바꿈
//   3) 칠한 평면도(floorPlanEdits)는 예전 구역 id를 가리켜 지움 → 기본 평면도로 돌아감
//   4) 올린 도면 그림은 층 이름만 바꿔 남김 ('1' → '본관 1층', '2' → '본관 2층', '3' → '본관 3층', '별관'은 그대로)
// 연락처 · 직원 · 근무표 · 사진 분류 항목 같은 다른 기준 데이터는 그대로 둡니다.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'js/data.js'), 'utf8'), ctx);
const D = ctx.window.DEMO;
const WS = 'demo';
const q = (v) => v === null || v === undefined ? 'NULL' : (typeof v === 'number' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'");
const ins = (table, obj) => 'INSERT INTO ' + table + ' (' + Object.keys(obj).join(', ') + ') VALUES (' + Object.values(obj).map(q).join(', ') + ');';

const out = ['-- 순찰 구역 = 층(건물) 하나. tools/floor-zones.mjs로 만든 일회용 SQL (근무 공간 demo)', ''];
out.push('-- 1) 순찰 기록 모두 지우기 (앱 데이터 초기화와 같음)');
const sids = `SELECT id FROM shifts WHERE ws = '${WS}'`, incs = `SELECT id FROM incidents WHERE shift_id IN (${sids})`;
out.push(`DELETE FROM incident_events WHERE incident_id IN (${incs});`);
out.push(`DELETE FROM incident_photos WHERE incident_id IN (${incs});`);
for (const t of ['rounds', 'visits', 'incidents', 'hq_reports', 'hq_orders', 'obits', 'death_reports', 'journals', 'journal_versions', 'doc_extras']) {
  out.push(`DELETE FROM ${t} WHERE shift_id IN (${sids});`);
}
out.push(`DELETE FROM shifts WHERE ws = '${WS}';`, `DELETE FROM swap_requests WHERE ws = '${WS}';`, '');

out.push('-- 2) 순찰 구역 · 실을 층 구역으로');
out.push(`DELETE FROM ref_rooms WHERE ws = '${WS}';`, `DELETE FROM ref_locations WHERE ws = '${WS}';`);
D.locations.forEach((l, i) => {
  out.push(ins('ref_locations', { ws: WS, id: l.id, ord: i, name: l.name, place: l.place, dept_id: l.deptId, map_x: l.map.x, map_y: l.map.y, map_w: l.map.w, map_h: l.map.h }));
  l.rooms.forEach((r, k) => out.push(ins('ref_rooms', { ws: WS, loc_id: l.id, ord: k, name: typeof r === 'string' ? r : r.name, restricted: typeof r === 'string' ? 0 : (r.restricted ? 1 : 0) })));
});
out.push('');

out.push('-- 3) 예전 구역 id로 칠한 평면도 지우기 (기본 평면도로)');
out.push(`DELETE FROM ref_settings WHERE ws = '${WS}' AND key = 'floorPlanEdits';`, '');

out.push('-- 4) 도면 그림 층 이름 바꾸기 — 새 이름(본관 1층 등)이 이미 있으면 그것을 남기고 예전 이름(1 · 2 · 3)만 지움. 여러 번 실행해도 결과가 같음');
for (const [o, n] of [['1', '본관 1층'], ['2', '본관 2층'], ['3', '본관 3층']]) {
  out.push(`UPDATE ref_settings SET key = 'floorDrawing:${n}' WHERE ws = '${WS}' AND key = 'floorDrawing:${o}' AND NOT EXISTS (SELECT 1 FROM ref_settings WHERE ws = '${WS}' AND key = 'floorDrawing:${n}');`);
  out.push(`DELETE FROM ref_settings WHERE ws = '${WS}' AND key = 'floorDrawing:${o}';`);
  out.push(`UPDATE ref_settings SET value = json_set(value, '$."${n}"', json(json_extract(value, '$."${o}"'))) WHERE ws = '${WS}' AND key = 'floorDrawings' AND json_extract(value, '$."${o}"') IS NOT NULL AND json_extract(value, '$."${n}"') IS NULL;`);
  out.push(`UPDATE ref_settings SET value = json_remove(value, '$."${o}"') WHERE ws = '${WS}' AND key = 'floorDrawings' AND json_extract(value, '$."${o}"') IS NOT NULL;`);
}
out.push('');
if (process.argv.includes('--console')) console.log(out.filter((l) => l && !l.startsWith('--')).join('\n'));
else {
  fs.writeFileSync(path.join(root, 'migrations/0006_floor_zones.sql'), out.join('\n'));
  console.log('migrations/0006_floor_zones.sql', out.length, 'lines');
}
