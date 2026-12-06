// Layer 1, read-only: the admin Chat History page (chats.html), with made-up chats.
// The two chat endpoints are answered here, so every outcome shows up whatever Staging holds:
// a Catch Chat that logged one catch, one that logged two, one still open, one left open, one
// that ended without a catch; an Ask Gillbert chat going now and an old one with no times.
const { test, expect, unlockAdmin } = require('../support/fixtures');

const WIDE = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const ago = mins => new Date(Date.now() - mins * 60_000).toISOString();

const CHATS = [
  { key: 'catch_conversation_LIVE1', type: 'catch', anglerId: 2, anglerName: 'Brian K', startedAt: ago(4), lastAt: ago(1),
    messages: 4, turns: 2, first: 'Got one on the north flag', step: 'collecting_required_details', catches: [], status: 'open' },
  { key: 'ask_gillbert_conversation_ask-live', type: 'ask', anglerId: 1, anglerName: 'Kurt W', startedAt: ago(9), lastAt: ago(2),
    messages: 2, turns: 1, first: "Who's leading the walleye race?", step: null, catches: [], status: 'active' },
  { key: 'catch_conversation_ONE', type: 'catch', anglerId: 2, anglerName: 'Brian K', startedAt: ago(300), lastAt: ago(296),
    messages: 6, turns: 3, first: 'Caught a 28 inch pike on grass lake!', step: 'confirmed_ready_to_log',
    catches: [{ id: 146, catchNumber: 'Catch 26-146' }], status: 'logged' },
  { key: 'catch_conversation_TWO', type: 'catch', anglerId: 1, anglerName: 'Kurt W', startedAt: ago(2000), lastAt: ago(1990),
    messages: 10, turns: 5, first: 'Two walleyes off the same hole', step: 'confirmed_ready_to_log',
    catches: [{ id: 147, catchNumber: 'Catch 26-147' }, { id: 148, catchNumber: 'Catch 26-148' }], status: 'logged' },
  { key: 'catch_conversation_LEFT', type: 'catch', anglerId: 3, anglerName: 'Matt R', startedAt: ago(3000), lastAt: ago(2998),
    messages: 2, turns: 1, first: 'Got one!', step: 'collecting_required_details', catches: [], status: 'left_open' },
  { key: 'catch_conversation_ENDED', type: 'catch', anglerId: 3, anglerName: 'Matt R', startedAt: ago(4000), lastAt: ago(3995),
    messages: 4, turns: 2, first: 'Never mind, it got away', step: 'collecting_required_details', catches: [], status: 'ended' },
  { key: 'ask_gillbert_conversation_old', type: 'ask', anglerId: null, anglerName: null, startedAt: null, lastAt: null,
    messages: 2, turns: 1, first: 'How many catches are in the record books?', step: null, catches: [], status: 'idle' },
];

const MESSAGES = {
  catch_conversation_ONE: [
    { role: 'angler', at: ago(300), text: 'Caught a 28 inch pike on grass lake!' },
    { role: 'gillbert', at: ago(300), text: 'Grass Lake! Nice. What depth, and which tip-up?', step: 'collecting_optional_details',
      picked: { fish_species_raw: 'Northern Pike', length_in_raw: 28, body_of_water_raw: 'Grass Lake', water_depth_ft_raw: null, notes_raw: '' } },
    { role: 'angler', at: ago(298), text: '12 feet\nKW 24-01' },
    { role: 'gillbert', at: ago(298), text: 'Got it. Log it?', step: 'requesting_permission_to_log_catch',
      picked: { fish_species_raw: 'Northern Pike', length_in_raw: 28, body_of_water_raw: 'Grass Lake', water_depth_ft_raw: 12, tip_up_raw: 'KW 24-01' } },
    { role: 'angler', at: ago(296), text: 'yes' },
    { role: 'gillbert', at: ago(296), text: 'Logged! **Catch 26-146** is in the *book*', step: 'confirmed_ready_to_log', picked: {} },
  ],
  ask_gillbert_conversation_old: [
    { role: 'angler', at: null, text: 'How many catches are in the record books?' },
    { role: 'gillbert', at: null, text: 'There are **146** catches. The latest is Catch 26-146.\n\n- Pike: 40\n- Bass: 60' },
  ],
};

