// identities.updateKeyLimits: raise the budget and/or extend the expiry of one budget-limited key.
// Signed by a MASTER key, or a CRITICAL authentication key without limits or contract bounds
// (the session WIF). Inputs: keyId, addBudget (optional), expiresAt (optional; one is required).
import { jsLiteral } from '../codecs.js';
import { signingContext, signingPreamble } from './shared.js';
import { unsigned32 } from './shared-identity.js';

function isoDate(ms) {
  try { return new Date(Number(ms)).toISOString(); } catch { return 'out of range'; }
}

function limits(inputs) {
  const keyId = unsigned32(inputs.keyId, 'Key ID');
  if (inputs.addBudget !== undefined && inputs.addBudget <= 0n) throw new Error('Added budget must be greater than zero');
  if (inputs.expiresAt !== undefined && inputs.expiresAt <= 0n) throw new Error('New expiry must be greater than zero');
  if (inputs.addBudget === undefined && inputs.expiresAt === undefined) throw new Error('Provide an added budget or a new expiry');
  return { keyId, addBudget: inputs.addBudget, expiresAt: inputs.expiresAt };
}

export default {
  confirm({ inputs }) {
    return [
      { label: 'Key ID', value: String(inputs.keyId) },
      { label: 'Budget added', value: inputs.addBudget === undefined ? 'none' : `${inputs.addBudget} credits` },
      { label: 'New expiry', value: inputs.expiresAt === undefined ? 'unchanged' : `${inputs.expiresAt} ms since 1970 (${isoDate(inputs.expiresAt)})` },
    ];
  },

  async run({ sdk, client, inputs, signer }) {
    const options = limits(inputs);
    const context = await signingContext({ sdk, client, signer });
    const key = await client.identities.updateKeyLimits({ ...options, identity: context.identity, signer: context.signer });
    return key;
  },

  code({ inputs, network, signer }) {
    return [
      "import { EvoSDK, IdentitySigner } from '@dashevo/evo-sdk';",
      '',
      ...signingPreamble(network, jsLiteral(signer.identityId)),
      '',
      'const key = await sdk.identities.updateKeyLimits({',
      '  identity,',
      `  keyId: ${jsLiteral(inputs.keyId)},`,
      ...(inputs.addBudget === undefined ? [] : [`  addBudget: ${jsLiteral(inputs.addBudget)},`]),
      ...(inputs.expiresAt === undefined ? [] : [`  expiresAt: ${jsLiteral(inputs.expiresAt)},`]),
      '  signer, // a MASTER key, or a CRITICAL authentication key without limits',
      '});',
    ].join('\n');
  },
};
