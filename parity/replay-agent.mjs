import assert from 'node:assert/strict';
import {ToolLoopAgent, tool} from 'ai';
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
    for (const step of await result.steps) trace.push(['text',step.text],['finish',step.finishReason]);
    const total = await result.totalUsage;
    trace.push(['input',total.inputTokens],['output',total.outputTokens]);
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
