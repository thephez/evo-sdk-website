// Helpers for the governance family (class-input queries, voting, contract moderation). Ported
// from the existing site (../../../../public/src/operations.js, utility-operations.js and
// transitions/{voting,moderation}-operations.js). Secrets are only handed to the SDK; they never
// appear in an error message, a result or the code preview.
import { jsLiteral } from '../codecs.js';
import { clientSetup } from '../code-preview.js';
import { toPrivateKey } from './shared.js';

const isBlank = (value) => value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

export function requireValue(value, label) {
  if (isBlank(value)) throw new Error(`${label} is required`);
  return typeof value === 'string' ? value.trim() : value;
}

export function requireInteger(value, label, { min = 0, max = 0xffffffff } = {}) {
  const number = typeof value === 'number' ? value : Number(value);
  if (isBlank(value) || !Number.isInteger(number) || number < min || number > max) {
    throw new Error(`${label} must be an integer from ${min} to ${max}`);
  }
  return number;
}

export function wrapParse(label, build) {
  try {
    return build();
  } catch (error) {
    throw new Error(`Invalid ${label}: ${error?.message || error}`);
  }
}

/** Calls `client.<a>.<b>...` (or its WithProof variant) with the given arguments. */
export function callFacade(client, sdkPath, args) {
  const parts = sdkPath.split('.');
  const method = parts.pop();
  const facade = parts.reduce((object, key) => object?.[key], client);
  if (typeof facade?.[method] !== 'function') throw new Error(`The SDK has no ${sdkPath}`);
  return facade[method](...args);
}

/**
 * A read-only query whose SDK input is a class or a query object the generated form cannot build.
 * `build(inputs, sdk)` returns the positional SDK arguments; `source(inputs)` returns
 * `{ imports, setup, args }` for the code preview (args are source text).
 */
export function queryAdapter({ sdkPath, proof = true, build, source, transform = (result) => result }) {
  return {
    async run({ sdk, client, inputs, withProof }) {
      const args = await build(inputs, sdk, client);
      const useProof = proof && withProof;
      return transform(await callFacade(client, useProof ? `${sdkPath}WithProof` : sdkPath, args), { withProof: useProof });
    },
    code({ inputs, network, withProof }) {
      const { imports = [], setup = [], args, connect = true } = source(inputs);
      const path = proof && withProof ? `${sdkPath}WithProof` : sdkPath;
      return [
        `import { ${['EvoSDK', ...imports].join(', ')} } from '@dashevo/evo-sdk';`,
        '',
        ...clientSetup(network, { connect }),
        ...(setup.length ? ['', ...setup] : []),
        '',
        `const result = await sdk.${path}(${args.join(', ')});`,
        ...(proof && withProof ? ['// result.data, result.metadata, result.proof'] : []),
      ].join('\n');
    },
  };
}

/** `{ a: 1, b: undefined }` -> `{ a: 1 }`: empty optionals are not sent. */
export const compact = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));

export const literal = (value, indent = 0) => jsLiteral(value, indent);

export function votePollFrom(sdk, json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('Vote poll must be a VotePoll JSON object');
  return wrapParse('vote poll JSON', () => sdk.VotePoll.fromJSON(json));
}

// ---------------------------------------------------------------------------------------------
// Masternode voting: the voter is the masternode (ProTxHash) and the key is its VOTING key, which
// is not the session signer's. The SDK takes the voting key as an IdentityPublicKey built from the
// private key's hash (ECDSA_HASH160, purpose VOTING), exactly as the existing site does.

export function prepareVoter(sdk, inputs) {
  const masternodeProTxHash = requireValue(inputs.masternodeProTxHash, 'Masternode ProTxHash');
  const privateKey = toPrivateKey(sdk, inputs.votingKeyWif, 'masternode voting key');
  const data = Uint8Array.from(privateKey.getPublicKeyHash().match(/../g), (byte) => Number.parseInt(byte, 16));
  const votingKey = new sdk.IdentityPublicKey({
    keyId: 0,
    purpose: sdk.Purpose.VOTING,
    securityLevel: sdk.SecurityLevel.HIGH,
    keyType: sdk.KeyType.ECDSA_HASH160,
    isReadOnly: true,
    data,
  });
  const signer = new sdk.IdentitySigner();
  signer.addKey(privateKey);
  return { masternodeProTxHash, votingKey, signer };
}

