// Turns the copied Wix pages (crawl/rise-site-content.json) + the reflection questions
// (content/questions.json) into public/content.json and public/img/*.
// Run:  node scripts/build-content.js
const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');

const root = path.join(__dirname, '..');
const crawl = JSON.parse(fs.readFileSync(path.join(root, 'crawl/rise-site-content.json'), 'utf8'));
const Q = JSON.parse(fs.readFileSync(path.join(root, 'content/questions.json'), 'utf8'));
const BASE = 'https://adouglas270.wixsite.com/rise-certification';
const log = [];

// ---- 1. Work out which Wix page is which ----
const byLabel = {};
const pageByUrl = {};
for (const [url, p] of Object.entries(crawl.pages)) pageByUrl[url] = p;
const lessonPage = {}; // "1.1" -> url
const modPage = {}; // n -> {intro, capstone}
for (const [url, p] of Object.entries(crawl.pages)) {
  const m = p.label.match(/^(\d)\.(\d)\b/);
  if (m) lessonPage[`${m[1]}.${m[2]}`] = url;
}
// Introduction / Capstone pages repeat the same label, so use the known order from the menu.
const introSlug = { 1: 'copy-of-module-1-1', 2: 'copy-of-module-2', 3: 'copy-of-module-3', 4: 'copy-of-module-4', 5: 'copy-of-module-5', 6: 'copy-of-module-6', 7: 'copy-of-module-7' };
const capSlug = { 1: 'copy-of-1-5-structuring-a-lesson', 2: 'copy-of-capstone-demonstration', 3: 'copy-of-capstone-demonstration-1', 4: 'copy-of-capstone-demonstration-2', 5: 'copy-of-capstone-demonstration-3', 6: 'copy-of-capstone-demonstration-4', 7: 'copy-of-capstone-demonstration-5' };
for (let n = 1; n <= 7; n++) modPage[n] = { intro: `${BASE}/${introSlug[n]}`, capstone: `${BASE}/${capSlug[n]}` };

// url -> in-app route (for rewriting links between Wix pages)
const routeByUrl = { [BASE]: '#/' };
for (let n = 1; n <= 7; n++) {
  routeByUrl[modPage[n].intro] = `#/m/${n}`;
  routeByUrl[modPage[n].capstone] = `#/c/${n}`;
  routeByUrl[`${BASE}/${n === 1 ? 'module-1' : ''}`] = routeByUrl[`${BASE}/${n === 1 ? 'module-1' : ''}`];
}
routeByUrl[`${BASE}/module-1`] = '#/m/1';
for (const [url, p] of Object.entries(crawl.pages)) {
  if (/^Module (\d)$/.test(p.label)) routeByUrl[url] = `#/m/${p.label.slice(-1)}`;
}
for (const [id, url] of Object.entries(lessonPage)) routeByUrl[url] = `#/l/${id}`;

// ---- 2. Images -> files ----
const imgFile = {};
const imgDir = path.join(root, 'public/img');
fs.mkdirSync(imgDir, { recursive: true });
let imgN = 0;
for (const [key, du] of Object.entries(crawl.imgs)) {
  const m = du.match(/^data:(image\/[\w+.-]+);base64,(.*)$/s);
  if (!m) { log.push('image failed: ' + key); continue; }
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/svg+xml': 'svg' }[m[1]] || 'img';
  const name = `p${String(++imgN).padStart(2, '0')}.${ext}`;
  fs.writeFileSync(path.join(imgDir, name), Buffer.from(m[2], 'base64'));
  imgFile[key] = '/img/' + name;
}