// Answers the two chat endpoints. calls counts the list loads (for the auto-refresh test).
// A test with its own messages passes its own map (never changes the shared one).
async function mockChats(page, chats = CHATS, messages = MESSAGES) {
  const calls = { list: 0, get: [] };
  await page.route(url => url.pathname.endsWith('/gillbert/chats/list'), route => {
    calls.list += 1;
    return route.fulfill({ json: { success: true, chats } });
  });
  await page.route(url => url.pathname.endsWith('/gillbert/chats/get'), route => {
    const key = new URL(route.request().url()).searchParams.get('key');
    calls.get.push(key);
    const chat = chats.find(c => c.key === key);
    return route.fulfill({ json: chat
      ? { success: true, chat, messages: messages[key] || [{ role: 'angler', at: chat.startedAt, text: chat.first }] }
      : { success: false, message: "That chat wasn't found. It may have been removed." } });
  });
  return calls;
}

test('chats.html turns away a visitor who isn\'t admin', async ({ page }) => {
  await mockChats(page);
  await page.goto('chats.html');
  await expect(page.locator('#errorMsg')).toHaveText("You don't have permission to access this page.");
});

test('the admin tray links to Chat History', async ({ page }) => {
  await unlockAdmin(page);
  await page.goto('whats-new.html');
  await page.locator('#shackOpen').click();
  await expect(page.locator('#adminSection a[href="./chats.html"]')).toContainText('Chat history');
});

test.describe('the list', () => {
  test('shows every chat with its outcome, newest first', async ({ page }) => {
    await page.setViewportSize(WIDE);
    await unlockAdmin(page);
    await mockChats(page);
    await page.goto('chats.html');
    const items = page.locator('#chatList .chat-item');
    await expect(items).toHaveCount(CHATS.length);
    const tags = await items.locator('.tag').allTextContents();
    expect(tags).toEqual(['🟢 Open now', '🟢 Active now', '✅ Catch 26-146', '✅ 2 catches', 'No catch logged',
      'Ended, no catch', '🤖 Ask Gillbert']);
    await expect(items.nth(2)).toContainText('Brian K');
    await expect(items.nth(2)).toContainText('🎣 Catch Chat');
    await expect(items.nth(2)).toContainText('4 min · 6 messages');
    await expect(items.nth(2)).toContainText('“Caught a 28 inch pike on grass lake!”');
    await expect(items.nth(6)).toContainText('Unknown angler');
    await expect(items.nth(6)).toContainText('Time not recorded');
  });

  test('filters by chat type and by angler, with counts', async ({ page }) => {
    await unlockAdmin(page);
    await mockChats(page);
    await page.goto('chats.html');
    const items = page.locator('#chatList .chat-item');
    await expect(page.locator('#typeFilter')).toContainText('All (7)');
    await expect(page.locator('#typeFilter')).toContainText('🎣 Catch Chat (5)');
    await expect(page.locator('#typeFilter')).toContainText('🤖 Ask Gillbert (2)');

    await page.locator('#typeFilter .status-filter-btn[data-type="ask"]').click();
    await expect(items).toHaveCount(2);
    await page.locator('#typeFilter .status-filter-btn[data-type=""]').click();
    await page.locator('#anglerChip').click();
    await page.locator('#anglerDropdown .filter-option', { hasText: 'Matt R' }).click();
    await expect(items).toHaveCount(2);
    await expect(page.locator('#anglerChip')).toHaveClass(/active/);
    await expect(page.locator('#anglerChipValue')).toHaveText(': Matt R');
    // "Angler: Matt R", no gap before the colon (filter-chip.css)
    const [label, value] = await Promise.all(['#anglerChip .filter-chip-label', '#anglerChipValue']
      .map(sel => page.locator(sel).boundingBox()));
    expect(value.x - (label.x + label.width)).toBeLessThan(2);
    await expect(page.locator('#anglerDropdown')).toBeHidden();
    await expect(page.locator('#typeFilter')).toContainText('🤖 Ask Gillbert (0)');
    await page.locator('#anglerChip').click();
    await expect(page.locator('#anglerDropdown .filter-option.selected')).toContainText('✓Matt R');
    await page.locator('#anglerDropdown .filter-option', { hasText: 'Unknown angler' }).click();
    await expect(items).toHaveCount(1);
    await page.locator('#anglerChip').click();
    await page.locator('#anglerDropdown .filter-option', { hasText: 'All Anglers' }).click();
    await expect(items).toHaveCount(7);
    await expect(page.locator('#anglerChip')).not.toHaveClass(/active/);
  });
});

