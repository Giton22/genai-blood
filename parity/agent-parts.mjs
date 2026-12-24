import assert from 'node:assert/strict';
import {ToolLoopAgent,stepCountIs,dynamicTool,tool} from 'ai';
import {z} from 'zod';
import {fixtureModel,ids} from './provider-http.mjs';
import {stream} from './tool-order.mjs';
import {completionGate} from './agent-resume.mjs';

async function capture(input){
  const trace=['parts'];
  const wait=completionGate(input.releaseAfter);
  let index=0;
  const model=fixtureModel(input.provider,input.id,async(url,init)=>{
    trace.push(['post',{url:String(url),body:JSON.parse(init.body)}]);
    const row=(index++?input.second:input.first).attempts[0];
    assert.ok(index<=2);
    return new Response(row.body,row);
  });
  const agent=new ToolLoopAgent({model,toolCallConcurrency:wait?2:1,
    stopWhen:stepCountIs(input.limit??20),
    toolApproval:input.decision?()=>({type:input.decision,reason:'policy'}):undefined,
    tools:{lookup:(input.dynamic?dynamicTool:tool)({
      ...(input.dynamic?{title:'City',metadata:{origin:'host'}}:{}),
      inputSchema:z.object({city:z.string()}),
      execute:async (_,{toolCallId})=>{
        if(wait)await wait(toolCallId);
        if(toolCallId==='failed')throw 'work failed';
        return toolCallId;
      },
    })}});
  const result=await agent.stream({prompt:'Hi'});
  for await(const part of result.fullStream)trace.push(['part',part]);
  return trace;
}

function project([,...trace]){
  const requests=[],parts=[],approvals=new Map();
  for(const [kind,event] of trace){
    if(kind==='post'){requests.push(event);continue}
    assert.equal(kind,'part');
    if(event.type==='finish-step'){
      delete event.performance;
      if(event.response){
        if(event.response.id?.startsWith('aitxt-'))delete event.response.id;
        delete event.response.timestamp;
      }
    }
    if(event.type==='tool-approval-request'){
      assert.ok(event.approvalId&&!approvals.has(event.approvalId));
      approvals.set(event.approvalId,event.toolCall.toolCallId);
    }
    if(event.approvalId){
      assert.equal(approvals.get(event.approvalId),event.toolCall.toolCallId);
      event.approvalId=approvals.get(event.approvalId);
    }
    parts.push(event);
  }
  return {requests,parts};
}

export async function testAgentParts(compare){
  const cases=[];
  for(const [provider,id] of Object.entries(ids)){
    const add=(order,extra={})=>{
      const calls=order.map(id=>({id,args:['{"city":"Rome"}']}));
      cases.push({provider,id,...extra,first:{attempts:[stream(provider,calls.length?calls:['ok'])]},
        second:{attempts:[stream(provider,['ok'])]}});
    };
    add([]);
    for(const dynamic of [false,true]){
      for(const decision of [undefined,'approved','denied','user-approval'])add(['a'],{decision,dynamic});
      add(['a','b'],{dynamic});
      add(['a'],{dynamic,limit:1});
      add(['failed'],{dynamic});
      add(['slow','fast','third'],{dynamic,releaseAfter:2});
      add(['slow','failed','third'],{dynamic,releaseAfter:2});
    }
  }
  await compare('agent-parts',cases,capture,project);
}
