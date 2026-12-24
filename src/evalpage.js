import { esc } from './email.js';
import { RUBRICS } from './rubrics.js';

const nl2br = (s) => esc(s).replace(/\r?\n/g, '<br>');

// Turns a pasted video link into something that can play on the page. null = not embeddable.
export function embedUrl(link) {
  let u;
  try { u = new URL(link); } catch { return null; }
  const h = u.hostname.replace(/^www\./, '').replace(/^m\./, '');
  let m;
  if (h === 'youtu.be') { m = u.pathname.match(/^\/([\w-]{6,})/); if (m) return `https://www.youtube-nocookie.com/embed/${m[1]}`; }
  if (h === 'youtube.com' || h === 'youtube-nocookie.com') {
    if (u.searchParams.get('v')) return `https://www.youtube-nocookie.com/embed/${u.searchParams.get('v').replace(/[^\w-]/g, '')}`;
    m = u.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{6,})/); if (m) return `https://www.youtube-nocookie.com/embed/${m[1]}`;
  }
  if (h === 'drive.google.com') {
    m = u.pathname.match(/\/file\/d\/([\w-]+)/) || (u.searchParams.get('id') ? [0, u.searchParams.get('id')] : null);
    if (m) return `https://drive.google.com/file/d/${m[1]}/preview`;
  }
  if (h === 'vimeo.com') { m = u.pathname.match(/^\/(\d+)/); if (m) return `https://player.vimeo.com/video/${m[1]}`; }
  return null;
}

const css = `*{box-sizing:border-box}body{margin:0;background:#faf7ef;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#23302f;line-height:1.5}
.top{background:#0f5c63;color:#fff;padding:14px 28px;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}.top b{font-family:Georgia,serif;font-size:20px}
.wrap{max-width:1180px;margin:0 auto;padding:26px 28px 60px}h1{font-family:Georgia,serif;font-size:32px;margin:0;color:#0a4249}h2{font-family:Georgia,serif;font-size:23px;margin:0 0 10px;color:#0a4249}
.pill{display:inline-block;font-size:13px;font-weight:600;padding:4px 12px;border-radius:99px;background:#e4efef;color:#0a4249;margin:0 6px 6px 0}.pill.w{background:#fdf1dc;color:#7a4a00}
.row{display:flex;flex-wrap:wrap;gap:24px;align-items:flex-start}.card{background:#fff;border:1px solid #e3ddcf;border-radius:10px;padding:18px 22px}
.vid{position:relative;background:#14201f;border-radius:10px;aspect-ratio:16/9;overflow:hidden}.vid iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
.novid{display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;color:#fff;text-align:center;padding:24px}
label.ck{display:flex;gap:10px;padding:8px 2px;cursor:pointer;font-size:15px}label.ck input{width:22px;height:22px;flex:none;accent-color:#0f5c63;margin-top:2px}
.gh{display:flex;justify-content:space-between;border-bottom:2px solid #0f5c63;padding-bottom:6px;margin:16px 0 4px;font-size:14px;text-transform:uppercase;letter-spacing:.03em;font-weight:700;color:#0a4249}
textarea{width:100%;min-height:130px;font:inherit;padding:12px;border:1px solid #b9b2a2;border-radius:8px}
button{font:inherit;font-weight:700;border:0;border-radius:8px;padding:13px 24px;font-size:17px;cursor:pointer;min-height:48px;color:#fff}button:disabled{background:#d9d5c9!important;color:#5a6664;cursor:not-allowed}
.ans{background:#f6f4ee;border-radius:6px;padding:8px 12px;font-size:15px}.ans.p{border-left:3px solid #e08a00}.flag{font-size:13px;color:#8a5200;font-weight:600;margin-top:4px}
.q{font-weight:700;font-size:14px;color:#3d4a49;margin:14px 0 6px}.note{padding:12px 16px;border-radius:8px;background:#f3efe4;margin:18px 0 0}
#modal{position:fixed;inset:0;background:rgba(20,32,31,.6);display:none;align-items:flex-start;justify-content:center;overflow:auto;padding:30px 12px;z-index:9}
#modal .box{background:#fff;border-radius:12px;max-width:720px;width:100%;padding:24px 28px}#modal iframe{width:100%;height:420px;border:1px solid #ddd;border-radius:8px}
.done{background:#eaf6ec;border-left:4px solid #3a8f4b;padding:14px 18px;border-radius:6px;margin:0 0 20px}`;