test.describe('a chat on a phone', () => {
  test('opens on its own page with a way back to the list', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await unlockAdmin(page);
    await mockChats(page);
    await page.goto('chats.html');
    await expect(page.locator('#chatPane')).toBeHidden();
    await page.locator('#chatList .chat-item[data-key="catch_conversation_ONE"]').click();

    await expect(page).toHaveURL(/chats\.html\?key=catch_conversation_ONE$/);
    await expect(page.locator('#listPane')).toBeHidden();
    await expect(page.locator('#chatView')).toBeVisible();
    await expect(page.locator('#topbarBack')).toHaveAttribute('href', './chats.html');
    await expect(page.locator('#topbarBack')).toContainText('Chat History');
  });

  test('shows what was said, who said it, and what Gillbert picked up', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await unlockAdmin(page);
    const calls = await mockChats(page);
    await page.goto('chats.html?key=catch_conversation_ONE');
    await expect(page.locator('.chat-title')).toHaveText('Brian K · 🎣 Catch Chat');
    await expect(page.locator('.chat-sub')).toContainText('6 messages');
    expect(calls.list, 'the phone view of a chat loads no list').toBe(0);

    const rows = page.locator('#chatBubbles .bubble-row');
    await expect(rows).toHaveCount(6);
    await expect(rows.nth(0)).toHaveClass(/bubble-row--angler/);
    await expect(rows.nth(1)).toHaveClass(/bubble-row--gillbert/);
    await expect(rows.nth(2).locator('.bubble')).toHaveText('12 feetKW 24-01');           // line break kept
    await expect(rows.nth(0).locator('.bubble-time')).toBeVisible();

    const picked = rows.nth(3).locator('details.picked');
    await picked.locator('summary').click();
    await expect(picked.locator('dl')).toContainText('SpeciesNorthern Pike');
    await expect(picked.locator('dl')).toContainText('Length28 in');
    await expect(picked.locator('dl')).toContainText('Depth12 ft');
    await expect(picked.locator('dl')).toContainText('Tip-upKW 24-01');
    await expect(picked).toContainText('Where it stood: asking to log it');
    // Only what was picked up shows: empty values are left out
    await expect(rows.nth(1).locator('dl')).not.toContainText('Depth');
    await expect(rows.nth(1).locator('dl')).not.toContainText('Notes');

    // Catch Chat's replies keep the formatting they have on the Catch Chat page
    await expect(rows.nth(5).locator('strong')).toHaveText('Catch 26-146');
    await expect(rows.nth(5).locator('em')).toHaveText('book');
    const link = rows.nth(5).locator('a.chat-catch-link');
    await expect(link).toHaveAttribute('href',
      './catch-details.html?catchNumber=Catch%2026-146&from=chats&chat=catch_conversation_ONE');
  });
});

