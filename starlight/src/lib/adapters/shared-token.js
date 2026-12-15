// Token state transitions share one shape: the token (contract id + position), the acting
// identity (always the session signer), a few per-operation inputs, an optional public note, and
// the CRITICAL authentication key that signs. `tokenAdapter(row)` turns one table row from
// token-transitions.js into a full adapter ({ confirm, run, code }).
//
// A row:
//   method     sdk.tokens.<method>
//   signerAs   the option that receives the session identity (identityId, senderId, ...)
//   inputs     [{ name, kind, label, unit? }] in call order. `name` is both the form path and the
//              SDK option. kind: id | optionalId | amount (u64 > 0) | credits (u64) |
//              nullableCredits (blank -> null) | choice (already validated by the form's enum)
//   note       false when the SDK option object has no publicNote
//   effect     what happens, in plain words, for the confirm dialog
//   build      optional ({ sdk, inputs }) -> { options, rows, code[], imports[] } for inputs that
//              become an SDK class (tokenConfigUpdate); called with sdk = null for the preview
import { Placeholder, jsLiteral } from '../codecs.js';
import { authenticationContext, authenticationPreamble } from './shared.js';

// A batch that contains a token transition must be signed at CRITICAL (rs-dpp batch transition).
export const TOKEN_KEY_LEVELS = ['CRITICAL'];
const U64_MAX = 0xffffffffffffffffn;
const MAX_TOKEN_POSITION = 65535;

const blank = (value) => value === undefined || value === null || value === '';

export function toIdentifier(sdk, value, label) {
  if (blank(value)) throw new Error(`${label} is required`);
  try {
    return sdk.Identifier.fromBase58(String(value).trim());
  } catch {
    throw new Error(`Invalid ${label}: expected a base58 identifier`);
  }
}

export function toU64(value, label, { positive = false } = {}) {
  if (blank(value)) throw new Error(`${label} is required`);
  let number;
  try { number = BigInt(value); } catch { throw new Error(`${label} must be an unsigned 64-bit integer`); }
  if (number < 0n || number > U64_MAX) throw new Error(`${label} must be an unsigned 64-bit integer`);
  if (positive && number === 0n) throw new Error(`${label} must be greater than zero`);
  return number;
}

export function toTokenPosition(value) {
  if (!Number.isInteger(value) || value < 0 || value > MAX_TOKEN_POSITION) {
    throw new Error(`Token position must be an integer between 0 and ${MAX_TOKEN_POSITION}`);
  }
  return value;
}

/** One declared input -> its SDK option value (undefined = leave the option out). */
function convert(sdk, input, value) {
  switch (input.kind) {
    case 'id': return toIdentifier(sdk, value, input.label);
    case 'optionalId': return blank(value) ? undefined : toIdentifier(sdk, value, input.label);
    case 'amount': return toU64(value, input.label, { positive: true });
    case 'credits': return toU64(value, input.label);
    case 'nullableCredits': return blank(value) ? null : toU64(value, input.label);
    case 'choice':
      if (blank(value)) throw new Error(`${input.label} is required`);
      return value;
    default: throw new Error(`Unknown token input kind: ${input.kind}`);
  }
}

/** The options object for sdk.tokens.<method>, without identityKey and signer. Throws on bad input. */
export function tokenOptions(row, { sdk, inputs, signer }) {
  const options = {
    dataContractId: toIdentifier(sdk, inputs.dataContractId, 'Data contract ID'),
    tokenPosition: toTokenPosition(inputs.tokenPosition),
    [row.signerAs]: toIdentifier(sdk, signer?.identityId, 'Signer identity ID'),
  };
  for (const input of row.inputs || []) {
    const value = convert(sdk, input, inputs[input.name]);
    if (value !== undefined) options[input.name] = value;
  }
  if (row.build) Object.assign(options, row.build({ sdk, inputs }).options);
  if (row.note !== false && !blank(inputs.publicNote)) options.publicNote = inputs.publicNote;
  return options;
}

const shown = (value, unit) => (blank(value) ? '' : `${value}${unit ? ` ${unit}` : ''}`);

function sourceFor(input, value) {
  if (value instanceof Placeholder) return jsLiteral(value);
  if (input.kind === 'id' || input.kind === 'optionalId') return `Identifier.fromBase58(${jsLiteral(value)})`;
  if (input.kind === 'nullableCredits' && blank(value)) return 'null';
  return jsLiteral(value);
}

export function tokenAdapter(row) {
  return {
    confirm({ inputs }) {
      const rows = [
        { label: 'Token contract', value: String(inputs.dataContractId) },
        { label: 'Token position', value: String(inputs.tokenPosition) },
      ];
      for (const input of row.inputs || []) {
        const value = inputs[input.name];
        if (input.kind === 'nullableCredits') rows.push({ label: input.label, value: blank(value) ? 'none (removes the price)' : shown(value, input.unit) });
        else if (!blank(value)) rows.push({ label: input.label, value: shown(value, input.unit) });
      }
      if (row.build) rows.push(...row.build({ sdk: null, inputs }).rows);
      if (row.note !== false && !blank(inputs.publicNote)) rows.push({ label: 'Public note (stored on chain)', value: String(inputs.publicNote) });
      rows.push({ label: 'Effect', value: row.effect });
      return rows;
    },

    async run({ sdk, client, inputs, signer }) {
      // Everything is validated and converted before the key is touched or anything is fetched.
      const options = tokenOptions(row, { sdk, inputs, signer });
      const context = await authenticationContext({ sdk, client, signer }, TOKEN_KEY_LEVELS);
      const result = await client.tokens[row.method]({ ...options, identityKey: context.identityKey, signer: context.signer });
      return { status: 'broadcast and confirmed', operation: `tokens.${row.method}`, result };
    },

    code({ inputs, network, signer }) {
      const built = row.build ? row.build({ sdk: null, inputs }) : { code: [], imports: [] };
      const lines = [
        `  dataContractId: Identifier.fromBase58(${jsLiteral(inputs.dataContractId)}),`,
        `  tokenPosition: ${jsLiteral(inputs.tokenPosition)},`,
        `  ${row.signerAs}: Identifier.fromBase58(${jsLiteral(signer.identityId)}),`,
      ];
      for (const input of row.inputs || []) {
        const value = inputs[input.name];
        if (blank(value) && input.kind !== 'nullableCredits') continue;
        lines.push(`  ${input.name}: ${sourceFor(input, value)},`);
      }
      for (const name of Object.keys(built.options || {})) lines.push(`  ${name},`);
      if (row.note !== false && !blank(inputs.publicNote)) lines.push(`  publicNote: ${jsLiteral(inputs.publicNote)},`);
      const imports = ['EvoSDK', 'Identifier', 'IdentitySigner', 'PrivateKey', ...(built.imports || [])];
      return [
        `import { ${imports.join(', ')} } from '@dashevo/evo-sdk';`,
        '',
        ...authenticationPreamble(network, jsLiteral(signer.identityId), TOKEN_KEY_LEVELS),
        ...(built.code?.length ? ['', ...built.code] : []),
        '',
        `const result = await sdk.tokens.${row.method}({`,
        ...lines,
        '  identityKey,',
        '  signer,',
        '});',
      ].join('\n');
    },
  };
}
