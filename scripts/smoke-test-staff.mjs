// Staff accounts: principals with two sign-in addresses, view-only staff, and looking back at evaluations.
// Needs the local server (npm run dev) and a local DB seeded with the accounts in migrations/008 + the seed below.
import { execSync } from 'child_process';
const B = process.env.BASE || 'http://localhost:8787';
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
class Client {
  constructor() { this.cookie = ''; }
  async call(method, path, body) {
    const r = await fetch(B + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), cookie: this.cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    let d = {}; try { d = await r.json(); } catch {}
    return { s: r.status, d };
  }
  async login(email, signup) {
    let r = await this.call('POST', '/api/auth/start', { email });
    r = await this.call('POST', '/api/auth/code', { email, ...(signup || {}) });
    const code = r.d.devCode; if (!code) return { s: r.s, d: r.d };
    return this.call('POST', '/api/auth/verify', { email, code });
  }
}
const sql = (q) => execSync(`npx wrangler d1 execute riseteaching --local --command "${q.replace(/"/g, '\\"')}"`, { stdio: 'ignore' });

const admin = new Client(); let r = await admin.login('adouglas2@gmail.com', { name: 'Alex', campus: 'Other', standard: 3, language: 'English' });
ok(r.s === 200 && r.d.user.admin, 'admin signs in');
const t = new Client(); r = await t.login('staff-teacher@example.com', { name: 'Bihar Teacher', campus: 'Bihar', standard: 2, language: 'Hindi' }); const tid = r.d.user.id;
const t2 = new Client(); await t2.login('staff-teacher2@example.com', { name: 'Tamil Teacher', campus: 'Tamil Nadu', standard: 2, language: 'Tamil' });
const snap = JSON.stringify([{ id: '1.1', title: 'Lesson', items: [{ q: 'Question one?', a: 'My answer', pastes: 0 }] }]).replace(/'/g, "''");
sql(`INSERT INTO submissions (user_id,module,video_link,went_well,would_change,feedback_req,reviewer_name,reviewer_email,snapshot_json,created_at,review_status,reviewed_at,eval_json,eval_comment,outcome_at,review_token,language) VALUES (${tid},1,'https://youtu.be/abcdefghijk','well','change','fb','David','jdsmailes@gmail.com','${snap}',1000,'passed',2000,char(123,34,99,104,117,110,107,115,34,58,116,114,117,101,125),'Lovely lesson, keep it up',2000,'${'a'.repeat(32)}','Hindi')`);

// admin sees the evaluation
r = await admin.call('GET', '/api/admin/overview'); const sid = r.d.submissions[0].id;
r = await admin.call('GET', '/api/admin/submission/' + sid);
ok(r.s === 200 && r.d.evaluation.recorded && r.d.evaluation.comment === 'Lovely lesson, keep it up', 'admin can read what the evaluator wrote');
ok(r.d.evaluation.rubric.req.some((x) => x.id === 'chunks' && x.on) && r.d.evaluation.rubric.req.some((x) => !x.on), 'rubric ticks shown');
ok(r.d.submission.video_link.includes('youtu.be') && r.d.lessons[0].items[0].a === 'My answer', 'video link and reflection answers shown');
ok(!JSON.stringify(r.d).includes('aaaaaaaaaaaaaaaa'), 'evaluator link token is not exposed');
r = await admin.call('GET', '/api/admin/teacher/' + tid); ok(r.s === 200 && r.d.submissions.length === 1, 'teacher page lists every submission');

// principal with two addresses
const p1 = new Client(); r = await p1.login('headmaster.andruscampus@risingstaroutreach.org');
ok(r.s === 200 && r.d.user.kind === 'principal', 'principal signs in with the first address');
const pid = r.d.user.id;
r = await p1.call('GET', '/api/principal/overview'); ok(r.d.campuses.length === 1 && r.d.campuses[0].name === 'Bihar', 'Bihar principal sees only Bihar');
const p2 = new Client(); r = await p2.call('POST', '/api/auth/start', { email: 'principal.rsoi.bihar@risingstaroutreach.org' });
ok(r.d.exists === true, 'second address is recognised');
r = await p2.login('principal.rsoi.bihar@risingstaroutreach.org');
ok(r.s === 200 && r.d.user.id === pid && r.d.user.kind === 'principal', 'second address signs into the same account');
r = await p2.call('GET', '/api/principal/overview'); ok(r.d.campuses.length === 1 && r.d.campuses[0].name === 'Bihar', 'second address has the same Bihar access');
r = await p2.call('GET', '/api/admin/overview'); ok(r.s === 403, 'principals do not get the admin page');
const tn = new Client(); r = await tn.login('peeryheadmistress@risingstaroutreach.org');
r = await tn.call('GET', '/api/principal/overview'); ok(r.d.campuses.length === 1 && r.d.campuses[0].name === 'Tamil Nadu', 'Tamil Nadu principal sees only Tamil Nadu');
r = await tn.call('GET', '/api/principal/teacher/' + tid); ok(r.s === 404, 'a principal cannot open another campus teacher');

// view-only staff
for (const e of ['danielselvaraj', 'sthankappan', 'brett', 'prakashboddu']) {
  const v = new Client(); r = await v.login(e + '@risingstaroutreach.org');
  ok(r.s === 200 && r.d.user.viewer === true && !r.d.user.admin, e + ' signs in as view-only');
  if (e !== 'brett') continue;
  r = await v.call('GET', '/api/admin/overview'); ok(r.s === 200 && r.d.teachers.length >= 2, 'viewer sees all teachers');
  r = await v.call('GET', '/api/admin/submission/' + sid); ok(r.s === 200 && r.d.evaluation.comment.startsWith('Lovely'), 'viewer reads the evaluation, video and answers');
  r = await v.call('GET', '/api/admin/teacher/' + tid); ok(r.s === 200, 'viewer opens a teacher page');
  r = await v.call('GET', '/api/admin/reviewers'); ok(r.s === 200, 'viewer sees reviewers');
  r = await v.call('GET', '/api/principal/overview'); ok(r.s === 200 && r.d.campuses.some((c) => c.name === 'Bihar') && r.d.campuses.some((c) => c.name === 'Tamil Nadu'), 'viewer sees both campuses');
  r = await v.call('GET', '/api/principal/teacher/' + tid); ok(r.s === 200, 'viewer opens a teacher checklist and observations');
  const writes = [['POST', '/api/admin/status/' + sid, { status: 'revise' }], ['POST', '/api/admin/unlock/' + tid, { upto: 7 }], ['POST', '/api/admin/reassign/' + sid, { reviewer: 'Alex' }], ['POST', '/api/admin/reviewers', { name: 'X', email: 'x@x.org' }], ['POST', '/api/admin/principals', { name: 'X', email: 'x@x.org', campuses: ['Bihar'] }], ['POST', '/api/admin/content', { key: 'home' }], ['PUT', `/api/principal/observation/${tid}/1`, { notes: 'x' }], ['DELETE', '/api/principal/photo/1']];
  for (const [m, p, b] of writes) { r = await v.call(m, p, b); ok(r.s === 403, `viewer cannot ${m} ${p.split('/').slice(0, 4).join('/')}`); }
  r = await admin.call('GET', '/api/admin/submission/' + sid); ok(r.d.submission.review_status === 'passed', 'nothing changed');
  r = await v.call('PATCH', '/api/me', { name: 'Brett Caywood', campus: 'Other', standard: 1, enroll: true }); r = await v.call('GET', '/api/state'); ok(r.d.user.kind === 'viewer', 'viewer cannot turn themselves into a teacher');
}
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
