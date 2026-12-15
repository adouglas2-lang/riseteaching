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
r = await t3.call('POST', '/api/auth/logout', {}); r = await t3.call('GET', '/api/state'); ok(r.d.user === null, 'logout ends session');
console.log(`\n${pass} passed, ${fail} failed`); console.log('first-submission id', id1);
process.exit(fail ? 1 : 0);
