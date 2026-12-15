// Pure helpers for the generated reference (no Astro imports, unit-tested in tests/unit/docs-*.test.mjs).

/** Old docs.html used `<prefix>-<operation id>`, with prefix by kind (see ../scripts/generate_docs.py). */
const LEGACY_PREFIX = { query: 'query', wallet: 'wallet', utility: 'query', transition: 'transition' };

export function legacyFragment(op) {
  return `${LEGACY_PREFIX[op.kind] ?? 'query'}-${op.id}`;
}

/** URL path segment of an operation's category, e.g. `identity` from `reference/identity/get-identity`. */
export function categorySlug(op) {
  return op.slug.split('/')[1];
}

/** `Identity Queries` / `Identity Transitions` -> `Identity`. */
export function categoryTitle(label) {
  return label.replace(/\s+(Queries|Transitions|Helpers)$/i, '').trim();
}

/**
 * Every fragment the old docs.html had, mapped to a site-relative path (no leading slash, trailing
 * slash). Operation fragments go to their page; category fragments (`query-category-identity`) go to
 * the category index; section fragments go to the reference root.
 */
export function buildRedirectMap(operations) {
  const map = {
    overview: 'reference/',
    queries: 'reference/',
    'state-transitions': 'reference/',
    'wallet-helpers': 'reference/wallet/',
  };
  for (const op of operations) {
    map[legacyFragment(op)] = `${op.slug}/`;
    const prefix = LEGACY_PREFIX[op.kind] ?? 'query';
    map[`${prefix}-category-${op.category}`] ??= `reference/${categorySlug(op)}/`;
  }
  return map;
}

/** Group operations by URL category, keeping spec order, with kind sub-groups. */
export function groupByCategory(operations) {
  const categories = new Map();
  for (const op of operations) {
    const slug = categorySlug(op);
    if (!categories.has(slug)) categories.set(slug, { slug, title: categoryTitle(op.categoryLabel), groups: new Map() });
    const groups = categories.get(slug).groups;
    const groupLabel = op.kind === 'transition' ? 'State transitions' : op.kind === 'wallet' ? 'Wallet helpers' : 'Queries';
    if (!groups.has(groupLabel)) groups.set(groupLabel, []);
    groups.get(groupLabel).push(op);
  }
  return [...categories.values()].map((c) => ({ ...c, groups: [...c.groups.entries()].map(([label, ops]) => ({ label, ops })) }));
}

export function stripWasm(name) {
  return name.replace(/^wasm\./, '');
}

/**
 * Split a TypeScript type expression into text and type-name segments, linking names `urlFor`
 * knows. `urlFor(name)` returns a URL or undefined.
 */
export function linkifyType(expression, urlFor) {
  const segments = [];
  const pattern = /[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/g;
  let last = 0;
  for (const match of expression.matchAll(pattern)) {
    const name = stripWasm(match[0]);
    const href = urlFor(name);
    if (!href) continue;
    if (match.index > last) segments.push({ text: expression.slice(last, match.index) });
    segments.push({ text: match[0], href, name });
    last = match.index + match[0].length;
  }
  if (last < expression.length) segments.push({ text: expression.slice(last) });
  return segments;
}

/** TypeDoc content-collection entries (`types/<kind>/<name>`) -> { TypeName: id }. Types only, not functions. */
export function buildTypeIndex(entries) {
  const index = {};
  for (const { id, title } of entries) {
    const match = /^types\/(classes|interfaces|type-aliases|enumerations)\/[^/]+$/.exec(id);
    if (match && !(title in index)) index[title] = id;
  }
  return index;
}

// ---------------------------------------------------------------------------------------------
// Call snippet generation

const IDENT = /^[A-Za-z_$][\w$]*$/;

/** Render a JS value as source, single-quoted strings, unquoted keys where possible. */
export function toJs(value, indent = '') {
  if (value === null || value === undefined) return 'undefined';
  if (typeof value === 'bigint') return `${value}n`;
  if (typeof value === 'string') return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value && value.__raw !== undefined) return value.__raw;
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    const items = value.map((v) => toJs(v, inner));
    const flat = `[${items.join(', ')}]`;
    return flat.length <= 72 && !flat.includes('\n') ? flat : `[\n${items.map((i) => inner + i).join(',\n')},\n${indent}]`;
  }
  const entries = Object.entries(value).map(([k, v]) =>
    v && v.__raw === k ? k : `${IDENT.test(k) ? k : toJs(k)}: ${toJs(v, inner)}`,
  );
  if (!entries.length) return '{}';
  const flat = `{ ${entries.join(', ')} }`;
  return flat.length <= 72 && !flat.includes('\n') ? flat : `{\n${entries.map((e) => inner + e).join(',\n')},\n${indent}}`;
}

const raw = (source) => ({ __raw: source });
const PRIMITIVE = /^(string|number|boolean|bigint)$/;

