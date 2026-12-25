# uploadSkill

Verdict: VERIFIED. SDK source: `ai/src/upload-skill/upload-skill.ts`.
11 lines: 9 [match], 2 without a comparison and with a reason. 1 [match] lines had no comparison before.

Tags: [match] the named comparison fails if Blood differs. [host] the caller supplies the value in Blood, or no result shows it. [language] JavaScript only. [stricter] Blood refuses more. [missing] a difference that is still open.
Proof of each [match] line: the SDK behaviour of that line was changed in memory, and the comparison then failed. The number is the count of cases that failed. (new) means that the comparisons of a03b201 did not notice the same change.

- upload-skill.ts:28 api: a skills object or a provider with skills(). [language] none: upload_skill_checked takes an endpoint, which names the provider.
- upload-skill.ts:34 api: a provider without skills() fails. [stricter] none: No Blood provider value without skills reaches the call.
- upload-skill.ts:41 files: bytes without a tag are data. [match] media-gaps.mjs testMediaGaps, operation model-gaps (223)
- upload-skill.ts:41 files: a text without a tag is base64. [match] media-gaps.mjs testMediaGaps, operation model-gaps (2) (new)
- upload-skill.ts:42 files: the form 'text' is kept. [match] media-gaps.mjs testMediaGaps, operation model-gaps (219); provider-gaps.mjs testProviderGaps, operation provider-gap (11)
- upload-skill.ts:39 files: the path of every file. [match] media-gaps.mjs testMediaGaps, operation model-gaps (223); provider-gaps.mjs testProviderGaps, operation provider-gap (11)
- upload-skill.ts:38 files: all files in order. [match] media-gaps.mjs testMediaGaps, operation model-gaps (215); provider-gaps.mjs testProviderGaps, operation provider-gap (11)
- upload-skill.ts:48 displayTitle: reaches the provider. [match] media-gaps.mjs testMediaGaps, operation model-gaps (133); provider-gaps.mjs testProviderGaps, operation provider-gap (11)
- upload-skill.ts:49 providerOptions: reaches the provider. [match] media-gaps.mjs testMediaGaps, operation model-gaps (1)
- upload-skill.ts:46 result: all fields of the provider, unchanged. [match] media-gaps.mjs testMediaGaps, operation model-gaps (104); provider-gaps.mjs testProviderGaps, operation provider-gap (11)
- upload-skill.ts:46 a failure of the provider is passed on. [match] media-gaps.mjs testMediaGaps, operation model-gaps (341)
