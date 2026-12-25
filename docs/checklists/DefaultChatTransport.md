# DefaultChatTransport

Verdict: VERIFIED. Every line has a comparison or a reason that comes from the language, the host, a library or a stricter check.

SDK `ai@7.1.20`. 11 items: 9 compared, 2 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `ai/src/ui/default-chat-transport.ts:18` option `resumeStreamIsReplay`: default true, false — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/default-chat-transport.ts:19` the options of HttpChatTransport — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/default-chat-transport.ts:35` server-sent events: line ends, comments, other fields, several data lines, missing last line end — `parity/ui-transport-audit.mjs` (streamCases)
- `ai/src/ui/default-chat-transport.ts:35` byte order mark at the start; broken UTF-8; bytes split anywhere — `parity/ui-transport-audit.mjs` (streamCases); `parity/chat-decoder.mjs` (testChatDecoder)
- `ai/src/ui/default-chat-transport.ts:35` the bytes of a byte order mark read as Latin-1: dropped once, at the start — `parity/ui-transport-audit.mjs` (streamCases)
- `ai/src/ui/default-chat-transport.ts:35` a byte order mark inside the text at some splits — none. Reason: harness: Node's decoder drops it, against the encoding standard
- `ai/src/ui/default-chat-transport.ts:35` `[DONE]` is skipped, the stream goes on after it — `parity/ui-transport-audit.mjs` (streamCases)
- `ai/src/ui/default-chat-transport.ts:35` an event above 64 MiB — none. Reason: harness: the same limit on both sides; such a case does not fit in a call
- `ai/src/ui/default-chat-transport.ts:41` broken JSON: `AI_JSONParseError`; chunks before it arrive — `parity/ui-transport-audit.mjs` (streamCases)
- `ai/src/ui/default-chat-transport.ts:41` a chunk that the schema refuses: `AI_TypeValidationError` — `parity/ui-transport-audit.mjs` (streamCases)
- `ai/src/ui/default-chat-transport.ts:44` chunks in order with unknown fields — `parity/ui-transport-audit.mjs` (streamCases)
