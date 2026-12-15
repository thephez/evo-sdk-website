import { describe, expect, it } from 'vitest';
import {
  InputError, Placeholder, bytesToHex, coerce, decodeBytes, decodeResult, encodeInputs, formatJson, hexToBytes, jsLiteral,
  splitProofResult, toPositional,
} from '../../src/lib/codecs.js';
import { buildFields, initialValues } from '../../src/lib/schema.js';

const schemaOf = (properties, required = Object.keys(properties), extra = {}) => ({
  type: 'object', properties, required, 'x-parameterOrder': Object.keys(properties), ...extra,
});

function encode(schema, values, options) {
  const fields = buildFields(schema);
  const named = encodeInputs(fields, { ...initialValues(fields), ...values }, schema, options);
  return { named, args: toPositional(fields, named), fields };
}

describe('bytes', () => {
  it('round-trips hex', () => {
    expect(bytesToHex(hexToBytes('00ff10'))).toBe('00ff10');
    expect(Array.from(hexToBytes('0xAB'))).toEqual([0xab]);
    expect(() => hexToBytes('abc')).toThrow();
  });
  it('accepts hex or base64, preferring hex when ambiguous', () => {
    expect(Array.from(decodeBytes('deadbeef'))).toEqual([0xde, 0xad, 0xbe, 0xef]);
    expect(Array.from(decodeBytes('AQID'))).toEqual([1, 2, 3]);
    expect(() => decodeBytes('not bytes!')).toThrow();
  });
});

