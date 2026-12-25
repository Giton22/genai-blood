# Experimental_AbstractRealtimeSession

Verdict: PARTIAL. Every item of the direct WebSocket session has a comparison. Missing: the connections through `api.token`, `api.session`, `api.websocket` and `api.provider` (R:142-190, R:321-458).
SDK source: R = ai/src/realtime/realtime-session.ts, K = realtime-command-tracker.ts, U = realtime-event-reducer.ts, I = realtime-session-state.ts, L = browser-realtime-live-websocket.ts, F = encode-realtime-frame.ts.
Blood: `RealtimeSession` in realtime.blood, realtime_messages.blood, realtime_state.blood.
Tags: [match] a comparison fails if Blood differs. [language] JavaScript only. [stricter] Blood refuses more. [missing] Blood does not have it.
RT = parity/service-gaps.mjs realtimeCases: a real subclass of the SDK class with a scripted WebSocket. After each step it compares the whole state, the frames, the errors of onError, the tool calls, and the text of a refusal. RE = parity/realtime.mjs (codec of OpenAI). NT = realtime_tests.blood.

## Life
- R:112-138 maxEvents at least 1. [match] RT (0). Startup timeout and playback budget are values of the host. [language]
- R:195-245 connecting, connected after `session-created`, `session-updated` or, with startup `session-start`, `session-started`. [match] RT.
- R:199 connect while active is refused. [match] RT.
- R:243 `Realtime session startup timed out`. [match] RT (`timeout`; the host ends the read).
- R:273, R:306-311 a close code that is not 1000, with and without reason and code; a close before ready. [match] RT.
- a reconnect keeps messages and events, and drops open calls and text parts. [match] RT.
- R:544-600 disconnect and close: with finalization `session-close` the server confirms; else at once. `unconfirmed` without an answer. Events that arrive meanwhile are read. [match] RT.
- invalid JSON ends the session with an error. [match] RT.

## Commands
- R:628-636 not before connected, not while closing. R:650 a second session-start. [match] RT.
- K:17 an ID that was used, K:21 more than 512 commands that wait, K:30 the last 4096 IDs. [match] RT (513 commands that wait, and one more after an answer); NT for the 4096 IDs.
- K:44-71 acknowledged, freed after a failed write, mute has an ID. [match] RT.
- F: 131072 bytes in one frame of a continuous session. [match] RT.
- R:637-646, R:666, R:726 what a continuous session refuses, with the text. [match] RT.
- L: audio formats of the first event, default 24000, and refused later changes. [match] RT.

## State
- U: messages, text and audio transcripts, input transcription at its place, tool parts with input states, bad arguments, errors, events limit. [match] RT.
- I: sessionId, delegationMode, usage, terminationReason, transcripts, delegations (once for each ID, limit), isInputMuted, finalization. [match] RT.
- R:966 provider delegation, R:971 audio-delta in a continuous session. [match] RT.

## Tools
- R:921 onToolCall with an output, with undefined, and with an exception. [match] RT (`answer_tools`).
- R:749 one response-create after the last output of a finished response, only while connected. [match] RT.
- `No handler provided for tool`. [language] cannot occur: `answer_tools` needs the service RealtimeTools.
- addToolOutput and the state of the part. [match] RT.

## Not ported
- Microphone and speaker (isCapturing, isPlaying, truncation at speech-started, resumePlayback, playback budget): browser functions. Always false in Blood, and not in the comparison. [language]
- api.token, api.session, api.websocket and api.provider: setup requests to the server of the page, relay and provider transports. A Blood host has the key and opens the socket. [missing]
- WebRTC: out of scope.

## Proof by a broken Blood
Each of these was broken in a private copy, and the comparison above failed at that field: startup timeout, mute state, unconfirmed end, close code, number of events, change of the audio format, number of transcripts, provider delegation, follow-up response, used ID, 512 commands, frame size, audio-delta.

## Differences that remain
- setState: the host reads the fields after each `receive`. [language]
- IDs of messages and of mute commands count up. The SDK uses random IDs. [language]
