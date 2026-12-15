// Turns the copied Wix pages (crawl/rise-site-content.json) + the reflection questions
// (content/questions.json) into public/content.json and public/img/*.
// Run:  node scripts/build-content.js
const fs = require('fs');
const path = require('path');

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
    introHtml: dropFirstH1(prep(modPage[m.n].intro, `m${m.n} intro`)),
    capstoneHtml: dropFirstH1(prep(modPage[m.n].capstone, `m${m.n} capstone`)),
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
    html = dropFirstH1(html);
    const hasQ = l.questions.length > 0;
    const re = /<h2>(Part \d+: Reflection Questions?)<\/h2>[\s\S]*?(?=<h2>|$)/;
    if (re.test(html)) {
      if (hasQ) html = html.replace(re, (_, title) => `<h2>${title}</h2><!--QUESTIONS-->`);
      else { log.push(`lesson ${l.id}: Wix page has a Reflection section but no questions are defined`); }
    } else if (hasQ) log.push(`lesson ${l.id}: has questions but no "Reflection Questions" heading found (questions will be added at the end)`);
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
