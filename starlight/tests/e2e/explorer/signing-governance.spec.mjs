// Governance family (masternode votes, contract moderation). No identity available to this project
// holds a masternode voting key or a moderation seat, so none of these transitions can succeed on
// testnet. The @signing tests instead drive the full path (form -> confirm -> sign -> broadcast)
// and assert that the rejection (from the SDK's checks or Platform) reaches the user as a clean error with no key material.
// They only run in the `signing` project, and only with EVO_TEST_ENV_FILE (see ../.env.example).
import { test, expect } from '@playwright/test';
import { loadSpec } from '../../../scripts/generate-tests.mjs';
import { fillInputs, openOperation } from '../support/explorer.mjs';
import { ENV_FILE, loadSecrets } from '../support/env-file.mjs';
import { pending, ready } from '../support/integration.mjs';
import { testData } from '../support/test-data.mjs';
import { keyLeaks } from '../support/key-hygiene.mjs';

const spec = loadSpec();
const op = (id) => spec.operations.find((operation) => operation.id === id);
// A moderated testnet contract (tests/e2e/fixtures/test-data.js getContractModerationStatus) on
// which the test identity holds no seat, and a masternode with a finished proposal poll.
const MODERATED_CONTRACT = testData.queryParameters.contractModeration.getContractModerationStatus.testnet[0].contractId;
const OTHER_IDENTITY = testData.stateTransitionParameters.identity.identityCreditTransfer.testnet[0].recipientId;
const MASTERNODE = testData.queryParameters.voting.getMasternodeYesNoVote.testnet[0].proTxHash;
const PROPOSAL = JSON.parse(testData.queryParameters.voting.getYesNoVotePollState.testnet[0].votePoll).purpose.documentId;
// Public throwaway key (test-data.js wallet vector): not a masternode voting key.
const THROWAWAY = testData.wallet.testnet.privateKeyWif;

const text = (input) => ({ path: input[0], value: input[1] });

async function signAndReject(page, { id, inputs, identityId, key, confirmText, rejection }) {
  const operation = op(id);
  const root = await openOperation(page, { slug: operation.slug, operationId: operation.id });
  await root.getByTestId('explorer-network').selectOption('testnet');
  await fillInputs(root, inputs.map(text));
  await root.getByTestId('explorer-signer-identity').fill(identityId);
  await root.getByTestId('explorer-signer-key').fill(key);
  await root.getByTestId('explorer-run').click();
  const confirm = page.getByTestId('explorer-confirm');
  await expect(confirm).toBeVisible();
  for (const expected of confirmText) await expect(confirm).toContainText(expected);
  await page.getByTestId('explorer-confirm-accept').click();
  const status = root.getByTestId('explorer-status');
  await expect(status).toHaveAttribute('data-state', /^(success|error)$/, { timeout: 120_000 });
  const error = (await root.getByTestId('explorer-error').count()) ? await root.getByTestId('explorer-error').innerText() : '';
  expect(await status.getAttribute('data-state')).toBe('error');
  expect(error.includes(key) ? '[error text redacted: contained key]' : error).toMatch(rejection);
  expect(await keyLeaks(page, root, [key])).toEqual([]);
}

test('unbanUser without a moderation seat is rejected with a clean error @signing', async ({ page }) => {
  test.skip(!ENV_FILE, 'EVO_TEST_ENV_FILE is not set');
  test.fixme(!ready('explorer') || !ready('reference'), pending('explorer'));
  const secrets = loadSecrets();
  // TEST_PRIVATE_KEY_CONTRACT is the test identity's unbounded CRITICAL authentication key.
  test.skip(!secrets.TEST_IDENTITY_ID || !secrets.TEST_PRIVATE_KEY_CONTRACT, 'TEST_IDENTITY_ID / TEST_PRIVATE_KEY_CONTRACT not set');
  await signAndReject(page, {
    id: 'unbanUser',
    inputs: [['contractId', MODERATED_CONTRACT], ['identityId', OTHER_IDENTITY]],
    identityId: secrets.TEST_IDENTITY_ID,
    key: secrets.TEST_PRIVATE_KEY_CONTRACT,
    confirmText: [MODERATED_CONTRACT, OTHER_IDENTITY, "Lifts the target identity's ban"],
    rejection: /is not the owner or a moderator of contract/,
  });
});

test('decisionProposalVote with a key that is not the masternode voting key is rejected @signing', async ({ page }) => {
  test.skip(!ENV_FILE, 'EVO_TEST_ENV_FILE is not set');
  test.fixme(!ready('explorer') || !ready('reference'), pending('explorer'));
  // The session signer is required by the explorer but not used by a vote; the throwaway key
  // stands in for both, so no secret from the env file is involved.
  await signAndReject(page, {
    id: 'decisionProposalVote',
    inputs: [['masternodeProTxHash', MASTERNODE], ['votingKeyWif', THROWAWAY], ['proposalId', PROPOSAL], ['voteChoice', 'abstain']],
    identityId: testData.stateTransitionParameters.identity.identityCreditTransfer.testnet[0].identityId,
    key: THROWAWAY,
    confirmText: [MASTERNODE, PROPOSAL, 'Abstain', 'masternode voting key'],
    rejection: /Public key 0 doesn't exist/,
  });
});

test('the masternode voting key is a password input and stays out of the code preview', async ({ page }) => {
  test.fixme(!ready('explorer') || !ready('reference'), pending('explorer'));
  const operation = op('dpnsUsername');
  const root = await openOperation(page, { slug: operation.slug, operationId: operation.id });
  const keyInput = root.getByTestId('explorer-input-votingKeyWif');
  await expect(keyInput).toHaveAttribute('type', 'password');
  await fillInputs(root, [['masternodeProTxHash', MASTERNODE], ['votingKeyWif', THROWAWAY], ['contestedUsername', 'alice']].map(text));
  await expect(root.getByTestId('explorer-code')).toContainText('sdk.voting.masternodeVote');
  await expect(root.getByTestId('explorer-code')).toContainText(MASTERNODE);
  expect(await keyLeaks(page, root, [THROWAWAY])).toEqual([]);
});
