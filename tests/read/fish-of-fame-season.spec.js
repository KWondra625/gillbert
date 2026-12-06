// Layer 1, read-only: Fish of Fame's This Season / Last Season / All Time, with made-up catches
// and a fixed date, so every season has known fish whatever Staging holds.
//   Hard water = November to March; open water = April to October. Last Season is the same
//   kind a year earlier (in January 2027: the 2025–26 ice season).
const { test, expect } = require('../support/fixtures');

const fish = (n, angler, len, species, caughtWhen, anglerId) => ({
  id: n, catchNumber: `Catch 99-${n}`, anglerId, anglerName: angler, fishSpeciesName: species,
  bodyOfWaterName: 'Test Lake', length: len, caughtWhen, verifiedAt: '2026-01-01T00:00:00Z',
  catchMediaCount: 0, catchMediaProcessingCount: 0,
});
const CATCHES = [
  fish(1, 'Brian K', 30, 'Northern Pike', '2026-11-01T08:00:00', 2),    // first day of this ice season
  fish(2, 'Kurt W', 22, 'Northern Pike', '2027-01-10T09:00:00', 1),
  fish(3, 'Korey S', 24, 'Walleye', '2026-01-17T08:00:00', 3),         // last ice season
  fish(4, 'Kurt W', 19, 'Northern Pike', '2026-03-31T16:00:00', 1),    // last day of last ice season
  fish(5, 'Matt E', 16, 'Largemouth Bass', '2026-07-04T10:00:00', 4),  // open water 2026
  fish(6, 'Matt E', 40, 'Muskellunge', null, 4),                       // no date: All Time only
];

async function openPage(page, when, catches = CATCHES, anglers = []) {
  await page.clock.setFixedTime(new Date(when));
  await page.route(url => url.pathname.endsWith('/gillbert/get-catches'), route => route.fulfill({ json: catches }));
  await page.route(url => url.pathname.endsWith('/gillbert/get-lookup-data'), route => route.fulfill({ json: { anglers } }));
  await page.goto('fish-of-fame.html');
  await expect(page.locator('#topCatchesList .rank-row').first()).toBeVisible();
}
const topLengths = page => page.locator('#topCatchesList .rank-main').allTextContents()
  .then(t => t.map(s => parseFloat(s)));
const pick = (page, season) => page.locator(`#seasonFilter [data-season="${season}"]`).click();

test('All Time is the default and shows every catch', async ({ page }) => {
  await openPage(page, '2027-01-15T12:00:00');
  await expect(page.locator('#seasonFilter [data-season="all"]')).toHaveClass(/active/);
  await expect(page.locator('#seasonScope')).toBeHidden();
  expect(await topLengths(page)).toEqual([40, 30, 24, 22, 19, 16]);
});

test('in January, This Season is this ice season and Last Season is last winter\'s', async ({ page }) => {
  await openPage(page, '2027-01-15T12:00:00');
  await pick(page, 'this');
  await expect(page.locator('#seasonScope')).toHaveText('Hard water 2026–27');
  expect(await topLengths(page)).toEqual([30, 22]);
  await expect(page.locator('#topAnglersList .rank-row')).toHaveCount(2);

  await pick(page, 'last');
  await expect(page.locator('#seasonScope')).toHaveText('Hard water 2025–26');
  expect(await topLengths(page)).toEqual([24, 19]);
  await expect(page.locator('#fishSpeciesRecordsList')).toContainText('Walleye');

  await pick(page, 'all');
  await expect(page.locator('#seasonScope')).toBeHidden();
  expect(await topLengths(page)).toHaveLength(6);
});

test('in summer, the seasons are open water: this summer and last summer', async ({ page }) => {
  await openPage(page, '2027-07-15T12:00:00');
  await pick(page, 'this');
  await expect(page.locator('#seasonScope')).toHaveText('Open water 2027');
  // No fish at all this summer: one message, no empty boards
  await expect(page.locator('#seasonEmpty')).toHaveText('No fish logged for Open water 2027 yet. Be the first! 🎣');
  await expect(page.locator('.leaderboard-section')).toHaveCount(3);
  for (const board of await page.locator('.leaderboard-section').all()) await expect(board).toBeHidden();
  await pick(page, 'last');
  await expect(page.locator('#seasonEmpty')).toBeHidden();
  await expect(page.locator('#topCatchesList')).toBeVisible();
  await expect(page.locator('#seasonScope')).toHaveText('Open water 2026');
  expect(await topLengths(page)).toEqual([16]);
});

