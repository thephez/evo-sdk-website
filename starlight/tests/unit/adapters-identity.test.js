// Argument shaping of the identity and platform-address adapters (src/lib/adapters/identity-*.js),
// with a fake SDK module and client: what each adapter hands the SDK, what it validates before
// signing, and that no key reaches a result, an error, the confirm rows or the code preview.
// Also covers the generic `safety.sessionSigner: false` opt-out in src/lib/run.js.
import { describe, expect, it, vi } from 'vitest';
import { adapters } from '../../src/lib/adapters/index.js';
import { addressInfos, decodeCoreAddress } from '../../src/lib/adapters/shared-identity.js';
import { describeKeysToAdd } from '../../src/lib/adapters/identity-update.js';
import { confirmRows, executeRun, grantApproval, prepareRun, previewCode, refusal, usesSessionSigner } from '../../src/lib/run.js';
import { buildFields, initialValues } from '../../src/lib/schema.js';

const NETWORK = 'testnet';
const L1 = 'yQW6TmUFef5CDyhEYwjoN8aUTMmKLYYNDm'; // testnet P2PKH (test-data.js withdrawal fixture)
const SESSION = { identityId: 'SENDER', privateKeyWif: 'cKEY-session' };

// ---- fake SDK ----------------------------------------------------------------------------------
// A WIF "cKEY-x" stands for a private key whose Platform address is "tdash1x".
class FakeAddress {
  constructor(name) { this.name = name; }
  toHex() { return `hex-${this.name}`; }
  toBech32m(network) { return `${network === 'testnet' ? 'tdash1' : 'dash1'}${this.name}`; }
}
function fakeSdk() {
  const signers = [];
  const sdk = {
    PrivateKey: {
      fromWIF(wif) {
        if (!/^cKEY-/.test(wif)) throw new Error(`bad key ${wif}`);
        const name = wif.slice(5);
        return { name, getPublicKey: () => ({ toBytes: () => new Uint8Array(33).fill(2) }), getPublicKeyHash: () => '11'.repeat(20) };
      },
    },
    PlatformAddress: { fromBech32m(text) { if (!/^tdash1\w+$/.test(text)) throw new Error(`bad address ${text}`); return new FakeAddress(text.slice(6)); } },
    PlatformAddressSigner: class { constructor() { this.keys = []; signers.push(this); } addKey(key) { this.keys.push(key.name); return new FakeAddress(key.name); } },
    IdentitySigner: class { constructor() { this.keys = []; signers.push(this); } addKey(key) { this.keys.push(key.name); } },
    Identity: class { constructor(id) { this.id = id; this.publicKeys = []; } addPublicKey(key) { this.publicKeys.push(key); } },
    Identifier: { fromBytes: (bytes) => ({ toString: () => `random-${bytes.length}` }) },
    IdentityPublicKeyInCreation: class { constructor(options) { Object.assign(this, options); } toIdentityPublicKey() { return { ...this }; } },
    Purpose: { AUTHENTICATION: 0, ENCRYPTION: 1, DECRYPTION: 2, TRANSFER: 3 },
    SecurityLevel: { MASTER: 0, CRITICAL: 1, HIGH: 2, MEDIUM: 3 },
    KeyType: { ECDSA_SECP256K1: 0, ECDSA_HASH160: 2 },
    CoreScript: { fromP2PKH: (hash) => ({ p2pkh: hash.length }), fromP2SH: (hash) => ({ p2sh: hash.length }) },
    PoolingWasm: { Never: 0 },
    FeeStrategyStep: { reduceOutput: (index) => ({ reduceOutput: index }) },
    ContractBounds: { fromJSON: (json) => ({ bounds: json }) },
    AssetLockProof: { fromHex(hex) { if (!/^[0-9a-f]+$/i.test(hex)) throw new Error(`bad proof ${hex}`); return { hex, createIdentityId: () => ({ toString: () => `from-${hex}` }) }; } },
  };
  return { sdk, signers };
}
const info = (name, balance, nonce = 0n) => ({ address: new FakeAddress(name), balance, nonce });

