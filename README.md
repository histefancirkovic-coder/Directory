# Directory

Filterable directory of motion work for `stefancirkovic.com/directory`.

- `works.json` — the list of entries (edit this to add work)
- `directory.js` / `directory.css` — the widget, loaded on the Webflow page via jsDelivr
- `thumbs/` — custom thumbnails (for X, Instagram, LinkedIn, Pinterest, case studies)
- `demo/` — local preview (`python3 -m http.server`, then open `/demo/`)

## Adding an entry

```json
{
  "id": "ramp-glass",                       // unique, lowercase-with-dashes
  "title": "Introducing Glass",
  "client": "Ramp",
  "url": "https://www.youtube.com/watch?v=wxc_1JHVLlA",
  "year": 2026,
  "added": "2026-11-17",                    // used for "Newest" sorting within a year
  "duration": "1:48",                       // optional
  "description": "",                        // optional
  "type": ["Feature launch"],               // Feature launch, Promo, Demo, Explainer, Case study, Social
  "discipline": [],                         // Logo animation, Web motion, 3D, 2D, Editing, Storytelling
  "industry": ["Finance"],                  // Finance, Tech, AI, SaaS
  "tool": [],                               // After Effects, Lottie, Cavalry, Spline, Cinema 4D
  "thumbnail": "thumbs/ramp-glass.jpg"      // optional; full URL or path in this repo
}
```

- `source` is detected from the URL (YouTube, Vimeo, X, Pinterest, Instagram, LinkedIn, Framerate, Website).
- YouTube and Vimeo thumbnails are fetched automatically.
- New tag values not in the lists above appear in the filters automatically.
- The page reads `works.json` straight from GitHub, so changes show up within ~5 minutes.

## Webflow embed

```html
<div id="sc-directory"></div>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/histefancirkovic-coder/Directory@main/directory.css">
<script src="https://cdn.jsdelivr.net/gh/histefancirkovic-coder/Directory@main/directory.js" defer></script>
```

Widget changes go live via jsDelivr `@main` (cached up to ~12h; purge at https://www.jsdelivr.com/tools/purge). `works.json` is read from raw.githubusercontent.com and updates within ~5 minutes.

## Chrome extension (`extension/`)

Adds the page you're on to the directory in one click.

1. Download this repo (Code → Download ZIP) or the `extension` zip, unzip.
2. Chrome → `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → pick the `extension` folder.
3. Create a GitHub fine-grained token: Settings → Developer settings → Fine-grained tokens → *Only select repositories: Directory* → Permissions → **Contents: Read and write**.
4. Click the extension icon → paste the token → Save.

On any YouTube / Vimeo / X / Pinterest / Instagram / LinkedIn / case-study page: open the extension, check title, client and tags, pick a thumbnail (page image, screenshot, upload) and hit **Add to Directory**. If the link is already in the directory, the extension loads it so you can edit it.

### Importing a YouTube playlist

Open the playlist page (`youtube.com/playlist?list=…`, private playlists work too), click the extension, pick the tags for the whole batch and hit **Import**. It scrolls the playlist to load every video, skips anything already in the directory and adds the rest in one commit. Run it again later to pick up new additions.

## Tracker (automatic inbox)

Every morning a GitHub Action (`.github/workflows/tracker.yml`) checks the YouTube channels of the companies in `tracker/companies.json` and puts new videos into `inbox.json` with `"status": "pending"`. The directory page doesn't show the inbox — you review it in the extension (**Inbox** button): ✓ adds a video to `works.json`, ✕ skips it, and you can change the category before saving.

- **Filters** (`tracker/config.json`): Shorts are skipped, videos shorter than 10 s or longer than 5 min are skipped, and titles that look like webinars, podcasts, interviews, livestreams or events are skipped.
- **Length, livestream and language filters** need a free YouTube Data API key: add it as the `YOUTUBE_API_KEY` repository secret. Without it those filters are off (Shorts and title filters still work). `languages` in the config keeps only videos whose audio language is listed (`[]` keeps all).
- **Categories**: Feature launch, Announcement, Customer story, Promo, Demo, Other — guessed from the title and description. Optional: add an `ANTHROPIC_API_KEY` repository secret and Claude classifies instead (and also drops talking-head clips).
- **Companies**: edit `tracker/companies.json` (`youtube` holds channel IDs, `"active": false` pauses one).
- **Run now**: GitHub → Actions → Tracker → Run workflow.
- `tracker/seen.json` remembers every video already looked at, so nothing comes back after you skip it.
