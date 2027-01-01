import QUESTIONS from '../content/questions.json';
import { CAMPUSES, ADMIN_EMAILS, CAMPUS_CC, LANGUAGES } from './config.js';
import { sendMail, loginEmail, reviewerEmail } from './email.js';
import { makeChecklist } from './checklist.js';
import { judge, RUBRICS } from './rubrics.js';
import { outcomeEmail } from './outcome.js';
import { evalPageHtml } from './evalpage.js';

const enc = new TextEncoder();
const SESSION_DAYS = 60;
const MAX_ANSWER = 20000;

// ---------- small helpers ----------
async function sha256(s) {
  const b = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
function randHex(n) {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return [...a].map((x) => x.toString(16).padStart(2, '0')).join('');
}
function sixDigits() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return String(a[0] % 1000000).padStart(6, '0');
}
// Passwords: PBKDF2-SHA256 (Workers cap the iteration count at 100,000), random 16-byte salt, stored as pbkdf2$iterations$salt$hash.
const PW_ITER = 100000;
const bytesToHex = (u8) => [...u8].map((x) => x.toString(16).padStart(2, '0')).join('');
const hexToBytes = (h) => new Uint8Array((h.match(/../g) || []).map((x) => parseInt(x, 16)));
async function pbkdf2(password, salt, iter) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
}
async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${PW_ITER}$${bytesToHex(salt)}$${bytesToHex(await pbkdf2(password, salt, PW_ITER))}`;
}
async function checkPassword(password, stored) {
  const [kind, iter, salt, hash] = String(stored || '').split('$');
  if (kind !== 'pbkdf2' || !salt || !hash) return false;
  const got = await pbkdf2(password, hexToBytes(salt), parseInt(iter, 10) || PW_ITER);
  const want = hexToBytes(hash);
  let diff = got.length ^ want.length;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ (want[i] || 0);
  return diff === 0;
}
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });
}
const err = (message, status = 400, extra = {}) => json({ error: message, ...extra }, status);
function normEmail(e) {
  const s = String(e || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) && s.length <= 200 ? s : null;
}
const clean = (s, max) => String(s ?? '').replace(/\u0000/g, '').trim().slice(0, max);

// ---------- question bank ----------
// The original questions (content/questions.json) get stable ids "<lesson>-<n>". An admin edit of a lesson
// (stored in content_overrides) replaces that lesson's questions; their ids stay stable so saved answers keep matching.
const MODULES = QUESTIONS.modules.map((m) => ({
  ...m,
  lessons: m.lessons.map((l) => ({ ...l, questions: l.questions.map((q, i) => ({ ...q, id: `${l.id}-${i + 1}` })) })),
}));
const ALL_QIDS = new Set();
for (const m of MODULES) for (const l of m.lessons) l.questions.forEach((q) => ALL_QIDS.add(q.id));

// Modules with admin edits to titles and questions applied.
async function effectiveModules(env) {
  const rows = (await env.DB.prepare(
    "SELECT key, json_extract(value, '$.title') title, json_extract(value, '$.questions') qs FROM content_overrides WHERE key LIKE 'l:%' OR key LIKE 'm:%:intro'"
  ).all()).results;
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  return MODULES.map((m) => {
    const mo = by[`m:${m.n}:intro`];
    return {
      ...m,
      title: (mo && mo.title) || m.title,
      lessons: m.lessons.map((l) => {
        const lo = by['l:' + l.id];
        if (!lo) return l;
        let qs = l.questions;
        try { if (lo.qs) qs = JSON.parse(lo.qs); } catch { /* keep original */ }
        return { ...l, title: lo.title || l.title, questions: qs };
      }),
    };
  });
}
async function questionExists(env, id) {
  const cut = id.lastIndexOf('-');
  const lid = cut > 0 ? id.slice(0, cut) : '';
  if (!/^\d\.\d$/.test(lid)) return false;
  const row = await env.DB.prepare("SELECT json_extract(value, '$.questions') qs FROM content_overrides WHERE key = ?").bind('l:' + lid).first();
  if (row && row.qs) { try { return JSON.parse(row.qs).some((q) => q.id === id); } catch { /* fall through */ } }
  return ALL_QIDS.has(id);
}

async function requiredFor(env, moduleN, standard) {
  const m = (await effectiveModules(env)).find((x) => x.n === moduleN);
  if (!m) return null;
  const out = [];
  for (const l of m.lessons) {
    if (l.req && standard < l.req) continue; // lesson only for higher standards
    for (const q of l.questions) out.push({ id: q.id, lesson: l, q });
  }
  return { mod: m, items: out };
}

// ---------- module gating ----------
// Module 1 is always open. Module N+1 opens when a module N submission has been marked Passed
// (or an admin unlocked it by hand). Admins can open everything.
const LOCK_MSG = (n) => `Module ${n} is locked until your reviewer marks your Module ${n - 1} capstone demonstration as Passed.`;
async function unlockedUpTo(env, user) {
  if (ADMIN_EMAILS.includes(user.email) || user.kind === 'viewer') return MODULES.length;
  const [p, u] = await Promise.all([
    env.DB.prepare("SELECT DISTINCT module FROM submissions WHERE user_id = ? AND review_status = 'passed'").bind(user.id).all(),
    env.DB.prepare('SELECT upto FROM unlocks WHERE user_id = ?').bind(user.id).first(),
  ]);
  const passed = new Set(p.results.map((r) => r.module));
  let n = 1;
  while (n < MODULES.length && passed.has(n)) n++;
  return Math.max(n, u ? u.upto : 1);
}
const moduleOfId = (id) => parseInt(String(id).charAt(0), 10);
async function lockedResponse(env, user, moduleN) {
  const upto = await unlockedUpTo(env, user);
  return moduleN > upto ? err(LOCK_MSG(moduleN), 403, { locked: true }) : null;
}

// ---------- digital checklist (mentor sign-offs, principal observations) ----------
const CL = makeChecklist({ json, err, normEmail, clean, MODULES, unlockedUpTo });

// ---------- sessions ----------
async function getUser(req, env) {
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)rise_session=([a-f0-9]{64})/);
  if (!m) return null;
  const h = await sha256(m[1]);
  return (
    (await env.DB.prepare(
      'SELECT u.*, s.code_at AS session_code_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?'
    ).bind(h, Date.now()).first()) || null
  );
}
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, campus: u.campus, standard: u.standard, language: u.language || null, kind: u.kind || 'teacher', needsSetup: (u.kind || 'teacher') === 'teacher' && u.profile_confirmed === 0, admin: ADMIN_EMAILS.includes(u.email), viewer: u.kind === 'viewer', hasPassword: !!u.pw_hash });

// ---------- auth ----------
// A person can sign in with more than one address (email_aliases): the code goes to the address typed, the account is the same.
async function findUser(env, email) {
  return (await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first())
    || (await env.DB.prepare('SELECT u.* FROM email_aliases a JOIN users u ON u.id = a.user_id WHERE a.alias = ?').bind(email).first())
    || null;
}
async function authStart(env, body) {
  const email = normEmail(body.email);
  if (!email) return err('Please enter a valid email address.');
  const u = await findUser(env, email);
  if (u) return json({ exists: true, hasPassword: !!u.pw_hash });
  let invite = null;
  try { invite = await CL.inviteFor(env, email); } catch (e) { console.log('invite lookup failed', e && e.message); }
  return json({ exists: false, ...(invite ? { invite: invite.kind, inviteName: invite.name } : {}) });
}

async function authCode(req, env, body) {
  const email = normEmail(body.email);
  if (!email) return err('Please enter a valid email address.');
  const ip = req.headers.get('cf-connecting-ip') || '';
  const since = Date.now() - 3600e3;
  const c1 = await env.DB.prepare('SELECT COUNT(*) n FROM auth_requests WHERE email = ? AND at > ?').bind(email, since).first();
  const c2 = ip ? await env.DB.prepare('SELECT COUNT(*) n FROM auth_requests WHERE ip = ? AND at > ?').bind(ip, since).first() : { n: 0 };
  if (c1.n >= 5 || c2.n >= 40) return err('Too many code requests. Please wait an hour and try again.', 429);

  const user = await findUser(env, email);
  let signup = null;
  if (!user) {
    let invite = null;
    try { invite = await CL.inviteFor(env, email); } catch (e) { console.log('invite lookup failed', e && e.message); }
    const name = clean(body.name, 80) || (invite && invite.name) || '';
    const campus = clean(body.campus, 40);
    const standard = parseInt(body.standard, 10);
    const language = clean(body.language, 20);
    if (name.length < 2) return err('Please enter your name.');
    if (invite && !campus && !body.standard) {
      // Someone the administrator or a teacher invited (a principal or a mentor teacher): name only.
      signup = { name, campus: invite.campus, standard: 1, kind: invite.kind };
    } else {
      if (!CAMPUSES.includes(campus)) return err('Please choose your campus.');
      if (!(standard >= 1 && standard <= 12)) return err('Please choose the highest standard you teach.');
      if (!LANGUAGES.includes(language)) return err('Please choose the language you teach your classes in.');
      signup = { name, campus, standard, language };
    }
  }
  const code = sixDigits();
  await env.DB.prepare('DELETE FROM codes WHERE email = ?').bind(email).run();
  await env.DB.prepare('INSERT INTO codes (email, code_hash, signup_json, expires_at, attempts) VALUES (?, ?, ?, ?, 0)')
    .bind(email, await sha256(code + ':' + email), signup ? JSON.stringify(signup) : null, Date.now() + 10 * 60e3).run();
  await env.DB.prepare('INSERT INTO auth_requests (email, ip, at) VALUES (?, ?, ?)').bind(email, ip, Date.now()).run();

  const mail = loginEmail(code, signup ? signup.name : user.name);
  const sent = await sendMail(env, { to: email, ...mail });
  if (!sent.ok) {
    console.log('login email failed:', sent.error);
    return err('We could not send the email just now. Please try again in a few minutes.', 502);
  }
  return json({ ok: true, ...(env.DEV === '1' ? { devCode: code } : {}) });
}

async function authVerify(req, env, body) {
  const email = normEmail(body.email);
  const code = String(body.code || '').replace(/\D/g, '');
  if (!email || code.length !== 6) return err('Please enter the 6-digit code.');
  const row = await env.DB.prepare('SELECT * FROM codes WHERE email = ?').bind(email).first();
  if (!row || row.expires_at < Date.now()) return err('That code has expired. Please request a new one.');
  if (row.attempts >= 5) return err('Too many wrong attempts. Please request a new code.', 429);
  if ((await sha256(code + ':' + email)) !== row.code_hash) {
    await env.DB.prepare('UPDATE codes SET attempts = attempts + 1 WHERE email = ?').bind(email).run();
    return err('That code is not correct.');
  }
  await env.DB.prepare('DELETE FROM codes WHERE email = ?').bind(email).run();

  let user = await findUser(env, email);
  if (!user) {
    if (!row.signup_json) return err('Please start sign-up again.');
    const s = JSON.parse(row.signup_json);
    if (s.kind && s.kind !== 'teacher') {
      await env.DB.prepare('INSERT INTO users (email, name, campus, standard, created_at, kind) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(email, s.name, s.campus, s.standard, Date.now(), s.kind).run();
    } else {
      await env.DB.prepare('INSERT INTO users (email, name, campus, standard, created_at, language) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(email, s.name, s.campus, s.standard, Date.now(), s.language || null).run();
    }
    user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  }
  return startSession(req, env, user, true);
}

// Opens a session and returns the response that sets the cookie. viaCode = true when an emailed code was just entered.
async function startSession(req, env, user, viaCode) {
  const token = randHex(32);
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, code_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256(token), user.id, Date.now() + SESSION_DAYS * 86400e3, viaCode ? Date.now() : null).run();
  await env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(Date.now()).run();
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  return json({ user: publicUser(user) }, 200, {
    'set-cookie': `rise_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`,
  });
}

// Password sign-in. No email is sent. Five wrong tries lock the account for 15 minutes.
async function authPassword(req, env, body) {
  const email = normEmail(body.email);
  const password = String(body.password || '');
  const bad = () => err('That email or password is not correct. You can also sign in with an emailed code.', 401);
  if (!email || !password) return bad();
  const user = await findUser(env, email);
  if (!user || !user.pw_hash) { await pbkdf2(password, new Uint8Array(16), PW_ITER); return bad(); } // same work either way
  if (user.pw_locked_until && user.pw_locked_until > Date.now()) return err('Too many wrong passwords. Please wait 15 minutes, or sign in with an emailed code.', 429);
  if (!(await checkPassword(password, user.pw_hash))) {
    const fails = (user.pw_fails || 0) + 1;
    await env.DB.prepare('UPDATE users SET pw_fails = ?, pw_locked_until = ? WHERE id = ?')
      .bind(fails >= 5 ? 0 : fails, fails >= 5 ? Date.now() + 15 * 60e3 : null, user.id).run();
    return bad();
  }
  await env.DB.prepare('UPDATE users SET pw_fails = 0, pw_locked_until = NULL WHERE id = ?').bind(user.id).run();
  return startSession(req, env, user, false);
}

// Set, change or remove the password. Allowed when the current password is given, or when this session was opened with an
// emailed code in the last 15 minutes (that is also the way back in after a forgotten password).
async function setPassword(env, user, body) {
  const fresh = user.session_code_at && user.session_code_at > Date.now() - 15 * 60e3;
  if (user.pw_hash && !fresh) {
    if (!body.current) return err('Please enter your current password. If you have forgotten it, sign out and sign in with an emailed code, then set a new one.', 403, { needsCurrent: true });
    if (!(await checkPassword(String(body.current), user.pw_hash))) return err('Your current password is not correct.', 403, { needsCurrent: true });
  }
  if (body.remove === true) {
    await env.DB.prepare('UPDATE users SET pw_hash = NULL, pw_fails = 0, pw_locked_until = NULL WHERE id = ?').bind(user.id).run();
    return json({ ok: true, hasPassword: false });
  }
  const pw = String(body.password || '');
  if (pw.length < 8) return err('Please choose a password of at least 8 characters.');
  if (pw.length > 200) return err('That password is too long.');
  if (pw.toLowerCase() === user.email.toLowerCase()) return err('Your password cannot be your email address.');
  await env.DB.prepare('UPDATE users SET pw_hash = ?, pw_fails = 0, pw_locked_until = NULL WHERE id = ?').bind(await hashPassword(pw), user.id).run();
  return json({ ok: true, hasPassword: true });
}

async function logout(req, env) {
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)rise_session=([a-f0-9]{64})/);
  if (m) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(m[1])).run();
  return json({ ok: true }, 200, { 'set-cookie': 'rise_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' });
}

// ---------- learner data ----------
async function getState(env, user) {
  const [ans, prog, subs] = await Promise.all([
    env.DB.prepare('SELECT qid, text, updated_at FROM answers WHERE user_id = ?').bind(user.id).all(),
    env.DB.prepare('SELECT lesson_id FROM progress WHERE user_id = ?').bind(user.id).all(),
    env.DB.prepare('SELECT id, module, reviewer_name, is_resubmission, email_sent, created_at, review_status FROM submissions WHERE user_id = ? ORDER BY id DESC').bind(user.id).all(),
  ]);
  const upto = await unlockedUpTo(env, user);
  const answers = {};
  for (const r of ans.results) answers[r.qid] = { t: r.text, u: r.updated_at };
  let extras = {};
  try { extras = await CL.stateExtras(env, user); } catch (e) { console.log('checklist state failed', e && e.message); }
  return json({
    user: { ...publicUser(user), mentor: extras.mentor || null },
    ...(extras.roles ? { roles: extras.roles, signoffs: extras.signoffs, observations: extras.observations } : {}),
    answers,
    progress: prog.results.map((r) => r.lesson_id),
    submissions: subs.results.map((s) => ({ id: s.id, module: s.module, reviewer: s.reviewer_name, resubmission: !!s.is_resubmission, emailSent: !!s.email_sent, at: s.created_at, status: s.review_status })),
    unlockedUpTo: upto,
  });
}

async function saveAnswer(env, user, id, body) {
  if (!(await questionExists(env, id))) return err('Unknown question.', 404);
  { const lk = await lockedResponse(env, user, moduleOfId(id)); if (lk) return lk; }
  const text = String(body.text ?? '').replace(/\u0000/g, '');
  if (text.length > MAX_ANSWER) return err('That answer is too long.');
  const now = Date.now();
  await env.DB.prepare(
    'INSERT INTO answers (user_id, qid, text, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, qid) DO UPDATE SET text = excluded.text, updated_at = excluded.updated_at'
  ).bind(user.id, id, text, now).run();
  return json({ ok: true, u: now });
}

async function logPaste(env, user, body) {
  const id = String(body.qid || '');
  if (!(await questionExists(env, id))) return err('Unknown question.', 404);
  const day = await env.DB.prepare('SELECT COUNT(*) n FROM paste_events WHERE user_id = ? AND at > ?').bind(user.id, Date.now() - 86400e3).first();
  if (day.n >= 400) return json({ ok: true });
  const chars = Math.max(0, Math.min(parseInt(body.chars, 10) || 0, 1e6));
  await env.DB.prepare('INSERT INTO paste_events (user_id, qid, at, chars, preview) VALUES (?, ?, ?, ?, ?)')
    .bind(user.id, id, Date.now(), chars, clean(body.preview, 200)).run();
  return json({ ok: true });
}

async function setProgress(env, user, lessonId, body) {
  const known = MODULES.some((m) => m.lessons.some((l) => l.id === lessonId)) || /^\d\.0$/.test(lessonId);
  if (!known) return err('Unknown lesson.', 404);
  { const lk = await lockedResponse(env, user, moduleOfId(lessonId)); if (lk) return lk; }
  if (body.done) {
    await env.DB.prepare('INSERT OR IGNORE INTO progress (user_id, lesson_id, done_at) VALUES (?, ?, ?)').bind(user.id, lessonId, Date.now()).run();
  } else {
    const blocked = await CL.signedBlock(env, user, lessonId).catch(() => null);
    if (blocked) return blocked;
    await env.DB.prepare('DELETE FROM progress WHERE user_id = ? AND lesson_id = ?').bind(user.id, lessonId).run();
  }
  return json({ ok: true });
}

async function updateProfile(env, user, body) {
  const name = clean(body.name, 80);
  const campus = clean(body.campus, 40);
  const standard = parseInt(body.standard, 10);
  if (name.length < 2) return err('Please enter your name.');
  if (!CAMPUSES.includes(campus)) return err('Please choose your campus.');
  if (!(standard >= 1 && standard <= 12)) return err('Please choose a standard from 1 to 12.');
  const needsSetup = user.profile_confirmed === 0;
  let language = user.language || null;
  if (needsSetup && !body.language) return err('Please choose the language you teach your classes in.');
  if (body.language !== undefined && body.language !== '') {
    language = clean(body.language, 20);
    if (!LANGUAGES.includes(language)) return err('Please choose the language you teach your classes in.');
  }
  await env.DB.prepare('UPDATE users SET name = ?, campus = ?, standard = ?, language = ?, profile_confirmed = 1 WHERE id = ?').bind(name, campus, standard, language, user.id).run();
  let kind = user.kind || 'teacher';
  if (body.enroll === true && kind !== 'teacher' && kind !== 'viewer') { // a mentor or principal who also takes the course
    kind = 'teacher';
    await env.DB.prepare("UPDATE users SET kind = 'teacher' WHERE id = ?").bind(user.id).run();
  }
  return json({ user: publicUser({ ...user, name, campus, standard, language, kind, profile_confirmed: 1 }) });
}

// ---------- submissions ----------
const getReviewers = async (env) => (await env.DB.prepare('SELECT id, name, email, active, position, languages FROM reviewers ORDER BY position, id').all()).results;
const speaks = (r, lang) => String(r.languages || 'English').split(',').map((x) => x.trim().toLowerCase()).includes(String(lang || 'English').toLowerCase());
const LOAD_DAYS = 60;
// First active reviewer at or after the pointer, wrapping around.
function activeFrom(list, ptr, skip) {
  const idx = Math.max(list.findIndex((r) => r.id === ptr), 0);
  for (let k = skip ? 1 : 0; k <= list.length; k++) { const r = list[(idx + k) % list.length]; if (r && r.active) return r; }
  return null;
}
// Who evaluates a new submission.
//  - A resubmission goes back to the same reviewer.
//  - Hindi goes to the reviewers who speak Hindi, whichever has the lightest recent load.
//  - English goes to the reviewer with the lightest recent load among those who speak it (so a
//    reviewer who also gets Hindi videos is given fewer English ones). Ties go to whoever is next in rotation.
//  - Any other language (Tamil, Other) goes to whoever is next in rotation.
//  - "Make next" in the admin page is honoured once for the next submission it fits.
async function pickReviewer(env, userId, moduleN, language) {
  const prev = await env.DB.prepare('SELECT reviewer_email, created_at FROM submissions WHERE user_id = ? AND module = ? ORDER BY id DESC LIMIT 1').bind(userId, moduleN).first();
  const list = await getReviewers(env);
  if (!list.some((r) => r.active)) throw new Error('No active reviewers are configured.');
  if (prev) {
    const same = list.find((r) => r.active && r.email.toLowerCase() === prev.reviewer_email.toLowerCase());
    if (same) return { reviewer: same, isRe: true, prevAt: prev.created_at };
  }
  const lang = language || 'English';
  await env.DB.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('next_id', ?)").bind(list[0].id).run();
  for (let attempt = 0; attempt < 6; attempt++) {
    const cur = await getReviewers(env);
    const ptr = (await env.DB.prepare("SELECT value FROM meta WHERE key = 'next_id'").first()).value;
    const force = await env.DB.prepare("SELECT value FROM meta WHERE key = 'force_next'").first();
    const active = cur.filter((r) => r.active);
    let pool = lang === 'English' || lang === 'Hindi' ? active.filter((r) => speaks(r, lang)) : active;
    if (!pool.length) pool = active;
    const rot = activeFrom(cur, ptr, false);
    let chosen;
    if (force && force.value === '1' && pool.some((r) => r.id === rot.id)) {
      chosen = rot;
    } else if (lang === 'English' || lang === 'Hindi') {
      const load = Object.fromEntries((await env.DB.prepare('SELECT lower(reviewer_email) e, COUNT(*) n FROM submissions WHERE is_resubmission = 0 AND created_at > ? GROUP BY 1').bind(Date.now() - LOAD_DAYS * 86400e3).all()).results.map((r) => [r.e, r.n]));
      const L = (r) => load[r.email.toLowerCase()] || 0;
      const low = Math.min(...pool.map(L));
      const tied = new Set(pool.filter((r) => L(r) === low).map((r) => r.id));
      const start = Math.max(cur.findIndex((r) => r.id === rot.id), 0);
      chosen = null;
      for (let k = 0; k < cur.length && !chosen; k++) { const r = cur[(start + k) % cur.length]; if (tied.has(r.id)) chosen = r; }
    } else {
      chosen = rot;
    }
    const nxt = activeFrom(cur, chosen.id, true);
    const won = await env.DB.prepare("UPDATE meta SET value = ? WHERE key = 'next_id' AND value = ? RETURNING value").bind(nxt.id, ptr).first();
    if (won) {
      if (force && force.value === '1' && chosen.id === rot.id) await env.DB.prepare("DELETE FROM meta WHERE key = 'force_next'").run();
      return { reviewer: chosen, isRe: !!prev, prevAt: prev ? prev.created_at : null };
    }
  }
  throw new Error('Could not assign a reviewer. Please try again.');
}

async function submit(env, user, body) {
  const moduleN = parseInt(body.module, 10);
  const req = await requiredFor(env, moduleN, user.standard);
  if (!req) return err('Unknown module.', 404);
  if (user.profile_confirmed === 0) return err('Please confirm your standard and language first (open Your account).', 409);
  { const lk = await lockedResponse(env, user, moduleN); if (lk) return lk; }
  {
    const open = await CL.unsignedTasks(env, user, moduleN);
    if (open.length) {
      return err(`Your mentor teacher still needs to sign off ${open.length} practice task${open.length > 1 ? 's' : ''} in this module before you can submit the capstone: ${open.map((l) => l.id).join(', ')}.`, 409, { unsigned: open });
    }
  }

  {
    // The principal must have observed the class and uploaded a photo of their handwritten notes first.
    const ob = await env.DB.prepare('SELECT o.observed_on, (SELECT COUNT(*) FROM observation_photos p WHERE p.observation_id = o.id) photos FROM observations o WHERE o.user_id = ? AND o.module = ?').bind(user.id, moduleN).first();
    if (!ob || !ob.observed_on || !(ob.photos > 0)) {
      return err('Your principal still needs to observe your class and upload a photo of their handwritten notes for this module before you can submit the capstone.', 409, { needsObservation: true });
    }
  }

  const video = clean(body.videoLink, 600);
  const wentWell = clean(body.wentWell, 5000);
  const wouldChange = clean(body.wouldChange, 5000);
  const feedbackReq = clean(body.feedbackRequest, 5000);
  if (!/^https?:\/\/\S+$/i.test(video)) return err('Please paste the link to your video (it must start with https://).');
  if (!wentWell || !wouldChange || !feedbackReq) return err('Please answer all three questions about your lesson.');

  const [ans, pasteRows] = await Promise.all([
    env.DB.prepare('SELECT qid, text FROM answers WHERE user_id = ?').bind(user.id).all(),
    env.DB.prepare('SELECT qid, chars, preview FROM paste_events WHERE user_id = ? ORDER BY chars DESC').bind(user.id).all(),
  ]);
  const answers = Object.fromEntries(ans.results.map((r) => [r.qid, r.text]));
  const missing = req.items.filter((r) => !(answers[r.id] || '').trim()).map((r) => r.id);
  if (missing.length) return err(`${missing.length} reflection question${missing.length > 1 ? 's are' : ' is'} still unanswered.`, 400, { missing });

  const pastesBy = {};
  for (const p of pasteRows.results) {
    const o = (pastesBy[p.qid] ||= { n: 0, chars: 0, sample: '' });
    o.n++; o.chars += p.chars;
    if (!o.sample && p.preview) o.sample = p.preview.slice(0, 160);
  }

  const lessons = [];
  for (const l of req.mod.lessons) {
    if (l.req && user.standard < l.req) continue;
    const items = l.questions.map((q) => {
      const id = q.id;
      const p = pastesBy[id];
      return { id, q: (q.g ? q.g + ' — ' : '') + q.t, a: answers[id] || '', pastes: p ? p.n : 0, pasteChars: p ? p.chars : 0, pasteSample: p ? p.sample : '' };
    });
    if (items.length) lessons.push({ id: l.id, title: l.title, items });
  }
  const pasteCount = lessons.reduce((n, l) => n + l.items.filter((i) => i.pastes > 0).length, 0);

  const { reviewer, isRe, prevAt } = await pickReviewer(env, user.id, moduleN, user.language);
  const token = randHex(16);
  const base = (env.SITE_URL || 'https://riseteaching.org').replace(/\/$/, '');
  let summary = {};
  try { summary = await CL.emailSummary(env, user, req.mod); } catch (e) { console.log('checklist summary failed', e && e.message); }
  const mail = reviewerEmail({
    reviewer, user, mod: req.mod, video, wentWell, wouldChange, feedbackReq, isRe, prevAt, lessons,
    siteUrl: env.SITE_URL || 'riseteaching.org', reviewUrl: `${base}/api/review/${token}`,
    checklist: summary.checklist, observation: summary.observation,
  });
  const now = Date.now();
  const ins = await env.DB.prepare(
    `INSERT INTO submissions (user_id, module, video_link, went_well, would_change, feedback_req, is_resubmission, reviewer_name, reviewer_email, paste_count, snapshot_json, email_subject, email_html, created_at, review_token, language)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
  ).bind(user.id, moduleN, video, wentWell, wouldChange, feedbackReq, isRe ? 1 : 0, reviewer.name, reviewer.email, pasteCount, JSON.stringify(lessons), mail.subject, mail.html, now, token, user.language || 'English').first();

  const sent = await deliverSubmission(env, ins.id);
  return json({ ok: true, id: ins.id, reviewer: reviewer.name, resubmission: isRe, emailSent: sent, pasteCount });
}

