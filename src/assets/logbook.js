// The Logbook: every outing (one lake on one day) with the crew's score, newest first, for All
// Time / This Season / Last Season (the same seasons as Fish of Fame, season.js). On top: today's
// outing, or "We're heading out" to start one.
const O = GillbertOuting;
const STATE_IDS = ['loadingState', 'errorState', 'listState'];

const el = {
  meLine: document.getElementById('meLine'),
  todayCard: document.getElementById('todayCard'),
  errorMsg: document.getElementById('errorMsg'),
  retryBtn: document.getElementById('retryBtn'),
  seasonFilter: document.getElementById('seasonFilter'),
  seasonScope: document.getElementById('seasonScope'),
  totalsLine: document.getElementById('totalsLine'),
  totalScore: document.getElementById('totalScore'),
  anglerScores: document.getElementById('anglerScores'),
  outingList: document.getElementById('outingList'),
  outingsEmpty: document.getElementById('outingsEmpty'),
};

let activeSeason = 'all';
let anglersById = {};

function showState(id) {
  STATE_IDS.forEach(s => document.getElementById(s).classList.toggle('hidden', s !== id));
}

const seasonRange = () => (activeSeason === 'all' ? null : GillbertWater.season(activeSeason === 'this' ? 0 : -1));

// ── Today ───────────────────────────────────────────────────────────────────
function renderToday(data) {
  const o = data.outing;
  if (o) {
    const others = (data.outings || []).filter(x => x.lakeId !== o.lakeId);
    el.todayCard.innerHTML = `<a class="lb-today-link" href="${O.outingUrl(o.lakeId, o.date)}">
        <span><h2><span class="hard-only">❄️ Today on the ice</span><span class="open-only">🚤 Today on the water</span> · ${O.esc(o.lakeName)}</h2>
        <span class="ot-sub">${O.esc(O.plural(o.crew.length, 'angler'))} out${o.firstAt ? ` since ${O.esc(O.time(o.firstAt))}` : ''} · ${o.score.fish} on ${o.score.flags}</span></span>
        <em aria-hidden="true">›</em></a>${others.length ? `<p class="ot-sub">Also today: ${others.map(x =>
        `<a href="${O.outingUrl(x.lakeId, data.date)}">${O.esc(x.lakeName)}</a>`).join(', ')}</p>` : ''}
      <button type="button" class="tertiary-button lb-elsewhere" id="headingOutBtn">Heading out somewhere else?</button>
      <p class="ot-msg" id="todayMsg" role="status"></p>`;
    document.getElementById('headingOutBtn').addEventListener('click', headingOut);
  } else {
    el.todayCard.innerHTML = `<h2><span class="hard-only">❄️</span><span class="open-only">🚤</span> Heading out today?</h2>
      <p class="ot-sub">Start the outing so the crew can log missed flags and follow along. A catch logged on the lake starts it too.</p>
      <div class="ot-btns"><button type="button" class="ot-btn ot-btn-fish ot-btn-wide" id="headingOutBtn">We're heading out</button></div>
      <p class="ot-msg" id="todayMsg" role="status"></p>`;
    document.getElementById('headingOutBtn').addEventListener('click', headingOut);
  }
  el.todayCard.hidden = false;
}

async function headingOut() {
  const msg = document.getElementById('todayMsg');
  msg.textContent = '';
  if (!(await O.ensureMe())) return;
  drawMe();
  const { lakes } = await O.lookups();
  const lakeId = await new Promise(resolve => {
    const sheet = O.sheetShell('otLakeSheet', `
      <div class="ot-sheet-head"><b>Which lake?</b></div>
      <div class="ot-chips">${lakes.map(l => `<button type="button" class="ot-chip" data-lake="${l.id}">${O.esc(l.name)}</button>`).join('')}</div>
      <button type="button" class="secondary-button ot-done" data-cancel>Cancel</button>`);
    sheet.onclick = e => {
      const b = e.target.closest('button');
      if (b && b.dataset.lake) { O.close(sheet); resolve(Number(b.dataset.lake)); }
      else if (e.target === sheet || (b && b.dataset.cancel !== undefined)) { O.close(sheet); resolve(null); }
    };
  });
  if (!lakeId) return;
  try {
    const r = await O.save(lakeId, undefined, 'start');
    location.href = O.outingUrl(r.outing.lakeId, r.outing.date);
  } catch (err) {
    msg.textContent = err.message;
  }
}

