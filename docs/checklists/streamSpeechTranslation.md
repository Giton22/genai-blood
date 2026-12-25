# streamSpeechTranslation

Verdict: VERIFIED. SDK source: `ai/src/translate/stream-translate.ts, model/resolve-model.ts`.
60 lines: 49 [match], 11 without a comparison and with a reason. How many lines had no comparison before was not measured.

Tags: [match] the named comparison fails if Blood differs. [host] the caller supplies the value in Blood, or no result shows it. [language] JavaScript only. [stricter] Blood refuses more. [unreachable] no input reaches the line. [internal] a hook that only the SDK itself uses. [telemetry] compared by the telemetry owner. [missing] a difference that is still open.
Proof of each [match] line: the SDK behaviour of that line was changed in memory, and the comparison then failed. The number is the count of cases that failed.

- stream-translate.ts:121 providerOptions is an empty object by default. [match] media-gaps.mjs testMediaGaps, operation model-gaps (71)
- resolve-model.ts:99 a model name is resolved by the global provider, or fails without translation models. [language] none: A Blood Endpoint is always a value with a provider and a model. There is no global provider for a bare model name.
- resolve-model.ts:117 only version 4 is accepted. [match] media-gaps.mjs testMediaGaps, operation model-gaps (2)
- resolve-model.ts:120 that failure has the version. [match] media-gaps.mjs testMediaGaps, operation model-gaps (4)
- resolve-model.ts:121 that failure has the provider. [match] media-gaps.mjs testMediaGaps, operation model-gaps (4)
- resolve-model.ts:122 that failure has the model ID. [match] media-gaps.mjs testMediaGaps, operation model-gaps (4)
- stream-translate.ts:124 a model without doStream gives a TypeError. [stricter] none: The type of the model has doStream, so this input has no SDK result. Blood fails with AI_UnsupportedFunctionalityError.
- stream-translate.ts:127 the headers of the call are kept. [match] media-gaps.mjs testMediaGaps, operation model-gaps (1)
- stream-translate.ts:128 the user agent ends with the SDK version. [match] media-gaps.mjs testMediaGaps, operation model-gaps (73)
- stream-translate.ts:323 the audio source is cancelled after a failure. [host] none: The host reads the live audio in its own StreamingMediaModel and stops there.
- stream-translate.ts:289 the model gets inputAudioFormat. [match] media-gaps.mjs testMediaGaps, operation model-gaps (73)
- stream-translate.ts:290 the model gets targetLanguage. [match] media-gaps.mjs testMediaGaps, operation model-gaps (73)
- stream-translate.ts:291 the model gets sourceLanguage. [match] media-gaps.mjs testMediaGaps, operation model-gaps (73)
- stream-translate.ts:292 the model gets outputAudioFormat. [match] media-gaps.mjs testMediaGaps, operation model-gaps (73)
- stream-translate.ts:293 the model gets providerOptions. [match] media-gaps.mjs testMediaGaps, operation model-gaps (73)
- stream-translate.ts:296 the model gets the headers. [match] media-gaps.mjs testMediaGaps, operation model-gaps (73)
- stream-translate.ts:297 the model gets includeRawChunks, and no key without it. [match] media-gaps.mjs testMediaGaps, operation model-gaps (2)
- stream-translate.ts:295 the model gets the abort signal. [match] media-gaps.mjs testMediaGaps, operation model-gaps (3)
- stream-translate.ts:273 a reader that stops reading aborts the model. [host] none: A Blood host stops with MediaSink.cancelled, or with a failure of on_part. Both end the call.
- stream-translate.ts:300 a stream that opens after that is cancelled. [host] none: The call of Blood runs in one task, so nothing opens after the stop.
- stream-translate.ts:206 stream-start gives the warnings, which stay valid when the call fails later. [match] media-gaps.mjs testMediaGaps, operation model-gaps (63)
- stream-translate.ts:167 warnings are logged. [language] none: The SDK prints warnings to the console. Blood has no global logger; the warnings are in the result.
- stream-translate.ts:212 response-metadata replaces timestamp, and keeps the earlier one without it. [match] media-gaps.mjs testMediaGaps, operation model-gaps (5)
- stream-translate.ts:213 response-metadata replaces modelId, and keeps the earlier one without it. [match] media-gaps.mjs testMediaGaps, operation model-gaps (20)
- stream-translate.ts:214 response-metadata replaces headers. [match] media-gaps.mjs testMediaGaps, operation model-gaps (5)
- stream-translate.ts:214 response-metadata without headers keeps the earlier value. [match] media-gaps.mjs testMediaGaps, operation model-gaps (12)
- stream-translate.ts:225 a output-text-delta part is passed on. [match] media-gaps.mjs testMediaGaps, operation model-gaps (52)
- stream-translate.ts:226 a output-text-final part is passed on. [match] media-gaps.mjs testMediaGaps, operation model-gaps (52)
- stream-translate.ts:227 a source-transcript-delta part is passed on. [match] media-gaps.mjs testMediaGaps, operation model-gaps (54)
- stream-translate.ts:228 a source-transcript-partial part is passed on. [match] media-gaps.mjs testMediaGaps, operation model-gaps (54)
- stream-translate.ts:229 a source-transcript-final part is passed on. [match] media-gaps.mjs testMediaGaps, operation model-gaps (54)
- stream-translate.ts:230 a raw part is passed on. [match] media-gaps.mjs testMediaGaps, operation model-gaps (54)
- stream-translate.ts:220 an audio part is passed on, and counts as output. [match] media-gaps.mjs testMediaGaps, operation model-gaps (4)
- stream-translate.ts:219 an audio part is passed on. [match] media-gaps.mjs testMediaGaps, operation model-gaps (57)
- stream-translate.ts:261 a part of an unknown type fails. [match] media-gaps.mjs testMediaGaps, operation model-gaps (8)
- stream-translate.ts:236 an error of the provider is the cause of a later failure. [match] media-gaps.mjs testMediaGaps, operation model-gaps (2)
- stream-translate.ts:235 an error part is passed on, and the stream goes on. [match] media-gaps.mjs testMediaGaps, operation model-gaps (8)
- stream-translate.ts:243 without stream-start the warnings are an empty list. [match] media-gaps.mjs testMediaGaps, operation model-gaps (7)
- stream-translate.ts:242 finish does not replace earlier warnings. [match] media-gaps.mjs testMediaGaps, operation model-gaps (48)
- stream-translate.ts:193 the failure without a result has the last error as its cause. [match] media-gaps.mjs testMediaGaps, operation model-gaps (2)
- stream-translate.ts:194 that failure has the response. [match] media-gaps.mjs testMediaGaps, operation model-gaps (11)
- stream-translate.ts:246 a finish without audio and without text fails. [match] media.mjs testMedia, operation media (3)
- stream-translate.ts:246 with audio the text can be missing. [match] media-gaps.mjs testMediaGaps, operation model-gaps (4)
- stream-translate.ts:267 the end of the stream without finish is a failure. [match] media-gaps.mjs testMediaGaps, operation model-gaps (25)
- stream-translate.ts:250 the result has sourceText, also when the stream breaks after finish. [match] media-gaps.mjs testMediaGaps, operation model-gaps (56)
- stream-translate.ts:251 the result has translationText, also when the stream breaks after finish. [match] media-gaps.mjs testMediaGaps, operation model-gaps (56)
- stream-translate.ts:252 the result has durationInSeconds, also when the stream breaks after finish. [match] media-gaps.mjs testMediaGaps, operation model-gaps (56)
- stream-translate.ts:253 the result has usage, also when the stream breaks after finish. [match] media-gaps.mjs testMediaGaps, operation model-gaps (56)
- stream-translate.ts:254 the result has the response as it is at finish. [match] media-gaps.mjs testMediaGaps, operation model-gaps (56)
- stream-translate.ts:255 the result has the provider metadata, or an empty object. [match] media-gaps.mjs testMediaGaps, operation model-gaps (55)
- stream-translate.ts:308 the response has the timestamp of the provider, or the start of the call. [match] media-gaps.mjs testMediaGaps, operation model-gaps (3)
- stream-translate.ts:160 the start of the call is the first timestamp. [match] media-gaps.mjs testMediaGaps, operation model-gaps (64)
- stream-translate.ts:309 the response has the model ID of the provider, or that of the model. [match] media-gaps.mjs testMediaGaps, operation model-gaps (4)
- stream-translate.ts:310 the response has the headers of the provider. [match] media-gaps.mjs testMediaGaps, operation model-gaps (6)
- stream-translate.ts:317 a failure of the provider ends the call with that error, also after finish. [match] media-gaps.mjs testMediaGaps, operation model-gaps (2)
- stream-translate.ts:316 an empty failure has a general message. [language] none: A failure in Blood is always a value.
- stream-translate.ts:154 values that are not known are rejected with that error. [language] none: Blood gives one typed result when the call ends, not promises. MediaSink.on_warnings and MediaSink.on_finish give the values that are known earlier.
- stream-translate.ts:336 reading a value starts the stream. [language] none: Blood gives one typed result when the call ends, not promises. MediaSink.on_warnings and MediaSink.on_finish give the values that are known earlier.
- stream-translate.ts:352 a second reader is refused. [language] none: Blood gives the parts to one MediaSink, so there is no second reader and no order of access.
- stream-translate.ts:295 a model that does not listen to the abort. [stricter] none: The SDK then reads on to the end and gives the result. A Blood provider has no signal, so MediaFeed.push ends the call with AbortError. With a model that listens both give AbortError, which is compared.
