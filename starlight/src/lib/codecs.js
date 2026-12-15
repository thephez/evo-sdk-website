// Codecs between the three shapes an operation's data takes:
//   form values (strings and booleans keyed by path)  ->  SDK call arguments
//   SDK results (BigInt, Uint8Array, Map, wasm class instances)  ->  displayable JSON
//   SDK call arguments  ->  JavaScript source for the code preview
import { deref } from './schema.js';

/** Stands in for a value the code preview must not or cannot show (a secret, a missing input). */
export class Placeholder {
  constructor(name) { this.name = name; }
}

export class InputError extends Error {
  constructor(path, message) {
    super(message);
    this.name = 'InputError';
    this.path = path;
  }
}

const isBlank = (value) => value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

// ---------------------------------------------------------------------------------------------
// bytes

export function hexToBytes(hex) {
  const clean = String(hex).trim().replace(/^0x/i, '');
  if (clean.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(clean)) throw new Error('expected an even number of hexadecimal characters');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function bytesToHex(bytes) {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

/** Hex (optionally 0x-prefixed) or base64. Input valid as both is read as hex. */
export function decodeBytes(value) {
  const raw = String(value).trim();
  if (/^0x/i.test(raw) || (raw.length % 2 === 0 && /^[0-9a-f]+$/i.test(raw))) return hexToBytes(raw);
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
    try { return Uint8Array.from(atob(raw), (char) => char.charCodeAt(0)); } catch { /* fall through */ }
  }
  throw new Error('expected hex or base64');
}

// ---------------------------------------------------------------------------------------------
// form values -> SDK arguments

function toBigInt(value) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Error('expected an integer');
    return BigInt(value);
  }
  const text = String(value).trim().replace(/n$/, '');
  if (!/^-?\d+$/.test(text)) throw new Error('expected an integer');
  return BigInt(text);
}

function toNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const text = String(value).trim();
  const number = Number(text);
  if (text === '' || !Number.isFinite(number)) throw new Error('expected a number');
  // An integer beyond 2^53 would be silently rounded; refuse it rather than send a different value.
  if (/^-?\d+$/.test(text) && !Number.isSafeInteger(number)) throw new Error('integer is too large for a number field (max 9007199254740991)');
  return number;
}

function toBoolean(value) {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error('expected true or false');
}

/** Picks the union member a JSON value belongs to: literal discriminators first, then by type. */
function pickMember(members, value) {
  const isObject = value !== null && typeof value === 'object' && !Array.isArray(value);
  if (isObject) {
    const byDiscriminator = members.find((member) => {
      // A discriminator is a property limited to literal values: `const`, or an `enum` of literals.
      const literals = Object.entries(member.properties || {}).filter(([, child]) => 'const' in child || Array.isArray(child.enum));
      return literals.length > 0 && literals.every(([key, child]) => ('const' in child ? value[key] === child.const : child.enum.includes(value[key])));
    });
    return byDiscriminator || members.find((member) => member.type === 'object') || null;
  }
  if (Array.isArray(value)) return members.find((member) => member.type === 'array') || null;
  if (typeof value === 'boolean') return members.find((member) => member.type === 'boolean') || null;
  const numeric = members.filter((member) => member.type === 'number' || member.format === 'bigint');
  if (numeric.length && (typeof value === 'number' || typeof value === 'bigint' || /^-?\d+n?$/.test(String(value).trim()))) {
    const bigintMember = numeric.find((member) => member.format === 'bigint');
    const numberMember = numeric.find((member) => member.type === 'number');
    if (typeof value === 'bigint' || /n$/.test(String(value).trim())) return bigintMember || numberMember;
    // Prefer a plain number while it is exact; only larger values need BigInt.
    if (numberMember && Number.isSafeInteger(Number(value))) return numberMember;
    return bigintMember || numberMember;
  }
  if (numeric.length && typeof value === 'string' && /^-?\d*\.\d+$/.test(value.trim())) return numeric.find((member) => member.type === 'number') || null;
  return members.find((member) => member.type === 'string' && !member.format) || members.find((member) => member.type === 'string') || null;
}

/**
 * Schema-directed conversion of one JSON-like value (parsed JSON, or text from a single input)
 * into what the SDK expects. Unknown or untyped schema passes the value through unchanged.
 */
