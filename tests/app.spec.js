import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { enterApp, findMp3Frame } from './helpers.js';

test('boot, crossfade between formulas and stop cleanly', async ({ page }) => {
  await enterApp(page);
  await expect.poll(() => page.evaluate(() => state.active && state.active.id)).toBe('d0');

  await page.click('#next-btn');
  await expect.poll(() => page.evaluate(() => state.active && state.active.id)).toBe('d1');
  await expect.poll(() => page.evaluate(() => state.isCF)).toBe(true);
  await expect.poll(() => page.evaluate(() => audio.cur)).toBe('B');
  await expect.poll(() => page.evaluate(() => state.isCF), { timeout: 7000 }).toBe(false);

  const layers = await page.evaluate(() => ({
    a: audio.layers.A.nodes.length,
    b: audio.layers.B.nodes.length,
    gains: [audio.layers.A.gain.gain.value, audio.layers.B.gain.gain.value],
  }));
  expect([layers.a, layers.b].filter((n) => n > 0).length).toBe(1);
  expect(Math.max(layers.gains[0], layers.gains[1])).toBeGreaterThan(0.9);

  await page.click('#stop-btn');
  await expect.poll(() => page.evaluate(() => state.isPlaying)).toBe(false);
  expect(await page.evaluate(() => audio.layers.A.nodes.length + audio.layers.B.nodes.length)).toBe(0);
  expect(await page.locator('#timer-cap').textContent()).toBe('Epoch Timer');
});

test('mode picker: Turing, Markov, Perlin Drift and persistence', async ({ page }) => {
  await enterApp(page);

  await page.click('#gen-mode-btn');
  await expect(page.locator('#gen-picker')).toBeVisible();
  await expect(page.locator('#gen-picker .gen-opt')).toHaveCount(9);

  await page.click('.gen-opt[data-mode="turing"]');
  await expect(page.locator('#gen-picker')).toBeHidden();
  await expect.poll(() => page.evaluate(() => state.genMode)).toBe('turing');
  expect(await page.locator('#gen-mode-btn span').textContent()).toBe('⊞');
  expect(await page.evaluate(() => !!audio.genTimer)).toBe(true);
  await expect.poll(() => page.locator('#sr-status').textContent()).toContain('Turing');

  await page.click('#gen-mode-btn');
  await page.click('.gen-opt[data-mode="markov"]');
  await expect.poll(() => page.evaluate(() => state.genMode)).toBe('markov');
  await expect.poll(() => page.evaluate(() => audio.markov.degree), { timeout: 5000 }).toBeGreaterThan(0);

  await page.click('#gen-mode-btn');
  await page.click('[data-drift-toggle]');
  expect(await page.evaluate(() => state.drift)).toBe(true);
  await expect(page.locator('#gen-picker')).toBeVisible();
  const mod1 = await page.evaluate(() => ({ ...audio.mod }));
  await page.waitForTimeout(800);
  const mod2 = await page.evaluate(() => ({ ...audio.mod }));
  expect(Math.abs(mod1.temperature - mod2.temperature) + Math.abs(mod1.tune - mod2.tune)).toBeGreaterThan(0.0001);
  expect(await page.evaluate(() => Math.abs(audio.mod.temperature) + Math.abs(audio.mod.polarity))).toBeGreaterThan(0.001);
  expect(await page.locator('#gen-mode-btn').evaluate((el) => el.classList.contains('drift-on'))).toBe(true);
  await page.click('#gen-picker-close');

  await page.waitForTimeout(500); // saveState debounce
  await page.reload();
  await page.locator('#intro-overlay').waitFor({ state: 'visible', timeout: 15000 });
  expect(await page.evaluate(() => ({ mode: state.genMode, drift: state.drift }))).toEqual({ mode: 'markov', drift: true });
  await expect(page.locator('#gen-mode-btn')).toHaveClass(/drift-on/);
  await page.click('#enter-btn');
  await expect.poll(() => page.evaluate(() => ({
    playing: state.isPlaying, mode: state.genMode, drift: state.drift, timer: !!driftTimer, gen: !!audio.genTimer,
  }))).toEqual({ playing: true, mode: 'markov', drift: true, timer: true, gen: true });

  await page.click('#stop-btn');
  await expect.poll(() => page.evaluate(() => ({
    playing: state.isPlaying, timer: driftTimer, mod: audio.mod.temperature, drift: state.drift,
  }))).toEqual({ playing: false, timer: null, mod: 0, drift: true });
});

