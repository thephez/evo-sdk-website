import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ensureInitialized, Identity, IdentityPublicKey, IdentitySigner, KeyType, PrivateKey, Purpose, SecurityLevel,
} from '@dashevo/evo-sdk';
import {
  DPNS_CATEGORY_DEFINITIONS,
  PROOF_CAPABLE,
  SUPPORTED_QUERIES,
  SUPPORTED_TRANSITIONS,
  WALLET_CATEGORY_DEFINITIONS,
  hasProofSupport,
} from '../../public/src/definitions-data.js';
import { transitionOperations } from '../../public/src/transitions/registry.js';

// Golden baselines for the registry pilot. Every expectation in this file was
// captured from master (d546251) before any registry code changed, and must
// keep passing unchanged: the pilot moves getContestedResources, dpnsRegister
// and the SUPPORTED_QUERIES / PROOF_CAPABLE sets onto derived sources without
// changing what the site sends to the SDK or shows in the form.

vi.mock('../../public/src/sdk-types.js', () => import('@dashevo/evo-sdk'));

const definitions = JSON.parse(fs.readFileSync(new URL('../../public/api-definitions.json', import.meta.url), 'utf8'));
const ownerId = '5DbLwAxGBzUzo81VewMUwn4b5P4bpv9FNFybi25XB5Bk';
const dpnsContractId = 'GWRSAVFMjXx8HpQFaNJMqBV7MBgMK4br5UESsB4S31Ec';

let callEvo;
let privateKeyWif;
let identity;
let identityKey;

beforeAll(async () => {
  // operations.js transitively imports state.js, which touches `document`.
  vi.stubGlobal('document', { getElementById: () => null, querySelectorAll: () => [] });
  ({ callEvo } = await import('../../public/src/operations.js'));
  await ensureInitialized();
  const key = PrivateKey.fromBytes(new Uint8Array(32).fill(1), 'testnet');
  privateKeyWif = key.toWIF();
  identityKey = new IdentityPublicKey({
    keyId: 7, purpose: Purpose.AUTHENTICATION, securityLevel: SecurityLevel.CRITICAL,
    keyType: KeyType.ECDSA_SECP256K1, data: key.getPublicKey().toBytes(),
  });
  identity = new Identity(ownerId);
  identity.addPublicKey(identityKey);
});

afterAll(() => vi.unstubAllGlobals());

function definitionFor(group, key) {
  for (const category of Object.values(definitions[group])) {
    const definition = category[group]?.[key];
    if (definition) return definition;
  }
  throw new Error(`No ${group} definition for ${key}`);
}

// Call callEvo the way execute.js does: form inputs from api-definitions.json,
// their collected values in input order, and the proof toggle.
function callLikeForm(client, group, key, values, useProof = false, extraArgs = {}) {
  const { inputs } = definitionFor(group, key);
  return callEvo(client, group, key, inputs, inputs.map(input => values[input.name]), useProof, extraArgs);
}

// A client whose every method under the given namespaces records its calls.
function recordingClient(namespaces) {
  const calls = [];
  const client = new Proxy({}, {
    get(_, namespace) {
      if (!namespaces.includes(namespace)) return undefined;
      return new Proxy({}, {
        get(__, method) {
          return (...args) => {
            calls.push({ method: `${String(namespace)}.${String(method)}`, args });
            return 'result';
          };
        },
      });
    },
  });
  return { client, calls };
}

// JSON form of the recorded call: undefined-valued keys drop out, matching how
// the wasm boundary treats an unset optional field.
function serializeCalls(calls) {
  return JSON.parse(JSON.stringify(calls, (_, value) => (typeof value === 'bigint' ? `${value}n` : value)));
}

