// Argument shaping of the document / DPNS / data contract transition adapters (family "document")
// against a mock SDK and client. Nothing here touches the network.
import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import YAML from 'yaml';
import { adapters } from '../../src/lib/adapters/index.js';
import { Placeholder } from '../../src/lib/codecs.js';
import { contractConfig } from '../../src/lib/adapters/document-contract-create.js';

const WIF = 'cSECRETWIFNEVERSHOWN';
const ME = 'OwnerIdentity111';
const OTHER = 'OtherIdentity222';
const signer = { identityId: ME, privateKeyWif: WIF };
const key = (purpose, securityLevel, hash = 'h1', disabledAt) => ({ purpose, securityLevel, disabledAt, getPublicKeyHash: () => hash });

function setup({ keys, document, contract, nonce = 4n } = {}) {
  const identity = { id: ME, publicKeys: keys || [key('AUTHENTICATION', 'MASTER'), key('TRANSFER', 'CRITICAL'), key('AUTHENTICATION', 'MEDIUM'), key('AUTHENTICATION', 'HIGH')] };
  class FakeDataContract {
    constructor(options) { Object.assign(this, options); this.id = { toString: () => 'NewContract' }; this.version = 1; }
    setConfig(config) { this.config = config; }
  }
  const sdk = {
    IdentitySigner: class { addKey(k) { this.key = k; } },
    PrivateKey: { fromWIF: () => ({ getPublicKeyHash: () => 'h1' }) },
    Identifier: { fromBase58: (text) => ({ base58: text }) },
    DataContract: FakeDataContract,
  };
  const call = () => vi.fn(async () => undefined);
  const client = {
    identities: { fetch: vi.fn(async () => identity), nonce: vi.fn(async () => nonce) },
    documents: { get: vi.fn(async () => document), replace: call(), delete: call(), transfer: call(), purchase: call(), setPrice: call(), erase: call() },
    dpns: {
      registerName: vi.fn(async () => ({ fullDomainName: 'alice.dash', domainDocumentId: 'dom', preorderDocumentId: 'pre' })),
      deleteName: vi.fn(async () => 'dom'),
      tombstoneName: vi.fn(async () => ({ id: 'tomb' })),
    },
    contracts: { fetch: vi.fn(async () => contract), publish: vi.fn(async (o) => o.dataContract), update: call() },
  };
  return { sdk, client, identity };
}

const stored = (ownerId = ME, revision = 3n) => ({ id: 'Doc1', ownerId: { toString: () => ownerId }, revision, properties: { message: 'old' } });
const ref = { dataContractId: 'Contract1', documentTypeName: 'card', documentId: 'Doc1' };
const run = (name, ctx, inputs, as = signer) => adapters[name].run({ sdk: ctx.sdk, client: ctx.client, inputs, network: 'testnet', signer: as });

