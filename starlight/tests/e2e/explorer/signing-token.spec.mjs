// Token state transitions through the explorer's confirm flow, on testnet. Each test broadcasts a
// real (smallest possible) transition. Runs only in the `signing` project, only when
// EVO_TEST_ENV_FILE names an env file with TEST_IDENTITY_ID and TEST_PRIVATE_KEY_CONTRACT (that
// identity's CRITICAL authentication key, which token transitions require); never part of `yarn ci`.
//
// Only the operations the test identity can actually perform are here. It owns no token contract,
// so it can buy the fixture token (which sells for 10 credits) and transfer what it bought; the
// other nine need the contract owner's key (overlay/token.yaml `verified: false`).
import { test, expect } from '@playwright/test';
import { loadSpec } from '../../../scripts/generate-tests.mjs';
import { mapFixture } from '../support/fixture-mapping.mjs';
import { fillInputs, openOperation } from '../support/explorer.mjs';
import { ENV_FILE, loadSecrets } from '../support/env-file.mjs';
import { pending, ready } from '../support/integration.mjs';
import { keyLeaks } from '../support/key-hygiene.mjs';

const spec = loadSpec();
const byId = (id) => spec.operations.find((op) => op.id === id);

/** Fill the operation's own example, sign, accept the confirm dialog, and return the outcome. */
async function signAndRun(page, operationId, { expectInConfirm = [] } = {}) {
  test.skip(!ENV_FILE, 'EVO_TEST_ENV_FILE is not set');
  test.fixme(!ready('explorer') || !ready('reference'), pending('explorer'));
  const secrets = loadSecrets();
  const key = secrets.TEST_PRIVATE_KEY_CONTRACT;
  const identityId = secrets.TEST_IDENTITY_ID;
  test.skip(!key || !identityId, 'TEST_IDENTITY_ID / TEST_PRIVATE_KEY_CONTRACT are not set in EVO_TEST_ENV_FILE');
  const operation = byId(operationId);
  const fixture = operation.fixtures?.testnet?.[0];
  test.skip(!fixture, `${operationId} has no testnet fixture`);

  const root = await openOperation(page, { slug: operation.slug, operationId });
  await root.getByTestId('explorer-network').selectOption('testnet');
  const { inputs, unmapped } = mapFixture(operation, fixture);
  expect(unmapped).toEqual([]);
  await fillInputs(root, inputs);
  await root.getByTestId('explorer-signer-identity').fill(identityId);
  await root.getByTestId('explorer-signer-key').fill(key);

  await root.getByTestId('explorer-run').click();
  const confirm = page.getByTestId('explorer-confirm');
  await expect(confirm).toBeVisible();
  await expect(confirm.locator('dd[data-confirm="Sender identity"]')).toHaveText(identityId);
  await expect(confirm.locator('dd[data-confirm="Token contract"]')).toHaveText(fixture.dataContractId);
  await expect(confirm.locator('dd[data-confirm="Effect"]')).not.toBeEmpty();
  for (const text of expectInConfirm) await expect(confirm).toContainText(text);
  await page.getByTestId('explorer-confirm-accept').click();

  const status = root.getByTestId('explorer-status');
  await expect(status).toHaveAttribute('data-state', /^(success|error)$/, { timeout: 120_000 });
  const read = async (id) => ((await root.getByTestId(id).count()) ? (await root.getByTestId(id).innerText()).trim() : '');
  const error = await read('explorer-error');
  const outcome = { state: await status.getAttribute('data-state'), result: await read('explorer-result'), error: error.includes(key) ? '[error text redacted: contained key]' : error, fixture };
  expect(await keyLeaks(page, root, [key])).toEqual([]);
  expect(outcome.result).not.toContain(key);
  // EVO_SIGNING_VERBOSE=1 prints what Platform answered (never the key: checked just above).
  if (process.env.EVO_SIGNING_VERBOSE) console.log(`${operationId}: ${outcome.state}\n${outcome.result || outcome.error}`);
  return outcome;
}

// In file order on one worker: the purchase gives the identity the token the transfer then sends.
test.describe.configure({ mode: 'serial' });

test('tokenDirectPurchase buys one token on testnet after confirmation @signing', async ({ page }) => {
  const outcome = await signAndRun(page, 'tokenDirectPurchase', { expectInConfirm: ['1 tokens', '10 credits'] });
  expect(outcome.state, outcome.error).toBe('success');
  expect(outcome.result).toContain('broadcast and confirmed');
});

test('tokenTransfer sends one token on testnet after confirmation @signing', async ({ page }) => {
  const outcome = await signAndRun(page, 'tokenTransfer', { expectInConfirm: ['1 tokens'] });
  expect(outcome.result).toContain('broadcast and confirmed');
  expect(outcome.state, outcome.error).toBe('success');
});
