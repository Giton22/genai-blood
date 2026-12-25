# fingerprintTools

SDK `ai@7.1.20`. 18 items: 15 compared, 3 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `ai/src/generate-text/tool-fingerprint.ts:12` text description, also empty — `parity/core-audit.mjs` (testToolPrints)
- `ai/src/generate-text/tool-fingerprint.ts:15` no description — `parity/core-audit.mjs` (testToolPrints)
- `ai/src/generate-text/tool-fingerprint.ts:18` description callback: only its presence counts, and it is not called — `parity/core-audit.mjs` (testToolPrints)
- `ai/src/generate-text/tool-fingerprint.ts:34` own keys of the tool set, index-like and inherited names; order of the result — `parity/core-audit.mjs` (testToolPrints)
- `ai/src/generate-text/tool-fingerprint.ts:38` input schema of function and dynamic tools — `parity/core-audit.mjs` (testToolPrints)
- `ai/src/generate-text/tool-fingerprint.ts:38` input schema of all 55 provider tools — `parity/core-audit.mjs` (testToolPrints)
- `ai/src/generate-text/tool-fingerprint.ts:38` input schema and description of `toolSearch` with each `maxResults` and with a custom search — `parity/core-audit.mjs` (testToolPrints)
- `ai/src/generate-text/tool-fingerprint.ts:39` `title`: missing, empty, text — `parity/core-audit.mjs` (testToolPrints)
- `ai/src/generate-text/tool-fingerprint.ts:36` `strict`, `metadata`, `deferLoading`, `inputExamples`, `providerOptions` and `type` do not count — `parity/core-audit.mjs` (testToolPrints)
- `ai/src/util/canonical-hash.ts:11` `null` and missing values — `parity/core-audit.mjs` (testToolPrints)
- `ai/src/util/canonical-hash.ts:15` number spellings, numbers beyond the range, texts with escapes and other scripts — `parity/core-audit.mjs` (testToolPrints)
- `ai/src/util/canonical-hash.ts:18` lists, also empty and nested — `parity/core-audit.mjs` (testToolPrints)
- `ai/src/util/canonical-hash.ts:22` key order by UTF-16 unit; repeated keys use the last value — `parity/core-audit.mjs` (testToolPrints)
- `ai/src/util/canonical-hash.ts:30` base64url without padding — `parity/core-audit.mjs` (testToolPrints)
- `ai/src/util/canonical-hash.ts:40` the same hash in an approval signature — `parity/core-audit.mjs` (testToolPrints) (audit-signature); `parity/approval.mjs`
- `ai/src/generate-text/tool-fingerprint.ts:38` Zod, standard and lazy schemas — none. Reason: language: the host resolves these to JSON Schema before Blood gets them
- `ai/src/util/canonical-hash.ts:15` integers above 2^53 — none. Reason: accepted difference: Blood keeps the digits
- `ai/src/util/canonical-hash.ts:18` `undefined` in a list, functions, `toJSON` — none. Reason: language: JSON cannot carry these values
