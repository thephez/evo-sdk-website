// Argument shaping of the token state-transition adapters, with a mock SDK and client. The form
// side (overlay/token.yaml -> fields -> encoded inputs) is exercised through the real compiler
// output's schema format, so a form value reaches the SDK option the table says it does.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { describe, expect, it, vi } from 'vitest';
import { adapters } from '../../src/lib/adapters/index.js';
import { TOKEN_TRANSITIONS } from '../../src/lib/adapters/token-transitions.js';
import { toTokenPosition, toU64 } from '../../src/lib/adapters/shared-token.js';
import { confirmRows, executeRun, grantApproval, prepareRun, previewCode } from '../../src/lib/run.js';
import { buildFields, initialValues } from '../../src/lib/schema.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const overlay = YAML.parse(fs.readFileSync(path.join(HERE, '../../overlay/token.yaml'), 'utf8')).operations;

const WIF = 'cTOKENTESTKEYTOKENTESTKEYTOKENTESTKEY';
const SIGNER = { identityId: 'B5RtpMpfCxfGjienqygCArAnpNJBFnecFxrn2c4QThXg', privateKeyWif: WIF };
const CONTRACT = 'Afk9QSj9UDE14K1y9y3iSx6kUSm5LLmhbdAvPvWL4P2i';
const OTHER = 'HJDxtN6FJF3U3T9TMLWCqudfJ5VRkaUrxTsRp36djXAG';

const id = (value) => ({ identifier: value });

function mockSdk({ securityLevel = 'CRITICAL', purpose = 'AUTHENTICATION' } = {}) {
  const added = [];
  const identityKey = { keyId: 2, purpose, securityLevel, disabledAt: undefined, getPublicKeyHash: () => 'hash' };
  const sdk = {
    Identifier: { fromBase58: (value) => { if (/[^1-9A-HJ-NP-Za-km-z]/.test(value)) throw new Error(`bad ${value}`); return id(value); } },
    IdentitySigner: class { addKey(key) { added.push(key); } },
    PrivateKey: { fromWIF: (wif) => ({ wif, getPublicKeyHash: () => 'hash' }) },
    TokenConfigurationChangeItem: {
      MaxSupplyItem: (supply) => ({ item: 'maxSupply', supply }),
      MintingAllowChoosingDestinationItem: (flag) => ({ item: 'mintingAllowChoosingDestination', flag }),
    },
  };
  const tokens = Object.fromEntries(Object.values(TOKEN_TRANSITIONS).map((row) => [row.method, vi.fn(async () => ({ groupPower: undefined }))]));
  const client = { identities: { fetch: vi.fn(async (identityId) => ({ id: identityId, publicKeys: [identityKey] })) }, tokens };
  return { sdk, client, added, identityKey };
}

function operation(name) {
  return {
    id: name, kind: 'transition', label: name, sdkPath: `tokens.${TOKEN_TRANSITIONS[name].method}`, proof: { supported: false },
    safety: { signs: true, network: 'required', testnetOnly: true }, overlay: overlay[name], inputSchema: overlay[name].inputSchema,
  };
}

/** Form values -> the options object the adapter hands to sdk.tokens.<method>. */
async function call(name, formValues, mock = mockSdk()) {
  const op = operation(name);
  const fields = buildFields(op.inputSchema);
  const prepared = prepareRun(op, fields, { ...initialValues(fields), ...formValues });
  const context = { network: 'testnet', signer: SIGNER };
  const rows = confirmRows(op, prepared, context);
  const result = await executeRun({ operation: op, prepared, sdk: mock.sdk, client: mock.client, ...context, approval: grantApproval(prepared, context) });
  const method = mock.client.tokens[TOKEN_TRANSITIONS[name].method];
  return { options: method.mock.calls[0]?.[0], method, rows: Object.fromEntries(rows.map((row) => [row.label, row.value])), result, mock };
}

const BASE = { dataContractId: CONTRACT, tokenPosition: '0' };
const SIGNED = (mock) => ({ identityKey: mock.identityKey, signer: expect.any(mock.sdk.IdentitySigner) });

