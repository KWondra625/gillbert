const MEDALS = ['🥇', '🥈', '🥉'];

const el = {
  status: document.getElementById('status'),
  loadingIndicator: document.getElementById('loadingIndicator'),
  content: document.getElementById('content'),
  groupFilter: document.getElementById('groupFilter'),
  groupFilterLabel: document.getElementById('groupFilterLabel'),
  seasonFilter: document.getElementById('seasonFilter'),
  seasonScope: document.getElementById('seasonScope'),
  seasonEmpty: document.getElementById('seasonEmpty'),
  boards: document.querySelectorAll('.leaderboard-section'),
  topCatchesList: document.getElementById('topCatchesList'),
  fishSpeciesRecordsList: document.getElementById('fishSpeciesRecordsList'),
  topAnglersList: document.getElementById('topAnglersList'),
};

// Populated once on load, then re-filtered in-memory on every pill click —
// no need to re-fetch anything to change which group is highlighted.
let allCatches = [];
let groupsByAnglerId = {};
let activeGroup = '';
let activeSeason = 'all';   // 'this' | 'last' | 'all'

function setStatus(msg) {
  el.status.textContent = msg;
}

function showLoading() {
  el.loadingIndicator.classList.add('visible');
}

function hideLoading() {
  el.loadingIndicator.classList.remove('visible');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, m => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[m]));
}

function rankBadge(index) {
  return index < 3 ? MEDALS[index] : `#${index + 1}`;
}

function rankClass(index) {
  return index < 3 ? ` rank-${index + 1}` : '';
}

function formatDate(dateStr) {
  if (!dateStr) return 'Unknown date';
  return new Date(dateStr).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
  });
}

function mediaBadge(count, convertingCount) {
  const media = count > 0
    ? `<span class="rank-media-badge" title="${count} attachment${count === 1 ? '' : 's'}">📷${count > 1 ? ` ${count}` : ''}</span>`
    : '';
  const converting = convertingCount > 0
    ? `<span class="rank-media-badge" title="${convertingCount} still converting">⏳${convertingCount > 1 ? ` ${convertingCount}` : ''}</span>`
    : '';
  return media + converting;
}

function pendingBadge(verifiedAt) {
  return verifiedAt
    ? ''
    : `<span class="rank-pending-badge" title="Not yet reviewed">⏳ Pending Review</span>`;
}

function buildSpeciesBreakdown(speciesCounts, cap = 3) {
  const sorted = Array.from(speciesCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  const top = sorted.slice(0, cap).map(([species, count]) => `${count} ${species}`);
  const remaining = sorted.length - cap;
  if (remaining > 0) top.push(`+${remaining} more species`);

  return top.join(', ');
}

// ── Ranking ──────────────────────────────────────────────────────────────────────────────
function computeTopCatches(catches) {
  return catches
    .filter(c => c.length != null && c.length !== '')
    .slice()
    .sort((a, b) => {
      const diff = Number(b.length) - Number(a.length);
      if (diff !== 0) return diff;
      // Tie-break: earliest catch to reach that length wins
      const aTime = a.caughtWhen ? new Date(a.caughtWhen).getTime() : Infinity;
      const bTime = b.caughtWhen ? new Date(b.caughtWhen).getTime() : Infinity;
      return aTime - bTime;
    })
    .slice(0, 10);
}

function computeFishSpeciesRecords(catches) {
  const byFishSpecies = new Map();

  catches.forEach(c => {
    if (c.length == null || c.length === '') return;
    const fishSpecies = c.fishSpeciesName || 'Unknown';
    const existing = byFishSpecies.get(fishSpecies);

    if (!existing) {
      byFishSpecies.set(fishSpecies, c);
      return;
    }

    const diff = Number(c.length) - Number(existing.length);
    if (diff > 0) {
      byFishSpecies.set(fishSpecies, c);
    } else if (diff === 0) {
      // Tie-break: earliest catch to reach that length wins
      const cTime = c.caughtWhen ? new Date(c.caughtWhen).getTime() : Infinity;
      const eTime = existing.caughtWhen ? new Date(existing.caughtWhen).getTime() : Infinity;
      if (cTime < eTime) byFishSpecies.set(fishSpecies, c);
    }
  });

  return Array.from(byFishSpecies.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([fishSpecies, c]) => ({ fishSpecies, catch: c }));
}

function computeTopAnglers(catches) {
  const byAngler = new Map();

  catches.forEach(c => {
    const name = c.anglerName || 'Unknown';
    const key = c.anglerId ?? name;
    if (!byAngler.has(key)) {
      byAngler.set(key, { id: c.anglerId ?? null, name, count: 0, biggestCatch: null, speciesCounts: new Map() });
    }
    const entry = byAngler.get(key);
    entry.count += 1;

    const length = (c.length != null && c.length !== '') ? Number(c.length) : null;
    if (length != null && (entry.biggestCatch == null || length > Number(entry.biggestCatch.length))) {
      entry.biggestCatch = c;
    }

    const species = c.fishSpeciesName || 'Unknown';
    entry.speciesCounts.set(species, (entry.speciesCounts.get(species) || 0) + 1);
  });

  return Array.from(byAngler.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    const aBest = a.biggestCatch?.length != null ? Number(a.biggestCatch.length) : -Infinity;
    const bBest = b.biggestCatch?.length != null ? Number(b.biggestCatch.length) : -Infinity;
    if (bBest !== aBest) return bBest - aBest;
    return a.name.localeCompare(b.name);
  });
}

