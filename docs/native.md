# Choosing a Blood API

Three interfaces cover different needs.

- Use `Model` with `chat`, `stream_text` or `run_agent` when you need message history, streaming or tool execution. It supports OpenAI Chat and Responses, Anthropic, Gemini, compatible servers and the [Gateway](#vercel-ai-gateway).
- Use `Endpoint` with the [Native backend](../native/native_backend.blood) for short calls to more providers. A single Native instance holds a key for one provider. Requests for another provider fail before dispatch.
- Use the [checked functions](#checked-functions) for the SDK's results, retries and errors in the other model families.

The option sets differ between these interfaces.

## Direct provider operations

| Provider ID | Operations available through Native |
| --- | --- |
| `openai` | Responses text, embeddings, inline images, files, skills and batch list, status and cancellation. [`start_batch` and `read_batch_results`](#checked-functions) do the rest |
| `anthropic` | Text, files and skills, including version lookup |
| `google` | Gemini text, embeddings and inline images |
| `xai` | Text, inline images and files |
| `mistral` | Text and embeddings |
| `cohere` | Text, embeddings and reranking |
| `groq` | Text |
| `gateway` | Text, embeddings, reranking, images, speech, transcription, decision, evaluation, extraction, video generation/start/status and batch start/status/cancel/results |

Call `endpoint.capabilities()?` to inspect the backend's operation names. Availability depends on the selected model and provider. See the [provider fixtures](../bridge/tests/native.mjs) for exact payloads, response projections and tested options. Tests use synthetic inputs with injected responses. No hosted account, model availability or quota was tested.

### Checked functions

Each function needs the layer that makes its provider calls. Every service in the last column is also open to your own layer.

| Function | Included providers | Layer |
| --- | --- | --- |
| `embed_checked`, `embed_many_checked` | OpenAI, Google, Cohere, Mistral | `NativeEmbedding(provider, key)` |
| | Gateway | `GatewayEmbedding(settings, key)` |
| `rerank_checked` | Cohere | `NativeCohereReranking(key)` |
| | Gateway | `GatewayReranking(settings, key)` |
| `generate_image_checked` | OpenAI, with edits | `NativeOpenAIImage(key)` |
| | Gateway | `GatewayImage(settings, key)` |
| `generate_speech_checked`, `transcribe_checked`, `transcribe_url` | Gateway | `NativeGatewayMedia(key, settings)` |
| `stream_speech`, `stream_transcription` | Gateway | `GatewayMediaStream(settings, key)` |
| `stream_speech_translation` | None | Your own `StreamingMediaModel` |
| `upload_file_checked` | OpenAI, Anthropic, xAI | `NativeUploads(provider, key)` |
| `upload_skill_checked` | OpenAI, Anthropic | `NativeUploads(provider, key)` |
| `decide`, `extract` | Gateway | `GatewayAnswers(settings, key)` |
| `start_batch`, `list_batches`, `batch_status`, `read_batch_results`, `cancel_batch` | OpenAI, Anthropic, Google, xAI | A `BatchService` argument and a `Transport` |
| `google_start_video`, `google_video_status`, `google_generate_video` | Google Veo | A `GoogleVideo` argument and a `Transport` |

The [checked embedding API](advanced.md#embedding-results-and-batch-limits) adds response metadata, retry handling and provider-specific batch limits. The [adapter comparisons](../bridge/tests/embedding.mjs) cover OpenAI, Mistral, Google and Cohere, including Google and Cohere multimodal requests.

The [checked reranking API](advanced.md#reranking-results) supports Cohere text and object documents, provider metadata, warnings and retries. The [Cohere comparisons](../bridge/tests/rerank.mjs) include relevant spans and raw response bodies.

### Text generation settings

Set `Endpoint.provider_options` to a JSON string keyed by provider, for example `r#"{"openai":{"store":false,"reasoningEffort":"high"}}"#`. Both `sdk_text` and `endpoint.call("text", payload)` read these options. The latter also accepts [sampling fields](advanced.md) and returns text, finish reason and token usage including available cache, reasoning and raw provider details.

| Provider | Settings covered by the native text adapter |
| --- | --- |
| [OpenAI](../providers/response_settings.blood) | Storage, include fields, previous response, conversation, instructions, user, metadata, service tier, prompt cache key and retention, safety identifier, parallel tool calls, max tool calls, truncation, verbosity, reasoning effort, summary, context and mode, log probabilities |
| [xAI](../providers/response_settings.blood) | Storage, include fields, previous response, user, service tier, prompt cache key, safety identifier, parallel tool calls, max turns, reasoning effort, log probabilities and minimum probability |
| [Anthropic](../providers/anthropic/anthropic_settings.blood) | Thinking type, budget and display, effort, task budget, speed, service tier, inference geography, cache control and user metadata |
| [Google](../providers/google/google_settings.blood) | Thinking, response modalities, media resolution, audio timestamps, safety categories or a shared threshold, cached content, cache control, labels, service tier and continuation token |
| [Groq](../generation/text_settings.blood) | Reasoning format and effort, service tier, user and parallel tool calls |
| [Mistral](../generation/text_settings.blood) | Safety prompt, document limits and reasoning effort |
| [Cohere](../generation/text_settings.blood) | Safety mode, thinking and citation mode |
| Gateway | Forwards the provider options object |

User and assistant turns accept a string or an array of text parts. User turns can also include inline PNG, JPEG, GIF and WebP images. Supply a base64 `image` with `mediaType`, a base64 image data URL, or an image `file` part with base64 `data` and `mediaType`. Native does not download remote image URLs. Direct adapters reject unrecognized option keys. Model-specific behavior is tested against the [pinned fixtures](../bridge/tests/native.mjs). Untested model variants, adapter warnings and all SDK option combinations remain outside the verified coverage.

### Gemini long responses

`chat`, `generate_text`, `stream_text`, `stream_text_low_memory` and Native Google text requests follow Gemini's `CONTINUATION` signal when a token is present. Each follow-up sends the original request with the new token and the same output budget. Blood joins the text, validates structured output once, and adds usage across requests. A repeated continuation token fails with `InvalidResponse` to prevent a request loop.

Streaming emits one start, the ordered text deltas and a single finish. The low-memory path discards plain text after delivery. By default, a failed follow-up raises the Blood transport error and does not replay a partially delivered answer.

Set `Options.report_stream_errors` to receive partial results on recoverable stream errors. An HTTP failure while opening the next Gemini request preserves the resume token, usage and text delivered so far. The observer receives `on_stream_error` before the finish event. Inspect `Generation.stream_error`, `interrupted` and `finish_reason_label()` before using the result. Incomplete results omit pending tool calls and parsed structured output. An interrupted stream can have no token. Cancellation and consumer failures still propagate as errors.

A `MAX_TOKENS` response stops the call. If `Generation.continuation_token` is present, resume by passing it to `Options.continuation_token` with the original history and a higher cumulative `max_tokens`. `Generation.initial_prompt_tokens` reports the first request's prompt count for an automatically continued answer when available. `input_tokens` includes repeated prompt billing. For typed calls, `Generation.provider_metadata` contains a `google` object with grounding, URL context, safety ratings, prompt feedback, finish message, usage and available service tier. Continued responses include one grounding entry per request. The Native endpoint's short text result exposes the cumulative usage and omits the resume and metadata fields.

### Gemini source citations

Typed results include `Generation.sources` for grounded URLs and documents. The buffered API keeps repeated sources in provider order. Streaming deduplicates URLs, document locations and file search records across requests. The IDs are local to the generation. Store them with your message ID when combining responses.

Implement `Observer.on_source` to receive each streamed citation. For UI streams, return `true` from `UISink.send_sources()` to emit `source-url` and `source-document` frames. Plain text omits them. Image citations point to the attribution page.

### Model selection

```blood
let registry = genai.ProviderRegistry.new()
registry.register("work", genai.ProviderEntry {
    provider: "openai", fallback: [.Language, .Embedding],
})
let endpoint = registry.resolve(.Embedding, "work:text-embedding-3-small")?
provide { std.sys.Host, genai.Curl, genai.Native("openai", key) } {
    let vector = genai.embed(endpoint, "maple")?
}
```

The enclosing function handles `genai.SDKError` for registry resolution and `genai.Error` for requests. Configure explicit [aliases](../providers/provider_registry.blood) to limit permitted models. [Model middleware](../generation/model_middleware.blood) can apply defaults, intercept calls or transform results.

To reproduce `customProvider`, use `registry.register_custom`. An explicit alias keeps the original endpoint and provider options. A string alias resolves through the custom provider's `default_provider`, which defaults to Gateway. The optional `fallback` handles unrecognized names. Both choices are local to the custom provider.

```blood
let models = genai.CustomProvider {
    aliases: [genai.ModelAlias { family: .Language, id: "fast",
        endpoint: genai.Endpoint { provider: "openai", model: "gpt-4.1-mini" } }],
    identifiers: [genai.ModelIdAlias { family: .Language, id: "shared", model: "openai/gpt-4.1-mini" }],
    fallback: .Some(genai.ProviderEntry { provider: "openai", fallback: [.Embedding] }),
}
let registry = genai.ProviderRegistry.new()
registry.register_custom("team", move models)
let endpoint = registry.resolve(.Language, "team:fast")?
```

For files and skills, set the alias ID to the empty string and pass the provider name alone to `resolve`. Use `ModelFamily.from_method` to normalize SDK factory names, including the deprecated evaluation name. The resolved endpoint retains the model specification version. Set `ModelAlias.version` for explicitly registered models and `ProviderEntry.version` for fallback factories. Decision and extraction models must have version v4, whoever provides them. `ProviderEntry.refuses` lists families whose factory exists but refuses every model ID that is not an alias. The error then names the ID without the provider prefix.

Set `registry.middleware` before calling `registry.model` to apply language or image hooks after model selection. Use `resolve` when you need the original endpoint.

```blood
registry.middleware = genai.ProviderMiddleware {
    language: [genai.ModelHook { model: .Some("assistant") }],
}
let selected = registry.model(.Language, "team:fast")?
assert selected.identity("text").model == "assistant"
assert selected.endpoint.model == "gpt-4.1-mini"
```

For a single provider, `ProviderMiddleware.select` returns an optional wrapped model for the factories exposed by `wrapProvider`. `ProviderMiddleware.resolve` fails with `AI_NoSuchModelError` when the provider does not have the model. For direct embedding middleware, use `WrappedModel` with `family: .Some(.Embedding)`. Set `WrappedModel.capabilities` to a JSON object with the underlying model's supported URLs, batch limits or input flags. Each hook can supply `capabilities` or a pure `describe` callback that receives the inner model and returns overrides. An omitted key inherits its value. A null image file or mask flag clears it. Model IDs and provider names affect visible metadata only. The backend receives the original endpoint.

### Calling the next model from a hook

Set `ModelHook.around` to a function that receives the inner model context, transformed parameters and a `ModelStep`. For example, this hook answers a buffered stream request through the text operation and propagates the result or error.

```blood
priv fn use_text(ctx: genai.ModelContext, _params: std.json.Value, step: genai.ModelStep) -> genai.ModelAction {
    if step is .Resume { outcome, .. } {
        return match outcome {
            .Ok(value) => genai.ModelAction.Return { value: value.clone() },
            .Err(err) => genai.ModelAction.Reject { error: err.clone() },
        }
    }
    let op = if ctx.operation == "stream" { "text" } else { ctx.operation.clone() }
    .Invoke { operation: op, state: .Null }
}
```

The first step is `.Start`. Each `.Invoke` runs the remaining layers again with the same transformed parameters. The hook receives its own JSON state and the inner result on `.Resume`. Use a counter in that state to bound retries. Only language models can switch operations between `text` and `stream`. A cache hit from `intercept` skips the same layer's `around` and `after`. Otherwise `after` runs once on a successful return. These hooks exchange JSON backend values. Live stream events use `Observer`.

### Streaming a wrapped model

`WrappedModel.stream(params)` runs language model hooks and delivers each event through `ModelStreamSink`. Provide three services for a live call.

- `Backend.invoke` receives the converted model parameters and returns a JSON object with the provider's request and response metadata. The host makes the corresponding event reader available through `StreamSource`.
- `StreamSource` reads one event at a time, before model version upgrades and output transforms. The wrapper cancels an abandoned reader and releases every acquired reader.
- `ModelStreamSink.start` receives metadata. `publish` receives V4 events with a zero-based output index. Return false to stop delivery. Source and sink errors propagate as `ErrorCause`.

A backend or cache can also return a buffered `stream` array. The wrapper publishes those events without opening the host reader. A repeated live call cancels the previous pending reader. Each host binding supports one pending source at a time.

```blood
model.middleware = [
    genai.ModelHook { output: .Some(.ExtractJson) },
    genai.ModelHook { output: .Some(.ExtractReasoning(genai.ReasoningTags {})) },
]
let end = model.stream(params)?
```

Output transforms run from the innermost layer out. This example separates reasoning before extracting JSON. The same hooks work with buffered `model.call` operations. For custom JSON extraction use `.TransformJson`. The `.Custom` generation callback accepts a high-level `Generation` and cannot transform provider events.

For a backend that only implements text generation, add `genai.ModelHook.simulate_streaming()`. A stream request calls the wrapped text model once, then publishes the request and response metadata and the simulated events. Outer transforms operate on events. Inner transforms operate on the generated result.

### Independent readers

For overlapping requests use `WrappedModel.open_stream` with a shareable `ModelStreamHost`. Pass a unique host key for each live call. The host uses that key to select its backend and source, independently of model IDs and event IDs. Keep the model and host binding alive until the readers close.

```blood
let first = model.open_stream("left", params)?
defer genai.ModelReader.close(move first)
let second = model.open_stream("right", params)?
defer genai.ModelReader.close(move second)
let info = first.metadata()
let left = first.read()?
first.cancel(.Value(.Str("stop left")))?
let right = second.read()?
```

`read` returns `.Chunk(value)`, `.Done` or `.Aborted`. Each stream retains its own queued events and extraction state. A read failure persists on that reader. Explicit cancellation forwards its reason and reports a rejected cancellation. Closing a reader early cancels its source and releases its lock. Register the deferred close immediately after opening each linear reader.

The host's `pull` supplies parts in order. Implement `check` to surface an asynchronous source failure between reads and `aborted` to signal cancellation before a pull. The [comparison host](../parity/runner/model_reader.blood) shows interleaved calls and parallel workers. Each worker builds its own wrapper because callback-bearing models cannot be shared across Blood workers.

### Custom event transforms

Set `ModelHook.stream_transform` to a callback that returns `Result<ModelStreamOutput,ErrorCause>`. Each layer has its own `ModelStreamContext` with the inner model, the parameters seen by that layer and JSON state initialized to null. The callback receives `.Start`, then `.Part(value)` for each event and `.End` on normal completion. Return an empty `parts` vector to suppress a part, or return several parts to expand it. Set `state` on the output to carry a value to the next callback. Cancellation and failures skip the normal flush.

See [the comparison callbacks](../parity/runner/model_stream.blood) for examples of collecting text and rejecting a file. A live transform error cancels the upstream source and propagates the cause. The buffered `model.call` API reports `Error.InvalidResponse` for stream callback failures.

### Language model versions

`WrappedModel.call` takes V4 model parameters for `text` and `stream`. For V2 and V3 language models it converts files in the prompt and tool results after the last request hook. It upgrades generated files and V2 usage and finish reasons before response hooks run. Buffered stream backends return an object with a `stream` array. Use `Endpoint.language_part` to upgrade each provider event as it arrives.

`Endpoint.call` remains a raw JSON operation. For a custom transport use `Endpoint.language_request` and `Endpoint.language_result` explicitly. The serialized representation uses URL strings and either base64 strings or byte arrays for binary data. Supply URLs in their serialized form. JavaScript URL parsing and V2 compatibility warning callbacks are outside this adapter.

### Batched image generation

`generate_image_checked` takes the result of `ImageOptions.parse` on SDK-shaped JSON. You can change its public fields afterwards. Other packages cannot write an `ImageOptions` literal, because the type has private fields. Provide `std.tasks.PoolTasks` and a shareable `ImageModel`. The [test provider](../media/image_generation_tests.blood) shows the required methods. The existing `generate_image` convenience call still returns a single `Media` through `Backend`.

```blood
let input = std.json.Value.parse(r#"{"prompt":"An ink drawing of a chestnut leaf","n":3,"maxImagesPerCall":2,"size":"1024x1024"}"#)?
let options = genai.ImageOptions.parse(input)?
let endpoint = genai.Endpoint { provider: "openai", model: "gpt-image-1" }
provide { std.sys.Host, std.tasks.PoolTasks, genai.ParallelCurl, genai.NativeOpenAIImage(key) } {
    let result = genai.generate_image_checked(endpoint, options)?
    let image = result.image()?
    let bytes = image.data.bytes_checked()?
}
```

The [OpenAI adapter](../providers/openai/openai_image.blood) sends text prompts to the generations endpoint. It handles size, quality, output formats, SVG options and per-image token details. The transport uses the same provider-scoped key for each batch.

For [OpenAI edits](../providers/openai/openai_edit.blood), use a transport with binary POST support. The following example takes an existing base64 PNG string in `input_png`. Read the optional Windows path once before starting workers. The curl transport requires curl 8.3 or newer.

```blood
let root = std.sys.Env.var("SystemRoot")
let prompt = std.json.object()
prompt.push("text", .Str("Make the sky cloudy"))
let files: Vec<std.json.Value> = [.Str("data:image/png;base64,$input_png")]
prompt.push("images", .List(files.items))
let input = std.json.object()
input.push("prompt", prompt.finish())
let options = genai.ImageOptions.parse(input.finish())?
provide { std.tasks.PoolTasks, genai.ParallelUploadCurl(move root), genai.NativeOpenAIImage(key) } {
    let result = genai.generate_image_checked(endpoint, options)?
    let image = result.image()?
}
```

Inline images can include a mask in the prompt or a base64 data URL in `providerOptions.openai.markup`. These options are mutually exclusive. Remote image, mask and markup URLs are rejected before dispatch. The adapter supplies the multipart content type and boundary.

For a custom model supporting editing, set `prompt` to an object with `images`, optional `text` and optional `mask`. The host receives files as URLs or base64 strings with media types. Each call includes its group and attempt indices. The model returns a JSON object with `images`, `warnings`, `response` and optional `mediaTypes`, `usage`, `providerMetadata` and `isRetryable`. Supply raw bytes as byte arrays or base64.

The result includes successful images, every returned call including empty attempts, responses, warnings, per-image metadata and totals. An empty call retries unless marked non-retryable. If all groups return no images, `SDKError` carries the calls and responses. Groups run in worker-sized batches and results retain request order.

### File and skill uploads

```blood
provide { std.sys.Host, genai.Curl, genai.Native("openai", key) } {
    let files = genai.Endpoint { provider: "openai", model: "files" }
    let file = genai.Media { media_type: "text/plain", bytes: [104, 105] }
    let metadata = genai.upload_file(files, "note.txt", file)?
}
```

This example sends data to a remote provider. The model field is unused for these resource endpoints. File options include OpenAI `purpose` and `expiresAfter`, or xAI `teamId` and `expiresAfter`. For skills, pass a title and a list of relative `SkillFile { path, bytes }` values to `upload_skill`. OpenAI ignores the title and returns a warning.

File results are JSON with the provider reference, media type, name and size, plus `createdAt`, `expiresAt` and `providerMetadata` when the provider reports them, and a `warnings` list.

[Uploads](../media/upload.blood) buffer data in memory. A custom transport implements `post_bytes` and, for Anthropic version lookup, `get`. The built-in binary transport uses curl 8.3+ variable expansion. It passes headers and the URL in the child environment and the data through stdin. That child receives a minimal environment, so inherited proxy and CA settings may differ from regular JSON requests. Use a host transport for custom network policy.

## Vercel AI Gateway

`gateway_model` returns an ordinary `Model`. Use it for text, streams, objects and agents. The ID starts with the provider.

```blood
let gateway = genai.gateway_model("openai/gpt-5", key)
let reply = genai.generate_text_checked(gateway, "Name three rivers in France.")?
```

`GatewaySettings` is the optional third argument. It sets the base URL, extra headers, team, retries and the deployment that requests report. With an empty key, `oidc_token` authenticates. Blood does not read any of these from the environment. The base URL receives your key and must use HTTPS, except on localhost.

| Task | Functions |
| --- | --- |
| Other model families | The Gateway layers under [checked functions](#checked-functions), and the shorter `gateway_embed`, `gateway_rerank` and `gateway_request` |
| Batches | `gateway_start_batch`, `gateway_batch_status`, `gateway_cancel_batch`, `gateway_batch_results` |
| Video | `gateway_start_video` and `gateway_video_status`, or `gateway_generate_video`, which polls |
| Account | `gateway_available_models`, `gateway_credits`, `gateway_spend_report`, `gateway_generation_info` |
| Realtime | `gateway_realtime` on a server, `gateway_client_secret` for a browser |
| Webhooks | `verify_gateway_webhook` |

`verify_gateway_webhook` checks the signature and the age of a webhook and returns its JSON. It needs `std.sys.Clock`. Pass the unmodified body bytes and the `x-ai-gateway-signature` header, and limit the size of the body in your HTTP server.

```blood
let event = genai.verify_gateway_webhook(genai.GatewayWebhook { signature, body }, secret)?
```

### Speech and transcription streams

`GatewayMediaStream` runs `stream_speech` and `stream_transcription` over a WebSocket. Supply a `RealtimeSocket` that allows a write while a read waits, and a `MediaSink` for the results. For transcription, `LiveAudio.next` returns the next audio bytes, or `.None` at the end. It fails for translation, which the Gateway layer does not support.

## Tools and agent steps

- Set `Tool.defer_loading` and `AgentOptions.search = .Some(genai.ToolSearch {})` to discover tools for later steps. The [search tests](../tools/tool_search_tests.blood) cover eligibility and resumption.
- [Caller routes](../tools/tool_caller.blood) associate a target with direct access, a local caller, or provider-specific options. An explicit empty list hides a target. Local execution uses `Tools.execute_bound`. Validate and authorize nested calls using only the supplied targets. See the [agent example](../tools/tool_caller_tests.blood).
- For signed approval requests, [verify the call and input](../agent/approval.blood) before applying the host's approval policy. Keep a single tool session to reject replayed IDs. The signing helper cannot decide whether a user approved an action.
- Implement `Middleware.integrations` and `Middleware.telemetry` to receive the events of `registerTelemetry`. `ObjectHooks`, `EmbeddingModel`, `RerankingModel`, `MediaModel`, `MediaSink` and `AnswerModel` have the same two functions. `TelemetrySettings` chooses the integrations of a call and which inputs, outputs and context its events carry. Without integrations no event is built.
- Implement `Middleware.trace` to receive lifecycle events on `AI_SDK_TELEMETRY_TRACING_CHANNEL`. The [agent trace](../parity/agent.mjs) compares the event order with Node diagnostics. No prompts, keys or arguments are included.
- For a custom request loop, [RetryState.failed](../http/retry.blood) returns a delay or raises a diagnostic with the attempt history. The caller handles waiting and cancellation. Treat attached error data as sensitive. The default `chat` and `stream_text` retry policies remain unchanged.

## Client and streaming boundaries

[ChatState](../ui/chat/chat_state.blood) manages edits, regeneration, stop and error state. Pass explicit message IDs, or create them with `create_id_generator`. Set `ChatState.schema` to check message metadata and data parts as they arrive; a refused value fails the response. After a stop during a resume request, the status changes when the transport's answer arrives. `ui_message_warnings(messages)` returns the SDK's warning for the old `rawInput` field, and your application logs it. `WebSocketChatClient.abort` takes a `SocketAbort` reason, and `protocols` names the subprotocols for your socket. The `send`, `reconnect` and `complete` methods of [HttpChatTransport](../ui/chat/chat_transport.blood) buffer the HTTP response. For incremental delivery, use [`stream_chat`](chat-http.md) with your own `ChatFetch`, or feed byte chunks into `ChatDecoder` and finish it at EOF. Direct chat streams through an agent and a UI sink. Browser rendering and framework hooks stay in the host.

[RealtimeSession](../realtime/realtime.blood) maps realtime events and manages connection state. Create it with `RealtimeSession.openai(model, transcription)` or `gateway_realtime(settings, model, key)`. WebRTC is not included. Supply a `RealtimeSocket` implementation for network I/O. The session keeps the conversation in `messages`. Answer the calls from `take_calls()` with `add_tool_output`, and read reported errors with `take_problems()`. `status` is `Connected` as soon as the socket opens, while `phase()` returns `connected` only after the server created or updated the session. For a connection without conversation state, use `connect_realtime(session, key)?`. It returns a `RealtimeConnection` with `next`, `send`, `close` and `stop`, and reports abnormal close codes if your socket implements `closed_with`. Use [the worker](advanced.md#optional-sdk-worker) for additional operations outside the table. The library never automatically switches a failing native call to the worker.
