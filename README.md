# genai-blood

**Experimental.** APIs may change.

A Blood library for language models. It speaks the four usual protocols: Chat Completions, OpenAI Responses, Anthropic Messages and Gemini. It knows OpenAI, Anthropic, Google, DeepSeek, OpenRouter, xAI, OpenCode, Ollama and LM Studio, and takes [your own address](docs/services.md#your-own-address). Agents, chat UIs and other model families build on top. The same code handles every answer.

Many names and the UI messages come from the [Vercel AI SDK](https://ai-sdk.dev/). This project is not affiliated with Vercel.

```blood
namespace app

pub fn main() fails { genai.Error, std.sys.IoError } {
    provide { std.sys.Host, genai.Curl } {
        let model = genai.Model {
            provider: .OpenAI,
            id: std.sys.Env.var("MODEL_ID") ?? "",
            api_key: std.sys.Env.var("OPENAI_API_KEY") ?? "",
        }
        let answer = genai.generate_text(model, "Why do leaves change color?")?
        std.sys.Stdio.write_out(answer.text)?
    }
}
```

## What it includes

Everything in this table runs in Blood without Node.

| Area | Contents |
| --- | --- |
| Text | Buffered and streamed text, retries, time limits, [text middleware](docs/text-middleware.md), reasoning, sources and generated files |
| [Structured output](docs/advanced.md#structured-output) | JSON Schema validation, `Shape` (similar to Zod), objects, arrays, choices and partial results |
| [Tools and agents](docs/advanced.md#tools-and-agents) | Approvals, resumed runs, parallel and background tools, tool search, steering, provider tools and MCP sessions |
| [Chat and UI](docs/chat-http.md) | AI SDK UI message streams, chat state with a queue and resume, HTTP, WebSocket and in-process transports |
| Embeddings and reranking | Embeddings from OpenAI, Google, Cohere, Mistral and the Gateway. Reranking from Cohere and the Gateway |
| Images and video | Images from OpenAI (also edits), xAI, Gemini and the Gateway. Video from Google Veo and the Gateway |
| Speech and transcription | The Gateway, for complete files or as a stream over a WebSocket that you supply |
| Files, skills and batches | Files for OpenAI, Anthropic and xAI. Skills for OpenAI and Anthropic. Batches for OpenAI, Anthropic, Google, xAI and the Gateway |
| Realtime | OpenAI and Gateway sessions over a WebSocket that you supply |
| [Vercel AI Gateway](docs/native.md#vercel-ai-gateway) | Text, agents and the families above, plus decisions, extraction, webhooks, credits and spend |
| Telemetry | Events and traces with settings for what they may contain |

Groq, Mistral and Cohere text is also available through the smaller `Endpoint` interface. An [optional Node worker](docs/advanced.md#optional-sdk-worker) adds provider operations that have no native adapter, such as speech from OpenAI.

| Guide | Read it for |
| --- | --- |
| [Services](docs/services.md) | Which services there are, your own address, thoughts, saved conversations and failures |
| [What each option does](docs/options.md) | Every setting with its default, also time limits and retries |
| [Usage guide](docs/advanced.md) | Prompts, streaming, structured output, tools, agents and UI streams |
| [Choosing an API](docs/native.md) | Operations per provider, registries, middleware, uploads and the Gateway |
| [Chat over HTTP](docs/chat-http.md) | Chat clients, resume and queued messages |
| [Text middleware](docs/text-middleware.md) | JSON and reasoning extraction, event streams |

## Try the example

Use Blood 0.0.26 with its native build tools and `curl` on PATH. The default transport runs one curl process per request. Run `blood pkg fetch` from the repository root to install the official Blood package `jsonrpc` pinned in [package.lock](package.lock).

Try [the calculator agent](examples/tools/main.blood) offline. It registers an `add` tool, validates arguments against its JSON Schema, runs a Blood function and sends the result back to a simulated model. It prints `17 + 25 = 42` without using an API key or making network requests.

```sh
blood run tool_demo.main
```

See [tools and agents](docs/advanced.md#tools-and-agents) for approval checks, parallel execution and streaming.

For the chat example, set the relevant API key in the environment. Replace `MODEL_ID` in the commands with an ID available to your account or local server. Hosted requests may incur charges.

```sh
blood run chat.main -- openai MODEL_ID "Explain rainbows in one sentence."
blood run chat.main -- responses MODEL_ID "Explain rainbows in one sentence." --stream
blood run chat.main -- anthropic MODEL_ID "Explain rainbows in one sentence."
blood run chat.main -- gemini MODEL_ID "Explain rainbows in one sentence."
blood run chat.main -- compatible MODEL_ID "Explain rainbows in one sentence."
```

| Provider | Example CLI reads | Protocol |
| --- | --- | --- |
| `.OpenAI` | `OPENAI_API_KEY` | [Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) |
| `.Responses` | `OPENAI_API_KEY` | [OpenAI Responses](https://developers.openai.com/api/docs/guides/streaming-responses) |
| `.Anthropic` | `ANTHROPIC_API_KEY` | [Messages](https://platform.claude.com/docs/en/api/messages/create) |
| `.Gemini` | `GEMINI_API_KEY` | [generateContent](https://ai.google.dev/api/generate-content) with a bare model ID, without the `models/` prefix |
| `.Compatible(base_url)` | `COMPATIBLE_BASE_URL` and optional `COMPATIBLE_API_KEY` | Chat Completions using `max_tokens` |

For every other service use a [Service](docs/services.md), for example `genai.openrouter().model("MODEL_ID", key)`. `genai.gateway_model("openai/gpt-5", key)` returns a `Model` for the [Vercel AI Gateway](docs/native.md#vercel-ai-gateway). `.Custom(name)` uses [your own protocol](#registry-and-custom-adapters).

The compatible example defaults to `http://127.0.0.1:11434/v1`. The library appends `/chat/completions`. Use a trusted HTTPS API root, or HTTP on `localhost` or `127.0.0.1`. A `Service` can also [allow HTTP in your home network](docs/services.md#addresses-without-encryption). Keep credentials separate for each server. The library takes the key directly on `Model`. For native text generation, only the example reads environment variables.

On Windows, if the installer hasn't updated your current shell, run this in PowerShell first.

```powershell
$env:Path = "$env:LOCALAPPDATA\Programs\Blood\bin;$env:LOCALAPPDATA\Programs\Blood\llvm-21.1.8\bin;$env:Path"
```

## Add to a Blood project

Add the package as a Git dependency. `rev` is a full commit ID of this repository.

```blood
Package {
    name: "app"
    entry: "app.main"
    toolchain: "0.0.26"
    deps: [
        Dep {
            name: "genai"
            source: .Git { url: "https://github.com/Giton22/genai-blood", rev: "COMMIT_ID" }
            caps: [.Process, .Clock, .Scheduler, .Random, .Env]
        }
    ]
}
```

Then run `blood pkg lock`. The library starts `curl` with `.Process`, runs tools in parallel with `.Scheduler`, and reads `SystemRoot` on Windows with `.Env`.

You can also make this package and your application members of the same Blood workspace. The application then needs only `Dep { name: "genai", caps: [.Process, .Clock, .Scheduler, .Random, .Env] }`. See [workspace.blood](workspace.blood), the [example manifest](examples/chat/package.blood), and the [complete CLI](examples/chat/main.blood).

## Chat with history

Use `chat` inside the same `provide` block for more control. The caller manages history. Send the turns in order on every request.

```blood
let history: Vec<genai.Message> = [
    genai.Message { role: .User, text: "Name a deciduous tree." },
    genai.Message { role: .Assistant, text: "Maple." },
    genai.Message { role: .User, text: "When does it lose its leaves?" },
]
let answer = genai.chat(model, history, genai.Options {
    system: "Answer in one sentence.",
    max_tokens: 256,
})?
```

The default output limit is 1,024 tokens. [What each option does](docs/options.md) lists every setting. Temperature is omitted unless you set it, for example `temperature: .Some(0.5)`. You can also set `top_p`, `top_k`, `frequency_penalty`, `presence_penalty`, `seed` and `stop_sequences`. The [provider settings](generation/sampling.blood) omit unsupported fields for known model families. Reasoning models may use a developer message in place of a system message.

`Generation.text` contains the first candidate's visible text. `finish_reason` preserves the provider's label. `input_tokens` and `output_tokens` are optional provider counts. Missing counts remain `.None`. The normalized `finish` is one of `.Stop`, `.Length`, `.ContentFilter`, `.ToolCalls`, `.Error` or `.Other`. When available, results also carry `response_id`, `model_id`, `cached_tokens`, `reasoning_tokens`, `raw_usage` and `warnings`. A tool-only response can have empty text and a populated `Generation.calls`. Use a [tool session](docs/advanced.md#tools-and-agents) to validate and execute calls.

## Streaming

Append `--stream` to any of the example commands. In an application, supply an observer with the streaming transport.

```blood
priv layer Print: genai.Observer needs { std.sys.Stdio } {
    fn on_event(event: genai.Event) fails { genai.Error } {
        if event is .Delta(text) {
            std.sys.Stdio.write_out(text) catch {
                std.sys.IoError { .. } => fail .ConsumerFailed,
            }
        }
    }
}
```

Inside `main`, with a model and message history in scope, use the following block.

```blood
provide { std.sys.Host, Print, genai.StreamCurl } {
    let result = genai.stream_text(model, history, genai.Options {
        max_retries: 1,
        timeouts: genai.Timeouts { first_chunk_ms: 15000, idle_ms: 10000 },
    })?
    let _ = result
}
```

The observer receives `.Start`, optional `.Retry(attempt)`, `.Delta(text)` and a successful `.Finish(generation)`. Structured output and tools can also emit `.Partial(json)` and `.Arguments { index, delta }`. Each callback finishes before the next delta. The return value also contains the assembled text. If the answer breaks off, the call fails, and `Failure.text` holds what had arrived. Fail with `.Cancelled` to stop, or implement `fn cancelled() -> bool` on your observer to request cancellation between reads. Errors propagate to the caller. A custom `StreamTransport` should check HTTP status, call `stream.feed(bytes)?` on each body chunk and release its resources on every exit.

## Images and provider options

Supply either plain `text` or ordered `parts`. An image part takes raw bytes from the application. The selected codec handles base64 encoding.

```blood
let message = genai.Message { role: .User, parts: [
    .Text("Describe the diagram."),
    .Image { media_type: "image/png", data: png_bytes },
] }
let answer = genai.chat(model, [message], genai.Options {
    provider_options: .OpenAI(false),
})?
```

The typed provider settings are `.OpenAI(store)`, `.Anthropic(user_id)` and `.Gemini(response_mime_type)`. Over Responses, the library asks OpenAI not to store the conversation. `.OpenAI(true)` turns storage on. Settings must match the provider. For every other option, set `Options.provider_settings` to the SDK's `providerOptions` object, as described in [provider request settings](docs/advanced.md#provider-request-settings). Check the selected model's image and format support.

## Registry and custom adapters

```blood
let models = genai.Registry.new()
models.register("summary", move model)?
let answer = genai.generate_text(models.resolve("summary")?, "Summarize this paragraph.")?
```

Aliases are local to the registry. Resolution borrows the stored model. For a new protocol, choose the provider `.Custom(name)` and supply named `encode` and `decode` functions in a `genai.Adapter` as `Options.adapter`. For streaming, set the adapter's `wire` to one of the supported SSE formats. See the [independent codec example](tools/registry_tests.blood).

## Transport and errors

Implement `genai.Transport.post` in a Blood layer and provide it in place of `genai.Curl` to use your own HTTP client. See the fake layer in [lib_tests.blood](lib_tests.blood). You can also call `genai.prepare(model, messages, options)` and `genai.parse(model.provider, response)` separately.

For JSON requests, the curl layer sends headers and JSON through stdin, disables curl configuration files and URL globbing, and does not follow redirects. Binary uploads require curl 8.3+ and pass headers in the child environment. Each attempt defaults to a 10-second connect timeout and a 120-second total timeout, with a response limit of 2 GiB. Streaming also defaults to 60 seconds for the first body bytes and 30 seconds between chunks. `Options.sdk()` and the checked calls use the limits of `fetch` in Node instead: 5 minutes without a byte, and no limit for the whole call but 24 hours. Set `Options.timeouts` in milliseconds.

Requests are sent once by default. `max_retries` accepts 0–10. The library then repeats lost connections, timeouts and HTTP 408, 409, 429 and 5xx. It waits 2 seconds, then twice as long each time, or as long as the service asks. It never repeats a request after a part of the answer has arrived, unless you set `stream_retries`. A retry can incur additional provider charges.

A `Failure` never holds the key. Avoid logging models, request headers, or prompt bodies. The example CLI takes the prompt as an argument, which may appear in shell history.

| `genai.Error` | Meaning |
| --- | --- |
| `InvalidInput(field)` | Fix the named field before sending. |
| `Failed(failure)` | The call to the model failed. The [failure](docs/services.md#failures) has the kind, the words of the service, the wait it asks for, and the text that had arrived. |
| `TransportFailed(exit_code)`, `Http(status)`, `StreamFailed` | The same for your own transports and for calls other than text, such as MCP. |
| `MissingToolResults` | A local call has no matching result before a new user turn or the end of the request. |
| `NoImage` | No inline image was returned. |
| `InvalidResponse` | Malformed JSON or an unexpected response shape. |
| `NoText(reason)` | No visible text. Use `Options { allow_empty: true }` to retain the result for a filtered response. |
| `Timeout` | A limit for a whole call or an operation other than text elapsed. |
| `Cancelled` / `ConsumerFailed` | The stream was cancelled or its consumer failed. |
| `InvalidOutput` | Output failed validation or a required tool call was missing. |
| `InvalidTool(name)` | Unknown or disallowed tool, or invalid arguments. |
| `Denied(id)` | The host declined an approval request. |
| `ProtocolError` | MCP protocol failure. |
| `Unsupported(feature)` | Backend operation is unavailable. |

## Development

All sources share the namespace `genai`, so a file can move between folders without changing the API. Tests sit beside their source.

| Folder | Contents |
| --- | --- |
| `lib.blood`, `testing.blood` | Main types and entry points, and the test doubles |
| `agent` | The agent loop, approvals, steering and run limits |
| `generation` | Text and object generation, output formats, telemetry |
| `stream` | Streams, events and smoothing |
| `prompt`, `tools`, `schema` | Messages and files, tool calls, validation |
| `ui`, `ui/chat` | UI message streams and the chat client |
| `providers` | One folder each for OpenAI, compatible APIs, Anthropic, Google and the Gateway |
| `media`, `embedding`, `realtime`, `batch` | Images, speech, video and files, embeddings and reranking, live sessions, batch jobs |
| `http` | Requests, retries, WebSockets and webhooks |
| `native` | Direct operations that need no Node |
| `unicode` | Generated character tables |
| `bridge`, `check`, `examples`, `docs` | The Node worker, checks of whole programs, examples and guides |

```sh
blood test
blood check
blood lint
blood test --engine native
blood build chat.main --release -o chat.exe
```

The Blood tests need no credentials. Two more checks run whole programs with the real `curl`. `python check/runs/run.py` starts a pretended service on this computer. `sh check/outside.sh` uses the last commit from another project.

`blood run live_check.main -- NAME` asks a real service with your own key, for about one cent each. Without a name it lists the services. Never start it from an automatic job.

The tests of the optional Node worker use Node (tested with 24.19.0) and made-up models:

```sh
npm ci --prefix bridge --ignore-scripts
npm test --prefix bridge
```

## Licence

[MIT](LICENSE). The Unicode data in `unicode` has its own [licence](UNICODE-LICENSE.txt).