async function deliverSubmission(env, id) {
  const s = await env.DB.prepare('SELECT * FROM submissions WHERE id = ?').bind(id).first();
  if (!s || s.email_sent) return !!(s && s.email_sent);
  const r = await sendMail(env, { to: s.reviewer_email, subject: s.email_subject, html: s.email_html });
  if (r.ok) {
    await env.DB.prepare('UPDATE submissions SET email_sent = 1, sent_at = ?, email_attempts = email_attempts + 1 WHERE id = ?').bind(Date.now(), id).run();
    return true;
  }
  console.log('reviewer email failed for submission', id, r.error);
  await env.DB.prepare('UPDATE submissions SET email_attempts = email_attempts + 1 WHERE id = ?').bind(id).run();
  return false;
}

async function retryUnsent(env) {
  const rows = await env.DB.prepare(
    'SELECT id FROM submissions WHERE email_sent = 0 AND email_attempts < 30 AND created_at > ? ORDER BY id LIMIT 20'
  ).bind(Date.now() - 7 * 86400e3).all();
  for (const r of rows.results) await deliverSubmission(env, r.id);
}

// ---------- review links (reviewers, no sign-in) ----------
const STATUSES = { pending: 'Pending', passed: 'Passed', revise: 'Did not pass', ai: 'AI used' };
const htmlEsc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const page = (body, status = 200) => new Response(
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>RISE review</title><style>body{font-family:Georgia,serif;max-width:520px;margin:48px auto;padding:0 18px;color:#222;line-height:1.5}button{font:inherit;padding:9px 16px;border:0;border-radius:6px;color:#fff;cursor:pointer;margin:6px 8px 0 0}.p{background:#2f7d46}.r{background:#b46a00}.u{background:#777}.box{background:#f6f3ea;padding:12px 16px;border-radius:8px}</style></head><body>${body}</body></html>`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } }
);

async function reviewLink(env, token, method, url) {
  if (!/^[a-f0-9]{32}$/.test(token)) return page('<h1>Link not found</h1>', 404);
  const s = await env.DB.prepare(
    'SELECT s.id, s.module, s.review_status, s.reviewer_name, u.name FROM submissions s JOIN users u ON u.id = s.user_id WHERE s.review_token = ?'
  ).bind(token).first();
  if (!s) return page('<h1>Link not found</h1><p>This review link is not valid.</p>', 404);
  if (method === 'GET' && !url.searchParams.get('s')) return evalPage(env, token);
  let note = '';
  if (method === 'POST') {
    const want = url.searchParams.get('s');
    if (!STATUSES[want]) return page('<h1>Unknown choice</h1>', 400);
    await env.DB.prepare('UPDATE submissions SET review_status = ?, reviewed_at = ?, outcome_at = CASE WHEN ? = 1 THEN NULL ELSE outcome_at END WHERE id = ?')
      .bind(want, want === 'pending' ? null : Date.now(), want === 'pending' ? 1 : 0, s.id).run();
    s.review_status = want;
    note = `<p class="box"><strong>Saved.</strong> Marked as <strong>${htmlEsc(STATUSES[want])}</strong>. You can close this page.</p>`;
  }
  const pre = url.searchParams.get('s');
  const form = (st, cls, label) =>
    `<form method="post" action="/api/review/${token}?s=${st}" style="display:inline"><button class="${cls}">${label}</button></form>`;
  return page(`<h1>RISE review tracker</h1>
<p>${htmlEsc(s.name)}, Module ${s.module}. Assigned to ${htmlEsc(s.reviewer_name)}.<br>Current status: <strong>${htmlEsc(STATUSES[s.review_status] || s.review_status)}</strong></p>
${note}
${!note && STATUSES[pre] && pre !== s.review_status ? `<p>Mark this submission as <strong>${htmlEsc(STATUSES[pre])}</strong>?</p>` : ''}
<div>${form('passed', 'p', 'Passed')}${form('revise', 'r', 'Needs revision')}${form('pending', 'u', 'Back to pending')}</div>
<p style="font-size:.85rem;color:#666">This only updates the RISE site's tracker. It does not email the teacher.</p>`);
}


// ---------- the evaluator's page: video, rubric, comments, result email ----------
async function loadForEval(env, token) {
  if (!/^[a-f0-9]{32}$/.test(token)) return null;
  const s = await env.DB.prepare(
    `SELECT s.*, u.name uname, u.email uemail, u.campus, u.standard, u.language ulang, u.mentor_email FROM submissions s JOIN users u ON u.id = s.user_id WHERE s.review_token = ?`
  ).bind(token).first();
  return s || null;
}
async function evalPage(env, token) {
  const s = await loadForEval(env, token);
  if (!s) return page('<h1>Link not found</h1>', 404);
  const mod = (await effectiveModules(env)).find((m) => m.n === s.module);
  let lessons = [], saved = {};
  try { lessons = JSON.parse(s.snapshot_json); } catch { /* ignore */ }
  try { saved = JSON.parse(s.eval_json || '{}'); } catch { /* ignore */ }
  return new Response(evalPageHtml({ s, lessons, mod: mod || { n: s.module, title: '' }, rubric: RUBRICS[s.module], siteUrl: env.SITE_URL, saved }), {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
  });
}

async function evalAction(env, token, body) {
  const s = await loadForEval(env, token);
  if (!s) return err('Link not found', 404);
  if (s.outcome_at && s.review_status !== 'pending') return err('A result has already been sent for this submission.', 409);
  const outcome = String(body.outcome || '');
  if (!['passed', 'revise', 'ai'].includes(outcome)) return err('Choose Passed, Did not pass, or AI.');
  const R = RUBRICS[s.module];
  const checks = {};
  for (const x of [...R.req, ...R.opt]) checks[x.id] = !!(body.checks && body.checks[x.id]);
  const j = judge(s.module, checks);
  if (outcome === 'passed' && !j.pass) return err('A teacher can only pass when every required item and the needed optional items are ticked.');
  if (outcome === 'revise' && j.pass) return err('Every rubric item is satisfied, so this teacher passes. Untick what you did not see, or choose Passed.');
  const comment = clean(body.comment, 5000);
  const mod = (await effectiveModules(env)).find((m) => m.n === s.module);
  const evaluator = { name: s.reviewer_name, email: s.reviewer_email };
  const mail = outcomeEmail({ outcome, teacher: { name: s.uname }, mod: { ...mod, n: s.module }, checks, comment, evaluator, siteUrl: env.SITE_URL });
  const cc = [...new Set([evaluator.email, ...(CAMPUS_CC[s.campus] || []), ...(outcome === 'revise' && s.mentor_email ? [s.mentor_email] : [])].map((e) => e.toLowerCase()))].filter((e) => e !== s.uemail.toLowerCase());
  if (!body.send) return json({ subject: mail.subject, html: mail.html, to: s.uemail, cc, replyTo: evaluator.email });

  const r = await sendMail(env, { to: s.uemail, subject: mail.subject, html: mail.html, cc, replyTo: evaluator.email });
  if (!r.ok) return err('The email could not be sent just now, so nothing was recorded. Please try again in a few minutes.', 502);
  if ((r.v || 1) < 2) { // an older mail relay ignores cc, so send the copies separately
    for (const c of cc) await sendMail(env, { to: c, subject: `Copy: ${mail.subject} (${s.uname})`, html: mail.html });
  }
  const now = Date.now();
  await env.DB.prepare('UPDATE submissions SET review_status = ?, reviewed_at = ?, eval_json = ?, eval_comment = ?, outcome_at = ? WHERE id = ?')
    .bind(outcome, now, JSON.stringify(checks), comment, now, s.id).run();
  if (outcome === 'ai') { // clear the module's reflection answers so the teacher writes them again (the submitted copy is kept)
    const stmts = [];
    for (const l of mod.lessons) {
      stmts.push(env.DB.prepare("DELETE FROM answers WHERE user_id = ? AND qid LIKE ? ESCAPE '\\'").bind(s.user_id, l.id.replace(/[%_\\]/g, '\\$&') + '-%'));
      stmts.push(env.DB.prepare("DELETE FROM paste_events WHERE user_id = ? AND qid LIKE ? ESCAPE '\\'").bind(s.user_id, l.id.replace(/[%_\\]/g, '\\$&') + '-%'));
    }
    if (stmts.length) await env.DB.batch(stmts);
  }
  return json({ ok: true });
}

// ---------- admin ----------
async function adminOverview(env) {
  const [subs, users, prog, ansAgg] = await Promise.all([
    env.DB.prepare(
      `SELECT s.id, s.user_id, s.module, s.reviewer_name, s.is_resubmission, s.paste_count, s.email_sent, s.email_attempts, s.created_at, s.review_status, s.reviewed_at, s.language, u.name, u.email, u.campus
       FROM submissions s JOIN users u ON u.id = s.user_id ORDER BY s.id DESC LIMIT 1000`
    ).all(),
    env.DB.prepare("SELECT id, name, email, campus, standard, created_at, mentor_email, language FROM users WHERE COALESCE(kind, 'teacher') = 'teacher' ORDER BY name COLLATE NOCASE").all(),
    env.DB.prepare('SELECT user_id, lesson_id, done_at FROM progress').all(),
    env.DB.prepare('SELECT user_id, COUNT(*) n, MAX(updated_at) last FROM answers WHERE length(trim(text)) > 0 GROUP BY user_id').all(),
  ]);
  const doneBy = {}, lastBy = {}, ansBy = {};
  for (const r of prog.results) { (doneBy[r.user_id] ||= new Set()).add(r.lesson_id); lastBy[r.user_id] = Math.max(lastBy[r.user_id] || 0, r.done_at); }
  for (const r of ansAgg.results) { ansBy[r.user_id] = r.n; lastBy[r.user_id] = Math.max(lastBy[r.user_id] || 0, r.last || 0); }
  const passedBy = {};
  for (const x of subs.results) if (x.review_status === 'passed') (passedBy[x.user_id] ||= new Set()).add(x.module);
  const overrides = Object.fromEntries((await env.DB.prepare('SELECT user_id, upto FROM unlocks').all()).results.map((r) => [r.user_id, r.upto]));
  const latest = {}; // user -> module -> newest submission
  for (const x of subs.results) { const u = (latest[x.user_id] ||= {}); if (!u[x.module]) u[x.module] = x; }

  const teachers = users.results.map((u) => {
    const done = doneBy[u.id] || new Set();
    const modules = MODULES.map((m) => {
      const ls = m.lessons.filter((l) => !(l.req && u.standard < l.req));
      const d = ls.filter((l) => done.has(l.id)).length;
      const sub = (latest[u.id] || {})[m.n];
      return { n: m.n, done: d, total: ls.length, sub: sub ? { id: sub.id, status: sub.review_status } : null };
    });
    let un = 1; const ps = passedBy[u.id] || new Set(); while (un < MODULES.length && ps.has(un)) un++;
    un = Math.max(un, overrides[u.id] || 1);
    return { mentor: u.mentor_email || null, unlocked: un, manual: overrides[u.id] || 0, id: u.id, name: u.name, email: u.email, campus: u.campus, language: u.language || null, standard: u.standard, joined: u.created_at, last: lastBy[u.id] || null, answers: ansBy[u.id] || 0, modules };
  });

  const reviewers = {};
  for (const x of subs.results) {
    const r = (reviewers[x.reviewer_name] ||= { name: x.reviewer_name, pending: 0, passed: 0, revise: 0, ai: 0, total: 0 });
    r[x.review_status] = (r[x.review_status] || 0) + 1; r.total++;
  }
  const modNames = (await effectiveModules(env)).map((m) => ({ n: m.n, title: m.title }));
  return json({ users: users.results.length, submissions: subs.results, teachers, reviewers: Object.values(reviewers), modules: modNames, activeReviewers: (await getReviewers(env)).filter((r) => r.active).map((r) => r.name) });
}

async function adminSubmission(env, id) {
  const s = await env.DB.prepare(
    `SELECT s.id, s.module, s.video_link, s.went_well, s.would_change, s.feedback_req, s.is_resubmission, s.reviewer_name, s.reviewer_email, s.paste_count, s.snapshot_json, s.email_sent, s.created_at, s.review_status, s.reviewed_at, s.language, s.eval_json, s.eval_comment, s.outcome_at,
            u.id uid, u.name, u.email, u.campus, u.standard
     FROM submissions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`
  ).bind(id).first();
  if (!s) return err('Not found', 404);
  const { snapshot_json, eval_json, eval_comment, ...rest } = s;
  let lessons = [], checks = null;
  try { lessons = JSON.parse(snapshot_json); } catch { /* ignore */ }
  try { checks = eval_json ? JSON.parse(eval_json) : null; } catch { /* ignore */ }
  const R = RUBRICS[s.module];
  const evaluation = {
    recorded: !!checks, comment: eval_comment || '', sentAt: s.outcome_at || null,
    rubric: R ? { req: R.req.map((x) => ({ id: x.id, t: x.t, on: !!(checks && checks[x.id]) })), opt: R.opt.map((x) => ({ id: x.id, t: x.t, on: !!(checks && checks[x.id]) })), optMin: R.optMin } : null,
  };
  const history = await env.DB.prepare('SELECT id, created_at, review_status, reviewer_name FROM submissions WHERE user_id = ? AND module = ? ORDER BY id').bind(s.uid, s.module).all();
  return json({ submission: rest, lessons, history: history.results, evaluation });
}

// Everything about one teacher for the staff view: profile and every submission, newest module first.
async function adminTeacher(env, id) {
  const u = await env.DB.prepare("SELECT * FROM users WHERE id = ? AND COALESCE(kind, 'teacher') = 'teacher'").bind(id).first();
  if (!u) return err('Not found', 404);
  const subs = await env.DB.prepare('SELECT id, module, created_at, review_status, reviewed_at, outcome_at, reviewer_name, is_resubmission, language, (eval_json IS NOT NULL) has_eval FROM submissions WHERE user_id = ? ORDER BY module, id').bind(id).all();
  const upto = await unlockedUpTo(env, u);
  return json({ teacher: { id: u.id, name: u.name, email: u.email, campus: u.campus, standard: u.standard, language: u.language || null, mentor: u.mentor_email || null, joined: u.created_at, unlocked: upto }, submissions: subs.results });
}

async function adminSetStatus(env, id, body) {
  const st = String(body.status || '');
  if (!STATUSES[st]) return err('Unknown status.');
  const r = await env.DB.prepare('UPDATE submissions SET review_status = ?, reviewed_at = ?, outcome_at = CASE WHEN ? = 1 THEN NULL ELSE outcome_at END WHERE id = ?')
    .bind(st, st === 'pending' ? null : Date.now(), st === 'pending' ? 1 : 0, id).run();
  return r.meta && r.meta.changes ? json({ ok: true }) : err('Not found', 404);
}

async function adminReassign(env, id, body) {
  const to = (await getReviewers(env)).find((r) => r.active && r.name === String(body.reviewer || ''));
  if (!to) return err('Choose one of the active reviewers.');
  const s = await env.DB.prepare(
    `SELECT s.*, u.name uname, u.email uemail, u.campus, u.standard FROM submissions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`
  ).bind(id).first();
  if (!s) return err('Not found', 404);
  if (s.reviewer_email.toLowerCase() === to.email.toLowerCase()) return err(`Already assigned to ${to.name}.`);
  const mod = (await effectiveModules(env)).find((m) => m.n === s.module);
  let lessons = [];
  try { lessons = JSON.parse(s.snapshot_json); } catch { /* ignore */ }
  const prev = await env.DB.prepare('SELECT created_at FROM submissions WHERE user_id = ? AND module = ? AND id < ? ORDER BY id DESC LIMIT 1').bind(s.user_id, s.module, id).first();
  const base = (env.SITE_URL || 'https://riseteaching.org').replace(/\/$/, '');
  const mail = reviewerEmail({
    reviewer: to, user: { name: s.uname, email: s.uemail, campus: s.campus, standard: s.standard }, mod,
    video: s.video_link, wentWell: s.went_well, wouldChange: s.would_change, feedbackReq: s.feedback_req,
    isRe: !!s.is_resubmission, prevAt: prev ? prev.created_at : null, lessons,
    siteUrl: env.SITE_URL || 'riseteaching.org', reviewUrl: s.review_token ? `${base}/api/review/${s.review_token}` : '',
    reassigned: s.reviewer_name,
  });
  await env.DB.prepare(
    `UPDATE submissions SET reviewer_name = ?, reviewer_email = ?, email_subject = ?, email_html = ?, email_sent = 0, email_attempts = 0, sent_at = NULL, review_status = 'pending', reviewed_at = NULL, outcome_at = NULL WHERE id = ?`
  ).bind(to.name, to.email, mail.subject, mail.html, id).run();
  const sent = await deliverSubmission(env, id);
  return json({ ok: true, reviewer: to.name, emailSent: sent });
}

async function adminReviewerList(env) {
  const [list, ptr, counts, recent] = await Promise.all([
    getReviewers(env),
    env.DB.prepare("SELECT value FROM meta WHERE key = 'next_id'").first(),
    env.DB.prepare("SELECT lower(reviewer_email) e, review_status st, COUNT(*) n FROM submissions GROUP BY 1, 2").all(),
    env.DB.prepare("SELECT lower(reviewer_email) e, COALESCE(language, 'English') lang, COUNT(*) n FROM submissions WHERE is_resubmission = 0 AND created_at > ? GROUP BY 1, 2").bind(Date.now() - LOAD_DAYS * 86400e3).all(),
  ]);
  const by = {};
  for (const c of counts.results) { const o = (by[c.e] ||= { pending: 0, passed: 0, revise: 0, ai: 0, total: 0 }); o[c.st] = (o[c.st] || 0) + c.n; o.total += c.n; }
  const rec = {};
  for (const c of recent.results) { const o = (rec[c.e] ||= { hindi: 0, english: 0, other: 0 }); o[c.lang === 'Hindi' ? 'hindi' : c.lang === 'English' ? 'english' : 'other'] += c.n; }
  const next = activeFrom(list, ptr ? ptr.value : 0, false);
  return json({
    nextId: next ? next.id : null,
    loadDays: LOAD_DAYS,
    reviewers: list.map((r, i) => ({ id: r.id, name: r.name, email: r.email, active: !!r.active, position: i + 1, languages: r.languages || 'English', recent: rec[r.email.toLowerCase()] || { hindi: 0, english: 0, other: 0 }, ...(by[r.email.toLowerCase()] || { pending: 0, passed: 0, revise: 0, ai: 0, total: 0 }) })),
  });
}
async function adminReviewerAdd(env, body) {
  const name = clean(body.name, 60); const email = normEmail(body.email);
  if (!name) return err('Please enter a name.');
  if (!email) return err('Please enter a valid email address.');
  const dupe = await env.DB.prepare('SELECT id FROM reviewers WHERE name = ? COLLATE NOCASE OR lower(email) = ?').bind(name, email).first();
  if (dupe) return err('A reviewer with that name or email already exists. If they were removed, use "Add back".');
  const pos = (await env.DB.prepare('SELECT COALESCE(MAX(position), 0) + 1 p FROM reviewers').first()).p;
  await env.DB.prepare('INSERT INTO reviewers (name, email, active, position) VALUES (?, ?, 1, ?)').bind(name, email, pos).run();
  return adminReviewerList(env);
}
async function adminReviewerUpdate(env, id, body) {
  const r = await env.DB.prepare('SELECT * FROM reviewers WHERE id = ?').bind(id).first();
  if (!r) return err('Not found', 404);
  let { name, email, active } = r;
  if (body.name !== undefined) { name = clean(body.name, 60); if (!name) return err('Please enter a name.'); }
  if (body.email !== undefined) { email = normEmail(body.email); if (!email) return err('Please enter a valid email address.'); }
  if (body.active !== undefined) active = body.active ? 1 : 0;
  let languages = r.languages || 'English';
  if (body.languages !== undefined) {
    const ls = (Array.isArray(body.languages) ? body.languages : []).filter((x) => LANGUAGES.includes(x));
    if (!ls.length) return err('Choose at least one language.');
    languages = ls.join(',');
  }
  const dupe = await env.DB.prepare('SELECT id FROM reviewers WHERE id != ? AND (name = ? COLLATE NOCASE OR lower(email) = ?)').bind(id, name, email.toLowerCase()).first();
  if (dupe) return err('Another reviewer already has that name or email.');
  if (!active && r.active) {
    const left = await env.DB.prepare('SELECT COUNT(*) n FROM reviewers WHERE active = 1 AND id != ?').bind(id).first();
    if (!left.n) return err('At least one reviewer must stay in the rotation.');
  }
  await env.DB.prepare('UPDATE reviewers SET name = ?, email = ?, active = ?, languages = ? WHERE id = ?').bind(name, email, active, languages, id).run();
  return adminReviewerList(env);
}
async function adminReviewerMove(env, id, dir) {
  const list = await getReviewers(env);
  const i = list.findIndex((r) => r.id === id);
  const j = dir === 'up' ? i - 1 : i + 1;
  if (i < 0) return err('Not found', 404);
  if (j >= 0 && j < list.length) {
    await env.DB.batch([
      env.DB.prepare('UPDATE reviewers SET position = ? WHERE id = ?').bind(j + 1, list[i].id),
      env.DB.prepare('UPDATE reviewers SET position = ? WHERE id = ?').bind(i + 1, list[j].id),
    ]);
    // normalise any duplicate positions
    const fresh = await getReviewers(env);
    await env.DB.batch(fresh.map((r, k) => env.DB.prepare('UPDATE reviewers SET position = ? WHERE id = ?').bind(k + 1, r.id)));
  }
  return adminReviewerList(env);
}
async function adminReviewerNext(env, body) {
  const id = parseInt(body.id, 10);
  const r = await env.DB.prepare('SELECT active FROM reviewers WHERE id = ?').bind(id).first();
  if (!r) return err('Not found', 404);
  if (!r.active) return err('That reviewer is not in the rotation. Add them back first.');
  await env.DB.batch([
    env.DB.prepare("INSERT INTO meta (key, value) VALUES ('next_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(id),
    env.DB.prepare("INSERT INTO meta (key, value) VALUES ('force_next', '1') ON CONFLICT(key) DO UPDATE SET value = '1'"),
  ]);
  return adminReviewerList(env);
}

async function adminUnlock(env, userId, body) {
  const upto = parseInt(body.upto, 10);
  if (!(upto >= 1 && upto <= MODULES.length)) return err('Choose a module from 1 to ' + MODULES.length + '.');
  const u = await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(userId).first();
  if (!u) return err('Not found', 404);
  await env.DB.prepare('INSERT INTO unlocks (user_id, upto) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET upto = excluded.upto').bind(userId, upto).run();
  return json({ ok: true });
}

async function adminCsv(env) {
  const rows = await env.DB.prepare(
    `SELECT s.id, u.name, u.email, u.campus, s.module, s.is_resubmission, s.reviewer_name, s.created_at, s.review_status, s.reviewed_at, s.paste_count, s.video_link
     FROM submissions s JOIN users u ON u.id = s.user_id ORDER BY s.id`
  ).all();
  const q = (v) => { v = String(v ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
  const iso = (ms) => (ms ? new Date(ms).toISOString() : '');
  const head = ['Submission', 'Teacher', 'Email', 'Campus', 'Module', 'Resubmission', 'Reviewer', 'Submitted', 'Status', 'Reviewed', 'Pasted answers', 'Video'];
  const lines = [head.map(q).join(',')];
  for (const r of rows.results) {
    lines.push([r.id, r.name, r.email, r.campus, r.module, r.is_resubmission ? 'yes' : 'no', r.reviewer_name, iso(r.created_at), STATUSES[r.review_status] || r.review_status, iso(r.reviewed_at), r.paste_count, r.video_link].map(q).join(','));
  }
  return new Response(lines.join('\r\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="rise-submissions.csv"', 'cache-control': 'no-store' } });
}

// ---------- editable content (admin) ----------
const CONTENT_KEY = /^(home|m:[1-7]:(intro|capstone)|l:\d\.\d)$/;
const EMBED_OK = /^https:\/\/(www\.youtube(-nocookie)?\.com\/embed\/|player\.vimeo\.com\/video\/|drive\.google\.com\/|docs\.google\.com\/)/;
async function sanitizeHtml(html) {
  const BAD = new Set(['script', 'style', 'object', 'embed', 'form', 'link', 'meta', 'base', 'frame', 'frameset', 'applet', 'template', 'noscript', 'svg', 'math']);
  const rw = new HTMLRewriter().on('*', {
    element(el) {
      const tag = el.tagName.toLowerCase();
      if (BAD.has(tag)) { el.remove(); return; }
      for (const [name, value] of [...el.attributes]) {
        const n = name.toLowerCase();
        if (n.startsWith('on') || n === 'srcdoc' || n === 'contenteditable' || n === 'formaction') { el.removeAttribute(name); continue; }
        if ((n === 'href' || n === 'src' || n === 'xlink:href' || n === 'action') && /^\s*(javascript|vbscript|data):/i.test(value) && !(n === 'src' && /^\s*data:image\/(png|jpe?g|gif|webp);/i.test(value))) el.removeAttribute(name);
      }
      if (tag === 'iframe') {
        const src = el.getAttribute('src') || '';
        if (!EMBED_OK.test(src)) el.remove();
        else el.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation allow-popups');
      }
      if (tag === 'a' && el.getAttribute('target') === '_blank') el.setAttribute('rel', 'noopener noreferrer');
    },
  });
  return (await rw.transform(new Response(html, { headers: { 'content-type': 'text/html' } })).text());
}

async function publicContent(env) {
  const rows = (await env.DB.prepare('SELECT key, value, updated_at FROM content_overrides').all()).results;
  const out = {};
  for (const r of rows) { try { out[r.key] = JSON.parse(r.value); } catch { /* skip */ } }
  return json({ overrides: out }, 200, { 'cache-control': 'no-cache' });
}

async function adminContentSave(env, user, body) {
  const key = String(body.key || '');
  if (!CONTENT_KEY.test(key)) return err('Unknown page.');
  if (key.startsWith('l:') && !MODULES.some((m) => m.lessons.some((l) => l.id === key.slice(2)))) return err('Unknown lesson.', 404);
  const html = String(body.html ?? '');
  if (html.length > 400000) return err('That page is too long.');
  const value = { html: await sanitizeHtml(html) };
  const title = clean(body.title, 160);
  if (key.endsWith(':intro') || key.startsWith('l:')) { if (!title) return err('Please enter a title.'); value.title = title; }
  if (key.startsWith('l:')) {
    value.note = clean(body.note, 1000);
    const qs = Array.isArray(body.questions) ? body.questions : [];
    if (qs.length > 80) return err('Too many questions on one lesson.');
    const seen = new Set(); value.questions = [];
    for (const q of qs) {
      const id = String(q && q.id || '');
      if (!/^\d\.\d-[\w]{1,24}$/.test(id) || id.slice(0, id.lastIndexOf('-')) !== key.slice(2)) return err('A question has an invalid id.');
      if (seen.has(id)) return err('Duplicate question id.');
      seen.add(id);
      const t = clean(q.t, 2000);
      if (!t) return err('Every question needs some text.');
      const o = { id, t };
      const g = clean(q.g, 500), pre = clean(q.pre, 1500);
      if (g) o.g = g;
      if (pre) o.pre = pre;
      if (q.k === 's') o.k = 's';
      value.questions.push(o);
    }
    value.html = value.html.replace(/<!--Q:([^>]*?)-->/g, (all, list) => {
      const ids = list.split(',').filter((x) => seen.has(x.trim())).map((x) => x.trim());
      return ids.length ? `<!--Q:${ids.join(',')}-->` : '';
    });
  } else {
    value.html = value.html.replace(/<!--Q:[^>]*?-->/g, '');
  }
  const text = JSON.stringify(value);
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO content_overrides (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by').bind(key, text, now, user.email),
    env.DB.prepare('INSERT INTO content_history (key, value, saved_at, saved_by) VALUES (?, ?, ?, ?)').bind(key, text, now, user.email),
    env.DB.prepare('DELETE FROM content_history WHERE key = ? AND id NOT IN (SELECT id FROM content_history WHERE key = ? ORDER BY id DESC LIMIT 40)').bind(key, key),
  ]);
  return json({ ok: true, value });
}

async function adminContentRevert(env, user, body) {
  const key = String(body.key || '');
  if (!CONTENT_KEY.test(key)) return err('Unknown page.');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM content_overrides WHERE key = ?').bind(key),
    env.DB.prepare('INSERT INTO content_history (key, value, saved_at, saved_by) VALUES (?, NULL, ?, ?)').bind(key, Date.now(), user.email),
  ]);
  return json({ ok: true });
}