describe('form values -> SDK arguments', () => {
  it('passes identifiers as trimmed strings and converts bigint and bytes', () => {
    const schema = schemaOf({
      identityId: { type: 'string', format: 'identifier' },
      startIndex: { type: 'string', format: 'bigint' },
      nullifier: { type: 'string', format: 'bytes' },
      count: { type: 'number' },
    });
    const { args } = encode(schema, { identityId: '  5DbLw  ', startIndex: '18446744073709551615', nullifier: '00ff', count: '5' });
    expect(args[0]).toBe('5DbLw');
    expect(args[1]).toBe(18446744073709551615n);
    expect(args[2]).toBeInstanceOf(Uint8Array);
    expect(Array.from(args[2])).toEqual([0, 255]);
    expect(args[3]).toBe(5);
  });

  it('omits empty optionals and trims trailing undefined arguments', () => {
    const schema = schemaOf({ a: { type: 'string' }, b: { type: 'number' }, c: { type: 'string', format: 'identifier' } }, ['a']);
    expect(encode(schema, { a: 'x' }).args).toEqual(['x']);
    expect(encode(schema, { a: 'x', c: 'id' }).args).toEqual(['x', undefined, 'id']);
  });

  it('keeps whitespace in plain strings but treats only the empty string as missing', () => {
    const schema = schemaOf({ passphrase: { type: 'string' } }, []);
    expect(encode(schema, { passphrase: '  ' }).args).toEqual(['  ']);
    expect(encode(schema, { passphrase: '' }).args).toEqual([]);
  });

  it('reports a missing required input with its path', () => {
    const schema = schemaOf({ query: { type: 'object', properties: { identityId: { type: 'string', format: 'identifier' } }, required: ['identityId'] } });
    expect(() => encode(schema, {})).toThrow(InputError);
    try { encode(schema, {}); } catch (error) { expect(error.path).toBe('query.identityId'); }
  });

  it('rejects malformed numbers and integers', () => {
    expect(() => encode(schemaOf({ n: { type: 'number' } }), { n: 'abc' })).toThrow(/expected a number/);
    expect(() => encode(schemaOf({ n: { type: 'string', format: 'bigint' } }), { n: '1.5' })).toThrow(/expected an integer/);
  });

  it('builds nested objects and drops an optional object that was left empty', () => {
    const schema = schemaOf({
      query: {
        type: 'object',
        required: ['dataContractId'],
        properties: {
          dataContractId: { type: 'string', format: 'identifier' },
          limit: { type: 'number' },
          startAt: { type: 'object', required: ['position'], properties: { position: { type: 'number' }, included: { type: 'boolean' } } },
        },
      },
    });
    expect(encode(schema, { 'query.dataContractId': 'abc', 'query.limit': '10' }).args).toEqual([{ dataContractId: 'abc', limit: 10 }]);
    expect(encode(schema, { 'query.dataContractId': 'abc', 'query.startAt.position': '2', 'query.startAt.included': 'false' }).args)
      .toEqual([{ dataContractId: 'abc', startAt: { position: 2, included: false } }]);
    // started but incomplete: the required member is now an error
    expect(() => encode(schema, { 'query.dataContractId': 'abc', 'query.startAt.included': 'true' })).toThrow(/Position is required/);
  });

  it('treats an optional boolean as three-state and a required one as a checkbox', () => {
    const schema = schemaOf({ hardened: { type: 'boolean' }, ascending: { type: 'boolean' } }, ['hardened']);
    expect(encode(schema, {}).args).toEqual([false]);
    expect(encode(schema, { hardened: true, ascending: 'false' }).args).toEqual([true, false]);
    expect(encode(schema, { ascending: 'true' }).args).toEqual([false, true]);
  });

  it('maps enum text back to the declared value type', () => {
    const schema = schemaOf({ status: { enum: [0, 1], 'x-enumNames': ['ACTIVE', 'CLOSED'] }, kind: { enum: ['a', 'b'] } });
    expect(encode(schema, { status: '1', kind: 'b' }).args).toEqual([1, 'b']);
    expect(() => encode(schema, { status: '7', kind: 'b' })).toThrow(/expected one of/);
  });

  it('reads lists from lines, commas or a JSON array and converts each item', () => {
    const schema = schemaOf({ ids: { type: 'array', items: { type: 'string', format: 'identifier' } }, keyIds: { type: 'array', items: { type: 'number' } }, nullifiers: { type: 'array', items: { type: 'string', format: 'bytes' } } });
    const { args } = encode(schema, { ids: 'a\n b \n\nc', keyIds: '[1, 2]', nullifiers: '00, ff' });
    expect(args[0]).toEqual(['a', 'b', 'c']);
    expect(args[1]).toEqual([1, 2]);
    expect(args[2].map((bytes) => Array.from(bytes))).toEqual([[0], [255]]);
  });

  it('parses JSON controls and applies the schema inside them', () => {
    const schema = schemaOf({
      request: { anyOf: [
        { type: 'object', properties: { type: { const: 'all' } }, required: ['type'] },
        { type: 'object', properties: { type: { const: 'specific' }, specificKeyIds: { type: 'array', items: { type: 'number' } } }, required: ['type', 'specificKeyIds'] },
      ] },
      having: { type: 'object', properties: { operator: { enum: ['>=', '<'] }, value: { anyOf: [{ type: 'number' }, { type: 'string', format: 'bigint' }] } }, 'x-widget': 'json' },
      where: { type: 'array', items: { 'x-tsType': 'any' } },
    });
    const { args, fields } = encode(schema, {
      request: '{"type":"specific","specificKeyIds":["0",1]}',
      having: '{"operator":">=","value":"18446744073709551615"}',
      where: '[["a","==",1]]',
    });
    expect(fields.map((field) => field.kind)).toEqual(['json', 'json', 'json']);
    expect(args[0]).toEqual({ type: 'specific', specificKeyIds: [0, 1] });
    expect(args[1]).toEqual({ operator: '>=', value: 18446744073709551615n });
    expect(args[2]).toEqual([['a', '==', 1]]);
    expect(() => encode(schema, { request: '{oops', having: '{}', where: '[]' })).toThrow(/invalid JSON/);
  });

  it('chooses number or BigInt for number | bigint unions by magnitude', () => {
    const schema = schemaOf({ startTimeMs: { anyOf: [{ type: 'number' }, { type: 'string', format: 'bigint' }] } });
    const { args, fields } = encode(schema, { startTimeMs: '1700000000000' });
    expect(fields[0].kind).toBe('numeric');
    expect(args).toEqual([1700000000000]);
    expect(encode(schema, { startTimeMs: '9007199254740993' }).args).toEqual([9007199254740993n]);
  });

  it('resolves $ref definitions', () => {
    const schema = schemaOf({ query: { $ref: '#/$defs/Q' } }, ['query'], { $defs: { Q: { type: 'object', required: [], properties: { limit: { type: 'number' }, kind: { $ref: '#/$defs/K' } } }, K: { enum: ['x', 'y'] } } });
    expect(encode(schema, { 'query.limit': '3', 'query.kind': 'y' }).args).toEqual([{ limit: 3, kind: 'y' }]);
    expect(encode(schema, {}).args).toEqual([{}]);
  });

  it('lenient + redact never throws and never carries a secret', () => {
    const schema = schemaOf({ message: { type: 'string' }, privateKeyWif: { type: 'string' }, count: { type: 'number' } });
    const { args } = encode(schema, { privateKeyWif: 'cSECRETSECRETSECRET', count: 'x' }, { lenient: true, redact: true });
    expect(args.every((arg) => arg instanceof Placeholder)).toBe(true);
    expect(JSON.stringify(args)).not.toContain('cSECRET');
    expect(args.map((arg) => jsLiteral(arg))).toEqual(["'<message>'", "'<privateKeyWif>'", "'<count>'"]);
  });

  it('coerce passes untyped values through', () => {
    expect(coerce({ 'x-tsType': 'unknown' }, { a: 1 })).toEqual({ a: 1 });
    expect(coerce({ type: 'string', format: 'bigint' }, 7)).toBe(7n);
  });
});

