// Layer 2, create and clean up (Staging only), OPT-IN: Chat History (#17) shows real chats.
// A test angler asks Ask Gillbert one question and starts a Catch Chat with one message
// (both call Claude, so this only runs with CATCH_CHAT_TESTS=1, and not with SKIP_AI=1). Then
// the admin page must list both under that angler, with what was said, times, and the right
// state: the Ask Gillbert chat "active", the Catch Chat "open" with no catch logged.
// Cleanup removes the angler, both chats' messages, and Ask Gillbert's chat record.
const { test, expect, unlockAdmin } = require('../support/fixtures');
const { requireStagingWrites, testName, RUN_ID, useTestChatSession } = require('../support/test-data');

requireStagingWrites();
test.skip(process.env.CATCH_CHAT_TESTS !== '1', 'set CATCH_CHAT_TESTS=1 to run the Chat History test');
test.skip(!!process.env.SKIP_AI, 'SKIP_AI is set');
test.describe.configure({ mode: 'serial' });

const EMAIL = `e2e-history-${RUN_ID}@example.com`;
const ANGLER = testName('History Angler');
const ASKED = `How many catches are in the record book? One short sentence please. (${RUN_ID})`;
const SAID = `Hi Gillbert, I think I just had a flag go up (${RUN_ID})`;

test('set up: a test angler with a login email', async ({ page }) => {
  await unlockAdmin(page);
  await page.goto('create-angler.html');
  await page.locator('#name').fill(ANGLER);
  await page.locator('#loginEmails').fill(EMAIL);
  await page.locator('#createBtn').click();
  await expect(page).toHaveURL(/edit-angler\.html\?id=\d+/);
});

test.describe('logged in as the test angler', () => {
  test.use({ identityEmail: EMAIL });

  for (const [label, file, sessionKey, text] of [
    ['Ask Gillbert', 'ask-gillbert.html', 'gillbert_ask_session', ASKED],
    ['Catch Chat', 'catch-chat.html', 'gillbert_chat_session', SAID],
  ]) {
    test(`one message to ${label}`, async ({ page }) => {
      test.setTimeout(150_000);
      await useTestChatSession(page, sessionKey);
      await page.goto(file);
      const replies = page.locator('.message--gillbert:not(.message--thinking):not(.message--error)');
      const before = await replies.count();
      await page.locator('#chatInput').fill(text);
      await page.locator('#chatSendBtn').click();
      await expect(replies).toHaveCount(before + 1, { timeout: 120_000 });
      await expect(page.locator('.message--error')).toHaveCount(0);
    });
  }
});

test('the admin page lists both chats under the angler, as they stand', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await unlockAdmin(page);
  await page.goto('chats.html');
  await page.locator('#anglerChip').click();
  await page.locator('#anglerDropdown .filter-option', { hasText: ANGLER }).click();
  const items = page.locator('#chatList .chat-item');
  await expect(items).toHaveCount(2);

  const ask = items.filter({ hasText: '🤖 Ask Gillbert' });
  await expect(ask.locator('.tag')).toHaveText('🟢 Active now');
  await expect(ask).toContainText(ASKED.slice(0, 40));
  await expect(ask).toContainText('2 messages');
  await expect(ask).not.toContainText('Time not recorded');

  const chat = items.filter({ hasText: '🎣 Catch Chat' });
  await expect(chat.locator('.tag')).toHaveText('🟢 Open now');
  await expect(chat).toContainText(SAID.slice(0, 40));
  // Something is going, so the page counts down to its next refresh
  await expect(page.locator('#refreshCountdown')).toContainText('Auto-refresh in');

  await chat.click();
  await expect(page.locator('.chat-title')).toHaveText(`${ANGLER} · 🎣 Catch Chat`);
  await expect(page.locator('#chatHead')).toContainText('no catch logged yet');
  const rows = page.locator('#chatBubbles .bubble-row');
  await expect(rows).toHaveCount(2);
  // Only what was typed: none of the workflow's wrapping
  await expect(rows.nth(0).locator('.bubble')).toHaveText(SAID);
  await expect(rows.nth(0).locator('.bubble-time')).toBeVisible();
  await expect(rows.nth(1).locator('.bubble')).not.toContainText('"output"');
  await expect(rows.nth(1).locator('details.picked summary')).toHaveText('What Gillbert picked up');

  await ask.click();
  await expect(page.locator('.chat-title')).toHaveText(`${ANGLER} · 🤖 Ask Gillbert`);
  await expect(page.locator('#chatBubbles .bubble-row')).toHaveCount(2);
  await expect(page.locator('#chatBubbles .bubble-row--angler .bubble')).toHaveText(ASKED);
});
