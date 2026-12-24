import * as ai from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { jsonSchema } from 'ai';

function inputModel(input) {
  const api = createOpenAI({
    apiKey: 'synthetic',
    fetch: async (url, init) => {
      if (init?.signal?.aborted) {
        const error = new Error('This operation was aborted');
        error.name = 'AbortError';
        throw error;
      }
      input.__trace?.push(['request', { url: String(url), method: init?.method ?? 'GET',
        headers: Object.fromEntries(new Headers(init?.headers)),
        body: init?.body == null ? null : JSON.parse(init.body) }]);
      const status = input.status ?? 200;
      return new Response(input.frames ?? '', {
        status,
        headers: { 'content-type': status >= 200 && status < 300 ? 'text/event-stream' : 'application/json' },
      });
    },
  });
  return input.key === 'responses' ? api.responses(input.id) : api.chat(input.id);
}

function sdkTools(names) {
  if (!names?.length) return undefined;
  const out = {};
  for (const name of names) {
    out[name] = {
      inputSchema: jsonSchema(name === 'weather'
        ? { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] }
        : { type: 'object' }),
    };
  }
  return out;
}

function sdkOutput(input) {
  if (!input.output) return undefined;
  const spec = input.output;
  if (spec.kind === 'text') return ai.Output.text();
  if (spec.kind === 'json') return ai.Output.json();
  if (spec.kind === 'choice') return ai.Output.choice({ options: spec.options });
  if (spec.kind === 'array') return ai.Output.array({ element: jsonSchema({ type: 'string' }) });
  return ai.Output.object({ schema: jsonSchema({ type: 'object' }) });
}

function sdkToolChoice(input) {
  switch (input.toolChoice) {
    case 'none': return 'none';
    case 'required': return 'required';
    case 'named': return { type: 'tool', toolName: input.toolName };
    default: return undefined;
  }
}

async function modelCall(input) {
  const trace = ['model-call'];
  input.__trace = trace;
  const onStart = ({ promptMessages, promptWarnings }) => trace.push(['start', {
    promptMessages: JSON.parse(JSON.stringify(promptMessages)), promptWarnings,
  }]);
  const controller = new AbortController();
  if (input.cancel === 'pre') controller.abort();
  try {
    const result = await ai.experimental_streamLanguageModelCall({
      model: inputModel(input),
      ...(input.source ?? {}),
      allowSystemInMessages: !!input.trusted,
      tools: sdkTools(input.toolNames),
      toolChoice: sdkToolChoice(input),
      output: sdkOutput(input),
      maxRetries: 0,
      ...(input.sampling ? { system: 'Be concise.', temperature: 0.5, topP: 0.8,
        maxOutputTokens: 128, presencePenalty: 0.25, frequencyPenalty: 0.75, seed: 7 } : {}),
      abortSignal: input.cancel ? controller.signal : undefined,
      onStart,
    });
    for await (const part of result.stream) trace.push(['part', JSON.parse(JSON.stringify(part))]);
    trace.push(['result', JSON.parse(JSON.stringify({ request: result.request, response: result.response ?? null }))]);
  } catch (error) {
    trace.push(['failed', { name: error?.name ?? 'Error', message: error?.message ?? String(error) }]);
  }
  delete input.__trace;
  return trace;
}

function projectRequest(value) {
  const headers = {};
  for (const [key, val] of Object.entries(value.headers ?? {})) {
    const lower = key.toLowerCase();
    if (['user-agent', 'content-length', 'connection', 'accept', 'accept-language', 'sec-fetch-mode',
      'accept-encoding'].includes(lower)) continue;
    headers[lower] = String(val);
  }
  return { url: value.url, method: value.method ?? 'POST', headers, body: value.body };
}

