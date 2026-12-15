// Signing tests for the identity and platform-address adapters (overlay/identity.yaml). Each one
// broadcasts a real, minimal testnet transition through the explorer's confirm flow. They run only
// in the `signing` project, only when EVO_TEST_ENV_FILE names an env file with the keys they need;
// never part of `yarn ci`.
//
// Keys: the env file's keys belong to TEST_IDENTITY_ID. TEST_PRIVATE_KEY_TRANSFER is its TRANSFER
// key; the MASTER key comes from TEST_SDK_TRANSITION_FIXTURES.identityUpdate.privateKey. Platform
// addresses and the new identity's key are fresh throwaway keys generated here with the SDK.
//
// Each run spends credits: 0.005 DASH moves from the identity to a fresh Platform address and most
// of it comes back (addressTopUpIdentity, and an afterAll that returns what the address has left,
// also after a failure); 1,190,000 credits are withdrawn to L1 twice (identity and address), one
// key is added to the identity, one new identity is created with 30,000,000 credits, and each
// address transition pays a fee of about 3,000,000 credits.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect } from '@playwright/test';
import { loadSpec } from '../../../scripts/generate-tests.mjs';
import { fillInputs, openOperation } from '../support/explorer.mjs';
import { ENV_FILE, loadSecrets } from '../support/env-file.mjs';
import { STARLIGHT_ROOT } from '../support/test-data.mjs';
import { keyLeaks } from '../support/key-hygiene.mjs';

// A trace records every filled value, keys included: never keep one for these tests.
test.use({ trace: 'off' });

const spec = loadSpec();
const operationById = (id) => spec.operations.find((op) => op.id === id);
const secrets = ENV_FILE ? loadSecrets() : null;
const fixtures = (() => { try { return JSON.parse(secrets?.TEST_SDK_TRANSITION_FIXTURES || '{}'); } catch { return {}; } })();
const identityId = secrets?.TEST_IDENTITY_ID || '';
const transferKey = secrets?.TEST_PRIVATE_KEY_TRANSFER || '';
const masterKey = fixtures.identityUpdate?.authId === identityId ? fixtures.identityUpdate.privateKey : '';
// The L1 address the existing site's withdrawal fixtures use (tests/e2e/fixtures/test-data.js).
const L1_ADDRESS = 'yQW6TmUFef5CDyhEYwjoN8aUTMmKLYYNDm';

let sdkModule;
/** The built SDK bundle (public/sdk, copied by `yarn build`), loaded in Node to make throwaway keys. */
async function sdk() {
  sdkModule ||= await import(pathToFileURL(path.join(STARLIGHT_ROOT, 'public/sdk/evo-sdk.module.js')).href);
  return sdkModule;
}

async function freshKey() {
  const module = await sdk();
  const { privateKeyWif } = await module.wallet.generateKeyPair('testnet');
  const signer = new module.PlatformAddressSigner();
  return { wif: privateKeyWif, address: signer.addKey(module.PrivateKey.fromWIF(privateKeyWif)).toBech32m('testnet') };
}

