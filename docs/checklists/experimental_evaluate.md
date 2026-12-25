# experimental_evaluate

Verdict: VERIFIED. `experimental_evaluate` is the same function object as `experimental_decide` (ai/src/decide/index.ts:30, deprecated name). Blood has one function, `decide`.
Every case of parity/decide.mjs runs through `ai.experimental_evaluate` too (`mode: 'evaluate'`). See experimental_decide.md for the lines and the differences.