test('in November, This Season has already turned to the new ice season', async ({ page }) => {
  await openPage(page, '2026-11-01T12:00:00');
  await pick(page, 'this');
  await expect(page.locator('#seasonScope')).toHaveText('Hard water 2026–27');
  expect(await topLengths(page)).toEqual([30, 22]);   // the whole ice season (the Jan fish is made up)
  await pick(page, 'last');
  await expect(page.locator('#seasonScope')).toHaveText('Hard water 2025–26');
});

test('on the last day of March it is still the ice season', async ({ page }) => {
  await openPage(page, '2026-03-31T20:00:00');
  await pick(page, 'this');
  await expect(page.locator('#seasonScope')).toHaveText('Hard water 2025–26');
  expect(await topLengths(page)).toEqual([24, 19]);
});

test('the rows are labelled Who and When; Who only when there are groups', async ({ page }) => {
  await openPage(page, '2027-01-15T12:00:00');
  await expect(page.locator('#groupFilterLabel')).toBeHidden();
  await expect(page.getByRole('group', { name: 'When' })).toBeVisible();
  await expect(page.locator('#seasonFilter .group-filter-btn').first()).toHaveText('All Time');
});

test('the season and the group pills work together', async ({ page }) => {
  const anglers = [{ id: 1, name: 'Kurt W', groups: ['Shack'] }, { id: 2, name: 'Brian K', groups: [] },
    { id: 3, name: 'Korey S', groups: ['Shack'] }, { id: 4, name: 'Matt E', groups: [] }];
  await openPage(page, '2027-01-15T12:00:00', CATCHES, anglers);
  await expect(page.getByRole('group', { name: 'Who' })).toBeVisible();
  await page.locator('#groupFilter .group-filter-btn[data-group="Shack"]').click();
  expect(await topLengths(page)).toEqual([24, 22, 19]);
  await pick(page, 'this');
  expect(await topLengths(page)).toEqual([22]);
  await pick(page, 'last');
  expect(await topLengths(page)).toEqual([24, 19]);
});

test('a season whose fish have no length yet says so on the boards that need one', async ({ page }) => {
  const noLength = { ...CATCHES[1], id: 7, catchNumber: 'Catch 99-7', length: null, caughtWhen: '2026-12-01T09:00:00' };
  await openPage(page, '2026-12-05T12:00:00', [CATCHES[2], noLength]);
  await pick(page, 'this');
  await expect(page.locator('#seasonEmpty')).toBeHidden();
  await expect(page.locator('#topCatchesList .rank-empty')).toHaveText('No fish with a length logged for Hard water 2026–27 yet.');
  await expect(page.locator('#fishSpeciesRecordsList .rank-empty')).toHaveText('No fish with a length logged for Hard water 2026–27 yet.');
  await expect(page.locator('#topAnglersList .rank-row')).toHaveCount(1);
  await expect(page.locator('#topAnglersList')).toContainText('Kurt W');
});

test('a group with no fish this season gets the one message, naming the group', async ({ page }) => {
  const anglers = [{ id: 1, name: 'Kurt W', groups: [] }, { id: 2, name: 'Brian K', groups: [] },
    { id: 3, name: 'Korey S', groups: ['Shack'] }, { id: 4, name: 'Matt E', groups: [] }];
  await openPage(page, '2027-01-15T12:00:00', CATCHES, anglers);
  await page.locator('#groupFilter .group-filter-btn[data-group="Shack"]').click();
  await pick(page, 'this');
  await expect(page.locator('#seasonEmpty')).toHaveText('No fish logged by Shack for Hard water 2026–27 yet. Be the first! 🎣');
  await pick(page, 'all');
  await expect(page.locator('#seasonEmpty')).toBeHidden();
  expect(await topLengths(page)).toEqual([24]);
});
