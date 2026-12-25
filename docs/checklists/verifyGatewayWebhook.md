# verifyGatewayWebhook

Verdict: VERIFIED. Every item that Blood can express has a comparison. The differences are listed at the end.
SDK source: `@ai-sdk/gateway/src/gateway-webhook.ts` (H). Blood: `verify_gateway_webhook` in webhook.blood.
Tags: [match] a comparison fails if Blood differs. [language] JavaScript only. [stricter] Blood refuses more.
W = parity/webhook.mjs testWebhook, SCG = parity/scope-gaps.mjs testWebhooks, GG = parity/gateway-gaps.mjs group4WebhookCases,
AJ = parity/account-jobs.mjs webhookCases (new), AC = parity/account-jobs.mjs webhookClockCases (new). AJ and AC run in parity/service-gaps.mjs.

## Options
- H:138 request: signature header, content-length, body, used body. [match] W, SCG, GG, AJ. In Blood they are fields of `GatewayWebhook`.
- H:139 secret as UTF-8. [match] W (a secret outside ASCII).
- H:140 maxAgeSeconds, default 300. [match] W, SCG, AC (default, 0, 1, 300 and the largest integer).
- H:141 maxBodyBytes, default 65536. [match] W, SCG, and the size in the message of the default limit.
- H:144-151 maxAgeSeconds that is negative, NaN or no number. [language] none: the field is a u64.
- H:155-162 maxBodyBytes 0: InvalidArgumentError, name and message. [match] AJ. Blood had the wrong name before.
- H:155-162 maxBodyBytes that is negative, NaN, infinite or a fraction. [language] none: the field is a u64.

## Order of the checks
- maxBodyBytes (H:154), secret (H:165), missing header (H:172), header format (H:181), declared length (H:183), used body (H:313), real length (H:336), signature (H:203), time (H:210), UTF-8 (H:219), JSON (H:230). [match] W, SCG and AJ have inputs with two failures; the first one is reported.

## Header
- H:173 no header, an empty header, spaces only: 401. [match] AJ (no header), W, SCG.
- H:251-259 parts without a name or without "=". [match] W, SCG, GG.
- H:252, H:261, H:262 JavaScript trim, also of U+00A0. [match] GG.
- H:265 two timestamps, signs, fractions, no digits. [match] W, SCG, GG.
- H:272 a timestamp above 2^53-1. [match] W, SCG.
- H:278 the signed text has the timestamp as it was written ("000"). [match] W, SCG, GG.
- H:281 a v1 value that is not 64 hexadecimal digits is skipped, capitals are accepted. [match] W, SCG, GG.
- Unknown names are skipped, names are case sensitive. [match] SCG, GG.
- H:287 no timestamp or no digest. [match] W, SCG, GG.

## Body
- H:186 content-length with digits only counts, after trim; other text is skipped. [match] SCG.
- H:187 declared length above the limit: 413. [match] W, SCG.
- H:313 used body: 400. [match] W, SCG.
- H:320 no body is an empty body. [match] AJ.
- H:336 real length above the limit: 413, at the limit: accepted. [match] W, SCG.
- H:329 the body arrives in parts. [language] none: Blood gets the complete bytes. The host must enforce the limit while it reads.
- H:339 the reader is cancelled. [language] none.

## Signature, time and JSON
- H:394 HMAC-SHA256 of timestamp, "." and body. [match] every case.
- H:399 one valid digest of several is enough. [match] W, SCG, GG.
- H:210 a signature from the future. [match] W, SCG.
- H:210 a signature from the past, and times between two seconds, on both sides of the limit. [match] AC. No case covered this before.
- H:219 bytes that are not UTF-8: 400. [match] W, SCG.
- H:219 one byte order mark is removed. [match] W, SCG.
- H:231 text that is not JSON: 400. [match] W, SCG, AJ.
- H:231 `__proto__` and `constructor.prototype` at each depth. [match] W, SCG, AJ. A repeated `constructor` name was wrong before.
- H:239 the parsed value is returned without a check of its type. [match] W, SCG.
- H:226, H:235 cause of the UTF-8 and JSON errors. [match] SCG, GG, AJ (new).

## Differences that remain
- H:210 the SDK reads the time in whole milliseconds, Blood in nanoseconds. [stricter] none: Blood refuses a past signature up to one millisecond earlier, exactly at the limit. For a signature from the future, Blood accepts it up to one millisecond earlier. The test clock has whole milliseconds.
- H:159 the SDK error has no status. The Blood struct has status 400. The comparison leaves this field out.
- `1e400` and `-0.0` keep their text in Blood; JSON.stringify writes null and 0. A lone surrogate becomes U+FFFD. [language] none.
- H:377 Web Crypto is missing: 500. [language] none.
