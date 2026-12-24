import assert from 'node:assert/strict';
import * as ai from 'ai';

function describe(value) {
  return value instanceof Error ? {...value, name:value.name, message:value.message} : value;
}

async function consume(input) {
  const events = ['consume'];
  const controller = new AbortController();
  let index = 0;
  const stream = new ReadableStream({
    pull(c) {
      events.push(['pull', index]);
      if (input.abortAt === index) controller.abort('stop');
      else if (index < input.chunks.length) c.enqueue(input.chunks[index++]);
      else if ('failure' in input) c.error(input.failure);
      else c.close();
    },
    cancel(reason) {
      assert.equal(stream.locked, true);
      events.push(['cancel', reason ?? null]);
      if (input.rejectCancel) throw Error('cancel failed');
    },
  }, {highWaterMark:0});
  if (input.pre) controller.abort('before');
  const held = input.locked && stream.getReader();
  if (!held) {
    const getReader = stream.getReader.bind(stream);
    stream.getReader = () => {
      const reader = getReader();
      events.push(['acquire',null]);
      const release = reader.releaseLock.bind(reader);
      reader.releaseLock = () => { release(); events.push(['release',null]); };
      return reader;
    };
  }
  try {
    await ai.consumeStream({stream, abortSignal:controller.signal, onError:input.silent ? undefined : error => {
      assert.equal(stream.locked, true);
      events.push(['error',describe(error)]);
      if (input.throw) throw 'handler failed';
    }});
  } catch (error) { events.push(['throw', describe(error)]); }
  assert.equal(stream.locked, !!held);
  if (held) held.releaseLock();
  controller.abort('after');
  return events;
}

export async function testConsumeStream(compareAsync) {
  const cases = [];
  for (const chunks of [[], [null], ['a',0,false,{id:'x'}]]) {
    for (const ending of [{}, {failure:null}, {failure:'failed'}, {failure:{message:'failure',status:500}}]) {
      for (const mode of [{},{silent:true},{throw:true},{locked:true},{pre:true},{pre:true,rejectCancel:true}]) {
        cases.push({chunks,...ending,...mode});
      }
      for (let abortAt=0; abortAt<=chunks.length; abortAt++) {
        for (const rejectCancel of [true,false]) cases.push({chunks,...ending,abortAt,rejectCancel});
      }
    }
  }
  await compareAsync('consume-live', cases, consume);
}
