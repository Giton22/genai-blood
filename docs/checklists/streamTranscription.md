# streamTranscription

Verdict: VERIFIED. SDK source: `ai/src/transcribe/stream-transcribe.ts, model/resolve-model.ts`.
64 lines: 47 [match], 17 without a comparison and with a reason. How many lines had no comparison before was not measured.

Tags: [match] the named comparison fails if Blood differs. [host] the caller supplies the value in Blood, or no result shows it. [language] JavaScript only. [stricter] Blood refuses more. [unreachable] no input reaches the line. [internal] a hook that only the SDK itself uses. [telemetry] compared by the telemetry owner. [missing] a difference that is still open.
Proof of each [match] line: the SDK behaviour of that line was changed in memory, and the comparison then failed. The number is the count of cases that failed.

- stream-transcribe.ts:125 providerOptions is an empty object by default. [match] media-gaps.mjs testMediaGaps, operation model-gaps (72)
- resolve-model.ts:80 a model name is resolved by the global provider. [language] none: A Blood Endpoint is always a value with a provider and a model. There is no global provider for a bare model name.
- resolve-model.ts:84 a transcription model of version v4 is accepted. [match] media-gaps.mjs testMediaGaps, operation model-gaps (74)
- resolve-model.ts:84 a transcription model of version v3 is accepted. [match] media-gaps.mjs testMediaGaps, operation model-gaps (2)
- resolve-model.ts:84 a transcription model of version v2 is accepted. [match] media-gaps.mjs testMediaGaps, operation model-gaps (2)
- resolve-model.ts:86 other versions are refused before anything else. [match] media-gaps.mjs testMediaGaps, operation model-gaps (4)
- resolve-model.ts:87 that failure has the version. [match] media-gaps.mjs testMediaGaps, operation model-gaps (4)
- resolve-model.ts:88 that failure has the provider. [match] media-gaps.mjs testMediaGaps, operation model-gaps (4)
- resolve-model.ts:89 that failure has the model ID. [match] media-gaps.mjs testMediaGaps, operation model-gaps (4)
- as-transcription-model-v3.ts:5 a version 2 model gives a compatibility warning. [language] none: The SDK prints warnings to the console. Blood has no global logger; the warnings are in the result.
- as-transcription-model-v4.ts:47 a streaming model of version 2 or 3 gets the call as it is. [match] media-gaps.mjs testMediaGaps, operation model-gaps (2)
- stream-transcribe.ts:128 a provider without these models. [language] none: A Blood Endpoint is always a value with a provider and a model. There is no global provider for a bare model name.
- stream-transcribe.ts:132 a model that cannot stream is refused, after its version. [match] media-gaps.mjs testMediaGaps, operation model-gaps (3)
- stream-transcribe.ts:134 that failure names the function. [match] media-gaps.mjs testMediaGaps, operation model-gaps (3)
- stream-transcribe.ts:136 that failure names the provider and the model. [match] media-gaps.mjs testMediaGaps, operation model-gaps (3)
- stream-transcribe.ts:138 with a model name the message has more help. [language] none: A Blood Endpoint is always a value with a provider and a model. There is no global provider for a bare model name.
- stream-transcribe.ts:147 the headers of the call are kept. [match] media-gaps.mjs testMediaGaps, operation model-gaps (1)
- stream-transcribe.ts:148 the user agent ends with the SDK version. [match] media-gaps.mjs testMediaGaps, operation model-gaps (74)
- stream-transcribe.ts:399 the audio source is cancelled after a failure. [host] none: The host reads the live audio in its own StreamingMediaModel and stops there.
- stream-transcribe.ts:361 the model gets inputAudioFormat. [match] media-gaps.mjs testMediaGaps, operation model-gaps (74)
- stream-transcribe.ts:362 the model gets providerOptions. [match] media-gaps.mjs testMediaGaps, operation model-gaps (74)
- stream-transcribe.ts:368 the model gets the headers. [match] media-gaps.mjs testMediaGaps, operation model-gaps (74)
- stream-transcribe.ts:369 the model gets includeRawChunks, and no key without it. [match] media-gaps.mjs testMediaGaps, operation model-gaps (2)
- stream-transcribe.ts:364 the model gets the abort signal. [match] media-gaps.mjs testMediaGaps, operation model-gaps (3)
- stream-transcribe.ts:335 a reader that stops reading aborts the model. [host] none: A Blood host stops with MediaSink.cancelled, or with a failure of on_part. Both end the call.
- stream-transcribe.ts:372 a stream that opens after that is cancelled. [host] none: The call of Blood runs in one task, so nothing opens after the stop.
- stream-transcribe.ts:250 stream-start gives the warnings, which stay valid when the call fails later. [match] media-gaps.mjs testMediaGaps, operation model-gaps (64)
- stream-transcribe.ts:217 warnings are logged. [language] none: The SDK prints warnings to the console. Blood has no global logger; the warnings are in the result.
- stream-transcribe.ts:256 response-metadata replaces timestamp, and keeps the earlier one without it. [match] media-gaps.mjs testMediaGaps, operation model-gaps (5)
- stream-transcribe.ts:257 response-metadata replaces modelId, and keeps the earlier one without it. [match] media-gaps.mjs testMediaGaps, operation model-gaps (20)
- stream-transcribe.ts:258 response-metadata replaces headers. [match] media-gaps.mjs testMediaGaps, operation model-gaps (5)
- stream-transcribe.ts:258 response-metadata without headers keeps the earlier value. [match] media-gaps.mjs testMediaGaps, operation model-gaps (12)
- stream-transcribe.ts:263 a transcript-delta part is passed on. [match] media-gaps.mjs testMediaGaps, operation model-gaps (55)
- stream-transcribe.ts:264 a transcript-partial part is passed on. [match] media-gaps.mjs testMediaGaps, operation model-gaps (53)
- stream-transcribe.ts:265 a transcript-final part is passed on. [match] media-gaps.mjs testMediaGaps, operation model-gaps (52)
- stream-transcribe.ts:266 a raw part is passed on. [match] media-gaps.mjs testMediaGaps, operation model-gaps (55)
- stream-transcribe.ts:272 an error of the provider is the cause of a later failure. [match] media-gaps.mjs testMediaGaps, operation model-gaps (2)
- stream-transcribe.ts:271 an error part is passed on, and the stream goes on. [match] media-gaps.mjs testMediaGaps, operation model-gaps (8)
- stream-transcribe.ts:279 without stream-start the warnings are an empty list. [match] media-gaps.mjs testMediaGaps, operation model-gaps (7)
- stream-transcribe.ts:278 finish does not replace earlier warnings. [match] media-gaps.mjs testMediaGaps, operation model-gaps (49)
- stream-transcribe.ts:229 the failure without a result has the last error as its cause. [match] media-gaps.mjs testMediaGaps, operation model-gaps (2)
- stream-transcribe.ts:230 that failure has the response. [match] media-gaps.mjs testMediaGaps, operation model-gaps (15)
- stream-transcribe.ts:282 a finish without text fails, also with an empty text. [match] media-gaps.mjs testMediaGaps, operation model-gaps (2)
- stream-transcribe.ts:329 the end of the stream without finish is a failure. [match] media-gaps.mjs testMediaGaps, operation model-gaps (27)
- stream-transcribe.ts:286 the result has text, also when the stream breaks after finish. [match] media-gaps.mjs testMediaGaps, operation model-gaps (53)
- stream-transcribe.ts:287 the result has segments, also when the stream breaks after finish. [match] media-gaps.mjs testMediaGaps, operation model-gaps (53)
- stream-transcribe.ts:288 the result has language, also when the stream breaks after finish. [match] media-gaps.mjs testMediaGaps, operation model-gaps (53)
- stream-transcribe.ts:289 the result has durationInSeconds, also when the stream breaks after finish. [match] media-gaps.mjs testMediaGaps, operation model-gaps (53)
- stream-transcribe.ts:290 the result has the response as it is at finish. [match] media-gaps.mjs testMediaGaps, operation model-gaps (53)
- stream-transcribe.ts:291 the result has the provider metadata, or an empty object. [match] media-gaps.mjs testMediaGaps, operation model-gaps (52)
- stream-transcribe.ts:380 the response has the timestamp of the provider, or the start of the call. [match] media-gaps.mjs testMediaGaps, operation model-gaps (3)
- stream-transcribe.ts:209 the start of the call is the first timestamp. [match] media-gaps.mjs testMediaGaps, operation model-gaps (65)
- stream-transcribe.ts:381 the response has the model ID of the provider, or that of the model. [match] media-gaps.mjs testMediaGaps, operation model-gaps (4)
- stream-transcribe.ts:382 the response has the headers of the provider. [match] media-gaps.mjs testMediaGaps, operation model-gaps (6)
- stream-transcribe.ts:390 a failure of the provider ends the call with that error, also after finish. [match] media-gaps.mjs testMediaGaps, operation model-gaps (2)
- stream-transcribe.ts:389 an empty failure has a general message. [language] none: A failure in Blood is always a value.
- stream-transcribe.ts:203 values that are not known are rejected with that error. [language] none: Blood gives one typed result when the call ends, not promises. MediaSink.on_warnings and MediaSink.on_finish give the values that are known earlier.
- stream-transcribe.ts:412 reading a value starts the stream. [language] none: Blood gives one typed result when the call ends, not promises. MediaSink.on_warnings and MediaSink.on_finish give the values that are known earlier.
- stream-transcribe.ts:428 a second reader is refused. [language] none: Blood gives the parts to one MediaSink, so there is no second reader and no order of access.
- stream-transcribe.ts:355 the start event. [telemetry] none: Another owner has telemetry. These calls have no callbacks of their own, so only a telemetry integration sees the event.
- stream-transcribe.ts:319 the end event, with the size of the audio. [telemetry] none: Another owner has telemetry. These calls have no callbacks of their own, so only a telemetry integration sees the event.
- stream-transcribe.ts:393 onError gets a failure once. [telemetry] none: Another owner has telemetry. These calls have no callbacks of their own, so only a telemetry integration sees the event.
- stream-transcribe.ts:508 the size of base64 audio, without white space and padding. [telemetry] none: Another owner has telemetry. These calls have no callbacks of their own, so only a telemetry integration sees the event.
- stream-transcribe.ts:364 a model that does not listen to the abort. [stricter] none: The SDK then reads on to the end and gives the result. A Blood provider has no signal, so MediaFeed.push ends the call with AbortError. With a model that listens both give AbortError, which is compared.
