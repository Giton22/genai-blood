# Experimental_Agent

Verdict: VERIFIED. What has no comparison comes from the language or the form of the API.

SDK `ai@7.1.20`. 23 items: 17 compared, 6 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.
`Experimental_Agent` is the older name of [ToolLoopAgent](ToolLoopAgent.md): `ai/src/agent/index.ts` exports the same class.

- `ai/src/agent/tool-loop-agent.ts:50` `version`, `id`, `settings`, `tools`: read back what the constructor got — none. Reason: language: `Agent` is a public struct whose fields the application reads
- `ai/src/agent/tool-loop-agent.ts:120` `callOptionsSchema`: the parsed value goes on, a refused value ends the call with `AI_TypeValidationError` and the field `options`, no options skip the schema — `parity/agent-loop.mjs` (testAgentCalls)
- `ai/src/agent/tool-loop-agent.ts:151` no `stopWhen`: a limit of 20 steps with its warning, only if the loop could go on; own limits, own conditions and those of `prepareCall` do not warn — `parity/agent-loop.mjs` (testAgentLimits)
- `ai/src/agent/tool-loop-agent.ts:156` `prepareCall` gets the options, prompt, messages, instructions and settings — `parity/agent-loop.mjs` (testAgentCalls, `echo`)
- `ai/src/agent/tool-loop-agent.ts:156` `prepareCall` changes the instructions, prompt, messages, settings, headers, stop conditions, runtime context and `allowSystemInMessages` — `parity/agent-loop.mjs` (testAgentCalls)
- `ai/src/agent/tool-loop-agent.ts:156` `prepareCall` throws — `parity/ui-agent-call.mjs` (callCases); `agent_call_tests.blood`
- `ai/src/agent/tool-loop-agent.ts:156` `prepareCall` returns nothing — none. Reason: language: the Blood function always returns a call; returning its argument is the same
- `ai/src/agent/tool-loop-agent.ts:207` the suffix `ai-sdk-agent/tool-loop` of the user agent, after headers of `prepareCall` — `parity/call-settings.mjs` (agent rows); `parity/agent-loop.mjs` (testAgentCalls)
- `ai/src/agent/tool-loop-agent.ts:219` `experimental_sandbox` — none. Reason: host: the SDK passes this object to tools and `prepareCall`; Blood's tools and hooks run in the application, which holds it
- `ai/src/agent/tool-loop-agent.ts:220` `experimental_steering` — `parity/ui-agent-call.mjs` (steeringCases); [steering checklist](experimental_createSteering.md)
- `ai/src/agent/tool-loop-agent.ts:243` `timeout`: the call goes before `prepareCall`, and that before the settings; total and step limits, their reasons and the steps done so far — `parity/agent-loop.mjs` (testAgentTimeouts)
- `ai/src/agent/tool-loop-agent.ts:246` callbacks: order, events and results of a run with the agent's settings — `parity/agent-loop.mjs` (testAgentCalls: every callback of the `generateText` comparison)
- `ai/src/agent/tool-loop-agent.ts:246` `mergeCallbacks`: callbacks of the settings before those of the call, and the `experimental_` and `onFinish` names — none. Reason: host: Blood has one `Middleware` per run; a layer that wraps another calls both
- `ai/src/agent/tool-loop-agent.ts:286` `onError` of `generate` — none. Reason: language: the call fails with the same error, and the caller handles it
- `ai/src/agent/default-stop-condition.ts:14` text, provider and model of the warning, also after `prepareStep` changed the model — `parity/agent-loop.mjs` (testAgentLimits, testAgentCalls)
- `ai/src/agent/default-stop-condition.ts:53` the warning goes to `onWarning` — `Middleware.on_run_event(.Warning)`, `parity/agent-loop.mjs` (testAgentLimits)
- `ai/src/agent/tool-loop-agent-settings.ts:75` every setting that `generateText` has too: compared through the agent with the random settings, tools and callbacks of that comparison — `parity/agent-loop.mjs` (testAgentCalls); the lines are in [generateText](generateText.md)
- `ai/src/agent/tool-loop-agent-settings.ts:85` `allowSystemInMessages` of the settings and of `prepareCall` — `parity/agent-loop.mjs` (testAgentCalls)
- `ai/src/agent/tool-loop-agent-settings.ts:85` a step that replaces messages while the prompt holds system messages — none. Reason: Blood's step history leaves leading system messages in `Options.system_blocks`, where `Middleware.prepare` replaces them
- `ai/src/agent/tool-loop-agent.ts:292` `stream`: call options, `prepareCall`, callbacks, parts and results with the random runs of the `streamText` comparison — `parity/agent-loop.mjs` (testAgentStreams)
- `ai/src/agent/tool-loop-agent.ts:292` `stream`: the default limit and its warning — `parity/agent-loop.mjs` (testAgentStreamLimits)
- `ai/src/agent/tool-loop-agent.ts:314` `abortSignal`, and `onAbort` and `onError` of the settings — `parity/agent-loop.mjs` (testAgentStreamAborts, testAgentStreams)
- `ai/src/agent/tool-loop-agent.ts:314` `timeout` of the call, of `prepareCall` and of the settings, also between chunks — `parity/agent-loop.mjs` (testAgentStreamTimeouts)
