import QUESTIONS from '../content/questions.json';
import { REVIEWERS, CAMPUSES, ADMIN_EMAILS } from './config.js';
import { sendMail, loginEmail, reviewerEmail } from './email.js';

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
  const [ans, prog, subs, pastes] = await Promise.all([
    env.DB.prepare('SELECT qid, text, updated_at FROM answers WHERE user_id = ?').bind(user.id).all(),
    env.DB.prepare('SELECT lesson_id FROM progress WHERE user_id = ?').bind(user.id).all(),
    env.DB.prepare('SELECT id, module, reviewer_name, is_resubmission, email_sent, created_at FROM submissions WHERE user_id = ? ORDER BY id DESC').bind(user.id).all(),
    env.DB.prepare('SELECT qid, COUNT(*) n FROM paste_events WHERE user_id = ? GROUP BY qid').bind(user.id).all(),
  ]);
  const answers = {};
  for (const r of ans.results) answers[r.qid] = { t: r.text, u: r.updated_at };
  const pasted = {};
  for (const r of pastes.results) pasted[r.qid] = r.n;
  return json({
    user: publicUser(user),
    answers,
    pasted,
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
async function pickReviewer(env, userId, moduleN) {
  const active = REVIEWERS.filter((r) => r.active);
  if (!active.length) throw new Error('No active reviewers are configured.');
  const prev = await env.DB.prepare('SELECT reviewer_email, created_at FROM submissions WHERE user_id = ? AND module = ? ORDER BY id DESC LIMIT 1').bind(userId, moduleN).first();
  if (prev) {
    const same = active.find((r) => r.email.toLowerCase() === prev.reviewer_email.toLowerCase());
    if (same) return { reviewer: same, isRe: true, prevAt: prev.created_at };
  }
  const row = await env.DB.prepare("UPDATE meta SET value = value + 1 WHERE key = 'rotation' RETURNING value").first();
  return { reviewer: active[(row.value - 1) % active.length], isRe: !!prev, prevAt: prev ? prev.created_at : null };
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
  const mail = reviewerEmail({
    reviewer, user, mod: req.mod, video, wentWell, wouldChange, feedbackReq, isRe, prevAt, lessons,
    siteUrl: env.SITE_URL || 'riseteaching.org',
  });
  const now = Date.now();
  const ins = await env.DB.prepare(
    `INSERT INTO submissions (user_id, module, video_link, went_well, would_change, feedback_req, is_resubmission, reviewer_name, reviewer_email, paste_count, snapshot_json, email_subject, email_html, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
  ).bind(user.id, moduleN, video, wentWell, wouldChange, feedbackReq, isRe ? 1 : 0, reviewer.name, reviewer.email, pasteCount, JSON.stringify(lessons), mail.subject, mail.html, now).first();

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

// ---------- admin ----------
async function adminOverview(env) {
  const rows = await env.DB.prepare(
    `SELECT s.id, s.module, s.reviewer_name, s.is_resubmission, s.paste_count, s.email_sent, s.email_attempts, s.created_at, s.video_link, u.name, u.email, u.campus
     FROM submissions s JOIN users u ON u.id = s.user_id ORDER BY s.id DESC LIMIT 500`
  ).all();
  const users = await env.DB.prepare('SELECT COUNT(*) n FROM users').first();
  return json({ users: users.n, submissions: rows.results });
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
