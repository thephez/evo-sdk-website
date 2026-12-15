import { describe, expect, it, vi } from 'vitest';
import { adapterFor, adapters } from '../../src/lib/adapters/index.js';
import { renderGeneratedCode } from '../../src/lib/code-preview.js';
import { resolveMethod, runGenerated } from '../../src/lib/execute.js';
import { confirmRows, executeRun, grantApproval, prepareRun, previewCode, refusal } from '../../src/lib/run.js';
import { buildFields, initialValues } from '../../src/lib/schema.js';
import { fetchBundle, readWithProgress } from '../../src/lib/sdk-loader.js';
import { scrubSecrets, signerSession } from '../../src/lib/signer-session.js';

const balance = {
  id: 'getIdentityBalance', kind: 'query', label: 'Get Identity Balance', sdkPath: 'identities.balance',
  proof: { supported: true, sdkPath: 'identities.balanceWithProof' }, safety: { signs: false, network: 'required' },
  inputSchema: { type: 'object', required: ['identityId'], 'x-parameterOrder': ['identityId'], properties: { identityId: { type: 'string', format: 'identifier' } } },
};
const transfer = {
  id: 'identityCreditTransfer', kind: 'transition', label: 'Identity Credit Transfer', sdkPath: 'identities.creditTransfer',
  proof: { supported: false }, safety: { signs: true, network: 'required', testnetOnly: true }, overlay: { adapter: 'identityCreditTransfer' },
  inputSchema: { type: 'object', required: ['recipientId', 'amount'], properties: { recipientId: { type: 'string', format: 'identifier' }, amount: { type: 'string', format: 'bigint' } } },
};

describe('generic executor', () => {
  const client = { identities: { balance: vi.fn(async (id) => `plain:${id}`), balanceWithProof: vi.fn(async (id) => `proof:${id}`) }, decisionProposals: { multipleChoice: { get: vi.fn(async () => 'nested') } } };
  const sdk = { wallet: { generateMnemonic: vi.fn(() => 'words') } };

  it('calls the facade method with positional arguments, or its WithProof variant', async () => {
    expect(await runGenerated({ sdk, client, operation: balance, args: ['abc'], withProof: false })).toBe('plain:abc');
    expect(await runGenerated({ sdk, client, operation: balance, args: ['abc'], withProof: true })).toBe('proof:abc');
  });
  it('resolves nested facades and the wallet namespace', async () => {
    expect(resolveMethod(sdk, client, 'decisionProposals.multipleChoice.get').name).toBe('get');
    expect(await runGenerated({ sdk, client: null, operation: { sdkPath: 'wallet.generateMnemonic', proof: {} }, args: [] })).toBe('words');
    expect(() => resolveMethod(sdk, client, 'identities.nope')).toThrow(/no method/);
  });
});

describe('code preview', () => {
  it('renders the same call the executor makes', () => {
    const code = renderGeneratedCode({ operation: balance, args: ['abc'], network: 'testnet', withProof: true });
    expect(code).toContain("new EvoSDK({ network: 'testnet', trusted: true, proofs: true })");
    expect(code).toContain('await sdk.identities.balanceWithProof("abc");');
  });
  it('omits connect for local operations and imports wallet for wallet helpers', () => {
    expect(renderGeneratedCode({ operation: { ...balance, safety: { network: 'none' } }, args: [], network: 'testnet' })).not.toContain('connect()');
    const wallet = renderGeneratedCode({ operation: { sdkPath: 'wallet.signMessage', proof: {}, safety: { network: 'none' } }, args: ['hi'], network: 'testnet' });
    expect(wallet).toContain("import { wallet } from '@dashevo/evo-sdk';");
    expect(wallet).toContain('await wallet.signMessage("hi");');
  });
});

