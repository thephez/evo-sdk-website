// Page helpers for the playground (DOM contract: data-testids in src/pages/playground.astro).
import { expect } from '@playwright/test';

export const SDK_BUNDLE = /\/sdk\/evo-sdk\.module\.js(\?|$)/;

export function trackSdkRequests(page) {
  const hits = [];
  page.on('request', (request) => { if (SDK_BUNDLE.test(request.url())) hits.push(request.url()); });
  return hits;
}

export async function openPlayground(page, query = '') {
  await page.goto(`playground/${query}`);
  await expect(page.getByTestId('playground-status')).toHaveAttribute('data-state', 'idle');
}

/** Replace the editor contents, run, and wait for a terminal state. Returns { state, text }. */
export async function runCode(page, code, { timeout = 90_000 } = {}) {
  if (code != null) await page.getByTestId('playground-editor').fill(code);
  await page.getByTestId('playground-run').click();
  const status = page.getByTestId('playground-status');
  await expect(status).toHaveAttribute('data-state', /^(success|error)$/, { timeout });
  return { state: await status.getAttribute('data-state'), text: await page.getByTestId('playground-output').innerText() };
}

/** Run code whose `export default` is a JSON-serialisable value, and return that value parsed. */
export async function runForValue(page, body) {
  const { state, text } = await runCode(page, body);
  expect(state, text).toBe('success');
  const result = page.locator('[data-testid="playground-output"] [data-kind="result"]');
  await expect(result).toHaveCount(1);
  return JSON.parse(await result.innerText());
}
