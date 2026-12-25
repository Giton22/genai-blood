# pipeAgentUIStreamToResponse

Verdict: VERIFIED. Every line has a comparison or a reason that comes from the language, the host, a library or a stricter check.

SDK `ai@7.1.20`. 6 items: 5 compared, 1 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

- `ai/src/agent/pipe-agent-ui-stream-to-response.ts:82` options `headers`, `status`, `statusText`, `consumeSseStream` reach the response; `keepAliveMs` gives the first comment — `parity/ui-agent-call.mjs` (httpCases, sdkRun)
- `ai/src/agent/pipe-agent-ui-stream-to-response.ts:82` later keep-alive comments — none. Reason: host: the server owns the timer and writes the comment to the same sink
- `ai/src/agent/pipe-agent-ui-stream-to-response.ts:82` default headers and body — `parity/agent-ui-gaps.mjs` (testAgentUIGaps)
- `ai/src/agent/pipe-agent-ui-stream-to-response.ts:82` every option of createAgentUIStream — `parity/ui-stream-options.mjs` (streamOptionCases, sdkRun)
- `ai/src/agent/pipe-agent-ui-stream-to-response.ts:82` first frames without output, malformed tool calls, steering outcomes and transforms — `parity/ui-agent-call.mjs` (startCases, malformedCases, steeringCases, retoldCases, sdkRun)
- `ai/src/agent/pipe-agent-ui-stream-to-response.ts:82` transforms that change fields, tools, files, results, usage or the end of a step or run — `parity/ui-agent-call.mjs` (ruledCases, sdkRun)
