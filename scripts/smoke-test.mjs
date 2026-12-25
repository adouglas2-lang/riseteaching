import { execSync } from 'child_process';
import fs from 'fs';
const B = process.env.BASE || 'http://localhost:8787';
const Q = JSON.parse(fs.readFileSync('content/questions.json', 'utf8'));
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
class Client {
  constructor() { this.cookie = ''; }
  async call(method, path, body, headers = {}) {
    const r = await fetch(B + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), cookie: this.cookie, ...headers }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    let d = {}; try { d = await r.json(); } catch {}
    return { s: r.status, d };
  }
}
async function signup(email, name, campus, standard, language = 'English') {
  const c = new Client();
  let r = await c.call('POST', '/api/auth/start', { email });
  ok(r.s === 200 && r.d.exists === false, `new user ${email} not registered yet`);
  r = await c.call('POST', '/api/auth/code', { email, name, campus, standard, language });
  ok(r.s === 200 && /^\d{6}$/.test(r.d.devCode), 'code issued');
  const bad = await c.call('POST', '/api/auth/verify', { email, code: '000000' });
  ok(bad.s === 400, 'wrong code rejected');
  r = await c.call('POST', '/api/auth/verify', { email, code: r.d.devCode });
  ok(r.s === 200 && r.d.user.email === email, 'verified + session cookie set');
  c.uid = r.d.user.id;
  return c;
}
const qids = (mod, std) => Q.modules.find((m) => m.n === mod).lessons.filter((l) => !l.req || std >= l.req).flatMap((l) => l.questions.map((_, i) => `${l.id}-${i + 1}`));
async function fill(c, ids, text = 'Here is my own thoughtful answer.') { for (const id of ids) { const r = await c.call('PUT', '/api/answers/' + id, { text: id.includes('1.2-') && /-(4|6|8|10|12|14|16|18)$/.test(id) ? '3' : text }); if (r.s !== 200) return false; } return true; }
const taskIds = (mod, std) => Q.modules.find((m) => m.n === mod).lessons.filter((l) => !l.req || std >= l.req).map((l) => l.id).filter((id) => id !== '1.5' && id !== '7.1');
// Capstones now need every practice task signed by a mentor teacher; this does that for a teacher.
async function signAll(teacher, mentorClient, mentorEmail, tasks = ['1.1', '1.2', '1.3', '1.4']) {
  let x = await teacher.call('PUT', '/api/mentor', { email: mentorEmail }); ok(x.s === 200, 'teacher names a mentor');
  { const vals = [1,2,3,4,5,6,7].map((n) => `(${teacher.uid},${n},1,'Test Principal','2026-12-01','Observed.',1,1)`).join(','); execSync(`npx wrangler d1 execute riseteaching --local --command "INSERT OR IGNORE INTO observations (user_id,module,observer_user_id,observer_name,observed_on,notes,created_at,updated_at) VALUES ${vals}"`, { stdio: 'ignore' });
    execSync(`npx wrangler d1 execute riseteaching --local --command "INSERT INTO observation_photos (observation_id,content_type,bytes,data_b64,uploaded_by,created_at) SELECT id,'image/jpeg',3,'AAAA',1,1 FROM observations WHERE user_id=${teacher.uid} AND id NOT IN (SELECT observation_id FROM observation_photos)"`, { stdio: 'ignore' }); }
  for (const l of tasks) { x = await mentorClient.call('PUT', `/api/mentor/signoff/${teacher.uid}/${l}`, { signed: true }); if (x.s !== 200) { ok(false, 'mentor sign-off ' + l + ' ' + x.s); return; } }
}
const sub = { module: 1, videoLink: 'https://drive.google.com/file/d/abc/view', wentWell: 'Students were engaged.', wouldChange: 'More time.', feedbackRequest: 'Pacing.' };