// ---- 3. HTML clean-up ----
function ytId(src) {
  try {
    const u = new URL(src);
    if (u.hostname.includes('youtu.be')) return { id: u.pathname.slice(1), t: u.searchParams.get('t') };
    if (u.hostname.includes('youtube.com')) {
      if (u.pathname.startsWith('/embed/')) return { id: u.pathname.split('/')[2] };
      return { id: u.searchParams.get('v'), t: u.searchParams.get('t') || u.searchParams.get('start') };
    }
  } catch { /* ignore */ }
  return null;
}
function fixEmbeds(html, vids, where) {
  return html.replace(/<div data-embed="video" data-comp="([^"]*)"><\/div>/g, (_, comp) => {
    const src = vids[comp];
    if (!src) { log.push(`${where}: video ${comp} has no link`); return '<p class="notice">A video belongs here, but its link could not be found.</p>'; }
    const y = ytId(src);
    if (y && y.id) {
      const start = y.t ? '?start=' + parseInt(y.t, 10) : '';
      return `<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${y.id}${start}" title="Lesson video" loading="lazy" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`;
    }
    log.push(`${where}: non-YouTube video ${src}`);
    return `<p><a href="${src}">Watch the video</a></p>`;
  });
}
const altFor = (alt) => (/\.(png|jpe?g|gif|webp)$/i.test(alt) || /^(Classroom|Student Paper Writing|Computre Lab|Writing with Pen|Image)$/i.test(alt) ? '' : alt);
function fixImages(html, where) {
  return html.replace(/<img data-src="([^"]+)" alt="([^"]*)" data-w="\d+">/g, (_, src, alt) => {
    const f = imgFile[src];
    if (!f) { log.push(`${where}: image not copied ${src.slice(-40)}`); return ''; }
    return `<img src="${f}" alt="${altFor(alt).replace(/"/g, '&quot;')}" loading="lazy">`;
  });
}
function fixLinks(html, where) {
  return html.replace(/<a href="([^"]+)">/g, (m, href) => {
    const clean = href.split('#')[0].split('?')[0].replace(/\/$/, '');
    if (routeByUrl[clean]) return `<a href="${routeByUrl[clean]}">`;
    if (clean.startsWith(BASE)) { log.push(`${where}: unmapped wix link ${href}`); return '<a href="#/">'; }
    return `<a href="${href}" target="_blank" rel="noopener">`;
  });
}
const dropFirstH1 = (html) => html.replace(/<h1>[\s\S]*?<\/h1>/, '');
const tidy = (html) => html.replace(/(<br>\s*)+<\/p>/g, '</p>').replace(/\n{2,}/g, '\n').replace(/<p>\s*<\/p>/g, '').replace(/<li>\s*<p>([\s\S]*?)<\/p>\s*<\/li>/g, '<li>$1</li>');

// ---- layout clean-up: make the copied Wix text read naturally ----
function isHeading(t) {
  t = t.trim();
  if (t.length < 10 || t.length > 90) return false;
  if (/^(Teacher|Student|Students|Me|Question|Answer):/i.test(t)) return false;
  if (/[.!,;:]$/.test(t)) return false;           // a real sentence, not a heading
  return true;
}
function layout(html) {
  html = html.replace(/<p>\s*<br>\s*/g, '<p>');                       // stray line break at the start of a paragraph
  html = html.replace(/<p>\s*<\/p>/g, '');
  // "Heading<br>text" typed as one paragraph -> a real sub-heading, then the paragraph
  html = html.replace(/<p>(?:<strong>)?([^<]{10,90}?)(?:<\/strong>)?<br>\s*/g, (m, t) => isHeading(t) ? `<h3>${t.trim()}</h3><p>` : m);
  // a bold line on its own -> sub-heading
  html = html.replace(/<p>\s*<strong>([^<]{6,100})<\/strong>\s*<\/p>/g, (m, t) => isHeading(t) ? `<h3>${t.trim()}</h3>` : m);
  // a short title on its own line (no full stop) -> sub-heading
  html = html.replace(/<p>([A-Z][^<.!?:;,]{4,60})<\/p>/g, (m, t) => (/^(Here|The following|This video)/i.test(t) || t.split(/\s+/).length > 8) ? m : `<h3>${t.trim()}</h3>`);
  html = html.replace(/<p>\s*<\/p>/g, '');
  // a sentence the Wix editor split into two paragraphs
  html = html.replace(/([a-z,])(<\/strong>)?<\/p>\s*<p>([a-z])/g, '$1$2 $3');
  // missing space after a full stop ("memorable.To give")
  html = html.replace(/>([^<]+)</g, (m, t) => '>' + t.replace(/([a-z]{2}[.!?])([A-Z][a-z]{2})/g, '$1 $2') + '<');
  // pictures that sit one after another go side by side (the lead banner photo stays on its own)
  let lead = '';
  const mm = html.match(/^\s*<img[^>]*>/);
  if (mm) { lead = mm[0]; html = html.slice(mm[0].length); }
  html = html.replace(/(?:<img[^>]*>\s*){2,}/g, (g) => `<div class="figs">${g.trim()}</div>`);
  return lead + html;
}

