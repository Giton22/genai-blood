# Vercel AI SDK parity plan

**First milestone** — Run the same scripted conversation through Vercel and Blood, then have an unmodified AI SDK UI client render both streams. The first release should describe exactly which scenarios pass.

## Phases 1–3 implemented

The first three stages have executable tests. The UI protocol and frontend rendering are stage 4. The comparisons use synthetic data and exercise selected behaviors of the pinned SDK. They do not certify every model, provider setting, error class or API export.

| Evidence | What it checks |
| --- | --- |
| [Reference runner](../parity/compare.mjs) and [fixture catalog](../parity/fixtures.json) | A V4 mock plus real OpenAI Chat, OpenAI Responses, Anthropic and Google adapters with injected fetch. The Blood runner uses its own replay transport. Seven cases compare HTTP requests, attempts, text, usage counts, normalized and raw finish reasons, or error categories. |
| [Registry test](../registry_tests.blood) and [content tests](../parts_tests.blood) | A custom codec round trip, model alias validation, mixed text and image input, provider options, response metadata, warning and usage fields. |
| [Decoder tests](../stream_tests.blood) | All four SSE formats, split UTF-8, line endings, multi-line data, truncated or malformed input, usage and terminal snapshots. |
| [Loopback suite](../parity/stream.mjs) | The pinned compatible adapter supplies the expected request and text deltas. A real curl child connects to a temporary local server. The first delta unlocks the final frame. Further cases check 429 retries, 401, cancellation before and during delivery, consumer errors, early EOF, stalls, attempt counts and connection closure. |

Run `npm ci --prefix parity --ignore-scripts` once and `npm test --prefix parity` from the root with Blood on PATH. The test command rebuilds the Blood runner. Assertions include the observed request and result diffs. No live credentials are needed.

### Compatibility choices

- `.OpenAI` preserves Chat Completions. `.Responses` selects the endpoint used by the SDK's default OpenAI factory. The initial GPT-4.1 fixture exposed a token-limit field mismatch, corrected for GPT-4 IDs.
- The initial filtered-output fixture exposed an empty-text mismatch. The reference suite selects `allow_empty: true` to return a normalized finish reason with an empty string. Existing Blood calls default to `NoText`.
- Retries default to zero in Blood. The reference suite passes zero explicitly for buffered comparisons. Opt-in curl retries use bounded exponential delays. Blood reports the last failure on exhaustion.
- Streaming uses synchronous Blood services. The tests cover the compatible wire over real loopback HTTP and additional provider formats through incremental decoder fixtures. Native events are separate from AI SDK UI message events.
- The runtime inventory tracks partial equivalents. Expand coverage for individual options, provider-specific metadata and model defaults before marking an entire export verified.

## What counts as parity

1. **Blood behavior.** Equivalent inputs produce equivalent provider requests, results, errors, lifecycle events and cancellation behavior. Keep the existing Blood convenience calls.
2. **Wire compatibility.** Existing clients can call a Blood HTTP server and consume its text and UI message streams. Test this with the official client.
3. **Source compatibility.** React hooks, TypeScript generics, JavaScript provider plugins and framework integrations depend on their host runtimes. Keep the official packages on the client or offer a TypeScript bridge. A Blood-only package cannot replace those imports directly.

