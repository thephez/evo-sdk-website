// documents.transfer: give a document the signer owns to another identity. The document type
// must be transferable. Inputs: dataContractId, documentTypeName, documentId, recipientId.
import { jsLiteral } from '../codecs.js';
import { authenticationContext, authenticationPreamble } from './shared.js';
import { SDK_IMPORT, documentRef, documentRows, fetchForUpdate, fetchForUpdateLines, requireText } from './shared-document.js';

export default {
  confirm({ inputs }) {
    return [
      ...documentRows(inputs),
      { label: 'Recipient identity', value: String(inputs.recipientId) },
      { label: 'Effect', value: 'Ownership moves to the recipient. Only the recipient can transfer it back.' },
    ];
  },

  async run({ sdk, client, inputs, signer }) {
    const ref = documentRef(inputs);
    const recipient = requireText(inputs.recipientId, 'Recipient identity ID');
    if (recipient === signer.identityId) throw new Error('The recipient is the signer: the document already belongs to it');
    const recipientId = sdk.Identifier.fromBase58(recipient);
    const context = await authenticationContext({ sdk, client, signer });
    const { document } = await fetchForUpdate(client, ref, signer.identityId);
    await client.documents.transfer({ document, recipientId, identityKey: context.identityKey, signer: context.signer });
    return { status: 'broadcast and confirmed', documentId: ref.documentId, recipientId: recipient, newRevision: document.revision };
  },

  code({ inputs, network, signer }) {
    return [
      "import { EvoSDK, Identifier, IdentitySigner, PrivateKey } from '@dashevo/evo-sdk';",
      '',
      ...authenticationPreamble(network, jsLiteral(signer.identityId)),
      '',
      ...fetchForUpdateLines(inputs),
      `const recipientId = Identifier.fromBase58(${jsLiteral(inputs.recipientId)});`,
      'await sdk.documents.transfer({ document, recipientId, identityKey, signer });',
    ].join('\n');
  },
};
