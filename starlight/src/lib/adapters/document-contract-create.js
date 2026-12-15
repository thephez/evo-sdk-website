// contracts.publish: build a DataContract owned by the session identity (next identity nonce),
// apply the optional contract config, sign with a CRITICAL/HIGH authentication key, broadcast.
// Inputs: documentSchemas (JSON), tokens (JSON, optional), config flags (optional booleans).
import { jsLiteral } from '../codecs.js';
import { authenticationContext, authenticationPreamble } from './shared.js';
import { CONTRACT_SECURITY_LEVELS, SDK_IMPORT } from './shared-document.js';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The legacy form's config: setConfig only when a flag differs from the platform default. */
export function contractConfig(inputs) {
  const config = {
    canBeDeleted: inputs.canBeDeleted === true,
    readonly: inputs.readonly === true,
    keepsHistory: inputs.keepsHistory === true,
    documentsKeepHistoryContractDefault: inputs.documentsKeepHistoryContractDefault === true,
    documentsMutableContractDefault: inputs.documentsMutableContractDefault !== false,
    documentsCanBeDeletedContractDefault: inputs.documentsCanBeDeletedContractDefault !== false,
  };
  const custom = config.canBeDeleted || config.readonly || config.keepsHistory || config.documentsKeepHistoryContractDefault
    || !config.documentsMutableContractDefault || !config.documentsCanBeDeletedContractDefault;
  return custom ? config : null;
}

export default {
  confirm({ inputs }) {
    const config = contractConfig(inputs);
    return [
      { label: 'Document types', value: isObject(inputs.documentSchemas) ? Object.keys(inputs.documentSchemas).join(', ') : '(none)' },
      { label: 'Document schemas', value: JSON.stringify(inputs.documentSchemas) },
      ...(isObject(inputs.tokens) && Object.keys(inputs.tokens).length ? [{ label: 'Tokens', value: JSON.stringify(inputs.tokens) }] : []),
      { label: 'Contract config', value: config ? JSON.stringify(config) : 'platform defaults' },
      { label: 'Effect', value: 'Publishes a new data contract owned by the sender identity and pays its registration fee.' },
    ];
  },

  async run({ sdk, client, inputs, signer }) {
    if (!isObject(inputs.documentSchemas) || !Object.keys(inputs.documentSchemas).length) throw new Error('Document schemas must be a JSON object with at least one document type');
    if (inputs.tokens !== undefined && !isObject(inputs.tokens)) throw new Error('Tokens must be a JSON object');
    const context = await authenticationContext({ sdk, client, signer }, CONTRACT_SECURITY_LEVELS);
    const nonce = await client.identities.nonce(signer.identityId);
    const tokens = inputs.tokens && Object.keys(inputs.tokens).length ? inputs.tokens : undefined;
    const dataContract = new sdk.DataContract({
      ownerId: signer.identityId, identityNonce: (nonce || 0n) + 1n, schemas: inputs.documentSchemas, tokens, fullValidation: false,
    });
    const config = contractConfig(inputs);
    if (config) dataContract.setConfig(config);
    const published = await client.contracts.publish({ dataContract, identityKey: context.identityKey, signer: context.signer });
    return {
      status: 'broadcast and confirmed',
      contractId: (published?.id || dataContract.id).toString(),
      ownerId: signer.identityId,
      version: published?.version ?? 1,
      documentTypes: Object.keys(inputs.documentSchemas),
    };
  },

  code({ inputs, network, signer }) {
    const config = contractConfig(inputs);
    return [
      SDK_IMPORT.replace('EvoSDK, ', 'DataContract, EvoSDK, '),
      '',
      ...authenticationPreamble(network, jsLiteral(signer.identityId), CONTRACT_SECURITY_LEVELS),
      '',
      'const identityNonce = ((await sdk.identities.nonce(identity.id)) ?? 0n) + 1n;',
      'const dataContract = new DataContract({',
      '  ownerId: identity.id,',
      '  identityNonce,',
      `  schemas: ${jsLiteral(inputs.documentSchemas, 1)},`,
      ...(isObject(inputs.tokens) && Object.keys(inputs.tokens).length ? [`  tokens: ${jsLiteral(inputs.tokens, 1)},`] : []),
      '  fullValidation: false,',
      '});',
      ...(config ? [`dataContract.setConfig(${jsLiteral(config, 0)});`] : []),
      'const published = await sdk.contracts.publish({ dataContract, identityKey, signer });',
    ].join('\n');
  },
};
