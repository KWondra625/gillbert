// One outing: one lake on one day (?lakeId=&date=, today when there's no date). The score, the
// flag and catch buttons, the milestones, who was out, the day in order, the catches' photos and
// the logbook. Every change goes through outing_save in the database, which answers with
// the whole outing again, so the page just draws what comes back.
const O = GillbertOuting;
const STATE_IDS = ['loadingState', 'errorState', 'outingState'];

const el = {
  title: document.getElementById('outingTitle'),
  sub: document.getElementById('outingSub'),
  meLine: document.getElementById('meLine'),
  errorMsg: document.getElementById('errorMsg'),
  retryBtn: document.getElementById('retryBtn'),
  scoreBox: document.getElementById('scoreBox'),
  notStarted: document.getElementById('notStarted'),
  actionBtns: document.getElementById('actionBtns'),
  milestones: document.getElementById('milestones'),
  iceLine: document.getElementById('iceLine'),
  actionMsg: document.getElementById('actionMsg'),
  crewList: document.getElementById('crewList'),
  crewMsg: document.getElementById('crewMsg'),
  addCrewBtn: document.getElementById('addCrewBtn'),
  timeline: document.getElementById('timeline'),
  photosCard: document.getElementById('photosCard'),
  photos: document.getElementById('photos'),
  logbook: document.getElementById('logbook'),
  writeForm: document.getElementById('writeForm'),
  writeText: document.getElementById('writeText'),
  writeCount: document.getElementById('writeCount'),
  writeBtn: document.getElementById('writeBtn'),
  writeMsg: document.getElementById('writeMsg'),
  deleteBox: document.getElementById('deleteBox'),
  deleteBtn: document.getElementById('deleteBtn'),
  deleteMsg: document.getElementById('deleteMsg'),
};

const params = new URLSearchParams(location.search);
const lakeId = /^\d{1,9}$/.test(params.get('lakeId') || '') ? params.get('lakeId') : null;
const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') || '') ? params.get('date') : O.today();

let outing = null;
let anglersById = {};
let busy = false;

function showState(id) {
  STATE_IDS.forEach(s => document.getElementById(s).classList.toggle('hidden', s !== id));
}

const mine = id => O.isAdmin() || (O.me.id != null && id === O.me.id);
// A past day's flags and times: an admin only, once scoring is on (the database checks it too)
const canScore = o => o.today || (O.isAdmin() && o.tracked);

// ── Drawing ─────────────────────────────────────────────────────────────────
function render(o) {
  outing = o;
  document.title = `${o.lakeName} · ${O.day(o.date, { weekday: false })} · Gillbert`;
  el.title.textContent = `${o.lakeName} · ${O.day(o.date, { weekday: false })}`;
  el.sub.textContent = [O.day(o.date, { year: true }), O.span(o.firstAt, o.lastAt),
    o.iceInches != null ? `${Number(o.iceInches)}" of ice` : ''].filter(Boolean).join(' · ');

  el.scoreBox.innerHTML = O.scoreHtml(o.score, o.tracked, { today: o.today });
  el.scoreBox.insertAdjacentHTML('beforeend', scoringNote(o));
  el.notStarted.textContent = o.today
    ? 'Nobody has logged anything here today yet. Heading out? Start the outing and the crew can follow along.'
    : 'Nothing was logged on this lake that day. You can still add who was out, or a line for the logbook.';
  el.notStarted.classList.toggle('hidden', o.exists);
  renderActions(o);
  renderMilestones(o);
  el.iceLine.innerHTML = o.iceInches != null
    ? `📏 Ice: ${Number(o.iceInches)}" · <button type="button" class="tertiary-button" data-ice>Change</button>`
    : '<button type="button" class="tertiary-button" data-ice>📏 Add the ice thickness</button>';
  renderCrew(o);
  renderTimeline(o);
  renderPhotos(o);
  renderLogbook(o);
  renderDelete(o);
}

// An admin can delete any outing; whoever started it, only while nothing else is on it (the
// database checks the same). Its catches always stay.
function renderDelete(o) {
  const nothingElse = !o.flags.length && !o.logbook.length && !o.catches.length && o.iceInches == null
    && !o.scoreKeptAt && !(o.milestones || []).some(m => m.at) && o.crew.every(c => c.anglerId === O.me.id);
  const admin = O.isAdmin();
  const can = o.id != null && (admin || (O.me.id != null && o.createdById === O.me.id && nothingElse));
  el.deleteBtn.textContent = admin ? '🗑️ Delete this outing' : 'Started this by mistake? Delete it';
  el.deleteBox.classList.toggle('hidden', !can);
}

