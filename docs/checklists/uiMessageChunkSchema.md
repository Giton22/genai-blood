# uiMessageChunkSchema

Verdict: VERIFIED. Every line has a comparison or a reason that comes from the language, the host, a library or a stricter check.

SDK `ai@7.1.20`. 36 items: 34 compared, 2 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `ai/src/ui-message-stream/ui-message-chunks.ts:30` `text-start`: id, providerMetadata — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:35` `text-delta`: id, delta, providerMetadata — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:41` `text-end`: id, citations, providerMetadata — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:25` citation: source (url and document), startIndex, endIndex, citedText and their types — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:47` `error`: errorText — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:51` `tool-input-start`: toolCallId, toolName, inputEncoding, providerExecuted, providerMetadata, toolMetadata, dynamic, title — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:54` inputEncoding accepts `json` and `text` only — `parity/ui-audit.mjs` (schemaCases, sdkSchema)
- `ai/src/ui-message-stream/ui-message-chunks.ts:62` `tool-input-delta`: toolCallId, inputTextDelta — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:67` `tool-input-available`: the fields of the start and `input` — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:78` `tool-input-error`: the same and errorText — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:90` `tool-approval-request`: approvalId, toolCallId, approvalDescriptor, inputSchemaInput, reason, isAutomatic, signature — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:100` `tool-approval-response`: approvalId, approved, reason, providerExecuted, providerMetadata — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:108` `tool-output-available`: output, providerExecuted, providerMetadata, toolMetadata, dynamic, preliminary — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:118` `tool-output-error`: errorText and the same options — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:127` `tool-output-denied`: toolCallId — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:131` `reasoning-start`, `reasoning-delta`, `reasoning-end` — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:147` `custom`: kind may be any string, also without a dot — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk); `parity/ui-audit.mjs` (schemaCases, sdkSchema)
- `ai/src/ui-message-stream/ui-message-chunks.ts:155` `source-url`: sourceId, url, title, providerMetadata — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:162` `source-document`: sourceId, mediaType, title, filename, providerMetadata — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:170` `file`: filename, url, mediaType, providerMetadata — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:177` `reasoning-file` — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:183` `steering-message`: id and parts (text and file with providerReference) — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk); `parity/ui-audit.mjs` (schemaCases, sdkSchema)
- `ai/src/ui-message-stream/ui-message-chunks.ts:204` `data-*`: any type that starts with `data-`, id, data, transient — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk); `parity/ui-audit.mjs` (schemaCases, sdkSchema)
- `ai/src/ui-message-stream/ui-message-chunks.ts:210` `data` and other unknown values may be missing — `parity/ui-audit.mjs` (schemaCases, sdkSchema)
- `ai/src/ui-message-stream/ui-message-chunks.ts:214` `start-step`, `reset-step` — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:217` `finish-step`: runningToolResults (each result output type) and lateToolCallIds — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:224` `start`: messageId, messageMetadata — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:229` `finish`: finishReason, messageMetadata — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:231` each of the seven finish reasons, and unknown ones — `parity/ui-audit.mjs` (schemaCases, sdkSchema)
- `ai/src/ui-message-stream/ui-message-chunks.ts:244` `abort`: reason — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:248` `message-metadata`: may miss its value — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk); `parity/ui-audit.mjs` (schemaCases, sdkSchema)
- `ai/src/ui-message-stream/ui-message-chunks.ts:28` unknown types and a missing type are refused — `parity/ui-audit.mjs` (schemaCases, sdkSchema)
- `ai/src/ui-message-stream/ui-message-chunks.ts:29` unknown fields stay in the value (loose objects), in the same order — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:27` the JSON values inside metadata: null is refused at the top, allowed inside — `parity/ui-shape-gaps.mjs` (chunkBases + mutate, sdkChunk)
- `ai/src/ui-message-stream/ui-message-chunks.ts:22` the schema is built once, on first use — none. Reason: language: no visible effect
- `ai/src/ui-message-stream/ui-message-chunks.ts:27` the issue text of a refusal — none. Reason: library: Zod's own text (accepted difference). Success and value are compared
