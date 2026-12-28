# Usage guide

Start with the [native text example](../README.md). Code fragments below use its `model` and the [chat history](../README.md#chat-with-history). [AI SDK compatibility](parity.md) lists the versions and test evidence. Features are experimental.

- Text: [checked calls](#buffered-text-with-sdk-retry-defaults), [prompts and files](#model-message-prompts), [streaming and provider settings](#streaming-with-sdk-retry-defaults), [structured output](#structured-output), [low-memory runs](#low-memory-runs)
- Agents: [tools and agents](#tools-and-agents), [approvals](#agent-approval-policy), [provider tools](#provider-tools), [background tools](#anthropic-background-tools), [tool search](#deferred-tools), [MCP](#mcp-tool-sessions)
- Clients: [UI streams](#ui-streams), [direct chat](#direct-chat-with-an-in-process-agent), [HTTP piping](#piping-to-an-http-server)
- Other models: [reranking](#reranking-results), [embeddings](#embedding-results-and-batch-limits), [native families](#native-model-families), [worker, media and batches](#optional-sdk-worker), [Gateway](native.md#vercel-ai-gateway)

## Buffered text with SDK retry defaults

Use [generate_text_checked or chat_checked](../generation/checked_generation.blood) with the same model and transport as the native example. Both can raise `genai.Error` for local problems and `genai.SDKError` for provider failures. Omitting options selects `Options.sdk()`. It allows empty text, uses the SDK tool choice rules and defaults to two retries. The request omits the output token limit unless required by the provider. To override one setting, start with the SDK defaults.

```blood
let options = genai.Options.sdk()
options.max_tokens = 2048
let result = genai.generate_text_checked(model, "Explain this code.", options)?
```

The original `generate_text` and `Options {}` retain their 1024-token limit and zero retries. Passing `Options.sdk()` to `chat` enables the new request and retry policy while keeping its existing error type.

`Curl` captures the final response headers for checked calls. Custom transports should supply `Response.headers` with lowercase names, `status_text`, `wall_ms()` in Unix milliseconds, `offset_seconds()` east of UTC and `pause(ms)`. Implement `cancelled()` and interrupt pending requests and waits in your transport to support cancellation. A model call starts at `Request.attempt == 0`.

The first retry waits two seconds and the next waits four unless a usable retry header overrides the delay. `Retry-After-Ms` takes precedence over `Retry-After`. The latter accepts seconds or an HTTP date. Inspect `SDKError.fields()` for the serialized error or `SDKError.json()` for detailed attempt messages. The error can include prompts, tool data, response headers, URLs and response bodies. Review or redact it before logging.

## Model message prompts

Use `generate_text_prompt` or `stream_text_prompt` with an SDK prompt object. The same input works with `agent.generate_prompt(input)?` and `agent.stream_prompt(input)?`. Set `agent.options.options` to `Options.sdk()` for SDK token limits and retry defaults.

```blood
let input = std.json.Value.parse(r#"{"instructions":"Answer in French.","messages":[{"role":"user","content":"Where is Lyon?"}]}"#)?
let reply = genai.generate_text_prompt(model,input)?
```

To reuse the conversation with another native API, pass `genai.prepare_prompt(model,input)?`'s `messages` and `options` together. Preparation preserves separate instruction blocks and handles provider-specific message grouping. Pass `move options` as the third argument to carry your settings into that result. Prepare again if you change providers.

Use an application-owned outer object. Copy only `messages` from untrusted client input. The host can explicitly allow leading system messages with `allow_system_in_messages`. The conversion handles text parts, [file attachments](#prompt-files) and completed local tool exchanges. System messages after the first user turn need the same flag, and [the provider decides](#message-options-and-later-system-messages) whether it accepts them.

For a tool run by the provider, keep the `tool-call` part with `providerExecuted: true` and its `tool-result` together in the assistant history. Preserve the provider options on each part. The adapter can replay stored Responses item IDs, Anthropic server and MCP blocks, or Gemini server tool and code execution parts. Chat adapters keep the function call. These history entries do not dispatch a local tool. Rebuild the prompt from the original history after editing the assistant text or switching providers. Only replay trusted provider history because it can reference stored items.

When a conversation ends with approval responses, the text and agent prompt APIs check the approval and call IDs against earlier assistant parts. Keep the request and its response together in trusted history. The first decision for a call wins. Existing results take precedence over a new denial. For OpenAI Responses, set `providerExecuted: true` on a provider approval response to emit an `mcp_approval_response` item.

When preparing manually, use `prepare_stream_prompt` before `stream_text`. Observers that request model parts receive `tool-output-denied` before the first model step. The buffered `prepare_prompt` adds a denial result for a provider call, while streaming only forwards the decision and denial event. Use `resume_agent` or `resume_agent_ui` with the original pending run to execute approved local tools. By default, replaying a prompt does not authorize local execution.

### Executing approvals from saved messages

When a host has authenticated the decisions in a saved conversation, set `agent.options.execute_prompt_approvals = true` before calling `agent.generate_prompt` or `agent.stream_prompt`. Keep that setting under host control. A client-supplied approval flag alone is insufficient. Supply `agent.options.approvals` with the original secret to verify signed requests. Signatures bind the original tool call and its input. The host still needs to authenticate the decision and prevent replay across requests.

The same setting applies to `DirectChatTransport.send_checked` and the tool-enabled text APIs. For direct chat, validate decisions on the server before passing the request to the transport. UI validation errors occur before the stream starts. After the start event, signature failures produce a redacted error chunk and the detailed error remains in `AgentRun.start_error`.

For a single model step with tool execution, use `AgentOptions.for_text` and bind `Tools`, `Middleware`, `std.tasks.Tasks` and the usual transport. The streaming variant also needs `Observer`.

```blood
let settings = genai.AgentOptions.for_text()
settings.options.tools = [lookup]
let run = genai.generate_text_with_tools(model,input,settings)?
```

For the behaviour of `ToolLoopAgent`, start from `AgentOptions.for_agent`. It stops after 20 steps and reports a warning to `Middleware.on_run_event` when it reaches that limit. For a limit of your own, set `max_steps` and `default_limit = false`. `agent.generate_call(input,call)` and `agent.stream_call(input,call)` also take an [AgentCall](../ui/ui_call.blood): call options with their schema, `prepare` for the SDK's `prepareCall`, and a `timeout`. The timeout of the call goes before the one that `prepare` sets.

```blood
let agent = genai.Agent { model, options: genai.AgentOptions.for_agent() }
let run = agent.generate_call(input,genai.AgentCall { options: .Some(choice), schema: .Some(shape), prepare: .Some(prepare_call) })?
```

Set `settings.execute_prompt_approvals = true` only for authenticated history. Set `settings.max_steps` above one for follow-up calls. `stream_text_with_tools` takes the same arguments. Both APIs return an `AgentRun` with the history and each completed step. `AgentOptions.for_text` enables parallel execution and invalid-input recovery by default. Set `settings.tool_call_concurrency = .Some(1)` to run tools sequentially.

Blood uses the current tool definitions and active tool list, checks the original schema input, reapplies refinement and checks the current approval policy before dispatch. Set `recover_invalid_tools = true` to return invalid approved inputs as tool errors. Approved tools execute in call order by default. Responses for calls that already have results in the final tool message are skipped. A partial set of approvals can execute authorized calls before raising a missing-results error. Persist execution records even if the request fails.

### Prompt files

In user content, mix text with `file` parts. Each file has a `mediaType`, optional `filename` and `data`. Supply base64, a data URL, a web URL or a tagged value such as `{"type":"text","text":"Hello"}` or `{"type":"reference","reference":{"openai":"file-123","anthropic":"doc-1"}}`. Only the selected provider's file ID is sent. Keep the outer input and callbacks private because they can contain IDs for other providers.

```blood
let input = std.json.Value.parse(r#"{"prompt":[{"role":"user","content":[{"type":"text","text":"Summarize this document."},{"type":"file","mediaType":"application/pdf","data":{"type":"reference","reference":{"openai":"file-123"}}}]}]}"#)?
let reply = genai.generate_text_prompt(model,input)?
```

Files are prepared for the selected adapter. Use the original prompt when switching providers. Supported media vary by adapter. For example, OpenAI Chat accepts inline PDFs, Responses accepts PDF URLs, and Anthropic uses document blocks with optional titles, context and citations. Prompt conversion itself never fetches a URL.

To inline remote files, provide a `genai.DownloadHost` that performs one request and does not follow redirects. Pass the status and `Location` header to `DownloadBuffer.start`. `Download` accepts only http, https and data URLs. It refuses local names and private addresses, checks every redirect, blocks https to http and stops after 10 redirects. It does not resolve host names, so the host must still refuse names that resolve to private addresses. The example below runs inside that service binding and the usual `Transport` binding. The resolver fetches only URLs the selected model cannot use directly. The limit applies to each file.

```blood
let input = std.json.Value.parse(r#"{"prompt":[{"role":"user","content":[{"type":"file","mediaType":"application/pdf","data":"https://cdn.example.com/doc.pdf"}]}]}"#)?
let resolver = genai.Download { max_bytes: 8388608 }
let options = genai.Options.sdk()
options.prompt_assets = .Some(resolver.prompt_assets(model,input)?)
let reply = genai.generate_text_prompt(model,input,options)?
```

Use the same model, input and trust setting for planning and generation. For a custom resolver, call `model.prompt_downloads(input)?` and return one optional `Downloaded` per entry to `genai.PromptAssets.from_results(plan,results)?`. Entries include user files and tool result files in order, including repeated URLs. The last nonempty result for a URL applies to every occurrence. Keep assets scoped to a single prompt. Without assets the adapter receives the original URL and may reject it.

## Streaming with SDK retry defaults

Pass `Options.sdk()` to `stream_text` or `stream_text_low_memory` to share one retry limit across HTTP failures and retryable provider errors before output. With the default limit, an HTTP 429 followed by a retryable Gemini error leaves one final attempt. Once the stream starts delivering text or tool input, automatic retries stop. Inspect `Generation.stream_error` before using the result. The observer receives terminal provider errors via `on_stream_error`. Cancellation and local failures can still raise `genai.Error`.

`StreamCurl` reads response headers and rejected response bodies. A custom `StreamTransport` can call `stream.begin(response)?` before `stream.feed(bytes)?`. Supply the body on non-2xx responses, and implement the same clock and pause methods as for buffered requests. The synchronous observer reports retries via `Event.Retry`. SDK error diagnostics may include the raw provider frame, including malformed JSON. Redact them before logging.

### Retrying after partial output

```blood
let options = genai.Options.sdk()
options.stream_retries = .Some(1)
let answer = genai.stream_text(model, history, options)?
```

By default, `stream_retries` is `.None`. With `.Some(1)`, a stream error can restart the current step once, even after text has reached the observer. Each replay restores the full `max_retries` budget. Earlier steps stay in the conversation. Already delivered text remains visible. Use the returned `Generation` for the recovered text, calls and usage. Tool arguments and subsequent events are buffered so a discarded attempt cannot run a tool.

When `stream_retries` is set, the observer's `fn retry_stream(issue: genai.SDKError) -> bool` receives stream errors before the replay decision. Returning true permits one extra replay after automatic retries are exhausted. Set `.Some(0)` for callback-only replay. `on_stream_error` reports terminal errors. The retry decision is synchronous and separate from the terminal notification. HTTP startup failures use `max_retries` alone.

### Agent UI during retries

With `Options.sdk()`, `AgentUI` and the SSE mode of `UIObserver` stream tool input starts and argument deltas. Implement `UISink.retry_stream` to request a replay. A retry can leave partial text on screen, so each text part needs a unique ID across attempts and agent steps. The first occurrence keeps the provider ID. Blood gives collisions a stream-local serial ID by default. To use random IDs like the SDK, implement `UISink.new_part_id` with `std.sys.Random` as shown in the [agent test sink](../parity/runner/replay_agent.blood).

Custom observers can opt into `model_parts()` and implement `on_model_part(part: std.json.Value)` to receive step starts, SDK text and tool input parts in place of text callbacks and `Delta` / `Arguments` events. Implement `on_model_start()` and `on_model_finish(generation, started_step)` for the outer boundaries. Existing observers retain their original callbacks by default.

### Provider reasoning summaries

With `Options.sdk()`, OpenAI Responses, Anthropic and Gemini summaries are available in `step.reasoning`. The answer in `step.text` excludes these summaries. Use `step.sdk_reasoning()` for SDK parts with provider options, including signatures and opaque redacted blocks. Agent history preserves their positions across tool calls. Keep the complete history on the server and treat provider metadata as sensitive.

OpenAI Responses uses stored item references by default. With `options.provider_options = .OpenAI(false)`, Blood groups summaries by item ID, includes the encrypted content in the next request and skips items missing that content. When streaming, an explicit `.OpenAI(true)` closes each summary immediately. Other settings keep the last summary open until the item finishes so it can receive encrypted content. Use the same storage setting throughout a conversation.

The UI sends reasoning events by default. Implement `fn send_reasoning() -> bool { false }` in your `UISink` to omit them while retaining the model history. A custom observer can receive the incremental V4 events via `on_reasoning`. An observer with `model_parts()` enabled receives them via `on_model_part`. The plain low-memory stream forwards the events without collecting the summaries.

### Provider request settings

Set `Options.provider_settings` to the SDK's `providerOptions` object, and `Options.reasoning` to one of its reasoning levels. Settings for other providers in the object are ignored.

```blood
let options = genai.Options.sdk()
options.reasoning = .Some("high")
options.provider_settings = std.json.Value.parse(r#"{"anthropic":{"serviceTier":"standard_only"}}"#)?
```

OpenAI Chat and Responses read the `openai` key, and Gemini reads `google`. A compatible model reads `openaiCompatible` and its `Options.compatible_name`, in camel case; options the SDK does not know under that name go into the request body unchanged. Set `Options.compatible_include_usage` to ask a compatible server for token usage in streams. Blood applies the SDK's rules for the chosen model. It checks option values before sending, picks the thinking mode or effort and the token limit, and adds Claude's beta headers. A setting the model does not accept is changed or dropped, and `Request.sdk_warnings` says so. Explicit `thinking` and `effort` options take precedence over `reasoning`.

`Options.compatible_hooks` adapts an OpenAI-compatible server. `transform_body` changes the request body and can add warnings, like `transformRequestBody`. `metadata` and `stream_metadata` read provider metadata from a response body or from the chunks of a stream, like `metadataExtractor`. `convert_usage` replaces the token counts, like `convertUsage`. `Options.compatible_query` adds URL query parameters to every text request, like `queryParams`. To send a file URL that such a server supports, set `supported_by_model` on the entries of `Model.prompt_downloads` before you download the rest.

For Claude, set `includePings` to `true` to receive `ping` parts from streams through `Observer.on_model_part`. UI streams leave them out, as the SDK does.

A Gemini model ID can be a path such as `tunedModels/my-model`. Gemma has no system instruction, so its first user turn starts with the instructions. A `google.continuationToken` option resumes a response and takes precedence over `Options.continuation_token`.

With `Options.sdk()`, messages can be empty, as in the SDK. `Message.no_content` marks one without any content. The original `Options {}` still rejects empty text.

### Message options and later system messages

`prepare_prompt` keeps the `providerOptions` of instructions, messages and content parts. For Claude, set `cacheControl` on any of them to end a cached prefix there. Claude accepts four breakpoints in a request, so Blood leaves out the rest and adds a warning.

Pass `allow_system_in_messages: true` to accept system messages inside a trusted conversation. OpenAI, compatible servers and Claude receive a later system message at its place. Google rejects it. On Claude, a system message can also set `clearAt`, `effort` or `toolChanges`. Never accept system messages from user input.

OpenAI Chat and Responses accept `promptCacheBreakpoint` on instructions, parts and tool results. If the model does not support breakpoints, Blood leaves them out and adds one warning. In Chat, `name` sets the participant name of a message. For compatible servers, every field under `openaiCompatible` is copied into the message, part, tool call or tool result it was set on.

A Responses system message with empty text can change the request from that point on. Set `reasoningEffortUpdate`, `textFormatUpdate` or `additionalTools` in its `openai` options. The first two need GPT-6 or later. `additionalTools` also works on tool results. It only selects tools that the request already registers, and Blood sends their registered definitions.

In native code, `Message.system` marks a system message, and `turn_options`, `part_options` and `Options.system_options` hold these options.

With a Responses `conversation`, keep passing the full history. Blood leaves out replies the conversation already holds, using the item IDs stored in each message. With `previousResponseId`, send only the turns after that response.

### Anthropic streaming tools

With `Options.sdk()`, streamed Anthropic tools request eager input by default. Set `options.anthropic_tool_streaming = .Some(false)` to disable it. The individual tool's `provider_options.anthropic.eagerInputStreaming` overrides that setting. The original `Options {}` defaults remain unchanged.

The UI receives an `anthropic.message_start` custom event with the provider's ID, model and initial usage. Tool inputs from resumed messages go through the same validation and approval rules as new calls. The UI holds later parts until it can present the validated calls in order. Agent history preserves separate assistant text blocks using UTF-8 byte offsets in `text_block_ends`. Clear or recompute those offsets if middleware edits the text. An interrupted Anthropic step keeps provisional counts on the native generation. SDK usage is published only on completion.

### OpenAI Responses and terminal tool calls

SDK streaming uses the function arguments from the completed Responses item. A fragment without a completed item cannot trigger execution. The original OpenAI item ID stays in `providerMetadata` even if an ID collision causes the UI to use a fresh text ID. The next request pairs a client function and its output with `call_id`. With storage enabled, non-reasoning models can reuse the original text item by reference. With `options.provider_options = .OpenAI(false)`, Blood sends the text and phase inline. Edited history falls back to the current text.

Across providers, SDK mode executes tools only when the model finishes with `stop` or `tool-calls`. A truncated or filtered step can expose proposed inputs without producing results. Check the step finish reason before reusing such history.

### Gemini streaming tools

SDK streaming preserves text and function calls in their original order, including multiple parts in one frame. Signed calls carry Google thought signatures through UI events, results and the next request. If the provider omits a call ID, Blood assigns a local ID and checks it against earlier calls.

The [incremental argument decoder](../providers/google/gemini_arguments.blood) handles incoming `partialArgs`, including nested fields, contiguous array indices, continued strings and empty containers. Only completed calls enter validation. The standard Google endpoint does not request Vertex-only streaming features.

### Agent results on startup failure

If the SDK stream fails before a step starts, `run.start_error` holds the failure. No assistant message or step is added for that request. Check for an empty `run.steps` before indexing it. Like awaiting the SDK steps promise, `run.completed_steps()?` returns earlier steps or raises `AI_NoOutputGeneratedError` when none were recorded.

Use `step.sdk_usage(model.provider)?` for the SDK token breakdown and `run.sdk_total_usage(model.provider)?` for the final usage object. The latter requires a recorded step. A missing finish event after an earlier completed step leaves the SDK totals unset. The native `run.usage` ledger keeps the measurements from completed steps. The [agent comparison](../parity/replay-agent.mjs) covers buffered and streamed Chat, compatible, Responses, Anthropic and Gemini calls.

## Reranking results

Use `rerank_checked(endpoint, query, documents, options)?` with a [RerankingModel](../embedding/rerank.blood), `std.sys.Random` and `std.sys.Clock`. Pass a vector of JSON strings or objects. The model receives the document type, original values, optional `top_n`, headers and provider options. Empty input skips the model. The checked API preserves model order and repeated indices and rejects invalid indices before looking up documents. The existing `rerank` convenience function keeps its stricter text and count checks.

`RerankResult.json()` includes the original documents, scores with original indices and documents, the response and any provider metadata. Call `reranked_documents()` to retrieve just the ordered documents. Implement `observe()` and `event(name, event)` to receive lifecycle events, including warnings. Only send events to trusted handlers since they can contain raw headers and documents. Custom models implement `pause(ms)` for retry delays and `cancelled()` for cancellation checks between calls.

For Cohere, provide `NativeCohereReranking` with `ParallelCurl` or your own `ParallelTransport`. For example, with a model ID and key supplied by your application,

```blood
provide { std.sys.Host, genai.ParallelCurl, genai.NativeCohereReranking(key) } {
    let endpoint = genai.Endpoint { provider: "cohere", model: model_id }
    let documents: Vec<std.json.Value> = [.Str("The train arrives at noon."), .Str("The stop is on Main Street.")]
    let result = genai.rerank_checked(endpoint, "Where is the stop?", documents, genai.RerankOptions { top_n: .Some(1) })?
    let ordered = result.reranked_documents()
    assert ordered.len() <= documents.len()
}
```

Set `provider_options` to a JSON object such as `{"cohere":{"relevantSpans":{"threshold":0.5,"maxSpans":3}}}` on models supporting spans. Read the resulting per-document spans in `provider_metadata` under `cohere.relevantSpans`. Cohere receives object documents as JSON strings. A custom transport can opt into callbacks with `observe_reranking()` and `reranking_event(name, event)`.

## Embedding results and batch limits

For OpenAI, Google, Cohere or Mistral, use `NativeEmbedding` with `ParallelCurl` or your own `ParallelTransport`. This separate HTTP service allows concurrent calls without changing existing implementations of `Transport`. The provider ID must match the one supplied with the key.

```blood
provide { std.sys.Host, std.tasks.PoolTasks, genai.ParallelCurl, genai.NativeEmbedding("openai", key) } {
    let endpoint = genai.Endpoint { provider: "openai", model: "text-embedding-3-small" }
    let options = genai.EmbeddingOptions { dimensions: .Some(512), max_parallel_calls: .Some(2) }
    let result = genai.embed_many_checked(endpoint, ["maple", "oak"], options)?
    assert result.embeddings.len() == 2
}
```

Set `EmbeddingOptions.provider_options` to an SDK provider-options object or configure `Endpoint.provider_options` as JSON. Call options take precedence. Provider-specific output dimensions override the general `dimensions` setting. Google and Cohere accept a `content` array with one entry per input. Each entry is either null for text alone or an array of parts. Empty text omits the initial text part when extra parts are present. Google supports text, inline data and file references. Cohere supports text and image data URLs. The library passes references to the provider without fetching them.

Custom HTTP transports can opt into native callbacks through `observe_embeddings()` and `embedding_event(name, event)`. Events may arrive concurrently. The final result preserves input order.

Use `embed_checked(endpoint, value, options)?` or `embed_many_checked(endpoint, values, options)?` to keep the input, embeddings, token count, warnings, provider metadata and response for each batch. `EmbeddingResult.json()` produces the corresponding SDK shape. An unavailable token count is `.None` and serializes as JSON null. An empty batch uses zero tokens and makes no requests. The existing `embed` and `embed_many` functions continue to return vectors.

Provide an [EmbeddingModel](../embedding/embedding.blood), `std.sys.Random` and `std.tasks.Tasks`. Custom providers implement `do_embed` and can declare count and UTF-8 byte limits through `limits`. A single oversized value stays intact. If the provider allows parallel requests, `max_parallel_calls` bounds each group. Calls can finish out of order. The returned rows and warnings follow input order. The provider can transform options for each range once before retries and implement cancellation, pauses and clock access.

To receive lifecycle events, return true from `observe()` and implement `event(name, event)`. The observer may receive input values, headers, raw responses and application context. Only pass trusted handlers. The [test provider](../embedding/embedding_tests.blood) shows how to implement a model with independent retries per range.

## UI streams

For a chat POST, decode the body with `genai.ui_messages(body)?`. It accepts a nonempty array under `messages`, requires IDs and joins text parts in each user or assistant message. It skips reasoning, step markers and custom data, rejects unsupported parts including tool history, and rejects system messages. Supply system instructions on the server. Keep authoritative tool history in the application.

For a saved conversation, pass the messages array to [UIMessageSchema](../ui/ui_schema.blood). Use the normalized result with [convert_to_model_messages](../ui/ui_conversion.blood) to build SDK model-message JSON. These functions raise `SDKError`. For example, when no tools are registered, use an explicit empty list to avoid replaying stale tool outputs.

```blood
let schema = genai.UIMessageSchema { tools: .Some([]) }
let checked = schema.parse(messages)?
let converted = genai.convert_to_model_messages(checked, genai.UIConversion {
    ignore_incomplete: true,
})?
```

The converter retains role and step boundaries, approval records, tool results and file references. It assumes validated inputs and already normalized file URLs. The host still controls which system instructions, files, tools and approvals are trusted. Use `UIReader.resume` to restore an assistant snapshot. `push_checked` reports protocol errors with chunk IDs.

Use [StreamResponse](../stream/stream_response.blood) for custom status and headers. Its incremental body exposes `prelude`, `push`, `tick` and `finish`. Schedule `tick` on a monotonic timer for idle comments. Override the default connection header if the server closes the socket.

Use [UIStream](../ui/ui.blood) to build [UI message events](https://ai-sdk.dev/docs/ai-sdk-ui/stream-protocol) and replay them from an event offset.

```blood
let stream = genai.UIStream.new("reply-1", false)
let headers = stream.headers()
stream.push(.Metadata(r#"{"model":"demo"}"#))?
stream.push(.Text("Hello"))?
let first_body = stream.resume(0)?
let cursor = stream.position()
stream.push(.Data { name: "progress", json: "100" })?
stream.push(.Finish(.Stop))?
let remaining_body = stream.resume(cursor)?
```

Send the headers once, then write the two body segments in order. Use `true` for plain text. For SSE, the opening frames are automatic. A terminal `.Finish`, `.Error` or `.Abort` closes the stream. Emit `.ToolInput`, `.Approval` and `.ToolOutput` explicitly when managing tool state. Keep error messages safe to display.

For a decoded SDK text stream part, call [to_ui_message_chunk](../ui/ui_chunk.blood). For an entire stream, use [UIChunkStream](../ui/ui_chunk_stream.blood). It suppresses duplicate invalid tool errors and emits metadata before step boundaries. Pass normalized URLs in steering attachments. When a tool transforms its arguments, set `input_schema_input` to the original input on the approval request and clear it afterward.

```blood
let options = genai.UIChunkOptions {
    response_message_id: .Some("reply-1"),
    redact_tool_errors: .Some(true),
}
let converter = genai.UIChunkStream.new(move options, .Null, true)?
// Repeat for each SDK text stream part. Each call returns zero or more chunks.
let chunks = converter.push(part, .Null)?
let event = converter.finish(false)
```

Pass original messages instead of `.Null` to continue an assistant response. The final constructor argument enables snapshots. Call `snapshot()` after a finish-step to read a step event. On source failure call `fail_source(error)`, then close with `finish(false)`. Use `finish(true)` on consumer cancellation. A second close returns `.None`.

Local tool error text reaches the UI by default. A custom `on_error` masks it unless you explicitly disable redaction. Provider execution errors always preserve their payloads. Keep sensitive data out of errors and treat the final event as server-side state because it can contain the original failure. If `history_warning` contains a tool call ID, later reasoning followed a redacted error. Use your saved model history when resuming that conversation.

For live model output, implement `genai.UISink.write(bytes: str) fails { genai.Error }` on a layer such as `HttpBody`. Write through to the response and implement `cancelled()` for disconnects. Send the matching headers before streaming.

```blood
provide { std.sys.Host, HttpBody, genai.UIObserver("reply-1", false), genai.StreamCurl } {
    let _ = genai.stream_text(model, history, genai.Options {})?
}
```

The observer sends deltas, partial JSON data, completed tool inputs and the final reason. The caller handles failures. The live sink owns persistence. For manual replay, `UIStream` keeps chunks in memory and `workflow_headers(run_id)?` includes the workflow run ID. Use the client's `startIndex` as a chunk offset. Authenticate the owner, bound storage and expire logs in your server. The [loopback test](../parity/runner/ui.blood) serves one conversation and demonstrates a reconnect after six events.

### Direct chat with an in-process agent

`DirectChatTransport.model_messages(request)?` validates UI history and converts it to model messages. A static tool that has disappeared from the agent's tool set can remain in completed history. Its prior output is omitted. For explicit validation and conversion rules, set the client's `schema` or `conversion` fields. Missing local tool results prevent a new generation.

Provide `genai.AgentUI` before the stream transport so that its observer receives the provider frames. The agent runs with your existing `Tools`, `Middleware`, task pool and `UISink` layers.

```blood
let direct = genai.DirectChatTransport { agent }
let request = genai.ChatRequest { id: "session", messages: ui_history }
let run = direct.send_checked(request,"new-reply")?
```

`send_checked` preserves SDK prompt and validation errors. With the SDK's defaults it looks for calls without a result after `Middleware.prepare`. An open call then ends the stream with an error, and the run has it as `start_error`. The existing `send` maps those failures to `genai.Error`. Both reuse the last message ID when continuing an assistant message. A new reply uses the supplied ID. Reconnection returns `.None` because the stream is local.

To use the SDK's UI stream options, call `direct.stream(request)?` with `genai.UIMessages(options)` and `genai.UIMessageObserver` instead of `genai.AgentUI`. `UIMessageStreamOptions` holds the chunk settings, the original messages and `track`, which keeps the reply for the callbacks. A `genai.UIMessageHooks` layer supplies message metadata and receives the step and end events. Use `genai.DefaultUIMessageHooks` if you need none.

```blood
let options = genai.UIMessageStreamOptions { track: true }
provide { SocketSink(), ChatHooks(), genai.UIMessages(options), genai.UIMessageObserver, ProviderTransport(), AppTools(), genai.DefaultMiddleware } {
    let run = direct.stream(request)?
}
```

`SocketSink`, `ChatHooks`, `ProviderTransport` and `AppTools` are your own layers. Invalid history fails before the first write. Later errors reach the client as an error chunk, followed by the end event. Set `direct.call` to an [AgentCall](../ui/ui_call.blood) for the SDK's call options, `prepareCall` and `timeout`. The time limits follow the SDK's rule if your hooks implement `UIMessageHooks.clock_ns`. Without a clock they are stricter and count every byte from the request. If the provider call refuses the history, `run.start_error` holds that error.

`convert_ui_messages_for_tools(messages, tools, conversion)?` converts history for a request that has these tools. A saved result keeps its output if its tool is registered again.

## Structured output

For the pinned SDK formats, set `Options.output`. This example requests a list of cities and validates each city before returning it.

```blood
let city = genai.Shape.object()
city.field("name",genai.Shape.scalar("string"))?
let spec = genai.Output.array(city)
spec.bounds(.Some(1),.Some(3))?
spec.name = .Some("cities")
spec.description = .Some("Cities along the Danube")
let options = genai.Options.sdk()
options.output = .Some(spec)
let reply = genai.generate_text_checked(model,"List three cities along the Danube.",options)?
let cities = reply.checked_output()?
```

A `Shape` describes a value as a Zod schema does for the SDK. It produces the same JSON Schema and accepts, projects and fills in the same values.

| Zod | Blood |
| --- | --- |
| `z.string()`, `z.number()`, `z.int()`, `z.boolean()`, `z.null()`, `z.any()` | `Shape.scalar("string")` and the other type names, `Shape.any()` |
| `.min(2).max(9)` for numbers, strings and arrays; `.length(4)` | `bounded(.Some(2.0),.Some(9.0))`, `sized(4)`. Strings count UTF-16 units |
| `.gt(0)`, `.lt(9)`, `.multipleOf(5)` | `above(0.0)`, `below(9.0)`, `multiple_of(5.0)` |
| `.regex(/^a/i)`, `.startsWith()`, `.endsWith()`, `.includes()`, `.trim()` | `pattern("^a","i")`, `starting`, `ending`, `containing`, `trimmed` |
| `z.email()`, `z.uuid()`, `z.iso.datetime()` and other formats | `Shape.format("email")`, `Shape.format("datetime",options)` |
| `z.enum()`, `z.literal()`, `z.tuple()`, `z.record()` | `choices`, `constant`, `constants`, `tuple`, `record` |
| `z.union()`, `z.xor()`, `z.discriminatedUnion()`, `z.intersection()` | `union`, `one_of`, `tagged`, `both` |
| `z.object()`, `.strict()`, `.loose()`, `.catchall()` | `object` with `field` and `optional_field`, `strict`, `loose`, `catchall` |
| `.nullable()`, `.default()`, `.prefault()`, `.catch()`, `.readonly()` | `nullable`, `default_value`, `prefault`, `fallback`, `read_only` |
| `.describe()`, `.meta()` | `describe`, `meta` |
| A getter or `z.lazy()` that refers to its own schema | `Shape.recursive("Node",node)` with `Shape.reference("Node")` inside |

Give a shape an `id` with `meta` to send it once and refer to it with `$ref`. Custom refinements and transforms are functions of the application: run them after `parse`. Blood reports that a value does not fit, without Zod's issue list. A pattern that needs more than ten million steps fails instead of blocking the program. `Pattern` offers the same regular expressions for other uses.

| Specification | What the application receives |
| --- | --- |
| `Output.text()` | The text as a JSON string |
| `Output.json()` | Any parsed JSON value |
| `Output.object(shape)` | A value validated and projected by a Blood `Shape` |
| `Output.choice(["yes","no"])` | The selected string from the `result` field |
| `Output.array(shape)` | The validated list from the `elements` field |

For the SDK's raw `jsonSchema` behavior, use `Output.object_schema(schema)` or `Output.array_schema(element)`. These send the supplied schema as a provider hint. They skip local validation of the object or individual elements. Array envelope and length checks still apply. Use `spec.response_format()`, `spec.parse_complete(text)?` and `spec.parse_partial(text)` to use the same codecs directly.

`generate_text_checked` reports parsing and validation failures as `SDKError`. A buffered result with a tool-only turn or a JSON null raises `NoOutputGeneratedError` when read with `checked_output()`. The standalone parser and stream accept JSON null. Stream output failures remain available through `checked_output()` after the text and finish events. Use `Observer.on_event(.Partial(json))` for snapshots of the first text block. Use `Observer.on_element(value)` to consume validated array items and `on_element_error(issue)` to observe a maximum-length violation. A retry restarts the item count, so account for replay before using a preview to change external state.

OpenAI requests default to strict schemas. Set `Options.strict_json_schema` to false to relax them. Set `Options.compatible_structured_outputs` to true for compatible servers with schema support. Anthropic and Gemini can use a provider-internal JSON tool. Its arguments become text for the output decoder. The [request comparisons](../parity/output-wire.mjs) cover the model IDs, fallback rules and schema conversions tested.

### Dedicated object APIs

The pinned SDK deprecates `generateObject` and `streamObject` in favor of the text APIs with an output specification. Use the dedicated Blood functions when you need their repair callback, lifecycle events or array stream format.

```blood
provide { std.sys.Host, genai.Curl, genai.DefaultObjectHooks } {
    let spec = genai.Output.choice(["cat","dog"])
    let answer = genai.generate_object(model,"Which animal barks?",spec)?
    let animal = answer.object()?
    let response = answer.json_response()?
}
```

Both functions take a string prompt and an optional fourth argument of type `Options`. Pass the output specification only once. `answer.json_response()?` returns an HTTP response containing the validated value. `answer.json()?` includes the request, response and usage. These fields can contain sensitive prompts and provider data.

For a conversation, use `generate_object_prompt(model,input,spec)?` or `stream_object_prompt(model,input,spec)?`. The JSON input can contain `messages` or a `prompt` string or message array. Supply trusted instructions as `instructions` or `system`. Instructions take precedence and may be a string, a system message or a list of system messages.

```blood
let input = std.json.Value.parse(r#"{"instructions":"Choose cat or dog","messages":[{"role":"user","content":"I have a pet."},{"role":"assistant","content":"What sound does it make?"},{"role":"user","content":"It barks."}]}"#)?
let answer = genai.generate_object_prompt(model,input,genai.Output.choice(["cat","dog"]))?
```

Build the outer input in trusted application code. For client-supplied history, copy only the messages. System messages inside history require an explicit fifth argument of `true` after the options and must precede the conversation. A flag inside the JSON cannot grant that permission. The native adapters accept [file attachments](#prompt-files) and completed local tool exchanges. Use an explicit `DownloadHost` to inline remote files. An incomplete tool exchange raises `AI_MissingToolResultsError` before the provider request, and `chat_checked` names the calls in its `toolCallIds`.

For streaming, provide your `Observer` layer and `genai.StreamCurl` in place of `genai.Curl`, then call `genai.stream_object(model,prompt,spec)?`. A changed snapshot produces `Event.Partial` before `Event.Delta`. For arrays, the text represents the projected list and `on_element` receives each new validated item. Fail an observer callback with `Error.Cancelled` to stop delivery. Implement `object_clock_ms()` with a monotonic millisecond clock to include `msToFirstChunk` in the step event.

Snapshots are provisional. A provider can fail after producing text, and final validation can fail after `Event.Finish`. Always check the returned `answer.object()?`. Buffered generation raises validation failures directly.

Replace `DefaultObjectHooks` with an `ObjectHooks` layer to observe `onStart`, `onStepStart`, `onStepEnd`, `onFinish` and streaming `onError` events. Its `repair_text(text,cause)` can return replacement JSON once after a parse or validation failure. Returning `.None` preserves the failure. A repair changes the final value only, leaving previous stream events intact.

Set `Options.headers` to a JSON object of extra HTTP headers for one call. Text, stream, agent and object calls send them with every attempt and step. A header replaces one with the same name, and `anthropic-beta` values are merged with the betas of the request. Line breaks and values that are not strings are refused.

### Single model calls

`genai.stream_model_call(model,input,options)?` sends one streamed request without retries and without running tools, like the SDK's `experimental_streamLanguageModelCall`. Provide a `ModelCallHost` layer for the parts and `genai.ModelCallParts` as the observer. Tool inputs are parsed, repaired and checked. A rejected request fails, and later errors arrive as `error` parts. `ModelCallHost.on_call_start` receives the start event, and `ModelCallHost.call_id` can set the call ID.

### Existing schema option

For local JSON Schema validation, keep using `Options.output_schema`. Specify only one of `output` and `output_schema` per request.

```blood
let schema = r#"{"type":"object","properties":{"answer":{"type":"integer"}},"required":["answer"],"additionalProperties":false}"#
let reply = genai.chat(model, [
    genai.Message { role: .User, text: "What is six times seven?" },
], genai.Options { output_schema: schema })?
let output = reply.output
```

Provide the same transport as for ordinary chat. On a final text turn, `Generation.output` contains the validated JSON value. A tool-only turn can defer the final output. Use `genai.validate_json(schema, text)?` for standalone validation. It only says whether the text fits. `genai.json_issues(schema, text)?` says what is wrong and where, such as `/count: must be at most 50`, so that a model can correct its input. Use `.Partial(json)` and `partial_json(prefix)` only for display. A preview may contain just the complete top-level members of an unfinished object or array. UI streams send previews as `data-partial` chunks, which the SDK does not have. Return `false` from `UISink.send_partial_output()` to leave them out.

The [validator](../schema/schema.blood) checks the JSON Schema keywords of draft-07 and 2020-12: types and lists of types, `const`, `enum`, limits for numbers, strings, arrays and objects, `pattern`, `multipleOf`, `properties`, `patternProperties`, `additionalProperties`, `propertyNames`, `required`, `dependentRequired`, `dependentSchemas`, `items`, `prefixItems`, `contains`, `uniqueItems`, `anyOf`, `oneOf`, `allOf`, `not`, `if` with `then` and `else`, and `$ref` to a place in the same schema. String length counts characters. `format` is a note and is not checked. A schema with any other keyword, a reference to another document or more than 32 nested levels fails with `InvalidInput("schema")` before a request. Numeric bounds use floating-point comparisons. Model-specific schema restrictions can still apply.

## The end of a model call

Claude can end its message before the server closes the reply. To report `onLanguageModelCallEnd` at that moment, implement `fn on_model_call_end(report: genai.ModelCallEnd) -> bool` in your observer, call `report.send()` and return true. Without this method, the run reports the end after the reply. Messages with tool calls are always reported after the reply.

If the provider refuses the request for a repeated attempt, for example with HTTP 400, the run ends with that error. The step keeps the answer of the attempt before it.

## Low-memory runs

`stream_text_low_memory_with_tools` streams a run with tools and steps to one observer and returns only the finish reason, the usage and a start error. Pass a `StreamView` to say what you read: an output that cannot give this view is refused before the request. Tools, a tool choice, an output, transforms, run events and telemetry still need the text during the run.

For growing text without an output, give each part to `PartialText.push` and call `PartialText.retry` for `Event.Retry`. With an output, read `Event.Partial`.

## Tools and agents

Run `blood run tool_demo.main` from the repository root for a complete [calculator example](../examples/tools/main.blood). The `Calculator` layer implements the tool. The `Offline` layer simulates the model and checks the result on its next turn. To use a hosted model, replace `Offline` in the `provide` block with `genai.Curl` and supply a tool-capable model ID and API key as in the [chat example](../examples/chat/main.blood). Hosted requests can incur charges.

Define tools with an object schema and choose `.Auto`, `.None`, `.Required` or `.Named("lookup")` in `Options.tool_choice`. Tool calls expose an ID, name and argument JSON. To accept input as the SDK does with a Zod schema, register `Tool.shaped(name,description,shape)`: the tool receives the parsed value, without unknown fields and with defaults, and an approval keeps the original input. To send a schema that the validator does not know, such as one from an MCP server, register `Tool.unchecked(name,description,schema)`. Its calls are not checked, as with the SDK's `jsonSchema`, so check them in `Tools.refine_input` or in the tool. As in the pinned SDK, `.None` sends the declarations with a choice that forbids calls. To keep declarations private, omit them from `tools` or set `active_tools: .Some([])`. Set `Tool.strict` to `.Some(true)` to request provider schema enforcement. Local validation still applies.

By default `.Named("lookup")` rejects a batch containing another tool. With `Options.sdk_tool_choice: true`, a named choice requires at least one matching call, and the same batch can run additional active tools. Use `active_tools: .Some(["lookup"])` to allow only that tool. An answer that breaks the choice fails with `AI_ToolChoiceViolationError` in prompt calls and buffered text runs. A streamed step reports the error, runs none of its tools and finishes with `error`. For raw V4 model content, [ToolChoice.check](../tools/tool_errors.blood) reports a typed SDK error with the provider, model ID, finish reason and original content. Interrupted responses may omit required calls.

Use `ToolResult.from_output(call, output)?` with SDK objects of type `json`, `text`, `error-json`, `error-text`, `execution-denied` or `content`. The [provider encoder](../tools/tool_output.blood) distinguishes JSON strings from text and sends denials in the provider's expected format. A plain `ToolResult` still defaults to JSON. An executed tool that returns a JSON string is sent to the model as text. Preserve Gemini calls across turns to retain provider IDs and thought signatures. Streaming argument deltas are previews. Always validate the completed calls before execution.

```blood
let lookup = genai.Tool {
    name: "lookup", approval: true,
    schema: r#"{"type":"object","properties":{"city":{"type":"string","minLength":1}},"required":["city"],"additionalProperties":false}"#,
}
let options = genai.Options { tools: [lookup] }
let reply = genai.chat(model, history, options)?
let session = genai.ToolSession.new()
let results = session.run(options.tools, reply.calls)?
```

Supply a [Tools layer](../tools/tools_tests.blood) alongside the transport. Implement `execute(call)` to return valid JSON. Approval defaults to false for tools marked `approval: true`. Implement `approve(call)` using your local policy. Optional `repair(call)` can return replacement argument JSON. The session validates repairs before approval, checks the entire batch before dispatch and reserves IDs before invoking user code. Keep one session across turns. Use durable idempotency checks for external side effects that may outlive the session.

For a manual follow-up, append an assistant `Message` containing the calls and a user `Message` containing the results. For automatic execution, provide your tool layer (here named `Lookup`) and a task runner.

```blood
provide { std.sys.Host, genai.Curl, Lookup, genai.DefaultMiddleware, std.tasks.PoolTasks } {
    let run = genai.run_agent(model, history, genai.AgentOptions {
        options: options, max_steps: 4, parallel: true,
    })?
    let steps = run.steps
}
```

The [agent](../agent/agent.blood) uses buffered chat in `run_agent` and sends incremental events in `stream_agent`. It defaults to 20 steps and serial execution. Use parallel execution only for independent operations. Results retain call order. The returned history includes validated calls and results, with token totals summed from reported counts. Stops are `.Complete`, `.StepLimit` and `.Tool`. Set `stop_on_tool: .Some("lookup")` to stop after that tool executes. By default, denial fails with `.Denied(id)`.

### Tool execution callbacks

Implement these optional methods on your `Tools` layer to inspect or handle authorized agent calls.

- `on_execution_start(call, execution)` runs before local execution. The validated tool context is in `call.context`. The current step's input messages are in `execution.messages`. Resumed executions receive the saved messages and a separate `execution.approval_answers` list.
- `invoke_context(call, execution, targets)` can return `.Json(encoded)` for a JSON result, `.Stream(handle)` for the output reader, or `.Default` to keep using `open_output`, `execute` and `execute_bound`. For a bound caller, restrict nested calls to the supplied targets. Built-in searches use their own executor.
- `on_execution_end(call, execution, outcome, elapsed_ms)` runs before `to_model_output`. For `.Ok(result)`, `result.part(call)?` returns the application-facing tool result or recovered tool error. A strict failure arrives as `.Err(error)`. Errors from either notification go to `on_notification_error(event, issue)` and leave the outcome intact.

Each callback runs synchronously on the worker handling the call. Parallel and background calls may overlap. Treat messages, context and results as private. These callbacks apply to agent runs, including resumed runs. A standalone `ToolSession.run` keeps its existing behavior.

To correlate the callbacks, set `AgentOptions.call_id` or call `config.assign_call_id()?` once per generation with `std.sys.Random` available. For durations, implement `Tools.execution_clock_ms()` with a monotonic clock. The ID and duration default to `.None`. See the [execution tests](../tools/tool_execution_tests.blood) for a complete layer with a deterministic clock.

### Agent and tool context

Set `AgentOptions.runtime_context` for generation-wide JSON data and `AgentOptions.tools_context` for an object keyed by tool name. `Middleware.prepare_context(step, history, mut context)` can replace either value. Changes carry forward within the run. Each step retains raw snapshots in `runtime_context` and `tools_context`, so keep these results on the host. A nonempty tools context also supplies raw values to description callbacks. Only return text you intend to send to the provider.

Use `Tool.context_schema` for the supported JSON Schema checks and `Tools.validate_context(name, raw)` for custom validation or normalization. The latter receives `.None` for a missing tool entry and `.Some(.Null)` for explicit null. `Tool.validate_context(contexts)` exposes a checked result. An agent reports failures to `Tools.on_context_error` and stops with `.InvalidInput("tool context")`. That diagnostic may contain the raw value.

The local `call.context` is available to input, approval and execution handlers. It is absent from saved calls, provider history and UI events. With approvals enabled, `Tools.global_decision(call, history, context)` can return a decision using the full raw context. Returning `.None` selects the per-tool path. `Tools.context_decision(call, history, runtime)` sees the validated tool context and can fall back to `Tools.decision`. Supply current context when resuming. [Native tests](../agent/agent_context_tests.blood) exercise a context change between signed approval and parallel execution.

### Observing tool inputs

Implement these optional methods on your `Tools` layer. Each receives the messages sent into the current step.

- `on_input_start(name, id, history)` announces an input. Buffered agents call it for validated calls.
- `on_input_delta(name, id, delta, history)` receives unvalidated argument text from the stream. Treat it as a preview. The input may be incomplete, rejected or repaired.
- `on_input_preview(name, id, delta, history, context)` covers both events and supplies the validated tool context. The delta is `.None` on start and `.Some(text)` on each fragment. The same validated value is reused through input availability unless repair changes the tool name.
- `on_input_available(call, history)` receives the validated and refined call before approval and execution. Both buffered and streaming agents call it. Failed inputs skip this callback.

In SDK mode, OpenAI Chat and compatible streams correlate tool arguments by ID, index and name. Compatible streams can buffer arguments before a name arrives. Inputs close in index order when every call has an index, otherwise they close in arrival order. Ambiguous fragments are ignored. Missing or reused IDs get a local ID. Buffered SDK calls also generate IDs for absent, null and empty IDs. Override `Transport.new_tool_call_id` for buffered calls or `Observer.new_tool_call_id` or `UISink.new_tool_call_id` for streams with `genai.generate_id()` to use random IDs. The default uses deterministic local IDs and avoids generated collisions within the supplied history.

For streaming starts and deltas, include `genai.ToolInputObserver` after your observer in the same `provide` block as your tool layer and stream transport. For example, use `genai.AgentUI, genai.ToolInputObserver` with a UI sink and `stream_agent_ui`. Existing observers keep their normal events. The wrapper retains the step messages while decoding and discards buffered fragments from retried attempts. When one tool input closes before the next starts, later previews wait until the preceding input is validated. The [callback tests](../tools/tool_input_observer_tests.blood) show how to stop a stream from a callback.

### Native agent stream parts

Implement `Observer.agent_parts()` to receive the run through `on_model_part`. Use it with `stream_agent`, `Agent.stream_prompt`, `stream_text_with_tools` or `resume_stream_agent`. Existing observers keep their per-model callbacks by default. UI clients can continue using `stream_agent_ui`.

```blood
layer AgentEvents: genai.Observer needs { std.sys.Stdio } {
    fn agent_parts() -> bool { true }
    fn on_event(_event: genai.Event) {}
    fn on_model_part(part: std.json.Value) fails { genai.Error } {
        let data = part.encode()
        std.sys.Stdio.write_out("$data\n") catch { _ => fail .ConsumerFailed }
    }
}
```

With `Options.sdk()`, a successful run emits one `start`, then one or more steps, then `finish` with total usage and the stop cause. A step includes `start-step`, provider content, tool inputs and calls, approval decisions, progress, results or tool errors, and `finish-step`. A tool may finish after another call even if it appeared first. Failing the observer stops further dispatch. Work already started by parallel workers may still finish.

A failed request emits an `error` part after retries are exhausted. If the request fails before the step starts, there is no corresponding `finish-step` or `finish`. The typed `on_stream_error` callback remains available. An observer that returns true from `ordered_errors` instead receives a Responses error that follows a completed tool input only through `on_model_part`, in order.

OpenAI Responses web and file searches appear as calls with `provider_executed` set. Their outputs are in `Generation.provider_results`, their pages and files in `sources`, and agent steps list them in `tool_outputs`.

Treat these events as application data. They can include unredacted tool inputs, outputs, errors, approval signatures and provider response headers. A `start-step` request omits request bodies and credentials. An `error` part can include the original request body, provider URL and error response.

Each completed step includes a response ID, model ID and timestamp. The stream uses the provider identity when supplied. For missing values it uses `Observer.new_part_id`, the requested model ID and `StreamTransport.wall_ms()`. The default observer generates deterministic IDs local to one run. For random IDs across runs, override `new_part_id` using `IdGenerator { prefix:.Some("aitxt"), size:24 }` with `std.sys.Random`. Custom transports should supply epoch milliseconds for `wall_ms`. The built-in `StreamCurl` already does.

Checked text calls and SDK streams expose `Generation.request_metadata`. Set `options.include = TextInclude { request_body:true, response_body:true }` to retain request bodies and buffered JSON responses. Both flags default to false. Streamed agent parts include the selected request fields in `start-step`. Streams have no buffered response body. The buffered compatible adapter returns its request body as a JSON string. Treat these snapshots as sensitive because they may include prompts, attachments and tool results. The library excludes request headers.

Enable `options.include.raw_chunks` with a model-part or agent-part observer to receive `raw` parts containing the provider’s JSON under `rawValue`. This is off by default. Early OpenAI and Anthropic error frames may reject the request before a stream starts. Raw provider events can include sensitive fields and are excluded from UI chunks. In agent-part mode completed proposals can remain visible after a stream error or unexpected EOF. A failed or interrupted step cannot dispatch those proposals.

Set `options.include.request_messages = true` before preparing a prompt to include `request_metadata.messages` on each step. These are the original model messages, including prior tool approvals and results. Separately supplied instructions stay outside this list. Blood retains the original turns with their native history. After middleware edits a group of turns, Blood rebuilds it from the changed history. This can lose the original grouping of previously merged messages.

SDK agent steps expose `Generation.response_messages` as a list of model messages. The assistant message keeps reasoning, provider options, calls and approval requests in SDK order. The tool message uses model-facing outputs and orders results by call. `Generation.tool_outputs` still reports application-facing results and errors. An interrupted Responses stream preserves the item ID of visible partial text.

Buffered agent runs with `Options.sdk()` fill missing response fields using `Transport.new_response_id`, the requested model ID and `Transport.wall_ms()`. The default IDs are unique within one run. Override the ID hook with an `IdGenerator` for random IDs. Gemini uses the requested model ID even when a model version is returned. Responses and Anthropic extract provider metadata before discarding the raw response body by default.

Buffered agent runs with `Options.sdk()` report `Generation.performance` on every step. Both model response time and step duration include retries. The step duration also includes tool execution. Buffered results include effective token rates and per-tool timings. `Curl` supplies the clock. Custom transports can implement `Transport.monotonic_ns()`.

In agent part mode, `Generation.performance` and `finish-step.performance` include step duration, model response time, per-tool execution times and effective token rates. The first nonempty text, reasoning or tool-input delta or completed call starts output timing. Two or more output chunks add gap statistics with nearest-rank percentiles. Retries reset model measurements. The step duration includes retry waits.

In SDK mode, Chat Completions keeps the answer and any following refusal. A refusal changes `stop` to `content-filter` while retaining the raw finish reason. Buffered OpenAI answers fall back to the audio transcript when text is empty. Compatible models can interleave text and thinking blocks. Use `Generation.response_text` to inspect their order.

`Generation.sdk_usage` includes Chat cache writes. If a server omits the prompt total while reporting cache activity, the SDK’s `noCacheTokens` can be negative. Each new usage object replaces the previous counts. OpenAI keeps previously reported prediction counters and concatenates content and refusal log probabilities in arrival order under `provider_metadata.openai.logprobs`.

SDK Chat Completions returns OpenAI URL citations in `Generation.sources`. Gemini returns grounding URLs and document sources. Anthropic returns web, page and character sources; page and character citations need a PDF or plain-text prompt file with `providerOptions.anthropic.citations.enabled`. OpenAI Responses returns URL, file, container file and generated file sources, and keeps the inline offsets in `ResponseText.citations` and on streamed `text-end` parts. Streamed URL and file sources arrive just before the finish part, because web or file search results in the same response replace them. The agent stream publishes `source` parts, and ordinary observers can use `on_source`. Set `UISink.send_sources()` to `true` to include sources in UI events. Implement `new_source_id` on `Transport`, `Observer` or `UISink` to provide random IDs, for example by returning `.Some(genai.generate_id()?)`. Defaults are deterministic. Sources stay out of subsequent model prompts.

SDK streams validate each complete JSON event against the selected provider’s input schema before applying text, usage or tool fields. For example, an OpenAI Chat choice needs a numeric `index`. A malformed event can yield `AI_TypeValidationError`. Sending Chat Completions chunks to Responses yields `AI_APICallError` with the validation cause and request body. Treat diagnostics and raw events as sensitive. The default Blood mode and custom wire adapters keep their existing decoding behavior.

Checked text calls validate successful HTTP replies before returning text or tool calls. An invalid provider shape produces `AI_APICallError` with a nested `AI_TypeValidationError`. An empty Chat Completions choices array produces `AI_InvalidResponseDataError`. A Responses reply with no output field produces a non-retryable `AI_APICallError` even though its status is 500. `include.response_body` preserves the original JSON separately from the fields selected by the provider schema.

The [stream](../stream/stream_schema_data.blood) and [buffered](../providers/response_schema_data.blood) validation tables ship with Blood and need no JavaScript at runtime. When updating a pinned provider, run `node parity/stream-schema.mjs --write` after installing the parity dependencies. Review the generated diff and run the differential suite.

For OpenAI Responses, `response.in_progress` starts a 50 ms wait for the next SSE event. Each complete metadata event restarts the wait. A provider error during that wait can reject the request. Once the wait expires, queued parts become visible and subsequent errors arrive in the stream. `StreamCurl` handles this automatically. A custom transport can call `stream.advance_time(now_ns)` during idle reads to release pending events. `feed_at` also checks the deadline before consuming new bytes. Plain `feed` has no elapsed time information.

`StreamCurl` uses a monotonic clock and timestamps incoming byte batches. For custom transports, implement `monotonic_ns()` and pass timestamps to `stream.feed_at(bytes, received_ns)`, or supply `Observer.agent_clock_ns()` to time individual decoded chunks. Without a clock, durations and rates default to zero. `Tools.execution_clock_ms()` measures actual tool work. Otherwise, reported tool durations span dispatch and delivery and can include queue time.

Streaming can start the global approval policy or validate per-tool policy context before `on_input_available`. A per-tool decision sees the completed input. Execution validates context again. Keep context validators deterministic and avoid side effects in preview handlers.

### Refining tool inputs

Implement `Tools.refine_input(name, input)` in the agent's tool layer to normalize a validated input before policy checks, execution and reporting. Return `.None` to leave it alone or `.Some(value)` to use a new JSON value. The host is responsible for preserving the tool's input contract. A failed refinement stops the agent by default. With `recover_invalid_tools: true`, the agent reports the failure as a tool error. Only `InvalidToolInput` and `NoSuchTool` errors can trigger repair.

An approval binds the refined value. When it differs from the original, the pending request and UI chunk also contain the original schema input. Keep the entire pending request when saving an agent run. On resume the agent validates and refines the saved input again and checks that it matches the approved value before execution. Use a deterministic refiner. [Signed resume tests](../tools/tool_refinement_tests.blood) show this with a non-idempotent refiner. The standalone `ToolSession` API retains its existing validation and approval behavior.

### Reading a live stream

Bind a `StreamSource` to a request. Its `acquire` operation locks the input and registers the host's abort listener. Each `pull(index)` returns `.Chunk(value)`, `.Done` or `.Aborted`. Wake a pending read when the signal fires. The library checks `aborted()` before each pull, calls `cancel(reason)` on early exit, and calls `release()` once after successful acquisition. Remove the listener and release the lock there.

Use `consume_live_stream()?` to drain a stream. Bind `StreamObserver.on_error` to receive read failures or provide `IgnoreStreamErrors`. Acquisition and handler failures propagate to the caller.

Use `read_ui_message_stream(message, terminate_on_error)?` with decoded UI chunks. Both arguments are optional. Provide a `UIMessageSink` whose `publish(snapshot, index)` returns false to cancel. A previous assistant message restores the last step. By default an error chunk goes to the observer and reading continues. With termination enabled, `terminate(cause)` signals the first failure immediately, while the source can still deliver additional errors. The final result is `.Closed`, `.Cancelled` or `.Terminated(cause)`. For applications that already own the read loop, `UIReader.push_checked` accepts one chunk at a time.

### Pacing text and reasoning

Use `SmoothStream.new(.Word)`, `SmoothStream.new(.Line)` or `SmoothStream.graphemes()`. Call `emit(part)?` with a `SmoothSink` and clock for each incoming SDK part. Each detected chunk incurs a 10 ms delay by default. Pass `.None` to skip waiting or `.Some(ms)` to change the delay. Implement `SmoothSink.hidden()` to skip waiting while the display is hidden. Rejected writes stop the stream. Metadata changes and non-delta events flush buffered text without waiting. Pings pass through immediately. An explicit finish event flushes the last fragment. If the source simply ends, call `flush()` only when you want to emit that fragment.

Use `push` to collect available parts without a clock. A custom `.Detect` callback returns a nonempty prefix or `.None`. A `SmoothStream.matching` callback supplies a byte range in the remaining buffer, and the stream emits through the end of the match. Both offsets must be UTF-8 boundaries. Grapheme mode uses [Unicode 17 extended grapheme boundaries](https://www.unicode.org/reports/tr29/tr29-47.html#Grapheme_Cluster_Boundary_Rules) within the current buffer, so a sequence split across separate input deltas can still appear in separate writes.

### Transforming a streamed run

Set `options.stream_transforms` to change the parts of a streamed run. `StreamTransform.smooth()` sends words or lines; override `Observer.smooth_pause` to wait between them. A `.Custom` transform gets its state and the next part, and returns the parts to send. Its state lasts for the whole run and starts again after a retry. Return `stop: true` to end the run; send a `finish-step` part first to keep the open step. The observer must return true from `agent_parts`.

### Piping to an HTTP server

Bind a `StreamSource` and a `ResponseSink`, then call `response.pipe_to_response()?`. Use `StreamResponse { protocol: .Text }` for UTF-8 strings. The default protocol accepts decoded UI chunks and writes SSE. The host sets the headers and status in `head`. Repeated Set-Cookie fields arrive as a list. `response.response_headers()` returns one entry for each cookie, so send all entries in order. Other repeated headers are joined with a comma and space.

Return false from `write` when the socket is backed up. Blood calls `flush` and waits for `drain` before reading again. Return false from `drain` on disconnect. A premature close should also wake a pending read. Use `StreamSource.ready(timeout_ms)` to support idle heartbeats. Return false on timeout and keep the pending read alive.

To keep a copy of the SSE stream, pass `PipeOptions { copy_sse: true }`. Implement `copy_frame` and `copy_end`. Returning false from `copy_frame` detaches the copy. A client disconnect alone leaves the copy active, so keep the input available while that subscriber is attached. Delivery is synchronous. Queue frames in the host if the copy needs to run independently.

### Prompt validation and typed failures

Use `standardize_prompt(input)?` before converting a JSON prompt into a provider request. A string becomes a user message. A message list can come from `prompt` or `messages`. The result keeps `instructions` separate and falls back to `system` when instructions are absent. Only pass `true` as the second argument if you trust every system message in that list. Untrusted input cannot grant that permission through an `allowSystemInMessages` field. This check covers empty lists, system messages and roles. Use `validate_model_messages` for part and tool exchange checks.

Use `SDKErrorKind.Base.is_instance(issue)` to check for a marked SDK error, or a more specific guard such as `SDKErrorKind.InvalidPrompt.is_instance(issue)`. A missing provider matches both the provider and model guards. The pinned SDK uses the base guard for unsupported model versions. Check `issue.kind == .Some(.UnsupportedModelVersion)` to identify that exact error. Serializing an error drops these markers. Error fields can contain prompts, URLs and provider payloads, so review them before logging.

For inline media, `DataContent.bytes_checked()?` accepts standard and URL-safe base64 and reports `InvalidDataContent` on decoding failure. Existing `bytes()` and generation methods keep their original error contracts.

### Tool input examples

Use `Tool.input_examples` for SDK example records. Anthropic sends the inputs as `input_examples` and sets the matching beta header. To use examples in a tool description on any model, make a copy with `with_input_examples`.

```blood
let tool = genai.Tool {
    name: "lookup", description: "Read the weather",
    input_examples: .Some([std.json.Value.parse(r#"{"input":{"city":"Rome"}}"#)?]),
    schema: r#"{"type":"object","properties":{"city":{"type":"string"}},"required":["city"]}"#,
}
let described = tool.with_input_examples()
```

By default the copy keeps the examples only in the description. Pass a prefix and `genai.ExampleFormat { remove: false }` to keep both forms. Its optional formatter receives the entire record and zero-based index. Examples are visible to the model.

For Anthropic tools, use `Tool.provider_options` under the `anthropic` key to set `allowedCallers`, `deferLoading`, `eagerInputStreaming` and `cacheControl`. Native `Tool.defer_loading` separately controls the agent's own search catalog. Anthropic cache breakpoints on results and declarations share a limit of four per request.

### Provider tools

Use `provider_tool(id, name, args)` for a tool that the model provider defines, such as web search or code execution. IDs and arguments are those of the AI SDK:

```blood
let limits = std.json.Value.parse(r#"{"maxUses":3}"#)?
opts.tools = [genai.provider_tool("anthropic.web_search_20260209", "search", limits)]
```

The request uses the provider's own tool name, field names and beta headers. Invalid arguments fail with `InvalidInput`. A provider that has no such tool gets a request without it: Claude, Google, OpenAI Chat and compatible servers add a warning to `sdk_warnings`, and OpenAI Responses ignores the tool, as the SDK does. Google accepts function tools next to provider tools from Gemini 3.

Calls and results use the name you chose, `search` above. Later requests send the provider's own name again. Inputs are checked against the tool's input fields and unknown fields are removed.

Claude's search, fetch, code execution, tool search and advisor tools and OpenAI's programmatic tool calling can answer in a later response than their call. `run_agent` and `stream_agent` keep going until that result arrives or `max_steps` is reached. A buffered response with a result that no call explains fails with `InvalidResponse`.

### Tools that your host runs for OpenAI

OpenAI defines the shape of some tools but your host runs them: `openai.shell`, `openai.local_shell`, `openai.apply_patch`, `openai.computer`, `openai.custom`, and `openai.tool_search` and `openai.video_read` with client execution. Declare them with `provider_tool` and handle them in `Tools.execute` like your own tools. `call.arguments` holds the SDK's input fields, such as `{"action":{"commands":["ls"],"timeoutMs":5}}` for the shell. Return the SDK's output shape as JSON:

```json
{"output":[{"stdout":"a.txt","stderr":"","outcome":{"type":"exit","exitCode":0}}]}
```

The next request sends the call and its result in OpenAI's own item types. An output with the wrong shape fails with `InvalidInput("provider tool output")` before the request. These tools can run commands on your machine, so set `approvals` or run them in a sandbox.

### Tools that your host runs for Claude

Claude also defines tools that your host runs: `anthropic.bash_*`, `anthropic.text_editor_*`, `anthropic.memory_20250818`, `anthropic.computer_*` and `anthropic.computer_toolset_20260801`. Declare them with `provider_tool` and handle them in `Tools.execute`.

Claude calls each member of the computer toolset, such as `left_click`, on its own. Your host sees one tool whose input names the member: `{"action":"left_click","coordinate":[1,2]}`. The next request sends the member's name back. A call to a member that the toolset lacks, or that `configs` disables, fails the response with `InvalidResponse`. A stream ends with an `AI_InvalidResponseDataError` part instead.

The SDK's Bash tool can run commands in its own sandbox session. Blood has no such session, so `Tools.execute` always receives the command.

### Tools without execution

Set `no_execute = true` on a tool that your host or its user answers later. A call to it ends the run with `run.stop == .Tool` and `run.unanswered == true`, after the other calls of that step have run. The call stays in the history without a result. Add the result to the messages and start a new run to continue.

`run.stopped_by()` says why a run ended, with the SDK's names: `model`, `stop-condition`, `tool-without-execute` or `approval`.

### Files and code from Gemini

`step.files()` returns the files that a model generated, such as the images of a Gemini image model. Each has a `media_type`, and `data.base64()` returns its content. Files that belong to the model's reasoning are in `step.sdk_reasoning()`.

Gemini's code runs appear as provider-executed calls to `code_execution`, or to the name you gave `google.code_execution`, with the outcome and output as their result. Calls of its other server tools are named `server:` and the tool type. The next request sends files, code runs and server tools back in their original order. The SDK recognizes a code run in the history only by the name `code_execution`. Under another name it sends an ordinary function call without a result, and Blood does the same.

Files in assistant messages of a prompt reach Gemini only. They need inline data, text or a provider reference; a URL fails. The other providers skip them.

### OpenAI Responses tool options

With `.Responses`, put settings under the `openai` key of `Tool.provider_options`. The encoder supports `namespace` with a name and description, `deferLoading`, `allowedCallers`, `async`, `outputSchema` and `omitFromRequestTools`. The last setting hides the declaration from the request while keeping the tool registered for validation. Use the active tool list to control execution. These settings affect the wire format. They do not start background jobs or enable a remote code execution service.

For example, a weather tool can declare its output to the model.

```json
{
  "openai": {
    "namespace": {"name": "weather", "description": "Local forecasts"},
    "outputSchema": {"type": "string"},
    "allowedCallers": ["direct"]
  }
}
```

With a tool output schema, the provider parses text results as JSON. Blood quotes text and denials accordingly. Your tool remains responsible for validating its output. Check `Request.sdk_warnings` or `Generation.sdk_warnings` for unsupported async declarations and OpenAI output schema changes. The existing `Generation.warnings` field retains native string warnings.

### Tool results and errors

A tool can supply `title`, `metadata` and `dynamic: true` for runtime-defined tools. The agent attaches these fields from the host definition after validation. Use `call.part()?` to read the SDK tool call and `run.steps[i].tool_outputs` for the step's execution results and errors. Denials are recorded separately as approval events.

Implement these optional methods on your `genai.Tools` layer to control what reaches the model.

```blood
fn execution_error(_call: genai.ToolCall, error: genai.Error) -> Option<std.json.Value> {
    if error == .Timeout { return .Some(.Str("Lookup timed out")) }
    .None
}

fn to_model_output(_call: genai.ToolCall, _output: std.json.Value) -> Option<std.json.Value> {
    let summary = std.json.object()
    summary.push("type", .Str("text"))
    summary.push("value", .Str("Lookup complete"))
    .Some(summary.finish())
}
```

`execution_error` returns a safe value for a recoverable failure. The default `.None` stops the run. Cancellation, sink failures and invalid output always propagate. A recovered error passes to the model as error text. Set `AgentOptions.redact_tool_errors` to mask the UI error text. The model still receives the original message.

`to_model_output` runs only on success. Return a supported SDK tool output object or `.None` for the default conversion. The UI and step outputs retain the original value. This hook cannot hide private data from the UI.

### Serial jobs

Use [`with_serial_jobs`](../agent/serial_jobs.blood) to run a single worker while callers submit jobs. Provide `std.tasks.PoolTasks` at the application boundary. The first callback handles each typed job. The second submits jobs and can return a value. The scope drains the queue and joins its worker on exit.

```blood
let finished = genai.with_serial_jobs<str,str,bool>({ queue, job =>
    // Code up to the first suspension runs before an eager submission returns.
    if job.is_empty() { return .Err("empty job") }
    queue.yield_job()
    .Ok(())
}) { queue =>
    let .Some(receipt) = queue.run("refresh", true) else { return false }
    let outcome = receipt.wait()
    genai.SerialReceipt.release(move receipt)
    outcome.is_ok()
}
```

Pass `true` for the SDK's eager start. On an idle queue the caller waits until `yield_job()` or completion. Call `yield_job()` before blocking on the caller. It releases the submitter while the job keeps its worker. Submissions to a busy queue return immediately. Omitting the flag allows submission without waiting for any part of the job.

`receipt.wait()` returns the job's own result, even if later jobs are still running. A failure leaves the worker available. Call `queue.wait_for_idle()` to wait for the queue to drain, including nested work. To register an idle observer now and wait later, use `queue.on_idle()` and release the handle with `genai.SerialIdle.release`. A running job can enqueue work but must return before its children execute. Waiting on its own children or on idle from the worker would deadlock.

The existing `SerialJobExecutor.new()` API remains available for batching work to run at `wait_for_idle`. See [native tests](../agent/serial_jobs_tests.blood) for independent observers, concurrent submissions and teardown.

### Tool concurrency

Set `AgentOptions.tool_call_concurrency` to `.Some(2)` for up to two active tool calls per step, including approved calls on resume. This limit overrides `parallel`. A free worker takes the next queued call without waiting for the entire group. Use `.Some(1)` for sequential execution.

For regular streamed steps, output events and `Generation.tool_outputs` follow completion order. The next provider request retains the original call order. For approvals resolved before generation, buffered requests follow call order and streaming requests follow completion order. Invalid inputs and denials come after executed results in both requests.

For a JSON option, call `config.set_tool_call_concurrency(value)?` before invoking the agent. This validates positive integer limits and raises the SDK argument error for invalid values. Passing JSON null enables parallel execution without an explicit limit, matching the SDK default. Leaving both fields unset preserves the Blood default of serial execution.

Actual parallelism depends on the worker pool. Built-in searches each hold a slot while the calling thread evaluates ranking and description callbacks. Other slots can run independent tools. An unrecovered execution failure stops workers from taking more queued calls. Already running calls may finish.

### Anthropic background tools

Register the provider's `wait_20261101` tool alongside a custom tool with `anthropic.async` enabled. Supply a `Tools` layer for the custom tool. The agent answers `wait` itself.

```blood
let work = genai.Tool { name: "work", schema: r#"{"type":"object"}"#,
    provider_options: std.json.Value.parse(r#"{"anthropic":{"async":true}}"#)? }
let opts = genai.Options.sdk()
opts.tools = [work, genai.AnthropicWait { max_wait_seconds: .Some(30) }.tool()?]
let config = genai.AgentOptions { options: opts, max_steps: 4, tool_call_concurrency: .Some(2) }
let run = genai.run_agent(model, messages, config)?
```

With a compatible Anthropic model, a direct call can continue during the next model request. The history contains a running acknowledgement. A later step receives the final output in `tool_outputs`. In `stream_agent_ui`, `finish-step` carries `runningToolResults` and `lateToolCallIds` when applicable. Background tools suppress preliminary updates. Calls from code execution and calls on the last allowed step execute inline.

Background and foreground calls share a queue. The concurrency limit applies across steps, and a synthetic wait needs no worker slot. Choose a limit that allows independent work to proceed. For example, with a single slot, a foreground tool queued behind a running job will wait for that job to finish. Streamed step outputs follow completion order. Model history follows call order.

When `Middleware.prepare` changes `active_tools`, the provider still receives the declarations needed to interpret past running results. A nonempty selection retains the wait tool. An empty selection sends `tool_choice` set to `none`. Historical declarations alone never authorize execution of disabled custom tools.

Use `Middleware.poll_steering(step, mut inbox)` to check a host inbox while the agent waits for background results. Return promptly from this callback. Call `inbox.steer(id, text)` for a message that should wake the wait. The running job continues and the message goes to the next model step. Set `SteeringMessage.message` to an SDK user message for images and files. The UI emits `steering-message` before that step starts. An ordinary held wait polls at intervals of up to 25 ms. A final step or an approval pause still drains outstanding work.

A wait timeout limits how long the agent waits for news. It leaves the worker running. Set `timeout_seconds` to zero to poll. If a tool can block indefinitely, implement `Tools.cancel_background` so early exit can release it. The agent joins its workers before returning. See the [cancellation test](../providers/anthropic/anthropic_wait_tests.blood). The comparison suite uses an injected transport. Timing under load, changes to the wait declaration mid-run and interleaving several pending calls with approvals remain unverified.

To steer from your own object, create one `Steering` per run and pass it to `run_agent_steered` or `stream_agent_steered`. `Middleware.steered` gives the messages that a step added before it was prepared. `Steering.outcomes()` tell which messages were delivered and why others were not, also after a failed run. A message with `interrupt: true` repeats the current model call with that message, as long as the call has produced no output. Return true from `Middleware.interrupts()`, add the message in `poll_interrupt`, and let your transport fail with `Cancelled` to stop the request in flight.

### Streaming tool results

Implement `open_output`, `read_output` and `close_output` on your `Tools` layer for iterable results. See the [native example](../tools/tool_progress_tests.blood). Return `.None` from `open_output` for one-shot execution. A bound caller gets its permitted targets in the second parameter. Use a distinct handle for each open execution.

Each `.Some(value)` returned by `read_output` produces a preliminary update through `Observer.on_preliminary_tool_result` and the agent UI. Return `.None` to finish. The last value becomes the final result and is the only one passed to `to_model_output`. An empty stream sets `ToolResult.output_absent` and omits the output in the step record. It uses JSON null for the UI, the mapping hook and the default provider message. A read failure discards the provisional result. The SDK calls `close_output` once per open handle, including on cancellation or sink failure.

Buffered calls and `ToolSession.run` drain the iterator without delivering updates. In streaming mode parallel workers enqueue updates on a bounded channel. A single coordinator writes to the UI in arrival order and retains model history in call order. Cancellation is cooperative between reads. An active host call must arrange its own interruption if it can block indefinitely.

### Files in tool results

A tool can send multiple text and file parts back to the model. For example, return this JSON value from `to_model_output` after replacing the sample bytes with a real image.

```json
{
  "type": "content",
  "value": [
    { "type": "text", "text": "Latest snapshot" },
    { "type": "file", "mediaType": "image/png", "data": { "type": "data", "data": "iVBORw==" } }
  ]
}
```

For file references use `"data": {"type":"reference","reference":{"openai":"file-id"}}` with the correct provider key. For remote files use `"data": {"type":"url","url":"https://example.org/report.pdf"}`. Pass normalized URLs. The native encoder does not fetch files. Use the existing download layer when the provider needs inline bytes. Supply a full MIME type on references, especially for Gemini 3.

OpenAI Chat and compatible endpoints serialize the content array as text by default. Responses, Anthropic and Gemini encode supported file parts directly. Use `Options.compatible_name` when converting legacy string file IDs for a named compatible provider. Check [provider conversions](../tools/tool_content_codec.blood) before relying on a specific media type.

For compatible servers that accept arrays of typed tool result blocks, set `Options.multipart_tool_content: true` and `compatible_name` to the provider key in file references. This supports text, images, video, inline WAV or MP3, inline PDFs and uploaded files. Use `result.compatible_content(provider_id)?` to inspect the blocks before dispatch. It exposes `SDKErrorKind.UnsupportedFunctionality` and `SDKErrorKind.NoSuchProviderReference` alongside ordinary input errors. `prepare` keeps its existing `genai.Error` interface and rejects unsupported formats before sending a request.

### Invalid tool calls

By default an invalid call stops the run if the existing `repair` hook cannot correct it. Set `AgentOptions.recover_invalid_tools: true` to let the model try again within the step limit. The agent reports an unresolved input error in `call.input_error`, reserves the call ID and sends the model an error result. That call never reaches approval or execution. Other valid calls in the batch can still run.

To correct an obsolete tool name, implement this optional method on your `genai.Tools` layer.

```blood
fn repair_call(call: genai.ToolCall, _issue: genai.SDKError, _history: Vec<genai.Message>) -> genai.ToolRepair {
    if call.name == "old_lookup" {
        return .Replace { name: "lookup", arguments: call.arguments.clone() }
    }
    .Default
}
```

For Zod-style type diagnostics, set `Tool.zod_type_errors` to `true`. A failed agent validation or approval recheck can report the expected type, actual type and nested path, including array indices. This option only affects error reporting. It covers primitive type mismatches, objects, arrays and missing required properties. Integer-specific checks, unions, enums, constants and constraints such as minimum length still use `Tools.validation_error` when no supported type mismatch is found.

The agent checks the replacement against the current tool catalog, schema and approval policy. If the request has no tools, a call fails with `AI_NoSuchToolError` without a repair. It keeps the original call ID. `.Default` falls back to `repair` for known tools. Return `.Failed(cause)` if the repair itself fails. Use `validation_error` to supply a schema-specific error cause. Input errors can include the original arguments. UI redaction masks error text only, so keep secrets out of model arguments.

### Agent approval policy

Set `AgentOptions.approvals` to `.Some(genai.AgentApprovals { prefix: "turn-42-" })` for SDK-style approval events. In this mode implement `decision` on your `genai.Tools` layer. The policy runs on validated calls after repair and takes the place of the boolean `approve` hook inside the agent. Give each persisted turn a unique prefix. The default prefix is intended for a single run.

```blood
fn decision(call: genai.ToolCall, _history: Vec<genai.Message>) -> genai.ApprovalDecision {
    if call.name == "lookup" { return genai.ApprovalDecision { status: .Approved } }
    return genai.ApprovalDecision { status: .UserApproval, reason: .Some("Confirm this action") }
}
```

- `.Default` asks the user for tools with `approval: true` and otherwise proceeds. `.NotApplicable` explicitly permits execution without creating an approval event.
- `.Approved` executes the tool. `.Denied` sends the denial to the model without running the tool. An optional reason is visible to the model and UI.
- `.UserApproval` returns `run.stop == .Tool` with `run.pending` populated. Other approved calls in the batch can already have executed. Keep the run on the server and avoid replaying completed actions.
- `run.steps[i].approvals` records decisions. `stream_agent_ui` emits corresponding requests, responses and denied outputs. An optional `AgentApprovals.secret` signs approved and pending requests. Treat signatures as evidence of which input was requested. The host still needs to authenticate the user's decision.

### Resuming a pending run

Save the returned `AgentRun` in trusted storage. Authenticate each answer and pass the approval ID from `run.pending`, along with the approved boolean and an optional reason. To resume a single pending request after confirming the user's decision, use the same tools, model and approval configuration.

```blood
let answers: Vec<genai.ApprovalAnswer> = [
    genai.ApprovalAnswer { id: run.pending[0].id.clone(), approved: user_confirmed },
]
let next = genai.resume_agent(model, mut run, answers, config)?
```

[Resumption](../agent/agent_resume.blood) accepts one batch covering all pending requests. The first answer for each call wins. Approved inputs are checked against the current tools, signature when configured, and policy. A policy denial overrides an approval. By default, an invalid input stops the batch before execution. With `recover_invalid_tools: true`, a schema or refinement failure becomes a tool error. Other valid approvals proceed. An approved input is never repaired. Missing tools and failed signature checks still stop the batch. Earlier completed results stay in the model history. The returned run counts only the new steps and usage.

Use `resume_stream_agent(model, mut previous, answers, config)` for a native observer. With `Options.sdk()` and `Observer.model_parts()` enabled, the observer receives a single start for the first step, followed by any approval denials, tool errors, preliminary outputs and final tool results before the model request. A disconnect at start leaves pending approvals intact. Once dispatch begins the batch is consumed, including when a later output fails to reach the observer. For UI streams, pass the original message ID as the first argument to `resume_agent_ui`.

The caller handles both `genai.SDKError` and `genai.Error`. Validation errors leave the pending decisions available for correction. The run consumes decisions before tool dispatch so failure cannot silently repeat an action. Persist consumption across processes and enforce idempotency at the tool for side effects. Keep approval secrets server-side and never accept a replacement run from a client.

### Context-dependent descriptions

Use `Options.descriptions` to supply a local callback and a JSON context per tool. The callback receives `.None` if the tool has no context entry and `.Some(.Null)` for JSON null. It returns the text that the provider or search client can see. Keep sensitive data out of that text.

```blood
fn lookup_description(context: Option<std.json.Value>) -> str {
    let data = context ?? .Null
    let city = (data.get("city") ?? .Null).as_str() ?? "the selected city"
    "Look up weather in $city"
}
```

Add `genai.ToolDescription { name: "lookup", describe: lookup_description }` to `options.descriptions.callbacks`. Set `options.descriptions.contexts` to a JSON object such as `{"lookup":{"city":"Rome"}}`. The host can replace contexts in `Middleware.prepare` on each step. Searching deferred tools evaluates their descriptions when the search runs.

Use `options.descriptions.realtime_tools(options.tools)` for typed Blood tools or `options.descriptions.realtime_definitions(catalog)` for a mixed catalog with resolved JSON schemas. Realtime definitions skip provider-defined tools. Pass `options.descriptions.catalog(options.tools)` to `fingerprint_tools` to fingerprint the callback's presence without evaluating it.

### Deferred tools

Set `Tool.defer_loading` and supply `AgentOptions.search = .Some(genai.ToolSearch {})`. The built-in search considers active deferred tools that share a caller with the search tool. For local callers, supply an announcement callback. Use `ToolRoutes.check_search` to validate discovery routes and get an SDK error before starting the agent. `ToolRoutes.validate` and the prompt functions report a route for an unknown tool as `AI_InvalidArgumentError`. Native runs return `InvalidTool`.

Use `AgentOptions.searches` to register several search tools. If you also set `search`, it is registered first. All tool names must be distinct. Each search has its own caller restrictions, ranking callback and result limit. For example, `searches: [genai.ToolSearch { name: "quick", max_results: 1 }, genai.ToolSearch { name: "all_matches", max_results: 20 }]` offers two limits. Use `ToolRoutes.check_searches(tools, ["quick","all_matches"])` to check both routes. The model sees newly discovered tools on the next step. Search results from earlier messages restore visibility only within the active tool catalog.

For ranking that may block on I/O, set `host_rank: true` on a search and implement `Tools.rank_tools(name, query, candidates)` on your shareable layer. Return a vector of names. The agent ignores unknown names and duplicates before applying the limit. The [worker test](../tools/tool_progress_tests.blood) shows overlapping searches. Each receives only eligible names and descriptions. Use `Tools.execution_error` to return a recoverable failure to the model. The `rank` function field remains available for local callbacks. Use one ranking method per search. Standalone `find` takes local callbacks only.

When using `Options.sdk()`, built-in searches keep the declared provider schema and follow the SDK's runtime handling of parsed arguments. They accept empty query strings and extra fields. A missing or non-string query returns a tool error. `Options {}` retains strict schema validation. This compatibility behavior applies only to registered searches. Host tools retain their own schemas.

Search results become available on the following step. During the run they survive history pruning. A new run can restore names from JSON search results and successful direct calls in trusted history. Error outputs and denials do not load a tool. Continue to restrict each step with `Options.active_tools` and use approvals for sensitive actions.

Set `Options.tool_order` to `.Some(["lookup", "discover"])` to put those declarations first. Other declarations follow in UTF-16 name order. An empty list sorts all declarations. Leaving it unset keeps registration order. This option does not change ranking or grant execution permissions.

### Agent controls

Replace `DefaultMiddleware` to prepare each step, observe usage and finish reasons, request cancellation between operations or stop after a tool batch. The host chooses how to export telemetry. `Middleware.trace` receives a start and a finish for each run, step, tool and model attempt, with the provider, the model and a `failed` mark. Tool events also have the tool's name and call ID. Call `config.assign_call_id()?` to put one ID on every event of a run. Put `genai.BackendTrace(call_id)` around your `Backend` to trace embeddings, reranking, speech, transcription, decisions and extraction. Cancellation cannot undo side effects or interrupt an already running synchronous tool.

For a serialized SDK tool set, use `ActiveToolCatalog.new(catalog)?` and `catalog.active(names)`. Call `retain(name)?` while a provider call is outstanding and `release(name)` when it settles. A nonempty allowlist can keep a retained provider tool available. Replacing or removing the declaration clears its retention, even if a replacement has the same schema. An empty list selects nothing. This filter does not grant permission to execute a local tool.

Use `Options.active_tools` to restrict the current step to an explicit list of names. The SDK-style `AgentOptions.stop_when` accepts a list of conditions such as `[.StepCount(4), .HasToolCall(["lookup", "search"])]`. The first match ends the run after the tool batch. The maximum step count still applies. Read `run.usage.snapshot()` to persist per-step usage and `genai.TokenUsage.restore(snapshot)?` to resume accounting.

### Stream an agent to a UI client

With a `UISink` called `HttpBody` and the same tool policy as above, send the SSE headers from `genai.UIStream.new("reply-1", false).headers()` and run the agent.

```blood
provide { std.sys.Host, HttpBody, genai.AgentUI, genai.StreamCurl, Lookup, genai.DefaultMiddleware, std.tasks.PoolTasks } {
    let _ = genai.stream_agent_ui("reply-1", model, history, genai.AgentOptions { options: options })?
}
```

This emits one assistant message with per-step boundaries, text deltas, validated tool inputs and tool outputs. The host resolves approvals before dispatch. A connected client receives a sanitized error or abort if a step fails.

To consume those frames in Blood, keep one `genai.UIReader.new()` and `genai.EventDecoder.new()` per stream. Call `reader.feed(mut decoder, bytes)?` on each small body chunk for a list of published snapshots. Check `decoder.done` at EOF. For decoded events, call `reader.push(chunk)?` and take `reader.snapshot()` when it returns true. The reader expects validated chunks and fails on stream errors.

### MCP tool sessions

Implement [MCPTransport](../tools/mcp.blood) with `exchange(payload)` for a single JSON-RPC response and `notify(payload)` for one-way delivery. The host supplies the connection, authentication and framing. The client uses Blood's official `jsonrpc` package and negotiates protocol version `2025-11-25`.

```blood
let client = genai.MCPClient.connect()?
let page = client.discover(.None)?
let session = genai.ToolSession.new()
let result = client.dispatch(mut session, page.tools, call)?
```

Pass `page.next` to subsequent discovery calls while a cursor is present. Discovered tools require local approval. Dispatch a completed model call through the same session and approval layer. Low-level `list` and `call` return raw result JSON and bypass local policy. See the [MCP tests](../tools/mcp_tests.blood).

## Generated files

Use `DefaultGeneratedFile.new(data, media_type, metadata)` for the SDK's lazy file accessors. Pass `DataContent.Bytes` for an owned byte array or `DataContent.Base64` for an encoded string. The optional third argument carries provider metadata. Convert a file returned by an existing API with `GeneratedFile.into_default(move file)`.

```blood
let file = genai.DefaultGeneratedFile.new(.Base64("8J+Mjg=="), "text/plain")
assert file.text()? == "🌎"
assert file.uint8_array()?.len() == 4
assert file.base64() == "8J+Mjg=="
```

The original base64 string is retained. An invalid string fails on the first byte or text read with an `InvalidCharacterError`. Text uses UTF-8 with initial BOM removal and replacement of malformed sequences. Each representation is cached separately. Use `set_byte` to edit the owned bytes. Previously cached text and base64 keep their values. The [native tests](../media/data_tests.blood) demonstrate these rules. `json()` serializes the cache as it stands, including an indexed object for bytes when available.

## Data URLs

Use `get_text_from_data_url(url)` for Blood errors or `get_text_from_data_url_checked(url)` for the SDK's invalid-argument details. The decoder reads the first comma-delimited payload as standard base64, even if the header omits `base64`. It rejects URL-safe base64. It accepts a colon in the first header field without checking the scheme, so validate the scheme and media type separately if required.

With no charset, each byte becomes a character with the same numeric value. An explicit charset selects a decoder, including UTF-8, UTF-16, legacy single-byte encodings and East Asian multibyte encodings. For example, `get_text_from_data_url("data:text/plain;charset=shift_jis;base64,gqA=")?` returns `"あ"`. Invalid byte sequences produce replacement characters. Unknown labels fail.

The tables are compiled into the Blood library. To regenerate them from the repository root, run `node parity/generate-encodings.mjs` and `node parity/generate-cjk.mjs` with Node 24 and ICU 78.3.

## Native model families

See the [native guide](native.md) for the provider matrix, uploads, agent controls and host interfaces.

Use the [native backend](../native/native_backend.blood) with `Curl` or another `Transport`. Each instance accepts one provider and its key. A mismatched endpoint fails before dispatch.

```blood
provide { std.sys.Host, genai.Curl, genai.Native("openai", key) } {
    let endpoint = genai.Endpoint { provider: "openai", model: "text-embedding-3-small" }
    let rows = genai.embed_many(endpoint, ["maple", "oak"], 2)?
    let similarity = genai.cosine_similarity(rows[0], rows[1])?
}
```

Use `sdk_text(endpoint, prompt)` with `genai.Native` for text on `openai`, `anthropic`, `google`, `xai`, `groq`, `mistral`, `cohere` and `gateway`. For Gateway use a provider-qualified model ID and the Gateway key. Native text passes Gateway options through and maps [selected provider settings](native.md#text-generation-settings) for all seven direct providers. Unknown settings for the selected direct provider fail before dispatch. The endpoint contract uses the pinned adapter's default token limit. For explicit control, the lower-level `endpoint.call("text", payload)` accepts a JSON object with `messages` (text turns and inline user images), `system`, `maxOutputTokens`, `temperature`, `topP`, `topK`, `presencePenalty`, `frequencyPenalty`, `seed` and `stopSequences`. The worker accepts the same sampling fields. Each adapter omits settings unsupported by its model. Set an explicit limit to bound output costs.

`generate_image(endpoint, prompt)` handles single inline results for OpenAI, xAI and Gemini. It never follows returned URLs.

Text embeddings work with `openai`, `cohere`, `mistral` and `google`. The backend splits batches above 2,048, 96, 32 and 100 values respectively. OpenAI also splits at 300,000 UTF-8 bytes. Cohere supports text reranking. Use SDK-style nested JSON such as `{"openai":{"dimensions":512}}` for `provider_options`. Both embedding APIs support Google and Cohere multimodal content. For token counts, response metadata and parallel dispatch, use the [checked embedding API](#embedding-results-and-batch-limits).

## Optional SDK worker

Install from the repository root with `npm ci --prefix bridge --ignore-scripts`. Use a trusted worker path and Node on PATH. The worker inherits the environment. Configure credentials for the chosen [adapter](../bridge/providers.mjs). Only allow trusted endpoints and provider settings. Hosted requests may incur charges.

```blood
provide { std.sys.Host, genai.SDK("bridge/worker.mjs") } {
    let endpoint = genai.Endpoint { provider: "openai", model: "text-embedding-3-small" }
    let vectors = genai.embed_many(endpoint, ["maple", "oak"], 2)?
}
```

The [backend](../http/backend.blood) launches one worker per invocation and exchanges JSON over stdin and stdout. Each embedding batch is a separate invocation. The payload limit of the worker is 32 MiB and the process deadline is 180 seconds. For operations outside the native provider matrix, you can implement your own `genai.Backend.invoke(endpoint, operation, payload)` returning JSON. See [offline examples](../providers/families_tests.blood).

- Use `endpoint.capabilities()?` to probe local factories. Check the [factory matrix](../bridge/catalog.json) and select a suitable model for each operation. Set `Endpoint.provider_options` to serialized SDK provider options.
- For Gateway text, set `AI_GATEWAY_API_KEY`, select `provider: "gateway"` and pass a provider-qualified model ID to `Endpoint`. Call `genai.sdk_text(endpoint, prompt)?`. For typed Gateway errors, retries, a base URL or extra headers, use `gateway_request`, `gateway_embed` or `gateway_rerank` with `GatewaySettings`. The `GatewayEmbedding(settings, key)` and `GatewayReranking(settings, key)` layers let the checked embedding and reranking calls use the Gateway, with parallel requests and usage. `GatewaySettings.observability` sends the Vercel deployment that you name; Blood does not read the environment. The base URL receives your API key and must use HTTPS, except on localhost. The `compatible` adapter requires `COMPATIBLE_BASE_URL` and accepts `COMPATIBLE_API_KEY`.
- [Embedding and ranking](../providers/families.blood) calls include `embed`, `embed_many` and `rerank(endpoint, query, documents, top)`. Batches preserve input order and check row counts and dimensions. Ranked rows contain the original index and score.
- `generate_image`, `generate_speech` and `generate_video` return `Media` with a MIME type and bytes. `transcribe` and `translate_speech` return buffered text. Media input is limited to 24,000,000 bytes and crosses the worker boundary as base64. `upload_file` and `upload_skill` return provider result JSON.
- `generate_speech_checked`, `transcribe_checked` and `upload_skill_checked` add the SDK's retries, media type rules, metadata and errors. Provide a `genai.MediaModel` layer that makes the provider call and returns its V4 result as JSON, with audio as base64. [native_media.blood](../native/native_media.blood) has ready layers: `NativeGatewayMedia` for Gateway speech and transcription, and `NativeUploads` for OpenAI, Anthropic and xAI uploads. `transcribe_url` transcribes audio at an address. It gives the address to a provider that reads it (`MediaModel.reads_url`), and otherwise downloads the audio once.
- [decide and extract](../generation/decide.blood) ask a model for typed answers or fields, with the SDK's callbacks, retries and errors. Provide `GatewayAnswers` with your Gateway key, or your own `AnswerModel`.
- [stream_speech, stream_transcription and stream_speech_translation](../media/media_run.blood) run a `StreamingMediaModel` that you supply and send each part to a `MediaSink`. The sink also gets warnings (`on_warnings`) and the finished result (`on_finish`), even if the stream fails afterwards. `GatewayMediaStream` is the included provider for [speech and transcription over the Gateway](native.md#speech-and-transcription-streams). Translation needs your own layer. The text for speech must be complete at the start.

### Preview operations

Pass an endpoint, a [Preview variant](../generation/preview.blood) and a JSON object string to `genai.preview`. The result is a parsed JSON value. Preserve returned job references for the next request. The [worker](../bridge/sdk.mjs) and [fixture tests](../bridge/tests/preview.test.mjs) define the pinned shapes.

| Operation | Input fields |
| --- | --- |
| `.Decision`, `.Evaluation` | `state`, `questions`, optional `maxOutputTokens` and `reasoning` |
| `.Extraction` | `state`, `fields`, optional `referenceDate`, `maxOutputTokens` and `reasoning` |
| `.BatchStart`, `.BatchList` | `requests` for start, optional `limit` and `cursor` for list |
| `.BatchStatus`, `.BatchResults`, `.BatchCancel` | `batch` reference. Results buffer up to 10,000 rows. |
| `.VideoStart`, `.VideoStatus` | `prompt` and optional `duration` for start, `operation` for status |
| `.Realtime` | `events` to send and terminal event type `until`, optional `sessionConfig` and `intent`. The exchange closes after the terminal event or fails after 1,024 events. |

`gateway_start_batch` accepts `messages` and output formats besides prompts. [gateway_account.blood](../providers/gateway/gateway_account.blood) lists models, credits, spend and generation details, and creates client secrets. For OpenAI, Anthropic, Google and xAI, `start_batch`, `list_batches`, `batch_status`, `read_batch_results` and `cancel_batch` call the provider directly. `google_start_video` and `google_video_status` do the same for Google video, and `google_generate_video` polls until the video is ready. For Gateway videos, use `gateway_generate_video` to poll, `gateway_generate_video_once` for one open request, or `gateway_generate_video_with_webhook` with a `VideoWebhook` layer. `generated_video(result)?` returns the first video.

For Gateway batches, `gateway_batch_results(settings, endpoint, key, batch, options)?` returns `rows` and an optional `failure`, so the rows before a damaged line stay usable. Set `BatchResultOptions.tools` to check calls against their schemas. Files with a provider URL end the results. To fetch them, call `gateway_batch_results_with_files` with a `DownloadHost` that authorizes each destination.

Gateway accepts a string, a JSON object or an ordered array of text, JSON and inline file parts as `state`. Extraction also supports provider file references. The native adapter does not fetch remote files. For text sources, offsets count UTF-16 code units within the indicated state part. For example, the `a` in `🌸a` occupies the range from 2 to 3.

Decision and extraction results include `answers`, `usage` and `warnings`, plus `providerMetadata` when available. Decisions also return the model's declared `rounding`. To validate a model reply independently with typed errors, set `AnswerSchema.state` and the optional `reference_date`, then use `parse` or `parse_rounded`. The preview API retains its existing `genai.Error` contract.

For a persistent WebSocket, the JS module also exports `openRealtime`. The Blood worker only supports a bounded exchange. All provider and media tests use synthetic fixtures or local servers.