test.describe('outcomes', () => {
  const cases = [
    ['catch_conversation_ONE', ['✅ Logged as Catch 26-146 →']],
    ['catch_conversation_TWO', ['Logged 2 catches:', '✅ Catch 26-147 →', '✅ Catch 26-148 →']],
    ['catch_conversation_LIVE1', ['Open now', 'no catch logged yet']],
    ['catch_conversation_LEFT', ['No catch logged · left open while Gillbert was asking for the must-haves']],
    ['catch_conversation_ENDED', ['No catch logged · the chat ended']],
    ['ask_gillbert_conversation_ask-live', ['Active now · last message 2 min ago']],
  ];
  for (const [key, texts] of cases) {
    test(`${key.replace(/_conversation_/, ' ')}: ${texts[0]}`, async ({ page }) => {
      await unlockAdmin(page);
      await mockChats(page);
      await page.goto(`chats.html?key=${key}`);
      for (const t of texts) await expect(page.locator('#chatHead')).toContainText(t);
    });
  }

  test('two catches link to each one, and back comes to this chat', async ({ page }) => {
    await unlockAdmin(page);
    await mockChats(page);
    await page.goto('chats.html?key=catch_conversation_TWO');
    const links = page.locator('#chatHead a.outcome-catch');
    await expect(links).toHaveCount(2);
    await expect(links.nth(1)).toHaveAttribute('href',
      './catch-details.html?catchNumber=Catch%2026-148&from=chats&chat=catch_conversation_TWO');
  });
});

test('an old Ask Gillbert chat: no times, and its replies as formatted text', async ({ page }) => {
  await unlockAdmin(page);
  await mockChats(page);
  await page.goto('chats.html?key=ask_gillbert_conversation_old');
  await expect(page.locator('.chat-title')).toHaveText('Unknown angler · 🤖 Ask Gillbert');
  await expect(page.locator('.chat-sub')).toContainText('Time not recorded');
  await expect(page.locator('#chatBubbles .bubble-time')).toHaveCount(0);
  const reply = page.locator('#chatBubbles .bubble-row--gillbert .bubble');
  await expect(reply.locator('strong')).toHaveText('146');
  await expect(reply.locator('li')).toHaveCount(2);
  await expect(reply.locator('a.chat-catch-link')).toHaveText('Catch 26-146');
  await expect(page.locator('#chatBubbles details.picked')).toHaveCount(0);
});

test('a chat link that isn\'t found says so', async ({ page }) => {
  await unlockAdmin(page);
  await mockChats(page);
  await page.goto('chats.html?key=catch_conversation_GONE');
  await expect(page.locator('#chatError')).toHaveText("That chat wasn't found. It may have been removed.");
});

test.describe('wide screens', () => {
  test('show the list and the chat side by side; picking one swaps the chat and the address', async ({ page }) => {
    await page.setViewportSize(WIDE);
    await unlockAdmin(page);
    await mockChats(page);
    await page.goto('chats.html');
    await expect(page.locator('#listPane')).toBeVisible();
    await expect(page.locator('#chatPlaceholder')).toHaveText('Pick a chat to read it here.');

    await page.locator('#chatList .chat-item[data-key="catch_conversation_ONE"]').click();
    await expect(page).toHaveURL(/key=catch_conversation_ONE$/);
    await expect(page.locator('.chat-title')).toHaveText('Brian K · 🎣 Catch Chat');
    await expect(page.locator('#listPane')).toBeVisible();
    await expect(page.locator('#chatList .chat-item.current')).toHaveAttribute('data-key', 'catch_conversation_ONE');
    await expect(page.locator('#topbarBack')).toBeHidden();

    await page.locator('#chatList .chat-item[data-key="catch_conversation_TWO"]').click();
    await expect(page.locator('.chat-title')).toHaveText('Kurt W · 🎣 Catch Chat');
    await page.goBack();
    await expect(page.locator('.chat-title')).toHaveText('Brian K · 🎣 Catch Chat');
  });
});

