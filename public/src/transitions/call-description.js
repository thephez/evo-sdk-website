// Call descriptions (registry pilot): one statement of an SDK transition call
// (method, option list, value mapping) that feeds
//   (a) execute: mapCallValues() + buildCallOptions() build the SDK options
//       and invokeCall() calls sdkMethod with them,
//   (b) the form's code preview: renderCallLines() is the preview's call tail,
//   (c) the docs' sdk_example: renderCallExample() is the same text, which
//       scripts/render_transition_examples.mjs hands to yarn generate.
//
// Description shape:
//   sdkMethod: 'namespace.method' (must match the api-definitions sdk_method)
//   options: [{
//     name,          SDK option property
//     value?,        (values) -> option value from form values; undefined omits
//                    the option. Without it, the option comes from `prepared`
//                    (identity, identityKey, signer from the signing step).
//     code?,         expression the rendered call passes (default: shorthand)
//     prelude?,      statement the rendered code runs before the call
//   }]

// Value-mapped options only, in description order. Running this first
// validates form input before any network round trip (identity fetch).
export function mapCallValues(call, values) {
  const mapped = {};
  for (const option of call.options) {
    if (option.value) mapped[option.name] = option.value(values);
  }
  return mapped;
}

// The SDK options object: every described option, in description order, taken
// from the mapped values and the signing step's results; undefined is omitted.
export function buildCallOptions(call, mapped, prepared = {}) {
  const options = {};
  for (const option of call.options) {
    const value = option.value ? mapped[option.name] : prepared[option.name];
    if (value !== undefined) options[option.name] = value;
  }
  return options;
}

// Invoke the described SDK method on a client with built options.
export function invokeCall(call, sdk, options) {
  const path = call.sdkMethod.split('.');
  const method = path.pop();
  const facade = path.reduce((node, part) => node?.[part], sdk);
  if (typeof facade?.[method] !== 'function') throw new Error(`SDK method ${call.sdkMethod} is not available in this SDK build`);
  return facade[method](options);
}

export function renderCallLines(call) {
  const preludes = call.options.filter(option => option.prelude).map(option => option.prelude);
  const args = call.options
    .map(option => (!option.code || option.code === option.name ? option.name : `${option.name}: ${option.code}`))
    .join(', ');
  return [...preludes, `await sdk.${call.sdkMethod}({ ${args} });`];
}

export function renderCallExample(call) {
  return renderCallLines(call).join('\n');
}
