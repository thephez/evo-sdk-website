// Fails if a signing key typed into the explorer shows up in localStorage, sessionStorage,
// cookies, the URL / history state, or the explorer's code preview. Uses a public throwaway key
// from test-data.js, so it needs no secrets and runs in the default (smoke) project.
import { test, expect } from '@playwright/test';
import { loadSpec } from '../../../scripts/generate-tests.mjs';
import { mapFixture } from '../support/fixture-mapping.mjs';
import { fillInputs, openOperation } from '../support/explorer.mjs';
import { pending, ready } from '../support/integration.mjs';
import { testData } from '../support/test-data.mjs';
import { keyLeaks } from '../support/key-hygiene.mjs';

const spec = loadSpec();
const operation = spec.operations.find((op) => op.id === 'identityCreditTransfer');
const fixture = testData.stateTransitionParameters.identity.identityCreditTransfer.testnet[0];
const { privateKeyWif } = testData.wallet.testnet;
const { privateKeyHex } = testData.wallet;

test('a signing key never reaches storage, the URL or the code preview', async ({ page }) => {
  test.fixme(!ready('explorer') || !ready('reference'), pending('explorer'));
  const root = await openOperation(page, { slug: operation.slug, operationId: operation.id });
  await fillInputs(root, mapFixture(operation, { recipientId: fixture.recipientId, amount: fixture.amount }).inputs);
  await root.getByTestId('explorer-signer-identity').fill(fixture.identityId);
  await root.getByTestId('explorer-signer-key').fill(privateKeyWif);
  await root.getByTestId('explorer-signer-key').blur();
  await expect(root.getByTestId('explorer-code')).toBeVisible();
  expect(await keyLeaks(page, root, [privateKeyWif, privateKeyHex])).toEqual([]);

  // Still clean after navigating away and back (nothing persisted for "convenience").
  await page.goto('');
  const again = await openOperation(page, { slug: operation.slug, operationId: operation.id });
  await expect(again.getByTestId('explorer-signer-key')).toHaveValue('');
  expect(await keyLeaks(page, again, [privateKeyWif, privateKeyHex])).toEqual([]);
});

test('the key-hygiene check itself detects a leak', async ({ page }) => {
  // Guard against a check that can never fail: plant the key and expect it to be reported.
  await page.goto('playground/');
  await page.evaluate((k) => { sessionStorage.setItem('x', k); history.replaceState(null, '', `#k=${encodeURIComponent(k)}`); }, privateKeyWif);
  const root = page.locator('body');
  expect(await keyLeaks(page, root, [privateKeyWif])).toEqual(expect.arrayContaining(['sessionStorage', 'url', 'page_url']));
});
