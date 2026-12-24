import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { tracingChannel } from 'node:diagnostics_channel';
import { ToolLoopAgent, tool, AI_SDK_TELEMETRY_TRACING_CHANNEL as channel } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { z } from 'zod';

export async function testAgent(cwd, runner) {
  const call = {type:'function',id:'a',function:{name:'lookup',arguments:'{"city":"Rome"}'}};
  const replies = [true,false].map(first => JSON.stringify({
    choices:[{index:0, message:first ? {role:'assistant',content:null,tool_calls:[call]} :
      {role:'assistant',content:'Nice day'},finish_reason:first?'tool_calls':'stop'}],
    usage:{prompt_tokens:2,completion_tokens:1,total_tokens:3},
  }));
  for (const mode of ['approve','deny','cancel']) {
    let count = 0, executions = 0;
    const api = createOpenAI({apiKey:'synthetic',fetch:async (_url, init) => {
      init.signal?.throwIfAborted();
      if (count === 1 && mode === 'approve') {
        assert.match(JSON.parse(init.body).messages.at(-1).content,/sunny/);
      }
      return new Response(replies[count++],{headers:{'Content-Type':'application/json'}});
    }});
    const agent = new ToolLoopAgent({
      model:api.chat('gpt-4.1-mini'),maxRetries:0,
      tools:{lookup:tool({inputSchema:z.object({city:z.string()}),execute:async () => {
        executions++; return {weather:'sunny'};
      }})},
      toolApproval:() => mode === 'approve' ? 'approved' : 'denied',
    });
    const trace = spawnSync(runner,['agent',mode,...replies],{cwd,encoding:'utf8',timeout:10000});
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
      if (mode === 'deny') assert.match(trace.stderr,/Denied/);
      else {
        assert.equal(trace.status,0,trace.stderr);
        const lines=trace.stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line));
        const generation=lines.pop();
        assert.deepEqual(lines,spans);
        assert.deepEqual(generation,{input:result.totalUsage.inputTokens,
          output:result.totalUsage.outputTokens,steps:result.steps.map(s=>s.finishReason),text:result.text});
      }
    }
    assert.equal(executions,mode === 'approve' ? 1 : 0);
    console.log('ToolLoopAgent',mode,'passed');
  }
}
