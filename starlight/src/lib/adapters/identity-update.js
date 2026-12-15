// identities.update: add keys to and/or disable keys of the session identity. Signed by the
// identity's MASTER key (the session WIF); every ECDSA_SECP256K1 key added also signs its own
// registration, so its private key is a `format: secret` input (one WIF per key, comma-separated).
// Inputs: addPublicKeys (JSON array), addPublicKeyWifs (secret), disablePublicKeys (key IDs).
// Validation is ported from public/src/transitions/identity-operations.js.
import { jsLiteral } from '../codecs.js';
import { signingContext, signingPreamble, toPrivateKey } from './shared.js';
import { unsigned32 } from './shared-identity.js';

const KEY_TYPES = ['ECDSA_SECP256K1', 'ECDSA_HASH160'];
const SECURITY_LEVELS = ['MASTER', 'CRITICAL', 'HIGH', 'MEDIUM'];

function unsigned64(value, label) {
  const text = String(value);
  if ((typeof value === 'number' && !Number.isSafeInteger(value)) || !/^\d+$/.test(text) || BigInt(text) > 0xffffffffffffffffn) {
    throw new Error(`${label} must be an unsigned 64-bit integer (quote values above 2^53 as strings)`);
  }
  return BigInt(text);
}

/** Checks the shape of each key to add. Needs no SDK, so the confirm step can describe it. */
export function describeKeysToAdd(entries) {
  if (entries === undefined) return [];
  if (!Array.isArray(entries)) throw new Error('Keys to add must be a JSON array');
  return entries.map((entry, index) => {
    const label = `Key to add #${index + 1}`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`${label} must be an object`);
    if (Object.hasOwn(entry, 'privateKeyWif')) throw new Error(`${label} must not include privateKeyWif; enter it in "Add public key WIFs"`);
    const { purpose, securityLevel, keyType, isReadOnly } = entry;
    if (typeof purpose !== 'string' || !purpose) throw new Error(`${label} purpose must be a named key purpose (e.g. AUTHENTICATION)`);
    if (!SECURITY_LEVELS.includes(securityLevel)) throw new Error(`${label} securityLevel must be MASTER, CRITICAL, HIGH, or MEDIUM`);
    if (!KEY_TYPES.includes(keyType)) throw new Error(`${label} keyType must be ECDSA_SECP256K1 or ECDSA_HASH160`);
    if (isReadOnly !== undefined && typeof isReadOnly !== 'boolean') throw new Error(`${label} isReadOnly must be a boolean`);
    const key = { label, purpose, securityLevel, keyType, isReadOnly: isReadOnly ?? false };
    if (entry.keyId !== undefined && entry.keyId !== null && entry.keyId !== '') key.keyId = unsigned32(Number(entry.keyId), `${label} keyId`);
    if (entry.totalBudget != null && entry.totalBudget !== '') key.totalBudget = unsigned64(entry.totalBudget, `${label} totalBudget`);
    if (entry.expiresAt != null && entry.expiresAt !== '') key.expiresAt = unsigned64(entry.expiresAt, `${label} expiresAt`);
    if ((key.totalBudget !== undefined || key.expiresAt !== undefined) && (purpose !== 'AUTHENTICATION' || securityLevel === 'MASTER')) {
      throw new Error(`${label} limits require an AUTHENTICATION key below MASTER`);
    }
    if (entry.contractBounds != null) key.contractBounds = entry.contractBounds;
    return key;
  });
}

function splitWifs(text) {
  if (typeof text !== 'string' || !text.trim()) return [];
  return text.split(',').map((wif) => wif.trim());
}

function parseDisable(list) {
  return list === undefined ? [] : list.map((id) => unsigned32(id, 'Key ID to disable'));
}

/** Validates everything that needs no network: keys to add (with their WIFs) and keys to disable. */
export function planUpdate(sdk, inputs) {
  const keys = describeKeysToAdd(inputs.addPublicKeys);
  const wifs = splitWifs(inputs.addPublicKeyWifs);
  if (wifs.length && !keys.length) throw new Error('Private keys for keys to add were given, but there are no keys to add');
  if (keys.length !== wifs.length) throw new Error(`Give one private key WIF per key to add (${keys.length} keys, ${wifs.length} WIFs)`);
  const disable = parseDisable(inputs.disablePublicKeys);
  if (!keys.length && !disable.length) throw new Error('Add at least one key or disable at least one key');
  const toAdd = keys.map((key, index) => {
    if (typeof sdk.Purpose[key.purpose] !== 'number') throw new Error(`${key.label} purpose must be a named SDK key purpose`);
    const privateKey = toPrivateKey(sdk, wifs[index], `${key.label} private key`);
    const publicKey = privateKey.getPublicKey().toBytes();
    if (publicKey.length !== 33) throw new Error(`${key.label} private key must be a compressed WIF`);
    const data = key.keyType === 'ECDSA_HASH160' ? Uint8Array.from(privateKey.getPublicKeyHash().match(/../g), (byte) => parseInt(byte, 16)) : publicKey;
    let contractBounds;
    if (key.contractBounds !== undefined) {
      try { contractBounds = sdk.ContractBounds.fromJSON(key.contractBounds); } catch { throw new Error(`${key.label} contractBounds must contain a valid bound type and Base58 ID`); }
    }
    const options = { purpose: key.purpose, securityLevel: key.securityLevel, keyType: key.keyType, isReadOnly: key.isReadOnly, data, contractBounds, totalBudget: key.totalBudget, expiresAt: key.expiresAt };
    for (const name of Object.keys(options)) if (options[name] === undefined) delete options[name];
    return { label: key.label, keyId: key.keyId, keyType: key.keyType, options, privateKey };
  });
  return { toAdd, disable };
}

