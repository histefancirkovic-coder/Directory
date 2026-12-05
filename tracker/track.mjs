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
  '\\b(webinar|office hours|live ?stream|livestream|earnings|investor day|recording|trailer for our event)\\b', 'i');
const MAX_TALK_S = cfg.maxSecondsTalks ?? 7200;   // interviews and conference talks may be long
const TALK = { 'Interview': 1, 'Conference': 1 };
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

// Durations, live status and language come from the official YouTube Data API v3
// (free; add a YOUTUBE_API_KEY repository secret). Without a key these filters are skipped.
const YT_KEY = process.env.YOUTUBE_API_KEY;
const LANGS = cfg.languages || [];
const isoSecs = d => { const m = String(d || '').match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/); return m ? ((+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0)) : 0; };
async function videoDetails(ids) {
  const out = {};
  if (!YT_KEY) return out;
  for (let i = 0; i < ids.length; i += 50) {
    const url = 'https://www.googleapis.com/youtube/v3/videos?part=contentDetails,snippet,liveStreamingDetails,player&maxWidth=480&id=' + ids.slice(i, i + 50).join(',') + '&key=' + YT_KEY;
    try {
      const r = await fetch(url);
      if (!r.ok) { console.log('YouTube API error', r.status, (await r.text()).slice(0, 200)); break; }
      for (const v of (await r.json()).items || []) {
        out[v.id] = {
          seconds: isoSecs(v.contentDetails && v.contentDetails.duration),
          live: !!v.liveStreamingDetails,
          upcoming: !!(v.snippet && v.snippet.liveBroadcastContent !== 'none'),
          lang: (v.snippet && (v.snippet.defaultAudioLanguage || v.snippet.defaultLanguage)) || '',
          vertical: !!(v.player && v.player.embedHeight && v.player.embedWidth && +v.player.embedHeight > +v.player.embedWidth)
        };
      }
    } catch (e) { console.log('YouTube API error', e.message); break; }
  }
  return out;
}
function passes(info, cat) {
  if (!info) return true;
  const talk = TALK[cat];
  if (info.upcoming || (info.live && !talk)) return false;
  if (SKIP_SHORTS && info.vertical) return false;
  if (info.seconds && (info.seconds < MIN_S || info.seconds > (talk ? MAX_TALK_S : MAX_S))) return false;
  if (LANGS.length && info.lang && !LANGS.some(l => info.lang.toLowerCase().startsWith(l))) return false;
  return true;
}
const fmt = s => s ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : '';