export function coerce(schema, value, root, path = '') {
  const s = deref(schema, root);
  const fail = (error) => { throw error instanceof InputError ? error : new InputError(path, `${path || 'value'}: ${error.message}`); };
  try {
    if (value === undefined || value === null) return value;
    if ('const' in s) return s.const;
    if (Array.isArray(s.enum)) {
      const match = s.enum.find((option) => option === value || String(option) === String(value));
      if (match === undefined) throw new Error(`expected one of ${s.enum.join(', ')}`);
      return match;
    }
    if (s.type === 'string') {
      if (s.format === 'bigint') return toBigInt(value);
      if (s.format === 'bytes') return value instanceof Uint8Array ? value : decodeBytes(value);
      if (typeof value !== 'string') return s.format ? String(value) : value;
      // Identifier-like formats are passed as text (the SDK accepts the *Like string form);
      // surrounding whitespace is never part of one. Plain strings are left exactly as typed.
      return s.format && s.format !== 'secret' ? value.trim() : value;
    }
    if (s.type === 'number') return toNumber(value);
    if (s.type === 'boolean') return toBoolean(value);
    if (s.type === 'array') {
      if (!Array.isArray(value)) throw new Error('expected an array');
      return value.map((item, index) => coerce(s.items, item, root, `${path}[${index}]`));
    }
    if (s.type === 'object') {
      if (typeof value !== 'object' || Array.isArray(value)) throw new Error('expected an object');
      if (s['x-sdkClass']) return value;
      const out = {};
      for (const [key, item] of Object.entries(value)) {
        if (item === undefined) continue;
        const child = s.properties?.[key] ?? (typeof s.additionalProperties === 'object' ? s.additionalProperties : null);
        out[key] = child ? coerce(child, item, root, path ? `${path}.${key}` : key) : item;
      }
      return out;
    }
    if (Array.isArray(s.anyOf)) {
      const member = pickMember(s.anyOf.map((m) => deref(m, root)), value);
      return member ? coerce(member, value, root, path) : value;
    }
    return value;
  } catch (error) {
    return fail(error);
  }
}

function parseList(text, field) {
  const trimmed = text.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed;
    } catch (error) {
      throw new InputError(field.path, `${field.label}: invalid JSON array (${error.message})`);
    }
  }
  return trimmed.split(/[\n,]/).map((item) => item.trim()).filter(Boolean);
}

function encodeLeaf(field, raw, root) {
  if (field.kind === 'const') return field.schema.const;
  if (field.kind === 'boolean') return raw === true || raw === 'true';
  // Optional boolean: '' means "not specified", so the SDK default applies.
  if (field.kind === 'tristate') return raw === true || raw === 'true' ? true : raw === false || raw === 'false' ? false : undefined;
  // Whitespace is data in a plain string (a passphrase, a message): only '' is empty there.
  const plainText = field.kind === 'string' && !field.format && typeof raw === 'string';
  if (plainText ? raw.length === 0 : isBlank(raw)) return undefined;
  if (field.kind === 'list') return coerce(field.schema, parseList(String(raw), field), root, field.path);
  if (field.kind === 'json' || field.kind === 'opaque') {
    let parsed = raw;
    if (typeof raw === 'string') {
      try { parsed = JSON.parse(raw); } catch (error) { throw new InputError(field.path, `${field.label}: invalid JSON (${error.message})`); }
    }
    return coerce(field.schema, parsed, root, field.path);
  }
  return coerce(field.schema, raw, root, field.path);
}

const MISSING = Symbol('missing required input');

function encodeField(field, values, root, options) {
  if (field.kind === 'group') {
    const out = {};
    const missing = [];
    for (const child of field.children) {
      const value = encodeField(child, values, root, options);
      if (value === MISSING) missing.push(child);
      else if (value !== undefined) out[child.name] = value;
    }
    const present = Object.keys(out).length > 0;
    // An optional object that was left entirely empty is omitted, even if it has required
    // members; those only become errors once the object is started or is itself required.
    if (!present && !field.required) return undefined;
    if (missing.length) {
      if (!options.lenient) throw new InputError(missing[0].path, `${missing[0].label} is required`);
      for (const child of missing) out[child.name] = new Placeholder(child.name);
    }
    return out;
  }
  if (options.redact && field.secret) return isBlank(values[field.path]) && !field.required ? undefined : new Placeholder(field.name);
  let value;
  try {
    value = encodeLeaf(field, values[field.path], root);
  } catch (error) {
    if (options.lenient) return new Placeholder(field.name);
    throw error;
  }
  return value === undefined && field.required ? MISSING : value;
}

/**
 * Form values -> named SDK inputs (`{ [parameterName]: value }`). Empty optionals are omitted.
 * `lenient` never throws: a missing or invalid input becomes a Placeholder (for the code preview).
 * `redact` replaces every secret field with a Placeholder.
 */
export function encodeInputs(fields, values, root, options = {}) {
  const named = {};
  for (const field of fields) {
    const value = encodeField(field, values, root, options);
    if (value === MISSING) {
      if (!options.lenient) throw new InputError(field.path, `${field.label} is required`);
      named[field.name] = new Placeholder(field.name);
    } else if (value !== undefined) named[field.name] = value;
  }
  return named;
}

/** Named inputs -> positional arguments in SDK parameter order, without trailing `undefined`s. */
export function toPositional(fields, named) {
  const args = fields.map((field) => named[field.name]);
  while (args.length && args[args.length - 1] === undefined) args.pop();
  return args;
}

// ---------------------------------------------------------------------------------------------
// SDK results -> JSON

const isWasmObject = (value) => value !== null && typeof value === 'object' && '__wbg_ptr' in value;
const WASM_INTERNALS = new Set(['constructor', '__wbg_ptr', '__destroy_into_raw', 'free']);

