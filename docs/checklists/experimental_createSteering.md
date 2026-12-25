# createSteering (exported as experimental_createSteering)

Verdict: VERIFIED. The differences are listed at the end.
SDK source: X = ai/src/generate-text/steering.ts, and its use in generate-text.ts and stream-text.ts.
Blood: `Steering` in steering.blood, `run_agent_steered`, `stream_agent_steered`, `Middleware.poll_steering`, `poll_interrupt`, `steer`, `steered`, `delivery`.
Tags: [match] a comparison fails if Blood differs. [language] JavaScript only. [stricter] Blood refuses more. [missing] Blood does not have it.
ST = parity/service-gaps.mjs steeringCases (every request, prepareStep, stream part, step and outcome, in order; generate and stream; four providers for interrupts). HE = heldCases. SM = parity/steering.mjs.

- X:172 steer: text or a user message with parts and provider options. [match] ST `contents`.
- X:203 queue: one message for each step that would end the run. X:263 not after an error, `length` or `content-filter`. [match] ST (`queued`, finish reasons).
- X:219 a repeated ID gets the first outcome; the message is dropped. [match] ST.
- X:231 a message after the end: not-delivered with the reason of the run. [match] ST `late`, for each reason.
- X:248 a message that is no user message: InvalidArgumentError. [language] the Blood type has only user messages; another role in `message` is refused as InvalidInput.
- X:273-281 the messages are taken before prepareStep, which sees them in `messages` and in `experimental_steeringMessages`. [match] ST (`added` rows, new `Middleware.steered`).
- X:310-331 delivered with stepNumber, or `removed-by-prepare-step`. Contents are compared without provider options. [match] ST `removeStep`.
- X:184, X:286-304 interrupt: it cancels the call before the first output, the step is made again with all messages; an interrupt during prepareStep; an interrupt of a queued message has no effect. [match] ST, chat, responses, anthropic, google.
- X:334-349 the end: `finished`, `stop-condition`, `waiting-for-tool-results`, `error`, `aborted`. [match] ST; the reasons for tools with and without execute and with approval, for limits 1, 2, 3 and 5 (new).
- a message that arrives in onStepEnd of the last step, also when the run waits for a tool result, has an outcome. [match] ST (new; Blood lost it, fixed).
- messages wait for tool results; no message comes between a call and its result. [match] ST `tool: 'run'` (new), HE for background tools.
- StepResult.experimental_steeringMessages. [match] ST `steps` (new); in Blood they are `SteeringOutcome.step` with the message.
- the stream part `steering-message` before the step starts again. [match] ST `parts`.
- X:415 a second run with the same object: InvalidArgumentError. [match] ST `reuse`.
- a caller abort wins over an interrupt. [match] ST `abort`.

## Proof by a broken Blood
Each of these was broken in a private copy, and the comparison above failed at that field: reason of a removed message, reason of a late message, message at the end of a step that waits for a tool, order when a step is made again, repeated ID, queue after length, interrupt.

## Differences that remain
- An ID is needed. The SDK makes `steer-…` with random characters when it is absent. [language]
- steer returns a promise. In Blood `outcomes()` and `Middleware.delivery` give the outcome. [language]
- Messages come from the polls of the host, because a run holds its thread. While a stream stops for an abort in prepare, Blood does not poll any more.
