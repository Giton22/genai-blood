# wrapLanguageModel

Verdict: VERIFIED. SDK source: `ai/src/middleware/wrap-language-model.ts`.
43 lines: 39 [match], 4 without a comparison and with a reason. 2 [match] lines had no comparison before.

Tags: [match] the named comparison fails if Blood differs. [host] the caller supplies the value in Blood, or no result shows it. [language] JavaScript only. [stricter] Blood refuses more. [missing] a difference that is still open.
Proof of each [match] line: the SDK behaviour of that line was changed in memory, and the comparison then failed. The number is the count of cases that failed. (new) means that the comparisons of a03b201 did not notice the same change.

- wrap-language-model.ts:36 a model of an older version is converted before wrapping. [match] model-gaps.mjs testModelGaps, operation model-gaps (118)
- wrap-language-model.ts:37 one middleware without an array. [language] none: Blood takes a list; a list with one entry is the same case.
- wrap-language-model.ts:38 the first middleware is the outermost. [match] around.mjs testAround, operation around (422); provider-gaps.mjs testProviderGaps, operation registry-wrap (230)
- wrap-language-model.ts:40 each layer wraps the result of the layer before. [match] around.mjs testAround, operation around (470); provider-gaps.mjs testProviderGaps, operation registry-wrap (294)
- wrap-language-model.ts:40 the explicit model ID and provider ID reach every layer, so an inner layer sees them. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (112); model-gaps.mjs testModelGaps, operation model-gaps (36)
- wrap-language-model.ts:41 an empty middleware list returns the converted model itself, without the explicit IDs. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (24); registry-middleware.mjs testRegistryMiddleware, operation registry-wrap (4)
- wrap-language-model.ts:77 provider: the explicit ID wins over the override. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (124); model-gaps.mjs testModelGaps, operation model-gaps (78)
- wrap-language-model.ts:77 provider: the override wins over the model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (346); model-gaps.mjs testModelGaps, operation model-gaps (273)
- wrap-language-model.ts:77 provider: an empty text from the explicit ID or the override is kept. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (80); model-gaps.mjs testModelGaps, operation model-gaps (9)
- wrap-language-model.ts:77 provider: the override receives the inner model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (244); model-gaps.mjs testModelGaps, operation model-gaps (240)
- wrap-language-model.ts:77 provider: an override that gives undefined falls back to the model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (64); model-gaps.mjs testModelGaps, operation model-gaps (9)
- wrap-language-model.ts:78 model ID: the explicit ID wins over the override. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (124); model-gaps.mjs testModelGaps, operation model-gaps (78)
- wrap-language-model.ts:78 model ID: the override wins over the model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (346); model-gaps.mjs testModelGaps, operation model-gaps (273)
- wrap-language-model.ts:78 model ID: an empty text is kept. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (56); model-gaps.mjs testModelGaps, operation model-gaps (9)
- wrap-language-model.ts:78 model ID: the override receives the inner model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (244); model-gaps.mjs testModelGaps, operation model-gaps (240)
- wrap-language-model.ts:78 model ID: an override that gives undefined falls back to the model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (64); model-gaps.mjs testModelGaps, operation model-gaps (9)
- wrap-language-model.ts:79 supportedUrls: the override wins over the model. [match] model-gaps.mjs testModelGaps, operation model-gaps (192); provider-gaps.mjs testProviderGaps, operation registry-wrap (178)
- wrap-language-model.ts:79 supportedUrls: the override receives the inner model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (160) (new)
- wrap-language-model.ts:79 supportedUrls: without an override the value of the model stays. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (428); model-gaps.mjs testModelGaps, operation model-gaps (264)
- wrap-language-model.ts:75 the wrapped model has version 'v4'. [host] none: No result shows it: the converted model already gives current results, and Blood converts once, at the endpoint.
- wrap-language-model.ts:70 transformParams is optional: without it the parameters stay the same. [match] around.mjs testAround, operation around (88) (new)
- wrap-language-model.ts:70 transformParams receives the inner model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (510); model-gaps.mjs testModelGaps, operation model-gaps (360)
- wrap-language-model.ts:70 a failure of transformParams stops the call before the model. [match] around.mjs testAround, operation around (64)
- wrap-language-model.ts:67 doGenerate: transformParams receives type 'generate'. [match] around.mjs testAround, operation around (176)
- wrap-language-model.ts:62 doGenerate: the changed parameters reach the model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (255); model-gaps.mjs testModelGaps, operation model-gaps (216)
- wrap-language-model.ts:91 doGenerate: wrapGenerate receives the changed parameters. [match] model-gaps.mjs testModelGaps, operation model-gaps (144); around.mjs testAround, operation around (136)
- wrap-language-model.ts:91 doGenerate: wrapGenerate receives the inner model. [match] around.mjs testAround, operation around (154); model-gaps.mjs testModelGaps, operation model-gaps (144)
- wrap-language-model.ts:85 doGenerate: transformParams runs once, also when wrapGenerate calls the model twice. [language] none: A Blood transform is a pure function, so the number of its runs cannot be observed. Blood runs it once per call.
- wrap-language-model.ts:94 doGenerate: without wrapGenerate the model is called directly. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (255); model-gaps.mjs testModelGaps, operation model-gaps (72)
- wrap-language-model.ts:88 doGenerate: the result of wrapGenerate replaces the result of the model. [match] around.mjs testAround, operation around (308); model-gaps.mjs testModelGaps, operation model-gaps (144)
- wrap-language-model.ts:88 doGenerate: a failure of wrapGenerate is passed on. [match] around.mjs testAround, operation around (151)
- wrap-language-model.ts:85 doGenerate: a failure of the model reaches wrapGenerate, or the caller without it. [match] around.mjs testAround, operation around (123)
- wrap-language-model.ts:100 doStream: transformParams receives type 'stream'. [match] around.mjs testAround, operation around (176)
- wrap-language-model.ts:84 doStream: the changed parameters reach the model. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (255); model-gaps.mjs testModelGaps, operation model-gaps (144)
- wrap-language-model.ts:107 doStream: wrapStream receives the changed parameters. [match] model-gaps.mjs testModelGaps, operation model-gaps (144); around.mjs testAround, operation around (136)
- wrap-language-model.ts:107 doStream: wrapStream receives the inner model. [match] around.mjs testAround, operation around (154); model-gaps.mjs testModelGaps, operation model-gaps (144)
- wrap-language-model.ts:86 doStream: transformParams runs once, also when wrapStream calls the model twice. [language] none: A Blood transform is a pure function, so the number of its runs cannot be observed. Blood runs it once per call.
- wrap-language-model.ts:110 doStream: without wrapStream the model is called directly. [match] provider-gaps.mjs testProviderGaps, operation registry-wrap (255); registry-middleware.mjs testRegistryMiddleware, operation registry-wrap (50)
- wrap-language-model.ts:104 doStream: the result of wrapStream replaces the result of the model. [match] around.mjs testAround, operation around (308); model-gaps.mjs testModelGaps, operation model-gaps (144)
- wrap-language-model.ts:104 doStream: a failure of wrapStream is passed on. [match] around.mjs testAround, operation around (151)
- wrap-language-model.ts:86 doStream: a failure of the model reaches wrapStream, or the caller without it. [match] around.mjs testAround, operation around (123)
- wrap-language-model.ts:90 wrapGenerate may call doStream with the changed parameters. [match] around.mjs testAround, operation around (40)
- wrap-language-model.ts:105 wrapStream may call doGenerate with the changed parameters. [match] around.mjs testAround, operation around (40)

Two cases of streamed runs with text middleware stay outside [the comparison](../../parity/provider-blocks.mjs), because the SDK itself has no fixed answer there:

- A compatible model whose reply breaks off without a finish, when there is no middleware or a retry is still possible. This is a race in the SDK: it sends the error and the finish together, and `onLanguageModelCallEnd` can overtake the error.
- A compatible model that sends its own thinking and also text with a `<think>` that never closes. This is an ID collision in the SDK: both get the ID `reasoning-0`, and `onLanguageModelCallEnd` joins them into one part.
