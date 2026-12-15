// TypeScript declaration types -> JSON Schema, for the explorer's generated forms.
//
// The SDK's inputs are wasm-bindgen types: `*Like` unions (Identifier | Uint8Array | string),
// bigint, Uint8Array and opaque classes. Generic converters cannot express those, so this maps
// them to plain JSON types plus a `format` the explorer's codecs understand:
//   identifier  base58 (or hex) string -> passed through as string (the SDK accepts IdentifierLike)
//   bigint      decimal string -> BigInt
//   bytes       hex or base64 string -> Uint8Array
// Opaque classes (ClassDeclaration) become { "x-sdkClass": Name } and are reported, because a form
// cannot construct them: those operations need an adapter.

const LIKE_FORMATS = {
  IdentifierLike: 'identifier', ProTxHashLike: 'protxhash', PublicKeyHashLike: 'hex', PlatformAddressLike: 'platform-address',
  NetworkLike: 'network',
};
const MAX_DEPTH = 6;

export function schemaForParameters(parameters, types, ts) {
  const ctx = { types, ts, defs: {}, opaque: new Set(), stack: [] };
  const properties = {};
  const required = [];
  for (const parameter of parameters) {
    const schema = convertTypeString(parameter.type, ctx, 0);
    if (parameter.description) schema.description = parameter.description;
    properties[parameter.name] = schema;
    if (!parameter.optional && !/\|\s*undefined\s*$/.test(parameter.type)) required.push(parameter.name);
  }
  const schema = { type: 'object', properties, required, additionalProperties: false, 'x-parameterOrder': parameters.map((p) => p.name) };
  if (Object.keys(ctx.defs).length) schema.$defs = ctx.defs;
  return { schema, opaque: [...ctx.opaque].sort() };
}

function convertTypeString(text, ctx, depth) {
  const source = ctx.ts.createSourceFile('t.ts', `type T = ${text};`, ctx.ts.ScriptTarget.Latest, true);
  const alias = source.statements[0];
  if (!alias || !ctx.ts.isTypeAliasDeclaration(alias)) return { 'x-tsType': text };
  return convertNode(alias.type, ctx, depth);
}

function convertNode(node, ctx, depth) {
  const { ts } = ctx;
  const K = ts.SyntaxKind;
  switch (node.kind) {
    case K.StringKeyword: return { type: 'string' };
    case K.NumberKeyword: return { type: 'number' };
    case K.BooleanKeyword: return { type: 'boolean' };
    case K.BigIntKeyword: return { type: 'string', format: 'bigint', pattern: '^-?[0-9]+$' };
    case K.AnyKeyword: case K.UnknownKeyword: case K.ObjectKeyword: return { 'x-tsType': node.getText() };
    case K.ParenthesizedType: return convertNode(node.type, ctx, depth);
    case K.ArrayType: return { type: 'array', items: convertNode(node.elementType, ctx, depth) };
    case K.LiteralType: {
      const literal = node.literal;
      if (ts.isStringLiteral(literal)) return { const: literal.text };
      if (ts.isNumericLiteral(literal)) return { const: Number(literal.text) };
      if (literal.kind === K.TrueKeyword) return { const: true };
      if (literal.kind === K.FalseKeyword) return { const: false };
      return { 'x-tsType': node.getText() };
    }
    case K.TypeLiteral: return objectFromMembers(node.members, ctx, depth);
    case K.UnionType: return convertUnion(node, ctx, depth);
    case K.TypeReference: return convertReference(node, ctx, depth);
    default: return { 'x-tsType': node.getText() };
  }
}

function convertUnion(node, ctx, depth) {
  const { ts } = ctx;
  const K = ts.SyntaxKind;
  const members = node.types.filter((t) => t.kind !== K.UndefinedKeyword && !(t.kind === K.LiteralType && t.literal.kind === K.NullKeyword));
  if (members.length === 1) return convertNode(members[0], ctx, depth);
  const converted = members.map((member) => convertNode(member, ctx, depth));
  if (converted.every((schema) => 'const' in schema)) return { enum: converted.map((schema) => schema.const) };
  // `Class | Uint8Array | string` style unions: the string form is the one a form can supply.
  const names = members.map((member) => member.getText());
  if (names.includes('string') && names.some((name) => name === 'Uint8Array' || /^[A-Z]/.test(name))) {
    return { type: 'string', 'x-tsType': node.getText() };
  }
  return { anyOf: converted };
}

