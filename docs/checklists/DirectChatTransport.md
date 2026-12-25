# DirectChatTransport

Verdict: VERIFIED. Every line has a comparison or a reason that comes from the language, the host, a library or a stricter check.

SDK `ai@7.1.20`. 13 items: 11 compared, 2 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `ai/src/ui/direct-chat-transport.ts:79` option `agent` — `parity/ui-stream-options.mjs` (streamOptionCases, sdkRun); `parity/ui-stream-options.mjs` (agentHistoryCases, sdkRun)
- `ai/src/ui/direct-chat-transport.ts:92` the messages are validated for the agent — `parity/ui-stream-options.mjs` (agentHistoryCases, sdkRun); `parity/agent-ui-gaps.mjs` (testAgentUIGaps)
- `ai/src/ui/direct-chat-transport.ts:101` conversion to model messages — `parity/ui-stream-options.mjs` (agentHistoryCases, sdkRun)
- `ai/src/ui/direct-chat-transport.ts:106` `abortSignal` — `parity/ui-stream-options.mjs` (streamOptionCases, sdkRun)
- `ai/src/ui/direct-chat-transport.ts:108` option `options`: the schema, its refusal, the parsed value and `prepareCall` — `parity/ui-agent-call.mjs` (callCases, sdkRun)
- `ai/src/ui/direct-chat-transport.ts:114` every option of toUIMessageStream — `parity/ui-stream-options.mjs` (streamOptionCases, sdkRun)
- `ai/src/ui/direct-chat-transport.ts:117` option `originalMessages`, else the validated list — `parity/ui-stream-options.mjs` (streamOptionCases, sdkRun)
- `ai/src/ui/direct-chat-transport.ts:92` the chat's headers, body and metadata are not used — none. Reason: the SDK's method does not read them; Blood's `ChatRequest` carries them and does not read them either
- `ai/src/ui/direct-chat-transport.ts:92` the error class and text of files that the provider does not support — `parity/ui-agent-call.mjs` (fileCases, sdkRun)
- `ai/src/ui/direct-chat-transport.ts:92` a route for an unknown tool, and `toolCallConcurrency` 0: `AI_InvalidArgumentError` before the first write — `parity/ui-agent-call.mjs` (callCases, sdkRun)
- `ai/src/ui/direct-chat-transport.ts:132` `reconnectToStream` gives null — `parity/agent-ui-gaps.mjs` (testAgentUIGaps)
- `ai/src/ui/direct-chat-transport.ts:114` malformed tool call deltas: the thrown error or the error part, and the end of the stream — `parity/ui-agent-call.mjs` (malformedCases, sdkRun)
- `ai/src/ui/direct-chat-transport.ts:114` a model that repeats a tool call ID in a later step — none. Reason: stricter check of the agent loop: the run ends with an error
