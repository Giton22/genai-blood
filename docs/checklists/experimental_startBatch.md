# experimental_startBatch

Verdict: VERIFIED. Every item that Blood can express has a comparison. The differences are listed at the end; they come from the language, from a stricter check, or from a defect of the SDK.
SDK source: B:154-307 startBatch, B:465 validateRequests, and doStartBatch of GB, OB, AB, OG, XB.
Blood: `start_batch` in provider_batch_start.blood (OpenAI, Claude, Gemini, Grok) and `gateway_start_batch` in batch_start.blood (Gateway).
Tags: [match] a comparison fails if Blood differs. [language] JavaScript only. [stricter] Blood refuses more. [missing] Blood does not have it.
Comparisons: SG = parity/service-gaps.mjs gatewayBatchCases (Gateway), BR = parity/service-gaps.mjs batchResultsCases, EG = parity/experimental-gaps.mjs testBatchGaps (Gateway),
PB = parity/provider-batches.mjs providerStartCases, PR = parity/batch-results.mjs providerResultsCases, PJ = parity/provider-jobs.mjs batchJobCases (list, status, cancel of the four providers).
SG, PB, PR and PJ compare every request (method, address, headers, body, order and waits), the result and every field of the error.
B = ai/src/batch/batch.ts. GB = @ai-sdk/gateway/src/gateway-batch.ts. OB, AB, OG, XB = openai-batch.ts, anthropic-batch.ts, google-batch.ts, xai-batch.ts of the provider packages.

## Order of the checks
- B:466 empty list, B:477 blank ID, B:485 duplicate ID; the first bad request is reported. [match] SG, PB (`requests: []`, `ids`).
- B:177-246 the requests are prepared one after another; prompt before tools, before settings. [match] SG (seed 1.5 with messages []; maxOutputTokens 0 with tools that conflict; a bad second request).
- B:236 unknown request type, also absent and a number. [match] SG, PB (`type`).
- B:297 the same tool with another definition; equal definitions with another key order are accepted. [match] SG, PB.
- GB:310, OB:601, OG:920 one model for the batch; AB and XB accept several. [match] SG, PB (`${model}-mini`, three models, an absent model).
- GB:336, OB:107, AB:166 image requests are refused; OG:69 and XB:86 accept them. [match] SG, PB (`type: 'image'`, mixed with text).
- the parameter, the value and the message of each InvalidArgumentError. [match] SG, PB.

## Text requests
- B:184 prompt, messages, system, instructions, allowSystemInMessages. [match] SG `prompts`, PB.
- B:185 tools, toolOrder, provider tools, strict, inputExamples, title, metadata. [match] SG, PB.
- toolsContext and a description function (B:188). [language] none: they are functions or values for functions.
- B:201 maxOutputTokens, temperature, topP, topK, presencePenalty, frequencyPenalty, seed, stopSequences, reasoning, with the checks of integers. [match] SG, PB.
- `null` for each setting, `stopSequences: []` and `['']`, 0, 1 and 1e-7 as the SDK writes them, for two or three models of each provider. [match] SG, PB (`unset`, `others`).
- headers and maxRetries inside a request are ignored. [match] SG (`headers: { a: 'b' }, maxRetries: 4`).
- B:203 files as data, data URL, URL, reference and text. [match] SG, PB.
- B:206 a file URL that the provider cannot read is downloaded. [stricter] none: Blood keeps the URL unless the host gives PromptAssets. It never opens an address by itself.
- B:211 toolChoice. [match] SG, PB.
- B:212 providerOptions of a request. [match] SG, PB.
- B:176 output: text, json, object, array, choice, with name and description. [match] SG `formats`, PB.

## Image requests (Google, xAI)
- B:218 prompt text, images, mask, data URL, URL, empty prompt. [match] PB `images`.
- B:225 n absent, null, 1, 2. B:226-228 size, aspectRatio, seed. [match] PB `images`.
- OG:696-798 options of Gemini images, warnings, refused n. [match] PB `options.google`.
- XB:590-662 options of Grok images, warnings, edit address. [match] PB `options.xai`.

## Requests of each provider
- GB:75-100 body, telemetry redaction, callbackUrl, protocol headers. [match] SG, EG.
- GB:357-411 idempotencyKey of providerOptions.gateway becomes a header and leaves the body. [match] SG (four forms, and with a header of the call).
- OB:232-345 JSON lines, file name, purpose, expires_after, endpoint, completion_window, metadata, output expiry. [match] PB (upload form and batch body).
- OB:351 inputFileExpiresAfter and outputFileExpiresAfter: 3600 to 2592000. [match] PB.
- AB:201-330 betas of the batch, of the requests and of the headers, custom ID rules, speed, fallbacks, thread, telemetry redaction. [match] PB `claude`.
- OG:208-400 inline requests, webhookConfig, upload in two steps from 20 MB. [match] PB `long`: the last size that fits, and one character more.
- OG:320 input files above 2 GB (2147483648 bytes). [match] PB `googleFileBytes`: a file one byte below, at and above the limit. The SDK runs unchanged; the `size` that its limit check reads is raised by 2 GB minus the test limit. Blood gets the test limit through `BatchStartOptions.google_file_bytes`, which can lower the limit but not raise it. provider_batch_start_tests.blood proves the real constant and that the public path uses it.
- XB:261-368 upload, file name, batch name, expiry, reasoning rules of each model, hosted tools. [match] PB `grok`.
- webhookUrl with OpenAI, Claude and Grok: a warning. [match] PB. Empty and null webhookUrl. [match] PB, EG.

## Result
- B:273 version, id, provider, status fields and warnings. [match] SG, EG, PB.
- warnings of a request have its requestId, and warnings of the batch have none. [match] PB.
- B:265 logWarnings. [language] recorded: Blood returns the warnings and writes no log.
- a start is sent once: no retry after 503, 429 or a lost connection, at each step. [match] SG (`maxRetries`), PB `steps`.
- unreadable replies at each step. [match] SG, PB.

## Shared options
- provider absent: globalThis.AI_SDK_DEFAULT_PROVIDER or the Gateway (B:430). [language] none: Blood has no global provider. The caller names the service.
- a provider without experimental_batch (B:436). [language] none: BatchVendor has only the four providers, and the Gateway has its own functions.
- timeout (B:76, B:116, B:170, B:324, B:370) and abortSignal during a request. [language] none for the timer: the host Transport has the deadline and the cancellation. An abort that the Transport reports: [match] SG, PB, PR, PJ (`abort: 'request'`, also while a retry waits), with the name and the text of the error, for the Gateway too.
- headers of the call replace headers of the provider, in every letter case. [match] SG (callHeaders), PB, PR, PJ.
- user-agent suffix `ai/7.1.20`. [language] recorded: the user agent names the runtime, so Blood sends its own. Every case removes this header.
- a GatewayError 401 is replaced by the help text with production and development variants (wrapGatewayError). [match] SG (`production`).

## Proof by a broken Blood
Each of these was broken in a private copy, and the comparison above failed at that field: null settings, null reasoning, size limit of a Google file, text of an abort.

## Differences that remain
- A `content-type` header of the call on a form upload replaces the boundary in the SDK, so the upload is unreadable. Blood keeps its own header. (SDK defect)
- The Google upload address must have the origin of base_url. [stricter]
- xAI: `expires_at` of the uploaded file outside the range of a date throws RangeError in the SDK after the start. Blood leaves the field out. (SDK defect)
- A value that fits no member of a union has no `cause` in Blood. projectJob removes the cause of the SDK for exactly this message.
- A setting of a wrong type that the SDK sends to the provider is refused by Blood. [stricter]
