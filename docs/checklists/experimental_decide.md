# experimental_decide (and experimental_evaluate, its alias)

Verdict: VERIFIED for hosts of `AnswerModel` and for the Gateway. The differences are listed at the end.
SDK source: D = ai/src/decide/decide.ts, S = decision-state.ts, V = validate-decision.ts, T = restricted-telemetry-dispatcher.ts, G = @ai-sdk/gateway/src/gateway-decision-model.ts.
Blood: `decide`, `AnswerModel`, `GatewayAnswers` in decide.blood; telemetry_events.blood; decision_validation.blood.
Tags: [match] a comparison fails if Blood differs. [language] JavaScript only. [stricter] Blood refuses more. [missing] Blood does not have it.
DE = parity/decide.mjs cases() (a model of the host: every call, callback, telemetry event, trace event, wait, result and error, in order). DG = parity/decide.mjs gatewayCases() (the real Gateway model over fetch: request, headers, result, error).
experimental_evaluate is the same function (decide/index.ts:30). DE and DG run every case for both names.

## Order
- D:92 providerOptions absent or null becomes {}. [match] DE `options`.
- D:97-108 a question type that the model does not support: DecisionUnsupportedQuestionTypeError, before every callback. [match] DE `supported`.
- V:43-60 state: string, object, parts; not null, not a number. V:63-134 questions: empty, criteria, options, instructions, ranges. The first fault is reported. [match] DE input checks; answers.mjs (2290 cases of the validation).
- D:110 maxRetries default 2; 0, 1, 3; not negative. [match] DE `maxRetries`. A negative number cannot be written in Blood (u64). [language]
- D:112, D:165, D:177 abort before the call, during an attempt, during a wait and after the answer, with the text of each. [match] DE `abort` 0, 1, 2 and `abortWait`; DG `abortWait`.
- D:138 onStart, then the state (S:31), then onDecisionModelCallStart, doDecide, onDecisionModelCallEnd, onEnd. [match] DE: one list of all events.
- D:233 onError has callId and error. [match] DE.
- D:118 tracing span with start, end, IDs and the failure; none when telemetry is off. [match] DE, DG (rows `span`).

## State
- S:40 a string becomes a text part, S:43 another value becomes a json part, S:46 parts. [match] DE `states`.
- S:46-75 file parts: base64, data URL, tagged data, reference, URL. A URL needs the download of the caller. [match] DE `states` with and without `files`.
- S:67 every missed download is reported before the content of a file; text of the error. [match] DE.
- the downloaded file gets its media type; `originalUrl` stays in telemetry. [match] DE `bare`.

## Call and answers
- D:166-175 questions, state, providerOptions, abortSignal, headers with the suffix `ai/7.1.20`. [match] DE, DG. The rest of the user agent names the runtime. [language]
- V:188-331 IDs, types, probabilities, sums with rounding, scores, refusals. [match] DE (`rounding`, `answers`), answers.mjs.
- D:184-190 DecisionRefusalError with the IDs of the refused questions. [match] DE.
- D:195-230 answers, usage (inputTokens, outputTokens, totalTokens only with both), warnings, rounding, providerMetadata, response with the default timestamp and modelId. [match] DE.
- D:199 logWarnings. [language] Blood returns the warnings and writes no log.

## Telemetry
- isEnabled, functionId (also empty), recordInputs, recordOutputs, includeRuntimeContext. [match] DE `telemetry`.
- T: every event with its payload; a DownloadError without the address. [match] DE.
- integrations of one call: the layer of the host gets the events. Several integrations at once: with registerTelemetry (second report).

## Gateway
- address, `ai-model-id`, `ai-decision-model-specification-version`, protocol headers, body with stateParts. [match] DG.
- unsupported file data (URL) is refused by the model. [match] DG.
- providerOptions.gateway is validated (`models` with `when`). [match] DG `models`.
- replies: empty, no JSON, wrong shapes, usage null, partial and with other fields. [match] DG.
- GatewayError for 400, 401, 429, 500, 503; retry-after and retry-after-ms; aborts. [match] DG.

## Proof by a broken Blood
Each of these was broken in a private copy, and the comparison above failed at that field: total tokens, address of a file, text of maxOutputTokens, functionId, default modelId, text of an abort in a wait, rounding, download before the content, outcome of the span, attempt number, telemetry off.

## Differences that remain
- With a download present, empty file data (`''` or `{ type: 'data', data: '' }`), base64 with wrong characters (`'not base64!'`) and `ftp:` URLs are refused by Blood: InvalidArgumentError or DownloadError. The SDK sends the empty data and the `ftp:` URL on, and reports `InvalidCharacterError: Invalid character` of atob for the base64. [stricter]
- A state or an option that JSON cannot carry (undefined, functions, cycles, NaN). [language]
- The models of the provider packages (`openai.decision` and others) and the language-model adapters are not in Blood. A host writes an `AnswerModel`, or uses the Gateway. (not part of this export)
