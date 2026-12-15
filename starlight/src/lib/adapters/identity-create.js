// identities.create: register a new identity funded by a Dash Core asset lock. The identity ID is
// derived from the asset lock proof; its only key (ID 0, AUTHENTICATION / MASTER) comes from the
// identity private key. Keys are `format: secret` inputs (no session signer); the asset lock is
// consumed. Inputs: assetLockProof (hex), assetLockPrivateKeyWif, identityPrivateKeyWif.
import { assetLock, connectLines, identityWithMasterKey, masterKeyIdentityLines } from './shared-identity.js';

export default {
  confirm() {
    return [
      { label: 'Creates', value: 'a new identity whose ID is derived from the asset lock proof and whose only key (ID 0, AUTHENTICATION / MASTER) is the public key of the identity private key entered' },
      { label: 'Funding', value: 'the whole asset lock, less the fee (the asset lock is consumed and cannot be used again)' },
    ];
  },

  async run({ sdk, client, inputs }) {
    const { assetLockProof, assetLockPrivateKey } = assetLock(sdk, inputs.assetLockProof, inputs.assetLockPrivateKeyWif);
    const { identity, signer } = identityWithMasterKey(sdk, assetLockProof.createIdentityId(), inputs.identityPrivateKeyWif);
    await client.identities.create({ identity, assetLockProof, assetLockPrivateKey, signer });
    return { status: 'broadcast and confirmed', identityId: identity.id.toString() };
  },

  code({ network }) {
    return [
      "import { AssetLockProof, EvoSDK, Identity, IdentityPublicKeyInCreation, IdentitySigner, KeyType, PrivateKey, Purpose, SecurityLevel } from '@dashevo/evo-sdk';",
      '',
      ...connectLines(network),
      '',
      'const assetLockProof = AssetLockProof.fromHex(assetLockProofHex);',
      'const assetLockPrivateKey = PrivateKey.fromWIF(assetLockPrivateKeyWif); // one-time key: keep it out of source control',
      ...masterKeyIdentityLines('assetLockProof.createIdentityId()'),
      'await sdk.identities.create({ identity, assetLockProof, assetLockPrivateKey, signer: identitySigner });',
      'console.log(identity.id.toString());',
    ].join('\n');
  },
};
