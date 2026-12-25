import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {setImmediate as tick} from 'node:timers/promises';
import * as ai from 'ai';

function describe(error) {
  return error instanceof Error ? {name:error.name,message:error.message} : error;
}

async function pipe(input) {
  const events = ['pipe'];
  let next = 0, index = 0, cancelled = false, copy;
  const heartbeat = Promise.withResolvers();
  const stream = new ReadableStream({
    async pull(controller) {
      if (input.heartbeat) await heartbeat.promise;
      else await tick();
      if (cancelled) return;
      if (next < input.chunks.length) controller.enqueue(input.chunks[next++]);
      else if ('failure' in input) controller.error(input.failure);
      else controller.close();
    },
    cancel(reason) {
      cancelled = true;
      events.push(['cancel',describe(reason)]);
    },
  },{highWaterMark:0});
  const response = Object.assign(new EventEmitter(), {
    destroyed:!!input.destroyed,
    setHeaders(headers) {
      const fields = Object.fromEntries(headers);
      const cookies = headers.getSetCookie();
      if (cookies.length > 1) fields['set-cookie'] = cookies;
      events.push(['headers',fields]);
    },
    writeHead(...args) { events.push(['head',args]); },
    write(bytes) {
      const value = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
      events.push(['write',value]);
      if (value === ': keep-alive\n\n') heartbeat.resolve();
      if (input.rejectWrite) throw 'write failed';
      if (input.disconnect === index++) {
        setImmediate(() => { this.destroyed = true; this.emit('close'); });
        return false;
      }
      if (!input.stall) return true;
      setImmediate(() => { events.push(['drain',null]); this.emit('drain'); });
      return false;
    },
    flush() { events.push(['flush',null]); },
    end() {
      events.push(['end',null]);
      this.writableFinished = true;
      this.emit('close');
    },
  });
  if (input.noFlush) delete response.flush;
  async function observeCopy(branch) {
    try {
      for await (const frame of branch) {
        events.push(['copy',frame]);
        if (input.dropCopy) return;
      }
      events.push(['copyEnd',null]);
    } catch (error) { events.push(['copyError',describe(error)]); }
  }
  // After a failed write the SDK never clears its keep-alive timer, and each
  // one starts the next. Clear them, so that this process can end.
  const timer = globalThis.setTimeout;
  const idle = [];
  if (input.keepAliveMs === 60000) globalThis.setTimeout = (...args) => { const next = timer(...args); idle.push(next); return next; };
  const run = input.plain ? ai.pipeTextStreamToResponse : ai.pipeUIMessageStreamToResponse;
  try {
    await run({response,stream,status:input.status,statusText:input.statusText,headers:input.headers,
      keepAliveMs:input.keepAliveMs,consumeSseStream:input.copy ? ({stream})=>{copy=observeCopy(stream)} : undefined});
  } catch (error) { events.push(['failure',describe(error)]); }
  finally { globalThis.setTimeout = timer; idle.forEach(clearTimeout); }
  await copy;
  await tick();
  assert.equal(response.listenerCount('close'),0);
  return events;
}

// Tee branches progress independently. Compare their complete frame histories
// separately, preserving order within each branch.
function branches(events) {
  const copy = e => e[0].startsWith('copy');
  return [events.filter(e=>!copy(e)), events.filter(copy)];
}

export async function testPipe(compareAsync) {
  const cases = [];
  for (const plain of [true,false]) {
    const chunks = plain ? ['hi','','🌷','\n','\ufefftail'] : [
      {type:'start',messageId:'m'}, {type:'text-delta',id:'t',delta:'🌷\n'}, {type:'finish'}];
    for (const init of [{},{status:202,statusText:'Queued',headers:{'X-Mode':' test ', 'Content-TYPE':'text/custom'}},
      {status:204,statusText:'',headers:[['X-Mode','a'],['x-Mode','b'],['X-Mode','c']]},
      {status:401,headers:[['cache-control','no-store'],['Set-Cookie','a=1'],['Set-Cookie','b=2']]}]) {
      for (const mode of [{},{stall:true},{noFlush:true},{failure:'offline'},{failure:{code:'broken'}},
        {destroyed:true},{disconnect:0},{disconnect:1},{rejectWrite:true},{chunks:[]}]) {
        cases.push({pipe:true,plain,chunks,...init,...mode});
      }
      if (!plain) {
        for (const mode of [{},{stall:true},{dropCopy:true},{rejectWrite:true},{rejectWrite:true,failure:'copy failed'},{failure:'broken'},{destroyed:true,failure:'copy failed'},{disconnect:0,failure:'copy failed'},{destroyed:true},{disconnect:0}]) {
          cases.push({pipe:true,plain,chunks,...init,copy:true,...mode});
        }
        for (const keepAliveMs of [0,2147483648,60000]) cases.push({pipe:true,plain,chunks,...init,keepAliveMs});
        for (const copy of [false,true]) for (const mode of [{failure:'offline'},{failure:{code:'broken'}},{stall:true},{disconnect:0},{disconnect:1},{destroyed:true},{rejectWrite:true}]) {
          cases.push({pipe:true,plain,chunks,...init,copy,keepAliveMs:60000,...mode});
        }
      }
    }
  }
  for (const plain of [true,false]) {
    for (const headers of [{'bad name':'x'},{'':'a'},{'x':'hi\ny'},{'X':'🌟'},{'X':'abĀ'},
      {'x':'\r\n test \n'},[['x']], [['X','','3']],{'x':'foo\0bar'}]) {
      cases.push({pipe:true,plain,chunks:[],headers});
    }
  }
  for (const copy of [true,false]) {
    cases.push({pipe:true,plain:false,copy,heartbeat:true,keepAliveMs:5,chunks:[{type:'start'},{type:'finish'}]});
  }
  await compareAsync('pipe-live',cases,pipe,branches);
}
