# Evo SDK portal — Astro Starlight proof of concept

A rebuild of the Evo SDK website from one operation spec, following the purpose-first proposal.
The existing site (`../public`, `../scripts`, `../tests`) is untouched and is only read as input.

```bash
cd starlight
yarn install
yarn build        # compile the spec, copy the SDK bundle, build the static site into dist/
yarn dev          # same, with the Astro dev server
yarn ci           # build + unit tests + Playwright (the CI entry point)
```

Node >= 22.23.4 (required by Astro 7; the spec compiler also uses `module.registerHooks`).

## Layout

| Path | What | Generated? |
| --- | --- | --- |
| `scripts/build-spec.mjs`, `scripts/lib/` | Spec compiler: declarations + `../public/api-definitions.json` + `overlay/` + fixtures -> spec | hand-written |
| `overlay/*.yaml` | Per-operation overlay: adapter, kind, safety flags, widget hints | hand-written |
| `src/generated/spec.json` | The compiled spec (gitignored) | generated |
| `public/spec/evo-sdk-operations.v1.json` | Published spec (gitignored) | generated |
| `public/sdk/evo-sdk.module.js` | SDK bundle copied from `node_modules/@dashevo/evo-sdk` (gitignored) | copied |
| `src/pages/reference/` | One reference page per operation, rendered from the spec | hand-written template |
| `src/components/explorer/` | Explorer island (Preact): generated form, codecs, SDK loader, adapters | hand-written |
| `src/pages/playground.astro` | Playground | hand-written |
| `src/pages/docs.html.ts` | Forwards old `docs.html#operation` links (map generated from the spec) | hand-written endpoint |
| `tests/` | Unit tests and Playwright tests generated from spec fixtures | hand-written generator |

## Spec entry (`operations[]`)

`id` (the legacy operation key, also the old `docs.html#` fragment), `kind` (`query` | `wallet` |
`utility` | `transition`), `group`, `category`, `categoryLabel`, `slug`, `label`, `summary`,
`sdkPath`, `signature`, `parameters`, `returnType`, `references`, `proof {supported, sdkPath}`,
`inputSchema` (JSON Schema from the declarations; formats `identifier`, `bigint`, `bytes`, ...),
`legacyInputs` (today's hand-written form inputs, usable as label/placeholder hints), `example`,
`status {documented, runnable: generated|adapter|no, reason, tested}`, `safety`, `fixtures`, `overlay`.

## Explorer DOM contract (tests rely on it)

All inside `[data-testid="explorer"][data-operation="<id>"]`:

- `explorer-network` — `<select>` with `testnet` / `mainnet`
- `explorer-input-<path>` — one control per schema property (`path` is dot-joined, e.g. `query.limit`)
- `explorer-proof` — checkbox, present only when `proof.supported`
- `explorer-run` — run button
- `explorer-sdk-progress` — `<progress>` shown while the SDK downloads (real bytes; `value`/`max`)
- `explorer-status` — `data-state="idle|loading-sdk|connecting|running|success|error"`
- `explorer-result` — result JSON text; `explorer-error` — error text
- `explorer-code` — code preview (keys redacted)
- `explorer-confirm` — confirm dialog for signing; `explorer-confirm-accept` / `explorer-confirm-cancel`
- `explorer-signer-identity`, `explorer-signer-key` — session signer inputs (transition pages only)
