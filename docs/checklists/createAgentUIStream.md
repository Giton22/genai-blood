# createAgentUIStream

Verdict: PARTIAL. The open line names what is missing.

SDK `ai@7.1.20`. 34 items: 27 compared, 6 without a comparison for the reason given, 1 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `ai/src/agent/create-agent-ui-stream.ts:81` option `agent`: the tools of the agent — `parity/ui-stream-options.mjs` (agentHistoryCases, sdkRun); `parity/ui-stream-options.mjs` (streamOptionCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:82` option `uiMessages`: validated for the agent, refusals by name, text and value — `parity/ui-stream-options.mjs` (agentHistoryCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:83` option `convertDataPart` — `parity/ui-stream-options.mjs` (contentCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:84` option `options`: the schema, its refusal and the parsed value — `parity/ui-agent-call.mjs` (callCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:84` `prepareCall` changes the instructions, the prompt, the tools and the settings, or throws — `parity/ui-agent-call.mjs` (callCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:85` option `abortSignal` — `parity/ui-stream-options.mjs` (streamOptionCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:86` option `timeout`: total, step, first chunk and chunk limits, their reasons, and replies that end in time — `parity/ui-agent-call.mjs` (timeoutCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:86` what counts as output for `firstChunkMs` and `chunkMs` — `parity/ui-agent-call.mjs` (timeoutCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:86` `timeout` of `prepareCall`, which the call replaces — `parity/ui-agent-call.mjs` (timeoutCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:86` without `UIMessageHooks.clock_ns` the limits count every byte, from the request — none. Reason: stricter default; the clock gives the SDK's rule
- `ai/src/agent/create-agent-ui-stream.ts:86` `toolMs` and a limit that ends while a tool works — none. Reason: language: a Blood tool cannot be stopped from outside; it reads `get_tool_timeout_ms` and the run ends after it
- `ai/src/agent/create-agent-ui-stream.ts:87` option `experimental_sandbox` — none. Reason: host: the SDK passes this object to tools and `prepareCall`; Blood's tools and hooks run in the application, which holds it
- `ai/src/agent/create-agent-ui-stream.ts:88` option `experimental_steering`: `steer`, `queue`, repeated IDs, the messages, requests and outcomes — `parity/ui-agent-call.mjs` (steeringCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:88` steering is refused for other agents — none. Reason: Blood has one agent type, which supports it
- `ai/src/agent/create-agent-ui-stream.ts:88` outcomes after a refused, failed, broken off, limited or aborted run, and the order of the `steering-message` chunk — `parity/ui-agent-call.mjs` (steeringCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:88` a client that leaves while messages wait — none. Reason: stricter default: the SDK never settles these promises; Blood reports `aborted` and sends no request
- `ai/src/agent/create-agent-ui-stream.ts:89` option `experimental_transform`: smoothStream by word and line — `parity/ui-agent-call.mjs` (transformCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:89` a transform that changes, adds or removes text and reasoning, or changes tool inputs and outputs: chunks, step callbacks and the requests of later steps (Chat, compatible, Claude, Gemini) — `parity/ui-agent-call.mjs` (transformCases, retoldCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:89` a transform that leaves out the start of a block: `AI_UIMessageStreamError` — `parity/ui-agent-call.mjs` (retoldCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:89` a transform that changes another field (metadata, tool name, file, provider tool result, finish reason, usage) or adds and hides tool parts — none (open). The chunks change, but the step and the next request do not follow by themselves; the application changes them in `UIMessageStream.generated` and `Middleware.prepare`
- `ai/src/agent/create-agent-ui-stream.ts:139` options `onStepEnd` and `onStepFinish`: the generation step, before the UI step — `parity/ui-agent-call.mjs` (stepCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:150` option `onUIMessageStepEnd` — `parity/ui-stream-options.mjs` (streamOptionCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:147` every option of toUIMessageStream — `parity/ui-stream-options.mjs` (streamOptionCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:118` validation keeps finished calls of tools that are gone — `parity/ui-stream-options.mjs` (agentHistoryCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:118` an agent without tools — `parity/ui-stream-options.mjs` (agentHistoryCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:118` the error class and text of files that the provider does not support — `parity/ui-agent-call.mjs` (fileCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:126` conversion to model messages, and the request that follows — `parity/ui-stream-options.mjs` (agentHistoryCases, sdkRun); `parity/ui-stream-options.mjs` (contentCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:142` `originalMessages`: given value, else the validated list — `parity/ui-stream-options.mjs` (streamOptionCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:145` an async iterable stream — `parity/ui-stream-options.mjs` (streamOptionCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:145` the stream itself: chunks, callbacks, cancel, abort — `parity/ui-stream-options.mjs` (streamOptionCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:118` a route for an unknown tool, and `toolCallConcurrency` 0: `AI_InvalidArgumentError` before the first write — `parity/ui-agent-call.mjs` (callCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:145` `start-step` with the first frame that has metadata, before any output, for five providers — `parity/ui-agent-call.mjs` (startCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:145` tool call deltas without a name, an ID, an index or a function: the thrown error or the error part, and the end of the stream — `parity/ui-agent-call.mjs` (malformedCases, sdkRun)
- `ai/src/agent/create-agent-ui-stream.ts:145` a model that repeats a tool call ID in a later step — none. Reason: stricter check of the agent loop (`agent_approval.blood`): the run ends with an error, because a result must belong to one call
