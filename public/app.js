// RISE Teacher Certification - front end (no framework, no build step)
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CAMPUSES = ['Tamil Nadu', 'Bihar', 'Other'];

let C = null; // course content (public/content.json)
const S = { user: null, answers: {}, pasted: {}, progress: new Set(), subs: [] };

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
    S.progress = new Set(d.progress); S.subs = d.submissions || [];
  } catch { S.user = null; S.answers = {}; S.pasted = {}; S.progress = new Set(); S.subs = []; }
}

// ---------- content helpers ----------
const mod = (n) => C.modules.find((m) => m.n === +n);
const allLessons = () => C.modules.flatMap((m) => m.lessons.map((l) => ({ ...l, mod: m })));
const lessonById = (id) => allLessons().find((l) => l.id === id);
const qid = (l, i) => `${l.id}-${i + 1}`;
const needed = (l) => !l.req || !S.user || S.user.standard >= l.req;
const hasQs = (l) => l.questions && l.questions.length > 0;
function answeredCount(l) {
  return l.questions.filter((_, i) => (S.answers[qid(l, i)]?.t || '').trim()).length;
}
function moduleLessons(m) { return m.lessons.filter(needed); }
function moduleDone(m) { return moduleLessons(m).filter((l) => S.progress.has(l.id)).length; }

