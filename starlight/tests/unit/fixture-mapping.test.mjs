import { describe, expect, it } from 'vitest';
import { ALIASES, encodeValue, mapFixture, schemaControls } from '../e2e/support/fixture-mapping.mjs';

const op = (id, inputSchema) => ({ id, inputSchema });
const querySchema = {
  type: 'object',
  properties: { query: { $ref: '#/$defs/Q' }, flag: { type: 'boolean' } },
  $defs: {
    Q: { type: 'object', properties: { identityId: { type: 'string' }, limit: { type: 'number' }, where: { type: 'array' }, start: { $ref: '#/$defs/S' } } },
    S: { type: 'object', properties: { limit: { type: 'number' }, included: { type: 'boolean' } } },
  },
};

describe('fixture mapping', () => {
  it('expands $ref objects into dot-joined leaf controls', () => {
    expect(schemaControls(querySchema).map((c) => c.path)).toEqual(['query.identityId', 'query.limit', 'query.where', 'query.start.limit', 'query.start.included', 'flag']);
  });

  it('maps exact paths and unique leaf names, and flags ambiguity and unknown keys', () => {
    const result = mapFixture(op('x', querySchema), { identityId: 'abc', included: true, limit: 5, flag: 'true', nope: 1 });
    expect(result.inputs).toEqual([
      { key: 'identityId', path: 'query.identityId', via: 'leaf', kind: 'text', value: 'abc' },
      { key: 'included', path: 'query.start.included', via: 'leaf', kind: 'checkbox', value: true },
      { key: 'flag', path: 'flag', via: 'exact', kind: 'checkbox', value: true },
    ]);
    expect(result.unmapped.map((u) => u.key)).toEqual(['limit', 'nope']);
    expect(result.unmapped[0].reason).toMatch(/ambiguous: query.limit, query.start.limit/);
    expect(result.mechanical).toBe(false);
  });

  it('applies aliases first and marks the fixture as not mechanical', () => {
    const schema = { type: 'object', properties: { identityId: { type: 'string' } } };
    const result = mapFixture(op('getIdentity', schema), { id: 'abc' });
    expect(ALIASES.getIdentity.id).toBe('identityId');
    expect(result).toEqual({ inputs: [{ key: 'id', path: 'identityId', via: 'alias', kind: 'text', value: 'abc' }], unmapped: [], mechanical: false });
  });

  it('encodes values per control kind', () => {
    expect(encodeValue({ type: 'array' }, ['a', 'b'])).toEqual({ kind: 'text', value: '["a","b"]' });
    expect(encodeValue({ type: 'array' }, '[["a","==","b"]]')).toEqual({ kind: 'text', value: '[["a","==","b"]]', shape: 'json-text' });
    expect(encodeValue({ type: 'number' }, 10)).toEqual({ kind: 'text', value: '10' });
    expect(encodeValue({ type: 'string', enum: ['a', 'b'] }, 'b')).toEqual({ kind: 'select', value: 'b' });
    expect(encodeValue({ type: 'boolean' }, false)).toEqual({ kind: 'checkbox', value: false });
  });
});
