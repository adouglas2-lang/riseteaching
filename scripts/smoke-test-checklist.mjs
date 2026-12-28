import { execSync } from 'child_process';
// Checks the digital checklist: mentor sign-offs, principal observations + photos, admin principals.
// Run against a local copy:  npm run dev   (one Terminal window)  then  node scripts/smoke-test-checklist.mjs
import fs from 'fs';
const B = process.env.BASE || 'http://localhost:8787';
const Q = JSON.parse(fs.readFileSync('content/questions.json', 'utf8'));
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };

class Client {
  constructor() { this.cookie = ''; }
  async call(method, path, body, headers = {}) {
    const isBin = body instanceof Uint8Array;
    const r = await fetch(B + path, {
      method,
      headers: { ...(body && !isBin ? { 'content-type': 'application/json' } : {}), cookie: this.cookie, ...headers },
      body: body ? (isBin ? body : JSON.stringify(body)) : undefined,
      redirect: 'manual',
    });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    let d = {}; if (ct.includes('json')) { try { d = await r.json(); } catch {} } else { d = new Uint8Array(await r.arrayBuffer()); }
    return { s: r.status, d, ct, headers: r.headers };
  }
}
async function login(email, details) {
  const c = new Client();
  let r = await c.call('POST', '/api/auth/start', { email });
  c.start = r.d;
  r = await c.call('POST', '/api/auth/code', { email, ...(details.campus ? { language: 'English' } : {}), ...details });
  if (r.s !== 200) { c.fail = r; return c; }
  const v = await c.call('POST', '/api/auth/verify', { email, code: r.d.devCode });
  c.user = v.d.user;
  return c;
}
const stamp = Date.now();
const tEmail = `teach-${stamp}@example.com`, mEmail = `mentor-${stamp}@example.com`, pEmail = `princ-${stamp}@example.com`, qEmail = `princ2-${stamp}@example.com`;

const admin = await login('adouglas2@gmail.com', { name: 'Alex Douglas', campus: 'Other', standard: 3 });
const T = await login(tEmail, { name: 'Priya Teacher', campus: 'Bihar', standard: 5 });
ok(T.user && T.user.kind === 'teacher', 'teacher signs up');

// ---- admin adds principals ----
let r = await T.call('GET', '/api/admin/principals'); ok(r.s === 403, 'teacher cannot open the principals admin');
r = await admin.call('POST', '/api/admin/principals', { email: pEmail, name: 'Principal Bihar', campuses: ['Bihar'] });
ok(r.s === 200 && r.d.principals.some((p) => p.email === pEmail), 'admin adds a principal for Bihar');
r = await admin.call('POST', '/api/admin/principals', { email: pEmail, name: 'Dup', campuses: ['Bihar'] }); ok(r.s === 400, 'duplicate principal rejected');
r = await admin.call('POST', '/api/admin/principals', { email: 'x@example.com', name: 'Bad', campuses: ['Mars'] }); ok(r.s === 400, 'unknown campus rejected');
r = await admin.call('POST', '/api/admin/principals', { email: `two-${stamp}@example.com`, name: 'Two Campuses', campuses: ['Other', 'Tamil Nadu'] }); ok(r.s === 400, 'a principal cannot oversee two campuses');
r = await admin.call('POST', '/api/admin/principals', { email: `second-${stamp}@example.com`, name: 'Second Bihar', campuses: ['Bihar'] }); ok(r.s === 400 && /already has a principal/.test(r.d.error || r.d.message || ''), 'a campus cannot have two principals');
r = await admin.call('POST', '/api/admin/principals', { email: qEmail, name: 'Principal TN', campuses: ['Tamil Nadu'] }); ok(r.s === 200, 'admin adds a principal for Tamil Nadu');
{ const tn = r.d.principals.find((p) => p.email === qEmail);
  const e2 = await admin.call('POST', '/api/admin/principals/' + tn.id, { name: 'Principal TN', campuses: ['Bihar'] }); ok(e2.s === 400, 'editing a principal onto a taken campus is refused');
  const e3 = await admin.call('POST', '/api/admin/principals/' + tn.id, { name: 'Principal TN', campuses: ['Tamil Nadu'] }); ok(e3.s === 200, 'a principal can be saved on their own campus'); }

