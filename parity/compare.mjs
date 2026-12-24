import './inventory.mjs';
import { validateJSONRPCMessage } from '@ai-sdk/mcp';
import { testAgent } from './agent.mjs';
import { testUI } from './ui.mjs';
import { testStream } from './stream.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generateText } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import fixtures from './fixtures.json' with { type: 'json' };

const cwd = fileURLToPath(new URL('../', import.meta.url));
const runner = process.platform === 'win32' ? 'parity/trace.exe' : 'parity/trace';
execFileSync(process.execPath,['parity/stream-schema.mjs'],{cwd,stdio:'inherit'});
execFileSync('blood', ['build', 'parity.main', '--dev', '-o', runner], {cwd, stdio: 'inherit'});

function request(url, method, headers, body) {
  const values = new Headers(headers);
  return {url, method, contentType: values.get('content-type'),
    auth: values.get('authorization'), anthropicKey: values.get('x-api-key'),
    version: values.get('anthropic-version'), googleKey: values.get('x-goog-api-key'),
    body: JSON.parse(body)};
}

const {prompt} = fixtures;
const settings = {prompt, maxOutputTokens: 1024, maxRetries: 0};
const mock = new MockLanguageModelV4({doGenerate: {
  content: [{type: 'text', text: 'hello'}],
  finishReason: {unified: 'stop', raw: 'stop'},
  usage: {inputTokens: {total: 2}, outputTokens: {total: 1}}, warnings: [],
}});
const sample = await generateText({...settings, model: mock});
assert.equal(sample.text, fixtures.cases[0].expected.text);
assert.equal(mock.doGenerateCalls.length, 1);

async function reference(status, body, provider = 'chat', id = fixtures.id) {
  const requests = [];
  const create = {chat:createOpenAI, responses:createOpenAI,
    anthropic:createAnthropic, gemini:createGoogleGenerativeAI}[provider];
  const api = create({apiKey: 'synthetic', fetch: async (url, init) => {
    requests.push(request(url, init.method, init.headers, init.body));
    return new Response(body, {status, headers: {'Content-Type': 'application/json'}});
  }});
  try {
    const r = await generateText({...settings, model: provider === 'chat' ? api.chat(id) : api(id)});
    const result = {text: r.text, finishReason: r.finishReason, rawFinishReason: r.rawFinishReason,
      inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens};
    return {requests, result: JSON.parse(JSON.stringify(result))};
  } catch (e) {
    if (e.name !== 'AI_APICallError' || e.statusCode !== status) throw e;
    return {requests, result: status >= 400 ? {error:'http', status} : {error:'invalid-response'}};
  }
}

function blood(status, body, provider = 'chat', id = fixtures.id) {
  const lines = execFileSync(runner, [id, prompt, String(status), body, provider ?? "chat"],
    {cwd, encoding:'utf8'}).trim().split(/\r?\n/).map(line => JSON.parse(line));
  const result = lines.pop();
  const requests = lines.map(r => request(r.url, 'POST', r.headers.map(h => {
    const i = h.indexOf(':');
    return [h.slice(0, i), h.slice(i + 1).trim()];
  }), r.body));
  return {requests, result};
}

for (const test of fixtures.cases) {
  const body = typeof test.body === 'string' ? test.body : JSON.stringify(test.body);
  const sdk = await reference(test.status, body, test.provider, test.id);
  const actual = blood(test.status, body, test.provider, test.id);
  assert.deepEqual(sdk.result, test.expected, test.name);
  assert.equal(sdk.requests.length, 1);
  assert.deepEqual(actual.requests, sdk.requests);
  assert.deepEqual(actual.result, sdk.result);
  console.log(test.name, 'matched');
}

await testStream(cwd, runner);
await testUI(cwd, runner);
await testAgent(cwd, runner);

const mcp = execFileSync(runner,['mcp'],{cwd,encoding:'utf8'}).trim().split(/\r?\n/)
  .map(line => validateJSONRPCMessage(JSON.parse(line)));
assert.deepEqual(mcp.map(m=>m.method),
  ['initialize','notifications/initialized','tools/list','tools/call']);
assert.deepEqual(mcp.map(m=>m.id),[1,undefined,2,3]);
assert.equal(mcp[3].params.arguments.text,'ok');
console.log('MCP request and notification envelopes passed');

await import('./native.mjs');