async function deleteOuting() {
  const n = outing.catches.length;
  const what = n
    ? `Its flags, crew adds, times and logbook lines go. Its ${O.plural(n, 'catch', 'catches')} stay, and the day shows ${n === 1 ? 'it' : 'them'} as fish only.`
    : 'Its flags, crew adds, times and logbook lines go too.';
  if (!(await confirmSheet(`Delete this outing? ${what}`, 'Delete it'))) return;
  const r = await run('delete', {}, el.deleteMsg);
  if (!r) return;
  GillbertToast.flash(`🗑️ Outing deleted: ${outing.lakeName}`);
  location.href = './outings.html';
}

function renderActions(o) {
  const btns = [];
  if (o.today && !o.exists) {
    btns.push('<button type="button" class="ot-btn ot-btn-fish ot-btn-wide" data-start>🧊 We\'re heading out</button>');
  }
  if (o.today) {
    btns.push(`<button type="button" class="ot-btn ot-btn-flag" data-flag>${O.FLAG_ICON} Flag, no fish</button>`);
  } else if (O.isAdmin() && !o.tracked) {
    btns.push(`<button type="button" class="ot-btn ot-btn-flag" data-keep>${O.FLAG_ICON} Keep score for this day</button>`);
  } else if (canScore(o)) {
    btns.push(`<button type="button" class="ot-btn ot-btn-flag" data-flag>${O.FLAG_ICON} Add missed flags</button>`);
  }
  btns.push(o.today
    ? '<a class="ot-btn ot-btn-soft" href="./catch-chat.html">🎣 Log a catch</a>'
    : '<a class="ot-btn ot-btn-soft" href="./log-catch.html">🎣 Log a catch</a>');
  el.actionBtns.innerHTML = btns.join('');
}

function renderMilestones(o) {
  const set = Object.fromEntries((o.milestones || []).map(m => [m.key, m]));
  el.milestones.innerHTML = O.MILESTONES.map(def => {
    const m = set[def.key];
    const label = `<span>${def.icon} ${O.esc(def.label)}</span>`;
    if (m && m.at) {
      const canClear = mine(m.byId);
      const text = `${O.esc(O.time(m.at))} ✓`;
      return `<li>${label}${canClear
        ? `<button type="button" class="ot-mile-set" data-mile-edit="${def.key}" title="Change or clear this time">${text}</button>`
        : `<span class="ot-mile-set">${text}</span>`}</li>`;
    }
    if (!canScore(o)) return '';
    return `<li>${label}<button type="button" class="ot-mini" data-mile="${def.key}">${o.today ? 'Now' : 'Set time'}</button></li>`;
  }).join('');
  el.milestones.classList.toggle('hidden', !el.milestones.innerHTML);
}

function renderCrew(o) {
  const rows = [`<li class="ot-crew-all"><span class="ot-crew-name">Crew</span>`
    + `<span class="ot-crew-score">${O.scoreLine(o.score.fish, o.score.flags, o.tracked)}</span></li>`];
  o.crew.forEach(c => {
    const notes = [];
    if (c.added && !c.fish && !c.misses) notes.push('was out');
    const canRemove = c.added && !c.fish && !c.misses
      && (O.isAdmin() || (O.me.id != null && (O.me.id === c.anglerId || O.me.id === c.addedById)));
    rows.push(`<li>${GillbertAvatar.html(anglersById[c.anglerId], c.name)}`
      + `<span class="ot-crew-name">${O.esc(c.name)}${notes.length ? `<small>${notes.join(' · ')}</small>` : ''}</span>`
      + `<span class="ot-crew-score">${O.scoreLine(c.fish, c.flags, o.tracked, { icons: false })}</span>`
      + (canRemove ? `<button type="button" class="ot-x" data-remove="${c.anglerId}" aria-label="Take ${O.esc(c.name)} off the crew">×</button>` : '')
      + '</li>');
  });
  if (o.unassignedMisses) {
    rows.push(`<li><span class="ot-crew-name">Missed flags, not marked<small>Count for the crew only</small></span>`
      + `<span class="ot-crew-score">${o.unassignedMisses}</span></li>`);
  }
  if (!o.crew.length) rows.push('<li class="ot-empty">Nobody yet. Add who was out, even without a fish.</li>');
  el.crewList.innerHTML = rows.join('');
}

