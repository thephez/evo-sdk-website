// addresses.transfer: move credits from one Platform address to another. Signed by the sender
// address's own key (a `format: secret` input), not the session signer. Inputs: senderAddress
// (optional, checked against the key), addressPrivateKeyWif, recipientAddress, amount.
import { jsLiteral } from '../codecs.js';
import { addressInfos, addressSignerLines, connectLines, parsePlatformAddress, spendingInput, withNonceRetry } from './shared-identity.js';

export default {
  confirm({ inputs }) {
    return [
      { label: 'Sender Platform address', value: inputs.senderAddress ? String(inputs.senderAddress) : 'the address of the private key entered' },
      { label: 'Recipient Platform address', value: String(inputs.recipientAddress) },
      { label: 'Amount', value: `${inputs.amount} credits (the fee is also taken from the sender address)` },
    ];
  },

  async run({ sdk, client, inputs, network }) {
    const recipient = parsePlatformAddress(sdk, inputs.recipientAddress, 'Recipient Platform address');
    const result = await withNonceRetry(async () => {
      const spend = await spendingInput({ sdk, client, network, wif: inputs.addressPrivateKeyWif, senderAddress: inputs.senderAddress, amount: inputs.amount });
      if (spend.address.toHex() === recipient.toHex()) throw new Error('Sender and recipient Platform addresses must be different');
      return { inputs: [spend.input], outputs: [{ address: inputs.recipientAddress, amount: inputs.amount }], signer: spend.signer };
    }, (options) => client.addresses.transfer(options));
    return { status: 'broadcast and confirmed', amount: inputs.amount, recipientAddress: inputs.recipientAddress, addressInfos: addressInfos(result, network) };
  },

  code({ inputs, network }) {
    return [
      "import { EvoSDK, PlatformAddressSigner, PrivateKey } from '@dashevo/evo-sdk';",
      '',
      ...connectLines(network),
      '',
      ...addressSignerLines(),
      `const amount = ${jsLiteral(inputs.amount)};`,
      'const result = await sdk.addresses.transfer({',
      `  inputs: [{ address: senderAddress.toBech32m('${network}'), amount }],`,
      `  outputs: [{ address: ${jsLiteral(inputs.recipientAddress)}, amount }],`,
      '  signer,',
      '});',
    ].join('\n');
  },
};
