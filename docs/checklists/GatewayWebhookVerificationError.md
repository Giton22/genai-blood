# GatewayWebhookVerificationError

Verdict: VERIFIED for every field that a caller can read.
SDK source: `@ai-sdk/gateway/src/errors/gateway-webhook-verification-error.ts` (E) and `errors/gateway-error.ts` (G). Blood: `GatewayWebhookError` in webhook.blood.
Tags: [match] a comparison fails if Blood differs. [language] JavaScript only. [missing] Blood has no such field.
SCG = parity/scope-gaps.mjs testWebhooks, GG = parity/gateway-gaps.mjs group4WebhookCases, AJ = parity/account-jobs.mjs webhookCases, W = parity/webhook.mjs testWebhook.

- E:14 name. [match] SCG, AJ.
- E:15 type. [match] SCG, AJ.
- E:18 message of each thrown error. [match] W, SCG, GG, AJ.
- E:18 default message "Webhook verification failed". [language] none: the SDK never throws it. Only a caller who constructs the error sees it. Blood requires a message.
- E:19 statusCode of each thrown error: 400, 401, 413. [match] W, SCG, GG, AJ. The default 401 is the default of the Blood struct too.
- E:26 isRetryable is always false. [match] SCG, AJ.
- E:20, G:33 cause of the UTF-8 and the JSON failure. [match] SCG, GG, AJ (new).
- G:34 generationId is undefined. [match] none is needed: the webhook class cannot set it (E:17-25).
- E:29 isInstance. [language] none: Blood matches the error type of `verify_gateway_webhook`. Each reference calls it.
