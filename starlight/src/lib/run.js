// One operation run, independent of the UI: validate and encode the form, then call the SDK
// through the generic executor or the operation's adapter.
import { adapterFor } from './adapters/index.js';
import { encodeInputs, toPositional } from './codecs.js';
import { renderGeneratedCode } from './code-preview.js';
import { needsNetwork, runGenerated } from './execute.js';

export const isWalletOperation = (operation) => operation.sdkPath.startsWith('wallet.');

/**
 * Whether a signing operation signs with the session signer (identity ID + WIF). An operation
 * that has no identity signer (platform-address and asset-lock transitions sign with keys entered
 * as `format: secret` inputs) opts out with `safety.sessionSigner: false`; it stays testnet only
 * and still needs the confirm step.
 */
export const usesSessionSigner = (operation) => Boolean(operation.safety?.signs) && operation.safety.sessionSigner !== false;

/** Strict encode for running. Throws InputError (with the field path) on bad or missing input. */
export function prepareRun(operation, fields, values) {
  const inputs = encodeInputs(fields, values, operation.inputSchema);
  return { inputs, args: toPositional(fields, inputs), adapter: adapterFor(operation) };
}

/** Why this operation may not run right now, or null. Checked before anything is loaded. */
export function refusal(operation, { network, signer }) {
  if (!operation.safety?.signs) return null;
  if (operation.safety.testnetOnly && network !== 'testnet') {
    return 'State transitions are only available on testnet in this explorer. Switch the network to testnet.';
  }
  if (!usesSessionSigner(operation)) return null;
  if (!signer?.identityId?.trim()) return 'Enter the signer identity ID.';
  if (!signer?.privateKeyWif?.trim()) return 'Enter the signer private key (WIF).';
  return null;
}

export function confirmRows(operation, prepared, { network, signer }) {
  const rows = [
    { label: 'Operation', value: `${operation.label} (${operation.sdkPath})` },
    { label: 'Network', value: network },
  ];
  const session = usesSessionSigner(operation) ? { identityId: signer.identityId.trim() } : null;
  if (session) rows.push({ label: 'Sender identity', value: session.identityId });
  return rows.concat(prepared.adapter?.confirm?.({ inputs: prepared.inputs, network, signer: session }) || []);
}

// Approvals are single-use and bound to one prepared run, network and signer identity, so a
// signing operation cannot reach the SDK unless the user accepted the confirm step for exactly it.
const approvals = new WeakMap();

/** Called only when the user accepts the confirm dialog. Returns the token executeRun requires. */
export function grantApproval(prepared, { network, signer }) {
  const approval = Object.freeze({});
  approvals.set(approval, { prepared, network, identityId: signer?.identityId?.trim() ?? '' });
  return approval;
}

export async function executeRun({ operation, prepared, sdk, client, network, withProof, signer, approval }) {
  const blocked = refusal(operation, { network, signer });
  if (blocked) throw new Error(blocked);
  if (operation.safety?.signs) {
    const granted = approval && approvals.get(approval);
    if (granted) approvals.delete(approval);
    if (!granted || granted.prepared !== prepared || granted.network !== network || granted.identityId !== (signer?.identityId?.trim() ?? '')) {
      throw new Error('This state transition was not confirmed. Nothing was signed or sent.');
    }
  }
  if (prepared.adapter) {
    const session = usesSessionSigner(operation) ? { identityId: signer.identityId.trim(), privateKeyWif: signer.privateKeyWif.trim() } : null;
    return prepared.adapter.run({ sdk, client, inputs: prepared.inputs, network, signer: session, withProof: Boolean(withProof && operation.proof?.supported) });
  }
  return runGenerated({ sdk, client, operation, args: prepared.args, withProof });
}

/** Code preview from the current form values. Never throws; never contains a secret. */
export function previewCode(operation, fields, values, { network, withProof, signerIdentityId }) {
  const inputs = encodeInputs(fields, values, operation.inputSchema, { lenient: true, redact: true });
  const adapter = adapterFor(operation);
  if (adapter) return adapter.code({ inputs, network, signer: { identityId: signerIdentityId?.trim() || '<identityId>' }, withProof: Boolean(withProof && operation.proof?.supported) });
  return renderGeneratedCode({ operation, args: toPositional(fields, inputs), network, withProof });
}

export { needsNetwork };