export function evalPageHtml({ s, lessons, mod, rubric, siteUrl, saved, ccList }) {
  const emb = embedUrl(s.video_link);
  const pasteTotal = lessons.reduce((n, l) => n + l.items.filter((i) => i.pastes > 0).length, 0);
  const qTotal = lessons.reduce((n, l) => n + l.items.length, 0);
  const R = RUBRICS[s.module];
  const finished = s.outcome_at && s.review_status !== 'pending';
  const label = { passed: 'Passed', revise: 'Did not pass', ai: 'AI used on the reflection questions' }[s.review_status] || s.review_status;
  const date = (ms) => new Date(ms).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/New_York' });
  const checks = saved || {};
  const item = (x) => `<label class="ck"><input type="checkbox" data-id="${esc(x.id)}" data-g="${R.req.includes(x) ? 'r' : 'o'}"${checks[x.id] ? ' checked' : ''}${finished ? ' disabled' : ''}><span>${esc(x.t)}</span></label>`;
  const answers = lessons.map((l) => `<div class="q" style="font-size:15px;color:#0a4249;border-bottom:1px solid #e3ddcf;padding-bottom:4px">${esc(l.id)} ${esc(l.title)}</div>` + l.items.map((it, i) => `<div class="q">${i + 1}. ${esc(it.q)}</div><div class="ans${it.pastes ? ' p' : ''}">${nl2br(it.a)}</div>${it.pastes ? `<div class="flag">Pasted text detected: ${it.pastes} time${it.pastes > 1 ? 's' : ''}, about ${it.pasteChars} characters${it.pasteSample ? '. It began: “' + esc(it.pasteSample) + '”' : ''}</div>` : ''}`).join('')).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Evaluate ${esc(s.uname)}, Module ${esc(s.module)}</title><style>${css}</style></head><body>
<div class="top"><b>RISE <span style="font:500 12px system-ui;letter-spacing:.12em;text-transform:uppercase">Evaluator</span></b><span>Evaluating as <strong>${esc(s.reviewer_name)}</strong>. This page is your private link; no sign-in needed.</span></div>
<div class="wrap">
${finished ? `<div class="done"><strong>Result sent: ${esc(label)}.</strong> The teacher was emailed on ${esc(date(s.outcome_at))}. This page is now read-only.</div>` : ''}
<div style="display:flex;flex-wrap:wrap;gap:16px;justify-content:space-between;margin-bottom:20px"><div>
<div style="font-size:13px;letter-spacing:.04em;text-transform:uppercase;color:#5a6664">Submission #${s.id} &middot; Module ${esc(s.module)}: ${esc(mod.title)}</div>
<h1>${esc(s.uname)}</h1><div style="color:#3d4a49">${esc(s.campus)} campus &middot; ${esc(s.uemail)} &middot; highest standard ${esc(s.standard)}</div></div>
<div><span class="pill">Language: ${esc(s.language || 'English')}</span><span class="pill w">Submitted ${esc(date(s.created_at))}</span><span class="pill">${s.is_resubmission ? 'Resubmission' : 'First submission'}</span></div></div>
<div class="row"><div style="flex:1 1 560px;min-width:0">
<div class="vid">${emb ? `<iframe src="${esc(emb)}" allow="fullscreen; picture-in-picture" allowfullscreen title="Capstone video"></iframe>` : `<div class="novid"><div style="font-size:18px;margin-bottom:10px">This link cannot play on this page.</div><a href="${esc(s.video_link)}" target="_blank" rel="noopener" style="color:#f4b860">Open the video in a new tab</a></div>`}</div>
<div style="display:flex;justify-content:space-between;gap:12px;margin-top:8px;font-size:14px;flex-wrap:wrap"><span style="color:#5a6664">If the video says it is private, ask the teacher to share it, then reload.</span><a href="${esc(s.video_link)}" target="_blank" rel="noopener" style="color:#0f5c63">Open in a new tab &#8599;</a></div></div>
<div class="card" style="flex:1 1 360px;min-width:0"><h2>Module ${esc(s.module)} rubric</h2><div style="font-size:14px;color:#3d4a49;margin-bottom:6px">Tick each element you saw in the video.</div>
<div class="gh"><span>${R.opt.length ? 'All of these are required' : 'All of these are required'}</span><span id="rc"></span></div>${R.req.map(item).join('')}
${R.opt.length ? `<div class="gh"><span>Plus at least ${R.optMin} of these</span><span id="oc"></span></div>${R.opt.map(item).join('')}` : ''}</div></div>

<div class="row" style="margin-top:30px"><div style="flex:1 1 480px;min-width:0"><h2>The teacher's reflection on this lesson</h2><div class="card">
<div class="q" style="margin-top:0">What went well</div><div class="ans">${nl2br(s.went_well)}</div><div class="q">What they would change</div><div class="ans">${nl2br(s.would_change)}</div><div class="q">Feedback they asked for</div><div class="ans">${nl2br(s.feedback_req)}</div></div></div>
<div style="flex:1 1 480px;min-width:0"><h2>Reflection answers</h2><div style="margin:-4px 0 10px;font-size:14px">${qTotal} answers &middot; ${pasteTotal ? `<strong style="color:#8a5200">${pasteTotal} had pasted text</strong>` : 'no pasted text detected'}</div><div class="card" style="max-height:560px;overflow:auto">${answers || '<p>No reflection questions in this module.</p>'}</div></div></div>

<div class="card" style="margin-top:30px"><h2>Your comments for the teacher</h2><div style="font-size:14px;color:#3d4a49;margin-bottom:10px">These go into the email word for word. You will see the whole email before anything is sent.</div>
<textarea id="cm"${finished ? ' disabled' : ''}>${esc(finished ? s.eval_comment || '' : '')}</textarea>
<div class="note" id="msg"></div>
${finished ? '' : `<div style="display:flex;flex-wrap:wrap;gap:12px;margin-top:16px;align-items:center">
<button id="bp" style="background:#2f7d46">Passed</button><button id="bf" style="background:#a65a00">Did not pass</button><span style="flex:1"></span><button id="ba" style="background:#fff;color:#4a2f86;border:2px solid #4a2f86">AI was used on the reflection questions</button></div>
<div style="margin-top:8px;font-size:13px;color:#5a6664">The AI button needs no rubric or comments. It clears this module's reflection answers so the teacher must rewrite them.</div>`}</div></div>
<div id="modal"><div class="box"><h2 id="mt"></h2><div id="mh" style="font-size:14px;line-height:1.7;margin-bottom:10px"></div><iframe id="mf" sandbox title="Email preview"></iframe><p id="me" style="color:#a02020"></p>
<div style="display:flex;gap:12px;flex-wrap:wrap"><button id="ms" style="background:#0f5c63">Send to the teacher</button><button id="mc" style="background:#fff;color:#23302f;border:1px solid #b9b2a2">Go back</button></div></div></div>
<script>
const TOKEN=${JSON.stringify(s.review_token)},NREQ=${R.req.length},OPTMIN=${R.optMin},KEY='rise-eval-'+TOKEN;
const $=(q)=>document.querySelector(q),boxes=[...document.querySelectorAll('input[data-id]')];
try{const d=JSON.parse(sessionStorage.getItem(KEY)||'null');if(d&&!boxes.some(b=>b.disabled)){boxes.forEach(b=>b.checked=!!d.c[b.dataset.id]);$('#cm').value=d.t||''}}catch(e){}
function st(){const r=boxes.filter(b=>b.dataset.g==='r'&&b.checked).length,o=boxes.filter(b=>b.dataset.g==='o'&&b.checked).length;
 $('#rc').textContent=r+' of '+NREQ;if($('#oc'))$('#oc').textContent=o+' of '+OPTMIN+' needed';
 const ok=r===NREQ&&o>=OPTMIN,miss=NREQ-r,short=Math.max(0,OPTMIN-o),parts=[];
 if(miss)parts.push(miss+' required item'+(miss>1?'s':'')+' not ticked');if(short)parts.push(short+' more optional item'+(short>1?'s':'')+' needed');
 $('#msg').innerHTML=ok?'<strong style="color:#1f6a37">Every required item is ticked'+(OPTMIN?' and at least '+OPTMIN+' optional items':'')+'.</strong> The teacher can pass.':'<strong style="color:#8a4a00">'+parts.join(', ')+'.</strong> A teacher cannot pass until every required item'+(OPTMIN?' and '+OPTMIN+' optional items':'')+' are ticked.';
 if($('#bp')){$('#bp').disabled=!ok;$('#bf').disabled=ok}
 try{const c={};boxes.forEach(b=>c[b.dataset.id]=b.checked);sessionStorage.setItem(KEY,JSON.stringify({c,t:$('#cm').value}))}catch(e){}}
boxes.forEach(b=>b.onchange=st);$('#cm').oninput=st;st();
let cur='';
async function call(send){const c={};boxes.forEach(b=>c[b.dataset.id]=b.checked);
 const r=await fetch('/api/review/'+TOKEN+'/eval',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({outcome:cur,checks:c,comment:$('#cm').value,send})});return r.json().then(j=>({ok:r.ok,j}))}
