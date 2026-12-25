import * as ai from 'ai';
import {MockLanguageModelV4} from 'ai/test';

// Intercept the installed SDK's actual retry timers. Keep wall time fixed
// so HTTP dates remain independent of machine timezone and test duration.
export async function withRetryClock(now, run) {
  const timers = [];
  // The run can replace the Date class for a time, so the clock goes back to this one.
  const RealDate = Date, originalNow = Date.now, timeout = globalThis.setTimeout;
  Date.now = () => now;
  globalThis.setTimeout = (fn, ms, ...args) => {
    timers.push(ms);
    queueMicrotask(() => fn(...args));
    return 0;
  };
  try { return await run(timers); }
  finally { globalThis.setTimeout = timeout; RealDate.now = originalNow; }
}

export function diagnostic(error) {
  const result = {...error,message:error.message};
  if (ai.RetryError.isInstance(error)) {
    result.errors = error.errors.map(diagnostic);
    result.lastError = diagnostic(error.lastError);
  }
  return result;
}

async function comparePolicy({maxRetries,attempts,now}) {
  return withRetryClock(now, async delays => {
    let calls = 0;
    const model = new MockLanguageModelV4({doGenerate:async () => {
      const row = attempts[calls];
      if (!row) throw Error('unexpected extra attempt');
      const fields = {message:'failed '+calls++, ...row};
      if (row.kind === 'stream') throw new ai.StreamProviderError(fields);
      if (row.kind === 'base') throw new ai.AISDKError(fields);
      throw new ai.APICallError(fields);
    }});
    try { await ai.generateText({model, prompt:'test',maxRetries}); }
    catch (error) { return {calls,delays,error:diagnostic(error),wire:JSON.parse(JSON.stringify(error))}; }
    throw Error('Expected failure');
  });
}

export async function testRetries(compareAsync) {
  const now = Date.parse('2026-03-01T10:00:00.250Z');
  const rate = {statusCode:429};
  const cases = [];
  for (const maxRetries of [undefined,null,0,1,2,4,11,-1,0.5,-1.5,true,'2',[],{}]) {
    for (const tail of [rate,{statusCode:400},{statusCode:503,message:'',isRetryable:false},
      {kind:'stream',statusCode:429},{kind:'base',name:''}, {kind:'base',name:'AbortError'},
      {kind:'base',name:'ResponseAborted'},{kind:'base',name:'TimeoutError'}]) {
      for (const prefix of [[],[rate],[rate,rate]]) {
        cases.push({now,maxRetries,attempts:[...prefix,tail,{statusCode:403}]});
      }
    }
  }
  const headers = [undefined,'','0','0.001','0.0005','1','  +1.25s','2e-2','-1','60','63',
    ' .5 ','1e2ms','1.2e+','Infinity','NaN','bad','10.','2026-03-01T10:01:00Z',
    'Sun, 01 Mar 2026 10:00:10 GMT','Sunday, 01-Mar-26 10:00:10 GMT',
    'Sun Mar  1 10:00:10 2026','Sun, 01 Mar 2026 10:00:00 GMT',
    'Sun, 01 Mar 2026 10:01:00 GMT','Sun, 01 Mar 2026 10:01:01 GMT'];
  for (const seconds of headers) for (const ms of [undefined,'invalid','0','-1','0.2','10ms','60000',' 1e1 ','Infinity']) {
    const responseHeaders = {};
    if (seconds !== undefined) responseHeaders['Retry-AFTER'] = seconds;
    if (ms !== undefined) responseHeaders['RETRY-after-Ms'] = ms;
    const first = {...rate,responseHeaders};
    cases.push({now,attempts:[first,rate,rate]});
    cases.push({now,maxRetries:6,attempts:[rate,rate,rate,rate,rate,first,rate]});
  }
  const offset = -60 * new Date(now).getTimezoneOffset();
  await compareAsync('retry-policy',cases.map(input=>({...input,offset})),comparePolicy);
}
