# Text middleware

Set `Options.transforms` for both `chat` and `stream_text`. Blood applies the transformations in list order. A transform that cleans up a model's formatting runs before schema validation.

```blood
let options = genai.Options {
    transforms: [.ExtractJson],
    output_schema: r#"{"type":"object","required":["ok"]}"#,
}
let result = genai.stream_text(model, messages, options)?
```

With a model that wraps an object in a Markdown code fence, `.ExtractJson` emits the object through `Event.Delta` and reports partial objects through `Event.Partial`. It waits for the opening fence to be resolved and keeps possible closing backticks and whitespace across chunks. A custom `.TransformJson(callback)` receives a whole text block. A chain containing `.Custom(callback)` buffers the entire generation.

For V4 model parts, use `genai.JsonExtraction {}.generate(result)` on a decoded response or create a fresh extractor with `.stream()` for each request. Feed each decoded model part to `push(part)` and forward every returned part in order. A push may produce zero or more parts. Keep the stream's request and response metadata alongside the extractor. These low-level methods preserve separate text IDs. The provider-facing `stream_text` API presents a single text channel.

## Tagged reasoning

For models that embed literal tags in text, extract the reasoning before stripping a JSON fence.

```blood
let tags = genai.ReasoningTags.from_tag("think")
let options = genai.Options {
    transforms: [.ExtractReasoning(tags), .ExtractJson],
}
let result = genai.stream_text(model, messages, options)?
```

Use `ReasoningTags { opening: "[thought]", closing: "[/thought]" }` for literal delimiters. Set `separator` to change the newline between sections, or `start_with_reasoning: true` when the prompt already supplies the opening tag. Empty delimiters fail validation.

An observer can implement `on_reasoning(part: std.json.Value)` to read V4 reasoning start, delta and end parts separately from `Event.Delta`. The built-in UI observers ignore that callback. With `Options.sdk()` they send reasoning to the client as model parts instead, unless `UISink.send_reasoning()` returns false. The final `Generation.reasoning` contains extracted reasoning when the stream produced nonempty reasoning text. With a custom whole-generation callback the chain runs after collection.

For decoded V4 results use `tags.generate(result)?`. For V4 streams call `tags.stream()?` once per request and `push(part)` on each part. A buffered result only extracts complete pairs. A stream switches channels on the opening tag and leaves the channel open if the closing tag never arrives. Treat the tags as formatting only. Keep sensitive information out of model output.

## Plain text across step retries

For decoded SDK `TextStreamPart` events, use [TextStream](../generation/text_stream.blood). This layer receives a `text` field on a text delta. The earlier V4 model transforms receive a `delta` field.

```blood
let stream = genai.TextStream.new()
for part in parts {
    for chunk in move stream.push(part)? { std.sys.Stdio.write_out(chunk)? }
}
for chunk in move stream.finish() { std.sys.Stdio.write_out(chunk)? }
```

A `reset-step` event makes the next text for each ID a possible replay of the preceding attempt. The converter keeps the SDK's length and two rolling checksums per ID, then buffers retry chunks until it can compare them. It suppresses matching replays and releases other chunks in their original boundaries. Call `finish()` at normal EOF, or `cancel()` if the source fails or the consumer disconnects. The caller owns the upstream reader.

## JSON event streams

Use [JsonEventStream](../stream/json_events.blood) to decode a server-sent event response one network chunk at a time. Choose `.Any` for JSON values, `.Project(shape)` for a Blood shape, or `.Validate(callback)` to transform values and supply validation errors. The callback returns `Result<std.json.Value, genai.ErrorCause>`. It runs synchronously. An application can also validate asynchronously after decoding with `.Any`.

```blood
let stream = genai.JsonEventStream.new(.Any)
let batch = stream.push(bytes)
for event in batch.events {
    std.sys.Stdio.write_out(event.json().encode())?
}
if batch.failure is .Some(issue) { fail issue.clone() }
```

Handle every batch in order, including the batch from `stream.finish()` on normal EOF. Call `stream.cancel()` on early exit. A parse error has no raw value. A schema error keeps the original value, including JSON null. Both allow the next event to succeed. The parser skips exact `[DONE]` records and ignores an unfinished event at EOF. The older `EventDecoder.feed` stops at `[DONE]`.

The optional second constructor argument limits buffered data to 67,108,864 UTF-16 units by default. The SDK checks incomplete lines and pending data fields after each decoded chunk. A fully dispatched event in one chunk can exceed this number. Use a separate transport limit to bound total response bytes.

## HTTP chat responses

Use `ChatDecoder.new(.Data)` for UI events or `ChatDecoder.new(.Text)` for plain UTF-8. Each `push_checked(bytes)?` returns a `ChatBatch`. Deliver its `chunks` in order, then check `failure`. Even if the same read contains a later invalid record, earlier valid UI chunks remain available. On a failure stop reading. On ordinary EOF call `finish_checked()?` and process that final batch the same way. On consumer cancellation call `cancel()` and close the upstream reader.

The original `push` and `finish` methods still return a vector and fail the whole call on a malformed batch. The data protocol skips `[DONE]` and validates every other dispatched event. Invalid UI chunks report the offending value and an SDK type validation error with a Blood diagnostic.
