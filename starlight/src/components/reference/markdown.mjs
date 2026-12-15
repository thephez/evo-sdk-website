// Markdown renderings of the spec for /llms.txt, /llms-full.txt and /AI_REFERENCE.md. Pure: takes
// the spec plus a `url(path)` that turns a site-relative path into an absolute URL.
import { exampleFor, groupByCategory, coverageTotals, stripWasm } from './helpers.mjs';

const cell = (text) => String(text ?? '').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
const kindLabel = { query: 'Query', wallet: 'Wallet helper', utility: 'Utility', transition: 'State transition' };

function statusLine(op) {
  const parts = [kindLabel[op.kind] ?? op.kind];
  parts.push(op.status.runnable === 'no' ? `documentation only${op.status.reason ? ` (${op.status.reason})` : ''}` : `runnable (${op.status.runnable})`);
  if (op.status.tested) parts.push('tested');
  if (op.proof?.supported) parts.push(`proof variant: \`${op.proof.sdkPath}\``);
  if (op.safety?.signs) parts.push('signs a state transition with your keys');
  if (op.safety?.testnetOnly) parts.push('testnet only');
  return parts.join('; ');
}

/** One operation as a Markdown section (heading level 3). */
export function operationMarkdown(op, url, typeUrl = () => undefined) {
  const lines = [];
  lines.push(`### ${op.label}`, '');
  if (op.summary) lines.push(op.summary, '');
  lines.push(`- Page: ${url(`${op.slug}/`)}`);
  lines.push(`- Operation id: \`${op.id}\`; SDK method: \`${op.sdkPath}\``);
  lines.push(`- Status: ${statusLine(op)}`, '');
  lines.push('```ts', op.signature, '```', '');
  const rows = op.parameters.flatMap((p) => [
    [`${p.rest ? '...' : ''}${p.name}`, p.type, p.optional, p.description],
    ...(p.properties ?? []).map((q) => [`${p.name}.${q.name}`, q.type, q.optional, q.description]),
  ]);
  if (rows.length) {
    lines.push('| Parameter | Type | Required | Description |', '| --- | --- | --- | --- |');
    for (const [name, type, optional, description] of rows) {
      lines.push(`| \`${cell(name)}\` | \`${cell(type)}\` | ${optional ? 'no' : 'yes'} | ${cell(description)} |`);
    }
    lines.push('');
  }
  lines.push(`Returns: \`${op.returnType}\``, '');
  const refs = [...new Set([
    ...op.references,
    ...op.parameters.flatMap((p) => [...(p.references ?? []), ...(p.properties ?? []).flatMap((q) => q.references ?? [])]),
  ].map(stripWasm))].sort();
  const linked = refs.map((name) => (typeUrl(name) ? `[${name}](${typeUrl(name)})` : `\`${name}\``));
  if (linked.length) lines.push(`Types: ${linked.join(', ')}`, '');
  const example = exampleFor(op);
  lines.push('```js', example.code, '```', '');
  return lines.join('\n');
}

function header(spec) {
  const totals = coverageTotals(spec.coverage);
  return [
    `SDK: \`${spec.sdk.name}@${spec.sdk.version}\`. ${spec.operations.length} operations (${spec.counts.byKind.query} queries, ${spec.counts.byKind.wallet} wallet helpers, ${spec.counts.byKind.transition} state transitions).`,
    `Coverage of the ${totals.total} public SDK methods: ${totals.documented} documented, ${totals.runnable} runnable in the browser, ${totals.tested} tested.`,
  ].join(' ');
}

/** llms.txt: title, summary, then link lists (https://llmstxt.org). */
export function llmsIndex(spec, url) {
  const lines = [
    '# Dash Platform Evo JS SDK',
    '',
    `> Runnable reference for \`${spec.sdk.name}\`, the JavaScript SDK for Dash Platform: identities, data contracts, documents, tokens, DPNS names, voting and wallet helpers.`,
    '',
    header(spec),
    '',
    'Install with `npm install @dashevo/evo-sdk`; create a client with `new EvoSDK({ network: \'testnet\' })` and `await sdk.connect()`.',
    '',
    '## Machine-readable',
    '',
    `- [Full reference as Markdown](${url('llms-full.txt')}): every operation with signature, parameters, return type and example`,
    `- [Operation spec JSON](${url('spec/evo-sdk-operations.v1.json')}): schemaVersion ${spec.schemaVersion}; operations, JSON Schema inputs, coverage and type declarations`,
    `- [Type reference](${url('types/')}): every exported SDK class, interface, type alias and enum`,
    `- [Coverage](${url('reference/coverage/')}): documented / runnable / tested per SDK method`,
    '',
    '## Guides',
    '',
    `- [Getting started](${url('guides/getting-started/')}): install, connect, first query, first state transition`,
    '',
  ];
  for (const category of groupByCategory(spec.operations)) {
    lines.push(`## ${category.title}`, '');
    for (const group of category.groups) {
      for (const op of group.ops) {
        lines.push(`- [${op.label}](${url(`${op.slug}/`)}): ${op.summary ? `${op.summary.replace(/\s+/g, ' ')} ` : ''}\`${op.sdkPath}\``);
      }
    }
    lines.push('');
  }
  return lines.join('\n');
}

/** llms-full.txt: the whole operation reference in one Markdown file. */
export function llmsFull(spec, url, typeUrl) {
  const lines = [
    '# Dash Platform Evo JS SDK: full reference',
    '',
    header(spec),
    '',
    `Generated from the operation spec (${url('spec/evo-sdk-operations.v1.json')}, schemaVersion ${spec.schemaVersion}). Type declarations: ${url('types/')}.`,
    '',
    '## Setup',
    '',
    '```js',
    "import { EvoSDK, IdentitySigner } from '@dashevo/evo-sdk';",
    "const sdk = new EvoSDK({ network: 'testnet' }); // or 'mainnet'",
    'await sdk.connect();',
    '',
    '// State transitions take the identity, a key and a signer holding its private key:',
    'const identity = await sdk.identities.fetch(identityId);',
    'const identityKey = identity.getPublicKeyById(keyId);',
    'const signer = new IdentitySigner();',
    'signer.addKeyFromWif(privateKeyWif);',
    '```',
    '',
    'Package-level helpers (`wallet.*`) need no client: `import { wallet } from \'@dashevo/evo-sdk\'`.',
    '',
  ];
  for (const category of groupByCategory(spec.operations)) {
    lines.push(`## ${category.title}`, '');
    for (const group of category.groups) for (const op of group.ops) lines.push(operationMarkdown(op, url, typeUrl));
  }
  return lines.join('\n');
}
