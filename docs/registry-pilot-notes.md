# Operation registry pilot: notes and measurements

A bounded pilot to test whether describing an operation once, then deriving the
rest from that description, removes the hand-kept copies that drift. It covers:

1. `SUPPORTED_QUERIES`, `PROOF_CAPABLE` and `hasProofSupport`, derived from the
   SDK operation catalog;
2. `getContestedResources`, moved from the `callEvo()` switch to a query
   registry (and its dropped index bounds fixed);
3. `dpnsRegister`, whose execute call, code preview and docs `sdk_example` now
   come from one call description;
4. one new read, `decisionProposals.pollId` (`getDecisionProposalPollId`),
   added only through the new registry.

Nothing else was migrated.

## What changed

| Piece | Where | Notes |
| --- | --- | --- |
| Golden baselines | `tests/unit/registry-pilot-baseline.test.js` (+ snapshot) | Captured on master. They pin the SDK calls for `getContestedResources` and `dpnsRegister`, the `dpnsRegister` preview, both sets and every proof-toggle decision. The snapshot was never re-recorded. The test file itself changed in three places after the baseline commit: it excludes the new `getDecisionProposalPollId` from the master set comparison, it reads proof support through `hasProofSupport`, and the `dpnsRegister` preview prelude now guards `contestFund` with `typeof` (a review finding: the derived docs example threw a ReferenceError when the optional `contestFund` was left undeclared). Each change is commented in the test. |
| Operation index | `public/src/generated/sdk-operation-index.js`, written by `yarn generate` | Compact slice of `sdk-operation-catalog.json` (key, group, category, sdkMethod, declared `*WithProof` sibling). It is a static import: the browser does not fetch the 1.6 MB catalog. `yarn check` re-derives it and fails on drift. |
| Derived sets | `public/src/definitions-data.js` | `SUPPORTED_QUERIES` = catalog queries − UI-owned categories (`dpns`, `wallet`) − `PENDING_OPERATIONS.queries`. `PROOF_CAPABLE` = queries with a declared proof sibling. `hasProofSupport(type, key)` is now the form's toggle rule. |
| Query registry | `public/src/queries/registry.js` | An entry is just `args(values)` (plus an optional `result()`). The executor gets the method and proof sibling from the index, so an entry repeats neither. `callEvo()` checks the registry after the transition registry and `utilityOperations`. |
| Call description | `public/src/transitions/call-description.js`, `dpns-operations.js` | `registerNameCall` lists the method and options (value mapping, rendered expression, prelude). Execute, the preview's call tail and `sdkExample` all come from it. |
| Generator / check | `scripts/render_transition_examples.mjs`, `generate_docs.py`, `extract_sdk_types.mjs`, `check_documentation.py` | Derived `sdk_example`s go into docs.html and AI_REFERENCE.md. The extractor validates them against the declarations, and an operation may not have both a hand-written and a derived example. `yarn check` re-renders them and fails if the generated docs differ. |

### Why the generator derives `sdk_example` (rather than a parity test)

`yarn generate` already runs `render_transition_examples.mjs` on the browser
registry, so deriving the example cost one extra output key and about 20
generator lines. A test-only fallback would still have left a hand string to
keep in sync. Deriving also means the extractor's declaration check covers the
derived text, and the drift check in `yarn check` catches a code change that
was never regenerated. As a second guard, `tests/unit/call-description.test.js`
runs the preview, the docs example and execute against the same mock SDK and
requires all three to make the same call.

## Edit sites per operation: before vs. after

"Edit site" = one file + construct a developer must touch by hand. Regenerated
files (catalog, AI_REFERENCE.md, TYPE_REFERENCE.md, operation index) are not
counted; `yarn generate` writes them.

### Adding a read query

Before: the #90 query `getContractModerationEntries`, which has a proof
variant (`git show 5f58779`). After: `getDecisionProposalPollId` in this pilot.

