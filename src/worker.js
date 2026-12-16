import QUESTIONS from '../content/questions.json';
import RUBRICS from '../content/rubrics.json';
import { CAMPUSES, ADMIN_EMAILS, CAMPUS_CC, LINKS } from './config.js';
import { sendMail, loginEmail, reviewerEmail, teacherEvaluationEmail, reminderEmail } from './email.js';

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
const MODULES = QUESTIONS.modules;
const qid = (lesson, i) => `${lesson.id}-${i + 1}`;
const ALL_QIDS = new Set();
for (const m of MODULES) for (const l of m.lessons) l.questions.forEach((_, i) => ALL_QIDS.add(qid(l, i)));

function requiredFor(moduleN, standard) {
  const m = MODULES.find((x) => x.n === moduleN);
  if (!m) return null;
  const out = [];
  for (const l of m.lessons) {
    if (l.req && standard < l.req) continue; // lesson only for higher standards
    l.questions.forEach((q, i) => out.push({ id: qid(l, i), lesson: l, q }));
  }
  return { mod: m, items: out };
}

// ---------- sessions ----------
async function getUser(req, env) {
  const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)rise_session=([a-f0-9]{64})/);
  if (!m) return null;
  const h = await sha256(m[1]);
  return (
    (await env.DB.prepare(
      'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?'
    ).bind(h, Date.now()).first()) || null
  );
}
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, campus: u.campus, standard: u.standard, admin: ADMIN_EMAILS.includes(u.email) });

// ---------- auth ----------
async function authStart(env, body) {
  const email = normEmail(body.email);
  if (!email) return err('Please enter a valid email address.');
  const u = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  return json({ exists: !!u });
}

async function authCode(req, env, body) {
  const email = normEmail(body.email);
  if (!email) return err('Please enter a valid email address.');
  const ip = req.headers.get('cf-connecting-ip') || '';
  const since = Date.now() - 3600e3;
  const c1 = await env.DB.prepare('SELECT COUNT(*) n FROM auth_requests WHERE email = ? AND at > ?').bind(email, since).first();
  const c2 = ip ? await env.DB.prepare('SELECT COUNT(*) n FROM auth_requests WHERE ip = ? AND at > ?').bind(ip, since).first() : { n: 0 };
  if (c1.n >= 5 || c2.n >= 40) return err('Too many code requests. Please wait an hour and try again.', 429);

  const user = await env.DB.prepare('SELECT id, name FROM users WHERE email = ?').bind(email).first();
  let signup = null;
  if (!user) {
    const name = clean(body.name, 80);
    const campus = clean(body.campus, 40);
    const standard = parseInt(body.standard, 10);
    if (name.length < 2) return err('Please enter your name.');
    if (!CAMPUSES.includes(campus)) return err('Please choose your campus.');
    if (!(standard >= 1 && standard <= 12)) return err('Please choose the highest standard you teach.');
    signup = { name, campus, standard };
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

  let user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  if (!user) {
    if (!row.signup_json) return err('Please start sign-up again.');
    const s = JSON.parse(row.signup_json);
    await env.DB.prepare('INSERT INTO users (email, name, campus, standard, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(email, s.name, s.campus, s.standard, Date.now()).run();
    user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  }
  const token = randHex(32);
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256(token), user.id, Date.now() + SESSION_DAYS * 86400e3).run();
  await env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(Date.now()).run();
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  return json({ user: publicUser(user) }, 200, {
    'set-cookie': `rise_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`,
  });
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
    env.DB.prepare('SELECT id, module, reviewer_name, is_resubmission, email_sent, created_at FROM submissions WHERE user_id = ? ORDER BY id DESC').bind(user.id).all(),
  ]);
  const answers = {};
  for (const r of ans.results) answers[r.qid] = { t: r.text, u: r.updated_at };
  return json({
    user: publicUser(user),
    answers,
    progress: prog.results.map((r) => r.lesson_id),
    submissions: subs.results.map((s) => ({ id: s.id, module: s.module, reviewer: s.reviewer_name, resubmission: !!s.is_resubmission, emailSent: !!s.email_sent, at: s.created_at })),
  });
}