describe('document transition adapters', () => {
  it('documentReplace fetches the owned document, raises the revision and swaps the properties', async () => {
    const ctx = setup({ document: stored() });
    const result = await run('documentReplace', ctx, { ...ref, properties: { message: 'new' } });
    expect(ctx.client.documents.get).toHaveBeenCalledWith('Contract1', 'card', 'Doc1');
    const options = ctx.client.documents.replace.mock.calls[0][0];
    expect(options.document.revision).toBe(4n);
    expect(options.document.properties).toEqual({ message: 'new' });
    expect(options.identityKey).toBe(ctx.identity.publicKeys[2]); // first enabled AUTH key matching the WIF, never MASTER/TRANSFER
    expect(result).toMatchObject({ previousRevision: 3n, newRevision: 4n });
  });

  it('documentReplace refuses a document owned by someone else before signing', async () => {
    const ctx = setup({ document: stored(OTHER) });
    await expect(run('documentReplace', ctx, { ...ref, properties: {} })).rejects.toThrow(/owned by OtherIdentity222/);
    expect(ctx.client.documents.replace).not.toHaveBeenCalled();
  });

  it('documentReplace reports a missing document', async () => {
    const ctx = setup({ document: undefined });
    await expect(run('documentReplace', ctx, { ...ref, properties: {} })).rejects.toThrow(/Document not found/);
  });

  it('documentDelete sends the document address with the signer as owner', async () => {
    const ctx = setup();
    await run('documentDelete', ctx, ref);
    expect(ctx.client.documents.delete.mock.calls[0][0].document).toEqual({ id: 'Doc1', ownerId: ME, dataContractId: 'Contract1', documentTypeName: 'card' });
    expect(ctx.client.documents.get).not.toHaveBeenCalled();
  });

  it('documentTransfer converts the recipient to an Identifier and bumps the revision', async () => {
    const ctx = setup({ document: stored() });
    await run('documentTransfer', ctx, { ...ref, recipientId: OTHER });
    const options = ctx.client.documents.transfer.mock.calls[0][0];
    expect(options.recipientId).toEqual({ base58: OTHER });
    expect(options.document.revision).toBe(4n);
    await expect(run('documentTransfer', ctx, { ...ref, recipientId: ME })).rejects.toThrow(/recipient is the signer/);
  });

  it('documentSetPrice passes the BigInt price; rejects a missing one', async () => {
    const ctx = setup({ document: stored() });
    await run('documentSetPrice', ctx, { ...ref, price: 1000n });
    expect(ctx.client.documents.setPrice.mock.calls[0][0]).toMatchObject({ price: 1000n });
    await expect(run('documentSetPrice', ctx, { ...ref, price: undefined })).rejects.toThrow(/Price is required/);
    await expect(run('documentSetPrice', ctx, { ...ref, price: 2n ** 64n })).rejects.toThrow(/64-bit/);
    expect(adapters.documentSetPrice.confirm({ inputs: { ...ref, price: 0n } }).at(-1).value).toMatch(/0 credits/);
  });

  it('documentPurchase buys as the session identity and refuses buying your own document', async () => {
    const ctx = setup({ document: stored(OTHER) });
    const result = await run('documentPurchase', ctx, { ...ref, price: 1000n });
    const options = ctx.client.documents.purchase.mock.calls[0][0];
    expect(options).toMatchObject({ buyerId: { base58: ME }, price: 1000n });
    expect(options.document.revision).toBe(4n);
    expect(result.previousOwnerId).toBe(OTHER);
    const own = setup({ document: stored(ME) });
    await expect(run('documentPurchase', own, { ...ref, price: 1000n })).rejects.toThrow(/already owns/);
    expect(own.client.documents.purchase).not.toHaveBeenCalled();
  });

  it('documentErase requires the confirmation and adds identityId only when the signer is not the owner', async () => {
    const ctx = setup();
    await expect(run('documentErase', ctx, { ...ref, ownerId: ME, confirmErase: false })).rejects.toThrow(/Confirm/);
    await run('documentErase', ctx, { ...ref, ownerId: ME, confirmErase: true });
    expect(ctx.client.documents.erase.mock.calls[0][0]).not.toHaveProperty('identityId');
    expect(ctx.client.documents.erase.mock.calls[0][0].document).toEqual({ id: 'Doc1', ownerId: ME, dataContractId: 'Contract1', documentTypeName: 'card' });
    await run('documentErase', ctx, { ...ref, ownerId: OTHER, confirmErase: true });
    expect(ctx.client.documents.erase.mock.calls[1][0].identityId).toBe(ME);
  });
});

describe('DPNS transition adapters', () => {
  it('dpnsRegister passes label, identity and the optional contest fund', async () => {
    const ctx = setup();
    const result = await run('documentDpnsRegister', ctx, { label: 'alice.dash' });
    const options = ctx.client.dpns.registerName.mock.calls[0][0];
    expect(options.label).toBe('alice');
    expect(options.identity).toBe(ctx.identity);
    expect(options).not.toHaveProperty('contestFund');
    expect(result).toEqual({ status: 'broadcast and confirmed', fullDomainName: 'alice.dash', domainDocumentId: 'dom', preorderDocumentId: 'pre' });
    await run('documentDpnsRegister', ctx, { label: 'bob', contestFund: 5n });
    expect(ctx.client.dpns.registerName.mock.calls[1][0].contestFund).toBe(5n);
  });

  it('dpnsDeleteName passes name, key and signer only', async () => {
    const ctx = setup();
    const result = await run('documentDpnsDeleteName', ctx, { name: 'alice.dash' });
    expect(Object.keys(ctx.client.dpns.deleteName.mock.calls[0][0]).sort()).toEqual(['identityKey', 'name', 'signer']);
    expect(result.deletedDocumentId).toBe('dom');
  });

  it('dpnsTombstoneName requires the confirmation and passes the identity', async () => {
    const ctx = setup();
    await expect(run('documentDpnsTombstoneName', ctx, { name: 'alice', confirmTombstone: false })).rejects.toThrow(/Confirm/);
    expect(ctx.client.dpns.tombstoneName).not.toHaveBeenCalled();
    await run('documentDpnsTombstoneName', ctx, { name: 'alice', confirmTombstone: true });
    expect(ctx.client.dpns.tombstoneName.mock.calls[0][0]).toMatchObject({ name: 'alice', identity: ctx.identity });
  });
});

