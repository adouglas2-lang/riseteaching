import { esc } from './email.js';
import { judge } from './rubrics.js';

const nl2br = (s) => esc(s).replace(/\r?\n/g, '<br>');
const btn = (href, label) => `<p style="margin:20px 0"><a href="${esc(href)}" style="display:inline-block;padding:11px 20px;background:#0f5c63;color:#fff;border-radius:6px;text-decoration:none;font-weight:bold">${esc(label)}</a></p>`;
const commentBlock = (c) => (c && c.trim() ? `<p style="margin:16px 0 4px"><strong>My comments for you</strong></p><div style="padding:10px 14px;background:#f6f4ee;border-radius:6px">${nl2br(c)}</div>` : '');

// The email the evaluator's decision sends to the teacher.
// p: { outcome: 'passed'|'revise'|'ai', teacher, mod, rubric (RUBRICS entry), checks, comment, evaluator, siteUrl }
export function outcomeEmail(p) {
  const { outcome, teacher, mod, checks, comment, evaluator, siteUrl } = p;
  const base = String(siteUrl || 'https://riseteaching.org').replace(/\/$/, '');
  const first = String(teacher.name || '').split(/\s+/)[0] || 'there';
  const modLine = `<strong>Module ${esc(mod.n)}: ${esc(mod.title)}</strong>`;
  const sign = `<p style="margin-top:22px">${outcome === 'passed' ? 'Thank you for all your hard work!' : 'You can reply to this email with any questions.'}<br>${esc(evaluator.name)}<br><span style="color:#666;font-size:13px">RISE Evaluator</span></p>`;

  if (outcome === 'passed') {
    const j = judge(mod.n, checks);
    const opts = j.optDone.length ? `<div style="background:#eaf6ec;border-left:4px solid #3a8f4b;padding:10px 14px;margin:14px 0"><strong>What I saw in your lesson</strong><br>All required items on the rubric, plus:<ul style="margin:6px 0 0">${j.optDone.map((x) => `<li>${esc(x.t)}</li>`).join('')}</ul></div>` : '';
    return {
      subject: `RISE Module ${mod.n} evaluation: you passed`,
      html: `<p>Hi ${esc(first)},</p>
<p>Congratulations! I have finished evaluating your ${modLine} materials, and <strong style="color:#1f6a37">you passed</strong>.</p>${opts}${commentBlock(comment)}
<p style="margin:16px 0 4px"><strong>Your next step</strong></p>
<p>Now that you have met the requirements for the Capstone Demonstration and the Reflection Questions, please schedule a meeting with your principal. At this meeting you will go over your principal's observation of your class, the notes you have made in your <i>Teacher Resource Book</i>, and your checklist for all the learning and practice tasks from this module. Once your principal has signed off on those, you will be ready to move on to the next module!</p>
${mod.n < 7 ? btn(`${base}/#/m/${mod.n + 1}`, `Open Module ${mod.n + 1} on riseteaching.org`) + `<p style="font-size:13px;color:#555;margin-top:-10px">Module ${mod.n + 1} is now unlocked on your account.</p>` : ''}${sign}`,
    };
  }

  if (outcome === 'revise') {
    const j = judge(mod.n, checks);
    const todo = [];
    if (j.missingReq.length) todo.push(`<strong>Required, not yet shown:</strong><ul style="margin:4px 0 8px">${j.missingReq.map((x) => `<li>${esc(x.t)}</li>`).join('')}</ul>`);
    if (j.optShort) todo.push(`<strong>You also need ${j.optShort} more of these:</strong><ul style="margin:4px 0 0">${j.optTodo.map((x) => `<li>${esc(x.t)}</li>`).join('')}</ul>`);
    return {
      subject: `RISE Module ${mod.n} evaluation: next steps`,
      html: `<p>Hi ${esc(first)},</p>
<p>Thank you for submitting your ${modLine} Capstone Demonstration. I watched your video and read your reflections. The lesson did not yet meet every part of the rubric, so <strong style="color:#8a4a00">you have not passed yet</strong>. Many strong teachers need a second try, and the notes below show what to work on.</p>
${todo.length ? `<div style="background:#fdf1dc;border-left:4px solid #c27a00;padding:10px 14px;margin:14px 0"><strong>Still to show in your lesson</strong><br>${todo.join('')}</div>` : ''}${commentBlock(comment)}
<p style="margin:16px 0 4px"><strong>What to do next</strong></p>
<ol style="margin:0 0 8px;padding-left:22px">
<li><strong>Meet with your mentor teacher.</strong> Go through the items above together and plan a new lesson that shows them.</li>
<li><strong>Record another Capstone Demonstration</strong> of that lesson.</li>
<li><strong>Resubmit it on riseteaching.org.</strong> Open Module ${esc(mod.n)}, choose "Capstone &amp; submit," paste the new video link and submit again. It will come back to me.</li>
</ol>${btn(`${base}/#/c/${mod.n}`, `Go to the Module ${mod.n} capstone page`)}${sign}`,
    };
  }

  // AI
  return {
    subject: `RISE Module ${mod.n}: please redo your reflection questions`,
    html: `<p>Hi ${esc(first)},</p>
<p>You recently submitted your RISE Module ${esc(mod.n)} materials for evaluation, but in going through your materials, it is apparent that you used Artificial Intelligence to complete the written reflection questions. The entire point of the reflection questions is that you are supposed to reflect on what you are seeing and doing in the classroom, so having artificial intelligence do this for you makes the entire exercise pointless.</p>
<p>As teachers, we stress for our students that the work they turn in for us needs to be their own. If a student turned in an assignment for you that was completed by their friend or by AI, I am sure that you would be equally concerned about what that student was doing and how much of the material they actually understood.</p>
<p>Please go back through the module, do the readings, and watch the videos. Then please complete the reflection questions on your own. After you have done so, you may resubmit Module ${esc(mod.n)} for evaluation on riseteaching.org, the same way you did before. Please let me know if you have any questions.</p>
<div style="background:#efeaf8;border-left:4px solid #4a2f86;padding:10px 14px;margin:14px 0">I have cleared your Module ${esc(mod.n)} reflection answers on the site so you can write them fresh. Your video does not need to be re-recorded unless I tell you otherwise.</div>
${btn(`${base}/#/m/${mod.n}`, `Go to Module ${mod.n}`)}
<p style="margin-top:22px">Thank you,<br>${esc(evaluator.name)}<br><span style="color:#666;font-size:13px">RISE Evaluator</span></p>`,
  };
}
