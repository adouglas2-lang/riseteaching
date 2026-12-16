import { CAMPUS_CC, LINKS, SENDER_SIGNATURE } from './config.js';

export const esc = (s) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const nl2br = (s) => esc(s).replace(/\r?\n/g, '<br>');

// Sends one email through the Google Apps Script relay (see apps-script/Code.gs).
export async function sendMail(env, { to, subject, html, from, replyTo, cc }) {
  if (!env.MAIL_RELAY_URL) {
    console.log('[mail not configured - not sent]', to, subject);
    return { ok: env.DEV === '1', error: 'MAIL_RELAY_URL is not set' };
  }
  try {
    const r = await fetch(env.MAIL_RELAY_URL, {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ secret: env.MAIL_SECRET, to, subject, html, from, replyTo, cc }),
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

const fmtDate = (ms) =>
  new Date(ms).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/New_York' });

// Short notice a reviewer receives when a teacher submits a module. The evaluation itself is
// written on the site at reviewUrl (no sign-in; the link is the credential).
export function reviewerEmail(p) {
  const { reviewer, user, mod, isRe, prevAt, reviewUrl, reassigned } = p;
  const subject = isRe ? `Video Resubmission from ${user.name}` : `New RISE Evaluation to Complete: ${user.name}`;
  const reNote = reassigned ? `<p style="background:#eef3f7;padding:8px 12px;border-radius:4px"><em>This submission was reassigned to you. It was originally assigned to ${esc(reassigned)}.</em></p>` : '';
  const intro = isRe
    ? `<p>Hi ${esc(reviewer.name)},</p>
<p>You have a new evaluation to complete. This is a <strong><u>resubmission</u></strong>${prevAt ? ' of the submission from ' + esc(fmtDate(prevAt)) : ''}, which did not receive a passing evaluation. You were the reviewer for the previous submission.</p>`
    : `<p>Hi ${esc(reviewer.name)},</p>
<p>You have a new evaluation to complete.</p>`;
  const html = `${reNote}${intro}
<p>
<strong>Teacher:</strong> ${esc(user.name)} (${esc(user.campus)})<br>
<strong>Module:</strong> ${esc(mod.n)}: ${esc(mod.title)}
</p>
<p>Everything you need is on one page: the video, the rubric for this module, the teacher's self-reflection, and a box to write your evaluation. When you send it, the site emails it to the teacher and copies the right people for you. There is nothing to copy and paste.</p>
<p><a href="${esc(reviewUrl)}" style="display:inline-block;padding:11px 20px;background:#2b6f8f;color:#fff;border-radius:6px;text-decoration:none;font-weight:bold">Open the evaluation page</a></p>
<p style="font-size:13px;color:#555">No sign-in is needed. Please do not forward this email, because the link lets whoever has it send the evaluation. If the button does not work, paste this address into your browser:<br>${esc(reviewUrl)}</p>
<p>If you have questions, check the <a href="${esc(LINKS.expectations)}">Evaluator Expectations</a> document or reply to this email.</p>
<p>Thank you so much!<br>${esc(SENDER_SIGNATURE)}</p>`;
  return { subject, html };
}

export const PASS_PARAGRAPH = `Now that you have met the requirements for the Capstone Demonstration and the Reflection Questions, please schedule a meeting with your principal. At this meeting you will go over your principal's observation of your class, the notes you have made in your Teacher Resource Book, and your checklist for all the learning and practice tasks from this module. Once your principal has signed off on those, you will be ready to move on to the next module!`;

// The email the site sends to the teacher once the reviewer submits their evaluation.
export function teacherEvaluationEmail({ teacher, reviewer, mod, status, text }) {
  const passed = status === 'passed';
  const subject = passed
    ? `Your RISE Module ${mod.n} video evaluation: Passed`
    : `Your RISE Module ${mod.n} video evaluation: revision needed`;
  const html = `<p>Hi ${esc(teacher.name)},</p>
<p>Your Module ${esc(mod.n)} (${esc(mod.title)}) video has been evaluated by ${esc(reviewer.name)}.</p>
<p><strong>Result: ${passed ? 'Passed' : 'Needs revision'}</strong></p>
<div style="margin:14px 0;padding:12px 14px;background:#f6f6f6;border-radius:6px">${nl2br(text)}</div>
${passed
    ? `<p>${esc(PASS_PARAGRAPH)}</p>`
    : `<p>Please work with your mentor teacher to design and record another lesson, then resubmit it on the RISE site.</p>`}
<p>You can reply to this email to reach ${esc(reviewer.name)} directly.</p>
<p>${esc(reviewer.name)}<br>RISE Teacher Certification</p>`;
  return { subject, html };
}

// Reminder to a reviewer who has not yet sent an evaluation. day = 7 or 12 (days since submission); deadline is day 14.
export function reminderEmail({ reviewer, teacher, mod, day, dueAt, reviewUrl }) {
  const left = 14 - day;
  const subject = day >= 12
    ? `Reminder: evaluation for ${teacher.name} is due in ${left} days`
    : `Reminder: you have an evaluation waiting for ${teacher.name}`;
  const html = `<p>Hi ${esc(reviewer.name)},</p>
<p>${day >= 12
    ? `This is a reminder that evaluations are due <strong>14 days after the teacher submits</strong>. Your evaluation for the Module ${esc(mod.n)} video from ${esc(teacher.name)} is due on <strong>${esc(fmtDate(dueAt))}</strong>, which is ${left} days from now.`
    : `A week ago, ${esc(teacher.name)} submitted a Module ${esc(mod.n)} (${esc(mod.title)}) video, and your evaluation has not been sent yet. Evaluations are due <strong>14 days after submission</strong>, which is <strong>${esc(fmtDate(dueAt))}</strong>.`}</p>
<p><a href="${esc(reviewUrl)}" style="display:inline-block;padding:11px 20px;background:#2b6f8f;color:#fff;border-radius:6px;text-decoration:none;font-weight:bold">Open the evaluation page</a></p>
<p style="font-size:13px;color:#555">If you already sent your evaluation, thank you, and please ignore this message.</p>
<p>Thank you so much!<br>${esc(SENDER_SIGNATURE)}</p>`;
  return { subject, html };
}
