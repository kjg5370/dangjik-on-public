// js/data.js의 기준 데이터를 DB 초기 데이터 SQL로 만듭니다.
//   node tools/ref-seed.mjs            → migrations/0003_reference_seed.sql 다시 만들기
//   node tools/ref-seed.mjs --console  → DB 콘솔(sqlite3)에 붙여 넣을 SQL(주석 없음)을 화면에 출력 (실 id 포함, 0007 실행 뒤)
// 근무 공간(ws)은 'demo'. 실행하면 그 근무 공간의 기준 데이터를 지우고 다시 넣습니다.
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
// 실 id 열(migrations/0007 뒤에 생김): DB 콘솔용(--console)에는 넣고, 0003 파일(0007보다 먼저 실행)에는 넣지 않음.
//   0003으로 넣은 실은 0007이 같은 규칙('r' + 층 번호 + 두 자리 순서)으로 id를 채웁니다.
const WITH_ID = process.argv.includes('--console');

const q = (v) => v === null || v === undefined ? 'NULL' : (typeof v === 'number' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'");
const rows = [];
const ins = (table, obj) => {
  const cols = Object.keys(obj);
  rows.push('INSERT INTO ' + table + ' (' + cols.join(', ') + ') VALUES (' + cols.map((c) => q(obj[c])).join(', ') + ');');
};

const TABLES = ['ref_staff', 'ref_roster_order', 'ref_holidays', 'ref_roster_exclusions', 'ref_roster_swaps', 'ref_settings', 'ref_contacts', 'ref_agencies', 'ref_death_groups', 'ref_death_group_members', 'ref_locations', 'ref_rooms', 'ref_procedures', 'ref_emergency'];
const out = TABLES.map((t) => 'DELETE FROM ' + t + " WHERE ws = '" + WS + "';");

D.staff.forEach((s, i) => ins('ref_staff', { ws: WS, id: s.id, ord: i, name: s.name, grade: s.grade, dept: s.dept, birth: s.birth, role: s.role, org: s.org }));
D.roster.order.forEach((id, i) => ins('ref_roster_order', { ws: WS, staff_id: id, ord: i }));
D.roster.holidays.forEach((d) => ins('ref_holidays', { ws: WS, date: d, name: null }));
D.roster.exclusions.forEach((e, i) => ins('ref_roster_exclusions', { ws: WS, id: 'x' + (i + 1), staff_id: e.staffId, from_offset: e.from, to_offset: e.to, reason: e.reason }));
D.roster.swaps.forEach((w, i) => ins('ref_roster_swaps', { ws: WS, id: 'r' + (i + 1), day_offset: w.offset, to_staff_id: w.to, reason: w.reason, approved_by: w.approvedBy }));
const settings = { anchorStaffId: D.roster.anchorStaffId, patrolRounds: D.patrolRounds, hqReports: D.hqReports, commonItems: D.commonItems, defaultDeptId: D.defaultDeptId };
Object.keys(settings).forEach((k) => ins('ref_settings', { ws: WS, key: k, value: JSON.stringify(settings[k]) }));
D.contacts.forEach((c, i) => ins('ref_contacts', { ws: WS, dept_id: c.deptId, ord: i, dept: c.dept, name: c.name, role: c.role, phone: c.phone }));
D.agencies.forEach((a, i) => ins('ref_agencies', { ws: WS, id: 'a' + (i + 1), ord: i, name: a.name, descr: a.desc, phone: a.phone, emergency: a.emergency ? 1 : 0 }));
D.deathGroups.forEach((g, i) => {
  ins('ref_death_groups', { ws: WS, id: g.id, ord: i, name: g.name });
  g.members.forEach((m, k) => ins('ref_death_group_members', { ws: WS, group_id: g.id, ord: k, member: m }));
});
D.locations.forEach((l, i) => {
  ins('ref_locations', { ws: WS, id: l.id, ord: i, name: l.name, place: l.place, dept_id: l.deptId, map_x: l.map.x, map_y: l.map.y, map_w: l.map.w, map_h: l.map.h });
  l.rooms.forEach((r, k) => ins('ref_rooms', { ws: WS, loc_id: l.id, ord: k, name: typeof r === 'string' ? r : r.name, restricted: typeof r === 'string' ? 0 : (r.restricted ? 1 : 0), ...(WITH_ID ? { id: (r && r.id) || ('r' + l.id.replace(/^loc/, '') + String(k + 1).padStart(2, '0')) } : {}) }));
});
Object.keys(D.procedures).forEach((t) => ins('ref_procedures', { ws: WS, type: t, dept_id: D.procedures[t].deptId, steps: JSON.stringify(D.procedures[t].steps) }));
Object.keys(D.emergency).forEach((t) => ins('ref_emergency', { ws: WS, type: t, label: D.emergency[t].label, phone: D.emergency[t].phone }));

const body = out.concat(rows).join('\n') + '\n';
if (process.argv.includes('--console')) {
  process.stdout.write(body);
} else {
  const head = '-- 당직ON 기준 데이터 초기값 (js/data.js와 같은 가상 데이터). tools/ref-seed.mjs로 만든 파일입니다. 직접 고치지 말고 다시 만드세요.\n';
  fs.writeFileSync(path.join(root, 'migrations/0003_reference_seed.sql'), head + body);
  console.log('migrations/0003_reference_seed.sql: ' + rows.length + '행');
}
