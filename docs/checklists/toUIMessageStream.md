# toUIMessageStream

Verdict: VERIFIED. Every line has a comparison or a reason that comes from the language, the host, a library or a stricter check.

SDK `ai@7.1.20`. 45 items: 40 compared, 5 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `ai/src/ui-message-stream/to-ui-message-stream.ts:26` options `tools`, `sendReasoning`, `sendSources`, `sendStart`, `sendFinish` reach every chunk — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:31` option `onError`, default text — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:32` option `redactToolErrors` — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:33` option `messageMetadata`: called once for every part, in order, also for parts without a chunk — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:33` an error thrown by `messageMetadata` — none. Reason: host: Blood takes the value for each part, so the function runs in the application. Same for a `Promise` value
- `ai/src/ui-message-stream/to-ui-message-stream.ts:34` option `originalMessages`: also empty, with a user or an assistant message last — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:35` option `generateMessageId`: called once; ignored after an assistant message — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:36` options `onStepEnd` and `onStepFinish` (deprecated name) — `parity/ui-audit.mjs` (streamCases, sdkStream); `parity/ui-stream-options.mjs` (streamOptionCases, sdkRun)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:38` options `onEnd` and `onFinish` (deprecated name) — `parity/ui-audit.mjs` (streamCases, sdkStream); `parity/ui-stream-options.mjs` (streamOptionCases, sdkRun)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:36` only one of the two callbacks — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:65` outcome: unknown, completed, aborted, failed, and which one wins — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:77` a failed source or a failed chunk decides the outcome — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:82` the message ID goes into the start chunk only for a persisted history — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:116` a source that fails after some parts: chunks before it, then failure — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:125` cancel after the source ended — none. Reason: no visible effect: the lock is released already
- `ai/src/ui-message-stream/to-ui-message-stream.ts:130` cancel by the client cancels the source; `isCancelled` in the end event — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:140` an invalid tool call: its later tool error is dropped once — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:150` the metadata value is computed also for a dropped error — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:166` tool error text mismatch: noted per step, active after the next step starts — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:171` `reset-step` clears the note of the step — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:183` the text the model received decides the mismatch — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:188` warning once, at the first reasoning after a mismatch — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:187` a warning when the UI and the model got different error texts: the tool call ID, once — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:194` the English sentence of that warning — none. Reason: Blood returns the tool call ID in `history_warning`; the application writes the log line
- `ai/src/ui-message-stream/to-ui-message-stream.ts:209` finish-step comes after its metadata chunk; others before it — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:215` `message-metadata` chunk for all parts but `start` and `finish`; null gives none — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:231` outcome after `finish`, `abort` and `error` parts — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:238` an unknown part fails the stream — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/to-ui-message-stream.ts:248` without a history, `generateMessageId` still names the message of the events — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/handle-ui-message-stream-finish.ts:66` an assistant message last: its ID, a copy of it is continued — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/handle-ui-message-stream-finish.ts:95` a start chunk with its own ID keeps it — `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/handle-ui-message-stream-finish.ts:106` an abort chunk marks the end event — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/handle-ui-message-stream-finish.ts:111` writing a chunk fails — none. Reason: not reachable: the output is open while it transforms
- `ai/src/ui-message-stream/handle-ui-message-stream-finish.ts:121` without callbacks no message is built and a bad order does not fail — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/handle-ui-message-stream-finish.ts:149` the end event comes once; without `onEnd` there is none — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/handle-ui-message-stream-finish.ts:154` isContinuation — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/handle-ui-message-stream-finish.ts:156` outcome: a processing failure first, then the declared outcome, then abort — `parity/ui-audit.mjs` (streamCases, sdkStream); `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/handle-ui-message-stream-finish.ts:161` isCancelled only with an unknown outcome — `parity/ui-audit.mjs` (streamCases, sdkStream); `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/handle-ui-message-stream-finish.ts:163` end event: isAborted, isContinuation, outcome, responseMessage, messages, finishReason — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/handle-ui-message-stream-finish.ts:178` step event: isContinuation, responseMessage, messages — `parity/ui-audit.mjs` (streamCases, sdkStream); `parity/ui-stream-options.mjs` (streamOptionCases, sdkRun)
- `ai/src/ui-message-stream/handle-ui-message-stream-finish.ts:178` the step event comes before the client gets the finish-step chunk — `parity/ui-stream-options.mjs` (streamOptionCases, sdkRun)
- `ai/src/ui-message-stream/handle-ui-message-stream-finish.ts:195` an error in the step callback goes to `onError` and the stream continues — `parity/ui-audit.mjs` (writerCases, sdkWriter)
- `ai/src/ui-message-stream/handle-ui-message-stream-finish.ts:203` a chunk in a wrong order fails the stream with the SDK's text — `parity/ui-audit.mjs` (streamCases, sdkStream)
- `ai/src/ui-message-stream/handle-ui-message-stream-finish.ts:195` an error in the end callback — none. Reason: host: Blood returns the end event, so the callback runs in the application
- `ai/src/ui-message-stream/handle-ui-message-stream-finish.ts:203` how each chunk changes the message — `parity/ui-audit.mjs` (streamCases, sdkStream)
