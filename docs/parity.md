# AI SDK compatibility

The baseline is `ai@7.1.20`. Offline suites run the same input through the SDK and through Blood, and compare requests, results, events, errors and callbacks. [Known differences](#known-differences) lists what does not match. The [checklists](checklists) go through the SDK source of each function, and the [comparison log](comparisons.md) describes the fixtures. See the [usage guide](advanced.md) for runtime requirements.

## Evidence

The table lists the base suites. [compare.mjs](../parity/compare.mjs) runs them and then the suites of the comparison log, which start in [native.mjs](../parity/native.mjs).

| Evidence | What it checks |
| --- | --- |
| [Reference runner](../parity/compare.mjs) and [fixture catalog](../parity/fixtures.json) | A V4 mock plus real OpenAI Chat, OpenAI Responses, Anthropic and Google adapters with injected fetch. The Blood runner uses its own replay transport. Nine cases compare HTTP requests, attempts, text, usage counts, normalized and raw finish reasons, or error categories. |
| [Registry test](../tools/registry_tests.blood) and [content tests](../prompt/parts_tests.blood) | A custom codec round trip, model alias validation, mixed text and image input, provider options, response metadata, warning and usage fields. |
| [Decoder tests](../stream/stream_tests.blood) | All four SSE formats, split UTF-8, line endings, multi-line data, truncated or malformed input, usage and terminal snapshots. |
| [Loopback suite](../parity/stream.mjs) | The pinned compatible adapter supplies the expected request and text deltas. A real curl child connects to a temporary local server. The first delta unlocks the final frame. Further cases check 429 retries, 401, cancellation before and during delivery, consumer errors, early EOF, stalls, attempt counts and connection closure. |
| [UI clients](../parity/ui.mjs) and [Blood endpoint](../parity/runner/ui.blood) | Official text and SSE transports, `readUIMessageStream`, React `useChat` rendering, Vue Chat state, metadata, data and tool output. [Native tests](../ui/ui_tests.blood) cover validation and frame handling. |
| [Schemas](../schema/schema_tests.blood) and [tools](../tools/tools_tests.blood) | Local validation, partial JSON, tool-only replies, choice, repair, approval, replay protection and result encoding. |
| [Agent comparison](../parity/agent.mjs), [Blood tests](../agent/agent_tests.blood) and [MCP tests](../tools/mcp_tests.blood) | Full buffered request bodies, finish reasons, usage, text, pending counts and streamed UI events for approved, denied, skipped, pending and mixed calls. Pre-cancellation prevents requests. Blood tests cover parallel ordering and stop conditions. The [reference runner](../parity/compare.mjs) checks MCP envelopes against the SDK parser. |
| [Family tests](../providers/families_tests.blood), [worker round trip](../bridge/tests/blood.test.mjs) and [SDK fixtures](../bridge/tests/families.test.mjs) | Batch boundaries, order, dimensions, provider options, ranking, binary round trips, upload metadata and unsupported operations. |
| [Providers](../bridge/tests/providers.test.mjs), [Gateway and previews](../bridge/tests/preview.test.mjs) and [Workflow](../parity/ui.mjs) | Adapter factories and injected HTTP requests, V4 Gateway headers and body, video and batch job fixtures, decision, evaluation, extraction, a loopback WebSocket and Workflow reconnect at an event boundary. |

Follow the [development commands](../README.md#development) with Blood on PATH. The JS suites rebuild the native runner. All fixtures use synthetic data. No live credentials are required. The React test currently emits a deprecation warning for `react-test-renderer`.

### Compatibility choices

- `.OpenAI` selects Chat Completions. `.Responses` selects the endpoint used by the SDK's default OpenAI factory.
- A reply without text fails with `NoText` in the original Blood calls. The reference suite selects `allow_empty: true` to return an empty string and the finish reason, as the SDK does.
- [Checked buffered calls](advanced.md#buffered-text-with-sdk-retry-defaults) default to two retries, use retry headers and preserve typed error histories. The original `Options {}` keeps zero retries by default and bounded backoff for explicit retries.
- Streaming uses synchronous Blood services. The tests cover the compatible wire over real loopback HTTP and additional provider formats through incremental decoder fixtures. Native events are separate from AI SDK UI message events.
- The runtime inventory marks an export as verified only after a line-by-line [checklist](checklists) of its SDK source has no open item.

## What counts as parity

1. **Blood behavior.** Equivalent inputs produce equivalent provider requests, results, errors, lifecycle events and cancellation behavior. Keep the existing Blood convenience calls.
2. **Wire compatibility.** Existing clients can call a Blood HTTP server and consume its text and UI message streams. Test this with the official client.
3. **Source compatibility.** React hooks, TypeScript generics, JavaScript provider plugins and framework integrations depend on their host runtimes. Keep the official packages on the client or offer a TypeScript bridge. A Blood-only package cannot replace those imports directly.

The [version matrix](#version-matrix) separates the test harness and optional worker. Native text, UI framing, tools and agent loops run without Node.

The [runtime inventory](ai-sdk-7.1.20.csv) lists 198 exports from `ai`, 34 from `ai/ui` and 27 from `ai/test`. These are names by entry point, including aliases and duplicates. They are **not a feature count**. The inventory comes from the named exports in the [published package](https://registry.npmjs.org/ai/-/ai-7.1.20.tgz) under `dist/{,ui/,test/}index.js`. It excludes internals, type-only exports, framework packages and provider packages. Audit those separately before claiming ecosystem parity.

Each entry has a status.

- **Verified** requires a cross-runtime test, a version and a checklist without an open item. Known differences stay listed.
- **Partial** means related behavior exists.
- **Delegated** means an official JS client or the optional worker provides the behavior.
- **Unmapped** means there is no reviewed Blood equivalent.

The 259 entries currently include 259 verified, 0 partial, 0 delegated and 0 unmapped entries. A new SDK version can bring back the other three.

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
| `@ai-sdk/anthropic` | 4.0.128 | 4.0.128 | Messages, files, skills and batches |
| `@ai-sdk/cohere` | — | 4.0.104 | Text, embeddings and reranking |
| `@ai-sdk/gateway` | — | 4.0.180 | Gateway models, streams, media, realtime, batch and account |
| `@ai-sdk/google` | 4.0.149 | 4.0.149 | Gemini generateContent, embeddings, batches and Veo video |
| `@ai-sdk/groq` | — | 4.0.102 | Text |
| `@ai-sdk/mcp` | 2.0.122 | — | JSON-RPC envelopes |
| `@ai-sdk/mistral` | — | 4.0.107 | Text and embeddings |
| `@ai-sdk/openai` | 4.0.144 | 4.0.144 | Chat Completions, Responses, embeddings, images, files, skills, batches and realtime |
| `@ai-sdk/openai-compatible` | 3.0.112 | 3.0.112 | Compatible text and streaming fixtures, optional worker configuration |
| `@ai-sdk/provider` | 4.0.43 | 4.0.43 | V4 model contracts |
| `@ai-sdk/provider-utils` | 5.0.99 | 5.0.99 | Provider utilities |
| `@ai-sdk/react` | 4.0.216 | — | useChat |
| `@ai-sdk/vue` | 4.0.210 | — | Chat |
| `@ai-sdk/workflow` | 2.0.142 | — | WorkflowChatTransport |
| `@ai-sdk/xai` | — | 5.0.70 | Text, images, files and batches |
| `ai` | 7.1.20 | 7.1.20 | Core, UI protocol, test doubles and delegated operations |
| `react` | 19.2.4 | — | Hook host |
| `react-dom` | 19.2.4 | — | React runtime dependency |
| `react-test-renderer` | 19.2.4 | — | Rendered hook assertion |
| `vue` | 3.5.48 | — | Vue runtime |
| `workflow` | 5.13.2 | — | Workflow runtime dependency |
| `ws` | — | 8.23.4 | Realtime WebSocket |
| `zod` | 4.3.6 | 4.3.6 | SDK schemas |

## Adding a comparison

1. Write the inputs as synthetic data with a dummy key. Never copy credentials or real conversations into fixtures.
2. Give the same input to the SDK and to an operation of the [Blood runner](../parity/runner). For provider tests, inject a fake `fetch` into the real JS adapter and a fake `Transport` into Blood.
3. Compare the method, URL, relevant headers, JSON body, results, errors, callbacks and number of attempts. Keep event order, missing fields and nulls. Normalize generated IDs and timestamps on both sides.
4. Register a new operation in [programs.mjs](../parity/programs.mjs) if it belongs in a program other than `trace`, and call the suite from [native.mjs](../parity/native.mjs).
5. Update the inventory, the checklist of the function and the [comparison log](comparisons.md). [inventory.mjs](../parity/inventory.mjs) fails if the counts or versions on this page are out of date.

The [OpenAI adapter](https://ai-sdk.dev/providers/ai-sdk-providers/openai) of the SDK uses Responses by default, so Chat Completions has its own fixtures with `openai.chat(modelId)`.

## Release policy

Run Blood tests and the pinned offline comparisons on every change. Gate regressions in verified scenarios. Report the remaining mismatches, including untested cases. Run opt-in live tests separately with spending limits. On a reference upgrade, diff the exports, declarations, provider defaults and fixture traces before advancing the baseline.
