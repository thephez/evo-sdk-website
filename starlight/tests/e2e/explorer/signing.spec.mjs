// Signing smoke test: identityCreditTransfer on testnet through the explorer's confirm flow.
// Broadcasts a real (tiny) testnet transfer. Runs only in the `signing` project, only when
// EVO_TEST_ENV_FILE names an env file with TEST_PRIVATE_KEY_TRANSFER (see ../.env.example);
// never part of `yarn ci`.
import { test, expect } from '@playwright/test';
import { loadSpec } from '../../../scripts/generate-tests.mjs';
import { mapFixture } from '../support/fixture-mapping.mjs';
import { fillInputs, openOperation, runAndWait } from '../support/explorer.mjs';
import { ENV_FILE, loadSecrets } from '../support/env-file.mjs';
import { pending, ready } from '../support/integration.mjs';
import { testData } from '../support/test-data.mjs';
import { keyLeaks } from '../support/key-hygiene.mjs';

const spec = loadSpec();
const operation = spec.operations.find((op) => op.id === 'identityCreditTransfer');
const fixture = testData.stateTransitionParameters.identity.identityCreditTransfer.testnet[0];

test('identityCreditTransfer signs and broadcasts on testnet after confirmation @signing', async ({ page }) => {
  test.skip(!ENV_FILE, 'EVO_TEST_ENV_FILE is not set');
  test.fixme(!ready('explorer') || !ready('reference'), pending('explorer'));
  const secrets = loadSecrets();
  const key = secrets.TEST_PRIVATE_KEY_TRANSFER;
  // The keys in the env file belong to TEST_IDENTITY_ID when it is set (not always the fixture's sender).
  const senderId = secrets.TEST_IDENTITY_ID || fixture.identityId;
  test.skip(!key, 'TEST_PRIVATE_KEY_TRANSFER is not set in EVO_TEST_ENV_FILE');

  const root = await openOperation(page, { slug: operation.slug, operationId: operation.id });
  await root.getByTestId('explorer-network').selectOption('testnet');
  const { inputs, unmapped } = mapFixture(operation, { recipientId: fixture.recipientId, amount: fixture.amount });
  expect(unmapped).toEqual([]);
  await fillInputs(root, inputs);
  await root.getByTestId('explorer-signer-identity').fill(senderId);
  await root.getByTestId('explorer-signer-key').fill(key);

  await root.getByTestId('explorer-run').click();
  const confirm = page.getByTestId('explorer-confirm');
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText(fixture.recipientId);
  await page.getByTestId('explorer-confirm-accept').click();
  const status = root.getByTestId('explorer-status');
  await expect(status).toHaveAttribute('data-state', /^(success|error)$/, { timeout: 120_000 });
  const error = (await root.getByTestId('explorer-error').count()) ? await root.getByTestId('explorer-error').innerText() : '';
  // Report the failure without echoing anything that could contain the key.
  expect(await status.getAttribute('data-state'), error.includes(key) ? '[error text redacted: contained key]' : error).toBe('success');

  expect(await keyLeaks(page, root, [key])).toEqual([]);
});

test('cancelling the confirm dialog does not broadcast @live', async ({ page }) => {
  test.fixme(!ready('explorer') || !ready('reference'), pending('explorer'));
  const root = await openOperation(page, { slug: operation.slug, operationId: operation.id });
  const { inputs } = mapFixture(operation, { recipientId: fixture.recipientId, amount: fixture.amount });
  await fillInputs(root, inputs);
  await root.getByTestId('explorer-signer-identity').fill(fixture.identityId);
  // Public throwaway key (test-data.js wallet vector), not the identity's real key.
  await root.getByTestId('explorer-signer-key').fill(testData.wallet.testnet.privateKeyWif);
  await root.getByTestId('explorer-run').click();
  await expect(page.getByTestId('explorer-confirm')).toBeVisible();
  await page.getByTestId('explorer-confirm-cancel').click();
  await expect(page.getByTestId('explorer-confirm')).toBeHidden();
  await expect(root.getByTestId('explorer-status')).not.toHaveAttribute('data-state', /^(running|success)$/);
});
