/*!
 * Directory — Inbox review (full screen)
 * Opens on stefancirkovic.com/directory#inbox. Loaded by directory.js only when the hash is #inbox.
 * Reads/writes inbox.json and works.json through the GitHub API with the token the extension hands over
 * (sessionStorage, this tab only) or one pasted here.
 */
(function () {
  'use strict';
  if (window.__scdInbox) { window.__scdInbox.open(); return; }
  if (document.getElementById('scd-ib')) return; // already opened by the other loader (site or extension)

  var REPO = 'histefancirkovic-coder/Directory';
  var TYPES = ['Feature launch', 'Announcement', 'Customer story', 'Interview', 'Conference', 'Versus', 'Educational', 'Ads', 'Promo', 'Demo', 'Explainer', 'Case study', 'Other'];
  var SAVE_DELAY = 1200; // ms after the last decision

  var S = { token: '', items: [], sha: null, cur: -1, decision: {}, cat: {}, ill: {}, filter: 'All', company: '', saving: false, unsaved: 0 };
  var el = document.createElement('div');
  el.id = 'scd-ib';
  el.innerHTML =
    '<div class="ib-top">' +
      '<div class="ib-brand">Inbox <span class="ib-count"></span></div>' +
      '<select class="ib-company" aria-label="Company"></select>' +
      '<div class="ib-filters"></div>' +
      '<div class="ib-actions"><span class="ib-msg"></span><button class="ib-save" disabled>Save</button><button class="ib-close" title="Close (Esc)">✕</button></div>' +
    '</div>' +
    '<div class="ib-main">' +
      '<aside class="ib-list"></aside>' +
      '<section class="ib-stage">' +
        '<div class="ib-player"></div>' +
        '<div class="ib-info">' +
          '<div><h2 class="ib-title"></h2><div class="ib-meta"></div></div>' +
          '<a class="ib-yt" target="_blank" rel="noopener">Open on YouTube ↗</a>' +
        '</div>' +
        '<div class="ib-cats"></div>' +
        '<div class="ib-decide">' +
          '<button class="ib-skip">Skip <kbd>X</kbd></button>' +
          '<button class="ib-keep">Keep <kbd>K</kbd></button>' +
        '</div>' +
        '<p class="ib-help">Picking a category keeps the video in it and saves. ← → previous / next · I Illustration tag · U undo (before it saves) · Esc close. Click outside the video for the keys to work again.</p>' +
      '</section>' +
    '</div>' +
    '<div class="ib-login" hidden>' +
      '<div class="ib-login-box"><h2>Inbox</h2>' +
      '<p>Open it from the extension (Inbox → <b>Open full view</b>) or paste your GitHub token. It is kept only in this tab.</p>' +
      '<input type="password" placeholder="github_pat_…" autocomplete="off"><button>Open</button><p class="ib-login-err"></p></div>' +
    '</div>';
  document.body.appendChild(el);
  var $ = function (s) { return el.querySelector(s); };

  /* ---------- GitHub ---------- */
  function b64enc(str) { var b = new TextEncoder().encode(str), s = ''; for (var i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return btoa(s); }
  function b64dec(b64) { var bin = atob(b64.replace(/\n/g, '')); return new TextDecoder().decode(Uint8Array.from(bin, function (c) { return c.charCodeAt(0); })); }
  function gh(path, opts) {
    opts = opts || {};
    return fetch('https://api.github.com/repos/' + REPO + '/' + path, {
      method: opts.method || 'GET', body: opts.body,
      headers: { Authorization: 'Bearer ' + S.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      cache: 'no-store'
    }).then(function (r) {
      if (!r.ok) return r.json().catch(function () { return {}; }).then(function (j) { var e = new Error(r.status + (j.message ? ' — ' + j.message : '')); e.status = r.status; throw e; });
      return r.json();
    });
  }
  // files over 1 MB come back without content: read those raw
  function getFile(name) {
    return gh('contents/' + name + '?ref=main').then(function (f) {
      if (f.content && f.encoding === 'base64') return { data: JSON.parse(b64dec(f.content)), sha: f.sha };
      return fetch('https://api.github.com/repos/' + REPO + '/contents/' + name + '?ref=main', {
        headers: { Authorization: 'Bearer ' + S.token, Accept: 'application/vnd.github.raw', 'X-GitHub-Api-Version': '2022-11-28' }, cache: 'no-store'
      }).then(function (r) { if (!r.ok) throw new Error(r.status + ' reading ' + name); return r.json(); })
        .then(function (data) { return { data: data, sha: f.sha }; });
    });
  }
  function putFile(name, data, msg, sha) { return gh('contents/' + name, { method: 'PUT', body: JSON.stringify({ message: msg, content: b64enc(JSON.stringify(data, null, 2) + '\n'), branch: 'main', sha: sha }) }); }

  /* ---------- helpers ---------- */
  function ytId(u) { var m = String(u).match(/(?:youtu\.be\/|[?&]v=|\/embed\/|\/shorts\/)([\w-]{11})/); return m ? m[1] : null; }
  function xId(u) { var m = String(u).match(/(?:x|twitter)\.com\/[^\/]+\/status\/(\d+)/); return m ? m[1] : null; }
  function vmId(u) { var m = String(u).match(/vimeo\.com\/(?:video\/)?(\d+)/); return m ? m[1] : null; }
  function esc(s) { return String(s || '').replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function thumbOf(x) { var y = ytId(x.url); return y ? 'https://i.ytimg.com/vi/' + y + '/mqdefault.jpg' : (x.thumbnail || ''); }
  function srcName(u) { var h = ''; try { h = new URL(u).hostname.replace(/^www\./, ''); } catch (e) {} return /youtu/.test(h) ? 'YouTube' : /vimeo/.test(h) ? 'Vimeo' : /(^|\.)x\.com$|twitter/.test(h) ? 'X' : 'website'; }
  function norm(u) { var y = ytId(u); return y ? 'yt:' + y : String(u).replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '').toLowerCase(); }
  function illOf(x) { return x.id in S.ill ? S.ill[x.id] : (x.discipline || []).indexOf('Illustration') > -1; }
  function catOf(x) { return S.cat[x.id] || (x.type && x.type[0]) || 'Other'; }
  function pending() { return S.items.filter(function (x) { return x.status === 'pending'; }); }
  function byCompany() { return pending().filter(function (x) { return !S.company || x.client === S.company; }); }
  function visible() { return byCompany().filter(function (x) { return S.filter === 'All' || catOf(x) === S.filter; }); }
  function msg(t, kind) { var m = $('.ib-msg'); m.textContent = t || ''; m.className = 'ib-msg' + (kind ? ' ' + kind : ''); }

  /* ---------- load ---------- */
  function start() {
    S.token = sessionStorage.getItem('scdToken') || '';
    if (!S.token) { $('.ib-login').hidden = false; return; }
    $('.ib-login').hidden = true;
    msg('Loading…');
    getFile('inbox.json').then(function (f) {
      S.items = f.data; S.sha = f.sha; msg('');
      var v = visible(); S.cur = v.length ? 0 : -1;
      render(); show();
    }).catch(function (e) {
      msg('');
      if (e.status === 401 || e.status === 403 || e.status === 404) { sessionStorage.removeItem('scdToken'); $('.ib-login').hidden = false; $('.ib-login-err').textContent = 'GitHub refused the token (' + e.message + ').'; }
      else msg('Couldn’t load the inbox: ' + e.message, 'err');
    });
  }
  $('.ib-login button').onclick = function () {
    var t = $('.ib-login input').value.trim(); if (!t) return;
    sessionStorage.setItem('scdToken', t); start();
  };
  window.addEventListener('scd-token', function () { if (!S.items.length) start(); });

  /* ---------- render ---------- */
  function render() {
    var all = pending(), cc = {};
    all.forEach(function (x) { cc[x.client] = (cc[x.client] || 0) + 1; });
    var names = Object.keys(cc).sort(function (a, b) { return a.localeCompare(b); });
    if (S.company && !cc[S.company]) S.company = '';
    $('.ib-company').innerHTML = '<option value="">All companies (' + all.length + ')</option>' + names.map(function (n) { return '<option' + (n === S.company ? ' selected' : '') + '></option>'; }).join('');
    names.forEach(function (n, i) { var o = $('.ib-company').options[i + 1]; o.value = n; o.textContent = n + ' (' + cc[n] + ')'; });
    var p = byCompany(), counts = { All: p.length };
    p.forEach(function (x) { var c = catOf(x); counts[c] = (counts[c] || 0) + 1; });
    $('.ib-filters').innerHTML = ['All'].concat(TYPES).filter(function (c) { return counts[c]; }).map(function (c) {
      return '<button data-f="' + c + '" class="' + (c === S.filter ? 'on' : '') + '">' + c + ' <span>' + counts[c] + '</span></button>';
    }).join('');
    var dec = Object.keys(S.decision), keeps = dec.filter(function (k) { return S.decision[k] === 'keep'; }).length;
    $('.ib-count').textContent = p.length - dec.length + ' left';
    $('.ib-save').disabled = !dec.length || S.saving;
    $('.ib-save').textContent = dec.length ? 'Save (' + keeps + ' keep · ' + (dec.length - keeps) + ' skip)' : 'Saved';

    var v = visible();
    $('.ib-list').innerHTML = v.length ? v.map(function (x, i) {
      var y = ytId(x.url), d = S.decision[x.id] || '';
      return '<button class="ib-row ' + d + (i === S.cur ? ' cur' : '') + '" data-i="' + i + '">' +
        '<span class="ib-th">' + (thumbOf(x) ? '<img loading="lazy" src="' + esc(thumbOf(x)) + '" alt="" onerror="this.remove()">' : '') + (x.duration ? '<i>' + x.duration + '</i>' : '') + '</span>' +
        '<span class="ib-rt"><b></b><small></small></span><span class="ib-mark"></span></button>';
    }).join('') : '<div class="ib-empty">Nothing left here 🎉</div>';
    v.forEach(function (x, i) {
      var r = $('.ib-row[data-i="' + i + '"]');
      r.querySelector('b').textContent = x.title;
      r.querySelector('small').textContent = x.client + ' · ' + catOf(x);
    });
  }

  var shownId = null;
  function show() {
    var v = visible(), x = v[S.cur];
    el.classList.toggle('ib-none', !x);
    if (!x) { $('.ib-player').innerHTML = ''; shownId = null; return; }
    if (shownId !== x.id) {
      var y = ytId(x.url);
      var vm = vmId(x.url);
      $('.ib-player').innerHTML = y ? '<iframe src="https://www.youtube-nocookie.com/embed/' + y + '?autoplay=1&rel=0&modestbranding=1" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>'
        : xId(x.url) ? '<iframe src="https://platform.twitter.com/embed/Tweet.html?id=' + xId(x.url) + '&theme=dark&hideThread=true&dnt=true" allow="autoplay; fullscreen" allowfullscreen></iframe>'
        : vm ? '<iframe src="https://player.vimeo.com/video/' + vm + '?autoplay=1" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe>'
        : '<a class="ib-still" href="' + esc(x.url) + '" target="_blank" rel="noopener">' + (x.thumbnail ? '<img src="' + esc(x.thumbnail) + '" alt="" onerror="this.remove()">' : '') + (x.description ? '<span>' + esc(x.description) + '</span>' : '') + '</a>';
      shownId = x.id;
    }
    $('.ib-title').textContent = x.title;
    $('.ib-meta').textContent = [x.client, x.segment, x.published || x.added, x.duration].filter(Boolean).join(' · ');
    $('.ib-yt').href = x.url; $('.ib-yt').textContent = 'Open on ' + srcName(x.url) + ' ↗';
    var c = catOf(x);
    $('.ib-cats').innerHTML = TYPES.map(function (t, i) { return '<button data-c="' + t + '" class="' + (t === c ? 'on' : '') + '">' + (i < 10 ? '<kbd>' + ((i + 1) % 10) + '</kbd>' : '') + t + '</button>'; }).join('') +
      '<span class="ib-sep"></span><button data-ill class="ib-ill' + (illOf(x) ? ' on' : '') + '" title="Adds the Illustration tag on top of the type"><kbd>I</kbd>Illustration</button>';
    var d = S.decision[x.id];
    $('.ib-keep').classList.toggle('on', d === 'keep');
    $('.ib-skip').classList.toggle('on', d === 'skip');
    var row = $('.ib-row.cur'); if (row) row.scrollIntoView({ block: 'nearest' });
  }

  function go(i) { var v = visible(); if (!v.length) return; S.cur = Math.max(0, Math.min(v.length - 1, i)); render(); show(); }
  function nextUndecided() {
    var v = visible();
    for (var k = 1; k <= v.length; k++) { var j = (S.cur + k) % v.length; if (!S.decision[v[j].id]) return go(j); }
    go(S.cur);
  }
  function decide(d) {
    var x = visible()[S.cur]; if (!x) return;
    if (S.decision[x.id] === d) { delete S.decision[x.id]; S.unsaved--; render(); show(); return; }
    if (!S.decision[x.id]) S.unsaved++;
    S.decision[x.id] = d;
    scheduleSave();
    nextUndecided();
  }
  // picking a category = keep it in that category, move on, save
  function setCat(c) {
    var x = visible()[S.cur]; if (!x) return;
    S.cat[x.id] = c;
    if (!S.decision[x.id]) S.unsaved++;
    S.decision[x.id] = 'keep';
    scheduleSave();
    nextUndecided();
  }
  var saveTimer = null;
  function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(function () { if (S.saving) scheduleSave(); else save(); }, SAVE_DELAY); }

  // Illustration is a tag on top of the type: toggling it keeps the video here and keeps it
  function toggleIll() {
    var x = visible()[S.cur]; if (!x) return;
    S.ill[x.id] = !illOf(x);
    if (!S.decision[x.id]) S.unsaved++;
    S.decision[x.id] = 'keep';
    scheduleSave(); render(); show();
  }
  /* ---------- save ---------- */
  function save() {
    if (S.saving || !Object.keys(S.decision).length) return Promise.resolve();
    S.saving = true; render(); msg('Saving…');
    var decision = Object.assign({}, S.decision), cats = Object.assign({}, S.cat), ills = Object.assign({}, S.ill), today = new Date().toISOString().slice(0, 10);
    function attempt() {
      return Promise.all([getFile('works.json'), getFile('inbox.json')]).then(function (r) {
        var works = r[0].data, inbox = r[1].data, added = 0;
        inbox.forEach(function (x) {
          var d = decision[x.id]; if (!d || x.status !== 'pending') return;
          var cat = cats[x.id] || (x.type && x.type[0]) || 'Other';
          x.status = d === 'keep' ? 'added' : 'skipped'; x.reviewed = today; x.type = [cat];
          if (x.id in ills) { x.discipline = (x.discipline || []).filter(function (v) { return v !== 'Illustration'; }); if (ills[x.id]) x.discipline.push('Illustration'); }
          if (d !== 'keep' || works.some(function (w) { return norm(w.url) === norm(x.url); })) return;
          var id = x.id, n = 2; while (works.some(function (w) { return w.id === id; })) id = x.id + '-' + n++;
          var w = { id: id, title: x.title, client: x.client, url: x.url, year: x.year, added: today };
          if (x.duration) w.duration = x.duration;
          if (x.thumbnail) w.thumbnail = x.thumbnail;
          if (x.description) w.description = x.description;
          w.type = cat === 'Other' ? [] : [cat]; w.discipline = x.discipline || []; w.industry = x.industry || []; w.tool = x.tool || [];
          works.push(w); added++;
        });
        var p = added ? putFile('works.json', works, 'Inbox: add ' + added + ' video' + (added > 1 ? 's' : ''), r[0].sha) : Promise.resolve();
        return p.then(function () { return putFile('inbox.json', inbox, 'Inbox: reviewed ' + Object.keys(decision).length, r[1].sha); })
          .then(function (res) { return { inbox: inbox, sha: res.content.sha, added: added }; });
      });
    }
    return attempt().catch(function (e) { if (e.status === 409) return attempt(); throw e; }).then(function (res) {
      var curId = (visible()[S.cur] || {}).id;
      Object.keys(decision).forEach(function (k) { delete S.decision[k]; delete S.cat[k]; delete S.ill[k]; });
      S.unsaved = Object.keys(S.decision).length;
      S.items = res.inbox; S.sha = res.sha; S.saving = false;
      var v = visible(), i = v.findIndex(function (x) { return x.id === curId; });
      S.cur = i > -1 ? i : Math.min(S.cur, v.length - 1);
      msg(res.added ? 'Added ' + res.added + ' to the directory ✓' : 'Saved ✓', 'ok');
      render(); show();
    }).catch(function (e) { S.saving = false; render(); msg('Save failed: ' + e.message, 'err'); });
  }

  /* ---------- events ---------- */
  $('.ib-filters').onclick = function (e) { var b = e.target.closest('[data-f]'); if (!b) return; S.filter = b.getAttribute('data-f'); S.cur = 0; render(); show(); };
  $('.ib-company').onchange = function (e) { S.company = e.target.value; S.cur = 0; render(); show(); };
  $('.ib-list').onclick = function (e) { var b = e.target.closest('[data-i]'); if (b) go(+b.getAttribute('data-i')); };
  $('.ib-cats').onclick = function (e) {
    if (e.target.closest('[data-ill]')) return toggleIll();
    var b = e.target.closest('[data-c]'); if (b) setCat(b.getAttribute('data-c'));
  };
  $('.ib-keep').onclick = function () { decide('keep'); };
  $('.ib-skip').onclick = function () { decide('skip'); };
  $('.ib-save').onclick = save;
  $('.ib-close').onclick = close;
  document.addEventListener('keydown', function (e) {
    if (!document.documentElement.classList.contains('scd-ib-open')) return;
    if (/INPUT|TEXTAREA|SELECT/.test((e.target.tagName || ''))) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var k = e.key.toLowerCase();
    if (k === 'k' || k === 'enter') { e.preventDefault(); decide('keep'); }
    else if (k === 'x' || k === 'backspace' || k === 'delete') { e.preventDefault(); decide('skip'); }
    else if (k === 'arrowright' || k === 'arrowdown' || k === 'j') { e.preventDefault(); go(S.cur + 1); }
    else if (k === 'arrowleft' || k === 'arrowup') { e.preventDefault(); go(S.cur - 1); }
    else if (k === 'u') { var x = visible()[S.cur]; if (x && S.decision[x.id]) { delete S.decision[x.id]; S.unsaved--; render(); show(); } }
    else if (k === 'i') { e.preventDefault(); toggleIll(); }
    else if (k === 'escape') close();
    else if (/^[0-9]$/.test(k)) setCat(TYPES[k === '0' ? 9 : +k - 1]);
  });
  window.addEventListener('beforeunload', function (e) { if (Object.keys(S.decision).length && document.documentElement.classList.contains('scd-ib-open')) { e.preventDefault(); e.returnValue = ''; } });

  function open() { document.documentElement.classList.add('scd-ib-open'); el.hidden = false; if (!S.items.length) start(); else { render(); show(); } }
  function close() {
    var go_ = function () { document.documentElement.classList.remove('scd-ib-open'); el.hidden = true; $('.ib-player').innerHTML = ''; shownId = null; if (location.hash === '#inbox') history.replaceState(null, '', location.pathname + location.search); };
    if (Object.keys(S.decision).length) save().then(go_); else go_();
  }
  window.__scdInbox = { open: open };
  open();
})();
