// identities.topUp: add credits to an identity from a Dash Core asset lock. Signed only by the
// asset lock one-time key (a `format: secret` input); no identity key and no session signer.
// The asset lock is consumed. Inputs: identityId, assetLockProof (hex), assetLockPrivateKeyWif.
import { jsLiteral } from '../codecs.js';
import { assetLock, connectLines } from './shared-identity.js';

export default {
  confirm({ inputs }) {
    return [
      { label: 'Identity topped up', value: String(inputs.identityId) },
      { label: 'Funding', value: 'the whole asset lock, less the fee (the asset lock is consumed and cannot be used again)' },
    ];
  },

  async run({ sdk, client, inputs }) {
    const lock = assetLock(sdk, inputs.assetLockProof, inputs.assetLockPrivateKeyWif);
    const identity = await client.identities.fetch(inputs.identityId);
    if (!identity) throw new Error(`Identity not found: ${inputs.identityId}`);
    const balance = await client.identities.topUp({ identity, ...lock });
    return { status: 'broadcast and confirmed', identityId: inputs.identityId, balance };
  },

  code({ inputs, network }) {
    return [
      "import { AssetLockProof, EvoSDK, PrivateKey } from '@dashevo/evo-sdk';",
      '',
      ...connectLines(network),
      '',
      `const identity = await sdk.identities.fetch(${jsLiteral(inputs.identityId)});`,
      "if (!identity) throw new Error('Identity not found');",
      'const assetLockProof = AssetLockProof.fromHex(assetLockProofHex);',
      'const assetLockPrivateKey = PrivateKey.fromWIF(assetLockPrivateKeyWif); // one-time key: keep it out of source control',
      'const balance = await sdk.identities.topUp({ identity, assetLockProof, assetLockPrivateKey });',
    ].join('\n');
  },
};
