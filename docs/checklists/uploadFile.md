# uploadFile

Verdict: VERIFIED. SDK source: `ai/src/upload-file/upload-file.ts`.
29 lines: 23 [match], 6 without a comparison and with a reason. 3 [match] lines had no comparison before.

Tags: [match] the named comparison fails if Blood differs. [host] the caller supplies the value in Blood, or no result shows it. [language] JavaScript only. [stricter] Blood refuses more. [missing] a difference that is still open.
Proof of each [match] line: the SDK behaviour of that line was changed in memory, and the comparison then failed. The number is the count of cases that failed. (new) means that the comparisons of a03b201 did not notice the same change.

- upload-file.ts:65 data: bytes without a tag are data. [match] media-gaps.mjs testMediaGaps, operation model-gaps (751)
- upload-file.ts:65 data: a text without a tag is base64. [match] media-gaps.mjs testMediaGaps, operation model-gaps (42) (new)
- upload-file.ts:71 mediaType: the option wins over detection. [match] media-gaps.mjs testMediaGaps, operation model-gaps (117); provider-gaps.mjs testProviderGaps, operation provider-gap (25)
- upload-file.ts:73 mediaType: text/plain for the form 'text'. [match] media-gaps.mjs testMediaGaps, operation model-gaps (15) (new)
- upload-file.ts:74 data: the form 'stream', application/octet-stream without a media type. [stricter] none: Blood takes bytes. Accepted by the coordinator. For the same bytes openai and xai send another multipart: the text fields come before the file, and a quote in the file name is \" and not %22. anthropic fails with AI_UnsupportedFunctionalityError for a stream.
- upload-file.ts:76 mediaType: detected from the bytes. [match] media-gaps.mjs testMediaGaps, operation model-gaps (148)
- upload-file.ts:77 mediaType: text/plain for bytes that look like text, else application/octet-stream. [match] media-gaps.mjs testMediaGaps, operation model-gaps (366)
- upload-file.ts:159 mediaType: the first 512 bytes decide. [match] media-gaps.mjs testMediaGaps, operation model-gaps (4)
- upload-file.ts:159 mediaType: byte 513 does not count. [match] media-gaps.mjs testMediaGaps, operation model-gaps (4)
- upload-file.ts:160 mediaType: only the start of a base64 text is decoded. [host] none: Same result as the first 512 bytes; Blood decodes first.
- upload-file.ts:170 mediaType: empty data is no text. [match] media-gaps.mjs testMediaGaps, operation model-gaps (12) (new)
- upload-file.ts:175 mediaType: a control byte except tab, line feed and carriage return is no text. [match] media-gaps.mjs testMediaGaps, operation model-gaps (16)
- upload-file.ts:175 mediaType: a control byte makes the data binary. [match] media-gaps.mjs testMediaGaps, operation model-gaps (64)
- upload-file.ts:84 api: a files object or a provider with files(). [language] none: upload_file_checked takes an endpoint, which names the provider.
- upload-file.ts:90 api: a provider without files() fails. [stricter] none: No Blood provider value without uploads reaches the call. The registry has its own message, compared under createProviderRegistry.
- upload-file.ts:97 filename: reaches the provider. [match] media-gaps.mjs testMediaGaps, operation model-gaps (511); provider-gaps.mjs testProviderGaps, operation provider-gap (23)
- upload-file.ts:99 headers: reaches the provider. [match] media-gaps.mjs testMediaGaps, operation model-gaps (12)
- upload-file.ts:100 providerOptions: reaches the provider. [match] media-gaps.mjs testMediaGaps, operation model-gaps (193); provider-gaps.mjs testProviderGaps, operation provider-gap (6)
- upload-file.ts:98 abortSignal: reaches the provider. [host] none: Transport.cancelled; soundCallCases of media-gaps.mjs compare a call that is stopped before it starts.
- upload-file.ts:106 a failed call cancels the stream. [stricter] none: No stream form.
- upload-file.ts:108 a failure of the provider is passed on. [match] media-gaps.mjs testMediaGaps, operation model-gaps (300)
- upload-file.ts:112 result: providerReference. [match] media-gaps.mjs testMediaGaps, operation model-gaps (395); provider-gaps.mjs testProviderGaps, operation provider-gap (25)
- upload-file.ts:113 result: mediaType. [match] media-gaps.mjs testMediaGaps, operation model-gaps (607); provider-gaps.mjs testProviderGaps, operation provider-gap (25)
- upload-file.ts:114 result: filename. [match] media-gaps.mjs testMediaGaps, operation model-gaps (392); provider-gaps.mjs testProviderGaps, operation provider-gap (24)
- upload-file.ts:115 result: byteSize. [match] media-gaps.mjs testMediaGaps, operation model-gaps (385); provider-gaps.mjs testProviderGaps, operation provider-gap (18)
- upload-file.ts:116 result: createdAt. [match] media-gaps.mjs testMediaGaps, operation model-gaps (385); provider-gaps.mjs testProviderGaps, operation provider-gap (21)
- upload-file.ts:117 result: expiresAt. [match] media-gaps.mjs testMediaGaps, operation model-gaps (174); provider-gaps.mjs testProviderGaps, operation provider-gap (19)
- upload-file.ts:118 result: providerMetadata. [match] media-gaps.mjs testMediaGaps, operation model-gaps (395); provider-gaps.mjs testProviderGaps, operation provider-gap (25)
- upload-file.ts:119 result: warnings. [match] media-gaps.mjs testMediaGaps, operation model-gaps (395); provider-gaps.mjs testProviderGaps, operation provider-gap (25)