// ---- put each reflection question right after the passage / video it asks about ----
const loose = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '');
const NUM_WORDS = { 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six' };
function placeQuestions(html, l) {
  const $ = cheerio.load(html, null, false);
  const nodes = $.root().children().toArray();
  const texts = nodes.map((n) => loose($(n).text()));
  const videoAt = nodes.map((n, i) => ($(n).hasClass('video') ? i : -1)).filter((i) => i >= 0);
  const pos = l.questions.map((q, i) => {
    const a = q.after;
    if (!a) { log.push(`lesson ${l.id} question ${i + 1}: no "after" anchor; placed at the end`); return nodes.length; }
    const v = /^#v(\d+)$/.exec(a);
    if (v) {
      const at = videoAt[Number(v[1]) - 1];
      if (at === undefined) { log.push(`lesson ${l.id} question ${i + 1}: video ${v[1]} not found; placed at the end`); return nodes.length; }
      return at;
    }
    const key = loose(a);
    const hits = texts.map((t, k) => (t.includes(key) ? k : -1)).filter((k) => k >= 0);
    if (!hits.length) { log.push(`lesson ${l.id} question ${i + 1}: anchor "${a}" not found; placed at the end`); return nodes.length; }
    if (hits.length > 1) log.push(`lesson ${l.id} question ${i + 1}: anchor "${a}" matches ${hits.length} blocks; used the first`);
    return hits[0];
  });
  const order = l.questions.map((_, i) => i).sort((a, b) => pos[a] - pos[b] || a - b);
  l.questions = order.map((i) => l.questions[i]);
  const sortedPos = order.map((i) => pos[i]);
  const markers = new Map();
  sortedPos.forEach((p, k) => { if (!markers.has(p)) markers.set(p, []); markers.get(p).push(k); });
  let tail = '';
  for (const [p, ks] of markers) {
    const mk = `<!--Q:${ks.join(',')}-->`;
    if (p >= nodes.length) tail += mk; else $(nodes[p]).after(mk);
  }
  return $.root().html() + tail;
}
function renumberParts(html) {
  let k = 0;
  html = html.replace(/<h2>Part \d+:/g, () => `<h2>Part ${++k}:`);
  if (NUM_WORDS[k]) html = html.replace(/all (?:two|three|four|five|six) parts/, `all ${NUM_WORDS[k]} parts`);
  return html;
}

function prep(url, where) {
  const p = pageByUrl[url];
  if (!p) { log.push(`${where}: page missing ${url}`); return ''; }
  let h = p.html;
  h = fixEmbeds(h, p.vids || {}, where);
  h = fixImages(h, where);
  h = fixLinks(h, where);
  return tidy(h);
}
function h1Text(url) {
  const m = (pageByUrl[url]?.html || '').match(/<h1>([\s\S]*?)<\/h1>/);
  return m ? m[1].replace(/<[^>]+>/g, '').trim() : '';
}

// ---- 4. Assemble ----
const out = { home: '', modules: [] };
out.home = prep(BASE, 'home')
  .replace(/click on Module 1 on the menu above to begin!/, 'open <a href="#/m/1">Module 1</a> to begin!')
  .replace(/<h3>Ready to Get Started\?<\/h3>/, '<h3>Ready to Get Started?</h3>');

for (const m of Q.modules) {
  const intro = h1Text(modPage[m.n].intro);
  const mt = intro.match(/^Module \d:\s*(.*)$/);
  if (mt && mt[1] && mt[1] !== m.title) log.push(`module ${m.n} title: questions.json "${m.title}" -> site "${mt[1]}"`);
  const mod = {
    n: m.n,
    title: m.title,
    introHtml: layout(dropFirstH1(prep(modPage[m.n].intro, `m${m.n} intro`))),
    capstoneHtml: layout(dropFirstH1(prep(modPage[m.n].capstone, `m${m.n} capstone`))),
    lessons: [],
  };
  // The capstone used to send people to a Google Form; submission is now on the page.
  const before = mod.capstoneHtml;
  mod.capstoneHtml = mod.capstoneHtml.replace(/<li>(?:(?!<\/li>)[\s\S])*Google Form(?:(?!<\/li>)[\s\S])*<\/li>/, '<li>Scroll down to the <strong>Submit for review</strong> form on this page. Enter the link to your video and answer the three questions about your lesson. Your reflection answers from this module are sent to your reviewer automatically, along with your video, for evaluation by the RSO Learning Team.</li>');
  if (before === mod.capstoneHtml) log.push(`module ${m.n} capstone: no Google Form step found to replace`);

  for (const l of m.lessons) {
    const url = lessonPage[l.id];
    let html = url ? prep(url, `lesson ${l.id}`) : '';
    if (!url) log.push(`lesson ${l.id}: no Wix page`);
    html = layout(dropFirstH1(html));
    const hasQ = l.questions.length > 0;
    const re = /<h2>(Part \d+: Reflection Questions?)<\/h2>[\s\S]*?(?=<h2>|$)/;
    if (hasQ) {
      if (!re.test(html)) log.push(`lesson ${l.id}: has questions but no "Reflection Questions" heading found`);
      html = html.replace(re, '');            // the questions now sit inside the lesson itself
      html = placeQuestions(html, l);
      html = renumberParts(html);
    } else if (re.test(html)) {
      log.push(`lesson ${l.id}: Wix page has a Reflection section but no questions are defined`);
    }
    const lesson = { id: l.id, title: l.title, html, questions: l.questions };
    if (l.req) lesson.req = l.req;
    if (l.note) lesson.note = l.note;
    mod.lessons.push(lesson);
  }
  out.modules.push(mod);
}

fs.writeFileSync(path.join(root, 'public/content.json'), JSON.stringify(out));
fs.writeFileSync(path.join(root, 'content/questions.json'), JSON.stringify(Q, null, 2));
console.log(`images: ${imgN}, content.json: ${(JSON.stringify(out).length / 1024).toFixed(0)} KB`);
console.log(log.join('\n') || 'no warnings');
