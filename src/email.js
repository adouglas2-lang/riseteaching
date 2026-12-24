import { CAMPUS_CC, LINKS, SENDER_SIGNATURE } from './config.js';

export const esc = (s) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const nl2br = (s) => esc(s).replace(/\r?\n/g, '<br>');

// Sends one email through the Google Apps Script relay (see apps-script/Code.gs).
export async function sendMail(env, { to, subject, html }) {
  if (!env.MAIL_RELAY_URL) {
    console.log('[mail not configured - not sent]', to, subject);
    return { ok: env.DEV === '1', error: 'MAIL_RELAY_URL is not set' };
  }
  try {
    const r = await fetch(env.MAIL_RELAY_URL, {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ secret: env.MAIL_SECRET, to, subject, html }),
      redirect: 'follow',
    });
    const text = await r.text();
    let j;
    try { j = JSON.parse(text); } catch { return { ok: false, error: 'Unexpected relay response: ' + text.slice(0, 120) }; }
    return j.ok ? { ok: true } : { ok: false, error: j.error || 'relay error' };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

export function loginEmail(code, name) {
  return {
    subject: `Your RISE sign-in code: ${code}`,
    html: `<p>Hello${name ? ' ' + esc(name) : ''},</p>
<p>Your sign-in code for the RISE Teacher Certification site is:</p>
<p style="font-size:28px;letter-spacing:6px;font-weight:bold;margin:16px 0">${esc(code)}</p>
<p>It works for 10 minutes. If you did not ask for this code, you can ignore this email.</p>
<p>RISE Teacher Certification</p>`,
  };
}

export function mentorInviteEmail({ teacherName, siteUrl, hasAccount }) {
  const url = String(siteUrl || 'https://riseteaching.org').replace(/\/$/, '') + '/#/mentor';
  return {
    subject: `${teacherName} named you as their RISE mentor teacher`,
    html: `<p>Hello,</p>
<p><strong>${esc(teacherName)}</strong> is working through the RISE Teacher Certification program and has named you as their <strong>mentor teacher</strong>.</p>
<p>As a mentor, you watch or review each practice task the teacher completes, meet with them to talk about how it went, and then <strong>sign it off on the RISE site</strong>. Your sign-off is saved with the date and time, and it replaces the signature on the old paper Certification Checklist.</p>
<p><a href="${esc(url)}" style="display:inline-block;padding:9px 16px;background:#0f5c63;color:#fff;border-radius:6px;text-decoration:none">${hasAccount ? 'Open my mentor page' : 'Create my account and open my mentor page'}</a></p>
<p>${hasAccount ? 'Sign in with this email address; we will email you a one-time code.' : 'Use this email address to sign in. We email you a one-time code, so there is no password. The first time, you only need to enter your name.'}</p>
<p>If you were not expecting this, you can ignore this message.</p>
<p>RISE Teacher Certification</p>`,
  };
}

export function mentorNudgeEmail({ teacherName, count, siteUrl }) {
  const url = String(siteUrl || 'https://riseteaching.org').replace(/\/$/, '') + '/#/mentor';
  return {
    subject: `${teacherName} has ${count} RISE practice task${count > 1 ? 's' : ''} ready for your sign-off`,
    html: `<p>Hello,</p>
<p><strong>${esc(teacherName)}</strong> says ${count} practice task${count > 1 ? 's are' : ' is'} complete and ready for you to sign off.</p>
<p><a href="${esc(url)}" style="display:inline-block;padding:9px 16px;background:#0f5c63;color:#fff;border-radius:6px;text-decoration:none">Open my mentor page</a></p>
<p>RISE Teacher Certification</p>`,
  };
}

const fmtDate = (ms) =>
  new Date(ms).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/New_York' });

// Builds the email a reviewer receives when a teacher submits a module.
function checklistBlock(cl, obs) {
  if (!cl) return '';
  const rows = cl.items.map((x) => `<li>${esc(x.id)} ${esc(x.title)}: ${x.signedAt ? `signed by ${esc(x.by)} on ${esc(fmtDate(x.signedAt))}` : '<em>not signed yet</em>'}</li>`).join('');
  const o = obs ? (obs.signedAt ? `signed off on ${esc(fmtDate(obs.signedAt))}` : obs.on ? `logged for ${esc(obs.on)}, not signed off yet` : 'started, not finished') : 'not logged yet';
  return `<p style="background:#f6f6f6;padding:8px 12px;border-radius:4px"><strong>Certification checklist for this module:</strong> ${cl.signed} of ${cl.items.length} mentor sign-offs${cl.items.length ? `<ul style="margin:6px 0 0">${rows}</ul>` : ''}<strong>Principal observation:</strong> ${o}</p>`;
}