describe('identity adapters are registered under the overlay names', () => {
  it('registers every adapter of the family', () => {
    for (const name of ['identityAddressTransferFromIdentity', 'identityAddressTransfer', 'identityAddressTopUpIdentity', 'identityAddressWithdraw',
      'identityAddressCreateIdentity', 'identityAddressFundFromAssetLock', 'identityCreate', 'identityTopUp', 'identityCreditWithdrawal',
      'identityUpdate', 'identityUpdateKeyLimits']) {
      expect(typeof adapters[name]?.run, name).toBe('function');
    }
  });
});

describe('session identity signs', () => {
  const identityClient = (extra = {}) => ({ identities: { fetch: vi.fn(async (id) => ({ id, publicKeys: [{ keyId: 0 }, { keyId: 3 }, { keyId: 4 }] })), ...extra.identities }, addresses: { ...extra.addresses } });

  it('addressTransferFromIdentity sends one output from the session identity', async () => {
    const { sdk, signers } = fakeSdk();
    const transferFromIdentity = vi.fn(async () => ({ newBalance: 7n, addressInfos: new Map([['k', info('a', 5n)]]) }));
    const client = identityClient({ addresses: { transferFromIdentity } });
    const result = await adapters.identityAddressTransferFromIdentity.run({ sdk, client, network: NETWORK, signer: SESSION, inputs: { recipientAddress: 'tdash1a', amount: 5n } });
    expect(client.identities.fetch).toHaveBeenCalledWith('SENDER');
    expect(transferFromIdentity.mock.calls[0][0]).toMatchObject({ identity: { id: 'SENDER' }, outputs: [{ address: 'tdash1a', amount: 5n }] });
    expect(signers[0].keys).toEqual(['session']);
  });

  it('validates amount and recipient before fetching or signing', async () => {
    const { sdk } = fakeSdk();
    const client = identityClient({ addresses: { transferFromIdentity: vi.fn() } });
    const run = (inputs) => adapters.identityAddressTransferFromIdentity.run({ sdk, client, network: NETWORK, signer: SESSION, inputs });
    await expect(run({ recipientAddress: 'tdash1a', amount: 0n })).rejects.toThrow(/greater than zero/);
    await expect(run({ recipientAddress: 'nope', amount: 1n })).rejects.toThrow(/not a valid Platform address/);
    expect(client.identities.fetch).not.toHaveBeenCalled();
    expect(client.addresses.transferFromIdentity).not.toHaveBeenCalled();
  });

  it('identityCreditWithdrawal checks the L1 address network and passes optional fields only when given', async () => {
    const { sdk } = fakeSdk();
    const creditWithdrawal = vi.fn(async () => 99n);
    const client = identityClient({ identities: { creditWithdrawal } });
    const run = (inputs) => adapters.identityCreditWithdrawal.run({ sdk, client, network: NETWORK, signer: SESSION, inputs });
    expect(await run({ amount: 1190000n, toAddress: L1 })).toMatchObject({ withdrawnAmount: 1190000n, remainingBalance: 99n });
    expect(creditWithdrawal.mock.calls[0][0]).toMatchObject({ amount: 1190000n, toAddress: L1, coreFeePerByte: undefined });
    await run({ amount: 5n, coreFeePerByte: 2 });
    expect(creditWithdrawal.mock.calls[1][0]).toMatchObject({ toAddress: undefined, coreFeePerByte: 2 });
    await expect(run({ amount: 5n, toAddress: 'XmoqTiKgihzS9ytF1vEbcc86NktnqvCjih' })).rejects.toThrow(/not a testnet address/);
    await expect(run({ amount: 5n, toAddress: 'yQW6TmUFef5CDyhEYwjoN8aUTMmKLYYNDn' })).rejects.toThrow(/checksum/);
    await expect(run({ amount: 5n, coreFeePerByte: -1 })).rejects.toThrow(/Core fee per byte/);
    await expect(run({ amount: 0n })).rejects.toThrow(/greater than zero/);
    expect(creditWithdrawal).toHaveBeenCalledTimes(2);
  });

  it('identityUpdateKeyLimits needs a budget or an expiry, both positive', async () => {
    const { sdk } = fakeSdk();
    const updateKeyLimits = vi.fn(async (options) => ({ keyId: options.keyId }));
    const client = identityClient({ identities: { updateKeyLimits } });
    const run = (inputs) => adapters.identityUpdateKeyLimits.run({ sdk, client, network: NETWORK, signer: SESSION, inputs });
    await run({ keyId: 13, addBudget: 2000000n });
    expect(updateKeyLimits.mock.calls[0][0]).toMatchObject({ keyId: 13, addBudget: 2000000n, expiresAt: undefined, identity: { id: 'SENDER' } });
    await expect(run({ keyId: 13 })).rejects.toThrow(/added budget or a new expiry/);
    await expect(run({ keyId: 13, addBudget: 0n })).rejects.toThrow(/greater than zero/);
    await expect(run({ keyId: 1.5, expiresAt: 5n })).rejects.toThrow(/Key ID/);
    expect(updateKeyLimits).toHaveBeenCalledTimes(1);
  });
});

