// The generic executor: one code path for every `status.runnable === 'generated'` operation.
// It calls `sdk.<facade>.<method>(...argsInParameterOrder)` (or the `WithProof` variant) with the
// arguments the codecs produced; there is no per-operation code here.

/** Resolves `identities.balance`, `decisionProposals.multipleChoice.get` or `wallet.signMessage`. */
export function resolveMethod(sdk, client, sdkPath) {
  const [head, ...rest] = sdkPath.split('.');
  let target = head === 'wallet' ? sdk.wallet : client?.[head];
  for (const part of rest.slice(0, -1)) target = target?.[part];
  const name = rest[rest.length - 1];
  if (!target || typeof target[name] !== 'function') throw new Error(`The SDK has no method ${sdkPath}`);
  return { target, name };
}

export function sdkPathFor(operation, withProof) {
  return withProof && operation.proof?.supported ? operation.proof.sdkPath : operation.sdkPath;
}

export async function runGenerated({ sdk, client, operation, args, withProof }) {
  const { target, name } = resolveMethod(sdk, client, sdkPathFor(operation, withProof));
  return target[name](...args);
}

export function needsNetwork(operation) {
  return operation.safety?.network !== 'none';
}