export function voterSource(inputs, network, extraImports = []) {
  return [
    `import { ${['EvoSDK', 'IdentityPublicKey', 'IdentitySigner', 'KeyType', 'PrivateKey', 'Purpose', 'SecurityLevel', ...extraImports].join(', ')} } from '@dashevo/evo-sdk';`,
    '',
    ...clientSetup(network),
    '',
    `const masternodeProTxHash = ${literal(inputs.masternodeProTxHash)};`,
    'const privateKey = PrivateKey.fromWIF(votingKeyWif); // the masternode VOTING key: keep it out of source control',
    'const data = Uint8Array.from(privateKey.getPublicKeyHash().match(/../g), (byte) => parseInt(byte, 16));',
    'const votingKey = new IdentityPublicKey({',
    '  keyId: 0, purpose: Purpose.VOTING, securityLevel: SecurityLevel.HIGH,',
    '  keyType: KeyType.ECDSA_HASH160, isReadOnly: true, data,',
    '});',
    'const signer = new IdentitySigner();',
    'signer.addKey(privateKey);',
  ];
}

export const voterRows = (inputs) => [
  { label: 'Voting masternode (ProTxHash)', value: String(inputs.masternodeProTxHash) },
  { label: 'Signing key', value: 'The masternode voting key entered in the form (not the session signer)' },
];

// ---------------------------------------------------------------------------------------------
// Contract moderation reasons (ContractModerationReason), validated as the existing site does.

export function parseReason(reason, needsReasonDocument = false) {
  if (!reason || typeof reason !== 'object' || Array.isArray(reason)) throw new Error('Moderation reason must be a JSON object');
  if (typeof reason.text !== 'string' || new TextEncoder().encode(reason.text).length > 1024) {
    throw new Error('Moderation reason text must be a string of at most 1024 UTF-8 bytes');
  }
  if (reason.code != null && (!Number.isInteger(reason.code) || reason.code < 0 || reason.code > 65535)) {
    throw new Error('Moderation reason code must be an integer between 0 and 65535');
  }
  if (needsReasonDocument || reason.reasonDocumentId !== undefined) {
    if (typeof reason.reasonDocumentId !== 'string' || !reason.reasonDocumentId.trim()) {
      throw new Error('A reasonDocumentId is required for this moderation reason');
    }
  }
  if (reason.documents !== undefined) {
    if (!Array.isArray(reason.documents) || reason.documents.length > 16) throw new Error('Moderation reason can cite up to 16 documents');
    const seen = new Set();
    for (const document of reason.documents) {
      if (typeof document?.documentTypeName !== 'string' || !document.documentTypeName.trim()
        || typeof document.documentId !== 'string' || !document.documentId.trim()) {
        throw new Error('Each cited document needs a document type and ID');
      }
      const key = JSON.stringify([document.documentTypeName, document.documentId]);
      if (seen.has(key)) throw new Error('Moderation reason cannot cite a document twice');
      seen.add(key);
    }
  }
  return reason;
}

// ---------------------------------------------------------------------------------------------
// Private contact requests

/** An identity field takes an identity ID (fetched) or an Identity JSON snapshot (used as is). */
export async function resolveIdentity(sdk, client, value, label) {
  const raw = requireValue(value, label);
  if (raw.startsWith('{')) {
    let json;
    try { json = JSON.parse(raw); } catch (error) { throw new Error(`Invalid ${label}: ${error.message}`); }
    return wrapParse(label, () => sdk.Identity.fromJSON({ $formatVersion: '0', balance: 0, revision: 0, ...json }));
  }
  const identity = await client.identities.fetch(raw);
  if (!identity) throw new Error(`${label}: identity not found: ${raw}`);
  return identity;
}

export const identifierString = (value) => (value === undefined || value === null ? value : String(value.toString()));

export function bytesToBase64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Bytes with a required length; hex unless the length says base64 (same rule as the old site). */
export function decodeSizedBytes(value, label, length) {
  const raw = String(value).trim();
  const hex = raw.replace(/^0x/i, '');
  const isHex = hex.length > 0 && hex.length % 2 === 0 && /^[0-9a-f]+$/i.test(hex);
  let bytes;
  if (isHex && (/^0x/i.test(raw) || length === undefined || hex.length === length * 2)) {
    bytes = Uint8Array.from(hex.match(/../g), (byte) => Number.parseInt(byte, 16));
  } else if (/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
    try { bytes = Uint8Array.from(atob(raw), (char) => char.charCodeAt(0)); } catch { bytes = undefined; }
  }
  if (!bytes) throw new Error(`${label} must be hex or base64`);
  if (length !== undefined && bytes.length !== length) throw new Error(`${label} must be ${length} bytes (got ${bytes.length})`);
  return bytes;
}
