# experimental_getBatchStatus

Verdict: VERIFIED. Every item that Blood can express has a comparison. The differences are listed at the end.
SDK source: B:312-347 getBatchStatus, B:497 validateBatchReference, and doGetBatchStatus of GB, OB, AB, OG, XB.
Blood: `batch_status` in provider_batches.blood, `gateway_batch_status` in batch_start.blood.
Tags: [match] a comparison fails if Blood differs. [language] JavaScript only. [stricter] Blood refuses more. [missing] Blood does not have it.
Comparisons: SG = parity/service-gaps.mjs gatewayBatchCases (Gateway), BR = parity/service-gaps.mjs batchResultsCases, EG = parity/experimental-gaps.mjs testBatchGaps (Gateway),
PB = parity/provider-batches.mjs providerStartCases, PR = parity/batch-results.mjs providerResultsCases, PJ = parity/provider-jobs.mjs batchJobCases (list, status, cancel of the four providers).
SG, PB, PR and PJ compare every request (method, address, headers, body, order and waits), the result and every field of the error.
B = ai/src/batch/batch.ts. GB = @ai-sdk/gateway/src/gateway-batch.ts. OB, AB, OG, XB = openai-batch.ts, anthropic-batch.ts, google-batch.ts, xai-batch.ts of the provider packages.

## Options and order
- B:322 a batch of another provider is refused before a request: parameter, value and message; also with an empty and an absent provider. [match] SG, PJ.
- the version of the reference is not checked. [match] parity/service-gaps.mjs gatewayModelCases (`version: 1`).
- B:328 maxRetries absent, 0, 1. Retry-After, exponential waits, a second failure that cannot be retried, RetryError with every attempt. [match] SG, PJ.
- maxRetries negative or a fraction. [language] none: the field is a u64.
- B:337 providerOptions. [language] recorded: no provider reads them for a status (GB:131, OB:374, AB:331, OG:405, XB:370), so Blood has no field.
- the batch ID in the address: encodeURIComponent for OpenAI, Claude and Grok, as it is for Gemini. [match] PJ (`!'()*~`, `a:b+c@d`, emoji, `a/b?c#d%41`).
- provider absent: globalThis.AI_SDK_DEFAULT_PROVIDER or the Gateway (B:430). [language] none: Blood has no global provider. The caller names the service.
- a provider without experimental_batch (B:436). [language] none: BatchVendor has only the four providers, and the Gateway has its own functions.
- timeout (B:76, B:116, B:170, B:324, B:370) and abortSignal during a request. [language] none for the timer: the host Transport has the deadline and the cancellation. An abort that the Transport reports: [match] SG, PB, PR, PJ (`abort: 'request'`, also while a retry waits), with the name and the text of the error, for the Gateway too.
- headers of the call replace headers of the provider, in every letter case. [match] SG (callHeaders), PB, PR, PJ.
- user-agent suffix `ai/7.1.20`. [language] recorded: the user agent names the runtime, so Blood sends its own. Every case removes this header.
- a GatewayError 401 is replaced by the help text with production and development variants (wrapGatewayError). [match] SG (`production`).

## Result
- B:343 the result has no version, id or provider. [match] SG, EG, PJ.
- GB:419 status, rawStatus, requestCounts, error, createdAt, expiresAt, providerMetadata, with null and unknown fields. [match] EG `statusCases`.
- requestCounts are left out if the numbers do not agree. [match] EG, PJ (every provider).
- OB:624 and OB:678 states, OB:715 times in seconds, errors.data[0], file IDs in the metadata. [match] PJ `edits.openai`.
- AB:581 and AB:604 states, counts, metadata. [match] PJ `edits.anthropic`.
- OG:812 and OG:838 states, done without a state, error with number or text code, counts as text. [match] PJ `edits.google`.
- XB:717 states from the counts, the expiry against the clock (also one millisecond), the cancellation message. [match] PJ `edits.xai`.
- unreadable replies and failure bodies of each provider. [match] SG, PJ.

## Differences that remain
- An empty batch ID, and a Google ID that does not start with `batches/`, are refused before a request. [stricter] The SDK sends the request to another address of the API.
- An xAI expiry in another form than RFC 3339, such as `Jan 1 2026`: JavaScript reads it, Blood ignores it. [language]
- HTTPS or localhost is needed for base_url. [stricter]
- A value that fits no member of a union has no `cause`.
