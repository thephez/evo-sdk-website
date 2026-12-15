// documents.delete: delete a document the signer owns. A delete carries no revision, so the
// document is passed by address (id, owner, contract, type) as in the legacy implementation.
import { jsLiteral } from '../codecs.js';
import { authenticationContext, authenticationPreamble } from './shared.js';
import { SDK_IMPORT, documentRef, documentRows } from './shared-document.js';

export default {
  confirm({ inputs }) {
    return [...documentRows(inputs), { label: 'Effect', value: 'Deletes the document. It cannot be restored.' }];
  },

  async run({ sdk, client, inputs, signer }) {
    const ref = documentRef(inputs);
    const context = await authenticationContext({ sdk, client, signer });
    const document = { id: ref.documentId, ownerId: signer.identityId, dataContractId: ref.dataContractId, documentTypeName: ref.documentTypeName };
    await client.documents.delete({ document, identityKey: context.identityKey, signer: context.signer });
    return { status: 'broadcast and confirmed', documentId: ref.documentId, deleted: true };
  },

  code({ inputs, network, signer }) {
    return [
      SDK_IMPORT,
      '',
      ...authenticationPreamble(network, jsLiteral(signer.identityId)),
      '',
      'const document = {',
      `  id: ${jsLiteral(inputs.documentId)},`,
      `  ownerId: ${jsLiteral(signer.identityId)},`,
      `  dataContractId: ${jsLiteral(inputs.dataContractId)},`,
      `  documentTypeName: ${jsLiteral(inputs.documentTypeName)},`,
      '};',
      'await sdk.documents.delete({ document, identityKey, signer });',
    ].join('\n');
  },
};
