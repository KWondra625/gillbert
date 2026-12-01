const ITEMS_PER_PAGE = 24;
const LOOKUP_URL = API_BASE + 'get-lookup-data';

const el = {
  catchesContainer: document.getElementById('catchesContainer'),
  status: document.getElementById('status'),
  loadingIndicator: document.getElementById('loadingIndicator'),
  prevBtn: document.getElementById('prevBtn'),
  nextBtn: document.getElementById('nextBtn'),
  pageInfo: document.getElementById('pageInfo'),
  paginationContainer: document.getElementById('paginationContainer'),
  searchInput: document.getElementById('searchInput'),
  searchBtn: document.getElementById('searchBtn'),
  filterAnglerChip: document.getElementById('filterAnglerChip'),
  filterAnglerValue: document.getElementById('filterAnglerValue'),
  filterAnglerDropdown: document.getElementById('filterAnglerDropdown'),
  filterSpeciesChip: document.getElementById('filterSpeciesChip'),
  filterSpeciesValue: document.getElementById('filterSpeciesValue'),
  filterSpeciesDropdown: document.getElementById('filterSpeciesDropdown'),
  filterWaterChip: document.getElementById('filterWaterChip'),
  filterWaterValue: document.getElementById('filterWaterValue'),
  filterWaterDropdown: document.getElementById('filterWaterDropdown'),
  filterGroupChip: document.getElementById('filterGroupChip'),
  filterGroupValue: document.getElementById('filterGroupValue'),
  filterGroupDropdown: document.getElementById('filterGroupDropdown'),
  filterGearWrapper: document.getElementById('filterGearWrapper'),
  filterGearChip: document.getElementById('filterGearChip'),
  filterGearValue: document.getElementById('filterGearValue'),
  filterPendingWrapper: document.getElementById('filterPendingWrapper'),
  filterPendingChip: document.getElementById('filterPendingChip'),
  filterPendingValue: document.getElementById('filterPendingValue'),
  filterSummary: document.getElementById('filterSummary'),
  filterSummaryText: document.getElementById('filterSummaryText'),
  filterClearAll: document.getElementById('filterClearAll'),
  bottomBackLink: document.getElementById('bottomBackLink'),
};

let allCatches = [];
let filteredCatches = [];
let currentPage = 1;
let lookups = { anglers: [], species: [], bodiesOfWater: [] };
// gearId/gearName: set only by a tip-up page's View Catches link (gear-catches.js); no dropdown
let activeFilters = { angler: '', species: '', water: '', waterId: null, group: '', gearId: null, gearName: '', pendingOnly: false };
// anglerId -> groups[] — built once lookups.anglers loads, so the Group
// filter can check a catch's angler without re-deriving this per catch.
let groupsByAnglerId = {};
// anglerId -> profile photo URL, from the same lookups; shown in each card's header (#27)
let photoByAnglerId = {};

// Guards against loadLookups() rendering an empty-state flash if it resolves
// before loadCatches() has populated allCatches for the first time.
let catchesLoaded = false;
// Guards against loadCatches() filtering on a Group value before
// groupsByAnglerId is populated — see applyFilters() call site below.
let lookupsLoaded = false;
// Species names with at least one catch — narrows the species filter dropdown
// below the full roster. Fetched independently of allCatches so it always
// reflects every catch, not just whatever the current search term matched.
let speciesWithCatches = null;
// Numbers each loadCatches() call so only the newest one renders. Without it, a
// search typed while the first (unfiltered) load is still in flight can lose to that
// slower response and show the full list instead of the search results.
let latestCatchesRequest = 0;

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

