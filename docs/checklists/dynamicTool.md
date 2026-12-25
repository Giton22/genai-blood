# dynamicTool

Verdict: VERIFIED. What has no comparison comes from the language, the form of the API or a stricter check.
SDK `ai@7.1.20`. 44 items: 35 compared, 9 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

The same runs as for `tool`; 30 percent of the tools are dynamic.

- `@ai-sdk/provider-utils/src/types/tool.ts:407` adds `type: dynamic` to the definition — `parity/core-audit.mjs` (testToolRuns)
- `ai/src/generate-text/parse-tool-call.ts:276` `dynamic: true` on calls — `parity/core-audit.mjs` (testToolRuns); `parity/tool-execution.mjs` (testExecution)
- `ai/src/generate-text/execute-tool-call.ts:169` `dynamic` on results and errors — `parity/core-audit.mjs` (testToolRuns); `parity/tool-execution.mjs` (testExecution)
- `ai/src/prompt/prepare-tools.ts:40` a dynamic tool is a function tool on the wire — `parity/core-audit.mjs` (testToolRuns)
- `ai/src/generate-text/stream-language-model-call.ts:823` `dynamic`, `title` and metadata on streamed inputs — `parity/agent-parts.mjs` (testAgentParts); `parity/tool-execution.mjs` (testExecution, UI frames)
- `@ai-sdk/provider-utils/src/types/tool.ts:67` `deferLoading` — `parity/core-audit.mjs` (testSearchRuns)
- `@ai-sdk/provider-utils/src/types/tool.ts:89` `title`: missing, empty, text; on calls and errors — `parity/core-audit.mjs` (testToolRuns); `parity/tool-execution.mjs` (testExecution)
- `@ai-sdk/provider-utils/src/types/tool.ts:96` `providerOptions` on the wire of each provider — `parity/tool-wire.mjs` (testToolWire)
- `@ai-sdk/provider-utils/src/types/tool.ts:107` `metadata`: missing, `{}`, values; on calls, results and errors — `parity/core-audit.mjs` (testToolRuns); `parity/tool-execution.mjs` (testExecution)
- `@ai-sdk/provider-utils/src/types/tool.ts:116` `inputSchema` on the wire — `parity/core-audit.mjs` (testToolRuns); `parity/tool-wire.mjs` (testToolWire)
- `@ai-sdk/provider-utils/src/types/tool.ts:116` input that the schema refuses: error, next request, no callback, no execution — `parity/core-audit.mjs` (testToolRuns); `parity/tool-execution.mjs` (testExecution)
- `@ai-sdk/provider-utils/src/types/tool.ts:116` empty arguments count as `{}`; broken JSON — `parity/core-audit.mjs` (testToolRuns); `parity/tool-execution.mjs` (testExecution)
- `@ai-sdk/provider-utils/src/types/tool.ts:123` `contextSchema`: valid, invalid, normalised; each callback gets the result — `parity/agent-context.mjs` (testAgentContext)
- `@ai-sdk/provider-utils/src/types/tool.ts:130` `needsApproval` true and false — `parity/core-audit.mjs` (testToolRuns); `parity/approval.mjs`
- `@ai-sdk/provider-utils/src/types/tool.ts:130` `needsApproval` callback: input, ID, context; order before execution — `parity/core-audit.mjs` (testToolRuns); `parity/agent-context.mjs` (testAgentContext)
- `@ai-sdk/provider-utils/src/types/tool.ts:141` `onInputStart`: buffered and streamed, ID, context — `parity/core-audit.mjs` (testToolRuns); `parity/tool-inputs.mjs` (testToolInputs)
- `@ai-sdk/provider-utils/src/types/tool.ts:149` `onInputDelta`: streamed only, one or several deltas — `parity/core-audit.mjs` (testToolRuns); `parity/tool-inputs.mjs` (testToolInputs)
- `@ai-sdk/provider-utils/src/types/tool.ts:159` `onInputAvailable`: not for invalid input; before approval and execution — `parity/core-audit.mjs` (testToolRuns); `parity/tool-inputs.mjs` (testToolInputs)
- `@ai-sdk/provider-utils/src/types/tool.ts:141` an input callback that fails ends the run at that point — `parity/core-audit.mjs` (testToolRuns)
- `@ai-sdk/provider-utils/src/types/tool.ts:172` `toModelOutput`: ID, input, output; each output type — `parity/core-audit.mjs` (testToolRuns); `parity/tool-execution.mjs` (testExecution)
- `@ai-sdk/provider-utils/src/types/tool.ts:172` `toModelOutput` runs after the last tool of the step, in the order of the results; not for errors — `parity/core-audit.mjs` (testToolRuns)
- `@ai-sdk/provider-utils/src/types/tool.ts:172` `toModelOutput` that fails ends the run before the next request — `parity/core-audit.mjs` (testToolRuns)
- `ai/src/prompt/create-tool-model-output.ts:27` default output: text for text, JSON for everything else; error output — `parity/core-audit.mjs` (testToolRuns); `parity/tool-execution.mjs` (testExecution)
- `@ai-sdk/provider-utils/src/types/execute-tool.ts:45` `execute` that returns a value; ID, input, context — `parity/core-audit.mjs` (testToolRuns); `parity/tool-execution.mjs` (testExecution)
- `@ai-sdk/provider-utils/src/types/execute-tool.ts:37` `execute` that yields: preliminary results — `parity/core-audit.mjs` (testRepeatedCalls, UI frames); `parity/tool-execution.mjs` (testExecution, several at once); `parity/background.mjs` (testBackground, in the background); last value, no value — `parity/core-audit.mjs` (testToolRuns)
- `ai/src/generate-text/execute-tool-call.ts:162` `execute` that fails with any JSON value: tool error, the run goes on — `parity/core-audit.mjs` (testToolRuns); `parity/tool-execution.mjs` (testExecution)
- `ai/src/generate-text/execute-tool-call.ts:89` no `execute`: the run ends with the call — `parity/core-audit.mjs` (testToolRuns)
- `ai/src/generate-text/execute-tool-call.ts:101` messages of the execution — `parity/agent-context.mjs` (testAgentContext)
- `@ai-sdk/provider-utils/src/types/tool.ts:212` `description`: missing, empty, text — `parity/core-audit.mjs` (testToolRuns)
- `@ai-sdk/provider-utils/src/types/tool.ts:212` `description` callback with and without context — `parity/core-audit.mjs` (testToolRuns); `parity/core-audit.mjs` (testSearchRuns)
- `@ai-sdk/provider-utils/src/types/tool.ts:226` `strict`: missing, true, false — `parity/core-audit.mjs` (testToolRuns); `parity/tool-wire.mjs` (testToolWire)
- `@ai-sdk/provider-utils/src/types/tool.ts:232` `inputExamples`: missing, empty, values — `parity/tool-wire.mjs` (testToolWire, testExamples)
- `ai/src/util/get-own.ts` tools with the names of inherited properties, and index-like names — `parity/core-audit.mjs` (testToolRuns); `parity/core-audit.mjs` (testSearchRuns)
- `@ai-sdk/provider-utils/src/types/tool.ts:30` `outputSchema` — none. Reason: no code in a text run reads it; `ToolSearch` and UI validation compare their use
- `@ai-sdk/provider-utils/src/types/tool.ts:212` `experimental_sandbox` in callbacks — none. Reason: form of the API: the SDK only passes the object to the application's callbacks. In Blood these callbacks are the application's own layer, which can hold its sandbox
- `@ai-sdk/provider-utils/src/types/tool.ts:82` `replay` — none. Reason: no code in `ai` or the audited providers reads it
- `@ai-sdk/provider-utils/src/types/tool.ts:141` `abortSignal` in callbacks — `parity/core-audit.mjs` (testToolAborts: abort before, in and after `execute`, in a progress generator, in the approval, input, refine, repair and `toModelOutput` callbacks; one or more tools; with and without a limit; buffered and streamed). Form: a callback reads `Middleware.cancelled` in place of a signal object
- `ai/src/generate-text/execute-tools.ts:1` calls that share an ID, in one step and in several, with approvals — `parity/core-audit.mjs` (testRepeatedCalls)
- `ai/src/ui-message-stream/to-ui-message-chunk.ts:222` title, metadata and `dynamic` of the first live frame — `parity/core-audit.mjs` (testRepeatedCalls, UI frames)
- `@ai-sdk/provider-utils/src/types/tool.ts:116` an input that repeats a key — none. Reason: stricter safety check: Blood refuses the input, the SDK takes the last value
- `@ai-sdk/provider-utils/src/types/tool.ts:116` a JSON schema without a validator — none. Reason: stricter safety check: Blood always checks the input, the SDK accepts everything
- `@ai-sdk/provider-utils/src/types/tool.ts:116` Zod and standard schemas, transforms — none. Reason: language: the host resolves these; `Tools.refine_input` changes an input
- `@ai-sdk/provider-utils/src/types/tool.ts:186` results that JSON cannot carry (`Date`, `Map`, functions, classes) — none. Reason: language
- `@ai-sdk/provider-utils/src/types/tool.ts:212` a description callback of a tool with the name of an inherited property, without a context — none. Reason: JavaScript artefact: `prepare-tools.ts` reads `toolsContext[name]` without an own-property check, so the callback gets the inherited function
- `ai/src/generate-text/to-response-messages.ts:30` conversion order of the outputs of background calls — `parity/background.mjs` (mapped)
- `ai/src/generate-text/generate-text.ts:1619` a deferred provider tool that its live result loads — `parity/core-audit.mjs` (testLoadedTools)
- `ai/src/generate-text/generate-text.ts:1639` saved results that the Gemini request moves into their own turn — `parity/core-audit.mjs` (testLoadedTools)
