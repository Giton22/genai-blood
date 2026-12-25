# experimental_getVideoStatus

Verdict: VERIFIED for Gateway models and Veo models of Google. The differences are listed at the end.
SDK source: ai/src/generate-video/get-video-status.ts (T), gateway-video-model.ts doStatus (GV), google-video-model.ts doStatus (OV).
Blood: `gateway_video_status` in video_jobs.blood, `google_video_status` in google_video.blood. `gateway_request` with "video-status" gives the same without `response`.
Tags and comparisons: as in experimental_generateVideo.md.

## Options
- T:35 operation: object, text, null. [match] EG, SG.
- headers of the call; an idempotency key is sent only if the caller has one. [match] VJ.
- maxRetries absent, 0, 1, Retry-After, a lost connection. [match] VJ, SG.
- abortSignal before a request and while a retry waits. [match] VJ, SG.
- T:48 a model without doStatus, a model as text, the user-agent suffix. [language] recorded.

## Gateway
- pending, completed, error, cancelled, unknown status. [match] EG, SG, VJ.
- warnings absent, null, bad; a status error has no warnings. [match] EG.
- providerMetadata absent, null, bad `videos`. [match] EG.
- videos: inline, link, uploaded, unknown type, missing fields, unknown fields are removed. [match] EG, VJ.
- response: timestamp, modelId, headers. [match] SG since this task. The reference dropped it before.

## Google
- done absent, null, false, true, text. [match] VJ `state`.
- error with and without a message, before the end of the job. [match] VJ.
- no videos: the text has the operation with the known fields only. [match] VJ.
- samples without a video or address are skipped. [match] VJ.
- the API key is added only on the origin of the base URL. [match] VJ (scheme, port, capitals, look-alike hosts, relative address).
- the key comes from the headers of the provider, not of the call. [match] VJ.
- providerMetadata.google.videos has the address without the key. [match] VJ.
- response: timestamp, modelId, headers. [match] VJ.

## Differences that remain
- A Google operation name that leaves its path (`..`, `//`, `?`, `#`, `%`, a leading `/`) or is empty is refused. [stricter]
- An operation that is absent is sent as null by gateway_video_status. The type of the SDK requires it.
