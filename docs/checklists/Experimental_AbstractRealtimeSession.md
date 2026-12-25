# Experimental_AbstractRealtimeSession

Verdict: VERIFIED. Every item has a comparison that passes. What remains is a function of the browser (audio, WebRTC) or a stricter check, and is listed at the end.
SDK source: R = ai/src/realtime/realtime-session.ts, K = realtime-command-tracker.ts, U = realtime-event-reducer.ts, I = realtime-session-state.ts, L = browser-realtime-live-websocket.ts, F = encode-realtime-frame.ts.
Blood: `RealtimeSession` in realtime.blood, realtime_messages.blood, realtime_state.blood, realtime_setup.blood (connections).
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

## Connections
RC = parity/service-gaps.mjs realtimeConnectionCases: 473 cases of the real class. `fetch`, the WebSocket and the transport of a provider are scripted. It compares the request of the setup, the URL and the subprotocols of the socket, the first frame, the state and the errors.
Blood: `connect_token` (service `RealtimeSetup`), `connect_relay`, `connect_provider`.
- R:142-149 a playback budget outside of continuous PCM. [language] The host plays the audio.
- R:150-173 which connection the call is, `connections` with the default client secret, `transports`, and `Realtime model does not support <connection>`. [match] RC: each connection with 6 lists of connections and 5 lists of transports.
- R:169-173 a provider transport that the model does not have. [match] RC (`unprovided`).
- R:180-190 a continuous session with a token needs a declared client secret; a model without a configuration for it. [match] RC (`conversation`, secret `none`).
- R:433-441 the setup request: POST, `{"sessionConfig": ...}`, without the field when there is no configuration. [match] RC (three configurations with each provider).
- R:443-444 `Failed to fetch realtime setup: <status>`. [match] RC (200, 201, 299, 300, 400, 401, 500, 503).
- R:445-450 `Invalid realtime setup response`: empty text, broken JSON, `__proto__`. [match] RC.
- validate-realtime-setup.ts: token, URL, expiresAt, tools, unknown fields. [match] RC (each field missing, of the wrong type, and at its limit).
- R:377-398 tools of the setup in a continuous session are refused. [match] RC.
- R:404-420 tools of the setup replace those of the configuration. [match] RC (`sessionConfig` with own tools).
- R:421-456 URL and protocols of the socket for a secret (OpenAI, xAI, Google, Gateway) and for a relay; first command `session-update` or `session-start` with the configuration. [match] RC.
- browser-realtime-transport.ts URL checks of the relay and of the token. [match] RC (addresses without host, with a fragment, with another scheme, with spaces).
- a socket that does not open, and one that closes before ready. [match] RC (`fails`, `closed`).
- R:333-349 a provider transport: connect with api and configuration, its events, its fatal errors, its problems, its end with and without a reason, rejected commands, close with and without confirmation, disposal. [match] RC, in four combinations of conversation and lifecycle.
- a session that failed keeps the status `error` when the caller closes it, until it connects again. [match] RC (72 cases). Blood said `disconnected` before.
- a new connection after each kind of end. [match] RC (`act: connect` after a failure).
- the text of a failed setup request. [language] It is that of the network of the host.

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
- api.session (R:174-178, R:350-364) is WebRTC of the browser: media tracks, SDP, `rtcDisconnectTimeoutMs`. [language]
- WebRTC: out of scope.

## Proof by a broken Blood
Each of these was broken in a private copy, and the comparison above failed at that field: startup timeout, mute state, unconfirmed end, close code, number of events, change of the audio format, number of transcripts, provider delegation, follow-up response, used ID, 512 commands, frame size, audio-delta.

Also for the connections: the status after an error, the secret of xAI, Google and the Gateway, the status of the setup request, the fields of setup tools, the fragment of an address, the default connection of a continuous session, setup tools of a continuous session, the cleanup limit, the text for a missing transport, `transports`, and the body without a configuration.

## Differences that remain
- A token that no subprotocol can carry (for example with a space) is refused with `Invalid WebSocket subprotocol`. A real WebSocket throws a SyntaxError at that place. [stricter]
- `stream`, `capture` and `prepare` of the microphone: browser. [language]
- setState: the host reads the fields after each `receive`. [language]
- IDs of messages and of mute commands count up. The SDK uses random IDs. [language]