async function saveAnswer(env, user, id, body) {
  if (!ALL_QIDS.has(id)) return err('Unknown question.', 404);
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
  if (!ALL_QIDS.has(id)) return err('Unknown question.', 404);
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
  if (body.done) {
    await env.DB.prepare('INSERT OR IGNORE INTO progress (user_id, lesson_id, done_at) VALUES (?, ?, ?)').bind(user.id, lessonId, Date.now()).run();
  } else {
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
  await env.DB.prepare('UPDATE users SET name = ?, campus = ?, standard = ? WHERE id = ?').bind(name, campus, standard, user.id).run();
  return json({ user: publicUser({ ...user, name, campus, standard }) });
}

// ---------- submissions ----------
const getReviewers = async (env) => (await env.DB.prepare('SELECT id, name, email, active, position FROM reviewers ORDER BY position, id').all()).results;
// First active reviewer at or after the pointer, wrapping around.
function activeFrom(list, ptr, skip) {
  const idx = Math.max(list.findIndex((r) => r.id === ptr), 0);
  for (let k = skip ? 1 : 0; k <= list.length; k++) { const r = list[(idx + k) % list.length]; if (r && r.active) return r; }
  return null;
}
async function pickReviewer(env, userId, moduleN) {
  const prev = await env.DB.prepare('SELECT reviewer_email, created_at FROM submissions WHERE user_id = ? AND module = ? ORDER BY id DESC LIMIT 1').bind(userId, moduleN).first();
  const list = await getReviewers(env);
  if (!list.some((r) => r.active)) throw new Error('No active reviewers are configured.');
  if (prev) {
    const same = list.find((r) => r.active && r.email.toLowerCase() === prev.reviewer_email.toLowerCase());
    if (same) return { reviewer: same, isRe: true, prevAt: prev.created_at };
  }
  await env.DB.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('next_id', ?)").bind(list[0].id).run();
  for (let attempt = 0; attempt < 6; attempt++) {
    const cur = await getReviewers(env);
    const ptr = (await env.DB.prepare("SELECT value FROM meta WHERE key = 'next_id'").first()).value;
    const chosen = activeFrom(cur, ptr, false);
    const nxt = activeFrom(cur, chosen.id, true);
    const won = await env.DB.prepare("UPDATE meta SET value = ? WHERE key = 'next_id' AND value = ? RETURNING value").bind(nxt.id, ptr).first();
    if (won) return { reviewer: chosen, isRe: !!prev, prevAt: prev ? prev.created_at : null };
  }
  throw new Error('Could not assign a reviewer. Please try again.');
}

async function submit(env, user, body) {
  const moduleN = parseInt(body.module, 10);
  const req = requiredFor(moduleN, user.standard);
  if (!req) return err('Unknown module.', 404);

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
    const items = l.questions.map((q, i) => {
      const id = qid(l, i);
      const p = pastesBy[id];
      return { id, q: (q.g ? q.g + ' — ' : '') + q.t, a: answers[id] || '', pastes: p ? p.n : 0, pasteChars: p ? p.chars : 0, pasteSample: p ? p.sample : '' };
    });
    if (items.length) lessons.push({ id: l.id, title: l.title, items });
  }
  const pasteCount = lessons.reduce((n, l) => n + l.items.filter((i) => i.pastes > 0).length, 0);

  const { reviewer, isRe, prevAt } = await pickReviewer(env, user.id, moduleN);
  const token = randHex(16);
  const base = (env.SITE_URL || 'https://riseteaching.org').replace(/\/$/, '');
  const mail = reviewerEmail({
    reviewer, user, mod: req.mod, isRe, prevAt, reviewUrl: `${base}/#/review/${token}`,
  });
  const now = Date.now();
  const ins = await env.DB.prepare(
    `INSERT INTO submissions (user_id, module, video_link, went_well, would_change, feedback_req, is_resubmission, reviewer_name, reviewer_email, paste_count, snapshot_json, email_subject, email_html, created_at, review_token)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
  ).bind(user.id, moduleN, video, wentWell, wouldChange, feedbackReq, isRe ? 1 : 0, reviewer.name, reviewer.email, pasteCount, JSON.stringify(lessons), mail.subject, mail.html, now, token).first();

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
  const ev = await env.DB.prepare(
    'SELECT id FROM submissions WHERE eval_status IS NOT NULL AND eval_sent = 0 AND eval_attempts < 30 AND eval_saved_at > ? ORDER BY id LIMIT 20'
  ).bind(Date.now() - 7 * 86400e3).all();
  for (const r of ev.results) await deliverEvaluation(env, r.id);
  await sendReminders(env);
}

// Day-7 and day-12 reminders (deadline is 14 days after submission) for evaluations not yet sent.
async function sendReminders(env) {
  const DAY = 86400e3, now = Date.now();
  const rows = await env.DB.prepare(
    `SELECT s.id, s.module, s.created_at, s.reviewer_name, s.reviewer_email, s.review_token, s.remind7_at, s.remind12_at, u.name uname
     FROM submissions s JOIN users u ON u.id = s.user_id
     WHERE s.eval_sent = 0 AND s.review_status = 'pending' AND s.email_sent = 1 AND s.review_token IS NOT NULL
       AND s.created_at <= ? AND s.created_at > ? AND (s.remind7_at IS NULL OR s.remind12_at IS NULL) ORDER BY s.id LIMIT 30`
  ).bind(now - 7 * DAY, now - 14 * DAY).all();
  const base = (env.SITE_URL || 'https://riseteaching.org').replace(/\/$/, '');
  for (const s of rows.results) {
    const age = now - s.created_at;
    const day = age >= 12 * DAY ? 12 : 7;
    if (day === 7 && s.remind7_at !== null) continue;
    if (day === 12 && s.remind12_at !== null) continue;
    const mod = MODULES.find((m) => m.n === s.module);
    const mail = reminderEmail({
      reviewer: { name: s.reviewer_name }, teacher: { name: s.uname }, mod: { n: s.module, title: mod ? mod.title : '' },
      day, dueAt: s.created_at + 14 * DAY, reviewUrl: `${base}/#/review/${s.review_token}`,
    });
    const r = await sendMail(env, { to: s.reviewer_email, subject: mail.subject, html: mail.html });
    if (!r.ok) { console.log('reminder failed', s.id, r.error); continue; }
    // A day-12 reminder also settles the day-7 one, so a late-reassigned submission is never reminded twice in a row.
    await env.DB.prepare(day === 12 ? 'UPDATE submissions SET remind7_at = COALESCE(remind7_at, ?), remind12_at = ? WHERE id = ?' : 'UPDATE submissions SET remind7_at = ? WHERE id = ?')
      .bind(...(day === 12 ? [now, now, s.id] : [now, s.id])).run();
  }
}