function convertReference(node, ctx, depth) {
  const { ts, types } = ctx;
  const name = node.typeName.getText().replace(/^wasm\./, '');
  const args = node.typeArguments || [];
  if (name === 'Uint8Array') return { type: 'string', format: 'bytes' };
  if (name === 'Array' || name === 'ReadonlyArray') return { type: 'array', items: args[0] ? convertNode(args[0], ctx, depth) : {} };
  if (name === 'Promise' && args[0]) return convertNode(args[0], ctx, depth);
  if (name === 'Partial' && args[0]) { const inner = convertNode(args[0], ctx, depth); return inner.$ref ? { ...ctx.defs[inner.$ref.split('/').pop()], required: [] } : { ...inner, required: [] }; }
  if (name === 'Record' || name === 'Map') return { type: 'object', additionalProperties: args[1] ? convertNode(args[1], ctx, depth) : {} };
  if (LIKE_FORMATS[name]) return { type: 'string', format: LIKE_FORMATS[name] };
  const arrayLike = /^(.*Like)Array$/.exec(name);
  if (arrayLike && LIKE_FORMATS[arrayLike[1]]) return { type: 'array', items: { type: 'string', format: LIKE_FORMATS[arrayLike[1]] } };

  const declared = types[name];
  if (!declared) return { 'x-tsType': node.getText() };
  if (declared.kind === 'ClassDeclaration') { ctx.opaque.add(name); return { type: 'object', 'x-sdkClass': name }; }
  if (declared.kind === 'EnumDeclaration') return enumFromDeclaration(declared.declaration, name, ts);
  if (ctx.defs[name] || ctx.stack.includes(name)) return { $ref: `#/$defs/${name}` };
  if (depth >= MAX_DEPTH) return { 'x-tsType': name };
  ctx.stack.push(name);
  let schema;
  if (declared.kind === 'InterfaceDeclaration') {
    schema = { type: 'object', properties: {}, required: [], 'x-tsType': name };
    for (const property of declared.properties || []) {
      const child = convertTypeString(property.type, ctx, depth + 1);
      if (property.description) child.description = property.description;
      schema.properties[property.name] = child;
      if (!property.optional) schema.required.push(property.name);
    }
  } else {
    const match = /=\s*([\s\S]*?);?\s*$/.exec(declared.declaration);
    schema = match ? { ...convertTypeString(match[1], ctx, depth + 1) } : { 'x-tsType': name };
    if (!schema['x-tsType']) schema['x-tsType'] = name;
  }
  ctx.stack.pop();
  ctx.defs[name] = schema;
  return { $ref: `#/$defs/${name}` };
}

function objectFromMembers(members, ctx, depth) {
  const schema = { type: 'object', properties: {}, required: [] };
  for (const member of members) {
    if (!ctx.ts.isPropertySignature(member) || !member.type) continue;
    const key = member.name.getText().replace(/^['"]|['"]$/g, '');
    schema.properties[key] = convertNode(member.type, ctx, depth + 1);
    if (!member.questionToken) schema.required.push(key);
  }
  return schema;
}

function enumFromDeclaration(declaration, name, ts) {
  const source = ts.createSourceFile('e.ts', declaration.replace(/^export\s+/, ''), ts.ScriptTarget.Latest, true);
  const node = source.statements.find((statement) => ts.isEnumDeclaration(statement));
  if (!node) return { 'x-tsType': name };
  const names = node.members.map((member) => member.name.getText());
  const values = node.members.map((member, index) => (member.initializer && ts.isNumericLiteral(member.initializer) ? Number(member.initializer.text) : member.initializer && ts.isStringLiteral(member.initializer) ? member.initializer.text : index));
  return { enum: values, 'x-enumNames': names, 'x-tsType': name };
}
