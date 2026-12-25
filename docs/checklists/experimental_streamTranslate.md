# experimental_streamTranslate

Verdict: VERIFIED. SDK source: `ai/src/translate/index.ts`.
2 lines: 1 [match], 1 without a comparison and with a reason. How many lines had no comparison before was not measured.

Tags: [match] the named comparison fails if Blood differs. [host] the caller supplies the value in Blood, or no result shows it. [language] JavaScript only. [stricter] Blood refuses more. [unreachable] no input reaches the line. [internal] a hook that only the SDK itself uses. [telemetry] compared by the telemetry owner. [missing] a difference that is still open.
Proof of each [match] line: the SDK behaviour of that line was changed in memory, and the comparison then failed. The number is the count of cases that failed.

- index.ts:25 the deprecation of the name is logged. [language] none: The SDK prints warnings to the console. Blood has no global logger; the warnings are in the result.
- index.ts:30 the options reach streamSpeechTranslation, and its result or failure is returned. Every other line is in streamSpeechTranslation.md. [match] media-gaps.mjs testMediaGaps, operation model-gaps (3)
