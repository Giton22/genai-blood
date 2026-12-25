# isDeepEqualData

Verdict: VERIFIED. Every line has a comparison or a reason that comes from the language, the host, a library or a stricter check.

SDK `ai@7.1.20`. 13 items: 10 compared, 3 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `ai/src/util/is-deep-equal-data.ts:10` equal primitives — `parity/ui-audit.mjs` (equalTexts)
- `ai/src/util/is-deep-equal-data.ts:13` null against another value — `parity/ui-audit.mjs` (equalTexts)
- `ai/src/util/is-deep-equal-data.ts:13` `undefined` — none. Reason: language: JSON has no `undefined`; a missing key is compared as a different key set
- `ai/src/util/is-deep-equal-data.ts:16` two primitives that differ — `parity/ui-audit.mjs` (equalTexts)
- `ai/src/util/is-deep-equal-data.ts:20` array against object, primitive against object: different constructors — `parity/ui-audit.mjs` (equalTexts)
- `ai/src/util/is-deep-equal-data.ts:23` `Date` values by time — none. Reason: language: JSON has no `Date`
- `ai/src/util/is-deep-equal-data.ts:28` arrays: length, then each item in order — `parity/ui-audit.mjs` (equalTexts)
- `ai/src/util/is-deep-equal-data.ts:36` objects: number of keys — `parity/ui-audit.mjs` (equalTexts)
- `ai/src/util/is-deep-equal-data.ts:41` objects: a key that the other lacks — `parity/ui-audit.mjs` (equalTexts)
- `ai/src/util/is-deep-equal-data.ts:44` nested values — `parity/ui-audit.mjs` (equalTexts)
- `ai/src/util/is-deep-equal-data.ts:42` key order does not count — `parity/ui-audit.mjs` (equalTexts)
- `ai/src/util/is-deep-equal-data.ts:41` repeated keys: the last value wins; `__proto__`, `constructor`, `toString`, `length` as keys — `parity/ui-audit.mjs` (equalTexts)
- `ai/src/util/is-deep-equal-data.ts:9` `NaN` differs from itself and `-0 === 0` — none. Reason: harness: JSON text cannot carry `NaN`; `-0` is compared as text by the `partial` cases
