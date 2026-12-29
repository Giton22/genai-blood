"""A pretended service for whole runs. The first part of the path picks what it does, and it writes down every request."""
import http.server
import json
import threading
import time

CALL = {"tool_calls": [{"index": 0, "id": "call_1", "type": "function", "function": {"name": "look", "arguments": "{}"}}]}
DONE = "data: [DONE]\n\n"


def event(value, name=None):
    return (f"event: {name}\n" if name else "") + "data: " + json.dumps(value) + "\n\n"


def chat(delta, finish=None):
    return event({"id": "r", "created": 1, "model": "m", "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]})


def named(*events):
    return "".join(event(each, each["type"]) for each in events)


def think(first, body):
    if first:
        return chat({"role": "assistant", "reasoning_content": "PLAIN-THOUGHT"}) + chat(CALL) + chat({}, "tool_calls") + DONE
    return chat({"content": "done"}) + chat({}, "stop") + DONE


def router(first, body):
    if first:
        detail = {"type": "reasoning.encrypted", "data": "ROUTER-BLOB", "id": "rs1", "format": "anthropic-claude-v1", "index": 0}
        return chat({"reasoning": "PLAIN-THOUGHT", "reasoning_details": [detail]}) + chat(CALL) + chat({}, "tool_calls") + DONE
    return think(False, body)


def claude(first, body):
    start = {"type": "message_start", "message": {
        "id": "m", "type": "message", "role": "assistant", "model": "claude-opus-5-6", "content": [], "stop_reason": None,
        "usage": {"input_tokens": 10, "cache_read_input_tokens": 90, "cache_creation_input_tokens": 0, "output_tokens": 1}}}
    if first:
        blocks = [
            {"type": "content_block_start", "index": 0, "content_block": {"type": "thinking", "thinking": "", "signature": ""}},
            {"type": "content_block_delta", "index": 0, "delta": {"type": "thinking_delta", "thinking": "CLAUDE-THOUGHT"}},
            {"type": "content_block_delta", "index": 0, "delta": {"type": "signature_delta", "signature": "CLAUDE-SIGNATURE"}},
            {"type": "content_block_stop", "index": 0},
            {"type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "id": "toolu_1", "name": "look", "input": {}}},
            {"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": "{}"}},
            {"type": "content_block_stop", "index": 1}]
    else:
        blocks = [
            {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
            {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "done"}},
            {"type": "content_block_stop", "index": 0}]
    end = {"type": "message_delta", "delta": {"stop_reason": "tool_use" if first else "end_turn", "stop_sequence": None}, "usage": {"output_tokens": 5}}
    return named(start, *blocks, end, {"type": "message_stop"})


def responses(first, body):
    thought = {"type": "reasoning", "id": "rs_1", "summary": [], "encrypted_content": "OPENAI-BLOB"}
    call = {"type": "function_call", "id": "fc_1", "call_id": "call_1", "name": "look", "arguments": "{}", "status": "completed"}
    text = {"type": "message", "id": "msg_1", "role": "assistant", "status": "completed", "content": [{"type": "output_text", "text": "done", "annotations": []}]}
    items = [thought, call] if first else [text]
    reply = {"id": "resp", "object": "response", "created_at": 1, "model": "gpt-6.3-astra", "output": []}
    events = [{"type": "response.created", "response": dict(reply, status="in_progress")}]
    for index, item in enumerate(items):
        events.append({"type": "response.output_item.added", "output_index": index, "item": dict(item, **({"content": []} if item is text else {}))})
        if item is text:
            events.append({"type": "response.output_text.delta", "item_id": "msg_1", "output_index": index, "content_index": 0, "delta": "done"})
        events.append({"type": "response.output_item.done", "output_index": index, "item": item})
    usage = {"input_tokens": 100, "input_tokens_details": {"cached_tokens": 90}, "output_tokens": 5, "output_tokens_details": {"reasoning_tokens": 3}, "total_tokens": 105}
    events.append({"type": "response.completed", "response": dict(reply, status="completed", output=items, usage=usage)})
    return named(*(dict(each, sequence_number=index) for index, each in enumerate(events)))


def gemini(first, body):
    parts = [{"text": "GEMINI-THOUGHT", "thought": True}, {"functionCall": {"name": "look", "args": {}}, "thoughtSignature": "R0VNSU5J"}]
    return event({"candidates": [{"content": {"role": "model", "parts": parts if first else [{"text": "done"}]}, "finishReason": "STOP", "index": 0}],
                  "usageMetadata": {"promptTokenCount": 100, "cachedContentTokenCount": 90, "candidatesTokenCount": 5}})


def usage(first, body):
    out = chat({"content": "done"}) + chat({}, "stop")
    if '"include_usage":true' in body:
        out += event({"id": "r", "created": 1, "model": "m", "choices": [], "usage": {
            "prompt_tokens": 100, "completion_tokens": 5, "total_tokens": 105, "prompt_tokens_details": {"cached_tokens": 90}}})
    return out + DONE


ANSWERS = {
    "think": think, "router": router, "claude": claude, "responses": responses, "gemini": gemini, "usage": usage,
    "cut": lambda first, body: chat({"content": "half an ans"}),
    "length": lambda first, body: chat(CALL) + chat({}, "length") + DONE,
    "undone": lambda first, body: chat({"content": "all of it"}) + chat({}, "stop"),
    "open": lambda first, body: chat({"content": "all of it"}) + chat({}, "stop") + DONE,
    "silent": lambda first, body: chat({"content": "first"}),
    "big": lambda first, body: chat({"content": "done"}) + chat({}, "stop") + DONE,
    "whole": lambda first, body: json.dumps({"choices": [{"message": {"content": "done"}, "finish_reason": "stop"}]}),
}


class Service(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    seen = []
    lock = threading.Lock()

    def log_message(self, *_):
        pass

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("content-length") or 0)).decode()
        case = self.path.split("/")[1]
        with self.lock:
            number = sum(each["case"] == case for each in self.seen) + 1
            entry = {"case": case, "path": self.path, "body": body, "at": time.monotonic(), "closed": None,
                     "headers": {name.lower(): value for name, value in self.headers.items()}}
            self.seen.append(entry)
        status, headers = 200, {}
        if case == "long":
            status = 400
            out = json.dumps({"error": {"message": f"Maximum context length is 8192 tokens, {self.headers.get('authorization')}", "code": "context_length_exceeded"}})
        elif case == "busy" and number == 1:
            status, headers = 429, {"retry-after": "1"}
            out = json.dumps({"error": {"message": "slow down"}})
        else:
            out = ANSWERS.get(case, think)(number == 1 and case != "busy", body)
        data = out.encode()
        self.send_response(status)
        self.send_header("content-type", "text/event-stream" if status == 200 and case != "whole" else "application/json")
        for name, value in headers.items():
            self.send_header(name, value)
        stays = case in ("open", "silent")
        self.send_header("content-length", str(len(data) + (500 if stays or case == "cut" else 0)))
        self.end_headers()
        self.wfile.write(data)
        self.wfile.flush()
        if stays:
            self.connection.settimeout(40)
            try:
                self.connection.recv(1)
            except OSError:
                pass
            entry["closed"] = time.monotonic() - entry["at"]
        if stays or case == "cut":
            self.close_connection = True


def start():
    """Serves on a free port of this computer until the program ends."""
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Service)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server.server_address[1]
