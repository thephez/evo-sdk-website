// addresses.withdraw: send credits from a Platform address to a Dash Core (L1) address. Signed by
// the address's key (a `format: secret` input). Inputs: senderAddress (optional), addressPrivateKeyWif,
// amount, toAddress (L1, must be on the selected network), coreFeePerByte (default 1).
import { jsLiteral } from '../codecs.js';
import { addressInfos, addressSignerLines, connectLines, coreScript, coreScriptLines, spendingInput, unsigned32, withNonceRetry } from './shared-identity.js';

export default {
  confirm({ inputs }) {
    return [
      { label: 'Sender Platform address', value: inputs.senderAddress ? String(inputs.senderAddress) : 'the address of the private key entered' },
      { label: 'Withdraw to Dash Core address', value: String(inputs.toAddress) },
      { label: 'Amount', value: `${inputs.amount} credits leave Platform for L1 (irreversible)` },
      { label: 'Core fee per byte', value: String(inputs.coreFeePerByte ?? 1) },
    ];
  },

  async run({ sdk, client, inputs, network }) {
    const outputScript = await coreScript(sdk, inputs.toAddress, network);
    const coreFeePerByte = unsigned32(inputs.coreFeePerByte ?? 1, 'Core fee per byte');
    const result = await withNonceRetry(async () => {
      const spend = await spendingInput({ sdk, client, network, wif: inputs.addressPrivateKeyWif, senderAddress: inputs.senderAddress, amount: inputs.amount });
      return { inputs: [spend.input], coreFeePerByte, pooling: sdk.PoolingWasm.Never, outputScript, signer: spend.signer };
    }, (options) => client.addresses.withdraw(options));
    return { status: 'broadcast and confirmed', amount: inputs.amount, toAddress: inputs.toAddress, addressInfos: addressInfos(result, network) };
  },

  code({ inputs, network }) {
    return [
      "import { CoreScript, EvoSDK, PlatformAddressSigner, PoolingWasm, PrivateKey } from '@dashevo/evo-sdk';",
      '',
      ...connectLines(network),
      '',
      ...addressSignerLines(),
      ...coreScriptLines(),
      `const outputScript = coreScriptFromAddress(${jsLiteral(inputs.toAddress)});`,
      'const result = await sdk.addresses.withdraw({',
      `  inputs: [{ address: senderAddress.toBech32m('${network}'), amount: ${jsLiteral(inputs.amount)} }],`,
      `  coreFeePerByte: ${jsLiteral(inputs.coreFeePerByte ?? 1)},`,
      '  pooling: PoolingWasm.Never,',
      '  outputScript,',
      '  signer,',
      '});',
    ].join('\n');
  },
};
