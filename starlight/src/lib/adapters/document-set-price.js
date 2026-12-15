// documents.setPrice: list a document the signer owns for sale. The document type must be
// tradeable (tradeMode 1). Inputs: dataContractId, documentTypeName, documentId, price (BigInt).
import { jsLiteral } from '../codecs.js';
import { authenticationContext, authenticationPreamble } from './shared.js';
import { SDK_IMPORT, documentRef, documentRows, fetchForUpdate, fetchForUpdateLines, requirePrice } from './shared-document.js';

export default {
  confirm({ inputs }) {
    const zero = inputs.price === 0n;
    return [
      ...documentRows(inputs),
      { label: 'Price', value: `${inputs.price} credits` },
      { label: 'Effect', value: zero ? 'A price of 0 keeps the document on sale: anyone can buy it for 0 credits.' : 'Anyone can buy the document at this price until you change it.' },
    ];
  },

  async run({ sdk, client, inputs, signer }) {
    const ref = documentRef(inputs);
    const price = requirePrice(inputs.price);
    const context = await authenticationContext({ sdk, client, signer });
    const { document } = await fetchForUpdate(client, ref, signer.identityId);
    await client.documents.setPrice({ document, price, identityKey: context.identityKey, signer: context.signer });
    return { status: 'broadcast and confirmed', documentId: ref.documentId, price, newRevision: document.revision };
  },

  code({ inputs, network, signer }) {
    return [
      SDK_IMPORT,
      '',
      ...authenticationPreamble(network, jsLiteral(signer.identityId)),
      '',
      ...fetchForUpdateLines(inputs),
      `await sdk.documents.setPrice({ document, price: ${jsLiteral(inputs.price)}, identityKey, signer });`,
    ].join('\n');
  },
};
