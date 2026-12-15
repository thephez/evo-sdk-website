// documents.erase (protocol 15): permanently erase one chunk of the retained history of an already
// deleted document of an erasable type. The owner must sign the first erase; any identity may sign
// later ones (identityId = the session identity when it is not the owner). Irreversible.
import { jsLiteral } from '../codecs.js';
import { authenticationContext, authenticationPreamble } from './shared.js';
import { SDK_IMPORT, documentRef, documentRows, requireConfirmed, requireText } from './shared-document.js';

export default {
  confirm({ inputs }) {
    return [
      ...documentRows(inputs),
      { label: 'Document owner', value: String(inputs.ownerId) },
      { label: 'Effect', value: 'Irreversible: permanently erases one chunk of this deleted document\'s history.' },
    ];
  },

  async run({ sdk, client, inputs, signer }) {
    requireConfirmed(inputs.confirmErase, 'permanently erase this document history');
    const ref = documentRef(inputs);
    const ownerId = requireText(inputs.ownerId, 'Document owner ID');
    const context = await authenticationContext({ sdk, client, signer });
    const document = { id: ref.documentId, ownerId, dataContractId: ref.dataContractId, documentTypeName: ref.documentTypeName };
    const options = { document, identityKey: context.identityKey, signer: context.signer };
    if (signer.identityId !== ownerId) options.identityId = signer.identityId;
    await client.documents.erase(options);
    return { status: 'broadcast and confirmed', documentId: ref.documentId, erasedBy: signer.identityId };
  },

  code({ inputs, network, signer }) {
    return [
      SDK_IMPORT,
      '',
      ...authenticationPreamble(network, jsLiteral(signer.identityId)),
      '',
      '// Irreversible. This permanently erases one history chunk of a deleted document.',
      'const document = {',
      `  id: ${jsLiteral(inputs.documentId)},`,
      `  ownerId: ${jsLiteral(inputs.ownerId)},`,
      `  dataContractId: ${jsLiteral(inputs.dataContractId)},`,
      `  documentTypeName: ${jsLiteral(inputs.documentTypeName)},`,
      '};',
      String(inputs.ownerId) === signer.identityId
        ? 'await sdk.documents.erase({ document, identityKey, signer });'
        : `await sdk.documents.erase({ document, identityId: ${jsLiteral(signer.identityId)}, identityKey, signer }); // signer is not the owner`,
    ].join('\n');
  },
};
