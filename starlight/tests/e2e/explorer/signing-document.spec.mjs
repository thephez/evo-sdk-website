// Signing tests for the document / DPNS / data contract adapters (family "document"). They
// broadcast real testnet transitions through the explorer's confirm flow and create the state they
// need themselves: a fresh contract, documents in it, and a DPNS registration that is deleted again.
// EVO_TEST_DOCUMENT_CONTRACT_ID (optional) names a contract the signer already owns (made by an
// earlier run) to reuse instead of paying for a new one; dataContractCreate is then skipped.
// Runs only in the `signing` project, only when EVO_TEST_ENV_FILE names an env file with the keys
// of TEST_IDENTITY_ID; never part of `yarn ci`. Keys never leave the env-file object.
//
// Not covered here (see overlay/document.yaml verificationNote): documentPurchase (needs a second
// identity with keys) and dpnsTombstoneName (irreversible; the env file's TEST_DPNS_TOMBSTONE_LABEL is consumed only when
// it is still registered to the signer).
import { randomBytes } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { loadSpec } from '../../../scripts/generate-tests.mjs';
import { mapFixture } from '../support/fixture-mapping.mjs';
import { fillInputs, openOperation } from '../support/explorer.mjs';
import { ENV_FILE, loadSecrets } from '../support/env-file.mjs';
import { keyLeaks } from '../support/key-hygiene.mjs';

const spec = loadSpec();
const secrets = loadSecrets() || {};
const identityId = secrets.TEST_IDENTITY_ID;
// Contract transitions need a CRITICAL/HIGH authentication key; documents and DPNS accept it too.
const key = secrets.TEST_PRIVATE_KEY_CONTRACT;
const RECIPIENT = '7XcruVSsGQVSgTcmPewaE4tXLutnW1F6PXxwMbo8GYQC'; // test-data.js primary identity
const REUSE_CONTRACT = process.env.EVO_TEST_DOCUMENT_CONTRACT_ID || '';
// dataContractUpdate adds this erasable type (a new name each run, so a reused contract accepts it).
const ERASABLE_TYPE = `log${randomBytes(3).toString('hex')}`;

const schemas = {
  note: { type: 'object', properties: { message: { type: 'string', maxLength: 256, position: 0 } }, additionalProperties: false },
  card: {
    type: 'object', documentsMutable: true, canBeDeleted: true, transferable: 1, tradeMode: 1,
    properties: { name: { type: 'string', maxLength: 63, position: 0 } }, additionalProperties: false,
  },
};

/** Fill, sign, accept the confirm dialog and return the parsed result (fails on an error state). */
async function sign(page, operationId, fixture, { expectInConfirm = [] } = {}) {
  const operation = spec.operations.find((op) => op.id === operationId);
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
  for (const text of expectInConfirm) await expect(confirm).toContainText(text);
  await page.getByTestId('explorer-confirm-accept').click();
  const status = root.getByTestId('explorer-status');
  await expect(status).toHaveAttribute('data-state', /^(success|error)$/, { timeout: 180_000 });
  const error = (await root.getByTestId('explorer-error').count()) ? await root.getByTestId('explorer-error').innerText() : '';
  expect(await status.getAttribute('data-state'), error.includes(key) ? '[error text redacted: contained key]' : error).toBe('success');
  expect(await keyLeaks(page, root, [key])).toEqual([]);
  const text = await root.getByTestId('explorer-result').innerText();
  expect(text.includes(key)).toBe(false);
  return JSON.parse(text);
}

const skipUnlessKeys = () => {
  test.skip(!ENV_FILE, 'EVO_TEST_ENV_FILE is not set');
  test.skip(!identityId || !key, 'TEST_IDENTITY_ID / TEST_PRIVATE_KEY_CONTRACT are not set in EVO_TEST_ENV_FILE');
};

