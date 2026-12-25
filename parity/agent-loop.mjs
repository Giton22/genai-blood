// ToolLoopAgent beyond generateText and streamText: call options, prepareCall, limits of the settings, the call and the preparation, and the default step limit.
import { randoms } from './core-audit.mjs';
import { answers, textRows, textRun, timeoutRun } from './text-result.mjs';
import { gatewayStarts, streamRows, streamRun, streamView, streamed, testStreamAborts, testStreamTimeouts } from './stream-run.mjs';

/** Adds random call options and a random prepareCall to runs. */
function agentRows(runs, seed) {
  const { pick, chance } = randoms(seed), maybe = (p, key, values) => chance(p) ? { [key]: pick(values) } : {}, rows = [];
  for (const text of runs) {
    const row = JSON.parse(text), schema = chance(0.4), prepare = chance(0.7);
    // Without a condition the agent goes on to its own limit. testAgentLimits has enough answers for that.
    if (!row.stopWhen.length) row.stopWhen = [{ steps: 3 }];
    const script = { ...maybe(0.4, 'echo', [true]), ...maybe(0.2, 'maxOutputTokens', [77]), ...maybe(0.2, 'temperature', [0.25]), ...maybe(0.15, 'stopSequences', [['X']]), ...maybe(0.15, 'prompt', ['Other', [{ role: 'user', content: 'List' }]]),
      ...maybe(0.15, 'messages', [[{ role: 'user', content: 'New' }]]), ...maybe(0.15, 'headers', [{ 'x-call': '1' }]), ...maybe(0.15, 'stopSteps', [1, 2]), ...maybe(0.15, 'runtimeContext', [{ prepared: true }]), ...maybe(0.2, 'instructions', ['Prepared.']) };
    if (chance(0.1)) {
      Object.assign(script, { prompt: [{ role: 'system', content: 'Rule.' }, { role: 'user', content: 'Hi' }] }, maybe(0.5, 'allowSystemInMessages', [true]));
      // Blood keeps leading system messages in the options of the step, so Middleware.prepare replaces them there and not in the history.
      for (const edit of Object.values(row.edits ?? {})) { delete edit.messages; delete edit.instructions; }
    }
    // The result does not name the messages that prepareCall chose, so no second call can follow them.
    if (script.prompt || script.messages) delete row.again;
    const options = chance(0.15) ? pick(['text', null, 7, [], { tone: 1 }]) : { script, ...maybe(0.4, 'tone', ['warm', 3]) };
    rows.push(JSON.stringify({ ...row, agent: { schema, prepare, ...(chance(0.9) && { call: { options } }) } }));
  }
  return rows;
}

/** Every option of an agent run. */
export async function testAgentCalls(compare, count = 700, seed = 97) {
  const rows = agentRows(textRows(count, seed), seed);
  for (let i = 0; i < rows.length; i += 100) await compare('text-run', rows.slice(i, i + 100), textRun);
}

/** Agents that start with a Gateway model. */
export async function testGatewayAgents(compare, count = 500, seed = 107) {
  const rows = agentRows(textRows(count, seed, ['gateway'], ['gateway', 'chat', 'anthropic']), seed);
  for (let i = 0; i < rows.length; i += 100) await compare('text-run', rows.slice(i, i + 100), textRun);
}

/** Streamed agents that start with a Gateway model. */
export async function testGatewayAgentStreams(compare, count = 500, seed = 109) {
  const rows = agentRows(streamRows(count, seed, undefined, ...gatewayStarts), seed);
  for (let i = 0; i < rows.length; i += 100) await compare('stream-run', rows.slice(i, i + 100), streamRun, streamView);
}

/** The same for `stream`. */
export async function testAgentStreams(compare, count = 700, seed = 103) {
  const rows = agentRows(streamRows(count, seed), seed);
  for (let i = 0; i < rows.length; i += 100) await compare('stream-run', rows.slice(i, i + 100), streamRun, streamView);
}

/** The abort signal of a `stream` call and onAbort. */
export async function testAgentStreamAborts(compare, count = 500, seed = 107) {
  await testStreamAborts(compare, count, seed, agentRows(streamRows(count, seed), seed));
}

/** The limits of the call, prepareCall and the agent for `stream`. */
export async function testAgentStreamTimeouts(compare, count = 1000, seed = 109) {
  await testStreamTimeouts(compare, count, seed, 1);
}

function limitRows() {
  const rows = [];
  for (const provider of ['chat', 'responses', 'anthropic', 'google']) for (const turns of [1, 19, 20, 21, 23]) for (const stopWhen of [[], [{ steps: 20 }], [{ calls: ['other'] }, { steps: 21 }]]) {
    for (const stopSteps of [undefined, 20, 2]) {
      const replies = Array.from({ length: 24 }, (_, turn) => ({ body: JSON.stringify(answers[provider]({ id: `r${turn}`, text: 'Done', calls: turn + 1 < turns ? [{ id: `c${turn}`, name: 'work', args: '{}' }] : [], usage: [1, 1, 0, 0] })) }));
      rows.push(JSON.stringify({ provider, order: ['work'], tools: { work: { description: 'Works', schema: { type: 'object', properties: {} }, output: 'ok' } }, replies, prompt: { prompt: 'Hi' }, settings: { maxRetries: 0, toolChoice: 'auto' },
        stopWhen, agent: { prepare: true, ...(stopSteps && { call: { options: { script: { stopSteps } } } }) } }));
    }
  }
  return rows;
}

/** The limit of 20 steps warns only if the application chose none and the loop could go on. */
export async function testAgentLimits(compare) {
  const rows = limitRows();
  for (let i = 0; i < rows.length; i += 30) await compare('text-run', rows.slice(i, i + 30), textRun);
}

export async function testAgentStreamLimits(compare) {
  const rows = limitRows().map(text => {
    const row = JSON.parse(text);
    for (const reply of row.replies) reply.body = streamed(reply.body, row.provider);
    return JSON.stringify(row);
  });
  for (let i = 0; i < rows.length; i += 30) await compare('stream-run', rows.slice(i, i + 30), streamRun, streamView);
}

/** The timeout of the call goes before the one of prepareCall, and that before the agent's own. */
export async function testAgentTimeouts(compare, count = 500, seed = 101) {
  const { pick, chance } = randoms(seed), rows = [], limit = () => pick([50, 100, 250, 1000, 5000]);
  const limits = () => chance(0.3) ? limit() : { ...(chance(0.6) && { totalMs: limit() }), ...(chance(0.6) && { stepMs: limit() }), ...(chance(0.15) && { chunkMs: 10 }) };
  for (let i = 0; i < count; i++) {
    const replies = Array.from({ length: 6 }, (_, turn) => ({ ms: pick([0, 10, 50, 240, 1000]), body: JSON.stringify(answers.chat({ id: `r${turn}`, text: 'Done', usage: [1, 1, 0, 0],
      calls: chance(0.6) ? [{ id: `c${turn}`, name: 'work', args: JSON.stringify({ ms: pick([0, 60, 900]) }) }] : [] })) }));
    rows.push(JSON.stringify({ agent: true, retries: 0, pause: pick([0, 20]), replies, ...(chance(0.6) && { timeout: limits() }), ...(chance(0.5) && { call: limits() }), ...(chance(0.5) && { prepared: limits() }) }));
  }
  for (let i = 0; i < rows.length; i += 100) await compare('text-timeout', rows.slice(i, i + 100), timeoutRun);
}
