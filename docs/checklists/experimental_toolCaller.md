# experimental_toolCaller

Verdict: VERIFIED. The differences are listed at the end.
SDK source: P = @ai-sdk/provider-utils/src/types/tool-caller.ts, C = ai/src/generate-text/tool-caller-configuration.ts, and its use in generate-text.ts:1110-1136 and stream-text.ts:2620-2645.
Blood: `ToolCaller`, `ToolRoutes`, `ToolRoute` in tool_caller.blood (not changed by this audit).
Tags: [match] a comparison fails if Blood differs. [language] JavaScript only. [stricter] Blood refuses more. [missing] Blood does not have it.
CR = parity/service-gaps.mjs callerRunCases (new: runs of up to five steps with generateText and streamText in which the caller executes its tools). GC = parity/gateway-gaps.mjs callerCases, CA = parity/caller.mjs, DI = parity/discovery.mjs, TR = parity/wire-gaps.mjs testToolRoutes.

- P: a definition of type `local` or `provider`; it is not sent to the provider. [match] CR (request bodies), GC.
- C:41 a route for a tool that does not exist: InvalidArgumentError `unknown tool "x".`, before the prompt; generate, stream and agent. [match] TR.
- C:50 callers `[]` hide the tool. `undefined` callers are the same as no route. [match] GC, CA; undefined is absent in JSON.
- C:72 no tools or no routes: nothing changes. [match] CR (`{}`), TR.
- C:103 AI_SDK_DIRECT_TOOL_CALL keeps the tool visible. [match] CR, GC, CA.
- C:109 an unknown or inactive caller is ignored. [match] GC (`missing`), CR (`active`).
- C:114 a provider caller changes the provider options, once for each name in the list, and keeps the tool visible. [match] GC (`count`).
- C:121 a local caller gets the tool as it is at that moment: with the options of an earlier provider caller, without those of a later one. [match] GC, CR (`targets`).
- C:141-150 `bind` runs for each local caller in each step, also with no tools, and its tool runs the call. [match] GC, CR.
- C:153 without prepareModelMessage the bound tool is sent. With it, the first tool stays and the message is added. With no text, nothing is added. [match] CR (`announce` undefined, text, nothing), GC, CA.
- C:166-187 the message comes after the last message of each step, only when the latest user text and the earlier messages differ; it does not stay in the history. [match] CR (`twice`, prompt `sees hidden`), GC (`history`).
- a call of a tool that is hidden from the model still runs, as it is an execution tool. A call of an inactive tool is a NoSuchToolError. [match] CR (`direct`, `active`).
- an error in the caller becomes a tool error, and the run goes on. [match] CR (`refused`).
- order with tool search, toolOrder and activeTools. [match] DI.

## Proof by a broken Blood
Each of these was broken in a private copy, and the comparison above failed at that field: tools of a caller, message only once, provider options of an earlier caller, visibility, nothing to announce.

## Differences that remain
- The definition is not a property of the tool. The caller gives `ToolRoutes.definitions` with the name of the tool, so that a callback never comes near a request. [language]
- `bind` returns a tool, and `Tools.execute_bound` runs it with the tools that it may use. The SDK puts the function in the tool. [language]
- With parallel tools, JavaScript decides the order of two tools that end in the same tick. CR lets the tools of a step take turns.
- A provider that repeats a tool call ID in a later step: Blood refuses the reply (`tool call id`), the SDK accepts it. [stricter]
