# createGateway

Verdict: VERIFIED. What has no comparison comes from the language, the host or a stricter check. One SDK defect is not repeated: see the frame null of a browser session. SDK source: `@ai-sdk/gateway/src` (P = gateway-provider.ts, other files are named).
Tags: [match] a comparison fails if Blood differs. [host] the caller supplies the value in Blood. [language] JavaScript only.
[stricter] Blood refuses more. [SDK defect] the SDK crashes with a TypeError and Blood does not.
SG = parity/service-gaps.mjs, AJ = parity/account-jobs.mjs, PJ = parity/provider-jobs.mjs, EG = parity/experimental-gaps.mjs, GG = parity/gateway-gaps.mjs.

## Options
- P:408 batchResultDownloads.maxLineBytes: line size at, below and above the limit, LF and CRLF, wide characters. [match] SG gatewayBatchCases (new). Blood sets it per call (`BatchResultOptions.max_line_bytes`).
- P:416, P:506 baseURL, default and without its last slash. [match] AJ accountCases, SG gatewayBatchCases, gatewayTextCases.
- P:416 a baseURL with plain HTTP to another host. [stricter] Blood refuses it; none, native test "gateway calls without credentials explain how to authenticate".
- P:431, P:971 apiKey as text. [match] every Gateway case.
- P:976 apiKey as a function, and its LoadAPIKeyError at P:983. [host] none: the caller resolves the key. The final error of a function without a key is compared as an empty key.
- P:990 AI_GATEWAY_API_KEY. [host] none: Blood does not read the environment.
- P:971 no key, OIDC token in place of it, `ai-gateway-auth-method: oidc`. [match] AJ accountCases, SG gatewayModelCases, gatewayTextCases (new).
- P:534 no key and no token: GatewayAuthenticationError with its complete text. [match] the same three (new).
- P:437 teamIdOrSlug header, and `headers` replacing it. [match] the same three (new).
- P:442 headers: order and replacement of the default headers. [match] AJ accountCases, SG gatewayBatchCases, gatewayModelCases.
- P:448 fetch. [host] the Transport service.
- P:456 webSocket. [host] The RealtimeSocket service. What goes over it is compared: streamed speech and transcription in parity/gateway-streams.mjs testGatewayMediaStreams, sessions in service-gaps.mjs gatewaySessionCases.
- P:461, P:661 metadataCacheRefreshMillis: 0, 1000 and the default; before, at and after the limit. [match] AJ accountCases, `waits` (new).
- P:467 _internal.currentDate. [host] Transport.wall_ms, used by the same cases.

- Number text in every request body (3, not 3.0). [match] all Gateway cases of SG, `numberTexts` (new). JSON.parse hid it before; the image count was wrong.

## Headers
- P:509 Authorization, protocol version and authentication method. [match] every Gateway case compares all headers except the user agent.
- P:507, P:512 x-vercel-oidc-token goes only to the origin of Vercel's Gateway. [match] AJ accountCases with five base URLs (new).
- P:528 user-agent suffix. [language] none: it names the runtime, so Blood sends its own.
- P:611 deployment, environment, region, request and project headers; empty values are left out. [match] SG gatewayModelCases, `observability`.
- P:611 VERCEL_* variables and the request context. [host] none: the caller fills GatewayObservability.
- Header order: provider, call, model, deployment. [match] SG gatewayModelCases, `callHeaders`.

## Account functions
- P:661 getAvailableModels: request, model types, prices, optional fields. [match] AJ accountCases (new).
- P:679 the first list is kept; the call that starts a refresh returns the earlier one. [match] AJ accountCases (new).
- P:670 a failed first request is repeated without a request until the refresh time. [match] AJ accountCases (new).
- P:679 a failed refresh ends a Node process with an unhandled rejection. Blood keeps the earlier list. [match] for the returned values only.
- P:691 getCredits: path at the origin, teamId or slug from the header, renamed fields. [match] AJ accountCases (new).
- P:710 getSpendReport: every parameter, empty values, joined tags, renamed fields. [match] AJ accountCases (new).
- P:729 getGenerationInfo: encoded ID, required and optional costs, renamed fields. [match] AJ accountCases (new).
- Damaged replies of these calls: each field wrong, null and absent. [match] AJ accountCases, `damaged` (new).
- A refused key in these GET calls always gives the text for "no authentication". [match] AJ accountCases (new).
- These calls make one attempt. [match] AJ accountCases (new).

## Errors
- errors/create-gateway-error.ts: every error type, status, param and generationId. [match] SG gatewayCases, AJ accountCases.
- errors/as-gateway-error.ts: timeout and refused connection. [match] SG gatewayCases, gatewayBatchCases (`network`).
- errors: cause, response, validationError and generationId null, for every Gateway function. [match] service-gaps.mjs gatewayFailure and media-gaps.mjs chain compare every own field and each cause in full.
- withRetry: attempts, delays, retry-after and RetryError. [match] SG gatewayCases, gatewayBatchCases, gatewayTextCases, gatewayModelCases.
- Setup help in place of a failed authentication, development and production. [match] SG gatewayBatchCases, gatewayTextCases.

