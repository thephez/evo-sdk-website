// documents.contestFundToJoin takes a Document instance; this adapter builds the draft from plain
// inputs. The result class exposes getters only, so it is read out explicitly.
import { jsLiteral } from '../codecs.js';
import { clientSetup } from '../code-preview.js';

export default {
  async run({ sdk, client, inputs }) {
    const document = new sdk.Document({
      dataContractId: inputs.dataContractId,
      ownerId: inputs.ownerId,
      documentTypeName: inputs.documentTypeName,
      properties: inputs.properties,
    });
    const fund = await client.documents.contestFundToJoin(document);
    // undefined means the draft joins no contest.
    return fund ? { indexName: fund.indexName, credits: fund.credits } : null;
  },

  code({ inputs, network }) {
    return [
      "import { EvoSDK, Document } from '@dashevo/evo-sdk';",
      '',
      ...clientSetup(network),
      '',
      'const document = new Document({',
      `  dataContractId: ${jsLiteral(inputs.dataContractId)},`,
      `  ownerId: ${jsLiteral(inputs.ownerId)},`,
      `  documentTypeName: ${jsLiteral(inputs.documentTypeName)},`,
      `  properties: ${jsLiteral(inputs.properties, 1)},`,
      '});',
      'const fund = await sdk.documents.contestFundToJoin(document);',
    ].join('\n');
  },
};