// ── Rendering ────────────────────────────────────────────────────────────────────────────
function renderTopCatches(list) {
  if (!list.length) {
    el.topCatchesList.innerHTML = `<div class="rank-empty">${emptyText('No catches with recorded lengths yet.', 'No fish with a length logged for')}</div>`;
    return;
  }

  el.topCatchesList.innerHTML = list.map((c, i) => {
    const meta = [c.anglerName, c.bodyOfWaterName, formatDate(c.caughtWhen)].filter(Boolean).join(' · ');
    return `
      <a class="rank-row${rankClass(i)}" href="./catch-details.html?catchNumber=${encodeURIComponent(c.catchNumber)}&from=fish-of-fame">
        <div class="rank-badge">${rankBadge(i)}</div>
        <div class="rank-content">
          <div class="rank-main">${escapeHtml(String(c.length))}" ${escapeHtml(c.fishSpeciesName || 'Unknown')}${mediaBadge(c.catchMediaCount, c.catchMediaProcessingCount)}${pendingBadge(c.verifiedAt)}</div>
          <div class="rank-meta">${escapeHtml(meta)}</div>
        </div>
        <span class="rank-link">View →</span>
      </a>
    `;
  }).join('');
}

function renderFishSpeciesRecords(list) {
  if (!list.length) {
    el.fishSpeciesRecordsList.innerHTML = `<div class="rank-empty">${emptyText('No fish species records yet.', 'No fish with a length logged for')}</div>`;
    return;
  }

  el.fishSpeciesRecordsList.innerHTML = list.map(({ fishSpecies, catch: c }) => {
    const meta = [`${c.length}"`, c.anglerName, c.bodyOfWaterName, formatDate(c.caughtWhen)].filter(Boolean).join(' · ');
    return `
      <a class="rank-row" href="./catch-details.html?catchNumber=${encodeURIComponent(c.catchNumber)}&from=fish-of-fame">
        <div class="rank-badge">🐟</div>
        <div class="rank-content">
          <div class="rank-main">${escapeHtml(fishSpecies)}${mediaBadge(c.catchMediaCount, c.catchMediaProcessingCount)}${pendingBadge(c.verifiedAt)}</div>
          <div class="rank-meta">${escapeHtml(meta)}</div>
        </div>
        <span class="rank-link">View →</span>
      </a>
    `;
  }).join('');
}

function renderTopAnglers(list, photosById) {
  if (!list.length) {
    el.topAnglersList.innerHTML = `<div class="rank-empty">${emptyText('No anglers on the board yet.', 'No anglers on the board for')}</div>`;
    return;
  }

  el.topAnglersList.innerHTML = list.map((a, i) => {
    const meta = [`${a.count} catch${a.count === 1 ? '' : 'es'}`, buildSpeciesBreakdown(a.speciesCounts)].filter(Boolean).join(' · ');
    const photoUrl = photosById && a.id != null ? photosById[a.id] : null;
    const avatarHtml = photoUrl
      ? `<img class="rank-avatar" src="${escapeHtml(photoUrl)}" alt="">`
      : `<div class="rank-avatar rank-avatar--placeholder">🎣</div>`;
    return `
      <a class="rank-row${rankClass(i)}" href="./catches-listing.html" data-angler="${escapeHtml(a.name)}">
        <div class="rank-badge">${rankBadge(i)}</div>
        ${avatarHtml}
        <div class="rank-content">
          <div class="rank-main">${escapeHtml(a.name)}${a.biggestCatch ? pendingBadge(a.biggestCatch.verifiedAt) : ''}</div>
          <div class="rank-meta">${escapeHtml(meta)}</div>
        </div>
        <span class="rank-link">View →</span>
      </a>
    `;
  }).join('');

  el.topAnglersList.querySelectorAll('.rank-row').forEach(row => {
    row.addEventListener('click', () => {
      sessionStorage.setItem('gillbert_filters', JSON.stringify({
        angler: row.dataset.angler, species: '', water: '',
      }));
      sessionStorage.removeItem('gillbert_search');
      sessionStorage.setItem('gillbert_return_to', JSON.stringify({ href: './fish-of-fame.html', label: 'Fish of Fame' }));
    });
  });
}

