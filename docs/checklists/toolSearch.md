# toolSearch

Verdict: VERIFIED. What has no comparison comes from the language, the form of the API or a stricter check.
SDK `ai@7.1.20`. 35 items: 31 compared, 4 without a comparison for the reason given, 0 open.
Paths are below `bridge/node_modules/`; comparisons run the SDK function and the Blood runner on the same input.

1,500 seeded runs of up to four steps, buffered and streamed, half of them with a saved history.

- `ai/src/tool-search/tool-search.ts:27` option `maxResults`: default 5, other limits — `parity/core-audit.mjs` (testSearchRuns); `parity/scope-gaps.mjs` (search); `parity/gateway-gaps.mjs` (searchReference)
- `ai/src/tool-search/tool-search.ts:44` `maxResults` that is no positive safe integer: `AI_InvalidArgumentError` with its fields — `parity/scope-gaps.mjs` (search); `parity/gateway-gaps.mjs` (searchReference)
- `ai/src/tool-search/tool-search.ts:26` option `search`: gets the query and the eligible tools — `parity/core-audit.mjs` (testSearchRuns); `parity/tool-execution.mjs` (mixedCalls)
- `ai/src/tool-search/tool-search.ts:54` description for each limit, with and without `search` — `parity/core-audit.mjs` (testSearchRuns); `parity/scope-gaps.mjs` (search); `parity/gateway-gaps.mjs` (searchReference)
- `ai/src/tool-search/tool-search.ts:55` input schema — `parity/core-audit.mjs` (testSearchRuns); `parity/scope-gaps.mjs` (search); `parity/gateway-gaps.mjs` (searchReference)
- `ai/src/tool-search/tool-search.ts:61` output schema — `parity/scope-gaps.mjs` (search); `parity/gateway-gaps.mjs` (searchReference)
- `ai/src/tool-search/tool-search.ts:80` direct call of the unbound `execute` — none. Reason: form of the API: a Blood search has no `execute`
- `ai/src/tool-search/tool-search.ts:85` `type` is `function`: its results are not dynamic — `parity/core-audit.mjs` (testSearchRuns)
- `ai/src/tool-search/prepare-tool-search.ts:40` no deferred tool and no search: tools unchanged — `parity/core-audit.mjs` (testToolRuns)
- `ai/src/tool-search/prepare-tool-search.ts:57` a deferred tool with a caller that cannot announce it: error — `parity/discovery.mjs` (testDiscovery)
- `ai/src/tool-search/prepare-tool-search.ts:59` a search that is deferred itself: error — none. Reason: form of the API: a Blood search has no `deferLoading`
- `ai/src/tool-search/prepare-tool-search.ts:73` no active tools — `parity/core-audit.mjs` (testSearchRuns) (activeTools)
- `ai/src/tool-search/prepare-tool-search.ts:79` a tool stays loaded in every later step — `parity/core-audit.mjs` (testSearchRuns)
- `ai/src/tool-search/prepare-tool-search.ts:87` deferred tools are hidden until they are found; order of the tools in the request — `parity/core-audit.mjs` (testSearchRuns)
- `ai/src/tool-search/prepare-tool-search.ts:93` callers limit the candidates of a search — `parity/discovery.mjs` (testDiscovery)
- `ai/src/tool-search/prepare-tool-search.ts:97` candidates: active and deferred only, never another search — `parity/core-audit.mjs` (testSearchRuns)
- `ai/src/tool-search/prepare-tool-search.ts:107` descriptions: missing, empty, text, callback with and without context — `parity/core-audit.mjs` (testSearchRuns)
- `ai/src/tool-search/prepare-tool-search.ts:118` a match has a `description` only if the tool has one — `parity/core-audit.mjs` (testSearchRuns)
- `ai/src/tool-search/prepare-tool-search.ts:125` query: words, camel case, digits, scripts, repeated words, empty — `parity/core-audit.mjs` (testSearchRuns); `parity/scope-gaps.mjs` (search); `parity/gateway-gaps.mjs` (searchReference)
- `ai/src/tool-search/prepare-tool-search.ts:127` custom ranking gets copies in the order of the tools — `parity/core-audit.mjs` (testSearchRuns); `parity/tool-execution.mjs` (mixedCalls)
- `ai/src/tool-search/prepare-tool-search.ts:127` custom ranking that fails: tool error, the run goes on — `parity/core-audit.mjs` (testSearchRuns); `parity/tool-execution.mjs` (mixedCalls)
- `ai/src/tool-search/prepare-tool-search.ts:133` score: 2 for the name, 1 for the description, for each word once — `parity/core-audit.mjs` (testSearchRuns); `parity/scope-gaps.mjs` (search); `parity/gateway-gaps.mjs` (searchReference)
- `ai/src/tool-search/prepare-tool-search.ts:144` no score, no match; equal scores keep the order of the tools — `parity/core-audit.mjs` (testSearchRuns); `parity/scope-gaps.mjs` (search); `parity/gateway-gaps.mjs` (searchReference)
- `ai/src/tool-search/prepare-tool-search.ts:147` unknown and repeated names go before the limit applies — `parity/core-audit.mjs` (testSearchRuns); `parity/tool-execution.mjs` (mixedCalls)
- `ai/src/tool-search/prepare-tool-search.ts:155` a match loads its tool for the next step, not for the same step — `parity/core-audit.mjs` (testSearchRuns)
- `ai/src/tool-search/prepare-tool-search.ts:158` result `{tools}` in the step and in the next request — `parity/core-audit.mjs` (testSearchRuns)
- `ai/src/tool-search/prepare-tool-search.ts:179` saved history: calls and results in any order, IDs that repeat — `parity/core-audit.mjs` (testSearchRuns) (order); native test "results inside assistant messages load deferred tools"
- `ai/src/tool-search/prepare-tool-search.ts:186` a successful direct call loads its tool; error and denied results do not — `parity/core-audit.mjs` (testSearchRuns); `parity/discovery.mjs` (testDiscovery)
- `ai/src/tool-search/prepare-tool-search.ts:194` a saved search result loads its tools; broken entries are skipped — `parity/core-audit.mjs` (testSearchRuns); `parity/discovery.mjs` (testDiscovery)
- `ai/src/tool-search/prepare-tool-search.ts:191` results in assistant messages count too — `parity/core-audit.mjs` (testSearchRuns)
- `ai/src/tool-search/prepare-tool-search.ts:208` only deferred tools are added — `parity/core-audit.mjs` (testSearchRuns)
- `ai/src/tool-search/prepare-tool-search.ts:215` query that is missing, a number, `null`; arguments that are no JSON — `parity/core-audit.mjs` (testSearchRuns); `parity/tool-execution.mjs` (mixedCalls)
- `ai/src/generate-text/parse-tool-call.ts:243` a call of a hidden tool: `AI_NoSuchToolError` with the available tools in order — `parity/core-audit.mjs` (testSearchRuns)
- `ai/src/tool-search/prepare-tool-search.ts:114` `experimental_sandbox` for description callbacks — none. Reason: form of the API: the SDK only passes the object to the application's callbacks. In Blood these callbacks are the application's own layer, which can hold its sandbox
- `ai/src/tool-search/prepare-tool-search.ts:87` a search that is declared before, between or after other tools: order in the request and in the error text — `parity/core-audit.mjs` (testSearchRuns, random positions); Blood: `ToolSearch.before`
- `ai/src/tool-search/prepare-tool-search.ts:80` a streamed search with tool callers — `parity/discovery.mjs` (every case also with `stream: true`)
- `ai/src/tool-search/tool-search.ts:80` an abort in a run with a search — `parity/core-audit.mjs` (testToolAborts, `search` tools)