async function loadCatches() {
  const requestId = ++latestCatchesRequest;
  try {
    showLoading();
    setStatus("Loading catches...");

    const term = el.searchInput.value.trim();
    const url = term
      ? `${CATCHES_GET_URL}?search=${encodeURIComponent(term)}`
      : CATCHES_GET_URL;

    const res = await fetch(url, {
      headers: { "X-API-Key": API_KEY },
    });

    if (!res.ok) throw new Error(`GET failed: ${res.status}`);

    const data = await res.json();
    if (requestId !== latestCatchesRequest) return; // a newer load has taken over

    // Accept either [{...}] OR { catches: [...] }; filter out null-placeholder rows the API returns on no-results
    allCatches = (Array.isArray(data) ? data : (data.catches || []))
      .filter(c => c && c.catchNumber);
    catchesLoaded = true;

    if (!allCatches.length) {
      const hasTerm = !!el.searchInput.value.trim();
      el.catchesContainer.innerHTML = hasTerm
        ? `<div class="no-results-banner">
            <div class="no-results-icon">🔍</div>
            <p class="no-results-text">No catches match your search.</p>
            <p class="no-results-hint">Try a different search term or clear it to see all catches.</p>
          </div>`
        : `<div class="empty-state"><p>No catches found.</p></div>`;
      el.paginationContainer.style.display = 'none';
      setStatus("");
      hideLoading();
      return;
    }

    // A search-less fetch already pulled the complete catch set, which is
    // also the full picture of which species have catches — reuse it here
    // instead of loadSpeciesWithCatches() making a second, identical request.
    if (!term) {
      speciesWithCatches = new Set(allCatches.map(c => c.fishSpeciesName).filter(Boolean));
      buildDropdowns();
    }

    setStatus("");
    currentPage = 1;
    sessionStorage.setItem('gillbert_search', el.searchInput.value.trim());
    // If a Group filter is active but lookups haven't populated
    // groupsByAnglerId yet, hold off — loadLookups() will call applyFilters()
    // itself once it finishes (see its own guard above), avoiding a false
    // "no results" flash from filtering against an empty groupsByAnglerId.
    if (!activeFilters.group || lookupsLoaded) applyFilters();
    hideLoading();
    startBadgePoll();
  } catch (err) {
    if (requestId !== latestCatchesRequest) return; // a newer load has taken over
    console.error(err);
    setStatus("Failed to load catches ❌");
    el.catchesContainer.innerHTML = `<div class="empty-state"><p>Error loading catches.</p></div>`;
    el.paginationContainer.style.display = 'none';
    hideLoading();
  }
}

function renderPage({ keepScroll = false } = {}) {
  const totalPages = Math.ceil(filteredCatches.length / ITEMS_PER_PAGE);

  if (currentPage < 1) currentPage = 1;
  if (currentPage > totalPages) currentPage = totalPages;

  const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
  const endIndex = startIndex + ITEMS_PER_PAGE;
  const pageCatches = filteredCatches.slice(startIndex, endIndex);

  // No results — show banner and bail out
  if (!filteredCatches.length) {
    el.catchesContainer.innerHTML = `
      <div class="no-results-banner">
        <div class="no-results-icon">🔍</div>
        <p class="no-results-text">No catches match your search.</p>
        <p class="no-results-hint">Try adjusting your filters or clearing them to see all catches.</p>
      </div>`;
    el.paginationContainer.style.display = 'none';
    return;
  }

  // Render the cards in their day groups
  el.catchesContainer.innerHTML = renderCatchGroups(pageCatches, startIndex);

  // Update pagination
  el.pageInfo.textContent = `Page ${currentPage} of ${totalPages}`;
  el.prevBtn.disabled = currentPage === 1;
  el.nextBtn.disabled = currentPage === totalPages;

  // Show pagination only if there's more than one page
  el.paginationContainer.style.display = totalPages > 1 ? 'flex' : 'none';

  // Scroll to top for better UX (not when only the badges were refreshed)
  if (!keepScroll) window.scrollTo({ top: 0, behavior: 'smooth' });
}

// hasExplicitTime comes from date-format.js (shared with catch-details.js).

// ── Day groups ──────────────────────────────────────────────────────────────
// Catches arrive newest-caught first, so neighbours share a group: Today, Yesterday,
// This week (the 5 days before that), then one group per month ("October", with the
// year once it isn't this year's). Each card then shows only what its heading doesn't.
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];

function startOfDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function catchGroup(caughtWhen, now = new Date()) {
  if (!caughtWhen) return { key: 'unknown', label: 'Date unknown', recent: false };
  const d = new Date(caughtWhen);
  if (Number.isNaN(d.getTime())) return { key: 'unknown', label: 'Date unknown', recent: false };
  const daysAgo = Math.round((startOfDay(now) - startOfDay(d)) / (24 * 60 * 60 * 1000));
  if (daysAgo <= 0) return { key: 'today', label: 'Today', recent: true };
  if (daysAgo === 1) return { key: 'yesterday', label: 'Yesterday', recent: true };
  if (daysAgo < 7) return { key: 'week', label: 'This week', recent: false };
  const month = MONTH_NAMES[d.getMonth()];
  const label = d.getFullYear() === now.getFullYear() ? month : `${month} ${d.getFullYear()}`;
  return { key: `${d.getFullYear()}-${d.getMonth()}`, label, recent: false };
}