describe('data contract transition adapters', () => {
  const schemas = { note: { type: 'object', properties: { message: { type: 'string', position: 0 } }, additionalProperties: false } };

  it('dataContractCreate uses the next identity nonce and a CRITICAL/HIGH key', async () => {
    const ctx = setup({ nonce: 7n });
    const result = await run('documentContractCreate', ctx, { documentSchemas: schemas });
    const { dataContract, identityKey } = ctx.client.contracts.publish.mock.calls[0][0];
    expect(dataContract).toMatchObject({ ownerId: ME, identityNonce: 8n, schemas, fullValidation: false, tokens: undefined });
    expect(dataContract.config).toBeUndefined(); // defaults: no setConfig
    expect(identityKey).toBe(ctx.identity.publicKeys[3]); // HIGH, not the MEDIUM key
    expect(result).toMatchObject({ contractId: 'NewContract', documentTypes: ['note'] });
  });

  it('dataContractCreate refuses a MEDIUM-only signer and empty schemas', async () => {
    const ctx = setup({ keys: [key('AUTHENTICATION', 'MEDIUM')] });
    await expect(run('documentContractCreate', ctx, { documentSchemas: schemas })).rejects.toThrow(/CRITICAL\/HIGH/);
    await expect(run('documentContractCreate', setup(), { documentSchemas: {} })).rejects.toThrow(/at least one document type/);
  });

  it('contractConfig applies the legacy defaults', () => {
    expect(contractConfig({})).toBeNull();
    expect(contractConfig({ documentsMutableContractDefault: true })).toBeNull();
    expect(contractConfig({ canBeDeleted: true })).toEqual({
      canBeDeleted: true, readonly: false, keepsHistory: false, documentsKeepHistoryContractDefault: false,
      documentsMutableContractDefault: true, documentsCanBeDeletedContractDefault: true,
    });
    expect(contractConfig({ documentsCanBeDeletedContractDefault: false }).documentsCanBeDeletedContractDefault).toBe(false);
  });

  it('dataContractUpdate bumps the version and merges schemas of a contract the signer owns', async () => {
    const contract = { ownerId: { toString: () => ME }, version: 2, schemas, setSchemas: vi.fn(function (next) { this.schemas = next; }) };
    const ctx = setup({ contract });
    const added = { card: { type: 'object', properties: { name: { type: 'string', position: 0 } }, additionalProperties: false } };
    const result = await run('documentContractUpdate', ctx, { dataContractId: 'Contract1', newDocumentSchemas: added });
    expect(contract.setSchemas).toHaveBeenCalledWith({ ...schemas, ...added }, undefined, false);
    expect(ctx.client.contracts.update.mock.calls[0][0].dataContract.version).toBe(3);
    expect(result).toMatchObject({ previousVersion: 2, version: 3, documentTypes: ['note', 'card'] });

    const foreign = setup({ contract: { ...contract, ownerId: { toString: () => OTHER } } });
    await expect(run('documentContractUpdate', foreign, { dataContractId: 'Contract1', newDocumentSchemas: added })).rejects.toThrow(/owned by/);
    expect(foreign.client.contracts.update).not.toHaveBeenCalled();
  });
});

describe('family registration, previews and confirm rows', () => {
  const overlay = YAML.parse(fs.readFileSync(new URL('../../overlay/document.yaml', import.meta.url), 'utf8')).operations;

  it('every overlay entry names a registered adapter with confirm rows', () => {
    expect(Object.keys(overlay)).toHaveLength(11);
    for (const [id, entry] of Object.entries(overlay)) {
      expect(adapters[entry.adapter], id).toBeDefined();
      expect(typeof adapters[entry.adapter].confirm, id).toBe('function');
      if (entry.verified === false) expect(entry.verificationNote, id).toBeTruthy();
    }
  });

  it('code previews render from redacted inputs and never contain the key', () => {
    for (const [id, entry] of Object.entries(overlay)) {
      const inputs = Object.fromEntries((entry.inputSchema.required || []).map((name) => [name, new Placeholder(name)]));
      const code = adapters[entry.adapter].code({ inputs, network: 'testnet', signer: { identityId: ME } });
      expect(code, id).toContain("network: 'testnet'");
      expect(code, id).toContain(ME);
      expect(code, id).not.toContain(WIF);
      expect(code, id).toMatch(/privateKeyWif/); // the reader supplies the key
    }
  });

  it('confirm rows name what is signed', () => {
    const rows = (name, inputs) => adapters[name].confirm({ inputs, network: 'testnet', signer: { identityId: ME } }).map((row) => `${row.label}: ${row.value}`).join('\n');
    expect(rows('documentTransfer', { ...ref, recipientId: OTHER })).toContain(`Recipient identity: ${OTHER}`);
    expect(rows('documentPurchase', { ...ref, price: 1000n })).toMatch(/Buyer identity: OwnerIdentity111[\s\S]*1000 credits/);
    expect(rows('documentDpnsTombstoneName', { name: 'alice.dash' })).toMatch(/Irreversible/);
    expect(rows('documentErase', { ...ref, ownerId: ME })).toMatch(/Irreversible/);
    expect(rows('documentDpnsRegister', { label: 'alice' })).toContain('Name: alice.dash');
    expect(rows('documentContractCreate', { documentSchemas: { note: {} } })).toContain('Document types: note');
  });
});
