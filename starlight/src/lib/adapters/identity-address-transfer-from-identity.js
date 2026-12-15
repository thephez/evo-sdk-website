// addresses.transferFromIdentity: move credits from the session identity to one Platform address.
// Signed by the identity's TRANSFER key (the session WIF). Inputs: recipientAddress, amount.
import { jsLiteral } from '../codecs.js';
import { signingContext, signingPreamble } from './shared.js';
import { addressInfos, parsePlatformAddress, positive } from './shared-identity.js';

export default {
  confirm({ inputs }) {
    return [
      { label: 'Recipient Platform address', value: String(inputs.recipientAddress) },
      { label: 'Amount', value: `${inputs.amount} credits, taken from the sender identity's balance` },
    ];
  },

  async run({ sdk, client, inputs, network, signer }) {
    const amount = positive(inputs.amount);
    parsePlatformAddress(sdk, inputs.recipientAddress, 'Recipient Platform address');
    const context = await signingContext({ sdk, client, signer });
    const result = await client.addresses.transferFromIdentity({
      identity: context.identity,
      outputs: [{ address: inputs.recipientAddress, amount }],
      signer: context.signer,
    });
    return { status: 'broadcast and confirmed', amount, recipientAddress: inputs.recipientAddress, newBalance: result.newBalance, addressInfos: addressInfos(result, network) };
  },

  code({ inputs, network, signer }) {
    return [
      "import { EvoSDK, IdentitySigner } from '@dashevo/evo-sdk';",
      '',
      ...signingPreamble(network, jsLiteral(signer.identityId)),
      '',
      'const result = await sdk.addresses.transferFromIdentity({',
      '  identity,',
      `  outputs: [{ address: ${jsLiteral(inputs.recipientAddress)}, amount: ${jsLiteral(inputs.amount)} }],`,
      '  signer, // the identity\'s TRANSFER key',
      '});',
    ].join('\n');
  },
};