/** Coerce a fixture value to the declared type (fixtures come from form inputs: strings, JSON text). */
function coerce(value, type) {
  const t = stripWasm(type).replace(/\s*\|\s*undefined$/, '');
  if (/\bbigint\b/.test(t) && (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)))) {
    return raw(`${value}n`);
  }
  if (t === 'number' && typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value))) return Number(value);
  if (typeof value === 'string' && /^\s*[[{]/.test(value) && !/^string\b/.test(t)) {
    try { return JSON.parse(value); } catch { /* leave as string */ }
  }
  return value;
}

/** Placeholder for a value the spec has no fixture for. Non-primitive SDK types become named variables. */
function placeholder(name, type, needs) {
  const t = stripWasm(type).replace(/\s*\|\s*undefined$/, '').trim();
  if (/IdentifierLike$/.test(t) || /Id$/.test(name)) return `<${name}>`;
  if (t === 'string') return `<${name}>`;
  if (t === 'number') return 0;
  if (t === 'bigint' || /bigint/.test(t)) return raw('0n');
  if (t === 'boolean') return false;
  if (/\[\]$/.test(t) || /Array$/.test(t)) return [];
  if (/^'[^']*'(\s*\|.*)?$/.test(t)) return t.match(/^'([^']*)'/)[1];
  needs.push({ name, type: t });
  return raw(name);
}

/**
 * Generated call snippet for an operation without a hand-written example: an import, client setup
 * (skipped for the package-level `wallet` namespace), and a call built from the testnet fixture where
 * one exists, typed placeholders otherwise.
 */
export function callSnippet(op) {
  const fixture = op.fixtures?.testnet?.[0] ?? {};
  const needs = [];
  const args = [];
  for (const param of op.parameters) {
    if (param.properties?.length) {
      const obj = {};
      for (const prop of param.properties) {
        if (prop.name in fixture) obj[prop.name] = coerce(fixture[prop.name], prop.type);
        else if (!prop.optional) obj[prop.name] = placeholder(prop.name, prop.type, needs);
      }
      args.push(obj);
    } else if (param.name in fixture) {
      args.push(coerce(fixture[param.name], param.type));
    } else if (param.optional) {
      args.push(undefined);
    } else {
      args.push(placeholder(param.name, param.type, needs));
    }
  }
  // Skipped optionals keep later positions right; trailing ones are dropped.
  while (args.length && args[args.length - 1] === undefined) args.pop();
  const isPackageLevel = op.sdkPath.startsWith('wallet.');
  const target = isPackageLevel ? op.sdkPath : `sdk.${op.sdkPath}`;
  const lines = [];
  lines.push(isPackageLevel ? "import { wallet } from '@dashevo/evo-sdk';" : "import { EvoSDK } from '@dashevo/evo-sdk';");
  lines.push('');
  if (!isPackageLevel) {
    lines.push("const sdk = new EvoSDK({ network: 'testnet' });");
    lines.push('await sdk.connect();');
    lines.push('');
  }
  if (needs.length) {
    lines.push('// Build these first (see the parameter table for their types):');
    for (const need of needs) lines.push(`// const ${need.name} = ...; // ${need.type}`);
    lines.push('');
  }
  const rendered = args.map((a) => toJs(a));
  const call = `${target}(${rendered.join(', ')})`;
  const returnsVoid = /Promise<void>$|^void$/.test(op.returnType);
  if (returnsVoid) lines.push(`await ${call};`);
  else {
    lines.push(`const result = await ${call};`);
    lines.push('console.log(result);');
  }
  return lines.join('\n');
}

/** The code shown on an operation page: the hand-written example when the spec has one. */
export function exampleFor(op) {
  return op.example?.trim() ? { source: 'example', code: op.example.trim() } : { source: 'generated', code: callSnippet(op) };
}

// ---------------------------------------------------------------------------------------------
// Coverage

export function coverageTotals(coverage) {
  const total = coverage.length;
  const count = (key) => coverage.filter((m) => m[key]).length;
  return { total, documented: count('documented'), runnable: count('runnable'), tested: count('tested') };
}

export function percent(part, whole) {
  return whole ? Math.round((part / whole) * 100) : 0;
}

// ---------------------------------------------------------------------------------------------
// Legacy URL forwarding

/** Old TYPE_REFERENCE.html anchor for a type name (mirrors type_anchor() in ../scripts/generate_docs.py). */
export function legacyTypeAnchor(name) {
  return `type-${stripWasm(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`;
}

/** { 'type-identitysigner': 'types/classes/identitysigner/' } from a TypeDoc type index. */
export function buildTypeRedirectMap(typeIndex) {
  const map = {};
  for (const [name, id] of Object.entries(typeIndex)) map[legacyTypeAnchor(name)] ??= `${id}/`;
  return map;
}

/**
 * Resolve an old fragment against a redirect map. Accepts the fragment with or without `#`,
 * percent-encoded or not, and a bare operation id (`getIdentity`) as well as `query-getIdentity`.
 */
export function resolveFragment(hash, map, fallback) {
  let fragment = String(hash ?? '').replace(/^#/, '');
  try { fragment = decodeURIComponent(fragment); } catch { /* keep raw */ }
  if (!fragment) return fallback;
  const own = (key) => (Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined);
  if (own(fragment)) return own(fragment);
  for (const prefix of ['query-', 'wallet-', 'transition-']) if (own(prefix + fragment)) return own(prefix + fragment);
  return fallback;
}

const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * A static page that forwards `<page>#<old fragment>` to the new URL. The resolver above is inlined
 * (its source is the same function) so the page needs no other script.
 */
export function renderForwarder({ title, base, map, fallback, canonical, message }) {
  const json = JSON.stringify(map).replace(/</g, '\\u003c');
  const fallbackHref = base + fallback;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<link rel="canonical" href="${escapeHtml(canonical)}">
<script>
(function () {
  var base = ${JSON.stringify(base)};
  var map = ${json};
  var resolveFragment = ${resolveFragment.toString()};
  location.replace(base + resolveFragment(location.hash, map, ${JSON.stringify(fallback)}));
})();
</script>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem}</style>
</head>
<body>
<p>${escapeHtml(message)} <a href="${escapeHtml(fallbackHref)}">Continue to the new reference</a>.</p>
<noscript><p>JavaScript is off, so this page cannot follow the old <code>#fragment</code>. Open the <a href="${escapeHtml(fallbackHref)}">new reference</a> and search for the operation.</p></noscript>
</body>
</html>
`;
}
