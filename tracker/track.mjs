// Directory tracker — checks the YouTube channels in tracker/companies.json and puts
// new videos into inbox.json (status "pending") for review in the Chrome extension.
// Runs daily from .github/workflows/tracker.yml. Node 20+, no dependencies.
//
//   node tracker/track.mjs            normal run
//   DAYS=60 node tracker/track.mjs    look further back (only matters on the first run)
//   DRY=1 node tracker/track.mjs      print what would be added, write nothing

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const P = f => join(ROOT, f);
const read = (f, dflt) => (existsSync(P(f)) ? JSON.parse(readFileSync(P(f), 'utf8')) : dflt);
const write = (f, v) => writeFileSync(P(f), JSON.stringify(v, null, 2) + '\n');

const cfg = read('tracker/config.json', {});
const DAYS = +(process.env.DAYS || cfg.lookbackDays || 30);
const MIN_S = cfg.minSeconds ?? 10;
const MAX_S = cfg.maxSeconds ?? 300;
const SKIP_SHORTS = cfg.skipShorts ?? true;
const SKIP_RE = new RegExp(cfg.skipTitlePattern ||
  '\\b(webinar|podcast|episode|ep\\.? ?\\d+|live ?stream|livestream|ama|fireside|panel|keynote|office hours|session|summit|conference|interview|q&a|earnings|investor|full talk|recording|trailer for our event)\\b', 'i');
const DRY = !!process.env.DRY;

const companies = read('tracker/companies.json', []);
const works = read('works.json', []);
const inbox = read('inbox.json', []);
const seen = read('tracker/seen.json', {});

const ytId = u => (String(u).match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})/) || [])[1];
const known = new Set([...works, ...inbox].map(w => ytId(w.url)).filter(Boolean));
const since = Date.now() - DAYS * 864e5;
const today = new Date().toISOString().slice(0, 10);

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
  'Cookie': 'CONSENT=YES+cb; SOCS=CAI'
};
async function get(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: HEADERS });
      if (r.ok) return await r.text();
      if (r.status === 404) return null;
    } catch (e) { /* retry */ }
    await new Promise(res => setTimeout(res, 1500 * (i + 1)));
  }
  return null;
}
const unxml = s => String(s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

function parseFeed(xml) {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(m => {
    const e = m[1], f = re => (e.match(re) || [])[1] || '';
    return {
      id: f(/<yt:videoId>([^<]+)/),
      title: unxml(f(/<title>([^<]*)<\/title>/)),
      href: f(/<link rel="alternate" href="([^"]+)"/),
      published: f(/<published>([^<]+)/),
      description: unxml(f(/<media:description>([\s\S]*?)<\/media:description>/)),
      views: +f(/views="(\d+)"/) || 0
    };
  });
}

async function videoInfo(id) {
  const h = await get('https://www.youtube.com/watch?v=' + id);
  if (!h) return {};
  const len = +(h.match(/"lengthSeconds":"(\d+)"/) || [])[1] || 0;
  return { seconds: len, live: /"isLiveContent":true/.test(h), upcoming: /"isUpcoming":true/.test(h) };
}
const fmt = s => s ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : '';

/* ---------- category ---------- */
const RULES = [
  ['Announcement',   /\b(announc\w*|funding|raised?|series [a-f]\b|acqui\w*|partner(s|ship)? with|rebrand\w*|new ceo|ipo|milestone|we'?re joining|joins? forces)\b/i],
  ['Customer story', /\b(customers?|case study|testimonial|success story|how .{2,40} (uses?|used|scaled?|saves?|saved|grew|grows|runs?)|behind (the|\d)|in partnership with|powered by \w+)\b/i],
  ['Demo',           /\b(how to|tutorial|walk ?through|demo|getting started|step[- ]by[- ]step|explained|guide|tips|set ?up)\b/i],
  ['Promo',          /\b(campaign|commercial|brand film|anthem|super bowl|\bad\b|spot|tvc)\b/i],
  ['Feature launch', /\b(introduc\w*|launch\w*|now available|now live|new:|meet\b|unveil\w*|say hello|what'?s new|new feature|product update|coming soon|out now|is here|release\w*|new)\b/i]
];
function ruleCategory(v) {
  const t = v.title, d = v.description.slice(0, 400);
  for (const [cat, re] of RULES) if (re.test(t)) return cat;
  for (const [cat, re] of RULES) if (re.test(d)) return cat;
  return 'Other';
}

async function aiCategories(items) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key || !items.length) return null;
  const list = items.map((v, i) => `${i}. [${v.company}] ${v.title} (${fmt(v.seconds)}) — ${v.description.slice(0, 200).replace(/\s+/g, ' ')}`).join('\n');
  const prompt = 'Classify each company video for a motion designer\'s reference library. Categories: "Feature launch" (a product or feature reveal), "Announcement" (company news: funding, rebrand, partnership, acquisition), "Customer story" (a customer or case-study video), "Promo" (brand film, ad, campaign), "Demo" (tutorial or walkthrough), "Other". Also say keep:false for anything that is not a produced marketing video (talking-head clips, event recordings, webinars, podcasts, interviews, livestreams). Reply with only a JSON array of {"i":number,"category":string,"keep":boolean}.\n\n' + list;
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5', max_tokens: 4000, messages: [{ role: 'user', content: prompt }] })
    });
    if (!r.ok) { console.log('AI classify failed:', r.status, await r.text()); return null; }
    const j = await r.json();
    const text = j.content.map(c => c.text || '').join('');
    return JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1));
  } catch (e) { console.log('AI classify error:', e.message); return null; }
}

