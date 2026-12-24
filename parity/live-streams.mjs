import assert from 'node:assert/strict';
import * as ai from 'ai';
import * as ui from 'ai/ui';
import { setImmediate as tick } from 'node:timers/promises';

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

async function readUI(sdk, input) {
  const events = ['ui', ['acquire',null]];
  const {chunks,terminateOnError,message} = structuredClone(input);
  let index = 0, terminated = false, snapshots = 0;
  const stream = new ReadableStream({
    async pull(c) {
      // Model delivery with one host turn per frame. A cancellation may
      // settle while pull is suspended.
      await tick();
      if (c.desiredSize == null || c.desiredSize < 0 || cancelled) return;
      if (index < chunks.length) c.enqueue(chunks[index++]);
      else if ('failure' in input) c.error(input.failure);
      else c.close();
    },
    cancel(reason) {
      cancelled = true;
      events.push(['cancel',describe(reason) ?? null]);
    },
  },{highWaterMark:0});
  let cancelled = false;
  const output = sdk.readUIMessageStream({message,stream,terminateOnError,onError(error) {
    events.push(['error',describe(error)]);
    if (!terminated && terminateOnError) {
      events.push(['terminate',describe(error)]);
      terminated = true;
    }
  }});
  let end = ['closed',null];
  try {
    if (input.pre) {
      await output.cancel();
      end = ['cancelled',null];
    } else {
      for await (const snapshot of output) {
        events.push(['snapshot',snapshot]);
        if (++snapshots === input.breakAfter) {
          end = ['cancelled',null];
          break;
        }
      }
    }
  } catch (error) { end = ['thrown',describe(error)]; }
  for (let n=0; stream.locked && n < chunks.length + 8; n++) await tick();
  assert.equal(stream.locked,false);
  assert.equal(output.locked,false);
  return [...events,['release',null],end];
}

export async function testLiveUI(compareAsync) {
  const id = 'x';
  const start = {type:'text-start',id};
  const text = {type:'text-delta',id,delta:'a'};
  const end = {type:'text-end',id};
  const failure = {type:'error',errorText:'oops'};
  const step = {type:'start-step'};
  const reset = {type:'reset-step'};
  const result = {type:'tool-output-available',toolCallId:'c',output:{value:1}};
  const resumed = {id:'m',role:'assistant',metadata:{a:1},parts:[{type:'tool-job',toolCallId:'c',state:'input-available',input:{}}]};
  const cases = [];
  for (const message of [undefined, resumed, {id:'u',role:'user',parts:[]}]) {
    for (const terminateOnError of [false,true]) {
      for (const prefix of [[],[start],[start,text],[step,start,text,end],[{type:'start',messageId:'other'},step]]) {
        for (const chunks of [[],[text,end],[result],[reset,text],[failure],[failure,failure],
          [failure,start,text],[failure,text],[failure,step],[failure,failure,end],
          [{type:'abort'},start,text],[{type:'finish',finishReason:'stop'},text]]) {
          cases.push({ui:true, message,terminateOnError,chunks:[...prefix,...chunks]});
        }
        for (const value of ['network',{code:'offline'},false,null]) {
          cases.push({ui:true, message,terminateOnError,chunks:prefix,failure:value});
          cases.push({ui:true, message,terminateOnError,chunks:[...prefix,failure],failure:value});
        }
      }
      for (const mode of [{pre:true},{breakAfter:1},{breakAfter:2},{breakAfter:3}]) {
        cases.push({ui:true, message,terminateOnError,chunks:[start,text,text,end,failure],...mode});
      }
    }
  }
  for (const key of ['constructor','prototype','__proto__','plain']) {
    const initial = {type:'start', messageMetadata:{[key]:'first', nest:{list:[1,2], [key]:1}}};
    const update = {messageMetadata:{[key]:'second', nest:{list:[3], [key]:2}}};
    for (const type of ['message-metadata','start','finish']) {
      cases.push({ui:true, chunks:[initial, start, {...update,type}, text, end]});
    }
  }
  for (const sdk of [ai,ui]) await compareAsync('ui-live',cases,input=>readUI(sdk,input));
}
