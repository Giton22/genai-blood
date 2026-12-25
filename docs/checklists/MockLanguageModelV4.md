# MockLanguageModelV4

Verdict: VERIFIED. SDK source: `ai/src/test/mock-language-model-v4.ts`.
22 lines: 22 [match], 0 without a comparison and with a reason. 0 [match] lines had no comparison before.

Tags: [match] the named comparison fails if Blood differs. [host] the caller supplies the value in Blood, or no result shows it. [language] JavaScript only. [stricter] Blood refuses more. [missing] a difference that is still open.
Proof of each [match] line: the SDK behaviour of that line was changed in memory, and the comparison then failed. The number is the count of cases that failed. (new) means that the comparisons of a03b201 did not notice the same change.

- mock-language-model-v4.ts:10 specificationVersion is 'v4'. [match] model-gaps.mjs testModelGaps, operation model-gaps (126); mock-contracts.mjs testMocks, operation mocks (12)
- mock-language-model-v4.ts:24 provider: 'mock-provider' by default. [match] model-gaps.mjs testModelGaps, operation model-gaps (90); mock-contracts.mjs testMocks, operation mocks (4)
- mock-language-model-v4.ts:25 modelId: 'mock-model-id' by default. [match] model-gaps.mjs testModelGaps, operation model-gaps (90); mock-contracts.mjs testMocks, operation mocks (4)
- mock-language-model-v4.ts:44 provider: an own value, also an empty text. [match] model-gaps.mjs testModelGaps, operation model-gaps (18)
- mock-language-model-v4.ts:45 modelId: an own value, also an empty text. [match] model-gaps.mjs testModelGaps, operation model-gaps (18)
- mock-language-model-v4.ts:26 supportedUrls: {} by default. [match] model-gaps.mjs testModelGaps, operation model-gaps (90); mock-contracts.mjs testMocks, operation mocks (4)
- mock-language-model-v4.ts:71 supportedUrls: a fixed value, also null. [match] model-gaps.mjs testModelGaps, operation model-gaps (36)
- mock-language-model-v4.ts:69 supportedUrls: a function runs at each access. [match] mock-contracts.mjs testMocks, operation mocks (8)
- mock-language-model-v4.ts:27 doGenerate: without a value it fails with "Not implemented". [match] model-gaps.mjs testModelGaps, operation model-gaps (9); mock-contracts.mjs testMocks, operation mocks (1)
- mock-language-model-v4.ts:47 doGenerate: every call is recorded with its options. [match] model-gaps.mjs testModelGaps, operation model-gaps (78); mock-contracts.mjs testMocks, operation mocks (5)
- mock-language-model-v4.ts:50 doGenerate: a function receives the options. [match] model-gaps.mjs testModelGaps, operation model-gaps (6); mock-contracts.mjs testMocks, operation mocks (1)
- mock-language-model-v4.ts:50 doGenerate: the call is recorded before the function runs, also when it fails. [match] model-gaps.mjs testModelGaps, operation model-gaps (78); mock-contracts.mjs testMocks, operation mocks (5)
- mock-language-model-v4.ts:52 doGenerate: a list gives one result per call. [match] model-gaps.mjs testModelGaps, operation model-gaps (13); mock-contracts.mjs testMocks, operation mocks (1)
- mock-language-model-v4.ts:52 doGenerate: a call after the end of the list gives undefined. [match] model-gaps.mjs testModelGaps, operation model-gaps (10); mock-contracts.mjs testMocks, operation mocks (1)
- mock-language-model-v4.ts:54 doGenerate: a fixed value is given at each call, also null and false. [match] model-gaps.mjs testModelGaps, operation model-gaps (20)
- mock-language-model-v4.ts:28 doStream: without a value it fails with "Not implemented". [match] model-gaps.mjs testModelGaps, operation model-gaps (9); mock-contracts.mjs testMocks, operation mocks (1)
- mock-language-model-v4.ts:58 doStream: every call is recorded with its options. [match] model-gaps.mjs testModelGaps, operation model-gaps (78); mock-contracts.mjs testMocks, operation mocks (5)
- mock-language-model-v4.ts:61 doStream: a function receives the options. [match] model-gaps.mjs testModelGaps, operation model-gaps (6); mock-contracts.mjs testMocks, operation mocks (1)
- mock-language-model-v4.ts:61 doStream: the call is recorded before the function runs, also when it fails. [match] model-gaps.mjs testModelGaps, operation model-gaps (78); mock-contracts.mjs testMocks, operation mocks (5)
- mock-language-model-v4.ts:63 doStream: a list gives one result per call. [match] model-gaps.mjs testModelGaps, operation model-gaps (13); mock-contracts.mjs testMocks, operation mocks (1)
- mock-language-model-v4.ts:63 doStream: a call after the end of the list gives undefined. [match] model-gaps.mjs testModelGaps, operation model-gaps (10); mock-contracts.mjs testMocks, operation mocks (1)
- mock-language-model-v4.ts:65 doStream: a fixed value is given at each call, also null and false. [match] model-gaps.mjs testModelGaps, operation model-gaps (20)