// ---- teacher names a mentor ----
r = await T.call('PUT', '/api/mentor', { email: 'nonsense' }); ok(r.s === 400, 'bad mentor email rejected');
r = await T.call('PUT', '/api/mentor', { email: tEmail }); ok(r.s === 400, 'cannot name yourself as mentor');
r = await T.call('PUT', '/api/mentor', { email: mEmail.toUpperCase() }); ok(r.s === 200 && r.d.mentor === mEmail, 'mentor email saved (lower-cased)');
r = await T.call('GET', '/api/state'); ok(r.d.user.mentor === mEmail && Array.isArray(r.d.signoffs) && r.d.roles.mentees === 0, 'state carries mentor, signoffs, roles');

// ---- mentor signs up by invitation (name only) ----
const M0 = new Client();
r = await M0.call('POST', '/api/auth/start', { email: mEmail }); ok(r.d.exists === false && r.d.invite === 'mentor', 'mentor email is recognised as an invitation');
const M = await login(mEmail, { name: 'Maya Mentor' });
ok(M.user && M.user.kind === 'mentor', 'mentor account created with just a name');
r = await M.call('GET', '/api/state'); ok(r.d.roles.mentees === 1, 'mentor sees 1 mentee in roles');
r = await M.call('GET', '/api/mentor/mentees'); ok(r.s === 200 && r.d.mentees.length === 1 && r.d.mentees[0].waiting === 0, 'mentee listed, nothing waiting yet');
const tid = r.d.mentees[0].id;

// ---- teacher marks a practice task done; mentor signs ----
r = await T.call('PUT', '/api/progress/1.1', { done: true }); ok(r.s === 200, 'teacher marks 1.1 done');
r = await M.call('GET', '/api/mentor/mentees'); ok(r.d.mentees[0].waiting === 1, 'mentor sees 1 task waiting');
r = await M.call('GET', '/api/mentor/mentee/' + tid);
ok(r.s === 200 && r.d.modules.length === 1 && r.d.modules[0].tasks.some((t) => t.id === '1.1' && t.doneAt) && !r.d.modules[0].tasks.some((t) => t.id === '1.5'), 'mentor sees module 1 only, with 1.1 done and no task for 1.5');
r = await M.call('PUT', '/api/mentor/signoff/' + tid + '/1.5', { signed: true }); ok(r.s === 404, 'lesson 1.5 has no practice task to sign');
r = await M.call('PUT', '/api/mentor/signoff/' + tid + '/2.1', { signed: true }); ok(r.s === 403, 'cannot sign a module that is still locked');
const stranger = await login(`stranger-${stamp}@example.com`, { name: 'Sam Stranger', campus: 'Other', standard: 2 });
r = await stranger.call('PUT', '/api/mentor/signoff/' + tid + '/1.1', { signed: true }); ok(r.s === 403, 'someone who is not the mentor cannot sign');
r = await stranger.call('GET', '/api/mentor/mentee/' + tid); ok(r.s === 403, 'someone who is not the mentor cannot open the mentee');
r = await M.call('PUT', '/api/mentor/signoff/' + tid + '/1.1', { signed: true });
ok(r.s === 200 && r.d.signedAt > Date.now() - 60000, 'mentor signs 1.1 with a timestamp');
const firstAt = r.d.signedAt;
r = await M.call('PUT', '/api/mentor/signoff/' + tid + '/1.1', { signed: true }); ok(r.d.signedAt === firstAt, 'signing twice keeps the original timestamp');
r = await T.call('GET', '/api/state'); ok(r.d.signoffs.some((x) => x.l === '1.1' && x.by === 'Maya Mentor' && x.at === firstAt), 'teacher sees the sign-off, name and time');
r = await T.call('PUT', '/api/progress/1.1', { done: false }); ok(r.s === 409, 'teacher cannot untick a signed task');
r = await M.call('PUT', '/api/mentor/signoff/' + tid + '/1.3', { signed: true });
r = await T.call('GET', '/api/state'); ok(r.d.progress.includes('1.3'), 'signing a task also marks it complete');
r = await M.call('PUT', '/api/mentor/signoff/' + tid + '/1.3', { signed: false }); ok(r.s === 200 && r.d.signedAt === null, 'mentor removes a sign-off');
r = await T.call('PUT', '/api/progress/1.3', { done: false }); ok(r.s === 200, 'teacher can untick once the sign-off is removed');

