# experimental_startVideo

Verdict: VERIFIED for Gateway models and Veo models of Google. The differences are listed at the end.
SDK source: ai/src/generate-video/start-video.ts (S), generate-video.ts normalizeVideoCallInputs (V), gateway-video-model.ts doStart (GV), google-video-model.ts doStart (OV).
Blood: `gateway_start_video` in video_jobs.blood, `google_start_video` in google_video.blood. `gateway_request` with "video-start" gives the same without `response`.
Tags and comparisons: as in experimental_generateVideo.md. VJ `start` runs each input for Google and for the Gateway.

## Options and order
- S:140 a model without doStart. [language] none: both have it.
- S:147 n: 0, -1, 1.5, "2", null: "Invalid n" with the value as JSON. [match] VJ. The Gateway function had another error before.
- S:155-165 maxVideosPerCall, then the limit of the model; the text has both numbers. [match] VJ (10, 2, 0, 0.5, null; n 100 and 1e20). New in Blood.
- the check of n is before the limit, the limit before the inputs. [match] VJ (`n: 0, maxVideosPerCall: 0`).
- S:173 prompt, image, frameImages, inputReferences and their warnings before the warnings of the provider. [match] VJ, SG `film`.
- aspectRatio, resolution, duration, fps, seed, generateAudio, also empty, 0 and null. [match] VJ, EG, SG.
- providerOptions: Google checks its own (OV:171), the Gateway sends them. [match] VJ.
- maxRetries, Retry-After, a lost connection. [match] VJ, SG.
- abortSignal before a request and while a retry waits, with the text of the error. [match] VJ, SG. The Gateway functions gave one text for both before.
- headers of the call and of the provider. [match] VJ.
- S:182 idempotency key: new for each start, the same for its retries, replaced only by a key of the call, also an empty one. [match] VJ, SG.
- webhookUrl: `callbackUrl` for the Gateway (GV:253), nothing for Google; empty text. [match] VJ, EG.
- user-agent suffix, model as text. [language] recorded.

## Result
- S:215 operation: text or object, as it came. [match] EG, VJ. Google: operationName. [match] VJ.
- S:216 warnings, S:217 providerMetadata (null is left out). [match] EG, VJ.
- S:218 response: timestamp, modelId, headers. [match] VJ; SG compares it too since this task. The reference dropped it before.
- replies that do not have the schema; a reply without a name (OV:376). [match] EG, VJ, SG.

## Differences that remain
- maxVideosPerCall that is no number is refused. [stricter]
- Unknown frameType, a prompt of another type and data that is not base64 are refused. [stricter]
- A Google model name with "/", "..", "?", "#", "%" is refused. [stricter]
- base_url needs HTTPS or localhost. [stricter]
