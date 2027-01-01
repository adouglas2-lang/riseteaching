import { CAMPUS_CC, LINKS, SENDER_SIGNATURE } from './config.js';

export const esc = (s) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const nl2br = (s) => esc(s).replace(/\r?\n/g, '<br>');

// Sends one email through the Google Apps Script relay (see apps-script/Code.gs).
export async function sendMail(env, { to, subject, html, cc, replyTo }) {
  if (!env.MAIL_RELAY_URL) {
    console.log('[mail not configured - not sent]', to, subject);
    return { ok: env.DEV === '1', error: 'MAIL_RELAY_URL is not set' };
  }
  try {
    const r = await fetch(env.MAIL_RELAY_URL, {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ secret: env.MAIL_SECRET, to, subject, html, cc: cc && cc.length ? cc.join(',') : undefined, replyTo }),
      redirect: 'follow',
    });
    const text = await r.text();
    let j;
    try { j = JSON.parse(text); } catch { return { ok: false, error: 'Unexpected relay response: ' + text.slice(0, 120) }; }
    return j.ok ? { ok: true, v: j.v || 1 } : { ok: false, error: j.error || 'relay error' };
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
  const { reviewer, user, isRe, reviewUrl } = p;
  const subject = isRe ? `Video Resubmission from ${user.name}` : `New RISE Video Submitted by ${user.name}`;
  const html = `<p>Hi ${esc(reviewer.name)},</p>
<p>A teacher just submitted a RISE video for evaluation. To complete the evaluation, please click on the link below.</p>
${reviewUrl ? `<p><a href="${esc(reviewUrl)}" style="display:inline-block;padding:10px 18px;background:#0f5c63;color:#fff;border-radius:6px;text-decoration:none;font-weight:bold">Open the evaluation page</a></p>
<p style="font-size:13px;color:#666">If the button does not work, copy this link into your browser:<br>${esc(reviewUrl)}</p>` : ''}
<p>Thank you!</p>`;

  return { subject, html };
}
