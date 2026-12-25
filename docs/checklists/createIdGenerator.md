# createIdGenerator

Verdict: VERIFIED. Every line has a comparison or a reason that comes from the language, the host, a library or a stricter check.

SDK `ai@7.1.20`. 14 items: 11 compared, 3 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `provider-utils/src/generate-id.ts:14` option `prefix`: default none — `parity/ui-audit.mjs` (idCases)
- `provider-utils/src/generate-id.ts:15` option `size`: default 16 — `parity/ui-audit.mjs` (idCases)
- `provider-utils/src/generate-id.ts:15` `size` 0 gives an empty random part — `parity/ui-audit.mjs` (idCases)
- `provider-utils/src/generate-id.ts:16` option `alphabet`: default 62 digits and letters — `parity/ui-audit.mjs` (idCases)
- `provider-utils/src/generate-id.ts:17` option `separator`: default `-` — `parity/ui-audit.mjs` (idCases)
- `provider-utils/src/generate-id.ts:28` each symbol comes from the alphabet, also with a repeated symbol — `parity/ui-audit.mjs` (idCases)
- `provider-utils/src/generate-id.ts:28` `Math.random` picks the symbol — none. Reason: the value is random. The comparison checks length, prefix and the set of symbols; Blood draws from `std.sys.Random`
- `provider-utils/src/generate-id.ts:33` without a prefix, the separator is ignored and not checked — `parity/ui-audit.mjs` (idCases)
- `provider-utils/src/generate-id.ts:33` an empty prefix counts as a prefix — `parity/ui-audit.mjs` (idCases)
- `provider-utils/src/generate-id.ts:38` a separator inside the alphabet is refused (whole string, also empty) — `parity/ui-audit.mjs` (idCases)
- `provider-utils/src/generate-id.ts:39` error name, message and `argument` field — `parity/ui-audit.mjs` (idCases)
- `provider-utils/src/generate-id.ts:45` order: prefix, separator, random part — `parity/ui-audit.mjs` (idCases)
- `provider-utils/src/generate-id.ts:24` the result is a function that can be called again — none. Reason: language: `IdGenerator` is a value with `next()`. Two calls use the same settings
- `provider-utils/src/generate-id.ts:26` a `size` that is negative or fractional crashes the SDK (`RangeError`) — none. Reason: language: Blood's size is `u64`
