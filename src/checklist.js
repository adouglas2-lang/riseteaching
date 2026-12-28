// Digital Certification Checklist: mentor-teacher sign-offs, principal observations (with photos of
// handwritten notes), and the principals the administrator assigns to campuses.
//
// Everything here is created through makeChecklist(h) so it can share the helpers in worker.js.
import { CAMPUSES, ADMIN_EMAILS, NO_TASK_LESSONS, MAX_PHOTO_BYTES, MAX_PHOTOS_PER_OBSERVATION } from './config.js';
import { sendMail, mentorInviteEmail, mentorNudgeEmail } from './email.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
// Only real pictures are stored: check the first bytes instead of trusting the upload's label.
function sniffImage(b) {
  if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

export function makeChecklist(h) {
  const { json, err, normEmail, clean, MODULES, unlockedUpTo } = h;

  const isAdmin = (u) => ADMIN_EMAILS.includes(u.email);
  const noTask = new Set(NO_TASK_LESSONS);

  // The practice tasks a teacher must have signed off in a module (depends on the teacher's standard).
  const tasksFor = (mod, standard) => mod.lessons.filter((l) => !(l.req && standard < l.req) && !noTask.has(l.id));
  const lessonTask = (id) => {
    for (const m of MODULES) for (const l of m.lessons) if (l.id === id) return { mod: m, lesson: l };
    return null;
  };
  const siteBase = (env) => (env.SITE_URL || 'https://riseteaching.org').replace(/\/$/, '');


  // Practice tasks in this module that the teacher's mentor has not signed yet (the capstone stays closed until none are left).
  // The principal's observation is deliberately NOT part of this: it happens after the capstone.
  async function unsignedTasks(env, user, moduleN) {
    const mod = MODULES.find((m) => m.n === moduleN);
    if (!mod) return [];
    const so = await env.DB.prepare('SELECT lesson_id FROM signoffs WHERE user_id = ?').bind(user.id).all();
    const signed = new Set(so.results.map((r) => r.lesson_id));
    return tasksFor(mod, user.standard).filter((l) => !signed.has(l.id)).map((l) => ({ id: l.id, title: l.title }));
  }

  // ---------- who is what ----------
  async function principalCampuses(env, user) {
    if (isAdmin(user) || user.kind === 'viewer') return [...CAMPUSES];
    const row = await env.DB.prepare('SELECT campuses FROM principals WHERE email = ?').bind(user.email).first();
    if (!row) return [];
    try { return JSON.parse(row.campuses).filter((c) => CAMPUSES.includes(c)); } catch { return []; }
  }
  async function roles(env, user) {
    const [mentees, campuses] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) n FROM users WHERE lower(mentor_email) = ? AND id != ? AND kind = 'teacher'").bind(user.email, user.id).first(),
      principalCampuses(env, user),
    ]);
    return { mentees: mentees.n, principal: campuses, admin: isAdmin(user), viewer: user.kind === 'viewer' };
  }

  // Extra fields the signed-in teacher needs in /api/state.
  async function stateExtras(env, user) {
    const [so, ob, rl] = await Promise.all([
      env.DB.prepare('SELECT lesson_id, mentor_name, signed_at FROM signoffs WHERE user_id = ?').bind(user.id).all(),
      env.DB.prepare('SELECT module, observed_on, signed_at FROM observations WHERE user_id = ?').bind(user.id).all(),
      roles(env, user),
    ]);
    return {
      mentor: user.mentor_email || null,
      signoffs: so.results.map((r) => ({ l: r.lesson_id, by: r.mentor_name, at: r.signed_at })),
      observations: ob.results.map((r) => ({ module: r.module, on: r.observed_on, signedAt: r.signed_at })),
      roles: rl,
    };
  }

  // ---------- teacher: name a mentor ----------
  async function setMentor(env, user, body) {
    const raw = String(body.email ?? '').trim();
    let email = null;
    if (raw) {
      email = normEmail(raw);
      if (!email) return err('Please enter a valid email address for your mentor teacher.');
      if (email === user.email) return err('Your mentor teacher needs to be someone else: they sign off your work.');
    }
    const changed = (user.mentor_email || null) !== email;
    await env.DB.prepare('UPDATE users SET mentor_email = ? WHERE id = ?').bind(email, user.id).run();
    let invited = false;
    const tenMin = Date.now() - 10 * 60e3;
    if (email && changed && !(user.mentor_invited_at && user.mentor_invited_at > tenMin)) {
      const has = await env.DB.prepare('SELECT 1 x FROM users WHERE email = ?').bind(email).first();
      const mail = mentorInviteEmail({ teacherName: user.name, siteUrl: siteBase(env), hasAccount: !!has });
      const r = await sendMail(env, { to: email, ...mail });
      invited = r.ok;
      if (r.ok) await env.DB.prepare('UPDATE users SET mentor_invited_at = ? WHERE id = ?').bind(Date.now(), user.id).run();
      else console.log('mentor invite failed:', r.error);
    }
    return json({ ok: true, mentor: email, invited, inviteFailed: !!(email && changed && !invited) });
  }

  // Teacher taps "Remind my mentor": one email, at most once every 24 hours.
  async function nudgeMentor(env, user) {
    if (!user.mentor_email) return err('Please add your mentor teacher’s email address first.');
    if (user.mentor_nudged_at && user.mentor_nudged_at > Date.now() - 86400e3) {
      return err('You already reminded your mentor today. Please try again tomorrow.', 429);
    }
    const upto = await unlockedUpTo(env, user);
    const [prog, so] = await Promise.all([
      env.DB.prepare('SELECT lesson_id FROM progress WHERE user_id = ?').bind(user.id).all(),
      env.DB.prepare('SELECT lesson_id FROM signoffs WHERE user_id = ?').bind(user.id).all(),
    ]);
    const signed = new Set(so.results.map((r) => r.lesson_id));
    const waiting = prog.results.filter((r) => {
      const t = lessonTask(r.lesson_id);
      return t && !noTask.has(t.lesson.id) && !(t.lesson.req && user.standard < t.lesson.req) && t.mod.n <= upto && !signed.has(r.lesson_id);
    }).length;
    if (!waiting) return err('Tick “I completed this practice task” on a lesson first, so your mentor has something to sign.');
    const mail = mentorNudgeEmail({ teacherName: user.name, count: waiting, siteUrl: siteBase(env) });
    const r = await sendMail(env, { to: user.mentor_email, ...mail });
    if (!r.ok) return err('We could not send the email just now. Please try again in a few minutes.', 502);
    await env.DB.prepare('UPDATE users SET mentor_nudged_at = ? WHERE id = ?').bind(Date.now(), user.id).run();
    return json({ ok: true, count: waiting });
  }

  // ---------- mentor ----------
  const isMentorOf = (mentor, teacher) => teacher.mentor_email && teacher.mentor_email.toLowerCase() === mentor.email && teacher.id !== mentor.id;

  async function loadTeacherChecklist(env, teacher) {
    const [upto, prog, so, subs] = await Promise.all([
      unlockedUpTo(env, teacher),
      env.DB.prepare('SELECT lesson_id, done_at FROM progress WHERE user_id = ?').bind(teacher.id).all(),
      env.DB.prepare('SELECT lesson_id, mentor_user_id, mentor_name, signed_at FROM signoffs WHERE user_id = ?').bind(teacher.id).all(),
      env.DB.prepare('SELECT module, review_status FROM submissions WHERE user_id = ? ORDER BY id DESC').bind(teacher.id).all(),
    ]);
    const done = Object.fromEntries(prog.results.map((r) => [r.lesson_id, r.done_at]));
    const signed = Object.fromEntries(so.results.map((r) => [r.lesson_id, r]));
    const capstone = {};
    for (const s of subs.results) { // newest first; 'passed' always wins
      if (!(s.module in capstone)) capstone[s.module] = s.review_status;
      if (s.review_status === 'passed') capstone[s.module] = 'passed';
    }
    return { upto, done, signed, capstone };
  }

  async function mentorMentees(env, user) {
    const rows = await env.DB.prepare(
      "SELECT id, name, email, campus, standard, mentor_email FROM users WHERE lower(mentor_email) = ? AND id != ? AND kind = 'teacher' ORDER BY name COLLATE NOCASE"
    ).bind(user.email, user.id).all();
    const out = [];
    for (const t of rows.results) {
      const cl = await loadTeacherChecklist(env, t);
      let waiting = 0, signedN = 0, total = 0;
      for (const m of MODULES) {
        if (m.n > cl.upto) continue;
        for (const l of tasksFor(m, t.standard)) {
          total++;
          if (cl.signed[l.id]) signedN++;
          else if (cl.done[l.id]) waiting++;
        }
      }
      out.push({ id: t.id, name: t.name, email: t.email, campus: t.campus, waiting, signed: signedN, total, upto: cl.upto });
    }
    return json({ mentees: out });
  }

  async function mentorMentee(env, user, teacherId) {
    const t = await env.DB.prepare('SELECT id, name, email, campus, standard, mentor_email FROM users WHERE id = ?').bind(teacherId).first();
    if (!t || !isMentorOf(user, t)) return err('You are not the mentor teacher for this person.', 403);
    const cl = await loadTeacherChecklist(env, t);
    const modules = MODULES.filter((m) => m.n <= cl.upto).map((m) => ({
      n: m.n,
      title: m.title,
      capstone: cl.capstone[m.n] || null,
      tasks: tasksFor(m, t.standard).map((l) => {
        const s = cl.signed[l.id];
        return { id: l.id, title: l.title, doneAt: cl.done[l.id] || null, signedAt: s ? s.signed_at : null, signedBy: s ? s.mentor_name : null, mine: s ? s.mentor_user_id === user.id : false };
      }),
    }));
    return json({ teacher: { id: t.id, name: t.name, email: t.email, campus: t.campus, standard: t.standard }, upto: cl.upto, modules });
  }

  async function mentorSign(env, user, teacherId, lessonId, body) {
    const t = await env.DB.prepare('SELECT id, name, email, campus, standard, mentor_email FROM users WHERE id = ?').bind(teacherId).first();
    if (!t || !isMentorOf(user, t)) return err('You are not the mentor teacher for this person.', 403);
    const found = lessonTask(lessonId);
    if (!found || noTask.has(lessonId) || (found.lesson.req && t.standard < found.lesson.req)) return err('That lesson has no practice task for this teacher.', 404);
    const upto = await unlockedUpTo(env, t);
    if (found.mod.n > upto) return err(`Module ${found.mod.n} is not open for ${t.name} yet.`, 403);
    const now = Date.now();
    if (body.signed === false) {
      const ex = await env.DB.prepare('SELECT mentor_user_id FROM signoffs WHERE user_id = ? AND lesson_id = ?').bind(t.id, lessonId).first();
      if (!ex) return json({ ok: true, signedAt: null });
      await env.DB.prepare('DELETE FROM signoffs WHERE user_id = ? AND lesson_id = ?').bind(t.id, lessonId).run();
      await env.DB.prepare('INSERT INTO signoff_log (user_id, lesson_id, mentor_user_id, mentor_email, action, at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(t.id, lessonId, user.id, user.email, 'removed', now).run();
      return json({ ok: true, signedAt: null });
    }
    const ins = await env.DB.prepare(
      'INSERT OR IGNORE INTO signoffs (user_id, lesson_id, mentor_user_id, mentor_email, mentor_name, signed_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING signed_at'
    ).bind(t.id, lessonId, user.id, user.email, user.name, now).first();
    const row = ins || (await env.DB.prepare('SELECT signed_at FROM signoffs WHERE user_id = ? AND lesson_id = ?').bind(t.id, lessonId).first());
    if (ins) {
      await env.DB.prepare('INSERT INTO signoff_log (user_id, lesson_id, mentor_user_id, mentor_email, action, at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(t.id, lessonId, user.id, user.email, 'signed', now).run();
      // A signed practice task is, by definition, complete.
      await env.DB.prepare('INSERT OR IGNORE INTO progress (user_id, lesson_id, done_at) VALUES (?, ?, ?)').bind(t.id, lessonId, now).run();
    }
    return json({ ok: true, signedAt: row.signed_at, signedBy: ins ? user.name : undefined });
  }

  // Used when a teacher un-ticks a lesson: block it if a mentor already signed.
  async function signedBlock(env, user, lessonId) {
    const s = await env.DB.prepare('SELECT mentor_name FROM signoffs WHERE user_id = ? AND lesson_id = ?').bind(user.id, lessonId).first();
    return s ? err(`${s.mentor_name} already signed this practice task off. Ask them to remove their sign-off first if it needs to change.`, 409) : null;
  }

  // The summary placed in the reviewer's email.
  async function emailSummary(env, user, mod) {
    const [so, ob] = await Promise.all([
      env.DB.prepare('SELECT lesson_id, mentor_name, signed_at FROM signoffs WHERE user_id = ?').bind(user.id).all(),
      env.DB.prepare('SELECT observed_on, signed_at FROM observations WHERE user_id = ? AND module = ?').bind(user.id, mod.n).first(),
    ]);
    const by = Object.fromEntries(so.results.map((r) => [r.lesson_id, r]));
    const items = tasksFor(mod, user.standard).map((l) => ({ id: l.id, title: l.title, signedAt: by[l.id] ? by[l.id].signed_at : null, by: by[l.id] ? by[l.id].mentor_name : '' }));
    return {
      checklist: { items, signed: items.filter((x) => x.signedAt).length },
      observation: ob ? { on: ob.observed_on, signedAt: ob.signed_at } : null,
    };
  }

  // ---------- principal ----------
  async function needPrincipal(env, user) {
    const campuses = await principalCampuses(env, user);
    return campuses.length ? campuses : null;
  }

  async function principalOverview(env, user) {
    const campuses = await needPrincipal(env, user);
    if (!campuses) return err('Forbidden', 403);
    const ph = campuses.map(() => '?').join(',');
    const teachers = (await env.DB.prepare(
      `SELECT id, name, email, campus, standard, mentor_email FROM users WHERE kind = 'teacher' AND campus IN (${ph}) ORDER BY name COLLATE NOCASE`
    ).bind(...campuses).all()).results;
    const ids = new Set(teachers.map((t) => t.id));
    const [so, ob, subs, prog, ul] = await Promise.all([
      env.DB.prepare('SELECT user_id, lesson_id FROM signoffs').all(),
      env.DB.prepare('SELECT o.id, o.user_id, o.module, o.observed_on, o.signed_at, length(o.notes) nl, (SELECT COUNT(*) FROM observation_photos p WHERE p.observation_id = o.id) photos FROM observations o').all(),
      env.DB.prepare('SELECT user_id, module, review_status FROM submissions ORDER BY id DESC').all(),
      env.DB.prepare('SELECT user_id, MAX(done_at) last FROM progress GROUP BY user_id').all(),
      env.DB.prepare('SELECT user_id, upto FROM unlocks').all(),
    ]);
    const signedBy = {}; for (const r of so.results) if (ids.has(r.user_id)) (signedBy[r.user_id] ||= new Set()).add(r.lesson_id);
    const obsBy = {}; for (const r of ob.results) if (ids.has(r.user_id)) (obsBy[r.user_id] ||= {})[r.module] = r;
    const capBy = {};
    for (const r of subs.results) if (ids.has(r.user_id)) { const c = (capBy[r.user_id] ||= {}); if (!c[r.module] || (r.review_status === 'passed')) c[r.module] = r.review_status; }
    const lastBy = Object.fromEntries(prog.results.map((r) => [r.user_id, r.last]));
    const unl = Object.fromEntries(ul.results.map((r) => [r.user_id, r.upto]));

    const mk = (t) => {
      let upto = 1; const caps = capBy[t.id] || {};
      while (upto < MODULES.length && caps[upto] === 'passed') upto++;
      upto = Math.max(upto, unl[t.id] || 1);
      return {
        id: t.id, name: t.name, email: t.email, standard: t.standard, mentor: t.mentor_email || null, last: lastBy[t.id] || null, upto,
        modules: MODULES.map((m) => {
          const tasks = tasksFor(m, t.standard);
          const o = (obsBy[t.id] || {})[m.n];
          return {
            n: m.n, tasks: tasks.length, signed: tasks.filter((l) => (signedBy[t.id] || new Set()).has(l.id)).length,
            obs: o ? { on: o.observed_on, signedAt: o.signed_at, hasNotes: o.nl > 0, photos: o.photos } : null,
            cap: caps[m.n] || null,
          };
        }),
      };
    };
    return json({
      modules: MODULES.map((m) => ({ n: m.n, title: m.title })),
      campuses: campuses.map((c) => ({ name: c, teachers: teachers.filter((t) => t.campus === c).map(mk) })),
    });
  }

  async function loadTeacherForPrincipal(env, user, teacherId) {
    const campuses = await needPrincipal(env, user);
    if (!campuses) return { error: err('Forbidden', 403) };
    const t = await env.DB.prepare("SELECT id, name, email, campus, standard, mentor_email FROM users WHERE id = ? AND kind = 'teacher'").bind(teacherId).first();
    if (!t || !campuses.includes(t.campus)) return { error: err('Not found', 404) };
    return { t };
  }

  async function principalTeacher(env, user, teacherId) {
    const { t, error } = await loadTeacherForPrincipal(env, user, teacherId);
    if (error) return error;
    const cl = await loadTeacherChecklist(env, t);
    const [obs, photos] = await Promise.all([
      env.DB.prepare('SELECT id, module, observer_name, observed_on, notes, signed_at, updated_at FROM observations WHERE user_id = ?').bind(t.id).all(),
      env.DB.prepare('SELECT p.id, p.observation_id, p.bytes, p.created_at FROM observation_photos p JOIN observations o ON o.id = p.observation_id WHERE o.user_id = ? ORDER BY p.id').bind(t.id).all(),
    ]);
    const obsBy = Object.fromEntries(obs.results.map((o) => [o.module, o]));
    const subRows = await env.DB.prepare('SELECT id, module, created_at, review_status FROM submissions WHERE user_id = ? ORDER BY id').bind(t.id).all();
    const lastSub = {}; for (const s of subRows.results) lastSub[s.module] = { id: s.id, at: s.created_at, status: s.review_status };
    const modules = MODULES.filter((m) => m.n <= cl.upto).map((m) => {
      const o = obsBy[m.n];
      return {
        n: m.n, title: m.title, capstone: cl.capstone[m.n] || null, submission: lastSub[m.n] || null, obsNotNeeded: cl.capstone[m.n] === 'passed' && !o,
        tasks: tasksFor(m, t.standard).map((l) => {
          const s = cl.signed[l.id];
          return { id: l.id, title: l.title, doneAt: cl.done[l.id] || null, signedAt: s ? s.signed_at : null, signedBy: s ? s.mentor_name : null };
        }),
        observation: o ? {
          observer: o.observer_name, on: o.observed_on, notes: o.notes, signedAt: o.signed_at, updatedAt: o.updated_at,
          photos: photos.results.filter((p) => p.observation_id === o.id).map((p) => ({ id: p.id, bytes: p.bytes, at: p.created_at })),
        } : null,
      };
    });
    return json({ teacher: { id: t.id, name: t.name, email: t.email, campus: t.campus, standard: t.standard, mentor: t.mentor_email || null }, modules });
  }

  // A principal may watch the capstone video and read the reflection answers of a teacher on their campus (read only; no paste flags, no evaluation).
  async function principalSubmission(env, user, id) {
    const s = await env.DB.prepare('SELECT id, user_id, module, video_link, went_well, would_change, feedback_req, snapshot_json, created_at FROM submissions WHERE id = ?').bind(id).first();
    if (!s) return err('Not found', 404);
    const { t, error } = await loadTeacherForPrincipal(env, user, s.user_id);
    if (error) return error;
    let lessons = []; try { lessons = JSON.parse(s.snapshot_json); } catch { /* ignore */ }
    lessons = lessons.map((l) => ({ id: l.id, title: l.title, items: (l.items || []).map((it) => ({ q: it.q, a: it.a })) }));
    const mod = MODULES.find((m) => m.n === s.module);
    return json({ teacher: { id: t.id, name: t.name, campus: t.campus }, module: { n: s.module, title: mod ? mod.title : '' }, submission: { id: s.id, at: s.created_at, video: s.video_link, wentWell: s.went_well, wouldChange: s.would_change, feedbackReq: s.feedback_req }, lessons });
  }

  // Teachers whose capstone for a module has already passed (including results migrated from the old site) need no observation for it.
  // An observation that was already started is left alone and stays editable.
  async function observationNotNeeded(env, t, moduleN) {
    const [pass, ob] = await Promise.all([
      env.DB.prepare("SELECT 1 x FROM submissions WHERE user_id = ? AND module = ? AND review_status = 'passed' LIMIT 1").bind(t.id, moduleN).first(),
      env.DB.prepare('SELECT 1 x FROM observations WHERE user_id = ? AND module = ?').bind(t.id, moduleN).first(),
    ]);
    return !!pass && !ob;
  }

  async function ensureObservation(env, user, t, moduleN) {
    const now = Date.now();
    await env.DB.prepare(
      'INSERT OR IGNORE INTO observations (user_id, module, observer_user_id, observer_name, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(t.id, moduleN, user.id, user.name, '', now, now).run();
    return env.DB.prepare('SELECT * FROM observations WHERE user_id = ? AND module = ?').bind(t.id, moduleN).first();
  }

  async function principalSaveObservation(env, user, teacherId, moduleN, body) {
    if (user.kind === 'viewer') return err('This is a view-only account.', 403);
    const { t, error } = await loadTeacherForPrincipal(env, user, teacherId);
    if (error) return error;
    if (!MODULES.some((m) => m.n === moduleN)) return err('Unknown module.', 404);
    const upto = await unlockedUpTo(env, t);
    if (moduleN > upto) return err(`Module ${moduleN} is not open for ${t.name} yet.`, 403);
    if (await observationNotNeeded(env, t, moduleN)) return err(`${t.name} has already passed Module ${moduleN}, so no observation is needed for it.`, 409);

    let on = body.observedOn == null ? undefined : String(body.observedOn).trim();
    if (on !== undefined && on !== '') {
      if (!DATE_RE.test(on) || Number.isNaN(Date.parse(on))) return err('Please choose a valid observation date.');
      if (Date.parse(on) > Date.now() + 2 * 86400e3) return err('The observation date cannot be in the future.');
    }
    const notes = undefined; // principals attach photos of handwritten notes; typed notes are no longer accepted

    const o = await ensureObservation(env, user, t, moduleN);
    const now = Date.now();
    const newOn = on === undefined ? o.observed_on : on || null;
    const newNotes = notes === undefined ? o.notes : notes;
    let signedAt = o.signed_at;
    if (body.sign === true && !signedAt) {
      const n = await env.DB.prepare('SELECT COUNT(*) n FROM observation_photos WHERE observation_id = ?').bind(o.id).first();
      if (!newOn) return err('Please enter the date you observed the class before signing off.');
      if (!n.n) return err('Please add a photo of your handwritten notes before signing off.');
      signedAt = now;
    } else if (body.sign === false) signedAt = null;
    await env.DB.prepare('UPDATE observations SET observed_on = ?, notes = ?, signed_at = ?, observer_user_id = ?, observer_name = ?, updated_at = ? WHERE id = ?')
      .bind(newOn, newNotes, signedAt, user.id, user.name, now, o.id).run();
    return json({ ok: true, on: newOn, signedAt, updatedAt: now });
  }

  // ----- photos of handwritten notes -----
  async function putPhoto(env, obsId, bytes, type, userId) {
    const now = Date.now();
    if (env.PHOTOS) {
      const key = `obs-${obsId}-${now}-${Math.random().toString(36).slice(2, 8)}`;
      await env.PHOTOS.put(key, bytes, { httpMetadata: { contentType: type } });
      return env.DB.prepare('INSERT INTO observation_photos (observation_id, content_type, bytes, r2_key, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
        .bind(obsId, type, bytes.length, key, userId, now).first();
    }
    return env.DB.prepare('INSERT INTO observation_photos (observation_id, content_type, bytes, data_b64, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
      .bind(obsId, type, bytes.length, toB64(bytes), userId, now).first();
  }

  async function principalUploadPhoto(req, env, user, teacherId, moduleN) {
    if (user.kind === 'viewer') return err('This is a view-only account.', 403);
    const { t, error } = await loadTeacherForPrincipal(env, user, teacherId);
    if (error) return error;
    if (!MODULES.some((m) => m.n === moduleN)) return err('Unknown module.', 404);
    if (moduleN > (await unlockedUpTo(env, t))) return err(`Module ${moduleN} is not open for ${t.name} yet.`, 403);
    if (await observationNotNeeded(env, t, moduleN)) return err(`${t.name} has already passed Module ${moduleN}, so no observation is needed for it.`, 409);
    const len = parseInt(req.headers.get('content-length') || '0', 10);
    if (len > MAX_PHOTO_BYTES + 1024) return err('That picture is too large. Please try a smaller one.', 413);
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (!bytes.length) return err('No picture received.');
    if (bytes.length > MAX_PHOTO_BYTES) return err('That picture is too large. Please try a smaller one.', 413);
    const type = sniffImage(bytes);
    if (!type) return err('Please choose a JPEG, PNG or WebP picture.', 415);
    const o = await ensureObservation(env, user, t, moduleN);
    const n = await env.DB.prepare('SELECT COUNT(*) n FROM observation_photos WHERE observation_id = ?').bind(o.id).first();
    if (n.n >= MAX_PHOTOS_PER_OBSERVATION) return err(`You can attach up to ${MAX_PHOTOS_PER_OBSERVATION} pictures to one observation.`);
    const row = await putPhoto(env, o.id, bytes, type, user.id);
    await env.DB.prepare('UPDATE observations SET updated_at = ?, observer_user_id = ?, observer_name = ? WHERE id = ?').bind(Date.now(), user.id, user.name, o.id).run();
    return json({ ok: true, id: row.id, bytes: bytes.length, at: Date.now() });
  }

  async function photoAccess(env, user, photoId) {
    const p = await env.DB.prepare(
      'SELECT p.*, o.user_id teacher_id FROM observation_photos p JOIN observations o ON o.id = p.observation_id WHERE p.id = ?'
    ).bind(photoId).first();
    if (!p) return { error: err('Not found', 404) };
    const { t, error } = await loadTeacherForPrincipal(env, user, p.teacher_id);
    if (error) return { error: err('Not found', 404) };
    return { p, t };
  }

  async function principalGetPhoto(env, user, photoId) {
    const { p, error } = await photoAccess(env, user, photoId);
    if (error) return error;
    let bytes;
    if (p.r2_key && env.PHOTOS) {
      const obj = await env.PHOTOS.get(p.r2_key);
      if (!obj) return err('Not found', 404);
      bytes = await obj.arrayBuffer();
    } else bytes = fromB64(p.data_b64 || '');
    return new Response(bytes, {
      headers: { 'content-type': p.content_type, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'content-disposition': 'inline', 'content-security-policy': "default-src 'none'; sandbox" },
    });
  }

  async function principalDeletePhoto(env, user, photoId) {
    if (user.kind === 'viewer') return err('This is a view-only account.', 403);
    const { p, error } = await photoAccess(env, user, photoId);
    if (error) return error;
    if (p.r2_key && env.PHOTOS) await env.PHOTOS.delete(p.r2_key);
    await env.DB.prepare('DELETE FROM observation_photos WHERE id = ?').bind(photoId).run();
    await env.DB.prepare('UPDATE observations SET updated_at = ?, observer_user_id = ?, observer_name = ? WHERE id = ?').bind(Date.now(), user.id, user.name, p.observation_id).run();
    return json({ ok: true });
  }

  // ---------- admin: principals ----------
  // Each campus has exactly one principal, and each principal oversees exactly one campus.
  // (Stored as a one-item JSON array so the column and the rest of the code stay unchanged.)
  const parseCampuses = (v) => {
    const arr = Array.isArray(v) ? v : (typeof v === 'string' && v ? [v] : []);
    return [...new Set(arr.map((c) => String(c)))].filter((c) => CAMPUSES.includes(c));
  };
  async function campusTaken(env, campus, exceptId) {
    const rows = (await env.DB.prepare('SELECT id, name, campuses FROM principals').all()).results;
    for (const r of rows) {
      if (r.id === exceptId) continue;
      let c = []; try { c = JSON.parse(r.campuses); } catch { /* ignore */ }
      if (c.includes(campus)) return r.name;
    }
    return null;
  }
  async function adminPrincipals(env) {
    const rows = (await env.DB.prepare('SELECT id, email, name, campuses, created_at FROM principals ORDER BY name COLLATE NOCASE').all()).results;
    const acct = new Set((await env.DB.prepare('SELECT email FROM users').all()).results.map((r) => r.email));
    return json({
      campuses: CAMPUSES,
      principals: rows.map((r) => { let c = []; try { c = JSON.parse(r.campuses); } catch { /* ignore */ } return { id: r.id, email: r.email, name: r.name, campuses: c, signedIn: acct.has(r.email) }; }),
    });
  }
  async function adminPrincipalAdd(env, body) {
    const email = normEmail(body.email);
    const name = clean(body.name, 80);
    const campuses = parseCampuses(body.campuses ?? body.campus);
    if (!email) return err('Please enter a valid email address.');
    if (name.length < 2) return err('Please enter the principal’s name.');
    if (campuses.length !== 1) return err('Choose the one campus this principal oversees.');
    const ex = await env.DB.prepare('SELECT id FROM principals WHERE email = ?').bind(email).first();
    if (ex) return err('That email address is already a principal. Edit it instead.');
    const taken = await campusTaken(env, campuses[0], null);
    if (taken) return err(`${campuses[0]} already has a principal (${taken}). Edit or remove them first.`);
    await env.DB.prepare('INSERT INTO principals (email, name, campuses, created_at) VALUES (?, ?, ?, ?)').bind(email, name, JSON.stringify(campuses), Date.now()).run();
    return adminPrincipals(env);
  }
  async function adminPrincipalUpdate(env, id, body) {
    const name = clean(body.name, 80);
    const campuses = parseCampuses(body.campuses ?? body.campus);
    if (name.length < 2) return err('Please enter the principal’s name.');
    if (campuses.length !== 1) return err('Choose the one campus this principal oversees.');
    const taken = await campusTaken(env, campuses[0], id);
    if (taken) return err(`${campuses[0]} already has a principal (${taken}). Edit or remove them first.`);
    const r = await env.DB.prepare('UPDATE principals SET name = ?, campuses = ? WHERE id = ?').bind(name, JSON.stringify(campuses), id).run();
    if (!(r.meta && r.meta.changes)) return err('Not found', 404);
    return adminPrincipals(env);
  }
  async function adminPrincipalDelete(env, id) {
    await env.DB.prepare('DELETE FROM principals WHERE id = ?').bind(id).run();
    return adminPrincipals(env);
  }

  // ---------- sign-in invitations ----------
  // Is this new email address expected, as a principal (added by the admin) or a named mentor teacher?
  async function inviteFor(env, email) {
    const p = await env.DB.prepare('SELECT name, campuses FROM principals WHERE email = ?').bind(email).first();
    if (p) { let c = []; try { c = JSON.parse(p.campuses); } catch { /* ignore */ } return { kind: 'principal', name: p.name, campus: c[0] || 'Other' }; }
    const m = await env.DB.prepare('SELECT campus FROM users WHERE lower(mentor_email) = ? LIMIT 1').bind(email).first();
    if (m) return { kind: 'mentor', name: '', campus: m.campus };
    return null;
  }

  return {
    unsignedTasks, stateExtras, roles, setMentor, nudgeMentor, signedBlock, emailSummary, inviteFor,
    mentorMentees, mentorMentee, mentorSign,
    principalOverview, principalTeacher, principalSubmission, principalSaveObservation, principalUploadPhoto, principalGetPhoto, principalDeletePhoto,
    adminPrincipals, adminPrincipalAdd, adminPrincipalUpdate, adminPrincipalDelete,
    principalCampuses,
  };
}
