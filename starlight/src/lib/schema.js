// Form model: the JSON Schema subset the spec compiler emits -> a tree of field descriptors.
//
// One descriptor per schema property, addressed by a dot-joined path (`query.limit`), which is
// also the suffix of the control's `data-testid`. Anything this renderer cannot express as a
// single plain control (unions of objects, arrays of objects, untyped values) becomes one JSON
// textarea, so every property always has exactly one control.

const SCALAR_TYPES = new Set(['string', 'number', 'boolean']);
const SECRET_NAME = /(private|secret|wif$|wif[A-Z_]|mnemonic|passphrase|xprv|seed$)/i;
const MAX_GROUP_DEPTH = 4;

export function deref(schema, root) {
  let current = schema;
  const seen = new Set();
  while (current && current.$ref) {
    if (seen.has(current.$ref)) return {};
    seen.add(current.$ref);
    const name = current.$ref.split('/').pop();
    current = root?.$defs?.[name];
  }
  return current || {};
}

const isScalar = (schema) => 'const' in schema || Array.isArray(schema.enum) || SCALAR_TYPES.has(schema.type);

/** Which control a (dereferenced) schema gets. */
export function kindOf(schema, root, depth = 0) {
  if (!schema) return 'json';
  if (schema['x-widget'] === 'json') return 'json';
  if ('const' in schema) return 'const';
  if (Array.isArray(schema.enum)) return 'enum';
  if (schema.type === 'boolean') return 'boolean';
  if (schema.type === 'number') return 'number';
  if (schema.type === 'string') return 'string';
  if (schema.type === 'array') return isScalar(deref(schema.items, root)) ? 'list' : 'json';
  if (schema.type === 'object') {
    if (schema['x-sdkClass']) return 'opaque';
    const hasProperties = schema.properties && Object.keys(schema.properties).length > 0;
    return hasProperties && depth < MAX_GROUP_DEPTH ? 'group' : 'json';
  }
  if (Array.isArray(schema.anyOf)) {
    const members = schema.anyOf.map((member) => deref(member, root));
    // number | bigint style unions take one numeric text input; unions of objects fall back to JSON.
    if (members.every((member) => member.type === 'number' || member.format === 'bigint')) return 'numeric';
  }
  return 'json';
}

export function humanize(name) {
  const words = String(name).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().split(/\s+/);
  return words.map((word, index) => {
    if (/^ids?$/i.test(word)) return word.length === 2 ? 'ID' : 'IDs';
    const lower = word.toLowerCase();
    return index === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
  }).join(' ');
}

/**
 * Pairs today's hand-written form inputs with schema paths. The old inputs are flat and often
 * named differently from the SDK parameters (`id` for `identityId`), so match in this order:
 * the input's own `sdk_property` / `sdk_parameter`, the same leaf name, then position when the
 * operation takes only plain positional parameters and the counts agree.
 */
export function legacyAliases(fields, legacyInputs = []) {
  const leaves = leafFields(fields);
  const byPath = new Map(); // field path -> legacy input
  const taken = new Set();
  const pair = (leaf, input) => { byPath.set(leaf.path, input); taken.add(input); };
  for (const input of legacyInputs) {
    const target = input.sdk_property || input.sdk_parameter;
    const leaf = target && leaves.find((candidate) => candidate.path === target);
    if (leaf && !byPath.has(leaf.path)) pair(leaf, input);
  }
  for (const input of legacyInputs) {
    if (taken.has(input)) continue;
    const matches = leaves.filter((candidate) => candidate.name === input.name && !byPath.has(candidate.path));
    if (matches.length === 1) pair(matches[0], input);
  }
  const positional = fields.every((field) => field.kind !== 'group') && fields.length === legacyInputs.length;
  if (positional) fields.forEach((field, index) => { if (!byPath.has(field.path) && !taken.has(legacyInputs[index])) pair(field, legacyInputs[index]); });
  return byPath;
}

function applyHints(fields, legacyInputs) {
  const aliases = legacyAliases(fields, legacyInputs);
  for (const field of leafFields(fields)) {
    const hint = aliases.get(field.path);
    if (!hint) continue;
    field.legacyName = hint.name;
    if (hint.label) field.label = hint.label;
    if (hint.placeholder) field.placeholder = String(hint.placeholder);
    if (!field.description && hint.help) field.description = hint.help;
    if (hint.type === 'textarea') field.multiline = true;
    if (hint.rows && !field.rows) field.rows = hint.rows;
    // The declarations say `string` where the old form knew the allowed values.
    if (field.kind === 'string' && !field.format && hint.type === 'select' && Array.isArray(hint.options) && hint.options.length) {
      field.kind = 'enum';
      field.options = hint.options.map((option) => (option !== null && typeof option === 'object'
        ? { value: option.value, label: String(option.label ?? option.value) }
        : { value: option, label: String(option) }));
    }
  }
}

