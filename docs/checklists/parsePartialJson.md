# parsePartialJson

Verdict: VERIFIED. Every line has a comparison or a reason that comes from the language, the host, a library or a stricter check.

SDK `ai@7.1.20`. 23 items: 22 compared, 1 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `ai/src/util/parse-partial-json.ts:13` `undefined` gives state `undefined-input` and no value — `parity/ui-audit.mjs` (partialCases)
- `ai/src/util/parse-partial-json.ts:19` valid text: `successful-parse` and the value — `parity/ui-audit.mjs` (partialCases); `parity/partial.mjs` (testPrefixes)
- `ai/src/util/parse-partial-json.ts:25` repaired text: `repaired-parse` and the value — `parity/ui-audit.mjs` (partialCases); `parity/partial.mjs` (testPrefixes)
- `ai/src/util/parse-partial-json.ts:29` text that cannot be repaired: `failed-parse`, no value — `parity/ui-audit.mjs` (partialCases)
- `ai/src/util/parse-partial-json.ts:17` JSON rules: numbers as JavaScript reads them, `-0`, repeated keys, escapes, whitespace — `parity/ui-audit.mjs` (partialCases)
- `ai/src/util/parse-partial-json.ts:17` `__proto__` and `constructor.prototype` keys are refused (secure parse) — `parity/ui-audit.mjs` (partialCases)
- `ai/src/util/fix-json.ts:42` value start: string, literal, `-`, digit, object, array; any other symbol is skipped — `parity/ui-audit.mjs` (partialCases)
- `ai/src/util/fix-json.ts:106` after an object value: `,` and `}` — `parity/ui-audit.mjs` (partialCases)
- `ai/src/util/fix-json.ts:121` after an array value: `,` and `]` — `parity/ui-audit.mjs` (partialCases)
- `ai/src/util/fix-json.ts:145` object start: key or `}` — `parity/ui-audit.mjs` (partialCases)
- `ai/src/util/fix-json.ts:161` after a comma in an object: only a key — `parity/ui-audit.mjs` (partialCases)
- `ai/src/util/fix-json.ts:172` inside a key, after a key, before a value — `parity/ui-audit.mjs` (partialCases); `parity/partial.mjs` (testPrefixes)
- `ai/src/util/fix-json.ts:205` string: end, escape, other symbols — `parity/ui-audit.mjs` (partialCases); `parity/partial.mjs` (testPrefixes)
- `ai/src/util/fix-json.ts:226` array start, after value (any other symbol keeps the index), after comma — `parity/ui-audit.mjs` (partialCases)
- `ai/src/util/fix-json.ts:270` escape: `\u` waits for four digits, others end at once — `parity/ui-audit.mjs` (partialCases)
- `ai/src/util/fix-json.ts:283` unicode escape: hexadecimal digits only — `parity/ui-audit.mjs` (partialCases)
- `ai/src/util/fix-json.ts:296` number: digits, `e E - .`, then `,` `}` `]` or another symbol end it — `parity/ui-audit.mjs` (partialCases); `parity/partial.mjs` (testPrefixes)
- `ai/src/util/fix-json.ts:362` literal: continues while it is a prefix of true, false or null — `parity/ui-audit.mjs` (partialCases); `parity/partial.mjs` (testPrefixes)
- `ai/src/util/fix-json.ts:370` a literal that ends hands the symbol to the surrounding value — `parity/ui-audit.mjs` (partialCases)
- `ai/src/util/fix-json.ts:386` the text is cut after the last valid index — `parity/ui-audit.mjs` (partialCases); `parity/partial.mjs` (testPrefixes)
- `ai/src/util/fix-json.ts:391` open strings, objects and arrays are closed in stack order — `parity/ui-audit.mjs` (partialCases); `parity/partial.mjs` (testPrefixes)
- `ai/src/util/fix-json.ts:414` an open literal is completed — `parity/ui-audit.mjs` (partialCases); `parity/partial.mjs` (testPrefixes)
- `ai/src/util/fix-json.ts:30` nesting deeper than 4096 levels — none. Reason: stricter: Blood refuses it as `failed-parse`; the SDK accepts it until the stack ends
