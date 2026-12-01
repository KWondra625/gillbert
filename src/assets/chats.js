// Admin: Chat History (#17). Every Catch Chat and Ask Gillbert conversation, read-only.
//
// One page for the list and a chat (chats.html?key=…). On a phone it shows one or the other:
// the list, and a chat on its own page (Back returns to the list). On a wide screen it shows
// both side by side, and picking a chat swaps the right side without leaving the page. Every
// chat has its own link, so a catch can link back to the chat that logged it.
//
// The database does the reading (chat_history_list / chat_history_get, scripts/chats/01): it
// strips the workflow's wrapping, so this only shows what was said. Older messages have no
// time (times were only kept from this release on), so those just don't show one.
//
// Refresh: a button, plus an automatic one every 30 seconds while something on screen is still
// going (an open Catch Chat, an active Ask Gillbert chat), with a countdown so it's expected.
// It waits while the tab is in the background or you've scrolled up to read.
const CHATS_LIST_URL = API_BASE + 'chats/list';
const CHAT_GET_URL   = API_BASE + 'chats/get';
const STATE_IDS = ['loadingState', 'errorState', 'readyState'];
const WIDE = window.matchMedia('(min-width: 900px)');
const REFRESH_SECONDS = 30;
const LIVE = new Set(['open', 'active']);

const el = Object.fromEntries(['errorMsg', 'retryBtn', 'refreshBtn', 'refreshCountdown', 'typeFilter',
  'anglerChip', 'anglerChipValue', 'anglerDropdown', 'chatList', 'emptyState', 'chatPlaceholder', 'chatLoading', 'chatError', 'chatView',
  'chatHead', 'chatBubbles', 'chatPane'].map(id => [id, document.getElementById(id)]));

const TYPES = [['', 'All'], ['catch', '🎣 Catch Chat'], ['ask', '🤖 Ask Gillbert']];
const TYPE_NAME = { catch: 'Catch Chat', ask: 'Ask Gillbert' };
const TYPE_ICON = { catch: '🎣', ask: '🤖' };

// What Catch Chat had picked up after each reply: only these, in this order
const PICKED_FIELDS = [
  ['caught_by_raw', 'Caught by'], ['fish_species_raw', 'Species'], ['length_in_raw', 'Length', ' in'],
  ['body_of_water_raw', 'Water'], ['water_depth_ft_raw', 'Depth', ' ft'], ['date_of_catch_raw', 'Date'],
  ['time_of_catch_raw', 'Time'], ['tip_up_raw', 'Tip-up'], ['bait_raw', 'Bait'], ['notes_raw', 'Notes'],
];
// Where Catch Chat was in the conversation
const STEP_TEXT = {
  collecting_required_details: 'asking for the must-haves',
  collecting_optional_details: 'asking for extras',
  verifying_catch_details: 'checking the details',
  requesting_permission_to_log_catch: 'asking to log it',
  confirmed_ready_to_log: 'ready to log',
};

let chats = [];
let listLoaded = false;
let typeFilter = '';
let anglerFilter = '';
let currentKey = new URLSearchParams(location.search).get('key') || '';
let currentChat = null;   // { chat, messages } of the open chat
let secondsLeft = REFRESH_SECONDS;
let refreshing = false;

// ── Helpers ─────────────────────────────────────────────────────────────

const esc = chatEscape;   // chat-render.js

// n8n may wrap a single object in an array
function unwrap(raw) {
  return Array.isArray(raw) ? (raw[0] || {}) : (raw || {});
}

