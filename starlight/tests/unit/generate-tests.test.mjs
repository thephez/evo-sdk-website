import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SPEC, buildExplorerCases, loadSpec, summarize } from '../../scripts/generate-tests.mjs';
import { schemaControls } from '../e2e/support/fixture-mapping.mjs';
import { VECTORS } from '../e2e/support/vectors.mjs';

const idSchema = { type: 'object', properties: { identityId: { type: 'string' } } };
const fakeSpec = {
  operations: [
    { id: 'getA', slug: 'reference/a/get-a', kind: 'query', status: { runnable: 'generated' }, proof: { supported: true }, safety: { network: 'required' }, inputSchema: idSchema, fixtures: { testnet: [{ identityId: 'X' }, { identityId: 'Y' }] } },
    { id: 'getB', slug: 'reference/b/get-b', kind: 'query', status: { runnable: 'adapter' }, proof: { supported: false }, safety: { network: 'required' }, inputSchema: idSchema, fixtures: { testnet: [{ wrong: 'Z' }] } },
    { id: 'walletC', slug: 'reference/w/c', kind: 'wallet', status: { runnable: 'generated' }, proof: { supported: false }, safety: { network: 'none' }, inputSchema: idSchema, fixtures: { testnet: [{ identityId: 'W' }] } },
    { id: 'notRunnable', slug: 'x', kind: 'transition', status: { runnable: 'no' }, proof: { supported: true }, inputSchema: idSchema, fixtures: { testnet: [{ identityId: 'X' }] } },
    { id: 'noFixtures', slug: 'y', kind: 'query', status: { runnable: 'generated' }, proof: { supported: true }, inputSchema: idSchema, fixtures: null },
  ],
};

describe('generate-tests', () => {
  it('produces the expected case list from a spec', () => {
    const cases = buildExplorerCases(fakeSpec);
    expect(cases.map((c) => c.title)).toEqual([
      'getA [testnet #0]', 'getA [testnet #0] with proof', 'getA [testnet #1]', 'getA [testnet #1] with proof',
      'getB [testnet #0]', 'walletC [testnet #0]',
    ]);
    expect(cases[1]).toMatchObject({ slug: 'reference/a/get-a', proof: true, fixme: null, inputs: [{ path: 'identityId', value: 'X' }], tags: ['@explorer', '@live'] });
    expect(cases[4].fixme).toMatch(/wrong \(no inputSchema path named wrong\)/);
    expect(cases[5].tags).toEqual(['@explorer', '@offline']);
    expect(summarize(cases)).toMatchObject({ cases: 6, plainCases: 4, proofCases: 2, operations: 3, fixturesMechanical: 3, fixturesUnmappable: 1, casesFixme: 1 });
  });
});

describe.skipIf(!fs.existsSync(DEFAULT_SPEC))('generate-tests against the compiled spec (needs `yarn spec`)', () => {
  const spec = fs.existsSync(DEFAULT_SPEC) ? loadSpec() : { operations: [] };
  const cases = buildExplorerCases(spec);

  it('covers every runnable operation with fixtures, with a proof variant where supported', () => {
    const eligible = spec.operations.filter((op) => op.status.runnable !== 'no' && !op.safety?.signs && op.fixtures?.testnet?.length);
    const fixtures = eligible.reduce((n, op) => n + op.fixtures.testnet.length, 0);
    const proofFixtures = eligible.filter((op) => op.proof.supported).reduce((n, op) => n + op.fixtures.testnet.length, 0);
    expect(cases).toHaveLength(fixtures + proofFixtures);
    expect(new Set(cases.map((c) => c.title)).size).toBe(cases.length);
    expect(new Set(cases.map((c) => c.operationId))).toEqual(new Set(eligible.map((op) => op.id)));
  });

  it('every mapped input targets a real inputSchema path', () => {
    const byId = new Map(spec.operations.map((op) => [op.id, op]));
    for (const c of cases) {
      const paths = new Set(schemaControls(byId.get(c.operationId).inputSchema).map((x) => x.path));
      for (const input of c.inputs) expect(paths.has(input.path), `${c.title} ${input.path}`).toBe(true);
    }
  });

  it('known-answer vectors target existing operations and inputSchema paths', () => {
    for (const vector of VECTORS) {
      const op = spec.operations.find((o) => o.id === vector.operationId);
      expect(op, vector.operationId).toBeTruthy();
      const paths = new Set(schemaControls(op.inputSchema).map((x) => x.path));
      for (const path of Object.keys(vector.inputs)) expect(paths.has(path), `${vector.id}: ${path}`).toBe(true);
    }
  });
});