| # | Site | Before (#90) | After (pilot) |
| - | --- | :-: | :-: |
| 1 | `api-definitions.json` entry | ✔ | ✔ |
| 2 | `SUPPORTED_QUERIES` in definitions-data.js | ✔ | — derived |
| 3 | `PROOF_CAPABLE` in definitions-data.js | ✔ | — derived |
| 4 | `callEvo()` switch case (proof + non-proof call expressions) | ✔ | — |
| 4′ | query-registry entry (`args` only) | — | ✔ |
| 5 | `generate_docs.py` runnable example (`evo_example_for_query`) | ✔ | ✔ |
| 6 | `tests/e2e/fixtures/test-data.js` fixture | ✔ | ✔ |
| 7 | e2e spec row (`query-execution.spec.js`) | ✔ | ✔ |
| 8 | unit dispatch row | ✔ | ✔ |
| 9 | smoke label list (`basic-smoke.spec.js`) | ✔ | ✔ |
| 10 | `PENDING_SDK_METHODS` removal | (n/a) | ✔ |
| | **Total** | **9** | **8** (7 + the pending removal any newly exposed SDK method needs) |

Row 10 applies to any SDK method that already exists, because the coverage
test makes every new SDK method start out pending. The like-for-like comparison
is therefore 9 → 7. The pilot removed sites 2 and 3 and the duplicated
proof/non-proof call in site 4. Row 9 is one more copy of the operation list:
`tests/e2e/smoke/basic-smoke.spec.js` pins the exact operation labels for most
query categories. I first missed it; `yarn test:smoke` caught it. That shows
what the pilot is about: the copy stays in sync only because a test fails.

### Changing an existing query's call mapping (`getContestedResources`)

| Site | Before | After |
| --- | :-: | :-: |
| switch case: payload + the `useProof ? …WithProof : …` pair | 1 construct, 2 call expressions | — |
| registry entry `args` | — | 1 |
| Wrong method vs documented `sdk_method` possible? | yes: nothing checks that the case calls the documented method | no: the method comes from `sdk_method` through the index |

The fix itself touched: the registry entry, the `api-definitions.json`
placeholder and help text (the old placeholder `["dash","alice"]` is rejected
by Platform), one new e2e fixture with its test, and unit tests.

### Changing or adding a signing transition (`dpnsRegister`)

Changing the call (e.g. adding an option such as `contestFund`):

| Site | Before | After |
| --- | :-: | :-: |
| `prepare` value mapping (dpns-operations.js) | ✔ | — |
| `renderCode` call string (dpns-operations.js) | ✔ | — |
| `sdk_example` hand string (api-definitions.json) | ✔ (this copy was the one that drifted and lost `contestFund`) | — |
| dead `evo_example_for_transition` entry (generate_docs.py) | stale (`preorderCallback`) | removed |
| call description option (`registerNameCall`) | — | ✔ |
| unit dispatch row (`sdk-coverage-transitions.test.js`) | ✔ | optional (the parity test covers every option) |
| `transition-examples.test.js` docs expectation | ✔ | ✔ (pins one literal string) |
| **Total** | **4–5** | **1–2** |