function renderTimeline(o) {
  const items = O.timeline(o);
  el.timeline.innerHTML = items.length
    ? items.map(i => O.timelineItem(i, o, { undo: true })).join('')
    : '<li class="ot-empty">Nothing yet. Flags, catches and the shack going up land here.</li>';
}

function renderPhotos(o) {
  const shots = o.catches.filter(c => c.thumbnailUrl);
  el.photos.innerHTML = shots.map(c => `<a href="${O.catchUrl(c, o)}" title="${O.esc(O.fishLabel(c))}, ${O.esc(c.anglerName)}">`
    + `<img src="${encodeURI(c.thumbnailUrl)}" alt="${O.esc(O.fishLabel(c))}, ${O.esc(c.anglerName)}" loading="lazy"></a>`).join('');
  el.photosCard.classList.toggle('hidden', !shots.length);
}

function renderLogbook(o) {
  el.logbook.innerHTML = o.logbook.length
    ? o.logbook.map(e => `<div class="ot-entry" data-note="${e.id}">
        <div class="ot-entry-who">${O.esc(e.anglerName || 'Someone')} <span>· ${O.esc(O.time(e.at))}${
          localDate(e.at) !== o.date ? `, ${O.esc(O.day(localDate(e.at), { weekday: false }))}` : ''}${e.edited ? ' · edited' : ''}</span>${
          mine(e.anglerId) ? `<button type="button" class="ot-mini" data-note-edit="${e.id}">Edit</button>` : ''}</div>
        <p>${O.esc(e.text)}</p></div>`).join('')
    : '<p class="ot-empty">No lines yet. How was the day? Ice, wind, the one that got away…</p>';
}

// An ISO time's local day, '2026-12-13'
// The Central-time day of a moment (the outing's own day, wherever the phone is)
function localDate(iso) {
  return O.dayOf(iso);
}

function drawMe() {
  if (O.me.fromLogin) { el.meLine.classList.add('hidden'); return; }
  const name = O.me.id && (anglersById[O.me.id] || {}).name;
  el.meLine.innerHTML = name
    ? `Logging as <b>${O.esc(name)}</b> on this phone · <button type="button" data-me>Change</button>`
    : 'Who\'s holding the phone? <button type="button" data-me>Pick your name</button>';
  el.meLine.classList.remove('hidden');
}

// ── Saving ──────────────────────────────────────────────────────────────────
async function run(action, extra, msgEl = el.actionMsg) {
  if (busy) return null;
  msgEl.textContent = '';
  if (!(await O.ensureMe())) return null;
  drawMe();
  busy = true;
  try {
    const r = await O.save(outing.lakeId, outing.date, action, extra);
    render(r.outing);
    return r;
  } catch (err) {
    msgEl.textContent = err.message;
    return null;
  } finally {
    busy = false;
  }
}

// A small sheet with one time box ('HH:MM'); resolves the time, or null when cancelled
function askTime(title, iconHtml = '') {
  return new Promise(resolve => {
    const sheet = O.sheetShell('otTimeSheet', `
      <div class="ot-sheet-head"><b>${iconHtml}${O.esc(title)}</b></div>
      <label class="ot-sheet-q" for="otTime">What time?</label>
      <input type="time" id="otTime" class="ot-field" value="12:00" />
      <button type="button" class="primary-button ot-done" data-ok>Save</button>
      <button type="button" class="secondary-button ot-done" data-cancel>Cancel</button>`);
    sheet.onclick = e => {
      const b = e.target.closest('button');
      if (b && b.dataset.ok !== undefined) {
        const v = sheet.querySelector('#otTime').value;
        if (!v) return;
        O.close(sheet); resolve(v);
      } else if (e.target === sheet || (b && b.dataset.cancel !== undefined)) {
        O.close(sheet); resolve(null);
      }
    };
  });
}

// Yes / no in a sheet
function confirmSheet(title, yes) {
  return new Promise(resolve => {
    const sheet = O.sheetShell('otConfirmSheet', `
      <div class="ot-sheet-head"><b>${O.esc(title)}</b></div>
      <button type="button" class="primary-button ot-done" data-ok>${O.esc(yes)}</button>
      <button type="button" class="secondary-button ot-done" data-cancel>Cancel</button>`);
    sheet.onclick = e => {
      const b = e.target.closest('button');
      if (b && b.dataset.ok !== undefined) { O.close(sheet); resolve(true); }
      else if (e.target === sheet || (b && b.dataset.cancel !== undefined)) { O.close(sheet); resolve(false); }
    };
  });
}

