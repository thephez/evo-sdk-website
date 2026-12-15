#!/usr/bin/env node
// Explorer test generator: spec fixtures -> Playwright cases.
//
// Choice: the cases are a pure function of the spec (`buildExplorerCases`), and the Playwright
// spec tests/e2e/explorer/generated.spec.mjs calls it at collection time. Nothing is written into
// the test tree, so the tests can never be stale against the spec the site was built from, and
// the generator is unit-tested as a plain function (tests/unit/generate-tests.test.mjs).
// Running this file writes tests/generated/explorer-cases.json (gitignored) for review and prints
// a summary, including how many fixtures do not map onto inputSchema paths.
//
//   node scripts/generate-tests.mjs [--spec src/generated/spec.json] [--out tests/generated/explorer-cases.json]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mapFixture } from '../tests/e2e/support/fixture-mapping.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_SPEC = path.join(ROOT, 'src/generated/spec.json');

export function loadSpec(file = DEFAULT_SPEC) {
  if (!fs.existsSync(file)) throw new Error(`${path.relative(process.cwd(), file)} is missing: run \`yarn spec\` (or \`yarn build\`) first`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/**
 * One case per (operation, testnet fixture) for every runnable operation with fixtures, plus a
 * proof variant when the operation supports proofs.
 */
export function buildExplorerCases(spec, { network = 'testnet' } = {}) {
  const cases = [];
  for (const operation of spec.operations) {
    if (operation.status?.runnable === 'no') continue;
    // Generated cases never sign or broadcast; signing has its own hand-written @signing test.
    if (operation.safety?.signs) continue;
    const fixtures = operation.fixtures?.[network];
    if (!Array.isArray(fixtures) || !fixtures.length) continue;
    fixtures.forEach((fixture, index) => {
      const { inputs, unmapped, mechanical } = mapFixture(operation, fixture);
      const fixme = unmapped.length
        ? `fixture keys do not map to inputSchema: ${unmapped.map((u) => `${u.key} (${u.reason})`).join('; ')}`
        : null;
      for (const proof of operation.proof?.supported ? [false, true] : [false]) {
        cases.push({
          title: `${operation.id} [${network} #${index}]${proof ? ' with proof' : ''}`,
          operationId: operation.id,
          slug: operation.slug,
          kind: operation.kind,
          network,
          fixtureIndex: index,
          proof,
          inputs,
          unmapped,
          mechanical,
          fixme,
          // Reads that need Platform are @live; local wasm operations are @offline.
          tags: ['@explorer', operation.safety?.network === 'none' ? '@offline' : '@live'],
        });
      }
    });
  }
  return cases;
}

export function summarize(cases) {
  const base = cases.filter((c) => !c.proof);
  const ops = (list) => new Set(list.map((c) => c.operationId)).size;
  const valueShapes = {};
  for (const c of base) for (const input of c.inputs) if (input.shape) valueShapes[input.shape] = (valueShapes[input.shape] || 0) + 1;
  return {
    cases: cases.length,
    plainCases: base.length,
    proofCases: cases.length - base.length,
    operations: ops(cases),
    fixtures: base.length,
    fixturesMechanical: base.filter((c) => c.mechanical).length,
    fixturesNeedingAlias: base.filter((c) => !c.unmapped.length && !c.mechanical).length,
    fixturesUnmappable: base.filter((c) => c.unmapped.length).length,
    operationsUnmappable: ops(base.filter((c) => c.unmapped.length)),
    casesFixme: cases.filter((c) => c.fixme).length,
    valueShapes,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i === -1 ? fallback : process.argv[i + 1]; };
  const spec = loadSpec(path.resolve(arg('--spec', DEFAULT_SPEC)));
  const cases = buildExplorerCases(spec);
  const out = path.resolve(arg('--out', path.join(ROOT, 'tests/generated/explorer-cases.json')));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const summary = summarize(cases);
  fs.writeFileSync(out, `${JSON.stringify({ summary, cases }, null, 1)}\n`);
  console.log(`generate-tests: ${JSON.stringify(summary)}`);
  console.log(`wrote ${path.relative(process.cwd(), out)}`);
}
