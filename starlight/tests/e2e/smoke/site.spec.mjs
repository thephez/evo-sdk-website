// Site smoke tests against the built site (astro preview). No Platform network.
// Checks that need other developers' unmerged work are `test.fixme` until switched on in
// tests/e2e/support/integration.mjs.
import { test, expect } from '@playwright/test';
import { loadSpec } from '../../../scripts/generate-tests.mjs';
import { trackSdkRequests } from '../support/playground.mjs';
import { pending, ready } from '../support/integration.mjs';

const spec = loadSpec();
const sample = ['getIdentityBalance', 'walletMnemonicToSeed', 'identityCreditTransfer']
  .map((id) => spec.operations.find((op) => op.id === id));

test.describe('site', () => {
  test('home page renders and docs pages have the Starlight sidebar', async ({ page }) => {
    await page.goto('');
    await expect(page.locator('h1')).toContainText('Evo SDK');
    // The home page is a splash page without a sidebar; check the shell on a docs page.
    await page.goto('guides/getting-started/');
    const sidebar = page.getByRole('navigation', { name: 'Main' });
    await expect(sidebar).toHaveCount(1);
    await expect(sidebar.getByRole('link', { name: 'Playground' })).toBeVisible();
  });

  for (const path of ['', 'guides/getting-started/', 'playground/']) {
    test(`the SDK bundle is not requested when loading /${path}`, async ({ page }) => {
      const sdk = trackSdkRequests(page);
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      expect(sdk).toEqual([]);
    });
  }

  test('the published spec is served and parses', async ({ request }) => {
    const response = await request.get('spec/evo-sdk-operations.v1.json');
    expect(response.status()).toBe(200);
    const published = await response.json();
    expect(published.schemaVersion).toBe(spec.schemaVersion);
    expect(published.operations).toHaveLength(spec.counts.operations);
    expect(published.operations[0]).not.toHaveProperty('overlay');
    expect(published.sdk.version).toBe(spec.sdk.version);
  });

  test('the SDK bundle is served same-origin at <base>sdk/evo-sdk.module.js', async ({ request }) => {
    const response = await request.head('sdk/evo-sdk.module.js');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toMatch(/javascript/);
  });

  test('Pagefind search finds the playground', async ({ page }) => {
    await page.goto('');
    await page.locator('site-search button[data-open-modal]').click();
    await page.locator('site-search dialog input').fill('playground');
    await expect(page.locator('site-search dialog a[href*="playground/"]').first()).toBeVisible();
  });
});

test.describe('reference pages (pending integration)', () => {
  for (const op of sample) {
    test(`${op.slug}/ renders with an explorer and loads no SDK`, async ({ page }) => {
      test.fixme(!ready('reference'), pending('reference'));
      const sdk = trackSdkRequests(page);
      await page.goto(`${op.slug}/`);
      await expect(page.locator('h1')).toContainText(op.label);
      await expect(page.locator(`[data-testid="explorer"][data-operation="${op.id}"]`)).toHaveCount(1);
      await expect(page.locator('main')).toContainText(op.sdkPath.split('.').pop());
      await page.waitForLoadState('networkidle');
      expect(sdk).toEqual([]);
    });
  }

  test('every operation in the spec has a reference page', async ({ request }) => {
    test.fixme(!ready('reference'), pending('reference'));
    const missing = [];
    for (const op of spec.operations) {
      const response = await request.get(`${op.slug}/`);
      if (response.status() !== 200) missing.push(`${op.slug} (${response.status()})`);
    }
    expect(missing).toEqual([]);
  });

  test('Pagefind search finds a reference page', async ({ page }) => {
    test.fixme(!ready('search') || !ready('reference'), pending('search'));
    await page.goto('');
    await page.locator('site-search button[data-open-modal]').click();
    await page.locator('site-search dialog input').fill('identity balance');
    await expect(page.locator('site-search dialog a[href*="reference/identity/get-identity-balance/"]').first()).toBeVisible();
  });

  test('/docs.html#<operation> forwards to the reference page', async ({ page }) => {
    test.fixme(!ready('docsRedirect'), pending('docsRedirect'));
    const op = spec.operations.find((o) => o.id === 'getIdentity');
    await page.goto('docs.html#getIdentity');
    await expect(page).toHaveURL(new RegExp(`${op.slug}/?(#.*)?$`));
  });

  test('/llms.txt lists the reference', async ({ request }) => {
    test.fixme(!ready('llms'), pending('llms'));
    const response = await request.get('llms.txt');
    expect(response.status()).toBe(200);
    const text = await response.text();
    expect(text).toMatch(/^# /m);
    expect(text).toContain('reference/identity/get-identity-balance');
  });

  test('/llms-full.txt covers every operation', async ({ request }) => {
    test.fixme(!ready('llms'), pending('llms'));
    const response = await request.get('llms-full.txt');
    expect(response.status()).toBe(200);
    const text = await response.text();
    const missing = spec.operations.filter((op) => !text.includes(op.sdkPath)).map((op) => op.id);
    expect(missing).toEqual([]);
  });
});
