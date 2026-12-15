// documents.replace: fetch the stored document (must belong to the signer), raise its revision by
// one, swap in the new properties, sign and broadcast. Inputs: dataContractId, documentTypeName,
// documentId, properties (the complete new property set, JSON object).
import { jsLiteral } from '../codecs.js';
import { authenticationContext, authenticationPreamble } from './shared.js';
import { SDK_IMPORT, documentRef, documentRows, fetchForUpdate, fetchForUpdateLines } from './shared-document.js';

export default {
  confirm({ inputs }) {
    return [...documentRows(inputs), { label: 'New properties (replace all)', value: JSON.stringify(inputs.properties) }];
  },

  async run({ sdk, client, inputs, signer }) {
    const ref = documentRef(inputs);
    if (!inputs.properties || typeof inputs.properties !== 'object' || Array.isArray(inputs.properties)) throw new Error('Properties must be a JSON object');
    const context = await authenticationContext({ sdk, client, signer });
    const { document, storedRevision } = await fetchForUpdate(client, ref, signer.identityId);
    document.properties = inputs.properties;
    await client.documents.replace({ document, identityKey: context.identityKey, signer: context.signer });
    return { status: 'broadcast and confirmed', documentId: ref.documentId, previousRevision: storedRevision, newRevision: document.revision, properties: inputs.properties };
  },

  code({ inputs, network, signer }) {
    return [
      SDK_IMPORT,
      '',
      ...authenticationPreamble(network, jsLiteral(signer.identityId)),
      '',
      ...fetchForUpdateLines(inputs),
      `document.properties = ${jsLiteral(inputs.properties, 0)};`,
      'await sdk.documents.replace({ document, identityKey, signer });',
    ].join('\n');
  },
};
