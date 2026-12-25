# safeValidateUIMessages

Verdict: VERIFIED. Every line has a comparison or a reason that comes from the language, the host, a library or a stricter check.

SDK `ai@7.1.20`. 45 items: 41 compared, 4 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `ai/src/ui/validate-ui-messages.ts:367` null `messages`: `AI_InvalidArgumentError` with parameter, value and message — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:367` `undefined` messages — none. Reason: language: a missing value is compared as null
- `ai/src/ui/validate-ui-messages.ts:378` a refused list: `AI_TypeValidationError`, its value and context — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:378` Zod's own issue text in that error — none. Reason: library: accepted difference
- `ai/src/ui/validate-ui-messages.ts:306` an empty list — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:271` message id, role, metadata, parts — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:291` user and system messages need one part; assistant messages do not — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:66` approval request fields: id, descriptor, requestReason, isAutomatic, signature, inputSchemaInput; `approved` and `reason` refused — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:76` approval answer: approved and reason — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:80` granted and denied approvals by state — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:87` file part and its providerReference — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:96` steering message: text and file parts — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:114` text: citations, state, providerMetadata — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:123` reasoning: id, text, state, providerMetadata — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:130` custom, source-url, source-document, reasoning-file — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:162` step-start: runningToolResults, lateToolCallIds — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:168` a missing or unknown part type — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:173` data part: type, id, data (may be missing) — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:184` tool fields: toolCallId, title, toolMetadata, providerExecuted, callProviderMetadata — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:194` the seven tool states with their own fields — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:200` fields that a state forbids (`output`, `errorText`, `approval`) — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:259` dynamic tool: toolName, `dynamic` may only be false — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:280` the type decides the schema: `data-`, `tool-`, `dynamic-tool`, others — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:277` unknown fields are dropped — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse)
- `ai/src/ui/validate-ui-messages.ts:383` warning for the deprecated `rawInput` — `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:385` option `metadataSchema`: for every message, before any part; the parsed value replaces the old one — `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:391` error context of metadata: field and message ID — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse); `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:405` option `dataSchemas` — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse); `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:410` a data part without a schema: error, field, name, ID — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse); `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:425` data value: parsed value, error context — `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:398` option `tools`: without it no tool check — `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:442` tool found by own name only — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse); `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:448` a finished call of a missing tool becomes a dynamic part — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse); `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:461` an unfinished call of a missing tool fails — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse); `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:481` `inputSchemaInput` is checked in place of the input — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse); `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:490` which states check the input — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse); `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:506` option `experimental_refineToolInput` — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse); `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:510` the refined input must equal the saved one — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse); `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:519` an error thrown by the refinement, its text — `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:531` failed calls and empty finished inputs become dynamic parts — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse); `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:543` output check, only for `output-available` with an output schema — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse); `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:565` success and the changed data — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse); `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:571` failure and the error — `parity/ui-shape-gaps.mjs` (parseCases, sdkParse); `parity/ui-history-audit.mjs` (randomHistories)
- `ai/src/ui/validate-ui-messages.ts:378` the input list is not changed; the result is a new list — none. Reason: language: Blood values are copies
- `ai/src/ui/validate-ui-messages.ts:331` schemas as Zod or Standard Schema objects, transforms — none. Reason: library: Blood takes JSON Schema (`Shape`)
