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

async function assertLinks(page, base, routes) {
  const internal = new Map();
  const external = new Set();
  for (const route of routes) {
    await page.goto(base + route, { waitUntil: 'domcontentloaded' });
    const links = await page.locator('a[href]').evaluateAll(items => items.map(a => a.href));
    for (const value of links) {
      const url = new URL(value);
      if (url.origin === new URL(base).origin) {
        assert.ok(url.pathname.startsWith(new URL(base).pathname + '/'), 'Link fora do site: ' + value);
        const fragment = url.hash ? decodeURIComponent(url.hash.slice(1)) : '';
        url.hash = '';
        if (!internal.has(url.href)) internal.set(url.href, new Set());
        if (fragment) internal.get(url.href).add(fragment);
      } else {
        assert.equal(url.protocol, 'https:', 'Link externo deve usar HTTPS: ' + value);
        external.add(value.split('#')[0]);
      }
    }
  }
  for (const [url, fragments] of internal) {
    let response;
    try { response = await page.goto(url, { waitUntil: 'domcontentloaded' }); }
    catch (error) { throw new Error('Página interna indisponível: ' + url, { cause: error }); }
    assert.ok(response?.ok(), 'Página interna indisponível: ' + url);
    for (const fragment of fragments) {
      const found = await page.evaluate(id => !!document.getElementById(id) || !!document.getElementsByName(id).length, fragment);
      assert.ok(found, 'Âncora inexistente: ' + url + '#' + fragment);
    }
  }
  return external;
}

async function assertExternalLinks(links, request = fetch, warn = message => console.warn('::warning::' + message)) {
  await Promise.all([...links].map(async value => {
    const url = new URL(value);
    assert.equal(url.protocol, 'https:');
    assert.ok(!url.username && !url.password && !url.port, 'Endereço externo inseguro');
    let response;
    try {
      response = await request(value, { method: 'GET', signal: AbortSignal.timeout(20000), redirect: 'follow' });
      await response.body?.cancel();
    } catch {
      warn('Link externo não verificado (falha de conexão ou tempo esgotado): ' + value);
      return;
    }
    if (!response.ok && (response.status >= 500 || [401, 403, 408, 429].includes(response.status))) {
      warn('Link externo não verificado (HTTP ' + response.status + '): ' + value);
      return;
    }
    assert.ok(response.ok, 'Link externo indisponível (' + response.status + '): ' + value);
  }));
}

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
        const contents = await readFile(file);
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(contents);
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
    const allRoutes = ['/', '/404.html', '/estudos/', ...chapters.map(file => '/estudos/' + file)];
    const external = await assertLinks(page, base, allRoutes);
    await assertExternalLinks(external);
    await assert.rejects(() => assertExternalLinks(new Set(['https://example.invalid/ausente']), async () => ({ ok: false, status: 404 })), /404/);
    const warnings = [];
    const fakeLinks = new Set(['https://example.invalid/instavel', 'https://example.invalid/timeout']);
    await assertExternalLinks(fakeLinks, async url => {
      if (url.endsWith('/timeout')) throw new Error('timeout simulado');
      return { ok: false, status: 503 };
    }, message => warnings.push(message));
    assert.equal(warnings.length, 2);
    assert.ok(warnings.some(message => message.includes('/instavel') && message.includes('503')));
    assert.ok(warnings.some(message => message.includes('/timeout') && message.includes('conexão')));
    const faulty = await browser.newContext();
    await faulty.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await faulty.route(base + '/erro-link/', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<a href="../pagina-inexistente.html">Teste</a>' }));
    const faultyPage = await faulty.newPage();
    await assert.rejects(() => assertLinks(faultyPage, base, ['/erro-link/']), /Página interna indisponível/);
    await faulty.close();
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