// ── Group filter ─────────────────────────────────────────────────────────────────────────
function renderGroupPills(allGroups) {
  el.groupFilterLabel.classList.toggle('hidden', !allGroups.length);
  if (!allGroups.length) {
    el.groupFilter.classList.add('hidden');
    return;
  }

  const pills = [{ label: 'All', value: '' }, ...allGroups.map(g => ({ label: g, value: g }))];
  el.groupFilter.innerHTML = pills.map(p =>
    `<button type="button" class="group-filter-btn${p.value === activeGroup ? ' active' : ''}" data-group="${escapeHtml(p.value)}" aria-pressed="${p.value === activeGroup}">${escapeHtml(p.label)}</button>`
  ).join('');
  el.groupFilter.classList.remove('hidden');

  el.groupFilter.querySelectorAll('.group-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      activeGroup = btn.dataset.group;
      el.groupFilter.querySelectorAll('.group-filter-btn').forEach(b => {
        const isActive = b.dataset.group === activeGroup;
        b.classList.toggle('active', isActive);
        b.setAttribute('aria-pressed', isActive);
      });
      renderLeaderboards();
    });
  });
}

function catchesForActiveGroup() {
  if (!activeGroup) return allCatches;
  return allCatches.filter(c => (groupsByAnglerId[c.anglerId] || []).includes(activeGroup));
}

// ── Season filter ────────────────────────────────────────────────────────────────────────
// This Season / Last Season (the same kind a year earlier: last winter's ice) / All Time.
// Not remembered between visits yet; All Time each time the page opens.
function activeSeasonRange() {
  return activeSeason === 'all' ? null : GillbertWater.season(activeSeason === 'last' ? -1 : 0);   // season.js
}

