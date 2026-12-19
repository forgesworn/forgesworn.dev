// npm run build && node test/home-browser.mjs [--live]
// Route the real build through a browser without joining a room or making a call.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const origin = 'https://forgesworn.dev';
const live = process.argv.includes('--live');
const browser = await chromium.launch();
const issues = [];
const catalogue = JSON.parse(await readFile(new URL('../forgesworn-repos.json', import.meta.url)));
const names = catalogue.categories.flatMap((group) => group.repos.map((repo) => repo.name)).sort();
const root = new URL('../site/', import.meta.url);

async function open(javaScriptEnabled = true) {
  const page = await browser.newPage({ javaScriptEnabled, viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(9000);
  page.on('pageerror', (error) => issues.push(error.message));
  page.on('response', (res) => {
    if (res.status() >= 400) issues.push(res.url());
  });
  page.on('websocket', (socket) => issues.push(socket.url()));
  await page.route('**/*', (route) => {
    const { pathname, origin: host } = new URL(route.request().url());
    if (host !== origin) {
      issues.push(route.request().url());
      return route.abort();
    }
    if (live) return route.continue();
    const file = new URL(pathname === '/' ? 'index.html' : pathname.slice(1), root);
    assert.ok(file.href.startsWith(root.href));
    return route.fulfill({ path: fileURLToPath(file) });
  });
  await page.goto(origin);
  return page;
}

try {
  const page = await open();
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('video').count(), 0);
  assert.equal(await page.locator('article:visible').count(), 6);
  const response = await page.locator('.tune').getAttribute('href');
  assert.equal(response, '/live-media.html');
  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
    [768, 1024],
    [320, 720],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    const y = await page.locator('#filters').evaluate((el) => el.getBoundingClientRect().bottom);
    assert.ok(y <= height, 'project filters should be visible at ' + width);
  }
  await page.click('#toggle');
  assert.ok(await page.isVisible('nav'));
  await page.keyboard.press('Escape');
  assert.ok(!(await page.isVisible('nav')));
  await page.click('[data-qr]');
  await page.fill('#payload', '');
  assert.ok(!(await page.isVisible('#save')));
  await page.fill('#payload', 'TICKET-0427');
  await page.locator('#output img').evaluate((el) => el.decode());
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
  const svg = await readFile(await download.path(), 'utf8');
  assert.equal(download.suggestedFilename(), 'forgesworn-qr.svg');
  assert.match(svg, /<svg .*viewBox="0 0 29 29"/);
  await page.keyboard.press('Escape');
  await page.click('#results [data-practice]');
  await page.click('[data-match="no"]');
  assert.match(await page.textContent('#answer'), /Correct/);
  await page.keyboard.press('Escape');

  for (const group of ['apps', 'libraries', 'self-host', 'featured']) {
    await page.click('#filters a[href="#' + group + '"]');
    assert.ok((await page.locator('article:visible').count()) >= 3);
    assert.equal(await page.locator('article:visible:not([data-groups~="' + group + '"])').count(), 0);
  }
  for (const [query, name] of Object.entries({
    '@forgesworn/qr': 'qr',
    'family safe word': 'canary-kit',
    'meet halfway': 'rendezvous-kit',
    'HLS OBS': 'sapflow',
    'sapflow studio': 'sapflow-studio',
    vouch: 'canary-kit',
  })) {
    await page.fill('#search', query);
    assert.ok(await page.isVisible('[data-name="' + name + '"]'), query);
  }
  assert.ok(await page.isVisible('#catalogue a[href="https://vouch.mysignet.app/"]'));
  await page.fill('#search', 'nonexistentprojectname');
  await page.click('#reset');
  await page.selectOption('#category', { label: 'Storage / Data' });
  assert.equal(await page.locator('.entry:not([data-subject="Storage / Data"])').count(), 0);
  await page.selectOption('#category', '');
  for (let i = 0; i < Math.ceil(names.length / 12) - 1; i++) await page.click('#more');
  assert.deepEqual((await page.locator('.entry h3').allTextContents()).sort(), names);
  assert.ok(!(await page.isVisible('#more')));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);

  await page.goto(origin + '/#stack-live');
  await page.waitForURL(origin + '/guide.html#stack-live');
  assert.equal(await page.locator('#stack-live').count(), 1);
  assert.equal(
    await page.locator('a[href*="flock.forgesworn.dev"],a[href*="kithmoot.forgesworn.dev"]').count(),
    0,
  );
  const plain = await open(false);
  assert.equal(await plain.locator('article:visible').count(), 6);
  assert.ok(await plain.isVisible('a[href="/guide.html"]'));

  // Inspect navigation only. Media sessions use separate lifecycle fixtures.
  const invite = '?q=preview&t=3&at=123456';
  await page.route(origin + '/live-media.html*', (route) =>
    route.fulfill({ contentType: 'text/html', body: 'Room' }),
  );
  await page.goto(origin + '/' + invite, { waitUntil: 'commit' });
  await page.waitForURL(origin + '/live-media.html' + invite);
  assert.deepEqual(issues, []);
  console.log(
    'Passed',
    live ? 'live' : 'local',
    'homepage,',
    names.length,
    'projects, QR, call example, guide and invitation navigation',
  );
} finally {
  await browser.close();
}
