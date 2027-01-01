// RISE Teacher Certification - front end (no framework, no build step)
import { installChecklist } from './checklist.js';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CAMPUSES = ['Tamil Nadu', 'Bihar', 'Other'];
const LANGUAGES = ['English', 'Hindi', 'Tamil', 'Other'];

let C = null; // course content (public/content.json)
const S = { user: null, answers: {}, pasted: {}, progress: new Set(), subs: [], upto: 99, mentor: null, signoffs: new Map(), obs: new Map(), roles: null };

// ---------- API ----------
async function api(path, opt = {}) {
  const r = await fetch('/api' + path, {
    method: opt.method || 'GET',
    headers: opt.body ? { 'content-type': 'application/json' } : {},
    body: opt.body ? JSON.stringify(opt.body) : undefined,
    keepalive: !!opt.keepalive,
    credentials: 'same-origin',
  });
  let data = {};
  try { data = await r.json(); } catch { /* ignore */ }
  if (!r.ok) {
    const e = new Error(data.error || 'Something went wrong. Please try again.');
    e.status = r.status; e.data = data;
    if (r.status === 401 && S.user) { S.user = null; renderChrome(); }
    throw e;
  }
  return data;
}
async function loadState() {
  try {
    const d = await api('/state');
    if (!d.user) throw new Error('signed out');
    S.user = d.user; S.answers = d.answers || {}; S.pasted = d.pasted || {};
    S.progress = new Set(d.progress); S.subs = d.submissions || []; S.upto = d.unlockedUpTo || 1;
    S.mentor = d.user.mentor || null; S.roles = d.roles || null;
    S.signoffs = new Map((d.signoffs || []).map((x) => [x.l, { by: x.by, at: x.at }]));
    S.obs = new Map((d.observations || []).map((x) => [x.module, { on: x.on, signedAt: x.signedAt }]));
  } catch { S.user = null; S.answers = {}; S.pasted = {}; S.progress = new Set(); S.subs = []; S.upto = 99; S.mentor = null; S.roles = null; S.signoffs = new Map(); S.obs = new Map(); }
}

// ---------- content loading (original text + admin edits) ----------
let BASE = null; // the original course text, before admin edits
function prepareContent(c) {
  for (const m of c.modules) for (const l of m.lessons) {
    l.questions = (l.questions || []).map((q, i) => ({ ...q, id: `${l.id}-${i + 1}` }));
    if (l.html) l.html = l.html.replace(/<!--Q:([\d,]+)-->/g, (_, list) => `<!--Q:${list.split(',').map((n) => `${l.id}-${+n + 1}`).join(',')}-->`);
  }
  return c;
}
function applyOverrides(c, ov) {
  for (const [key, v] of Object.entries(ov || {})) {
    let m;
    if (key === 'home') c.home = v.html;
    else if ((m = key.match(/^m:(\d):(intro|capstone)$/))) {
      const mo = c.modules.find((x) => x.n === +m[1]); if (!mo) continue;
      if (m[2] === 'intro') { mo.introHtml = v.html; if (v.title) mo.title = v.title; } else mo.capstoneHtml = v.html;
    } else if ((m = key.match(/^l:(\d\.\d)$/))) {
      const l = c.modules.flatMap((x) => x.lessons).find((x) => x.id === m[1]); if (!l) continue;
      l.html = v.html; if (v.title) l.title = v.title; if ('note' in v) l.note = v.note || undefined;
      if (Array.isArray(v.questions)) l.questions = v.questions;
    }
  }
  return c;
}
async function loadContent() {
  const [c, o] = await Promise.all([
    fetch('/content.json').then((r) => r.json()),
    fetch('/api/content', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : { overrides: {} })).catch(() => ({ overrides: {} })),
  ]);
  BASE = prepareContent(c);
  C = applyOverrides(JSON.parse(JSON.stringify(BASE)), o.overrides || {});
}

// ---------- content helpers ----------
const mod = (n) => C.modules.find((m) => m.n === +n);
const allLessons = () => C.modules.flatMap((m) => m.lessons.map((l) => ({ ...l, mod: m })));
const lessonById = (id) => allLessons().find((l) => l.id === id);
const qid = (l, i) => l.questions[i].id;
const needed = (l) => !l.req || !S.user || S.user.standard >= l.req;
const hasQs = (l) => l.questions && l.questions.length > 0;
function answeredCount(l) {
  return l.questions.filter((_, i) => (S.answers[qid(l, i)]?.t || '').trim()).length;
}
function moduleLessons(m) { return m.lessons.filter(needed); }
function moduleDone(m) { return moduleLessons(m).filter((l) => S.progress.has(l.id)).length; }

const editLink = (key) => (S.user && S.user.admin ? `<p class="editbar"><a class="btn secondary" href="#/edit/${key.replace(/:/g, '/')}">✏ Edit this page</a></p>` : '');
// ---------- digital checklist (mentor sign-offs, principal observations): see checklist.js ----------
const CK = installChecklist({ $, esc, api, S, setMain: (h, t, o) => setMain(h, t, o), mod, needed, moduleLessons, renderChrome: () => renderChrome(), getC: () => C, refresh: async () => { await loadState(); renderChrome(); } });

// ---------- module gating ----------
const isLocked = (n) => !!S.user && n > S.upto;
const subStatus = (n) => { const x = S.subs.filter((q) => q.module === n); return x.some((q) => q.status === 'passed') ? 'passed' : x.length ? x[0].status || 'pending' : null; };
function lockedView(n) {
  const m = mod(n), pm = mod(n - 1);
  const st = subStatus(n - 1);
  const latest = S.subs.find((q) => q.module === n - 1);
  const why = st === 'pending' ? `Your Module ${n - 1} submission is with your reviewer${latest ? ', <strong>' + esc(latest.reviewer) + '</strong>' : ''}. This module opens as soon as they mark it Passed.`
    : st === 'revise' ? `Your reviewer asked for changes to your Module ${n - 1} demonstration. Please revise and resubmit it. This module opens once it is marked Passed.`
    : st === 'ai' ? `Your Module ${n - 1} reflection answers need to be rewritten in your own words. Please check your email from your evaluator, redo the reflection questions and resubmit. This module opens once it is marked Passed.`
    : `To unlock it, complete Module ${n - 1} and submit your capstone demonstration. This module opens once your reviewer marks it Passed.`;
  setMain(`<p class="crumb">Module ${n}</p><h1>🔒 ${esc(m.title)}</h1><div class="notice"><strong>Module ${n} is locked.</strong> ${why}</div><p><a class="btn" href="#/c/${n - 1}">Go to the Module ${n - 1} capstone${pm ? ': ' + esc(pm.title) : ''}</a></p><p class="small">If you already completed Module ${n - 1} before this site existed, ask the program administrator to unlock this module for you.</p>`, `Module ${n} (locked)`);
}

