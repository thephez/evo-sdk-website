// encryptedFor.encrypt takes DataContract, IdentityPublicKey and PrivateKey instances. This
// adapter builds them from the JSON / WIF inputs declared in overlay/explorer.yaml.
import { jsLiteral } from '../codecs.js';
import { latestPlatformVersion, toDataContract, toIdentityPublicKey, toPrivateKey } from './shared.js';

export default {
  async run({ sdk, client, inputs }) {
    const platformVersion = await latestPlatformVersion(sdk);
    return client.encryptedFor.encrypt({
      dataContract: toDataContract(sdk, inputs.dataContract, platformVersion),
      documentTypeName: inputs.documentTypeName,
      property: inputs.property,
      plaintext: inputs.plaintext,
      senderKey: toIdentityPublicKey(sdk, inputs.senderKey, platformVersion, 'sender public key JSON'),
      senderPrivateKey: toPrivateKey(sdk, inputs.senderPrivateKeyWif, 'sender private key'),
      recipientKey: toIdentityPublicKey(sdk, inputs.recipientKey, platformVersion, 'recipient public key JSON'),
    });
  },

  code({ inputs, network }) {
    const literal = (value) => jsLiteral(value, 0);
    return [
      "import { EvoSDK, DataContract, IdentityPublicKey, PlatformVersion, PrivateKey, ensureInitialized } from '@dashevo/evo-sdk';",
      '',
      `const sdk = new EvoSDK({ network: '${network}', trusted: true, proofs: true }); // local: no connect needed`,
      'await ensureInitialized();',
      'const platformVersion = PlatformVersion.latest();',
      '',
      `const dataContract = DataContract.fromJSON(${literal(inputs.dataContract)}, true, platformVersion);`,
      `const senderKey = IdentityPublicKey.fromJSON(${literal(inputs.senderKey)}, platformVersion);`,
      `const recipientKey = IdentityPublicKey.fromJSON(${literal(inputs.recipientKey)}, platformVersion);`,
      '',
      'const result = await sdk.encryptedFor.encrypt({',
      '  dataContract,',
      `  documentTypeName: ${literal(inputs.documentTypeName)},`,
      `  property: ${literal(inputs.property)},`,
      `  plaintext: ${literal(inputs.plaintext)},`,
      '  senderKey,',
      '  senderPrivateKey: PrivateKey.fromWIF(senderPrivateKeyWif), // your key: keep it out of source control',
      '  recipientKey,',
      '});',
    ].join('\n');
  },
};
