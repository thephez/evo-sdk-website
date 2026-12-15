// Code preview for generated operations, built from the same encoded arguments the executor
// sends (secrets and missing inputs arrive here as Placeholders, never as values).
import { jsLiteral } from './codecs.js';
import { needsNetwork, sdkPathFor } from './execute.js';

export const HEX_HELPER = "const hex = (text) => Uint8Array.from(text.match(/../g) ?? [], (byte) => parseInt(byte, 16));";

export function clientSetup(network, { connect = true } = {}) {
  const lines = [`const sdk = new EvoSDK({ network: '${network}', trusted: true, proofs: true });`];
  if (connect) lines.push('await sdk.connect();');
  return lines;
}

export function callSource(args, uses) {
  if (!args.length) return '()';
  const rendered = args.map((arg) => jsLiteral(arg, 0, uses));
  const oneLine = `(${rendered.join(', ')})`;
  if (!oneLine.includes('\n') && oneLine.length <= 76) return oneLine;
  if (rendered.length === 1) return `(${rendered[0]})`;
  return `(\n${args.map((arg) => `  ${jsLiteral(arg, 1, uses)},`).join('\n')}\n)`;
}

export function renderGeneratedCode({ operation, args, network, withProof }) {
  const sdkPath = sdkPathFor(operation, withProof);
  const uses = {};
  const call = callSource(args, uses);
  const lines = [];
  if (sdkPath.startsWith('wallet.')) {
    lines.push("import { wallet } from '@dashevo/evo-sdk';", '');
    if (uses.hex) lines.push(HEX_HELPER, '');
    lines.push(`const result = await ${sdkPath}${call};`);
  } else {
    lines.push("import { EvoSDK } from '@dashevo/evo-sdk';", '');
    if (uses.hex) lines.push(HEX_HELPER, '');
    lines.push(...clientSetup(network, { connect: needsNetwork(operation) }), '', `const result = await sdk.${sdkPath}${call};`);
  }
  if (withProof && operation.proof?.supported) lines.push('// result.data, result.metadata, result.proof');
  return lines.join('\n');
}
