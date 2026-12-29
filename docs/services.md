# Services

A `genai.Service` says where a model is and how to talk to it. It works the same way for all four protocols.

```blood
let model = genai.deepseek().model("MODEL_ID", key)
let answer = genai.generate_text(model, "Why do leaves change color?")?
```

| Function | Service | Protocol |
| --- | --- | --- |
| `genai.deepseek()` | DeepSeek | Chat Completions |
| `genai.openrouter()` | OpenRouter | Chat Completions |
| `genai.xai()` | xAI | Responses |
| `genai.opencode(.Zen, model_id)`, `genai.opencode(.Go, model_id)` | OpenCode, paid per use or as a subscription | depends on the model |
| `genai.ollama()` | Ollama on this computer | Chat Completions |
| `genai.lm_studio()` | LM Studio on this computer | Chat Completions |
| `genai.Service { speaks: .Responses }` | OpenAI. `.Messages` is Anthropic and `.Gemini` is Google | the one you name |

These descriptions follow the documentation of each service. `blood run live_check.main -- NAME` asks a real one with your key and costs about one cent.

## Your own address

```blood
let service = genai.Service.at("https://models.example.com/v1")
let claude_like = genai.Service.at("https://models.example.com/anthropic/v1", speaks: .Messages)
```

| Field | Default | What it does |
| --- | --- | --- |
| `name` | empty | For people |
| `speaks` | `.Chat` | `.Chat`, `.Responses`, `.Messages` or `.Gemini` |
| `base_url` | empty | The address before `/chat/completions`, `/responses` or `/messages`. Empty means the maker of the protocol. |
| `auth` | `.Usual` | How to send the key. `.Usual` is the way of the protocol. `.Bearer`, `.Header(name)` and `.None` are the others. |
| `headers` | none | More headers for each request, as `"Name: value"` |
| `thoughts` | `.AsReceived` | The field that takes earlier thoughts over Chat Completions. By default it is the one in which they came. |
| `asks_usage` | true | Ask a stream for its token counts |
| `private_http` | false | Allow `http` to an address in your home network |

A `Service` is plain data. You can compare it and save it with `std.json.encode`. A `Service` and a `Model` can both go to another thread. Headers can hold secrets, so treat a saved service like a key.

## Addresses without encryption

`http` always works for `localhost` and `127.0.0.1`. Any other address needs `https`. For a computer in your home network you can turn on `private_http`:

```blood
let service = genai.Service { base_url: "http://192.168.1.5:11434/v1", private_http: true, ..genai.ollama() }
```

Anyone in that network can then read the key and the conversation. The switch covers addresses such as `192.168.x.x` and `10.x.x.x`, plain names such as `nas`, and names that end with `.local`, `.lan`, `.home`, `.home.arpa` or `.internal`. A public address is always refused.

## OpenCode

Each model of OpenCode has its own protocol. `opencode(plan, model_id)` knows it from the name. OpenCode's own list is more exact:

1. Get `genai.opencode_models_url(plan)`. It needs no key.
2. Give each row to `genai.opencode_listed(plan, row)`. It returns the service, or `.None` for a model that does not chat.

## Thoughts

Many models want their earlier thoughts back, above all between the calls of tools. The library keeps them in the messages and sends them back in the form of the service. Use `run.history` for the next request, and nothing else is needed.

To continue after a restart, save the messages with `genai.messages_json(messages)` and read them with `genai.read_messages(text)?`. This keeps the thoughts, signatures and pictures. The text holds the whole conversation but no key.

Thoughts belong to the model that wrote them. Do not send them to another one.

Newer Claude models tie a thought to everything before it. If the tools, the system prompt or an earlier message change in the middle of a conversation, the older thoughts no longer fit. The library then asks Claude to leave them out instead of refusing the request. Claude works without them, and its cache has to be filled again, so change as little as you can. To get an error instead, set `provider_settings` to `{"anthropic":{"thinking":{"type":"adaptive","blockBinding":{"prefixMismatchBehavior":"error"}}}}`.

## Failures

A call that fails gives `genai.Error.Failed(failure)`. An agent run gives back its finished steps, with the failure in `run.failure`.

```blood
let run = genai.stream_agent(model, history, config)?
if run.failure is .Some(failure) {
    std.sys.Stdio.eprintln("${failure.kind}: ${failure.message}")
}
```

| Field | What it holds |
| --- | --- |
| `kind` | `.Login`, `.Credit`, `.Limit`, `.TooLong`, `.Request`, `.Server`, `.Network`, `.Timeout`, `.CutOff`, `.Unreadable` or `.Other` |
| `status`, `code`, `message` | What the service said. Your key is removed from it. If `said_by_service` is false, the message is one of this library. |
| `retry_after_ms` | How long the service asked to wait |
| `after_output`, `text` | Whether a part of the answer had arrived, and that part |

`run.history` holds only messages that can be sent again, so you can continue with it after a failure.
