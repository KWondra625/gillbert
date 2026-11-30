// Layer 2, create and clean up (Staging only): the Media page's Look-alikes "Keep both" really
// remembers a pair on the server (scripts/media/01 + the Look-alikes webhook). Uses two media
// files on the [E2E Test] catch that 03-media-upload left (MEDIA_TESTS=1). The kept pair goes
// away by itself when cleanup deletes those files (ON DELETE CASCADE), so nothing stays.
const { test, expect, unlockAdmin } = require('../support/fixtures');
const { getCatchMedia } = require('../support/staging-api');
const { requireStagingWrites, requireMediaTests, findTestCatches, apiPost } = require('../support/test-data');

requireStagingWrites();
requireMediaTests();
test.describe.configure({ mode: 'serial' });

let pairIds;
const kept = async () => (await apiPost('catch-media/lookalikes', { action: 'list' })).kept;

test('Keep both is remembered by the server', async () => {
  let media = [];
  for (const c of await findTestCatches()) {
    media = (await getCatchMedia(c.catchNumber)).filter(m => (m.displayStatus || m.status) === 'complete');
    if (media.length >= 2) break;
  }
  test.skip(media.length < 2, 'no test catch has 2 files; run write/03-media-upload first');
  pairIds = [media[0].id, media[1].id].sort((a, b) => a - b);

  const r = await apiPost('catch-media/lookalikes', { action: 'keep', mediaIds: pairIds, byAnglerId: null });
  expect(r.success).toBe(true);
  expect(await kept()).toContainEqual(pairIds);
  // Keeping it again adds nothing
  expect((await apiPost('catch-media/lookalikes', { action: 'keep', mediaIds: pairIds })).kept).toBe(0);
});

test('a keep naming a file that is gone is refused, and nothing is stored', async () => {
  const before = (await kept()).length;
  await expect(apiPost('catch-media/lookalikes', { action: 'keep', mediaIds: [2147483, 2147484] }))
    .rejects.toThrow(/deleted/);
  expect((await kept()).length).toBe(before);
});

test('the Media page loads the kept pairs', async ({ page }) => {
  test.skip(!pairIds, 'no pair was kept');
  await unlockAdmin(page);
  const loaded = page.waitForResponse(r => r.url().endsWith('/catch-media/lookalikes') && r.request().method() === 'POST');
  await page.goto('media.html');
  const body = await (await loaded).json();
  expect(body.kept).toContainEqual(pairIds);
  await expect(page.locator('#lookalikesTabCount')).not.toHaveText('…');
});