Pin the first reference suite to [ai@7.1.20](https://www.npmjs.com/package/ai/v/7.1.20), `@ai-sdk/provider@4.0.43`, `@ai-sdk/provider-utils@5.0.99` and `@ai-sdk/react@4.0.216`. Initial adapters use `@ai-sdk/openai@4.0.144`, `@ai-sdk/anthropic@4.0.128`, `@ai-sdk/google@4.0.149` and `@ai-sdk/openai-compatible@3.0.112` as references. Keep these dependencies in a separate test project for the suite. Blood consumers should not need Node.

The [runtime inventory](ai-sdk-7.1.20.csv) lists 198 exports from `ai`, 34 from `ai/ui` and 27 from `ai/test`. These are names by entry point, including aliases and duplicates. They are **not a feature count**. The inventory comes from the named exports in the [published package](https://registry.npmjs.org/ai/-/ai-7.1.20.tgz) under `dist/{,ui/,test/}index.js`. It excludes internals, type-only exports, framework packages and provider packages. Audit those separately before claiming ecosystem parity.

- **Unmapped** means there is no reviewed Blood equivalent yet.
- **Partial** means related behavior exists. See the evidence above for the cases covered.
- **Verified** requires a linked cross-runtime test, a version and explicit coverage of supported options. Keep known differences visible, including unsupported provider features and features delegated to the JS client.

## Build order

| Stage | Work in Blood | Exit test |
| --- | --- | --- |
| 1. Reference harness | Use [AI SDK mocks](https://ai-sdk.dev/docs/ai-sdk-core/testing) for core behavior. Inject a fake fetch into real JS adapters and a fake `Transport` into Blood for provider tests. | Compare one successful request, malformed JSON, HTTP 429 and a reply with no text. Record existing mismatches first. |
| 2. Model contract | Separate provider codecs from [request construction](../request.blood) and [response parsing](../response.blood). Add a model registry, custom adapters, typed content parts, provider options, raw and normalized finish reasons, warnings, usage details and metadata. | A fifth test provider can register without modifying core dispatch. Existing `generate_text` and `chat` calls still work. |
| 3. Text and streaming | Add OpenAI Responses alongside Chat Completions. Support incremental transport reads, SSE decoding, backpressure, cancellation, configurable timeouts, retry rules and callbacks. Keep buffered and streamed requests distinct and share result assembly. | First delta arrives before EOF. Split UTF-8 characters and SSE events across reads. Abort mid-stream, release resources, and verify no duplicate output on failure. |
| 4. UI protocol | Encode plain text and [UI message streams](https://ai-sdk.dev/docs/ai-sdk-ui/stream-protocol). Support request validation, conversion, metadata, custom data, errors, aborts, resume and tool events as they land. | A pinned `readUIMessageStream` parser and a real `useChat` client consume the Blood endpoint without a custom parser. |
| 5. Structured output and tools | Add [structured outputs](https://ai-sdk.dev/docs/ai-sdk-core/generating-structured-data), schema validation, partial outputs, tool choice, argument deltas, tool results, approval and repair. | Invalid inputs never invoke a tool. A tool-only reply yields a typed call. An approved call executes once and its result reaches the next turn. |
| 6. Agents and integrations | Implement [ToolLoopAgent](https://ai-sdk.dev/docs/reference/ai-sdk-core/tool-loop-agent) behavior, stop conditions, step preparation, history management, parallel tools, middleware, MCP, telemetry and test helpers. | Compare ordered step traces, usage totals, stop reasons, approval denial and cancellation against the reference. |
| 7. Other model families | Add independent interfaces for embeddings, reranking, images, transcription, speech, translation, file and skill uploads. Track [provider capabilities](https://ai-sdk.dev/providers/ai-sdk-providers) per endpoint and model. | Test batching, ordering, limits, binary handling, unsupported operations and provider-specific options with fixtures. |
| 8. Ecosystem and preview APIs | Expand the provider catalog, Gateway client, framework bridges and workflow integrations. Track experimental APIs separately, including realtime, batch, video, evaluation, decision and extraction. | Each supported package has its own pinned matrix. A hosted service integration is tested against its protocol. Operating that service is a separate project. |

## Reference harness design

Start with one OpenAI Chat Completions fixture. Our current OpenAI adapter uses that endpoint. The [Vercel OpenAI adapter](https://ai-sdk.dev/providers/ai-sdk-providers/openai) defaults to Responses, so use `openai.chat(modelId)` for the first comparison. Add a separate case for the default endpoint. Preserve existing behavior for current callers during the migration.

1. Save a synthetic request, provider response and expected semantic result as JSON. Use a dummy key, a fixed model, an explicit output limit of 1,024 and zero retries in both runners. Test defaults separately.
2. Capture method, URL, relevant headers, parsed JSON body, visible text, usage, finish reason, errors and number of attempts. Normalize generated IDs and timestamps consistently. Preserve event order, missing fields, nulls and meaningful provider metadata.
3. Run the same fixture through [genai.chat](../lib.blood). Compare the two traces. Publish a diff for every mismatch. Never copy credentials or real user conversations into fixtures.
4. Add a streamed variant with an intentionally delayed final frame. The current [curl transport](../curl.blood) waits for process exit. Add a streaming operation with separate status handling and incremental body reads. Test cleanup on cancellation and consumer failure.
5. For UI streams, assert `Content-Type: text/event-stream`, `x-vercel-ai-ui-message-stream: v1`, matching part IDs, correct lifecycle events and the terminal `[DONE]` marker on success. Never forward provider SSE directly as UI events.

## Release policy

Run Blood tests and the pinned offline comparisons on every change. Gate regressions in verified scenarios. Report the remaining mismatches, including untested cases. Run opt-in live tests separately with spending limits. On a reference upgrade, diff the exports, declarations, provider defaults and fixture traces before advancing the baseline.