/* ---------- category ---------- */
const RULES = [
  ['Versus',         /\b(vs\.?|versus|compared|comparison|alternatives? to|which is better)\b/i],
  ['Conference',     /\b(conference|summit|keynote|panel|on stage|main stage|live at|recap|event highlights|session)\b/i],
  ['Interview',      /\b(interview|podcast|episode|ep\.? ?\d+|fireside|in conversation|conversation with|sits? down with|joined .{2,40} (to discuss|on)|ama|q&a)\b/i],
  ['Announcement',   /\b(announc\w*|funding|raised?|series [a-f]\b|acqui\w*|partner(s|ship)? with|rebrand\w*|new ceo|ipo|milestone|we'?re joining|joins? forces)\b/i],
  ['Customer story', /\b(customers?|case study|testimonial|success story|how .{2,40} (uses?|used|scaled?|saves?|saved|grew|grows|runs?)|behind (the|\d)|in partnership with|powered by \w+)\b/i],
  ['Educational',    /\b(explained|what is|what are|why (do|does|is|are)|101|guide to|beginner'?s|learn|lesson|course|masterclass|academy|basics|fundamentals|tips|best practices|playbook|everything you need to know)\b/i],
  ['Demo',           /\b(how to|tutorial|walk ?through|demo|getting started|step[- ]by[- ]step|set ?up)\b/i],
  ['Ads',            /\b(commercial|tv spot|ads?|super bowl|tvc|campaign|bumper|\d{1,2}s (spot|cut)|:(06|15|30|60))\b/i],
  ['Promo',          /\b(brand film|anthem|promo|sizzle|brand video|manifesto)\b/i],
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
  const prompt = 'Classify each company video for a motion designer\'s reference library. Categories: "Feature launch" (a product or feature reveal), "Announcement" (company news: funding, rebrand, partnership, acquisition), "Customer story" (a customer or case-study video), "Ads" (a paid ad or commercial: TV spot, social ad, campaign cut), "Promo" (brand film, anthem, product promo that is not an ad), "Demo" (tutorial or walkthrough), "Versus" (a comparison of two products or companies), "Educational" (teaches a finance or business topic: explainers, guides, courses, tips), "Interview" (podcast, interview, fireside chat), "Conference" (keynote, panel, talk or recap from an event), "Other". Also say keep:false for webinars, product office hours, earnings calls and very short talking-head clips cut from longer videos. Reply with only a JSON array of {"i":number,"category":string,"keep":boolean}.\n\n' + list;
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

/* ---------- backfill: walk a channel's whole upload list (needs YOUTUBE_API_KEY) ---------- */
const BACKFILL = (process.env.BACKFILL || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const BACKFILL_SINCE = process.env.SINCE || cfg.backfillSince || '2024-12-01';
const ALIAS = { chatgpt: 'openai', claude: 'anthropic', '11labs': 'elevenlabs', 'eleven labs': 'elevenlabs', cursor: 'cursor (grok build)', 'grok build': 'cursor (grok build)' };
function wanted(c) {
  const n = c.name.toLowerCase();
  return BACKFILL.some(b => { const a = ALIAS[b] || b; return n === a || n.startsWith(a + ' ') || n.startsWith(a + '('); });
}
async function listUploads(channelId, sinceIso) {
  const out = [];
  let token = '';
  for (let page = 0; page < 60; page++) {
    const url = 'https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&maxResults=50&playlistId=UU' + channelId.slice(2) + (token ? '&pageToken=' + token : '') + '&key=' + YT_KEY;
    const r = await fetch(url);
    if (!r.ok) { console.log('Uploads list failed for', channelId, r.status, (await r.text()).slice(0, 160)); break; }
    const j = await r.json();
    let older = false;
    for (const it of j.items || []) {
      const id = it.contentDetails && it.contentDetails.videoId;
      const published = (it.contentDetails && it.contentDetails.videoPublishedAt) || (it.snippet && it.snippet.publishedAt) || '';
      if (!id || !published) continue;
      if (published < sinceIso) { older = true; continue; }
      out.push({ id, title: it.snippet.title || '', href: 'https://www.youtube.com/watch?v=' + id, published, description: it.snippet.description || '', views: 0 });
    }
    if (older || !j.nextPageToken) break;
    token = j.nextPageToken;
  }
  return out;
}

/* ---------- run ---------- */
const candidates = [];
let checked = 0, failed = [];
const queue = companies.filter(c => c.active !== false).flatMap(c => (c.youtube || []).map(ch => ({ c, ch })));
if (BACKFILL.length) {
  if (!YT_KEY) { console.log('BACKFILL needs YOUTUBE_API_KEY'); process.exit(1); }
  const hit = companies.filter(wanted);
  console.log('Backfill since ' + BACKFILL_SINCE + ': ' + hit.map(c => c.name).join(', '));
  const missing = BACKFILL.filter(b => !companies.some(c => { const a = ALIAS[b] || b; const n = c.name.toLowerCase(); return n === a || n.startsWith(a + ' ') || n.startsWith(a + '('); }));
  if (missing.length) console.log('Not in companies.json: ' + missing.join(', '));
  queue.length = 0;
  hit.forEach(c => (c.youtube || []).forEach(ch => queue.push({ c, ch })));
}
async function worker() {
  while (queue.length) {
    const { c, ch } = queue.shift();
    let entries;
    if (BACKFILL.length) {
      entries = await listUploads(ch, BACKFILL_SINCE);
    } else {
      const xml = await get('https://www.youtube.com/feeds/videos.xml?channel_id=' + ch);
      entries = xml ? parseFeed(xml) : null;
    }
    if (!entries) { failed.push(c.name); continue; }
    checked++;
    for (const v of entries) {
      if (!v.id || known.has(v.id) || seen[v.id]) continue;
      if (!BACKFILL.length && new Date(v.published).getTime() < since) continue;
      seen[v.id] = today;
      if (SKIP_SHORTS && v.href.includes('/shorts/')) continue;
      if (SKIP_RE.test(v.title)) continue;
      candidates.push({ ...v, company: c.name, segment: c.segment, industry: c.industry, channel: ch });
    }
  }
}
await Promise.all(Array.from({ length: 6 }, worker));

// durations / live / language (needs YOUTUBE_API_KEY)
const details = await videoDetails(candidates.map(v => v.id));
const kept = [];
for (const v of candidates) {
  const info = details[v.id];
  v.seconds = info ? info.seconds : 0;
  v.seconds = info ? info.seconds : 0;
  if (passes(info, ruleCategory(v))) kept.push(v);
}

// pending items added before the key existed: fill in durations and drop what fails the filters
let recheckDropped = 0;
if (YT_KEY) {
  const old = inbox.filter(x => x.status === 'pending' && !x.duration);
  const det = await videoDetails(old.map(x => ytId(x.url)));
  for (const x of old) {
    const info = det[ytId(x.url)];
    if (!info) continue;
    if (passes(info, x.type && x.type[0])) x.duration = fmt(info.seconds);
    else { x.status = 'filtered'; x.reviewed = today; recheckDropped++; }
  }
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
    industry: v.industry || [tech ? 'Tech' : 'Finance'],
    tool: [],
    segment: v.segment,
    status: 'pending',
    via: 'tracker'
  });
});

console.log(`Channels checked: ${checked}${failed.length ? ', failed: ' + failed.join(', ') : ''}`);
console.log(`New in feeds: ${candidates.length}, after filters: ${out.length}${ai ? ' (AI classified)' : ''}${YT_KEY ? '' : ' (no YOUTUBE_API_KEY: length/language filters off)'}`);
if (recheckDropped) console.log(`Removed ${recheckDropped} older pending videos that fail the filters`);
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