// One row per operation: the form values, and exactly what the SDK must receive.
const CASES = {
  tokenTransfer: { form: { amount: '3', recipientId: OTHER, publicNote: 'hi' }, expected: { senderId: id(SIGNER.identityId), amount: 3n, recipientId: id(OTHER), publicNote: 'hi' } },
  tokenMint: { form: { amount: '2', recipientId: OTHER }, expected: { identityId: id(SIGNER.identityId), amount: 2n, recipientId: id(OTHER) } },
  tokenBurn: { form: { amount: '18446744073709551615' }, expected: { identityId: id(SIGNER.identityId), amount: 18446744073709551615n } },
  tokenFreeze: { form: { frozenIdentityId: OTHER }, expected: { authorityId: id(SIGNER.identityId), frozenIdentityId: id(OTHER) } },
  tokenUnfreeze: { form: { frozenIdentityId: OTHER }, expected: { authorityId: id(SIGNER.identityId), frozenIdentityId: id(OTHER) } },
  tokenDestroyFrozen: { form: { frozenIdentityId: OTHER }, expected: { authorityId: id(SIGNER.identityId), frozenIdentityId: id(OTHER) } },
  tokenSetPriceForDirectPurchase: { form: { price: '10' }, expected: { authorityId: id(SIGNER.identityId), price: 10n } },
  tokenDirectPurchase: { form: { amount: '1', maxTotalCost: '10' }, expected: { buyerId: id(SIGNER.identityId), amount: 1n, maxTotalCost: 10n } },
  tokenClaim: { form: { distributionType: 'perpetual' }, expected: { identityId: id(SIGNER.identityId), distributionType: 'perpetual' } },
  tokenEmergencyAction: { form: { action: 'pause' }, expected: { authorityId: id(SIGNER.identityId), action: 'pause' } },
  tokenConfigUpdate: { form: { configItemType: 'max_supply', configValue: '1000000' }, expected: { identityId: id(SIGNER.identityId), configurationChangeItem: { item: 'maxSupply', supply: 1000000n } } },
};

describe('token adapters: registration', () => {
  it('registers one adapter per token transition, each with an overlay form', () => {
    expect(Object.keys(TOKEN_TRANSITIONS).sort()).toEqual(Object.keys(CASES).sort());
    for (const name of Object.keys(TOKEN_TRANSITIONS)) {
      expect(adapters[name], name).toMatchObject({ run: expect.any(Function), code: expect.any(Function), confirm: expect.any(Function) });
      expect(overlay[name].adapter, name).toBe(name);
      expect(typeof overlay[name].verified, name).toBe('boolean');
      expect(overlay[name].verificationNote, name).toBeTruthy();
      expect(overlay[name].summary, name).toMatch(/CRITICAL authentication key/);
    }
  });
});

