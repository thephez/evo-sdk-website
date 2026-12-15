import { describe, expect, it } from 'vitest';
import { buildFields, humanize, initialValues, jsonSkeleton, kindOf, leafFields, legacyAliases, valuesFromFixture } from '../../src/lib/schema.js';

const root = {
  type: 'object',
  'x-parameterOrder': ['query', 'network'],
  required: ['query'],
  properties: {
    network: { type: 'string', format: 'network' },
    query: { $ref: '#/$defs/Query' },
  },
  $defs: {
    Query: {
      type: 'object',
      required: ['dataContractId', 'status'],
      properties: {
        dataContractId: { type: 'string', format: 'identifier', description: 'The contract.' },
        status: { enum: ['ACTIVE', 'CLOSED'] },
        limit: { type: 'number' },
        ascending: { type: 'boolean' },
        ids: { type: 'array', items: { type: 'string', format: 'identifier' } },
        where: { type: 'array', items: { $ref: '#/$defs/Clause' } },
        signer: { type: 'object', 'x-sdkClass': 'IdentitySigner' },
        self: { $ref: '#/$defs/Query' },
      },
    },
    Clause: { 'x-tsType': 'any' },
  },
};

describe('buildFields', () => {
  const fields = buildFields(root, [{ name: 'dataContractId', label: 'Data Contract ID', placeholder: 'GWRS…', help: 'legacy help' }, { name: 'count', sdk_property: 'query.limit', label: 'Count' }]);
  const byPath = Object.fromEntries(leafFields(fields).map((field) => [field.path, field]));

  it('follows SDK parameter order and nests objects by dotted path', () => {
    expect(fields.map((field) => field.path)).toEqual(['query', 'network']);
    expect(fields[0].kind).toBe('group');
    expect(Object.keys(byPath)).toEqual(['query.dataContractId', 'query.status', 'query.limit', 'query.ascending', 'query.ids', 'query.where', 'query.signer', 'query.self', 'network']);
  });

  it('chooses one control kind per property', () => {
    expect(byPath['query.dataContractId'].kind).toBe('string');
    expect(byPath['query.status'].kind).toBe('enum');
    expect(byPath['query.limit'].kind).toBe('number');
    expect(byPath['query.ascending'].kind).toBe('tristate');
    expect(byPath['query.ids'].kind).toBe('list');
    expect(byPath['query.where'].kind).toBe('json');
    expect(byPath['query.signer'].kind).toBe('opaque');
    expect(byPath['query.self'].kind).toBe('json'); // recursion stops at a JSON control
    expect(byPath.network.kind).toBe('enum');
    expect(byPath.network.options.map((option) => option.value)).toEqual(['testnet', 'mainnet']);
  });

  it('uses legacy inputs as label and placeholder hints only', () => {
    expect(byPath['query.dataContractId']).toMatchObject({ label: 'Data Contract ID', placeholder: 'GWRS…', description: 'The contract.', required: true });
    expect(byPath['query.limit'].label).toBe('Count'); // via sdk_property
    expect(byPath['query.status'].label).toBe('Status');
  });

  it('starts empty, with network fields following the selected network', () => {
    const values = initialValues(fields, { network: 'mainnet' });
    expect(values.network).toBe('mainnet');
    expect(values['query.limit']).toBe('');
  });

  it('maps a legacy-keyed fixture onto paths and reports what does not fit', () => {
    const { values, unmatched } = valuesFromFixture(fields, { dataContractId: 'abc', count: 5, ids: ['a', 'b'], where: [['x', '==', 1]], orderAscending: true });
    expect(values).toEqual({ 'query.dataContractId': 'abc', 'query.limit': '5', 'query.ids': 'a\nb', 'query.where': JSON.stringify([['x', '==', 1]], null, 2) });
    expect(unmatched).toEqual(['orderAscending']);
  });
});

describe('legacy aliases', () => {
  it('pairs by position when plain parameters were renamed', () => {
    const schema = { type: 'object', required: ['contractId', 'type'], 'x-parameterOrder': ['contractId', 'type'], properties: { contractId: { type: 'string', format: 'identifier' }, type: { type: 'string' } } };
    const legacy = [{ name: 'dataContractId', label: 'Data Contract ID' }, { name: 'documentTypeName', label: 'Document Type' }];
    const fields = buildFields(schema, legacy);
    expect(fields.map((field) => field.label)).toEqual(['Data Contract ID', 'Document Type']);
    expect([...legacyAliases(fields, legacy).keys()]).toEqual(['contractId', 'type']);
    expect(valuesFromFixture(fields, { dataContractId: 'c', documentTypeName: 'domain' })).toEqual({ values: { contractId: 'c', type: 'domain' }, unmatched: [] });
  });

  it('turns a plain string into a select when the old form knew the options', () => {
    const schema = { type: 'object', required: ['network'], properties: { network: { type: 'string' } } };
    const [field] = buildFields(schema, [{ name: 'network', type: 'select', options: [{ value: 'testnet', label: 'Testnet' }, 'mainnet'] }]);
    expect(field.kind).toBe('enum');
    expect(field.options).toEqual([{ value: 'testnet', label: 'Testnet' }, { value: 'mainnet', label: 'mainnet' }]);
  });
});

describe('helpers', () => {
  it('marks secrets by format or name', () => {
    const fields = buildFields({ type: 'object', properties: { privateKeyWif: { type: 'string' }, mnemonic: { type: 'string' }, key: { type: 'string', format: 'secret' }, label: { type: 'string' } } });
    expect(fields.map((field) => field.secret)).toEqual([true, true, true, false]);
  });
  it('kindOf falls back to JSON for unions of objects and untyped values', () => {
    expect(kindOf({ anyOf: [{ type: 'object', properties: { a: { const: 1 } } }, { type: 'string' }] }, {})).toBe('json');
    expect(kindOf({ anyOf: [{ type: 'number' }, { type: 'string', format: 'bigint' }] }, {})).toBe('numeric');
    expect(kindOf({ 'x-tsType': 'unknown' }, {})).toBe('json');
    expect(kindOf({ type: 'object', properties: { a: {} }, 'x-widget': 'json' }, {})).toBe('json');
  });
  it('humanizes property names and sketches JSON placeholders', () => {
    expect(humanize('identityId')).toBe('Identity ID');
    expect(humanize('startAtMs')).toBe('Start at ms');
    expect(jsonSkeleton({ anyOf: [{ type: 'object', required: ['type'], properties: { type: { const: 'all' }, extra: { type: 'number' } } }] }, {})).toEqual({ type: 'all' });
  });
});