// The card's own "when": the time for Today and Yesterday ("12:37 PM", nothing when no
// time was given), the date for older groups ("Oct 28")
function cardWhen(caughtWhen, group) {
  if (!caughtWhen || group.key === 'unknown') return '';
  const d = new Date(caughtWhen);
  if (group.recent) {
    return hasExplicitTime(d) ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }) : '';
  }
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// A group can run across pages: its heading counts all of its catches (not just this page's),
// and a group carried over from the page before says "continued".
function renderCatchGroups(pageCatches, startIndex) {
  const totals = {};
  for (const c of filteredCatches) {
    const key = catchGroup(c.caughtWhen).key;
    totals[key] = (totals[key] || 0) + 1;
  }
  const before = startIndex > 0 ? catchGroup(filteredCatches[startIndex - 1].caughtWhen).key : null;

  const groups = [];
  for (const c of pageCatches) {
    const group = catchGroup(c.caughtWhen);
    let last = groups[groups.length - 1];
    if (!last || last.group.key !== group.key) groups.push(last = { group, items: [] });
    last.items.push(c);
  }
  return groups.map(({ group, items }, i) => {
    const total = totals[group.key] || items.length;
    const continued = i === 0 && group.key === before;
    return `
    <section class="catch-group">
      <h2 class="catch-group-head"><span>${escapeHtml(group.label)}${continued ? ', continued' : ''}</span><small>${total} catch${total === 1 ? '' : 'es'}</small></h2>
      <div class="catches-grid">${items.map(c => renderCatchCard(c, group)).join('')}</div>
    </section>`;
  }).join('');
}

// ── One catch: who and when on top, the fish in the middle, its extras at the bottom ──
function renderCatchCard(catchData, group) {
  const {
    catchNumber = "Unknown",
    anglerName = "Unknown",
    fishSpeciesName = "Unknown",
    length = null,
    caughtWhen = null,
    createdAt = null,
    bodyOfWaterName = null,
    catchMediaCount = 0,
    catchMediaProcessingCount = 0,
    verifiedAt = null,
    anglerId = null,
  } = catchData;

  const isRecentlyAdded = createdAt && (Date.now() - new Date(createdAt).getTime()) < 24 * 60 * 60 * 1000;
  const when = cardWhen(caughtWhen, group);
  const fish = length != null && length !== '' ? `${Number(length)}" ${fishSpeciesName}` : fishSpeciesName;
  const avatar = GillbertAvatar.html({ id: anglerId, profilePhotoReadUrl: anglerId != null ? photoByAnglerId[anglerId] : null },
    anglerName, 'catch-avatar');

  return `
    <a class="catch-card" href="./catch-details.html?catchNumber=${encodeURIComponent(catchNumber)}&from=list">
      <div class="catch-card-top">
        ${avatar}
        <b class="catch-angler">${escapeHtml(anglerName)}</b>
        ${when ? `<span class="catch-when">· ${escapeHtml(when)}</span>` : ''}
      </div>
      <div class="catch-what">${escapeHtml(fish)}${bodyOfWaterName ? ` <span>on ${escapeHtml(bodyOfWaterName)}</span>` : ''}</div>
      <div class="catch-card-foot">
        ${catchMediaCount > 0 ? `<span class="badge-media" title="${catchMediaCount} attachment${catchMediaCount === 1 ? '' : 's'}">📷${catchMediaCount > 1 ? ` ${catchMediaCount}` : ''}</span>` : ''}
        ${catchMediaProcessingCount > 0 ? `<span class="badge-media badge-media--converting" title="${catchMediaProcessingCount} still converting">⏳${catchMediaProcessingCount > 1 ? ` ${catchMediaProcessingCount}` : ''}</span>` : ''}
        ${isRecentlyAdded ? '<span class="badge-new" title="Added within the last 24 hours">New</span>' : ''}
        ${!verifiedAt ? '<span class="badge-pending" title="Not yet reviewed">Pending review</span>' : ''}
        <span class="catch-id">${escapeHtml(catchNumber)}</span>
        <em aria-hidden="true">›</em>
      </div>
    </a>
  `;
}

