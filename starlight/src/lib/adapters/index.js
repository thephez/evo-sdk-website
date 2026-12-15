// Adapter registry. An adapter is the reviewed, hand-written path for an operation the generated
// form cannot run: one that signs, or one whose SDK inputs are classes. The name is what
// overlay/*.yaml refers to in `adapter:`.
//
// Contract (all receive plain data; the SDK module is passed in, never imported here):
//   run({ sdk, client, inputs, network, signer })  -> raw SDK result (the result codecs format it)
//   code({ inputs, network, signer })              -> source for the code preview. `inputs` here are
//                                                     redacted: secrets and blanks are Placeholders,
//                                                     and `signer` carries the identity id only.
//   confirm({ inputs, network, signer })           -> [{ label, value }] rows for the confirm dialog
//                                                     (signing adapters only)
import decryptDocumentProperty from './decrypt-document-property.js';
import documentContestFund from './document-contest-fund.js';
import documentCreate from './document-create.js';
import encryptDocumentProperty from './encrypt-document-property.js';
import identityCreditTransfer from './identity-credit-transfer.js';

export const adapters = Object.freeze({
  decryptDocumentProperty,
  documentContestFund,
  documentCreate,
  encryptDocumentProperty,
  identityCreditTransfer,
});

export function adapterFor(operation) {
  const name = operation.overlay?.adapter;
  if (!name) return null;
  if (!Object.hasOwn(adapters, name)) throw new Error(`No adapter named "${name}" is registered`);
  return adapters[name];
}