test.describe('refresh', () => {
  test('reading a finished chat: the list still refreshes, the chat stays put', async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width: 1280, height: 420 });
    await unlockAdmin(page);
    const calls = await mockChats(page);
    await page.goto('chats.html?key=catch_conversation_ONE');
    await expect(page.locator('.chat-title')).toHaveText('Brian K · 🎣 Catch Chat');
    await page.locator('#chatPane').evaluate(p => { p.scrollTop = 0; });
    await page.clock.runFor(31_000);
    await expect.poll(() => calls.list).toBe(2);
    expect(calls.get).toEqual(['catch_conversation_ONE']);
    await expect(page.locator('#refreshCountdown')).not.toHaveText('Auto-refresh paused while you read');

    await page.locator('#refreshBtn').click();
    await expect.poll(() => calls.get.length).toBe(2);
  });

  test('counts down and refreshes every 30 seconds while a chat is still going', async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize(WIDE);
    await unlockAdmin(page);
    const calls = await mockChats(page);
    await page.goto('chats.html');
    await expect(page.locator('#chatList .chat-item')).toHaveCount(CHATS.length);
    expect(calls.list).toBe(1);

    // The installed clock still ticks on its own, so only the shape of the countdown is checked
    await page.clock.runFor(5_000);
    await expect(page.locator('#refreshCountdown')).toHaveText(/^Auto-refresh in ([1-9]|1\d|2[0-5])s$/);
    await page.clock.runFor(26_000);
    await expect.poll(() => calls.list).toBe(2);
  });

  test('stays still when nothing is going, and the button refreshes', async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize(WIDE);
    await unlockAdmin(page);
    const calls = await mockChats(page, CHATS.filter(c => !['open', 'active'].includes(c.status)));
    await page.goto('chats.html');
    await expect(page.locator('#chatList .chat-item')).toHaveCount(CHATS.length - 2);
    await page.clock.runFor(65_000);
    await expect(page.locator('#refreshCountdown')).toHaveText('');
    expect(calls.list).toBe(1);

    await page.locator('#refreshBtn').click();
    await expect.poll(() => calls.list).toBe(2);
  });

  test('an open chat refreshes too, and waits while you scroll up to read', async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width: 1280, height: 420 });
    await unlockAdmin(page);
    const long = { ...CHATS[0], messages: 40 };
    const calls = await mockChats(page, [long], { [long.key]: Array.from({ length: 40 }, (_, i) =>
      ({ role: i % 2 ? 'gillbert' : 'angler', at: ago(4), text: `Message ${i + 1}` })) });
    await page.goto(`chats.html?key=${long.key}`);
    await expect(page.locator('#chatBubbles .bubble-row')).toHaveCount(40);

    await page.clock.runFor(31_000);
    await expect.poll(() => calls.get.length).toBe(2);

    await page.locator('#chatPane').evaluate(p => { p.scrollTop = 0; });
    await page.clock.runFor(2_000);
    await expect(page.locator('#refreshCountdown')).toHaveText('Auto-refresh paused while you read');
    await page.clock.runFor(40_000);
    expect(calls.get.length).toBe(2);
  });
});

test.describe('escaping', () => {
  // The sanitized <img src=x> in the Markdown reply asks for "x" and gets a 404: expected
  test.use({ allowConsoleErrors: true });
  test('nothing in a chat runs as code: names, messages and replies are shown as text', async ({ page }) => {
  await page.setViewportSize(WIDE);
  await unlockAdmin(page);
  const bad = '<img src=x onerror="window.__xss=1"><script>window.__xss=1</script>';
  const evil = { ...CHATS[2], key: 'catch_conversation_EVIL', anglerName: `Bad ${bad}`, first: `Hi ${bad}` };
  const evilAsk = { ...CHATS[6], key: 'ask_gillbert_conversation_evil', first: bad };
  await mockChats(page, [evil, evilAsk], {
    [evil.key]: [{ role: 'angler', at: null, text: `typed ${bad}` },
      { role: 'gillbert', at: null, text: `**reply** ${bad}`, picked: { notes_raw: bad }, step: bad }],
    [evilAsk.key]: [{ role: 'angler', at: null, text: bad }, { role: 'gillbert', at: null, text: `# Hi\n${bad}` }],
  });
  await page.goto('chats.html');
  await expect(page.locator('#chatList .chat-item')).toHaveCount(2);
  for (const key of [evil.key, evilAsk.key]) {
    await page.locator(`#chatList .chat-item[data-key="${key}"]`).click();
    await expect(page.locator('#chatBubbles .bubble-row')).toHaveCount(2);
    await page.locator('#chatBubbles details.picked summary').first().click().catch(() => {});
  }
  await page.locator('#anglerChip').click();   // the angler names in the menu, too
  await expect(page.locator('#anglerDropdown')).toContainText('Bad <img src=x');
  await expect(page.locator('#chatList')).toContainText('<img src=x');
  // Text stays text; the Markdown path may keep a harmless <img>, but never a handler or a script
  await expect(page.locator('#chatList img, #anglerDropdown img, #chatHead img, .bubble-row--angler img')).toHaveCount(0);
  await expect(page.locator('[onerror], #chatList script, #chatView script')).toHaveCount(0);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  });
});

