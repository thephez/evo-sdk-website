// Helpers shared by adapters: building the SDK classes a form cannot build from JSON / WIF text.
// Secrets are only ever handed to the SDK; they never appear in an error message or a result.

function wrap(label, build) {
  try {
    return build();
  } catch (error) {
    throw new Error(`Invalid ${label}: ${error?.message || error}`);
  }
}

/** JSON parsing of SDK objects needs an initialized wasm runtime and a platform version. */
export async function latestPlatformVersion(sdk) {
  await sdk.ensureInitialized();
  return sdk.PlatformVersion.latest();
}

export function toDataContract(sdk, json, platformVersion, label = 'data contract JSON') {
  // Accept the whole result of a "with proof" contract query as well as the bare contract.
  const isProofResult = json && typeof json === 'object' && 'data' in json && 'metadata' in json && 'proof' in json;
  return wrap(label, () => sdk.DataContract.fromJSON(isProofResult ? json.data : json, true, platformVersion));
}

export function toIdentityPublicKey(sdk, json, platformVersion, label) {
  return wrap(label, () => sdk.IdentityPublicKey.fromJSON({ $formatVersion: '0', readOnly: false, ...json }, platformVersion));
}

export function toPrivateKey(sdk, wif, label) {
  if (typeof wif !== 'string' || !wif.trim()) throw new Error(`${label} is required`);
  // The SDK's own message can quote its input; keep the WIF out of it.
  try {
    return sdk.PrivateKey.fromWIF(wif.trim());
  } catch {
    throw new Error(`Invalid ${label}: not a valid WIF private key`);
  }
}

/** Fetches the signing identity and builds an in-memory signer from the session key. */
export async function signingContext({ sdk, client, signer }) {
  if (!signer?.identityId) throw new Error('Signer identity ID is required');
  const identity = await client.identities.fetch(signer.identityId);
  if (!identity) throw new Error(`Identity not found: ${signer.identityId}`);
  const identitySigner = new sdk.IdentitySigner();
  identitySigner.addKey(toPrivateKey(sdk, signer.privateKeyWif, 'signer private key'));
  return { identity, signer: identitySigner };
}

/** The preamble every signing example shares. The key is a variable the reader supplies. */
export function signingPreamble(network, identityId) {
  return [
    `const sdk = new EvoSDK({ network: '${network}', trusted: true, proofs: true });`,
    'await sdk.connect();',
    '',
    `const identity = await sdk.identities.fetch(${identityId});`,
    "if (!identity) throw new Error('Identity not found');",
    'const signer = new IdentitySigner();',
    'signer.addKeyFromWif(privateKeyWif); // your key: keep it out of source control',
  ];
}
