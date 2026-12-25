# registerTelemetry

Verdict: VERIFIED. Every item has a comparison that passes. SDK source: `ai/src/telemetry` (R = telemetry-registry.ts, O = telemetry-options.ts, T = telemetry.ts, D = create-telemetry-dispatcher.ts, F = filter-telemetry-event.ts, X = filter-included-context.ts, K = redact-telemetry-credentials.ts, C = tracing-channel-publisher.ts).
Blood: the host provides `integrations` (the registered list) and `telemetry(target, name, event)` of the service that the call uses: `Middleware` (text), `ObjectHooks`, `EmbeddingModel`, `RerankingModel`, `MediaModel`, `MediaSink`, `AnswerModel`. `TelemetrySettings` are the options of a call. An event is the JSON of the SDK event.
Tags: [match] a comparison fails if Blood differs. [language] JavaScript only. [host] the caller does it.
TM, TO, TT = parity/telemetry-events.mjs mediaCases, objectCases, textCases. Each case runs the real function with real provider models (chat, responses, anthropic, google) and recorded HTTP answers, and compares every event of every integration as JSON, in one list with the requests, the tools, the spans and the result. DE = parity/decide.mjs. SG = parity/service-gaps.mjs. NT = telemetry_events_tests.blood.

## Registration and options
- R registerTelemetry: one or several integrations, in the order of registration. [match] TM, TO, TT `audiences` (`registered`), NT.
- D:112 `integrations` of a call replaces the registered list; an empty list; one alone; the same one twice. [match] `audiences`.
- D:108 `isEnabled: false`: no event and no span. [match] `audiences`, `settings`.
- F `recordInputs`, `recordOutputs`: each field of each event, `steps`, `finalStep`, request, response, errors. [match] `settings` and `hidden` for each kind and each provider, with good answers, refused ones, tools, approvals, files, sources and output.
- D:50 `recordInputs`, `recordOutputs`, `functionId`, `aiVersion` in each event. [match] `settings` (also an empty `functionId`).
- X `includeRuntimeContext`: chosen, false, unknown and no names. [match] `contexts`.
- X `includeToolsContext`: no map, an empty one, one tool, some names; in start, step and tool events. [match] TT `kept`.
- K credentials of provider tools: MCP authorization and headers, domain secrets. [match] TT hosted tools with secrets, and `mcp_servers` in the body of an Anthropic request. Data of files with a download address: [match] TM `transcribe` with `url`.
- K `providerOptions.gateway.byok` and `anthropic.mcpServers[].authorizationToken` in the body of a Gateway request (gateway/src/redact-gateway-request-credentials.ts). [match] telemetry-events.mjs textCases, "Credentials among the options of a provider": a Gateway model with byok, with mcpServers and with both, with and without include.requestBody, for an answer and for a refused request. Proven by a build without the redaction of providerOptions: 9 of 68 cases fail, at every apiKey, nested value and authorizationToken.
- D an integration that throws, or whose promise is rejected, stops neither the call nor the others. [match] `audiences` (`broken`, `rejected`), NT.

## Events: payload and order
- onStart, onStepStart, onLanguageModelCallStart, onLanguageModelCallEnd, onStepEnd, onEnd of generateText and streamText. [match] TT for four providers: one and several steps, retries, every call setting, every form of a prompt, tools with every field, steering, output, limits of the answer.
- onStepFinish, with the event of onStepEnd and after it. [match] TT.
- onToolExecutionStart, onToolExecutionEnd: success, failure, value of any type, together, stopped, after an approval, denied. [match] TT.
- onStepError, onError: refused requests in the first and a later step, exhausted retries, prompt that is refused before the request, tool choice, output that does not parse, stream that ends early or with an error. [match] TT.
- onAbort: before the first request, during each request, during a pause of a retry, during a tool. [match] TT, TO, TM (`abort`).
- onStart, onObjectStepStart, onObjectStepEnd, onEnd, onError of generateObject and streamObject. [match] TO.
- onStart, onEmbedStart, onEmbedEnd, onEnd, onError of embed and embedMany, with several calls. [match] TM.
- onStart, onRerankStart, onRerankEnd, onEnd, onError. [match] TM.
- onStart, onEnd, onError of generateSpeech and transcribe, also for audio at an address. [match] TM.
- experimental_onStreamTranscriptionStart, experimental_onStreamTranscriptionEnd, onError. [match] TM `streamTranscribe`.
- experimental_onDecideStart, onDecisionModelCallStart, onDecisionModelCallEnd, onDecideEnd, and the four of extract, onError. [match] DE, also for several, failing and own integrations (`audiences`).
- experimental_onEvaluate...: the old names of the decide events. The SDK gives them the same event. [host] the host names the event.
- No event for chunks, images, videos and batches: the SDK has none (T:163-193, no dispatcher in generate-image, generate-video, batch). [match] by the absence of events in TT; nothing to compare for the others.
- Metadata of steps that carry sources, files, citations and reasoning. [match] TT `rich`.

## Spans (C)
- generateText, streamText, step, languageModelCall, executeTool: name, nesting, order, IDs, failure. [match] TT (in the same list as the events), SG telemetryCases, GG telemetryCases.
- embed, embedMany, rerank, generateSpeech, transcribe, decide, extract. [match] TM, DE, SG spanCases.
- `Middleware.trace` works as before. [match] SG telemetryCases.

## Differences that remain
- executeLanguageModelCall and executeTool (T:441, T:457) wrap a call. [host] A layer around `Transport` or `Tools` does it.
- The message of a tracing channel also holds the event and the result. `TraceEvent` holds the kind, the IDs, the step and the failure; the content is in the telemetry events. [host]
- `experimental_durable` and the live or replay phase (T:66-98): a function of Workflow. [language]
- The step span of a stream whose first request fails: the SDK never ends it, Blood does. [stricter]
- After an abort, the spans that close have no fixed order in the SDK. A tool that still runs: the SDK sends onAbort first, Blood waits for the tool. The same events arrive.
- The reason of an abort is the text of the host. [language]
- The JSON schema of a provider tool that holds a zod object is its private state. It is left out of the comparison on both sides. [language]
- `needsApproval: false` of a tool is the same as no field. [language]
- NoObjectGeneratedError of generateText: the event has the whole response. The error that Blood returns has no `timestamp` and no `messages`.
- The same `providerOptions` in the body of an OpenAI-compatible request: the SDK shows the keys to an integration, because only the Gateway package marks its body. Input: compatible model, providerOptions {demo:{providerOptions:{gateway:{byok:{openai:[{apiKey:"secret"}]}}}}}, status 400. SDK `requestBodyValues...apiKey: "secret"`, Blood `"[redacted]"`. [stricter]

## Proof by a broken Blood
Changes in a private copy, each found by a comparison above at the changed field, except the two credentials of a Gateway request (K): each hidden field (instructions, messages, value, documents, tool input and output, embeddings, ranked document, segments, spoken text, object text, reasoning, error, body, answers, state), each context, each other kind of credential, the version, functionId, recordInputs, isEnabled, the registered list, a failing integration, onStepFinish, onStepError, the messages of a tool, the messages of approved tools in the end event, the response of an output error, the error after an abort, retries, timeout, toolOrder, inputExamples, title, isProviderExecuted, supportsDeferredResults, the final step.
