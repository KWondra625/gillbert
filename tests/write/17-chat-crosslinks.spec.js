// Layer 2 (Staging only), OPT-IN: Catch Chat sends a record-book question to Ask Gillbert and
// keeps the catch in progress. Calls Claude, so it runs only with CATCH_CHAT_TESTS=1 (not with
// SKIP_AI=1). Nothing is saved: the chat never gets to "log it". It runs on a test chat session,
// so cleanup removes its chat memory.
const { test, expect } = require('../support/fixtures');
const { requireStagingWrites, useTestChatSession } = require('../support/test-data');

requireStagingWrites();
test.skip(process.env.CATCH_CHAT_TESTS !== '1', 'set CATCH_CHAT_TESTS=1 to run the Catch Chat test');
test.skip(!!process.env.SKIP_AI, 'SKIP_AI is set');

test('a question mid-catch points to Ask Gillbert, and the catch carries on', async ({ page }) => {
  test.setTimeout(300_000);
  await useTestChatSession(page, 'gillbert_chat_session');
  await page.goto('catch-chat.html');
  const replies = page.locator('.message--gillbert:not(.message--thinking):not(.message--error)');
  const say = async text => {
    const before = await replies.count();
    await page.locator('#chatInput').fill(text);
    await page.locator('#chatSendBtn').click();
    await expect(replies).toHaveCount(before + 1, { timeout: 110_000 });
    await expect(page.locator('.message--error')).toHaveCount(0);
    return replies.last();
  };

  await say('I caught a 21 inch northern pike on Pine Lake this morning');
  const pointer = await say("Wait, quick question: who's leading the leaderboard this season?");
  await expect(pointer.locator('a[href="./ask-gillbert.html"]')).toHaveText('Ask Gillbert');

  // The pike is still the catch in progress: Gillbert doesn't start over or ask what was caught
  const next = await say('Kurt caught it');
  const text = (await next.textContent()).toLowerCase();
  expect(text, text).not.toMatch(/what('d| did) you (catch|reel)|drop a catch/);
});
