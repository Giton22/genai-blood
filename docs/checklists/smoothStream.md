# smoothStream

Verdict: VERIFIED. What has no comparison comes from the language or is a test hook; `Intl.Segmenter` is a language object.
SDK `ai@7.1.20`. 27 items: 23 compared, 4 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

4,000 seeded streams, besides the 1,284 cases of testPacing.

- `ai/src/generate-text/smooth-stream.ts:37` option `delayInMs`: default 10, 0, other values, `null` — `parity/core-audit.mjs` (testSmoothRuns); `parity/smooth-live.mjs` (testPacing)
- `ai/src/generate-text/smooth-stream.ts:38` option `chunking`: default `word` — `parity/core-audit.mjs` (testSmoothRuns); `parity/smooth-live.mjs` (testPacing)
- `ai/src/generate-text/smooth-stream.ts:6` `word`: leading spaces, all JavaScript space characters, a word at the end stays — `parity/core-audit.mjs` (testSmoothRuns); `parity/smooth-live.mjs` (testPacing)
- `ai/src/generate-text/smooth-stream.ts:7` `line`: runs of line feeds, CR LF — `parity/core-audit.mjs` (testSmoothRuns); `parity/smooth-live.mjs` (testPacing)
- `ai/src/generate-text/smooth-stream.ts:96` custom RegExp: the text before the match belongs to the chunk; `lastIndex` starts at 0 and is restored — `parity/core-audit.mjs` (testSmoothRuns) (mode punctuation); `parity/smooth-live.mjs` (testPacing)
- `ai/src/generate-text/smooth-stream.ts:109` RegExp with an empty match: error text, end of the stream — `parity/core-audit.mjs` (testSmoothRuns) (mode emptyMatch); `parity/smooth-live.mjs` (testPacing)
- `ai/src/generate-text/smooth-stream.ts:68` custom function — `parity/core-audit.mjs` (testSmoothRuns) (mode scalar); `parity/smooth-live.mjs` (testPacing)
- `ai/src/generate-text/smooth-stream.ts:76` function result that is empty: error text — `parity/core-audit.mjs` (testSmoothRuns) (mode empty); `parity/smooth-live.mjs` (testPacing)
- `ai/src/generate-text/smooth-stream.ts:80` function result that is no prefix: error text with both texts — `parity/core-audit.mjs` (testSmoothRuns) (mode invalid); `parity/smooth-live.mjs` (testPacing)
- `ai/src/generate-text/smooth-stream.ts:55` `Intl.Segmenter` for graphemes — `parity/core-audit.mjs` (testSmoothRuns) (mode segment); `parity/smooth-live.mjs` (testPacing) (766 Unicode vectors)
- `ai/src/generate-text/smooth-stream.ts:55` `Intl.Segmenter` for words and sentences — none. Reason: platform: needs the ICU tables. The host passes a `Detect` function; its interface is compared
- `ai/src/generate-text/smooth-stream.ts:13` hidden document: no delay from then on — `parity/core-audit.mjs` (testSmoothRuns) (hideAt); `parity/smooth-live.mjs` (testPacing)
- `ai/src/generate-text/smooth-stream.ts:123` `flushBuffer`: nothing without text or metadata — `parity/core-audit.mjs` (testSmoothRuns)
- `ai/src/generate-text/smooth-stream.ts:143` `ping` passes without a flush — `parity/core-audit.mjs` (testSmoothRuns); `parity/smooth-live.mjs` (testPacing)
- `ai/src/generate-text/smooth-stream.ts:149` every other part flushes the rest and passes unchanged — `parity/core-audit.mjs` (testSmoothRuns); `parity/smooth-live.mjs` (testPacing)
- `ai/src/generate-text/smooth-stream.ts:155` empty text with metadata: flush, then the part itself — `parity/core-audit.mjs` (testSmoothRuns); `parity/smooth-live.mjs` (testPacing)
- `ai/src/generate-text/smooth-stream.ts:163` flush on a change of type or ID, or with metadata on either side — `parity/core-audit.mjs` (testSmoothRuns); `parity/smooth-live.mjs` (testPacing)
- `ai/src/generate-text/smooth-stream.ts:174` the ID of a part: text, `null`, number, missing — `parity/core-audit.mjs` (testSmoothRuns)
- `ai/src/generate-text/smooth-stream.ts:176` metadata `null`, `{}` and values; it goes with every chunk of its part — `parity/core-audit.mjs` (testSmoothRuns)
- `ai/src/generate-text/smooth-stream.ts:189` each chunk is written before its delay; time of each part — `parity/core-audit.mjs` (testSmoothRuns); `parity/smooth-live.mjs` (testPacing)
- `ai/src/generate-text/smooth-stream.ts:192` the text that stays loses no metadata; an empty buffer does — `parity/core-audit.mjs` (testSmoothRuns)
- `ai/src/generate-text/smooth-stream.ts:141` end of the stream without `finish`: the rest is not written — `parity/core-audit.mjs` (testSmoothRuns); `parity/smooth-live.mjs` (testPacing)
- `ai/src/generate-text/smooth-stream.ts:180` an error of the detector ends the stream — `parity/core-audit.mjs` (testSmoothRuns); `parity/smooth-live.mjs` (testPacing)
- `ai/src/generate-text/smooth-stream.ts:36` use in a text stream — `parity/model-gaps.mjs` (smoothWaits); `parity/structured-gaps.mjs` (paced)
- `ai/src/generate-text/smooth-stream.ts:173` text or a match that splits a surrogate pair — none. Reason: language: Blood text is UTF-8
- `ai/src/generate-text/smooth-stream.ts:41` a delay that is negative, a fraction or `NaN` — none. Reason: language: the delay is an unsigned integer
- `ai/src/generate-text/smooth-stream.ts:46` `_internal.delay` — none. Reason: test hook of the SDK; Blood uses the `Clock` service
