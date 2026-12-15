#!/usr/bin/env node
// Spec compiler: SDK declarations + api-definitions.json + overlay/*.yaml  ->  one operation spec.
//
// Inputs (all reused from the existing site, never copied by hand):
//   ../scripts/extract_sdk_types.mjs   declaration extractor (run against starlight/node_modules)
//   ../public/api-definitions.json     labels, descriptions, legacy form inputs, sdk_example
//   ../tests/e2e/fixtures/test-data.js query fixtures (read without loading any .env)
//   overlay/*.yaml                     what types cannot express (status, widgets, safety flags)
// Outputs:
//   src/generated/spec.json                    full spec for the site build
//   public/spec/evo-sdk-operations.v1.json     the published spec (stable URL)
//   public/sdk/evo-sdk.module.js               the SDK bundle, same origin, exact version
import fs from 'node:fs';
import path from 'node:path';
import { createRequire, registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import YAML from 'yaml';
import { schemaForParameters } from './lib/json-schema.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const REPO = path.resolve(ROOT, '..');
const PACKAGE_ROOT = path.join(ROOT, 'node_modules/@dashevo/evo-sdk');
const API_FILE = path.join(REPO, 'public/api-definitions.json');
const SPEC_SCHEMA_VERSION = 1;

// The repo-level scripts and fixtures resolve `typescript` / `dotenv` from the repo root, which is
// not installed when only starlight/ is. Point them at our own copies; dotenv becomes a no-op so
// no .env file is ever read into the spec.
const localRequire = createRequire(import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'typescript') return { url: pathToFileURL(localRequire.resolve('typescript')).href, shortCircuit: true };
    if (specifier === 'dotenv') return { url: pathToFileURL(path.join(HERE, 'stubs/dotenv.cjs')).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const kebab = (value) => value.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase();

function loadOverlay() {
  const dir = path.join(ROOT, 'overlay');
  const merged = {};
  for (const file of fs.readdirSync(dir).filter((name) => /\.ya?ml$/.test(name)).sort()) {
    const doc = YAML.parse(fs.readFileSync(path.join(dir, file), 'utf8')) || {};
    for (const [id, entry] of Object.entries(doc.operations || {})) {
      if (merged[id]) throw new Error(`overlay: ${id} is defined twice (${file})`);
      merged[id] = { ...entry, overlayFile: `overlay/${file}` };
    }
  }
  return merged;
}

function loadQueryFixtures() {
  const { testData } = localRequire(path.join(REPO, 'tests/e2e/fixtures/test-data.js'));
  const fixtures = {};
  for (const category of Object.values(testData.queryParameters || {})) {
    for (const [id, byNetwork] of Object.entries(category)) {
      if (Array.isArray(byNetwork?.testnet) && byNetwork.testnet.length) fixtures[id] = { testnet: byNetwork.testnet };
    }
  }
  return fixtures;
}

function kindOf(operation, overlay) {
  if (overlay?.kind) return overlay.kind;
  if (operation.group === 'transitions') return 'transition';
  if (operation.sdkMethod.startsWith('wallet.')) return 'wallet';
  return 'query';
}

export async function compileSpec() {
  const { extractTypes } = await import(pathToFileURL(path.join(REPO, 'scripts/extract_sdk_types.mjs')).href);
  const catalog = extractTypes({ apiFile: API_FILE, packageRoot: PACKAGE_ROOT });
  const api = JSON.parse(fs.readFileSync(API_FILE, 'utf8'));
  const overlay = loadOverlay();
  const fixtures = loadQueryFixtures();
  const surfaceMethods = new Set(Object.entries(catalog.surface).flatMap(([ns, entry]) => entry.methods.map((m) => `${ns}.${m}`)));

  const usedOverlay = new Set();
  const operations = catalog.operations.map((operation) => {
    const definition = api[operation.group][operation.category][operation.group][operation.key];
    const extra = overlay[operation.key];
    if (extra) usedOverlay.add(operation.key);
    const kind = kindOf(operation, extra);
    const proofMethod = `${operation.sdkMethod}WithProof`;
    const { schema, opaque } = schemaForParameters(operation.parameters, catalog.types, ts);
    // Runnability is earned (proposal, "Explorer"): a read-only operation runs from the generated
    // form only when its declared inputs convert to plain JSON Schema; anything that signs, or that
    // takes an opaque WASM class, needs a reviewed adapter named in the overlay.
    let runnable = 'no';
    let reason = '';
    if (extra?.adapter) { runnable = 'adapter'; reason = `Reviewed adapter: ${extra.adapter}`; }
    else if (kind === 'transition') reason = 'Signs and broadcasts; needs a reviewed adapter.';
    else if (opaque.length) reason = `Takes SDK classes a form cannot build: ${opaque.join(', ')}.`;
    else if (operation.disabled) reason = String(operation.disabled);
    else runnable = 'generated';
    if (extra?.runnable === false) { runnable = 'no'; reason = extra.reason || reason; }
    return {
      id: operation.key,
      kind,
      group: operation.group,
      category: operation.category,
      categoryLabel: api[operation.group][operation.category].label || operation.category,
      slug: `reference/${kebab(operation.category)}/${kebab(operation.key)}`,
      label: operation.label,
      summary: extra?.summary || operation.description,
      sdkPath: operation.sdkMethod,
      signature: operation.signature,
      parameters: operation.parameters,
      returnType: operation.returnType,
      references: operation.references,
      proof: surfaceMethods.has(proofMethod) ? { supported: true, sdkPath: proofMethod } : { supported: false },
      // An adapter builds the SDK's opaque inputs itself, so its form is declared in the overlay.
      inputSchema: extra?.inputSchema || schema,
      legacyInputs: definition.inputs || [],
      example: definition.sdk_example || '',
      // `tested` means a generated live test runs it: it has a fixture, is runnable, and does not sign.
      status: { documented: true, runnable, reason, tested: Boolean((extra?.fixtures || fixtures[operation.key]) && runnable !== 'no' && kind !== 'transition'), ...(extra?.verified === false ? { verified: false, verificationNote: extra.verificationNote || '' } : {}) },
      safety: { signs: kind === 'transition', network: kind === 'wallet' || extra?.offline ? 'none' : 'required', testnetOnly: kind === 'transition', ...(extra?.safety || {}) },
      // Overlay fixtures win: an adapter's own form may name its inputs differently from the legacy form.
      fixtures: extra?.fixtures || fixtures[operation.key] || null,
      overlay: extra || null,
    };
  });
  for (const id of Object.keys(overlay)) if (!usedOverlay.has(id)) throw new Error(`overlay: ${id} does not match any operation`);

  // Three-tier coverage per public SDK method (replaces the hand-kept pending lists).
  const byMethod = new Map();
  for (const op of operations) {
    for (const sdkPath of [op.sdkPath, op.proof.sdkPath].filter(Boolean)) {
      const entry = byMethod.get(sdkPath) || { operations: [], runnable: false, tested: false };
      entry.operations.push(op.id);
      entry.runnable ||= op.status.runnable !== 'no';
      entry.tested ||= op.status.tested;
      byMethod.set(sdkPath, entry);
    }
  }
  // Reasons for methods with no operation are reused from the existing site's pending list.
  const { PENDING_SDK_METHODS = {} } = await import(pathToFileURL(path.join(REPO, 'public/src/definitions-data.js')).href);
  const coverage = [...surfaceMethods].sort().map((sdkPath) => ({
    sdkPath, documented: byMethod.has(sdkPath), ...(byMethod.get(sdkPath) || { operations: [], runnable: false, tested: false }),
    ...(!byMethod.has(sdkPath) && PENDING_SDK_METHODS[sdkPath] ? { reason: PENDING_SDK_METHODS[sdkPath] } : {}),
  }));

  return {
    schemaVersion: SPEC_SCHEMA_VERSION,
    sdk: { name: catalog.sdk.name, version: catalog.sdk.version, bundle: 'sdk/evo-sdk.module.js' },
    counts: {
      operations: operations.length,
      byKind: operations.reduce((acc, op) => ({ ...acc, [op.kind]: (acc[op.kind] || 0) + 1 }), {}),
      runnable: operations.reduce((acc, op) => ({ ...acc, [op.status.runnable]: (acc[op.status.runnable] || 0) + 1 }), {}),
      surfaceMethods: coverage.length,
      surfaceDocumented: coverage.filter((m) => m.documented).length,
    },
    operations,
    coverage,
    types: catalog.types,
  };
}

function writeIfChanged(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === content) return;
  fs.writeFileSync(file, content);
}

function copySdkBundle() {
  const source = path.join(PACKAGE_ROOT, 'dist/evo-sdk.module.js');
  const target = path.join(ROOT, 'public/sdk/evo-sdk.module.js');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (!fs.existsSync(target) || fs.statSync(target).size !== fs.statSync(source).size) fs.copyFileSync(source, target);
  return fs.statSync(target).size;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const spec = await compileSpec();
  const bundleBytes = copySdkBundle();
  spec.sdk.bundleBytes = bundleBytes;
  writeIfChanged(path.join(ROOT, 'src/generated/spec.json'), `${JSON.stringify(spec, null, 1)}\n`);
  // The published spec drops fields that only the site build needs.
  const published = { ...spec, operations: spec.operations.map(({ overlay, ...rest }) => rest) };
  writeIfChanged(path.join(ROOT, 'public/spec/evo-sdk-operations.v1.json'), `${JSON.stringify(published)}\n`);
  console.log(`spec: ${spec.counts.operations} operations ${JSON.stringify(spec.counts.byKind)}, runnable ${JSON.stringify(spec.counts.runnable)}, `
    + `${spec.counts.surfaceDocumented}/${spec.counts.surfaceMethods} SDK methods documented, SDK ${spec.sdk.version} (${(bundleBytes / 1e6).toFixed(1)} MB)`);
}
