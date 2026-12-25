# Vercel AI SDK compatibility

The baseline is `ai@7.1.20`. Offline suites run the same input through the SDK and through Blood, and compare requests, results, events, errors and callbacks. [Known differences](#known-differences) lists what does not match. See the [usage guide](advanced.md) for runtime requirements.

## Evidence by stage

| Evidence | What it checks |
| --- | --- |
| 1. [Reference runner](../parity/compare.mjs) and [fixture catalog](../parity/fixtures.json) | A V4 mock plus real OpenAI Chat, OpenAI Responses, Anthropic and Google adapters with injected fetch. The Blood runner uses its own replay transport. Nine cases compare HTTP requests, attempts, text, usage counts, normalized and raw finish reasons, or error categories. |
| 2. [Registry test](../tools/registry_tests.blood) and [content tests](../prompt/parts_tests.blood) | A custom codec round trip, model alias validation, mixed text and image input, provider options, response metadata, warning and usage fields. |
| 3. [Decoder tests](../stream/stream_tests.blood) | All four SSE formats, split UTF-8, line endings, multi-line data, truncated or malformed input, usage and terminal snapshots. |
| 3. [Loopback suite](../parity/stream.mjs) | The pinned compatible adapter supplies the expected request and text deltas. A real curl child connects to a temporary local server. The first delta unlocks the final frame. Further cases check 429 retries, 401, cancellation before and during delivery, consumer errors, early EOF, stalls, attempt counts and connection closure. |
| 4. [UI clients](../parity/ui.mjs) and [Blood endpoint](../parity/runner/ui.blood) | Official text and SSE transports, `readUIMessageStream`, React `useChat` rendering, Vue Chat state, metadata, data and tool output. [Native tests](../ui/ui_tests.blood) cover validation and frame handling. |
| 5. [Schemas](../schema/schema_tests.blood) and [tools](../tools/tools_tests.blood) | Local validation, partial JSON, tool-only replies, choice, repair, approval, replay protection and result encoding. |
| 6. [Agent comparison](../parity/agent.mjs), [Blood tests](../agent/agent_tests.blood) and [MCP tests](../tools/mcp_tests.blood) | Full buffered request bodies, finish reasons, usage, text, pending counts and streamed UI events for approved, denied, skipped, pending and mixed calls. Pre-cancellation prevents requests. Blood tests cover parallel ordering and stop conditions. The [reference runner](../parity/compare.mjs) checks MCP envelopes against the SDK parser. |
| 7. [Family tests](../providers/families_tests.blood), [worker round trip](../bridge/tests/blood.test.mjs) and [SDK fixtures](../bridge/tests/families.test.mjs) | Batch boundaries, order, dimensions, provider options, ranking, binary round trips, upload metadata and unsupported operations. |
| 8. [Providers](../bridge/tests/providers.test.mjs), [Gateway and previews](../bridge/tests/preview.test.mjs) and [Workflow](../parity/ui.mjs) | Adapter factories and injected HTTP requests, V4 Gateway headers and body, video and batch job fixtures, decision, evaluation, extraction, a loopback WebSocket and Workflow reconnect at an event boundary. |

Follow the [development commands](../README.md#development) with Blood on PATH. The JS suites rebuild the native runner. All fixtures use synthetic data. No live credentials are required. The React test currently emits a deprecation warning for `react-test-renderer`.

### Compatibility choices

- `.OpenAI` preserves Chat Completions. `.Responses` selects the endpoint used by the SDK's default OpenAI factory. The initial GPT-4.1 fixture exposed a token-limit field mismatch, corrected for GPT-4 IDs.
- The initial filtered-output fixture exposed an empty-text mismatch. The reference suite selects `allow_empty: true` to return a normalized finish reason with an empty string. Existing Blood calls default to `NoText`.
- [Checked buffered calls](advanced.md#buffered-text-with-sdk-retry-defaults) default to two retries, use retry headers and preserve typed error histories. The original `Options {}` keeps zero retries by default and bounded backoff for explicit retries.
- Streaming uses synchronous Blood services. The tests cover the compatible wire over real loopback HTTP and additional provider formats through incremental decoder fixtures. Native events are separate from AI SDK UI message events.
- The runtime inventory marks an export as verified only after a line-by-line [checklist](checklists) of its SDK source has no open item.

## What counts as parity

1. **Blood behavior.** Equivalent inputs produce equivalent provider requests, results, errors, lifecycle events and cancellation behavior. Keep the existing Blood convenience calls.
2. **Wire compatibility.** Existing clients can call a Blood HTTP server and consume its text and UI message streams. Test this with the official client.
3. **Source compatibility.** React hooks, TypeScript generics, JavaScript provider plugins and framework integrations depend on their host runtimes. Keep the official packages on the client or offer a TypeScript bridge. A Blood-only package cannot replace those imports directly.

The [version matrix](#version-matrix) separates the test harness and optional worker. Native text, UI framing, tools and agent loops run without Node.

The [runtime inventory](ai-sdk-7.1.20.csv) lists 198 exports from `ai`, 34 from `ai/ui` and 27 from `ai/test`. These are names by entry point, including aliases and duplicates. They are **not a feature count**. The inventory comes from the named exports in the [published package](https://registry.npmjs.org/ai/-/ai-7.1.20.tgz) under `dist/{,ui/,test/}index.js`. It excludes internals, type-only exports, framework packages and provider packages. Audit those separately before claiming ecosystem parity.

- **Unmapped** means there is no reviewed Blood equivalent yet.
- **Partial** means related behavior exists. See the evidence above for the cases covered.
- **Delegated** means an official JS client or optional worker provides the mapped behavior. The exposed subset can be narrower than the JS API.
- **Verified** requires a linked cross-runtime test, a version and explicit coverage of supported options. Keep known differences visible, including unsupported provider features and features delegated to the JS client.

The 259 entries currently include 259 verified, 0 partial, 0 delegated and 0 unmapped entries. Status describes the implementation path for an entry, and the tests above describe the specific behavior checked.

## Known differences

The suites compare what a program can observe: requests, results, events, errors, callbacks and their order. This section lists the main differences. The [checklists](checklists) list every known one per function.

**Left to the application**

- Sockets, `fetch`, environment variables, abort signals and clocks belong to the host. `Transport`, `StreamTransport`, `DownloadHost`, `Observer` and `Clock` supply them.
- JavaScript functions inside schemas (`refine`, `transform`, `lazySchema`, custom Standard Schema vendors) have no Blood value. Use `Tools.refine_input` or check the parsed value.
- `experimental_sandbox` only passes an object through to callbacks. In Blood your own layer holds it.
- WebRTC, browser devices and hosted services are not covered. No comparison calls a live model.

**Errors**

- Zod's own issue text and stack traces are not reproduced. The error class, message frame and offending value are.
- Where the SDK crashes with a JavaScript `TypeError` or `RangeError`, for example on very deep JSON, Blood returns one of its own errors. JSON nested deeper than 4,096 levels is refused.

**Stricter checks**

- Upload names with path separators or control characters, skill paths that leave the skill, private download addresses and provider result URLs on another origin are refused.
- A schema or pattern that Blood cannot check exactly is refused instead of being skipped. `Tool.unchecked` sends it unchecked, as `jsonSchema` does.
- JSON responses made with status 204, 205 or 304, or outside 200 to 599, are refused.
- Empty MCP call IDs are refused.
- A saved approval that matches more than one call is refused. The SDK runs the last call.
- Service addresses need HTTPS, except on localhost.
- Blood never opens a file address from a provider by itself. `DownloadHost` permits downloads, and `Observer.reply_file` supplies files in a Gateway reply.

**Values**

- Integers above 2^53 keep their digits, where JavaScript rounds them.
- Strings cannot hold unpaired surrogates.
- `uploadFile` takes bytes. Batch results come back as a list instead of an async stream.

**Timing**

- JavaScript microtask order and the start order of parallel tools are not compared.
- Tools start after the model's reply has ended. The SDK starts them while the reply still arrives.
- `Options.timeouts` limits each request to 120 seconds by default. `Timeouts.sdk()` sets the SDK's defaults.
- A running synchronous tool cannot be stopped from outside. The run ends when it returns.
- After a failed stream, Blood ends the trace span of the step. The SDK leaves it open.
- With stream retries left, the SDK also runs the tool of an attempt that then fails. Blood runs only the tools of the attempt that counts.
- `Curl` ends a request after 24 hours, and a reply after 2 GiB.

## Native comparisons

See the [comparison log](comparisons.md) for fixture counts, tested options and limitations by feature. The [native guide](native.md) lists which operations run directly in Blood.

## Version matrix

The [harness lockfile](../parity/package-lock.json) and [worker lockfile](../bridge/package-lock.json) pin transitive dependencies. The [factory matrix](../bridge/catalog.json) records the operations each adapter can construct locally with model ID `demo`. Use `Endpoint.capabilities()` to repeat the probe for a specific model. A server may still reject a model, account or operation.

| Package | Reference suite | Worker | Scope |
| --- | --- | --- | --- |
| `@ai-sdk/anthropic` | 4.0.128 | 4.0.128 | Messages |
| `@ai-sdk/cohere` | — | 4.0.104 | Text request fixture and factory probe |
| `@ai-sdk/gateway` | — | 4.0.180 | Gateway models, streams, media, realtime, batch and account |
| `@ai-sdk/google` | 4.0.149 | 4.0.149 | Gemini generateContent |
| `@ai-sdk/groq` | — | 4.0.102 | Text request fixture and factory probe |
| `@ai-sdk/mcp` | 2.0.122 | — | JSON-RPC envelopes |
| `@ai-sdk/mistral` | — | 4.0.107 | Text request fixture and factory probe |
| `@ai-sdk/openai` | 4.0.144 | 4.0.144 | Chat Completions and Responses |
| `@ai-sdk/openai-compatible` | 3.0.112 | 3.0.112 | Compatible text and streaming fixtures, optional worker configuration |
| `@ai-sdk/provider` | 4.0.43 | 4.0.43 | V4 model contracts |
| `@ai-sdk/provider-utils` | 5.0.99 | 5.0.99 | Provider utilities |
| `@ai-sdk/react` | 4.0.216 | — | useChat |
| `@ai-sdk/vue` | 4.0.210 | — | Chat |
| `@ai-sdk/workflow` | 2.0.142 | — | WorkflowChatTransport |
| `@ai-sdk/xai` | — | 5.0.70 | Text request fixture and factory probe |
| `ai` | 7.1.20 | 7.1.20 | Core, UI protocol, test doubles and delegated operations |
| `react` | 19.2.4 | — | Hook host |
| `react-dom` | 19.2.4 | — | React runtime dependency |
| `react-test-renderer` | 19.2.4 | — | Rendered hook assertion |
| `vue` | 3.5.48 | — | Vue runtime |
| `workflow` | 5.13.2 | — | Workflow runtime dependency |
| `ws` | — | 8.23.4 | Realtime WebSocket |
| `zod` | 4.3.6 | 4.3.6 | SDK schemas |

## Roadmap and exit criteria

| Stage | Work in Blood | Exit test |
| --- | --- | --- |
| 1. Reference harness | Use [AI SDK mocks](https://ai-sdk.dev/docs/ai-sdk-core/testing) for core behavior. Inject a fake fetch into real JS adapters and a fake `Transport` into Blood for provider tests. | Compare one successful request, malformed JSON, HTTP 429 and a reply with no text. Record existing mismatches first. |
| 2. Model contract | Separate provider codecs from [request construction](../http/request.blood) and [response parsing](../http/response.blood). Add a model registry, custom adapters, typed content parts, provider options, raw and normalized finish reasons, warnings, usage details and metadata. | A fifth test provider can register without modifying core dispatch. Existing `generate_text` and `chat` calls still work. |
| 3. Text and streaming | Add OpenAI Responses alongside Chat Completions. Support incremental transport reads, SSE decoding, backpressure, cancellation, configurable timeouts, retry rules and callbacks. Keep buffered and streamed requests distinct and share result assembly. | First delta arrives before EOF. Split UTF-8 characters and SSE events across reads. Abort mid-stream, release resources, and verify no duplicate output on failure. |
| 4. UI protocol | Encode plain text and [UI message streams](https://ai-sdk.dev/docs/ai-sdk-ui/stream-protocol). Support request validation, conversion, metadata, custom data, errors, aborts, resume and tool events as they land. | A pinned `readUIMessageStream` parser and a real `useChat` client consume the Blood endpoint without a custom parser. |
| 5. Structured output and tools | Add [structured outputs](https://ai-sdk.dev/docs/ai-sdk-core/generating-structured-data), schema validation, partial outputs, tool choice, argument deltas, tool results, approval and repair. | Invalid inputs never invoke a tool. A tool-only reply yields a typed call. An approved call executes once and its result reaches the next turn. |
| 6. Agents and integrations | Implement [ToolLoopAgent](https://ai-sdk.dev/docs/reference/ai-sdk-core/tool-loop-agent) behavior, stop conditions, step preparation, history management, parallel tools, middleware, MCP, telemetry and test helpers. | Compare ordered step traces, usage totals, stop reasons, approval denial and cancellation against the reference. |
| 7. Other model families | Add independent interfaces for embeddings, reranking, images, transcription, speech, translation, file and skill uploads. Track [provider capabilities](https://ai-sdk.dev/providers/ai-sdk-providers) per endpoint and model. | Test batching, ordering, limits, binary handling, unsupported operations and provider-specific options with fixtures. |
| 8. Ecosystem and preview APIs | Expand the provider catalog, Gateway client, framework bridges and workflow integrations. Track experimental APIs separately, including realtime, batch, video, evaluation, decision and extraction. | Each supported package has its own pinned matrix. A hosted service integration is tested against its protocol. Operating that service is a separate project. |

## Reference harness design

The [Vercel OpenAI adapter](https://ai-sdk.dev/providers/ai-sdk-providers/openai) uses Responses by default. Keep separate fixtures for that endpoint and `openai.chat(modelId)` so that existing Blood Chat Completions callers retain their behavior.

1. Save a synthetic request, provider response and expected semantic result as JSON. Use a dummy key, a fixed model, an explicit output limit of 1,024 and zero retries in both runners. Test defaults separately.
2. Capture method, URL, relevant headers, parsed JSON body, visible text, usage, finish reason, errors and number of attempts. Normalize generated IDs and timestamps consistently. Preserve event order, missing fields, nulls and meaningful provider metadata.
3. Run the same fixture through [genai.chat](../lib.blood). Compare the two traces. Publish a diff for every mismatch. Never copy credentials or real user conversations into fixtures.
4. Add a streamed variant with an intentionally delayed final frame. Keep the [streaming transport](../stream/stream_curl.blood) separate from [buffered curl](../http/curl.blood) and read the status before delivering incremental body chunks. Test cleanup on cancellation and consumer failure.
5. For UI streams, assert `Content-Type: text/event-stream`, `x-vercel-ai-ui-message-stream: v1`, matching part IDs, correct lifecycle events and the terminal `[DONE]` marker on success. Never forward provider SSE directly as UI events.

## Release policy

Run Blood tests and the pinned offline comparisons on every change. Gate regressions in verified scenarios. Report the remaining mismatches, including untested cases. Run opt-in live tests separately with spending limits. On a reference upgrade, diff the exports, declarations, provider defaults and fixture traces before advancing the baseline.
