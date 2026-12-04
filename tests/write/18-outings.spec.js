// Layer 2, create and clean up (Staging only): one outing, end to end, on a test lake.
// "We're heading out" from Outings, a missed flag (whose + undo), a milestone, the ice, who
// was out, a logbook line (add, edit, delete), a catch on the lake joining the outing, the home
// card, and the season list. No AI: the catch is saved the way the Log a Catch form saves one.
// Everything sits on a lake named "E2E Test …"; `npm run cleanup` removes the lake, its outing
// (crew, flags and lines go with it) and the test catch.
// Needs scripts/outings/01_outings.sql and tools/n8n-migration/outings on Staging.
const { test, expect, unlockAdmin } = require('../support/fixtures');
const { apiGet, getLookups } = require('../support/staging-api');
const { requireStagingWrites, testName, apiPost, NOTES_MARKER, RUN_ID } = require('../support/test-data');

requireStagingWrites();
test.describe.configure({ mode: 'serial' });

const LAKE = testName('Outing Lake');
let lakeId;
let me;      // the angler this phone logs as (nobody is signed in on a local copy)
let other;   // someone else, added by hand

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function theOuting() {
  const raw = await apiGet(`outings/get?lakeId=${lakeId}&date=${today()}`);
  return (Array.isArray(raw) ? raw[0] : raw).outing;
}

// The phone remembers who's holding it; set that before the page loads
async function asMe(page) {
  await page.addInitScript(id => localStorage.setItem('gillbert_outing_me', String(id)), me.id);
}

test('a test lake to fish on', async ({ page }) => {
  const { anglers } = await getLookups();
  [me, other] = anglers;
  await unlockAdmin(page);
  await page.goto('create-body-of-water.html');
  await page.locator('#name').fill(LAKE);
  await page.locator('#createBtn').click();
  await expect(page).toHaveURL(/edit-body-of-water\.html\?id=\d+/);
  lakeId = new URL(page.url()).searchParams.get('id');
});

test('Outings: "We\'re heading out" on the test lake opens its outing, with me on the crew', async ({ page }) => {
  await asMe(page);
  await page.goto('outings.html');
  await page.locator('#headingOutBtn').click();
  await page.locator('#otLakeSheet .ot-chip', { hasText: LAKE }).click();
  await page.locator('#otLakeSheet [data-start]').click();
  await expect(page).toHaveURL(new RegExp(`outing\\.html\\?lakeId=${lakeId}&date=${today()}`));
  await expect(page.locator('#outingTitle')).toContainText(LAKE);
  await expect(page.locator('#crewList')).toContainText(me.name);
  const o = await theOuting();
  expect(o.exists).toBe(true);
  expect(o.crew.map(c => c.anglerId)).toEqual([me.id]);
});

test('a missed flag counts at once; marking it someone else\'s, then undo', async ({ page }) => {
  await asMe(page);
  await page.goto(`outing.html?lakeId=${lakeId}&date=${today()}`);
  await page.locator('[data-flag]').click();
  const sheet = page.locator('#otFlagSheet');
  await expect(sheet).toBeVisible();
  await expect(page.locator('#scoreBox')).toContainText('0for 1 flag');
  expect((await theOuting()).flags[0]).toMatchObject({ anglerId: me.id, loggedById: me.id });

  // Whose: the other angler is under More… (not on the crew yet)
  await sheet.locator('summary').first().click();
  await sheet.locator(`[data-angler="${other.id}"]`).click();
  await expect.poll(async () => (await theOuting()).flags[0].anglerId).toBe(other.id);
  await sheet.locator('[data-done]').click();
  await expect(page.locator('#crewList')).toContainText(other.name);   // their flag puts them on the crew

  // A second flag, undone from the sheet
  await page.locator('[data-flag]').click();
  await expect(page.locator('#scoreBox')).toContainText('for 2 flags');
  await page.locator('#otFlagSheet [data-undo]').click();
  await expect(page.locator('#scoreBox')).toContainText('for 1 flag');
  expect((await theOuting()).flags).toHaveLength(1);
});

