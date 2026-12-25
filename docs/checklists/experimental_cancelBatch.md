# experimental_cancelBatch

Verdict: VERIFIED. Every item that Blood can express has a comparison. The differences are listed at the end.
SDK source: B:58-91 cancelBatch, B:497 validateBatchReference, and doCancelBatch of GB, OB, AB, OG, XB.
Blood: `cancel_batch` in provider_batches.blood, `gateway_cancel_batch` in batch_start.blood.
Tags: [match] a comparison fails if Blood differs. [language] JavaScript only. [stricter] Blood refuses more. [missing] Blood does not have it.
Comparisons: SG = parity/service-gaps.mjs gatewayBatchCases (Gateway), BR = parity/service-gaps.mjs batchResultsCases, EG = parity/experimental-gaps.mjs testBatchGaps (Gateway),
PB = parity/provider-batches.mjs providerStartCases, PR = parity/batch-results.mjs providerResultsCases, PJ = parity/provider-jobs.mjs batchJobCases (list, status, cancel of the four providers).
SG, PB, PR and PJ compare every request (method, address, headers, body, order and waits), the result and every field of the error.
B = ai/src/batch/batch.ts. GB = @ai-sdk/gateway/src/gateway-batch.ts. OB, AB, OG, XB = openai-batch.ts, anthropic-batch.ts, google-batch.ts, xai-batch.ts of the provider packages.

## Options and order
- B:67 a batch of another provider. [match] SG, PJ.
- B:69 a provider without cancellation. [language] none: all five have it.
- the cancellation is sent once: 503, 429 and a lost connection are not retried, and the error is not a RetryError. [match] SG, PJ (`maxRetries` absent, 0 and 1 on two failures).
- providerOptions. [language] recorded: no provider reads them.
- method, address and body: POST `{}` (OB:381, AB:337, OG:411, XB:376), POST `{batchId}` (GB:224). [match] SG, PJ.
- provider absent: globalThis.AI_SDK_DEFAULT_PROVIDER or the Gateway (B:430). [language] none: Blood has no global provider. The caller names the service.
- a provider without experimental_batch (B:436). [language] none: BatchVendor has only the four providers, and the Gateway has its own functions.
- timeout (B:76, B:116, B:170, B:324, B:370) and abortSignal during a request. [language] none for the timer: the host Transport has the deadline and the cancellation. An abort that the Transport reports: [match] SG, PB, PR, PJ (`abort: 'request'`, also while a retry waits), with the name and the text of the error, for the Gateway too.
- headers of the call replace headers of the provider, in every letter case. [match] SG (callHeaders), PB, PR, PJ.
- user-agent suffix `ai/7.1.20`. [language] recorded: the user agent names the runtime, so Blood sends its own. Every case removes this header.
- a GatewayError 401 is replaced by the help text with production and development variants (wrapGatewayError). [match] SG (`production`).

## Result
- the status of the batch without version, id and provider, for every state of each provider. [match] PJ (each `edits` row also runs as "cancel"), EG.
- Gateway: providerMetadata is kept and null is left out. [match] EG.
- unreadable replies and failure bodies. [match] SG, PJ.

## Differences that remain
- The same as experimental_getBatchStatus: blank and foreign IDs, base_url and the `cause` of unions.
