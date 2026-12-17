import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PROOF_CAPABLE } from '../../public/src/definitions-data.js';
import {
  executeQueryOperation, getQueryOperation, queryOperations, resolveQueryMethod,
} from '../../public/src/queries/registry.js';

vi.mock('../../public/src/sdk-types.js', () => import('@dashevo/evo-sdk'));

const definitions = JSON.parse(fs.readFileSync(new URL('../../public/api-definitions.json', import.meta.url), 'utf8'));
const catalog = JSON.parse(fs.readFileSync(new URL('../../public/sdk-operation-catalog.json', import.meta.url), 'utf8'));
const dpnsContractId = 'GWRSAVFMjXx8HpQFaNJMqBV7MBgMK4br5UESsB4S31Ec';

let callEvo;

beforeAll(async () => {
  vi.stubGlobal('document', { getElementById: () => null, querySelectorAll: () => [] });
  ({ callEvo } = await import('../../public/src/operations.js'));
});

afterAll(() => vi.unstubAllGlobals());

function inputsFor(key) {
  for (const category of Object.values(definitions.queries)) {
    if (category.queries?.[key]) return category.queries[key].inputs;
  }
  throw new Error(`No query definition for ${key}`);
}

function callLikeForm(client, key, values, useProof = false) {
  const inputs = inputsFor(key);
  return callEvo(client, 'queries', key, inputs, inputs.map(input => values[input.name]), useProof);
}

function mockClient(path) {
  const fn = vi.fn(async () => 'result');
  const client = {};
  const parts = path.split('.');
  const method = parts.pop();
  let node = client;
  for (const part of parts) node = (node[part] = {});
  node[method] = fn;
  return { client, fn };
}

describe('query registry', () => {
  it('resolves every registered query through the operation index', () => {
    for (const key of Object.keys(queryOperations)) {
      const { sdkMethod } = catalog.operations.find(operation => operation.key === key);
      expect(resolveQueryMethod(key, false)).toBe(sdkMethod);
      expect(resolveQueryMethod(key, true)).toBe(PROOF_CAPABLE.has(key) ? `${sdkMethod}WithProof` : sdkMethod);
    }
  });

  it('leaves unregistered operations to the switch', async () => {
    expect(getQueryOperation('getIdentity')).toBeNull();
    expect(getQueryOperation('toString')).toBeNull();
    await expect(executeQueryOperation('getIdentity', {}, {}, false)).resolves.toEqual({ handled: false, result: undefined });
  });

  it('fails clearly when the SDK build lacks the method', async () => {
    await expect(executeQueryOperation('getContestedResources', {}, { group: {} }, false))
      .rejects.toThrow('SDK method group.contestedResources is not available');
  });
});

describe('getContestedResources index bounds', () => {
  const base = { documentTypeName: 'domain', dataContractId: dpnsContractId, indexName: 'parentNameAndLabel', limit: 10, orderAscending: true };
  const expectedBase = { dataContractId: dpnsContractId, documentTypeName: 'domain', indexName: 'parentNameAndLabel', limit: 10, orderAscending: true };

  it.each([
    ['a start bound', { startIndexValues: ['dash'] }, { startIndexValues: ['dash'] }],
    ['an end bound', { endIndexValues: ['dash'] }, { endIndexValues: ['dash'] }],
    ['both bounds', { startIndexValues: ['dash'], endIndexValues: [] }, { startIndexValues: ['dash'], endIndexValues: [] }],
    ['bounds with a start-at cursor', { startIndexValues: ['dash'], startAtValue: 'alice' }, { startIndexValues: ['dash'], startAtValue: 'alice' }],
  ])('passes %s to group.contestedResources', async (_, values, expected) => {
    const { client, fn } = mockClient('group.contestedResources');
    await expect(callLikeForm(client, 'getContestedResources', { ...base, ...values })).resolves.toBe('result');
    expect(fn).toHaveBeenCalledExactlyOnceWith({ ...expectedBase, ...expected });
  });

  it('passes bounds to the proof variant', async () => {
    const { client, fn } = mockClient('group.contestedResourcesWithProof');
    await callLikeForm(client, 'getContestedResources', { ...base, startIndexValues: ['dash'], endIndexValues: ['z'] }, true);
    expect(fn).toHaveBeenCalledExactlyOnceWith({ ...expectedBase, startIndexValues: ['dash'], endIndexValues: ['z'] });
  });

  it('omits unset bounds instead of sending undefined', async () => {
    const { client, fn } = mockClient('group.contestedResources');
    await callLikeForm(client, 'getContestedResources', { ...base, startIndexValues: null, endIndexValues: '' });
    const [query] = fn.mock.calls[0];
    expect(Object.keys(query)).not.toContain('startIndexValues');
    expect(Object.keys(query)).not.toContain('endIndexValues');
    expect(Object.values(query)).not.toContain(undefined);
  });

  it('parses bounds given as JSON text (extra args, playground)', async () => {
    const { client, fn } = mockClient('group.contestedResources');
    await callEvo(client, 'queries', 'getContestedResources', [], [], false, { ...base, startIndexValues: '["dash"]' });
    expect(fn.mock.calls[0][0].startIndexValues).toEqual(['dash']);
  });

  it.each([
    [{ startIndexValues: 'dash' }, 'Start index values must be a JSON array'],
    [{ startIndexValues: { parent: 'dash' } }, 'Start index values must be a JSON array'],
    [{ endIndexValues: 5 }, 'End index values must be a JSON array'],
  ])('rejects non-array bounds %j before calling the SDK', async (values, error) => {
    const { client, fn } = mockClient('group.contestedResources');
    await expect(callLikeForm(client, 'getContestedResources', { ...base, ...values })).rejects.toThrow(error);
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('getDecisionProposalPollId', () => {
  const proposalId = 'EtVXH6bwz4ChrkAzo6VoQsUdGruLYkVuL2iPB4em91vW';

  it('calls decisionProposals.pollId with the proposal ID', async () => {
    const { client, fn } = mockClient('decisionProposals.pollId');
    await expect(callLikeForm(client, 'getDecisionProposalPollId', { proposalId })).resolves.toBe('result');
    expect(fn).toHaveBeenCalledExactlyOnceWith(proposalId);
  });

  it('has no proof variant, so the proof toggle stays hidden and unused', async () => {
    expect(PROOF_CAPABLE.has('getDecisionProposalPollId')).toBe(false);
    const { client, fn } = mockClient('decisionProposals.pollId');
    await callLikeForm(client, 'getDecisionProposalPollId', { proposalId }, true);
    expect(fn).toHaveBeenCalledExactlyOnceWith(proposalId);
  });
});
