// dpns.deleteName (protocol 15): delete a non-contested name the session identity owns; the name
// becomes free for anyone to register. Input: name (`alice` or `alice.dash`).
import { jsLiteral } from '../codecs.js';
import { authenticationContext, authenticationPreamble } from './shared.js';
import { SDK_IMPORT, requireText } from './shared-document.js';

export default {
  confirm({ inputs }) {
    return [
      { label: 'Name', value: String(inputs.name) },
      { label: 'Effect', value: 'Deletes the name. Anyone, not only you, can register it again afterwards.' },
    ];
  },

  async run({ sdk, client, inputs, signer }) {
    const name = requireText(inputs.name, 'DPNS name');
    const context = await authenticationContext({ sdk, client, signer });
    const deletedDocumentId = await client.dpns.deleteName({ name, identityKey: context.identityKey, signer: context.signer });
    return { status: 'broadcast and confirmed', name, deletedDocumentId };
  },

  code({ inputs, network, signer }) {
    return [
      SDK_IMPORT,
      '',
      ...authenticationPreamble(network, jsLiteral(signer.identityId)),
      '',
      `const deletedDocumentId = await sdk.dpns.deleteName({ name: ${jsLiteral(inputs.name)}, identityKey, signer });`,
    ].join('\n');
  },
};