describe('identityUpdate', () => {
  const key = { purpose: 'AUTHENTICATION', securityLevel: 'HIGH', keyType: 'ECDSA_SECP256K1', totalBudget: '1000000' };
  const setup = () => {
    const { sdk, signers } = fakeSdk();
    const update = vi.fn(async () => undefined);
    const client = { identities: { fetch: vi.fn(async (id) => ({ id, publicKeys: [{ keyId: 0 }, { keyId: 12 }, { keyId: 3 }] })), update } };
    const run = (inputs) => adapters.identityUpdate.run({ sdk, client, network: NETWORK, signer: { identityId: 'SENDER', privateKeyWif: 'cKEY-master' }, inputs });
    return { sdk, signers, update, client, run };
  };

  it('assigns key IDs after the highest one, adds the new key to the signer, and disables nothing unasked', async () => {
    const { signers, update, run } = setup();
    const result = await run({ addPublicKeys: [key], addPublicKeyWifs: 'cKEY-new' });
    const options = update.mock.calls[0][0];
    expect(options.addPublicKeys).toHaveLength(1);
    expect(options.addPublicKeys[0]).toMatchObject({ keyId: 13, purpose: 'AUTHENTICATION', securityLevel: 'HIGH', keyType: 'ECDSA_SECP256K1', isReadOnly: false, totalBudget: 1000000n });
    expect(options.addPublicKeys[0].data).toHaveLength(33);
    expect(options.disablePublicKeys).toBeUndefined();
    expect(signers.at(-1).keys).toEqual(['master', 'new']);
    expect(result).toEqual({ status: 'broadcast and confirmed', identityId: 'SENDER', addedKeyIds: [13], disabledKeyIds: [] });
  });

  it('HASH160 keys carry the key hash and do not sign their own registration', async () => {
    const { signers, update, run } = setup();
    await run({ addPublicKeys: [{ purpose: 'TRANSFER', securityLevel: 'CRITICAL', keyType: 'ECDSA_HASH160' }], addPublicKeyWifs: 'cKEY-h' });
    expect(update.mock.calls[0][0].addPublicKeys[0].data).toHaveLength(20);
    expect(signers.at(-1).keys).toEqual(['master']);
  });

  it('disables only the listed IDs', async () => {
    const { update, run } = setup();
    await run({ disablePublicKeys: [5, 6] });
    expect(update.mock.calls[0][0]).toMatchObject({ addPublicKeys: undefined, disablePublicKeys: [5, 6] });
  });

  it('rejects bad input before fetching the identity, without quoting a WIF', async () => {
    const { update, client, run } = setup();
    await expect(run({})).rejects.toThrow(/at least one key/);
    await expect(run({ addPublicKeys: [key] })).rejects.toThrow(/one private key WIF per key/);
    await expect(run({ addPublicKeys: [key, key], addPublicKeyWifs: 'cKEY-a' })).rejects.toThrow(/2 keys, 1 WIFs/);
    await expect(run({ addPublicKeys: [{ ...key, privateKeyWif: 'cKEY-x' }], addPublicKeyWifs: 'cKEY-x' })).rejects.toThrow(/must not include privateKeyWif/);
    await expect(run({ addPublicKeys: [{ ...key, securityLevel: 'MASTER' }], addPublicKeyWifs: 'cKEY-a' })).rejects.toThrow(/below MASTER/);
    await expect(run({ addPublicKeys: [{ ...key, keyType: 'BLS12_381' }], addPublicKeyWifs: 'cKEY-a' })).rejects.toThrow(/keyType/);
    await expect(run({ addPublicKeys: [{ ...key, totalBudget: undefined, purpose: 'NOPE' }], addPublicKeyWifs: 'cKEY-a' })).rejects.toThrow(/named SDK key purpose/);
    const leaked = run({ addPublicKeys: [key], addPublicKeyWifs: 'notAWIFsecret' });
    await expect(leaked).rejects.toThrow(/not a valid WIF/);
    await expect(leaked).rejects.not.toThrow(/notAWIFsecret/);
    expect(client.identities.fetch).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('a requested keyId must be the one Platform will assign', async () => {
    const { run, update } = setup();
    await expect(run({ addPublicKeys: [{ ...key, keyId: 4 }], addPublicKeyWifs: 'cKEY-a' })).rejects.toThrow(/keyId must be 13/);
    expect(update).not.toHaveBeenCalled();
  });

  it('confirm rows describe the keys without key material', () => {
    const rows = adapters.identityUpdate.confirm({ inputs: { addPublicKeys: [key], addPublicKeyWifs: 'cKEY-secret', disablePublicKeys: [7] } });
    const text = JSON.stringify(rows);
    expect(text).toContain('AUTHENTICATION / HIGH / ECDSA_SECP256K1 / budget 1000000 credits');
    expect(text).toContain('7 (a disabled key cannot be re-enabled)');
    expect(text).not.toContain('cKEY-secret');
    expect(describeKeysToAdd(undefined)).toEqual([]);
  });
});

describe('platform-address keys sign', () => {
  const addressClient = (balances, methods) => ({
    identities: { fetch: vi.fn(async (id) => ({ id })) },
    addresses: { get: vi.fn(async (address) => (address.name in balances ? info(address.name, balances[address.name]) : undefined)), ...methods },
  });

  it('addressTransfer spends from the key\'s own address and checks a named sender against it', async () => {
    const { sdk, signers } = fakeSdk();
    const transfer = vi.fn(async () => new Map([['x', info('b', 30n)]]));
    const client = addressClient({ a: 100n }, { transfer });
    const run = (inputs) => adapters.identityAddressTransfer.run({ sdk, client, network: NETWORK, inputs });
    const result = await run({ addressPrivateKeyWif: 'cKEY-a', recipientAddress: 'tdash1b', amount: 30n });
    expect(transfer.mock.calls[0][0]).toMatchObject({ inputs: [{ address: 'tdash1a', amount: 30n }], outputs: [{ address: 'tdash1b', amount: 30n }] });
    expect(signers[0].keys).toEqual(['a']);
    expect(result.addressInfos).toEqual({ tdash1b: { balance: '30', nonce: '0' } });
    await expect(run({ senderAddress: 'tdash1z', addressPrivateKeyWif: 'cKEY-a', recipientAddress: 'tdash1b', amount: 1n })).rejects.toThrow(/does not match/);
    await expect(run({ addressPrivateKeyWif: 'cKEY-a', recipientAddress: 'tdash1a', amount: 1n })).rejects.toThrow(/must be different/);
    await expect(run({ addressPrivateKeyWif: 'cKEY-a', recipientAddress: 'tdash1b', amount: 101n })).rejects.toThrow(/insufficient balance/);
    await expect(run({ addressPrivateKeyWif: 'cKEY-empty', recipientAddress: 'tdash1b', amount: 1n })).rejects.toThrow(/not funded/);
    expect(transfer).toHaveBeenCalledTimes(1);
  });

  it('retries once, with a rebuilt transition, only on a nonce error', async () => {
    const { sdk } = fakeSdk();
    const transfer = vi.fn().mockRejectedValueOnce(new Error('invalid nonce')).mockResolvedValueOnce(new Map());
    const client = addressClient({ a: 100n }, { transfer });
    await adapters.identityAddressTransfer.run({ sdk, client, network: NETWORK, inputs: { addressPrivateKeyWif: 'cKEY-a', recipientAddress: 'tdash1b', amount: 1n } });
    expect(transfer).toHaveBeenCalledTimes(2);
    expect(client.addresses.get).toHaveBeenCalledTimes(2);
    const failing = vi.fn(async () => { throw new Error('Insufficient combined address balances'); });
    const other = addressClient({ a: 100n }, { transfer: failing });
    await expect(adapters.identityAddressTransfer.run({ sdk, client: other, network: NETWORK, inputs: { addressPrivateKeyWif: 'cKEY-a', recipientAddress: 'tdash1b', amount: 1n } })).rejects.toThrow(/Insufficient/);
    expect(failing).toHaveBeenCalledTimes(1);
  });

  it('addressTopUpIdentity fetches the identity and spends the address', async () => {
    const { sdk } = fakeSdk();
    const topUpIdentity = vi.fn(async () => ({ newBalance: 9n, addressInfos: new Map() }));
    const client = addressClient({ b: 50n }, { topUpIdentity });
    const result = await adapters.identityAddressTopUpIdentity.run({ sdk, client, network: NETWORK, inputs: { identityId: 'TARGET', addressPrivateKeyWif: 'cKEY-b', amount: 10n } });
    expect(client.identities.fetch).toHaveBeenCalledWith('TARGET');
    expect(topUpIdentity.mock.calls[0][0]).toMatchObject({ identity: { id: 'TARGET' }, inputs: [{ address: 'tdash1b', amount: 10n }] });
    expect(result).toMatchObject({ newBalance: 9n, identityId: 'TARGET' });
    client.identities.fetch = async () => undefined;
    await expect(adapters.identityAddressTopUpIdentity.run({ sdk, client, network: NETWORK, inputs: { identityId: 'GONE', addressPrivateKeyWif: 'cKEY-b', amount: 10n } })).rejects.toThrow(/Identity not found/);
  });

  it('addressWithdraw builds the L1 output script and never pools', async () => {
    const { sdk } = fakeSdk();
    const withdraw = vi.fn(async () => new Map());
    const client = addressClient({ a: 5000000n }, { withdraw });
    await adapters.identityAddressWithdraw.run({ sdk, client, network: NETWORK, inputs: { addressPrivateKeyWif: 'cKEY-a', amount: 1190000n, toAddress: L1 } });
    expect(withdraw.mock.calls[0][0]).toMatchObject({ inputs: [{ address: 'tdash1a', amount: 1190000n }], coreFeePerByte: 1, pooling: 0, outputScript: { p2pkh: 20 } });
    await expect(adapters.identityAddressWithdraw.run({ sdk, client, network: NETWORK, inputs: { addressPrivateKeyWif: 'cKEY-a', amount: 1n, toAddress: 'XmoqTiKgihzS9ytF1vEbcc86NktnqvCjih' } })).rejects.toThrow(/not a testnet address/);
    expect(withdraw).toHaveBeenCalledTimes(1);
  });

  it('addressCreateIdentity signs with the address key and the new MASTER key', async () => {
    const { sdk, signers } = fakeSdk();
    const createIdentity = vi.fn(async (options) => ({ identity: { id: { toString: () => 'NEWID' } }, addressInfos: new Map(), options }));
    const client = addressClient({ a: 100n }, { createIdentity });
    const result = await adapters.identityAddressCreateIdentity.run({ sdk, client, network: NETWORK, inputs: { addressPrivateKeyWif: 'cKEY-a', amount: 30n, identityPrivateKeyWif: 'cKEY-owner' } });
    const options = createIdentity.mock.calls[0][0];
    expect(options.inputs).toEqual([{ address: 'tdash1a', amount: 30n }]);
    expect(options.identity.publicKeys).toEqual([expect.objectContaining({ keyId: 0, purpose: 0, securityLevel: 0, keyType: 0 })]);
    expect(options.identitySigner.keys).toEqual(['owner']);
    expect(options.addressSigner.keys).toEqual(['a']);
    expect(signers).toHaveLength(2);
    expect(result.identityId).toBe('NEWID');
  });
});

describe('asset-lock one-time key signs', () => {
  it('identityCreate derives the identity ID from the proof', async () => {
    const { sdk } = fakeSdk();
    const create = vi.fn(async () => undefined);
    const result = await adapters.identityCreate.run({ sdk, client: { identities: { create } }, network: NETWORK, inputs: { assetLockProof: 'ab12', assetLockPrivateKeyWif: 'cKEY-lock', identityPrivateKeyWif: 'cKEY-owner' } });
    const options = create.mock.calls[0][0];
    expect(options.assetLockProof.hex).toBe('ab12');
    expect(options.assetLockPrivateKey.name).toBe('lock');
    expect(options.signer.keys).toEqual(['owner']);
    expect(options.identity.publicKeys[0]).toMatchObject({ keyId: 0, purpose: 0, securityLevel: 0 });
    expect(result.identityId).toBe('from-ab12');
  });

  it('identityTopUp passes only the identity, proof and one-time key', async () => {
    const { sdk } = fakeSdk();
    const topUp = vi.fn(async () => 42n);
    const client = { identities: { fetch: vi.fn(async (id) => ({ id })), topUp } };
    expect(await adapters.identityTopUp.run({ sdk, client, network: NETWORK, inputs: { identityId: 'T', assetLockProof: 'ab', assetLockPrivateKeyWif: 'cKEY-lock' } })).toMatchObject({ balance: 42n });
    expect(Object.keys(topUp.mock.calls[0][0]).sort()).toEqual(['assetLockPrivateKey', 'assetLockProof', 'identity']);
    const bad = adapters.identityTopUp.run({ sdk, client, network: NETWORK, inputs: { identityId: 'T', assetLockProof: 'zz-secret-proof', assetLockPrivateKeyWif: 'cKEY-lock' } });
    await expect(bad).rejects.toThrow(/not a valid hex-encoded proof/);
    await expect(bad).rejects.not.toThrow(/zz-secret-proof/);
    expect(topUp).toHaveBeenCalledTimes(1);
  });

  it('addressFundFromAssetLock funds the key\'s own address with the remainder', async () => {
    const { sdk } = fakeSdk();
    const fundFromAssetLock = vi.fn(async () => new Map());
    const client = { addresses: { fundFromAssetLock } };
    const inputs = { assetLockProof: 'ab', assetLockPrivateKeyWif: 'cKEY-lock', recipientAddress: 'tdash1r', addressPrivateKeyWif: 'cKEY-r' };
    await adapters.identityAddressFundFromAssetLock.run({ sdk, client, network: NETWORK, inputs });
    expect(fundFromAssetLock.mock.calls[0][0]).toMatchObject({ outputs: [{ address: 'tdash1r' }], feeStrategy: [{ reduceOutput: 0 }], assetLockProof: { hex: 'ab' } });
    expect(fundFromAssetLock.mock.calls[0][0].signer.keys).toEqual(['r']);
    await expect(adapters.identityAddressFundFromAssetLock.run({ sdk, client, network: NETWORK, inputs: { ...inputs, addressPrivateKeyWif: 'cKEY-other' } })).rejects.toThrow(/does not match/);
    expect(fundFromAssetLock).toHaveBeenCalledTimes(1);
  });
});

describe('helpers', () => {
  it('decodes Dash Core addresses per network', async () => {
    await expect(decodeCoreAddress(L1, 'testnet')).resolves.toMatchObject({ type: 'p2pkh' });
    await expect(decodeCoreAddress('XmoqTiKgihzS9ytF1vEbcc86NktnqvCjih', 'mainnet')).resolves.toMatchObject({ type: 'p2pkh' });
    await expect(decodeCoreAddress('y0invalid', 'testnet')).rejects.toThrow(/invalid/);
  });
  it('address infos are keyed by bech32m address', () => {
    expect(addressInfos({ addressInfos: new Map([['raw', info('q', 1n, 2n)]]) }, 'testnet')).toEqual({ tdash1q: { balance: '1', nonce: '2' } });
    expect(addressInfos(undefined, 'testnet')).toBeUndefined();
  });
});

describe('safety.sessionSigner: false (no identity signer)', () => {
  const operation = {
    id: 'addressTransfer', kind: 'transition', label: 'Address Transfer', sdkPath: 'addresses.transfer', proof: { supported: false },
    safety: { signs: true, network: 'required', testnetOnly: true, sessionSigner: false }, overlay: { adapter: 'identityAddressTransfer' },
    inputSchema: { type: 'object', required: ['addressPrivateKeyWif', 'recipientAddress', 'amount'], properties: {
      senderAddress: { type: 'string' }, addressPrivateKeyWif: { type: 'string', format: 'secret' }, recipientAddress: { type: 'string' }, amount: { type: 'string', format: 'bigint' },
    } },
  };
  const fields = buildFields(operation.inputSchema);
  const values = { ...initialValues(fields), addressPrivateKeyWif: 'cKEY-a', recipientAddress: 'tdash1b', amount: '30' };
  const empty = { identityId: '', privateKeyWif: '' };

  it('needs no session signer but stays testnet only', () => {
    expect(usesSessionSigner(operation)).toBe(false);
    expect(usesSessionSigner({ safety: { signs: true } })).toBe(true);
    expect(usesSessionSigner({ safety: { signs: false, sessionSigner: true } })).toBe(false);
    expect(refusal(operation, { network: 'testnet', signer: empty })).toBeNull();
    expect(refusal(operation, { network: 'mainnet', signer: empty })).toMatch(/only available on testnet/);
  });

  it('confirm rows have no sender identity and no key', () => {
    const rows = confirmRows(operation, prepareRun(operation, fields, values), { network: 'testnet', signer: empty });
    const byLabel = Object.fromEntries(rows.map((row) => [row.label, row.value]));
    expect(byLabel).not.toHaveProperty('Sender identity');
    expect(byLabel).toMatchObject({ Network: 'testnet', 'Recipient Platform address': 'tdash1b' });
    expect(JSON.stringify(rows)).not.toContain('cKEY-a');
  });

  it('still needs a single-use approval, and the adapter never sees the session key', async () => {
    const prepared = prepareRun(operation, fields, values);
    const seen = [];
    prepared.adapter = { run: async (context) => { seen.push(context.signer); return 'sent'; } };
    const signer = { identityId: '', privateKeyWif: 'cSTALESESSIONKEY' };
    await expect(executeRun({ operation, prepared, network: 'testnet', signer })).rejects.toThrow(/not confirmed/);
    const approval = grantApproval(prepared, { network: 'testnet', signer });
    await expect(executeRun({ operation, prepared, network: 'mainnet', signer, approval })).rejects.toThrow(/only available on testnet/);
    const fresh = grantApproval(prepared, { network: 'testnet', signer });
    await expect(executeRun({ operation, prepared, network: 'testnet', signer, approval: fresh })).resolves.toBe('sent');
    await expect(executeRun({ operation, prepared, network: 'testnet', signer, approval: fresh })).rejects.toThrow(/not confirmed/);
    expect(seen).toEqual([null]);
  });

  it('the code preview names the key variable, never its value', () => {
    const code = previewCode(operation, fields, values, { network: 'testnet', withProof: false, signerIdentityId: '' });
    expect(code).toContain('PrivateKey.fromWIF(addressPrivateKeyWif)');
    expect(code).toContain('sdk.addresses.transfer(');
    expect(code).not.toContain('cKEY-a');
  });
});
