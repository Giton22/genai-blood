# experimental_streamTextLowMemory

Verdict: VERIFIED. Every item is compared, or the difference comes from the language or the form of the API.
SDK `ai@7.1.20`. 34 items: 28 compared, 6 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.
Blood: `stream_text_low_memory_with_tools` in `low_memory.blood`, with `StreamView` and `LowMemoryRun`. Every option goes through the same run as `streamText`, whose own checklist holds the options, the events and the errors of the steps.

2,400 seeded runs in `testLowMemory`: five providers, tools, several steps, every output, callbacks or none; half of them repeat attempts that fail. Each row reads the result in one of nine ways. 1,285 runs with transforms in `testLowMemoryTransforms`.

- `ai/src/generate-text/stream-text.ts:439` the options are those of `streamText`; the run sends the same requests and calls the same tools — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/stream-text.ts:457` tools keep the content: the next step and the callbacks get it — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/stream-text.ts:458` a tool choice keeps the content — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/stream-text.ts:459` an output keeps the content — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/stream-text.ts:460` `prepareStep` and `stopWhen` keep the content — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/stream-text.ts:462` `onEnd`, `onStepEnd` and `onAbort` keep the content that they report — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/stream-text.ts:467` telemetry keeps the content that it reports — none. Reason: internal: the same condition as for the callbacks (`tells_run`), and no result shows whether the content was kept. `parity/telemetry-events.mjs` compares the events of the same run
- `ai/src/generate-text/stream-text.ts:474` without any of them the run collects no text; the parts, the finish and the usage stay the same — `parity/stream-views.mjs` (testLowMemory, rows with `silent`)
- `ai/src/generate-text/stream-text.ts:1163` without an output each part passes as the transforms made it; a delta without text is not joined with the next one — `parity/stream-views.mjs` (testLowMemoryTransforms)
- `ai/src/generate-text/stream-text.ts:1171` a repeated attempt starts the partial output and the elements again — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/stream-text.ts:1851` a run without a finished step rejects `finishReason`, `rawFinishReason`, `usage` and `totalUsage` — `parity/stream-views.mjs` (testLowMemory). Blood: `finish_reason` is None and `start_error` holds the reason
- `ai/src/generate-text/stream-text.ts:1872` a run that an error ends after a finished step has the reason `other` and an empty usage — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/stream-text.ts:1852` an abort rejects the results with its reason — `parity/stream-views.mjs` (testLowMemoryAborts). Blood: the call fails with `Cancelled`
- `ai/src/generate-text/stream-text.ts:1877` `finishReason` — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/stream-text.ts:1878` `rawFinishReason` — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/stream-text.ts:1880` `usage` and `totalUsage` over all steps — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/stream-text.ts:1922` `onEnd` still gets the parsed output — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/stream-text.ts:1989` the run drops its steps, messages and content at the end — none. Reason: memory only. Blood: `LowMemoryRun` has no field for them
- `ai/src/generate-text/stream-text.ts:3835` a second reader fails with `AI_StreamAlreadyConsumedError` — none. Reason: form of the API: one call of the Blood function gives the parts to one observer, so a second reader cannot be written. The comparison checks in each row that the SDK refuses all other readers
- `ai/src/generate-text/stream-text.ts:3863` a reader that stops early rejects the results — none. Reason: form of the API: a Blood observer stops the run with its own error, which the function returns
- `ai/src/generate-text/stream-text.ts:3928` reading `usage` or `finishReason` does not start the stream — none. Reason: language: promises. The Blood function returns them after the stream
- `ai/src/generate-text/stream-text.ts:3968` `partialOutputStream` without an output is refused — `parity/stream-views.mjs` (testLowMemory). The SDK has already sent the first request; Blood refuses before it
- `ai/src/generate-text/stream-text.ts:3967` `partialOutputStream` with each output, over several steps — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/stream-text.ts:3993` `elementStream` of an output that is no array is refused, with the name of its mode — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/stream-text.ts:3990` `elementStream` over several steps and with `maxItems` — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/output.ts:469` elements that share a chunk with the element over the limit — none. Reason: language: when a JavaScript stream fails it drops the elements that the reader has not taken yet, so the result depends on the speed of the reader. Blood delivers them. `low_memory_tests.blood`
- `ai/src/generate-text/stream-text.ts:3883` `textStream` — `parity/stream-views.mjs` (testLowMemory, testLowMemoryTransforms)
- `ai/src/generate-text/stream-text.ts:3887` `stream` and `fullStream` — `parity/stream-views.mjs` (testLowMemory, testLowMemoryTransforms)
- `ai/src/generate-text/stream-text.ts:3957` `consumeStream` and its `onError`, which an error part does not call — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/stream-text.ts:4151` `toTextStreamResponse`: status, status text, headers, body — `parity/stream-views.mjs` (testLowMemory, testLowMemoryTransforms)
- `ai/src/generate-text/stream-text.ts:4116` `toUIMessageStreamResponse` and `toUIMessageStream` — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/stream-text.ts:4108` `pipeTextStreamToResponse` — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/stream-text.ts:4070` `pipeUIMessageStreamToResponse` — `parity/stream-views.mjs` (testLowMemory)
- `ai/src/generate-text/stream-text-single-consumer-result.ts:30` the result has no `text`, `content`, `steps`, `output`, `response` and no other final content — `parity/stream-views.mjs` (testLowMemory: the names of the SDK result). Blood: `LowMemoryRun` has no such field
