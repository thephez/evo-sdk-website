// Contract moderation: the twelve contracts.* moderation transitions, from one config table
// (as ../../../../public/src/transitions/moderation-operations.js does). The session signer is
// the acting identity (owner or seated moderator) and must sign with an enabled CRITICAL
// AUTHENTICATION key (TRANSITION_AUTH_REQUIREMENTS: MODERATION_AUTH).
import { authenticationContext } from './shared.js';
import { literal, parseReason, requireValue } from './shared-governance.js';

const target = ['identityId'];
const documentType = ['documentTypeName'];
const targetDocument = ['documentTypeName', 'documentId'];

/** inputs: required plain inputs; reason: required | optional | reasonDocument; effect: confirm text. */
export const MODERATION_METHODS = {
  banUser: { inputs: target, reason: 'required', effect: 'Bans the target identity on this contract. An active suspension is removed.' },
  unbanUser: { inputs: target, effect: "Lifts the target identity's ban on this contract." },
  suspendUser: { inputs: target, reason: 'required', until: true, effect: 'Suspends the target identity on this contract until the time below.' },
  unsuspendUser: { inputs: target, effect: "Ends the target identity's suspension on this contract." },
  warnUser: { inputs: target, reason: 'required', effect: 'Records a warning against the target identity on this contract.' },
  clearUserWarnings: { inputs: target, effect: "Clears every warning recorded against the target identity on this contract." },
  moderatorDeleteDocument: { inputs: targetDocument, reason: 'optional', effect: 'Deletes the document as a moderator. It can be restored within one week only if a removal record is kept.' },
  moderatorDeleteSettledDocument: { inputs: targetDocument, reason: 'reasonDocument', effect: 'Proposes a team action to delete a document past its moderator deletion window; this counts as the first approval. Settled team deletions are permanent.' },
  moderatorApproveTeamAction: { inputs: ['actionId'], effect: 'Approves the open team action. If this is the final required approval, the action executes.' },
  moderatorRestoreDocument: { inputs: documentType, snapshot: true, effect: 'Restores the document from its pre-deletion snapshot.' },
  moderatorChangeDocumentFields: { inputs: targetDocument, reason: 'optional', fields: true, effect: 'Overwrites the moderator-reserved fields below on the document.' },
  claimFees: { pot: true, effect: 'Claims the selected fee pot of this contract for the current epoch (once per epoch).' },
};

const LABELS = { identityId: 'Target identity', documentTypeName: 'Document type', documentId: 'Document', actionId: 'Team action' };
const INPUT_NAMES = { identityId: 'Target identity ID', documentTypeName: 'Document type', documentId: 'Document ID', actionId: 'Team action ID' };

/** Validates and shapes the SDK options except identity and signer. Throws before anything is signed. */
export function moderationOptions(method, inputs) {
  const config = MODERATION_METHODS[method];
  const options = { contractId: requireValue(inputs.contractId, 'Data contract ID') };
  for (const name of config.inputs || []) options[name] = requireValue(inputs[name], INPUT_NAMES[name]);
  if (config.reason && (config.reason !== 'optional' || inputs.reason !== undefined)) {
    if (inputs.reason === undefined) throw new Error('Moderation reason is required');
    options.reason = parseReason(inputs.reason, config.reason === 'reasonDocument');
  }
  if (config.until) {
    if (typeof inputs.until !== 'bigint' || inputs.until <= 0n) throw new Error('Suspension end time must be a positive epoch-millisecond time');
    options.until = inputs.until;
  }
  if (config.fields) {
    const { fields } = inputs;
    if (!fields || typeof fields !== 'object' || Array.isArray(fields) || !Object.keys(fields).length) throw new Error('Document fields must be a non-empty JSON object');
    options.fields = fields;
  }
  if (config.pot && !['owner', 'moderators'].includes(inputs.pot)) throw new Error('Select the owner or moderators fee pot');
  if (config.pot) options.pot = inputs.pot;
  if (config.snapshot) requireValue(inputs.documentSnapshot, 'Document snapshot');
  return options;
}

