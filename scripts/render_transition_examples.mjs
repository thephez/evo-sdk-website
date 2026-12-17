import fs from 'node:fs';
import { transitionOperations } from '../public/src/transitions/registry.js';

const definitions = JSON.parse(fs.readFileSync(new URL('../public/api-definitions.json', import.meta.url), 'utf8'));
const byKey = new Map();
for (const category of Object.values(definitions.transitions || {})) {
  for (const [key, definition] of Object.entries(category.transitions || {})) byKey.set(key, definition);
}

// renderCode: the form's code preview rendered with placeholder values, used
// as the docs example for transitions without an sdk_example.
// sdkExamples: sdk_example strings derived from call descriptions
// (transitions/call-description.js); they replace a hand-written sdk_example.
const renderCode = {};
const sdkExamples = {};
for (const [key, operation] of Object.entries(transitionOperations)) {
  const definition = byKey.get(key);
  if (!definition) continue;
  const values = Object.fromEntries((definition.inputs || []).map(input => [input.name, `<${input.name}>`]));
  values.ownerId = '<ownerId>';
  values.buyerId = '<buyerId>';
  values.keyId = 0;
  values.privateKeyWif = '<privateKeyWif>';
  renderCode[key] = operation.renderCode(values);
  if (operation.sdkExample) sdkExamples[key] = operation.sdkExample;
}

process.stdout.write(JSON.stringify({ renderCode, sdkExamples }));
