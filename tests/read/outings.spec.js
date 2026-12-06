// Layer 1, read-only: outings (the home page's "Today on the ice" card, the outing page and the
// Outings page). Every outing call is answered here in the browser, so nothing is written; the saves
// are checked by what the page sends. The database rules behind them (who may undo what, the
// score) are tested on Staging by scripts/outings/02_check_outings.sql and write/18-outings.
const { test, expect, unlockAdmin } = require('../support/fixtures');

const ME = 'kurt@example.test';
const ANGLERS = [
  { id: 1, name: 'Kurt W', loginEmails: [ME] },
  { id: 2, name: 'Brian K', loginEmails: [] },
  { id: 3, name: 'Korey S', loginEmails: [] },
  { id: 4, name: 'Matt E', loginEmails: [] },
];
const LAKES = [{ id: 1, name: 'Pine Lake' }, { id: 5, name: 'Grass Lake' }];

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// Today at a local clock time, as the database would send it
const at = (h, m) => { const d = new Date(); d.setHours(h, m, 0, 0); return d.toISOString(); };

function outing(overrides = {}) {
  return {
    lakeId: 1, lakeName: 'Pine Lake', date: localToday(), today: true, exists: true, id: 40, tracked: true,
    iceInches: 14, startedAt: at(6, 40), firstAt: at(6, 40), lastAt: at(9, 42),
    milestones: [
      { key: 'shackUp', at: at(6, 40), byId: 1, byName: 'Kurt W' },
      { key: 'linesIn', at: null, byId: null, byName: null },
      { key: 'lastLineOut', at: null, byId: null, byName: null },
    ],
    score: { fish: 2, misses: 2, flags: 4 },
    unassignedMisses: 1,
    crew: [
      { anglerId: 2, name: 'Brian K', fish: 1, misses: 0, flags: 1, added: false, addedById: null },
      { anglerId: 1, name: 'Kurt W', fish: 1, misses: 0, flags: 1, added: true, addedById: 1 },
      { anglerId: 3, name: 'Korey S', fish: 0, misses: 1, flags: 1, added: false, addedById: null },
      { anglerId: 4, name: 'Matt E', fish: 0, misses: 0, flags: 0, added: true, addedById: 1 },
    ],
    catches: [
      { id: 157, catchNumber: 'Catch 26-157', at: at(7, 31), anglerId: 1, anglerName: 'Kurt W', species: 'Northern Pike',
        length: 18, tipUp: 'KW 24-01', bait: 'Sucker (medium)', photos: 1,
        thumbnailUrl: 'https://example.test/t157.jpg', photoUrl: 'https://example.test/p157.jpg' },
      { id: 158, catchNumber: 'Catch 26-158', at: at(8, 55), anglerId: 2, anglerName: 'Brian K', species: 'Northern Pike',
        length: 21, tipUp: null, bait: null, photos: 0, thumbnailUrl: null, photoUrl: null },
    ],
    flags: [
      { id: 501, at: at(9, 42), anglerId: 3, anglerName: 'Korey S', gearId: 8, tipUp: 'KW 24-02', loggedById: 3, loggedByName: 'Korey S' },
      { id: 502, at: at(9, 50), anglerId: null, anglerName: null, gearId: null, tipUp: null, loggedById: 1, loggedByName: 'Kurt W' },
    ],
    logbook: [
      { id: 70, anglerId: 2, anglerName: 'Brian K', text: 'Two on the drop-off.', at: at(9, 0), edited: false },
      { id: 71, anglerId: 1, anglerName: 'Kurt W', text: 'Slow morning.', at: at(9, 5), edited: false },
    ],
    ...overrides,
  };
}

