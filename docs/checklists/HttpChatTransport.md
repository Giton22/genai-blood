# HttpChatTransport

Verdict: VERIFIED. Every line has a comparison or a reason that comes from the language, the host, a library or a stricter check.

SDK `ai@7.1.20`. 28 items: 24 compared, 4 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `ai/src/ui/http-chat-transport.ts:141` option `api`: default `/api/chat` — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:142` option `credentials`: value or function; not set by default — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:143` option `headers`: object, pairs, function — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:144` option `body`: value or function, any JSON value — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:145` option `fetch` — none. Reason: host: Blood's `Transport` service is the fetch function
- `ai/src/ui/http-chat-transport.ts:142` a function that fails or that is slow, and the order of the three calls — none. Reason: host: Blood takes values; the application resolves them first
- `ai/src/ui/http-chat-transport.ts:146` option `prepareSendMessagesRequest`: every argument — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:147` option `prepareReconnectToStreamRequest`: every argument — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:166` headers: the request's replace the transport's, names in lower case, values as text — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:183` prepared `api`, also null and empty — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:185` prepared `headers` replace all others, also null — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:189` prepared `body` replaces the whole body, also null — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:191` body: transport, request, then id, messages, trigger, messageId; key order — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:199` prepared `credentials` — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:205` method POST, `content-type` first and replaceable — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:210` JSON text of the body — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:212` `abortSignal` — none. Reason: host: the application aborts its request
- `ai/src/ui/http-chat-transport.ts:215` a failed status: `AI_APICallError` with url, status, headers and body text — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest); `parity/chat-fetch.mjs` (testChatFetch)
- `ai/src/ui/http-chat-transport.ts:219` an empty error body: fixed text — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest); `parity/chat-fetch.mjs` (testChatFetch)
- `ai/src/ui/http-chat-transport.ts:223` a missing body: `AI_EmptyResponseBodyError` — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:15` reconnect URL: before the query and the fragment, one slash — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:257` chat ID `.` and `..` are refused with name, parameter and value — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:268` chat ID is encoded — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:253` a prepared `api` skips the ID check — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:281` reconnect: method GET, no content type — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:288` status 204 gives no stream — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:292` reconnect: failed status and missing body — `parity/ui-transport-audit.mjs` (requestCases, sdkRequest)
- `ai/src/ui/http-chat-transport.ts:309` subclasses decide how the bytes are read — none. Reason: the two subclasses are separate exports; Blood has the `protocol` field
