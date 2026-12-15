// Adapter registry. An adapter is the reviewed, hand-written path for an operation the generated
// form cannot run: one that signs, or one whose SDK inputs are classes. The name is what
// overlay/*.yaml refers to in `adapter:`.
//
// Contract (all receive plain data; the SDK module is passed in, never imported here):
//   run({ sdk, client, inputs, network, signer })  -> raw SDK result (the result codecs format it)
//   code({ inputs, network, signer })              -> source for the code preview. `inputs` here are
//                                                     redacted: secrets and blanks are Placeholders,
//                                                     and `signer` carries the identity id only.
//   confirm({ inputs, network, signer })           -> [{ label, value }] rows for the confirm dialog
//                                                     (signing adapters only)
//
// Registration is by file: every `./<kebab-name>.js` here (except shared*.js and this file) is
// picked up at build time. Its default export is registered as `<camelName>`; a family file may
// instead (or also) export `adapters = { name: adapter, ... }` to register several operations
// that share one implementation. No central list to edit.
const modules = import.meta.glob(['./*.js', '!./index.js', '!./shared*.js'], { eager: true });

const camel = (file) => file.replace(/^\.\//, '').replace(/\.js$/, '').replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
const registry = {};
function register(name, adapter, file) {
  if (Object.hasOwn(registry, name)) throw new Error(`Adapter "${name}" is registered twice (${file})`);
  if (typeof adapter?.run !== 'function' || typeof adapter?.code !== 'function') throw new Error(`Adapter "${name}" (${file}) needs run() and code()`);
  registry[name] = adapter;
}
for (const [file, module] of Object.entries(modules)) {
  if (module.default) register(camel(file), module.default, file);
  for (const [name, adapter] of Object.entries(module.adapters || {})) register(name, adapter, file);
}

export const adapters = Object.freeze(registry);

export function adapterFor(operation) {
  const name = operation.overlay?.adapter;
  if (!name) return null;
  if (!Object.hasOwn(adapters, name)) throw new Error(`No adapter named "${name}" is registered`);
  return adapters[name];
}
