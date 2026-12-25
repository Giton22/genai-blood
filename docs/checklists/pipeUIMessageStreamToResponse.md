# pipeUIMessageStreamToResponse

Verdict: VERIFIED. Every line has a comparison or a reason that comes from the language, the host, a library or a stricter check.

SDK `ai@7.1.20`. 15 items: 13 compared, 2 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `ai/src/ui-message-stream/pipe-ui-message-stream-to-response.ts:28` options `status`, `statusText`, `headers`, `keepAliveMs`, `consumeSseStream` — `parity/pipe-live.mjs` (testPipe)
- `ai/src/util/write-to-server-response.ts:27` status default 200 — `parity/pipe-live.mjs` (testPipe)
- `ai/src/util/write-to-server-response.ts:29` headers set before the head; cookies apart — `parity/pipe-live.mjs` (testPipe)
- `ai/src/util/write-to-server-response.ts:32` with and without a status text — `parity/pipe-live.mjs` (testPipe)
- `ai/src/util/write-to-server-response.ts:45` a normal end is not a disconnect — `parity/pipe-live.mjs` (testPipe)
- `ai/src/util/write-to-server-response.ts:49` the client leaves: the source is cancelled with `Client disconnected.` — `parity/pipe-live.mjs` (testPipe)
- `ai/src/util/write-to-server-response.ts:53` a cancel that fails — none. Reason: no visible effect: the SDK ignores it
- `ai/src/util/write-to-server-response.ts:61` a response destroyed before the first read — `parity/pipe-live.mjs` (testPipe)
- `ai/src/util/write-to-server-response.ts:70` nothing is written after a disconnect — `parity/pipe-live.mjs` (testPipe)
- `ai/src/util/write-to-server-response.ts:73` write, then flush when it exists — `parity/pipe-live.mjs` (testPipe)
- `ai/src/util/write-to-server-response.ts:79` waits for `drain` when the buffer is full, also on a disconnect — `parity/pipe-live.mjs` (testPipe)
- `ai/src/util/write-to-server-response.ts:90` after a disconnect no `end` — `parity/pipe-live.mjs` (testPipe)
- `ai/src/util/write-to-server-response.ts:93` `end` after the last chunk — `parity/pipe-live.mjs` (testPipe)
- `ai/src/util/write-to-server-response.ts:70` a source or a write that fails: the promise fails, the response still ends — `parity/pipe-live.mjs` (testPipe)
- `ai/src/util/write-to-server-response.ts:22` chunks above 64 MiB — none. Reason: harness: both sides use the same limit; a case of that size does not fit in a call