// Under the score on a past day: who turned scoring on (an admin can turn it off again while
// the day has no flags), or, for an admin, that it's off
function scoringNote(o) {
  if (o.today || !o.scoreKeptAt) return '';
  const off = O.isAdmin() && !o.flags.length && !(o.milestones || []).some(m => m.at)
    ? ' · <button type="button" class="tertiary-button ot-inline" data-keep-off>Turn scoring off</button>' : '';
  return `<p class="ot-untracked">Scoring turned on ${O.esc(O.day(localDate(o.scoreKeptAt), { weekday: false }))}`
    + `${o.scoreKeptByName ? ` by ${O.esc(o.scoreKeptByName)}` : ''}${off}</p>`;
}

async function logFlag() {
  if (outing.today) {
    if (!(await O.ensureMe())) return;   // pick a name first, so the flag is theirs
    const r = await run('flag', { anglerId: O.me.id });
    if (!r) return;
    const flag = r.outing.flags.find(f => f.id === r.id);
    if (!flag) return;
    GillbertToast.show(`Flag logged · ${O.time(flag.at)}`, O.FLAG_ICON);
    O.flagSheet(r.outing, flag, render);
    return;
  }
  // A past day (an admin): how many, and a time if it's one flag and you know it
  const picked = await new Promise(resolve => {
    const sheet = O.sheetShell('otFlagsSheet', `
      <div class="ot-sheet-head"><b>${O.FLAG_ICON} Missed flags</b></div>
      <label class="ot-sheet-q" for="otCount">How many?</label>
      <input type="number" id="otCount" class="ot-field" inputmode="numeric" min="1" max="50" value="1" />
      <label class="ot-sheet-q" for="otTime">What time? <span>(optional, one flag at a time)</span></label>
      <input type="time" id="otTime" class="ot-field" />
      <p class="ot-sheet-msg" role="status"></p>
      <button type="button" class="primary-button ot-done" data-ok>Add</button>
      <button type="button" class="secondary-button ot-done" data-cancel>Cancel</button>`);
    sheet.onclick = e => {
      const b = e.target.closest('button');
      if (b && b.dataset.ok !== undefined) {
        const count = Number(sheet.querySelector('#otCount').value);
        const t = sheet.querySelector('#otTime').value;
        const say = m => { sheet.querySelector('.ot-sheet-msg').textContent = m; };
        if (!Number.isInteger(count) || count < 1 || count > 50) return say('Between 1 and 50 flags.');
        if (count > 1 && t) return say('Several flags can\'t share a time. Leave the time blank, or add them one at a time.');
        O.close(sheet); resolve({ count, time: t });
      } else if (e.target === sheet || (b && b.dataset.cancel !== undefined)) {
        O.close(sheet); resolve(null);
      }
    };
  });
  if (!picked) return;
  const r = await run('flag', picked.count > 1 ? { count: picked.count } : (picked.time ? { time: picked.time } : {}));
  if (!r) return;
  GillbertToast.show(picked.count > 1 ? `${picked.count} flags added` : 'Flag added', O.FLAG_ICON);
  if (picked.count > 1) return;
  const flag = r.outing.flags.find(f => f.id === r.id);
  if (flag) O.flagSheet(r.outing, flag, render);
}

// A set milestone: change its time, or clear it
async function editMilestone(key) {
  const def = O.MILESTONES.find(m => m.key === key);
  const m = (outing.milestones || []).find(x => x.key === key);
  // A past day's times change only for an admin with scoring on; whoever set one can still clear it
  const canChange = canScore(outing);
  const choice = await new Promise(resolve => {
    const sheet = O.sheetShell('otMileSheet', `
      <div class="ot-sheet-head"><b>${def.icon} ${O.esc(def.label)}</b></div>
      ${canChange ? `<label class="ot-sheet-q" for="otTime">What time?</label>
      <input type="time" id="otTime" class="ot-field" value="${O.hhmm(m && m.at)}" />
      <button type="button" class="primary-button ot-done" data-ok>Save</button>` : ''}
      <button type="button" class="secondary-button ot-done" data-clear>Clear it</button>
      <button type="button" class="tertiary-button ot-done" data-cancel>Cancel</button>`);
    sheet.onclick = e => {
      const b = e.target.closest('button');
      if (b && b.dataset.ok !== undefined) {
        const v = sheet.querySelector('#otTime').value;
        if (!v) return;
        O.close(sheet); resolve({ time: v });
      } else if (b && b.dataset.clear !== undefined) {
        O.close(sheet); resolve({ clear: true });
      } else if (e.target === sheet || (b && b.dataset.cancel !== undefined)) {
        O.close(sheet); resolve(null);
      }
    };
  });
  if (choice) await run('milestone', { key, ...choice });
}

