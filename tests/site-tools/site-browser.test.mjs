import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from './node_modules/playwright/index.mjs';
import { buildSite } from '../../scripts/build-site.mjs';
import test from 'node:test';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css',
  '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ttf': 'font/ttf', '.xml': 'application/xml',
  '.txt': 'text/plain'
};

async function assertRendered(page, url) {
  const failures = [];
  const failed = request => failures.push(request.resourceType());
  const response = res => { if (res.status() >= 400) failures.push('HTTP ' + res.status()); };
  page.on('requestfailed', failed);
  page.on('response', response);
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
    await page.evaluate(async () => {
      await document.fonts.ready;
      for (const family of ['Manrope', 'Space Grotesk', 'IBM Plex Mono']) {
        const loaded = await document.fonts.load('16px "' + family + '"');
        if (!loaded.length) throw new Error('Font missing');
      }
      for (const image of document.images) await image.decode();
      const backgrounds = new Set();
      for (const element of document.querySelectorAll('*')) {
        for (const match of getComputedStyle(element).backgroundImage.matchAll(/url\(["']?([^"')]+)["']?\)/g)) backgrounds.add(match[1]);
      }
      for (const url of backgrounds) {
        const image = new Image();
        image.src = url;
        await image.decode();
      }
    });
    const state = await page.evaluate(() => ({
      document: document.doctype?.name,
      header: !!document.querySelector('.site-header'),
      content: !!document.querySelector('main#conteudo'),
      styles: [...document.querySelectorAll('link[rel="stylesheet"]')].every(link =>
        !!link.sheet && !link.disabled && link.sheet.cssRules.length > 0),
      styleCount: document.querySelectorAll('link[rel="stylesheet"]').length,
      color: getComputedStyle(document.body).backgroundColor,
      images: [...document.images].every(image => image.complete && image.naturalWidth > 0),
      imageCount: document.images.length,
      unresolved: document.documentElement.outerHTML.includes('{{BASE}}'),
      overflow: document.documentElement.scrollWidth > innerWidth
    }));
    assert.equal(state.document, 'html', 'Document shell missing');
    assert.ok(state.header && state.content, 'Document shell missing');
    assert.ok(state.styles && state.styleCount > 0, 'CSS missing');
    assert.equal(state.color, 'rgb(17, 9, 25)', 'Purple theme missing');
    assert.ok(state.images && state.imageCount > 0, 'Image missing');
    assert.equal(state.unresolved, false, 'Unresolved asset base');
    assert.equal(state.overflow, false, 'Horizontal overflow');
    assert.deepEqual(failures, [], 'Asset request failed');
  } finally {
    page.off('requestfailed', failed);
    page.off('response', response);
  }
}

test('site completo carrega CSS, fontes e imagens; falhas bloqueiam a publicação', { timeout: 180000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'runavolt-browser-'));
  let server, browser;
  try {
    await buildSite({ outDir: root });
    const mount = '/site-lab';
    // Serves only this disposable static output. No proxy, collector or runtime data.
    server = createServer(async (req, res) => {
      try {
        const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
        if (!pathname.startsWith(mount + '/')) { res.writeHead(404).end(); return; }
        const localPath = pathname.slice(mount.length);
        const file = path.resolve(root, '.' + localPath + (localPath.endsWith('/') ? 'index.html' : ''));
        if (!file.startsWith(root + path.sep)) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(await readFile(file));
      } catch { res.writeHead(404).end(); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    const base = origin + mount;
    browser = await chromium.launch({ headless: true, executablePath: process.env.SITE_TEST_BROWSER || undefined });
    const context = await browser.newContext();
    // Tests must never contact production or a third-party resource.
    await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    const page = await context.newPage();
    const chapters = (await readdir(path.join(root, 'estudos'))).filter(file => /^\d.*\.html$/.test(file));
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const routes = width === 1440
        ? ['/', '/404.html', '/estudos/', ...chapters.map(file => '/estudos/' + file)]
        : ['/', '/estudos/', '/estudos/' + chapters[0]];
      for (const route of routes) await assertRendered(page, base + route);
    }
    await context.close();

    // Deliberate defects are injected in the test browser only, never into source.
    const defects = [
      ['CSS ausente', '**/assets/styles.css*', route => route.fulfill({ status: 404, body: '' })],
      ['imagem corrompida', '**/assets/brand/runavolt.svg', route => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: 'not-an-image' })],
      ['imagem de fundo corrompida', '**/assets/orbit.svg', route => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: 'not-an-image' })],
      ['fonte ausente', '**/assets/fonts/*.ttf', route => route.fulfill({ status: 404, body: '' })],
      ['tema branco', '**/assets/styles.css*', async route => {
        const css = await readFile(path.join(root, 'assets/styles.css'), 'utf8');
        await route.fulfill({ status: 200, contentType: 'text/css', body: css + '\nbody{background:white!important}' });
      }],
      ['fragmento sem layout', base + '/', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<section>Fragmento fictício</section>' })],
      ['caminho absoluto incompatível com Pages', base + '/', async route => {
        const html = await readFile(path.join(root, 'index.html'), 'utf8');
        await route.fulfill({ status: 200, contentType: 'text/html', body: html.replace('./assets/styles.css', '/assets/styles.css') });
      }]
    ];
    for (const [label, pattern, inject] of defects) {
      const isolated = await browser.newContext();
      await isolated.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
      await isolated.route(pattern, inject);
      const broken = await isolated.newPage();
      await assert.rejects(() => assertRendered(broken, base + '/'), undefined, label + ' não bloqueou');
      await isolated.close();
    }
  } finally {
    await browser?.close();
    if (server) await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});