// The catch's day where it was caught (as the catch pages show it), as YYYY-MM-DD
function localDay(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function inActiveSeason(catches) {
  const range = activeSeasonRange();
  if (!range) return catches;
  return catches.filter(c => {
    const day = c.caughtWhen ? localDay(c.caughtWhen) : null;   // no date: not in any one season
    return day != null && day >= range.from && day <= range.to;
  });
}

// An empty board says why: in a season view, "<seasonStart> Hard water 2026–27 yet."
function emptyText(allTimeText, seasonStart) {
  const range = activeSeasonRange();
  return range ? `${seasonStart} ${escapeHtml(range.label)} yet.` : allTimeText;
}

// No fish at all in this season (and group): one message instead of three empty boards
function showWholeEmpty(isEmpty) {
  el.boards.forEach(b => b.classList.toggle('hidden', isEmpty));
  el.seasonEmpty.classList.toggle('hidden', !isEmpty);
  if (!isEmpty) return;
  const who = activeGroup ? ` by ${activeGroup}` : '';
  el.seasonEmpty.textContent = `No fish logged${who} for ${activeSeasonRange().label} yet. Be the first! 🎣`;
}

function renderSeasonFilter() {
  el.seasonFilter.querySelectorAll('[data-season]').forEach(b => {
    const isActive = b.dataset.season === activeSeason;
    b.classList.toggle('active', isActive);
    b.setAttribute('aria-pressed', isActive);
  });
  const range = activeSeasonRange();
  el.seasonScope.textContent = range ? range.label : '';
  el.seasonScope.classList.toggle('hidden', !range);
}

el.seasonFilter.addEventListener('click', e => {
  const b = e.target.closest('[data-season]');
  if (!b || b.dataset.season === activeSeason) return;
  activeSeason = b.dataset.season;
  renderSeasonFilter();
  renderLeaderboards();
});

function renderLeaderboards() {
  const catches = inActiveSeason(catchesForActiveGroup());
  showWholeEmpty(activeSeason !== 'all' && catches.length === 0);
  renderTopCatches(computeTopCatches(catches));
  renderFishSpeciesRecords(computeFishSpeciesRecords(catches));
  renderTopAnglers(computeTopAnglers(catches), photosByAnglerId);
}

// ── Load ─────────────────────────────────────────────────────────────────────────────────
let photosByAnglerId = {};

async function loadAnglerLookup() {
  try {
    const res = await fetch(API_BASE + 'get-lookup-data', { headers: { 'X-API-Key': API_KEY } });
    if (!res.ok) return { photosById: {}, groupsById: {}, allGroups: [] };
    const raw = await res.json();
    const data = Array.isArray(raw) ? raw[0] : raw;
    const anglers = data.anglers || [];
    const photosById = Object.fromEntries(
      anglers.filter(a => a.profilePhotoReadUrl).map(a => [a.id, a.profilePhotoReadUrl])
    );
    const groupsById = Object.fromEntries(anglers.map(a => [a.id, a.groups || []]));
    const allGroups = Array.from(new Set(anglers.flatMap(a => a.groups || []))).sort((a, b) => a.localeCompare(b));
    return { photosById, groupsById, allGroups };
  } catch (err) {
    console.error('Failed to load angler lookup data:', err);
    return { photosById: {}, groupsById: {}, allGroups: [] };
  }
}

async function loadFishOfFame() {
  try {
    showLoading();
    setStatus('');

    const [res, anglerLookup] = await Promise.all([
      fetch(CATCHES_GET_URL, { headers: { 'X-API-Key': API_KEY } }),
      loadAnglerLookup(),
    ]);

    if (!res.ok) throw new Error(`GET failed: ${res.status}`);

    const data = await res.json();
    allCatches = Array.isArray(data) ? data : (data.catches || []);
    photosByAnglerId = anglerLookup.photosById;
    groupsByAnglerId = anglerLookup.groupsById;

    hideLoading();

    if (!allCatches.length) {
      setStatus('No catches yet — log one to get on the board! 🎣');
      return;
    }

    renderGroupPills(anglerLookup.allGroups);
    renderLeaderboards();
    el.content.classList.remove('hidden');
    startBadgePoll();
  } catch (err) {
    console.error(err);
    hideLoading();
    setStatus('Failed to load the leaderboards ❌');
  }
}

// ── Live media badges ────────────────────────────────────────────────────────────────────
// The 📷/⏳ counts are read once with the page. Re-read just those counts (keeping the
// page, filters and scroll position) when the page comes back from the browser's
// back/forward cache, and every 30 s while something is converting, for up to 15 minutes.
const BADGE_POLL_MS = 30 * 1000;
const BADGE_POLL_LIMIT_MS = 15 * 60 * 1000;
let badgePollTimer = null;
let badgePollStartedAt = 0;

async function refreshMediaCounts() {
  try {
    const res = await fetch(CATCHES_GET_URL, { headers: { 'X-API-Key': API_KEY } });
    if (!res.ok) return;
    const data = await res.json();
    const fresh = new Map((Array.isArray(data) ? data : (data.catches || []))
      .filter(c => c && c.catchNumber).map(c => [c.catchNumber, c]));
    let changed = false;
    for (const c of allCatches) {
      const f = fresh.get(c.catchNumber);
      if (!f) continue;
      if (String(f.catchMediaCount) !== String(c.catchMediaCount) ||
          String(f.catchMediaProcessingCount) !== String(c.catchMediaProcessingCount)) {
        c.catchMediaCount = f.catchMediaCount;
        c.catchMediaProcessingCount = f.catchMediaProcessingCount;
        changed = true;
      }
    }
    if (changed) renderLeaderboards();
  } catch (err) {
    console.error('Badge refresh failed:', err);
  }
}

function scheduleBadgePoll() {
  clearTimeout(badgePollTimer);
  const converting = allCatches.some(c => Number(c.catchMediaProcessingCount) > 0);
  if (!converting || Date.now() - badgePollStartedAt > BADGE_POLL_LIMIT_MS) return;
  badgePollTimer = setTimeout(async () => {
    if (!document.hidden) await refreshMediaCounts();
    scheduleBadgePoll();
  }, BADGE_POLL_MS);
}

function startBadgePoll() {
  badgePollStartedAt = Date.now();
  scheduleBadgePoll();
}

window.addEventListener('pageshow', async e => {
  if (!e.persisted) return; // a normal load reads fresh counts anyway
  await refreshMediaCounts();
  startBadgePoll();
});

window.addEventListener('DOMContentLoaded', loadFishOfFame);
