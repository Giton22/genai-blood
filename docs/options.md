# What each option does

All settings of a call are fields of `genai.Options`. Every field has a default, so name only those that you change.

- [Common settings](#common-settings), [Time limits](#time-limits), [Repeated requests](#repeated-requests)
- [Settings for some services](#settings-for-some-services), [Tools](#tools), [Agents](#agents)
- [Options.sdk() and rarely used fields](#optionssdk-and-rarely-used-fields)

```blood
let options = genai.Options {
    system: "Answer in one sentence.",
    max_tokens: 4000,
    reasoning: .Some("high"),
    max_retries: 2,
}
```

## Common settings

| Field | Default | What it does |
| --- | --- | --- |
| `system` | empty | Instructions before the conversation. `system_blocks` adds more of them, each as its own message. |
| `max_tokens` | 1024 | The most that the model may write in one step. Thinking counts too on most services, so give a thinking model several thousand. An answer that ends here has `finish == .Length`. |
| `reasoning` | not sent | How much the model thinks: `none`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`. The library turns it into the form of the service. A level that the model does not know becomes the nearest one or is left out. `Generation.warnings` says so. |
| `temperature`, `top_p`, `top_k`, `presence_penalty`, `frequency_penalty`, `seed` | not sent | The usual settings for the choice of words. Known models that refuse one of them do not get it. |
| `stop_sequences` | none | The answer ends before one of these texts. |
| `allow_empty` | false | Accept an answer without text. Otherwise it is `Error.NoText`. An answer that only calls tools is always fine. |
| `output`, `output_schema`, `strict_json_schema` | none, empty, true | Ask for JSON of a certain form. See [structured output](advanced.md#structured-output). |
| `transforms` | none | Change the text before you get it. See [text middleware](text-middleware.md). |
| `headers` | none | More HTTP headers for this call, as a JSON object. For headers that a service always needs, use `Service.headers`. |

## Time limits

`Options.timeouts` holds a `genai.Timeouts`. All times are in milliseconds.

| Field | Default | What it limits |
| --- | --- | --- |
| `connect_ms` | 10000 | Reaching the server |
| `first_chunk_ms` | 60000 | The wait for the first piece of a streamed answer |
| `idle_ms` | 30000 | The wait between two pieces |
| `total_ms` | 120000 | One request, from start to end |
| `step_ms` | 0, no limit | One step of an agent, with its retries and tools |
| `run_ms` | 0, no limit | A whole call with all its steps. `run_agent` and `stream_text_with_tools` apply it, `stream_agent` does not |

A model that thinks for a long time can send nothing for minutes, and its answer can take longer than `total_ms`. For such a model raise `total_ms`, `first_chunk_ms` and `idle_ms`. A limit that ends a call gives a failure of the kind `.Timeout`.

## Repeated requests

| Field | Default | What it does |
| --- | --- | --- |
| `max_retries` | 0 | How often a failed request may be sent again, at most 10. Only a lost connection, a timeout, 408, 409, 429 and 5xx count, and only before any part of the answer has arrived. |
| `stream_retries` | `.None` | Allows a streamed step to start again after a part of the answer has arrived. Text that you have already shown then comes a second time. Leave it out unless you can handle that. |

The first wait is 2 seconds, and each one after that is twice as long. If the service says how long to wait, that time counts instead. If it asks for more than a minute, the call fails at once and `Failure.retry_after_ms` has the time.

Once a part of an answer has arrived, the library never repeats the request by itself. The failure has `after_output: true` and the text so far.

## Settings for some services

| Field | Default | What it does |
| --- | --- | --- |
| `provider_options: .OpenAI(store)` | `false` over Responses | Whether OpenAI keeps the conversation on its servers. The library asks it not to, and sends the thoughts back in encrypted form instead. `.OpenAI(true)` turns storage on. Over Chat Completions nothing is sent unless you set it. |
| `provider_options: .Anthropic(user_id)` | not sent | Your ID for the person who asks |
| `provider_options: .Gemini(response_mime_type)` | not sent | The form of the answer, such as `application/json` |
| `provider_settings` | none | Everything else, as a JSON object with one entry per provider. See [provider request settings](advanced.md#provider-request-settings). |
| `adapter` | none | Your own functions that write the request and read the answer, for a model with `.Custom(name)`. |

These count only for services that speak Chat Completions but are not OpenAI:

| Field | Default | What it does |
| --- | --- | --- |
| `compatible_include_usage` | true | Asks a stream for its token counts. `Service.asks_usage: false` turns it off for one service. |
| `compatible_structured_outputs` | false | Sends the JSON Schema of `output`. Otherwise the service is only asked for JSON. |
| `compatible_query` | none | Parameters after the address |
| `compatible_name` | `compatible` | The name of the entry in `provider_settings` that belongs to the service |
| `compatible_hooks` | none | Your own functions that change the request or read more from the answer |

## Tools

| Field | Default | What it does |
| --- | --- | --- |
| `tools` | none | The tools that the model may call. See [tools and agents](advanced.md#tools-and-agents). |
| `active_tools` | all | The names that count for this step |
| `tool_choice` | `.Auto` | Whether the model must call a tool, or a certain one, or none |
| `tool_order` | as given | The order in the request. A steady order helps the provider's cache. |
| `descriptions` | none | Descriptions that depend on the step |
| `multipart_tool_content` | false | Read the result of a tool as a list of texts, pictures and files, if it has that form |
| `anthropic_tool_streaming` | not sent | Claude sends the input of a tool piece by piece while it writes |

## Agents

`genai.AgentOptions` holds `options`, which are the settings above for each step, and these fields:

| Field | Default | What it does |
| --- | --- | --- |
| `max_steps` | 20 | The most calls to the model in one run |
| `stop_when` | none | Other reasons to stop, such as `.HasToolCall(["done"])` |
| `stop_on_tool` | none | Stop after this tool |
| `parallel` | false | Run the tools of one step at the same time. `tool_call_concurrency` limits how many. |
| `recover_invalid_tools` | false | Tell the model about a tool that does not exist or a wrong input, so that it can try again. Otherwise the run ends with `Error.InvalidTool`. |
| `redact_tool_errors` | false | Tell the model only that a tool failed, not why |
| `approvals` | none | Which calls a person must allow. See [approval policy](advanced.md#agent-approval-policy). |
| `steering` | none | Messages to add between the steps |
| `search`, `searches` | none | Let the model look for tools instead of sending it all of them |
| `callers` | none | Which tools may be called by code of the provider |
| `runtime_context`, `tools_context` | null | Your own data for the callbacks. The model never sees it. |
| `call_id` | none | Your ID for the run, for the records |
| `execute_prompt_approvals` | false | Carry out decisions from the last message. Never set it because a client asks for it. |

## Options.sdk() and rarely used fields

`Options.sdk()` gives the defaults of the Vercel AI SDK: two retries, no `max_tokens` unless the service needs it, empty answers are fine, and longer time limits. It also turns on `sdk_defaults`, which refuses an answer that lacks a field of the official form. Many smaller services leave such fields out. For them use `Options {}`.

| Field | What it does |
| --- | --- |
| `sdk_tool_choice` | Accept other calls next to the tool that `tool_choice` names |
| `include` | Keep the request or the answer of the service in the result |
| `stream_transforms` | Change the parts of a streamed agent run. See [transforming a run](advanced.md#transforming-a-streamed-run). |
| `continuation_token` | Continue an interrupted answer of Gemini |
| `telemetry` | What the records of a call may contain |
| `prompt_assets`, `prompt_denials`, `system_options`, `trace_call_id`, `timeout` and the fields that end with `_present` | Filled in by functions of the library that take a prompt or settings as JSON |