/** Opens the operation, fills the form (and the session signer when given), confirms, waits. */
async function sign(page, id, inputs, { signer, confirmText = [], keys = [] } = {}) {
  const operation = operationById(id);
  const root = await openOperation(page, { slug: operation.slug, operationId: id });
  await root.getByTestId('explorer-network').selectOption('testnet');
  await fillInputs(root, Object.entries(inputs).map(([key, value]) => ({ path: key, value: typeof value === 'string' ? value : JSON.stringify(value) })));
  if (signer) {
    await root.getByTestId('explorer-signer-identity').fill(signer.identityId);
    await root.getByTestId('explorer-signer-key').fill(signer.wif);
  } else {
    await expect(root.getByTestId('explorer-signer')).toHaveCount(0);
  }
  await root.getByTestId('explorer-run').click();
  const confirm = page.getByTestId('explorer-confirm');
  await expect(confirm).toBeVisible();
  for (const text of confirmText) await expect(confirm).toContainText(text);
  const allKeys = [...keys, signer?.wif].filter(Boolean);
  // The confirm dialog shows what is signed, never a key.
  const confirmShown = await confirm.innerText();
  expect(allKeys.filter((key) => confirmShown.includes(key))).toEqual([]);
  await page.getByTestId('explorer-confirm-accept').click();
  const status = root.getByTestId('explorer-status');
  await expect(status).toHaveAttribute('data-state', /^(success|error)$/, { timeout: 180_000 });
  const error = (await root.getByTestId('explorer-error').count()) ? await root.getByTestId('explorer-error').innerText() : '';
  // Report the failure without echoing anything that could contain a key.
  expect(await status.getAttribute('data-state'), allKeys.some((key) => error.includes(key)) ? '[error text redacted: contained a key]' : error).toBe('success');
  expect(await keyLeaks(page, root, allKeys)).toEqual([]);
  const text = await root.getByTestId('explorer-result').innerText();
  for (const key of allKeys) expect(text.includes(key)).toBe(false);
  // The result holds no key (checked above): record it so a run's broadcasts can be audited.
  test.info().annotations.push({ type: `${id} result`, description: text.replace(/\s+/g, ' ') });
  return JSON.parse(text);
}

const requireEnv = (...pairs) => {
  test.skip(!ENV_FILE, 'EVO_TEST_ENV_FILE is not set');
  for (const [value, name] of pairs) test.skip(!value, `${name} is not set in EVO_TEST_ENV_FILE`);
};

test.describe.serial('identity keys @signing', () => {
  let addedKeyId;

  test('identityUpdate adds one budget-limited key with the MASTER key @signing', async ({ page }) => {
    requireEnv([identityId, 'TEST_IDENTITY_ID'], [masterKey, 'TEST_SDK_TRANSITION_FIXTURES.identityUpdate (for TEST_IDENTITY_ID)']);
    const newKey = await freshKey();
    const key = { purpose: 'AUTHENTICATION', securityLevel: 'HIGH', keyType: 'ECDSA_SECP256K1', totalBudget: '1000000' };
    const result = await sign(page, 'identityUpdate', { addPublicKeys: [key], addPublicKeyWifs: newKey.wif },
      { signer: { identityId, wif: masterKey }, keys: [newKey.wif], confirmText: ['AUTHENTICATION / HIGH / ECDSA_SECP256K1', 'Keys to disable'] });
    expect(result.addedKeyIds).toHaveLength(1);
    expect(result.disabledKeyIds).toEqual([]);
    addedKeyId = result.addedKeyIds[0];
  });

  test('identityUpdateKeyLimits raises the added key\'s budget @signing', async ({ page }) => {
    requireEnv([identityId, 'TEST_IDENTITY_ID'], [masterKey, 'TEST_SDK_TRANSITION_FIXTURES.identityUpdate (for TEST_IDENTITY_ID)']);
    test.skip(addedKeyId === undefined, 'needs the key added by the identityUpdate test');
    const result = await sign(page, 'identityUpdateKeyLimits', { keyId: String(addedKeyId), addBudget: '2000000' },
      { signer: { identityId, wif: masterKey }, confirmText: [String(addedKeyId), '2000000 credits'] });
    expect(result.id ?? result.keyId).toBe(addedKeyId);
    expect(String(result.totalBudget)).toBe('3000000');
  });
});

test('identityCreditWithdrawal withdraws the minimum to L1 with the TRANSFER key @signing', async ({ page }) => {
  requireEnv([identityId, 'TEST_IDENTITY_ID'], [transferKey, 'TEST_PRIVATE_KEY_TRANSFER']);
  const result = await sign(page, 'identityCreditWithdrawal', { amount: '1190000', toAddress: L1_ADDRESS },
    { signer: { identityId, wif: transferKey }, confirmText: [L1_ADDRESS, '1190000 credits'] });
  expect(result).toMatchObject({ withdrawnAmount: '1190000', toAddress: L1_ADDRESS });
  expect(BigInt(result.remainingBalance)).toBeGreaterThan(0n);
});