async function adminContentHistory(env, key) {
  if (!CONTENT_KEY.test(key)) return err('Unknown page.');
  const rows = await env.DB.prepare('SELECT id, saved_at, saved_by, value IS NULL AS original FROM content_history WHERE key = ? ORDER BY id DESC LIMIT 40').bind(key).all();
  return json({ versions: rows.results });
}
async function adminContentVersion(env, id) {
  const r = await env.DB.prepare('SELECT key, value FROM content_history WHERE id = ?').bind(id).first();
  if (!r) return err('Not found', 404);
  return json({ key: r.key, value: r.value ? JSON.parse(r.value) : null });
}

// ---------- router ----------
async function handle(req, env) {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;

  if (method !== 'GET' && method !== 'HEAD') {
    const origin = req.headers.get('origin');
    if (origin && new URL(origin).host !== url.host) return err('Forbidden', 403);
  }
  let body = {};
  if ((method === 'POST' || method === 'PUT' || method === 'PATCH') && !(req.headers.get('content-type') || '').startsWith('image/')) {
    try { body = await req.json(); } catch { body = {}; }
  }

  if (path === '/api/content' && method === 'GET') return publicContent(env);
  let rv;
  if ((rv = path.match(/^\/api\/review\/([a-f0-9]+)$/)) && (method === 'GET' || method === 'POST')) return reviewLink(env, rv[1], method, url);
  if ((rv = path.match(/^\/api\/review\/([a-f0-9]+)\/eval$/)) && method === 'POST') return evalAction(env, rv[1], body);
  if (path === '/api/auth/start' && method === 'POST') return authStart(env, body);
  if (path === '/api/auth/code' && method === 'POST') return authCode(req, env, body);
  if (path === '/api/auth/verify' && method === 'POST') return authVerify(req, env, body);
  if (path === '/api/auth/password' && method === 'POST') return authPassword(req, env, body);
  if (path === '/api/auth/logout' && method === 'POST') return logout(req, env);

  const user = await getUser(req, env);
  if (!user && path === '/api/state' && method === 'GET') return json({ user: null });
  if (!user) return err('Please sign in.', 401);

  if (path === '/api/state' && method === 'GET') return getState(env, user);
  if (path === '/api/me' && method === 'PATCH') return updateProfile(env, user, body);
  if (path === '/api/account/password' && method === 'POST') return setPassword(env, user, body);
  if (path === '/api/paste' && method === 'POST') return logPaste(env, user, body);
  if (path === '/api/submit' && method === 'POST') return submit(env, user, body);

  // ----- digital checklist -----
  if (path === '/api/mentor' && method === 'PUT') return CL.setMentor(env, user, body);
  if (path === '/api/mentor/remind' && method === 'POST') return CL.nudgeMentor(env, user);
  if (path === '/api/mentor/mentees' && method === 'GET') return CL.mentorMentees(env, user);
  let c;
  if ((c = path.match(/^\/api\/mentor\/mentee\/(\d+)$/)) && method === 'GET') return CL.mentorMentee(env, user, parseInt(c[1], 10));
  if ((c = path.match(/^\/api\/mentor\/signoff\/(\d+)\/(\d\.\d)$/)) && method === 'PUT') return CL.mentorSign(env, user, parseInt(c[1], 10), c[2], body);
  if (path === '/api/principal/overview' && method === 'GET') return CL.principalOverview(env, user);
  if ((c = path.match(/^\/api\/principal\/teacher\/(\d+)$/)) && method === 'GET') return CL.principalTeacher(env, user, parseInt(c[1], 10));
  if ((c = path.match(/^\/api\/principal\/submission\/(\d+)$/)) && method === 'GET') return CL.principalSubmission(env, user, parseInt(c[1], 10));
  if ((c = path.match(/^\/api\/principal\/observation\/(\d+)\/(\d)$/)) && method === 'PUT') return CL.principalSaveObservation(env, user, parseInt(c[1], 10), parseInt(c[2], 10), body);
  if ((c = path.match(/^\/api\/principal\/photo\/(\d+)\/(\d)$/)) && method === 'POST') return CL.principalUploadPhoto(req, env, user, parseInt(c[1], 10), parseInt(c[2], 10));
  if ((c = path.match(/^\/api\/principal\/photo\/(\d+)$/))) {
    if (method === 'GET') return CL.principalGetPhoto(env, user, parseInt(c[1], 10));
    if (method === 'DELETE') return CL.principalDeletePhoto(env, user, parseInt(c[1], 10));
  }

  let m;
  if ((m = path.match(/^\/api\/answers\/([\w.\-]+)$/)) && method === 'PUT') return saveAnswer(env, user, m[1], body);
  if ((m = path.match(/^\/api\/progress\/([\w.\-]+)$/)) && method === 'PUT') return setProgress(env, user, m[1], body);

  if (path.startsWith('/api/admin/')) {
    if (!ADMIN_EMAILS.includes(user.email)) {
      // View-only staff (kind 'viewer') may read, never change.
      const readOk = user.kind === 'viewer' && method === 'GET' && /^\/api\/admin\/(overview|reviewers|principals|export\.csv|submission\/\d+|teacher\/\d+)$/.test(path);
      if (!readOk) return err('Forbidden', 403);
    }
    if (path === '/api/admin/overview' && method === 'GET') return adminOverview(env);
    if ((m = path.match(/^\/api\/admin\/teacher\/(\d+)$/)) && method === 'GET') return adminTeacher(env, parseInt(m[1], 10));
    if ((m = path.match(/^\/api\/admin\/reassign\/(\d+)$/)) && method === 'POST') return adminReassign(env, parseInt(m[1], 10), body);
    if (path === '/api/admin/reviewers' && method === 'GET') return adminReviewerList(env);
    if (path === '/api/admin/reviewers' && method === 'POST') return adminReviewerAdd(env, body);
    if (path === '/api/admin/reviewers/next' && method === 'POST') return adminReviewerNext(env, body);
    if ((m = path.match(/^\/api\/admin\/reviewers\/(\d+)\/move$/)) && method === 'POST') return adminReviewerMove(env, parseInt(m[1], 10), body.dir === 'up' ? 'up' : 'down');
    if ((m = path.match(/^\/api\/admin\/reviewers\/(\d+)$/)) && method === 'POST') return adminReviewerUpdate(env, parseInt(m[1], 10), body);
    if ((m = path.match(/^\/api\/admin\/unlock\/(\d+)$/)) && method === 'POST') return adminUnlock(env, parseInt(m[1], 10), body);
    if (path === '/api/admin/content' && method === 'POST') return adminContentSave(env, user, body);
    if (path === '/api/admin/content-revert' && method === 'POST') return adminContentRevert(env, user, body);
    if (path === '/api/admin/content-history' && method === 'GET') return adminContentHistory(env, url.searchParams.get('key') || '');
    if ((m = path.match(/^\/api\/admin\/content-version\/(\d+)$/)) && method === 'GET') return adminContentVersion(env, parseInt(m[1], 10));
    if (path === '/api/admin/principals' && method === 'GET') return CL.adminPrincipals(env);
    if (path === '/api/admin/principals' && method === 'POST') return CL.adminPrincipalAdd(env, body);
    if ((m = path.match(/^\/api\/admin\/principals\/(\d+)$/)) && method === 'POST') return CL.adminPrincipalUpdate(env, parseInt(m[1], 10), body);
    if ((m = path.match(/^\/api\/admin\/principals\/(\d+)$/)) && method === 'DELETE') return CL.adminPrincipalDelete(env, parseInt(m[1], 10));
    if (path === '/api/admin/export.csv' && method === 'GET') return adminCsv(env);
    if ((m = path.match(/^\/api\/admin\/submission\/(\d+)$/)) && method === 'GET') return adminSubmission(env, parseInt(m[1], 10));
    if ((m = path.match(/^\/api\/admin\/status\/(\d+)$/)) && method === 'POST') return adminSetStatus(env, parseInt(m[1], 10), body);
    if ((m = path.match(/^\/api\/admin\/resend\/(\d+)$/)) && method === 'POST') {
      const ok = await deliverSubmission(env, parseInt(m[1], 10));
      return json({ ok });
    }
  }
  return err('Not found', 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      return await handle(req, env);
    } catch (e) {
      console.log('error', e && e.stack ? e.stack : e);
      return err('Something went wrong on our side. Please try again.', 500);
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(retryUnsent(env));
  },
};