// ---------- chrome (nav + user box) ----------
function currentRoute() { return (location.hash.replace(/^#/, '') || '/').split('?')[0]; }
function renderChrome() {
  const route = currentRoute();
  const ub = $('#userbox');
  ub.innerHTML = S.user
    ? `<a class="who" href="#/me">${esc(S.user.name)}</a>${S.user.admin ? '<a href="#/admin">Admin</a>' : ''}<button class="link-btn" id="signout">Sign out</button>`
    : `<a class="btn secondary" style="padding:6px 14px" href="#/signin">Sign in</a>`;
  const so = $('#signout');
  if (so) so.onclick = async () => { try { await api('/auth/logout', { method: 'POST', body: {} }); } catch { /* ignore */ } S.user = null; S.answers = {}; S.progress = new Set(); S.subs = []; renderChrome(); location.hash = '#/'; };

  if (!C) return;
  const cur = (r) => (route === r ? ' aria-current="page"' : '');
  const curMod = route.startsWith('/m/') ? +route.split('/')[2] : route.startsWith('/c/') ? +route.split('/')[2] : route.startsWith('/l/') ? +route.split('/')[2][0] : 0;
  let h = `<a class="nav-home" href="#/"${cur('/')}>Home</a>`;
  for (const m of C.modules) {
    const total = moduleLessons(m).length, done = moduleDone(m);
    h += `<details${curMod === m.n ? ' open' : ''}><summary>Module ${m.n}: ${esc(m.title)}</summary><div class="sub">`;
    h += `<a href="#/m/${m.n}"${cur('/m/' + m.n)}>Introduction</a>`;
    for (const l of m.lessons) {
      const ok = needed(l);
      h += `<a href="#/l/${l.id}"${cur('/l/' + l.id)} class="${S.progress.has(l.id) ? 'done' : ''}${ok ? '' : ' muted-item'}">${esc(l.id)} ${esc(l.title)}</a>`;
    }
    h += `<a class="submit-link" href="#/c/${m.n}"${cur('/c/' + m.n)}>Capstone &amp; submit${S.subs.some((s) => s.module === m.n) ? ' ✓' : ''}</a>`;
    h += `<div class="small" style="padding:2px 10px">${done} of ${total} lessons marked complete</div>`;
    h += `</div></details>`;
  }
  $('#nav').innerHTML = h;
}

// ---------- routing ----------
const main = () => $('#main');
function setMain(html, title) {
  main().innerHTML = html;
  document.title = (title ? title + ' | ' : '') + 'RISE Teacher Certification';
  window.scrollTo(0, 0);
  main().focus({ preventScroll: true });
  closeMenu();
}
async function route() {
  const r = currentRoute();
  renderChrome();
  let m;
  if (r === '/' || r === '') return viewHome();
  if (r === '/signin') return viewSignin();
  if (r === '/me') return viewMe();
  if (r === '/admin') return viewAdmin();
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
    h += `<div class="card"><h2>Welcome back, ${esc(S.user.name.split(' ')[0])}</h2><div class="modgrid">`;
    for (const m of C.modules) {
      const total = moduleLessons(m).length, done = moduleDone(m);
      const sub = S.subs.find((s) => s.module === m.n);
      h += `<a class="modcard" href="#/m/${m.n}"><b>Module ${m.n}: ${esc(m.title)}</b><div class="meta">${done} of ${total} lessons complete${sub ? ' · submitted for review' : ''}</div><div class="bar"><i style="width:${total ? Math.round((done / total) * 100) : 0}%"></i></div></a>`;
    }
    h += `</div></div>`;
  } else {
    h += `<div class="card"><h2>Start here</h2><p>Create a free account with your email to save your answers to the reflection questions and send your work to your reviewer. You can read every lesson without signing in.</p><p><a class="btn" href="#/signin">Sign in or create an account</a></p></div>`;
  }
  h += `<div class="prose">${C.home || ''}</div>`;
  setMain(h, 'Home');
  hookEmbeds();
}

// ---------- module intro ----------
function viewModule(n) {
  const m = mod(n);
  if (!m) return setMain('<h1>Module not found</h1>');
  let h = `<p class="crumb">Module ${m.n}</p><h1>${esc(m.title)}</h1><div class="prose">${m.introHtml || ''}</div>`;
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
  let body = l.html || '';
  if (hasQs(l)) {
    const nums = qNumbers(l);
    body = body.replace(/<!--Q:([\d,]+)-->/g, (_, list) => `<div class="qinline">${questionBlock(l, list.split(',').map(Number), nums)}</div>`);
  }
  const list = allLessons();
  const idx = list.findIndex((x) => x.id === id);
  const prev = list[idx - 1], next = list[idx + 1];
  let h = `<p class="crumb"><a href="#/m/${m.n}">Module ${m.n}: ${esc(m.title)}</a></p><h1>${esc(l.id)} ${esc(l.title)}</h1>`;
  if (l.note) h += `<div class="notice">${esc(l.note)}${S.user && !needed(l) ? ' <strong>Based on the standard in your profile, this lesson is not required for you.</strong>' : ''}</div>`;
  if (hasQs(l)) h += S.user
    ? '<div class="notice">Questions appear throughout this lesson, each one right after the part it asks about. Write every answer in your own words. <strong>You may not use AI</strong> to answer them. Your answers save automatically as you type.</div>'
    : `<div class="notice"><strong>Sign in to answer the questions in this lesson.</strong> They appear throughout the lesson, and your answers are saved in your account. <a href="#/signin?next=/l/${l.id}">Sign in or create an account</a>.</div>`;
  h += `<div class="prose">${body}</div>`;
  if (S.user && hasQs(l)) h += '<div id="status" class="status" role="status" aria-live="polite">All answers saved</div>';
  if (S.user) h += `<label class="check"><input type="checkbox" id="doneBox"${S.progress.has(id) ? ' checked' : ''}> I have finished this lesson, including its practice task</label>`;
  h += `<div class="pager"><span>${prev ? `<a class="btn secondary" href="#/l/${prev.id}">← ${esc(prev.id)}</a>` : `<a class="btn secondary" href="#/m/${m.n}">← Module intro</a>`}</span><span>${next && next.mod.n === m.n ? `<a class="btn" href="#/l/${next.id}">${esc(next.id)} →</a>` : `<a class="btn" href="#/c/${m.n}">Capstone →</a>`}</span></div>`;
  setMain(h, `${l.id} ${l.title}`);
  hookEmbeds();
  if (S.user && hasQs(l)) wireQuestions();
  const box = $('#doneBox');
  if (box) box.onchange = async () => {
    try { await api('/progress/' + id, { method: 'PUT', body: { done: box.checked } }); box.checked ? S.progress.add(id) : S.progress.delete(id); renderChrome(); }
    catch (e) { box.checked = !box.checked; alert(e.message); }
  };
}

// ---------- capstone + submit ----------
function viewCapstone(n) {
  const m = mod(n);
  if (!m) return setMain('<h1>Module not found</h1>');
  let h = `<p class="crumb"><a href="#/m/${m.n}">Module ${m.n}: ${esc(m.title)}</a></p><h1>Capstone Demonstration</h1><div class="prose">${m.capstoneHtml || ''}</div>`;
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
    h += `<div class="notice ok">You submitted this module on ${new Date(p.at).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}. Your reviewer is <strong>${esc(p.reviewer)}</strong>. If you submit again, it counts as a resubmission and goes to the same reviewer.</div>`;
  }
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
  <p style="margin-top:20px"><button class="btn" id="subBtn" type="submit"${missing.length ? ' disabled' : ''}>${prior.length ? 'Resubmit to my reviewer' : 'Send to my reviewer'}</button></p></form>`;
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
  setMain(`<div class="auth"><h1>Sign in</h1><div class="card" id="authCard"></div><p class="small">We email you a one-time code, so there is no password to remember.</p></div>`, 'Sign in');
  const card = $('#authCard');
  let email = '', exists = null;
  const emailStep = () => {
    card.innerHTML = `<form id="f1" novalidate><label for="em" style="margin-top:0">Your email address</label><input id="em" type="email" autocomplete="email" inputmode="email" required value="${esc(email)}"><p class="err" id="e1" role="alert" hidden></p><p style="margin:18px 0 0"><button class="btn" type="submit">Continue</button></p></form>`;
    $('#em').focus();
    $('#f1').onsubmit = async (e) => {
      e.preventDefault(); email = $('#em').value.trim().toLowerCase(); const er = $('#e1'); er.hidden = true;
      try { const d = await api('/auth/start', { method: 'POST', body: { email } }); exists = d.exists; exists ? sendCode({}) : detailsStep(); }
      catch (ex) { er.textContent = ex.message; er.hidden = false; }
    };
  };
  const detailsStep = (v = {}) => {
    card.innerHTML = `<form id="f2" novalidate><p style="margin-top:0">It looks like this is your first visit. Tell us a little about you. You only need to do this once.</p>
    <label for="nm">Your name</label><input id="nm" type="text" autocomplete="name" required value="${esc(v.name || '')}">
    <label for="cp">Your campus</label><select id="cp" required><option value="">Choose…</option>${CAMPUSES.map((c) => `<option${v.campus === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
    <label for="sd">Highest standard you teach</label><select id="sd" required><option value="">Choose…</option>${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((s) => `<option${String(v.standard) === String(s) ? ' selected' : ''}>${s}</option>`).join('')}</select>
    <p class="small">This decides which lessons are required for you. Lesson 4.4 is for standards 4 to 12, and lesson 6.5 is for standards 6 to 12.</p>
    <p class="err" id="e2" role="alert" hidden></p>
    <p style="margin:18px 0 0" class="row"><button class="btn" type="submit">Email me a code</button><button class="btn secondary" type="button" id="bk">Back</button></p></form>`;
    $('#nm').focus();
    $('#bk').onclick = emailStep;
    $('#f2').onsubmit = (e) => { e.preventDefault(); sendCode({ name: $('#nm').value, campus: $('#cp').value, standard: $('#sd').value }, 'e2'); };
  };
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
      try { await api('/auth/verify', { method: 'POST', body: { email, code: $('#cd').value } }); await loadState(); renderChrome(); location.hash = '#' + next; }
      catch (ex) { er.textContent = ex.message; er.hidden = false; }
    };
  };
  emailStep();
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
  <p class="err" id="pe" role="alert" hidden></p><p id="po" class="small" hidden>Saved.</p>
  <p style="margin-top:18px"><button class="btn" type="submit">Save changes</button></p></form></div>`;
  h += `<div class="card"><h2>Your submissions</h2>`;
  if (!S.subs.length) h += `<p>You have not submitted anything yet.</p>`;
  else h += `<table><thead><tr><th>Module</th><th>Date</th><th>Reviewer</th></tr></thead><tbody>${S.subs.map((s) => `<tr><td>Module ${s.module}${s.resubmission ? ' (resubmission)' : ''}</td><td>${new Date(s.at).toLocaleDateString('en-US')}</td><td>${esc(s.reviewer)}</td></tr>`).join('')}</tbody></table>`;
  h += `</div>`;
  setMain(h, 'Your account');
  $('#pf').onsubmit = async (e) => {
    e.preventDefault(); $('#pe').hidden = true; $('#po').hidden = true;
    try { const d = await api('/me', { method: 'PATCH', body: { name: $('#pn').value, campus: $('#pc').value, standard: $('#ps').value } }); S.user = d.user; renderChrome(); $('#po').hidden = false; }
    catch (ex) { $('#pe').textContent = ex.message; $('#pe').hidden = false; }
  };
}

// ---------- admin ----------
async function viewAdmin() {
  if (!S.user || !S.user.admin) { setMain('<h1>Not available</h1>'); return; }
  setMain('<h1>Submissions</h1><p class="loading">Loading…</p>', 'Admin');
  try {
    const d = await api('/admin/overview');
    let h = `<h1>Submissions</h1><p>${d.users} teachers have signed up. ${d.submissions.length} submissions.</p><div style="overflow:auto"><table><thead><tr><th>#</th><th>Teacher</th><th>Campus</th><th>Module</th><th>Reviewer</th><th>Date</th><th>Pasted</th><th>Email</th></tr></thead><tbody>`;
    for (const s of d.submissions) {
      h += `<tr><td>${s.id}</td><td>${esc(s.name)}<br><span class="small">${esc(s.email)}</span></td><td>${esc(s.campus)}</td><td>${s.module}${s.is_resubmission ? ' (re)' : ''}</td><td>${esc(s.reviewer_name)}</td><td>${new Date(s.created_at).toLocaleString('en-US')}</td><td>${s.paste_count}</td><td>${s.email_sent ? '<span class="pill ok">sent</span>' : `<span class="pill warn">not sent (${s.email_attempts})</span> <button class="link-btn" data-resend="${s.id}">resend</button>`}</td></tr>`;
    }
    setMain(h + '</tbody></table></div>', 'Admin');
    document.querySelectorAll('[data-resend]').forEach((b) => b.onclick = async () => { b.textContent = '…'; try { const r = await api('/admin/resend/' + b.dataset.resend, { method: 'POST', body: {} }); b.textContent = r.ok ? 'sent' : 'failed'; } catch { b.textContent = 'failed'; } });
  } catch (ex) { setMain(`<h1>Submissions</h1><p class="err">${esc(ex.message)}</p>`); }
}

function hookEmbeds() { /* embeds are plain iframes written at build time */ }

// ---------- start ----------
(async () => {
  try {
    const [c] = await Promise.all([fetch('/content.json').then((r) => r.json()), loadState()]);
    C = c;
  } catch (e) {
    setMain('<h1>We could not load the course</h1><p>Please check your connection and reload the page.</p>');
    return;
  }
  route();
})();
