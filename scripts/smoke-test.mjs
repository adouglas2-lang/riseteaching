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
  return c;
}
const qids = (mod, std) => Q.modules.find((m) => m.n === mod).lessons.filter((l) => !l.req || std >= l.req).flatMap((l) => l.questions.map((_, i) => `${l.id}-${i + 1}`));
async function fill(c, ids, text = 'Here is my own thoughtful answer.') { for (const id of ids) { const r = await c.call('PUT', '/api/answers/' + id, { text: id.includes('1.2-') && /-(4|6|8|10|12|14|16|18)$/.test(id) ? '3' : text }); if (r.s !== 200) return false; } return true; }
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
const t1 = await signup(`t1-${stamp}@example.com`, 'Priya Teacher', 'Tamil Nadu', 8);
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
r = await t2.call('POST', '/api/submit', sub); ok(r.s === 200 && r.d.reviewer !== first, `second teacher gets next reviewer: ${r.d.reviewer}`);
r = await t1.call('POST', '/api/submit', sub); ok(r.s === 200 && r.d.resubmission && r.d.reviewer === first, `resubmission goes to same reviewer: ${r.d.reviewer}`);
// conditional lessons: standard 3 teacher is not required to answer 4.4 / 6.5
ok(!qids(4, 3).some((x) => x.startsWith('4.4')) && qids(4, 8).some((x) => x.startsWith('4.4')), 'lesson 4.4 only required for standard >= 4');
const t3 = await signup(`t3-${stamp}@example.com`, 'Sam Teacher', 'Other', 3);
ok(await fill(t3, qids(4, 3)), 'user 3 answers module 4'); r = await t3.call('POST', '/api/submit', { ...sub, module: 4 }); ok(r.s === 200, 'module 4 submits without 4.4 for standard 3');
r = await t3.call('POST', '/api/submit', { ...sub, module: 7 }); ok(r.s === 200, 'module 7 (no questions) submits');
r = await t3.call('GET', '/api/admin/overview'); ok(r.s === 403, 'non-admin cannot see admin');
r = await t3.call('PUT', '/api/answers/9.9-1', { text: 'x' }); ok(r.s === 404, 'unknown question rejected');
r = await t3.call('PUT', '/api/progress/4.1', { done: true }); ok(r.s === 200, 'progress saved');
// ---- admin dashboard + review links ----

