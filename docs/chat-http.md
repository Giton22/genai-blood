# Chat HTTP requests in Blood

This guide covers chat clients over HTTP. For an agent in the same process, use [DirectChatTransport](advanced.md#direct-chat-with-an-in-process-agent). For a WebSocket, [WebSocketChatClient](../http/websocket_client.blood) handles frames, resume, aborts and close codes over a socket that you supply.

Use `HttpChatTransport.stream_chat` for incremental UI events. A host supplies `ChatHooks`, `ChatFetch` and `ChatListener`. The built-in buffered adapter uses the existing `Transport` service. Here is a listener that prints decoded chunks as JSON lines.

```blood
namespace app

priv layer PrintChunks: genai.ChatListener needs { std.sys.Stdio } {
    fn on_chunk(chunk: std.json.Value) fails { genai.Error } {
        std.sys.Stdio.write_out("${chunk.encode()}\n") catch { _ => fail .ConsumerFailed }
    }
}

pub fn send(client: genai.HttpChatTransport, chat: genai.ChatRequest)
    needs { genai.Transport, std.sys.Stdio } fails { genai.Error, genai.SDKError }
{
    provide { genai.DefaultChatHooks, PrintChunks, genai.BufferedChatFetch } {
        let _ = client.stream_chat(chat)?
    }
}
```

Pass `.Reconnect` as the second argument to `stream_chat` to issue a GET. A return value of `false` means the server reported no active stream with HTTP 204.

## Request hooks

The client resolves body, headers and credentials on each call, then passes a JSON context to `ChatHooks.prepare`. The context contains the API URL, chat ID, merged body and lowercased headers, along with any credentials mode and request metadata. A send also includes the messages, trigger and optional message ID. A hook returns `ChatOverrides`. Replacement headers or body fields take the place of the complete corresponding object. A replacement reconnect URL is used as supplied. Without one, the client escapes the chat ID and appends the stream path before any query or fragment.

Use `client.fetch_plan(chat, operation)?` to inspect the prepared request in a test. Treat the plan and hook context as sensitive. HTTP failures include the selected URL, status and response body. The library omits request body values from those errors.

## Streaming transport

A custom `ChatFetch.fetch` reads `exchange.plan`, calls `exchange.begin(status, present, error_body)?`, then calls `exchange.feed(bytes)?` for each response read. Stop on a false return from `begin` or any failure. A normal return from `fetch` closes the decoder. Implement `ChatListener.cancelled` to stop between reads or events. A host doing blocking I/O must handle cancellation of that I/O itself.

Browser credentials are a host responsibility. The buffered adapter accepts omitted credentials or `"omit"`. A host adapter can implement `"include"` and `"same-origin"`. See [chat decoding](text-middleware.md#http-chat-responses) for standalone byte processing.

## Restoring a chat

Use `ChatState.disconnect()` when an active response loses its network connection. This preserves the reader, including active text and reasoning IDs. Use `stop()` for an intentional stop or normal EOF.

With the buffered `Transport` service, call `state.reconnect(client, request, fallback_id)?`. A 204 clears the saved reader and returns false. The HTTP data transport defaults to replay. Set `client.resume_stream_is_replay = false` for a server that only supplies the remaining events. Plain text transport uses continuation mode.

For host-managed streaming, wait until the server confirms the stream is active, then call `state.begin_resume(fallback_id, replay)?` and pass each UI chunk to `state.push(chunk)?`. Call `state.no_resume()?` if the server reports no active stream. Replays reset the reader on the first start event even if the message ID stays the same. A later change of ID begins a separate response. After process restart, history can restore unfinished tools. Active text and reasoning IDs require the original live reader.

## Streaming completions

Use `client.call_completion_api(prompt)?` with `CompletionObserver` and `CompletionFetch`. The built-in `BufferedCompletionFetch` uses `Transport`. For incremental reads, implement `CompletionFetch.fetch`, send the POST in `exchange.plan`, call `exchange.begin(status, present, error_body)?`, then call `exchange.feed(bytes)?` on each read. Return at EOF. Propagate errors to stop the request.

Bind an observer per request. It receives loading, error, controller and cumulative text updates. Its `current()` method should check whether this request still owns the UI. Replacing the current request leaves the previous request's finish and error callbacks active but suppresses its subsequent shared UI writes. Report cancellation through `aborted()` or `SDKError.abort()`. The caller controls cancellation of the underlying HTTP operation.

`CompletionResult` distinguishes a completed string, an abort, and an error reported to the observer. An error thrown by the error handler propagates after cleanup. The request keeps the prompt passed to the finish callback even if the body overrides the prompt sent to the server. The optional runtime argument supplies the runtime portion of the user agent and defaults to `genai-blood/0.1.0`. Use `HttpChatTransport.complete` for the older buffered string API.

## Client tool results

`ChatState.add_tool_approval_response(id, approved, reason)` records an answer to a pending request. It returns the matched message ID. A repeated answer or unknown approval returns `.None`. Use `add_tool_output(call_id, value)` or `add_tool_error(call_id, message)` to update the original tool part. These operations only update chat history. The host still controls authorization and execution.

Once the current request settles, `state.continue_chat(fallback_id)?` prepares a follow-up on the pending approval's message. For restored history it looks for the most recent assistant message with a response to an approval. Pass the message ID returned by a tool update as the optional second argument to explicitly continue that message. Supply the returned request to `state.send` or your streaming transport.

## Queued sends

Wrap a chat in [ChatQueue](../ui/chat/chat_queue.blood) to opt into queued sends. Existing `ChatState.submit` still rejects overlap. Supply user messages with an ID, role and parts, plus a fallback assistant ID. The optional `ChatRequestOptions` carries body, headers and request metadata.

Set `ChatQueue.concurrent` to send at once while a reply is live, as the SDK does without its queue. Call `start_resume` to ask the server for a running reply, and report its answer with `resume_found`, `resume_missing` or `resume_failed`. Then call `next_request` until it returns `None`: it gives the requests that waited for the answer. `can_resume` tells whether a lost reply is worth asking for. [ChatDraft](../ui/chat/chat_draft.blood) builds a message from text and files. `ChatCallbacks` receives tool calls and data parts. `ChatState.trust_messages` accepts messages with any role, so set it only for messages from your own code.

1. Call `queue.submit(message, response_id, options)?`. A returned `ChatDispatch` contains the next request and its generation. A missing dispatch means the message is waiting.
2. Pass each UI chunk to `queue.push(dispatch.generation, chunk)?`. Call `queue.finish(dispatch.generation, next_id)?` on normal EOF and send any returned dispatch. On failure call `queue.failed(dispatch.generation, error)?`.
3. To record a local tool update, call the tool method on `queue.state` and pass its returned message ID to `queue.after_tool(matched, next_id, options)?`. Set `queue.send_automatically_when = .Some(genai.complete_with_tool_calls)` to continue completed tools before sending queued user turns. Use `genai.complete_with_approval_responses` for approval decisions.

Inspect `queued_messages()`, call `remove_queued_message(id)` to drop a turn, or call `send_queued_message_now(id, next_id)?` to prioritize it. When replacing or stopping a request, cancel its HTTP operation in the host. The queue ignores late chunks, failures and finishes from the superseded generation. A stop, error or interrupted finish pauses delivery until the next user send. Edits and regeneration discard the queued history. The automatic-send predicate runs synchronously.
