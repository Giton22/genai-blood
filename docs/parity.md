# Vercel AI SDK compatibility

**Experimental.** All eight stages have executable examples or tests. The baseline is `ai@7.1.20`. The library covers selected scenarios, with substantial gaps in options, model coverage and JavaScript APIs. See the [usage guide](advanced.md) for runtime requirements.

## Evidence by stage

| Evidence | What it checks |
| --- | --- |
| 1. [Reference runner](../parity/compare.mjs) and [fixture catalog](../parity/fixtures.json) | A V4 mock plus real OpenAI Chat, OpenAI Responses, Anthropic and Google adapters with injected fetch. The Blood runner uses its own replay transport. Nine cases compare HTTP requests, attempts, text, usage counts, normalized and raw finish reasons, or error categories. |
| 2. [Registry test](../registry_tests.blood) and [content tests](../parts_tests.blood) | A custom codec round trip, model alias validation, mixed text and image input, provider options, response metadata, warning and usage fields. |
| 3. [Decoder tests](../stream_tests.blood) | All four SSE formats, split UTF-8, line endings, multi-line data, truncated or malformed input, usage and terminal snapshots. |
| 3. [Loopback suite](../parity/stream.mjs) | The pinned compatible adapter supplies the expected request and text deltas. A real curl child connects to a temporary local server. The first delta unlocks the final frame. Further cases check 429 retries, 401, cancellation before and during delivery, consumer errors, early EOF, stalls, attempt counts and connection closure. |
| 4. [UI clients](../parity/ui.mjs) and [Blood endpoint](../parity/runner/ui.blood) | Official text and SSE transports, `readUIMessageStream`, React `useChat` rendering, Vue Chat state, metadata, data and tool output. [Native tests](../ui_tests.blood) cover validation and frame handling. |
| 5. [Schemas](../schema_tests.blood) and [tools](../tools_tests.blood) | Local validation, partial JSON, tool-only replies, choice, repair, approval, replay protection and result encoding. |
| 6. [Agent comparison](../parity/agent.mjs), [Blood tests](../agent_tests.blood) and [MCP tests](../mcp_tests.blood) | Ordered finish reasons, token totals and final text for the approved two-step run. Denial prevents execution. Pre-cancellation prevents requests. Blood tests cover parallel ordering and stop conditions. The [reference runner](../parity/compare.mjs) checks MCP envelopes against the SDK parser. |
| 7. [Family tests](../families_tests.blood), [worker round trip](../bridge/tests/blood.test.mjs) and [SDK fixtures](../bridge/tests/families.test.mjs) | Batch boundaries, order, dimensions, provider options, ranking, binary round trips, upload metadata and unsupported operations. |
| 8. [Providers](../bridge/tests/providers.test.mjs), [Gateway and previews](../bridge/tests/preview.test.mjs) and [Workflow](../parity/ui.mjs) | Adapter factories and injected HTTP requests, V4 Gateway headers and body, video and batch job fixtures, decision, evaluation, extraction, a loopback WebSocket and Workflow reconnect at an event boundary. |

