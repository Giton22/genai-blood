# createUIMessageStream

Verdict: VERIFIED. Every line has a comparison or a reason that comes from the language, the host, a library or a stricter check.

SDK `ai@7.1.20`. 24 items: 21 compared, 3 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `ai/src/ui-message-stream/create-ui-message-stream.ts:30` option `execute`: synchronous return, promise, throw, rejection — `parity/ui-gaps.mjs` (writerCases, sdkWriter); `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:31` option `onError`, default text — `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:32` option `originalMessages` — `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:33` options `onStepEnd`, `onStepFinish` — `parity/ui-audit.mjs` (writerCases, sdkWriter); `parity/ui-gaps.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:35` options `onEnd`, `onFinish` — `parity/ui-audit.mjs` (writerCases, sdkWriter); `parity/ui-gaps.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:33` only one of the two callbacks — `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:37` option `generateId`; default ID of 16 symbols, in every place that uses it — `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:97` `writer.write` after the stream closed is ignored — `parity/ui-audit.mjs` (writerCases, sdkWriter); `parity/ui-gaps.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:105` `writer.setOutcome`: first value wins, `unknown` is ignored — `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:111` a failure replaces the declared outcome — `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:118` failing to fail a closed stream — none. Reason: not reachable: `controller.error` does not throw
- `ai/src/ui-message-stream/create-ui-message-stream.ts:126` the error chunk with the handler's text — `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:132` an error handler that throws: stream fails with that error, outcome failed — `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:145` `writer.merge`: chunks as they arrive, several streams at once — `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:147` merge after the client left: the stream is refused — `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:147` merge after the stream ended by itself: the SDK reads the stream to its end and drops it, Blood tells the host to cancel it — none. Reason: no visible output; the host decides
- `ai/src/ui-message-stream/create-ui-message-stream.ts:168` a merged stream that fails: one error chunk, others continue — `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:174` `writer.onError` gives the handler — `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:178` `execute` that fails later — `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:193` the stream stays open until the last merged stream ends, also after `execute` — `parity/ui-audit.mjs` (writerCases, sdkWriter); `parity/ui-gaps.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:91` cancel by the client cancels the merged streams — `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:207` IDs, events and outcome (see toUIMessageStream) — `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:195` an error in the step callback goes to `onError`; if that fails too, no finish-step and no end event — `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/create-ui-message-stream.ts:195` an error in the end callback — none. Reason: host: Blood returns the end event, so the callback runs in the application