async function open_(o){cur=o;$('#me').textContent='';const {ok,j}=await call(false);if(!ok){alert(j.error||'Something went wrong.');return}
 $('#mt').textContent={passed:'Send the Passed email?',revise:'Send the Did not pass email?',ai:'Send the AI email?'}[o];
 const e=(s)=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;');
 $('#mh').innerHTML='<div><strong>To:</strong> '+e(j.to)+'</div><div><strong>Cc:</strong> '+e(j.cc.join(', ')||'none')+'</div><div><strong>Replies go to:</strong> '+e(j.replyTo)+'</div><div><strong>Subject:</strong> '+e(j.subject)+'</div>';
 $('#mf').srcdoc='<body style="font-family:system-ui;font-size:15px;line-height:1.55;padding:6px 14px">'+j.html;$('#modal').style.display='flex';$('#ms').disabled=false}
if($('#bp')){$('#bp').onclick=()=>open_('passed');$('#bf').onclick=()=>open_('revise');$('#ba').onclick=()=>open_('ai')}
$('#mc').onclick=()=>$('#modal').style.display='none';
$('#ms').onclick=async()=>{$('#ms').disabled=true;const {ok,j}=await call(true);if(!ok){$('#me').textContent=j.error||'Could not send. Please try again.';$('#ms').disabled=false;return}
 try{sessionStorage.removeItem(KEY)}catch(e){}location.reload()};
</script></body></html>`;
}