el.prevBtn.addEventListener("click", () => {
  currentPage--;
  renderPage();
});

el.nextBtn.addEventListener("click", () => {
  currentPage++;
  renderPage();
});

el.searchBtn.addEventListener("click", () => {
  currentPage = 1;
  loadCatches();
});

el.searchInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    currentPage = 1;
    loadCatches();
  }
});

el.searchInput.addEventListener("input", () => {
  if (el.searchInput.value.trim() === "") {
    currentPage = 1;
    loadCatches();
  }
});

// ── Lookups & Filters ──────────────────────────────────────────────────────────────────────────────
async function loadLookups() {
  try {
    const res = await fetch(LOOKUP_URL, { headers: { 'X-API-Key': API_KEY } });
    if (!res.ok) return;
    const raw = await res.json();
    const data = Array.isArray(raw) ? raw[0] : raw;
    lookups.anglers = data.anglers || [];
    lookups.species = (data.fishSpecies || []).map(s => ({ id: s.id, name: s.displayNameOverride || s.name }));
    lookups.bodiesOfWater = data.bodiesOfWater || [];
    groupsByAnglerId = Object.fromEntries(lookups.anglers.map(a => [a.id, a.groups || []]));
    photoByAnglerId = Object.fromEntries(lookups.anglers.filter(a => a.profilePhotoReadUrl).map(a => [a.id, a.profilePhotoReadUrl]));
    lookupsLoaded = true;
    buildDropdowns();
    // Only re-filter here if catches have already loaded — otherwise this would
    // run against an empty allCatches and flash a false "no results" state.
    // loadCatches() will call applyFilters() itself once it finishes.
    if (catchesLoaded) applyFilters();
  } catch (e) {
    console.error('Lookup fetch failed', e);
  }
}

async function loadSpeciesWithCatches() {
  // When there's no active search term, loadCatches() fetches the full
  // catch set itself and derives speciesWithCatches from it directly —
  // no need for a second, identical request here.
  if (!el.searchInput.value.trim()) return;
  try {
    const res = await fetch(CATCHES_GET_URL, { headers: { 'X-API-Key': API_KEY } });
    if (!res.ok) return;
    const data = await res.json();
    const catches = (Array.isArray(data) ? data : (data.catches || [])).filter(c => c && c.catchNumber);
    speciesWithCatches = new Set(catches.map(c => c.fishSpeciesName).filter(Boolean));
    buildDropdowns();
  } catch (e) {
    console.error('Failed to load species-with-catches', e);
  }
}

// Builds each dropdown's markup and click listeners once, when the lookup
// lists first arrive — the angler/species/water lists never change within a
// page session, so there's no need to redo this on every filter interaction
// (see syncDropdownSelections, called instead on each applyFilters()).
function buildDropdowns() {
  buildDropdown('angler', el.filterAnglerDropdown, lookups.anglers, 'All Anglers');
  // Until speciesWithCatches has loaded, fall back to the full roster rather than showing nothing.
  const caughtSpecies = (speciesWithCatches
    ? lookups.species.filter(s => speciesWithCatches.has(s.name))
    : lookups.species
  ).slice().sort((a, b) => a.name.localeCompare(b.name));
  buildDropdown('species', el.filterSpeciesDropdown, caughtSpecies, 'All Species');
  buildDropdown('water', el.filterWaterDropdown, lookups.bodiesOfWater, 'All Waters');
  const allGroups = Array.from(new Set(lookups.anglers.flatMap(a => a.groups || [])))
    .sort((a, b) => a.localeCompare(b))
    .map(name => ({ name }));
  buildDropdown('group', el.filterGroupDropdown, allGroups, 'All Groups');
  syncDropdownSelections();
}

function buildDropdown(filterKey, dropdownEl, items, allLabel) {
  const options = [
    { label: allLabel, value: '' },
    ...items.map(i => ({ label: i.name || String(i), value: i.name || String(i) }))
  ];
  dropdownEl.innerHTML = options.map(opt => `
    <div class="filter-option" data-filter="${filterKey}" data-value="${escapeHtml(opt.value)}">
      <span class="filter-option-check"></span>
      <span>${escapeHtml(opt.label)}</span>
    </div>
  `).join('');
  dropdownEl.querySelectorAll('.filter-option').forEach(optEl => {
    optEl.addEventListener('click', () => {
      activeFilters[filterKey] = optEl.dataset.value;
      // Manual dropdown picks only know a name, never a waterId — clear any
      // id-based filter from a catch-count link so this pick isn't silently
      // ignored by the id check in applyFilters().
      if (filterKey === 'water') activeFilters.waterId = null;
      closeDropdowns();
      applyFilters();
    });
  });
}

