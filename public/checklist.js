// RISE Teacher Certification: digital Certification Checklist
// (mentor-teacher sign-offs, principal observations, the navigation around them).
// Loaded by app.js; everything it needs from app.js is passed to installChecklist().

// Lessons with no practice task, so nothing for a mentor to sign. (Keep in step with NO_TASK_LESSONS in src/config.js.)
const NO_TASK = new Set(['1.5', '7.1']);

export function installChecklist(x) {
  const { $, esc, api, S, setMain, mod, needed, moduleLessons, renderChrome, getC, refresh } = x;

  const hasTask = (l) => !NO_TASK.has(l.id);
  const tasksOf = (m) => moduleLessons(m).filter(hasTask);
  const stamp = (ms) => (ms ? new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : '');
  const dayStr = (iso) => (iso ? new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : '');
  const isTeacher = () => !!S.user && S.user.kind === 'teacher';
  const role = () => S.roles || { mentees: 0, principal: [], admin: false };
  const signed = (id) => S.signoffs.get(id);
  const capStatus = (n) => { const q = S.subs.filter((s) => s.module === n); return q.some((s) => s.status === 'passed') ? 'passed' : q.length ? q[0].status || 'pending' : null; };
  const capPill = (st) => (st === 'passed' ? '<span class="pill ok">Passed</span>' : st === 'revise' ? '<span class="pill bad">Needs revision</span>' : st ? '<span class="pill warn">In review</span>' : '<span class="small">Not submitted</span>');
  const needSignin = (path) => { if (S.user) return false; location.hash = '#/signin?next=' + path; return true; };
  const bad = (msg) => setMain(`<h1>Not available</h1><p class="err">${esc(msg)}</p><p><a href="#/">Back to the start</a></p>`);
  const totals = () => {
    const C = getC(); let total = 0, done = 0;
    for (const m of C.modules) for (const l of tasksOf(m)) { total++; if (S.signoffs.has(l.id)) done++; }
    return { total, done };
  };

  // ---------------------------------------------------------------- navigation
  function navTop(cur) {
    if (!isTeacher()) return '';
    const t = totals();
    return `<a class="nav-main" href="#/checklist"${cur('/checklist')}>My certification checklist <span class="navbadge">${t.done}/${t.total}</span></a>`;
  }
  function navModuleLink(m, cur) {
    if (!isTeacher()) return '';
    const ls = tasksOf(m), d = ls.filter((l) => S.signoffs.has(l.id)).length;
    return `<a href="#/k/${m.n}"${cur('/k/' + m.n)}>Module checklist <span class="navbadge">${d}/${ls.length}</span></a>`;
  }
  function navRoles(route) {
    const r = role(); let h = '';
    const cur = (p, exact) => ((exact ? route === p : route === p || route.startsWith(p + '/')) ? ' aria-current="page"' : '');
    if (r.mentees > 0) {
      h += `<div class="nav-h">For mentor teachers</div><a href="#/mentor"${cur('/mentor')}>My mentees <span class="navbadge">${r.mentees}</span></a>`;
    }
    if (r.principal && r.principal.length) {
      h += `<div class="nav-h">${S.user && S.user.viewer ? 'All campuses' : 'For principals'}</div><a href="#/principal"${route === '/principal' || route.startsWith('/principal/t/') ? ' aria-current="page"' : ''}>All my campuses</a>`;
      for (const c of r.principal) {
        const here = route === '/principal/c/' + encodeURIComponent(c);
        h += `<a class="nav-campus" href="#/principal/c/${encodeURIComponent(c)}"${here ? ' aria-current="page"' : ''}>${esc(c)}</a>`;
      }
    }
    if (S.user && (S.user.admin || S.user.viewer)) h += `<div class="nav-h">${S.user.viewer ? 'Staff view (read only)' : 'Administrator'}</div><a href="#/admin"${route.startsWith('/admin') ? ' aria-current="page"' : ''}>Admin</a>`;
    return h;
  }
  function headerLinks() {
    const r = role(); let h = '';
    if (r.mentees > 0) h += '<a href="#/mentor">Mentor</a>';
    if (r.principal && r.principal.length) h += '<a href="#/principal">Principal</a>';
    return h;
  }

  // ---------------------------------------------------------------- mentor box (teacher side)
  function mentorBox(editing) {
    if (S.mentor && !editing) {
      return `<div class="card" id="mentorBox"><h2>Your mentor teacher</h2>
<p><strong>${esc(S.mentor)}</strong></p>
<p class="small">Your mentor signs off each practice task on this site, with the date and time. They were emailed an invitation when you added them.</p>
<p class="row"><button class="btn secondary" id="mtRemind" type="button">Remind my mentor</button><button class="btn secondary" id="mtChange" type="button">Change my mentor teacher</button></p>
<p class="small">“Remind my mentor” emails them that you have practice tasks waiting. You can use it once a day.</p>
<p id="mtMsg" class="small" role="status" aria-live="polite"></p></div>`;
    }
    return `<div class="card" id="mentorBox"><h2>${S.mentor ? 'Change your mentor teacher' : 'Add your mentor teacher'}</h2>
<p>Each practice task ends with your mentor teacher. Enter their email address: they will get an invitation to create a free account here, where they sign off your practice tasks online (this replaces the signature on the paper checklist).</p>
<form id="mtForm" novalidate><label for="mtEmail" style="margin-top:0">Mentor teacher’s email address</label>
<input id="mtEmail" type="email" inputmode="email" autocomplete="off" value="${esc(S.mentor || '')}" placeholder="name@school.org">
<p class="err" id="mtErr" role="alert" hidden></p>
<p class="row" style="margin-top:14px"><button class="btn" type="submit">${S.mentor ? 'Save and invite' : 'Save and invite my mentor'}</button>${S.mentor ? '<button class="btn secondary" id="mtCancel" type="button">Cancel</button><button class="link-btn" id="mtRemove" type="button">Remove mentor</button>' : ''}</p></form></div>`;
  }
  function wireMentorBox(redraw) {
    const again = (editing) => { const el = $('#mentorBox'); if (el) { el.outerHTML = mentorBox(editing); wireMentorBox(redraw); } if (redraw) redraw(); };
    const form = $('#mtForm');
    if (form) {
      form.onsubmit = async (e) => {
        e.preventDefault(); const er = $('#mtErr'); er.hidden = true;
        try {
          const d = await api('/mentor', { method: 'PUT', body: { email: $('#mtEmail').value } });
          S.mentor = d.mentor;
          again(false);
          const msg = $('#mtMsg');
          if (msg && S.mentor) msg.textContent = d.inviteFailed ? 'Saved. The invitation email did not go out just now; your mentor can still sign in with this email address.' : 'Saved. Your mentor was emailed an invitation.';
        } catch (ex) { er.textContent = ex.message; er.hidden = false; }
      };
      const c = $('#mtCancel'); if (c) c.onclick = () => again(false);
      const rm = $('#mtRemove');
      if (rm) rm.onclick = async () => { if (!confirm('Remove your mentor teacher? Sign-offs they already gave stay on your checklist.')) return; try { await api('/mentor', { method: 'PUT', body: { email: '' } }); S.mentor = null; again(true); } catch (ex) { alert(ex.message); } };
    }
    const ch = $('#mtChange'); if (ch) ch.onclick = () => again(true);
    const rem = $('#mtRemind');
    if (rem) rem.onclick = async () => {
      rem.disabled = true; const msg = $('#mtMsg');
      try { const d = await api('/mentor/remind', { method: 'POST', body: {} }); msg.textContent = `Done. We emailed your mentor that ${d.count} practice task${d.count > 1 ? 's are' : ' is'} waiting.`; }
      catch (ex) { msg.textContent = ex.message; rem.disabled = false; }
    };
  }

  // ---------------------------------------------------------------- lesson page: practice-task sign-off
  function signoffStatus(l) {
    const s = signed(l.id);
    if (s) return `<div class="notice ok"><strong>✓ Signed off</strong> by ${esc(s.by)} on ${esc(stamp(s.at))}.</div>`;
    if (S.progress.has(l.id)) return S.mentor
      ? `<div class="notice">Waiting for your mentor teacher (${esc(S.mentor)}) to sign off. They do this on this site, after you meet. <a href="#/checklist">Change my mentor teacher</a></div>`
      : `<div class="notice">Almost done: <a href="#/checklist">add your mentor teacher’s email</a> so they can sign this off.</div>`;
    return '<p class="small">Complete all the parts of this lesson, meet with your mentor teacher, then tick the box. Your mentor will sign it off here.</p>';
  }
  function lessonPanel(l) {
    if (!S.user) return '';
    if (!hasTask(l)) return `<label class="check"><input type="checkbox" id="doneBox"${S.progress.has(l.id) ? ' checked' : ''}> I have finished this lesson</label>`;
    const sg = signed(l.id);
    return `<section class="card signoff" id="signoffBox"><h2>Practice task sign-off</h2>
<label class="check" style="margin-top:0"><input type="checkbox" id="doneBox"${S.progress.has(l.id) ? ' checked' : ''}${sg ? ' disabled' : ''}> I completed this lesson’s practice task and met with my mentor teacher</label>
<div id="soStatus">${signoffStatus(l)}</div>
${isTeacher() && !S.mentor ? '<p class="small"><a class="btn secondary" href="#/checklist">Add my mentor teacher</a></p>' : ''}
<p class="small"><a href="#/k/${l.mod.n}">See the whole Module ${l.mod.n} checklist</a></p></section>`;
  }
  function wireLessonPanel(l) {
    const box = $('#doneBox'); if (!box) return;
    box.onchange = async () => {
      try {
        await api('/progress/' + l.id, { method: 'PUT', body: { done: box.checked } });
        box.checked ? S.progress.add(l.id) : S.progress.delete(l.id);
        const st = $('#soStatus'); if (st) st.innerHTML = signoffStatus(l);
        renderChrome();
      } catch (e) { box.checked = !box.checked; alert(e.message); }
    };
  }

  // ---------------------------------------------------------------- teacher: checklist pages
  function obsLine(n) {
    const o = S.obs.get(n);
    if (!o) return capStatus(n) === 'passed' ? '<span class="small">Not needed (already passed)</span>' : '<span class="small">Not yet observed</span>';
    if (o.signedAt) return `<span class="pill ok">Signed off</span> <span class="small">${esc(stamp(o.signedAt))}</span>`;
    return `<span class="pill warn">Observation logged${o.on ? ' · ' + esc(dayStr(o.on)) : ''}</span> <span class="small">waiting for your principal to sign off</span>`;
  }
  async function viewChecklist() {
    if (needSignin('/checklist')) return;
    await refresh(); // pick up anything a mentor or principal signed since this page was opened
    if (!S.user) return;
    const C = getC();
    let h = '<h1>My certification checklist</h1><p class="lede">Your practice tasks are signed off online by your mentor teacher, and your principal records each classroom observation. Everything is saved with the date and time.</p>';
    h += isTeacher() ? mentorBox(false) : '<div class="notice">This page is for teachers taking the course. You can enroll from <a href="#/me">your account</a>.</div>';
    if (isTeacher()) {
      h += '<h2>Module by module</h2><div class="modgrid">';
      for (const m of C.modules) {
        const ls = tasksOf(m), d = ls.filter((l) => S.signoffs.has(l.id)).length, lk = S.user && m.n > S.upto;
        h += `<a class="modcard${lk ? ' locked' : ''}" href="#/k/${m.n}"><b>${lk ? '🔒 ' : ''}Module ${m.n}: ${esc(m.title)}</b>
<div class="meta">${lk ? 'Opens when the previous capstone is passed' : `${d} of ${ls.length} practice tasks signed by your mentor`}</div>
<div class="bar"><i style="width:${ls.length ? Math.round((d / ls.length) * 100) : 0}%"></i></div>
<div class="meta" style="margin:8px 0 0">Capstone: ${capPill(capStatus(m.n))} &nbsp; Principal observation: ${lk ? '–' : obsLine(m.n)}</div></a>`;
      }
      h += '</div>';
    }
    setMain(h, 'My checklist');
    if (isTeacher()) wireMentorBox();
  }
  async function viewModuleChecklist(n) {
    if (needSignin('/k/' + n)) return;
    await refresh();
    if (!S.user) return;
    const m = mod(n); if (!m) return setMain('<h1>Module not found</h1>');
    if (S.user && n > S.upto) return setMain(`<p class="crumb">Module ${n}</p><h1>🔒 ${esc(m.title)}</h1><div class="notice">This module is locked until the previous capstone is marked Passed.</div>`);
    let h = `<p class="crumb"><a href="#/checklist">My checklist</a> › <a href="#/m/${n}">Module ${n}: ${esc(m.title)}</a></p><h1>Module ${n} Certification Checklist</h1>`;
    h += `<p class="small">${esc(S.user.name)} · ${new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}</p>`;
    if (isTeacher() && !S.mentor) h += '<div class="notice"><strong>Add your mentor teacher</strong> so they can sign off your practice tasks. <a href="#/checklist">Add their email</a>.</div>';
    h += '<table class="cktable"><thead><tr><th>Item</th><th>Status</th></tr></thead><tbody>';
    for (const l of m.lessons) {
      if (!needed(l)) { h += `<tr class="muted-row"><td>${esc(l.id)} ${esc(l.title)}</td><td class="small">Not required for your standard</td></tr>`; continue; }
      let st;
      if (!hasTask(l)) st = '<span class="small">No practice task for this lesson</span>';
      else if (signed(l.id)) { const s = signed(l.id); st = `<span class="pill ok">✓ Signed</span> ${esc(s.by)}<br><span class="small">${esc(stamp(s.at))}</span>`; }
      else if (S.progress.has(l.id)) st = '<span class="pill warn">Done · waiting for mentor</span>';
      else st = '<span class="small">Not done yet</span>';
      h += `<tr><td><a href="#/l/${l.id}">${esc(l.id)} ${esc(l.title)}</a>${hasTask(l) ? '<div class="small">Practice task</div>' : ''}</td><td>${st}</td></tr>`;
    }
    h += `<tr><td><a href="#/c/${n}">Capstone demonstration</a><div class="small">Video and reflection answers, reviewed by the RSO Learning Team</div></td><td>${capPill(capStatus(n))}</td></tr>`;
    h += `<tr><td>Principal’s observation<div class="small">Your principal records this after watching you teach</div></td><td>${obsLine(n)}</td></tr>`;
    h += '</tbody></table><p class="row" style="margin-top:20px"><button class="btn secondary" type="button" onclick="window.print()">Print this checklist</button><a class="btn secondary" href="#/checklist">All modules</a></p>';
    setMain(h, `Module ${n} checklist`);
  }
  function homeCards() {
    if (!S.user) return '';
    let h = '';
    const r = role();
    if (r.mentees > 0) h += `<div class="card"><h2>You are a mentor teacher</h2><p>${r.mentees} teacher${r.mentees > 1 ? 's have' : ' has'} named you as their mentor.</p><p><a class="btn" href="#/mentor">Open my mentees</a></p></div>`;
    if (r.principal && r.principal.length) h += `<div class="card"><h2>Principal dashboard</h2><p>Track your teachers’ progress and log classroom observations for ${r.principal.map(esc).join(', ')}.</p><p><a class="btn" href="#/principal">Open the principal page</a></p></div>`;
    if (isTeacher()) {
      const t = totals();
      h += `<div class="card"><h2>My certification checklist</h2><p>${t.done} of ${t.total} practice tasks signed off by your mentor teacher.</p>${S.mentor ? '' : '<div class="notice"><strong>Add your mentor teacher’s email</strong> so they can sign off your practice tasks online.</div>'}<p><a class="btn${S.mentor ? ' secondary' : ''}" href="#/checklist">${S.mentor ? 'Open my checklist' : 'Add my mentor teacher'}</a></p></div>`;
    }
    return h;
  }

  // ---------------------------------------------------------------- mentor pages
  async function viewMentor() {
    if (needSignin('/mentor')) return;
    setMain('<h1>My mentees</h1><p class="loading">Loading…</p>', 'My mentees');
    let d; try { d = await api('/mentor/mentees'); } catch (ex) { return bad(ex.message); }
    let h = '<h1>My mentees</h1><p class="lede">These teachers named you as their mentor teacher. When they finish a practice task and meet with you, sign it off here. Your sign-off is saved with the date and time.</p>';
    if (!d.mentees.length) h += '<div class="notice">Nobody has named you as their mentor yet. When a teacher enters your email address on their checklist page, they appear here.</div>';
    else {
      h += '<div style="overflow:auto"><table><thead><tr><th>Teacher</th><th>Campus</th><th>Waiting for you</th><th>Signed</th><th></th></tr></thead><tbody>';
      for (const t of d.mentees) h += `<tr><td><a href="#/mentor/t/${t.id}">${esc(t.name)}</a><br><span class="small">${esc(t.email)}</span></td><td>${esc(t.campus)}</td><td>${t.waiting ? `<span class="pill warn">${t.waiting} to sign</span>` : '<span class="small">none</span>'}</td><td>${t.signed} of ${t.total}</td><td><a class="btn secondary" style="padding:5px 12px" href="#/mentor/t/${t.id}">Open</a></td></tr>`;
      h += '</tbody></table></div>';
    }
    setMain(h, 'My mentees', { wide: true });
  }
  async function viewMentee(id) {
    if (needSignin('/mentor/t/' + id)) return;
    setMain('<p class="loading">Loading…</p>', 'Mentee');
    let d; try { d = await api('/mentor/mentee/' + id); } catch (ex) { return bad(ex.message); }
    const draw = () => {
      let h = `<p class="crumb"><a href="#/mentor">My mentees</a></p><h1>${esc(d.teacher.name)}</h1><p class="small">${esc(d.teacher.email)} · ${esc(d.teacher.campus)}</p>
<div class="notice">When you sign off a practice task, you are confirming that ${esc(d.teacher.name)} completed it and that you watched or reviewed it and met to discuss how it went. The date and time are recorded.</div>`;
      for (const m of d.modules) {
        const waiting = m.tasks.filter((t) => t.doneAt && !t.signedAt);
        h += `<details class="mmod"${waiting.length || m.n === d.modules.length ? ' open' : ''}><summary><b>Module ${m.n}: ${esc(m.title)}</b> <span class="small">${m.tasks.filter((t) => t.signedAt).length} of ${m.tasks.length} signed${waiting.length ? ` · <strong>${waiting.length} waiting</strong>` : ''}</span></summary>`;
        h += '<table><thead><tr><th>Practice task</th><th>Teacher says</th><th>Your sign-off</th></tr></thead><tbody>';
        for (const t of m.tasks) {
          let act;
          if (t.signedAt) act = `<span class="pill ok">✓ Signed</span> ${esc(t.signedBy)}<br><span class="small">${esc(stamp(t.signedAt))}</span>${t.mine ? ` <button class="link-btn" data-unsign="${t.id}">remove</button>` : ''}`;
          else act = `<button class="btn" style="padding:5px 14px" data-sign="${t.id}">Sign off</button>`;
          h += `<tr><td><a href="#/l/${t.id}">${esc(t.id)} ${esc(t.title)}</a></td><td>${t.doneAt ? `Marked complete<br><span class="small">${esc(stamp(t.doneAt))}</span>` : '<span class="small">Not marked complete yet</span>'}</td><td>${act}</td></tr>`;
        }
        h += '</tbody></table>';
        if (waiting.length > 1) h += `<p><button class="btn secondary" data-all="${m.n}">Sign off all ${waiting.length} completed tasks in Module ${m.n}</button></p>`;
        h += '</details>';
      }
      setMain(h, d.teacher.name, { wide: true });
      document.querySelectorAll('[data-sign]').forEach((b) => b.onclick = () => act(b.dataset.sign, true));
      document.querySelectorAll('[data-unsign]').forEach((b) => b.onclick = () => act(b.dataset.unsign, false));
      document.querySelectorAll('[data-all]').forEach((b) => b.onclick = async () => {
        const m = d.modules.find((q) => q.n === +b.dataset.all); const ids = m.tasks.filter((t) => t.doneAt && !t.signedAt).map((t) => t.id);
        if (!confirm(`Sign off ${ids.length} practice tasks for ${d.teacher.name} (${ids.join(', ')})?\n\nYou are confirming that ${d.teacher.name} completed each one and that you met to discuss them.`)) return;
        for (const l of ids) { if (!(await act(l, true, true))) break; }
        draw();
      });
    };
    const find = (lid) => { for (const m of d.modules) for (const t of m.tasks) if (t.id === lid) return t; return null; };
    const act = async (lid, on, quiet) => {
      const t = find(lid);
      if (on && !quiet && !confirm(`Sign off lesson ${t.id}, ${t.title}?\n\nYou are confirming that ${d.teacher.name} completed this practice task and that you met to discuss it.`)) return false;
      if (!on && !confirm(`Remove your sign-off for lesson ${t.id}?`)) return false;
      try {
        const r = await api(`/mentor/signoff/${d.teacher.id}/${lid}`, { method: 'PUT', body: { signed: on } });
        if (on) { t.signedAt = r.signedAt; t.signedBy = r.signedBy || t.signedBy || S.user.name; t.mine = true; t.doneAt = t.doneAt || r.signedAt; } else { t.signedAt = null; t.signedBy = null; t.mine = false; }
        if (!quiet) draw();
        return true;
      } catch (ex) { alert(ex.message); return false; }
    };
    draw();
  }

  // ---------------------------------------------------------------- principal pages
  const PR = { data: null, only: false };
  function cellFor(t, m, n) {
    const c = m;
    if (n > t.upto) return '<td class="pcell lockedcell" title="Not open for this teacher yet">🔒</td>';
    const obs = c.obs ? (c.obs.signedAt ? '<span class="pc-obs signed">Observed ✓</span>' : '<span class="pc-obs logged">Logged</span>') : (c.cap === 'passed' ? '<span class="pc-obs none" title="Already passed, so no observation is needed">–</span>' : (c.cap || (c.tasks && c.signed === c.tasks)) ? '<span class="pc-obs due">Observe</span>' : '<span class="pc-obs none">–</span>');
    const cap = c.cap ? `<span class="pc-cap ${c.cap}">${c.cap === 'passed' ? 'Passed' : c.cap === 'revise' ? 'Revise' : 'Submitted'}</span>` : '';
    return `<td class="pcell"><a href="#/principal/t/${t.id}?m=${n}"><span class="pc-tasks">${c.signed}/${c.tasks}</span>${obs}${cap}</a></td>`;
  }
  const needsObs = (t) => t.modules.some((m) => m.n <= t.upto && m.cap !== 'passed' && (m.cap || (m.tasks && m.signed === m.tasks)) && !(m.obs && m.obs.signedAt));
  function drawPrincipal(only) {
    const d = PR.data; const camps = d.campuses.filter((c) => !only || c.name === only);
    let h = `<h1>${only ? esc(only) : 'My campuses'}</h1><p class="lede">Each box shows <b>mentor sign-offs</b> (signed/total practice tasks), your <b>observation</b>, and the <b>capstone</b> result. Click a box to open that teacher’s module.</p>
<div class="pr-legend small"><span class="pc-obs due">Observe</span> mentor sign-offs done or capstone submitted, no observation yet &nbsp; <span class="pc-obs logged">Logged</span> notes saved, not signed off &nbsp; <span class="pc-obs signed">Observed ✓</span> signed off &nbsp; 🔒 module not open yet &nbsp; Modules a teacher has already passed need no observation</div>
<label class="check" style="margin:12px 0"><input type="checkbox" id="prOnly"${PR.only ? ' checked' : ''}> Only show teachers who still need an observation</label>`;
    if (!only && d.campuses.length > 1) h += `<p class="small">Jump to: ${d.campuses.map((c) => `<a href="#" data-jump="${esc(c.name)}">${esc(c.name)}</a>`).join(' · ')}</p>`;
    for (const c of camps) {
      const list = c.teachers.filter((t) => !PR.only || needsObs(t));
      const need = c.teachers.filter(needsObs).length;
      h += `<section class="campus" id="camp-${esc(c.name.replace(/\W+/g, '-'))}"><h2>${esc(c.name)} <span class="small">${c.teachers.length} teacher${c.teachers.length === 1 ? '' : 's'}${need ? ` · <strong>${need} need${need === 1 ? 's' : ''} an observation</strong>` : ''}</span></h2>`;
      if (!c.teachers.length) h += '<p class="small">No teachers have signed up from this campus yet.</p>';
      else if (!list.length) h += '<p class="small">Nobody here needs an observation right now.</p>';
      else {
        h += `<div style="overflow:auto"><table class="ptable"><thead><tr><th>Teacher</th>${d.modules.map((m) => `<th title="${esc(m.title)}">M${m.n}</th>`).join('')}<th>Last active</th></tr></thead><tbody>`;
        for (const t of list) {
          h += `<tr><td><a href="#/principal/t/${t.id}">${esc(t.name)}</a><br><span class="small">${t.mentor ? 'Mentor: ' + esc(t.mentor) : 'No mentor named yet'}</span></td>${t.modules.map((m, i) => cellFor(t, m, i + 1)).join('')}<td class="small">${t.last ? new Date(t.last).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'never'}</td></tr>`;
        }
        h += '</tbody></table></div>';
      }
      h += '</section>';
    }
    setMain(h, only || 'My campuses', { wide: true });
    const f = $('#prOnly'); if (f) f.onchange = () => { PR.only = f.checked; drawPrincipal(only); };
    document.querySelectorAll('[data-jump]').forEach((a) => a.onclick = (e) => { e.preventDefault(); const el = document.getElementById('camp-' + a.dataset.jump.replace(/\W+/g, '-')); if (el) el.scrollIntoView(); });
  }
  async function viewPrincipal(only) {
    if (needSignin('/principal')) return;
    setMain('<h1>My campuses</h1><p class="loading">Loading…</p>', 'My campuses');
    try { PR.data = await api('/principal/overview'); } catch (ex) { return bad(ex.message); }
    if (only && !PR.data.campuses.some((c) => c.name === only)) return bad('You are not set up as a principal for that campus.');
    drawPrincipal(only);
  }

  async function shrink(file) {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
    if (!bmp) throw new Error('That picture could not be read. Please choose a JPEG or PNG photo.');
    let max = 1800, q = 0.82;
    for (let i = 0; i < 7; i++) {
      const sc = Math.min(1, max / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * sc)); c.height = Math.max(1, Math.round(bmp.height * sc));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', q));
      if (blob && blob.size <= 1.2e6) return blob;
      max = Math.round(max * 0.8); q = Math.max(0.6, q - 0.05);
    }
    throw new Error('That picture is too large. Please try a smaller one.');
  }
  async function uploadPhoto(tid, n, blob) {
    const r = await fetch(`/api/principal/photo/${tid}/${n}`, { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: blob, credentials: 'same-origin' });
    let d = {}; try { d = await r.json(); } catch { /* ignore */ }
    if (!r.ok) throw new Error(d.error || 'The picture could not be uploaded.');
    return d;
  }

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
  async function viewPrincipalSubmission(id) {
    if (needSignin('/principal/s/' + id)) return;
    setMain('<p class="loading">Loading…</p>', 'Capstone');
    let d; try { d = await api('/principal/submission/' + id); } catch (ex) { return bad(ex.message); }
    const s = d.submission, para = (t) => esc(t || '').replace(/\n/g, '<br>');
    const emb = embedUrl(s.video);
    let h = `<p class="crumb"><a href="#/principal/t/${d.teacher.id}?m=${d.module.n}">← ${esc(d.teacher.name)}</a></p><h1>${esc(d.teacher.name)}: Module ${d.module.n} capstone</h1><p class="small">${esc(d.teacher.campus)} · submitted ${esc(stamp(s.at))}</p>
<p><strong>Video:</strong> <a href="${esc(s.video)}" target="_blank" rel="noopener">${esc(s.video)}</a></p>${emb ? `<div class="vidbox"><iframe src="${esc(emb)}" allow="fullscreen; picture-in-picture" allowfullscreen title="Capstone video"></iframe></div>` : '<p class="small">This link cannot play on the page. Use the link above.</p>'}
<h3>About the lesson</h3><p><strong>What went well:</strong><br>${para(s.wentWell)}</p><p><strong>What they would change:</strong><br>${para(s.wouldChange)}</p><p><strong>Feedback requested:</strong><br>${para(s.feedbackReq)}</p><h2>Reflection answers</h2>`;
    if (!d.lessons.length) h += '<p>This module has no reflection questions.</p>';
    for (const l of d.lessons) {
      h += `<h3>${esc(l.id)} ${esc(l.title)}</h3>`;
      l.items.forEach((it, i) => { h += `<div class="adq"><div class="adq-q">${i + 1}. ${esc(it.q)}</div><div class="adq-a">${para(it.a)}</div></div>`; });
    }
    setMain(h, d.teacher.name, { wide: true });
  }

  async function viewPrincipalTeacher(id) {
    if (needSignin('/principal/t/' + id)) return;
    setMain('<p class="loading">Loading…</p>', 'Teacher');
    let d; try { d = await api('/principal/teacher/' + id); } catch (ex) { return bad(ex.message); }
    const focus = parseInt(new URLSearchParams(location.hash.split('?')[1] || '').get('m'), 10) || 0;
    const t = d.teacher;
    const card = (m) => {
      const o = m.observation || {}, n = m.n;
      const RO = !!(S.user && S.user.viewer);
      const roObs = (o, n) => `<h3>Principal’s observation</h3>${o.on || o.notes || (o.photos || []).length ? `<p>${o.observer ? 'Observed by ' + esc(o.observer) : ''}${o.on ? ' on ' + esc(dayStr(o.on)) : ''}${o.signedAt ? ' · signed off ' + esc(stamp(o.signedAt)) : ' · not signed off yet'}</p>${o.notes ? `<div class="adq-a">${esc(o.notes).replace(/\n/g, '<br>')}</div>` : ''}<div class="photos">${(o.photos || []).map((p) => `<figure><a href="/api/principal/photo/${p.id}" target="_blank" rel="noopener"><img src="/api/principal/photo/${p.id}" alt="Photo of handwritten observation notes" loading="lazy"></a></figure>`).join('')}</div>` : '<p class="small">No observation recorded yet.</p>'}`;
      const locked = !!o.signedAt;
      let h = `<section class="card obs" id="mod-${n}" data-n="${n}"><h2>Module ${n}: ${esc(m.title)}</h2>
<p class="small">Capstone: ${capPill(m.capstone)}</p>${m.submission ? `<p><a class="btn secondary" href="#/principal/s/${m.submission.id}">Watch the capstone video and read the reflection answers</a></p>` : ''}
<h3>Mentor sign-offs</h3><ul class="so-list">${m.tasks.map((k) => `<li>${k.signedAt ? '<span class="pill ok">✓</span>' : '<span class="pill warn">–</span>'} ${esc(k.id)} ${esc(k.title)} <span class="small">${k.signedAt ? esc(k.signedBy) + ', ' + esc(stamp(k.signedAt)) : k.doneAt ? 'marked done by the teacher, not signed yet' : 'not done yet'}</span></li>`).join('') || '<li class="small">No practice tasks in this module.</li>'}</ul>
${m.obsNotNeeded ? '<h3>Your observation</h3><div class="notice ok"><strong>No observation needed.</strong> This teacher has already passed this module.</div>' : RO ? roObs(o, n) : `<h3>Your observation</h3>
<label for="od-${n}" style="margin-top:0">Date you observed the class</label><input type="date" id="od-${n}" value="${esc(o.on || '')}" max="${new Date().toISOString().slice(0, 10)}" style="max-width:14rem">
${o.notes ? `<p class="small"><strong>Earlier typed notes:</strong></p><div class="adq-a">${esc(o.notes).replace(/\n/g, '<br>')}</div>` : ''}
<label>Photos of your handwritten notes (at least one is required)</label>
<div class="photos" id="ph-${n}">${(o.photos || []).map((p) => `<figure><a href="/api/principal/photo/${p.id}" target="_blank" rel="noopener"><img src="/api/principal/photo/${p.id}" alt="Handwritten observation notes" loading="lazy"></a><button class="link-btn" data-del="${p.id}" type="button">Remove</button></figure>`).join('')}</div>
<p class="row"><label class="btn secondary" style="margin:0;cursor:pointer">Add a photo<input type="file" accept="image/*" id="pf-${n}" hidden multiple></label><span class="small">Take a picture of your handwritten notes, or choose one from your device. It is shrunk automatically.</span></p>
<p class="err" id="pe-${n}" role="alert" hidden></p>
<p class="row"><button class="btn" data-save="${n}" type="button">Save</button>${locked ? `<button class="btn secondary" data-unsign="${n}" type="button">Remove my sign-off</button>` : `<button class="btn secondary" data-sign="${n}" type="button">Save and sign off this observation</button>`}<span class="small" id="ps-${n}" role="status" aria-live="polite">${o.updatedAt ? 'Last saved ' + esc(stamp(o.updatedAt)) : ''}</span></p>
${locked ? `<div class="notice ok"><strong>✓ Signed off</strong> by ${esc(o.observer)} on ${esc(stamp(o.signedAt))}.</div>` : '<p class="small">Signing off tells the teacher and the RISE reviewers that you observed the class and went over the work with the teacher.</p>'}`}</section>`;
      return h;
    };
    const draw = () => {
      let h = `<p class="crumb"><a href="#/principal/c/${encodeURIComponent(t.campus)}">${esc(t.campus)}</a></p><h1>${esc(t.name)}</h1><p class="small">${esc(t.email)} · ${esc(t.campus)} · highest standard ${t.standard}<br>Mentor teacher: ${t.mentor ? esc(t.mentor) : 'not named yet'}</p>`;
      h += d.modules.map(card).join('');
      setMain(h, t.name, { wide: true });
      wire();
      const el = focus && document.getElementById('mod-' + focus); if (el) el.scrollIntoView();
    };
    const mod_ = (n) => d.modules.find((q) => q.n === n);
    const saveObs = async (n, sign) => {
      const body = { observedOn: $('#od-' + n).value };
      if (sign !== undefined) body.sign = sign;
      const r = await api(`/principal/observation/${t.id}/${n}`, { method: 'PUT', body });
      const m = mod_(n); m.observation = m.observation || { photos: [], observer: S.user.name };
      Object.assign(m.observation, { on: r.on, signedAt: r.signedAt, updatedAt: r.updatedAt, observer: S.user.name });
      return r;
    };
    const wire = () => {
      const msg = (n, t_, isErr) => { const e = $('#pe-' + n); if (isErr) { e.textContent = t_; e.hidden = false; } else { e.hidden = true; const s = $('#ps-' + n); if (s) s.textContent = t_; } };
      document.querySelectorAll('[data-save]').forEach((b) => b.onclick = async () => { const n = +b.dataset.save; try { await saveObs(n); msg(n, 'Saved ' + stamp(Date.now())); } catch (ex) { msg(n, ex.message, true); } });
      document.querySelectorAll('[data-sign]').forEach((b) => b.onclick = async () => {
        const n = +b.dataset.sign;
        if (!confirm(`Sign off your Module ${n} observation of ${t.name}?\n\nYou are confirming that you observed the class and went over the teacher’s work. The date and time are recorded.`)) return;
        try { await saveObs(n, true); draw(); } catch (ex) { msg(n, ex.message, true); }
      });
      document.querySelectorAll('[data-unsign]').forEach((b) => b.onclick = async () => { const n = +b.dataset.unsign; if (!confirm('Remove your sign-off? You can sign off again later.')) return; try { await saveObs(n, false); draw(); } catch (ex) { msg(n, ex.message, true); } });
      document.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => {
        if (!confirm('Remove this picture?')) return;
        try { await api('/principal/photo/' + b.dataset.del, { method: 'DELETE' }); const n = +b.closest('.obs').dataset.n; const o = mod_(n).observation; o.photos = o.photos.filter((p) => String(p.id) !== b.dataset.del); draw(); } catch (ex) { alert(ex.message); }
      });
      document.querySelectorAll('input[type=file][id^="pf-"]').forEach((inp) => inp.onchange = async () => {
        const n = +inp.id.slice(3); const files = [...inp.files]; inp.value = '';
        if (!files.length) return;
        msg(n, 'Uploading…');
        try {
          await saveObs(n); // keep what has been typed so far
          for (const f of files) {
            const blob = await shrink(f); const r = await uploadPhoto(t.id, n, blob);
            const m = mod_(n); m.observation = m.observation || { photos: [] }; (m.observation.photos ||= []).push({ id: r.id, bytes: r.bytes, at: r.at });
          }
          draw();
        } catch (ex) { msg(n, ex.message, true); }
      });
    };
    draw();
  }

  // ---------------------------------------------------------------- admin: principals tab
  async function loadPrincipals(box, edit) {
    let d; try { d = await api('/admin/principals'); } catch (ex) { box.innerHTML = `<p class="err">${esc(ex.message)}</p>`; return; }
    const e = edit ? d.principals.find((p) => p.id === edit) : null;
    let h = `<p class="small">Each campus has one principal. A principal sees the teachers on their campus, their mentors’ sign-offs and capstone results, and log classroom observations. They do <b>not</b> see reflection answers. A principal signs in at riseteaching.org with the email address below; the first time, they just request a code.</p>`;
    if (!d.principals.length) h += '<p>No principals have been added yet.</p>';
    else {
      h += '<div style="overflow:auto"><table><thead><tr><th>Principal</th><th>Campus</th><th>Signed in</th><th></th></tr></thead><tbody>';
      for (const p of d.principals) h += `<tr><td><strong>${esc(p.name)}</strong><br><span class="small">${esc(p.email)}</span></td><td>${p.campuses.map(esc).join(', ')}</td><td>${p.signedIn ? '<span class="pill ok">yes</span>' : '<span class="small">not yet</span>'}</td><td><button class="link-btn" data-pedit="${p.id}">Edit</button> · <button class="link-btn" data-pdel="${p.id}" data-name="${esc(p.name)}">Remove</button></td></tr>`;
      h += '</tbody></table></div>';
    }
    h += `<h3>${e ? 'Edit principal' : 'Add a principal'}</h3><form id="prForm"><div class="filters"><input name="name" placeholder="Name" required maxlength="80" value="${esc(e ? e.name : '')}"><input name="email" type="email" placeholder="Email address" required value="${esc(e ? e.email : '')}"${e ? ' disabled' : ''}></div>
<p style="margin:6px 0"><strong>Campus they oversee</strong> (one per principal, one principal per campus):</p><p style="margin:6px 0">${d.campuses.map((c) => { const o = d.principals.find((p) => p.campuses.includes(c) && (!e || p.id !== e.id)); return `<label style="display:inline-flex;gap:6px;margin:0 14px 0 0;font-weight:400"><input type="radio" name="campus" value="${esc(c)}"${e && e.campuses.includes(c) ? ' checked' : ''}${o ? ' disabled' : ''}> ${esc(c)}${o ? ` <span class="small">(${esc(o.name)})</span>` : ''}</label>`; }).join('')}</p>
<p class="row"><button class="tab on" type="submit">${e ? 'Save changes' : 'Add principal'}</button>${e ? '<button class="tab" type="button" id="prCancel">Cancel</button>' : ''}</p><p id="prErr" class="err"></p></form>`;
    box.innerHTML = h;
    box.querySelectorAll('[data-pedit]').forEach((b) => b.onclick = () => loadPrincipals(box, +b.dataset.pedit));
    box.querySelectorAll('[data-pdel]').forEach((b) => b.onclick = async () => { if (!confirm(`Remove ${b.dataset.name} as a principal? They keep their account but can no longer see the principal page.`)) return; try { await api('/admin/principals/' + b.dataset.pdel, { method: 'DELETE' }); loadPrincipals(box); } catch (ex) { alert(ex.message); } });
    const c = $('#prCancel'); if (c) c.onclick = () => loadPrincipals(box);
    $('#prForm').onsubmit = async (ev) => {
      ev.preventDefault(); const f = ev.target;
      const campuses = [...f.querySelectorAll('input[name=campus]:checked')].map((i) => i.value).slice(0, 1);
      try {
        if (e) await api('/admin/principals/' + e.id, { method: 'POST', body: { name: f.name.value, campuses } });
        else await api('/admin/principals', { method: 'POST', body: { name: f.name.value, email: f.email.value, campuses } });
        loadPrincipals(box);
      } catch (ex) { $('#prErr').textContent = ex.message; }
    };
  }

  // ---------------------------------------------------------------- router hook
  function route(r) {
    let m;
    if (r === '/checklist') { viewChecklist(); return true; }
    if ((m = r.match(/^\/k\/(\d)$/))) { viewModuleChecklist(+m[1]); return true; }
    if (r === '/mentor') { viewMentor(); return true; }
    if ((m = r.match(/^\/mentor\/t\/(\d+)$/))) { viewMentee(+m[1]); return true; }
    if (r === '/principal') { viewPrincipal(''); return true; }
    if ((m = r.match(/^\/principal\/c\/(.+)$/))) { viewPrincipal(decodeURIComponent(m[1])); return true; }
    if ((m = r.match(/^\/principal\/t\/(\d+)$/))) { viewPrincipalTeacher(+m[1]); return true; }
    if ((m = r.match(/^\/principal\/s\/(\d+)$/))) { viewPrincipalSubmission(+m[1]); return true; }
    return false;
  }

  return { route, navTop, navModuleLink, navRoles, headerLinks, lessonPanel, wireLessonPanel, hasTask, homeCards, mentorBox, wireMentorBox, loadPrincipals, tasksOf };
}
