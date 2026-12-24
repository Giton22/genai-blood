import assert from 'node:assert/strict';
import {ToolLoopAgent, streamText, tool} from 'ai';
import {z} from 'zod';
import {fixtureModel,ids} from './provider-http.mjs';
import {withRetryClock} from './retry.mjs';

async function run(input) {
  return withRetryClock(0,async delays => {
    const trace = ['agent'];
    const counters = {first:0,second:0};
    const model = fixtureModel(input.provider,input.id,async (url,init)=>{
      const body = JSON.parse(init.body);
      const step = body.messages.some(m=>m.role==='tool')?'second':'first';
      for (const ms of delays.splice(0)) trace.push(['wait',ms]);
      trace.push(['post',{url,body}]);
      const row = input[step].attempts[counters[step]++];
      assert.ok(row,'extra attempt in '+step);
      return new Response(row.body,row);
    });
    const agent = new ToolLoopAgent({model,streamRetries:1,onError(){},
      tools:{lookup:tool({inputSchema:z.object({city:z.string()}),execute:async ({city},{toolCallId})=>{
        assert.equal(city,'Rome');
        trace.push(['execute',toolCallId]);
        return {weather:'sunny'};
      }})},
    });
    const result = await agent.stream({prompt:'Hi'});
    for await(const part of result.toUIMessageStream({generateMessageId:()=> 'r'})) trace.push(['ui',part]);
    trace.push(['done',null]);
    let steps;
    try { steps = await result.steps; }
    catch (error) {
      trace.push(['no-output',{name:error.name,message:error.message}]);
      return trace;
    }
    for (const step of steps) trace.push(['text',step.text],['finish',step.finishReason],['usage',step.usage]);
    trace.push(['total',await result.totalUsage]);
    return trace;
  });
}

// Preserve all wire fields and the order within each stream. Only freshly
// generated IDs are compared by identity rather than literal random bytes.
function project([, ...trace]) {
  const aliases = new Map();
  for (const [type,event] of trace) {
    if (type !== 'ui' || !event.id?.startsWith('aitxt-')) continue;
    assert.match(event.id,/^aitxt-[a-zA-Z0-9]{24}$/);
    if (!aliases.has(event.id)) aliases.set(event.id,'random-'+aliases.size);
    event.id = aliases.get(event.id);
  }
  return {requests:trace.filter(([type])=>['post','execute','wait'].includes(type)),
    stream:trace.filter(([type])=>!['post','execute','wait'].includes(type))};
}

export async function testReplayAgent(compare) {
  const cases = [];
  const sse = (...frames) => ({status:200,headers:{'content-type':'text/event-stream'},
    body:frames.map(f=>'data: '+JSON.stringify(f)+'\n\n').join('')});
  const chunk = (delta,finish_reason=null)=>({choices:[{index:0,delta,finish_reason}]});
  const text = content=>chunk({content});
  const start = (id,args='')=>chunk({tool_calls:[{index:0,id,type:'function',function:{name:'lookup',arguments:args}}]});
  const fragment = args=>chunk({tool_calls:[{index:0,function:{arguments:args}}]});
  const finish = (reason,tokens)=>({...chunk({},reason),usage:{prompt_tokens:tokens,completion_tokens:1,total_tokens:tokens+1}});
  const error = {error:{message:'failure',type:'fatal',code:400}};
  const drop = start('discard','{"city":"Paris"}');
  const success = sse(text('ok'),finish('stop',4));
  for (const provider of ['chat','compatible']) {
    const combined = (row,content)=>chunk({...row.choices[0].delta,content});
    const noUsage = undefined;
    const counts = [noUsage,{prompt_tokens:0,completion_tokens:0,total_tokens:0},
      {prompt_tokens:10,completion_tokens:5,total_tokens:15,prompt_tokens_details:{cached_tokens:2},
        completion_tokens_details:{reasoning_tokens:1}}];
    for (const firstUsage of counts) for (const secondUsage of counts) {
      const first = sse(start('a','{"city":"Rome"}'),{...chunk({},'tool_calls'),usage:firstUsage});
      const second = sse(text('ok'),{...chunk({},'stop'),usage:secondUsage});
      cases.push({provider,id:ids[provider],first:{attempts:[first]},second:{attempts:[second]}});
    }
    const denied = {status:401,body:'Unauthorized'};
    const overloaded = {status:503,body:'busy'};
    for (const attempts of [[denied],[overloaded,overloaded,overloaded]]) {
      cases.push({provider,id:ids[provider],first:{attempts},second:{attempts:[]}});
      cases.push({provider,id:ids[provider],first:{attempts:[sse(start('a','{"city":"Rome"}'),finish('tool_calls',2))]},
        second:{attempts}});
    }
    for (const rejected of [[drop],[text('seen'),drop],[combined(drop,'shown')]]) for (const kept of [
      [start('a','{"city":'),fragment('"Rome"}')],
      [start('a','{"city":"Rome"}')],
      [combined(start('a','{"city":"Rome"}'),'checking')],
      [text('checking'),start('a','{"city":"Rome"}')],
      [start('a'),fragment('{"city":"Rome"}')],
    ]) {
      const first = {attempts:[sse(...rejected,text('hidden'),error),sse(...kept,finish('tool_calls',2))]};
      for (const before of [[],[sse(text('partial'),error)],[sse(drop,error)]]) {
        cases.push({provider,id:ids[provider],first,second:{attempts:[...before,success]}});
      }
    }
  }
  await compare('replay-agent',cases,run,project);
}

