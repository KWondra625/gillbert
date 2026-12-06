// Outings, shared by the home page's "Today on the ice" card, the outing page and the Outings page:
// loading and saving through the outing endpoints, who's holding the phone, the words and times,
// and the "flag logged" sheet. The rules (who may undo what, the score) live in the database
// (scripts/outings/01_outings.sql); this only shows them.
//
// An outing is one lake on one day. The score counts missed flags only: a catch already means a
// flag went up, so flags = fish + missed flags ("3 on 8").
(function () {
  const ME_KEY = 'gillbert_outing_me';   // who's holding the phone, when the login doesn't say
  const LOOKUP_URL = API_BASE + 'get-lookup-data';

  const MILESTONES = [
    { key: 'shackUp', icon: '🛖', label: 'Shack up' },
    { key: 'linesIn', icon: '🎣', label: 'Lines in' },
    { key: 'lastLineOut', icon: '🏁', label: 'Last line out' },
  ];

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // n8n may wrap a single object in an array
  const unwrap = raw => (Array.isArray(raw) ? (raw[0] || {}) : (raw || {}));

  async function getJson(url) {
    const res = await fetch(url, { headers: { 'X-API-Key': API_KEY } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return unwrap(await res.json());
  }

  // { outing } for one lake-day; without a lakeId, today's: { outings: [{ lakeId, lakeName }], outing }
  function get(lakeId, date) {
    const q = new URLSearchParams();
    if (lakeId) q.set('lakeId', lakeId);
    if (date) q.set('date', date);
    return getJson(`${OUTINGS_GET_URL}${q.toString() ? '?' + q : ''}`);
  }

  function list(from, to) {
    const q = new URLSearchParams();
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    return getJson(`${OUTINGS_LIST_URL}${q.toString() ? '?' + q : ''}`);
  }

  // Anglers and lakes for the pickers, plus the anglers by id (for faces)
  let lookupPromise = null;
  function lookups() {
    lookupPromise = lookupPromise || getJson(LOOKUP_URL).then(d => ({
      anglers: (d.anglers || []).slice().sort((a, b) => a.name.localeCompare(b.name)),
      lakes: (d.bodiesOfWater || []).slice().sort((a, b) => a.name.localeCompare(b.name)),
    })).catch(err => { lookupPromise = null; throw err; });   // a failure isn't kept: Try Again asks again
    return lookupPromise;
  }

  // ── Who's holding the phone ──────────────────────────────────────────────
  // The login says, when the angler's login email is on their record. Otherwise the phone
  // remembers the name picked here (this phone only), so a save always has a name on it.
  const me = {
    id: null,
    fromLogin: false,
    async load() {
      const { anglers } = await lookups();
      const fromLogin = await resolveMyAnglerId(anglers);
      if (fromLogin) {
        this.id = fromLogin;
        this.fromLogin = true;
      } else {
        let saved = null;
        try { saved = Number(localStorage.getItem(ME_KEY)) || null; } catch { /* private window */ }
        this.id = anglers.some(a => a.id === saved) ? saved : null;
      }
      return this.id;
    },
    set(id) {
      this.id = Number(id) || null;
      try {
        if (this.id) localStorage.setItem(ME_KEY, String(this.id));
        else localStorage.removeItem(ME_KEY);
      } catch { /* private window: it lasts until the page closes */ }
    },
  };

  const isAdmin = () => typeof isAdminUnlocked === 'function' && isAdminUnlocked();

  // A save; answers { success, outing, id } or throws with a message the page can show
  async function save(lakeId, date, action, extra = {}) {
    const body = { action, lakeId, date, byAnglerId: me.id, ...extra };
    if (isAdmin()) body.admin = true;
    const res = await fetch(OUTINGS_SAVE_URL, {
      method: 'POST',
      headers: { 'X-API-Key': API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    let data;
    try { data = unwrap(await res.json()); } catch { data = {}; }
    if (!res.ok || !data.success) throw new Error(data.message || 'Unable to save that. Please try again.');
    return data;
  }

  // ── Words and times ──────────────────────────────────────────────────────
  // "6:40 AM"
  // Outing days and times are Central time (the database's outing day is America/Chicago), so a
  // phone in another time zone shows and edits the same clock times the crew on the ice sees
  const TZ = 'America/Chicago';
  const time = iso => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: TZ });
  // '13:20' for a time box
  const hhmmFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: TZ });
  const hhmm = iso => (iso ? hhmmFmt.format(new Date(iso)) : '');
  // The Central-time day of a moment, '2026-12-13'
  const dayFmt = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: TZ });
  const dayOf = iso => dayFmt.format(new Date(iso));
  // '2026-12-13' → "Sat, Dec 13" (with the year when it isn't this year, or when asked)
  function day(date, { weekday = true, year = false } = {}) {
    const [y, m, d] = String(date).split('-').map(Number);
    const when = new Date(y, m - 1, d);
    const opts = { month: 'short', day: 'numeric' };
    if (weekday) opts.weekday = 'short';
    if (year || y !== new Date().getFullYear()) opts.year = 'numeric';
    return when.toLocaleDateString(undefined, opts);
  }
  // Today in Central time, '2026-12-13' (the same day the database calls today)
  const today = () => dayOf(Date.now());
  // "6:40 AM – 3:10 PM", or one time, or ''
  function span(firstAt, lastAt) {
    if (!firstAt) return '';
    const a = time(firstAt);
    const b = lastAt ? time(lastAt) : a;
    return a === b ? a : `${a} – ${b}`;
  }
  // The share of flags that turned into fish, '38%' (none when there are no flags)
  const pct = (fish, flags) => (flags ? `${Math.round((fish / flags) * 100)}%` : '');
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  // '18" Northern Pike'
  const fishLabel = c => (c.length ? `${Number(c.length)}" ${c.species}` : c.species);
  const catchUrl = (c, o) => `./catch-details.html?catchNumber=${encodeURIComponent(c.catchNumber)}`
    + `&from=outing&lakeId=${encodeURIComponent(o.lakeId)}&date=${encodeURIComponent(o.date)}`;
  const outingUrl = (lakeId, date) => `./outing.html?lakeId=${encodeURIComponent(lakeId)}&date=${encodeURIComponent(date)}`;

  // The day in order: catches, missed flags and milestones, oldest first. A past day's flags
  // logged without a time go last, on one line
  function timeline(o) {
    const items = [];
    (o.catches || []).forEach(c => items.push({ kind: 'catch', at: c.at, c }));
    (o.flags || []).forEach(f => f.at && items.push({ kind: 'flag', at: f.at, f }));
    (o.milestones || []).forEach(m => m.at && items.push({ kind: 'milestone', at: m.at, m }));
    items.sort((a, b) => new Date(a.at) - new Date(b.at));
    const untimed = (o.flags || []).filter(f => !f.at);
    if (untimed.length) items.push({ kind: 'untimed', flags: untimed });
    return items;
  }

  // One timeline line as HTML (the outing page and the home card share it)
  function timelineItem(item, o, { undo = false } = {}) {
    if (item.kind === 'catch') {
      const c = item.c;
      const extra = [c.anglerName, c.tipUp, c.bait && c.bait.toLowerCase(), c.catchNumber].filter(Boolean).join(' · ');
      return `<li><span class="ot-tm">${esc(time(c.at))}</span><span class="ot-ic" aria-hidden="true">🐟</span>`
        + `<span class="ot-what"><a href="${catchUrl(c, o)}">${esc(fishLabel(c))}</a><small>${esc(extra)}</small></span></li>`;
    }
    if (item.kind === 'flag') {
      const f = item.f;
      const extra = [f.anglerName || 'Whose? Not marked', f.tipUp].filter(Boolean).join(' · ');
      const mine = undo && (isAdmin() || (me.id && f.loggedById === me.id));
      return `<li data-flag-id="${f.id}"><span class="ot-tm">${esc(time(f.at))}</span><span class="ot-ic" aria-hidden="true">${FLAG_ICON}</span>`
        + `<span class="ot-what">Flag, no fish<small>${esc(extra)}</small></span>`
        + (mine ? `<button type="button" class="ot-mini" data-flag-edit="${f.id}">Edit</button>` : '') + '</li>';
    }
    if (item.kind === 'untimed') {
      // One Edit opens the latest of them (set its time, whose, or undo it)
      const last = item.flags[item.flags.length - 1];
      const mine = undo && (isAdmin() || (me.id && last.loggedById === me.id));
      return `<li data-flag-id="${last.id}"><span class="ot-tm">—</span><span class="ot-ic" aria-hidden="true">${FLAG_ICON}</span>`
        + `<span class="ot-what">${esc(plural(item.flags.length, 'flag'))}, no fish<small>Time not logged</small></span>`
        + (mine ? `<button type="button" class="ot-mini" data-flag-edit="${last.id}">Edit</button>` : '') + '</li>';
    }
    const m = item.m;
    const def = MILESTONES.find(x => x.key === m.key);
    return `<li><span class="ot-tm">${esc(time(m.at))}</span><span class="ot-ic" aria-hidden="true">${def.icon}</span>`
      + `<span class="ot-what">${esc(def.label)}${m.byName ? `<small>${esc(m.byName)}</small>` : ''}</span></li>`;
  }

  // The orange tip-up flag (the Gear icon), in place of the 🚩 emoji
  const FLAG_ICON = '<img class="ot-flag-ico" src="./assets/tipup-icon.svg" alt="" />';

  // The short score: "4 🐟 on 7 🚩" (4 fish on 7 flags, the 4 stands out; the orange tip-up flag,
  // not the emoji) on a tracked outing, with the words on hover; a day nobody kept score of only
  // knows its fish: "3 🐟", never "3 on 3"
  const FISH = '<span role="img" aria-label="fish">🐟</span>';
  const FLAG_MINI = '<img class="ot-flag-ico" src="./assets/tipup-icon.svg" alt="flags" />';
  // icons: false for rows under a big score (the per-angler lists): just "3 on 5" / "3 fish"
  function scoreLine(fish, flags, tracked, { icons = true } = {}) {
    if (!tracked) {
      return `<span class="ot-sc ot-sc-fish" title="${fish} fish (flags weren’t tracked)">${fish} ${icons ? FISH : 'fish'}</span>`;
    }
    return `<span class="ot-sc" title="${fish} fish on ${plural(flags, 'flag')}"><b>${fish}</b>${icons ? ` ${FISH}` : ''} on ${flags}${icons ? ` ${FLAG_MINI}` : ''}</span>`;
  }

  // The score block: big fish number, "for 8 flags", and the share. Not tracked: the fish and why
  function scoreHtml(score, tracked, { today = false } = {}) {
    const fishIc = '<span class="ot-big-ic" role="img" aria-label="fish">🐟</span>';
    if (!tracked) {
      return `<div class="ot-score" title="${score.fish} fish"><span class="ot-big">${score.fish}</span>${fishIc}</div>`
        + `<p class="ot-untracked">${today
          ? 'No score yet: it starts with the first missed flag or milestone.'
          : 'Flags weren’t tracked this day, so it’s fish only.'}</p>`;
    }
    // "3 🐟 on 11 🚩": the fish big, the flags a step smaller, the words on hover
    return `<div class="ot-score" title="${score.fish} fish on ${plural(score.flags, 'flag')}">`
      + `<span class="ot-big">${score.fish}</span>${fishIc}<span class="ot-on">on</span>`
      + `<span class="ot-big ot-big-flags">${score.flags}</span>`
      + '<img class="ot-big-ic ot-big-flag" src="./assets/tipup-icon.svg" alt="flags" />'
      + (score.flags ? `<span class="ot-pct" title="Flags that turned into fish">${pct(score.fish, score.flags)}</span>` : '')
      + '</div>';
  }

  // ── The "flag logged" sheet ──────────────────────────────────────────────
  // Opens right after a flag is saved (it's already counted). Whose flag and which tip-up are
  // optional; Undo takes it back. onChange(outing) gets the fresh outing after each change.
  let tipUpsPromise = null;
  function tipUps() {
    tipUpsPromise = tipUpsPromise || getJson(GEAR_GET_URL)
      .then(d => (d.tipUps || []).filter(t => t.status !== 'Retired'))
      .catch(() => []);
    return tipUpsPromise;
  }

  function sheetShell(id, inner) {
    let sheet = document.getElementById(id);
    if (!sheet) {
      sheet = document.createElement('div');
      sheet.id = id;
      sheet.className = 'ot-sheet-wrap';
      document.body.appendChild(sheet);
      sheet.addEventListener('click', e => { if (e.target === sheet) close(sheet); });
    }
    sheet.innerHTML = `<div class="ot-sheet" role="dialog" aria-modal="true">${inner}</div>`;
    if (!sheet.classList.contains('open')) sheet._opener = document.activeElement;
    sheet.classList.add('open');
    // Keyboard: focus moves into the sheet, and Tab goes round inside it while it's open
    const focusables = () => [...sheet.querySelectorAll('button, a[href], input, textarea, select, summary')]
      .filter(x => !x.disabled && x.offsetParent !== null);
    setTimeout(() => { const f = focusables()[0]; if (f && !sheet.contains(document.activeElement)) f.focus(); }, 0);
    if (!sheet._trap) {
      sheet._trap = true;
      sheet.addEventListener('keydown', e => {
        if (e.key !== 'Tab' || !sheet.classList.contains('open')) return;
        const list = focusables();
        if (!list.length) return;
        const first = list[0];
        const last = list[list.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      });
    }
    // Escape works like tapping outside: the sheet closes and whatever waits on it hears "cancel"
    document.addEventListener('keydown', function onKey(e) {
      if (e.key !== 'Escape') return;
      document.removeEventListener('keydown', onKey);
      if (sheet.classList.contains('open')) sheet.click();
    });
    return sheet;
  }
  function close(sheet) {
    sheet.classList.remove('open');
    const back = sheet._opener;
    sheet._opener = null;
    if (back && document.contains(back) && typeof back.focus === 'function') back.focus();
  }

  async function flagSheet(o, flag, onChange) {
    const [{ anglers }, tips] = await Promise.all([lookups(), tipUps()]);
    const crewIds = new Set((o.crew || []).map(c => c.anglerId));
    if (me.id) crewIds.add(me.id);
    // The crew first (me first of all), then a "More…" for everyone else
    const crew = anglers.filter(a => crewIds.has(a.id)).sort((a, b) => (b.id === me.id) - (a.id === me.id));
    const rest = anglers.filter(a => !crewIds.has(a.id));
    const crewTips = tips.filter(t => crewIds.has(t.ownerAnglerId));
    const otherTips = tips.filter(t => !crewIds.has(t.ownerAnglerId));
    let anglerId = flag.anglerId || null;
    let gearId = flag.gearId || null;

    const chip = (kind, id, label, on) =>
      `<button type="button" class="ot-chip${on ? ' on' : ''}" data-${kind}="${id}" aria-pressed="${on}">${esc(label)}</button>`;
    const draw = () => `
      <div class="ot-sheet-head"><b>${FLAG_ICON} Flag logged · ${flag.at ? esc(time(flag.at)) : 'time not logged'}</b>
        <button type="button" class="ot-undo" data-undo>Undo</button></div>
      <p class="ot-sheet-q"><label for="otFlagTime">When?</label>${o.today ? '' : ' <span>(optional on a past day)</span>'}</p>
      <div class="ot-time-row"><input type="time" id="otFlagTime" class="ot-field" value="${hhmm(flag.at)}" />
        <button type="button" class="ot-mini" data-time>Save time</button></div>
      <p class="ot-sheet-q">Whose flag was it? <span>(optional)</span></p>
      <div class="ot-chips">${crew.map(a => chip('angler', a.id, a.id === me.id ? `Me (${a.name})` : a.name, a.id === anglerId)).join('')}
        ${rest.length ? `<details class="ot-more"><summary>More…</summary><div class="ot-chips">${rest.map(a => chip('angler', a.id, a.name, a.id === anglerId)).join('')}</div></details>` : ''}</div>
      <p class="ot-sheet-q">Which tip-up? <span>(optional)</span></p>
      <div class="ot-chips">${crewTips.map(t => chip('gear', t.id, t.name, t.id === gearId)).join('')}
        ${otherTips.length ? `<details class="ot-more"${crewTips.length ? '' : ' open'}><summary>${crewTips.length ? 'More…' : 'Tip-ups'}</summary><div class="ot-chips">${otherTips.map(t => chip('gear', t.id, t.name, t.id === gearId)).join('')}</div></details>` : ''}
        ${tips.length ? '' : '<span class="ot-sheet-none">No tip-ups in Gear yet.</span>'}</div>
      <p class="ot-sheet-msg" role="status"></p>
      <button type="button" class="primary-button ot-done" data-done>Done</button>`;
    const sheet = sheetShell('otFlagSheet', draw());
    const msg = () => sheet.querySelector('.ot-sheet-msg');

    // One save at a time, so quick taps can't land out of order
    let saving = false;
    async function change(action, extra) {
      if (saving) return false;
      saving = true;
      try {
        const r = await save(o.lakeId, o.date, action, { flagId: flag.id, ...extra });
        onChange(r.outing);
        flag = (r.outing.flags || []).find(f => f.id === flag.id) || flag;
        return true;
      } catch (err) {
        msg().textContent = err.message;
        return false;
      } finally {
        saving = false;
      }
    }

    sheet.onclick = async e => {
      if (e.target === sheet) return;
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.done !== undefined) { close(sheet); return; }
      if (b.dataset.time !== undefined) {
        const v = sheet.querySelector('#otFlagTime').value;
        if (await change('flag-edit', { time: v })) {
          sheet.querySelector('.ot-sheet-head b').innerHTML = `${FLAG_ICON} Flag logged · ${flag.at ? esc(time(flag.at)) : 'time not logged'}`;
          msg().textContent = 'Time saved.';
        }
        return;
      }
      if (b.dataset.undo !== undefined) {
        b.disabled = true;
        if (await change('unflag')) close(sheet);
        else b.disabled = false;
        return;
      }
      if (saving) return;
      const openMore = [...sheet.querySelectorAll('details')].map(d => d.open);
      const typedTime = sheet.querySelector('#otFlagTime').value;   // not saved yet: keep it
      if (b.dataset.angler) anglerId = Number(b.dataset.angler) === anglerId ? null : Number(b.dataset.angler);
      if (b.dataset.gear) gearId = Number(b.dataset.gear) === gearId ? null : Number(b.dataset.gear);
      if (!b.dataset.angler && !b.dataset.gear) return;
      sheet.querySelector('.ot-sheet').innerHTML = draw();
      sheet.querySelectorAll('details').forEach((d, i) => { if (openMore[i]) d.open = true; });
      sheet.querySelector('#otFlagTime').value = typedTime;
      await change('flag-edit', { anglerId, gearId });
    };
  }

  // A small sheet to pick who's holding the phone (when the login doesn't say). Resolves with
  // the id, or null when closed without picking.
  async function pickMe(reason = 'Who\'s holding the phone?') {
    const { anglers } = await lookups();
    return new Promise(resolve => {
      const sheet = sheetShell('otMeSheet', `
        <div class="ot-sheet-head"><b>${esc(reason)}</b></div>
        <p class="ot-sheet-q">Gillbert puts your name on what you log. This phone remembers it.</p>
        <div class="ot-chips">${anglers.map(a => `<button type="button" class="ot-chip${a.id === me.id ? ' on' : ''}" data-me="${a.id}">${esc(a.name)}</button>`).join('')}</div>
        <button type="button" class="secondary-button ot-done" data-cancel>Cancel</button>`);
      sheet.onclick = e => {
        const b = e.target.closest('button');
        if (!b && e.target !== sheet) return;
        if (b && b.dataset.me) {
          me.set(b.dataset.me);
          close(sheet);
          resolve(me.id);
          return;
        }
        if (e.target === sheet || (b && b.dataset.cancel !== undefined)) { close(sheet); resolve(null); }
      };
    });
  }

  // "We're heading out": pick the lake, start today's outing there, go to it. Throws with a
  // message the page can show; resolves false when closed without picking.
  async function headingOut() {
    if (!(await ensureMe())) return false;
    const [{ lakes }, recent] = await Promise.all([lookups(), list().catch(() => null)]);
    // The lakes fished most recently first (the list is newest first), then the rest as they come
    const rank = new Map();
    ((recent && recent.outings) || []).forEach(x => { if (!rank.has(x.lakeId)) rank.set(x.lakeId, rank.size); });
    const r = id => (rank.has(id) ? rank.get(id) : Infinity);
    const sorted = [...lakes].sort((a, b) => r(a.id) - r(b.id));
    // Pick a lake, then confirm it: nothing is made until Start
    const lakeId = await new Promise(resolve => {
      const sheet = sheetShell('otLakeSheet', '');
      const box = sheet.querySelector('.ot-sheet');
      const pick = () => {
        box.innerHTML = `<div class="ot-sheet-head"><b>Which lake?</b></div>
          <div class="ot-chips">${sorted.map(l => `<button type="button" class="ot-chip" data-lake="${l.id}">${esc(l.name)}</button>`).join('')}</div>
          <button type="button" class="secondary-button ot-done" data-cancel>Cancel</button>`;
      };
      pick();
      sheet.onclick = e => {
        const b = e.target.closest('button');
        if (b && b.dataset.lake) {
          const lake = sorted.find(l => l.id === Number(b.dataset.lake));
          box.innerHTML = `<div class="ot-sheet-head"><b>Start an outing on ${esc(lake.name)} today?</b></div>
            <p class="ot-sheet-q">The crew can follow along, log catches and flags, and keep the logbook going all day.</p>
            <button type="button" class="primary-button ot-done" data-start="${lake.id}">Start the outing</button>
            <button type="button" class="secondary-button ot-done" data-back>Back to the lakes</button>`;
        } else if (b && b.dataset.start) {
          close(sheet); resolve(Number(b.dataset.start));
        } else if (b && b.dataset.back !== undefined) {
          pick();
        } else if (e.target === sheet || (b && b.dataset.cancel !== undefined)) {
          close(sheet); resolve(null);
        }
      };
    });
    if (!lakeId) return false;
    const res = await save(lakeId, undefined, 'start');
    if (window.GillbertToast) GillbertToast.flash(`🧊 Outing started on ${res.outing.lakeName}`);
    location.href = outingUrl(res.outing.lakeId, res.outing.date);
    return true;
  }

  // Keeps a page up to date with the rest of the crew: refresh() every `everyS` seconds while
  // active() (an outing today), held while paused() (a sheet open, typing), and right away when
  // the phone comes back after that long. The countdown and a Refresh now button show in `line`
  // (Kurt: any timer on a page is visible on it).
  function autoRefresh({ line, refresh, active, paused = () => false, everyS = 60 }) {
    let left = everyS;
    let last = Date.now();
    let running = false;
    line.innerHTML = '<span aria-hidden="true">🔄</span> <span class="ot-refresh-msg"></span> · '
      + '<button type="button" class="ot-refresh-now">Refresh now</button>';
    const msg = line.querySelector('.ot-refresh-msg');
    function draw() {
      const on = Boolean(active());
      line.hidden = !on;
      if (!on) return;
      msg.textContent = running ? 'Updating…' : paused() ? 'Updates wait while you\'re busy' : `Updates in ${left}s`;
    }
    async function go() {
      if (running) return;
      running = true;
      draw();
      try { await refresh(); } catch (err) { console.warn('Outings: refresh failed', err); }
      running = false;
      left = everyS;
      last = Date.now();
      draw();
    }
    // Refresh now and coming back to the phone wait too while you're busy (typing, a sheet open)
    line.querySelector('button').addEventListener('click', () => { if (paused()) draw(); else go(); });
    setInterval(() => {
      if (document.hidden || running) return;
      if (active() && !paused()) {
        left -= 1;
        if (left <= 0) { go(); return; }
      }
      draw();
    }, 1000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && active() && !paused() && Date.now() - last >= everyS * 1000) go();
    });
    draw();
    return { draw };
  }

  // Makes sure a save has a name on it: the login's, the phone's, or one picked now
  async function ensureMe() {
    if (me.id || isAdmin()) return true;
    return Boolean(await pickMe());
  }

  window.GillbertOuting = {
    MILESTONES, esc, get, list, save, lookups, me, isAdmin, ensureMe, pickMe, headingOut, autoRefresh,
    time, hhmm, day, today, dayOf, span, pct, plural, fishLabel, catchUrl, outingUrl,
    timeline, timelineItem, scoreHtml, scoreLine, FLAG_ICON, flagSheet, sheetShell, close,
  };
})();