// Platform ignores a requested key ID and assigns IDs in order after the identity's highest one.
function assignKeyIds(sdk, identity, toAdd) {
  let next = Math.max(0, ...identity.publicKeys.map((key) => key.keyId)) + 1;
  return toAdd.map(({ label, keyId, options }) => {
    if (next >= 0xffffffff) throw new Error('Key ID overflow: too many keys to add');
    if (keyId !== undefined && keyId !== next) throw new Error(`${label} keyId must be ${next}: Platform assigns new key IDs in order after the identity's highest key ID`);
    return new sdk.IdentityPublicKeyInCreation({ ...options, keyId: next++ });
  });
}

const describe = (key) => [key.purpose, key.securityLevel, key.keyType, key.isReadOnly ? 'read-only' : null,
  key.totalBudget !== undefined ? `budget ${key.totalBudget} credits` : null, key.expiresAt !== undefined ? `expires at ${key.expiresAt} ms` : null,
  key.contractBounds !== undefined ? 'contract-bound' : null].filter(Boolean).join(' / ');

export default {
  confirm({ inputs }) {
    const keys = describeKeysToAdd(inputs.addPublicKeys);
    const disable = parseDisable(inputs.disablePublicKeys);
    return [
      { label: 'Keys to add', value: keys.length ? keys.map((key) => `${key.label}: ${describe(key)}`).join('; ') + ' (IDs assigned after the highest existing key ID)' : 'none' },
      { label: 'Keys to disable', value: disable.length ? `${disable.join(', ')} (a disabled key cannot be re-enabled)` : 'none' },
    ];
  },

  async run({ sdk, client, inputs, signer }) {
    const { toAdd, disable } = planUpdate(sdk, inputs);
    const context = await signingContext({ sdk, client, signer });
    const addPublicKeys = toAdd.length ? assignKeyIds(sdk, context.identity, toAdd) : undefined;
    // Only ECDSA_SECP256K1 keys sign their own registration, so only they join the signer.
    for (const key of toAdd) if (key.keyType === 'ECDSA_SECP256K1') context.signer.addKey(key.privateKey);
    await client.identities.update({ identity: context.identity, addPublicKeys, disablePublicKeys: disable.length ? disable : undefined, signer: context.signer });
    return { status: 'broadcast and confirmed', identityId: signer.identityId, addedKeyIds: addPublicKeys?.map((key) => key.keyId) ?? [], disabledKeyIds: disable };
  },

  code({ inputs, network, signer }) {
    const keys = Array.isArray(inputs.addPublicKeys) ? inputs.addPublicKeys : [];
    return [
      "import { ContractBounds, EvoSDK, IdentityPublicKeyInCreation, IdentitySigner, PrivateKey } from '@dashevo/evo-sdk';",
      '',
      ...signingPreamble(network, jsLiteral(signer.identityId)).map((line) => line.replace('signer.addKeyFromWif(privateKeyWif); // your key', 'signer.addKeyFromWif(privateKeyWif); // the MASTER key')),
      '',
      `const keysToAdd = ${jsLiteral(keys, 0)};`,
      "const newKeyWifs = addPublicKeyWifs.split(',').map((wif) => wif.trim()); // one per key to add: keep them out of source control",
      "// Platform assigns new key IDs in order after the identity's highest key ID.",
      'let nextKeyId = Math.max(0, ...identity.publicKeys.map((key) => key.keyId)) + 1;',
      'const addPublicKeys = keysToAdd.map((key, index) => {',
      '  const privateKey = PrivateKey.fromWIF(newKeyWifs[index]);',
      "  // Only ECDSA_SECP256K1 keys sign their own registration.",
      "  if (key.keyType === 'ECDSA_SECP256K1') signer.addKey(privateKey);",
      "  const data = key.keyType === 'ECDSA_HASH160'",
      '    ? Uint8Array.from(privateKey.getPublicKeyHash().match(/../g), (byte) => parseInt(byte, 16))',
      '    : privateKey.getPublicKey().toBytes();',
      '  return new IdentityPublicKeyInCreation({',
      '    keyId: nextKeyId++, purpose: key.purpose, securityLevel: key.securityLevel, keyType: key.keyType,',
      '    isReadOnly: key.isReadOnly ?? false, data,',
      '    contractBounds: key.contractBounds ? ContractBounds.fromJSON(key.contractBounds) : undefined,',
      '    totalBudget: key.totalBudget == null ? undefined : BigInt(key.totalBudget),',
      '    expiresAt: key.expiresAt == null ? undefined : BigInt(key.expiresAt),',
      '  });',
      '});',
      'await sdk.identities.update({',
      '  identity,',
      '  addPublicKeys: addPublicKeys.length ? addPublicKeys : undefined,',
      `  disablePublicKeys: ${jsLiteral(inputs.disablePublicKeys)},`,
      '  signer,',
      '});',
    ].join('\n');
  },
};