async function setMilestone(key) {
  const def = O.MILESTONES.find(m => m.key === key);
  let extra = { key };
  if (!outing.today) {
    if (!(await O.ensureMe())) return;
    const t = await askTime(`${def.icon} ${def.label}`);
    if (!t) return;
    extra.time = t;
  }
  await run('milestone', extra);
}

async function editIce() {
  const current = outing.iceInches != null ? Number(outing.iceInches) : '';
  const value = await new Promise(resolve => {
    const sheet = O.sheetShell('otIceSheet', `
      <div class="ot-sheet-head"><b>📏 Ice thickness</b></div>
      <label class="ot-sheet-q" for="otIce">Inches <span>(blank clears it)</span></label>
      <input type="number" id="otIce" class="ot-field" inputmode="decimal" min="0" max="99" step="0.5" value="${current}" />
      <button type="button" class="primary-button ot-done" data-ok>Save</button>
      <button type="button" class="secondary-button ot-done" data-cancel>Cancel</button>`);
    sheet.onclick = e => {
      const b = e.target.closest('button');
      if (b && b.dataset.ok !== undefined) { O.close(sheet); resolve(sheet.querySelector('#otIce').value); }
      else if (e.target === sheet || (b && b.dataset.cancel !== undefined)) { O.close(sheet); resolve(null); }
    };
  });
  if (value !== null) await run('ice', { iceInches: value });
}

async function addCrew() {
  el.crewMsg.textContent = '';
  const { anglers } = await O.lookups();
  const on = new Set(outing.crew.map(c => c.anglerId));
  const choices = anglers.filter(a => !on.has(a.id));
  const picked = await new Promise(resolve => {
    const sheet = O.sheetShell('otCrewSheet', `
      <div class="ot-sheet-head"><b>👥 Who else was out?</b></div>
      <p class="ot-sheet-q">Anyone with a catch or a flag is on the crew already.</p>
      <div class="ot-chips">${choices.length
        ? choices.map(a => `<button type="button" class="ot-chip" data-pick="${a.id}">${O.esc(a.name)}</button>`).join('')
        : '<span class="ot-sheet-none">Everyone is on the crew.</span>'}</div>
      <button type="button" class="secondary-button ot-done" data-cancel>Cancel</button>`);
    sheet.onclick = e => {
      const b = e.target.closest('button');
      if (b && b.dataset.pick) { O.close(sheet); resolve(Number(b.dataset.pick)); }
      else if (e.target === sheet || (b && b.dataset.cancel !== undefined)) { O.close(sheet); resolve(null); }
    };
  });
  if (picked) await run('crew-add', { anglerId: picked }, el.crewMsg);
}

function editNote(id) {
  const entry = outing.logbook.find(e => e.id === id);
  const box = el.logbook.querySelector(`[data-note="${id}"]`);
  if (!entry || !box) return;
  box.innerHTML = `<div class="ot-entry-who">${O.esc(entry.anglerName || 'Someone')}</div>
    <textarea class="ot-field" maxlength="1000" aria-label="Edit this line">${O.esc(entry.text)}</textarea>
    <div class="ot-write-row">
      <button type="button" class="tertiary-button" data-note-delete="${id}">Delete</button>
      <span><button type="button" class="tertiary-button" data-note-cancel>Cancel</button>
      <button type="button" class="primary-button button-small" data-note-save="${id}">Save</button></span>
    </div><p class="ot-msg" role="status"></p>`;
  box.querySelector('textarea').focus();
}

