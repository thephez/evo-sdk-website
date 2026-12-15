// TypeDoc plugin: drop wasm-bindgen plumbing that the SDK re-exports but nobody calls directly.
// InitOutput (raw wasm export table, ~1 MB of Markdown) and WasmSdk (the low-level wasm class the
// facades wrap) would otherwise dominate the type reference and the search index.
import { Converter, ReflectionKind } from 'typedoc';

const EXCLUDED = new Set(['InitOutput', 'WasmSdk', 'WasmSdkBuilder', 'SyncInitInput', 'InitInput', 'initSync', 'default']);

export function load(app) {
  app.converter.on(Converter.EVENT_RESOLVE_BEGIN, (context) => {
    for (const reflection of context.project.getReflectionsByKind(ReflectionKind.SomeExport)) {
      if (reflection.parent === context.project && EXCLUDED.has(reflection.name)) {
        context.project.removeReflection(reflection);
      }
    }
  });
}
