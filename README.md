# genai-blood

A Blood library for text generation across OpenAI, Anthropic, Google Gemini, and OpenAI-compatible servers. Choose a provider and a model ID at the call site. The same code handles the response.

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

## Try the example

Use Blood 0.0.19 with its native build tools and `curl` on PATH. The default transport runs one curl process per request. There are no external Blood dependencies.

From the repository root, set the relevant API key in the environment. Replace `MODEL_ID` in the commands with an ID available to your account or local server. Hosted requests may incur charges.

```sh
blood run chat.main -- openai MODEL_ID "Explain rainbows in one sentence."
blood run chat.main -- anthropic MODEL_ID "Explain rainbows in one sentence."
blood run chat.main -- gemini MODEL_ID "Explain rainbows in one sentence."
blood run chat.main -- compatible MODEL_ID "Explain rainbows in one sentence."
```

| Provider | Example CLI reads | Protocol |
| --- | --- | --- |
| `.OpenAI` | `OPENAI_API_KEY` | [Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) |
| `.Anthropic` | `ANTHROPIC_API_KEY` | [Messages](https://platform.claude.com/docs/en/api/messages/create) |
| `.Gemini` | `GEMINI_API_KEY` | [generateContent](https://ai.google.dev/api/generate-content) with a bare model ID, without the `models/` prefix |
| `.Compatible(base_url)` | `COMPATIBLE_BASE_URL` and optional `COMPATIBLE_API_KEY` | Chat Completions using `max_tokens` |

The compatible example defaults to `http://127.0.0.1:11434/v1`. The library appends `/chat/completions`. Use a trusted HTTPS API root, or HTTP on `localhost` or `127.0.0.1`. Keep credentials separate for each server. The library takes the key directly on `Model`. Only the example reads environment variables.

On Windows, if the installer hasn't updated your current shell, run this in PowerShell first.

```powershell
$env:Path = "$env:LOCALAPPDATA\Programs\Blood\bin;$env:LOCALAPPDATA\Programs\Blood\llvm-21.1.8\bin;$env:Path"
```

## Add to a Blood project

Include this package and your application as members of the same Blood workspace. Add `Dep { name: "genai", caps: [.Process] }` to your application's `deps`. See [workspace.blood](workspace.blood), the [example manifest](examples/chat/package.blood), and the [complete CLI](examples/chat/main.blood).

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

The default output limit is 1,024 tokens. Temperature is omitted unless you set it, for example `temperature: .Some(0.5)`. Individual models can restrict these settings.

`Generation.text` contains the first candidate's visible text. `finish_reason` preserves the provider's label. `input_tokens` and `output_tokens` are optional provider counts. Missing counts remain `.None`. This version supports complete text replies only. It does not stream, execute tools, or send media.

## Transport and errors

Implement `genai.Transport.post` in a Blood layer and provide it in place of `genai.Curl` to use your own HTTP client. See the fake layer in [lib_tests.blood](lib_tests.blood). You can also call `genai.prepare(model, messages, options)` and `genai.parse(model.provider, response)` separately.

The curl layer sends headers and JSON through stdin, disables curl configuration files and URL globbing, and does not follow redirects. It sets a 10-second connection timeout, a 120-second total timeout, and a 16 MiB response limit. Avoid logging models, request headers, or prompt bodies. The example CLI takes the prompt as an argument, which may appear in shell history.

| `genai.Error` | Meaning |
| --- | --- |
| `InvalidInput(field)` | Fix the named field before sending. |
| `TransportFailed(exit_code)` | Curl failed. The code is absent for launch or I/O failures. |
| `Http(status)` | The provider returned a non-2xx response. The body is discarded. |
| `InvalidResponse` | Malformed JSON or an unexpected response shape. |
| `NoText(reason)` | The reply contained no visible text, for example a blocked prompt or tool-only response. |

## Development

See the [AI SDK parity plan](docs/parity.md) and [runtime API inventory](docs/ai-sdk-7.1.20.csv) for the proposed milestones and current gaps.

```sh
blood test
blood check
blood lint
blood build chat.main -o chat
```

The tests run offline with fixture responses and injected transports. They need no credentials.
