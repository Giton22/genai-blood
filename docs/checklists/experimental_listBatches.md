# experimental_listBatches

Verdict: VERIFIED. Every item that Blood can express has a comparison. The differences are listed at the end.
SDK source: B:96-149 listBatches, and doListBatches of OB, AB, OG, XB. Blood: `list_batches` in provider_batches.blood.
Tags: [match] a comparison fails if Blood differs. [language] JavaScript only. [stricter] Blood refuses more. [missing] Blood does not have it.
Comparisons: SG = parity/service-gaps.mjs gatewayBatchCases (Gateway), BR = parity/service-gaps.mjs batchResultsCases, EG = parity/experimental-gaps.mjs testBatchGaps (Gateway),
PB = parity/provider-batches.mjs providerStartCases, PR = parity/batch-results.mjs providerResultsCases, PJ = parity/provider-jobs.mjs batchJobCases (list, status, cancel of the four providers).
SG, PB, PR and PJ compare every request (method, address, headers, body, order and waits), the result and every field of the error.
B = ai/src/batch/batch.ts. GB = @ai-sdk/gateway/src/gateway-batch.ts. OB, AB, OG, XB = openai-batch.ts, anthropic-batch.ts, google-batch.ts, xai-batch.ts of the provider packages.

## Options and order
- B:109 a provider without a list: UnsupportedFunctionalityError "batch listing". The Gateway is one. [match] SG (`list`).
- B:120 maxRetries, waits, RetryError. [match] PJ.
- B:131 limit 0, 1, 100, null and absent. [match] PJ `payload`.
- B:132 cursor with characters that need escaping, empty, null and absent. [match] PJ `payload`.
- names of the query values and their order (OB:404, AB:355, OG:429, XB:399). [match] PJ.
- limit negative or a fraction. [language] none: a u64.
- providerOptions. [language] recorded: no provider reads them.
- provider absent: globalThis.AI_SDK_DEFAULT_PROVIDER or the Gateway (B:430). [language] none: Blood has no global provider. The caller names the service.
- a provider without experimental_batch (B:436). [language] none: BatchVendor has only the four providers, and the Gateway has its own functions.
- timeout (B:76, B:116, B:170, B:324, B:370) and abortSignal during a request. [language] none for the timer: the host Transport has the deadline and the cancellation. An abort that the Transport reports: [match] SG, PB, PR, PJ (`abort: 'request'`, also while a retry waits).
- headers of the call replace headers of the provider, in every letter case. [match] SG (callHeaders), PB, PR, PJ.
- user-agent suffix `ai/7.1.20`. [language] recorded: the user agent names the runtime, so Blood sends its own. Every case removes this header.
- a GatewayError 401 is replaced by the help text with production and development variants (wrapGatewayError). [match] SG (`production`).

## Result
- B:137 version 2, id, provider and status fields of each batch, for every state. [match] PJ.
- B:143 nextCursor: absent, null and empty; has_more false, true and absent for OpenAI and Claude. [match] PJ (`next`, `has_more`).
- B:144 providerMetadata of a page. [language] none: none of the four providers returns it.
- unreadable pages, rows that are not a list, bad cursor types. [match] PJ.

## Differences that remain
- base_url needs HTTPS or localhost. [stricter]
- A value that fits no member of a union has no `cause`.
