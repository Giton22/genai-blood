# wrapImageModel

Verdict: VERIFIED. SDK source: `ai/src/middleware/wrap-image-model.ts`.
38 lines: 33 [match], 5 without a comparison and with a reason. 4 [match] lines had no comparison before.

Tags: [match] the named comparison fails if Blood differs. [host] the caller supplies the value in Blood, or no result shows it. [language] JavaScript only. [stricter] Blood refuses more. [missing] a difference that is still open.
Proof of each [match] line: the SDK behaviour of that line was changed in memory, and the comparison then failed. The number is the count of cases that failed. (new) means that the comparisons of a03b201 did not notice the same change.

- wrap-image-model.ts:35 a model of an older version is converted before wrapping. [host] none: The adapter of this family changes only the version name, not the parameters or results. The calls of v2 and v3 models are compared by model-gaps.mjs testModelGaps, kind version-call.
- wrap-image-model.ts:36 one middleware without an array. [language] none: Blood takes a list; a list with one entry is the same case.
- wrap-image-model.ts:37 the first middleware is the outermost. [match] around.mjs testAround, operation around (114); provider-gaps.mjs testProviderGaps, operation registry-wrap (114)
- wrap-image-model.ts:39 each layer wraps the result of the layer before. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (147); around.mjs testAround, operation around (115)
- wrap-image-model.ts:39 the explicit model ID and provider ID reach every layer, so an inner layer sees them. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (56); model-gaps.mjs testModelGaps, operation model-gaps (18)
- wrap-image-model.ts:40 an empty middleware list returns the converted model itself, without the explicit IDs. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (12); registry-middleware.mjs testRegistryMiddleware, operation registry-wrap (2)
- wrap-image-model.ts:87 provider: the explicit ID wins over the override. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (62); model-gaps.mjs testModelGaps, operation model-gaps (36)
- wrap-image-model.ts:87 provider: the override wins over the model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (173); model-gaps.mjs testModelGaps, operation model-gaps (147)
- wrap-image-model.ts:87 provider: an empty text from the explicit ID or the override is kept. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (40); model-gaps.mjs testModelGaps, operation model-gaps (9)
- wrap-image-model.ts:87 provider: the override receives the inner model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (122); model-gaps.mjs testModelGaps, operation model-gaps (114)
- wrap-image-model.ts:87 provider: an override that gives undefined falls back to the model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (32); model-gaps.mjs testModelGaps, operation model-gaps (9)
- wrap-image-model.ts:88 model ID: the explicit ID wins over the override. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (62); model-gaps.mjs testModelGaps, operation model-gaps (36)
- wrap-image-model.ts:88 model ID: the override wins over the model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (173); model-gaps.mjs testModelGaps, operation model-gaps (147)
- wrap-image-model.ts:88 model ID: an empty text is kept. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (28); model-gaps.mjs testModelGaps, operation model-gaps (9)
- wrap-image-model.ts:88 model ID: the override receives the inner model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (122); model-gaps.mjs testModelGaps, operation model-gaps (114)
- wrap-image-model.ts:88 model ID: an override that gives undefined falls back to the model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (32); model-gaps.mjs testModelGaps, operation model-gaps (9)
- wrap-image-model.ts:67 maxImagesPerCall: the override wins over the model. [match] model-gaps.mjs testModelGaps, operation model-gaps (81); registry-middleware.mjs testRegistryMiddleware, operation registry-wrap (66)
- wrap-image-model.ts:67 maxImagesPerCall: the override receives the inner model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (40) (new)
- wrap-image-model.ts:67 maxImagesPerCall: undefined from the override falls back to the model. [match] model-gaps.mjs testModelGaps, operation model-gaps (72); registry-middleware.mjs testRegistryMiddleware, operation registry-wrap (54)
- wrap-image-model.ts:73 maxImagesPerCall as a function keeps the inner model as `this`. [language] none: JavaScript `this`. images.mjs testImages asserts it for the reference; the Blood function receives the endpoint.
- wrap-image-model.ts:78 supportsFileInputs: the override wins, also when it gives undefined. [match] model-gaps.mjs testModelGaps, operation model-gaps (48); registry-middleware.mjs testRegistryMiddleware, operation registry-wrap (38)
- wrap-image-model.ts:78 supportsFileInputs: the override receives the inner model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (40) (new)
- wrap-image-model.ts:79 supportsFileInputs: without an override the value of the model stays. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (116); model-gaps.mjs testModelGaps, operation model-gaps (78)
- wrap-image-model.ts:82 supportsMaskInputs: the override wins, also when it gives undefined. [match] model-gaps.mjs testModelGaps, operation model-gaps (48); registry-middleware.mjs testRegistryMiddleware, operation registry-wrap (38)
- wrap-image-model.ts:82 supportsMaskInputs: the override receives the inner model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (40) (new)
- wrap-image-model.ts:83 supportsMaskInputs: without an override the value of the model stays. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (116); model-gaps.mjs testModelGaps, operation model-gaps (78)
- wrap-image-model.ts:86 the wrapped model has version 'v4'. [stricter] none: A Blood endpoint keeps the version of its model. So generate_image_checked refuses a wrapped model of an unknown version such as v5, which the SDK wrapper hides.
- wrap-image-model.ts:63 transformParams is optional. [match] around.mjs testAround, operation around (20) (new)
- wrap-image-model.ts:63 transformParams receives the inner model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (255); model-gaps.mjs testModelGaps, operation model-gaps (192)
- wrap-image-model.ts:63 a failure of transformParams stops the call before the model. [match] around.mjs testAround, operation around (24)
- wrap-image-model.ts:62 doGenerate: the changed parameters reach the model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (255); model-gaps.mjs testModelGaps, operation model-gaps (192)
- wrap-image-model.ts:100 doGenerate: wrapGenerate receives the changed parameters. [match] model-gaps.mjs testModelGaps, operation model-gaps (120); around.mjs testAround, operation around (57)
- wrap-image-model.ts:100 doGenerate: wrapGenerate receives the inner model. [match] model-gaps.mjs testModelGaps, operation model-gaps (120); around.mjs testAround, operation around (65)
- wrap-image-model.ts:96 doGenerate: transformParams runs once, also when wrapGenerate calls the model twice. [language] none: A Blood transform is a pure function, so the number of its runs cannot be observed. Blood runs it once per call.
- wrap-image-model.ts:103 doGenerate: without wrapGenerate the model is called directly. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (255); model-gaps.mjs testModelGaps, operation model-gaps (72)
- wrap-image-model.ts:98 doGenerate: the result of wrapGenerate replaces the result of the model. [match] around.mjs testAround, operation around (132); model-gaps.mjs testModelGaps, operation model-gaps (120)
- wrap-image-model.ts:98 doGenerate: a failure of wrapGenerate is passed on. [match] around.mjs testAround, operation around (88)
- wrap-image-model.ts:96 doGenerate: a failure of the model reaches wrapGenerate, or the caller without it. [match] around.mjs testAround, operation around (87)
