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
  document.body.classList.toggle('reviewing', r.startsWith('/review/'));
  if ((m = r.match(/^\/review\/([a-f0-9]{32})$/))) return viewReview(m[1]);
  if (r === '/' || r === '') return viewHome();
  if (r === '/signin') return viewSignin();
  if (r === '/me') return viewMe();
  if (r === '/admin') return viewAdmin();
  if ((m = r.match(/^\/admin\/s\/(\d+)$/))) return viewAdminSub(+m[1]);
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
const ST = { pending: 'Pending', passed: 'Passed', revise: 'Needs revision' };
const stPill = (st) => `<span class="pill ${st === 'passed' ? 'ok' : st === 'revise' ? 'bad' : 'warn'}">${esc(ST[st] || st)}</span>`;
const fmtD = (ms) => ms ? new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
const fmtDay = (ms) => ms ? new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
const AD = { tab: 'subs', data: null, f: { reviewer: '', module: '', status: '', q: '' } };

async function viewAdmin() {
  if (!S.user || !S.user.admin) { setMain('<h1>Not available</h1>'); return; }
  setMain('<h1>Admin</h1><p class="loading">Loading…</p>', 'Admin');
  try { AD.data = await api('/admin/overview'); } catch (ex) { setMain(`<h1>Admin</h1><p class="err">${esc(ex.message)}</p>`); return; }
  drawAdmin();
}
function drawAdmin() {
  const d = AD.data, f = AD.f;
  const tab = (id, label) => `<button class="tab${AD.tab === id ? ' on' : ''}" data-tab="${id}">${label}</button>`;
  const pend = d.submissions.filter((x) => x.review_status === 'pending').length;
  let h = `<h1>Admin</h1><p>${d.users} teachers signed up · ${d.submissions.length} submissions · ${pend} awaiting review</p>
<div class="tabs">${tab('subs', 'Submissions')}${tab('teachers', 'Teacher progress')}${tab('reviewers', 'Reviewers')}<a class="csv" href="/api/admin/export.csv">Download CSV</a></div>`;
  if (AD.tab === 'subs') h += adminSubs(d, f);
  else if (AD.tab === 'teachers') h += adminTeachers(d);
  else h += adminReviewers();
  setMain(h, 'Admin');
  if (AD.tab === 'reviewers') loadReviewers();
  document.querySelectorAll('[data-tab]').forEach((b) => b.onclick = () => { AD.tab = b.dataset.tab; drawAdmin(); });
  document.querySelectorAll('[data-f]').forEach((el) => el.onchange = el.oninput = () => { f[el.dataset.f] = el.value; const pos = el.selectionStart; drawAdmin(); const n = document.querySelector(`[data-f="${el.dataset.f}"]`); if (n && el.tagName === 'INPUT') { n.focus(); try { n.setSelectionRange(pos, pos); } catch { /* ignore */ } } });
  document.querySelectorAll('[data-resend]').forEach((b) => b.onclick = async () => { b.textContent = '…'; try { const r = await api('/admin/resend/' + b.dataset.resend, { method: 'POST', body: {} }); b.textContent = r.ok ? 'sent' : 'failed'; } catch { b.textContent = 'failed'; } });
  document.querySelectorAll('[data-reassign]').forEach((el) => el.onchange = () => doReassign(el.dataset.reassign, el.value, el.dataset.cur, async (ok) => { if (ok) { AD.data = await api('/admin/overview'); } drawAdmin(); }));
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
function adminSubs(d, f) {
  const names = [...new Set(d.submissions.map((x) => x.reviewer_name))].sort();
  const q = f.q.trim().toLowerCase();
  const rows = d.submissions.filter((x) => (!f.reviewer || x.reviewer_name === f.reviewer) && (!f.module || String(x.module) === f.module) && (!f.status || x.review_status === f.status) && (!q || (x.name + ' ' + x.email).toLowerCase().includes(q)));
  const sel = (key, label, opts) => `<select data-f="${key}" aria-label="${label}"><option value="">${label}</option>${opts.map(([v, t]) => `<option value="${esc(v)}"${f[key] === String(v) ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  let h = `<div class="filters">${sel('reviewer', 'All reviewers', names.map((n) => [n, n]))}${sel('module', 'All modules', d.modules.map((m) => [m.n, 'Module ' + m.n]))}${sel('status', 'All statuses', Object.entries(ST))}<input data-f="q" type="search" placeholder="Search teacher" value="${esc(f.q)}"></div>`;
  if (!rows.length) return h + '<p>No submissions match.</p>';
  h += '<div style="overflow:auto"><table><thead><tr><th>#</th><th>Teacher</th><th>Campus</th><th>Module</th><th>Reviewer</th><th>Submitted</th><th>Status</th><th>Pasted</th><th>Email</th></tr></thead><tbody>';
  for (const x of rows) {
    h += `<tr><td><a href="#/admin/s/${x.id}">${x.id}</a></td><td><a href="#/admin/s/${x.id}">${esc(x.name)}</a><br><span class="small">${esc(x.email)}</span></td><td>${esc(x.campus)}</td><td>${x.module}${x.is_resubmission ? ' (re)' : ''}</td><td>${esc(x.reviewer_name)}<br>${reassignSel(x.id, x.reviewer_name)}</td><td>${fmtD(x.created_at)}</td>
<td>${stPill(x.review_status)}<br><select data-quick="${x.id}:s" aria-label="Change status">${Object.entries(ST).map(([v, t]) => `<option value="${v}"${x.review_status === v ? ' selected' : ''}>${t}</option>`).join('')}</select>${x.reviewed_at ? `<br><span class="small">${fmtDay(x.reviewed_at)}</span>` : ''}</td>
<td>${x.paste_count || ''}</td><td>${x.email_sent ? '<span class="pill ok">sent</span>' : `<span class="pill warn">not sent (${x.email_attempts})</span> <button class="link-btn" data-resend="${x.id}">resend</button>`}</td></tr>`;
  }
  return h + '</tbody></table></div>';
}
function adminTeachers(d) {
  const cell = (m) => {
    if (m.sub) return `<a href="#/admin/s/${m.sub.id}" class="cell ${m.sub.status}">${m.sub.status === 'passed' ? 'Passed' : m.sub.status === 'revise' ? 'Revise' : 'In review'}</a>`;
    if (m.done === 0) return '<span class="cell none">–</span>';
    return `<span class="cell prog">${m.done}/${m.total}</span>`;
  };
  let h = `<p class="small">Each box shows lessons marked complete (done/total). Once a teacher submits, it shows the review status. Click it to open the submission.</p><div style="overflow:auto"><table><thead><tr><th>Teacher</th><th>Campus</th>${d.modules.map((m) => `<th title="${esc(m.title)}">M${m.n}</th>`).join('')}<th>Last active</th></tr></thead><tbody>`;
  for (const t of d.teachers) {
    h += `<tr><td>${esc(t.name)}<br><span class="small">${esc(t.email)} · std ${t.standard}</span></td><td>${esc(t.campus)}</td>${t.modules.map((m) => `<td>${cell(m)}</td>`).join('')}<td>${t.last ? fmtDay(t.last) : '<span class="small">never</span>'}</td></tr>`;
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
<p class="small">Teachers resubmitting a module always go back to the reviewer they had before, as long as that reviewer is still in the rotation. Taking someone out of the rotation does not move submissions they already have; use Reassign on the Submissions tab for that.</p>
<div style="overflow:auto"><table><thead><tr><th>Order</th><th>Reviewer</th><th>Rotation</th><th>Pending</th><th>Passed</th><th>Revise</th><th>Total</th><th></th></tr></thead><tbody>`;
  rs.forEach((r, i) => {
    const isNext = r.id === d.nextId;
    h += `<tr class="${r.active ? '' : 'out'}"><td><button class="link-btn" data-mv="${r.id}:up" ${i === 0 ? 'disabled' : ''} aria-label="Move up">▲</button> <button class="link-btn" data-mv="${r.id}:down" ${i === rs.length - 1 ? 'disabled' : ''} aria-label="Move down">▼</button></td>
<td><strong>${esc(r.name)}</strong><br><span class="small">${esc(r.email)}</span></td>
<td>${r.active ? (isNext ? '<span class="pill ok">Next up</span>' : '<span class="pill ok">In rotation</span>') : '<span class="pill warn">Out</span>'}</td>
<td>${r.pending}</td><td>${r.passed}</td><td>${r.revise}</td><td>${r.total}</td>
<td>${r.active && !isNext ? `<button class="link-btn" data-next="${r.id}">Make next</button> · ` : ''}<button class="link-btn" data-toggle="${r.id}" data-active="${r.active ? 1 : 0}" data-pending="${r.pending}" data-name="${esc(r.name)}">${r.active ? 'Remove from rotation' : 'Add back'}</button> · <button class="link-btn" data-edit="${r.id}" data-name="${esc(r.name)}" data-email="${esc(r.email)}">Edit</button></td></tr>`;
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
  $('#addRev').onsubmit = async (e) => { e.preventDefault(); const f = e.target; try { const nd = await api('/admin/reviewers', { method: 'POST', body: { name: f.name.value, email: f.email.value } }); AD.data = await api('/admin/overview'); loadReviewers(nd); } catch (ex) { $('#revErr').textContent = ex.message; } };
}
async function viewAdminSub(id) {
  if (!S.user || !S.user.admin) { setMain('<h1>Not available</h1>'); return; }
  if (!AD.data) { try { AD.data = await api('/admin/overview'); } catch { /* ignore */ } }
  setMain('<p class="loading">Loading…</p>', 'Submission');
  try {
    const d = await api('/admin/submission/' + id);
    const s = d.submission;
    let h = `<p><a href="#/admin">← All submissions</a></p><h1>${esc(s.name)}: Module ${s.module}${s.is_resubmission ? ' (resubmission)' : ''}</h1>
<p>${esc(s.email)} · ${esc(s.campus)} · highest standard ${s.standard}<br>Submitted ${fmtD(s.created_at)} · Reviewer: <strong>${esc(s.reviewer_name)}</strong> (${esc(s.reviewer_email)})<br>Reassign: ${reassignSel(s.id, s.reviewer_name)}<br>Status: ${stPill(s.review_status)}${s.reviewed_at ? ' on ' + fmtD(s.reviewed_at) : ''}
 <select id="stSel" aria-label="Change status">${Object.entries(ST).map(([v, t]) => `<option value="${v}"${s.review_status === v ? ' selected' : ''}>${t}</option>`).join('')}</select></p>
<p><strong>Video:</strong> <a href="${esc(s.video_link)}" target="_blank" rel="noopener">${esc(s.video_link)}</a></p>
${s.eval_status ? `<div class="card"><h3 style="margin-top:0">Evaluation (${s.eval_status === 'passed' ? 'Passed' : 'Needs revision'}) ${s.eval_sent ? '<span class="pill">emailed ' + fmtD(s.eval_sent_at) + '</span>' : '<span class="pill warn">not sent yet</span>'}</h3><div class="small">Cc: ${esc(s.eval_cc || 'none')}</div><div class="adq-a">${esc(s.eval_text).replace(/\n/g, '<br>')}</div></div>` : ''}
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

// ---------- evaluation page (reviewers; no sign-in, the link is the credential) ----------
const nl = (t) => esc(t).replace(/\n/g, '<br>');
async function viewReview(token) {
  setMain('<p class="loading">Loading…</p>', 'Evaluation');
  let d;
  try { d = await api('/eval/' + token); } catch (ex) {
    setMain(`<h1>Link not valid</h1><p>${esc(ex.message)} Please use the link from the email, or ask the RISE coordinator to resend it.</p>`, 'Evaluation');
    return;
  }
  const ev = d.evaluation, rub = d.rubric;
  const rubricHtml = (rub.all ? `<p><strong>To show mastery, the recorded lesson must meet all of these:</strong></p><ul class="rub">${rub.all.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '')
    + (rub.some ? `<p><strong>In addition, it must meet at least ${rub.some.n} of these:</strong></p><ul class="rub">${rub.some.items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
  const qTotal = d.lessons.reduce((n, l) => n + l.items.length, 0);
  const pasteBanner = !qTotal ? '' : d.pasteCount
    ? `<div class="notice warn"><strong>Pasted text was detected in ${d.pasteCount} of ${qTotal} reflection answers.</strong> They are marked ⚠ below. Pasting is not blocked on the site, so please read these answers with extra care.</div>`
    : `<div class="notice ok"><strong>No pasted text was detected</strong> in any of the ${qTotal} reflection answers.</div>`;
  const answers = d.lessons.map((l) => `<h4>${esc(l.id)} ${esc(l.title)}</h4>` + l.items.map((it, i) =>
    `<div class="adq"><div class="adq-q">${i + 1}. ${esc(it.q)}</div><div class="adq-a${it.pastes ? ' pasted' : ''}">${nl(it.a)}</div>${it.pastes ? `<div class="small">⚠ Pasted ${it.pastes}×, about ${it.pasteChars} characters${it.pasteSample ? '. Began: “' + esc(it.pasteSample) + '”' : ''}</div>` : ''}</div>`).join('')).join('');

  let compose;
  if (ev.sent) {
    compose = `<div class="card"><h2>Evaluation sent</h2><p>Your evaluation (<strong>${ev.status === 'passed' ? 'Passed' : 'Needs revision'}</strong>) was emailed to ${esc(d.teacher.name)} on ${fmtD(ev.sentAt)}. Thank you!</p><div class="adq-a">${nl(ev.text)}</div></div>`;
  } else {
    compose = `<div class="card" id="compose"><h2>Your evaluation</h2>
${ev.saved ? '<div class="notice">Your evaluation was saved but the email has not gone out yet. Press Send to try again.</div>' : ''}
<form id="evForm">
<fieldset class="res"><legend>Result</legend>
<label><input type="radio" name="status" value="passed"${ev.status === 'passed' ? ' checked' : ''}> Passed</label>
<label><input type="radio" name="status" value="revise"${ev.status === 'revise' ? ' checked' : ''}> Needs revision</label></fieldset>
<label for="evText"><strong>Message to ${esc(d.teacher.name)}</strong></label>
<textarea id="evText" rows="12" placeholder="Write your evaluation here. Address the rubric and the feedback the teacher asked for.">${esc(ev.text)}</textarea>
<p class="small" id="passNote" hidden>Because you chose Passed, the site adds the standard note about scheduling a meeting with the principal at the end of the email.</p>
<div class="notice"><strong>When you press Send, the site emails the teacher.</strong><br>
From: ${esc(d.from)}<br>To: ${esc(d.teacher.name)} (${esc(d.teacher.email)})<br>Cc: ${d.cc.length ? d.cc.map(esc).join(', ') : 'nobody else'}<br>Replies go to you.</div>
<p class="err" id="evErr" role="alert"></p>
<button class="btn" id="evSend" type="submit">Send evaluation</button>
</form></div>`;
  }

  setMain(`<p class="crumb">RISE evaluation · ${esc(d.reviewer.name)}</p>
<h1>Evaluate ${esc(d.teacher.name)}: Module ${d.module.n}</h1>
<p class="lede">${esc(d.module.title)} · ${esc(d.teacher.campus)} · submitted ${fmtD(d.submittedAt)}${d.isResubmission ? ' · <strong>resubmission</strong>' + (d.prevAt ? ' (previous: ' + fmtDay(d.prevAt) + ')' : '') : ''}</p>
<div class="card"><h2>1. Watch the video</h2><p><a class="btn" href="${esc(d.video)}" target="_blank" rel="noopener noreferrer">Open the video in a new tab</a></p><p class="small">${esc(d.video)}</p></div>
<div class="card"><h2>2. Rubric for Module ${d.module.n}</h2>${rubricHtml}${rub.intro ? `<p class="small">${esc(rub.intro)}</p>` : ''}<p class="small"><a href="${esc(rub.url)}" target="_blank" rel="noopener noreferrer">Open the full rubric document</a></p></div>
<div class="card"><h2>3. The teacher's reflection on this lesson</h2>
<p><strong>What went well</strong></p><div class="adq-a">${nl(d.wentWell)}</div>
<p><strong>What they would change if they taught it again</strong></p><div class="adq-a">${nl(d.wouldChange)}</div>
<p><strong>Feedback they asked you for</strong></p><div class="adq-a">${nl(d.feedbackRequest)}</div></div>
${qTotal ? `<div class="card"><h2>4. Reflection questions</h2><p class="small">Please check that the answers are thoughtful and the teacher's own.</p>${pasteBanner}<details><summary>Show all ${qTotal} reflection answers</summary>${answers}</details></div>` : ''}
${compose}`, 'Evaluate ' + d.teacher.name);

  const form = $('#evForm');
  if (!form) return;
  const note = () => { $('#passNote').hidden = !(form.status.value === 'passed'); };
  form.querySelectorAll('input[name=status]').forEach((r) => r.onchange = note); note();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const status = form.status.value, text = $('#evText').value.trim();
    const errEl = $('#evErr'); errEl.textContent = '';
    if (!status) { errEl.textContent = 'Please choose Passed or Needs revision.'; return; }
    if (text.length < 20) { errEl.textContent = 'Please write your evaluation before sending.'; return; }
    if (!confirm(`Send this evaluation (${status === 'passed' ? 'Passed' : 'Needs revision'}) to ${d.teacher.name} now? It cannot be edited after it is sent.`)) return;
    const btn = $('#evSend'); btn.disabled = true; btn.textContent = 'Sending…';
    try {
      const r = await api('/eval/' + token, { method: 'POST', body: { status, text } });
      if (r.sent) viewReview(token);
      else { errEl.textContent = 'Your evaluation was saved, but the email could not be sent just now. The site will keep retrying automatically, so you do not need to do anything.'; btn.textContent = 'Saved'; }
    } catch (ex) { errEl.textContent = ex.message; btn.disabled = false; btn.textContent = 'Send evaluation'; }
  };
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