Follow the [development commands](../README.md#development) with Blood on PATH. The JS suites rebuild the native runner. All fixtures use synthetic data. No live credentials are required. The React test currently emits a deprecation warning for `react-test-renderer`.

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

The [version matrix](#version-matrix) separates the test harness and optional worker. Native text, UI framing, tools and agent loops run without Node.

The [runtime inventory](ai-sdk-7.1.20.csv) lists 198 exports from `ai`, 34 from `ai/ui` and 27 from `ai/test`. These are names by entry point, including aliases and duplicates. They are **not a feature count**. The inventory comes from the named exports in the [published package](https://registry.npmjs.org/ai/-/ai-7.1.20.tgz) under `dist/{,ui/,test/}index.js`. It excludes internals, type-only exports, framework packages and provider packages. Audit those separately before claiming ecosystem parity.

- **Unmapped** means there is no reviewed Blood equivalent yet.
- **Partial** means related behavior exists. See the evidence above for the cases covered.
- **Delegated** means an official JS client or optional worker provides the mapped behavior. The exposed subset can be narrower than the JS API.
- **Verified** requires a linked cross-runtime test, a version and explicit coverage of supported options. Keep known differences visible, including unsupported provider features and features delegated to the JS client.

The 259 entries currently include 72 verified, 187 partial, 0 delegated and 0 unmapped entries. Status describes the implementation path for an entry, and the tests above describe the specific behavior checked.

## Native comparisons

[Native comparisons](../parity/native.mjs) run against the pinned SDK via a [Blood fixture runner](../parity/runner/native.blood). Verification covers the documented input domain of each named function.

- [UI part guards, tool names and completion checks](../ui_parts.blood) cover both `ai` and `ai/ui` on decoded UI messages. The suite compares static and dynamic names, output errors, preliminary and provider-executed results, approval states, step boundaries and trailing text. Deep equality covers ordinary JSON values only. Schema enums now use the same recursive comparison.

- [Native embeddings and reranking](../bridge/tests/native.mjs) compare requests, credentials and vectors or scores with injected SDK adapters. Cosine similarity covers equal-length finite numeric vectors, zero norms, empty inputs and mismatched dimensions.

- [History operations](../history.blood) accept SDK model messages as `Vec<std.json.Value>` and preserve arbitrary JSON fields. Tests cover summary extraction, custom and system prefixes, deferred results, approvals, orphan tool runs, token counts, current-turn retention, [tool result transforms and pruning](../history_tools.blood). Use nonnegative integer limits and pure callbacks. `PruneRule.keep_last = 0` removes all selected calls.

- [TokenUsage](../usage.blood) supports nonnegative counts, labels, step numbers, SDK snapshots, reset, last and totals. Explicit totals override the sum. The provider fixtures check Anthropic cache accounting and Gemini tool and reasoning token counts.

- [UIReader](../ui_reader.blood) is a native consumer of decoded UI chunks. [EventDecoder](../events.blood) handles split UTF-8 SSE for both provider and UI streams. Tests compare all snapshots for nine sequences with both JS entry points, including approval, denial, errors, preliminary outputs, reset and metadata. The reader assumes valid chunk shapes and stops on errors. [Partial JSON](../partial.blood) supports incremental strings, literals, numbers and nested containers. Invalid prefixes, lone surrogate escapes, callbacks and reconnection state still have gaps.

- [Sampling comparisons](../parity/sampling.mjs) check 426 buffered request bodies across Chat Completions, Responses, Messages and Gemini using two parameter sets, model names from pinned package catalogs and an unknown ID. This includes omitted settings, limits, and system vs developer roles. No live model or warning parity is implied.

- [Controls](../controls.blood) compare SDK timeout getters for integer milliseconds and missing, numeric, global and per-tool overrides. They also compare step counts, multiple latest-step tool names and the never-stop predicate on finite histories. `Options.active_tools` filters local functions. Provider-managed history tools and interrupting a running tool remain unsupported.

- [Streaming agents](../stream_agent.blood) use the buffered loop's tool policy, history, stop conditions and usage. A two-step tool fixture compares intermediate snapshots against `readUIMessageStream`, with a single finish and terminal marker. HTTP headers and connection ownership belong to the host.

- [V4 middleware](../transform.blood) compares JSON parameter transforms for instructions and settings, including nested overrides and array replacement. Tests also exercise tool input examples, simulation, literal reasoning delimiters and fenced JSON. `Options.transforms` applies output transforms in order before final validation. Opting into transforms buffers streamed text until the final result. Untransformed streams remain incremental.

- [Test doubles](../testing.blood) compare 26 V3 and V4 method invocations, including model IDs, provider lookup, inputs, outputs, deterministic `MockId` prefixes and `MockValues` exhaustion for JSON values. `MockModel.new(.Language)` selects a family. Use `respond` for fixed, sequential, failing or handler-based replies and `calls` for history. Test doubles use JSON payloads, with separate `MockStream`, `MockTransport` and stateless `MockBackend` layers. They do not reproduce JS promises, binary objects or streams.

- [File data and IDs](../data.blood) compare byte arrays, standard base64 and UTF-8 decoding. Data URLs currently support the default binary-string behavior and UTF-8 only. The default ID uses 16 alphanumeric characters from `std.sys.Random`. The SDK and Blood use different sources of randomness. Custom alphabet tests cover prefixes and separator collisions.

- [WebSocket chat](../websocket.blood) supports per-request framing, sequence checks, duplicate suppression and replay. The [loopback test](../bridge/tests/socket.mjs) uses JS for the socket and the official client, with Blood producing the reply frames. The [validators](../ui_validate.blood) compare boolean results for UI messages, chunks and requests. Schema-specific validation of data, citations, metadata and tool contents, object sanitization and socket lifecycle management remain host responsibilities.

- [History validation](../validate.blood) compares 115 combinations of malformed messages, tool and approval pairing, system policy, trailing calls and history rewrites. Issue codes, message and part indices, call and approval IDs are checked. English diagnostics and full JS schemas are outside this comparison. Native `prepare` and `prepare_stream` reject unmatched local calls or results before transport.

- [Image codecs](../native_image.blood) compare text-to-image requests and inline binary response fields for OpenAI, xAI and Gemini using opaque test bytes. The native API returns the first image. Hosted URL downloads, editing and multi-image results are unsupported.

- [Native text endpoints](../native_text.blood) compare SDK text calls on eight providers including Gateway V4. The tests check request URLs, authentication and protocol headers, JSON bodies, text, normalized finish reasons and token totals. Gateway identifies the Blood caller in its user agent. Rich provider options, raw metadata and streaming across the extended catalog remain incomplete.

- [Stream utilities](../smooth.blood) compare word and line splitting, metadata, ping and ID boundaries. The host owns pacing. `stream_text_low_memory` delivers plain text once and retains usage and finish data. It still retains content for tools, schemas or transforms and shares the normal transport size limit.
- **Native tool discovery** compares the search definition and ranked output in 42 `generateText` cases. Agents restore results from history and enforce active tool and approval restrictions. The built-in tokenizer folds ASCII case. Unicode classification, sandbox callers and async ranking remain open.
- **Native tool catalogs** compare 49 pairs against `fingerprintTools`, `detectToolDrift` and realtime function definitions. Catalog input uses resolved JSON schemas and descriptions. Dynamic description callbacks and exact JavaScript number serialization and non-BMP key ordering remain open.
- **Native Gateway webhook verification** matches 39 pinned fixtures for unmodified bodies, header validation, multiple signatures, age, size, malformed data and error messages. Blood takes buffered bytes and unsigned integral limits. Hosts must cap request reads and supply the signature header. This is interoperability testing, without a security audit.
- **Native model schemas** compare acceptance and parsed values (including stripped fields) of all five SDK schemas on 2,908 JSON messages. Scope is serialized JSON. JS object instances such as `URL` and `Uint8Array` and Zod diagnostics are outside this interface. `validate_model_messages` handles sequence rules independently.
- **Native replay and job queues** compare array conversion, ordered reads and per-item delay requests for both simulation exports, plus four job schedules with isolated failures. Replay is a pull reader. Abort checks run between reads, and the FIFO drains on `wait_for_idle`. JavaScript promise scheduling and concurrent job submission remain open.
- **Native realtime codecs** compare 42 numeric fixtures for Float32 to base64 PCM16 conversion, decoding and linear interpolation at positive integer rates. These functions convert caller-supplied buffers. No device or hosted session is involved.
- **Native media stream processing** compares visible events, finish data and errors for 25 scripted V4 speech, translation and transcription streams. `MediaStream.new` takes `MediaOperation` and initial response metadata. Transport setup, bidirectional input, concurrent promise ownership and provider cancellation are still host responsibilities.
- **Native steering** compares 48 `generateText` runs for delivery step numbers, duplicates, new messages during a run, removed prompts, truncation and stop conditions. The agent accepts text with explicit IDs at step boundaries. Mid-request interrupts and multimodal steering remain open.
- **Native provider registry** compares 396 cases per registry export across all 11 model and resource families with four separators, alias resolution, fallback and error fields. Results are Blood endpoints scoped to configured backends. JavaScript factory objects and registration middleware remain distinct.
- **Native model wrappers** compare 24 paired hook compositions covering model and provider overrides, request and response order, short circuits, and provider-level passthrough. `WrappedModel` wraps JSON `Backend` operations. It does not expose a JavaScript continuation, override all model capabilities or wrap live streams.

- [Native Gateway V4](../gateway.blood) adds 12 fixtures for embedding, ranking, images, binary speech, transcription, text-only decision and extraction, video creation and polling. The buffered video path accepts inline base64 results within the SSE decoder limit. It omits response timestamps and headers and never follows provider URLs. Hosted services were not used.
- **Native Gateway batches** compare six traces for submission, status, cancellation and NDJSON result rows. Scope is single-model text prompts with optional system text, sampling options and up to 10,000 buffered text or reasoning results. Tools, uploads and user-defined outputs are outside this path.
- **Native OpenAI batch management** compares two list pages, status and cancellation, including HTTP methods, cursor escaping, integer timestamps, file IDs, unknown statuses and inconsistent counts. The new optional `Transport.get` operation defaults to unsupported on existing transports. OpenAI submission and results still need the worker.
- **Native chat HTTP** compares 36 cases per SDK entry point for POST bodies, header overrides, escaped reconnect paths, completion text and chunks split at every byte. `ChatDecoder` streams incrementally. `send`, `reconnect` and `complete` use buffered HTTP. The host supplies an absolute endpoint outside a browser. JS credential settings, callbacks and user agents are outside the comparison.
- **Native chat state** compares six history edits and regenerations per entry point and a complete direct text agent stream. Explicit response IDs replace browser-generated IDs. Direct history conversion is limited to supported text parts. UI queues, asynchronous cancellation, automatic follow-ups and resumable direct sessions are outside these tests.
- **Native answer validation** compares 48 decision, evaluation and extraction cases, including exact refusal IDs, unsupported type errors and empty text normalization. Gateway invokes the checks before dispatch and on response, mapping failures to existing `Error` variants. Full distribution, source span and calendar validation remain open.
- **Native input helpers** compare 46 cases for settings, API keys, model versions, embedding limits, provider references, skipped downloads, status handling and declared or streamed byte limits. The host supplies authorized download bytes, redirect and destination checks, and any environment fallback. SDK error details may contain user data. Keep them out of logs.

- **Signed tool approvals** compare v1 signatures, missing and changed inputs and unmatched calls against 36 pinned `generateText` cases. `ToolSession.run_signed` revalidates the signed arguments before applying the host policy and replay checks. Canonicalization has the same number and key ordering limits as tool fingerprints. Interoperability tests are not a security audit.
- **Native schema builders** compare 58 cases each with `asSchema` and `zodSchema`, including Draft 7 JSON, nested arrays, optional fields, literals, nullable enums, stripped keys and `Output.object` failures. `Shape` represents a subset of Zod 4. Arbitrary JS schemas, refinements, recursive references, Zod issue trees and exact JSON parser messages remain open.
- **Native OpenAI realtime** compares 47 incoming and 30 outgoing events including conversation and transcription setup, metadata, usage and function calls. A replay socket exercises connect, receive, history bounds and cleanup. The host supplies the socket. Browser devices, WebRTC, other providers and a complete browser session reducer remain open.
- **Native uploads.** [Multipart uploads](../upload.blood) match seven [adapter fixtures](../bridge/tests/native.mjs) for OpenAI, Anthropic and xAI files and OpenAI and Anthropic skills. Includes ordered fields, bytes, optional expiration, version lookup, references and warnings. Buffered inputs only. [Loopback](../parity/stream.mjs) checks binary curl delivery. `Curl` requires the host environment service and curl 8.3+ for uploads. Other providers may still need the Node backend.
- **Native errors.** [Error cases](../parity/errors.mjs) compare absent bodies vs readable empty streams, reconnect 204, unavailable vs upload-only videos, and [retry histories](../retry.blood) from `generateText` across retry limits, status codes and overrides. `RetryState` returns delays to the host and retains explicit JSON diagnostics. Numeric retry headers are supported, HTTP dates and JS error identity are outside these tests. Existing `chat` retry defaults are unchanged.
- **Native agent traces.** [ToolLoopAgent](../parity/agent.mjs) compares the exported channel identifier and nested start and completion order for generation, model calls, steps and tool execution. [Middleware.trace](../telemetry.blood) emits safe lifecycle fields only. Node async resources, payloads, and global subscribers remain platform-specific.
- **Native tool callers.** [Caller plans](../tool_caller.blood) match [48 SDK cases](../parity/caller.mjs) for visibility, local binding, deduplicated announcements and provider options. Local execution uses host `Tools.execute_bound` with active targets. A direct tool call to a hidden target fails validation. The built-in encoder supports Anthropic allowed callers. Other provider restrictions require a custom adapter.

## Version matrix

The [harness lockfile](../parity/package-lock.json) and [worker lockfile](../bridge/package-lock.json) pin transitive dependencies. The [factory matrix](../bridge/catalog.json) records the operations each adapter can construct locally with model ID `demo`. Use `Endpoint.capabilities()` to repeat the probe for a specific model. A server may still reject a model, account or operation.

| Package | Reference suite | Worker | Scope |
| --- | --- | --- | --- |
| `@ai-sdk/anthropic` | 4.0.128 | 4.0.128 | Messages |
| `@ai-sdk/cohere` | — | 4.0.104 | Text request fixture and factory probe |
| `@ai-sdk/gateway` | — | 4.0.180 | Gateway V4 text request |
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
| 2. Model contract | Separate provider codecs from [request construction](../request.blood) and [response parsing](../response.blood). Add a model registry, custom adapters, typed content parts, provider options, raw and normalized finish reasons, warnings, usage details and metadata. | A fifth test provider can register without modifying core dispatch. Existing `generate_text` and `chat` calls still work. |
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
4. Add a streamed variant with an intentionally delayed final frame. Keep the [streaming transport](../stream_curl.blood) separate from [buffered curl](../curl.blood) and read the status before delivering incremental body chunks. Test cleanup on cancellation and consumer failure.
5. For UI streams, assert `Content-Type: text/event-stream`, `x-vercel-ai-ui-message-stream: v1`, matching part IDs, correct lifecycle events and the terminal `[DONE]` marker on success. Never forward provider SSE directly as UI events.

## Release policy

Run Blood tests and the pinned offline comparisons on every change. Gate regressions in verified scenarios. Report the remaining mismatches, including untested cases. Run opt-in live tests separately with spending limits. On a reference upgrade, diff the exports, declarations, provider defaults and fixture traces before advancing the baseline.
