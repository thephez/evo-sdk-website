// documents.purchase: the session identity buys a document listed for sale by someone else.
// Inputs: dataContractId, documentTypeName, documentId, price (BigInt, must match the listing).
import { jsLiteral } from '../codecs.js';
import { authenticationContext, authenticationPreamble } from './shared.js';
import { documentRef, documentRows, fetchForUpdate, fetchForUpdateLines, requirePrice } from './shared-document.js';

export default {
  confirm({ inputs, signer }) {
    return [
      ...documentRows(inputs),
      { label: 'Buyer identity', value: signer.identityId },
      { label: 'Price', value: `${inputs.price} credits, paid to the current owner` },
    ];
  },

  async run({ sdk, client, inputs, signer }) {
    const ref = documentRef(inputs);
    const price = requirePrice(inputs.price);
    const context = await authenticationContext({ sdk, client, signer });
    const { document } = await fetchForUpdate(client, ref);
    const seller = document.ownerId?.toString();
    if (seller === signer.identityId) throw new Error('The signer already owns this document');
    const buyerId = sdk.Identifier.fromBase58(signer.identityId);
    await client.documents.purchase({ document, buyerId, price, identityKey: context.identityKey, signer: context.signer });
    return { status: 'broadcast and confirmed', documentId: ref.documentId, buyerId: signer.identityId, previousOwnerId: seller, price };
  },

  code({ inputs, network, signer }) {
    return [
      "import { EvoSDK, Identifier, IdentitySigner, PrivateKey } from '@dashevo/evo-sdk';",
      '',
      ...authenticationPreamble(network, jsLiteral(signer.identityId)),
      '',
      ...fetchForUpdateLines(inputs),
      `const buyerId = Identifier.fromBase58(${jsLiteral(signer.identityId)});`,
      `await sdk.documents.purchase({ document, buyerId, price: ${jsLiteral(inputs.price)}, identityKey, signer });`,
    ].join('\n');
  },
};
