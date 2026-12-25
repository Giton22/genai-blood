# gateway

Verdict: PARTIAL, because it is `createGateway()` and has the same missing items.

- gateway-provider.ts:955 `createGateway()` with no options: default URL, five minute model list. [match] parity/account-jobs.mjs accountCases and parity/service-gaps.mjs gatewayModelCases, the cases without options. In Blood it is `GatewaySettings {}`.
- gateway-provider.ts:990 AI_GATEWAY_API_KEY and the OIDC token of the environment. [host] none: Blood does not read the environment. The caller gives the key or `oidc_token`.
- One model list shared by the whole process. [host] none: the caller owns a GatewayModelCache.
- `ai` uses it as the default provider for a model that is only an ID. [missing] no comparison with a bare model ID.
- Everything else: see createGateway.md.
