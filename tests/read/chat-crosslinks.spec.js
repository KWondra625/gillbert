// Layer 1, read-only: each chat points to the other. When Catch Chat says "Ask Gillbert", or Ask
// Gillbert says "Catch Chat", the page turns the name into a link to that chat. The replies are
// made up here (no AI call, nothing saved: the chat request is answered by the test).
const { test, expect } = require('../support/fixtures');

async function chatOnce(page, file, apiPath, reply) {
  await page.route(url => url.pathname.endsWith(`/gillbert/${apiPath}`), route =>
    route.fulfill({ json: { reply } }));
  await page.goto(file);
  await page.locator('#chatInput').fill('hello');
  await page.locator('#chatSendBtn').click();
  const bubble = page.locator('.message--gillbert:not(.message--thinking) .message-bubble').last();
  await expect(bubble).toContainText(reply.replace(/\*\*/g, '').slice(0, 20));
  return bubble;
}

test('Catch Chat: "Ask Gillbert" in a reply links to Ask Gillbert', async ({ page }) => {
  const bubble = await chatOnce(page, 'catch-chat.html', 'catch-conversation',
    "That's one for Ask Gillbert, my record-book twin. Meanwhile, got a fish for me?");
  await expect(bubble.locator('a[href="./ask-gillbert.html"]')).toHaveText('Ask Gillbert');
  await expect(bubble.locator('a')).toHaveCount(1);
});

test('Ask Gillbert: "Catch Chat" in a reply links to Catch Chat, bold or not', async ({ page }) => {
  const bubble = await chatOnce(page, 'ask-gillbert.html', 'ask-gillbert',
    'Nice fish! Head over to **Catch Chat** to log it. Catch 26-146 is still the one to beat.');
  await expect(bubble.locator('a[href="./catch-chat.html"]')).toHaveText('Catch Chat');
  await expect(bubble.locator('a.chat-catch-link[href*="catchNumber="]')).toHaveText('Catch 26-146');
});

test('each page links only the other chat, not its own name', async ({ page }) => {
  const bubble = await chatOnce(page, 'catch-chat.html', 'catch-conversation',
    'Catch Chat here. Ask Gillbert knows the records.');
  await expect(bubble.locator('a')).toHaveCount(1);
  await expect(bubble.locator('a')).toHaveAttribute('href', './ask-gillbert.html');
});