describe('golden: getContestedResources dispatch', () => {
  // Form values as collectArgs produces them: empty number inputs arrive as
  // null, empty json/text inputs as null, an unchecked checkbox as false.
  const base = { documentTypeName: 'domain', dataContractId: dpnsContractId, indexName: 'parentNameAndLabel' };
  it.each([
    ['required inputs only, empty optionals', { ...base, startAtValue: null, limit: null, orderAscending: false }, false, {
      method: 'group.contestedResources',
      args: [{ dataContractId: dpnsContractId, documentTypeName: 'domain', indexName: 'parentNameAndLabel', orderAscending: false }],
    }],
    ['the e2e fixture inputs', { ...base, limit: 10, orderAscending: true }, false, {
      method: 'group.contestedResources',
      args: [{ dataContractId: dpnsContractId, documentTypeName: 'domain', indexName: 'parentNameAndLabel', limit: 10, orderAscending: true }],
    }],
    ['a start-at cursor with proof', { ...base, startAtValue: 'dash', limit: 5, orderAscending: true }, true, {
      method: 'group.contestedResourcesWithProof',
      args: [{ dataContractId: dpnsContractId, documentTypeName: 'domain', indexName: 'parentNameAndLabel', startAtValue: 'dash', limit: 5, orderAscending: true }],
    }],
    ['proof with empty optionals', { ...base, startAtValue: null, limit: null, orderAscending: false }, true, {
      method: 'group.contestedResourcesWithProof',
      args: [{ dataContractId: dpnsContractId, documentTypeName: 'domain', indexName: 'parentNameAndLabel', orderAscending: false }],
    }],
  ])('%s', async (_, values, useProof, expected) => {
    const { client, calls } = recordingClient(['group']);
    await expect(callLikeForm(client, 'queries', 'getContestedResources', values, useProof)).resolves.toBe('result');
    expect(serializeCalls(calls)).toEqual([expected]);
  });

  it('accepts the legacy contractId alias from extra args', async () => {
    const { client, calls } = recordingClient(['group']);
    await callEvo(client, 'queries', 'getContestedResources', [], [], false, {
      contractId: dpnsContractId, documentTypeName: 'domain', indexName: 'parentNameAndLabel', limit: 3,
    });
    expect(serializeCalls(calls)).toEqual([{
      method: 'group.contestedResources',
      args: [{ dataContractId: dpnsContractId, documentTypeName: 'domain', indexName: 'parentNameAndLabel', limit: 3 }],
    }]);
  });
});

describe('golden: dpnsRegister execute', () => {
  function sdkFor(registerName) {
    return { identities: { fetch: vi.fn(async () => identity) }, dpns: { registerName } };
  }
  const auth = () => ({ identityId: ownerId, privateKeyWif, keyId: 7 });

  it.each([
    ['without a contest fund', { label: 'alice', contestFund: null }, { label: 'alice' }],
    ['with a contest fund above 2^53', { label: 'alice', contestFund: '9007199254740993' }, { label: 'alice', contestFund: 9007199254740993n }],
    ['with a zero contest fund', { label: 'bob', contestFund: '0' }, { label: 'bob', contestFund: 0n }],
  ])('%s', async (_, values, expected) => {
    const registerName = vi.fn(async () => 'registered');
    const sdk = sdkFor(registerName);
    await expect(callLikeForm(sdk, 'transitions', 'dpnsRegister', values, false, auth())).resolves.toBe('registered');
    expect(sdk.identities.fetch).toHaveBeenCalledExactlyOnceWith(ownerId);
    expect(registerName).toHaveBeenCalledOnce();
    const [options, ...rest] = registerName.mock.calls[0];
    expect(rest).toEqual([]);
    expect(Object.keys(options).sort()).toEqual([...Object.keys(expected), 'identity', 'identityKey', 'signer'].sort());
    expect(options).toMatchObject(expected);
    expect(options.identity).toBe(identity);
    expect(options.identityKey.toJSON()).toEqual(identityKey.toJSON());
    expect(options.signer).toBeInstanceOf(IdentitySigner);
  });

  it('picks the matching authentication key when no key ID is given', async () => {
    const registerName = vi.fn(async () => 'registered');
    await callLikeForm(sdkFor(registerName), 'transitions', 'dpnsRegister', { label: 'alice' }, false, { identityId: ownerId, privateKeyWif });
    expect(registerName.mock.calls[0][0].identityKey.toJSON()).toEqual(identityKey.toJSON());
  });

  it.each([
    [{ label: '' }, 'Username is required'],
    [{ label: 'alice', contestFund: '-1' }, 'Contest fund must be an unsigned 64-bit integer'],
  ])('rejects %j', async (values, error) => {
    const registerName = vi.fn();
    await expect(callLikeForm(sdkFor(registerName), 'transitions', 'dpnsRegister', values, false, auth())).rejects.toThrow(error);
    expect(registerName).not.toHaveBeenCalled();
  });
});