/** Prototype getters of a wasm-bindgen class: the only generic view of one without toJSON. */
function readGetters(value) {
  const out = {};
  let found = false;
  for (let proto = Object.getPrototypeOf(value); proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(proto))) {
      if (WASM_INTERNALS.has(key) || typeof descriptor.get !== 'function' || key in out) continue;
      try { out[key] = value[key]; found = true; } catch { /* a getter that throws has nothing to show */ }
    }
  }
  return found ? out : null;
}

function mapKey(key, seen) {
  if (typeof key === 'string') return key;
  if (key instanceof Uint8Array) return bytesToHex(key);
  if (isWasmObject(key)) {
    const json = toDisplay(key, seen);
    if (typeof json === 'string') return json;
    if (typeof key.toHex === 'function') { try { return key.toHex(); } catch { /* fall through */ } }
    return JSON.stringify(json);
  }
  return String(key);
}

function toDisplay(value, seen) {
  if (value === undefined || value === null) return value;
  const type = typeof value;
  if (type === 'string' || type === 'boolean') return value;
  if (type === 'number') return Number.isFinite(value) ? value : String(value);
  if (type === 'bigint') return value.toString();
  if (type === 'function' || type === 'symbol') return undefined;
  if (value instanceof Uint8Array) return bytesToHex(value);
  if (ArrayBuffer.isView(value)) return Array.from(value, (item) => toDisplay(item, seen));
  if (value instanceof ArrayBuffer) return bytesToHex(new Uint8Array(value));
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) return { name: value.name, message: value.message };
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  try {
    if (value instanceof Map) {
      const out = {};
      // An undefined value in a result map is meaningful (unknown id): keep the key as null.
      for (const [key, item] of value) out[mapKey(key, seen)] = toDisplay(item, seen) ?? null;
      return out;
    }
    if (value instanceof Set) return Array.from(value, (item) => toDisplay(item, seen));
    if (Array.isArray(value)) return value.map((item) => toDisplay(item, seen) ?? null);
    if (isWasmObject(value)) {
      for (const method of ['toJSON', 'toObject']) {
        if (typeof value[method] !== 'function') continue;
        try { return toDisplay(value[method](), seen); } catch { /* try the next view */ }
      }
      const getters = readGetters(value);
      if (getters) return toDisplay(getters, seen);
      if (value.toString !== Object.prototype.toString) return String(value);
      return `[${value.constructor?.name || 'wasm object'}]`;
    }
    if (typeof value.toJSON === 'function') {
      try { return toDisplay(value.toJSON(), seen); } catch { /* fall through to own properties */ }
    }
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      const converted = toDisplay(item, seen);
      if (converted !== undefined) out[key] = converted;
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/** Any SDK result -> a JSON-safe value (BigInt as decimal string, bytes as hex, Map as object). */
export function decodeResult(value) {
  return toDisplay(value, new Set());
}

/** A `*WithProof` result has `data`, `metadata` and `proof`; anything else is plain data. */
export function splitProofResult(value) {
  const isProofResponse = value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Map)
    && 'data' in value && 'metadata' in value && 'proof' in value;
  if (!isProofResponse) return { data: decodeResult(value), hasProof: false };
  // Read the three parts separately: the wrapper's own toJSON flattens Maps inside `data`.
  return { data: decodeResult(value.data), metadata: decodeResult(value.metadata), proof: decodeResult(value.proof), hasProof: true };
}

export function formatJson(value) {
  if (value === undefined) return 'undefined';
  return JSON.stringify(value, null, 2);
}

// ---------------------------------------------------------------------------------------------
// SDK arguments -> JavaScript source

const IDENTIFIER_KEY = /^[A-Za-z_$][\w$]*$/;

/** JavaScript literal for an encoded argument. `uses.hex` is set when the bytes helper is needed. */
export function jsLiteral(value, indent = 0, uses = {}) {
  const pad = '  '.repeat(indent);
  const inner = '  '.repeat(indent + 1);
  if (value instanceof Placeholder) return `'<${value.name}>'`;
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (typeof value === 'bigint') return `${value}n`;
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Uint8Array) { uses.hex = true; return `hex('${bytesToHex(value)}')`; }
  if (Array.isArray(value)) {
    if (!value.length) return '[]';
    const items = value.map((item) => jsLiteral(item, indent + 1, uses));
    const oneLine = `[${items.join(', ')}]`;
    return oneLine.length <= 72 && !oneLine.includes('\n') ? oneLine : `[\n${items.map((item) => `${inner}${item},`).join('\n')}\n${pad}]`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined);
    if (!entries.length) return '{}';
    const lines = entries.map(([key, item]) => `${inner}${IDENTIFIER_KEY.test(key) ? key : JSON.stringify(key)}: ${jsLiteral(item, indent + 1, uses)},`);
    return `{\n${lines.join('\n')}\n${pad}}`;
  }
  return String(value);
}
