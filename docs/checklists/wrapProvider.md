# wrapProvider

Verdict: VERIFIED. SDK source: `ai/src/middleware/wrap-provider.ts`.
18 lines: 15 [match], 3 without a comparison and with a reason. 2 [match] lines had no comparison before.

Tags: [match] the named comparison fails if Blood differs. [host] the caller supplies the value in Blood, or no result shows it. [language] JavaScript only. [stricter] Blood refuses more. [missing] a difference that is still open.
Proof of each [match] line: the SDK behaviour of that line was changed in memory, and the comparison then failed. The number is the count of cases that failed. (new) means that the comparisons of a03b201 did not notice the same change.

- wrap-provider.ts:29 a provider of an older version is converted. [match] registry-middleware.mjs testRegistryMiddleware, operation registry-wrap (17); provider-gaps.mjs testProviderGaps, operation provider-resolve (16)
- wrap-provider.ts:34 languageModel: the middleware wraps every language model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (90); model-gaps.mjs testModelGaps, operation model-gaps (90)
- wrap-provider.ts:34 languageModel: the model ID reaches the provider. [match] provider-gaps.mjs testProviderGaps, operation provider-resolve (48) (new)
- wrap-provider.ts:37 embeddingModel: passed on without middleware. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (51); model-gaps.mjs testModelGaps, operation model-gaps (51)
- wrap-provider.ts:41 imageModel: the image middleware wraps every image model. [match] model-gaps.mjs testModelGaps, operation model-gaps (48); provider-gaps.mjs testProviderGaps, operation registry-wrap (45)
- wrap-provider.ts:41 imageModel: without image middleware the model stays the same. [match] provider-gaps.mjs testProviderGaps, operation provider-resolve (6); provider-gaps.mjs testProviderGaps, operation registry-wrap (1)
- wrap-provider.ts:47 transcriptionModel: passed on without middleware. [match] provider-gaps.mjs testProviderGaps, operation provider-resolve (48); model-gaps.mjs testModelGaps, operation model-gaps (30)
- wrap-provider.ts:48 speechModel: passed on without middleware. [match] provider-gaps.mjs testProviderGaps, operation provider-resolve (48); registry-middleware.mjs testRegistryMiddleware, operation registry-wrap (3)
- wrap-provider.ts:49 rerankingModel: passed on without middleware. [match] provider-gaps.mjs testProviderGaps, operation provider-resolve (32); registry-middleware.mjs testRegistryMiddleware, operation registry-wrap (3)
- wrap-provider.ts:47 transcriptionModel of a provider without it: undefined, and a call throws TypeError. [stricter] none: ProviderMiddleware.resolve fails with AI_NoSuchModelError, native test "a provider that refuses a model reports the ID it was given".
- wrap-provider.ts:48 speechModel of a provider without it: undefined, and a call throws TypeError. [stricter] none: ProviderMiddleware.resolve fails with AI_NoSuchModelError, native test "a provider that refuses a model reports the ID it was given".
- wrap-provider.ts:49 rerankingModel of a provider without it: undefined, and a call throws TypeError. [stricter] none: ProviderMiddleware.resolve fails with AI_NoSuchModelError, native test "a provider that refuses a model reports the ID it was given".
- wrap-provider.ts:50 files: passed on when the provider has it. [match] registry-middleware.mjs testRegistryMiddleware, operation registry-wrap (1)
- wrap-provider.ts:51 skills: passed on when the provider has it. [match] registry-middleware.mjs testRegistryMiddleware, operation registry-wrap (1)
- wrap-provider.ts:50 files: absent when the provider does not have it. [match] registry-middleware.mjs testRegistryMiddleware, operation registry-wrap (2)
- wrap-provider.ts:51 skills: absent when the provider does not have it. [match] registry-middleware.mjs testRegistryMiddleware, operation registry-wrap (2)
- wrap-provider.ts:31 a decision, extraction or video model of the provider is not passed on. [match] registry-middleware.mjs testRegistryMiddleware, operation registry-wrap (9)
- wrap-provider.ts:34 a failure of the provider factory is passed on with its model ID. [match] provider-gaps.mjs testProviderGaps, operation provider-resolve (42) (new)