describe('golden: dpnsRegister code preview', () => {
  it('renders the preview with a key ID', () => {
    expect(transitionOperations.dpnsRegister.renderCode({
      label: 'alice', contestFund: '100', identityId: ownerId, privateKeyWif: '<privateKeyWif>', keyId: 7,
    })).toBe([
      "import { IdentitySigner, PrivateKey } from '@dashevo/evo-sdk';",
      'const identity = await sdk.identities.fetch("5DbLwAxGBzUzo81VewMUwn4b5P4bpv9FNFybi25XB5Bk");',
      "if (!identity) throw new Error('Identity not found');",
      'const privateKey = PrivateKey.fromWIF(privateKeyWif);',
      'const candidates = [identity.getPublicKeyById(7)];',
      "const identityKey = candidates.find(key => key?.purpose === 'AUTHENTICATION'",
      '  && key.disabledAt == null && ["CRITICAL","HIGH","MEDIUM"].includes(key.securityLevel)',
      '  && key.getPublicKeyHash() === privateKey.getPublicKeyHash());',
      "if (!identityKey) throw new Error('No matching authentication key');",
      'const signer = new IdentitySigner();',
      'signer.addKey(privateKey);',
      '',
      // Changed after the master baseline (review finding): typeof guard so an
      // undeclared optional contestFund no longer throws a ReferenceError.
      "const maxContestFund = typeof contestFund === 'undefined' || contestFund === null || contestFund === '' ? undefined : BigInt(contestFund);",
      'await sdk.dpns.registerName({ label, identity, identityKey, signer, contestFund: maxContestFund });',
    ].join('\n'));
  });

  it('renders the preview with placeholders and no key ID', () => {
    expect(transitionOperations.dpnsRegister.renderCode({ identityId: '<identityId>', privateKeyWif: '<privateKeyWif>' })).toBe([
      "import { IdentitySigner, PrivateKey } from '@dashevo/evo-sdk';",
      'const identity = await sdk.identities.fetch("<identityId>");',
      "if (!identity) throw new Error('Identity not found');",
      'const privateKey = PrivateKey.fromWIF(privateKeyWif);',
      'const candidates = identity.publicKeys;',
      "const identityKey = candidates.find(key => key?.purpose === 'AUTHENTICATION'",
      '  && key.disabledAt == null && ["CRITICAL","HIGH","MEDIUM"].includes(key.securityLevel)',
      '  && key.getPublicKeyHash() === privateKey.getPublicKeyHash());',
      "if (!identityKey) throw new Error('No matching authentication key');",
      'const signer = new IdentitySigner();',
      'signer.addKey(privateKey);',
      '',
      // Changed after the master baseline (review finding): typeof guard so an
      // undeclared optional contestFund no longer throws a ReferenceError.
      "const maxContestFund = typeof contestFund === 'undefined' || contestFund === null || contestFund === '' ? undefined : BigInt(contestFund);",
      'await sdk.dpns.registerName({ label, identity, identityKey, signer, contestFund: maxContestFund });',
    ].join('\n'));
  });
});

describe('golden: operation support and proof sets', () => {
  const operationKeys = categories => Object.values(categories).flatMap(category => Object.keys(category.operations || {}));
  const sorted = values => [...values].sort();
  // Queries the pilot added after the baseline. The snapshots stay exactly as
  // captured on master; additions are listed here and checked separately.
  const ADDED_QUERIES = { getDecisionProposalPollId: { proof: false } };
  const masterQueries = () => sorted(SUPPORTED_QUERIES).filter(key => !Object.hasOwn(ADDED_QUERIES, key));

  it('keeps SUPPORTED_QUERIES', () => {
    expect(masterQueries()).toMatchSnapshot();
  });

  it('adds only the listed queries, with their proof decision', () => {
    for (const [key, { proof }] of Object.entries(ADDED_QUERIES)) {
      expect(SUPPORTED_QUERIES.has(key)).toBe(true);
      expect(hasProofSupport('queries', key)).toBe(proof);
    }
  });

  it('keeps PROOF_CAPABLE', () => {
    expect(sorted(PROOF_CAPABLE)).toMatchSnapshot();
  });

  it('keeps the proof toggle decision for every operation the UI shows', () => {
    const shown = {
      queries: masterQueries(),
      dpns: sorted(operationKeys(DPNS_CATEGORY_DEFINITIONS)),
      wallet: sorted(operationKeys(WALLET_CATEGORY_DEFINITIONS)),
      transitions: sorted(SUPPORTED_TRANSITIONS),
    };
    const decisions = Object.fromEntries(Object.entries(shown).map(([type, keys]) => [
      type, Object.fromEntries(keys.map(key => [key, hasProofSupport(type, key)])),
    ]));
    expect(decisions).toMatchSnapshot();
  });
});