// ── Events ──────────────────────────────────────────────────────────────────
document.addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b || !outing || b.closest('.ot-sheet-wrap')) return;
  const d = b.dataset;
  if (d.start !== undefined) {
    const r = await run('start');
    if (r) GillbertToast.show(`🧊 Outing started on ${r.outing.lakeName}`);
    return;
  }
  if (d.flag !== undefined) return logFlag();
  if (d.mile) return setMilestone(d.mile);
  if (d.mileEdit) return editMilestone(d.mileEdit);
  if (d.keep !== undefined) {
    if (await confirmSheet('Keep score for this day? Its flags and times can be added after (admins only).', 'Keep score')) {
      await run('keep-score');
    }
    return;
  }
  if (d.keepOff !== undefined) {
    if (await confirmSheet('Turn scoring off? The day goes back to fish only.', 'Turn it off')) {
      await run('keep-score', { clear: true });
    }
    return;
  }
  if (d.ice !== undefined) return editIce();
  if (d.remove) {
    const c = outing.crew.find(x => x.anglerId === Number(d.remove));
    if (c && await confirmSheet(`Take ${c.name} off the crew?`, 'Take them off')) {
      await run('crew-remove', { anglerId: c.anglerId }, el.crewMsg);
    }
    return;
  }
  if (d.flagEdit) {
    const f = outing.flags.find(x => x.id === Number(d.flagEdit));
    if (f) O.flagSheet(outing, f, render);
    return;
  }
  if (d.noteEdit) return editNote(Number(d.noteEdit));
  if (d.noteCancel !== undefined) return renderLogbook(outing);
  if (d.noteSave) {
    const box = b.closest('.ot-entry');
    await run('note-edit', { noteId: Number(d.noteSave), text: box.querySelector('textarea').value }, box.querySelector('.ot-msg'));
    return;
  }
  if (d.noteDelete) {
    const box = b.closest('.ot-entry');
    if (await confirmSheet('Delete this line?', 'Delete it')) {
      await run('note-delete', { noteId: Number(d.noteDelete) }, box.querySelector('.ot-msg'));
    }
    return;
  }
  if (d.me !== undefined) {
    await O.pickMe();
    drawMe();
    render(outing);
  }
});

el.addCrewBtn.addEventListener('click', addCrew);
el.deleteBtn.addEventListener('click', deleteOuting);

el.writeText.addEventListener('input', () => {
  const n = el.writeText.value.length;
  el.writeCount.textContent = n > 800 ? `${1000 - n} left` : '';
});

el.writeForm.addEventListener('submit', async e => {
  e.preventDefault();
  const text = el.writeText.value.trim();
  if (!text) { el.writeMsg.textContent = 'Write something first.'; return; }
  el.writeBtn.disabled = true;
  const r = await run('note-add', { text }, el.writeMsg);
  el.writeBtn.disabled = false;
  if (r) { el.writeText.value = ''; el.writeCount.textContent = ''; }
});

// ── Load ────────────────────────────────────────────────────────────────────
// In the middle of something: a save, a sheet open, a line being written or edited
function busyNow() {
  return busy || Boolean(document.querySelector('.ot-sheet-wrap.open')) || Boolean(el.writeText.value)
    || Boolean(el.logbook.querySelector('textarea'));
}

async function load({ quiet = false } = {}) {
  if (!lakeId) {
    el.errorMsg.textContent = 'This link doesn\'t say which lake. Open the outing from Outings.';
    showState('errorState');
    return;
  }
  if (!quiet) showState('loadingState');
  try {
    const [data, { anglers }] = await Promise.all([O.get(lakeId, date), O.lookups(), O.me.load()]);
    if (!data.success) throw new Error(data.message);
    anglersById = Object.fromEntries(anglers.map(a => [a.id, a]));
    // A background refresh that lands after someone started typing or opened a sheet waits
    if (quiet && busyNow()) return;
    drawMe();
    render(data.outing);
    showState('outingState');
  } catch (err) {
    console.error('Outing: load failed', err);
    if (quiet) return;
    el.errorMsg.textContent = err.message && !/^HTTP|fetch/i.test(err.message)
      ? err.message : 'Unable to load the outing. Please check your connection and try again.';
    showState('errorState');
  }
}

el.retryBtn.addEventListener('click', () => load());
window.addEventListener('DOMContentLoaded', () => {
  load();
  // Today's outing keeps up with the rest of the crew, unless you're in the middle of something
  O.autoRefresh({
    line: document.getElementById('refreshLine'),
    refresh: () => load({ quiet: true }),
    active: () => outing && outing.today,
    paused: busyNow,
  });
});
