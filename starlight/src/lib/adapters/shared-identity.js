// Helpers shared by the identity and platform-address adapters (identity-*.js). Ported from the
// existing site: public/src/transitions/{identity,address,asset-lock}-operations.js.
// Keys only ever reach the SDK; no error message here quotes a key, an address key or a proof.
import { toPrivateKey } from './shared.js';

export function positive(amount, label = 'Amount') {
  if (typeof amount !== 'bigint' || amount <= 0n) throw new Error(`${label} must be greater than zero`);
  return amount;
}

/** A u32-sized integer input (key IDs, fee per byte). `type: number` arrives as a Number. */
export function unsigned32(value, label) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 0xffffffff) throw new Error(`${label} must be an integer from 0 to 4294967295`);
  return value;
}

export function parsePlatformAddress(sdk, text, label) {
  try {
    return sdk.PlatformAddress.fromBech32m(String(text).trim());
  } catch {
    throw new Error(`${label} is not a valid Platform address`);
  }
}

const sameAddress = (a, b) => a.toHex() === b.toHex();

/**
 * Platform-address signer from a WIF. The address is derived from the key (P2PKH); when the form
 * also names the address, it must be that one, so the user sees what is spent before signing.
 */
export function addressSigner(sdk, wif, expected, label = 'Platform address private key') {
  const signer = new sdk.PlatformAddressSigner();
  const address = signer.addKey(toPrivateKey(sdk, wif, label));
  if (expected && !sameAddress(address, parsePlatformAddress(sdk, expected, 'Sender Platform address'))) {
    throw new Error('The Platform address does not match the supplied private key');
  }
  return { signer, address };
}

/** One funded input: the address must exist on Platform and hold at least `amount` credits. */
export async function spendingInput({ sdk, client, network, wif, senderAddress, amount }) {
  positive(amount);
  const { signer, address } = addressSigner(sdk, wif, senderAddress);
  const info = await client.addresses.get(address);
  if (!info) throw new Error('The sender Platform address is not funded');
  if (info.balance !== undefined && BigInt(info.balance) < amount) throw new Error('The sender Platform address has insufficient balance');
  return { signer, address, input: { address: address.toBech32m(network), amount } };
}

/**
 * Address nonces are fetched by the SDK while building the transition. If another transition from
 * the same address landed in between, Platform rejects the nonce: rebuild once and retry (as the
 * existing site does). Any other error is final.
 */
export async function withNonceRetry(build, send) {
  const options = await build();
  try {
    return await send(options);
  } catch (error) {
    if (!/nonce|revision/i.test(String(error?.message || error))) throw error;
    return send(await build());
  }
}

/** Address-info maps keyed by bech32m address, with balance and nonce as decimal strings. */
export function addressInfos(result, network) {
  const map = result instanceof Map ? result : result?.addressInfos;
  if (!(map instanceof Map)) return undefined;
  const text = (address) => {
    try { return address?.toBech32m ? address.toBech32m(network) : String(address); } catch { return String(address); }
  };
  return Object.fromEntries([...map.entries()].map(([key, info]) => [text(info?.address ?? key), info ? { balance: info.balance?.toString(), nonce: info.nonce?.toString() } : null]));
}

// ---- Dash Core (L1) addresses -------------------------------------------------------------------

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const VERSIONS = { testnet: { p2pkh: 0x8c, p2sh: 0x13 }, mainnet: { p2pkh: 0x4c, p2sh: 0x10 } };

/** Decodes and checksums a base58 Dash address for `network`: { type: 'p2pkh'|'p2sh', hash }. */
export async function decodeCoreAddress(text, network) {
  const address = String(text ?? '').trim();
  if (!address) throw new Error('Dash Core address is required');
  let value = 0n;
  for (const character of address) {
    const digit = BASE58.indexOf(character);
    if (digit < 0) throw new Error('Dash Core address is invalid');
    value = value * 58n + BigInt(digit);
  }
  const decoded = [];
  while (value > 0n) { decoded.unshift(Number(value & 255n)); value >>= 8n; }
  for (const character of address) { if (character !== '1') break; decoded.unshift(0); }
  const bytes = Uint8Array.from(decoded);
  if (bytes.length !== 25) throw new Error('Dash Core address is invalid');
  const payload = bytes.slice(0, 21);
  const sha = async (data) => new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  const checksum = (await sha(await sha(payload))).slice(0, 4);
  if (!checksum.every((byte, index) => byte === bytes[21 + index])) throw new Error('Dash Core address checksum is invalid');
  const versions = VERSIONS[network];
  const type = payload[0] === versions?.p2pkh ? 'p2pkh' : payload[0] === versions?.p2sh ? 'p2sh' : null;
  if (!type) throw new Error(`Dash Core address is not a ${network} address`);
  return { type, hash: payload.slice(1) };
}