const ad = await signup('adouglas2@gmail.com', 'Alex Douglas', 'Other', 3).catch(() => null);
let adm = ad;
if (!adm) { adm = new Client(); }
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
r = await adm.call('GET', '/api/admin/overview'); ok(r.d.activeReviewers.length === 6, 'overview lists the 6 active reviewers');
const other = r.d.activeReviewers.find((n) => n !== first);
r = await adm.call('POST', '/api/admin/reassign/' + id1, { reviewer: 'Olivia' }); ok(r.s === 400, 'cannot reassign to an inactive reviewer');
r = await adm.call('POST', '/api/admin/reassign/' + id1, { reviewer: first }); ok(r.s === 400, 'cannot reassign to the current reviewer');
r = await adm.call('POST', '/api/admin/reassign/' + id1, { reviewer: other }); ok(r.s === 200 && r.d.reviewer === other, `reassigned to ${other}`);
r = await adm.call('GET', '/api/admin/overview'); const re = r.d.submissions.find((x) => x.id === id1); ok(re.reviewer_name === other && re.review_status === 'pending' && re.email_sent === 1, 'reviewer changed, status reset to pending, email re-sent');
r = await t3.call('POST', '/api/admin/reassign/' + id1, { reviewer: first }); ok(r.s === 403, 'reassign is admin only');
const em = JSON.parse(execSync(`npx wrangler d1 execute riseteaching --local --json --command "SELECT email_html h FROM submissions WHERE id=${id1}"`, { encoding: 'utf8' }))[0].results[0].h;
ok(em.includes('Hi ' + other) && em.includes('reassigned to you') && em.includes('/#/review/' + tok) && em.includes('new evaluation to complete'), 'new reviewer email greets them, says reassigned, links to the evaluation page');
// ---- reviewer rotation management ----
r = await adm.call('GET', '/api/admin/reviewers'); ok(r.s === 200 && r.d.reviewers.length === 6 && r.d.nextId, 'reviewer list loads with 6 reviewers');
r = await t3.call('GET', '/api/admin/reviewers'); ok(r.s === 403, 'reviewer management is admin only');
r = await adm.call('POST', '/api/admin/reviewers', { name: 'Test Person', email: 'bad' }); ok(r.s === 400, 'bad reviewer email rejected');
r = await adm.call('POST', '/api/admin/reviewers', { name: 'alex', email: 'x@example.com' }); ok(r.s === 400, 'duplicate reviewer name rejected');
r = await adm.call('POST', '/api/admin/reviewers', { name: 'Zed', email: 'zed@example.com' }); const zed = r.d.reviewers.find((x) => x.name === 'Zed'); ok(r.s === 200 && zed && zed.active && zed.position === 7, 'reviewer added at the end of the rotation');
r = await adm.call('POST', `/api/admin/reviewers/${zed.id}/move`, { dir: 'up' }); ok(r.d.reviewers.findIndex((x) => x.name === 'Zed') === 5, 'reviewer moved up');
r = await adm.call('POST', '/api/admin/reviewers/next', { id: zed.id }); ok(r.d.nextId === zed.id, 'Zed set as next in the rotation');
const tz = await signup(`tz-${stamp}@example.com`, 'Zed Teacher', 'Other', 3);
ok(await fill(tz, qids(1, 3)), 'zed teacher answers'); r = await tz.call('POST', '/api/submit', sub); ok(r.s === 200 && r.d.reviewer === 'Zed', 'next submission goes to the chosen next reviewer');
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
// ---- evaluation written on the site ----
const t4 = await signup(`t4-${stamp}@example.com`, 'Kavi Teacher', 'Bihar', 3);
r = await t4.call('POST', '/api/submit', { ...sub, module: 7 }); ok(r.s === 200, 'teacher 4 submits module 7'); const id4 = r.d.id;
const tok4 = JSON.parse(execSync(`npx wrangler d1 execute riseteaching --local --json --command "SELECT review_token t FROM submissions WHERE id=${id4}"`, { encoding: 'utf8' }))[0].results[0].t;
const mail4 = JSON.parse(execSync(`npx wrangler d1 execute riseteaching --local --json --command "SELECT email_html h, email_subject s FROM submissions WHERE id=${id4}"`, { encoding: 'utf8' }))[0].results[0];
ok(mail4.h.includes('/#/review/' + tok4) && mail4.s.includes('Kavi Teacher') && !mail4.h.includes('Students were engaged'), 'reviewer email is a short notice that links to the evaluation page');
let ev = await fetch(B + '/api/eval/' + 'b'.repeat(32)); ok(ev.status === 404, 'unknown evaluation link is 404');
ev = await fetch(B + '/api/eval/' + tok4); const ed = await ev.json();
ok(ev.status === 200 && ed.teacher.name === 'Kavi Teacher' && ed.video === sub.videoLink && ed.wentWell === sub.wentWell && ed.module.n === 7, 'evaluation page data loads without sign-in');
ok(ed.rubric.all.length === 8 && ed.rubric.all.some((x) => /cold calling/i.test(x)) && !ed.rubric.some, 'module 7 rubric is returned');
ok(ed.cc.includes('headmaster.andruscampus@risingstaroutreach.org') && ed.cc.includes('principal.rsoi.bihar@risingstaroutreach.org') && !ed.cc.includes(ed.teacher.email), 'Bihar campus contacts are on the cc list');
ok(!('email' in (ed.reviewer || {})), 'reviewer email is not exposed in page data');
let pr = await t4.call('POST', '/api/eval/' + tok4, { status: 'bogus', text: 'x'.repeat(40) }); ok(pr.s === 400, 'bad result rejected');
pr = await t4.call('POST', '/api/eval/' + tok4, { status: 'passed', text: 'too short' }); ok(pr.s === 400, 'empty evaluation rejected');
pr = await t4.call('POST', '/api/eval/' + tok4, { status: 'passed', text: 'Great job chunking the lesson and using cold calls.' });
ok(pr.s === 200 && pr.d.sent === true, 'evaluation saved and emailed to the teacher');
const e4 = JSON.parse(execSync(`npx wrangler d1 execute riseteaching --local --json --command "SELECT eval_html h, eval_subject s, eval_cc c, eval_reply_to rt, eval_sent es, review_status st FROM submissions WHERE id=${id4}"`, { encoding: 'utf8' }))[0].results[0];
ok(e4.es === 1 && e4.st === 'passed' && e4.s.includes('Passed') && e4.h.includes('Great job chunking') && e4.h.includes('please schedule a meeting with your principal'), 'teacher email carries the evaluation and the pass paragraph');
ok(e4.c.includes('principal.rsoi.bihar@risingstaroutreach.org') && e4.rt && e4.c.includes(e4.rt), 'cc has campus contacts and the reviewer; reply-to is the reviewer');
pr = await t4.call('POST', '/api/eval/' + tok4, { status: 'revise', text: 'Changing my mind after it was already sent.' }); ok(pr.s === 409, 'an evaluation cannot be sent twice');
ev = await (await fetch(B + '/api/eval/' + tok4)).json(); ok(ev.evaluation.sent && ev.evaluation.status === 'passed', 'page shows the evaluation as sent');
r = await adm.call('GET', '/api/admin/submission/' + id4); ok(r.d.submission.eval_sent === 1 && r.d.submission.eval_text.includes('Great job'), 'admin sees the sent evaluation');
r = await adm.call('POST', '/api/admin/reassign/' + id4, { reviewer: 'Alex' }); ok(r.s === 400, 'sent evaluations cannot be reassigned');
const t5 = await signup(`t5-${stamp}@example.com`, 'Mala Teacher', 'Tamil Nadu', 3);
r = await t5.call('POST', '/api/submit', { ...sub, module: 7 }); const id5 = r.d.id;
const tok5 = JSON.parse(execSync(`npx wrangler d1 execute riseteaching --local --json --command "SELECT review_token t FROM submissions WHERE id=${id5}"`, { encoding: 'utf8' }))[0].results[0].t;
pr = await t5.call('POST', '/api/eval/' + tok5, { status: 'revise', text: 'Please add some cold calling and try again.' });
const e5 = JSON.parse(execSync(`npx wrangler d1 execute riseteaching --local --json --command "SELECT eval_html h, eval_subject s, review_status st FROM submissions WHERE id=${id5}"`, { encoding: 'utf8' }))[0].results[0];
ok(pr.s === 200 && e5.st === 'revise' && e5.s.includes('revision needed') && !e5.h.includes('schedule a meeting with your principal') && e5.h.includes('peeryheadmistress@') === false, 'needs-revision email has no pass paragraph');
r = await t3.call('POST', '/api/auth/logout', {}); r = await t3.call('GET', '/api/state'); ok(r.d.user === null, 'logout ends session');
console.log(`\n${pass} passed, ${fail} failed`); console.log('first-submission id', id1);
process.exit(fail ? 1 : 0);
