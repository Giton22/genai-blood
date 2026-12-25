# safeValidateWebSocketChatTransportRequest

Verdict: VERIFIED. Every line has a comparison or a reason that comes from the language, the host, a library or a stricter check.

SDK `ai@7.1.20`. 14 items: 13 compared, 1 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `ai/src/ui/websocket-chat-transport.ts:216` sequence: whole numbers from zero — `parity/ui-socket-audit.mjs` (frameCases)
- `ai/src/ui/websocket-chat-transport.ts:224` `abort`: requestId; other fields are dropped — `parity/ui-socket-audit.mjs` (frameCases)
- `ai/src/ui/websocket-chat-transport.ts:229` `resume`: requestId, id, lastSequence, headers, body, metadata — `parity/ui-socket-audit.mjs` (frameCases)
- `ai/src/ui/websocket-chat-transport.ts:239` `send`: trigger, messageId, messages, headers, body, metadata — `parity/ui-socket-audit.mjs` (frameCases)
- `ai/src/ui/websocket-chat-transport.ts:251` an unknown type — `parity/ui-socket-audit.mjs` (frameCases)
- `ai/src/ui/websocket-chat-transport.ts:221` headers with text values only; body with text keys — `parity/ui-socket-audit.mjs` (frameCases)
- `ai/src/ui/websocket-chat-transport.ts:335` a refused frame: name and message — `parity/ui-socket-audit.mjs` (frameCases)
- `ai/src/ui/websocket-chat-transport.ts:337` `error.cause` of a refused frame: Zod's error, without its text — `parity/ui-socket-audit.mjs` (frameCases)
- `ai/src/ui/websocket-chat-transport.ts:349` resume: `lastSequence` and `metadata` stay missing when missing — `parity/ui-socket-audit.mjs` (frameCases)
- `ai/src/ui/websocket-chat-transport.ts:360` messages are checked as by `safeValidateUIMessages` — `parity/ui-socket-audit.mjs` (frameCases)
- `ai/src/ui/websocket-chat-transport.ts:363` refused messages: name and message — `parity/ui-socket-audit.mjs` (frameCases)
- `ai/src/ui/websocket-chat-transport.ts:365` `error.cause` of refused messages: the validation error, its value and its own cause — `parity/ui-socket-audit.mjs` (frameCases)
- `ai/src/ui/websocket-chat-transport.ts:369` the validated messages replace the given ones — `parity/ui-socket-audit.mjs` (frameCases)
- `ai/src/ui/websocket-chat-transport.ts:380` a thrown value that is no error — none. Reason: not reachable: both checks throw errors