export async function coreScript(sdk, text, network) {
  const { type, hash } = await decodeCoreAddress(text, network);
  return type === 'p2pkh' ? sdk.CoreScript.fromP2PKH(hash) : sdk.CoreScript.fromP2SH(hash);
}

// ---- asset locks and new identities ---------------------------------------------------------------

export function assetLock(sdk, proofHex, wif) {
  if (typeof proofHex !== 'string' || !proofHex.trim()) throw new Error('Asset lock proof is required');
  let assetLockProof;
  try {
    assetLockProof = sdk.AssetLockProof.fromHex(proofHex.trim());
  } catch {
    throw new Error('Asset lock proof is not a valid hex-encoded proof');
  }
  return { assetLockProof, assetLockPrivateKey: toPrivateKey(sdk, wif, 'asset lock private key') };
}

/**
 * A new identity with one key: ID 0, AUTHENTICATION / MASTER / ECDSA_SECP256K1, from the given
 * private key, and an IdentitySigner holding that key (the new key signs its own registration).
 */
export function identityWithMasterKey(sdk, identifier, wif) {
  const privateKey = toPrivateKey(sdk, wif, 'new identity master private key');
  const identity = new sdk.Identity(identifier);
  identity.addPublicKey(new sdk.IdentityPublicKeyInCreation({
    keyId: 0,
    purpose: sdk.Purpose.AUTHENTICATION,
    securityLevel: sdk.SecurityLevel.MASTER,
    keyType: sdk.KeyType.ECDSA_SECP256K1,
    data: privateKey.getPublicKey().toBytes(),
  }).toIdentityPublicKey());
  const signer = new sdk.IdentitySigner();
  signer.addKey(privateKey);
  return { identity, signer };
}

// ---- code preview ------------------------------------------------------------------------------

export const connectLines = (network) => [
  `const sdk = new EvoSDK({ network: '${network}', trusted: true, proofs: true });`,
  'await sdk.connect();',
];

/** Preview lines for a platform-address signer; the WIF stays a variable the reader supplies. */
export const addressSignerLines = (variable = 'signer') => [
  `const ${variable} = new PlatformAddressSigner();`,
  `const senderAddress = ${variable}.addKey(PrivateKey.fromWIF(addressPrivateKeyWif)); // your key: keep it out of source control`,
];

export const masterKeyIdentityLines = (identifierExpression) => [
  'const identityPrivateKey = PrivateKey.fromWIF(identityPrivateKeyWif); // the new identity\'s MASTER key',
  `const identity = new Identity(${identifierExpression});`,
  'identity.addPublicKey(new IdentityPublicKeyInCreation({',
  '  keyId: 0, purpose: Purpose.AUTHENTICATION, securityLevel: SecurityLevel.MASTER,',
  '  keyType: KeyType.ECDSA_SECP256K1, data: identityPrivateKey.getPublicKey().toBytes(),',
  '}).toIdentityPublicKey());',
  'const identitySigner = new IdentitySigner();',
  'identitySigner.addKey(identityPrivateKey);',
];

/** Preview helper: base58check Dash address -> CoreScript (same decoding as coreScript above). */
export const coreScriptLines = () => [
  "const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';",
  'function coreScriptFromAddress(address) {',
  '  let value = 0n;',
  '  for (const character of address) value = value * 58n + BigInt(BASE58.indexOf(character));',
  '  const bytes = [];',
  '  while (value > 0n) { bytes.unshift(Number(value & 255n)); value >>= 8n; }',
  '  const hash = Uint8Array.from(bytes.slice(1, 21)); // skip the version byte, drop the checksum',
  '  return [0x8c, 0x4c].includes(bytes[0]) ? CoreScript.fromP2PKH(hash) : CoreScript.fromP2SH(hash);',
  '}',
];