// Cheap per-filter-change update: just toggles which existing option is
// marked selected, no markup rebuild or listener re-attachment.
function syncDropdownSelections() {
  syncDropdownSelection(el.filterAnglerDropdown, 'angler');
  syncDropdownSelection(el.filterSpeciesDropdown, 'species');
  syncDropdownSelection(el.filterWaterDropdown, 'water');
  syncDropdownSelection(el.filterGroupDropdown, 'group');
}

function syncDropdownSelection(dropdownEl, filterKey) {
  dropdownEl.querySelectorAll('.filter-option').forEach(optEl => {
    const isSelected = optEl.dataset.value === activeFilters[filterKey];
    optEl.classList.toggle('selected', isSelected);
    optEl.querySelector('.filter-option-check').textContent = isSelected ? '✓' : '';
  });
}

function applyFilters() {
  filteredCatches = allCatches.filter(c => {
    if (activeFilters.angler && c.anglerName !== activeFilters.angler) return false;
    if (activeFilters.species && c.fishSpeciesName !== activeFilters.species) return false;
    if (activeFilters.waterId != null) {
      if (c.bodyOfWaterId !== activeFilters.waterId) return false;
    } else if (activeFilters.water && c.bodyOfWaterName !== activeFilters.water) return false;
    if (activeFilters.group && !(groupsByAnglerId[c.anglerId] || []).includes(activeFilters.group)) return false;
    if (activeFilters.gearId != null && !(c.caughtOn && c.caughtOn.gearId === activeFilters.gearId)) return false;
    if (activeFilters.pendingOnly && c.verifiedAt) return false;
    return true;
  });
  // The server sorts newest-caught first with no-date catches on top; put those last instead
  const hasDate = c => c.caughtWhen && !Number.isNaN(new Date(c.caughtWhen).getTime());
  filteredCatches = [...filteredCatches.filter(hasDate), ...filteredCatches.filter(c => !hasDate(c))];
  currentPage = 1;
  sessionStorage.setItem('gillbert_filters', JSON.stringify(activeFilters));
  updateFilterUI();
  renderPage();
}

function updateFilterUI() {
  updateChip('angler', el.filterAnglerChip, el.filterAnglerValue);
  updateChip('species', el.filterSpeciesChip, el.filterSpeciesValue);
  updateChip('water', el.filterWaterChip, el.filterWaterValue);
  updateChip('group', el.filterGroupChip, el.filterGroupValue);
  updateGearChip();
  updatePendingChip();
  syncDropdownSelections();
  const hasFilter = activeFilters.angler || activeFilters.species || activeFilters.water || activeFilters.group
    || activeFilters.gearId != null || activeFilters.pendingOnly;
  if (hasFilter && allCatches.length) {
    el.filterSummary.classList.add('visible');
    el.filterSummaryText.textContent = `🎣 Showing ${filteredCatches.length} of ${allCatches.length} catches`;
  } else {
    el.filterSummary.classList.remove('visible');
  }
}

// Caught on: shown only while a tip-up filter is on; tapping it takes the filter off
function updateGearChip() {
  const on = activeFilters.gearId != null;
  el.filterGearWrapper.hidden = !on;
  el.filterGearValue.textContent = on ? ': ' + (activeFilters.gearName || 'tip-up') : '';
}

// Toggle chip (not a dropdown picker) — label always shows a live pending count.
function updatePendingChip() {
  const pendingCount = allCatches.filter(c => !c.verifiedAt).length;
  el.filterPendingValue.textContent = `\u00a0(${pendingCount})`;   // a kept space: "Pending Review (3)"
  el.filterPendingChip.classList.toggle('active', activeFilters.pendingOnly);
}

function updateChip(filterKey, chipEl, valueEl) {
  const val = activeFilters[filterKey];
  if (val) {
    chipEl.classList.add('active');
    valueEl.textContent = ': ' + val;
  } else {
    chipEl.classList.remove('active');
    valueEl.textContent = '';
  }
}