## Models
- P:641, P:772, P:947 languageModel, chat and the call itself with generateText: settings, messages, tools, tool choice, output, refused calls, warnings, metadata. [match] SG gatewayTextCases (new).
- The nine tools of P:951 `tools` as provider definitions with arguments. [match] SG gatewayTextCases (new).
- The typed factory functions and output schemas of `tools`. [language] none: use provider_tool with the same ID.
- gateway-language-model.ts doStream: every stream part in any order, errors before and in the stream, retries, login, metadata, raw parts, agents and streamObject. [match] gateway-stream.mjs testGatewayParts, stream-run.mjs testGatewayStreams, agent-loop.mjs testGatewayAgentStreams, telemetry-events.mjs testTelemetryObjects.
- A second block with the ID of an open block of the same kind gets a new ID; pieces after its end belong to the first block again; a failed attempt ends only the latest block of an ID. [match] parity/gateway-stream.mjs repeatedRows (every order of up to five starts, pieces and ends) and partRows.
- gateway-language-model.ts doGenerate with every call option, answer part, usage form, refused reply, retry and login help. [match] gateway-model.mjs testGatewayModel, text-result.mjs testGatewayText.
- Several steps with local tool execution (agents) on the Gateway. [match] text-result.mjs testGatewayText, agent-loop.mjs testGatewayAgents.
- Objects with a Gateway model. [match] telemetry-events.mjs (gateway bodies), output-wire.mjs.
- toolChoice none in a stream: the calls of a reply are withheld. [match] parity/stream-run.mjs testGatewayStreams.
- A URL file in a text reply or a stream: experimental_download fetches it, one after the other, no retry, a failure ends the call; an object call fetches nothing and gives no reasoning for a reasoning file. [match] parity/gateway-model.mjs fileRows, parity/gateway-stream.mjs addressRows, parity/telemetry-events.mjs objectCases.
- The same without experimental_download. [stricter] The SDK fetches the address itself. Blood never fetches an address of a provider by default and ends the call; native test "without a fetch of the host no address is fetched".
- An aborted download in generateText. [language] The SDK rejects with the AbortError; an agent of Blood ends with Error.Cancelled, as for every abort, and a single call gives the AbortError. Native test "a fetch that the host stops ends a call with its error and an agent as stopped". Streams match (addressRows).
- P:773 experimental_batch: start, status, results, cancel. [match] SG gatewayBatchCases, batchResultsCases, EG testBatchGaps.
- P:783, P:784, P:948 embedding models: 2,048 values for each call, dimensions, usage, warnings, metadata. [match] SG gatewayModelCases.
- token counts that are no whole numbers (1.5, -1, 1e21), and null: embedding, text, image, decision and extraction replies. [match] SG gatewayModelCases, gatewayTextCases, DG (new; Blood refused 1.5 for embeddings, fixed). A string count in a text reply: the SDK joins it to its sum (`"2"` becomes `"02"`), Blood keeps `"2"`. (SDK defect)
- an abort of a request under way, for every operation. [match] SG `network: aborted` (new).
- Parallel embedding calls (supportsParallelCalls), also with a failure in a group. [match] service-gaps.mjs cases with "together": the replies wait until the whole group was sent.
- P:763, P:949 image model: n, size, aspectRatio, seed, files, mask, options, usage, metadata, media types. [match] SG gatewayModelCases, `picture` (new).
- Image model: retry after a Gateway failure. [match] 32 cases in parity/service-gaps.mjs (added by the coordinator).
- P:803, P:804 reranking models: text and object documents, topN. [match] SG gatewayModelCases, GG group4EmbedRerankCases.
- P:839, P:840 speech model: request fields and media type of the audio. [match] EG testNativeMediaGaps, SG gatewayModelCases.
- Speech result fields warnings, usage, metadata and responses. [match] media-gaps.mjs nativeMediaCases (generateSpeech). This line was wrong before.
- P:875, P:876 transcription model: audio and media type, text. [match] EG testNativeMediaGaps.
- Transcription segments, words, language, duration, warnings and metadata. [match] media-gaps.mjs nativeMediaCases (transcribe). This line was wrong before.
- P:785, P:950 video model: one request, start, status and polling. [match] SG gatewayModelCases, PJ videoJobCases, EG testNativeMediaGaps. The video functions have their own audit later.
- P:814-817, P:827, P:828 decision, evaluation and extraction models. [match] for replies in GG gatewayCases, SG gatewayModelCases. Their functions have their own audit later.
- P:844 experimental_speech.getToken, P:880 experimental_transcription.getToken. [match] AJ accountCases (new).
- P:926, P:1007 experimental_realtime.getToken, `api`, the three Live models, URL and expiry. [match] AJ accountCases (new).
- P:1012 an `api` other than live or realtime. [language] none: GatewaySocket has no such value.
- P:573 client secret: route kind, lifetime, status errors that name the key. [match] AJ accountCases (new).
- P:1026 getToken in a browser fails. [host] none: Blood runs on the server.
- P:898 experimental_realtime sessions, gateway-realtime-model.ts and gateway-realtime-model-live.ts: route by model and by api, headers without a body type, login order, refused intent, every Live setting, option and event with its error text, frames as one event or a list, protocols and team of a browser. [match] service-gaps.mjs gatewayConnectCases (942) and gatewaySessionCases (175).
- A team name outside visible ASCII with a login. [stricter] The SDK sends it in a header; Blood refuses it. A browser without a login sends it, as compared.
- An audio format other than PCM16 in a browser Live session. [host] none: The SDK refuses it because its own player supports only PCM16. In Blood the host plays the audio.
- The frame null on the Realtime route of a browser session. [SDK defect] none: the SDK ends with a TypeError; Blood adds the event null and stays connected.
- Speech and transcription over a WebSocket (doStream): address, login, headers, first frame, frame sizes, every part whole and damaged, errors, close codes, abort. [match] parity/gateway-streams.mjs testGatewayMediaStreams (803 cases). onError of streamSpeech starts one microtask after its part, so the two lists are compared apart.

## Language only
- P:749 `new provider()` fails. [language] none.
- P:758 specificationVersion and the WORKFLOW_SERIALIZE methods. [language] none.