function untilText(until) {
  if (typeof until !== 'bigint') return String(until);
  const date = new Date(Number(until));
  return Number.isNaN(date.getTime()) ? `${until} ms` : `${until} ms (${date.toISOString()})`;
}

function moderationAdapter(method) {
  const config = MODERATION_METHODS[method];
  return {
    confirm({ inputs }) {
      const rows = [
        { label: 'Signing key', value: "The session signer's CRITICAL authentication key (acting owner or moderator)" },
        { label: 'Data contract', value: String(inputs.contractId) },
      ];
      for (const name of config.inputs || []) rows.push({ label: LABELS[name], value: String(inputs[name]) });
      if (config.until) rows.push({ label: 'Suspended until', value: untilText(inputs.until) });
      if (config.reason && inputs.reason !== undefined) rows.push({ label: 'Reason', value: JSON.stringify(inputs.reason) });
      if (config.fields) rows.push({ label: 'New field values', value: JSON.stringify(inputs.fields) });
      if (config.snapshot) rows.push({ label: 'Snapshot', value: `${String(inputs.documentSnapshot ?? '').length} base64 characters` });
      if (config.pot) rows.push({ label: 'Fee pot', value: String(inputs.pot) });
      rows.push({ label: 'Effect', value: config.effect });
      return rows;
    },

    async run({ sdk, client, inputs, signer }) {
      const options = moderationOptions(method, inputs);
      const context = await authenticationContext({ sdk, client, signer }, ['CRITICAL']);
      if (config.snapshot) {
        const contract = await client.contracts.fetch(options.contractId);
        if (!contract) throw new Error(`Data contract not found: ${options.contractId}`);
        try {
          options.document = sdk.Document.fromBase64(String(inputs.documentSnapshot).trim(), contract, options.documentTypeName, client.version());
        } catch (error) {
          throw new Error(`Invalid document snapshot: ${error?.message || error}`);
        }
      }
      const result = await client.contracts[method]({ ...options, identity: context.identity, signer: context.signer });
      return { status: 'broadcast and confirmed', method: `contracts.${method}`, result };
    },

    code({ inputs, network, signer }) {
      const lines = [
        `import { EvoSDK, ${config.snapshot ? 'Document, ' : ''}IdentitySigner } from '@dashevo/evo-sdk';`,
        '',
        `const sdk = new EvoSDK({ network: '${network}', trusted: true, proofs: true });`,
        'await sdk.connect();',
        '',
        `const identity = await sdk.identities.fetch(${literal(signer.identityId)}); // the acting owner or moderator`,
        "if (!identity) throw new Error('Identity not found');",
        'const signer = new IdentitySigner();',
        'signer.addKeyFromWif(privateKeyWif); // its CRITICAL authentication key: keep it out of source control',
      ];
      if (config.snapshot) {
        lines.push(
          `const contract = await sdk.contracts.fetch(${literal(inputs.contractId)});`,
          `const document = Document.fromBase64(${literal(inputs.documentSnapshot)}, contract, ${literal(inputs.documentTypeName)}, sdk.version());`,
        );
      }
      lines.push('', `const result = await sdk.contracts.${method}({`, '  identity,', `  contractId: ${literal(inputs.contractId)},`);
      for (const name of config.inputs || []) lines.push(`  ${name}: ${literal(inputs[name])},`);
      if (config.reason && inputs.reason !== undefined) lines.push(`  reason: ${literal(inputs.reason, 1)},`);
      if (config.until) lines.push(`  until: ${literal(inputs.until)},`);
      if (config.fields) lines.push(`  fields: ${literal(inputs.fields, 1)},`);
      if (config.snapshot) lines.push('  document,');
      if (config.pot) lines.push(`  pot: ${literal(inputs.pot)},`);
      lines.push('  signer,', '});');
      return lines.join('\n');
    },
  };
}

export const adapters = Object.fromEntries(Object.keys(MODERATION_METHODS).map((method) => [method, moderationAdapter(method)]));
