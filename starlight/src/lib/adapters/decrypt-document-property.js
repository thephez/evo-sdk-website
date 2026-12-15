// encryptedFor.decrypt takes DataContract, Document, PrivateKey and IdentityPublicKey instances
// and returns raw bytes; this adapter builds the inputs and presents the plaintext.
import { jsLiteral } from '../codecs.js';
import { latestPlatformVersion, toDataContract, toDocument, toIdentityPublicKey, toPrivateKey } from './shared.js';

export default {
  async run({ sdk, client, inputs }) {
    const platformVersion = await latestPlatformVersion(sdk);
    const bytes = await client.encryptedFor.decrypt({
      dataContract: toDataContract(sdk, inputs.dataContract, platformVersion),
      document: toDocument(sdk, inputs.document, platformVersion),
      property: inputs.property,
      recipientPrivateKey: toPrivateKey(sdk, inputs.recipientPrivateKeyWif, 'recipient private key'),
      senderKey: toIdentityPublicKey(sdk, inputs.senderKey, platformVersion, 'sender public key JSON'),
    });
    let utf8 = null;
    try { utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* not text */ }
    return { utf8, bytes, size: bytes.length };
  },

  code({ inputs, network }) {
    const literal = (value) => jsLiteral(value, 0);
    return [
      "import { EvoSDK, DataContract, Document, IdentityPublicKey, PlatformVersion, PrivateKey, ensureInitialized } from '@dashevo/evo-sdk';",
      '',
      `const sdk = new EvoSDK({ network: '${network}', trusted: true, proofs: true }); // local: no connect needed`,
      'await ensureInitialized();',
      'const platformVersion = PlatformVersion.latest();',
      '',
      'const bytes = await sdk.encryptedFor.decrypt({',
      `  dataContract: DataContract.fromJSON(${literal(inputs.dataContract)}, true, platformVersion),`,
      `  document: Document.fromJSON(${literal(inputs.document)}, platformVersion),`,
      `  property: ${literal(inputs.property)},`,
      '  recipientPrivateKey: PrivateKey.fromWIF(recipientPrivateKeyWif), // your key: keep it out of source control',
      `  senderKey: IdentityPublicKey.fromJSON(${literal(inputs.senderKey)}, platformVersion),`,
      '});',
      'const plaintext = new TextDecoder().decode(bytes);',
    ].join('\n');
  },
};