function drawMe() {
  if (O.me.fromLogin || !O.me.id) { el.meLine.classList.add('hidden'); return; }
  el.meLine.innerHTML = `Logging as <b>${O.esc((anglersById[O.me.id] || {}).name || '')}</b> on this phone · <button type="button" id="meBtn">Change</button>`;
  el.meLine.classList.remove('hidden');
  document.getElementById('meBtn').addEventListener('click', async () => { await O.pickMe(); drawMe(); });
}

// ── The list ────────────────────────────────────────────────────────────────
function outingCard(x) {
  const crew = (x.crew || []).map(n => n.split(' ')[0]).join(', ');
  const meta = [crew, O.span(x.firstAt, x.lastAt)].filter(Boolean).join(' · ');
  let hl = '';
  if (x.biggest) {
    hl = `🏆 ${Number(x.biggest.length)}" ${O.esc(x.biggest.species)}, ${O.esc(x.biggest.anglerName)}`;
  } else if (x.firstLine) {
    hl = `<span class="ot-out-quote">"${O.esc(x.firstLine.text.length > 90 ? x.firstLine.text.slice(0, 88) + '…' : x.firstLine.text)}"</span> ${O.esc(x.firstLine.anglerName || '')}`;
  }
  const extras = x.lines ? ` · 📓 ${x.lines}` : '';
  return `<a class="ot-out" href="${O.outingUrl(x.lakeId, x.date)}">
    <div class="ot-out-top"><span>${O.esc(x.lakeName)} · ${O.esc(O.day(x.date))}</span><em>${x.fish} on ${x.flags}</em></div>
    <div class="ot-out-meta">${O.esc(meta)}${extras}</div>
    ${hl ? `<div class="ot-out-hl">${hl}</div>` : ''}</a>`;
}

function render(data) {
  const range = seasonRange();
  const t = data.totals;
  el.totalsLine.textContent = `${O.plural(t.outings, 'outing')} · ${O.plural(t.lakes, 'lake')}`;
  el.totalScore.innerHTML = O.scoreHtml({ fish: t.fish, flags: t.flags });
  el.anglerScores.innerHTML = data.anglers.map(a => `<li>${GillbertAvatar.html(anglersById[a.anglerId], a.name)}`
    + `<span class="ot-crew-name">${O.esc(a.name)}<small>${O.plural(a.outings, 'outing')}</small></span>`
    + `<span class="ot-crew-score">${a.fish} on ${a.flags}</span></li>`).join('');
  el.outingList.innerHTML = data.outings.map(outingCard).join('');
  el.outingsEmpty.textContent = range
    ? `No outings logged for ${range.label} yet. Heading out? Start one above. 🎣`
    : 'No outings yet. Heading out? Start one above. 🎣';
  el.outingsEmpty.classList.toggle('hidden', data.outings.length > 0);
}

function renderSeasonFilter() {
  el.seasonFilter.querySelectorAll('[data-season]').forEach(b => {
    const on = b.dataset.season === activeSeason;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on);
  });
  const range = seasonRange();
  el.seasonScope.textContent = range ? range.label : '';
  el.seasonScope.classList.toggle('hidden', !range);
}

async function loadList() {
  const range = seasonRange();
  const data = await O.list(range && range.from, range && range.to);
  if (!data.success) throw new Error(data.message);
  render(data);
}

async function load() {
  showState('loadingState');
  try {
    const [{ anglers }, today] = await Promise.all([O.lookups(), O.get().catch(() => null), O.me.load()]);
    anglersById = Object.fromEntries(anglers.map(a => [a.id, a]));
    drawMe();
    if (today && today.success) renderToday(today);
    await loadList();
    showState('listState');
  } catch (err) {
    console.error('Logbook: load failed', err);
    showState('errorState');
  }
}

el.seasonFilter.addEventListener('click', async e => {
  const b = e.target.closest('[data-season]');
  if (!b || b.dataset.season === activeSeason) return;
  activeSeason = b.dataset.season;
  renderSeasonFilter();
  try {
    await loadList();
  } catch (err) {
    console.error('Logbook: load failed', err);
    showState('errorState');
  }
});

el.retryBtn.addEventListener('click', load);
window.addEventListener('DOMContentLoaded', () => {
  renderSeasonFilter();
  load();
});
