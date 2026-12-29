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

test('creative flow: five improvisation modes in sessions, deep links and marketing', async ({ page }) => {
  await enterApp(page);
  await page.click('#session-btn');
  await expect(page.locator('#session-grid .session-group-title')).toContainText('Five Modes of Creative Flow');
  await expect(page.locator('.intent-card[data-intent^="flow-"]')).toHaveCount(5);
  await expect(page.locator('.intent-card[data-intent^="flow-"] .intent-practice')).toHaveCount(5);
  await expect(page.locator('.intent-card[data-intent="flow-listen"] .intent-name')).toHaveText('Listen');
  await expect(page.locator('.intent-card[data-intent="flow-surge"] .intent-practice')).toContainText('Raise the intensity');

  await page.click('[data-intent-start="flow-pulse"]');
  await expect.poll(() => page.evaluate(() => ({
    playing: state.isPlaying, mode: state.genMode, drift: state.drift,
    active: state.active && state.active.id, label: activeSession && activeSession.label,
  }))).toEqual({ playing: true, mode: 'euclid', drift: false, active: 'v369', label: 'Pulse' });

  await page.click('#session-btn');
  await page.click('[data-intent-start="flow-drift"]');
  await expect.poll(() => page.evaluate(() => ({
    playing: state.isPlaying, mode: state.genMode, drift: state.drift,
    active: state.active && state.active.id, label: activeSession && activeSession.label, timer: !!driftTimer,
  }))).toEqual({ playing: true, mode: 'chaos', drift: true, active: 'dy', label: 'Drift', timer: true });
  await expect(page.locator('#gen-mode-btn')).toHaveClass(/drift-on/);

  await page.goto('/echo-manifold/?intent=flow-weave');
  await page.locator('#intro-overlay').waitFor({ state: 'visible', timeout: 15000 });
  await page.click('#enter-btn');
  await expect.poll(() => page.evaluate(() => ({
    label: activeSession && activeSession.label, active: state.active && state.active.id,
    mode: state.genMode, drift: state.drift,
  }))).toEqual({ label: 'Weave', active: 'tn', mode: 'markov', drift: false });

  await page.goto('/echo-manifold/why.html');
  await expect(page.locator('a.intent[href^="./?intent=flow-"]')).toHaveCount(5);
  await page.click('a.intent[href="./?intent=flow-listen"]');
  await page.locator('#intro-overlay').waitFor({ state: 'visible', timeout: 15000 });
  await page.click('#enter-btn');
  await expect.poll(() => page.evaluate(() => ({
    label: activeSession && activeSession.label, active: state.active && state.active.id,
    mode: state.genMode, drift: state.drift,
  }))).toEqual({ label: 'Listen', active: 'dm', mode: 'eno', drift: false });
});

test('base frequency: 3-digit entry retunes engine, updates status and persists', async ({ page }) => {
  await enterApp(page);
  const freqOf = () => page.evaluate(() => audio.layers.A.tuners[0].node.frequency.value);
  await expect(page.locator('#base-freq-input')).toHaveValue('432');
  await expect(page.locator('#status-tag-text')).toHaveText('432HZ ALIGNED');
  await expect.poll(freqOf, { timeout: 3000 }).toBeCloseTo(216, 0);

  await page.fill('#base-freq-input', '528');
  await expect.poll(() => page.evaluate(() => state.baseFreq)).toBe(528);
  await expect(page.locator('#status-tag-text')).toHaveText('528HZ ALIGNED');
  await expect.poll(freqOf, { timeout: 3000 }).toBeCloseTo(264, 0);

  // Semitone Tune stacks on top of the base reference.
  await page.click('#tune-up');
  await expect(page.locator('#tune-display')).toHaveText('+1');
  await expect.poll(freqOf, { timeout: 3000 }).toBeCloseTo(264 * Math.pow(2, 1 / 12), 0);

  // Invalid entries revert to the last valid value.
  await page.fill('#base-freq-input', '99');
  await page.keyboard.press('Enter');
  await expect(page.locator('#base-freq-input')).toHaveValue('528');
  expect(await page.evaluate(() => state.baseFreq)).toBe(528);
  await expect.poll(() => page.locator('#toast').textContent()).toContain('3-digit');

  await page.fill('#base-freq-input', '000');
  await page.locator('#base-freq-input').blur();
  await expect(page.locator('#base-freq-input')).toHaveValue('528');
  expect(await page.evaluate(() => state.baseFreq)).toBe(528);

  // Non-digits are stripped; a valid 3-digit number applies immediately.
  await page.fill('#base-freq-input', '4x4');
  await expect(page.locator('#base-freq-input')).toHaveValue('44');
  await page.fill('#base-freq-input', '440');
  await expect.poll(() => page.evaluate(() => state.baseFreq)).toBe(440);
  await expect(page.locator('#status-tag-text')).toHaveText('440HZ ALIGNED');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(450);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('echo-state')).tuning)).toBe(1);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('echo-state')).baseFreq)).toBe(440);

  await page.reload();
  await page.locator('#intro-overlay').waitFor({ state: 'visible', timeout: 15000 });
  await expect(page.locator('#base-freq-input')).toHaveValue('440');
  await expect(page.locator('#status-tag-text')).toHaveText('440HZ ALIGNED');
  await page.click('#enter-btn');
  await expect.poll(() => page.evaluate(() => state.baseFreq)).toBe(440);
  await expect.poll(freqOf, { timeout: 3000 }).toBeCloseTo(216 * (440 / 432) * Math.pow(2, 1 / 12), 0);
});

