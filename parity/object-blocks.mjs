// streamObject with text middleware, on Claude blocks that are open at the same time and on the replies of the other providers.
import { specs } from './objects.mjs';
import { capture, project } from './object-stream.mjs';
import { blockRows } from './claude-blocks.mjs';
import { providerRows } from './provider-blocks.mjs';
import { randoms } from './core-audit.mjs';

const ids = { anthropic: 'claude-opus-4-6', chat: 'gpt-4.1-mini', compatible: 'demo', responses: 'gpt-4.1-mini', google: 'gemini-2.5-flash' };

export async function testObjectBlocks(compare, count = 600, seed = 59) {
  const { pick, chance } = randoms(seed);
  const cases = [...blockRows(count, seed), ...providerRows(count, seed)].map(({ provider, middleware, replies }) => ({
    ...pick(specs), key: provider, id: ids[provider], middleware, frames: replies[0].body, ...(chance(0.2) && { repair: '{"elements":["fixed"]}' }),
  }));
  // A Claude reply that breaks off before any output has no finish. The promises of the SDK result then never settle, and Blood ends with a typed error.
  // Everything before the result is compared, and that the SDK result stays open.
  const unsettled = ({ key, frames }) => key === 'anthropic' && !/message_stop|"error"|text_delta|thinking_delta|input_json_delta/.test(frames);
  const before = trace => project(trace.filter(([name]) => name !== 'result' && name !== 'failed'));
  await compare('stream-object', cases.filter(unsettled).map(row => ({ ...row, unsettled: true })), capture, before);
  const rest = cases.filter(row => !unsettled(row));
  for (let i = 0; i < rest.length; i += 200) await compare('stream-object', rest.slice(i, i + 200), capture, project);
}