async function ui(input) {
  return withRetryClock(0,async delays => {
    const trace = ['ui'];
    let n=0;
    const model = fixtureModel(input.provider,input.id,async (url,init)=>{
      for (const ms of delays.splice(0)) trace.push(['wait',ms]);
      trace.push(['post',{url,body:JSON.parse(init.body)}]);
      const row = input.attempts[n++];
      assert.ok(row);
      return new Response(row.body,row);
    });
    const output = streamText({model,prompt:'Hi',streamRetries:input.streamRetries,onError(){return {retry:input.extra};},
      tools:{lookup:tool({inputSchema:z.object({city:z.string()})})}});
    const response = output.toUIMessageStreamResponse({generateMessageId:()=> 'r'});
    for (const line of (await response.text()).trim().split(/\r?\n\r?\n/)) {
      if (line === 'data: [DONE]') trace.push(['done',null]);
      else {
        assert.match(line,/^data: /);
        trace.push(['ui',JSON.parse(line.slice(6))]);
      }
    }
    return trace;
  });
}

export async function testReplayUI(compare) {
  const cases = [];
  const sse = (...frames) => ({status:200,headers:{'content-type':'text/event-stream'},
    body:frames.map(f=>'data: '+JSON.stringify(f)+'\n\n').join('')});
  const chunk = (delta,finish_reason=null)=>({choices:[{index:0,delta,finish_reason}]});
  const text = content=>chunk({content});
  const start = chunk({tool_calls:[{index:0,id:'a',type:'function',function:{name:'lookup',arguments:'{"city":"Rome"}'}}]});
  const success = sse(text('ok'),chunk({},'stop'));
  const empty = sse(chunk({},'stop'));
  const call = sse(start,chunk({},'tool_calls'));
  const fail = {error:{message:'failure',type:'fatal',code:400}};
  const deny = {status:401,body:'Unauthorized'};
  for (const provider of ['chat','compatible']) for (const streamRetries of [0,1,2]) {
    const add = (...attempts) => cases.push({provider,id:ids[provider],streamRetries,attempts});
    for (const reply of [deny,empty,success,call]) {
      add(reply);
      for (const abandoned of [sse(text('partial'),fail),sse(fail),sse(text('shown'),text('!'),fail),
        sse({error:{message:'unavailable',code:503,type:'overloaded'}})]) {
        add(abandoned,reply);
        add(abandoned,abandoned,reply);
      }
    }
  }
  for (const provider of ['chat','compatible']) for (const streamRetries of [0,1]) {
    const partial = sse(text('again'),fail);
    for (const attempts of [[partial,success],[partial,partial,success],[partial,partial,partial]]) {
      cases.push({provider,id:ids[provider],streamRetries,extra:true,attempts});
    }
  }
  await compare('replay-ui',cases,ui,project);
}