/** A JSON skeleton for a JSON control's placeholder: literal discriminators and required keys. */
export function jsonSkeleton(schema, root, depth = 0) {
  const s = deref(schema, root);
  if ('const' in s) return s.const;
  if (Array.isArray(s.enum)) return s.enum[0];
  if (Array.isArray(s.anyOf)) return jsonSkeleton(s.anyOf[0], root, depth);
  if (s.type === 'array') return depth > 2 ? [] : [jsonSkeleton(s.items, root, depth + 1)];
  if (s.type === 'object' && s.properties && depth <= 2) {
    const required = new Set(s.required || []);
    return Object.fromEntries(Object.entries(s.properties).filter(([key]) => required.has(key)).map(([key, child]) => [key, jsonSkeleton(child, root, depth + 1)]));
  }
  if (s.type === 'number') return 0;
  if (s.type === 'boolean') return false;
  if (s.type === 'string') return s.format === 'bigint' ? '0' : '';
  return null;
}

function describeField({ name, path, schema: rawSchema, required, root, depth, stack }) {
  const schema = deref(rawSchema, root);
  const refName = rawSchema?.$ref ? rawSchema.$ref.split('/').pop() : null;
  const recursive = refName && stack.includes(refName);
  const kind = recursive ? 'json' : kindOf(schema, root, depth);
  const field = {
    name,
    path,
    kind,
    schema,
    required,
    label: schema.title || humanize(name),
    description: rawSchema?.description || schema.description || '',
    placeholder: schema['x-placeholder'] || '',
    format: schema.format || null,
    secret: schema.format === 'secret' || (schema.type === 'string' && SECRET_NAME.test(name)),
    multiline: schema['x-widget'] === 'textarea',
    rows: schema['x-rows'] || null,
  };
  if (kind === 'enum') {
    field.options = schema.enum.map((value, index) => ({ value, label: String(schema['x-enumNames']?.[index] ?? value) }));
  } else if (kind === 'string' && schema.format === 'network') {
    field.options = ['testnet', 'mainnet'].map((value) => ({ value, label: value }));
    field.kind = 'enum';
    field.followsNetwork = true;
  }
  // An optional boolean has three states (not specified / true / false); only a required one
  // fits a checkbox.
  if (kind === 'boolean' && !required) {
    field.kind = 'tristate';
    field.options = [{ value: 'true', label: 'true' }, { value: 'false', label: 'false' }];
  }
  if (kind === 'json' && !field.placeholder) {
    const skeleton = jsonSkeleton(schema, root);
    if (skeleton !== null && skeleton !== '') field.placeholder = JSON.stringify(skeleton);
  }
  if (kind === 'list') field.itemSchema = deref(schema.items, root);
  if (kind === 'group') {
    const requiredNames = new Set(schema.required || []);
    const nextStack = refName ? [...stack, refName] : stack;
    field.children = Object.entries(schema.properties).map(([childName, childSchema]) => describeField({
      name: childName,
      path: `${path}.${childName}`,
      schema: childSchema,
      required: requiredNames.has(childName),
      root,
      depth: depth + 1,
      stack: nextStack,
    }));
  }
  return field;
}

/** Top-level fields of an operation's `inputSchema`, in SDK parameter order. */
export function buildFields(inputSchema, legacyInputs = []) {
  if (!inputSchema?.properties) return [];
  const order = inputSchema['x-parameterOrder'] || Object.keys(inputSchema.properties);
  const requiredNames = new Set(inputSchema.required || []);
  const fields = order.filter((name) => inputSchema.properties[name]).map((name) => describeField({
    name,
    path: name,
    schema: inputSchema.properties[name],
    required: requiredNames.has(name),
    root: inputSchema,
    depth: 0,
    stack: [],
  }));
  applyHints(fields, legacyInputs);
  return fields;
}

/** Depth-first list of the fields that own a control (groups are containers, not controls). */
export function leafFields(fields) {
  return fields.flatMap((field) => (field.kind === 'group' ? leafFields(field.children) : [field]));
}

export function initialValues(fields, { network } = {}) {
  const values = {};
  for (const field of leafFields(fields)) {
    if (field.kind === 'boolean') values[field.path] = false;
    else if (field.followsNetwork && network) values[field.path] = network;
    else values[field.path] = '';
  }
  return values;
}

/**
 * Fixtures are keyed by the old flat input names. Map one onto form paths: exact path, then the
 * field paired with that legacy input, then a unique leaf of the same name. Returns what did not
 * map so callers can report shape mismatches instead of silently dropping values.
 */
export function valuesFromFixture(fields, fixture) {
  const leaves = leafFields(fields);
  const values = {};
  const unmatched = [];
  for (const [key, raw] of Object.entries(fixture || {})) {
    let candidates = leaves.filter((leaf) => leaf.path === key);
    if (!candidates.length) candidates = leaves.filter((leaf) => leaf.legacyName === key);
    if (!candidates.length) candidates = leaves.filter((leaf) => leaf.name === key);
    if (candidates.length !== 1) { unmatched.push(key); continue; }
    const leaf = candidates[0];
    if (leaf.kind === 'boolean') values[leaf.path] = raw === true || raw === 'true';
    else if (typeof raw === 'string') values[leaf.path] = raw;
    else if (leaf.kind === 'list' && Array.isArray(raw)) values[leaf.path] = raw.join('\n');
    else if (raw !== null && typeof raw === 'object') values[leaf.path] = JSON.stringify(raw, null, 2);
    else values[leaf.path] = String(raw);
  }
  return { values, unmatched };
}