test.describe.serial('document and data contract transitions on a fresh contract', () => {
  const state = { contractId: REUSE_CONTRACT };

  test('dataContractCreate publishes a contract @signing', async ({ page }) => {
    skipUnlessKeys();
    test.skip(Boolean(REUSE_CONTRACT), 'EVO_TEST_DOCUMENT_CONTRACT_ID: reusing an existing contract');
    const result = await sign(page, 'dataContractCreate', { documentSchemas: schemas }, { expectInConfirm: ['note, card'] });
    expect(result.contractId).toMatch(/^[1-9A-HJ-NP-Za-km-z]{43,44}$/);
    state.contractId = result.contractId;
  });

  test('dataContractUpdate adds an erasable document type @signing', async ({ page }) => {
    skipUnlessKeys();
    const erasable = {
      type: 'object', documentsKeepHistory: true, canBeDeleted: true, canBeErased: true,
      properties: { entry: { type: 'string', maxLength: 64, position: 0 } }, additionalProperties: false,
    };
    const result = await sign(page, 'dataContractUpdate', { dataContractId: state.contractId, newDocumentSchemas: { [ERASABLE_TYPE]: erasable } }, { expectInConfirm: [state.contractId, ERASABLE_TYPE] });
    expect(result.version).toBe(result.previousVersion + 1);
    expect(result.documentTypes).toEqual(expect.arrayContaining(['note', 'card', ERASABLE_TYPE]));
  });

  test('documentReplace replaces a document created by documentCreate @signing', async ({ page }) => {
    skipUnlessKeys();
    const created = await sign(page, 'documentCreate', { dataContractId: state.contractId, documentTypeName: 'note', properties: { message: 'created by the signing test' } });
    state.noteId = created.documentId;
    const replaced = await sign(page, 'documentReplace', {
      dataContractId: state.contractId, documentTypeName: 'note', documentId: state.noteId, properties: { message: 'replaced by the signing test' },
    }, { expectInConfirm: [state.noteId] });
    expect(String(replaced.newRevision)).toBe('2');
  });

  test('documentDelete deletes that document @signing', async ({ page }) => {
    skipUnlessKeys();
    const result = await sign(page, 'documentDelete', { dataContractId: state.contractId, documentTypeName: 'note', documentId: state.noteId }, { expectInConfirm: [state.noteId] });
    expect(result.deleted).toBe(true);
  });

  test('documentSetPrice lists a tradeable card @signing', async ({ page }) => {
    skipUnlessKeys();
    const created = await sign(page, 'documentCreate', { dataContractId: state.contractId, documentTypeName: 'card', properties: { name: 'signing test card' } });
    state.cardId = created.documentId;
    const result = await sign(page, 'documentSetPrice', { dataContractId: state.contractId, documentTypeName: 'card', documentId: state.cardId, price: '1000' }, { expectInConfirm: ['1000 credits'] });
    expect(String(result.price)).toBe('1000');
  });

  test('documentTransfer gives the card to another identity @signing', async ({ page }) => {
    skipUnlessKeys();
    const result = await sign(page, 'documentTransfer', { dataContractId: state.contractId, documentTypeName: 'card', documentId: state.cardId, recipientId: RECIPIENT }, { expectInConfirm: [RECIPIENT] });
    expect(result.recipientId).toBe(RECIPIENT);
  });

  test('documentErase erases the history of a deleted document of an erasable type @signing', async ({ page }) => {
    skipUnlessKeys();
    const doc = { dataContractId: state.contractId, documentTypeName: ERASABLE_TYPE };
    const created = await sign(page, 'documentCreate', { ...doc, properties: { entry: 'to be erased' } });
    await sign(page, 'documentDelete', { ...doc, documentId: created.documentId });
    const result = await sign(page, 'documentErase', { ...doc, documentId: created.documentId, ownerId: identityId, confirmErase: true }, { expectInConfirm: ['Irreversible', created.documentId] });
    expect(result.erasedBy).toBe(identityId);
  });
});

test.describe.serial('DPNS register and delete', () => {
  // TEST_DPNS_DELETE_LABEL is released again by dpnsDeleteName, so the pair can be re-run. Without
  // it, a random non-contested label is registered and deleted.
  const label = secrets.TEST_DPNS_DELETE_LABEL || `sdk5${randomBytes(12).toString('hex')}`;
  // DPNS stores the homograph-safe form (o -> 0, i/l -> 1); compare in that form, and as a boolean
  // so a mismatch does not print the label.
  const safe = (name) => String(name).toLowerCase().replace(/o/g, '0').replace(/[il]/g, '1');

  test('dpnsRegister registers a non-contested name @signing', async ({ page }) => {
    skipUnlessKeys();
    const result = await sign(page, 'dpnsRegister', { label }, { expectInConfirm: [`${label}.dash`] });
    expect(safe(result.fullDomainName) === safe(`${label}.dash`), 'registered name matches the label').toBe(true);
  });

  test('dpnsDeleteName releases it again @signing', async ({ page }) => {
    skipUnlessKeys();
    const result = await sign(page, 'dpnsDeleteName', { name: `${label}.dash` }, { expectInConfirm: [`${label}.dash`] });
    expect(result.name === `${label}.dash`, 'deleted name matches the label').toBe(true);
    expect(result.deletedDocumentId).toBeTruthy();
  });
});
