import assert from 'node:assert/strict';
import * as ai from 'ai';
import { failure, provided } from './provider-jobs.mjs';
import { batchOutput, batchToolSet } from './service-gaps.mjs';

// The rows of a batch, and the failure that ends them. An image is compared by its data and type.
const file = ({ base64, mediaType, providerMetadata }) => ({ base64Data: base64, mediaType, providerMetadata });

export const providerResultsReference = async input => {
  // Images have the time at which they were read. The clock of the retries moves it.
  const RealDate = globalThis.Date;
  // The files of a case are images that the provider returned as URLs. They are not part of the trace.
  const options = { generateId: () => 'token', ...(input.maxLineBytes !== undefined && { batchResultDownloads: { maxLineBytes: input.maxLineBytes } }) };
  try { return await provided(input, async (api, settings) => {
    const { batch, tools, output } = input.payload;
    const rows = [];
    const now = Date.parse('2026-01-01T00:00:00Z');
    globalThis.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [now])); } };
    try {
      for await (const row of ai.experimental_getBatchResults({ ...settings, provider: api, batch, tools: batchToolSet(tools), output: output && batchOutput(output) })) {
        rows.push(JSON.parse(JSON.stringify(row.images ? { ...row, images: row.images.map(file) } : row)));
      }
    } catch (error) {
      assert(!(error instanceof TypeError || error instanceof RangeError), error);
      return { rows, failure: failure(error) };
    }
    return { rows };
  }, options); } finally { globalThis.Date = RealDate; }
};

const ids = { openai: 'batch_1', anthropic: 'msgbatch_1', google: 'batches/abc', xai: 'b 1/é' };
const counts = { processing: 0, succeeded: 1, errored: 0, canceled: 0, expired: 0 };
const finished = {
  openai: { id: 'batch_1', status: 'completed', output_file_id: 'file 1/é' },
  anthropic: { id: 'msgbatch_1', type: 'message_batch', processing_status: 'ended', created_at: '2026-01-01T00:00:00Z', expires_at: '2026-01-02T00:00:00Z', request_counts: counts, results_url: 'https://api.anthropic.com/v1/messages/batches/msgbatch_1/results' },
  google: { name: 'batches/abc', metadata: { state: 'BATCH_STATE_SUCCEEDED', output: { responsesFile: 'files/out é' } } },
  xai: { batch_id: 'b 1/é', state: { num_requests: 1, num_pending: 0, num_success: 1, num_error: 0, num_cancelled: 0 } },
};
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', jpeg = '/9j/4AAQ';
const list = values => values.map(value => typeof value === 'string' ? value : JSON.stringify(value)).join('\n');
const asReply = value => typeof value === 'string' ? { status: 200, body: value } : value.status === undefined || value.body === undefined ? { status: 200, body: JSON.stringify(value) } : value;
const without = (value, ...names) => Object.fromEntries(Object.entries(value).filter(([name]) => !names.includes(name)));