// ---- reminder email limits ----
r = await T.call('POST', '/api/mentor/remind'); ok(r.s === 400, 'no reminder when nothing is waiting for a signature');
r = await T.call('PUT', '/api/progress/1.2', { done: true });
r = await T.call('POST', '/api/mentor/remind'); ok(r.s === 200 && r.d.count === 1, 'teacher reminds the mentor about 1 waiting task');
r = await T.call('POST', '/api/mentor/remind'); ok(r.s === 429, 'a second reminder the same day is refused');

// ---- principal ----
const P0 = new Client();
r = await P0.call('POST', '/api/auth/start', { email: pEmail }); ok(r.d.invite === 'principal', 'principal email is recognised as an invitation');
const P = await login(pEmail, {});
ok(P.user && P.user.kind === 'principal' && P.user.name === 'Principal Bihar', 'principal account created with no details (name from the admin)');
const Q2 = await login(qEmail, {});
r = await P.call('GET', '/api/state'); ok(JSON.stringify(r.d.roles.principal) === '["Bihar"]', 'principal role lists only their campus');
r = await T.call('GET', '/api/principal/overview'); ok(r.s === 403, 'a teacher cannot open the principal page');
r = await P.call('GET', '/api/principal/overview');
ok(r.s === 200 && r.d.campuses.length === 1 && r.d.campuses[0].name === 'Bihar' && r.d.campuses[0].teachers.some((t) => t.id === tid), 'principal sees Bihar teachers');
ok(!r.d.campuses[0].teachers.some((t) => t.id === M.user.id), 'mentor-only accounts are not listed as teachers');
const row = r.d.campuses[0].teachers.find((t) => t.id === tid);
ok(row.modules[0].tasks === 4 && row.modules[0].signed === 1 && row.mentor === mEmail, 'overview shows 1 of 4 module-1 tasks signed (1.5 has none) and the mentor');
r = await Q2.call('GET', '/api/principal/teacher/' + tid); ok(r.s === 404, 'a principal of another campus cannot open this teacher');
r = await P.call('GET', '/api/principal/teacher/' + tid); ok(r.s === 200 && r.d.modules.length === 1 && r.d.modules[0].observation === null, 'principal opens the teacher; no observation yet');
r = await P.call('PUT', `/api/principal/observation/${tid}/2`, { observedOn: '2026-12-01' }); ok(r.s === 403, 'cannot log an observation for a locked module');
r = await P.call('PUT', `/api/principal/observation/${tid}/1`, { observedOn: '2099-01-01' }); ok(r.s === 400, 'future observation date rejected');
r = await P.call('PUT', `/api/principal/observation/${tid}/1`, { observedOn: '2026-12-10', sign: true }); ok(r.s === 400, 'cannot sign off with no photo');
r = await P.call('PUT', `/api/principal/observation/${tid}/1`, { observedOn: '2026-12-10', notes: 'typed notes are ignored' });
ok(r.s === 200 && r.d.on === '2026-12-10' && r.d.signedAt === null, 'observation saved');

