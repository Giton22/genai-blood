# TextStreamChatTransport

Verdict: VERIFIED. Every line has a comparison or a reason that comes from the language, the host, a library or a stricter check.

SDK `ai@7.1.20`. 7 items: 7 compared, 0 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `ai/src/ui/text-stream-chat-transport.ts:12` the options of HttpChatTransport — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/text-stream-chat-transport.ts:20` UTF-8 decoding: split and broken sequences, byte order mark — `parity/ui-transport-audit.mjs` (streamCases)
- `ai/src/ui/transform-text-to-ui-message-stream.ts:11` `start`, `start-step`, `text-start` with ID `text-1` before any text — `parity/ui-transport-audit.mjs` (streamCases)
- `ai/src/ui/transform-text-to-ui-message-stream.ts:17` one delta for each piece of text — `parity/ui-transport-audit.mjs` (streamCases)
- `ai/src/ui/transform-text-to-ui-message-stream.ts:21` `text-end`, `finish-step`, `finish` at the end — `parity/ui-transport-audit.mjs` (streamCases)
- `ai/src/ui/transform-text-to-ui-message-stream.ts:18` an empty body — `parity/ui-transport-audit.mjs` (streamCases)
- `ai/src/ui/text-stream-chat-transport.ts:12` no `resumeStreamIsReplay`: a resumed text reply does not start again — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