test.describe('getting around', () => {
  test('browser Back from a chat to the bare list shows the placeholder again', async ({ page }) => {
    await page.setViewportSize(WIDE);
    await unlockAdmin(page);
    await mockChats(page);
    await page.goto('chats.html');
    await page.locator('#chatList .chat-item[data-key="catch_conversation_ONE"]').click();
    await expect(page.locator('.chat-title')).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/chats\.html$/);
    await expect(page.locator('#chatPlaceholder')).toBeVisible();
    await expect(page.locator('#chatList .chat-item.current')).toHaveCount(0);
  });

  test('a phone turned wide while reading a chat loads the list beside it', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await unlockAdmin(page);
    const calls = await mockChats(page);
    await page.goto('chats.html?key=catch_conversation_ONE');
    await expect(page.locator('.chat-title')).toBeVisible();
    expect(calls.list).toBe(0);
    await page.setViewportSize(WIDE);
    await expect(page.locator('#chatList .chat-item')).toHaveCount(CHATS.length);
    await expect(page.locator('#topbarBack')).toBeHidden();
  });

  test('the filters are kept when the page is opened again', async ({ page }) => {
    await unlockAdmin(page);
    await mockChats(page);
    await page.goto('chats.html');
    await page.locator('#typeFilter .status-filter-btn[data-type="catch"]').click();
    await page.locator('#anglerChip').click();
    await page.locator('#anglerDropdown .filter-option', { hasText: 'Brian K' }).click();
    await expect(page.locator('#chatList .chat-item')).toHaveCount(2);
    await page.reload();
    await expect(page.locator('#chatList .chat-item')).toHaveCount(2);
    await expect(page.locator('#typeFilter .status-filter-btn.active')).toHaveAttribute('data-type', 'catch');
    await expect(page.locator('#anglerChipValue')).toHaveText(': Brian K');
  });

  test('the angler menu closes on a click elsewhere and on Escape', async ({ page }) => {
    await unlockAdmin(page);
    await mockChats(page);
    await page.goto('chats.html');
    await page.locator('#anglerChip').click();
    await expect(page.locator('#anglerDropdown')).toBeVisible();
    await page.locator('.chats-intro').click();
    await expect(page.locator('#anglerDropdown')).toBeHidden();
    await page.locator('#anglerChip').click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#anglerDropdown')).toBeHidden();
  });
});

test.describe('Edit and Upload Media', () => {
  // The made-up catch doesn't exist, so those pages say so in the console
  test.use({ allowConsoleErrors: true });
  test('keep the way back to the chat', async ({ page }) => {
  // Both build the catch page's address from their own; only that is checked (no catch needed)
  for (const path of ['edit-catch.html', 'media-upload.html']) {
    await page.goto(`${path}?catchNumber=Catch%2099-999&from=chats&chat=catch_conversation_ONE`);
    const url = await page.evaluate(() => catchDetailsUrl('Catch 99-999'));
    expect(url).toBe('./catch-details.html?catchNumber=Catch%2099-999&from=chats&chat=catch_conversation_ONE');
    await page.waitForLoadState('networkidle');
  }
  });
});

test('a catch opened from a chat goes back to that chat', async ({ page }) => {
  await page.goto('catch-details.html?catchNumber=Catch%2099-999&from=chats&chat=catch_conversation_ONE');
  await expect(page.locator('#topbarBack')).toHaveAttribute('href', './chats.html?key=catch_conversation_ONE');
  await expect(page.locator('#topbarBack')).toContainText('Chat History');
});

test('the Catches page keeps its space before the pending count', async ({ page }) => {
  await unlockAdmin(page);   // the Pending Review chip is for admins
  await page.goto('catches-listing.html');
  await expect(page.locator('#filterPendingValue')).toHaveText(/^\u00a0\(\d+\)$/);
  // (the space is inside the count's own text, so it shows even with the chip's gap removed)
});
