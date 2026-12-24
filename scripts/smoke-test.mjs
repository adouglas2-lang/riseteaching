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
async function signup(email, name, campus, standard) {
  const c = new Client();
  let r = await c.call('POST', '/api/auth/start', { email });
  ok(r.s === 200 && r.d.exists === false, `new user ${email} not registered yet`);
  r = await c.call('POST', '/api/auth/code', { email, name, campus, standard });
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
r = await c1.call('POST', '/api/auth/code', { email: 'x@example.com', name: 'X', campus: 'Mars', standard: 5 }); ok(r.s === 400, 'bad campus rejected');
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
r = await t3.call('POST', '/api/auth/logout', {}); r = await t3.call('GET', '/api/state'); ok(r.d.user === null, 'logout ends session');
console.log(`\n${pass} passed, ${fail} failed`); console.log('first-submission id', id1);
process.exit(fail ? 1 : 0);