describe('signing operations', () => {
  const fields = buildFields(transfer.inputSchema);
  const values = { ...initialValues(fields), recipientId: 'HJDx', amount: '100000' };
  const signer = { identityId: ' 7Xcr ', privateKeyWif: 'cTESTKEYTESTKEYTESTKEY' };

  it('refuses mainnet and a missing signer before anything runs', () => {
    expect(refusal(transfer, { network: 'mainnet', signer })).toMatch(/only available on testnet/);
    expect(refusal(transfer, { network: 'testnet', signer: { identityId: '', privateKeyWif: 'x' } })).toMatch(/identity ID/);
    expect(refusal(transfer, { network: 'testnet', signer: { identityId: 'a', privateKeyWif: '' } })).toMatch(/private key/);
    expect(refusal(transfer, { network: 'testnet', signer })).toBeNull();
    expect(refusal(balance, { network: 'mainnet', signer: null })).toBeNull();
  });

  it('confirm rows show network, sender, recipient and amount, and no key', () => {
    const prepared = prepareRun(transfer, fields, values);
    expect(prepared.inputs).toEqual({ recipientId: 'HJDx', amount: 100000n });
    const rows = confirmRows(transfer, prepared, { network: 'testnet', signer });
    expect(Object.fromEntries(rows.map((row) => [row.label, row.value]))).toMatchObject({ Network: 'testnet', 'Sender identity': '7Xcr', 'Recipient identity': 'HJDx', Amount: '100000 credits' });
    expect(JSON.stringify(rows)).not.toContain(signer.privateKeyWif);
  });

  it('the code preview never contains the key', () => {
    const code = previewCode(transfer, fields, values, { network: 'testnet', withProof: false, signerIdentityId: signer.identityId });
    expect(code).toContain('amount: 100000n');
    expect(code).toContain('sdk.identities.fetch("7Xcr")');
    expect(code).toContain('signer.addKeyFromWif(privateKeyWif)');
    expect(code).not.toContain(signer.privateKeyWif);
  });

  it('the adapter fetches the identity, signs with the session key and broadcasts once', async () => {
    const added = [];
    const sdk = {
      IdentitySigner: class { addKey(key) { added.push(key); } },
      PrivateKey: { fromWIF: (wif) => ({ wif }) },
    };
    const creditTransfer = vi.fn(async () => ({ senderBalance: 9n, recipientBalance: 1n }));
    const client = { identities: { fetch: vi.fn(async (id) => ({ id })), creditTransfer } };
    const result = await adapters.identityCreditTransfer.run({ sdk, client, inputs: { recipientId: 'HJDx', amount: 5n }, network: 'testnet', signer: { identityId: '7Xcr', privateKeyWif: 'cKEY' } });
    expect(client.identities.fetch).toHaveBeenCalledWith('7Xcr');
    expect(creditTransfer).toHaveBeenCalledTimes(1);
    expect(creditTransfer.mock.calls[0][0]).toMatchObject({ identity: { id: '7Xcr' }, recipientId: 'HJDx', amount: 5n });
    expect(added).toEqual([{ wif: 'cKEY' }]);
    expect(result).toMatchObject({ senderBalance: 9n, recipientBalance: 1n });
    await expect(adapters.identityCreditTransfer.run({ sdk, client, inputs: { recipientId: 'HJDx', amount: 0n }, signer: { identityId: '7Xcr', privateKeyWif: 'cKEY' } })).rejects.toThrow(/greater than zero/);
  });

  it('an invalid WIF is reported without echoing it', async () => {
    const sdk = { IdentitySigner: class { addKey() {} }, PrivateKey: { fromWIF: (wif) => { throw new Error(`bad key ${wif}`); } } };
    const client = { identities: { fetch: async (id) => ({ id }), creditTransfer: vi.fn() } };
    const attempt = adapters.identityCreditTransfer.run({ sdk, client, inputs: { recipientId: 'r', amount: 1n }, signer: { identityId: 'i', privateKeyWif: 'cLEAKEDKEY' } });
    await expect(attempt).rejects.toThrow(/not a valid WIF/);
    await expect(attempt).rejects.not.toThrow(/cLEAKEDKEY/);
    expect(client.identities.creditTransfer).not.toHaveBeenCalled();
  });

  it('adapterFor rejects an unregistered adapter name', () => {
    expect(adapterFor(balance)).toBeNull();
    expect(adapterFor(transfer)).toBe(adapters.identityCreditTransfer);
    expect(() => adapterFor({ overlay: { adapter: 'missing' } })).toThrow(/No adapter named/);
  });
});

