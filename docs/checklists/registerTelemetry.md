# registerTelemetry

Verdict: PARTIAL. SDK source: `ai/src/telemetry` (R = telemetry-registry.ts, O = telemetry-options.ts, T = telemetry.ts, D = create-telemetry-dispatcher.ts, C = tracing-channel-publisher.ts).
Blood has no global registry. A caller provides `Middleware.trace`, or the trace functions of the model services.
Tags: [match] a comparison fails if Blood differs. [host] the caller does it. [missing] no operation or no evidence.
SG = parity/service-gaps.mjs, GG = parity/gateway-gaps.mjs, EM = parity/embedding.mjs, RR = parity/rerank.mjs, MG = parity/media-gaps.mjs.

## Registration and options
- R registerTelemetry: a global list, one or several integrations, in the order of registration. [host] none: one provided service in Blood.
- O:75 integrations of a call replace the global list. [missing] none.
- O:32 isEnabled false. [missing] none. In Blood the caller does not provide the trace.
- O:40 recordInputs, O:48 recordOutputs. [missing] none: Blood traces carry no prompts and no outputs.
- O:53 functionId. [missing] none.
- O:59 includeRuntimeContext, O:67 includeToolsContext. [missing] none.
- D removal of credentials from events. [language] none: Blood traces never hold headers or options.
- D an integration that throws does not stop the call. [missing] none: a Blood trace function cannot fail.

## Callbacks (T:163-193)
- onStart, onEnd, onError of text calls. [missing] payloads: none. Start, end and error of the spans: [match] SG telemetryCases, GG telemetryCases.
- onStepStart, onStepEnd, onLanguageModelCallStart, onLanguageModelCallEnd. Order and failures: [match] SG telemetryCases. Payloads: [missing] none.
- onToolExecutionStart, onToolExecutionEnd. Order and failures: [match] SG telemetryCases, GG telemetryCases. Payloads: [missing] none.
- onEmbedStart, onEmbedEnd, onError. [match] with payloads: EM testEmbeddings, MG.
- onRerankStart, onRerankEnd, onError. [match] with payloads: RR testRerank, MG.
- onAbort. [missing] none.
- onObjectStepStart, onObjectStepEnd. [missing] none.
- Decision, extraction and stream transcription callbacks. [missing] none.
- Deprecated onStepFinish and onEvaluate names. [missing] none.
- executeLanguageModelCall and executeTool wrappers. [missing] none: a Blood middleware wraps the call itself.

## Diagnostic channel spans (C)
- generateText and streamText with step, languageModelCall and executeTool: names, nesting, order, failures. [match] SG telemetryCases, GG telemetryCases.
- embed, embedMany, rerank, generateSpeech, transcribe. [match] SG spanCases.
- decide, evaluate, extract. [match] SG spanCases (new). Blood had no span for evaluate.
- streamTranscribe. [missing] none: Blood has no such operation.
- The step span of a stream whose request fails: the SDK never ends it, Blood does. Reported as a difference.
- Durable workflow fields. [missing] none.