function closeDropdowns() {
  document.querySelectorAll('.filter-chip-wrapper').forEach(w => w.classList.remove('open'));
  document.querySelectorAll('.filter-chip-dropdown').forEach(d => d.classList.remove('open'));
  document.querySelectorAll('.filter-chip').forEach(c => c.classList.remove('open'));
}

['filterAnglerChip', 'filterSpeciesChip', 'filterWaterChip', 'filterGroupChip'].forEach(chipId => {
  const chip = document.getElementById(chipId);
  const dropdownId = chipId.replace('Chip', 'Dropdown');
  const dropdown = document.getElementById(dropdownId);
  const wrapper = chip.closest('.filter-chip-wrapper');
  chip.addEventListener('click', e => {
    e.stopPropagation();
    const isOpen = wrapper.classList.contains('open');
    closeDropdowns();
    if (!isOpen) {
      wrapper.classList.add('open');
      chip.classList.add('open');
      dropdown.classList.add('open');
      // Position using fixed coords so it always floats above everything
      const rect = chip.getBoundingClientRect();
      dropdown.style.top = (rect.bottom + 6) + 'px';
      // Align left edge with chip, but clamp to viewport
      let left = rect.left;
      dropdown.style.left = '0px'; // render first to get width
      dropdown.style.visibility = 'hidden';
      requestAnimationFrame(() => {
        const dw = dropdown.offsetWidth;
        if (left + dw > window.innerWidth - 8) {
          left = window.innerWidth - dw - 8;
        }
        dropdown.style.left = Math.max(8, left) + 'px';
        dropdown.style.visibility = 'visible';
      });
    }
  });
});

document.addEventListener('click', closeDropdowns);

el.filterClearAll.addEventListener('click', () => {
  activeFilters = { angler: '', species: '', water: '', waterId: null, group: '', gearId: null, gearName: '', pendingOnly: false };
  sessionStorage.removeItem('gillbert_filters');
  applyFilters();
});

el.filterGearChip.addEventListener('click', () => {
  activeFilters.gearId = null;
  activeFilters.gearName = '';
  applyFilters();
});

el.filterPendingChip.addEventListener('click', () => {
  activeFilters.pendingOnly = !activeFilters.pendingOnly;
  applyFilters();
});

// Admin-only: reveal the "Pending Review" toggle once identity/PIN unlock resolves.
// Runs independently of the page's data loads so it never delays them.
async function setupPendingFilterGate() {
  await (window.adminIdentityCheck || Promise.resolve());
  if (isAdminUnlocked()) el.filterPendingWrapper.hidden = false;
}

// One-shot: whoever links here sets gillbert_return_to right before
// navigating; we apply it once and clear it so a later plain/default visit
// (e.g. from Home) doesn't inherit a stale destination from earlier in the
// session. Unlike gillbert_filters/gillbert_search, this isn't meant to
// persist — it describes how the user got here *this time*, not a standing
// preference.
function setupBackNavigation() {
  let returnTo = null;
  try { returnTo = JSON.parse(sessionStorage.getItem('gillbert_return_to') || 'null'); } catch (e) {}
  sessionStorage.removeItem('gillbert_return_to');

  const href = returnTo?.href || './index.html';
  const label = returnTo?.label || 'Home';

  // Home needs no link: the top bar's wordmark goes home
  GillbertTopbar.setBack(href, label);
  el.bottomBackLink.hidden = !returnTo?.href;
  el.bottomBackLink.href = href;
  el.bottomBackLink.textContent = `← Back to ${label}`;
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
    const res = await fetch(el.searchInput.value.trim() ? `${CATCHES_GET_URL}?search=${encodeURIComponent(el.searchInput.value.trim())}` : CATCHES_GET_URL, { headers: { 'X-API-Key': API_KEY } });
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
    if (changed) renderPage({ keepScroll: true });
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

window.addEventListener("DOMContentLoaded", () => {
  setupBackNavigation();

  const savedSearch = sessionStorage.getItem('gillbert_search');
  if (savedSearch) {
    el.searchInput.value = savedSearch;
  }
  const savedFilters = sessionStorage.getItem('gillbert_filters');
  if (savedFilters) {
    try { activeFilters = { ...activeFilters, ...JSON.parse(savedFilters) }; } catch (e) {}
  }
  setupPendingFilterGate();
  loadLookups();
  loadCatches();
  loadSpeciesWithCatches();
});
