# experimental_connectRealtime

Verdict: VERIFIED for every model of the SDK packages. One item has no Blood form: the health check answer of a custom model (N:195), which no model of the packages defines.
SDK source: N = ai/src/realtime/connect-realtime.ts, and the OpenAI and normalized codecs.
Blood: `connect_realtime`, `RealtimeConnection` in realtime_connection.blood.
Tags: [match] a comparison fails if Blood differs. [language] JavaScript only. [stricter] Blood refuses more. [missing] Blood does not have it.
CN = parity/service-gaps.mjs connectCases: the real function with a scripted WebSocket. It compares the address, the headers, the frames, the order of opens and closes, every event and every error text. NT = realtime_tests.blood.

- N:90-100 a model that has no server WebSocket. [language] none: a RealtimeSession always has one.
- N:173 sessionConfig false sends nothing; absent sends the start event with {}. [match] CN.
- the start event is session-update or session-start. [match] CN (`capabilities`).
- N:183 a failure to encode the first event ends the connection; the refused fields of a transcription session, also as null. [match] CN.
- N:207 failed to connect, N:219 closed before opening, N:224 abort before and during opening. [match] CN.
- N:189 invalid JSON. [match] CN.
- N:216 an unexpected close with code and reason; after a close by the client every code is a normal end. [match] CN.
- N:133, N:237 send before open and after the end: `Realtime connection is not open`. [match] CN.
- N:240-262 close: once; `session-close` first when the model has it; `Realtime connection close timed out`. [match] CN.
- N:286-330 events: a failure comes after the events that arrived before it; events after the end; the iterator that returns early closes the socket. [match] CN.
- N:311 `events can only be iterated once`. [language] `next` is a method, so there is one reader.
- N:195 health checks: no model of the SDK packages sets one. [missing] none.
- user agent of the opening request names the runtime. [language]
- WebRTC: out of scope.
