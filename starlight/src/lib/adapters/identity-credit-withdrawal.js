// identities.creditWithdrawal: send credits from the session identity to a Dash Core (L1) address.
// Signed by the identity's TRANSFER key (or OWNER key) as the session WIF. Inputs: amount,
// toAddress (optional; must be on the selected network), coreFeePerByte (optional, SDK default 1).
import { jsLiteral } from '../codecs.js';
import { signingContext, signingPreamble } from './shared.js';
import { decodeCoreAddress, positive, unsigned32 } from './shared-identity.js';

export default {
  confirm({ inputs }) {
    return [
      { label: 'Withdraw to Dash Core address', value: inputs.toAddress ? String(inputs.toAddress) : 'the address Platform chooses for the identity (none given)' },
      { label: 'Amount', value: `${inputs.amount} credits leave Platform for L1 (irreversible)` },
      { label: 'Core fee per byte', value: inputs.coreFeePerByte === undefined ? 'SDK default (1)' : String(inputs.coreFeePerByte) },
    ];
  },

  async run({ sdk, client, inputs, network, signer }) {
    const amount = positive(inputs.amount);
    if (inputs.toAddress) await decodeCoreAddress(inputs.toAddress, network);
    const coreFeePerByte = inputs.coreFeePerByte === undefined ? undefined : unsigned32(inputs.coreFeePerByte, 'Core fee per byte');
    const context = await signingContext({ sdk, client, signer });
    const remainingBalance = await client.identities.creditWithdrawal({
      identity: context.identity,
      amount,
      toAddress: inputs.toAddress || undefined,
      coreFeePerByte,
      signer: context.signer,
    });
    return { status: 'broadcast and confirmed', withdrawnAmount: amount, toAddress: inputs.toAddress, remainingBalance };
  },

  code({ inputs, network, signer }) {
    return [
      "import { EvoSDK, IdentitySigner } from '@dashevo/evo-sdk';",
      '',
      ...signingPreamble(network, jsLiteral(signer.identityId)),
      '',
      'const remainingBalance = await sdk.identities.creditWithdrawal({',
      '  identity,',
      `  amount: ${jsLiteral(inputs.amount)},`,
      ...(inputs.toAddress === undefined ? [] : [`  toAddress: ${jsLiteral(inputs.toAddress)},`]),
      ...(inputs.coreFeePerByte === undefined ? [] : [`  coreFeePerByte: ${jsLiteral(inputs.coreFeePerByte)},`]),
      '  signer, // the identity\'s TRANSFER (or OWNER) key',
      '});',
    ].join('\n');
  },
};