describe('SDK results -> JSON', () => {
  class FakeIdentifier { constructor(text) { this.__wbg_ptr = 1; this.text = text; } toJSON() { return this.text; } }
  class GetterOnly { constructor() { this.__wbg_ptr = 2; } get contractId() { return new FakeIdentifier('contract'); } get tokenContractPosition() { return 3; } get broken() { throw new Error('freed'); } free() {} }
  class ThrowingJson { constructor() { this.__wbg_ptr = 3; } toJSON() { throw new Error('no'); } toObject() { return { fallback: 10n }; } }

  it('converts BigInt, bytes and nested containers', () => {
    expect(decodeResult(42367592163887n)).toBe('42367592163887');
    expect(decodeResult(new Uint8Array([0, 255]))).toBe('00ff');
    expect(decodeResult({ a: [1n, new Uint8Array([1])], b: undefined, c: null })).toEqual({ a: ['1', '01'], c: null });
    expect(decodeResult(undefined)).toBeUndefined();
  });

  it('turns Maps into objects, with wasm keys and undefined values kept as null', () => {
    const map = new Map([[new FakeIdentifier('idA'), 5n], ['plain', undefined], [new Uint8Array([171]), true]]);
    expect(decodeResult(map)).toEqual({ idA: '5', plain: null, ab: true });
  });

  it('uses toJSON, then toObject, then prototype getters for wasm objects', () => {
    expect(decodeResult(new FakeIdentifier('abc'))).toBe('abc');
    expect(decodeResult(new ThrowingJson())).toEqual({ fallback: '10' });
    expect(decodeResult(new GetterOnly())).toEqual({ contractId: 'contract', tokenContractPosition: 3 });
  });

  it('survives cycles', () => {
    const loop = { name: 'x' };
    loop.self = loop;
    expect(decodeResult(loop)).toEqual({ name: 'x', self: '[Circular]' });
  });

  it('splits a WithProof response into data, metadata and proof', () => {
    class ProofMetadataResponse {
      constructor() { this.__wbg_ptr = 9; }
      get data() { return new Map([['k', 1n]]); }
      get metadata() { return { height: 10n }; }
      get proof() { return { grovedbProof: new Uint8Array([1, 2]) }; }
    }
    expect(splitProofResult(new ProofMetadataResponse())).toEqual({ data: { k: '1' }, metadata: { height: '10' }, proof: { grovedbProof: '0102' }, hasProof: true });
    expect(splitProofResult(5n)).toEqual({ data: '5', hasProof: false });
    expect(splitProofResult(new Map([['data', 1]])).hasProof).toBe(false);
  });

  it('formats JSON for display', () => {
    expect(formatJson({ a: 1 })).toBe('{\n  "a": 1\n}');
    expect(formatJson(undefined)).toBe('undefined');
  });
});

describe('jsLiteral', () => {
  it('renders BigInt, bytes and nested structures as source', () => {
    const uses = {};
    expect(jsLiteral(10n)).toBe('10n');
    expect(jsLiteral(new Uint8Array([0, 255]), 0, uses)).toBe("hex('00ff')");
    expect(uses.hex).toBe(true);
    expect(jsLiteral({ limit: 3, 'odd-key': [1, 'a'], skip: undefined })).toBe('{\n  limit: 3,\n  "odd-key": [1, "a"],\n}');
    expect(jsLiteral([])).toBe('[]');
  });
});
