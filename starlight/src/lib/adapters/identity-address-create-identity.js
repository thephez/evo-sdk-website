// addresses.createIdentity: create a new identity funded from a Platform address. Two keys sign:
// the address key (spends the input) and the new identity's MASTER key (proves the identity's
// key). Both are `format: secret` inputs; the session signer is not used. Inputs: senderAddress
// (optional), addressPrivateKeyWif, amount, identityPrivateKeyWif.
import { jsLiteral } from '../codecs.js';
import { addressInfos, addressSignerLines, connectLines, identityWithMasterKey, masterKeyIdentityLines, spendingInput, withNonceRetry } from './shared-identity.js';

export default {
  confirm({ inputs }) {
    return [
      { label: 'Creates', value: 'a new identity whose only key (ID 0, AUTHENTICATION / MASTER) is the public key of the identity private key entered' },
      { label: 'Sender Platform address', value: inputs.senderAddress ? String(inputs.senderAddress) : 'the address of the private key entered' },
      { label: 'Funding', value: `${inputs.amount} credits from the sender address` },
    ];
  },

  async run({ sdk, client, inputs, network }) {
    // Platform derives the new identity's ID from the inputs; this placeholder ID is replaced.
    const { identity, signer: identitySigner } = identityWithMasterKey(sdk, sdk.Identifier.fromBytes(crypto.getRandomValues(new Uint8Array(32))), inputs.identityPrivateKeyWif);
    const result = await withNonceRetry(async () => {
      const spend = await spendingInput({ sdk, client, network, wif: inputs.addressPrivateKeyWif, senderAddress: inputs.senderAddress, amount: inputs.amount });
      return { identity, inputs: [spend.input], identitySigner, addressSigner: spend.signer };
    }, (options) => client.addresses.createIdentity(options));
    return { status: 'broadcast and confirmed', identityId: (result.identity?.id ?? identity.id)?.toString(), identity: result.identity, addressInfos: addressInfos(result, network) };
  },

  code({ inputs, network }) {
    return [
      "import { EvoSDK, Identifier, Identity, IdentityPublicKeyInCreation, IdentitySigner, KeyType, PlatformAddressSigner, PrivateKey, Purpose, SecurityLevel } from '@dashevo/evo-sdk';",
      '',
      ...connectLines(network),
      '',
      '// Platform derives the real identity ID from the inputs.',
      ...masterKeyIdentityLines('Identifier.fromBytes(crypto.getRandomValues(new Uint8Array(32)))'),
      ...addressSignerLines('addressSigner'),
      'const result = await sdk.addresses.createIdentity({',
      '  identity,',
      `  inputs: [{ address: senderAddress.toBech32m('${network}'), amount: ${jsLiteral(inputs.amount)} }],`,
      '  identitySigner,',
      '  addressSigner,',
      '});',
      'console.log(result.identity.id.toString());',
    ].join('\n');
  },
};
