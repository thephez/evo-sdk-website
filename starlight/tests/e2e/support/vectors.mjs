// Independent expectations: known-answer vectors from the existing site's fixtures
// (../tests/e2e/fixtures/test-data.js: wallet, walletDerivation, sdkUtilities), NOT from the spec.
// Tests generated from the spec would repeat the spec's mistakes; these pin real outputs.
// All key material here is the public BIP39 reference vector / throwaway keys, never real funds.
import { testData } from './test-data.mjs';

const { wallet, walletDerivation: derivation, sdkUtilities } = testData;

/**
 * Each vector: id, the operation it exercises, the SDK call (for the playground sandbox),
 * explorer inputs (inputSchema paths; network for wallet calls comes from explorer-network),
 * and a check on the parsed result.
 */
export const VECTORS = [
  {
    id: 'mnemonicToSeed (BIP39, empty passphrase)',
    operationId: 'walletMnemonicToSeed',
    call: `bytesToHex(await wallet.mnemonicToSeed(${JSON.stringify(wallet.mnemonic)}))`,
    inputs: { mnemonic: wallet.mnemonic },
    expected: wallet.seedHex,
  },
  {
    id: "mnemonicToSeed (BIP39, passphrase 'TREZOR')",
    operationId: 'walletMnemonicToSeed',
    call: `bytesToHex(await wallet.mnemonicToSeed(${JSON.stringify(wallet.mnemonic)}, 'TREZOR'))`,
    inputs: { mnemonic: wallet.mnemonic, passphrase: 'TREZOR' },
    expected: wallet.seedHexTrezor,
  },
  {
    id: "mnemonicToSeed keeps passphrase whitespace (' TREZOR ')",
    operationId: 'walletMnemonicToSeed',
    call: `bytesToHex(await wallet.mnemonicToSeed(${JSON.stringify(wallet.mnemonic)}, ' TREZOR '))`,
    inputs: { mnemonic: wallet.mnemonic, passphrase: ' TREZOR ' },
    expected: wallet.seedHexTrezorPadded,
  },
  {
    id: 'validateMnemonic rejects an invalid phrase',
    operationId: 'walletValidateMnemonic',
    call: `await wallet.validateMnemonic(${JSON.stringify(wallet.invalidMnemonic)})`,
    inputs: { mnemonic: wallet.invalidMnemonic },
    expected: false,
  },
  {
    id: 'validateMnemonic accepts Spanish only with the language code',
    operationId: 'walletValidateMnemonic',
    call: `await wallet.validateMnemonic(${JSON.stringify(wallet.spanish.mnemonic)}, ${JSON.stringify(wallet.spanish.languageCode)})`,
    inputs: { mnemonic: wallet.spanish.mnemonic, languageCode: wallet.spanish.languageCode },
    expected: true,
  },
  {
    id: 'keyPairFromHex -> testnet WIF, public key and address',
    operationId: 'walletKeyPairFromHex',
    call: `(await wallet.keyPairFromHex(${JSON.stringify(wallet.privateKeyHex)}, 'testnet')).toJSON()`,
    inputs: { privateKeyHex: wallet.privateKeyHex },
    pick: ['privateKeyWif', 'publicKey', 'address'],
    expected: { privateKeyWif: wallet.testnet.privateKeyWif, publicKey: wallet.publicKeyHex, address: wallet.testnet.address },
  },
  {
    id: 'signMessage is deterministic (RFC 6979)',
    operationId: 'walletSignMessage',
    call: `await wallet.signMessage(${JSON.stringify(wallet.signMessage.message)}, ${JSON.stringify(wallet.testnet.privateKeyWif)})`,
    inputs: { message: wallet.signMessage.message, privateKeyWif: wallet.testnet.privateKeyWif },
    expected: wallet.signMessage.expectedSignature,
  },
  {
    id: 'deriveKeyFromSeedPhrase -> first 32 seed bytes as key',
    operationId: 'walletDeriveKeyFromSeedPhrase',
    call: `(await wallet.deriveKeyFromSeedPhrase({ mnemonic: ${JSON.stringify(wallet.mnemonic)}, network: 'testnet' })).toJSON()`,
    inputs: { 'params.mnemonic': wallet.mnemonic, 'params.network': 'testnet' },
    pick: ['privateKeyHex', 'publicKey', 'privateKeyWif', 'address'],
    expected: {
      privateKeyHex: derivation.seedPhrase.privateKeyHex,
      publicKey: derivation.seedPhrase.publicKey,
      privateKeyWif: derivation.seedPhrase.testnet.privateKeyWif,
      address: derivation.seedPhrase.testnet.address,
    },
  },
  {
    id: "deriveKeyFromSeedWithPath m/44'/1'/0'/0/0",
    operationId: 'walletDeriveKeyFromSeedWithPath',
    call: `(await wallet.deriveKeyFromSeedWithPath({ mnemonic: ${JSON.stringify(wallet.mnemonic)}, path: ${JSON.stringify(derivation.bip44FirstAddress.path)}, network: 'testnet' })).toJSON()`,
    inputs: { 'params.mnemonic': wallet.mnemonic, 'params.path': derivation.bip44FirstAddress.path, 'params.network': 'testnet' },
    pick: ['privateKeyWif', 'address'],
    expected: { privateKeyWif: derivation.bip44FirstAddress.privateKeyWif, address: derivation.bip44FirstAddress.address },
  },
  {
    id: "xprvToXpub for account m/44'/1'/0'",
    operationId: 'walletXprvToXpub',
    call: `await wallet.xprvToXpub(${JSON.stringify(derivation.bip44Account.xprv)})`,
    inputs: { xprv: derivation.bip44Account.xprv },
    expected: derivation.bip44Account.xpub,
  },
  {
    id: 'tokens.calculateId (contract, position 0)',
    operationId: 'calculateTokenId',
    call: `await new EvoSDK({ network: 'testnet' }).tokens.calculateId(${JSON.stringify(sdkUtilities.tokenId.contractId)}, ${sdkUtilities.tokenId.tokenPosition})`,
    inputs: { contractId: sdkUtilities.tokenId.contractId, tokenPosition: String(sdkUtilities.tokenId.tokenPosition) },
    expected: sdkUtilities.tokenId.expectedTokenId,
  },
];

export function pickExpected(vector, value) {
  if (!vector.pick) return value;
  return Object.fromEntries(vector.pick.map((key) => [key, value?.[key]]));
}

/** Playground module that evaluates every vector and default-exports { [id]: value | {error} }. */
export function vectorsModule(vectors = VECTORS) {
  return [
    "import { EvoSDK, wallet } from '@dashevo/evo-sdk';",
    "const bytesToHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');",
    'const out = {};',
    ...vectors.map((v) => `try { out[${JSON.stringify(v.id)}] = ${v.call}; } catch (e) { out[${JSON.stringify(v.id)}] = { error: String(e && e.message || e) }; }`),
    'export default out;',
  ].join('\n');
}
