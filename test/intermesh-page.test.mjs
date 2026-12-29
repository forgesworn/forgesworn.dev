import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const htmlPath = new URL('../site/intermesh/index.html', import.meta.url);
const cssPath = new URL('../site/intermesh/intermesh.css', import.meta.url);
const sitemapPath = new URL('../site/sitemap.xml', import.meta.url);

test('intermesh landing page is static, self-hosted, and OPSEC clean', () => {
  const html = readFileSync(htmlPath, 'utf8');
  const css = readFileSync(cssPath, 'utf8');
  const sitemap = readFileSync(sitemapPath, 'utf8');

  assert.match(html, /rel="canonical"\s+href="https:\/\/forgesworn\.dev\/intermesh\/"/);
  assert.match(sitemap, /https:\/\/forgesworn\.dev\/intermesh\//);

  // Strip the single ld+json metadata tag before asserting no executable <script> tags exist.
  const withoutJsonLd = html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '');
  assert.doesNotMatch(withoutJsonLd, /<script\b/i, 'intermesh page must remain script-free');

  for (const text of [html, css]) {
    assert.doesNotMatch(text, /fonts\.googleapis\.com|cdnjs|unpkg|jsdelivr/i, 'no third-party font or CDN assets');
    assert.doesNotMatch(text, /\u2014/, 'no em dashes');
    assert.doesNotMatch(text, /db2fac98|9ea1b314|3e8c07ec|eb57906a|e8f60ac9|\/Users\//i, 'no bench IDs or host paths');
  }
});

test('generated guide page links intermesh to its dedicated website', () => {
  const guide = readFileSync(new URL('../site/guide.html', import.meta.url), 'utf8');
  assert.match(guide, /href="https:\/\/forgesworn\.dev\/intermesh\/"/);
});