describe('token adapters: argument shaping', () => {
  for (const [name, { form, expected }] of Object.entries(CASES)) {
    it(`${name} sends exactly the SDK options`, async () => {
      const { options, method, mock, result, rows } = await call(name, { ...BASE, ...form });
      expect(method).toHaveBeenCalledTimes(1);
      expect(options).toEqual({ dataContractId: id(CONTRACT), tokenPosition: 0, ...expected, ...SIGNED(mock) });
      expect(mock.client.identities.fetch).toHaveBeenCalledWith(SIGNER.identityId);
      expect(mock.added).toEqual([expect.objectContaining({ wif: WIF })]);
      expect(result).toMatchObject({ status: 'broadcast and confirmed', operation: `tokens.${TOKEN_TRANSITIONS[name].method}` });
      // The confirm dialog names the token, the signer and the effect; never the key.
      expect(rows).toMatchObject({ Network: 'testnet', 'Sender identity': SIGNER.identityId, 'Token contract': CONTRACT, 'Token position': '0' });
      expect(rows.Effect).toBeTruthy();
      expect(JSON.stringify(rows)).not.toContain(WIF);
    });
  }

  it('leaves optional inputs out of the call', async () => {
    expect((await call('tokenMint', { ...BASE, amount: '2' })).options).not.toHaveProperty('recipientId');
    expect((await call('tokenMint', { ...BASE, amount: '2' })).options).not.toHaveProperty('publicNote');
    // directPurchase has no publicNote option in the SDK, and no such form field.
    expect(overlay.tokenDirectPurchase.inputSchema.properties).not.toHaveProperty('publicNote');
  });

  it('tokenSetPriceForDirectPurchase sends null to remove the price', async () => {
    const { options, rows } = await call('tokenSetPriceForDirectPurchase', BASE);
    expect(options.price).toBeNull();
    expect(rows['Price per token']).toMatch(/removes the price/);
  });

  it('tokenConfigUpdate builds the change item for both supported changes', async () => {
    expect((await call('tokenConfigUpdate', { ...BASE, configItemType: 'max_supply' })).options.configurationChangeItem).toEqual({ item: 'maxSupply', supply: null });
    const flag = await call('tokenConfigUpdate', { ...BASE, configItemType: 'minting_allow_choosing_destination', allowChoosingDestination: 'false' });
    expect(flag.options.configurationChangeItem).toEqual({ item: 'mintingAllowChoosingDestination', flag: false });
    expect(flag.rows['Configuration change']).toMatch(/destination: false/);
    await expect(call('tokenConfigUpdate', { ...BASE, configItemType: 'minting_allow_choosing_destination' })).rejects.toThrow(/Specify whether minting/);
  });

  it('confirm rows show amounts, counterparties and irreversible effects', async () => {
    const transfer = await call('tokenTransfer', { ...BASE, ...CASES.tokenTransfer.form });
    expect(transfer.rows).toMatchObject({ 'Amount to transfer': '3 tokens', 'Recipient identity': OTHER, 'Public note (stored on chain)': 'hi' });
    const purchase = await call('tokenDirectPurchase', { ...BASE, ...CASES.tokenDirectPurchase.form });
    expect(purchase.rows).toMatchObject({ 'Amount to purchase': '1 tokens', 'Maximum total cost': '10 credits' });
    expect((await call('tokenBurn', { ...BASE, amount: '1' })).rows.Effect).toMatch(/Irreversible/);
    const destroy = await call('tokenDestroyFrozen', { ...BASE, frozenIdentityId: OTHER });
    expect(destroy.rows).toMatchObject({ 'Frozen identity': OTHER });
    expect(destroy.rows.Effect).toMatch(/Irreversible.*ALL/);
  });
});

describe('token adapters: validation happens before anything is signed or sent', () => {
  const rejects = async (name, form, pattern) => {
    const mock = mockSdk();
    await expect(call(name, { ...BASE, ...form }, mock)).rejects.toThrow(pattern);
    expect(mock.client.identities.fetch).not.toHaveBeenCalled();
    expect(mock.added).toEqual([]);
    for (const method of Object.values(mock.client.tokens)) expect(method).not.toHaveBeenCalled();
  };

  it('rejects a zero amount', async () => {
    await rejects('tokenTransfer', { amount: '0', recipientId: OTHER }, /Amount to transfer must be greater than zero/);
    await rejects('tokenMint', { amount: '0' }, /greater than zero/);
    await rejects('tokenBurn', { amount: '0' }, /greater than zero/);
    await rejects('tokenDirectPurchase', { amount: '0', maxTotalCost: '10' }, /greater than zero/);
  });
  it('rejects negative and over-u64 amounts', async () => {
    await rejects('tokenBurn', { amount: '-1' }, /unsigned 64-bit/);
    await rejects('tokenBurn', { amount: '18446744073709551616' }, /unsigned 64-bit/);
    await rejects('tokenSetPriceForDirectPurchase', { price: '-5' }, /unsigned 64-bit/);
    await rejects('tokenConfigUpdate', { configItemType: 'max_supply', configValue: '18446744073709551616' }, /unsigned 64-bit/);
  });
  it('rejects a bad token position or identifier', async () => {
    await rejects('tokenBurn', { amount: '1', tokenPosition: '65536' }, /Token position/);
    await rejects('tokenBurn', { amount: '1', tokenPosition: '1.5' }, /Token position/);
    await rejects('tokenFreeze', { frozenIdentityId: 'not-base58!' }, /Invalid Identity to freeze/);
    await rejects('tokenTransfer', { amount: '1', recipientId: OTHER, dataContractId: '0OIl' }, /Invalid Data contract ID/);
  });
  it('rejects missing required inputs in the form', async () => {
    await rejects('tokenTransfer', { amount: '1' }, /required/);
    await rejects('tokenClaim', {}, /required/);
    await rejects('tokenEmergencyAction', { action: 'explode' }, /expected one of/);
  });
  it('helpers', () => {
    expect(toU64('7', 'x')).toBe(7n);
    expect(toU64(0n, 'x')).toBe(0n);
    expect(() => toU64('abc', 'x')).toThrow(/unsigned 64-bit/);
    expect(() => toU64('', 'x')).toThrow(/required/);
    expect(toTokenPosition(65535)).toBe(65535);
    expect(() => toTokenPosition(-1)).toThrow(/Token position/);
  });
});