test('tuning tab: welcome hint, harmonic presets and typed base stay in sync with header', async ({ page }) => {
  await page.goto('/echo-manifold/');
  await page.locator('#intro-overlay').waitFor({ state: 'visible', timeout: 15000 });
  await expect(page.locator('#intro-base-hint')).toBeVisible();
  await expect(page.locator('#intro-base-hint')).toContainText('432 Hz');
  await expect(page.locator('#intro-base-hint')).toContainText('? → Tuning');
  await page.click('#enter-btn');
  await expect.poll(() => page.evaluate(() => state.isPlaying), { timeout: 10000 }).toBe(true);

  await page.click('#info-btn');
  await page.click('#tab-tuning');
  await expect(page.locator('#pane-tuning')).toBeVisible();
  await expect(page.locator('#tuning-base-input')).toHaveValue('432');
  await expect(page.locator('#tuning-readout')).toContainText('Natural · Earth');
  await expect(page.locator('#tuning-readout')).toContainText('1.000×');
  await expect(page.locator('#tuning-base-presets .tuning-preset')).toHaveCount(12);
  await expect(page.locator('.tuning-preset[data-base-preset="432"]')).toHaveAttribute('aria-checked', 'true');

  // Select 528 Hz from the preset pills.
  await page.click('.tuning-preset[data-base-preset="528"]');
  await expect.poll(() => page.evaluate(() => state.baseFreq)).toBe(528);
  await expect(page.locator('#tuning-base-input')).toHaveValue('528');
  await expect(page.locator('#base-freq-input')).toHaveValue('528');
  await expect(page.locator('#status-tag-text')).toHaveText('528HZ ALIGNED');
  await expect(page.locator('#tuning-readout')).toContainText('Transformation');
  await expect(page.locator('#tuning-readout')).toContainText('1.222×');
  await expect(page.locator('.tuning-preset[data-base-preset="528"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.tuning-preset[data-base-preset="432"]')).toHaveAttribute('aria-checked', 'false');

  // Semitone transpose is mirrored between the Tuning tab and header cluster.
  await page.click('#tuning-tune-up');
  await expect(page.locator('#tuning-tune-display')).toHaveText('+1');
  await expect(page.locator('#tune-display')).toHaveText('+1');
  const freqOf = () => page.evaluate(() => audio.layers.A.tuners[0].node.frequency.value);
  await expect.poll(freqOf, { timeout: 3000 }).toBeCloseTo(216 * (528 / 432) * Math.pow(2, 1 / 12), 0);

  // Type a custom 3-digit harmonic base in the Tuning tab.
  await page.fill('#tuning-base-input', '433');
  await expect.poll(() => page.evaluate(() => state.baseFreq)).toBe(433);
  await expect(page.locator('#base-freq-input')).toHaveValue('433');
  await expect(page.locator('#status-tag-text')).toHaveText('433HZ ALIGNED');
  await expect(page.locator('#tuning-readout')).toContainText('Custom');
  await expect(page.locator('.tuning-preset[data-base-preset="528"]')).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('#tuning-base-input')).not.toHaveClass(/invalid/);

  // Typing a non-preset value works; invalid values revert.
  await page.fill('#tuning-base-input', '99');
  await page.keyboard.press('Enter');
  await expect(page.locator('#tuning-base-input')).toHaveValue('433');
  expect(await page.evaluate(() => state.baseFreq)).toBe(433);

  // Persisted state updates the welcome-screen hint on reload.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(450);
  await page.reload();
  await page.locator('#intro-overlay').waitFor({ state: 'visible', timeout: 15000 });
  await expect(page.locator('#intro-base-hint')).toContainText('433 Hz');
  await expect(page.locator('#intro-base-hint')).toContainText('? → Tuning');
  await expect(page.locator('#base-freq-input')).toHaveValue('433');
  await expect(page.locator('#status-tag-text')).toHaveText('433HZ ALIGNED');
});

