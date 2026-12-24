import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { tracingChannel } from 'node:diagnostics_channel';
import { ToolLoopAgent, tool, AI_SDK_TELEMETRY_TRACING_CHANNEL as channel } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { z } from 'zod';
import { MockLanguageModelV4 } from 'ai/test';

export async function testAgent(cwd, runner) {
  const call = {type:'function',id:'a',function:{name:'lookup',arguments:'{"city":"Rome"}'}};
  const replies = [true,false].map(first => JSON.stringify({
    choices:[{index:0, message:first ? {role:'assistant',content:null,tool_calls:[call]} :
      {role:'assistant',content:'Nice day'},finish_reason:first?'tool_calls':'stop'}],
    usage:{prompt_tokens:2,completion_tokens:1,total_tokens:3},
  }));
  for (const mode of ['approve','deny','reason','ask','skip','mixed','pending','cancel']) {
    const requests = [];
    const multi = ['mixed','pending'].includes(mode);
    const first = JSON.parse(replies[0]);
    if (multi) first.choices[0].message.tool_calls = ['a','b','c'].map(id=>({...call,id}));
    const bodies = [JSON.stringify(first), replies[1]];
    let count = 0, executions = 0;
    const api = createOpenAI({apiKey:'synthetic',fetch:async (_url, init) => {
      init.signal?.throwIfAborted();
      requests.push(JSON.parse(init.body));
      if (count === 1 && mode === 'approve') {
        assert.match(JSON.parse(init.body).messages.at(-1).content,/sunny/);
      }
      return new Response(bodies[count++],{headers:{'Content-Type':'application/json'}});
    }});
    const options = {
      model:api.chat('gpt-4.1-mini'),maxRetries:0,maxOutputTokens:1024,
      tools:{lookup:tool({inputSchema:z.object({city:z.string()}),execute:async () => {
        executions++; return {weather:'sunny'};
      }})},
      toolApproval:({toolCall}) => {
        if (multi) return { type:toolCall.toolCallId==='b'?'denied':
          mode==='pending' && toolCall.toolCallId==='c'?'user-approval':'approved',reason:'policy' };
        if (mode==='reason') return {type:'denied',reason:'policy'};
        if (mode==='ask') return {type:'user-approval',reason:'policy'};
        if (mode==='skip') return 'not-applicable';
        return mode === 'approve' ? 'approved' : 'denied';
      },
    };
    const agent = new ToolLoopAgent(options);
    const trace = spawnSync(runner,['agent',mode,...bodies],{cwd,encoding:'utf8',timeout:10000});
    if (mode === 'cancel') {
      await assert.rejects(agent.generate({prompt:'hello',abortSignal:AbortSignal.abort()}));
      assert.match(trace.stderr,/Cancelled/);
      assert.equal(count,0);
    } else {
      const spans = [];
      const diagnostics = tracingChannel(channel);
      const hooks = {start:({type})=>spans.push([channel,'start',type]),
        asyncEnd:({type})=>spans.push([channel,'finish',type])};
      diagnostics.subscribe(hooks);
      let result;
      try { result = await agent.generate({prompt:'hello'}); }
      finally { diagnostics.unsubscribe(hooks); }
      assert.equal(trace.status,0,trace.stderr);
      const lines=trace.stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line));
      const generation=lines.pop();
      assert.deepEqual(lines.filter(line=>!Array.isArray(line)),requests,mode);
      const actualSpans = lines.filter(Array.isArray);
      if (multi) {
        // SDK execution can overlap. Compare counts independently of scheduling.
        assert.deepEqual(actualSpans.map(v=>JSON.stringify(v)).sort(),spans.map(v=>JSON.stringify(v)).sort());
      } else assert.deepEqual(actualSpans,spans);
      const pending=result.steps.flatMap(s=>s.content).filter(p=>p.type==='tool-approval-request'&&!p.isAutomatic).length;
      assert.deepEqual(generation,{pending,input:result.totalUsage.inputTokens,
        output:result.totalUsage.outputTokens,steps:result.steps.map(s=>s.finishReason),text:result.text});
    }
    assert.equal(executions,mode==='mixed'?2:['approve','skip','pending'].includes(mode)?1:0);
    if (mode!=='cancel') await checkUI(cwd,runner,mode,options,first.choices[0].message.tool_calls);
    console.log('ToolLoopAgent',mode,'passed');
  }
}

async function checkUI(cwd,runner,mode,options,calls) {
  const reply = JSON.stringify({ choices:[{ delta:{ tool_calls:calls.map((c,index)=>({...c,index})) }, finish_reason:'tool_calls' }] });
  const trace = spawnSync(runner,['approval-ui',mode,reply],{cwd,encoding:'utf8',timeout:10000});
  assert.equal(trace.status,0,trace.stderr);
  const frames = trace.stdout.trim().split(/\r?\n\r?\n/);
  assert.equal(frames.pop(),'data: [DONE]');
  const actual = frames.map(frame=>JSON.parse(frame.slice(6)));
  let step = 0;
  const model = new MockLanguageModelV4({ doStream:async()=>{
    const first = step++===0;
    const parts = first ? calls.map(c=>({type:'tool-call',toolName:c.function.name,toolCallId:c.id,input:c.function.arguments})) :
      [{type:'text-start',id:'t0'},{type:'text-delta',id:'t0',delta:'Done'},{type:'text-end',id:'t0'}];
    parts.push({type:'finish',finishReason:{ unified:first?'tool-calls':'stop',raw:first?'tool_calls':'stop' },
      usage:{inputTokens:{},outputTokens:{}}});
    return {stream:ReadableStream.from(parts)};
  }});
  const result = await new ToolLoopAgent({...options,model}).stream({prompt:'hello'});
  const expected = [];
  const ids = new Map();
  for await (const chunk of result.toUIMessageStream({generateMessageId:()=> 'msg'})) {
    if (chunk.type==='tool-approval-request') ids.set(chunk.approvalId,'approval-'+chunk.toolCallId);
    if (chunk.approvalId) chunk.approvalId=ids.get(chunk.approvalId);
    expected.push(chunk);
  }
  assert.deepEqual(actual,JSON.parse(JSON.stringify(expected)),mode+' UI');
}
