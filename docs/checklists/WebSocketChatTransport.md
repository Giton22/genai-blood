# WebSocketChatTransport

Verdict: VERIFIED. Every line has a comparison or a reason that comes from the language, the host, a library or a stricter check.

SDK `ai@7.1.20`. 45 items: 33 compared, 12 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `ai/src/ui/websocket-chat-transport.ts:396` `resumeStreamIsReplay` is true — none. Reason: constant; Blood's `resume_found` starts again by default
- `ai/src/ui/websocket-chat-transport.ts:412` option `url`: http and https become ws and wss — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:413` option `protocols`: one name, a list, none — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:414` option `params`: values replace the query — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:415` options `headers` and `body`; the request's replace them — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:417` option `webSocket` — none. Reason: host: the application owns the socket
- `ai/src/ui/websocket-chat-transport.ts:418` option `prepareSendMessagesRequest`: messages, headers, body and their arguments — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:419` option `prepareReconnectToStreamRequest` — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:414` options given as functions, and their order — none. Reason: host: the application resolves them first
- `ai/src/ui/websocket-chat-transport.ts:429` a request that was aborted before it began — none. Reason: host: the application does not call Blood
- `ai/src/ui/websocket-chat-transport.ts:461` send frame: fields, order, metadata, messageId — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:482` the socket refuses to send: only that request fails — none. Reason: host: the application owns the send
- `ai/src/ui/websocket-chat-transport.ts:523` resume frame: fields and order; `lastSequence` never sent — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:571` `close`: active requests fail, close code 1000 and its reason — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:575` a socket that fails while it closes — none. Reason: host: no visible effect
- `ai/src/ui/websocket-chat-transport.ts:597` an open connection is used again — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:601` one connection for requests that wait — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:633` the connection was closed while `params` was resolved — none. Reason: host: `params` is a value in Blood
- `ai/src/ui/websocket-chat-transport.ts:640` the socket opens — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:650` frames are handled in the order of arrival — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:661` the socket fails: every request fails with its text, close code 1011 — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:668` the socket closes: code and reason in the text — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:712` a relative URL uses the browser location — none. Reason: language: there is no page; Blood refuses it with the SDK's text
- `ai/src/ui/websocket-chat-transport.ts:717` an invalid URL, another scheme, a missing host, a fragment: the SDK's texts — `parity/ui-gaps.mjs` (socketCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:742` an abort while the connection opens — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:820` cancel by the reader sends an abort frame — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:849` the abort reason of the application is the error — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:863` abort of a resume that has no answer — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:871` abort: the stream closes, the abort frame is sent only on an open socket — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:913` all requests fail in the order they started — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:919` a resume gives its stream at the first frame — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:931` an invalid chunk: fixed text, the connection ends — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:944` a frame of an old connection is ignored — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:949` a frame that is not JSON or has no type or request ID — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:962` a frame of an unknown request is ignored — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:967` an invalid frame: a text for each type — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:986` sequence: repeated chunks are ignored, a gap ends the connection — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:1001` the request ended while a chunk was checked — none. Reason: language: the check does not wait in Blood
- `ai/src/ui/websocket-chat-transport.ts:1016` `end` — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:1023` `no-active`: null for a resume, the end for a send — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:1033` `error`: its text or the fixed text; only that request fails — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:1056` sending waits while the socket buffer is full — none. Reason: host: the application owns the socket
- `ai/src/ui/websocket-chat-transport.ts:1060` sending on a socket that closed meanwhile — none. Reason: host: the application owns the socket
- `ai/src/ui/websocket-chat-transport.ts:201` an abort without a reason: `AbortError` and its text — `parity/ui-socket-audit.mjs` (sessionCases, sdkSocket)
- `ai/src/ui/websocket-chat-transport.ts:454` request IDs come from the default generator — none. Reason: random: Blood takes the ID from the application