test('shack up now, the ice, and a line for the logbook (edited, then deleted)', async ({ page }) => {
  await asMe(page);
  await page.goto(`outing.html?lakeId=${lakeId}&date=${today()}`);
  await page.locator('#milestones [data-mile="shackUp"]').click();
  await expect(page.locator('#milestones [data-mile-edit="shackUp"]')).toContainText('✓');
  // Change its time
  await page.locator('#milestones [data-mile-edit="shackUp"]').click();
  await page.locator('#otMileSheet #otTime').fill('05:30');
  await page.locator('#otMileSheet [data-ok]').click();
  await expect(page.locator('#milestones [data-mile-edit="shackUp"]')).toContainText('5:30');
  await page.locator('[data-ice]').click();
  await page.locator('#otIce').fill('14.5');
  await page.locator('#otIceSheet [data-ok]').click();
  await expect(page.locator('#outingSub')).toContainText('14.5" of ice');

  await page.locator('#writeText').fill(`${NOTES_MARKER} slow morning, run ${RUN_ID}`);
  await page.locator('#writeBtn').click();
  await expect(page.locator('#logbook .ot-entry')).toHaveCount(1);
  await page.locator('[data-note-edit]').click();
  await page.locator('#logbook textarea').fill(`${NOTES_MARKER} slow morning, then the flags flew`);
  await page.locator('[data-note-save]').click();
  await expect(page.locator('#logbook')).toContainText('then the flags flew');
  const o = await theOuting();
  expect(Number(o.iceInches)).toBe(14.5);
  expect(o.milestones[0]).toMatchObject({ key: 'shackUp', byId: me.id });
  expect(o.logbook[0].anglerId).toBe(me.id);

  await page.locator('[data-note-edit]').click();
  await page.locator('[data-note-delete]').click();
  await page.locator('#otConfirmSheet [data-ok]').click();
  await expect(page.locator('#logbook .ot-entry')).toHaveCount(0);
});

test('someone added by hand, then a catch for them: one crew line, and they can\'t be taken off', async ({ page }) => {
  const { anglers, fishSpecies } = await getLookups();
  const third = anglers[2];
  await asMe(page);
  await page.goto(`outing.html?lakeId=${lakeId}&date=${today()}`);
  await page.locator('#addCrewBtn').click();
  await page.locator(`#otCrewSheet [data-pick="${third.id}"]`).click();
  await expect(page.locator(`[data-remove="${third.id}"]`)).toBeVisible();   // added by me, nothing logged

  await apiPost('catch/commit', {
    anglerId: third.id, fishSpeciesId: fishSpecies[0].id, bodyOfWaterId: Number(lakeId),
    caughtWhen: new Date().toISOString(), recordSource: 'Web Form', conversationId: null,
    createdByAnglerId: null, updatedByAnglerId: null, lengthInInches: 22,
    notes: `${NOTES_MARKER} outing catch, run ${RUN_ID}`,
  });
  await page.reload();
  await expect(page.locator('#scoreBox')).toContainText('1for 2 flags');
  await expect(page.locator('#crewList li', { hasText: third.name })).toHaveCount(1);
  await expect(page.locator(`[data-remove="${third.id}"]`)).toHaveCount(0);
  await expect(page.locator('#timeline')).toContainText('22"');
  const o = await theOuting();
  expect(o.crew.find(c => c.anglerId === third.id)).toMatchObject({ fish: 1, added: true });
});

test('the home page shows it as today\'s outing, and Outings lists it this season', async ({ page }) => {
  await asMe(page);
  await page.goto('index.html');
  // Another outing logged later today on Staging would take the card; this run's is the latest
  await expect(page.locator('#todayOuting')).toContainText(LAKE);
  await expect(page.locator('#todayOuting .ot-score')).toContainText('1for 2 flags');
  await page.goto('outings.html');
  await page.locator('[data-season="this"]').click();
  await expect(page.locator('#outingList .ot-out', { hasText: LAKE })).toContainText('1 for 2');
});