test('enter resumes restored formula; deep-link intents start sessions', async ({ page }) => {
  await enterApp(page);
  await page.locator('.nav-chip', { hasText: 'Genesis' }).click();
  await page.locator('.formula-card', { hasText: 'Double Helix' }).click();
  await expect.poll(() => page.evaluate(() => state.active && state.active.id)).toBe('dna');
  await page.waitForTimeout(500); // saveState debounce

  await page.reload();
  await page.locator('#intro-overlay').waitFor({ state: 'visible', timeout: 15000 });
  expect(await page.evaluate(() => state.active && state.active.id)).toBe('dna');
  await page.click('#enter-btn');
  await expect.poll(() => page.evaluate(() => ({
    playing: state.isPlaying, active: state.active && state.active.id,
  }))).toEqual({ playing: true, active: 'dna' });

  await page.goto('/echo-manifold/?intent=timed&minutes=10');
  await page.locator('#intro-overlay').waitFor({ state: 'visible', timeout: 15000 });
  await page.click('#enter-btn');
  await expect.poll(() => page.evaluate(() => activeSession && ({
    id: activeSession.intentId, minutes: activeSession.minutes, endsAt: !!activeSession.endsAt, active: state.active && state.active.id,
  }))).toEqual({ id: 'timed', minutes: 10, endsAt: true, active: 'd4' });

  // Marketing session card launches the app with that intent.
  await page.goto('/echo-manifold/why.html');
  const card = page.locator('a.intent[href="./?intent=meditation"]');
  await expect(card).toHaveCount(1);
  await card.click();
  await page.locator('#intro-overlay').waitFor({ state: 'visible', timeout: 15000 });
  await page.click('#enter-btn');
  await expect.poll(() => page.evaluate(() => activeSession && activeSession.label)).toBe('Meditation');
  expect(await page.evaluate(() => state.active && state.active.id)).toBe('sch');
});

test('REC encodes MP3 in a worker, honors bitrate, and falls back lazily', async ({ page }, testInfo) => {
  await enterApp(page);
  // lamejs is lazy-loaded now: not fetched/executed on initial load.
  expect(await page.evaluate(() => typeof lamejs)).toBe('undefined');

  await page.click('#info-btn');
  await page.click('#tab-export');
  await page.click('.export-bitrate[data-bitrate="320"]');
  await expect.poll(() => page.evaluate(() => mp3Bitrate)).toBe(320);
  await page.click('#close-modal');

  await page.evaluate(() => {
    window.__workers = 0;
    const OW = window.Worker;
    window.Worker = function (...args) { window.__workers++; return new OW(...args); };
    window.Worker.prototype = OW.prototype;
  });

  await page.click('#rec-btn');
  await page.waitForTimeout(1500);
  await expect(page.locator('#rec-btn')).toHaveClass(/recording/);
  const dlPromise = page.waitForEvent('download', { timeout: 15000 });
  await page.click('#rec-btn');
  const dl = await dlPromise;
  const file = testInfo.outputPath('rec-320.mp3');
  await dl.saveAs(file);
  const buf = fs.readFileSync(file);
  expect(buf.length).toBeGreaterThan(5000);
  const idx = findMp3Frame(buf);
  expect(idx).toBeGreaterThanOrEqual(0);
  expect(buf[idx + 2] >> 4).toBe(14); // MPEG1 Layer III bitrate index 14 = 320 kbps
  expect(dl.suggestedFilename()).toMatch(/\.mp3$/);
  expect(await page.evaluate(() => window.__workers)).toBe(1);
  expect(await page.evaluate(() => typeof lamejs)).toBe('undefined');
  await expect.poll(() => page.locator('#toast').textContent(), { timeout: 10000 }).toContain('320 kbps');
  await expect.poll(() => page.locator('#rec-btn').isDisabled(), { timeout: 10000 }).toBe(false);

  // Fallback path: no Worker -> lazy-loads lamejs on demand, encodes at <=192 kbps.
  await page.evaluate(() => { window.Worker = undefined; });
  await page.click('#rec-btn');
  await page.waitForTimeout(1200);
  const dl2Promise = page.waitForEvent('download', { timeout: 25000 });
  await page.click('#rec-btn');
  const dl2 = await dl2Promise;
  const file2 = testInfo.outputPath('rec-fallback.mp3');
  await dl2.saveAs(file2);
  const buf2 = fs.readFileSync(file2);
  const idx2 = findMp3Frame(buf2);
  expect(idx2).toBeGreaterThanOrEqual(0);
  expect(buf2[idx2 + 2] >> 4).toBe(11); // <= 192 kbps fallback
  expect(await page.evaluate(() => typeof lamejs)).toBe('object');
  await expect.poll(() => page.locator('#toast').textContent(), { timeout: 10000 }).toContain('Saved MP3');
});