// ---------- review links (reviewers, no sign-in) ----------
const STATUSES = { pending: 'Pending', passed: 'Passed', revise: 'Needs revision' };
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
  let note = '';
  if (method === 'POST') {
    const want = url.searchParams.get('s');
    if (!STATUSES[want]) return page('<h1>Unknown choice</h1>', 400);
    await env.DB.prepare('UPDATE submissions SET review_status = ?, reviewed_at = ? WHERE id = ?')
      .bind(want, want === 'pending' ? null : Date.now(), s.id).run();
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

// ---------- evaluations written on the site (reviewers, no sign-in; the token is the credential) ----------
const EVAL_FROM = 'admin@riseteaching.org';
const isToken = (t) => /^[a-f0-9]{32}$/.test(t);

function evalCcList(campus, reviewerEmail, teacherEmail) {
  const seen = new Set([String(teacherEmail).toLowerCase()]);
  const out = [];
  for (const e of [...(CAMPUS_CC[campus] || []), reviewerEmail]) {
    const k = String(e || '').toLowerCase();
    if (k && !seen.has(k)) { seen.add(k); out.push(e); }
  }
  return out;
}

async function evalGet(env, token) {
  if (!isToken(token)) return err('This link is not valid.', 404);
  const s = await env.DB.prepare(
    `SELECT s.*, u.name uname, u.email uemail, u.campus, u.standard FROM submissions s JOIN users u ON u.id = s.user_id WHERE s.review_token = ?`
  ).bind(token).first();
  if (!s) return err('This link is not valid.', 404);
  const mod = MODULES.find((m) => m.n === s.module);
  let lessons = [];
  try { lessons = JSON.parse(s.snapshot_json); } catch { /* ignore */ }
  const prev = await env.DB.prepare('SELECT created_at FROM submissions WHERE user_id = ? AND module = ? AND id < ? ORDER BY id DESC LIMIT 1').bind(s.user_id, s.module, s.id).first();
  return json({
    module: { n: s.module, title: mod ? mod.title : '' },
    teacher: { name: s.uname, email: s.uemail, campus: s.campus, standard: s.standard },
    reviewer: { name: s.reviewer_name },
    video: s.video_link,
    wentWell: s.went_well, wouldChange: s.would_change, feedbackRequest: s.feedback_req,
    isResubmission: !!s.is_resubmission, prevAt: prev ? prev.created_at : null,
    submittedAt: s.created_at, pasteCount: s.paste_count,
    lessons,
    rubric: { intro: RUBRICS.intro, ...(RUBRICS.modules[String(s.module)] || {}), url: LINKS.rubrics },
    cc: evalCcList(s.campus, s.reviewer_email, s.uemail),
    from: EVAL_FROM,
    evaluation: {
      status: s.eval_status || null, text: s.eval_text || '', sent: !!s.eval_sent, sentAt: s.eval_sent_at || null,
      saved: !!s.eval_status,
    },
  });
}

async function evalPost(env, token, body) {
  if (!isToken(token)) return err('This link is not valid.', 404);
  const status = String(body.status || '');
  const text = clean(body.text, 20000);
  if (status !== 'passed' && status !== 'revise') return err('Please choose Passed or Needs revision.');
  if (text.length < 20) return err('Please write your evaluation for the teacher before sending.');
  const s = await env.DB.prepare(
    `SELECT s.id, s.module, s.reviewer_name, s.reviewer_email, s.eval_sent, u.name uname, u.email uemail, u.campus
     FROM submissions s JOIN users u ON u.id = s.user_id WHERE s.review_token = ?`
  ).bind(token).first();
  if (!s) return err('This link is not valid.', 404);
  if (s.eval_sent) return err('This evaluation has already been sent to the teacher.', 409);
  const mod = MODULES.find((m) => m.n === s.module);
  const cc = evalCcList(s.campus, s.reviewer_email, s.uemail);
  const mail = teacherEvaluationEmail({
    teacher: { name: s.uname }, reviewer: { name: s.reviewer_name }, mod: { n: s.module, title: mod ? mod.title : '' }, status, text,
  });
  const now = Date.now();
  await env.DB.prepare(
    `UPDATE submissions SET eval_status = ?, eval_text = ?, eval_subject = ?, eval_html = ?, eval_cc = ?, eval_reply_to = ?, eval_saved_at = ?, review_status = ?, reviewed_at = ?
     WHERE id = ? AND eval_sent = 0`
  ).bind(status, text, mail.subject, mail.html, cc.join(','), s.reviewer_email, now, status, now, s.id).run();
  const sent = await deliverEvaluation(env, s.id);
  return json({ ok: true, sent, cc });
}

async function deliverEvaluation(env, id) {
  const s = await env.DB.prepare(
    'SELECT s.*, u.email uemail FROM submissions s JOIN users u ON u.id = s.user_id WHERE s.id = ?'
  ).bind(id).first();
  if (!s || s.eval_sent) return !!(s && s.eval_sent);
  if (!s.eval_html) return false;
  const r = await sendMail(env, { to: s.uemail, subject: s.eval_subject, html: s.eval_html, from: EVAL_FROM, replyTo: s.eval_reply_to, cc: s.eval_cc || undefined });
  if (r.ok) {
    await env.DB.prepare('UPDATE submissions SET eval_sent = 1, eval_sent_at = ?, eval_attempts = eval_attempts + 1 WHERE id = ? AND eval_sent = 0').bind(Date.now(), id).run();
    return true;
  }
  console.log('evaluation email failed for submission', id, r.error);
  await env.DB.prepare('UPDATE submissions SET eval_attempts = eval_attempts + 1 WHERE id = ?').bind(id).run();
  return false;
}

// ---------- admin ----------
async function adminOverview(env) {
  const [subs, users, prog, ansAgg] = await Promise.all([
    env.DB.prepare(
      `SELECT s.id, s.user_id, s.module, s.reviewer_name, s.is_resubmission, s.paste_count, s.email_sent, s.email_attempts, s.created_at, s.review_status, s.reviewed_at, u.name, u.email, u.campus
       FROM submissions s JOIN users u ON u.id = s.user_id ORDER BY s.id DESC LIMIT 1000`
    ).all(),
    env.DB.prepare('SELECT id, name, email, campus, standard, created_at FROM users ORDER BY name COLLATE NOCASE').all(),
    env.DB.prepare('SELECT user_id, lesson_id, done_at FROM progress').all(),
    env.DB.prepare('SELECT user_id, COUNT(*) n, MAX(updated_at) last FROM answers WHERE length(trim(text)) > 0 GROUP BY user_id').all(),
  ]);
  const doneBy = {}, lastBy = {}, ansBy = {};
  for (const r of prog.results) { (doneBy[r.user_id] ||= new Set()).add(r.lesson_id); lastBy[r.user_id] = Math.max(lastBy[r.user_id] || 0, r.done_at); }
  for (const r of ansAgg.results) { ansBy[r.user_id] = r.n; lastBy[r.user_id] = Math.max(lastBy[r.user_id] || 0, r.last || 0); }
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
    return { id: u.id, name: u.name, email: u.email, campus: u.campus, standard: u.standard, joined: u.created_at, last: lastBy[u.id] || null, answers: ansBy[u.id] || 0, modules };
  });

  const reviewers = {};
  for (const x of subs.results) {
    const r = (reviewers[x.reviewer_name] ||= { name: x.reviewer_name, pending: 0, passed: 0, revise: 0, total: 0 });
    r[x.review_status] = (r[x.review_status] || 0) + 1; r.total++;
  }
  const modNames = MODULES.map((m) => ({ n: m.n, title: m.title }));
  return json({ users: users.results.length, submissions: subs.results, teachers, reviewers: Object.values(reviewers), modules: modNames, activeReviewers: (await getReviewers(env)).filter((r) => r.active).map((r) => r.name) });
}