// photos
const jpg = new Uint8Array(3000); jpg.set([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1]); jpg[2998] = 0xff; jpg[2999] = 0xd9;
r = await P.call('POST', `/api/principal/photo/${tid}/1`, new Uint8Array(500).fill(65), { 'content-type': 'image/jpeg' }); ok(r.s === 415, 'a non-picture is rejected even if labelled image/jpeg');
r = await P.call('POST', `/api/principal/photo/${tid}/1`, new Uint8Array(1_500_000), { 'content-type': 'image/jpeg' }); ok(r.s === 413, 'an oversized picture is rejected');
r = await P.call('POST', `/api/principal/photo/${tid}/1`, jpg, { 'content-type': 'image/jpeg' }); ok(r.s === 200 && r.d.id, 'picture of handwritten notes uploaded');
const pid = r.d.id;
r = await P.call('GET', '/api/principal/photo/' + pid); ok(r.s === 200 && r.ct === 'image/jpeg' && r.d.length === 3000 && r.d[0] === 0xff, 'principal can view the picture, bytes intact');
ok(r.headers.get('x-content-type-options') === 'nosniff', 'picture is served with nosniff');
r = await Q2.call('GET', '/api/principal/photo/' + pid); ok(r.s === 404, 'a principal of another campus cannot view the picture');
r = await T.call('GET', '/api/principal/photo/' + pid); ok(r.s === 404, 'the teacher cannot view the principal’s notes');
r = await new Client().call('GET', '/api/principal/photo/' + pid); ok(r.s === 401, 'signed-out visitors cannot view the picture');
r = await admin.call('GET', '/api/principal/photo/' + pid); ok(r.s === 200, 'admin can view the picture');
r = await P.call('PUT', `/api/principal/observation/${tid}/1`, { sign: true }); ok(r.s === 200 && r.d.signedAt > Date.now() - 60000, 'principal signs off the observation with a timestamp');
r = await P.call('GET', '/api/principal/teacher/' + tid);
ok(r.d.modules[0].observation.photos.length === 1 && !r.d.modules[0].observation.notes && r.d.modules[0].observation.signedAt, 'principal sees the photo and sign-off; typed notes are not stored');
r = await T.call('GET', '/api/state');
ok(r.d.observations.length === 1 && r.d.observations[0].signedAt && r.d.observations[0].notes === undefined, 'teacher sees only the date and sign-off, not the notes');
r = await P.call('GET', '/api/principal/overview');
ok(r.d.campuses[0].teachers.find((t) => t.id === tid).modules[0].obs.photos === 1, 'overview counts the photo');
r = await Q2.call('DELETE', '/api/principal/photo/' + pid); ok(r.s === 404, 'other campus cannot delete the picture');
r = await P.call('DELETE', '/api/principal/photo/' + pid); ok(r.s === 200, 'principal deletes the picture');
r = await P.call('GET', '/api/principal/photo/' + pid); ok(r.s === 404, 'deleted picture is gone');
r = await admin.call('GET', '/api/principal/overview'); ok(r.s === 200 && r.d.campuses.length === 3, 'admin sees every campus on the principal page');

// ---- the reviewer email carries the checklist ----
const ids = Q.modules.find((m) => m.n === 1).lessons.filter((l) => !l.req || 5 >= l.req).flatMap((l) => l.questions.map((_, i) => `${l.id}-${i + 1}`));
for (const id of ids) await T.call('PUT', '/api/answers/' + id, { text: /^1\.2-(4|6|8|10|12|14|16|18)$/.test(id) ? '3' : 'My own answer.' });
const SUB = { module: 1, videoLink: 'https://drive.google.com/file/d/abc/view', wentWell: 'a', wouldChange: 'b', feedbackRequest: 'c' };
for (const l of ['1.1', '1.2', '1.3', '1.4']) { await M.call('PUT', '/api/mentor/signoff/' + tid + '/' + l, { signed: false }); }
await M.call('PUT', '/api/mentor/signoff/' + tid + '/1.1', { signed: true });
await M.call('PUT', '/api/mentor/signoff/' + tid + '/1.2', { signed: true });
r = await T.call('POST', '/api/submit', SUB);
ok(r.s === 409 && r.d.unsigned.map((x) => x.id).join() === '1.3,1.4', 'capstone is refused while practice tasks 1.3 and 1.4 are unsigned');
await M.call('PUT', '/api/mentor/signoff/' + tid + '/1.3', { signed: true });
r = await T.call('POST', '/api/submit', SUB); ok(r.s === 409 && r.d.unsigned.length === 1, 'still refused with one task unsigned');
await M.call('PUT', '/api/mentor/signoff/' + tid + '/1.4', { signed: true });
// the principal must have observed first: a dated observation AND a photo of the handwritten notes
r = await T.call('POST', '/api/submit', SUB); ok(r.s === 409 && r.d.needsObservation, 'capstone is refused while the observation has no photo');
r = await P.call('POST', `/api/principal/photo/${tid}/1`, jpg, { 'content-type': 'image/jpeg' }); ok(r.s === 200, 'principal uploads the photo of the notes');
r = await T.call('POST', '/api/submit', { module: 1, videoLink: 'https://drive.google.com/file/d/abc/view', wentWell: 'a', wouldChange: 'b', feedbackRequest: 'c' });
ok(r.s === 200, 'teacher submits module 1');
const subId = r.d.id;
{ const q = await P.call('GET', '/api/principal/submission/' + subId);
  ok(q.s === 200 && q.d.submission.video.includes('drive.google.com') && q.d.lessons.length > 0 && q.d.lessons[0].items[0].a, 'principal can read the video link and the reflection answers');
  ok(!JSON.stringify(q.d).includes('pastes') && q.d.evaluation === undefined, 'no paste flags or evaluation shown to the principal');
  const o = await Q2.call('GET', '/api/principal/submission/' + subId); ok(o.s === 404, 'a principal of another campus cannot open the submission');
  const tt = await T.call('GET', '/api/principal/submission/' + subId); ok(tt.s === 403, 'a teacher cannot use the principal submission page');
  const pv = await P.call('GET', '/api/principal/teacher/' + tid); ok(pv.d.modules[0].submission && pv.d.modules[0].submission.id === subId, 'teacher page links to the submission'); }
