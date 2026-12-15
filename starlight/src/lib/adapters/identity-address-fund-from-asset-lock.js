// addresses.fundFromAssetLock: fund a Platform address from a Dash Core asset lock. The asset lock
// one-time key signs the proof and the recipient address's key signs the output; both are
// `format: secret` inputs (no session signer). The asset lock is consumed: one use only.
// Inputs: assetLockProof (hex), assetLockPrivateKeyWif, recipientAddress, addressPrivateKeyWif.
import { jsLiteral } from '../codecs.js';
import { addressInfos, addressSigner, assetLock, connectLines } from './shared-identity.js';

export default {
  confirm({ inputs }) {
    return [
      { label: 'Recipient Platform address', value: String(inputs.recipientAddress) },
      { label: 'Funding', value: 'the whole asset lock, less the fee (the asset lock is consumed and cannot be used again)' },
    ];
  },

  async run({ sdk, client, inputs, network }) {
    const { signer } = addressSigner(sdk, inputs.addressPrivateKeyWif, inputs.recipientAddress, 'recipient address private key');
    const result = await client.addresses.fundFromAssetLock({
      ...assetLock(sdk, inputs.assetLockProof, inputs.assetLockPrivateKeyWif),
      outputs: [{ address: inputs.recipientAddress }],
      feeStrategy: [sdk.FeeStrategyStep.reduceOutput(0)],
      signer,
    });
    return { status: 'broadcast and confirmed', recipientAddress: inputs.recipientAddress, addressInfos: addressInfos(result, network) };
  },

  code({ inputs, network }) {
    return [
      "import { AssetLockProof, EvoSDK, FeeStrategyStep, PlatformAddressSigner, PrivateKey } from '@dashevo/evo-sdk';",
      '',
      ...connectLines(network),
      '',
      'const assetLockProof = AssetLockProof.fromHex(assetLockProofHex);',
      'const assetLockPrivateKey = PrivateKey.fromWIF(assetLockPrivateKeyWif); // one-time key: keep it out of source control',
      'const signer = new PlatformAddressSigner();',
      'signer.addKey(PrivateKey.fromWIF(addressPrivateKeyWif)); // the recipient address\'s key',
      'const result = await sdk.addresses.fundFromAssetLock({',
      '  assetLockProof,',
      '  assetLockPrivateKey,',
      `  outputs: [{ address: ${jsLiteral(inputs.recipientAddress)} }], // no amount: receives the remainder`,
      '  feeStrategy: [FeeStrategyStep.reduceOutput(0)],',
      '  signer,',
      '});',
    ].join('\n');
  },
};
