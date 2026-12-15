// THE one place that turns a spec fixture (keyed by the LEGACY form input names from
// ../tests/e2e/fixtures/test-data.js) into explorer controls (`explorer-input-<path>`, where
// <path> is a dot-joined inputSchema property path). Adjust here after integration; the generator,
// the generated tests and the fake-explorer self-test all go through `mapFixture`.
//
// Resolution order for each fixture key:
//   1. ALIASES[operationId][key]       hand-reviewed renames (legacy name -> schema path)
//   2. exact path match                 `identityId` -> `identityId`
//   3. unique leaf-name match           `limit` -> `query.limit` (only if exactly one leaf is named so)
// Anything else is reported in `unmapped` and the generated test becomes a fixme with the reason.
// Steps 2-3 are "mechanical"; a fixture that needs step 1 or has unmapped keys is not.

/**
 * Legacy fixture key -> inputSchema path, per operation. Every entry is a finding: the legacy form
 * named the input differently from the SDK declaration.
 */
export const ALIASES = {
  getIdentity: { id: 'identityId' },
  getIdentityUnproved: { id: 'identityId' },
  getDataContract: { id: 'contractId' },
  getDataContracts: { ids: 'contractIds' },
  getDocument: { dataContractId: 'contractId', documentTypeName: 'type' },
  dpnsConvertToHomographSafe: { name: 'input' },
  // The fixture value is a token id (it is listed under tokenIds elsewhere in test-data.js);
  // the legacy form just called the field "contractId".
  getTokenContractInfo: { contractId: 'tokenId' },
  getGroupInfo: { dataContractId: 'contractId' },
  getGroupInfos: { count: 'query.limit' },
  getGroupActions: { count: 'query.limit' },
};

function deref(schema, root) {
  let node = schema;
  for (let hops = 0; node && node.$ref && hops < 32; hops += 1) {
    const name = node.$ref.replace(/^#\/\$defs\//, '');
    node = root.$defs?.[name];
  }
  return node || {};
}

/**
 * Leaf controls of an inputSchema: plain objects with declared properties are expanded into
 * their properties; everything else (scalars, arrays, unions, opaque objects) is one control.
 * Returns [{ path, schema }] in declaration order.
 */
export function schemaControls(inputSchema) {
  const out = [];
  const walk = (node, prefix, depth) => {
    for (const [key, raw] of Object.entries(node.properties || {})) {
      const schema = deref(raw, inputSchema);
      const path = prefix ? `${prefix}.${key}` : key;
      const expandable = schema.type === 'object' && schema.properties && Object.keys(schema.properties).length && depth < 6;
      if (expandable) walk(schema, path, depth + 1);
      else out.push({ path, schema });
    }
  };
  walk(inputSchema || {}, '', 0);
  return out;
}

const typeOf = (schema) => (Array.isArray(schema.type) ? schema.type[0] : schema.type);

/**
 * How a value is entered into its control. `kind` is what the fill helper does:
 *   checkbox -> setChecked(value); select -> selectOption(value); text -> fill(value).
 * Arrays/objects are entered as JSON text; a fixture that already holds JSON text (the legacy
 * form took `where` as a string) is passed through unchanged and flagged `shape: 'json-text'`.
 */
export function encodeValue(schema, value) {
  const type = typeOf(schema);
  if (type === 'boolean') return { kind: 'checkbox', value: value === true || value === 'true' };
  if (Array.isArray(schema.enum)) return { kind: 'select', value: String(value) };
  if (type === 'array' || type === 'object') {
    if (typeof value === 'string') return { kind: 'text', value, shape: 'json-text' };
    return { kind: 'text', value: JSON.stringify(value) };
  }
  if (value !== null && typeof value === 'object') return { kind: 'text', value: JSON.stringify(value), shape: 'structured-for-scalar' };
  if ((type === 'number' || type === 'integer') && typeof value === 'string') return { kind: 'text', value, shape: 'string-for-number' };
  return { kind: 'text', value: String(value) };
}

/**
 * Map one fixture object for one operation.
 * Returns { inputs: [{ key, path, kind, value, shape?, via }], unmapped: [{ key, reason }], mechanical }.
 */
export function mapFixture(operation, fixture) {
  const controls = schemaControls(operation.inputSchema);
  const byPath = new Map(controls.map((control) => [control.path, control]));
  const aliases = ALIASES[operation.id] || {};
  const inputs = [];
  const unmapped = [];
  for (const [key, value] of Object.entries(fixture)) {
    let path = null;
    let via = null;
    if (aliases[key]) {
      path = aliases[key];
      via = 'alias';
      if (!byPath.has(path)) { unmapped.push({ key, reason: `alias target ${path} is not an inputSchema path` }); continue; }
    } else if (byPath.has(key)) {
      path = key;
      via = 'exact';
    } else {
      const leaf = controls.filter((control) => control.path.split('.').pop() === key);
      if (leaf.length === 1) { path = leaf[0].path; via = 'leaf'; }
      else {
        unmapped.push({ key, reason: leaf.length ? `ambiguous: ${leaf.map((c) => c.path).join(', ')}` : `no inputSchema path named ${key}` });
        continue;
      }
    }
    inputs.push({ key, path, via, ...encodeValue(byPath.get(path).schema, value) });
  }
  return { inputs, unmapped, mechanical: !unmapped.length && inputs.every((input) => input.via !== 'alias') };
}
