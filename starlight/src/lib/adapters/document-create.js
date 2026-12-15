// documents.create: build a Document owned by the session identity, pick the authentication key
// that matches the session WIF, sign and broadcast. Inputs: dataContractId, documentTypeName,
// properties (JSON object).
import { jsLiteral } from '../codecs.js';
import { authenticationContext, authenticationPreamble } from './shared.js';

export default {
  confirm({ inputs }) {
    return [
      { label: 'Data contract', value: String(inputs.dataContractId) },
      { label: 'Document type', value: String(inputs.documentTypeName) },
      { label: 'Properties', value: JSON.stringify(inputs.properties) },
    ];
  },

  async run({ sdk, client, inputs, signer }) {
    const context = await authenticationContext({ sdk, client, signer });
    const document = new sdk.Document({
      dataContractId: inputs.dataContractId,
      ownerId: signer.identityId,
      documentTypeName: inputs.documentTypeName,
      properties: inputs.properties,
    });
    await client.documents.create({ document, identityKey: context.identityKey, signer: context.signer });
    return { status: 'broadcast and confirmed', documentId: document.id, ownerId: signer.identityId, document };
  },

  code({ inputs, network, signer }) {
    return [
      "import { EvoSDK, Document, IdentitySigner, PrivateKey } from '@dashevo/evo-sdk';",
      '',
      ...authenticationPreamble(network, jsLiteral(signer.identityId)),
      '',
      'const document = new Document({',
      `  dataContractId: ${jsLiteral(inputs.dataContractId)},`,
      `  ownerId: ${jsLiteral(signer.identityId)},`,
      `  documentTypeName: ${jsLiteral(inputs.documentTypeName)},`,
      `  properties: ${jsLiteral(inputs.properties, 1)},`,
      '});',
      'await sdk.documents.create({ document, identityKey, signer });',
    ].join('\n');
  },
};