describe('signer session', () => {
  it('holds the key in memory and forgets it on clear', () => {
    const seen = [];
    const stop = signerSession.subscribe((value) => seen.push(value.privateKeyWif));
    signerSession.set({ identityId: 'id', privateKeyWif: 'cKEY' });
    expect(signerSession.hasKey()).toBe(true);
    signerSession.clear();
    expect(signerSession.get()).toEqual({ identityId: '', privateKeyWif: '' });
    expect(signerSession.hasKey()).toBe(false);
    stop();
    expect(seen).toEqual(['cKEY', '']);
  });
  it('scrubs secrets from text shown to the user', () => {
    expect(scrubSecrets('bad key cSECRETSECRET here', ['cSECRETSECRET', '', undefined])).toBe('bad key [redacted] here');
  });
});

describe('SDK loader', () => {
  const body = (chunks) => new ReadableStream({ start(controller) { for (const chunk of chunks) controller.enqueue(chunk); controller.close(); } });

  it('reports real received bytes against Content-Length', async () => {
    const response = new Response(body([new Uint8Array(4), new Uint8Array(6)]), { headers: { 'content-length': '10' } });
    const seen = [];
    const chunks = await readWithProgress(response, { expectedBytes: 99, onProgress: (progress) => seen.push([progress.received, progress.total]) });
    expect(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)).toBe(10);
    expect(seen).toEqual([[0, 10], [4, 10], [10, 10], [10, 10]]);
  });

  it('uses the spec size when the body is compressed (Content-Length counts encoded bytes)', async () => {
    const response = new Response(body([new Uint8Array(8)]), { headers: { 'content-length': '3', 'content-encoding': 'gzip' } });
    const seen = [];
    await readWithProgress(response, { expectedBytes: 8, onProgress: (progress) => seen.push([progress.received, progress.total]) });
    expect(seen[0]).toEqual([0, 8]);
    expect(seen.at(-1)).toEqual([8, 8]);
  });

  it('fetches a versioned URL once, stores it, and serves the next load from the cache', async () => {
    const store = new Map();
    const cache = {
      match: async (url) => store.get(url)?.clone(),
      put: async (url, response) => { store.set(url, response); },
      keys: async () => [...store.keys()].map((url) => ({ url })),
      delete: async (request) => store.delete(typeof request === 'string' ? request : request.url),
    };
    const cacheStorage = { open: async () => cache };
    const fetchImpl = vi.fn(async () => new Response(body([new Uint8Array(5)]), { headers: { 'content-length': '5' } }));
    const first = await fetchBundle({ url: 'https://example.test/sdk/evo-sdk.module.js', version: '5.1.1', fetchImpl, cacheStorage });
    expect(first).toMatchObject({ source: 'network', bytes: 5 });
    // Nothing is cached until the caller reports a successful import.
    expect(store.size).toBe(0);
    await first.store();
    expect(store.size).toBe(1);
    expect(fetchImpl).toHaveBeenCalledWith('https://example.test/sdk/evo-sdk.module.js?v=5.1.1');
    const sources = [];
    const second = await fetchBundle({ url: 'https://example.test/sdk/evo-sdk.module.js', version: '5.1.1', fetchImpl, cacheStorage, onProgress: (progress) => sources.push(progress.source) });
    expect(second).toMatchObject({ source: 'cache', bytes: 5 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(new Set(sources)).toEqual(new Set(['cache']));
    // A cached copy that fails to import is evicted, so a retry goes back to the network.
    await second.evict();
    expect(store.size).toBe(0);
  });

  it('fails with the HTTP status when the bundle is missing', async () => {
    const fetchImpl = async () => new Response('nope', { status: 404, statusText: 'Not Found' });
    await expect(fetchBundle({ url: 'https://example.test/x.js', fetchImpl, cacheStorage: null })).rejects.toThrow(/404/);
  });
});

describe('document adapters', () => {
  class FakeDocument { constructor(options) { Object.assign(this, options); this.id = 'doc1'; } }
  const key = (purpose, securityLevel, hash, disabledAt) => ({ purpose, securityLevel, disabledAt, getPublicKeyHash: () => hash });

  it('documentCreate signs with the authentication key that matches the session WIF', async () => {
    const create = vi.fn(async () => undefined);
    const identity = { publicKeys: [key('AUTHENTICATION', 'MASTER', 'h1'), key('TRANSFER', 'CRITICAL', 'h1'), key('AUTHENTICATION', 'HIGH', 'h1', 5), key('AUTHENTICATION', 'CRITICAL', 'h1')] };
    const sdk = { Document: FakeDocument, IdentitySigner: class { addKey() {} }, PrivateKey: { fromWIF: () => ({ getPublicKeyHash: () => 'h1' }) } };
    const client = { identities: { fetch: async () => identity }, documents: { create } };
    const result = await adapters.documentCreate.run({ sdk, client, inputs: { dataContractId: 'c', documentTypeName: 'note', properties: { message: 'hi' } }, signer: { identityId: 'me', privateKeyWif: 'cKEY' } });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].identityKey).toBe(identity.publicKeys[3]); // not master, transfer or disabled
    expect(create.mock.calls[0][0].document).toMatchObject({ dataContractId: 'c', ownerId: 'me', documentTypeName: 'note', properties: { message: 'hi' } });
    expect(result.documentId).toBe('doc1');

    sdk.PrivateKey.fromWIF = () => ({ getPublicKeyHash: () => 'other' });
    await expect(adapters.documentCreate.run({ sdk, client, inputs: { dataContractId: 'c', documentTypeName: 'note', properties: {} }, signer: { identityId: 'me', privateKeyWif: 'cKEY' } })).rejects.toThrow(/not an enabled/);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('contest fund adapter reads the getter-only result', async () => {
    const client = { documents: { contestFundToJoin: vi.fn(async () => ({ indexName: 'parentNameAndLabel', credits: 10n })) } };
    expect(await adapters.documentContestFund.run({ sdk: { Document: FakeDocument }, client, inputs: { dataContractId: 'c', ownerId: 'o', documentTypeName: 'domain', properties: {} } })).toEqual({ indexName: 'parentNameAndLabel', credits: 10n });
    client.documents.contestFundToJoin = async () => undefined;
    expect(await adapters.documentContestFund.run({ sdk: { Document: FakeDocument }, client, inputs: {} })).toBeNull();
  });
});

describe('signing needs a confirmed, single-use approval at the execution boundary', () => {
  const operation = { id: 'x', sdkPath: 'identities.creditTransfer', safety: { signs: true, testnetOnly: true } };
  const signer = { identityId: 'sender', privateKeyWif: 'key' };
  const make = () => { const calls = []; return { calls, prepared: { inputs: {}, args: [], adapter: { run: async (ctx) => { calls.push(ctx.network); return 'sent'; } } } }; };

  it('refuses without an approval', async () => {
    const { calls, prepared } = make();
    await expect(executeRun({ operation, prepared, network: 'testnet', signer })).rejects.toThrow(/not confirmed/);
    expect(calls).toEqual([]);
  });

  it('accepts one approval once, and only for the same run, network and signer', async () => {
    const { calls, prepared } = make();
    const approval = grantApproval(prepared, { network: 'testnet', signer });
    await expect(executeRun({ operation, prepared, network: 'testnet', signer, approval })).resolves.toBe('sent');
    await expect(executeRun({ operation, prepared, network: 'testnet', signer, approval })).rejects.toThrow(/not confirmed/);
    const other = make();
    const stale = grantApproval(prepared, { network: 'testnet', signer });
    await expect(executeRun({ operation, prepared: other.prepared, network: 'testnet', signer, approval: stale })).rejects.toThrow(/not confirmed/);
    const wrongSigner = grantApproval(prepared, { network: 'testnet', signer });
    await expect(executeRun({ operation, prepared, network: 'testnet', signer: { ...signer, identityId: 'someone-else' }, approval: wrongSigner })).rejects.toThrow(/not confirmed/);
    expect(calls).toEqual(['testnet']);
  });

  it('still refuses mainnet even with an approval', async () => {
    const { calls, prepared } = make();
    const approval = grantApproval(prepared, { network: 'mainnet', signer });
    await expect(executeRun({ operation, prepared, network: 'mainnet', signer, approval })).rejects.toThrow(/only available on testnet/);
    expect(calls).toEqual([]);
  });
});
