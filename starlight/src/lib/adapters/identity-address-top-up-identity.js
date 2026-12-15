// addresses.topUpIdentity: add credits to an identity from a Platform address. Signed by the
// address's key (a `format: secret` input), not the session signer. Inputs: identityId,
// senderAddress (optional, checked against the key), addressPrivateKeyWif, amount.
import { jsLiteral } from '../codecs.js';
import { addressInfos, addressSignerLines, connectLines, spendingInput, withNonceRetry } from './shared-identity.js';

export default {
  confirm({ inputs }) {
    return [
      { label: 'Identity topped up', value: String(inputs.identityId) },
      { label: 'Sender Platform address', value: inputs.senderAddress ? String(inputs.senderAddress) : 'the address of the private key entered' },
      { label: 'Amount', value: `${inputs.amount} credits` },
    ];
  },

  async run({ sdk, client, inputs, network }) {
    const identity = await client.identities.fetch(inputs.identityId);
    if (!identity) throw new Error(`Identity not found: ${inputs.identityId}`);
    const result = await withNonceRetry(async () => {
      const spend = await spendingInput({ sdk, client, network, wif: inputs.addressPrivateKeyWif, senderAddress: inputs.senderAddress, amount: inputs.amount });
      return { identity, inputs: [spend.input], signer: spend.signer };
    }, (options) => client.addresses.topUpIdentity(options));
    return { status: 'broadcast and confirmed', identityId: inputs.identityId, amount: inputs.amount, newBalance: result.newBalance, addressInfos: addressInfos(result, network) };
  },

  code({ inputs, network }) {
    return [
      "import { EvoSDK, PlatformAddressSigner, PrivateKey } from '@dashevo/evo-sdk';",
      '',
      ...connectLines(network),
      '',
      `const identity = await sdk.identities.fetch(${jsLiteral(inputs.identityId)});`,
      "if (!identity) throw new Error('Identity not found');",
      ...addressSignerLines(),
      'const result = await sdk.addresses.topUpIdentity({',
      '  identity,',
      `  inputs: [{ address: senderAddress.toBech32m('${network}'), amount: ${jsLiteral(inputs.amount)} }],`,
      '  signer,',
      '});',
    ].join('\n');
  },
};
