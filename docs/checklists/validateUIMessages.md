# validateUIMessages

Verdict: VERIFIED. Every line has a comparison or a reason that comes from the language, the host, a library or a stricter check.

SDK `ai@7.1.20`. 2 items: 2 compared, 0 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `ai/src/ui/validate-ui-messages.ts:603` the same checks and options as `safeValidateUIMessages`; the error is thrown — `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:606` the result is the validated list — `parity/ui-history-audit.mjs` (randomHistories)
