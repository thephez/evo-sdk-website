// Helpers shared by the document, DPNS and data contract transition adapters (family "document").
// Ported from public/src/transitions/{document,dpns,contract}-operations.js.
import { jsLiteral } from '../codecs.js';

/** Data contract create / update need a CRITICAL or HIGH key (legacy CONTRACT_SECURITY_LEVELS). */
export const CONTRACT_SECURITY_LEVELS = ['CRITICAL', 'HIGH'];

export function requireText(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required`);
  return value.trim();
}

/** Prices are credits: an unsigned 64-bit integer (BigInt from the `bigint` form format). */
export function requirePrice(value, { allowZero = true } = {}) {
  if (typeof value !== 'bigint') throw new Error('Price is required');
  if (value < 0n || value > 0xffffffffffffffffn) throw new Error('Price must be an unsigned 64-bit integer');
  if (!allowZero && value === 0n) throw new Error('Price must be greater than zero');
  return value;
}

export function requireConfirmed(value, what) {
  if (value !== true) throw new Error(`Confirm that you want to ${what}`);
}

/** The document address shared by every existing-document form. */
export function documentRef(inputs) {
  return {
    dataContractId: requireText(inputs.dataContractId, 'Data contract ID'),
    documentTypeName: requireText(inputs.documentTypeName, 'Document type'),
    documentId: requireText(inputs.documentId, 'Document ID'),
  };
}

export function documentRows(inputs) {
  return [
    { label: 'Data contract', value: String(inputs.dataContractId) },
    { label: 'Document type', value: String(inputs.documentTypeName) },
    { label: 'Document', value: String(inputs.documentId) },
  ];
}

/**
 * Fetches the stored document and raises its revision by one, as replace / transfer / purchase /
 * setPrice expect (see the SDK's DocumentsFacade docs). `ownerId` is checked when given, so a
 * transition for someone else's document fails before anything is signed.
 */
export async function fetchForUpdate(client, ref, ownerId) {
  const document = await client.documents.get(ref.dataContractId, ref.documentTypeName, ref.documentId);
  if (!document) throw new Error(`Document not found: ${ref.documentId}`);
  if (document.revision === undefined || document.revision === null) throw new Error('The stored document has no revision (immutable document type?)');
  if (ownerId && document.ownerId?.toString() !== ownerId) {
    throw new Error(`Document ${ref.documentId} is owned by ${document.ownerId?.toString()}, not by the signer ${ownerId}`);
  }
  const storedRevision = BigInt(document.revision);
  document.revision = storedRevision + 1n;
  return { document, storedRevision };
}

/** Code-preview lines that fetch the document and raise its revision. */
export function fetchForUpdateLines(inputs) {
  return [
    `const document = await sdk.documents.get(${jsLiteral(inputs.dataContractId)}, ${jsLiteral(inputs.documentTypeName)}, ${jsLiteral(inputs.documentId)});`,
    "if (document?.revision === undefined) throw new Error('Document not found');",
    'document.revision += 1n;',
  ];
}

export const SDK_IMPORT = "import { EvoSDK, IdentitySigner, PrivateKey } from '@dashevo/evo-sdk';";
