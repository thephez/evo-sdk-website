// dpns.tombstoneName (protocol 15): delete a name the session identity owns AND block anyone from
// registering it again. Irreversible. Inputs: name, confirmTombstone (must be checked).
import { jsLiteral } from '../codecs.js';
import { authenticationContext, authenticationPreamble } from './shared.js';
import { SDK_IMPORT, requireConfirmed, requireText } from './shared-document.js';

export default {
  confirm({ inputs }) {
    return [
      { label: 'Name', value: String(inputs.name) },
      { label: 'Effect', value: 'Irreversible: deletes the name and nobody, including you, can register it again.' },
    ];
  },

  async run({ sdk, client, inputs, signer }) {
    requireConfirmed(inputs.confirmTombstone, 'permanently tombstone this name');
    const name = requireText(inputs.name, 'DPNS name');
    const context = await authenticationContext({ sdk, client, signer });
    const tombstone = await client.dpns.tombstoneName({ name, identity: context.identity, identityKey: context.identityKey, signer: context.signer });
    return { status: 'broadcast and confirmed', name, tombstone };
  },

  code({ inputs, network, signer }) {
    return [
      SDK_IMPORT,
      '',
      ...authenticationPreamble(network, jsLiteral(signer.identityId)),
      '',
      '// Irreversible. This deletes the name and blocks re-registration.',
      `const tombstone = await sdk.dpns.tombstoneName({ name: ${jsLiteral(inputs.name)}, identity, identityKey, signer });`,
    ].join('\n');
  },
};