// identity -> fresh address A -> fresh address B -> back to the identity; then A withdraws to L1,
// funds a new identity and returns the rest. Platform checks that an input address keeps enough
// after the amount to cover its fee estimate (about 13,500,000 credits for a top-up, 400,500,000
// for a withdrawal; the fee actually charged is about 3,000,000), so A starts with 500,000,000.
test.describe.serial('platform addresses @signing', () => {
  let a;
  let b;

  test('addressTransferFromIdentity funds a fresh Platform address @signing', async ({ page }) => {
    requireEnv([identityId, 'TEST_IDENTITY_ID'], [transferKey, 'TEST_PRIVATE_KEY_TRANSFER']);
    const fresh = await freshKey();
    const result = await sign(page, 'addressTransferFromIdentity', { recipientAddress: fresh.address, amount: '500000000' },
      { signer: { identityId, wif: transferKey }, confirmText: [fresh.address, '500000000 credits'] });
    a = fresh;
    expect(BigInt(result.addressInfos[a.address]?.balance ?? 0)).toBeGreaterThan(0n);
  });

  test('addressTransfer moves credits between Platform addresses with the address key @signing', async ({ page }) => {
    test.skip(!a, 'needs the address funded by the previous test');
    const fresh = await freshKey();
    const result = await sign(page, 'addressTransfer', { senderAddress: a.address, addressPrivateKeyWif: a.wif, recipientAddress: fresh.address, amount: '30000000' },
      { keys: [a.wif], confirmText: [a.address, fresh.address, '30000000 credits'] });
    b = fresh;
    expect(BigInt(result.addressInfos[b.address]?.balance ?? 0)).toBeGreaterThan(0n);
  });

  test('addressTopUpIdentity returns credits to the identity @signing', async ({ page }) => {
    test.skip(!b, 'needs the address funded by the previous test');
    const result = await sign(page, 'addressTopUpIdentity', { identityId, addressPrivateKeyWif: b.wif, amount: '10000000' },
      { keys: [b.wif], confirmText: [identityId, '10000000 credits'] });
    expect(result.identityId).toBe(identityId);
    expect(BigInt(result.newBalance)).toBeGreaterThan(0n);
  });

  test('addressWithdraw withdraws the minimum to L1 @signing', async ({ page }) => {
    test.skip(!a, 'needs the address funded by the first test');
    const result = await sign(page, 'addressWithdraw', { addressPrivateKeyWif: a.wif, amount: '1190000', toAddress: L1_ADDRESS },
      { keys: [a.wif], confirmText: [L1_ADDRESS, '1190000 credits'] });
    expect(result.toAddress).toBe(L1_ADDRESS);
  });

  test('addressCreateIdentity creates an identity from a Platform address @signing', async ({ page }) => {
    test.skip(!a, 'needs the address funded by the first test');
    const owner = await freshKey();
    const result = await sign(page, 'addressCreateIdentity', { addressPrivateKeyWif: a.wif, amount: '30000000', identityPrivateKeyWif: owner.wif },
      { keys: [a.wif, owner.wif], confirmText: ['30000000 credits'] });
    expect(result.identityId).toMatch(/^[1-9A-HJ-NP-Za-km-z]{42,44}$/);
  });

  // Runs after success or failure, so a broken step does not strand the throwaway address's credits.
  test.afterAll(async ({ browser }, testInfo) => {
    if (!a) return;
    const module = await sdk();
    const client = new module.EvoSDK({ network: 'testnet', trusted: true });
    await client.connect();
    const balance = BigInt((await client.addresses.get(a.address))?.balance ?? 0);
    const headroom = 20000000n;
    if (balance <= headroom * 2n) return;
    const page = await browser.newPage({ baseURL: testInfo.project.use.baseURL });
    try {
      await sign(page, 'addressTopUpIdentity', { identityId, addressPrivateKeyWif: a.wif, amount: String(balance - headroom) }, { keys: [a.wif] });
    } finally {
      await page.close();
    }
  });
});
