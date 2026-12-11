// Layer 1, read-only: Add to Home Screen. Every page carries the install tags, both manifests
// (live and develop) are valid and point at icons that exist at the right sizes.
// The develop swap itself happens at deploy (scripts/write-version.sh), not here.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('../support/fixtures');

const SRC = path.join(__dirname, '..', '..', 'src');
const PAGES = fs.readdirSync(SRC).filter(f => f.endsWith('.html'));

const TAGS = [
  '<link rel="manifest" href="./manifest.webmanifest" crossorigin="use-credentials" />',
  '<link rel="apple-touch-icon" href="./assets/app/apple-touch-icon.png" />',
  '<meta name="mobile-web-app-capable" content="yes" />',
  '<meta name="apple-mobile-web-app-capable" content="yes" />',
  '<meta name="apple-mobile-web-app-status-bar-style" content="default" />',
  '<meta name="apple-mobile-web-app-title" content="Gillbert" />',
  '<meta name="theme-color" content="#5f93cf" />',
];

test('every page has the Add to Home Screen tags', () => {
  expect(PAGES.length).toBeGreaterThan(30);
  const missing = [];
  for (const page of PAGES) {
    const html = fs.readFileSync(path.join(SRC, page), 'utf8');
    for (const tag of TAGS) if (!html.includes(tag)) missing.push(`${page}: ${tag}`);
  }
  expect(missing).toEqual([]);
});

const pngSize = buf => ({ w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) });

for (const [file, name] of [['manifest.webmanifest', 'Gillbert'], ['manifest-dev.webmanifest', 'Gillbert Dev']]) {
  test(`${file} is valid and its icons exist at their sizes`, async ({ request }) => {
    const res = await request.get(file);
    expect(res.ok()).toBeTruthy();
    const m = await res.json();
    expect(m.name).toBe(name);
    expect(m.short_name).toBe(name);
    expect(m.display).toBe('standalone');
    expect(m.start_url).toBe('/');
    const purposes = m.icons.map(i => i.purpose);
    expect(purposes).toContain('any');
    expect(purposes).toContain('maskable');
    for (const icon of m.icons) {
      const img = await request.get(icon.src);
      expect(img.ok(), icon.src).toBeTruthy();
      const [w, h] = icon.sizes.split('x').map(Number);
      expect(pngSize(await img.body()), icon.src).toEqual({ w, h });
      expect(icon.src.includes('-dev'), icon.src).toBe(name === 'Gillbert Dev');
    }
  });
}

test('the iPhone icons are 180 px, live and develop', async ({ request }) => {
  for (const src of ['assets/app/apple-touch-icon.png', 'assets/app/apple-touch-icon-dev.png']) {
    const img = await request.get(src);
    expect(img.ok(), src).toBeTruthy();
    expect(pngSize(await img.body()), src).toEqual({ w: 180, h: 180 });
  }
});

// Gillbert on Your Phone (home-screen.html): the steps for the phone you're on.
test.describe('Gillbert on your phone page', () => {
  test('the shack menu links to it', async ({ page }) => {
    await page.goto('index.html');
    await expect(page.locator('#shack a[href="./home-screen.html"]')).toContainText('Gillbert on your phone');
  });

  test('shows the steps for this device', async ({ page }) => {
    await page.goto('home-screen.html');
    const ua = await page.evaluate(() => navigator.userAgent);
    const ios = /iPhone|iPad|iPod/.test(ua), android = /Android/.test(ua);
    await expect(page.locator('#iosSteps')).toBeVisible({ visible: ios });
    await expect(page.locator('#androidSteps')).toBeVisible({ visible: android });
    await expect(page.locator('#computerCard')).toBeVisible({ visible: !ios && !android });
    await expect(page.locator('#installedCard')).toBeHidden();
  });

  test('opened from the home screen: all set, no steps', async ({ page }) => {
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (q) => (q.includes('display-mode: standalone') ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : real(q));
    });
    await page.goto('home-screen.html');
    await expect(page.locator('#installedCard')).toBeVisible();
    await expect(page.locator('#introCard')).toBeHidden();
    await expect(page.locator('#iosSteps')).toBeHidden();
    await expect(page.locator('#androidSteps')).toBeHidden();
  });

  test('Android: Install button when Chrome offers it; a "not now" brings the menu steps back', async ({ page }) => {
    await page.goto('home-screen.html');
    const android = await page.evaluate(() => /Android/.test(navigator.userAgent));
    test.skip(!android, 'Android only');
    await expect(page.locator('#androidButtonCard')).toBeHidden();
    await page.evaluate(() => {
      const e = new Event('beforeinstallprompt');
      e.prompt = () => { window.__prompted = true; };
      e.userChoice = Promise.resolve({ outcome: 'dismissed' });
      window.dispatchEvent(e);
    });
    await expect(page.locator('#androidButtonCard')).toBeVisible();
    await expect(page.locator('#androidMenuCard')).toBeHidden();
    await page.locator('#installButton').click();
    expect(await page.evaluate(() => window.__prompted)).toBe(true);
    await expect(page.locator('#androidButtonCard')).toBeHidden();
    await expect(page.locator('#androidMenuCard')).toBeVisible();
  });

  test('Android: installing from the button ends on "all set"', async ({ page }) => {
    await page.goto('home-screen.html');
    const android = await page.evaluate(() => /Android/.test(navigator.userAgent));
    test.skip(!android, 'Android only');
    await page.evaluate(() => {
      const e = new Event('beforeinstallprompt');
      e.prompt = () => {};
      e.userChoice = Promise.resolve({ outcome: 'accepted' });
      window.dispatchEvent(e);
    });
    await page.locator('#installButton').click();
    await expect(page.locator('#androidButtonCard')).toBeHidden();
    await expect(page.locator('#androidMenuCard')).toBeHidden();
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await expect(page.locator('#installedCard')).toBeVisible();
    await expect(page.locator('#installedCard')).toContainText('on your home screen');
    await expect(page.locator('#androidSteps')).toBeHidden();
  });

  test('a second install offer brings back a working button', async ({ page }) => {
    await page.goto('home-screen.html');
    const android = await page.evaluate(() => /Android/.test(navigator.userAgent));
    test.skip(!android, 'Android only');
    const offer = () => page.evaluate(() => {
      const e = new Event('beforeinstallprompt');
      e.prompt = () => {};
      e.userChoice = Promise.resolve({ outcome: 'dismissed' });
      window.dispatchEvent(e);
    });
    await offer();
    await page.locator('#installButton').click();
    await expect(page.locator('#androidButtonCard')).toBeHidden();
    await offer();
    await expect(page.locator('#installButton')).toBeEnabled();
  });

  test('iPhone: the Share button is where this browser puts it', async ({ page }) => {
    await page.goto('home-screen.html');
    const ios = await page.evaluate(() => /iPhone/.test(navigator.userAgent));
    test.skip(!ios, 'iPhone only');
    await expect(page.locator('#shareBrowser')).toHaveText('In Safari');
    await expect(page.locator('#shareWhere')).toHaveText('at the bottom of the screen');
  });
});
