# createUIMessageStreamResponse

Verdict: VERIFIED. Every line has a comparison or a reason that comes from the language, the host, a library or a stricter check.

SDK `ai@7.1.20`. 19 items: 15 compared, 4 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `ai/src/ui-message-stream/create-ui-message-stream-response.ts:25` options `status` (default 200), `statusText` (default empty) — `parity/ui-gaps.mjs` (responseCases, sdkResponseBody); `parity/ui-audit.mjs` (responseCases, sdkResponse)
- `ai/src/ui-message-stream/create-ui-message-stream-response.ts:29` option `headers`: object, pairs, `Headers`; names in lower case, repeated values joined, cookies apart — `parity/ui-gaps.mjs` (responseCases, sdkResponseBody)
- `ai/src/ui-message-stream/create-ui-message-stream-response.ts:26` refused status, status text and header values, and which is reported first — `parity/ui-audit.mjs` (responseCases, sdkResponse)
- `ai/src/ui-message-stream/create-ui-message-stream-response.ts:26` an invalid header name: `TypeError` — none. Reason: language: Blood fails with `InvalidInput("header")`
- `ai/src/ui-message-stream/ui-message-stream-headers.ts:1` five default headers and values — `parity/ui-gaps.mjs` (responseCases, sdkResponseBody)
- `ai/src/util/prepare-headers.ts:8` a given header replaces the default — `parity/ui-gaps.mjs` (responseCases, sdkResponseBody)
- `ai/src/ui-message-stream/create-ui-message-stream-response-body.ts:19` without keep-alive the body starts with the first event — `parity/ui-gaps.mjs` (responseCases, sdkResponseBody)
- `ai/src/ui-message-stream/create-ui-message-stream-response-body.ts:31` option `consumeSseStream`: a copy of the frames for the application — `parity/pipe-live.mjs` (testPipe); `parity/chat-gaps.mjs` (testChatGaps)
- `ai/src/ui-message-stream/create-sse-stream-with-keep-alive.ts:16` option `keepAliveMs`: zero, negative, too large and largest value — `parity/ui-audit.mjs` (responseCases, sdkResponse)
- `ai/src/ui-message-stream/create-sse-stream-with-keep-alive.ts:16` infinite or fractional `keepAliveMs` — none. Reason: language: Blood's value is `u64`
- `ai/src/ui-message-stream/create-sse-stream-with-keep-alive.ts:53` first frame `: stream-open` — `parity/ui-gaps.mjs` (responseCases, sdkResponseBody); `parity/pipe-live.mjs` (testPipe)
- `ai/src/ui-message-stream/create-sse-stream-with-keep-alive.ts:39` the timer finds a cancelled stream — none. Reason: not reachable: cancel clears the timer
- `ai/src/ui-message-stream/create-sse-stream-with-keep-alive.ts:43` keep-alive only when the client reads — `parity/pipe-live.mjs` (testPipe); `parity/chat-gaps.mjs` (testChatGaps)
- `ai/src/ui-message-stream/create-sse-stream-with-keep-alive.ts:61` each chunk restarts the timer — `parity/pipe-live.mjs` (testPipe); `parity/chat-gaps.mjs` (testChatGaps)
- `ai/src/ui-message-stream/create-sse-stream-with-keep-alive.ts:73` a source error with keep-alive: the timer stops and the body fails — `parity/pipe-live.mjs` (testPipe)
- `ai/src/ui-message-stream/create-sse-stream-with-keep-alive.ts:84` cancel stops the timer and the source — `parity/pipe-live.mjs` (testPipe)
- `ai/src/ui-message-stream/json-to-sse-transform-stream.ts:17` `data: ` + JSON + empty line; JSON as JavaScript writes it — `parity/ui-gaps.mjs` (responseCases, sdkResponseBody)
- `ai/src/ui-message-stream/json-to-sse-transform-stream.ts:17` text with a half surrogate pair — none. Reason: language: Blood text is UTF-8
- `ai/src/ui-message-stream/json-to-sse-transform-stream.ts:20` `data: [DONE]` at the end — `parity/ui-gaps.mjs` (responseCases, sdkResponseBody)