r = await admin.call('POST', '/api/admin/status/' + r.d.id, { status: 'passed' });
const sid = (await admin.call('GET', '/api/admin/overview')).d.submissions.find((x) => x.email === tEmail).id;
r = await admin.call('GET', '/api/admin/submission/' + sid); ok(r.s === 200, 'admin opens the submission');
r = await admin.call('GET', '/api/admin/overview');
ok(!r.d.teachers.some((t) => t.email === mEmail || t.email === pEmail), 'admin teacher list leaves out mentors and principals');
ok(r.d.teachers.find((t) => t.email === tEmail).mentor === mEmail, 'admin teacher list shows each teacher’s mentor');
r = await M.call('PUT', '/api/mentor/signoff/' + tid + '/2.1', { signed: true });
ok(r.s === 200, 'module 2 sign-off works once module 1 is Passed');

// ---- modules already passed (migrated from the old site) need no observation ----
{
  const { execSync } = await import('node:child_process');
  execSync(`npx wrangler d1 execute riseteaching --local --command "INSERT INTO submissions (user_id, module, video_link, went_well, would_change, feedback_req, reviewer_name, reviewer_email, snapshot_json, created_at, review_status) VALUES (${tid}, 2, 'imported', '', '', '', 'Imported', 'imported@example.org', '[]', ${Date.now()}, 'passed')"`, { stdio: 'ignore' });
  const ov = await P.call('GET', '/api/principal/overview');
  const row2 = ov.d.campuses.flatMap((c) => c.teachers).find((t) => t.id === tid);
  ok(row2 && row2.modules[1].cap === 'passed' && !row2.modules[1].obs, 'overview shows module 2 as passed with no observation');
  const pv2 = await P.call('GET', '/api/principal/teacher/' + tid);
  const m2 = pv2.d.modules.find((m) => m.n === 2), m1 = pv2.d.modules.find((m) => m.n === 1);
  ok(m2 && m2.obsNotNeeded === true, 'teacher page marks module 2 as needing no observation');
  ok(m1 && m1.obsNotNeeded === false, 'a passed module that already has an observation stays editable');
  r = await P.call('PUT', `/api/principal/observation/${tid}/2`, { observedOn: '2026-12-10' });
  ok(r.s === 409, 'principal cannot start an observation for a module the teacher already passed');
  r = await P.call('POST', `/api/principal/photo/${tid}/2`, jpg, { 'content-type': 'image/jpeg' });
  ok(r.s === 409, 'principal cannot upload notes for a module the teacher already passed');
  r = await P.call('PUT', `/api/principal/observation/${tid}/1`, { observedOn: '2026-12-11' });
  ok(r.s === 200, 'an existing observation on a passed module can still be edited');
}

// ---- profile: a mentor who also takes the course ----
r = await M.call('PATCH', '/api/me', { name: 'Maya Mentor', campus: 'Bihar', standard: 4, enroll: true }); ok(r.s === 200 && r.d.user.kind === 'teacher', 'a mentor can enroll in the course too');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