async function adminSubmission(env, id) {
  const s = await env.DB.prepare(
    `SELECT s.id, s.module, s.video_link, s.went_well, s.would_change, s.feedback_req, s.is_resubmission, s.reviewer_name, s.reviewer_email, s.paste_count, s.snapshot_json, s.email_sent, s.created_at, s.review_status, s.reviewed_at, s.eval_status, s.eval_text, s.eval_sent, s.eval_sent_at, s.eval_cc,
            u.id uid, u.name, u.email, u.campus, u.standard
     FROM submissions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`
  ).bind(id).first();
  if (!s) return err('Not found', 404);
  const { snapshot_json, ...rest } = s;
  let lessons = [];
  try { lessons = JSON.parse(snapshot_json); } catch { /* ignore */ }
  const history = await env.DB.prepare('SELECT id, created_at, review_status, reviewer_name FROM submissions WHERE user_id = ? AND module = ? ORDER BY id').bind(s.uid, s.module).all();
  return json({ submission: rest, lessons, history: history.results });
}

async function adminSetStatus(env, id, body) {
  const st = String(body.status || '');
  if (!STATUSES[st]) return err('Unknown status.');
  const r = await env.DB.prepare('UPDATE submissions SET review_status = ?, reviewed_at = ? WHERE id = ?')
    .bind(st, st === 'pending' ? null : Date.now(), id).run();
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
  if (s.eval_sent) return err('The evaluation for this submission has already been sent to the teacher, so it cannot be reassigned.');
  const mod = MODULES.find((m) => m.n === s.module);
  const prev = await env.DB.prepare('SELECT created_at FROM submissions WHERE user_id = ? AND module = ? AND id < ? ORDER BY id DESC LIMIT 1').bind(s.user_id, s.module, id).first();
  const base = (env.SITE_URL || 'https://riseteaching.org').replace(/\/$/, '');
  const mail = reviewerEmail({
    reviewer: to, user: { name: s.uname, email: s.uemail, campus: s.campus, standard: s.standard }, mod,
    isRe: !!s.is_resubmission, prevAt: prev ? prev.created_at : null,
    reviewUrl: s.review_token ? `${base}/#/review/${s.review_token}` : '', reassigned: s.reviewer_name,
  });
  await env.DB.prepare(
    `UPDATE submissions SET reviewer_name = ?, reviewer_email = ?, email_subject = ?, email_html = ?, email_sent = 0, email_attempts = 0, sent_at = NULL, review_status = 'pending', reviewed_at = NULL, eval_status = NULL, eval_text = NULL, eval_subject = NULL, eval_html = NULL, eval_cc = NULL, eval_reply_to = NULL, eval_attempts = 0, eval_saved_at = NULL, remind7_at = NULL, remind12_at = NULL WHERE id = ?`
  ).bind(to.name, to.email, mail.subject, mail.html, id).run();
  const sent = await deliverSubmission(env, id);
  return json({ ok: true, reviewer: to.name, emailSent: sent });
}