/* ---------- run ---------- */
const candidates = [];
let checked = 0, failed = [];
const queue = companies.filter(c => c.active !== false).flatMap(c => (c.youtube || []).map(ch => ({ c, ch })));
async function worker() {
  while (queue.length) {
    const { c, ch } = queue.shift();
    const xml = await get('https://www.youtube.com/feeds/videos.xml?channel_id=' + ch);
    if (!xml) { failed.push(c.name); continue; }
    checked++;
    for (const v of parseFeed(xml)) {
      if (!v.id || known.has(v.id) || seen[v.id]) continue;
      if (new Date(v.published).getTime() < since) continue;
      seen[v.id] = today;
      if (SKIP_SHORTS && v.href.includes('/shorts/')) continue;
      if (SKIP_RE.test(v.title)) continue;
      candidates.push({ ...v, company: c.name, segment: c.segment, channel: ch });
    }
  }
}
await Promise.all(Array.from({ length: 6 }, worker));

// durations (watch page), then length / live filter
const kept = [];
for (let i = 0; i < candidates.length; i += 6) {
  const batch = candidates.slice(i, i + 6);
  const infos = await Promise.all(batch.map(v => videoInfo(v.id)));
  batch.forEach((v, k) => {
    const info = infos[k];
    v.seconds = info.seconds || 0;
    if (info.live || info.upcoming) return;
    if (v.seconds && (v.seconds < MIN_S || v.seconds > MAX_S)) return;
    kept.push(v);
  });
}

const ai = await aiCategories(kept);
const out = [];
kept.forEach((v, i) => {
  const a = ai && ai.find(x => x.i === i);
  if (a && a.keep === false) return;
  const cat = (a && a.category) || ruleCategory(v);
  const tech = /big tech|productivity/i.test(v.segment);
  out.push({
    id: (v.company + '-' + v.title).toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 60) + '-' + v.id.slice(0, 4).toLowerCase(),
    title: v.title,
    client: v.company,
    url: 'https://www.youtube.com/watch?v=' + v.id,
    year: +v.published.slice(0, 4),
    added: today,
    published: v.published.slice(0, 10),
    duration: fmt(v.seconds),
    description: '',
    type: [cat],
    discipline: [],
    industry: [tech ? 'Tech' : 'Finance'],
    tool: [],
    segment: v.segment,
    status: 'pending',
    via: 'tracker'
  });
});

console.log(`Channels checked: ${checked}${failed.length ? ', failed: ' + failed.join(', ') : ''}`);
console.log(`New in feeds: ${candidates.length}, after filters: ${out.length}${ai ? ' (AI classified)' : ''}`);
out.forEach(o => console.log(`  + [${o.type[0]}] ${o.client}: ${o.title} (${o.duration})`));

if (!DRY) {
  // keep reviewed items for 90 days so they are never re-added, then drop them
  const cutoff = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
  const pruned = inbox.filter(x => x.status === 'pending' || (x.reviewed || x.added) >= cutoff);
  out.sort((a, b) => b.published.localeCompare(a.published));
  write('inbox.json', [...out, ...pruned]);
  const seenCut = new Date(Date.now() - 180 * 864e5).toISOString().slice(0, 10);
  write('tracker/seen.json', Object.fromEntries(Object.entries(seen).filter(([, d]) => d >= seenCut)));
}