async function getJson(url) {
  const res = await fetch(url, { headers: { 'X-API-Key': API_KEY } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return unwrap(await res.json());
}

function chatHref(key) {
  return `./chats.html?key=${encodeURIComponent(key)}`;
}

// What a catch link carries so the catch page's Back returns to this chat
function backTo(key) {
  return `from=chats&chat=${encodeURIComponent(key)}`;
}

function catchHref(catchNumber, key) {
  return `./catch-details.html?catchNumber=${encodeURIComponent(catchNumber)}&${backTo(key)}`;
}

function toDate(iso) {
  const d = iso ? new Date(iso) : null;
  return d && !isNaN(d) ? d : null;
}

function timeText(d) {
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

// "Today 7:12 PM", "Nov 28 7:12 PM"
function whenText(iso) {
  const d = toDate(iso);
  return d ? `${formatShortDateLabel(d)} ${timeText(d)}` : 'Time not recorded';
}

function minutesText(mins) {
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

// How long a chat ran, or '' when unknown or under a minute
function durationText(c) {
  const a = toDate(c.startedAt), b = toDate(c.lastAt);
  if (!a || !b) return '';
  const mins = Math.round((b - a) / 60000);
  return mins >= 1 ? minutesText(mins) : '';
}

function agoText(iso) {
  const d = toDate(iso);
  if (!d) return '';
  const mins = Math.max(0, Math.round((Date.now() - d) / 60000));
  return mins < 1 ? 'just now' : `${minutesText(mins)} ago`;
}

function anglerName(c) {
  return c.anglerName || 'Unknown angler';
}

function stepText(step) {
  return STEP_TEXT[step] || (step ? step.replace(/_/g, ' ') : '');
}

// The list's outcome tag: [class, text]
function outcomeTag(c) {
  if (c.type === 'ask') return c.status === 'active' ? ['tag-live', '🟢 Active now'] : ['tag-ask', '🤖 Ask Gillbert'];
  if (c.status === 'logged') {
    return ['tag-logged', c.catches.length === 1 ? `✅ ${c.catches[0].catchNumber}` : `✅ ${c.catches.length} catches`];
  }
  if (c.status === 'open') return ['tag-live', '🟢 Open now'];
  if (c.status === 'ended') return ['tag-quiet', 'Ended, nothing logged'];
  return ['tag-open', 'No catch logged'];
}

// ── Layout ──────────────────────────────────────────────────────────────

function showState(id) {
  STATE_IDS.forEach(s => document.getElementById(s).classList.toggle('hidden', s !== id));
}

// Wide: both panes. Phone: the chat when one is picked, else the list.
function applyLayout() {
  const wide = WIDE.matches;
  document.body.classList.toggle('chats-wide', wide);
  document.body.classList.toggle('chats-reading', !wide && !!currentKey);
  if (window.GillbertTopbar) {
    if (!wide && currentKey) GillbertTopbar.setBack('./chats.html', 'Chat History');
    else GillbertTopbar.setBack('', '');
  }
}

function listShown() {
  return WIDE.matches || !currentKey;
}

// ── List ────────────────────────────────────────────────────────────────

function rememberFilters() {
  try { sessionStorage.setItem('gillbert_chats_filters', JSON.stringify({ typeFilter, anglerFilter })); } catch {}
}

function recallFilters() {
  try {
    const f = JSON.parse(sessionStorage.getItem('gillbert_chats_filters') || '{}');
    typeFilter = TYPES.some(([t]) => t === f.typeFilter) ? f.typeFilter : '';
    anglerFilter = typeof f.anglerFilter === 'string' ? f.anglerFilter : '';
  } catch {}
}

const anglerKey = c => (c.anglerId == null ? 'none' : String(c.anglerId));

function renderFilters() {
  const byAngler = chats.filter(c => !anglerFilter || anglerKey(c) === anglerFilter);
  el.typeFilter.innerHTML = TYPES.map(([t, label]) => {
    const n = byAngler.filter(c => !t || c.type === t).length;
    return `<button type="button" class="status-filter-btn${t === typeFilter ? ' active' : ''}" data-type="${t}">${label} (${n})</button>`;
  }).join('');

  const names = new Map();
  chats.forEach(c => names.set(anglerKey(c), anglerName(c)));
  if (anglerFilter && !names.has(anglerFilter)) anglerFilter = '';
  const options = [['', 'All Anglers'],
    ...[...names].sort((a, b) => (a[0] === 'none') - (b[0] === 'none') || a[1].localeCompare(b[1]))];
  el.anglerDropdown.innerHTML = options.map(([k, name]) => `
    <div class="filter-option${k === anglerFilter ? ' selected' : ''}" role="option" data-value="${esc(k)}">
      <span class="filter-option-check">${k === anglerFilter ? '✓' : ''}</span><span>${esc(name)}</span>
    </div>`).join('');
  el.anglerChip.classList.toggle('active', !!anglerFilter);
  el.anglerChipValue.textContent = anglerFilter ? `: ${names.get(anglerFilter)}` : '';
}

// The angler picker opens like the Catches page's: a menu floating under the chip
function closeAnglerMenu() {
  el.anglerDropdown.classList.remove('open');
  el.anglerChip.classList.remove('open');
}

function openAnglerMenu() {
  const rect = el.anglerChip.getBoundingClientRect();
  el.anglerDropdown.style.top = `${rect.bottom + 6}px`;
  el.anglerDropdown.classList.add('open');
  el.anglerChip.classList.add('open');
  // Under the chip, kept on screen however wide the longest name makes it
  const width = el.anglerDropdown.offsetWidth;
  el.anglerDropdown.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
}

function renderList() {
  const rows = chats.filter(c => (!typeFilter || c.type === typeFilter) && (!anglerFilter || anglerKey(c) === anglerFilter));
  el.emptyState.textContent = 'No chats match.';
  el.emptyState.classList.toggle('hidden', rows.length > 0);
  el.chatList.innerHTML = rows.map(c => {
    const [cls, tag] = outcomeTag(c);
    const meta = [`${TYPE_ICON[c.type]} ${TYPE_NAME[c.type]}`, whenText(c.startedAt), durationText(c),
      `${c.messages} message${c.messages === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
    return `<a class="chat-item chat-item--${c.type}${c.key === currentKey ? ' current' : ''}" href="${esc(chatHref(c.key))}" data-key="${esc(c.key)}">
        <span class="chat-item-top"><span class="chat-item-who">${esc(anglerName(c))}</span><span class="tag ${cls}">${esc(tag)}</span></span>
        <span class="chat-item-meta">${esc(meta)}</span>
        ${c.first ? `<span class="chat-item-first">“${esc(c.first)}”</span>` : ''}
      </a>`;
  }).join('');
}

async function loadList() {
  const data = await getJson(CHATS_LIST_URL);
  if (data.success === false) throw new Error(data.message || 'list failed');
  chats = Array.isArray(data.chats) ? data.chats : [];
  listLoaded = true;
  renderFilters();
  renderList();
}

// ── One chat ────────────────────────────────────────────────────────────

function showChatPart(id) {
  ['chatPlaceholder', 'chatLoading', 'chatError', 'chatView'].forEach(p => el[p].classList.toggle('hidden', p !== id));
}

function headWhen(c) {
  const a = toDate(c.startedAt), b = toDate(c.lastAt);
  if (!a) return 'Time not recorded';
  const sameYear = a.getFullYear() === new Date().getFullYear();
  const day = a.toLocaleDateString('en-US', sameYear
    ? { weekday: 'short', month: 'short', day: 'numeric' }
    : { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  if (!b || b - a < 60000) return `${day} · ${timeText(a)}`;
  return a.toDateString() === b.toDateString()
    ? `${day} · ${timeText(a)} – ${timeText(b)}`
    : `${day} ${timeText(a)} – ${b.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${timeText(b)}`;
}

function outcomeHtml(c) {
  if (c.type === 'ask') {
    return c.status === 'active'
      ? `<p class="outcome outcome--live"><span class="live-dot" aria-hidden="true"></span>Active now · last message ${esc(agoText(c.lastAt))}</p>` : '';
  }
  if (c.status === 'logged') {
    const links = c.catches.map(k => `<a class="outcome-catch" href="${esc(catchHref(k.catchNumber, c.key))}">✅ ${c.catches.length === 1 ? 'Logged as ' : ''}${esc(k.catchNumber)} →</a>`).join('');
    return `<div class="outcome outcome--logged">${c.catches.length > 1 ? `<span>Logged ${c.catches.length} catches:</span>` : ''}${links}</div>`;
  }
  if (c.status === 'open') {
    return `<p class="outcome outcome--live"><span class="live-dot" aria-hidden="true"></span>Open now · last message ${esc(agoText(c.lastAt))} · no catch logged yet</p>`;
  }
  if (c.status === 'ended') return `<p class="outcome outcome--quiet">No catch logged · the chat ended</p>`;
  const step = stepText(c.step);
  return `<p class="outcome outcome--open">No catch logged · left open${step ? ` while Gillbert was ${esc(step)}` : ''}</p>`;
}

function pickedHtml(m) {
  const p = m.picked;
  if (!p || typeof p !== 'object') return '';
  const rows = PICKED_FIELDS
    .filter(([k]) => p[k] !== null && p[k] !== undefined && String(p[k]).trim() !== '')
    .map(([k, label, unit]) => `<dt>${label}</dt><dd>${esc(p[k])}${unit && /^[\d.]+$/.test(String(p[k])) ? unit : ''}</dd>`);
  const step = stepText(m.step);
  if (!rows.length && !step) return '';
  return `<details class="picked"><summary>What Gillbert picked up</summary>
      ${rows.length ? `<dl>${rows.join('')}</dl>` : '<p>Nothing yet.</p>'}
      ${step ? `<p class="picked-step">Where it stood: ${esc(step)}</p>` : ''}
    </details>`;
}

function bubbleHtml(m, c) {
  const mine = m.role === 'angler';
  // The same rendering as the live chat pages (chat-render.js)
  const body = mine ? renderChatPlainText(m.text, backTo(c.key))
    : c.type === 'ask' ? renderAskReply(m.text, backTo(c.key))
    : renderCatchChatReply(m.text, backTo(c.key));
  const at = toDate(m.at);
  return `<div class="bubble-row bubble-row--${mine ? 'angler' : 'gillbert'}">
      <div class="bubble${!mine && c.type === 'ask' ? ' bubble--md' : ''}">${body}</div>
      ${at ? `<span class="bubble-time">${esc(timeText(at))}</span>` : ''}
      ${mine ? '' : pickedHtml(m)}
    </div>`;
}

function renderChat() {
  const { chat: c, messages } = currentChat;
  // A refresh redraws the bubbles: keep any "What Gillbert picked up" that was open, open
  const open = new Set([...el.chatBubbles.querySelectorAll('.bubble-row')]
    .map((row, i) => (row.querySelector('details.picked[open]') ? i : -1)).filter(i => i >= 0));
  el.chatHead.innerHTML = `
    <h2 class="chat-title">${esc(anglerName(c))} · ${TYPE_ICON[c.type]} ${TYPE_NAME[c.type]}</h2>
    <p class="chat-sub">${esc(headWhen(c))} · ${c.messages} message${c.messages === 1 ? '' : 's'}</p>
    ${outcomeHtml(c)}`;
  el.chatBubbles.innerHTML = messages.length
    ? messages.map(m => bubbleHtml(m, c)).join('')
    : '<p class="chat-empty">No messages.</p>';
  el.chatBubbles.querySelectorAll('.bubble-row').forEach((row, i) => {
    const d = row.querySelector('details.picked');
    if (d && open.has(i)) d.open = true;
  });
  showChatPart('chatView');
}

// The scrolling box the chat sits in: its own pane on wide screens, the page on phones
function readerAtBottom() {
  if (WIDE.matches) return el.chatPane.scrollTop + el.chatPane.clientHeight >= el.chatPane.scrollHeight - 80;
  return window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 80;
}

function scrollReader(toBottom) {
  if (WIDE.matches) el.chatPane.scrollTop = toBottom ? el.chatPane.scrollHeight : 0;
  else if (toBottom) window.scrollTo(0, document.documentElement.scrollHeight);
}

// quiet: a refresh (keeps the chat on screen and where you were reading)
async function loadChat(quiet) {
  if (!currentKey) { currentChat = null; showChatPart('chatPlaceholder'); return; }
  const key = currentKey;
  const wasAtBottom = quiet && readerAtBottom();
  if (!quiet) showChatPart('chatLoading');
  let data;
  try {
    data = await getJson(`${CHAT_GET_URL}?key=${encodeURIComponent(key)}`);
  } catch (err) {
    if (key !== currentKey) return;                     // another chat was picked meanwhile
    if (quiet) throw err;
    console.error('Failed to load chat:', err);
    el.chatError.textContent = 'Unable to load this chat. Please check your connection and try again.';
    showChatPart('chatError');
    return;
  }
  if (key !== currentKey) return;                       // another chat was picked meanwhile
  if (data.success === false || !data.chat) {
    currentChat = null;
    el.chatError.textContent = data.message || "That chat wasn't found.";
    showChatPart('chatError');
    return;
  }
  currentChat = { chat: data.chat, messages: Array.isArray(data.messages) ? data.messages : [] };
  renderChat();
  if (!quiet) scrollReader(LIVE.has(data.chat.status));   // a live chat opens at its newest message
  else if (wasAtBottom) scrollReader(true);
}

// Wide screens: pick a chat without leaving the page (the address still changes, so it can be
// shared, and Back works). Phones follow the link to the chat's own page.
function openChat(key, push) {
  currentKey = key;
  currentChat = null;   // so nothing is judged by the previous chat while this one loads
  if (push) history.pushState({ key }, '', key ? chatHref(key) : './chats.html');
  applyLayout();
  el.chatList.querySelectorAll('.chat-item').forEach(a => a.classList.toggle('current', a.dataset.key === key));
  secondsLeft = REFRESH_SECONDS;
  if (listShown() && !listLoaded) ensureList();
  loadChat(false);
}

// The phone view of a chat loads no list; it's needed once the list shows (Back, or a wider screen)
async function ensureList() {
  recallFilters();
  try {
    await loadList();
  } catch (err) {
    console.error('Failed to load chats:', err);
    el.emptyState.textContent = 'Unable to load chats. Tap Refresh to try again.';
    el.emptyState.classList.remove('hidden');
  }
}

// ── Refresh ─────────────────────────────────────────────────────────────

// Something on screen is still going
function isLive() {
  if (chatIsLive()) return true;
  return listShown() && chats.some(c => LIVE.has(c.status));
}

// The open chat is still going (only then does a refresh reload it, or wait while you read it)
function chatIsLive() {
  return !!currentKey && !!currentChat && LIVE.has(currentChat.chat.status);
}

function readingPaused() {
  return chatIsLive() && !readerAtBottom();
}

// manual: the Refresh button, which reloads the open chat too, live or not
async function refresh(manual) {
  if (refreshing) return;
  refreshing = true;
  el.refreshBtn.disabled = true;
  try {
    if (listShown()) await loadList();
    if (currentKey && (manual === true || chatIsLive())) await loadChat(true);
    el.refreshCountdown.classList.remove('refresh-failed');
    el.refreshCountdown.textContent = '';
  } catch (err) {
    console.error('Refresh failed:', err);
    el.refreshCountdown.textContent = "Couldn't refresh. Trying again shortly.";
    el.refreshCountdown.classList.add('refresh-failed');
  } finally {
    refreshing = false;
    el.refreshBtn.disabled = false;
    secondsLeft = REFRESH_SECONDS;
  }
}

function tick() {
  if (refreshing || document.hidden) return;
  if (!isLive()) {
    secondsLeft = REFRESH_SECONDS;
    if (!el.refreshCountdown.classList.contains('refresh-failed')) el.refreshCountdown.textContent = '';
    return;
  }
  if (readingPaused()) {
    el.refreshCountdown.textContent = 'Auto-refresh paused while you read';
    return;
  }
  secondsLeft -= 1;
  if (secondsLeft <= 0) { refresh(); return; }
  // A failed refresh keeps saying so until the next try
  if (!el.refreshCountdown.classList.contains('refresh-failed')) {
    el.refreshCountdown.textContent = `Auto-refresh in ${secondsLeft}s`;
  }
}

// ── Start ───────────────────────────────────────────────────────────────

async function load() {
  showState('loadingState');
  await window.adminIdentityCheck;
  if (!isAdminUnlocked()) {
    el.errorMsg.textContent = "You don't have permission to access this page.";
    el.retryBtn.classList.add('hidden');
    showState('errorState');
    return;
  }
  applyLayout();
  try {
    if (listShown()) {
      recallFilters();
      await loadList();
    }
    showState('readyState');
  } catch (err) {
    console.error('Failed to load chats:', err);
    el.errorMsg.textContent = 'Unable to load chats. Please check your connection and try again.';
    el.retryBtn.classList.remove('hidden');
    showState('errorState');
    return;
  }
  await loadChat(false);
  setInterval(tick, 1000);
}

el.retryBtn.addEventListener('click', load);
el.refreshBtn.addEventListener('click', () => refresh(true));

el.typeFilter.addEventListener('click', e => {
  const b = e.target.closest('.status-filter-btn');
  if (!b) return;
  typeFilter = b.dataset.type;
  rememberFilters();
  renderFilters();
  renderList();
});

el.anglerChip.addEventListener('click', e => {
  e.stopPropagation();
  if (el.anglerDropdown.classList.contains('open')) closeAnglerMenu();
  else openAnglerMenu();
});

el.anglerDropdown.addEventListener('click', e => {
  const opt = e.target.closest('.filter-option');
  if (!opt) return;
  e.stopPropagation();
  anglerFilter = opt.dataset.value;
  closeAnglerMenu();
  rememberFilters();
  renderFilters();
  renderList();
});

document.addEventListener('click', closeAnglerMenu);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAnglerMenu(); });
window.addEventListener('resize', closeAnglerMenu);
// It floats in place, so a scroll would leave it behind: close it instead
document.getElementById('listPane').addEventListener('scroll', closeAnglerMenu);
window.addEventListener('scroll', closeAnglerMenu, { passive: true });

el.chatList.addEventListener('click', e => {
  const a = e.target.closest('.chat-item');
  if (!a || !WIDE.matches || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  if (a.dataset.key !== currentKey) openChat(a.dataset.key, true);
});

window.addEventListener('popstate', () => {
  const key = new URLSearchParams(location.search).get('key') || '';
  if (key !== currentKey) openChat(key, false);
});

// Turning a tablet or resizing across the line: the phone view of a chat has no list loaded yet
WIDE.addEventListener('change', () => {
  applyLayout();
  if (listShown() && !listLoaded) ensureList();
});

load();