// Answers the outing endpoints and the angler/lake list. Each save's body goes in state.saves;
// state.reply(body) decides the answer (default: success with state.after or the same outing).
async function mockOutings(page, state = {}) {
  state.saves = [];
  state.lists = [];
  // The made-up photo: a tiny image, so nothing goes out to fetch it
  await page.route('https://example.test/**', route => route.fulfill({ contentType: 'image/gif',
    body: Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64') }));
  await page.route(url => url.pathname.endsWith('/gillbert/get-lookup-data'), route =>
    route.fulfill({ json: { anglers: ANGLERS, fishSpecies: [], bodiesOfWater: LAKES } }));
  await page.route(url => url.pathname.endsWith('/gillbert/gear/get'), route =>
    route.fulfill({ json: { tipUps: [
      { id: 7, name: 'KW 24-01', ownerAnglerId: 1, status: 'Active' },
      { id: 8, name: 'KW 24-02', ownerAnglerId: 1, status: 'Active' },
      { id: 9, name: 'XX 20-01', ownerAnglerId: 99, status: 'Active' },
    ], options: {}, history: null } }));
  await page.route(url => url.pathname.endsWith('/gillbert/outings/get'), route => {
    const q = new URL(route.request().url()).searchParams;
    const o = state.outing === undefined ? outing() : state.outing;
    if (q.get('lakeId')) return route.fulfill({ json: { success: true, outing: o } });
    return route.fulfill({ json: { success: true, date: localToday(), today: true,
      outings: o ? [{ lakeId: o.lakeId, lakeName: o.lakeName }] : [], outing: o } });
  });
  await page.route(url => url.pathname.endsWith('/gillbert/outings/list'), route => {
    const q = new URL(route.request().url()).searchParams;
    state.lists.push({ from: q.get('from'), to: q.get('to') });
    return route.fulfill({ json: state.list || LIST });
  });
  await page.route(url => url.pathname.endsWith('/gillbert/outings/save'), route => {
    const body = route.request().postDataJSON();
    state.saves.push(body);
    return route.fulfill({ json: state.reply ? state.reply(body) : { success: true, id: 503, outing: state.after || outing() } });
  });
  return state;
}

const LIST = {
  success: true,
  totals: { outings: 3, lakes: 2, fish: 5, misses: 8, flags: 13, trackedOutings: 2, trackedFish: 3, trackedFlags: 11 },
  anglers: [
    { anglerId: 2, name: 'Brian K', fish: 3, misses: 2, flags: 5, outings: 2, trackedOutings: 2, trackedFish: 3, trackedFlags: 5 },
    { anglerId: 1, name: 'Kurt W', fish: 2, misses: 3, flags: 5, outings: 3, trackedOutings: 2, trackedFish: 0, trackedFlags: 3 },
    { anglerId: 3, name: 'Korey S', fish: 1, misses: 0, flags: 1, outings: 1, trackedOutings: 0, trackedFish: 0, trackedFlags: 0 },
  ],
  outings: [
    { lakeId: 1, lakeName: 'Pine Lake', date: '2026-12-13', id: 40, tracked: true, fish: 3, misses: 5, flags: 8,
      crew: ['Brian K', 'Kurt W'], firstAt: '2026-12-13T12:40:00Z', lastAt: '2026-12-13T21:10:00Z',
      biggest: { length: 24, species: 'Walleye', anglerName: 'Brian K', catchNumber: 'Catch 26-161' }, firstLine: null, lines: 3 },
    { lakeId: 5, lakeName: 'Grass Lake', date: '2026-12-06', id: 41, tracked: true, fish: 0, misses: 3, flags: 3,
      crew: ['Matt E'], firstAt: '2026-12-06T14:00:00Z', lastAt: '2026-12-06T17:45:00Z',
      biggest: null, firstLine: { text: 'Flags all morning, nothing stuck.', anglerName: 'Matt E' }, lines: 1 },
    // A day from before the Logbook: catches only, so no score
    { lakeId: 1, lakeName: 'Pine Lake', date: '2025-01-10', id: null, tracked: false, fish: 2, misses: 0, flags: 2,
      crew: ['Kurt W', 'Korey S'], firstAt: '2025-01-10T15:00:00Z', lastAt: '2025-01-10T18:00:00Z',
      biggest: { length: 20, species: 'Walleye', anglerName: 'Kurt W', catchNumber: 'Catch 25-012' }, firstLine: null, lines: 0 },
  ],
};

test.describe('Today on the ice (home page)', () => {
  test.use({ identityEmail: ME });

  test('no outing today: the card stays hidden', async ({ page }) => {
    await mockOutings(page, { outing: null });
    await page.goto('index.html');
    await expect(page.locator('.hero')).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page.locator('#todayOuting')).toBeHidden();
    // The floating button: short, with the orange tip-up flag at the end
    await expect(page.locator('#outingPill')).toContainText('Heading out?');
    await expect(page.locator('#outingPill img.ot-flag-ico')).toBeVisible();
  });

  test('an outing today: lake, score, crew, milestones and the latest three things', async ({ page }) => {
    await mockOutings(page);
    await page.goto('index.html');
    const card = page.locator('#todayOuting');
    await expect(card).toBeVisible();
    await expect(card.locator('h2')).toContainText('Pine Lake');
    await expect(card.locator('.ot-score')).toContainText('2🐟on4');
    await expect(card.locator('.ot-pct')).toHaveText('50%');
    await expect(card.locator('.ot-who li')).toHaveText(['Brian K', 'Kurt W', 'Korey S', 'Matt E']);
    await expect(card.locator('.ot-miles li')).toHaveCount(3);
    await expect(card.locator('.ot-miles li').nth(0)).toContainText('✓');
    await expect(card.locator('[data-mile="linesIn"]')).toHaveText('Now');
    await expect(card.locator('.ot-tl li')).toHaveCount(3);
    await expect(card.locator('.ot-tl li').first()).toContainText('Flag, no fish');   // newest first
    await expect(card.locator('.ot-open')).toHaveAttribute('href', `./outing.html?lakeId=1&date=${localToday()}`);
    await expect(card.locator('.ot-open')).toHaveText("See what's happening ›");
    await expect(page.locator('#outingRefresh')).toContainText(/Updates in \d+s/);
  });

  test('Flag, no fish: counts it at once as mine, then the sheet changes whose and which tip-up, or undoes it', async ({ page }) => {
    const state = await mockOutings(page);
    const flagged = outing();
    flagged.flags = [...flagged.flags, { id: 503, at: at(10, 14), anglerId: 1, anglerName: 'Kurt W', gearId: null, tipUp: null, loggedById: 1, loggedByName: 'Kurt W' }];
    state.after = flagged;
    await page.goto('index.html');
    await page.locator('#todayOuting [data-flag]').click();
    await expect.poll(() => state.saves.length).toBe(1);
    expect(state.saves[0]).toMatchObject({ action: 'flag', lakeId: 1, date: localToday(), byAnglerId: 1, anglerId: 1 });
    await expect(page.locator('#gbToast')).toContainText('Flag logged · 10:14');
    const sheet = page.locator('#otFlagSheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('.ot-sheet-head')).toContainText('Flag logged');
    // The crew first, me first of all; my tip-ups first, the rest under More…
    await expect(sheet.locator('[data-angler]').first()).toHaveText('Me (Kurt W)');
    await sheet.locator('[data-angler="3"]').click();
    await expect.poll(() => state.saves.length).toBe(2);
    expect(state.saves[1]).toMatchObject({ action: 'flag-edit', flagId: 503, anglerId: 3, gearId: null });
    await sheet.locator('[data-gear="8"]').click();
    await expect.poll(() => state.saves.length).toBe(3);
    expect(state.saves[2]).toMatchObject({ action: 'flag-edit', flagId: 503, anglerId: 3, gearId: 8 });
    await sheet.locator('[data-undo]').click();
    await expect.poll(() => state.saves.length).toBe(4);
    expect(state.saves[3]).toMatchObject({ action: 'unflag', flagId: 503 });
    await expect(sheet).toBeHidden();
  });

  test('a milestone Now button saves that milestone', async ({ page }) => {
    const state = await mockOutings(page);
    await page.goto('index.html');
    await page.locator('#todayOuting [data-mile="linesIn"]').click();
    await expect.poll(() => state.saves.length).toBe(1);
    expect(state.saves[0]).toMatchObject({ action: 'milestone', key: 'linesIn', byAnglerId: 1 });
    expect(state.saves[0].time).toBeUndefined();
  });

  test('a refused save shows its message on the card', async ({ page }) => {
    await mockOutings(page, { reply: () => ({ success: false, message: 'That lake is marked inactive.' }) });
    await page.goto('index.html');
    await page.locator('#todayOuting [data-mile="linesIn"]').click();
    await expect(page.locator('#todayOutingMsg')).toHaveText('That lake is marked inactive.');
  });
});

test.describe('The outing page', () => {
  test.use({ identityEmail: ME });

  test('title, times and ice; the crew with scores; the day in order; photos; the logbook', async ({ page }) => {
    await mockOutings(page);
    await page.goto(`outing.html?lakeId=1&date=${localToday()}`);
    await expect(page.locator('#outingTitle')).toContainText('Pine Lake');
    await expect(page.locator('#outingSub')).toContainText('14" of ice');
    const crew = page.locator('#crewList li');
    await expect(crew.nth(0)).toContainText('Crew');
    await expect(crew.nth(0)).toContainText('2 🐟 on 4');
    await expect(crew.nth(1)).toContainText('Brian K');
    await expect(crew.nth(1)).toContainText('1 on 1');
    await expect(crew.nth(1)).not.toContainText('🐟');   // the angler rows stay plain
    await expect(crew.filter({ hasText: 'Matt E' })).toContainText('was out');
    await expect(crew.filter({ hasText: 'not marked' })).toContainText('1');
    const day = page.locator('#timeline li');
    await expect(day).toHaveCount(5);
    await expect(day.nth(0)).toContainText('Shack up');
    await expect(day.nth(1)).toContainText('18" Northern Pike');
    await expect(day.nth(1).locator('a')).toHaveAttribute('href', /catch-details\.html\?catchNumber=Catch%2026-157&from=outing&lakeId=1&date=/);
    await expect(day.nth(3)).toContainText('Korey S · KW 24-02');
    await expect(day.nth(4)).toContainText('Whose? Not marked');
    await expect(day.nth(4).locator('.ot-ic img.ot-flag-ico')).toHaveAttribute('src', './assets/tipup-icon.svg');
    await expect(page.locator('#photos img')).toHaveCount(1);
    await expect(page.locator('#logbook .ot-entry')).toHaveCount(2);
    // On today's outing: the big flag button and catch link; milestones say Now
    await expect(page.locator('[data-flag]')).toHaveText('Flag, no fish');
    await expect(page.locator('[data-flag] img.ot-flag-ico')).toBeVisible();
    await expect(page.locator('#milestones [data-mile="linesIn"]')).toHaveText('Now');
  });

  test('only my own flags, lines and times offer changes; I can take off only who I added and who has nothing logged', async ({ page }) => {
    await mockOutings(page);
    await page.goto(`outing.html?lakeId=1&date=${localToday()}`);
    await expect(page.locator('[data-flag-edit]')).toHaveCount(1);              // 502 is mine, 501 is Korey's
    await expect(page.locator('[data-flag-edit="502"]')).toHaveCount(1);
    await expect(page.locator('[data-note-edit]')).toHaveCount(1);
    await expect(page.locator('[data-note-edit="71"]')).toHaveCount(1);
    await expect(page.locator('[data-mile-edit="shackUp"]')).toHaveCount(1);    // I set it
    await expect(page.locator('[data-remove]')).toHaveCount(1);                 // Matt (added by me, nothing logged)
    await expect(page.locator('[data-remove="4"]')).toHaveCount(1);
  });

  test('an admin can change anyone\'s', async ({ page }) => {
    await unlockAdmin(page);
    const state = await mockOutings(page);
    await page.goto(`outing.html?lakeId=1&date=${localToday()}`);
    await expect(page.locator('[data-flag-edit]')).toHaveCount(2);
    await expect(page.locator('[data-note-edit]')).toHaveCount(2);
    await page.locator('#milestones [data-mile="linesIn"]').click();
    await expect.poll(() => state.saves.length).toBe(1);
    expect(state.saves[0].admin).toBe(true);
  });

  test('add someone who was out, and add a logbook line', async ({ page }) => {
    const state = await mockOutings(page);
    await page.goto(`outing.html?lakeId=1&date=${localToday()}`);
    await page.locator('#addCrewBtn').click();
    // Everyone is on the crew already in this outing
    await expect(page.locator('#otCrewSheet')).toContainText('Everyone is on the crew.');
    await page.locator('#otCrewSheet [data-cancel]').click();
    await page.locator('#writeText').fill('  North flags lit up after lunch.  ');
    await page.locator('#writeBtn').click();
    await expect.poll(() => state.saves.length).toBe(1);
    expect(state.saves[0]).toMatchObject({ action: 'note-add', text: 'North flags lit up after lunch.', byAnglerId: 1 });
    await expect(page.locator('#writeText')).toHaveValue('');
  });

  test('a past day with scoring on: no flag or time buttons for anyone but an admin', async ({ page }) => {
    const past = outing({ date: '2026-12-06', today: false });
    await mockOutings(page, { outing: past });
    await page.goto('outing.html?lakeId=1&date=2026-12-06');
    await expect(page.locator('#scoreBox .ot-score')).toContainText('2🐟on4');
    await expect(page.locator('[data-flag]')).toHaveCount(0);
    await expect(page.locator('[data-keep]')).toHaveCount(0);
    await expect(page.locator('#milestones [data-mile]')).toHaveCount(0);
    await expect(page.locator('#milestones')).toContainText('Shack up');      // a set time still shows
    await expect(page.locator('#writeForm')).toBeVisible();                    // the logbook stays open
    await expect(page.locator('#addCrewBtn')).toBeVisible();
  });

  test('a past day, admin: "Add missed flags" takes a count, or one flag with a time', async ({ page }) => {
    await unlockAdmin(page);
    const past = outing({ date: '2026-12-06', today: false });
    const state = await mockOutings(page, { outing: past, after: past });
    await page.goto('outing.html?lakeId=1&date=2026-12-06');
    await expect(page.locator('[data-flag]')).toHaveText('Add missed flags');
    await expect(page.locator('#milestones [data-mile="linesIn"]')).toHaveText('Set time');
    await page.locator('[data-flag]').click();
    await page.locator('#otCount').fill('3');
    await page.locator('#otTime').fill('13:20');
    await page.locator('#otFlagsSheet [data-ok]').click();
    await expect(page.locator('#otFlagsSheet')).toContainText('can\'t share a time');
    await page.locator('#otTime').fill('');
    await page.locator('#otFlagsSheet [data-ok]').click();
    await expect.poll(() => state.saves.length).toBe(1);
    expect(state.saves[0]).toMatchObject({ action: 'flag', date: '2026-12-06', count: 3, admin: true });
    expect(state.saves[0].time).toBeUndefined();
    await page.locator('[data-flag]').click();
    await page.locator('#otTime').fill('13:20');
    await page.locator('#otFlagsSheet [data-ok]').click();
    await expect.poll(() => state.saves.length).toBe(2);
    expect(state.saves[1]).toMatchObject({ action: 'flag', time: '13:20' });
  });

  test('flags without a time sit on one line at the end of the day', async ({ page }) => {
    await unlockAdmin(page);
    const base = outing({ date: '2026-12-06', today: false });
    const untimed = [503, 504].map(id => ({ id, at: null, anglerId: null, anglerName: null, gearId: null, tipUp: null,
      loggedById: 1, loggedByName: 'Kurt W' }));
    await mockOutings(page, { outing: { ...base, flags: [...base.flags, ...untimed] } });
    await page.goto('outing.html?lakeId=1&date=2026-12-06');
    const last = page.locator('#timeline li').last();
    await expect(last).toContainText('2 flags, no fish');
    await expect(last).toContainText('Time not logged');
    await last.locator('[data-flag-edit="504"]').click();
    await expect(page.locator('#otFlagSheet')).toContainText('time not logged');
    await expect(page.locator('#otFlagTime')).toHaveValue('');
  });

  test('whoever started it can delete it while nothing else is on it; an admin any time', async ({ page }) => {
    const mine = outing({ createdById: 1, flags: [], logbook: [], catches: [], milestones: null, iceInches: null,
      score: { fish: 0, misses: 0, flags: 0 }, unassignedMisses: 0,
      crew: [{ anglerId: 1, name: 'Kurt W', fish: 0, misses: 0, flags: 0, added: true, addedById: 1 }] });
    const state = await mockOutings(page, { outing: mine });
    await page.goto(`outing.html?lakeId=1&date=${localToday()}`);
    await expect(page.locator('#deleteBtn')).toHaveText('Started this by mistake? Delete it');
    await page.locator('#deleteBtn').click();
    await page.locator('#otConfirmSheet [data-ok]').click();
    await expect.poll(() => state.saves.length).toBe(1);
    expect(state.saves[0]).toMatchObject({ action: 'delete', lakeId: 1, byAnglerId: 1 });
    await expect(page).toHaveURL(/outings\.html$/);
    await expect(page.locator('#gbToast')).toContainText('Outing deleted: Pine Lake');
  });

  test('not mine, or something on it: no delete unless admin', async ({ page }) => {
    await mockOutings(page, { outing: outing({ createdById: 1 }) });   // flags, catches and lines on it
    await page.goto(`outing.html?lakeId=1&date=${localToday()}`);
    await expect(page.locator('#outingTitle')).toContainText('Pine Lake');
    await expect(page.locator('#deleteBox')).toBeHidden();
  });

  test('an admin delete says the catches stay', async ({ page }) => {
    await unlockAdmin(page);
    await mockOutings(page, { outing: outing({ createdById: 2 }) });
    await page.goto(`outing.html?lakeId=1&date=${localToday()}`);
    await expect(page.locator('#deleteBtn')).toHaveText('🗑️ Delete this outing');
    await page.locator('#deleteBtn').click();
    await expect(page.locator('#otConfirmSheet')).toContainText('Its 2 catches stay');
  });

  test('today: a visible countdown to the next refresh, and Refresh now; a past day has none', async ({ page }) => {
    let gets = 0;
    await mockOutings(page);
    await page.route(u => u.pathname.endsWith('/gillbert/outings/get'), route => { gets += 1; return route.fallback(); });
    await page.goto(`outing.html?lakeId=1&date=${localToday()}`);
    const line = page.locator('#refreshLine');
    await expect(line).toBeVisible();
    await expect(line).toContainText(/Updates in \d+s/);
    const before = gets;
    await line.locator('button').click();
    await expect.poll(() => gets).toBeGreaterThan(before);
    await page.goto('outing.html?lakeId=1&date=2026-12-06');
    await expect(page.locator('#outingTitle')).toContainText('Pine Lake');
    await expect(page.locator('#refreshLine')).toBeHidden();
  });

  test('Escape on a sheet cancels it: the lake picker closes and nothing is started', async ({ page }) => {
    const state = await mockOutings(page, { outing: null });
    await page.goto('outings.html');
    await page.locator('#headingOutBtn').click();
    await expect(page.locator('#otLakeSheet')).toHaveClass(/open/);
    await page.keyboard.press('Escape');
    await expect(page.locator('#otLakeSheet')).not.toHaveClass(/open/);
    await page.locator('#headingOutBtn').click();   // the button still works
    await expect(page.locator('#otLakeSheet')).toHaveClass(/open/);
    expect(state.saves).toHaveLength(0);
  });

  test('a past day: whoever set a time can only clear it; an admin with scoring on can change it', async ({ page }) => {
    const past = outing({ date: '2026-12-06', today: false });
    await mockOutings(page, { outing: past });
    await page.goto('outing.html?lakeId=1&date=2026-12-06');
    await page.locator('[data-mile-edit="shackUp"]').click();
    await expect(page.locator('#otMileSheet [data-clear]')).toBeVisible();
    await expect(page.locator('#otMileSheet [data-ok]')).toHaveCount(0);
  });

  test('scoring can\'t be turned off while the day has times set', async ({ page }) => {
    await unlockAdmin(page);
    const kept = outing({ date: '2025-01-10', today: false, flags: [], unassignedMisses: 0, tracked: true,
      isLegacy: true, scoreKeptAt: '2026-12-03T16:00:00Z', scoreKeptByName: 'Kurt W' });
    await mockOutings(page, { outing: kept });
    await page.goto('outing.html?lakeId=1&date=2025-01-10');
    await expect(page.locator('#scoreBox')).toContainText('Scoring turned on');
    await expect(page.locator('[data-keep-off]')).toHaveCount(0);   // Shack up is set
  });

  test('a sheet takes the keyboard focus and gives it back when it closes', async ({ page }) => {
    await mockOutings(page, { outing: null });
    await page.goto('outings.html');
    await page.locator('#headingOutBtn').focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => document.getElementById('otLakeSheet').contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect.poll(() => page.evaluate(() => document.activeElement && document.activeElement.id)).toBe('headingOutBtn');
  });

  test('a set time can be changed or cleared', async ({ page }) => {
    const state = await mockOutings(page);
    await page.goto(`outing.html?lakeId=1&date=${localToday()}`);
    await page.locator('[data-mile-edit="shackUp"]').click();
    await page.locator('#otMileSheet #otTime').fill('06:15');
    await page.locator('#otMileSheet [data-ok]').click();
    await expect.poll(() => state.saves.length).toBe(1);
    expect(state.saves[0]).toMatchObject({ action: 'milestone', key: 'shackUp', time: '06:15' });
    await page.locator('[data-mile-edit="shackUp"]').click();
    await page.locator('#otMileSheet [data-clear]').click();
    await expect.poll(() => state.saves.length).toBe(2);
    expect(state.saves[1]).toMatchObject({ action: 'milestone', key: 'shackUp', clear: true });
  });

  test('a flag\'s time can be changed from its sheet', async ({ page }) => {
    const state = await mockOutings(page);
    await page.goto(`outing.html?lakeId=1&date=${localToday()}`);
    await page.locator('[data-flag-edit="502"]').click();
    await page.locator('#otFlagTime').fill('09:45');
    await page.locator('#otFlagSheet [data-time]').click();
    await expect.poll(() => state.saves.length).toBe(1);
    expect(state.saves[0]).toMatchObject({ action: 'flag-edit', flagId: 502, time: '09:45' });
    await expect(page.locator('#otFlagSheet')).toContainText('Time saved.');
  });

  test('a day nobody kept score of shows its fish only, never "N on N"', async ({ page }) => {
    const old = outing({ date: '2025-01-10', today: false, id: null, tracked: false, milestones: null, iceInches: null,
      flags: [], logbook: [], unassignedMisses: 0, score: { fish: 2, misses: 0, flags: 2 },
      crew: [{ anglerId: 2, name: 'Brian K', fish: 2, misses: 0, flags: 2, added: false, addedById: null }] });
    await mockOutings(page, { outing: old });
    await page.goto('outing.html?lakeId=1&date=2025-01-10');
    await expect(page.locator('#scoreBox .ot-score')).toHaveText('2🐟');
    await expect(page.locator('#scoreBox')).toContainText('Flags weren’t tracked this day');
    await expect(page.locator('#scoreBox .ot-pct')).toHaveCount(0);
    await expect(page.locator('#crewList li').nth(0)).toContainText('2 🐟');
    await expect(page.locator('#crewList')).not.toContainText(' on ');
    await expect(page.locator('[data-flag]')).toHaveCount(0);
    await expect(page.locator('[data-keep]')).toHaveCount(0);
  });

  test('an admin turns on scoring for an old day', async ({ page }) => {
    await unlockAdmin(page);
    const old = outing({ date: '2025-01-10', today: false, id: 9, tracked: false, isLegacy: true, milestones: null,
      flags: [], logbook: [], unassignedMisses: 0, score: { fish: 2, misses: 0, flags: 2 } });
    const after = { ...old, tracked: true, scoreKeptAt: '2026-12-03T16:00:00Z', scoreKeptByName: 'Kurt W' };
    const state = await mockOutings(page, { outing: old, after });
    await page.goto('outing.html?lakeId=1&date=2025-01-10');
    await page.locator('[data-keep]').click();
    await page.locator('#otConfirmSheet [data-ok]').click();
    await expect.poll(() => state.saves.length).toBe(1);
    expect(state.saves[0]).toMatchObject({ action: 'keep-score', admin: true });
    await expect(page.locator('#scoreBox')).toContainText('2🐟on2');
    await expect(page.locator('#scoreBox')).toContainText('Scoring turned on Dec 3 by Kurt W');
    await expect(page.locator('[data-flag]')).toHaveText('Add missed flags');
    await expect(page.locator('[data-keep-off]')).toBeVisible();
  });

  test('a lake-day with nothing yet, today: "We\'re heading out" starts it', async ({ page }) => {
    const empty = outing({ exists: false, id: null, crew: [], catches: [], flags: [], logbook: [], milestones: null,
      score: { fish: 0, misses: 0, flags: 0 }, unassignedMisses: 0, firstAt: null, lastAt: null, iceInches: null });
    const state = await mockOutings(page, { outing: empty });
    await page.goto(`outing.html?lakeId=1&date=${localToday()}`);
    await expect(page.locator('#notStarted')).toContainText('Nobody has logged anything here today yet');
    await expect(page.locator('#crewList')).toContainText('Nobody yet');
    await page.locator('[data-start]').click();
    await expect.poll(() => state.saves.length).toBe(1);
    expect(state.saves[0]).toMatchObject({ action: 'start', lakeId: 1, byAnglerId: 1 });
  });

  test('no lakeId in the link: says so instead of loading', async ({ page }) => {
    await mockOutings(page);
    await page.goto('outing.html');
    await expect(page.locator('#errorMsg')).toContainText("doesn't say which lake");
  });

  test('the catch page goes back to the outing it came from', async ({ page }) => {
    await page.goto('catch-details.html?catchNumber=Catch%2026-157&from=outing&lakeId=1&date=2026-12-13');
    await expect(page.locator('.back-button').first()).toHaveAttribute('href', './outing.html?lakeId=1&date=2026-12-13');
  });
});

test.describe('Not signed in', () => {
  test('a save first asks who\'s holding the phone, and the phone remembers it', async ({ page }) => {
    const state = await mockOutings(page);
    await page.goto(`outing.html?lakeId=1&date=${localToday()}`);
    await expect(page.locator('#meLine')).toContainText('Pick your name');
    await page.locator('#milestones [data-mile="linesIn"]').click();
    await page.locator('#otMeSheet [data-me="2"]').click();
    await expect.poll(() => state.saves.length).toBe(1);
    expect(state.saves[0]).toMatchObject({ action: 'milestone', byAnglerId: 2 });
    await expect(page.locator('#meLine')).toContainText('Logging as Brian K');
    await page.reload();
    await expect(page.locator('#meLine')).toContainText('Logging as Brian K');
  });

  test('closing the picker saves nothing', async ({ page }) => {
    const state = await mockOutings(page);
    await page.goto(`outing.html?lakeId=1&date=${localToday()}`);
    await page.locator('[data-flag]').click();
    await page.locator('#otMeSheet [data-cancel]').click();
    await page.waitForTimeout(300);
    expect(state.saves).toHaveLength(0);
  });
});

test.describe('The Outings page', () => {
  test.use({ identityEmail: ME });

  test('All Time: one summary line, every outing with its score and highlight', async ({ page }) => {
    const state = await mockOutings(page);
    await page.goto('outings.html');
    // The score counts tracked outings only; the old day's fish get a note
    await expect(page.locator('#totalsLine')).toHaveText('3 outings · 2 lakes · 3 🐟 on 11');
    await expect(page.locator('#totalsLine .ot-sc')).toHaveAttribute('title', '3 fish on 11 flags');
    await expect(page.locator('#totalsNote')).toHaveText('Plus 2 fish on days flags weren’t tracked (5 in all)');
    await expect(page.locator('#anglerScores')).toHaveCount(0);   // per-angler scores: a later Fish of Fame board
    const cards = page.locator('#outingList .ot-out');
    await expect(cards).toHaveCount(3);
    await expect(cards.nth(0).locator('em')).toHaveText('3 🐟 on 8');
    await expect(cards.nth(0).locator('.ot-sc')).toHaveAttribute('title', '3 fish on 8 flags');   // the words on hover
    await expect(cards.nth(0).locator('.ot-sc img.ot-flag-ico')).toHaveAttribute('alt', 'flags');
    await expect(cards.nth(2).locator('em')).toHaveText('2 🐟');
    await expect(cards.nth(0)).toContainText('🏆 24" Walleye, Brian K');
    await expect(cards.nth(0)).toHaveAttribute('href', './outing.html?lakeId=1&date=2026-12-13');
    await expect(cards.nth(1)).toContainText('"Flags all morning, nothing stuck." Matt E');
    expect(state.lists[0]).toEqual({ from: null, to: null });
  });

  test('This Season / Last Season ask for that season\'s dates, and an empty season says so', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-20T12:00:00'));
    const state = await mockOutings(page);
    await page.goto('outings.html');
    await expect(page.locator('#outingList .ot-out')).toHaveCount(3);
    state.list = { success: true, totals: { outings: 0, lakes: 0, fish: 0, misses: 0, flags: 0, trackedOutings: 0, trackedFish: 0, trackedFlags: 0 }, anglers: [], outings: [] };
    await page.locator('[data-season="last"]').click();
    await expect(page.locator('#seasonScope')).toHaveText('Hard water 2025–26');
    await expect.poll(() => state.lists.at(-1)).toEqual({ from: '2025-11-01', to: '2026-03-31' });
    await expect(page.locator('#outingsEmpty')).toContainText('No outings logged for Hard water 2025–26 yet');
    await page.locator('[data-season="this"]').click();
    await expect.poll(() => state.lists.at(-1)).toEqual({ from: '2026-11-01', to: '2027-03-31' });
  });

  test('today\'s outing on top links to it; no outing today offers "We\'re heading out"', async ({ page }) => {
    const state = await mockOutings(page);
    await page.goto('outings.html');
    await expect(page.locator('#todayCard')).toContainText('Pine Lake');
    await expect(page.locator('#todayCard a').first()).toHaveAttribute('href', `./outing.html?lakeId=1&date=${localToday()}`);
    state.outing = null;
    await page.reload();
    state.outing = outing();   // what the outing page finds after the start
    await page.locator('#headingOutBtn').click();
    // Most recently fished first (Pine Lake, Dec 13), and nothing is made until Start
    await expect(page.locator('#otLakeSheet .ot-chip').first()).toHaveText('Pine Lake');
    await page.locator('#otLakeSheet [data-lake="5"]').click();
    await expect(page.locator('#otLakeSheet')).toContainText('Start an outing on Grass Lake today?');
    await expect(page.locator('#otLakeSheet')).toContainText('log catches and flags, and keep the logbook going all day');
    await page.locator('#otLakeSheet [data-back]').click();
    await expect(page.locator('#otLakeSheet .ot-chip')).toHaveCount(2);
    expect(state.saves).toHaveLength(0);
    await page.locator('#otLakeSheet [data-lake="5"]').click();
    await page.locator('#otLakeSheet [data-start]').click();
    await expect.poll(() => state.saves.length).toBe(1);
    expect(state.saves[0]).toMatchObject({ action: 'start', lakeId: 5, byAnglerId: 1 });
    await expect(page).toHaveURL(/outing\.html\?lakeId=1&date=/);   // the mocked answer's lake
    await expect(page.locator('#gbToast')).toContainText('Outing started on Pine Lake');
  });

  test('the shack menu links to Outings', async ({ page }) => {
    await mockOutings(page);
    await page.goto('outings.html');
    await expect(page.locator('#shack a[href="./outings.html"]')).toHaveCount(1);
  });
});

test.describe('A phone with no name on it yet', () => {
  test.use({ identityEmail: 'nobody@example.test' });

  test('Flag, no fish asks who you are first, and the flag is yours', async ({ page }) => {
    const state = await mockOutings(page);
    await page.goto(`outing.html?lakeId=1&date=${localToday()}`);
    await page.locator('[data-flag]').click();
    await page.locator('#otMeSheet [data-me="2"]').click();
    await expect.poll(() => state.saves.length).toBe(1);
    expect(state.saves[0]).toMatchObject({ action: 'flag', anglerId: 2, byAnglerId: 2 });
  });
});