export function reviewerEmail(p) {
  const { reviewer, user, mod, video, wentWell, wouldChange, feedbackReq, isRe, prevAt, lessons, siteUrl, reviewUrl, reassigned, checklist, observation } = p;
  const subject = isRe ? `Video Resubmission from ${user.name}` : `New RISE Video Submitted by ${user.name}`;

  const pasteTotal = lessons.reduce((n, l) => n + l.items.filter((i) => i.pastes > 0).length, 0);
  const qTotal = lessons.reduce((n, l) => n + l.items.length, 0);
  const pasteBanner = qTotal === 0 ? '' : pasteTotal
    ? `<p style="background:#fff4e0;border-left:4px solid #e08a00;padding:10px 12px"><strong>Pasted text was detected in ${pasteTotal} of ${qTotal} reflection answers.</strong> Those answers are marked with ⚠ below, with the start of what was pasted. Pasting is not blocked on the site, so please read these answers with extra care.</p>`
    : `<p style="background:#eaf6ec;border-left:4px solid #3a8f4b;padding:10px 12px"><strong>No pasted text was detected</strong> in any of the ${qTotal} reflection answers.</p>`;

  const reNote = reassigned ? `<p style="background:#eef3f7;padding:8px 12px;border-radius:4px"><em>This submission was reassigned to you. It was originally assigned to ${esc(reassigned)}.</em></p>` : '';
  const intro = (reassigned ? '' : '') + (isRe
    ? `<p>Hi ${esc(reviewer.name)},</p>
<p>A teacher just resubmitted a RISE video for evaluation. Note that <strong><u>this is a resubmission</u></strong> after their original submission${prevAt ? ' (' + esc(fmtDate(prevAt)) + ')' : ''} did not receive a passing evaluation. You were the reviewer for their previous submission. The details are below:</p>`
    : `<p>Hi ${esc(reviewer.name)},</p>
<p>A teacher just submitted a RISE video for evaluation. The details are below:</p>`);

  const cc = CAMPUS_CC[user.campus];
  const ccHtml = cc
    ? `<p>As a reminder, because this video comes from <strong>${esc(user.campus)}</strong>, please cc your evaluation to: ${cc.map(esc).join(', ')}.</p>`
    : '';

  const answers = lessons
    .map((l) => {
      const items = l.items
        .map((it, idx) => {
          const flag = it.pastes > 0
            ? `<div style="margin:4px 0 0;color:#9a5b00;font-size:13px">⚠ Pasted text detected (${it.pastes} time${it.pastes > 1 ? 's' : ''}, about ${it.pasteChars} characters).${it.pasteSample ? ' The paste began: “' + esc(it.pasteSample) + (it.pasteSample.length >= 160 ? '…' : '') + '”' : ''}</div>`
            : '';
          return `<div style="margin:0 0 14px">
<div style="font-weight:bold">${esc(idx + 1)}. ${esc(it.q)}</div>
<div style="margin:4px 0 0;padding:8px 10px;background:#f6f6f6;border-radius:4px;${it.pastes > 0 ? 'border-left:3px solid #e08a00;' : ''}">${nl2br(it.a)}</div>${flag}</div>`;
        })
        .join('');
      return `<h3 style="margin:22px 0 8px;border-bottom:1px solid #ddd;padding-bottom:4px">${esc(l.id)} ${esc(l.title)}</h3>${items}`;
    })
    .join('');

  const html = `${reNote}${intro}
<p>
<strong>Teacher Name:</strong> ${esc(user.name)}<br>
<strong>Teacher Email:</strong> ${esc(user.email)}<br>
<strong>Campus:</strong> ${esc(user.campus)}<br>
<strong>Highest standard taught:</strong> ${esc(user.standard)}<br>
<strong>Module:</strong> ${esc(mod.n)}: ${esc(mod.title)}<br>
<strong>Video Link:</strong> <a href="${esc(video)}">${esc(video)}</a>
</p>
${checklistBlock(checklist, observation)}
${pasteBanner}
<p><strong>In their self-reflection, the teacher thought the following went well in their lesson:</strong><br>&ldquo;${nl2br(wentWell)}&rdquo;</p>
<p><strong>The teacher said that if they were to do this lesson again, they would change the following:</strong><br>&ldquo;${nl2br(wouldChange)}&rdquo;</p>
<p><strong>They also requested the following feedback from you:</strong><br>&ldquo;${nl2br(feedbackReq)}&rdquo;</p>
<p>Please review the reflection answers below to ensure that the teacher gave thoughtful answers and did not use AI. Then please watch the video and complete your evaluation.</p>
${ccHtml}
<p>You can find the rubric for each module here: <a href="${esc(LINKS.rubrics)}">RISE Rubrics</a></p>
<p><strong>If the teacher passes,</strong> please include the following at the end of your email:<br>
"Now that you have met the requirements for the Capstone Demonstration and the Reflection Questions, please schedule a meeting with your principal. At this meeting you will go over your principal's observation of your class, the notes you have made in your <i>Teacher Resource Book</i>, and your checklist for all the learning and practice tasks from this module. Once your principal has signed off on those, you will be ready to move on to the next module!"</p>
<p>When you finish your evaluation, please mark it as completed here: <a href="${esc(LINKS.tracker)}">RISE Evaluation Tracker</a>. If you have any questions, you can reach out to me or check the <a href="${esc(LINKS.expectations)}">Evaluator Expectations</a> document.</p>
${reviewUrl ? `<p style="background:#eef3f7;border-left:4px solid #2b6f8f;padding:10px 12px"><strong>When you finish, record the result here (one click, no sign-in):</strong><br><a href="${esc(reviewUrl)}?s=passed" style="display:inline-block;margin:8px 8px 0 0;padding:7px 14px;background:#2f7d46;color:#fff;border-radius:5px;text-decoration:none">Mark as Passed</a><a href="${esc(reviewUrl)}?s=revise" style="display:inline-block;margin:8px 0 0;padding:7px 14px;background:#b46a00;color:#fff;border-radius:5px;text-decoration:none">Needs revision</a><br><span style="font-size:12px;color:#555">This only updates the site's tracker. You still send your evaluation to the teacher as usual.</span></p>` : ''}
<p>Thank you so much!<br>${esc(SENDER_SIGNATURE)}</p>
${qTotal === 0 ? '' : `<hr style="margin:26px 0;border:none;border-top:2px solid #ccc">
<h2 style="margin:0 0 4px">Reflection answers: Module ${esc(mod.n)}</h2>
<p style="color:#666;margin:0 0 6px">Submitted through ${esc(siteUrl)}</p>
${answers}`}`;

  return { subject, html };
}
