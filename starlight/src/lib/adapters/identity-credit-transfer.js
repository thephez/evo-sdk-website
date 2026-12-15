// identities.creditTransfer: fetch the sender identity, build a signer from the session key,
// broadcast. Inputs (overlay/explorer.yaml): recipientId, amount (already a BigInt).
import { jsLiteral } from '../codecs.js';
import { signingContext, signingPreamble } from './shared.js';

export default {
  /** Rows the confirm dialog shows in addition to network and sender identity. */
  confirm({ inputs }) {
    return [
      { label: 'Recipient identity', value: String(inputs.recipientId) },
      { label: 'Amount', value: `${inputs.amount} credits` },
    ];
  },

  async run({ sdk, client, inputs, signer }) {
    if (inputs.amount <= 0n) throw new Error('Amount must be greater than zero');
    const context = await signingContext({ sdk, client, signer });
    const result = await client.identities.creditTransfer({
      identity: context.identity,
      recipientId: inputs.recipientId,
      amount: inputs.amount,
      signer: context.signer,
    });
    return {
      status: 'broadcast and confirmed',
      amount: inputs.amount,
      recipientId: inputs.recipientId,
      senderBalance: result.senderBalance,
      recipientBalance: result.recipientBalance,
    };
  },

  code({ inputs, network, signer }) {
    return [
      "import { EvoSDK, IdentitySigner } from '@dashevo/evo-sdk';",
      '',
      ...signingPreamble(network, jsLiteral(signer.identityId)),
      '',
      'const result = await sdk.identities.creditTransfer({',
      '  identity,',
      `  recipientId: ${jsLiteral(inputs.recipientId)},`,
      `  amount: ${jsLiteral(inputs.amount)},`,
      '  signer,',
      '});',
    ].join('\n');
  },
};