function project(trace) {
  if (!Array.isArray(trace) || trace[0] !== 'model-call') return trace;
  const requests = [];
  const parts = [];
  let warnings;
  let finish;
  let error;
  let meta = {};
  let bloodCalls;
  const sdkCalls = [];
  const contentTypes = new Set(['text-start', 'text-delta', 'text-end',
    'reasoning-start', 'reasoning-delta', 'reasoning-end', 'file', 'reasoning-file', 'error']);
  for (const [name, value] of trace.slice(1)) {
    if (name === 'request') requests.push(projectRequest(value));
    else if (name === 'start') warnings = value.promptWarnings;
    else if (name === 'part') {
      if (value.type === 'model-call-start') warnings = value.warnings;
      else if (value.type === 'model-call-response-metadata') meta = {
        responseId: value.id ?? null, responseModelId: value.modelId ?? null,
        responseTimestamp: typeof value.timestamp === 'string' ? value.timestamp : null,
      };
      else if (value.type === 'model-call-end') finish = {
        finishReason: value.finishReason,
        rawFinishReason: value.rawFinishReason ?? null,
        providerMetadata: value.providerMetadata ?? null,
        inputTokens: value.usage?.inputTokens ?? null,
        outputTokens: value.usage?.outputTokens ?? null,
      };
      else if (value.type === 'start-step') { /* streamText wrapper start */ }
      else if (value.type === 'finish-step') { /* streamText wrapper finish */ }
      else if (value.type === 'tool-call') {
        sdkCalls.push({ id: value.toolCallId, name: value.toolName, input: value.input });
      } else if (value.type === 'error') {
        const err = value.error;
        if (contentTypes.has('error')) parts.push({ type: 'error', name: err?.name ?? null });
      } else if (contentTypes.has(value.type)) parts.push(value);
    } else if (name === 'finish') {
      warnings = value.warnings;
      if (value.streamError) {
        error = value.streamError.name;
      } else {
        finish = {
          ...(finish ?? {}),
          finishReason: value.finish,
          rawFinishReason: value.rawFinishReason ?? null,
          providerMetadata: value.providerMetadata ?? null,
          inputTokens: value.inputTokens ?? null,
          outputTokens: value.outputTokens ?? null,
        };
        bloodCalls = (value.calls ?? []).map(call => {
          let input = call.arguments;
          try { input = JSON.parse(call.arguments); } catch {}
          return { id: call.id, name: call.name, input };
        });
        meta = {
          responseId: value.responseId ?? null,
          responseModelId: value.responseModelId ?? null,
          responseTimestamp: value.responseTimestamp ?? null,
        };
      }
    } else if (name === 'failed') error = typeof value === 'string' ? value : value.name;
    else if (name === 'stream-error') error = value.name;
    else if (name === 'streamError') error = value.name;
  }
  const calls = bloodCalls ?? sdkCalls;
  if (warnings === undefined) warnings = [];
  const result = { requests, parts, warnings, finish, calls, ...meta };
  if (error !== undefined) result.error = error;
  return result;
}

const sse = rows => rows.map(row => 'data: ' + (typeof row === 'string' ? row : JSON.stringify(row)) + '\n\n').join('');
const chat = (...rows) => sse([...rows, '[DONE]']);
const text = content => ({ id: 'c', created: 1, model: 'm', choices: [{ index: 0, delta: { content }, finish_reason: null }] });
const finish = (reason = 'stop', usage = { prompt_tokens: 2, completion_tokens: 1 }) =>
  ({ id: 'c', created: 1, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: reason }], ...(usage ? { usage } : {}) });
const toolCall = (id, name, args, first = false) => ({
  id: 'c', created: 1, model: 'm',
  choices: [{ index: 0, finish_reason: null, delta: { tool_calls: [{ index: 0, ...(first ? { id, type: 'function' } : {}), function: { name: first ? name : undefined, arguments: args } }] } }],
});
const toolFrames = (name = 'weather', args = '{"city":"Paris"}') => {
  const parts = JSON.stringify(args);
  return chat(
    toolCall('call_1', name, '', true),
    toolCall('call_1', name, args.slice(0, 5)),
    toolCall('call_1', name, args.slice(5)),
    finish('tool_calls', { prompt_tokens: 3, completion_tokens: 2 }),
  );
};

export async function testModelGaps(compare, compareAsync) {
  const common = { kind: 'model-call', key: 'chat', id: 'gpt-4.1-mini', source: { prompt: 'hello' } };
  const cases = [
    { ...common, frames: chat(text('Hello'), text(' world'), finish()) },
    { ...common, frames: toolFrames(), toolNames: ['weather'] },
    { ...common, frames: toolFrames(), toolNames: ['other'] },
    { ...common, frames: toolFrames('weather', '{"city":'), toolNames: ['weather'] },
    { ...common, frames: toolFrames(), toolNames: ['weather', 'other'], toolChoice: 'named', toolName: 'weather' },
    { ...common, frames: chat(text('Hi'), { id: 'c', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], error: { message: 'bad frame', type: 'invalid_request_error', code: 'x' } }) },
    { ...common, frames: '{"error":{"message":"invalid key","type":"invalid_request_error"}}', status: 401 },
    { ...common, frames: chat(text('never')), cancel: 'pre' },
    { ...common, frames: chat(text('Be brief answer')), sampling: true },
    { ...common, source: { instructions: 'Be brief', messages: [
      { role: 'user', content: [{ type: 'text', text: 'first' }, { type: 'text', text: ' second' }] },
      { role: 'assistant', content: 'ok' },
      { role: 'user', content: 'again' },
    ] }, frames: chat(text('ok'), finish()) },
  ];
  await compareAsync('model-gaps', cases, modelCall, project);
}