async function adminReviewerList(env) {
  const [list, ptr, counts] = await Promise.all([
    getReviewers(env),
    env.DB.prepare("SELECT value FROM meta WHERE key = 'next_id'").first(),
    env.DB.prepare("SELECT lower(reviewer_email) e, review_status st, COUNT(*) n FROM submissions GROUP BY 1, 2").all(),
  ]);
  const by = {};
  for (const c of counts.results) { const o = (by[c.e] ||= { pending: 0, passed: 0, revise: 0, total: 0 }); o[c.st] = (o[c.st] || 0) + c.n; o.total += c.n; }
  const next = activeFrom(list, ptr ? ptr.value : 0, false);
  return json({
    nextId: next ? next.id : null,
    reviewers: list.map((r, i) => ({ id: r.id, name: r.name, email: r.email, active: !!r.active, position: i + 1, ...(by[r.email.toLowerCase()] || { pending: 0, passed: 0, revise: 0, total: 0 }) })),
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
  const dupe = await env.DB.prepare('SELECT id FROM reviewers WHERE id != ? AND (name = ? COLLATE NOCASE OR lower(email) = ?)').bind(id, name, email.toLowerCase()).first();
  if (dupe) return err('Another reviewer already has that name or email.');
  if (!active && r.active) {
    const left = await env.DB.prepare('SELECT COUNT(*) n FROM reviewers WHERE active = 1 AND id != ?').bind(id).first();
    if (!left.n) return err('At least one reviewer must stay in the rotation.');
  }
  await env.DB.prepare('UPDATE reviewers SET name = ?, email = ?, active = ? WHERE id = ?').bind(name, email, active, id).run();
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
  await env.DB.prepare("INSERT INTO meta (key, value) VALUES ('next_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(id).run();
  return adminReviewerList(env);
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
  if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
    try { body = await req.json(); } catch { body = {}; }
  }

  let rv;
  if ((rv = path.match(/^\/api\/review\/([a-f0-9]+)$/)) && (method === 'GET' || method === 'POST')) return reviewLink(env, rv[1], method, url);
  if ((rv = path.match(/^\/api\/eval\/([a-f0-9]+)$/))) {
    if (method === 'GET') return evalGet(env, rv[1]);
    if (method === 'POST') return evalPost(env, rv[1], body);
  }
  if (path === '/api/auth/start' && method === 'POST') return authStart(env, body);
  if (path === '/api/auth/code' && method === 'POST') return authCode(req, env, body);
  if (path === '/api/auth/verify' && method === 'POST') return authVerify(req, env, body);
  if (path === '/api/auth/logout' && method === 'POST') return logout(req, env);

  const user = await getUser(req, env);
  if (!user && path === '/api/state' && method === 'GET') return json({ user: null });
  if (!user) return err('Please sign in.', 401);

  if (path === '/api/state' && method === 'GET') return getState(env, user);
  if (path === '/api/me' && method === 'PATCH') return updateProfile(env, user, body);
  if (path === '/api/paste' && method === 'POST') return logPaste(env, user, body);
  if (path === '/api/submit' && method === 'POST') return submit(env, user, body);

  let m;
  if ((m = path.match(/^\/api\/answers\/([\w.\-]+)$/)) && method === 'PUT') return saveAnswer(env, user, m[1], body);
  if ((m = path.match(/^\/api\/progress\/([\w.\-]+)$/)) && method === 'PUT') return setProgress(env, user, m[1], body);

  if (path.startsWith('/api/admin/')) {
    if (!ADMIN_EMAILS.includes(user.email)) return err('Forbidden', 403);
    if (path === '/api/admin/overview' && method === 'GET') return adminOverview(env);
    if ((m = path.match(/^\/api\/admin\/reassign\/(\d+)$/)) && method === 'POST') return adminReassign(env, parseInt(m[1], 10), body);
    if (path === '/api/admin/reviewers' && method === 'GET') return adminReviewerList(env);
    if (path === '/api/admin/reviewers' && method === 'POST') return adminReviewerAdd(env, body);
    if (path === '/api/admin/reviewers/next' && method === 'POST') return adminReviewerNext(env, body);
    if ((m = path.match(/^\/api\/admin\/reviewers\/(\d+)\/move$/)) && method === 'POST') return adminReviewerMove(env, parseInt(m[1], 10), body.dir === 'up' ? 'up' : 'down');
    if ((m = path.match(/^\/api\/admin\/reviewers\/(\d+)$/)) && method === 'POST') return adminReviewerUpdate(env, parseInt(m[1], 10), body);
    if (path === '/api/admin/export.csv' && method === 'GET') return adminCsv(env);
    if ((m = path.match(/^\/api\/admin\/submission\/(\d+)$/)) && method === 'GET') return adminSubmission(env, parseInt(m[1], 10));
    if ((m = path.match(/^\/api\/admin\/status\/(\d+)$/)) && method === 'POST') return adminSetStatus(env, parseInt(m[1], 10), body);
    if ((m = path.match(/^\/api\/admin\/resend-eval\/(\d+)$/)) && method === 'POST') return json({ ok: await deliverEvaluation(env, parseInt(m[1], 10)) });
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
