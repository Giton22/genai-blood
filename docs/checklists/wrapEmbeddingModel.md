# wrapEmbeddingModel

Verdict: VERIFIED. SDK source: `ai/src/middleware/wrap-embedding-model.ts`.
36 lines: 31 [match], 5 without a comparison and with a reason. 3 [match] lines had no comparison before.

Tags: [match] the named comparison fails if Blood differs. [host] the caller supplies the value in Blood, or no result shows it. [language] JavaScript only. [stricter] Blood refuses more. [missing] a difference that is still open.
Proof of each [match] line: the SDK behaviour of that line was changed in memory, and the comparison then failed. The number is the count of cases that failed. (new) means that the comparisons of a03b201 did not notice the same change.

- wrap-embedding-model.ts:46 a model of an older version is converted before wrapping. [host] none: The adapter of this family changes only the version name, not the parameters or results. The calls of v2 and v3 models are compared by model-gaps.mjs testModelGaps, kind version-call.
- wrap-embedding-model.ts:47 one middleware without an array. [language] none: Blood takes a list; a list with one entry is the same case.
- wrap-embedding-model.ts:48 the first middleware is the outermost. [match] around.mjs testAround, operation around (114); provider-gaps.mjs testProviderGaps, operation registry-wrap (54)
- wrap-embedding-model.ts:50 each layer wraps the result of the layer before. [match] around.mjs testAround, operation around (115); provider-gaps.mjs testProviderGaps, operation registry-wrap (80)
- wrap-embedding-model.ts:50 the explicit model ID and provider ID reach every layer, so an inner layer sees them. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (56); model-gaps.mjs testModelGaps, operation model-gaps (18)
- wrap-embedding-model.ts:51 an empty middleware list returns the converted model itself, without the explicit IDs. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (12); registry-middleware.mjs testRegistryMiddleware, operation registry-wrap (2)
- wrap-embedding-model.ts:83 provider: the explicit ID wins over the override. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (62); model-gaps.mjs testModelGaps, operation model-gaps (36)
- wrap-embedding-model.ts:83 provider: the override wins over the model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (62); model-gaps.mjs testModelGaps, operation model-gaps (51)
- wrap-embedding-model.ts:83 provider: an empty text from the explicit ID or the override is kept. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (28); model-gaps.mjs testModelGaps, operation model-gaps (3)
- wrap-embedding-model.ts:83 provider: the override receives the inner model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (50); model-gaps.mjs testModelGaps, operation model-gaps (39)
- wrap-embedding-model.ts:83 provider: an override that gives undefined falls back to the model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (8); model-gaps.mjs testModelGaps, operation model-gaps (3)
- wrap-embedding-model.ts:84 model ID: the explicit ID wins over the override. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (62); model-gaps.mjs testModelGaps, operation model-gaps (36)
- wrap-embedding-model.ts:84 model ID: the override wins over the model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (62); model-gaps.mjs testModelGaps, operation model-gaps (51)
- wrap-embedding-model.ts:84 model ID: an empty text is kept. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (16); model-gaps.mjs testModelGaps, operation model-gaps (3)
- wrap-embedding-model.ts:84 model ID: the override receives the inner model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (50); model-gaps.mjs testModelGaps, operation model-gaps (39)
- wrap-embedding-model.ts:84 model ID: an override that gives undefined falls back to the model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (8); model-gaps.mjs testModelGaps, operation model-gaps (3)
- wrap-embedding-model.ts:86 maxEmbeddingsPerCall: the override wins over the model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (64); model-gaps.mjs testModelGaps, operation model-gaps (39)
- wrap-embedding-model.ts:86 maxEmbeddingsPerCall: the override receives the inner model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (36) (new)
- wrap-embedding-model.ts:86 maxEmbeddingsPerCall: undefined from the override falls back to the model. [match] model-gaps.mjs testModelGaps, operation model-gaps (36); registry-middleware.mjs testRegistryMiddleware, operation registry-wrap (12)
- wrap-embedding-model.ts:92 supportsParallelCalls: the override wins over the model, also with false. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (40); model-gaps.mjs testModelGaps, operation model-gaps (39)
- wrap-embedding-model.ts:92 supportsParallelCalls: the override receives the inner model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (36) (new)
- wrap-embedding-model.ts:92 supportsParallelCalls: undefined from the override falls back to the model. [match] model-gaps.mjs testModelGaps, operation model-gaps (36); registry-middleware.mjs testRegistryMiddleware, operation registry-wrap (12)
- wrap-embedding-model.ts:88 the wrapper keeps the input byte limit of the model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (66); model-gaps.mjs testModelGaps, operation model-gaps (54)
- wrap-embedding-model.ts:90 the wrapper keeps the function that splits provider options for a part of the values. [host] none: In Blood the wrapper leaves the endpoint as it is, and do_embed splits the options itself. Its values are compared with embedMany (part 2).
- wrap-embedding-model.ts:82 the wrapped model has version 'v4'. [host] none: No result shows it: the converted model already gives current results, and Blood converts once, at the endpoint.
- wrap-embedding-model.ts:78 transformParams is optional. [match] around.mjs testAround, operation around (20) (new)
- wrap-embedding-model.ts:78 transformParams receives the inner model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (132); model-gaps.mjs testModelGaps, operation model-gaps (90)
- wrap-embedding-model.ts:78 a failure of transformParams stops the call before the model. [match] around.mjs testAround, operation around (24)
- wrap-embedding-model.ts:73 doEmbed: the changed parameters reach the model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (132); model-gaps.mjs testModelGaps, operation model-gaps (90)
- wrap-embedding-model.ts:101 doEmbed: wrapEmbed receives the changed parameters. [match] model-gaps.mjs testModelGaps, operation model-gaps (60); around.mjs testAround, operation around (57)
- wrap-embedding-model.ts:101 doEmbed: wrapEmbed receives the inner model. [match] around.mjs testAround, operation around (65); model-gaps.mjs testModelGaps, operation model-gaps (60)
- wrap-embedding-model.ts:97 doEmbed: transformParams runs once, also when wrapEmbed calls the model twice. [language] none: A Blood transform is a pure function, so the number of its runs cannot be observed. Blood runs it once per call.
- wrap-embedding-model.ts:104 doEmbed: without wrapEmbed the model is called directly. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (132); model-gaps.mjs testModelGaps, operation model-gaps (30)
- wrap-embedding-model.ts:99 doEmbed: the result of wrapEmbed replaces the result of the model. [match] around.mjs testAround, operation around (132); model-gaps.mjs testModelGaps, operation model-gaps (60)
- wrap-embedding-model.ts:99 doEmbed: a failure of wrapEmbed is passed on. [match] around.mjs testAround, operation around (88)
- wrap-embedding-model.ts:97 doEmbed: a failure of the model reaches wrapEmbed, or the caller without it. [match] around.mjs testAround, operation around (87)
