# experimental_generateVideo

Verdict: VERIFIED for Gateway models and Veo models of Google. The differences are listed at the end.
SDK source: ai/src/generate-video/generate-video.ts (V), @ai-sdk/gateway/src/gateway-video-model.ts (GV), @ai-sdk/google/src/google-video-model.ts (OV).
Blood: video_jobs.blood: `gateway_generate_video_once` (no poll and no webhook), `gateway_generate_video` (poll), `gateway_generate_video_with_webhook` (webhook), `google_generate_video`, `generated_video` (the `video` field).
Tags: [match] a comparison fails if Blood differs. [language] JavaScript only. [stricter] Blood refuses more. [missing] Blood does not have it.
VJ = parity/provider-jobs.mjs videoJobCases (in the test unit parity/service-gaps.mjs). The reference runs on a clock that only timers move, with the default delays of the SDK.
SG = parity/service-gaps.mjs gatewayCases, EG = parity/experimental-gaps.mjs testNativeMediaGaps, ER = parity/errors.mjs.
VJ compares every request, its headers and body, every wait, all fields of the result, and name, message and fields of the error.

## Options
- V:761 prompt text, image, or both; empty text. [match] VJ, SG `film`.
- V:881 image as base64, base64url, data URL, http and https URL; type from the bytes. [match] SG `film`.
- V:132 n: 1 by default; several calls. [match] VJ (n 1 to 9 for Google, 1 to 3 for the Gateway).
- V:132 n 0, negative, null, -0.5: no request, NoVideoGeneratedError with responses []. [match] VJ. Blood refused these before.
- V:133, V:312 maxVideosPerCall; null and absent: 4 for Google (OV:152), no limit for the Gateway (GV:55). [match] VJ. New in Blood.
- V:134-136 aspectRatio, resolution, duration, fps, seed, generateAudio, also empty and 0. [match] VJ, SG, EG.
- V:137 providerOptions, also null. [match] VJ (Google options and Gateway options).
- V:138 maxRetries: start, status and one-shot requests are retried on their own. [match] VJ, SG.
- V:139 abortSignal: before a request, during the wait, with each reply. [match] VJ (`abort`, `abortAt`). Blood waited one interval after an abort before.
- V:140 headers. [match] VJ (Google and Gateway, with headers of the provider).
- V:140 user-agent suffix. [language] recorded: the user agent names the runtime. The comparison removes it.
- V:141 download. [language] recorded: a function; Blood has the service DownloadHost and `Download` with a limit. The address and the failure 404 are compared in VJ.
- poll.intervalMs, poll.timeoutMs with the defaults 5000 and 600000. [match] VJ.
- poll.delay. [language] none: a function; the host has Transport.pause.
- webhook: one URL and one wait for each call. [match] VJ `hook`. New in Blood.
- webhook with a model that has no webhooks (V:541): a warning and polling. [language] none: google_generate_video has no webhook argument.
- V:330 poll or webhook with a model that has no start and status. [language] none: both model kinds have them.
- V:322 a model without any method. [language] none.
- a model ID as text, resolved with the global provider. [language] none.

## Inputs
- V:867 the type of an image without a known signature is image/png. [match] SG `film`.
- frameImages: first_frame replaces the prompt image, last_frame, empty list. [match] VJ, SG.
- inputReferences: text and objects with mediaType; ignored with frames. [match] VJ, SG.
- the two warnings about ignored inputs, once for the whole call, before other warnings. [match] VJ `mixed`, also with several calls.
- OV:85 a URL image is ignored by Google with a warning. [match] VJ.

## One request (GV:69-205)
- which flow runs: no poll and no webhook. [match] VJ `once`. New in Blood: before, only the first inline video was available.
- accept header, also against a header of the caller. [match] VJ.
- only the first event counts; comments, [DONE], CRLF, an event without an end, broken data after it. [match] VJ, SG `job`. Blood refused broken later data before.
- an error event becomes a GatewayError with its status and is retried. [match] VJ, SG.
- schema of videos, warnings and metadata. [match] VJ, EG.

## Start, poll and status (V:509-688)
- V:552 a new idempotency key `aisdk_vid_...` for a start and all its retries. [match] VJ (shape), SG (the same key on a retry).
- only a key of the call replaces it; a key of the provider does not. [match] VJ. Blood sent both keys for the Gateway and kept the key of the provider for Google.
- the key of the call also goes to the status requests. [match] VJ.
- V:595-603 the first wait is before the first status; the last wait is shorter; the timeout before and after a wait. [match] VJ.
- V:618-655 the timeout also ends a retry of a status request. [match] VJ (seven limits around the retry times). Blood waited for the whole retry before.
- V:658 status error, V:684 no result after a webhook, cancelled. [match] VJ.
- V:662-671 warnings and metadata of start and status together. [match] VJ.
- V:583 the wait for the webhook uses poll.timeoutMs; it can arrive at once, at the limit, or never. [match] VJ `hook`.

## Result
- V:391-453 inline, linked and uploaded videos; the type of a link: provider, reply, bytes, MP4. [match] VJ (five reply types, four contents, four provider types).
- V:436 'binary' videos. [language] none: no Gateway or Google reply has them.
- V:458 responses: timestamp, modelId, headers, providerMetadata. [match] VJ. The headers of Gateway replies are new in Blood.
- V:727 metadata of several calls; the lists named videos are joined. [match] VJ.
- V:470 no video at all: NoVideoGeneratedError with the responses. [match] VJ.
- V:483, V:491 video: the first video, or an error if all videos were uploaded. [match] VJ (`video`), ER for first_video.
- V:475 logWarnings. [language] recorded: Blood returns the warnings.

## Differences that remain
- Several calls run at the same time in the SDK. Blood starts one after another and reads the status in rounds, so after a failure it has sent fewer requests. The results have the same order. With webhooks, Blood reads the videos in the order of the calls.
- n that is not whole, above 2^53-1 or no number, and maxVideosPerCall that is not a positive whole number, are refused. [stricter] The SDK sends n 1.5 to the provider and throws RangeError for maxVideosPerCall 0.
- frameType other than first_frame and last_frame, a prompt of another type, and data that is not base64 are refused before a request. [stricter]
- The SDK opens every video address. In Blood the DownloadHost permits each address. [stricter]
- A finished Google address contains the API key, as in the SDK.
- Metadata of a provider that is a list and not an object cannot come from these two providers.
