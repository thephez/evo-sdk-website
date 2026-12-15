// contracts.update: fetch a contract the session identity owns, bump its version, merge in new or
// changed document types, sign with a CRITICAL/HIGH authentication key and broadcast.
// Inputs: dataContractId, newDocumentSchemas (JSON: document types to add or replace).
import { jsLiteral } from '../codecs.js';
import { authenticationContext, authenticationPreamble } from './shared.js';
import { CONTRACT_SECURITY_LEVELS, SDK_IMPORT, requireText } from './shared-document.js';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export default {
  confirm({ inputs }) {
    return [
      { label: 'Data contract', value: String(inputs.dataContractId) },
      { label: 'Document types added or replaced', value: isObject(inputs.newDocumentSchemas) ? Object.keys(inputs.newDocumentSchemas).join(', ') : '(none)' },
      { label: 'New document schemas', value: JSON.stringify(inputs.newDocumentSchemas) },
      { label: 'Effect', value: 'Publishes the next version of the contract. Existing types may only change in backward-compatible ways.' },
    ];
  },

  async run({ sdk, client, inputs, signer }) {
    const contractId = requireText(inputs.dataContractId, 'Data contract ID');
    if (!isObject(inputs.newDocumentSchemas) || !Object.keys(inputs.newDocumentSchemas).length) throw new Error('New document schemas must be a JSON object with at least one document type');
    const context = await authenticationContext({ sdk, client, signer }, CONTRACT_SECURITY_LEVELS);
    const dataContract = await client.contracts.fetch(contractId);
    if (!dataContract) throw new Error(`Data contract not found: ${contractId}`);
    const owner = dataContract.ownerId?.toString();
    if (owner !== signer.identityId) throw new Error(`Data contract ${contractId} is owned by ${owner}, not by the signer ${signer.identityId}`);
    const previousVersion = dataContract.version || 1;
    dataContract.version = previousVersion + 1;
    dataContract.setSchemas({ ...(dataContract.schemas || {}), ...inputs.newDocumentSchemas }, undefined, false);
    await client.contracts.update({ dataContract, identityKey: context.identityKey, signer: context.signer });
    return { status: 'broadcast and confirmed', contractId, previousVersion, version: dataContract.version, documentTypes: Object.keys(dataContract.schemas) };
  },

  code({ inputs, network, signer }) {
    return [
      SDK_IMPORT,
      '',
      ...authenticationPreamble(network, jsLiteral(signer.identityId), CONTRACT_SECURITY_LEVELS),
      '',
      `const dataContract = await sdk.contracts.fetch(${jsLiteral(inputs.dataContractId)});`,
      "if (!dataContract) throw new Error('Data contract not found');",
      'dataContract.version += 1;',
      `dataContract.setSchemas({ ...dataContract.schemas, ...${jsLiteral(inputs.newDocumentSchemas, 0)} }, undefined, false);`,
      'await sdk.contracts.update({ dataContract, identityKey, signer });',
    ].join('\n');
  },
};