// static
let r = await fetch(B + '/'); ok(r.status === 200 && (await r.text()).includes('RISE'), 'home page served');
r = await fetch(B + '/content.json'); const cj = await r.json(); ok(cj.modules.length === 7, 'content.json has 7 modules');
const c1 = new Client();
r = await c1.call('GET', '/api/state'); ok(r.s === 200 && r.d.user === null, 'state is empty when signed out');
r = await c1.call('PUT', '/api/answers/1.1-1', { text: 'x' }); ok(r.s === 401, 'saving requires sign-in');
r = await c1.call('POST', '/api/auth/code', { email: 'bad' }); ok(r.s === 400, 'bad email rejected');
r = await c1.call('POST', '/api/auth/code', { email: 'x@example.com', name: 'X', campus: 'Mars', standard: 5, language: 'English' }); ok(r.s === 400, 'bad campus rejected');
r = await fetch(B + '/api/auth/start', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{"email":"a@b.co"}' }); ok(r.status === 403, 'cross-site POST blocked');

const stamp = Date.now();
const adm = await signup('adouglas2@gmail.com', 'Alex Douglas', 'Other', 3);
const t1 = await signup(`t1-${stamp}@example.com`, 'Priya Teacher', 'Tamil Nadu', 8);
const mEm = `mentor-${stamp}@example.com`;
const mentor = new Client();
await t1.call('PUT', '/api/mentor', { email: mEm });
{ let x = await mentor.call('POST', '/api/auth/start', { email: mEm }); x = await mentor.call('POST', '/api/auth/code', { email: mEm, name: 'Mia Mentor' }); await mentor.call('POST', '/api/auth/verify', { email: mEm, code: x.d.devCode }); }
r = await t1.call('POST', '/api/submit', sub); ok(r.s === 409, 'capstone refused until the mentor signs the practice tasks');
await signAll(t1, mentor, mEm);
r = await t1.call('POST', '/api/submit', sub); ok(r.s === 400 && r.d.missing?.length > 0, `submit blocked while ${r.d.missing?.length} answers missing`);
ok(await fill(t1, qids(1, 8)), 'saved all module 1 answers');
r = await t1.call('POST', '/api/paste', { qid: '1.1-3', chars: 240, preview: 'Attention is a limited resource that varies...' }); ok(r.s === 200, 'paste logged');
r = await t1.call('POST', '/api/paste', { qid: '1.1-3', chars: 80, preview: 'second paste' });
r = await t1.call('GET', '/api/state'); ok(r.d.pasted === undefined && Object.keys(r.d.answers).length === qids(1, 8).length, 'state returns answers and no paste info');
r = await t1.call('POST', '/api/submit', { ...sub, videoLink: 'not a url' }); ok(r.s === 400, 'bad video link rejected');
r = await t1.call('POST', '/api/submit', sub); ok(r.s === 200 && r.d.reviewer && !r.d.resubmission && r.d.pasteCount === 1, `submitted -> reviewer ${r.d.reviewer}`);
const first = r.d.reviewer; const id1 = r.d.id;
const t2 = await signup(`t2-${stamp}@example.com`, 'Anil Teacher', 'Bihar', 3);
ok(await fill(t2, qids(1, 3)), 'user 2 answers');
await signAll(t2, mentor, mEm, ['1.1', '1.2', '1.3', '1.4']);
r = await t2.call('POST', '/api/submit', sub); ok(r.s === 200 && r.d.reviewer !== first, `second teacher gets next reviewer: ${r.d.reviewer}`);
r = await t1.call('POST', '/api/submit', sub); ok(r.s === 200 && r.d.resubmission && r.d.reviewer === first, `resubmission goes to same reviewer: ${r.d.reviewer}`);
// conditional lessons: standard 3 teacher is not required to answer 4.4 / 6.5
ok(!qids(4, 3).some((x) => x.startsWith('4.4')) && qids(4, 8).some((x) => x.startsWith('4.4')), 'lesson 4.4 only required for standard >= 4');
const t3 = await signup(`t3-${stamp}@example.com`, 'Sam Teacher', 'Other', 3);
r = await t3.call('POST', '/api/submit', { ...sub, module: 4 }); ok(r.s === 403 && r.d.locked, 'locked module cannot be submitted');
r = await t3.call('PUT', '/api/answers/4.1-1', { text: 'x' }); ok(r.s === 403, 'locked module cannot be answered');
r = await t3.call('PUT', '/api/progress/4.1', { done: true }); ok(r.s === 403, 'locked lesson cannot be marked complete');
r = await t3.call('GET', '/api/state'); ok(r.d.unlockedUpTo === 1, 'new teacher has only module 1 unlocked');
r = await t3.call('POST', '/api/admin/unlock/' + t3.uid, { upto: 7 }); ok(r.s === 403, 'teachers cannot unlock themselves');
r = await adm.call('POST', '/api/admin/unlock/' + t3.uid, { upto: 9 }); ok(r.s === 400, 'bad unlock value rejected');
r = await adm.call('POST', '/api/admin/unlock/' + t3.uid, { upto: 7 }); ok(r.s === 200, 'admin can unlock modules by hand');
r = await t3.call('GET', '/api/state'); ok(r.d.unlockedUpTo === 7, 'manual unlock opens all modules');
ok(await fill(t3, qids(4, 3)), 'user 3 answers module 4'); await signAll(t3, mentor, mEm, taskIds(4, 3)); r = await t3.call('POST', '/api/submit', { ...sub, module: 4 }); ok(r.s === 200, 'module 4 submits without 4.4 for standard 3');
await signAll(t3, mentor, mEm, taskIds(7, 3)); r = await t3.call('POST', '/api/submit', { ...sub, module: 7 }); ok(r.s === 200, 'module 7 (no questions) submits');
r = await t3.call('GET', '/api/admin/overview'); ok(r.s === 403, 'non-admin cannot see admin');
r = await t3.call('PUT', '/api/answers/9.9-1', { text: 'x' }); ok(r.s === 404, 'unknown question rejected');
r = await t3.call('PUT', '/api/progress/4.1', { done: true }); ok(r.s === 200, 'progress saved');
// ---- admin dashboard + review links ----

r = await adm.call('GET', '/api/admin/overview'); ok(r.s === 200 && Array.isArray(r.d.teachers) && Array.isArray(r.d.reviewers), 'admin overview has teachers and reviewers');
const ov = r.d;
const row1 = ov.submissions.find((x) => x.id === id1);
ok(row1 && row1.review_status === 'pending' && row1.reviewer_name === first, 'new submission starts as pending with its reviewer');
const tp = ov.teachers.find((t) => t.email.startsWith('t1-'));
ok(tp && tp.modules.length === 7 && tp.modules[0].sub && tp.modules[0].sub.status === 'pending' && tp.answers > 0, 'teacher progress grid shows module 1 submitted');
r = await adm.call('GET', '/api/admin/submission/' + id1); ok(r.s === 200 && r.d.lessons.length > 0 && r.d.lessons[0].items[0].a && r.d.submission.name === 'Priya Teacher', 'admin can read a submission with its answers');
ok(r.d.lessons.some((l) => l.items.some((i) => i.pastes > 0)), 'detail view keeps the paste flag');
r = await adm.call('POST', '/api/admin/status/' + id1, { status: 'bogus' }); ok(r.s === 400, 'bad status rejected');
r = await adm.call('POST', '/api/admin/status/' + id1, { status: 'revise' }); ok(r.s === 200, 'admin can set status');
let csv = await fetch(B + '/api/admin/export.csv', { headers: { cookie: adm.cookie } }); ok(csv.status === 200 && (await csv.text()).includes('Priya Teacher'), 'CSV export works');
csv = await fetch(B + '/api/admin/export.csv', { headers: { cookie: t1.cookie } }); ok(csv.status === 403 || csv.status === 401, 'CSV is admin only');
const tok = JSON.parse(execSync(`npx wrangler d1 execute riseteaching --local --json --command "SELECT review_token t FROM submissions WHERE id=${id1}"`, { encoding: 'utf8' }))[0].results[0].t;
ok(/^[a-f0-9]{32}$/.test(tok), 'submission has a review token');
let pg = await fetch(B + '/api/review/' + tok + '?s=passed'); let html = await pg.text();
ok(pg.status === 200 && html.includes('Passed') && html.includes('Needs revision'), 'reviewer page loads without sign-in');
r = await adm.call('GET', '/api/admin/overview'); ok(r.d.submissions.find((x) => x.id === id1).review_status === 'revise', 'opening the link does not change status (GET is safe)');
pg = await fetch(B + '/api/review/' + tok + '?s=passed', { method: 'POST' }); html = await pg.text(); ok(pg.status === 200 && html.includes('Saved'), 'reviewer POST records status');
r = await adm.call('GET', '/api/admin/overview'); const done = r.d.submissions.find((x) => x.id === id1); ok(done.review_status === 'passed' && done.reviewed_at, 'status is passed with a date');
// ---- gating follows the Passed status ----
r = await t1.call('GET', '/api/state'); ok(r.d.unlockedUpTo === 2 && r.d.submissions.find((x) => x.id === id1).status === 'passed', 'passing module 1 unlocks module 2 (and only 2)');
r = await t1.call('PUT', '/api/answers/2.1-1', { text: 'unlocked now' }); ok(r.s === 200, 'module 2 answers now save');
r = await t1.call('PUT', '/api/answers/3.1-1', { text: 'still locked' }); ok(r.s === 403, 'module 3 is still locked');
r = await t1.call('POST', '/api/submit', { ...sub, module: 3 }); ok(r.s === 403, 'module 3 cannot be submitted yet');
r = await adm.call('GET', '/api/admin/overview'); const tt = r.d.teachers.find((t) => t.email.startsWith('t1-')); ok(tt.unlocked === 2, 'admin overview shows how far each teacher is unlocked');
r = await t2.call('GET', '/api/state'); ok(r.d.unlockedUpTo === 1, 'a teacher whose module 1 is still pending stays on module 1');
r = await adm.call('POST', '/api/admin/status/' + id1, { status: 'revise' }); r = await t1.call('GET', '/api/state'); ok(r.d.unlockedUpTo === 1, 'un-passing a submission locks the next module again');
r = await adm.call('POST', '/api/admin/status/' + id1, { status: 'passed' });
r = await adm.call('GET', '/api/admin/overview'); ok(r.d.activeReviewers.length === 6, 'overview lists the 6 active reviewers');
const other = r.d.activeReviewers.find((n) => n !== first);
r = await adm.call('POST', '/api/admin/reassign/' + id1, { reviewer: 'Olivia' }); ok(r.s === 400, 'cannot reassign to an inactive reviewer');
r = await adm.call('POST', '/api/admin/reassign/' + id1, { reviewer: first }); ok(r.s === 400, 'cannot reassign to the current reviewer');
r = await adm.call('POST', '/api/admin/reassign/' + id1, { reviewer: other }); ok(r.s === 200 && r.d.reviewer === other, `reassigned to ${other}`);
r = await adm.call('GET', '/api/admin/overview'); const re = r.d.submissions.find((x) => x.id === id1); ok(re.reviewer_name === other && re.review_status === 'pending' && re.email_sent === 1, 'reviewer changed, status reset to pending, email re-sent');
r = await t3.call('POST', '/api/admin/reassign/' + id1, { reviewer: first }); ok(r.s === 403, 'reassign is admin only');
const em = JSON.parse(execSync(`npx wrangler d1 execute riseteaching --local --json --command "SELECT email_html h FROM submissions WHERE id=${id1}"`, { encoding: 'utf8' }))[0].results[0].h;
ok(em.includes('Hi ' + other) && em.includes('reassigned to you') && em.includes('/api/review/' + tok), 'new reviewer email greets them, says reassigned, keeps review links');
// ---- editable content ----
r = await fetch(B + '/api/content'); const oc = await r.json(); ok(r.status === 200 && oc.overrides && Object.keys(oc.overrides).length === 0, 'public content endpoint starts with no edits');
const q11 = Q.modules[0].lessons.find((l) => l.id === '1.1').questions;
const lessonBody = { key: 'l:1.1', title: 'Edited title', note: 'A new notice', html: '<p>Hello</p><!--Q:1.1-1,1.1-xnew01--><script>alert(1)</script><p onclick="steal()">tail</p><iframe src="https://evil.example/x"></iframe><iframe src="https://www.youtube-nocookie.com/embed/abcdefghijk"></iframe><a href="javascript:alert(1)">bad</a>', questions: [{ id: '1.1-1', t: q11[0].t }, { id: '1.1-xnew01', t: 'A brand new question?' }] };
r = await t1.call('POST', '/api/admin/content', lessonBody); ok(r.s === 403, 'teachers cannot edit content');
r = await adm.call('POST', '/api/admin/content', { ...lessonBody, key: 'nope' }); ok(r.s === 400, 'unknown page key rejected');
r = await adm.call('POST', '/api/admin/content', { ...lessonBody, questions: [{ id: '1.1-1', t: 'a' }, { id: '1.1-1', t: 'b' }] }); ok(r.s === 400, 'duplicate question ids rejected');
r = await adm.call('POST', '/api/admin/content', { ...lessonBody, questions: [{ id: '2.1-xnew', t: 'wrong lesson' }] }); ok(r.s === 400, 'question id from another lesson rejected');
r = await adm.call('POST', '/api/admin/content', { ...lessonBody, questions: [{ id: '1.1-1', t: '' }] }); ok(r.s === 400, 'empty question text rejected');
r = await adm.call('POST', '/api/admin/content', lessonBody); const sv = r.d.value || {};
ok(r.s === 200 && sv.html.includes('Hello') && !sv.html.includes('<script') && !sv.html.includes('onclick') && !sv.html.includes('evil.example') && !sv.html.includes('javascript:') && sv.html.includes('youtube-nocookie.com/embed/abcdefghijk') && sv.html.includes('<!--Q:1.1-1,1.1-xnew01-->'), 'lesson saved; scripts, handlers, unknown iframes and javascript: links stripped; question markers kept');
r = await fetch(B + '/api/content'); const oc2 = await r.json(); ok(oc2.overrides['l:1.1'] && oc2.overrides['l:1.1'].questions.length === 2 && oc2.overrides['l:1.1'].title === 'Edited title', 'edit is public to all pages');
const t5 = await signup(`t5-${stamp}@example.com`, 'Edit Teacher', 'Other', 3);
r = await t5.call('PUT', '/api/answers/1.1-xnew01', { text: 'my answer to the new question' }); ok(r.s === 200, 'teacher can answer a newly added question');
r = await t5.call('PUT', '/api/answers/1.1-2', { text: 'x' }); ok(r.s === 404, 'a deleted question can no longer be answered');
const ids5 = qids(1, 3).filter((x) => !x.startsWith('1.1-')).concat(['1.1-1']);
ok(await fill(t5, ids5), 'teacher answers the rest of module 1'); await signAll(t5, mentor, mEm);
r = await t5.call('POST', '/api/submit', sub); ok(r.s === 400 && r.d.missing && r.d.missing.length === 0 ? false : (r.s === 200), 'submit works once every current question is answered (new question already answered)');
r = await adm.call('GET', '/api/admin/overview'); const e5 = r.d.submissions.find((x) => x.email.startsWith('t5-')); r = await adm.call('GET', '/api/admin/submission/' + e5.id);
const l11 = r.d.lessons.find((l) => l.id === '1.1'); ok(l11 && l11.title === 'Edited title' && l11.items.length === 2 && l11.items[1].q === 'A brand new question?' && l11.items[1].a.includes('new question'), 'submission uses the edited title and questions');
r = await adm.call('GET', '/api/admin/content-history?key=l:1.1'); ok(r.s === 200 && r.d.versions.length >= 1, 'edit history is kept');
const vid = r.d.versions[0].id; r = await adm.call('GET', '/api/admin/content-version/' + vid); ok(r.d.value && r.d.value.title === 'Edited title', 'an earlier version can be read back');
r = await adm.call('POST', '/api/admin/content', { key: 'm:1:intro', html: '<p>Intro</p>' }); ok(r.s === 400, 'module intro needs a title');
r = await adm.call('POST', '/api/admin/content', { key: 'm:1:intro', title: 'The Active Classroom (edited)', html: '<p>Intro</p><!--Q:1.1-1-->' }); ok(r.s === 200 && !r.d.value.html.includes('Q:'), 'module intro saved; question markers dropped outside lessons');
r = await adm.call('POST', '/api/admin/content', { key: 'home', html: '<h2>Welcome</h2>' }); ok(r.s === 200, 'home page saved');
r = await adm.call('POST', '/api/admin/content-revert', { key: 'l:1.1' }); ok(r.s === 200, 'lesson reverted to the original');
r = await fetch(B + '/api/content'); const oc3 = await r.json(); ok(!oc3.overrides['l:1.1'] && oc3.overrides['m:1:intro'] && oc3.overrides.home, 'revert removes only that page\'s edits');
r = await t5.call('PUT', '/api/answers/1.1-2', { text: 'back again' }); ok(r.s === 200, 'original questions work again after a revert');
for (const k of ['m:1:intro', 'home']) await adm.call('POST', '/api/admin/content-revert', { key: k });
// ---- reviewer rotation management ----
r = await adm.call('GET', '/api/admin/reviewers'); ok(r.s === 200 && r.d.reviewers.length === 6 && r.d.nextId, 'reviewer list loads with 6 reviewers');
r = await t3.call('GET', '/api/admin/reviewers'); ok(r.s === 403, 'reviewer management is admin only');
r = await adm.call('POST', '/api/admin/reviewers', { name: 'Test Person', email: 'bad' }); ok(r.s === 400, 'bad reviewer email rejected');
r = await adm.call('POST', '/api/admin/reviewers', { name: 'alex', email: 'x@example.com' }); ok(r.s === 400, 'duplicate reviewer name rejected');
r = await adm.call('POST', '/api/admin/reviewers', { name: 'Zed', email: 'zed@example.com' }); const zed = r.d.reviewers.find((x) => x.name === 'Zed'); ok(r.s === 200 && zed && zed.active && zed.position === 7, 'reviewer added at the end of the rotation');
r = await adm.call('POST', `/api/admin/reviewers/${zed.id}/move`, { dir: 'up' }); ok(r.d.reviewers.findIndex((x) => x.name === 'Zed') === 5, 'reviewer moved up');
r = await adm.call('POST', '/api/admin/reviewers/next', { id: zed.id }); ok(r.d.nextId === zed.id, 'Zed set as next in the rotation');
const tz = await signup(`tz-${stamp}@example.com`, 'Zed Teacher', 'Other', 3);
ok(await fill(tz, qids(1, 3)), 'zed teacher answers'); await signAll(tz, mentor, mEm); r = await tz.call('POST', '/api/submit', sub); ok(r.s === 200 && r.d.reviewer === 'Zed', 'next submission goes to the chosen next reviewer');
r = await adm.call('GET', '/api/admin/reviewers'); const afterZ = r.d.reviewers.filter((x) => x.active); const zi = afterZ.findIndex((x) => x.name === 'Zed');
ok(r.d.nextId === afterZ[(zi + 1) % afterZ.length].id, 'rotation continues with whoever follows Zed');
r = await adm.call('POST', `/api/admin/reviewers/${zed.id}`, { active: false }); ok(r.s === 200 && !r.d.reviewers.find((x) => x.id === zed.id).active, 'Zed removed from rotation');
r = await adm.call('POST', '/api/admin/reviewers/next', { id: zed.id }); ok(r.s === 400, 'cannot make a removed reviewer next');
r = await tz.call('POST', '/api/submit', sub); ok(r.s === 200 && r.d.reviewer !== 'Zed', 'resubmission goes to a current reviewer when the old one was removed');
for (const x of (await adm.call('GET', '/api/admin/reviewers')).d.reviewers.filter((y) => y.active && y.name !== 'Alex')) await adm.call('POST', `/api/admin/reviewers/${x.id}`, { active: false });
r = await adm.call('POST', '/api/admin/reviewers/1', { active: false }); ok(r.s === 400, 'last active reviewer cannot be removed');
for (const x of (await adm.call('GET', '/api/admin/reviewers')).d.reviewers.filter((y) => !y.active)) await adm.call('POST', `/api/admin/reviewers/${x.id}`, { active: true });
pg = await fetch(B + '/api/review/' + 'a'.repeat(32)); ok(pg.status === 404, 'unknown review link is 404');
pg = await fetch(B + '/api/review/' + tok + '?s=hax', { method: 'POST' }); ok(pg.status === 400, 'unknown status via link rejected');

// ---- language, language-aware assignment, evaluator page, result emails ----
{
  const nolang = new Client();
  let r2 = await nolang.call('POST', '/api/auth/code', { email: `nolang-${stamp}@example.com`, name: 'No Lang', campus: 'Other', standard: 3 });
  ok(r2.s === 400, 'sign-up without a language is rejected');
  r2 = await nolang.call('POST', '/api/auth/code', { email: `nolang-${stamp}@example.com`, name: 'No Lang', campus: 'Other', standard: 3, language: 'Klingon' });
  ok(r2.s === 400, 'unknown language is rejected');
  r2 = await adm.call('GET', '/api/admin/reviewers');
  const kav = r2.d.reviewers.find((x) => x.name === 'Kavita');
  ok(kav && kav.languages.includes('Hindi') && kav.languages.includes('English'), 'Kavita is set up for Hindi and English');
  const mk = async (tag, language) => { const t = await signup(`${tag}-${stamp}@example.com`, tag + ' Teacher', 'Bihar', 3, language); ok(await fill(t, qids(1, 3)), tag + ' answers'); await signAll(t, mentor, mEm); const x = await t.call('POST', '/api/submit', sub); ok(x.s === 200, tag + ' submits'); return { t, who: x.d.reviewer, id: x.d.id }; };
  const h1 = await mk('hindi1', 'Hindi'), h2 = await mk('hindi2', 'Hindi');
  ok(h1.who === 'Kavita' && h2.who === 'Kavita', 'Hindi videos go to the Hindi-speaking reviewer');
  const tam = await mk('tamil1', 'Tamil'); ok(!!tam.who, 'a Tamil video still gets a reviewer');
  const eng = [];
  for (let i = 0; i < 6; i++) eng.push(await mk('eng' + i, 'English'));
  ok(eng.filter((x) => x.who === 'Kavita').length <= 1, 'Kavita gets few English videos while she has Hindi ones');
  r2 = await adm.call('GET', '/api/admin/reviewers');
  const tot = (n) => { const x = r2.d.reviewers.find((y) => y.name === n); return x.recent.hindi + x.recent.english + x.recent.other; };
  const names = r2.d.reviewers.filter((x) => x.active).map((x) => x.name);
  ok(Math.max(...names.map(tot)) - Math.min(...names.map(tot)) <= 4, 'workloads stay close: ' + names.map((n) => n + ' ' + tot(n)).join(', '));

  // evaluator page
  const row = (await adm.call('GET', '/api/admin/overview')).d.submissions.find((x) => x.id === eng[0].id);
  const tk = (id) => JSON.parse(execSync(`npx wrangler d1 execute riseteaching --local --json --command "SELECT review_token t FROM submissions WHERE id=${id}"`, { encoding: 'utf8' }))[0].results[0].t;
  const tk0 = tk(eng[0].id);
  let pg2 = await fetch(B + '/api/review/' + tk0); let html2 = await pg2.text();
  ok(pg2.status === 200 && html2.includes('Students are actively thinking') && html2.includes('Passed') && html2.includes('eng0 Teacher'), 'evaluator page shows the rubric and the teacher');
  ok(html2.includes('drive.google.com/file/d/abc/preview'), 'evaluator page embeds the video');
  const call = (token, body) => fetch(B + '/api/review/' + token + '/eval', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (x) => ({ s: x.status, d: await x.json() }));
  const ALL = { chunks: 1, nocopy: 1, think: 1, out: 1, group: 1, redirect: 1 };
  r2 = await call(tk0, { outcome: 'passed', checks: { ...ALL, out: false }, comment: 'x' }); ok(r2.s === 400, 'cannot pass with a rubric item unticked');
  r2 = await call(tk0, { outcome: 'revise', checks: ALL, comment: 'x' }); ok(r2.s === 400, 'cannot fail when every item is ticked');
  r2 = await call(tk0, { outcome: 'bogus', checks: ALL }); ok(r2.s === 400, 'unknown outcome rejected');
  r2 = await call(tk0, { outcome: 'passed', checks: ALL, comment: 'Lovely <b>lesson</b>' }); ok(!r2.d.cc.includes(mEm), 'Passed email is not cc\'d to the mentor');
  ok(r2.s === 200 && r2.d.subject.includes('you passed') && r2.d.html.includes('schedule a meeting with your principal') && r2.d.html.includes('Lovely &lt;b&gt;lesson') && r2.d.to.startsWith('eng0-') && r2.d.cc.length >= 1 && r2.d.cc.some((c) => c.includes('risingstaroutreach.org')), 'Passed preview has the principal text, escaped comments, and cc list');
  let st0 = await eng[0].t.call('GET', '/api/state'); ok(st0.d.unlockedUpTo === 1, 'preview does not change anything');
  r2 = await call(tk0, { outcome: 'passed', checks: ALL, comment: 'Lovely', send: true }); ok(r2.s === 200, 'Passed is sent');
  st0 = await eng[0].t.call('GET', '/api/state'); ok(st0.d.unlockedUpTo === 2 && st0.d.submissions[0].status === 'passed', 'passing opens the next module');
  r2 = await call(tk0, { outcome: 'passed', checks: ALL, send: true }); ok(r2.s === 409, 'a result cannot be sent twice');
  html2 = await (await fetch(B + '/api/review/' + tk0)).text(); ok(html2.includes('Result sent: Passed') && html2.includes('read-only'), 'page becomes read-only after sending');

  const tk1 = tk(eng[1].id);
  r2 = await call(tk1, { outcome: 'revise', checks: { ...ALL, redirect: false }, comment: 'Needs more redirecting' });
  ok(r2.s === 200 && r2.d.html.includes('mentor teacher') && r2.d.html.includes('Record another Capstone') && r2.d.html.includes('Group work is structured so off-task') && r2.d.html.includes('Needs more redirecting'), 'Did not pass email lists the missing item and the next steps');
  ok(r2.d.cc.includes(mEm), 'Did not pass email is cc\'d to the mentor teacher'); r2 = await call(tk1, { outcome: 'revise', checks: { ...ALL, redirect: false }, comment: 'c', send: true }); ok(r2.s === 200, 'Did not pass is sent');
  const st1 = await eng[1].t.call('GET', '/api/state'); ok(st1.d.unlockedUpTo === 1 && st1.d.submissions[0].status === 'revise', 'not passing keeps the next module locked');

  const tk2 = tk(h1.id);
  const ansBefore = Object.keys((await h1.t.call('GET', '/api/state')).d.answers || {}).length;
  r2 = await call(tk2, { outcome: 'ai', checks: {} });
  ok(r2.s === 200 && r2.d.html.includes('Artificial Intelligence') && r2.d.html.includes('resubmit Module 1') && r2.d.html.includes('riseteaching.org'), 'AI email adapts the text');
  r2 = await call(tk2, { outcome: 'ai', checks: {}, send: true }); ok(r2.s === 200, 'AI result is sent');
  const stH = await h1.t.call('GET', '/api/state');
  ok(ansBefore > 0 && Object.keys(stH.d.answers || {}).length === 0 && stH.d.submissions[0].status === 'ai', 'AI result clears the teacher\'s answers and records the status');
  r2 = await h1.t.call('POST', '/api/submit', sub); ok(r2.s === 400, 'teacher cannot resubmit until the reflections are rewritten');
  r2 = await adm.call('GET', '/api/admin/submission/' + h1.id); ok(r2.d.lessons.some((l) => l.items.some((i) => i.a)), 'the submitted answers are still kept for the admin');
}
r = await t3.call('POST', '/api/auth/logout', {}); r = await t3.call('GET', '/api/state'); ok(r.d.user === null, 'logout ends session');
console.log(`\n${pass} passed, ${fail} failed`); console.log('first-submission id', id1);
process.exit(fail ? 1 : 0);