export function providerResultsCases() {
  const cases = [];
  const add = (vendor, replies, payload = {}, fields = {}) => cases.push({ kind: 'gateway', vendor, operation: 'results', payload: { batch: { version: 2, id: ids[vendor], provider: `${vendor}.batch` }, ...payload }, replies: replies.map(asReply), ...fields });
  // One case with these results of a finished batch.
  const body = (vendor, rows) => vendor === 'xai' ? { results: rows } : list(rows);
  const read = (vendor, rows, payload, fields) => add(vendor, [finished[vendor], body(vendor, rows)], payload, fields);

  const schema = { type: 'object', properties: { a: { type: 'number' } }, required: ['a'] };
  const tools = { t: { inputSchema: schema, title: 'T', metadata: { m: 1 } }, d: { type: 'dynamic', inputSchema: schema } };
  const outputs = [{ kind: 'text' }, { kind: 'json' }, { kind: 'object', schema }, { kind: 'array', schema }, { kind: 'choice', options: ['x', 'y'] }];
  const answers = ['{"a":1}', '{x', '', 'x', '{"result":"x"}', '{"elements":[{"a":1}]}', ' ', 'null'];

  // OpenAI.
  const message = (...content) => ({ type: 'message', role: 'assistant', id: 'm1', content });
  const said = (text, more = {}) => ({ type: 'output_text', text, annotations: [], ...more });
  const usage = { input_tokens: 10, output_tokens: 7, input_tokens_details: { cached_tokens: 4, cache_write_tokens: 1 }, output_tokens_details: { reasoning_tokens: 2 } };
  const response = { id: 'resp_1', created_at: 1767225600, model: 'gpt-5', output: [message(said('Hi é😀'))], usage };
  const openai = (value, status_code = 200, more = {}) => ({ id: 'x', custom_id: 'r', response: { status_code, request_id: 'q', body: value }, error: null, ...more });
  const reply = (fields, payload) => read('openai', [openai({ ...response, ...fields })], payload);
  const says = (...output) => reply({ output });
  reply({});
  for (const annotations of [[{ type: 'url_citation', start_index: 0, end_index: 1, url: 'https://a.test', title: 'T' }], [{ type: 'file_citation', file_id: 'f', filename: 'n', index: 0 }]]) says(message(said('a', { annotations })));
  for (const logprobs of [null, [], [{ token: 'a', logprob: -0.5, extra: 1, top_logprobs: [{ token: 'b', logprob: -1.5, extra: 1 }] }]]) says(message(said('a', { logprobs }), said('b', { logprobs })), message(said('c', { logprobs })));
  says(message({ type: 'refusal', refusal: 'No' }));
  says(message(said('a'), { type: 'refusal', refusal: 'No' }), { type: 'function_call', id: 'fc', call_id: 'c1', name: 't', arguments: '{}' });
  for (const summary of [[], [{ type: 'summary_text', text: 'one' }], [{ type: 'summary_text', text: 'one' }, { type: 'summary_text', text: '' }]]) for (const encrypted_content of [undefined, null, 'enc']) says({ type: 'reasoning', id: 'rs', summary, encrypted_content }, message(said('a')));
  for (const more of [{}, { namespace: 'n' }, { namespace: null, caller: null }, { caller: { type: 'direct' } }, { caller: { type: 'program', caller_id: 'p' } }, { arguments: '' }, { arguments: '{x' }, { arguments: '{"b":1}' }, { name: 'u' }, { name: 'd' }]) {
    for (const set of [undefined, tools]) reply({ output: [{ type: 'function_call', id: 'fc', call_id: 'c1', name: 't', arguments: '{"a":1}', ...more }] }, { tools: set });
  }
  for (const input of ['plain "text"', '']) for (const set of [undefined, tools, { t: {} }]) reply({ output: [{ type: 'custom_tool_call', id: 'ct', call_id: 'c2', name: 't', input }] }, { tools: set });
  const search = { type: 'web_search_call', id: 'ws', status: 'completed' };
  for (const more of [{}, { action: null }, { action: { type: 'search', query: 'q', queries: ['q', 'r'], sources: [{ type: 'url', url: 'https://a.test' }, { type: 'api', name: 'oai' }] } }, { action: { type: 'search', query: null, queries: null, sources: null } }, { action: { type: 'open_page', url: 'https://a.test' } }, { action: { type: 'open_page', url: null } },
    { action: { type: 'find_in_page', url: 'https://a.test', pattern: 'p' } }, { action: { type: 'other' } }, { status: 'failed' }, { status: 'in_progress', action: { type: 'search' } },
    { results: [{ type: 'image_result', image_url: 'https://a.test/i', source_website_url: 'https://a.test', caption: 'c', image_width: 5 }, { type: 'text_result', url: 'https://a.test', title: 't', snippet: 's' }] }]) says({ ...search, ...more }, message(said('a')));
  for (const results of [undefined, null, [], [{ attributes: { a: 'x', b: 1, c: true }, file_id: 'f', filename: 'n', score: 0.5, text: 't' }]]) says({ type: 'file_search_call', id: 'fs', queries: ['q'], results });
  for (const more of [{ code: '1+1', outputs: [{ type: 'logs', logs: '2' }, { type: 'image', url: 'https://a.test/i' }] }, { code: null, outputs: null }, { code: null }]) says({ type: 'code_interpreter_call', id: 'ci', container_id: 'co', ...more });
  for (const set of [tools, { web_search: { type: 'provider', id: 'openai.web_search', args: {}, inputSchema: { type: 'object' } } }]) reply({ output: [search] }, { tools: set });
  for (const item of [{ type: 'image_generation_call', id: 'i', result: png }, { type: 'computer_call', id: 'i', status: 'completed' }, { type: 'mcp_call', id: 'i', status: 'completed', arguments: '{}', name: 'n', server_label: 's' }, { type: 'compaction', id: 'i', encrypted_content: 'e' },
    { type: 'local_shell_call', id: 'i', call_id: 'c', action: { type: 'exec', command: ['ls'] } }, { type: 'later', id: 'i' }, { type: 'message' }, 5]) { says(item); says(message(said('a')), item); }
  for (const incomplete_details of [undefined, null, ...['max_output_tokens', 'content_filter', 'other', ''].map(reason => ({ reason }))]) {
    for (const output of [undefined, null, [], [message(said('a'))], [message({ type: 'refusal', refusal: 'No' })], [{ type: 'function_call', id: 'fc', call_id: 'c1', name: 't', arguments: '{}' }], [search]]) reply({ output, incomplete_details });
  }
  for (const fields of [{ id: undefined }, { created_at: undefined }, { created_at: 1767225600.5 }, { created_at: 0 }, { created_at: '1' }, { model: undefined }, { model: null }, { service_tier: 'flex' }, { service_tier: null }, { service_tier: '' }, { extra: 1 },
    { reasoning: { context: 'c' } }, { reasoning: { context: null } }, { reasoning: null }, { prompt_cache_diagnostics: { type: 't', reason: 'r', cache_missed_tokens: 5, extra: 1 } }, { prompt_cache_diagnostics: null }, { input_transformations: [{ id: 'i', type: 't', action: 'a', reason: 'r', extra: 1 }] },
    { input_transformations: [] }, { error: { message: 'm', type: 't', code: 'c', param: null } }, { error: { message: 'm', type: 't', code: 'c' }, output: undefined }, { error: null }, { error: { message: 5 } },
    ...[undefined, null, { input_tokens: 5, output_tokens: 3 }, { input_tokens: 5, output_tokens: 3, input_tokens_details: null, output_tokens_details: null }, { input_tokens: 5, output_tokens: 3, input_tokens_details: { cached_tokens: null }, output_tokens_details: { reasoning_tokens: null }, extra: { a: 1 } },
      { input_tokens: 5, output_tokens: 3, input_tokens_details: { cached_tokens: 9 }, output_tokens_details: { reasoning_tokens: 9 } }, { input_tokens: 5.5, output_tokens: 3 }, { input_tokens: '5', output_tokens: 3 }].map(value => ({ usage: value }))]) reply(fields);
  for (const code of ['batch_cancelled', 'batch_expired', 'other', '']) read('openai', [{ custom_id: 'r', response: null, error: { code, message: 'm', extra: 1 } }, { custom_id: 's', response: openai(response).response, error: { code, message: '' } }]);
  for (const more of [{ response: null }, { response: undefined }]) read('openai', [openai(response, 200, more), openai(response)]);
  for (const status of [199, 200, 204, 299, 300, 400, 429, 500, 0]) for (const value of [response, { error: { message: 'm', type: 't', param: null, code: 'c' } }, { error: { message: 'm', type: null, code: 5 } }, { error: { message: 'm' } }, { error: { message: 5 } }, { error: { message: 'm', code: {} } }, {}, null, 'x', undefined]) read('openai', [openai(value, status)]);
  for (const output of outputs) for (const text of answers) {
    reply({ output: [message(said(text))] }, { output });
    reply({ output: [message(said(text))], incomplete_details: { reason: 'max_output_tokens' } }, { output });
  }
  for (const output of outputs) reply({ output: [message(said('{"a":1}')), { type: 'function_call', id: 'fc', call_id: 'c1', name: 't', arguments: '{}' }] }, { output });
  // Both files, in this order. The second starts after the last row of the first.
  const files = (more, ...replies) => add('openai', [{ ...finished.openai, ...more }, ...replies]);
  files({ error_file_id: 'e' }, list([openai(response)]), list([openai({ error: { message: 'm' } }, 400)]));
  files({ error_file_id: 'e' }, list([openai(response)]), { status: 503, body: '{}' });
  files({ error_file_id: 'e' }, list([openai(response), '{']), list([openai(response)]));
  files({ output_file_id: null, error_file_id: 'e' }, list([openai(response)]));
  for (const status of ['completed', 'failed', 'expired', 'cancelled', 'in_progress', 'finalizing', 'cancelling']) {
    files({ status, output_file_id: null }, '');
    files({ status, output_file_id: null, error_file_id: null, extra: { a: 1 }, errors: { data: [{ message: 'm', code: 'c', line: 5 }] } }, '');
    files({ status }, list([openai(response)]));
  }

  // Claude.
  const claude = { type: 'message', id: 'msg_1', model: 'claude-sonnet-4-5', content: [{ type: 'text', text: 'Hi é😀' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 7 } };
  const won = value => ({ custom_id: 'r', result: { type: 'succeeded', message: value } });
  const answer = (fields, payload) => read('anthropic', [won({ ...claude, ...fields })], payload);
  const holds = (...content) => answer({ content });
  answer({});
  for (const result of [{ type: 'canceled' }, { type: 'expired' }, { type: 'later' }, {}, null, 5, undefined, { type: 'succeeded' }, { type: 'succeeded', message: null }, { type: 'succeeded', message: 'x' }, { type: 'succeeded', message: {} }, { type: 'succeeded', message: { content: 'x' } },
    ...[{ type: 'error', error: { type: 'invalid_request_error', message: 'm' } }, { type: 'error', error: { type: 't', message: '' }, request_id: 'q' }, { type: 'error', error: { type: 't', message: 'm' }, request_id: null }, { type: 'other', error: { type: 't', message: 'm' } }, { type: 'error', error: { type: 't' } }, null, { type: 'error', error: { type: 't', message: 'm' }, request_id: 5 }].map(error => ({ type: 'errored', error }))]) read('anthropic', [{ custom_id: 'r', result }, won(claude)]);
  const cited = [{ type: 'web_search_result_location', cited_text: 'c', url: 'https://a.test', title: 'T', encrypted_index: 'e', extra: 1 }, { type: 'web_search_result_location', cited_text: 'c', url: 'https://b.test', title: null, encrypted_index: 'e' }, { type: 'page_location', cited_text: 'c', document_index: 0, document_title: 'D', start_page_number: 1, end_page_number: 2 },
    { type: 'page_location', cited_text: 'c', document_index: 1, document_title: null, start_page_number: 1, end_page_number: 2, file_id: 'f' }, { type: 'char_location', cited_text: 'c', document_index: 0, document_title: null, start_char_index: 1, end_char_index: 2 }, { type: 'content_block_location', cited_text: 'c', document_index: 2, document_title: 'D', start_block_index: 1, end_block_index: 2, file_id: null },
    { type: 'search_result_location', cited_text: 'c', search_result_index: 0, source: 'https://s.test', title: 'S', start_block_index: 0, end_block_index: 1 }];
  const hit = { type: 'web_search_result', url: 'https://a.test', title: 'T', encrypted_content: 'e', page_age: '1 day' };
  const found = content => ({ type: 'web_search_tool_result', tool_use_id: 's1', content });
  for (const citations of [null, [], ...cited.map(value => [value]), cited]) for (const more of [[], [found([hit])], [found([])], [found({ type: 'web_search_tool_result_error', error_code: 'x' })]]) {
    if (more.length && !citations?.length) continue;
    const hosted = more.map(() => ({ type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'q' } }));
    answer({ content: [...hosted, ...more, { type: 'text', text: 'a', citations }] }, { tools: { web_search: { type: 'provider', id: 'anthropic.web_search_20250305', args: {}, inputSchema: { type: 'object' } } } });
  }
  holds({ type: 'thinking', thinking: 'think', signature: 's' }, { type: 'thinking', thinking: '', signature: '' }, { type: 'redacted_thinking', data: 'd' }, { type: 'text', text: '' });
  holds({ type: 'container_upload', file_id: 'f' }, { type: 'fallback', from: { model: 'a', extra: 1 }, to: { model: 'b' } });
  for (const more of [{ content: 'c' }, { content: 'c', signature: 's' }, { content: 'c', signature: null }, { content: '' }, { content: null }, {}]) holds({ type: 'compaction', ...more }, { type: 'text', text: 'a' });
  const callers = [undefined, { type: 'direct' }, { type: 'code_execution_20250825', tool_id: 'p' }, { type: 'code_execution_20260120', tool_id: 'p' }, { type: 'other' }];
  for (const caller of callers) for (const set of [undefined, tools]) answer({ content: [{ type: 'tool_use', id: 'c1', name: 't', input: { a: 1 }, caller }] , stop_reason: 'tool_use' }, { tools: set });
  // The SDK crashes on a call without input to a known tool, and reports the crash as an empty error.
  holds({ type: 'tool_use', id: 'c1', name: 't' });
  for (const input of [{}, { b: 1 }, null, 'x', [1], { a: 1.0, é: '\u2028' }]) for (const set of [undefined, tools]) answer({ content: [{ type: 'tool_use', id: 'c1', name: 't', input, toolset_name: 'n' }] }, { tools: set });
  const hosts = { code_execution: { type: 'provider', id: 'anthropic.code_execution_20250825', args: {}, inputSchema: { type: 'object' } }, web_fetch: { type: 'provider', id: 'anthropic.web_fetch_20250910', args: {}, inputSchema: { type: 'object' }, supportsDeferredResults: true } };
  for (const name of ['code_execution', 'bash_code_execution', 'text_editor_code_execution', 'web_search', 'web_fetch', 'advisor', 'later']) for (const input of [{ code: 'c' }, { code: 'c', type: 'x' }, { command: 'ls', type: 'y' }, {}, null, undefined]) {
    for (const set of input === undefined ? (name === 'code_execution' ? [] : [undefined]) : [undefined, hosts]) answer({ content: [{ type: 'server_tool_use', id: 's1', name, input, caller: callers[2] }] }, { tools: set });
  }
  const inner = (use, type, ...contents) => {
    for (const content of contents) for (const set of [undefined, hosts]) answer({ content: [{ type: 'server_tool_use', id: 's1', name: use, input: { a: 1 } }, { type, tool_use_id: 's1', content }] }, { tools: set });
  };
  inner('code_execution', 'code_execution_tool_result', { type: 'code_execution_result', stdout: 'o', stderr: 'e', return_code: 0 }, { type: 'code_execution_result', stdout: 'o', stderr: 'e', return_code: 0, content: [{ type: 'code_execution_output', file_id: 'f' }], extra: 1 },
    { type: 'encrypted_code_execution_result', encrypted_stdout: 'o', stderr: 'e', return_code: 1 }, { type: 'code_execution_tool_result_error', error_code: 'x' });
  inner('bash_code_execution', 'bash_code_execution_tool_result', { type: 'bash_code_execution_result', content: [{ type: 'bash_code_execution_output', file_id: 'f' }], stdout: 'o', stderr: 'e', return_code: 0 }, { type: 'bash_code_execution_tool_result_error', error_code: 'x' });
  inner('text_editor_code_execution', 'text_editor_code_execution_tool_result', { type: 'text_editor_code_execution_view_result', content: 'c', file_type: 'text', num_lines: 1, start_line: null, total_lines: 1 }, { type: 'text_editor_code_execution_create_result', is_file_update: true },
    { type: 'text_editor_code_execution_str_replace_result', lines: ['a'], new_lines: 1, new_start: 1, old_lines: null, old_start: 1 }, { type: 'text_editor_code_execution_tool_result_error', error_code: 'x' });
  for (const name of ['tool_search_tool_bm25', 'tool_search_tool_regex']) inner(name, 'tool_search_tool_result', { type: 'tool_search_tool_search_result', tool_references: [{ type: 'tool_reference', tool_name: 't', extra: 1 }] }, { type: 'tool_search_tool_result_error', error_code: 'x' });
  inner('advisor', 'advisor_tool_result', { type: 'advisor_result', text: 't' }, { type: 'advisor_result', text: 't', stop_reason: 'end_turn' }, { type: 'advisor_redacted_result', encrypted_content: 'e', stop_reason: null }, { type: 'advisor_redacted_result', encrypted_content: 'e', stop_reason: 'x' }, { type: 'advisor_tool_result_error', error_code: 'x' });
  const fetched = { type: 'web_fetch_result', url: 'https://a.test', retrieved_at: null, content: { type: 'document', title: null, source: { type: 'text', media_type: 'text/plain', data: 'd' } } };
  inner('web_fetch', 'web_fetch_tool_result', fetched, { ...fetched, retrieved_at: '2026-01-01', content: { type: 'document', title: 'T', citations: { enabled: true }, source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0=' } } }, { type: 'web_fetch_tool_result_error', error_code: 'x' });
  inner('web_search', 'web_search_tool_result', [hit, { ...hit, title: null, page_age: null }, without(hit, 'page_age')], [], { type: 'web_search_tool_result_error', error_code: 'x' });
  // Results of an earlier call, with and without a tool that allows them.
  for (const type of ['web_fetch_tool_result', 'code_execution_tool_result', 'tool_search_tool_result']) {
    const content = type[0] === 'w' ? fetched : type[0] === 'c' ? { type: 'code_execution_result', stdout: 'o', stderr: 'e', return_code: 0 } : { type: 'tool_search_tool_search_result', tool_references: [] };
    for (const set of [undefined, hosts]) answer({ content: [{ type: 'text', text: 'a' }, { type, tool_use_id: 'old', content, caller: callers[1] }] }, { tools: set });
  }
  const remote = { type: 'mcp_tool_use', id: 'm1', name: 'echo', input: { a: 1 }, server_name: 'srv' };
  for (const is_error of [false, true]) for (const content of ['x', [{ type: 'text', text: 'x', citations: null }], ['x']]) { holds(remote, { type: 'mcp_tool_result', tool_use_id: 'm1', is_error, content }); holds({ type: 'mcp_tool_result', tool_use_id: 'm9', is_error, content }); }
  // Numbers and keys that JavaScript writes in another way than the reply.
  const raw = (content, ...swaps) => { for (const set of [undefined, tools]) read('anthropic', [swaps.reduce((text, [from, to]) => text.replaceAll(from, to), JSON.stringify(won({ ...claude, content })))], { tools: set }); };
  raw([{ type: 'tool_use', id: 'c1', name: 't', input: { b: 'N', 2: 'M', c: ['O'] } }], ['"N"', '1.0'], ['"M"', '1e2'], ['"O"', '1e21']);
  raw([{ type: 'text', text: 'a', citations: [cited[2], cited[3]] }], ['"document_index":1', '"document_index":1.0'], ['"start_page_number":1', '"start_page_number":1e0']);
  raw([{ type: 'text', text: 'a' }], ['"input_tokens":10', '"input_tokens":1e1'], ['"output_tokens":7', '"output_tokens":7.0']);
  // Content of unknown types is left out, but a known type must have its shape.
  for (const part of [{ type: 'later', a: 1 }, { type: 'text' }, { type: 'tool_use', id: 5 }, { type: 5 }, {}, null, 'x', { type: 'advisor_tool_result', tool_use_id: 's1', content: { type: 'later' } }]) { holds(part); holds({ type: 'text', text: 'a' }, part, { type: 'text', text: 'b' }); }
  answer({ content: [{ type: 'later' }], usage: undefined });
  for (const stop_reason of ['end_turn', 'stop_sequence', 'pause_turn', 'refusal', 'schema_enforcement_failed', 'tool_use', 'max_tokens', 'model_context_window_exceeded', 'compaction', 'later', '', null, undefined]) {
    answer({ stop_reason, content: [{ type: 'text', text: 'a' }, { type: 'thinking', thinking: 't', signature: 's' }, { type: 'tool_use', id: 'c1', name: 't', input: { a: 1 } }] }, { tools });
    answer({ stop_reason });
  }
  const costs = { input_tokens: 5, output_tokens: 3 };
  for (const more of [{ cache_creation_input_tokens: 2, cache_read_input_tokens: 4 }, { cache_creation_input_tokens: null, cache_read_input_tokens: null }, { output_tokens_details: { thinking_tokens: 2 } }, { output_tokens_details: { thinking_tokens: null } }, { output_tokens_details: null }, { output_tokens_details: { thinking_tokens: 9 } }, { service_tier: 'batch' }, { service_tier: null }, { extra: { a: 1 } }, { input_tokens: 5.5 }, { input_tokens: '5' },
    ...[null, [], ['compaction', 'message'], ['message', 'advisor_message'], ['advisor_message'], ['message', 'fallback_message']].map(kinds => ({ iterations: kinds && kinds.map((type, index) => ({ type, input_tokens: 10 + index, output_tokens: 20 + index, ...(index && { model: 'm', cache_creation_input_tokens: 3, cache_read_input_tokens: 4, cache_creation: { ephemeral_5m_input_tokens: 1, ephemeral_1h_input_tokens: 2 } }) })) }))]) answer({ usage: { ...costs, ...more }, service_tier: 'standard' });
  for (const fields of [{ id: null }, { id: undefined, model: undefined }, { model: null }, { stop_sequence: 'x' }, { stop_sequence: undefined }, { service_tier: null }, { stop_details: { type: 'refusal', category: 'c', explanation: 'e', recommended_model: 'm', extra: 1 } }, { stop_details: { type: 'refusal', category: null } }, { stop_details: null }, { input_transformations: [{ type: 't', path: 'p', reason: 'r', extra: 1 }] }, { input_transformations: [] },
    { safeguard_results: [{ type: 's', status: { type: 'ok', tool_uses: { c1: { type: 't', outcome: 'o', explanation: null } } } }] }, { safeguard_results: null }, { container: null }, { container: { expires_at: 'e', id: 'i' } }, { container: { expires_at: 'e', id: 'i', skills: [{ type: 'anthropic', skill_id: 's', version: 'v' }] } }, { container: { expires_at: 'e', id: 'i', skills: null } },
    { context_management: null }, { context_management: { applied_edits: [] } }, { context_management: { applied_edits: [{ type: 'clear_tool_uses_20250919', cleared_tool_uses: 1, cleared_input_tokens: 2 }, { type: 'clear_thinking_20251015', cleared_thinking_turns: 1, cleared_input_tokens: 2 }, { type: 'compact_20260112' }] } }, { type: 'other' }, { content: [] }, { extra: 1 }]) answer(fields);
  for (const output of outputs) for (const text of answers) answer({ content: [{ type: 'text', text }] }, { output });
  const ended = (more, ...replies) => add('anthropic', [{ ...finished.anthropic, ...more }, ...replies]);
  for (const more of [{ processing_status: 'in_progress' }, { processing_status: 'canceling' }, { archived_at: '2026-01-03T00:00:00Z' }, { archived_at: '2026-01-03T00:00:00Z', results_url: null }, { results_url: null, extra: 1 }, { results_url: undefined }, { results_url: 'https://api.anthropic.com/other?x=1' }]) ended(more, list([won(claude)]));

  // Gemini.
  const stop = { content: { role: 'model', parts: [{ text: 'Hi é😀' }] }, finishReason: 'STOP', index: 0 };
  const gemini = { responseId: 'g1', candidates: [stop], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 7, totalTokenCount: 17 }, modelVersion: 'v' };
  const keyed = (value, more = {}) => ({ key: 'r', response: value, ...more });
  const drew = (fields, payload) => read('google', [keyed({ ...gemini, ...fields })], payload);
  const parts = (list, more = {}, payload) => drew({ candidates: [{ ...stop, ...more, content: { parts: list } }] }, payload);
  drew({});
  for (const error of [{ code: 1, message: 'm' }, { code: '1' }, { code: 3, message: 'm', status: 'INVALID_ARGUMENT' }, { status: 'CANCELLED' }, { code: 13, status: null, message: null }, { message: '' }, {}, null, 5]) for (const value of [undefined, gemini]) read('google', [keyed(value, { error }), keyed(gemini)]);
  for (const value of [undefined, null, 5, 'x', [], {}, { candidates: null }, { candidates: [] }, { candidates: 'x' }, { candidates: [{ content: 5 }] }, { candidates: [{ content: { parts: [5] } }] }, ...['SAFETY', 'BLOCK_REASON_UNSPECIFIED', '', null, undefined, 5].map(blockReason => ({ promptFeedback: { blockReason, blockReasonMessage: 'b' } })), { promptFeedback: null, candidates: [] }]) read('google', [keyed(value)]);
  for (const finishReason of ['STOP', 'MAX_TOKENS', 'CONTINUATION', 'IMAGE_SAFETY', 'RECITATION', 'SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'MALFORMED_FUNCTION_CALL', 'FINISH_REASON_UNSPECIFIED', 'OTHER', 'LATER', '', null, undefined]) {
    parts([{ text: 'a' }], { finishReason });
    parts([{ functionCall: { name: 't', args: { a: 1 } } }], { finishReason }, { tools });
    for (const blockReason of ['SAFETY', 'BLOCKED_REASON_UNSPECIFIED', 'BLOCK_REASON_UNSPECIFIED', '']) drew({ promptFeedback: { blockReason, safetyRatings: [{ category: 'c', probability: 'p', blocked: true }] }, candidates: [{ ...stop, finishReason }] });
  }
  const signed = { thoughtSignature: 'sig' };
  for (const more of [{}, signed, { thoughtSignature: '' }, { thoughtSignature: null }]) {
    parts([{ text: 'a', ...more }, { text: 't', thought: true, ...more }, { text: '', ...more }, { text: '', thought: true, ...more }]);
    parts([{ text: '', ...more }, { text: 'a' }]);
    for (const functionCall of [{ name: 't', args: { a: 1 } }, { id: 'c1', name: 't', args: { a: 1 } }, { id: '', name: 't' }, { name: 't', args: null }, { name: 't', args: 'x' }, { name: 'u', args: {} }, { args: {} }, { name: null }]) for (const set of [undefined, tools]) parts([{ functionCall, ...more }], {}, { tools: set });
    parts([{ toolCall: { toolType: 'GOOGLE_SEARCH_WEB', id: 'h1', args: { q: 1 } }, ...more }, { toolResponse: { toolType: 'GOOGLE_SEARCH_WEB', id: 'h1', response: { r: 1 } }, ...more }, { text: 'a' }]);
    parts([{ toolCall: { toolType: 'URL_CONTEXT', id: 'h1' }, ...more }, { toolResponse: { toolType: 'URL_CONTEXT', id: 'h1' }, ...more }]);
    parts([{ toolResponse: { toolType: 'URL_CONTEXT', id: 'h1' }, ...more }]);
    for (const thought of [undefined, true, false]) for (const mimeType of ['image/png', 'audio/wav', 'IMAGE/PNG']) { parts([{ inlineData: { mimeType, data: png }, thought, ...more }]); parts([{ text: 'a' }, { inlineData: { mimeType, data: jpeg }, thought, ...more }, { inlineData: { mimeType: 'image/webp', data: 'AAAA' } }]); }
  }
  for (const set of [undefined, { code_execution: { type: 'provider', id: 'google.code_execution', args: {}, inputSchema: { type: 'object' } } }]) {
    const code = { executableCode: { language: 'PYTHON', code: '1+1' } }, ran = { codeExecutionResult: { outcome: 'OUTCOME_OK', output: '2' } };
    for (const run of [[code, ran], [code], [code, { codeExecutionResult: { outcome: 'OUTCOME_FAILED' } }, { text: 'a' }], [code, ran, code, ran], [{ executableCode: { language: 'PYTHON', code: '' } }, { text: 'a' }]]) parts(run, {}, { tools: set });
    parts([ran], {}, { tools: set });
  }
  for (const list of [[], [{}], [{ text: null }], [{ later: 1 }]]) parts(list);
  for (const content of [undefined, null, {}, { parts: null }]) drew({ candidates: [{ ...stop, content }] });
  drew({ candidates: [stop, { ...stop, content: { parts: [{ text: 'second' }] } }] });
  const chunks = [{ web: { uri: 'https://a.test', title: 'A' } }, { web: { uri: 'https://a.test', title: null } }, { image: { sourceUri: 'https://i.test', imageUri: 'https://i.test/x.png', title: 'I' } }, { retrievedContext: { uri: 'https://r.test', title: 'R' } }, ...['a.pdf', 'a.txt', 'a.doc', 'a.docx', 'a.md', 'a.markdown', 'a.bin'].map(name => ({ retrievedContext: { uri: `gs://b/${name}`, title: null } })),
    { retrievedContext: { fileSearchStore: 'fileSearchStores/s', title: 'F' } }, { retrievedContext: { title: 'none' } }, { maps: { uri: 'https://m.test', title: 'M' } }, { maps: { title: 'M' } }, {}];
  for (const groundingMetadata of [null, {}, { groundingChunks: null }, { groundingChunks: [] }, { groundingChunks: chunks }, ...chunks.map(chunk => ({ groundingChunks: [chunk] })), { webSearchQueries: ['q'], searchEntryPoint: { renderedContent: 'c' }, groundingSupports: [{ segment: { startIndex: 0, endIndex: 1, text: 't' }, groundingChunkIndices: [0] }], retrievalMetadata: { webDynamicRetrievalScore: 0.5 }, extra: 1 }]) drew({ candidates: [{ ...stop, groundingMetadata }] });
  for (const more of [{ urlContextMetadata: { urlMetadata: [{ retrievedUrl: 'https://a.test', urlRetrievalStatus: 'OK' }] } }, { safetyRatings: [{ category: 'c', probability: 'LOW', extra: 1 }] }, { finishMessage: 'f' }, { finishMessage: '' }, { continuationToken: 'k' }, { continuationToken: null }]) drew({ candidates: [{ ...stop, ...more }] });
  for (const usageMetadata of [undefined, null, {}, { promptTokenCount: 5, toolUsePromptTokenCount: 2, cachedContentTokenCount: 3, candidatesTokenCount: 4, thoughtsTokenCount: 6, serviceTier: 'flex', trafficType: 'x', promptTokensDetails: [{ modality: 'TEXT', tokenCount: 5 }], extra: 1 }, { promptTokenCount: null, candidatesTokenCount: 2 }, { promptTokenCount: '5' }, { promptTokenCount: 1.5 }]) {
    drew({ usageMetadata });
    drew({ usageMetadata, candidates: [{ ...stop, content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }] });
  }
  drew({ responseId: undefined });
  drew({ responseId: null });
  for (const output of outputs) for (const text of answers) parts([{ text }], {}, { output });
  const held = (value, ...replies) => add('google', [value, ...replies]);
  const rows = [{ metadata: { key: 'a' }, response: gemini }, { metadata: { key: 'b' }, error: { code: 3, message: 'm' } }, { metadata: { key: 'é' } }];
  for (const state of ['BATCH_STATE_SUCCEEDED', 'JOB_STATE_FAILED', 'BATCH_STATE_CANCELLED', 'BATCH_STATE_RUNNING', undefined]) for (const done of [undefined, true]) {
    for (const output of [undefined, null, {}, { responsesFile: null, inlinedResponses: null }, { inlinedResponses: { inlinedResponses: rows } }, { inlinedResponses: { inlinedResponses: [] }, responsesFile: 'files/out' }, { responsesFile: 'files/out' }]) held({ name: 'batches/abc', done, metadata: { state, output, extra: 1 } }, list([keyed(gemini)]));
    for (const value of [{ inlinedResponses: { inlinedResponses: rows } }, { responsesFile: 'files/a b/é' }]) { held({ name: 'batches/abc', done, metadata: { state }, response: value }, list([keyed(gemini)])); held({ name: 'batches/abc', done, metadata: { state, output: { responsesFile: 'files/first' } }, response: value }, list([keyed(gemini)])); }
  }
  held({ name: 'batches/abc', done: true, error: { code: 13, message: 'm' } });
  held({ name: 'batches/abc', done: true });
  held({ name: 'batches/abc', metadata: { state: 'BATCH_STATE_SUCCEEDED', output: { inlinedResponses: { inlinedResponses: [{ response: gemini }] } } } });

  // Grok.
  const spoke = (more = {}, fields = {}) => ({ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Hi é😀', ...more }, ...fields });
  const grok = { id: 'x1', created: 1767225600, model: 'grok-4', choices: [spoke()], usage: { prompt_tokens: 10, completion_tokens: 7, total_tokens: 17, prompt_tokens_details: { cached_tokens: 4 }, completion_tokens_details: { reasoning_tokens: 2 } } };
  const row = (batch_result, more = {}) => ({ batch_request_id: 'r', batch_result, ...more });
  const chat = value => row({ response: { chat_get_completion: value } });
  const talks = (fields, payload) => read('xai', [chat({ ...grok, ...fields })], payload);
  const picks = (...choices) => talks({ choices });
  talks({});
  for (const code of [undefined, null, 0, '0', 1, '1', 5, 'x', 'cancelled', 'CANCELLED', 'Batch_Cancelled', '']) for (const text of [undefined, null, '', 'm']) for (const error_message of [undefined, null, '', 'outer']) read('xai', [row({ error: { code, message: text }, response: { chat_get_completion: grok } }, { error_message })]);
  for (const value of [undefined, null, {}, { response: null }, { response: {} }, { response: { chat_get_completion: null, image_generation: null } }, { error: null }, { response: { chat_get_completion: 5 } }, { response: { chat_get_completion: {} } }, { response: { chat_get_completion: { choices: 'x' } } }]) read('xai', [row(value)]);
  for (const choices of [undefined, null, []]) talks({ choices });
  for (const error of ['e', '', null, 5]) for (const code of ['c', '', null, undefined]) talks({ error, code });
  for (const finish_reason of ['stop', 'length', 'tool_calls', 'function_call', 'content_filter', 'later', '', null, undefined]) picks(spoke({}, { finish_reason }));
  const calls = [{ id: 'c1', type: 'function', function: { name: 't', arguments: '{"a":1}' }, extra: 1 }];
  const tool = (content, list = calls) => spoke({ role: 'tool', content, tool_calls: list }, { finish_reason: 'x' });
  for (const more of [{ content: null }, { content: '' }, { content: undefined }, { reasoning_content: 'think' }, { reasoning_content: '' }, { tool_calls: calls }, { tool_calls: [] }, { tool_calls: null, content: 'a' }, { role: 'user' }, { tool_calls: [{ ...calls[0], type: 'other' }] }, { tool_calls: [{ ...calls[0], function: { name: 'd', arguments: '{x' } }] }]) for (const set of [undefined, tools]) read('xai', [chat({ ...grok, choices: [spoke(more, { finish_reason: 'tool_calls' })] })], { tools: set });
  for (const content of ['result', '', null]) { picks(spoke({ tool_calls: calls }), tool(content), spoke({ content: 'done' })); picks(tool(content), spoke({ tool_calls: calls })); picks(tool(content)); picks(spoke(), tool(content, null)); }
  picks(spoke({ content: 'a' }, { finish_reason: 'length' }), spoke({ content: 'b' }, { finish_reason: 'stop' }));
  for (const citations of [null, [], ['https://a.test', 'https://a.test'], ['x'], ['mailto:a@b.test'], ['https://'], ['http:a.test'], [' https://a.test'], ['https://a b.test'], ['a:b'], ['1a:b'], ['']]) talks({ citations });
  for (const value of [undefined, null, { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }, { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8, prompt_tokens_details: { cached_tokens: 9 }, completion_tokens_details: null, cost_in_usd_ticks: 77, extra: 1 }, { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8, prompt_tokens_details: { cached_tokens: 5 }, cost_in_usd_ticks: 0 }, { prompt_tokens: 5 }]) for (const service_tier of [undefined, 'default']) talks({ usage: value, service_tier });
  for (const fields of [{ id: null }, { id: undefined }, { created: null }, { created: 0 }, { created: 1.5 }, { model: null }, { service_tier: null }, { extra: 1 }]) talks(fields);
  for (const output of outputs) for (const text of answers) read('xai', [chat({ ...grok, choices: [spoke({ content: text })] })], { output });
  const paint = (value, fields) => read('xai', [row({ response: { image_generation: value } }), chat(grok)], {}, fields);
  const link = 'https://images.example.test/a.png';
  const kept = { files: { [link]: { data: png, mediaType: 'image/jpeg' } } };
  for (const data of [[{ b64_json: png }], [{ b64_json: jpeg, revised_prompt: 'p' }, { b64_json: 'AAAA', revised_prompt: null, respect_moderation: true }], [{ b64_json: png }, { b64_json: png, respect_moderation: false }], [{ respect_moderation: false }], [], [{ b64_json: 5 }], [{}], [{ url: link }], [{ b64_json: jpeg, url: link }], [{ b64_json: jpeg }, { url: link, revised_prompt: 'p' }], [{ url: null }]]) paint({ data, usage: { cost_in_usd_ticks: 5 } }, kept);
  for (const value of [{ data: [{ b64_json: png }] }, { data: [{ b64_json: png }], usage: null }, { data: [{ b64_json: png }], usage: { cost_in_usd_ticks: null }, extra: 1 }, {}, 5, { data: null }]) paint(value);
  const paged = (...replies) => add('xai', [finished.xai, ...replies]);
  const next = (token, ...rows) => ({ results: rows, pagination_token: token });
  paged(next('a b/+é', chat(grok), row(undefined)), next('', chat(grok)), next(null, chat(grok)));
  paged(next('p2', chat(grok)), { status: 503, body: '{}' });
  paged(next('p2', chat(grok)), { status: 200, body: '{' });
  for (const value of [{}, { results: null }, { results: [{}] }, { results: [5] }, { results: [row({ error: { code: {} } })] }]) paged(value);
  for (const state of [undefined, { num_requests: 1, num_pending: 1, num_success: 0, num_error: 0, num_cancelled: 0 }]) add('xai', [{ ...finished.xai, state }]);
  add('xai', [{ batch_id: 'b', cancel_time: '2026-01-01T00:00:00Z' }, next(undefined, row({ error: { code: 1, message: 'stopped' } }))]);

  // What all providers share: retries, aborts, unreadable replies, lines, headers and foreign batches.
  const one = { openai: openai(response), anthropic: won(claude), google: keyed(gemini), xai: chat(grok) };
  const bad = { openai: { error: { message: 'bad', type: 't', param: null, code: 'c' } }, anthropic: { type: 'error', error: { type: 't', message: 'bad' } }, google: { error: { code: 400, message: 'bad', status: 'INVALID_ARGUMENT' } }, xai: { code: 'c1', error: 'plain' } };
  for (const vendor of Object.keys(ids)) {
    const good = [finished[vendor], body(vendor, [one[vendor]])];
    const busy = { status: 503, body: JSON.stringify(bad[vendor]), headers: { 'retry-after': '1' } };
    const wrong = { status: 400, body: JSON.stringify(bad[vendor]) };
    for (const maxRetries of [undefined, 0, 1]) { add(vendor, [busy, busy, ...good], {}, { maxRetries }); add(vendor, [good[0], busy, ...good], {}, { maxRetries }); add(vendor, [good[0], busy, good[0], busy, ...good], {}, { maxRetries }); add(vendor, [busy, good[0], wrong], {}, { maxRetries }); }
    for (const reply of [wrong, { status: 0, body: '' }, { status: 404, body: '<html>' }]) { add(vendor, [reply, ...good]); add(vendor, [good[0], reply, ...good]); }
    for (const text of ['', '{', 'null', '[]', '{}', '"x"', '{"__proto__":{"a":1}}']) { add(vendor, [text]); add(vendor, [good[0], text]); }
    add(vendor, [`\uFEFF${JSON.stringify(good[0])}`, good[1]]);
    for (const abort of ['request']) { add(vendor, good, {}, { abort }); add(vendor, [busy, ...good], {}, { abort }); }
    const base = { baseURL: 'https://proxy.example.test/v9/', headers: ['X-Team: demo', 'Authorization: Bearer second', 'x-api-key: second', 'x-goog-api-key: second', 'anthropic-version: 1'], callHeaders: ['x-team: call', 'X-Other: 1', 'content-type: text/plain'] };
    add(vendor, vendor === 'anthropic' ? [{ ...finished.anthropic, results_url: 'https://proxy.example.test/r' }, good[1]] : good, {}, base);
    if (vendor === 'google') add(vendor, good, {}, { baseURL: 'https://proxy.example.test/x/v1beta' });
    for (const provider of ['gateway.batch', 'other', '']) add(vendor, [], { batch: { version: 2, id: 'b', provider } });
    if (vendor === 'xai') continue;
    const lines = [JSON.stringify(one[vendor]), JSON.stringify(one[vendor]).replace(/"(r)"/, '"é😀"')];
    for (const text of [lines.join('\n'), `${lines.join('\n')}\n`, `${lines.join('\r\n')}\r\n`, `\n \r\n\n${lines[0]}\n\n`, `${lines[0]}\n{`, `${lines[0]}\n{}\n${lines[1]}`, `${lines[0]}\nnull`, `${lines[0]}\n{"key":5,"custom_id":5}`, `\uFEFF${lines[0]}`, `${lines[0]}\r\r\n${lines[1]}`]) add(vendor, [good[0], text]);
    const size = Buffer.byteLength(lines[1]);
    for (const maxLineBytes of [1, size - 1, size, size + 1, 9007199254740991]) for (const end of ['', '\n', '\r\n']) add(vendor, [good[0], lines.join('\n') + end], {}, { maxLineBytes });
    add(vendor, good, {}, { maxLineBytes: 0 });
  }
  return cases;
}