test('theme persists between app and marketing page; keyboard shortcuts work', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/echo-manifold/why.html');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.click('#theme-toggle');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => localStorage.getItem('echo-theme'))).toBe('light');

  await enterApp(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.click('#theme-btn');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => localStorage.getItem('echo-theme'))).toBe('dark');
  await page.goto('/echo-manifold/why.html');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await enterApp(page);
  await page.keyboard.press('m');
  await expect(page.locator('#gen-picker')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#gen-picker')).toBeHidden();
  await page.keyboard.press('?');
  await expect(page.locator('#info-modal')).not.toHaveClass(/modal-closed/);
  await expect(page.locator('#tab-about')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#pane-about')).toContainText('M mode picker');
  await page.keyboard.press('Escape');
  await expect(page.locator('#info-modal')).toHaveClass(/modal-closed/);
});

test('responsive: no horizontal overflow on app and marketing page', async ({ page }) => {
  const viewports = [[320, 640], [390, 844], [768, 900], [1024, 768], [1440, 900]];
  await enterApp(page);
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    const m = await page.evaluate(() => {
      const am = document.querySelector('.app-main');
      const island = document.querySelector('.island').getBoundingClientRect();
      return {
        de: document.documentElement.scrollWidth,
        vw: innerWidth,
        am: am.scrollWidth - am.clientWidth,
        islandL: island.left,
        islandR: island.right,
      };
    });
    expect(m.de, `app ${width}px doc`).toBeLessThanOrEqual(m.vw);
    expect(m.am, `app ${width}px main`).toBeLessThanOrEqual(1);
    expect(m.islandL).toBeGreaterThanOrEqual(-1);
    expect(m.islandR).toBeLessThanOrEqual(m.vw + 1);
  }

  await page.setViewportSize({ width: 320, height: 640 });
  await page.click('#session-btn');
  const sheet = await page.evaluate(() => {
    const s = document.querySelector('#info-modal .sheet').getBoundingClientRect();
    const body = document.querySelector('.sheet-body');
    const tabs = document.querySelector('.sheet-tabs');
    return {
      right: s.right,
      bodyOverflow: body.scrollWidth - body.clientWidth,
      tabsOverflow: tabs.scrollWidth - tabs.clientWidth,
    };
  });
  expect(sheet.right).toBeLessThanOrEqual(321);
  expect(sheet.bodyOverflow).toBe(0);
  expect(sheet.tabsOverflow).toBe(0);

  await page.goto('/echo-manifold/why.html');
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(overflow, `why ${width}px`).toBeLessThanOrEqual(0);
  }
});

test('PWA service worker precaches core offline assets', async ({ request }) => {
  const res = await request.get('/echo-manifold/sw.js');
  expect(res.ok()).toBe(true);
  const sw = await res.text();
  for (const asset of ['index.html', 'why.html', 'mp3-worker.js', 'lamejs.min.js']) {
    expect(sw).toContain(`url:"${asset}"`);
  }
  expect(sw).not.toContain('marketing/');
});
