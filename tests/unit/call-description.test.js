import fs from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ensureInitialized, Identity, IdentityPublicKey, IdentitySigner, KeyType, PrivateKey, Purpose, SecurityLevel,
} from '@dashevo/evo-sdk';
import {
  buildCallOptions, invokeCall, mapCallValues, renderCallExample, renderCallLines,
} from '../../public/src/transitions/call-description.js';
import { registerNameCall } from '../../public/src/transitions/dpns-operations.js';
import { transitionOperations } from '../../public/src/transitions/registry.js';

vi.mock('../../public/src/sdk-types.js', () => import('@dashevo/evo-sdk'));

const catalog = JSON.parse(fs.readFileSync(new URL('../../public/sdk-operation-catalog.json', import.meta.url), 'utf8'));
const definitions = JSON.parse(fs.readFileSync(new URL('../../public/api-definitions.json', import.meta.url), 'utf8'));
const aiReference = fs.readFileSync(new URL('../../public/AI_REFERENCE.md', import.meta.url), 'utf8');
const ownerId = '5DbLwAxGBzUzo81VewMUwn4b5P4bpv9FNFybi25XB5Bk';

let privateKeyWif;
let identity;
let identityKey;

beforeAll(async () => {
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

// A mock SDK whose described method records the options it is called with.
function recordingSdk() {
  const calls = [];
  const sdk = { identities: { fetch: vi.fn(async () => identity) } };
  const path = registerNameCall.sdkMethod.split('.');
  const method = path.pop();
  let node = sdk;
  for (const part of path) node = (node[part] ||= {});
  node[method] = vi.fn(async options => { calls.push(options); return 'ok'; });
  return { sdk, calls };
}

// Run generated code as the docs/preview reader would: an async body with the
// form values (and, for the docs example, the prepared signing objects) bound
// as variables. The preview's import line is replaced by these bindings.
async function runCode(code, bindings) {
  const body = code.replace(/^import .*;\n/m, '');
  const names = Object.keys(bindings);
  const run = new Function(...names, `return (async () => {\n${body}\n})();`);
  await run(...names.map(name => bindings[name]));
}

function comparable(options) {
  return {
    ...options,
    identity: options.identity?.toJSON(),
    identityKey: options.identityKey?.toJSON(),
    signer: options.signer?.constructor.name,
  };
}

describe('dpnsRegister call description', () => {
  it('is the registered transition for the documented sdk_method', () => {
    const { sdkMethod } = catalog.operations.find(operation => operation.key === 'dpnsRegister');
    expect(registerNameCall.sdkMethod).toBe(sdkMethod);
    expect(transitionOperations.dpnsRegister.sdkMethod).toBe(sdkMethod);
    const declared = catalog.methods[sdkMethod].parameters[0].properties.map(property => property.name);
    expect(declared).toEqual(expect.arrayContaining(registerNameCall.options.map(option => option.name)));
  });

  it('derives sdk_example instead of keeping a hand-written copy', () => {
    const definition = definitions.transitions.document.transitions.dpnsRegister;
    expect(definition.sdk_example).toBeUndefined();
    expect(transitionOperations.dpnsRegister.sdkExample).toBe(renderCallExample(registerNameCall));
    expect(aiReference).toContain(renderCallExample(registerNameCall));
  });

  it('ends the code preview with exactly the docs example', () => {
    const preview = transitionOperations.dpnsRegister.renderCode({ identityId: ownerId, keyId: 7 });
    expect(preview.endsWith(`\n${transitionOperations.dpnsRegister.sdkExample}`)).toBe(true);
    expect(preview.split('\n').slice(-renderCallLines(registerNameCall).length)).toEqual(renderCallLines(registerNameCall));
  });

  it.each([
    ['without a contest fund', { label: 'alice', contestFund: '' }],
    ['with contestFund left undeclared', { label: 'alice' }],
    ['with a contest fund above 2^53', { label: 'alice', contestFund: '9007199254740993' }],
    ['with a zero contest fund', { label: 'bob', contestFund: '0' }],
  ])('executes, previews and documents the same SDK call %s', async (_, formValues) => {
    // (a) execute, through the transition registry.
    const executed = recordingSdk();
    const operation = transitionOperations.dpnsRegister;
    const values = { ...formValues, identityId: ownerId, privateKeyWif, keyId: 7 };
    await operation.execute(await operation.prepare(values, executed.sdk), executed.sdk);

    // (b) the form's code preview, run against a mock SDK with real signer classes.
    const previewed = recordingSdk();
    await runCode(operation.renderCode(values), {
      sdk: previewed.sdk, IdentitySigner, PrivateKey, privateKeyWif, ...formValues,
    });

    // (c) the docs' sdk_example, with the prepared objects it assumes.
    const documented = recordingSdk();
    await runCode(operation.sdkExample, {
      sdk: documented.sdk, identity, identityKey, signer: new IdentitySigner(), ...formValues,
    });

    expect(executed.calls).toHaveLength(1);
    expect(previewed.calls).toHaveLength(1);
    expect(documented.calls).toHaveLength(1);
    // toEqual treats an undefined option as absent, as the SDK does.
    expect(comparable(previewed.calls[0])).toEqual(comparable(executed.calls[0]));
    expect(comparable(documented.calls[0])).toEqual(comparable(executed.calls[0]));
  });
});

describe('call description helpers', () => {
  const call = {
    sdkMethod: 'a.b.run',
    options: [
      { name: 'x', value: values => values.x },
      { name: 'signer' },
      { name: 'y', value: values => (values.y ? Number(values.y) : undefined), code: 'parsedY', prelude: 'const parsedY = Number(y);' },
    ],
  };

  it('builds options in description order and omits undefined', () => {
    const mapped = mapCallValues(call, { x: 1 });
    expect(buildCallOptions(call, mapped, { signer: 's', extra: 'ignored' })).toEqual({ x: 1, signer: 's' });
    expect(Object.keys(buildCallOptions(call, mapCallValues(call, { x: 1, y: '2' }), { signer: 's' }))).toEqual(['x', 'signer', 'y']);
  });

  it('renders preludes before a shorthand call', () => {
    expect(renderCallLines(call)).toEqual(['const parsedY = Number(y);', 'await sdk.a.b.run({ x, signer, y: parsedY });']);
  });

  it('invokes nested facade methods and reports a missing one', async () => {
    const run = vi.fn(async () => 'done');
    await expect(invokeCall(call, { a: { b: { run } } }, { x: 1 })).resolves.toBe('done');
    expect(run).toHaveBeenCalledExactlyOnceWith({ x: 1 });
    expect(() => invokeCall(call, { a: {} }, {})).toThrow('SDK method a.b.run is not available');
  });
});