describe('token adapters: signing key', () => {
  it('refuses a key that is not a CRITICAL authentication key, without calling the SDK', async () => {
    for (const key of [{ securityLevel: 'HIGH' }, { purpose: 'TRANSFER' }]) {
      const mock = mockSdk(key);
      await expect(call('tokenTransfer', { ...BASE, ...CASES.tokenTransfer.form }, mock)).rejects.toThrow(/not an enabled CRITICAL authentication key/);
      expect(mock.client.tokens.transfer).not.toHaveBeenCalled();
    }
  });
  it('an invalid WIF is reported without echoing it', async () => {
    const mock = mockSdk();
    mock.sdk.PrivateKey.fromWIF = (wif) => { throw new Error(`bad key ${wif}`); };
    const attempt = call('tokenBurn', { ...BASE, amount: '1' }, mock);
    await expect(attempt).rejects.toThrow(/not a valid WIF/);
    await expect(attempt).rejects.not.toThrow(new RegExp(WIF));
  });
});

describe('token adapters: code preview', () => {
  const preview = (name, form) => {
    const op = operation(name);
    const fields = buildFields(op.inputSchema);
    return previewCode(op, fields, { ...initialValues(fields), ...form }, { network: 'testnet', withProof: false, signerIdentityId: SIGNER.identityId });
  };

  it('renders the same call the adapter makes, and never the key', () => {
    const code = preview('tokenTransfer', { ...BASE, ...CASES.tokenTransfer.form });
    expect(code).toContain("import { EvoSDK, Identifier, IdentitySigner, PrivateKey } from '@dashevo/evo-sdk';");
    expect(code).toContain('["CRITICAL"].includes(key.securityLevel)');
    expect(code).toContain('await sdk.tokens.transfer({');
    expect(code).toContain(`dataContractId: Identifier.fromBase58("${CONTRACT}"),`);
    expect(code).toContain('tokenPosition: 0,');
    expect(code).toContain(`senderId: Identifier.fromBase58("${SIGNER.identityId}"),`);
    expect(code).toContain(`recipientId: Identifier.fromBase58("${OTHER}"),`);
    expect(code).toContain('amount: 3n,');
    expect(code).toContain('publicNote: "hi",');
    expect(code).not.toContain(WIF);
  });
  it('renders every operation from an empty form without throwing', () => {
    for (const name of Object.keys(TOKEN_TRANSITIONS)) {
      const code = preview(name, {});
      expect(code, name).toContain(`await sdk.tokens.${TOKEN_TRANSITIONS[name].method}({`);
      expect(code, name).toContain("'<dataContractId>'");
    }
  });
  it('shows null for a removed price and the change item for a config update', () => {
    expect(preview('tokenSetPriceForDirectPurchase', BASE)).toContain('price: null,');
    expect(preview('tokenSetPriceForDirectPurchase', { ...BASE, price: '10' })).toContain('price: 10n,');
    const max = preview('tokenConfigUpdate', { ...BASE, configItemType: 'max_supply', configValue: '1000000' });
    expect(max).toContain('TokenConfigurationChangeItem.MaxSupplyItem(1000000n);');
    expect(max).toContain('  configurationChangeItem,');
    expect(max).toContain('TokenConfigurationChangeItem }');
    expect(preview('tokenConfigUpdate', { ...BASE, configItemType: 'max_supply' })).toContain('MaxSupplyItem(null);');
    expect(preview('tokenConfigUpdate', { ...BASE, configItemType: 'minting_allow_choosing_destination', allowChoosingDestination: 'true' })).toContain('MintingAllowChoosingDestinationItem(true);');
  });
});