test('modulation matrix: slots route continuous sources to targets with bipolar depth and persist', async ({ page }) => {
  await enterApp(page);
  await page.click('#info-btn');
  await page.click('#tab-mod');
  await expect(page.locator('#pane-mod')).toBeVisible();
  await expect(page.locator('#mod-slots .mod-slot')).toHaveCount(4);
  await expect(page.locator('[data-mod-toggle="0"]')).toHaveAttribute('aria-checked', 'false');
  expect(await page.evaluate(() => ({ timer: !!driftTimer, mod: audio.mod.temperature }))).toEqual({ timer: false, mod: 0 });

  // Slot 1: Perlin → Thermal (default settings) — timer starts and offsets evolve smoothly.
  await page.click('[data-mod-toggle="0"]');
  await expect.poll(() => page.evaluate(() => state.modSlots[0].on)).toBe(true);
  await expect.poll(() => page.evaluate(() => !!driftTimer)).toBe(true);
  await expect(page.locator('[data-mod-toggle="0"]')).toHaveAttribute('aria-checked', 'true');
  const perlinSamples = await page.evaluate(async () => {
    const vals = [];
    for (let i = 0; i < 6; i++) { vals.push(audio.mod.temperature); await new Promise(r => setTimeout(r, 130)); }
    return vals;
  });
  expect(Math.max(...perlinSamples.map(Math.abs))).toBeGreaterThan(0.001);
  expect(new Set(perlinSamples.map(v => v.toFixed(4))).size).toBeGreaterThan(1);

  // Slot 2: LFO Sine → Resonance depth 80 fast — filter Q swings around the 10 base.
  await page.click('[data-mod-toggle="1"]');
  await page.selectOption('[data-mod-source="1"]', 'lfo');
  await page.selectOption('[data-mod-target="1"]', 'resonance');
  await page.selectOption('[data-mod-rate="1"]', 'fast');
  await page.locator('[data-mod-depth="1"]').evaluate((el) => { el.value = '80'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await expect.poll(() => page.evaluate(() => state.modSlots[1])).toMatchObject({ on: true, source: 'lfo', target: 'resonance', rate: 'fast', depth: 80 });
  await expect(page.locator('[data-mod-depth-val="1"]')).toHaveText('+80%');
  const qSamples = await page.evaluate(async () => {
    const vals = [];
    for (let i = 0; i < 10; i++) { vals.push(audio.filter.Q.value); await new Promise(r => setTimeout(r, 150)); }
    return vals;
  });
  expect(Math.max(...qSamples) - Math.min(...qSamples)).toBeGreaterThan(0.15);
  expect(Math.max(...qSamples)).toBeGreaterThan(9);
  expect(Math.min(...qSamples)).toBeLessThan(11);

  // Slot 3: negative depth on Tune uses the ±12 semitone scale.
  await page.selectOption('[data-mod-source="2"]', 'lfo');
  await page.selectOption('[data-mod-target="2"]', 'tune');
  await page.selectOption('[data-mod-rate="2"]', 'fast');
  await page.locator('[data-mod-depth="2"]').evaluate((el) => { el.value = '-100'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.click('[data-mod-toggle="2"]');
  await expect.poll(() => page.evaluate(() => state.modSlots[2])).toMatchObject({ on: true, source: 'lfo', target: 'tune', depth: -100, rate: 'fast' });
  await expect(page.locator('[data-mod-depth-val="2"]')).toHaveText('-100%');
  const tuneSamples = await page.evaluate(async () => {
    const vals = [];
    for (let i = 0; i < 8; i++) { vals.push(audio.mod.tune); await new Promise(r => setTimeout(r, 180)); }
    return vals;
  });
  expect(Math.max(...tuneSamples.map(Math.abs))).toBeGreaterThan(0.3);
  expect(Math.max(...tuneSamples)).toBeLessThanOrEqual(12.001);
  expect(Math.min(...tuneSamples)).toBeGreaterThanOrEqual(-12.001);

  // Persist across reload; modulation resumes with ENGAGE; disabling all slots stops & clears.
  await page.waitForTimeout(450);
  await page.reload();
  await page.locator('#intro-overlay').waitFor({ state: 'visible', timeout: 15000 });
  expect(await page.evaluate(() => state.modSlots.slice(0, 3).map(s => [s.on, s.source, s.target, s.depth, s.rate]))).toEqual([
    [true, 'perlin', 'temperature', 25, 'med'],
    [true, 'lfo', 'resonance', 80, 'fast'],
    [true, 'lfo', 'tune', -100, 'fast'],
  ]);
  await page.click('#enter-btn');
  await expect.poll(() => page.evaluate(() => ({ playing: state.isPlaying, timer: !!driftTimer })), { timeout: 10000 }).toEqual({ playing: true, timer: true });
  await expect.poll(() => page.evaluate(() => Math.abs(audio.mod.temperature) + Math.abs(audio.mod.resonance) + Math.abs(audio.mod.tune)), { timeout: 3000 }).toBeGreaterThan(0.001);

  await page.click('#info-btn');
  await page.click('#tab-mod');
  await expect(page.locator('[data-mod-target="1"]')).toHaveValue('resonance');
  await expect(page.locator('[data-mod-depth="2"]')).toHaveValue('-100');
  await page.click('[data-mod-toggle="0"]');
  await page.click('[data-mod-toggle="1"]');
  await page.click('[data-mod-toggle="2"]');
  await expect.poll(() => page.evaluate(() => ({ timer: !!driftTimer, t: audio.mod.temperature, r: audio.mod.resonance, u: audio.mod.tune }))).toEqual({ timer: false, t: 0, r: 0, u: 0 });
});

test('session length: presets, custom minutes and open-ended apply to any intent, persist and deep-link', async ({ page }) => {
  await enterApp(page);
  await page.click('#session-btn');
  await expect(page.locator('#session-settings')).toBeVisible();
  await expect(page.locator('#session-settings .session-length-pill')).toHaveCount(9);

  // Pick 15m and start a creative-flow session (previously always open-ended).
  await page.click('.session-length-pill[data-session-minutes="15"]');
  await expect.poll(() => page.evaluate(() => getSessionMinutes())).toBe(15);
  expect(await page.evaluate(() => localStorage.getItem('echo-session-minutes'))).toBe('15');
  await expect(page.locator('#session-length-readout')).toHaveText('15 min');
  await page.click('[data-intent-start="flow-listen"]');
  await expect.poll(() => page.evaluate(() => activeSession && ({
    label: activeSession.label, minutes: activeSession.minutes, timed: !!activeSession.endsAt, form: activeSession.formId,
  }))).toEqual({ label: 'Listen', minutes: 15, timed: true, form: 'steady' });
  const span = await page.evaluate(() => activeSession.endsAt - activeSession.startedAt);
  expect(span).toBeGreaterThan(15 * 60000 - 5000);
  expect(span).toBeLessThan(15 * 60000 + 5000);
  await page.click('#stop-btn');
  await expect.poll(() => page.evaluate(() => state.isPlaying)).toBe(false);

  // Custom length.
  await page.click('#session-btn');
  await page.fill('#session-length-custom', '7');
  await page.click('#session-length-apply');
  await expect.poll(() => page.evaluate(() => getSessionMinutes())).toBe(7);
  await expect(page.locator('#session-length-readout')).toHaveText('7 min');
  await page.click('[data-intent-start="meditation"]');
  await expect.poll(() => page.evaluate(() => activeSession && activeSession.minutes)).toBe(7);
  await page.click('#stop-btn');
  await expect.poll(() => page.evaluate(() => state.isPlaying)).toBe(false);

  // Invalid custom length is rejected and reverted.
  await page.click('#session-btn');
  await page.fill('#session-length-custom', '999');
  await page.click('#session-length-apply');
  await expect.poll(() => page.locator('#toast').textContent()).toContain('Enter 1–240 minutes');
  expect(await page.evaluate(() => getSessionMinutes())).toBe(7);

  // Open-ended.
  await page.click('.session-length-pill[data-session-minutes="0"]');
  await expect.poll(() => page.evaluate(() => getSessionMinutes())).toBe(0);
  await expect(page.locator('#session-length-readout')).toHaveText('Open-ended');
  expect(await page.evaluate(() => localStorage.getItem('echo-session-minutes'))).toBe('0');
  await page.click('[data-intent-start="flow-pulse"]');
  await expect.poll(() => page.evaluate(() => activeSession && ({
    minutes: activeSession.minutes, endsAt: activeSession.endsAt,
  }))).toEqual({ minutes: null, endsAt: null });
  await page.click('#stop-btn');
  await expect.poll(() => page.evaluate(() => state.isPlaying)).toBe(false);

  // Deep link accepts custom minutes (and form) for a non-timed intent.
  await page.goto('/echo-manifold/?intent=meditation&minutes=12&form=wave');
  await page.locator('#intro-overlay').waitFor({ state: 'visible', timeout: 15000 });
  await page.click('#enter-btn');
  await expect.poll(() => page.evaluate(() => activeSession && ({
    id: activeSession.intentId, minutes: activeSession.minutes, timed: !!activeSession.endsAt, form: activeSession.formId,
  }))).toEqual({ id: 'meditation', minutes: 12, timed: true, form: 'wave' });
  await page.click('#stop-btn');
  await expect.poll(() => page.evaluate(() => state.isPlaying)).toBe(false);

  // Saved open-ended choice persists across reload.
  await page.goto('/echo-manifold/');
  await page.locator('#intro-overlay').waitFor({ state: 'visible', timeout: 15000 });
  expect(await page.evaluate(() => getSessionMinutes())).toBe(0);
});

test('composition forms: Arc and Wave automate macros, A/B and Odyssey crossfade formulas, reset on end', async ({ page }) => {
  await enterApp(page);
  await page.click('#session-btn');
  await expect(page.locator('#session-settings .session-form-pill')).toHaveCount(5);
  await page.click('.session-form-pill[data-session-form="arc"]');
  await expect.poll(() => page.evaluate(() => getSessionForm())).toBe('arc');
  await expect(page.locator('#session-form-desc')).toContainText('Sparse intro');
  await page.click('.session-length-pill[data-session-minutes="5"]');
  await page.click('[data-intent-start="meditation"]');
  await expect.poll(() => page.evaluate(() => activeSession && ({
    form: activeSession.formId, minutes: activeSession.minutes, stage: activeSession.stageLabel,
  }))).toEqual({ form: 'arc', minutes: 5, stage: 'INTRO' });

  const arc = await page.evaluate(() => {
    const s = activeSession;
    const total = s.endsAt - s.startedAt;
    const now = Date.now();
    s.startedAt = now - total * 0.62;
    s.endsAt = now + total * 0.38;
    applySessionForm();
    return { mod: { ...state.formMod }, density: effectiveValue('density'), stage: s.stageLabel };
  });
  expect(arc.stage).toBe('PEAK');
  expect(arc.mod.density).toBeGreaterThan(0.05);
  expect(arc.mod.tune).toBeGreaterThan(0.1);
  expect(Math.abs(arc.density - 0.30)).toBeGreaterThan(0.02);

  const intro = await page.evaluate(() => {
    const s = activeSession;
    const total = 300000;
    const now = Date.now();
    s.startedAt = now - total * 0.04;
    s.endsAt = now + total * 0.96;
    applySessionForm();
    return { mod: { ...state.formMod }, stage: s.stageLabel };
  });
  expect(intro.stage).toBe('INTRO');
  expect(intro.mod.density).toBeLessThan(arc.mod.density);
  expect(intro.mod.tune).toBeLessThan(arc.mod.tune);

  const wave = await page.evaluate(() => {
    const s = activeSession;
    const total = 300000;
    const now = Date.now();
    s.formId = 'wave';
    s.startedAt = now - total * 0.1667;
    s.endsAt = now + total * 0.8333;
    applySessionForm();
    const firstSwell = { mod: { ...state.formMod }, stage: s.stageLabel };
    s.startedAt = now - total * 0.34;
    s.endsAt = now + total * 0.66;
    applySessionForm();
    const trough = { mod: { ...state.formMod }, stage: s.stageLabel };
    return { firstSwell, trough };
  });
  expect(wave.firstSwell.stage).toBe('SWELL 1/3');
  expect(wave.trough.stage).toBe('SWELL 2/3');
  expect(wave.firstSwell.mod.density).toBeGreaterThan(wave.trough.mod.density);
  await page.click('#stop-btn');
  await expect.poll(() => page.evaluate(() => ({
    playing: state.isPlaying, session: activeSession, mod: { ...state.formMod },
  }))).toEqual({
    playing: false, session: null,
    mod: { temperature: 0, polarity: 0, resonance: 0, density: 0, tune: 0 },
  });

  // A/B alternates base and paired formula within the section.
  await page.click('#session-btn');
  await page.click('.session-form-pill[data-session-form="ab"]');
  await page.click('.session-length-pill[data-session-minutes="5"]');
  await page.click('[data-intent-start="meditation"]');
  await expect.poll(() => page.evaluate(() => activeSession && activeSession.formId)).toBe('ab');
  const ab = await page.evaluate(() => {
    const list = SECTIONS[state.currentSec].formulas.map(f => f.id);
    const base = state.active.id;
    return { base, pair: list[(list.indexOf(base) + 1) % list.length] };
  });
  await page.evaluate(() => {
    const s = activeSession; const total = 300000; const now = Date.now();
    s.startedAt = now - total * 0.35; s.endsAt = now + total * 0.65;
    applySessionForm();
  });
  await expect.poll(() => page.evaluate(() => state.active && state.active.id)).toBe(ab.pair);
  await expect.poll(() => page.evaluate(() => activeSession && activeSession.stageLabel)).toBe('B');
  await page.evaluate(() => {
    const s = activeSession; const total = 300000; const now = Date.now();
    s.startedAt = now - total * 0.6; s.endsAt = now + total * 0.4;
    applySessionForm();
  });
  await expect.poll(() => page.evaluate(() => state.active && state.active.id)).toBe(ab.base);
  await expect.poll(() => page.evaluate(() => activeSession && activeSession.stageLabel)).toBe('A');
  await page.click('#stop-btn');
  await expect.poll(() => page.evaluate(() => state.isPlaying)).toBe(false);

  // Odyssey steps through four formulas of the active section.
  await page.click('#session-btn');
  await page.click('.session-form-pill[data-session-form="odyssey"]');
  await page.click('[data-intent-start="meditation"]');
  await expect.poll(() => page.evaluate(() => activeSession && activeSession.formId)).toBe('odyssey');
  const odysseyExpected = await page.evaluate(() => {
    const list = SECTIONS[state.currentSec].formulas.map(f => f.id);
    const base = state.active.id;
    return list[(list.indexOf(base) + 2) % list.length];
  });
  await page.evaluate(() => {
    const s = activeSession; const total = 300000; const now = Date.now();
    s.startedAt = now - total * 0.6; s.endsAt = now + total * 0.4;
    applySessionForm();
  });
  await expect.poll(() => page.evaluate(() => state.active && state.active.id)).toBe(odysseyExpected);
  await expect.poll(() => page.evaluate(() => activeSession && activeSession.stageLabel)).toBe('3/4');
  await page.click('#stop-btn');
  await expect.poll(() => page.evaluate(() => state.isPlaying)).toBe(false);
});

test('session MP3: armed complete-session recording auto-starts, auto-stops and downloads a structured MP3', async ({ page }, testInfo) => {
  await enterApp(page);
  await page.click('#session-btn');
  await page.click('.session-length-pill[data-session-minutes="5"]');
  await page.click('.session-form-pill[data-session-form="arc"]');
  await page.click('#session-mp3-toggle');
  await expect(page.locator('#session-mp3-toggle')).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => localStorage.getItem('echo-session-mp3'))).toBe('1');
  await page.click('[data-intent-start="meditation"]');
  await expect.poll(() => page.evaluate(() => activeSession && ({
    label: activeSession.label, form: activeSession.formId, minutes: activeSession.minutes,
  }))).toEqual({ label: 'Meditation', form: 'arc', minutes: 5 });
  await expect(page.locator('#rec-btn')).toHaveClass(/recording/);
  await expect.poll(() => page.evaluate(() => recAutoSession)).toBe(true);
  expect(await page.evaluate(() => recFileLabel)).toBe('sch-arc-5m');

  await page.waitForTimeout(1400);
  // Shorten the remaining session so the normal fade + complete path runs quickly.
  await page.evaluate(() => { activeSession.endsAt = Date.now() + 250; });
  const dlPromise = page.waitForEvent('download', { timeout: 20000 });
  const dl = await dlPromise;
  const file = testInfo.outputPath('session-complete.mp3');
  await dl.saveAs(file);
  const buf = fs.readFileSync(file);
  expect(buf.length).toBeGreaterThan(5000);
  expect(findMp3Frame(buf)).toBeGreaterThanOrEqual(0);
  expect(dl.suggestedFilename()).toMatch(/^echo-sch-arc-5m-.*\.mp3$/);
  await expect.poll(() => page.evaluate(() => ({
    playing: state.isPlaying, session: activeSession, rec: recRecorder, auto: recAutoSession,
  }))).toEqual({ playing: false, session: null, rec: null, auto: false });
  await expect.poll(() => page.locator('#toast').textContent(), { timeout: 10000 }).toContain('complete session');
  await expect.poll(() => page.locator('#rec-btn').isDisabled(), { timeout: 10000 }).toBe(false);
});

test('export tab: complete session MP3 quick-start composes length + form and records automatically', async ({ page }, testInfo) => {
  await enterApp(page);
  await page.click('#info-btn');
  await page.click('#tab-export');
  await expect(page.locator('#export-session-form-pills .export-session-form')).toHaveCount(5);
  await expect(page.locator('#export-session-length-pills .export-session-length')).toHaveCount(8);
  await expect(page.locator('#export-session-intent option')).toHaveCount(10);

  await page.click('[data-export-form="arc"]');
  await page.click('[data-export-minutes="5"]');
  await page.selectOption('#export-session-intent', 'flow-listen');
  await page.click('#export-session-btn');
  await expect.poll(() => page.evaluate(() => activeSession && ({
    label: activeSession.label, form: activeSession.formId, minutes: activeSession.minutes, armed: getSessionMp3Armed(),
  }))).toEqual({ label: 'Listen', form: 'arc', minutes: 5, armed: true });
  await expect(page.locator('#rec-btn')).toHaveClass(/recording/);
  await expect.poll(() => page.evaluate(() => recAutoSession)).toBe(true);
  expect(await page.evaluate(() => recFileLabel)).toBe('dm-arc-5m');

  await page.waitForTimeout(1200);
  const dlPromise = page.waitForEvent('download', { timeout: 20000 });
  await page.click('#stop-btn');
  const dl = await dlPromise;
  const file = testInfo.outputPath('export-session.mp3');
  await dl.saveAs(file);
  const buf = fs.readFileSync(file);
  expect(buf.length).toBeGreaterThan(5000);
  expect(findMp3Frame(buf)).toBeGreaterThanOrEqual(0);
  expect(dl.suggestedFilename()).toMatch(/^echo-dm-arc-5m-.*\.mp3$/);
  await expect.poll(() => page.evaluate(() => ({ playing: state.isPlaying, rec: recRecorder, auto: recAutoSession }))).toEqual({ playing: false, rec: null, auto: false });
});

test('DDSP: bridge health, model/slider persistence, capture + auto-download, offline state', async ({ page }, testInfo) => {
  await enterApp(page);
  const models = ['Flute', 'Violin', 'Trumpet', 'Saxophone', 'Bassoon', 'Clarinet', 'Melodica', 'Sitar', 'Trombone', 'Tuba', 'Vowels'];
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'X-ECHO-DDSP-Model, X-ECHO-DDSP-Duration, X-ECHO-DDSP-Elapsed, X-ECHO-DDSP-Peak, X-ECHO-DDSP-Silent',
  };
  const wav = Buffer.alloc(44 + 4096);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVE', 8);
  wav.write('fmt ', 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(44100, 24); wav.writeUInt32LE(44100 * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(4096, 40);
  for (let i = 44; i < wav.length; i += 2) wav.writeInt16LE(Math.round(Math.sin(i / 12) * 8000), i);

  let renderPayload = null;
  const mockBridge = async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: { ...cors, 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' } });
      return;
    }
    if (req.url().endsWith('/health')) {
      await route.fulfill({
        status: 200, contentType: 'application/json', headers: cors,
        body: JSON.stringify({ ok: true, service: 'echo-ddsp-bridge', plugin: { installed: true, name: 'DDSP Effect', version: '1.1.0' }, models: models.map(name => ({ name })) }),
      });
    } else if (req.url().endsWith('/render')) {
      renderPayload = req.postDataJSON();
      await route.fulfill({
        status: 200, contentType: 'audio/wav',
        headers: { ...cors, 'X-ECHO-DDSP-Model': renderPayload.model, 'X-ECHO-DDSP-Duration': '6.5', 'X-ECHO-DDSP-Elapsed': '6', 'X-ECHO-DDSP-Peak': '0.8', 'X-ECHO-DDSP-Silent': 'false' },
        body: wav,
      });
    } else {
      await route.fulfill({ status: 404, headers: cors, body: '{}' });
    }
  };
  await page.route('http://127.0.0.1:8721/**', mockBridge);

  await page.click('#info-btn');
  await page.click('#tab-export');
  await page.click('#ddsp-open-link');
  await expect(page.locator('#pane-ddsp')).toBeVisible();
  await expect(page.locator('#ddsp-status')).toContainText('Bridge online');
  await expect(page.locator('#ddsp-status')).toContainText('DDSP Effect v1.1.0');
  await expect(page.locator('#ddsp-models .ddsp-model')).toHaveCount(11);
  await expect(page.locator('#ddsp-render-btn')).toBeEnabled();

  await page.click('.ddsp-model[data-ddsp-model="Violin"]');
  expect(await page.locator('.ddsp-model[data-ddsp-model="Violin"]').getAttribute('aria-checked')).toBe('true');
  await page.locator('#ddsp-pitch_shift').evaluate((el) => { el.value = '12'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await expect(page.locator('#ddsp-out-pitch_shift')).toHaveText('12 st');
  await page.click('.ddsp-length[data-ddsp-length="5"]');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('echo-ddsp-settings')));
  expect(saved).toMatchObject({ model: 'Violin', length: 5, pitch_shift: 12 });

  const dlPromise = page.waitForEvent('download', { timeout: 30000 });
  await page.click('#ddsp-render-btn');
  const dl = await dlPromise;
  const file = testInfo.outputPath('ddsp-render.wav');
  await dl.saveAs(file);
  const buf = fs.readFileSync(file);
  expect(buf.subarray(0, 4).toString()).toBe('RIFF');
  expect(buf.subarray(8, 12).toString()).toBe('WAVE');
  expect(buf.length).toBe(wav.length);
  expect(dl.suggestedFilename()).toMatch(/^echo-d0-ddsp-violin-5s-.*\.wav$/);
  expect(renderPayload.model).toBe('Violin');
  expect(renderPayload.wav.startsWith('data:audio/wav;base64,')).toBe(true);
  expect(renderPayload.params.pitch_shift).toBeCloseTo(0.75, 5);
  expect(renderPayload.params.output_gain).toBeCloseTo(0.95, 5);
  expect(renderPayload.params.harmonics).toBeCloseTo(1, 5);
  await expect.poll(() => page.locator('#toast').textContent(), { timeout: 10000 }).toContain('DDSP');
  await expect(page.locator('#ddsp-render-status')).toContainText('Saved');
  await expect(page.locator('#ddsp-render-status')).toContainText('Violin');

  // Settings survive a reload and the bridge reconnects on open.
  await page.reload();
  await page.locator('#intro-overlay').waitFor({ state: 'visible', timeout: 15000 });
  await page.click('#enter-btn');
  await page.click('#info-btn');
  await page.click('#tab-ddsp');
  await expect(page.locator('#ddsp-status')).toContainText('Bridge online');
  await expect(page.locator('#ddsp-pitch_shift')).toHaveValue('12');
  await expect(page.locator('.ddsp-model[data-ddsp-model="Violin"]')).toHaveAttribute('aria-checked', 'true');

  // Bridge offline: helpful setup block appears and render is disabled.
  await page.unroute('http://127.0.0.1:8721/**');
  await page.route('http://127.0.0.1:8721/**', (route) => route.abort('connectionrefused'));
  await page.click('#ddsp-recheck');
  await expect(page.locator('#ddsp-status')).toContainText('Bridge offline');
  await expect(page.locator('#ddsp-help')).toBeVisible();
  await expect(page.locator('#ddsp-cmd-text')).toHaveText('python3 scripts/ddsp_bridge.py');
  await expect(page.locator('#ddsp-render-btn')).toBeDisabled();
});

test('DDSP: auto-rechecks bridge when offline, heartbeats while online, pauses when pane closes', async ({ page }) => {
  await enterApp(page);
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'X-ECHO-DDSP-Engine, X-ECHO-DDSP-Kind, X-ECHO-DDSP-Model, X-ECHO-DDSP-Duration, X-ECHO-DDSP-Elapsed, X-ECHO-DDSP-Peak, X-ECHO-DDSP-Silent',
  };
  let online = false;
  let healthHits = 0;
  await page.route('http://127.0.0.1:8721/**', async (route) => {
    const req = route.request();
    if (req.url().endsWith('/health')) {
      healthHits++;
      if (!online) { await route.abort('connectionrefused'); return; }
      await route.fulfill({
        status: 200, contentType: 'application/json', headers: cors,
        body: JSON.stringify({
          ok: true,
          plugin: { installed: true, name: 'DDSP Effect', version: '1.1.0' },
          models: [{ name: 'Flute', timestamp: '2022-05-09T16:07:00.615584', source: 'embedded' }],
          engines: [{ name: 'DDSP Effect', manufacturer: 'Magenta', version: '1.1.0', kind: 'effect', ddsp: true }],
        }),
      });
    } else {
      await route.fulfill({ status: 404, headers: cors, body: '{}' });
    }
  });

  await page.click('#info-btn');
  await page.click('#tab-ddsp');
  await expect(page.locator('#ddsp-status')).toContainText('Bridge offline');
  await expect(page.locator('#ddsp-help')).toBeVisible();
  await expect(page.locator('#ddsp-render-btn')).toBeDisabled();

  // Bridge comes online later — no Recheck click needed.
  online = true;
  await expect(page.locator('#ddsp-status')).toContainText('Bridge online', { timeout: 6000 });
  await expect(page.locator('#ddsp-help')).toBeHidden();
  await expect(page.locator('#ddsp-render-btn')).toBeEnabled();

  // Online heartbeat notices the bridge going away.
  online = false;
  await expect(page.locator('#ddsp-status')).toContainText('Bridge offline', { timeout: 13000 });
  await expect(page.locator('#ddsp-render-btn')).toBeDisabled();

  // Leaving the DDSP tab pauses polling; returning checks immediately.
  await page.click('#tab-about');
  healthHits = 0;
  online = true;
  await page.waitForTimeout(3200);
  expect(healthHits).toBe(0);
  await page.click('#tab-ddsp');
  await expect(page.locator('#ddsp-status')).toContainText('Bridge online', { timeout: 3000 });
});

test('DDSP: auto-detects instruments, user models and renders instruments without capture', async ({ page }, testInfo) => {
  await enterApp(page);
  await page.click('#stop-btn');
  await expect.poll(() => page.evaluate(() => state.isPlaying)).toBe(false);

  const engines = [
    { name: 'DDSP Effect', manufacturer: 'Magenta', version: '1.1.0', kind: 'effect', ddsp: true },
    { name: 'DDSP Synth', manufacturer: 'Magenta', version: '1.1.0', kind: 'instrument', ddsp: true },
    { name: 'bx_oberhausen', manufacturer: 'Plugin Alliance', version: '1.6.1', kind: 'instrument', ddsp: false },
  ];
  const baseModels = ['Flute', 'Violin', 'Trumpet', 'Saxophone', 'Bassoon', 'Clarinet', 'Melodica', 'Sitar', 'Trombone', 'Tuba', 'Vowels'];
  const models = [...baseModels, 'MyVoice'].map((name, i) => ({
    name, timestamp: `2026-01-01T00:00:${String(i).padStart(2, '0')}`, source: name === 'MyVoice' ? 'user' : 'embedded',
  }));
  const detected = {
    auInstruments: [engines[1], engines[2]],
    auInstrumentCount: 2,
    vst3: [
      { name: 'DDSP Effect', ddsp: true }, { name: 'DDSP Synth', ddsp: true },
      { name: 'bx_oberhausen', ddsp: false }, { name: 'FabFilter Pro-Q 4', ddsp: false },
    ],
    vst3Count: 4,
    vst3Instruments: ['DDSP Synth', 'bx_oberhausen'],
  };
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'X-ECHO-DDSP-Engine, X-ECHO-DDSP-Kind, X-ECHO-DDSP-Model, X-ECHO-DDSP-Duration, X-ECHO-DDSP-Elapsed, X-ECHO-DDSP-Peak, X-ECHO-DDSP-Silent',
  };
  const wav = Buffer.alloc(44 + 2048);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVE', 8);
  wav.write('fmt ', 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(44100, 24); wav.writeUInt32LE(44100 * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(2048, 40);

  const payloads = [];
  await page.route('http://127.0.0.1:8721/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: { ...cors, 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' } });
      return;
    }
    if (req.url().endsWith('/health')) {
      await route.fulfill({
        status: 200, contentType: 'application/json', headers: cors,
        body: JSON.stringify({
          ok: true, plugin: { installed: true, name: 'DDSP Effect', version: '1.1.0' },
          models, engines, detected,
        }),
      });
    } else if (req.url().endsWith('/render')) {
      const payload = req.postDataJSON();
      payloads.push(payload);
      const eng = engines.find(e => e.name === payload.engine) || engines[0];
      await route.fulfill({
        status: 200, contentType: 'audio/wav',
        headers: {
          ...cors,
          'X-ECHO-DDSP-Engine': payload.engine,
          'X-ECHO-DDSP-Kind': eng.kind,
          'X-ECHO-DDSP-Model': payload.model || '',
          'X-ECHO-DDSP-Duration': '6.5', 'X-ECHO-DDSP-Elapsed': '5',
          'X-ECHO-DDSP-Peak': '0.5', 'X-ECHO-DDSP-Silent': 'false',
        },
        body: wav,
      });
    } else {
      await route.fulfill({ status: 404, headers: cors, body: '{}' });
    }
  });

  await page.click('#info-btn');
  await page.click('#tab-ddsp');
  await expect(page.locator('#ddsp-status')).toContainText('Bridge online');
  await expect(page.locator('#ddsp-status')).toContainText('3 engines');
  await expect(page.locator('#ddsp-status')).toContainText('12 models');
  await expect(page.locator('#ddsp-engine option')).toHaveCount(3);
  await expect(page.locator('#ddsp-models .ddsp-model')).toHaveCount(12);
  await expect(page.locator('.ddsp-model[data-ddsp-model="MyVoice"]')).toHaveAttribute('data-ddsp-source', 'user');
  await expect(page.locator('#ddsp-detected-summary')).toContainText('2 AU instruments · 4 VST3 bundles');
  await page.click('#ddsp-detected summary');
  await expect(page.locator('#ddsp-detected-list')).toContainText('bx_oberhausen');
  await expect(page.locator('#ddsp-detected-list')).toContainText('DDSP Synth');
  await expect(page.locator('#ddsp-detected-list')).toContainText('FabFilter Pro-Q 4');

  // DDSP Synth: instrument mode, user-trained model, envelope control, no capture.
  await page.selectOption('#ddsp-engine', 'DDSP Synth');
  await expect(page.locator('#ddsp-model-section')).toBeVisible();
  await expect(page.locator('#ddsp-shape-section')).toBeVisible();
  expect(await page.locator('.ddsp-field[data-ddsp-key="attack"]').evaluate((el) => el.hidden)).toBe(false);
  await expect(page.locator('#ddsp-render-btn')).toHaveText('Render with DDSP Synth');
  await expect(page.locator('#ddsp-engine-note')).toContainText('DDSP Synth is an instrument');
  await page.click('.ddsp-model[data-ddsp-model="MyVoice"]');
  await page.locator('#ddsp-release').evaluate((el) => { el.value = '2'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await expect(page.locator('#ddsp-out-release')).toHaveText('2.00 s');
  const dlPromise = page.waitForEvent('download', { timeout: 10000 });
  await page.click('#ddsp-render-btn');
  const dl = await dlPromise;
  const file = testInfo.outputPath('ddsp-synth.wav');
  await dl.saveAs(file);
  expect(fs.readFileSync(file).subarray(0, 4).toString()).toBe('RIFF');
  expect(dl.suggestedFilename()).toMatch(/^echo-(d0|silent)-ddsp-synth-myvoice-5s-.*\.wav$/);
  expect(payloads[0].engine).toBe('DDSP Synth');
  expect(payloads[0].model).toBe('MyVoice');
  expect(payloads[0].duration).toBe(5);
  expect(payloads[0].wav).toBeUndefined();
  expect(payloads[0].params.release).toBeCloseTo((2 - 0.1) / 4.9, 4);
  expect(payloads[0].params.output_gain).toBeCloseTo(0.95, 5);
  await expect(page.locator('#ddsp-render-status')).toContainText('DDSP Synth · MyVoice');
  await expect.poll(() => page.locator('#toast').textContent(), { timeout: 10000 }).toContain('MyVoice');

  // Generic AU instrument: model/shape hidden, auto phrase, render length.
  await page.selectOption('#ddsp-engine', 'bx_oberhausen');
  await expect(page.locator('#ddsp-model-section')).toBeHidden();
  await expect(page.locator('#ddsp-shape-section')).toBeHidden();
  await expect(page.locator('#ddsp-render-btn')).toHaveText('Render with bx_oberhausen');
  await expect(page.locator('#ddsp-engine-note')).toContainText('bx_oberhausen is an Audio Unit instrument');
  await expect(page.locator('#ddsp-length-heading')).toHaveText('Render length');
  await page.click('.ddsp-length[data-ddsp-length="10"]');
  const dl2Promise = page.waitForEvent('download', { timeout: 10000 });
  await page.click('#ddsp-render-btn');
  const dl2 = await dl2Promise;
  expect(dl2.suggestedFilename()).toMatch(/^echo-(d0|silent)-bx-oberhausen-10s-.*\.wav$/);
  expect(payloads[1].engine).toBe('bx_oberhausen');
  expect(payloads[1].model).toBeUndefined();
  expect(payloads[1].duration).toBe(10);
  expect(payloads[1].wav).toBeUndefined();
  await expect(page.locator('#ddsp-render-status')).toContainText('bx_oberhausen');
  await expect.poll(() => page.locator('#toast').textContent(), { timeout: 10000 }).toContain('Rendered');

  // Engine + user model survive reload and reconnect.
  await page.reload();
  await page.locator('#intro-overlay').waitFor({ state: 'visible', timeout: 15000 });
  await page.click('#enter-btn');
  await page.click('#info-btn');
  await page.click('#tab-ddsp');
  await expect(page.locator('#ddsp-status')).toContainText('Bridge online');
  await expect(page.locator('#ddsp-engine')).toHaveValue('bx_oberhausen');
  await expect(page.locator('#ddsp-model-section')).toBeHidden();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('echo-ddsp-settings')));
  expect(saved).toMatchObject({ engine: 'bx_oberhausen', model: 'MyVoice', length: 10 });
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
