# experimental_extract

Verdict: VERIFIED for hosts of `AnswerModel` and for the Gateway. The differences are listed at the end.
SDK source: E = ai/src/extract/extract.ts, V = validate-extraction.ts, T = restricted-telemetry-dispatcher.ts, S = decide/decision-state.ts, G = @ai-sdk/gateway/src/gateway-extraction-model.ts.
Blood: `extract`, `AnswerModel`, `GatewayAnswers` in decide.blood; telemetry_events.blood; decision_validation.blood.
Tags: [match] a comparison fails if Blood differs. [language] JavaScript only. [stricter] Blood refuses more. [missing] Blood does not have it.
DE = parity/decide.mjs cases(), DG = parity/decide.mjs gatewayCases(), both with `mode: 'extract'`.

- E:45 maxOutputTokens below 1: InvalidArgumentError before every callback. [match] DE.
- V:118-180 referenceDate as a real date (2026-02-30 is refused), fields empty, instructions, types, list items. [match] DE, answers.mjs.
- E:109 a field type that the model does not support: ExtractionUnsupportedFieldTypeError. [match] DE.
- state, download, order of the events, retries, aborts: as in experimental_decide. [match] DE.
- E:166-190 the call has fields, state, referenceDate, reasoning, maxOutputTokens, providerOptions, headers. [match] DE, DG.
- E:192-212 an empty value becomes null, also in a list and in its items; pNull and guess stay. [match] DE (`value: ''`, `[]`, lists).
- V:186-283 types of the values, confidence, guess, source ranges, items. [match] DE, answers.mjs.
- E:217 ExtractionRefusalError with the IDs. [match] DE.
- E:225-262 answers, usage with totalTokens, warnings, providerMetadata, response defaults; no rounding. [match] DE.
- T: telemetry has no provider options, no headers, and `[redacted]` for the address of a file; the onStart and onEnd of the caller have the full event. [match] DE.
- G: body, headers, replies, errors. The error `AI_ExtractionUnsupportedFieldTypeError` of the Gateway becomes that error with the field. [match] DG.
- G: warnings of an unknown type become `{ type: 'other' }`. [match] DG.

## Proof by a broken Blood
Each of these was broken in a private copy, and the comparison above failed at that field: redacted address of a file, refused field of the Gateway, provider options in telemetry, empty values.

## Differences that remain
- As in experimental_decide: empty and wrong base64, `ftp:` URLs [stricter]; values without JSON form, the start of the user agent [language]; models of provider packages.
