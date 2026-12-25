# experimental_getBatchResults

Verdict: VERIFIED for the rows, their order and the failures. The differences are listed at the end.
SDK source: B:352-427 getBatchResults, B:515-743 conversions, and doGetBatchResults of GB, OB, AB, OG, XB.
Blood: `read_batch_results`, `read_batch_results_with_files` in provider_batch_results.blood, `gateway_batch_results`, `gateway_batch_results_with_files` in batch_results.blood.
Tags: [match] a comparison fails if Blood differs. [language] JavaScript only. [stricter] Blood refuses more. [missing] Blood does not have it.
Comparisons: SG = parity/service-gaps.mjs gatewayBatchCases (Gateway), BR = parity/service-gaps.mjs batchResultsCases, EG = parity/experimental-gaps.mjs testBatchGaps (Gateway),
PB = parity/provider-batches.mjs providerStartCases, PR = parity/batch-results.mjs providerResultsCases, PJ = parity/provider-jobs.mjs batchJobCases (list, status, cancel of the four providers).
SG, PB, PR and PJ compare every request (method, address, headers, body, order and waits), the result and every field of the error.
B = ai/src/batch/batch.ts. GB = @ai-sdk/gateway/src/gateway-batch.ts. OB, AB, OG, XB = openai-batch.ts, anthropic-batch.ts, google-batch.ts, xai-batch.ts of the provider packages.

## Options and order
- B:367 a batch of another provider. [match] SG, PR.
- B:409 the status and the first request are retried together; later pages and files are not. [match] SG, PR (failures at each request).
- maxLineBytes: 0, 1, the exact size, one less and one more, wide characters and CRLF. [match] SG (Gateway), PR (four providers).
- provider absent: globalThis.AI_SDK_DEFAULT_PROVIDER or the Gateway (B:430). [language] none: Blood has no global provider. The caller names the service.
- a provider without experimental_batch (B:436). [language] none: BatchVendor has only the four providers, and the Gateway has its own functions.
- timeout (B:76, B:116, B:170, B:324, B:370) and abortSignal during a request. [language] none for the timer: the host Transport has the deadline and the cancellation. An abort that the Transport reports: [match] SG, PB, PR, PJ (`abort: 'request'`, also while a retry waits), with the name and the text of the error, for the Gateway too.
- headers of the call replace headers of the provider, in every letter case. [match] SG (callHeaders), PB, PR, PJ.
- user-agent suffix `ai/7.1.20`. [language] recorded: the user agent names the runtime, so Blood sends its own. Every case removes this header.
- a GatewayError 401 is replaced by the help text with production and development variants (wrapGatewayError). [match] SG (`production`).

## Items (B:515-618)
- text succeeded, failed, cancelled, expired, with error and providerMetadata. [match] EG, BR, PR.
- image succeeded, failed, cancelled: media type from the data, metadata of each image, warnings, response, usage. [match] PR (Google and xAI).
- the Gateway refuses image lines. [match] SG, EG.
- B:694 tool calls: valid input, input that fails the schema, no JSON, empty text, unknown tools, dynamic and provider tools. [match] BR, SG `sets`, PR.
- B:710 content parts: text, reasoning, files, sources, custom parts, approvals, tool results, order. [match] BR, SG, PR.
- a tool result or approval without its call ends the results; earlier rows stay. [match] SG `lost`, BR.
- B:722 text, B:729 finishReason, B:730 rawFinishReason, B:731 usage, B:734 response, B:741 providerMetadata. [match] EG, PR.
- B:640-652 output only after stop, or after another reason with text; never after tool-calls. [match] SG (five reasons, three contents), PR `outputs`.
- B:654 structuredOutputText goes before the text for JSON formats. [match] SG.
- B:675 outputError has message and type. [match] SG, PR.

## Results of each provider
- OB:439 not complete, no files, output file and error file in this order, expired and cancelled lines, HTTP status of a line, all output item types, citations, logprobs, finish reasons, metadata. [match] PR.
- AB:387 not complete, archived, no results URL; all content blocks, callers, citations, stop reasons, usage, containers. [match] PR.
- OG:459 file and inlined results, blocked prompts, code execution, grounding, thoughts, images, keys. [match] PR.
- XB:434 pages of 100 with a token, chat and image results, error codes, cancelled rows, moderation, citations. [match] PR.
- unreadable lines: no JSON, wrong types, `__proto__`; earlier rows stay. [match] SG `damage`, PR.

## Differences that remain
- B:402-426 the SDK returns a stream that the caller can cancel. Blood returns all rows and the failure that ended them. [language]
- A URL in an image result is downloaded by the SDK. Blood needs a DownloadHost; without one the results end with a failure. [stricter]
- Claude: results_url on another origin than base_url is refused. [stricter] The SDK opens it without the key.
- OpenAI and Google: the file names `.` and `..` are refused. [stricter]
- A `created` time outside the range of a date throws RangeError in the SDK. In Blood the results end with an InvalidResponseDataError.
- A call without `input` to a known tool, or to dynamic code execution, crashes the SDK (TypeError, reported as an empty error). Blood returns an invalid call. PR does not use this input. (SDK defect)
