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