// ---------- chrome (nav + user box) ----------
function currentRoute() { return (location.hash.replace(/^#/, '') || '/').split('?')[0]; }
function renderChrome() {
  const route = currentRoute();
  document.body.classList.toggle('ro', !!(S.user && S.user.viewer));
  const ub = $('#userbox');
  ub.innerHTML = S.user
    ? `<a class="who" href="#/me">${esc(S.user.name)}</a>${CK.headerLinks()}${S.user.admin ? '<a href="#/admin">Admin</a>' : S.user.viewer ? '<a href="#/admin">Staff view</a>' : ''}<button class="link-btn" id="signout">Sign out</button>`
    : `<a class="btn secondary" style="padding:6px 14px" href="#/signin">Sign in</a>`;
  const so = $('#signout');
  if (so) so.onclick = async () => { try { await api('/auth/logout', { method: 'POST', body: {} }); } catch { /* ignore */ } S.user = null; S.answers = {}; S.progress = new Set(); S.subs = []; S.upto = 99; S.mentor = null; S.roles = null; S.signoffs = new Map(); S.obs = new Map(); renderChrome(); location.hash = '#/'; };

  if (!C) return;
  const cur = (r) => (route === r ? ' aria-current="page"' : '');
  const curMod = route.startsWith('/m/') || route.startsWith('/c/') || route.startsWith('/k/') ? +route.split('/')[2] : route.startsWith('/l/') ? +route.split('/')[2][0] : 0;
  let h = `<a class="nav-home" href="#/"${cur('/')}>Home</a>`;
  const rolesHtml = CK.navRoles(route);
  const teacherUi = !S.user || S.user.kind === 'teacher';
  h += CK.navTop(cur);
  if (!teacherUi) h += rolesHtml; // mentors and principals see their own pages first
  if (S.user) h += '<div class="nav-h">The course</div>';
  for (const m of C.modules) {
    const total = moduleLessons(m).length, done = moduleDone(m);
    h += `<details${curMod === m.n ? ' open' : ''}><summary>${isLocked(m.n) ? '🔒 ' : ''}Module ${m.n}: ${esc(m.title)}</summary><div class="sub">`;
    h += `<a href="#/m/${m.n}"${cur('/m/' + m.n)}>Introduction</a>`;
    for (const l of m.lessons) {
      const ok = needed(l);
      h += `<a href="#/l/${l.id}"${cur('/l/' + l.id)} class="${S.progress.has(l.id) ? 'done' : ''}${ok ? '' : ' muted-item'}">${esc(l.id)} ${esc(l.title)}</a>`;
    }
    h += CK.navModuleLink(m, cur);
    h += `<a class="submit-link" href="#/c/${m.n}"${cur('/c/' + m.n)}>Capstone &amp; submit${subStatus(m.n) === 'passed' ? ' ✓' : subStatus(m.n) ? ' …' : ''}</a>`;
    h += `<div class="small" style="padding:2px 10px">${done} of ${total} lessons marked complete</div>`;
    h += `</div></details>`;
  }
  if (teacherUi) h += rolesHtml;
  $('#nav').innerHTML = h;
}

// ---------- routing ----------
const main = () => $('#main');
function setMain(html, title, opts) {
  main().innerHTML = html;
  main().classList.toggle('wide', !!(opts && opts.wide));
  document.title = (title ? title + ' | ' : '') + 'RISE Teacher Certification';
  window.scrollTo(0, 0);
  main().focus({ preventScroll: true });
  closeMenu();
}
async function route() {
  const r = currentRoute();
  renderChrome();
  let m;
  if (S.user && S.user.needsSetup && r !== '/signin') return viewSetup();
  if (CK.route(r)) return;
  if (r === '/' || r === '') return viewHome();
  if (r === '/signin') return viewSignin();
  if (r === '/me') return viewMe();
  if (r === '/password') return viewPassword();
  if (r === '/admin') return viewAdmin();
  if ((m = r.match(/^\/admin\/s\/(\d+)$/))) return viewAdminSub(+m[1]);
  if ((m = r.match(/^\/admin\/t\/(\d+)$/))) return viewAdminTeacher(+m[1]);
  if ((m = r.match(/^\/edit\/(home|m\/[1-7]\/(?:intro|capstone)|l\/\d\.\d)$/))) return viewEdit(m[1].replace(/\//g, ':').replace(/^l:/, 'l:'));
  if ((m = r.match(/^\/m\/(\d)$/))) return viewModule(+m[1]);
  if ((m = r.match(/^\/l\/(\d\.\d)$/))) return viewLesson(m[1]);
  if ((m = r.match(/^\/c\/(\d)$/))) return viewCapstone(+m[1]);
  setMain('<h1>Page not found</h1><p><a href="#/">Back to the start</a></p>');
}
window.addEventListener('hashchange', route);

function closeMenu() { document.body.classList.remove('menu-open'); $('#scrim').hidden = true; $('#menuBtn').setAttribute('aria-expanded', 'false'); }
$('#menuBtn').onclick = () => {
  const open = document.body.classList.toggle('menu-open');
  $('#scrim').hidden = !open; $('#menuBtn').setAttribute('aria-expanded', String(open));
};
$('#scrim').onclick = closeMenu;

// ---------- home ----------
function viewHome() {
  let h = '';
  if (S.user) {
    if (S.user.kind === 'teacher' && !S.user.language) h += `<div class="notice"><strong>One quick thing:</strong> please tell us the language you teach your classes in, so your video goes to an evaluator who understands it. <a href="#/me">Open your account</a></div>`;
    h += `<div class="card"><h2>Welcome back, ${esc(S.user.name.split(' ')[0])}</h2><div class="modgrid">`;
    for (const m of C.modules) {
      const total = moduleLessons(m).length, done = moduleDone(m);
      const st = subStatus(m.n), lk = isLocked(m.n);
      const stTxt = st === 'passed' ? ' · passed ✓' : st === 'revise' ? ' · did not pass' : st === 'ai' ? ' · redo reflections' : st ? ' · in review' : '';
      h += `<a class="modcard${lk ? ' locked' : ''}" href="#/m/${m.n}"><b>${lk ? '🔒 ' : ''}Module ${m.n}: ${esc(m.title)}</b><div class="meta">${lk ? `Locked until Module ${m.n - 1} is passed` : `${done} of ${total} lessons complete${stTxt}`}</div><div class="bar"><i style="width:${total ? Math.round((done / total) * 100) : 0}%"></i></div></a>`;
    }
    h += `</div></div>`;
  } else {
    h += `<div class="card"><h2>Start here</h2><p>Create a free account with your email to save your answers to the reflection questions and send your work to your reviewer. You can read every lesson without signing in.</p><p><a class="btn" href="#/signin">Sign in or create an account</a></p></div>`;
  }
  h = editLink('home') + h;
  h = CK.homeCards() + h;
  h += `<div class="prose">${C.home || ''}</div>`;
  setMain(h, 'Home');
  hookEmbeds();
}

// ---------- module intro ----------
function viewModule(n) {
  const m = mod(n);
  if (!m) return setMain('<h1>Module not found</h1>');
  if (isLocked(m.n)) return lockedView(m.n);
  let h = editLink('m:' + m.n + ':intro') + `<p class="crumb">Module ${m.n}</p><h1>${esc(m.title)}</h1><div class="prose">${m.introHtml || ''}</div>`;
  h += `<div class="card"><h2>Lessons</h2><ol style="padding-left:1.2em">`;
  for (const l of m.lessons) {
    h += `<li><a href="#/l/${l.id}">${esc(l.id)} ${esc(l.title)}</a>${S.progress.has(l.id) ? ' <span class="pill ok">complete</span>' : ''}${needed(l) ? '' : ' <span class="small">(not required for your standard)</span>'}</li>`;
  }
  h += `<li><a href="#/c/${m.n}">Capstone Demonstration &amp; submit for review</a></li></ol></div>`;
  setMain(h, `Module ${m.n}`);
  hookEmbeds();
}

// ---------- lesson ----------
let saving = { dirty: new Set(), timers: new Map(), failed: false };
function setStatus() {
  const el = $('#status');
  if (!el) return;
  if (saving.failed) { el.textContent = 'Not saved yet. Check your connection; we will keep trying.'; el.className = 'status err2'; }
  else if (saving.dirty.size) { el.textContent = 'Saving…'; el.className = 'status'; }
  else { el.textContent = 'All answers saved'; el.className = 'status'; }
}
async function flush(id) {
  const t = S.answers[id]?.t ?? '';
  try {
    await api('/answers/' + id, { method: 'PUT', body: { text: t }, keepalive: true });
    if ((S.answers[id]?.t ?? '') === t) saving.dirty.delete(id);
    saving.failed = false;
  } catch (e) { saving.failed = true; if (e.status === 401) { saving.dirty.clear(); saving.failed = false; } }
  setStatus();
}
function queueSave(id, text) {
  S.answers[id] = { t: text, u: Date.now() };
  saving.dirty.add(id); setStatus();
  clearTimeout(saving.timers.get(id));
  saving.timers.set(id, setTimeout(() => flush(id), 700));
}
setInterval(() => { for (const id of [...saving.dirty]) flush(id); }, 8000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') for (const id of [...saving.dirty]) flush(id); });
window.addEventListener('beforeunload', (e) => { if (saving.dirty.size) { e.preventDefault(); e.returnValue = ''; } });

// Display numbers for the questions, in page order (a group such as "rating + reason" counts as one).
function qNumbers(l) {
  const nums = []; let n = 0, lastG = null;
  l.questions.forEach((q, i) => {
    if (q.g) { if (q.g !== lastG) { n++; lastG = q.g; nums[i] = n; } else nums[i] = 0; }
    else { n++; lastG = null; nums[i] = n; }
  });
  return nums;
}
// The question(s) that sit at one spot in the lesson text.
function questionBlock(l, idxs, nums) {
  if (!S.user) {
    let h = '<div class="qpreview">';
    for (const i of idxs) {
      const q = l.questions[i];
      if (q.g) { if (nums[i]) h += `<div><span class="num">${nums[i]}.</span> ${esc(q.g)}</div>`; }
      else h += `<div><span class="num">${nums[i]}.</span> ${esc(q.t)}</div>`;
    }
    return h + '<div class="small"><a href="#/signin?next=/l/' + l.id + '">Sign in</a> to answer.</div></div>';
  }
  let h = '<div class="questions">';
  for (const i of idxs) {
    const q = l.questions[i];
    const id = qid(l, i);
    if (q.pre) h += `<p class="qnote">${esc(q.pre)}</p>`;
    let label, cls = 'q';
    if (q.g) {
      if (nums[i]) h += `<div class="qgroup"><span class="num">${nums[i]}.</span> ${esc(q.g)}</div>`;
      label = esc(q.t); cls = 'q sub';
    } else label = `<span class="num">${nums[i]}.</span> ${esc(q.t)}`;
    const val = S.answers[id]?.t || '';
    h += `<div class="${cls}" data-q="${id}"><label for="a-${id}">${label}</label>`;
    if (q.k === 's') {
      h += `<select id="a-${id}" data-id="${id}"><option value="">Choose…</option>${[1, 2, 3, 4, 5].map((v) => `<option${val === String(v) ? ' selected' : ''}>${v}</option>`).join('')}</select>`;
    } else {
      h += `<textarea id="a-${id}" data-id="${id}" rows="3">${esc(val)}</textarea>`;
    }
    h += '</div>';
  }
  return h + '</div>';
}
function wireQuestions() {
  document.querySelectorAll('textarea[data-id]').forEach((ta) => {
    const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 600) + 'px'; };
    grow();
    ta.addEventListener('input', () => { grow(); queueSave(ta.dataset.id, ta.value); });
    const logPaste = (text) => {
      if (!text) return;
      const id = ta.dataset.id;
      S.pasted[id] = (S.pasted[id] || 0) + 1;
      api('/paste', { method: 'POST', body: { qid: id, chars: text.length, preview: text.slice(0, 200) }, keepalive: true }).catch(() => {});
    };
    ta.addEventListener('paste', (e) => logPaste(e.clipboardData ? e.clipboardData.getData('text') : ''));
    ta.addEventListener('drop', (e) => logPaste(e.dataTransfer ? e.dataTransfer.getData('text') : ''));
  });
  document.querySelectorAll('select[data-id]').forEach((sel) => sel.addEventListener('change', () => queueSave(sel.dataset.id, sel.value)));
}

function viewLesson(id) {
  const l = lessonById(id);
  if (!l) return setMain('<h1>Lesson not found</h1>');
  const m = l.mod;
  if (isLocked(m.n)) return lockedView(m.n);
  let body = l.html || '';
  if (hasQs(l)) {
    const nums = qNumbers(l);
    const where = Object.fromEntries(l.questions.map((q, i) => [q.id, i]));
    const placed = new Set();
    body = body.replace(/<!--Q:([^>]*?)-->/g, (_, list) => {
      const is = list.split(',').map((x) => where[x.trim()]).filter((i) => i !== undefined);
      is.forEach((i) => placed.add(i));
      return is.length ? `<div class="qinline">${questionBlock(l, is, nums)}</div>` : '';
    });
    const rest = l.questions.map((_, i) => i).filter((i) => !placed.has(i));
    if (rest.length) body += `<div class="qinline">${questionBlock(l, rest, nums)}</div>`;
  }
  const list = allLessons();
  const idx = list.findIndex((x) => x.id === id);
  const prev = list[idx - 1], next = list[idx + 1];
  let h = editLink('l:' + l.id) + `<p class="crumb"><a href="#/m/${m.n}">Module ${m.n}: ${esc(m.title)}</a></p><h1>${esc(l.id)} ${esc(l.title)}</h1>`;
  if (l.note) h += `<div class="notice">${esc(l.note)}${S.user && !needed(l) ? ' <strong>Based on the standard in your profile, this lesson is not required for you.</strong>' : ''}</div>`;
  if (hasQs(l)) h += S.user
    ? '<div class="notice">Questions appear throughout this lesson, each one right after the part it asks about. Write every answer in your own words. <strong>You may not use AI</strong> to answer them. Your answers save automatically as you type.</div>'
    : `<div class="notice"><strong>Sign in to answer the questions in this lesson.</strong> They appear throughout the lesson, and your answers are saved in your account. <a href="#/signin?next=/l/${l.id}">Sign in or create an account</a>.</div>`;
  h += `<div class="prose">${body}</div>`;
  if (S.user && hasQs(l)) h += '<div id="status" class="status" role="status" aria-live="polite">All answers saved</div>';
  if (S.user) h += CK.lessonPanel(l);
  h += `<div class="pager"><span>${prev ? `<a class="btn secondary" href="#/l/${prev.id}">← ${esc(prev.id)}</a>` : `<a class="btn secondary" href="#/m/${m.n}">← Module intro</a>`}</span><span>${next && next.mod.n === m.n ? `<a class="btn" href="#/l/${next.id}">${esc(next.id)} →</a>` : `<a class="btn" href="#/c/${m.n}">Capstone →</a>`}</span></div>`;
  setMain(h, `${l.id} ${l.title}`);
  hookEmbeds();
  if (S.user && hasQs(l)) wireQuestions();
  CK.wireLessonPanel(l);
}

// ---------- capstone + submit ----------
async function viewCapstone(n) {
  const m = mod(n);
  if (S.user) { try { await loadState(); } catch { /* keep what we have */ } }
  if (!m) return setMain('<h1>Module not found</h1>');
  if (isLocked(m.n)) return lockedView(m.n);
  let h = editLink('m:' + m.n + ':capstone') + `<p class="crumb"><a href="#/m/${m.n}">Module ${m.n}: ${esc(m.title)}</a></p><h1>Capstone Demonstration</h1><div class="prose">${m.capstoneHtml || ''}</div>`;
  h += `<div class="card" id="submitCard"><h2>Submit Module ${m.n} for review</h2>${submitInner(m)}</div>`;
  setMain(h, `Module ${m.n} capstone`);
  hookEmbeds();
  wireSubmit(m);
}
function submitInner(m) {
  if (!S.user) return `<p>Please <a href="#/signin?next=/c/${m.n}">sign in</a> to submit your video and reflection answers to your reviewer.</p>`;
  const lessons = moduleLessons(m).filter(hasQs);
  const missing = lessons.filter((l) => answeredCount(l) < l.questions.length);
  const prior = S.subs.filter((s) => s.module === m.n);
  let h = '';
  if (prior.length) {
    const p = prior[0];
    h += `<div class="notice ok">You submitted this module on ${new Date(p.at).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}. Your reviewer is <strong>${esc(p.reviewer)}</strong>. Status: <strong>${p.status === 'passed' ? 'Passed' : p.status === 'revise' ? 'Did not pass. Check your email for next steps' : p.status === 'ai' ? 'Reflection answers need to be rewritten. Check your email' : 'Waiting for review'}</strong>. If you submit again, it counts as a resubmission and goes to the same reviewer.</div>`;
  }
  const open = CK.tasksOf(m).filter((l) => !S.signoffs.has(l.id));
  if (open.length) {
    h += `<div class="notice"><strong>Your mentor teacher still needs to sign off ${open.length} practice task${open.length > 1 ? 's' : ''} before you can submit this capstone:</strong> ${open.map((l) => `<a href="#/l/${l.id}">${esc(l.id)} ${esc(l.title)}</a>`).join(', ')}. ${S.mentor ? 'Use “Remind my mentor” on your <a href="#/checklist">checklist</a> if they need a nudge.' : 'Start by <a href="#/checklist">adding your mentor teacher</a>.'} </div>`;
  }
  if (!(S.obs.get(m.n) && S.obs.get(m.n).on)) h += `<div class="notice"><strong>Your principal still needs to observe your class and upload their handwritten notes before you can submit this capstone.</strong> Ask them to observe a lesson, then come back here.</div>`;
  if (lessons.length) {
    h += `<h3>Your reflection answers</h3><table><thead><tr><th>Lesson</th><th>Answered</th></tr></thead><tbody>`;
    for (const l of lessons) {
      const a = answeredCount(l), t = l.questions.length;
      h += `<tr><td><a href="#/l/${l.id}">${esc(l.id)} ${esc(l.title)}</a></td><td>${a === t ? `<span class="pill ok">${a} of ${t}</span>` : `<span class="pill warn">${a} of ${t}</span>`}</td></tr>`;
    }
    h += `</tbody></table>`;
    if (missing.length) h += `<div class="notice">Please finish every reflection answer before you submit. Your reviewer receives your answers with your video.</div>`;
  }
  h += `<form id="subForm" novalidate>
  <label for="video">Link to your recorded lesson</label>
  <input type="url" id="video" placeholder="https://" required>
  <p class="small">Upload your video to Google Drive or YouTube, set sharing so that anyone with the link can view it, and paste the link here.</p>
  <label for="well">What do you think went well in your lesson?</label><textarea id="well" required></textarea>
  <label for="change">If you taught this lesson again, what would you change?</label><textarea id="change" required></textarea>
  <label for="fb">What feedback would you like from your reviewer?</label><textarea id="fb" required></textarea>
  <p id="subErr" class="err" role="alert" hidden></p>
  <p style="margin-top:20px"><button class="btn" id="subBtn" type="submit"${missing.length || open.length ? ' disabled' : ''}>${prior.length ? 'Resubmit to my reviewer' : 'Send to my reviewer'}</button></p></form>`;
  return h;
}
function wireSubmit(m) {
  const f = $('#subForm');
  if (!f) return;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const err = $('#subErr'); err.hidden = true;
    const btn = $('#subBtn'); btn.disabled = true; btn.textContent = 'Sending…';
    try {
      const r = await api('/submit', { method: 'POST', body: { module: m.n, videoLink: $('#video').value, wentWell: $('#well').value, wouldChange: $('#change').value, feedbackRequest: $('#fb').value } });
      await loadState(); renderChrome();
      $('#submitCard').innerHTML = `<h2>Submitted</h2><div class="notice ok">Your Module ${m.n} ${r.resubmission ? 'resubmission' : 'submission'} was sent to your reviewer, <strong>${esc(r.reviewer)}</strong>. They will watch your video, read your reflection answers, and send you their evaluation.</div>${r.emailSent ? '' : '<div class="notice">Your work is saved. The email to your reviewer did not go out immediately, so the system will keep retrying automatically.</div>'}<p><a class="btn secondary" href="#/m/${m.n}">Back to Module ${m.n}</a></p>`;
    } catch (ex) {
      err.textContent = ex.message; err.hidden = false; btn.disabled = false; btn.textContent = 'Send to my reviewer';
      if (ex.data && ex.data.missing) renderChrome();
    }
  };
}

// ---------- sign in ----------
function viewSignin() {
  const q = new URLSearchParams((location.hash.split('?')[1] || ''));
  const next = q.get('next') || '/';
  if (S.user) { location.hash = '#' + next; return; }
  setMain(`<div class="auth"><h1>Sign in</h1><div class="card" id="authCard"></div><p class="small">The first time you sign in, we email you a one-time code to confirm your email address. After that you can create a password, so you will not need another email.</p></div>`, 'Sign in');
  const card = $('#authCard');
  let email = '', exists = null, invite = null;
  const emailStep = () => {
    card.innerHTML = `<form id="f1" novalidate><label for="em" style="margin-top:0">Your email address</label><input id="em" type="email" autocomplete="email" inputmode="email" required value="${esc(email)}"><p class="err" id="e1" role="alert" hidden></p><p style="margin:18px 0 0"><button class="btn" type="submit">Continue</button></p></form>`;
    $('#em').focus();
    $('#f1').onsubmit = async (e) => {
      e.preventDefault(); email = $('#em').value.trim().toLowerCase(); const er = $('#e1'); er.hidden = true;
      try { const d = await api('/auth/start', { method: 'POST', body: { email } }); exists = d.exists; invite = d.invite || null; if (exists && d.hasPassword) passwordStep(); else if (exists || invite === 'principal') sendCode({}); else if (invite === 'mentor') mentorStep(); else detailsStep(); }
      catch (ex) { er.textContent = ex.message; er.hidden = false; }
    };
  };
  const detailsStep = (v = {}) => {
    card.innerHTML = `<form id="f2" novalidate><p style="margin-top:0">It looks like this is your first visit. Tell us a little about you. You only need to do this once.</p>
    <label for="nm">Your name</label><input id="nm" type="text" autocomplete="name" required value="${esc(v.name || '')}">
    <label for="cp">Your campus</label><select id="cp" required><option value="">Choose…</option>${CAMPUSES.map((c) => `<option${v.campus === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
    <label for="sd">Highest standard you teach</label><select id="sd" required><option value="">Choose…</option>${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((s) => `<option${String(v.standard) === String(s) ? ' selected' : ''}>${s}</option>`).join('')}</select>
    <p class="small">This decides which lessons are required for you. Lesson 4.4 is for standards 4 to 12, and lesson 6.5 is for standards 6 to 12.</p>
    <label for="lg">Language you teach your classes in</label><select id="lg" required><option value="">Choose…</option>${LANGUAGES.map((c) => `<option${v.language === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
    <p class="small">We use this to send your video to an evaluator who can understand your lesson.</p>
    <p class="err" id="e2" role="alert" hidden></p>
    <p style="margin:18px 0 0" class="row"><button class="btn" type="submit">Email me a code</button><button class="btn secondary" type="button" id="bk">Back</button></p></form>`;
    $('#nm').focus();
    $('#bk').onclick = emailStep;
    $('#f2').onsubmit = (e) => { e.preventDefault(); sendCode({ name: $('#nm').value, campus: $('#cp').value, standard: $('#sd').value, language: $('#lg').value }, 'e2'); };
  };
  const mentorStep = () => {
    card.innerHTML = `<form id="f4" novalidate><p style="margin-top:0">A teacher named <strong>${esc(email)}</strong> as their mentor teacher. Enter your name to create your account. You will use it to sign off their practice tasks.</p>
    <label for="nm4">Your name</label><input id="nm4" type="text" autocomplete="name" required>
    <label class="check" style="font-weight:400"><input type="checkbox" id="enr"> I am also taking the RISE certification myself</label>
    <div id="enrBox" hidden><label for="cp4">Your campus</label><select id="cp4"><option value="">Choose…</option>${CAMPUSES.map((c) => `<option>${esc(c)}</option>`).join('')}</select>
    <label for="sd4">Highest standard you teach</label><select id="sd4"><option value="">Choose…</option>${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((v) => `<option>${v}</option>`).join('')}</select></div>
    <p class="err" id="e4" role="alert" hidden></p>
    <p style="margin:18px 0 0" class="row"><button class="btn" type="submit">Email me a code</button><button class="btn secondary" type="button" id="bk4">Back</button></p></form>`;
    $('#nm4').focus();
    $('#enr').onchange = () => { $('#enrBox').hidden = !$('#enr').checked; };
    $('#bk4').onclick = emailStep;
    $('#f4').onsubmit = (e) => {
      e.preventDefault();
      const extra = { name: $('#nm4').value };
      if ($('#enr').checked) { extra.campus = $('#cp4').value; extra.standard = $('#sd4').value; }
      sendCode(extra, 'e4');
    };
  };
  const passwordStep = () => {
    card.innerHTML = `<form id="fp" novalidate><p style="margin-top:0">Welcome back. Enter the password for <strong>${esc(email)}</strong>.</p>
    <label for="pw" style="margin-top:0">Password</label><input id="pw" type="password" autocomplete="current-password" required>
    <p class="err" id="ep" role="alert" hidden></p>
    <p style="margin:18px 0 0" class="row"><button class="btn" type="submit">Sign in</button><button class="btn secondary" type="button" id="bkp">Use a different email</button></p>
    <p class="small" style="margin-top:14px">Forgot your password, or want a fresh start? <button class="link-btn" type="button" id="mc">Email me a code instead</button>. Once you are in, you can choose a new password on your account page.</p></form>`;
    $('#pw').focus();
    $('#bkp').onclick = emailStep;
    $('#mc').onclick = () => sendCode({});
    $('#fp').onsubmit = async (e) => {
      e.preventDefault(); const er = $('#ep'); er.hidden = true;
      try { await api('/auth/password', { method: 'POST', body: { email, password: $('#pw').value } }); await loadState(); renderChrome(); location.hash = '#' + landing(next); }
      catch (ex) { er.textContent = ex.message; er.hidden = false; }
    };
  };
  const landing = (nx) => (nx !== '/' ? nx : S.user && S.user.kind === 'principal' ? '/principal' : S.user && S.user.kind === 'mentor' ? '/mentor' : nx);
  const sendCode = async (extra, errId) => {
    try {
      const d = await api('/auth/code', { method: 'POST', body: { email, ...extra } });
      codeStep(d.devCode);
    } catch (ex) {
      if (errId) { const er = $('#' + errId); er.textContent = ex.message; er.hidden = false; } else { emailStep(); const er = $('#e1'); er.textContent = ex.message; er.hidden = false; }
    }
  };
  const codeStep = (dev) => {
    card.innerHTML = `<form id="f3" novalidate><p style="margin-top:0">We sent a 6-digit code to <strong>${esc(email)}</strong>. It can take a minute to arrive; check your spam folder too.</p>${dev ? `<div class="notice">Test mode: your code is <strong>${esc(dev)}</strong></div>` : ''}
    <label for="cd" style="margin-top:0">Enter your code</label><input id="cd" class="codebox" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required>
    <p class="err" id="e3" role="alert" hidden></p>
    <p style="margin:18px 0 0" class="row"><button class="btn" type="submit">Sign in</button><button class="btn secondary" type="button" id="bk3">Use a different email</button></p></form>`;
    $('#cd').focus();
    $('#bk3').onclick = emailStep;
    $('#f3').onsubmit = async (e) => {
      e.preventDefault(); const er = $('#e3'); er.hidden = true;
      try { await api('/auth/verify', { method: 'POST', body: { email, code: $('#cd').value } }); await loadState(); renderChrome(); location.hash = S.user && !S.user.hasPassword && !S.user.needsSetup ? '#/password?next=' + encodeURIComponent(landing(next)) : '#' + landing(next); }
      catch (ex) { er.textContent = ex.message; er.hidden = false; }
    };
  };
  emailStep();
}

// ---------- first sign-in setup (teachers imported from the old tracking sheet) ----------
function viewSetup() {
  const u = S.user;
  const h = `<h1>Welcome back, ${esc(u.name)}</h1><div class="card"><p>Your progress from the earlier RISE program is already here. Before you continue, please confirm two things. They decide which lessons are required for you and which evaluator reviews your videos.</p><form id="sf" novalidate>
  <label for="sc">Campus</label><select id="sc">${CAMPUSES.map((c) => `<option${u.campus === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
  <label for="ss">Highest standard you teach</label><select id="ss" required><option value="">Choose…</option>${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((s) => `<option>${s}</option>`).join('')}</select>
  <p class="small">Lesson 4.4 is for standards 4 to 12, and lesson 6.5 is for standards 6 to 12.</p>
  <label for="sl">Language you teach your classes in</label><select id="sl" required><option value="">Choose…</option>${LANGUAGES.map((c) => `<option${u.language === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
  <p class="err" id="se" role="alert" hidden></p>
  <p style="margin-top:18px"><button class="btn" type="submit">Save and continue</button></p></form></div>`;
  setMain(h, 'Confirm your details');
  $('#sf').onsubmit = async (e) => {
    e.preventDefault(); $('#se').hidden = true;
    if (!$('#ss').value || !$('#sl').value) { $('#se').textContent = 'Please choose both your standard and your language.'; $('#se').hidden = false; return; }
    try { const d = await api('/me', { method: 'PATCH', body: { name: u.name, campus: $('#sc').value, standard: $('#ss').value, language: $('#sl').value } }); S.user = { ...S.user, ...d.user }; renderChrome(); if (!S.user.hasPassword) location.hash = '#/password'; else route(); }
    catch (ex) { $('#se').textContent = ex.message; $('#se').hidden = false; }
  };
}

// ---------- password ----------
function viewPassword() {
  if (!S.user) { location.hash = '#/signin'; return; }
  const q = new URLSearchParams((location.hash.split('?')[1] || ''));
  const next = q.get('next') || '/';
  setMain(`<div class="auth"><h1>Create a password</h1><div class="card"><p style="margin-top:0">Your email address is confirmed. Create a password and next time you can sign in with it, with no email to wait for. This is optional.</p>
  <form id="pwf" novalidate><label for="np1" style="margin-top:0">New password (at least 8 characters)</label><input id="np1" type="password" autocomplete="new-password" required>
  <label for="np2">Type it again</label><input id="np2" type="password" autocomplete="new-password" required>
  <p class="err" id="pwe" role="alert" hidden></p>
  <p style="margin:18px 0 0" class="row"><button class="btn" type="submit">Save password</button><button class="btn secondary" type="button" id="skp">Skip for now</button></p>
  <p class="small">If you skip, we will email you a code next time you sign in.</p></form></div></div>`, 'Create a password');
  const go = () => { location.hash = '#' + (S.user.kind === 'principal' && next === '/' ? '/principal' : S.user.kind === 'mentor' && next === '/' ? '/mentor' : next); };
  $('#skp').onclick = go;
  $('#pwf').onsubmit = async (e) => {
    e.preventDefault(); const er = $('#pwe'); er.hidden = true;
    if ($('#np1').value !== $('#np2').value) { er.textContent = 'The two passwords do not match.'; er.hidden = false; return; }
    try { await api('/account/password', { method: 'POST', body: { password: $('#np1').value } }); S.user.hasPassword = true; go(); }
    catch (ex) { er.textContent = ex.message; er.hidden = false; }
  };
}

// ---------- profile ----------
function viewMe() {
  if (!S.user) { location.hash = '#/signin?next=/me'; return; }
  const u = S.user;
  let h = `<h1>Your account</h1><div class="card"><h2>Profile</h2><form id="pf" novalidate>
  <label for="pn" style="margin-top:0">Name</label><input id="pn" type="text" value="${esc(u.name)}">
  <label>Email</label><input type="email" value="${esc(u.email)}" disabled>
  <label for="pc">Campus</label><select id="pc">${CAMPUSES.map((c) => `<option${u.campus === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
  <label for="ps">Highest standard you teach</label><select id="ps">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((s) => `<option${u.standard === s ? ' selected' : ''}>${s}</option>`).join('')}</select>
  ${u.kind !== 'teacher' ? '<label class="check" style="font-weight:400"><input type="checkbox" id="penr"> I am also taking the RISE certification myself</label><p class="small">Leave this unticked if you only use this account as a mentor teacher or principal. Choose your real campus and standard above if you tick it.</p>' : ''}
  <label for="pl">Language you teach your classes in</label><select id="pl"><option value=""${u.language ? '' : ' selected'}>Choose…</option>${LANGUAGES.map((c) => `<option${u.language === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
  <p class="err" id="pe" role="alert" hidden></p><p id="po" class="small" hidden>Saved.</p>
  <p style="margin-top:18px"><button class="btn" type="submit">Save changes</button></p></form></div>`;
  h += `<div class="card"><h2>Password</h2><p style="margin-top:0">${u.hasPassword ? 'You sign in with your email and password. You can change it below, or remove it and go back to emailed codes.' : 'You sign in with an emailed code. Create a password if you would rather not wait for an email each time.'}</p>
  <form id="wf" novalidate>${u.hasPassword ? '<label for="wc" style="margin-top:0">Current password</label><input id="wc" type="password" autocomplete="current-password"><p class="small">Leave this blank if you signed in with an emailed code in the last 15 minutes.</p>' : ''}
  <label for="w1"${u.hasPassword ? '' : ' style="margin-top:0"'}>${u.hasPassword ? 'New password' : 'Password'} (at least 8 characters)</label><input id="w1" type="password" autocomplete="new-password">
  <label for="w2">Type it again</label><input id="w2" type="password" autocomplete="new-password">
  <p class="err" id="we" role="alert" hidden></p><p id="wo" class="small" hidden></p>
  <p style="margin-top:18px" class="row"><button class="btn" type="submit">${u.hasPassword ? 'Change password' : 'Create password'}</button>${u.hasPassword ? '<button class="btn secondary" type="button" id="wrm">Remove password</button>' : ''}</p></form></div>`;
  if (u.kind === 'teacher') h += CK.mentorBox();
  h += `<div class="card"><h2>Your submissions</h2>`;
  if (!S.subs.length) h += `<p>You have not submitted anything yet.</p>`;
  else h += `<table><thead><tr><th>Module</th><th>Date</th><th>Reviewer</th></tr></thead><tbody>${S.subs.map((s) => `<tr><td>Module ${s.module}${s.resubmission ? ' (resubmission)' : ''}</td><td>${new Date(s.at).toLocaleDateString('en-US')}</td><td>${esc(s.reviewer)}</td></tr>`).join('')}</tbody></table>`;
  h += `</div>`;
  setMain(h, 'Your account');
  if (u.kind === 'teacher') CK.wireMentorBox();
  const pwCall = async (body, okMsg) => {
    const er = $('#we'), ok = $('#wo'); er.hidden = true; ok.hidden = true;
    try { const d = await api('/account/password', { method: 'POST', body }); S.user.hasPassword = d.hasPassword; ok.textContent = okMsg; ok.hidden = false; setTimeout(viewMe, 900); }
    catch (ex) { er.textContent = ex.message; er.hidden = false; }
  };
  $('#wf').onsubmit = (e) => {
    e.preventDefault();
    if ($('#w1').value !== $('#w2').value) { const er = $('#we'); er.textContent = 'The two passwords do not match.'; er.hidden = false; return; }
    pwCall({ password: $('#w1').value, current: $('#wc') ? $('#wc').value : undefined }, 'Password saved.');
  };
  if ($('#wrm')) $('#wrm').onclick = () => { if (confirm('Remove your password? You will sign in with an emailed code again.')) pwCall({ remove: true, current: $('#wc') ? $('#wc').value : undefined }, 'Password removed.'); };
  $('#pf').onsubmit = async (e) => {
    e.preventDefault(); $('#pe').hidden = true; $('#po').hidden = true;
    try { const d = await api('/me', { method: 'PATCH', body: { name: $('#pn').value, campus: $('#pc').value, standard: $('#ps').value, language: $('#pl').value, enroll: !!($('#penr') && $('#penr').checked) } }); S.user = { ...S.user, ...d.user }; renderChrome(); $('#po').hidden = false; }
    catch (ex) { $('#pe').textContent = ex.message; $('#pe').hidden = false; }
  };
}

// ---------- admin ----------
const ST = { pending: 'Pending', passed: 'Passed', revise: 'Did not pass', ai: 'AI used' };
const stPill = (st) => `<span class="pill ${st === 'passed' ? 'ok' : st === 'revise' ? 'bad' : st === 'ai' ? 'ai' : 'warn'}">${esc(ST[st] || st)}</span>`;
const fmtD = (ms) => ms ? new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
const fmtDay = (ms) => ms ? new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
function embedUrl(link) {
  let u; try { u = new URL(link); } catch { return null; }
  const h = u.hostname.replace(/^www\./, '').replace(/^m\./, ''); let m;
  if (h === 'youtu.be') { m = u.pathname.match(/^\/([\w-]{6,})/); if (m) return 'https://www.youtube-nocookie.com/embed/' + m[1]; }
  if (h === 'youtube.com' || h === 'youtube-nocookie.com') {
    if (u.searchParams.get('v')) return 'https://www.youtube-nocookie.com/embed/' + u.searchParams.get('v').replace(/[^\w-]/g, '');
    m = u.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{6,})/); if (m) return 'https://www.youtube-nocookie.com/embed/' + m[1];
  }
  if (h === 'drive.google.com') { m = u.pathname.match(/\/file\/d\/([\w-]+)/) || (u.searchParams.get('id') ? [0, u.searchParams.get('id')] : null); if (m) return 'https://drive.google.com/file/d/' + m[1] + '/preview'; }
  if (h === 'vimeo.com') { m = u.pathname.match(/^\/(\d+)/); if (m) return 'https://player.vimeo.com/video/' + m[1]; }
  return null;
}
const AD = { tab: 'subs', data: null, f: { reviewer: '', module: '', status: '', q: '' } };

async function viewAdmin() {
  if (!S.user || !(S.user.admin || S.user.viewer)) { setMain('<h1>Not available</h1>'); return; }
  setMain('<h1>Admin</h1><p class="loading">Loading…</p>', 'Admin');
  try { AD.data = await api('/admin/overview'); } catch (ex) { setMain(`<h1>Admin</h1><p class="err">${esc(ex.message)}</p>`); return; }
  drawAdmin();
}
function drawAdmin() {
  const d = AD.data, f = AD.f;
  const tab = (id, label) => `<button class="tab${AD.tab === id ? ' on' : ''}" data-tab="${id}">${label}</button>`;
  const pend = d.submissions.filter((x) => x.review_status === 'pending').length;
  const cnt = (st) => d.submissions.filter((x) => x.review_status === st).length;
  const langs = {}; for (const t of d.teachers) { const l = t.language || 'not chosen'; langs[l] = (langs[l] || 0) + 1; }
  const tile = (n, t, c) => `<div class="tile ${c}"><div class="n">${n}</div><div>${t}</div></div>`;
  let h = `<h1>Admin</h1><div class="tiles">${tile(pend, 'waiting for a review', 'warn')}${tile(cnt('passed'), 'passed', 'ok')}${tile(cnt('revise'), 'did not pass', 'bad')}${tile(cnt('ai'), 'flagged for AI', 'ai')}${tile(d.users, 'teachers signed up', '')}</div><p class="small">Teachers by language: ${Object.entries(langs).map(([k, v]) => `${esc(k)} ${v}`).join(' · ')}</p>
<div class="tabs">${tab('subs', 'Submissions')}${tab('teachers', 'Teacher progress')}${tab('reviewers', 'Reviewers')}${tab('principals', 'Principals')}<a class="csv" href="/api/admin/export.csv">Download CSV</a></div>`;
  if (AD.tab === 'subs') h += adminSubs(d, f);
  else if (AD.tab === 'teachers') h += adminTeachers(d);
  else if (AD.tab === 'principals') h += '<div id="prbox"><p class="loading">Loading…</p></div>';
  else h += adminReviewers();
  setMain(h, 'Admin');
  if (AD.tab === 'reviewers') loadReviewers();
  if (AD.tab === 'principals') CK.loadPrincipals($('#prbox'));
  document.querySelectorAll('[data-tab]').forEach((b) => b.onclick = () => { AD.tab = b.dataset.tab; drawAdmin(); });
  document.querySelectorAll('[data-f]').forEach((el) => el.onchange = el.oninput = () => { f[el.dataset.f] = el.value; const pos = el.selectionStart; drawAdmin(); const n = document.querySelector(`[data-f="${el.dataset.f}"]`); if (n && el.tagName === 'INPUT') { n.focus(); try { n.setSelectionRange(pos, pos); } catch { /* ignore */ } } });
  document.querySelectorAll('[data-resend]').forEach((b) => b.onclick = async () => { b.textContent = '…'; try { const r = await api('/admin/resend/' + b.dataset.resend, { method: 'POST', body: {} }); b.textContent = r.ok ? 'sent' : 'failed'; } catch { b.textContent = 'failed'; } });
  document.querySelectorAll('[data-reassign]').forEach((el) => el.onchange = () => doReassign(el.dataset.reassign, el.value, el.dataset.cur, async (ok) => { if (ok) { AD.data = await api('/admin/overview'); } drawAdmin(); }));
  document.querySelectorAll('[data-unlock]').forEach((el) => el.onchange = async () => {
    if (!el.value) return;
    if (!confirm(`Unlock Modules 1 through ${el.value} for ${el.dataset.name}?`)) { drawAdmin(); return; }
    try { await api('/admin/unlock/' + el.dataset.unlock, { method: 'POST', body: { upto: +el.value } }); AD.data = await api('/admin/overview'); drawAdmin(); } catch (ex) { alert(ex.message); }
  });
  document.querySelectorAll('[data-quick]').forEach((el) => el.onchange = async () => {
    const [id] = el.dataset.quick.split(':');
    try { await api('/admin/status/' + id, { method: 'POST', body: { status: el.value } }); const x = AD.data.submissions.find((y) => String(y.id) === id); if (x) x.review_status = el.value; drawAdmin(); } catch (ex) { alert(ex.message); }
  });
}
const reassignSel = (id, cur) => `<select data-reassign="${id}" data-cur="${esc(cur)}" aria-label="Reassign to another reviewer"><option value="">Reassign…</option>${AD.data.activeReviewers.filter((n) => n !== cur).map((n) => `<option>${esc(n)}</option>`).join('')}</select>`;
async function doReassign(id, to, cur, after) {
  if (!to) return;
  if (!confirm(`Reassign this submission from ${cur} to ${to}?\n\n${to} will be emailed the submission, and the status goes back to Pending.`)) { after(false); return; }
  try { const r = await api('/admin/reassign/' + id, { method: 'POST', body: { reviewer: to } }); if (!r.emailSent) alert(`Reassigned to ${to}, but the email did not send yet. It will retry automatically, or use Resend.`); after(true); } catch (ex) { alert(ex.message); after(false); }
}
function evalHtml(ev, s) {
  if (s.review_status === 'pending') return `<p>Not evaluated yet. It is with <strong>${esc(s.reviewer_name)}</strong>.</p>`;
  const when = s.reviewed_at ? ' on ' + fmtD(s.reviewed_at) : '';
  let h = `<p>${stPill(s.review_status)} by <strong>${esc(s.reviewer_name)}</strong>${when}${ev.sentAt ? ` · result email sent ${fmtD(ev.sentAt)}` : ''}</p>`;
  if (!ev.recorded) return h + '<p class="small">This result came from the earlier tracking sheet, so there is no rubric record or written comment on file here.</p>';
  if (ev.rubric) {
    const li = (x) => `<li>${x.on ? '<span class="pill ok">✓</span>' : '<span class="pill warn">–</span>'} ${esc(x.t)}</li>`;
    h += `<h3>Rubric: required</h3><ul class="so-list">${ev.rubric.req.map(li).join('')}</ul>${ev.rubric.opt.length ? `<h3>Rubric: at least ${ev.rubric.optMin} of these</h3><ul class="so-list">${ev.rubric.opt.map(li).join('')}</ul>` : ''}`;
  }
  return h + `<h3>What the evaluator wrote to the teacher</h3>${ev.comment ? `<div class="adq-a">${esc(ev.comment).replace(/\n/g, '<br>')}</div>` : '<p class="small">No written comment.</p>'}`;
}
async function viewAdminTeacher(id) {
  if (!S.user || !(S.user.admin || S.user.viewer)) { setMain('<h1>Not available</h1>'); return; }
  setMain('<p class="loading">Loading…</p>', 'Teacher');
  try {
    const d = await api('/admin/teacher/' + id), t = d.teacher;
    let h = `<p><a href="#/admin">← Admin</a></p><h1>${esc(t.name)}</h1><p>${esc(t.email)} · ${esc(t.campus)} · highest standard ${t.standard} · language ${esc(t.language || 'not set')}<br>Mentor: ${t.mentor ? esc(t.mentor) : 'none yet'} · open through Module ${t.unlocked}<br><a href="#/principal/t/${t.id}">Mentor sign-offs and principal observations</a></p><h2>Every submission</h2>`;
    if (!d.submissions.length) h += '<p>No capstone submissions yet.</p>';
    else h += `<div style="overflow:auto"><table><thead><tr><th>Module</th><th>Submitted</th><th>Evaluator</th><th>Result</th><th></th></tr></thead><tbody>${d.submissions.map((x) => `<tr><td>Module ${x.module}${x.is_resubmission ? ' (re)' : ''}</td><td>${fmtDay(x.created_at)}</td><td>${esc(x.reviewer_name)}</td><td>${stPill(x.review_status)}${x.reviewed_at ? '<br><span class="small">' + fmtDay(x.reviewed_at) + '</span>' : ''}</td><td><a href="#/admin/s/${x.id}">Open video, evaluation and answers</a></td></tr>`).join('')}</tbody></table></div>`;
    setMain(h, t.name);
  } catch (ex) { setMain(`<p><a href="#/admin">← Back</a></p><p class="err">${esc(ex.message)}</p>`); }
}
function adminSubs(d, f) {
  const names = [...new Set(d.submissions.map((x) => x.reviewer_name))].sort();
  const q = f.q.trim().toLowerCase();
  const rows = d.submissions.filter((x) => (!f.reviewer || x.reviewer_name === f.reviewer) && (!f.module || String(x.module) === f.module) && (!f.status || x.review_status === f.status) && (!q || (x.name + ' ' + x.email).toLowerCase().includes(q)));
  const sel = (key, label, opts) => `<select data-f="${key}" aria-label="${label}"><option value="">${label}</option>${opts.map(([v, t]) => `<option value="${esc(v)}"${f[key] === String(v) ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  let h = `<div class="filters">${sel('reviewer', 'All reviewers', names.map((n) => [n, n]))}${sel('module', 'All modules', d.modules.map((m) => [m.n, 'Module ' + m.n]))}${sel('status', 'All statuses', Object.entries(ST))}<input data-f="q" type="search" placeholder="Search teacher" value="${esc(f.q)}"></div>`;
  if (!rows.length) return h + '<p>No submissions match.</p>';
  h += '<div style="overflow:auto"><table><thead><tr><th>#</th><th>Teacher</th><th>Campus</th><th>Lang</th><th>Module</th><th>Reviewer</th><th>Submitted</th><th>Status</th><th>Pasted</th><th>Email</th></tr></thead><tbody>';
  for (const x of rows) {
    h += `<tr><td><a href="#/admin/s/${x.id}">${x.id}</a></td><td><a href="#/admin/s/${x.id}">${esc(x.name)}</a><br><span class="small">${esc(x.email)}</span></td><td>${esc(x.campus)}</td><td>${esc(x.language || 'English')}</td><td>${x.module}${x.is_resubmission ? ' (re)' : ''}</td><td>${esc(x.reviewer_name)}<br>${reassignSel(x.id, x.reviewer_name)}</td><td>${fmtD(x.created_at)}</td>
<td>${stPill(x.review_status)}<br><select data-quick="${x.id}:s" aria-label="Change status">${Object.entries(ST).map(([v, t]) => `<option value="${v}"${x.review_status === v ? ' selected' : ''}>${t}</option>`).join('')}</select>${x.reviewed_at ? `<br><span class="small">${fmtDay(x.reviewed_at)}</span>` : ''}</td>
<td>${x.paste_count || ''}</td><td>${x.email_sent ? '<span class="pill ok">sent</span>' : `<span class="pill warn">not sent (${x.email_attempts})</span> <button class="link-btn" data-resend="${x.id}">resend</button>`}</td></tr>`;
  }
  return h + '</tbody></table></div>';
}
function adminTeachers(d) {
  const cell = (m, t) => {
    if (m.sub) return `<a href="#/admin/s/${m.sub.id}" class="cell ${m.sub.status}">${m.sub.status === 'passed' ? 'Passed' : m.sub.status === 'revise' ? 'Revise' : m.sub.status === 'ai' ? 'AI' : 'In review'}</a>`;
    if (m.n > t.unlocked) return '<span class="cell none" title="Locked">🔒</span>';
    if (m.done === 0) return '<span class="cell none">–</span>';
    return `<span class="cell prog">${m.done}/${m.total}</span>`;
  };
  let h = `<p class="small">Each box shows lessons marked complete (done/total). Once a teacher submits, it shows the review status. Click it to open the submission. A 🔒 means the module is still locked for that teacher: modules open when the previous capstone is marked Passed, or you can unlock them by hand.</p><div style="overflow:auto"><table><thead><tr><th>Teacher</th><th>Campus</th>${d.modules.map((m) => `<th title="${esc(m.title)}">M${m.n}</th>`).join('')}<th>Last active</th><th>Unlock</th></tr></thead><tbody>`;
  for (const t of d.teachers) {
    h += `<tr><td><a href="#/admin/t/${t.id}">${esc(t.name)}</a><br><span class="small">${esc(t.email)} · std ${t.standard}<br>Mentor: ${t.mentor ? esc(t.mentor) : 'none yet'}</span></td><td>${esc(t.campus)}<br><span class="small">${esc(t.language || 'language not set')}</span></td>${t.modules.map((m) => `<td>${cell(m, t)}</td>`).join('')}<td>${t.last ? fmtDay(t.last) : '<span class="small">never</span>'}</td><td><select data-unlock="${t.id}" data-name="${esc(t.name)}" aria-label="Unlock modules"><option value="">Unlock…</option>${d.modules.map((m) => `<option value="${m.n}">Through Module ${m.n}</option>`).join('')}</select>${t.manual > 1 ? `<br><span class="small">manual: through M${t.manual}</span>` : ''}</td></tr>`;
  }
  return h + '</tbody></table></div>';
}
function adminReviewers() { return '<div id="revbox"><p class="loading">Loading…</p></div>'; }
async function loadReviewers(data) {
  const box = $('#revbox'); if (!box) return;
  let d = data;
  if (!d) { try { d = await api('/admin/reviewers'); } catch (ex) { box.innerHTML = `<p class="err">${esc(ex.message)}</p>`; return; } }
  const rs = d.reviewers, act = rs.filter((r) => r.active);
  const ni = act.findIndex((r) => r.id === d.nextId);
  const order = ni < 0 ? act : [...act.slice(ni), ...act.slice(0, ni)];
  let h = `<p><strong>Next submissions go to:</strong> ${order.map((r, i) => i === 0 ? `<span class="pill ok">${esc(r.name)}</span>` : esc(r.name)).join(' → ')} → (back to ${esc(order[0] ? order[0].name : '')})</p>
<p class="small"><strong>How videos are assigned:</strong> Hindi videos go to reviewers who speak Hindi. English videos go to whichever English-speaking reviewer has had the fewest new videos in the last ${d.loadDays} days, so a reviewer who also gets Hindi videos gets fewer English ones and everyone's total stays about even. Tamil and other languages go to whoever is next in the rotation. "Make next" sends the next fitting video to that person.</p>
<p class="small">Teachers resubmitting a module always go back to the reviewer they had before, as long as that reviewer is still in the rotation. Taking someone out of the rotation does not move submissions they already have; use Reassign on the Submissions tab for that.</p>
<div style="overflow:auto"><table><thead><tr><th>Order</th><th>Reviewer</th><th>Rotation</th><th>Languages</th><th>Last ${d.loadDays} days (new)</th><th>Pending</th><th>Passed</th><th>Revise</th><th>AI</th><th>Total</th><th></th></tr></thead><tbody>`;
  rs.forEach((r, i) => {
    const isNext = r.id === d.nextId;
    h += `<tr class="${r.active ? '' : 'out'}"><td><button class="link-btn" data-mv="${r.id}:up" ${i === 0 ? 'disabled' : ''} aria-label="Move up">▲</button> <button class="link-btn" data-mv="${r.id}:down" ${i === rs.length - 1 ? 'disabled' : ''} aria-label="Move down">▼</button></td>
<td><strong>${esc(r.name)}</strong><br><span class="small">${esc(r.email)}</span></td>
<td>${r.active ? (isNext ? '<span class="pill ok">Next up</span>' : '<span class="pill ok">In rotation</span>') : '<span class="pill warn">Out</span>'}</td>
<td>${esc(r.languages.split(',').join(', '))}</td><td><strong>${r.recent.hindi + r.recent.english + r.recent.other}</strong> <span class="small">(${r.recent.hindi} Hindi, ${r.recent.english} English${r.recent.other ? ', ' + r.recent.other + ' other' : ''})</span></td><td>${r.pending}</td><td>${r.passed}</td><td>${r.revise}</td><td>${r.ai || 0}</td><td>${r.total}</td>
<td>${r.active && !isNext ? `<button class="link-btn" data-next="${r.id}">Make next</button> · ` : ''}<button class="link-btn" data-toggle="${r.id}" data-active="${r.active ? 1 : 0}" data-pending="${r.pending}" data-name="${esc(r.name)}">${r.active ? 'Remove from rotation' : 'Add back'}</button> · <button class="link-btn" data-edit="${r.id}" data-name="${esc(r.name)}" data-email="${esc(r.email)}">Edit</button> · <button class="link-btn" data-lang="${r.id}" data-cur="${esc(r.languages)}" data-name="${esc(r.name)}">Languages</button></td></tr>`;
  });
  h += `</tbody></table></div>
<h3>Add a reviewer</h3><form id="addRev" class="filters"><input name="name" placeholder="Name" required maxlength="60"><input name="email" type="email" placeholder="Email address" required><button class="tab on" type="submit">Add to the end of the rotation</button></form><p id="revErr" class="err"></p>`;
  box.innerHTML = h;
  const run = async (path, body) => { try { loadReviewers(await api(path, { method: 'POST', body })); } catch (ex) { alert(ex.message); } };
  box.querySelectorAll('[data-mv]').forEach((b) => b.onclick = () => { const [id, dir] = b.dataset.mv.split(':'); run(`/admin/reviewers/${id}/move`, { dir }); });
  box.querySelectorAll('[data-next]').forEach((b) => b.onclick = () => run('/admin/reviewers/next', { id: +b.dataset.next }));
  box.querySelectorAll('[data-toggle]').forEach((b) => b.onclick = () => {
    const on = b.dataset.active === '1';
    if (on && !confirm(`Take ${b.dataset.name} out of the rotation? They will get no new submissions.` + (+b.dataset.pending ? `\n\nThey still have ${b.dataset.pending} pending submission(s), which stay with them unless you reassign them.` : ''))) return;
    run('/admin/reviewers/' + b.dataset.toggle, { active: !on });
  });
  box.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => {
    const name = prompt('Name:', b.dataset.name); if (name === null) return;
    const email = prompt('Email address:', b.dataset.email); if (email === null) return;
    run('/admin/reviewers/' + b.dataset.edit, { name, email });
  });
  box.querySelectorAll('[data-lang]').forEach((b) => b.onclick = () => {
    const v = prompt(`Languages ${b.dataset.name} can evaluate, separated by commas (${LANGUAGES.join(', ')}):`, b.dataset.cur.split(',').join(', ')); if (v === null) return;
    run('/admin/reviewers/' + b.dataset.lang, { languages: v.split(',').map((x) => x.trim()).filter(Boolean).map((x) => x[0].toUpperCase() + x.slice(1).toLowerCase()) });
  });
  $('#addRev').onsubmit = async (e) => { e.preventDefault(); const f = e.target; try { const nd = await api('/admin/reviewers', { method: 'POST', body: { name: f.name.value, email: f.email.value } }); AD.data = await api('/admin/overview'); loadReviewers(nd); } catch (ex) { $('#revErr').textContent = ex.message; } };
}
async function viewAdminSub(id) {
  if (!S.user || !(S.user.admin || S.user.viewer)) { setMain('<h1>Not available</h1>'); return; }
  if (!AD.data) { try { AD.data = await api('/admin/overview'); } catch { /* ignore */ } }
  setMain('<p class="loading">Loading…</p>', 'Submission');
  try {
    const d = await api('/admin/submission/' + id);
    const s = d.submission;
    let h = `<p><a href="#/admin">← All submissions</a></p><h1>${esc(s.name)}: Module ${s.module}${s.is_resubmission ? ' (resubmission)' : ''}</h1>
<p>${esc(s.email)} · ${esc(s.campus)} · highest standard ${s.standard}<br>Submitted ${fmtD(s.created_at)} · Reviewer: <strong>${esc(s.reviewer_name)}</strong> (${esc(s.reviewer_email)})<br>Reassign: ${reassignSel(s.id, s.reviewer_name)}<br>Status: ${stPill(s.review_status)}${s.reviewed_at ? ' on ' + fmtD(s.reviewed_at) : ''}
 <select id="stSel" aria-label="Change status">${Object.entries(ST).map(([v, t]) => `<option value="${v}"${s.review_status === v ? ' selected' : ''}>${t}</option>`).join('')}</select></p>
<p><strong>Video:</strong> <a href="${esc(s.video_link)}" target="_blank" rel="noopener">${esc(s.video_link)}</a> · <a href="#/admin/t/${s.uid}">All of ${esc(s.name)}'s submissions</a></p>${embedUrl(s.video_link) ? `<div class="vidbox"><iframe src="${esc(embedUrl(s.video_link))}" allow="fullscreen; picture-in-picture" allowfullscreen title="Capstone video"></iframe></div>` : '<p class="small">This link cannot play on the page. Use the link above.</p>'}
<h2>Evaluation</h2>${evalHtml(d.evaluation, s)}
<h3>About the lesson</h3><p><strong>What went well:</strong><br>${esc(s.went_well).replace(/\n/g, '<br>')}</p><p><strong>What they would change:</strong><br>${esc(s.would_change).replace(/\n/g, '<br>')}</p><p><strong>Feedback requested:</strong><br>${esc(s.feedback_req).replace(/\n/g, '<br>')}</p>`;
    if (d.history.length > 1) h += `<p class="small"><strong>All submissions for this module:</strong> ${d.history.map((x) => `<a href="#/admin/s/${x.id}">#${x.id} (${fmtDay(x.created_at)}, ${esc(ST[x.review_status])})</a>`).join(' · ')}</p>`;
    h += `<h2>Reflection answers${s.paste_count ? ` <span class="pill warn">${s.paste_count} with pasted text</span>` : ''}</h2>`;
    if (!d.lessons.length) h += '<p>This module has no reflection questions.</p>';
    for (const l of d.lessons) {
      h += `<h3>${esc(l.id)} ${esc(l.title)}</h3>`;
      l.items.forEach((it, i) => {
        h += `<div class="adq"><div class="adq-q">${i + 1}. ${esc(it.q)}</div><div class="adq-a${it.pastes ? ' pasted' : ''}">${esc(it.a).replace(/\n/g, '<br>')}</div>${it.pastes ? `<div class="small">⚠ Pasted ${it.pastes}×, about ${it.pasteChars} characters${it.pasteSample ? '. Began: “' + esc(it.pasteSample) + '”' : ''}</div>` : ''}</div>`;
      });
    }
    setMain(h, 'Submission ' + id);
    document.querySelectorAll('[data-reassign]').forEach((el) => el.onchange = () => doReassign(el.dataset.reassign, el.value, el.dataset.cur, async () => { AD.data = await api('/admin/overview'); viewAdminSub(id); }));
    $('#stSel').onchange = async (e) => { try { await api('/admin/status/' + id, { method: 'POST', body: { status: e.target.value } }); viewAdminSub(id); } catch (ex) { alert(ex.message); } };
  } catch (ex) { setMain(`<p><a href="#/admin">← Back</a></p><p class="err">${esc(ex.message)}</p>`); }
}


// ---------- page editor (admin) ----------
const keyRoute = (key) => (key === 'home' ? '#/edit/home' : '#/edit/' + key.replace(/:/g, '/'));
function editInfo(key, from) {
  const cc = from || C;
  const modOf = (n) => cc.modules.find((x) => x.n === +n);
  let m;
  if (key === 'home') return { label: 'Home page', html: cc.home || '', back: '#/' };
  if ((m = key.match(/^m:(\d):(intro|capstone)$/))) {
    const mo = modOf(m[1]);
    return m[2] === 'intro'
      ? { label: `Module ${m[1]} introduction`, html: mo.introHtml || '', title: mo.title, back: `#/m/${m[1]}` }
      : { label: `Module ${m[1]} capstone page`, html: mo.capstoneHtml || '', back: `#/c/${m[1]}` };
  }
  m = key.match(/^l:(\d\.\d)$/);
  const l = cc.modules.flatMap((x) => x.lessons).find((x) => x.id === m[1]);
  return { label: `Lesson ${l.id}`, html: l.html || '', title: l.title, note: l.note || '', questions: l.questions || [], lid: l.id, back: `#/l/${l.id}` };
}
const qeHtml = (q) => `<div class="qedit" contenteditable="false" data-id="${esc(q.id)}">
<div class="qe-head"><b>Reflection question</b><span class="qe-btns"><button type="button" data-act="up" title="Move up">▲</button><button type="button" data-act="down" title="Move down">▼</button><button type="button" data-act="del" title="Delete this question">Delete</button></span></div>
<label>Question<textarea class="qe-t" rows="2">${esc(q.t || '')}</textarea></label>
<details${q.g || q.pre || q.k ? ' open' : ''}><summary>More options</summary>
<label>Heading shared by a run of sub-questions (optional)<input class="qe-g" value="${esc(q.g || '')}"></label>
<label>Note shown above the question (optional)<textarea class="qe-pre" rows="2">${esc(q.pre || '')}</textarea></label>
<label>Answer type<select class="qe-k"><option value="">Written answer</option><option value="s"${q.k === 's' ? ' selected' : ''}>Rating from 1 to 5</option></select></label></details></div>`;
function toEditorHtml(html, questions, appendRest) {
  const byId = Object.fromEntries(questions.map((q) => [q.id, q]));
  const placed = new Set();
  let out = html.replace(/<!--Q:([^>]*?)-->/g, (_, list) => list.split(',').map((x) => x.trim()).filter((id) => byId[id] && !placed.has(id)).map((id) => { placed.add(id); return qeHtml(byId[id]); }).join(''));
  if (appendRest) out += questions.filter((q) => !placed.has(q.id)).map(qeHtml).join('');
  return out;
}
function readEditor(root) {
  const live = [...root.querySelectorAll('.qedit')];
  const clone = root.cloneNode(true);
  const cl = [...clone.querySelectorAll('.qedit')];
  const questions = live.map((el, i) => {
    const q = { id: el.dataset.id, t: el.querySelector('.qe-t').value.trim() };
    const g = el.querySelector('.qe-g').value.trim(), pre = el.querySelector('.qe-pre').value.trim();
    if (g) q.g = g;
    if (pre) q.pre = pre;
    if (el.querySelector('.qe-k').value === 's') q.k = 's';
    cl[i].replaceWith(document.createComment('Q:' + q.id));
    return q;
  });
  clone.removeAttribute('contenteditable'); clone.removeAttribute('id'); clone.removeAttribute('class');
  let html = clone.innerHTML;
  for (let prev = ''; prev !== html;) { prev = html; html = html.replace(/(<!--Q:[^>]*?)-->\s*<!--Q:/g, '$1,'); }
  return { html: html.trim(), questions };
}
async function viewEdit(key) {
  if (!S.user || !S.user.admin) { setMain('<h1>Not available</h1>'); return; }
  const info = editInfo(key);
  const isLesson = key.startsWith('l:');
  const tool = (cmd, label, title, extra = '') => `<button type="button" data-cmd="${cmd}" ${extra} title="${title}">${label}</button>`;
  setMain(`<p><a href="${info.back}">← Back to the page without saving</a></p><h1>Editing: ${esc(info.label)}</h1>
${info.title != null ? `<label class="edl">Title<input id="edTitle" value="${esc(info.title)}" maxlength="160"></label>` : ''}
${isLesson ? `<label class="edl">Notice shown at the top of the lesson (optional)<textarea id="edNote" rows="2">${esc(info.note)}</textarea></label>` : ''}
<div class="edtool" id="edTool">
${tool('bold', '<b>B</b>', 'Bold')}${tool('italic', '<i>I</i>', 'Italic')}${tool('h3', 'Heading', 'Turn the paragraph into a heading')}${tool('p', 'Paragraph', 'Turn into a normal paragraph')}${tool('ul', '• List', 'Bulleted list')}${tool('ol', '1. List', 'Numbered list')}${tool('link', 'Link', 'Add a link to the selected text')}${tool('unlink', 'Unlink', 'Remove link')}${tool('image', 'Image', 'Insert an image from a web address')}${tool('video', 'YouTube video', 'Insert a YouTube video')}${tool('undo', '↶', 'Undo')}${tool('redo', '↷', 'Redo')}
${isLesson ? tool('question', '＋ Reflection question', 'Add a question after the paragraph you are in', 'class="addq"') : ''}${tool('source', '&lt;/&gt; HTML', 'Edit the page source')}
</div>
<div id="ed" class="prose edarea" contenteditable="true" spellcheck="true"></div>
<textarea id="edSrc" class="edsrc" hidden spellcheck="false"></textarea>
<div class="edfoot"><button class="btn" id="edSave">Save changes</button> <a class="btn secondary" href="${info.back}">Cancel</a>
 <span class="edmore"><select id="edHist" aria-label="Earlier versions"><option value="">Earlier versions…</option></select> <button class="link-btn" id="edRevert">Remove all my edits to this page</button></span></div>
<p id="edErr" class="err" role="alert" hidden></p>
<p class="small">${isLesson ? 'Reflection questions appear as boxes inside the text. Use ▲ ▼ on a box to move it to another spot, Delete to remove it, and "＋ Reflection question" to add one. Teachers\' answers stay saved even if a question is moved or edited. ' : ''}Saved changes go live right away for everyone. Every save is kept so you can go back to an earlier version.</p>`, 'Edit ' + info.label);
  const ed = $('#ed'), src = $('#edSrc');
  let srcMode = false, qSnap = info.questions || [];
  try { document.execCommand('defaultParagraphSeparator', false, 'p'); document.execCommand('styleWithCSS', false, false); } catch { /* ignore */ }
  ed.innerHTML = toEditorHtml(info.html, info.questions || [], true);

  const topBlock = () => {
    const sel = getSelection();
    let n = sel && sel.anchorNode;
    while (n && n.parentNode !== ed) n = n.parentNode;
    return n && ed.contains(n) ? n : null;
  };
  const ytId = (u) => { const m = String(u).match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([\w-]{11})/); return m ? m[1] : (/^[\w-]{11}$/.test(u.trim()) ? u.trim() : null); };
  const fixUrl = (u) => (/^(https?:|mailto:|#|\/)/i.test(u) ? u : 'https://' + u);
  function run(cmd) {
    ed.focus();
    switch (cmd) {
      case 'bold': case 'italic': case 'undo': case 'redo': document.execCommand(cmd); break;
      case 'h3': document.execCommand('formatBlock', false, 'h3'); break;
      case 'p': document.execCommand('formatBlock', false, 'p'); break;
      case 'ul': document.execCommand('insertUnorderedList'); break;
      case 'ol': document.execCommand('insertOrderedList'); break;
      case 'unlink': document.execCommand('unlink'); break;
      case 'link': { const u = prompt('Web address for the link (for example https://example.com):'); if (u) document.execCommand('createLink', false, fixUrl(u.trim())); break; }
      case 'image': { const u = prompt('Web address of the image (it must start with https://):'); if (u) document.execCommand('insertImage', false, fixUrl(u.trim())); break; }
      case 'video': {
        const id = ytId(prompt('Paste the YouTube link:') || '');
        if (id) document.execCommand('insertHTML', false, `<iframe src="https://www.youtube-nocookie.com/embed/${id}" title="Lesson video" loading="lazy" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe><p><br></p>`);
        else if (id === null) alert('That does not look like a YouTube link.');
        break;
      }
      case 'question': {
        const id = `${info.lid}-x${Math.random().toString(36).slice(2, 7)}`;
        const tmp = document.createElement('div'); tmp.innerHTML = qeHtml({ id, t: '' });
        const el = tmp.firstElementChild, b = topBlock();
        if (b) b.after(el); else ed.append(el);
        el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.querySelector('.qe-t').focus();
        break;
      }
      case 'source': toggleSource(); break;
    }
  }
  function toggleSource() {
    srcMode = !srcMode;
    if (srcMode) {
      const r = readEditor(ed); qSnap = r.questions; src.value = r.html;
      ed.hidden = true; src.hidden = false;
      $('#edTool').classList.add('srcmode');
      $('#edTool').querySelectorAll('button:not([data-cmd="source"])').forEach((b) => { b.disabled = true; });
    } else {
      ed.innerHTML = toEditorHtml(src.value, qSnap, false);
      ed.hidden = false; src.hidden = true;
      $('#edTool').classList.remove('srcmode');
      $('#edTool').querySelectorAll('button').forEach((b) => { b.disabled = false; });
    }
  }
  $('#edTool').addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
  $('#edTool').addEventListener('click', (e) => { const b = e.target.closest('button[data-cmd]'); if (b && !b.disabled) run(b.dataset.cmd); });
  ed.addEventListener('click', (e) => {
    const b = e.target.closest('.qe-btns button'); if (!b) return;
    const el = b.closest('.qedit');
    if (b.dataset.act === 'up' && el.previousElementSibling) el.previousElementSibling.before(el);
    else if (b.dataset.act === 'down' && el.nextElementSibling) el.nextElementSibling.after(el);
    else if (b.dataset.act === 'del' && confirm('Delete this question? Teachers\' earlier answers to it stay on file, but it will no longer be asked.')) el.remove();
    if (b.dataset.act !== 'del') el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });
  // keep stray pasted formatting out: paste as plain text unless it is already clean
  ed.addEventListener('paste', (e) => {
    if (e.target.closest && e.target.closest('.qedit')) return;
    const t = e.clipboardData && e.clipboardData.getData('text/plain');
    if (t != null) { e.preventDefault(); document.execCommand('insertText', false, t); }
  });

  // history
  const showVersion = (v) => {
    const from = v || null;
    const base = editInfo(key, BASE);
    const val = from || { html: base.html, title: base.title, note: base.note, questions: base.questions };
    if ($('#edTitle')) $('#edTitle').value = val.title != null ? val.title : (base.title || '');
    if ($('#edNote')) $('#edNote').value = val.note || '';
    if (srcMode) toggleSource();
    ed.innerHTML = toEditorHtml(val.html || '', val.questions || [], true);
  };
  try {
    const h = await api('/admin/content-history?key=' + encodeURIComponent(key));
    $('#edHist').innerHTML = '<option value="">Earlier versions…</option>' + h.versions.map((v) => `<option value="${v.id}">${esc(fmtD(v.saved_at))}${v.original ? ' (back to original)' : ''}</option>`).join('');
  } catch { /* ignore */ }
  $('#edHist').onchange = async (e) => {
    if (!e.target.value) return;
    if (!confirm('Load that version into the editor? Nothing changes for teachers until you press Save.')) { e.target.value = ''; return; }
    try { const r = await api('/admin/content-version/' + e.target.value); showVersion(r.value); } catch (ex) { alert(ex.message); }
    e.target.value = '';
  };
  $('#edRevert').onclick = async () => {
    if (!confirm('Remove ALL edits to this page and go back to the original text? (The saved versions stay in the history list.)')) return;
    try { await api('/admin/content-revert', { method: 'POST', body: { key } }); await loadContent(); renderChrome(); location.hash = info.back; } catch (ex) { alert(ex.message); }
  };
  $('#edSave').onclick = async () => {
    const err = $('#edErr'); err.hidden = true;
    if (srcMode) toggleSource();
    const r = readEditor(ed);
    if (r.questions.some((q) => !q.t)) { err.textContent = 'Every reflection question needs some text. Fill in or delete the empty one.'; err.hidden = false; return; }
    const btn = $('#edSave'); btn.disabled = true; btn.textContent = 'Saving…';
    try {
      await api('/admin/content', { method: 'POST', body: { key, html: r.html, title: $('#edTitle') ? $('#edTitle').value : undefined, note: $('#edNote') ? $('#edNote').value : undefined, questions: isLesson ? r.questions : undefined } });
      await loadContent(); renderChrome();
      location.hash = info.back;
    } catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; btn.textContent = 'Save changes'; }
  };
}

function hookEmbeds() { /* embeds are plain iframes written at build time */ }

// ---------- start ----------
(async () => {
  try {
    await Promise.all([loadContent(), loadState()]);
  } catch (e) {
    setMain('<h1>We could not load the course</h1><p>Please check your connection and reload the page.</p>');
    return;
  }
  route();
})();