Adding a transition like `dpnsRegister` (#92, `git show 8920e5a`) touched
`api-definitions.json`, `SUPPORTED_TRANSITIONS`, `TRANSITION_AUTH_REQUIREMENTS`,
the operation module, `test-data.js`, `state-transitions.spec.js`,
`sdk-coverage-transitions.test.js`, `transition-examples.test.js` and
`.env.example`: 9 sites. A call description merges the module's
execute/preview pair and the `sdk_example` into one statement, which saves
about one site. `SUPPORTED_TRANSITIONS` and `TRANSITION_AUTH_REQUIREMENTS` stay
hand-kept; the pilot did not touch them.

### `SUPPORTED_QUERIES` / `PROOF_CAPABLE`

| | Before | After |
| --- | --- | --- |
| Add a query | 1–2 set edits, and the proof flag is chosen by hand | 0 |
| SDK upgrade adds a `*WithProof` sibling | edit `PROOF_CAPABLE` (and the call) | toggle appears automatically; the "wires the proof variant" test fails until the call is wired (switch) or immediately works (registry) |
| Drift evidence | `PROOF_CAPABLE` listed 4 keys twice (`getIdentityTokenInfos`, `getIdentitiesTokenInfos`, `getIdentityTokenBalances`, `getIdentitiesTokenBalances`) | n/a |
| Explicit policy left | — | `UI_OWNED_QUERY_CATEGORIES = {dpns, wallet}` plus `PENDING_OPERATIONS` |

The derived sets equal master's exactly: 109 supported, 80 proof-capable, and
every toggle decision for the queries, dpns, wallet and transitions types (see
the snapshot). The only explicit part left is the `dpns`/`wallet` category
exclusion. Those two categories render from `DPNS_CATEGORY_DEFINITIONS` and
`WALLET_CATEGORY_DEFINITIONS`, not from the generic query list.

## Generated docs diff vs master

Every hunk in `docs.html` / `AI_REFERENCE.md` / `sdk-operation-catalog.json` is
one of:

1. **dpnsRegister example** (docs.html and AI_REFERENCE.md, one hunk each): the
   hand string `await sdk.dpns.registerName({ label, identity, identityKey, signer })`
   becomes the call description's rendering, which matches the form preview
   and now includes `contestFund`. AI_REFERENCE no longer prefixes
   `const result =`, because the example now starts with a `const` prelude
   (other multi-line examples work the same way).
2. **getDecisionProposalPollId** (new operation): a sidebar link and an
   operation block in docs.html, a section in AI_REFERENCE.md, and the
   operation plus `decisionProposals.pollId` method entries in the catalog.

TYPE_REFERENCE.md/.html are unchanged. The `api-definitions.json` placeholder
and help-text change for `startIndexValues` does not appear in any generated
file.

## Go / no-go on migrating the remaining pass-through queries

Of the 133 switch cases, about 75 are a single `return` (with or without
`useProof ? … : …`).

**Go, family by family, for pure pass-through families.** Take contract
moderation (7), contract groups (3), groups (7), epoch (5), protocol (2), the
token reads and the decision-proposal/moderation-charter reads (19, no proofs).
Each move:

- makes it impossible to call a method other than the documented one (today
  nothing checks this);
- deletes the duplicated proof ternary, so proof wiring follows the SDK
  declarations;
- is mechanical, and `sdk-coverage-queries-dispatch.test.js` already pins the
  call shape of most of these cases, which gives each family a ready golden
  test.

**Expect a modest payoff.** After step 1, adding a query through the switch
costs the same number of sites as through the registry. The registry's gain is
correctness by construction, not fewer edits.

**No-go (for now)** for cases with bespoke logic: document where/orderBy
parsing, identity key request shapes, contested vote state alias chains
(`n.count ?? n.limit`, `startAtIdentifierInfo`), shielded hex conversion,
wallet helpers. Moving these would only relocate code, and each carries alias
behaviour that needs its own golden test.

**Better next step than more migration:** the largest remaining copies are the
runnable docs example (`evo_example_for_query`) and the e2e fixture
(`test-data.js`). Both restate the same sample arguments for every operation.
A registry entry could carry one sample input set that feeds both the docs
example (through `args`) and the fixture. That would remove one to two sites
per operation across every family, more than moving switch cases does.

## Left out on purpose

- `SUPPORTED_TRANSITIONS`, `TRANSITION_AUTH_REQUIREMENTS` and `LOCAL_QUERIES`
  stay hand-kept (outside the pilot).
- The runnable docs example for `getContestedResources` is still a hand string
  in `generate_docs.py`. It does not show the new bounds.
- Other transitions keep their hand `sdk_example`s. Only `dpnsRegister` has a
  call description.
- Unset optional fields of `getContestedResources` are now omitted instead of
  sent as explicit `undefined`. All of them are optional in
  `VotePollsByDocumentTypeQuery`, so the wasm boundary reads both the same way.
  The golden test compares the JSON form, so it treats them as equal.
