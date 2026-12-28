import { expect } from '@playwright/test';

/** Wait for the intro overlay, enter the app, and confirm the engine is playing. */
export async function enterApp(page, path = '/echo-manifold/') {
  await page.goto(path);
  const overlay = page.locator('#intro-overlay');
  await overlay.waitFor({ state: 'visible', timeout: 15000 });
  await page.click('#enter-btn');
  await expect.poll(() => page.evaluate(() => state.isPlaying), { timeout: 10000 }).toBe(true);
  await expect(overlay).toHaveCount(0, { timeout: 6000 });
}

/** Find the first MPEG frame sync in a buffer (skips any ID3 header). */
export function findMp3Frame(buf) {
  for (let i = 0; i < Math.min(buf.length - 4, 8192); i++) {
    if (buf[i] === 0xff && (buf[i + 1] & 0xe0) === 0xe0) return i;
  }
  return -1;
}
