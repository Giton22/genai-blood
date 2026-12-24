import assert from 'node:assert/strict';
import {ToolLoopAgent,stepCountIs,dynamicTool,tool,jsonSchema} from 'ai';
import {z} from 'zod';
import {fixtureModel,ids} from './provider-http.mjs';
import {stream} from './tool-order.mjs';
import {claude,events,google,responses} from './replay-agent.mjs';
import {withRetryClock} from './retry.mjs';
import {completionGate,resumeSettings} from './agent-resume.mjs';

async function capture(input){
  if(input.retry)return withRetryClock(0,delays=>run(input,delays));
  return run(input,[]);
}

async function run(input,delays){
  const trace=['parts'];
  const wait=completionGate(input.releaseAfter);
  let index=0;
  const model=fixtureModel(input.provider,input.id,async(url,init)=>{
    for(const ms of delays.splice(0))trace.push(['wait',ms]);
    trace.push(['post',{url:String(url),body:JSON.parse(init.body)}]);
    const row=[...input.first.attempts,...input.second.attempts][index++];
    assert.ok(row);
    return new Response(row.body,row);
  });
  const effects=input.effect?resumeSettings(input).tools.work:null;
  const agent=new ToolLoopAgent({model,toolCallConcurrency:wait?2:1,onError(){},
    maxRetries:input.retry?1:0,streamRetries:input.retry?1:undefined,
    stopWhen:stepCountIs(input.limit??20),
    toolApproval:input.decision?()=>({type:input.decision,reason:'policy'}):undefined,
    tools:{lookup:(input.dynamic?dynamicTool:tool)({
      ...(input.dynamic?{title:'City',metadata:{origin:'host'}}:{}),
      inputSchema:input.invalid?jsonSchema(input.schema,{validate:()=>({success:false,error:new Error('number expected')})}):z.object({city:z.string()}),
      toModelOutput:effects?.toModelOutput,
      execute:effects?.execute??(async (_,{toolCallId})=>{
        if(wait)await wait(toolCallId);
        if(toolCallId==='failed')throw 'work failed';
        return toolCallId;
      }),
    })}});
  const result=await agent.stream({prompt:'Hi'});
  for await(const part of result.fullStream)trace.push(['part',part]);
  if(input.effect||input.invalid){
    for(const step of await result.steps){
      trace.push(['step',step.content.filter(part=>part.type==='tool-error'||part.type==='tool-result')]);
    }
  }
  return trace;
}

function project([,...trace]){
  const requests=[],parts=[],approvals=new Map(),textIds=new Map();
  for(const [kind,event] of trace){
    if(kind==='post'||kind==='wait'){requests.push(event);continue}
    if(kind==='step'){parts.push([kind,event]);continue}
    assert.equal(kind,'part');
    if(event.id?.startsWith('aitxt-')&&event.type.startsWith('text-')){
      assert.match(event.id,/^aitxt-[a-zA-Z0-9]{24}$/);
      if(event.type==='text-start'){
        assert.ok(!textIds.has(event.id));
        textIds.set(event.id,'random-'+textIds.size);
      }
      assert.ok(textIds.has(event.id));
      event.id=textIds.get(event.id);
    }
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
      for(const effect of ['mapped','yield-ok','yield-empty','yield-failed'])add([effect],{dynamic,effect});
      const schema={type:'object',properties:{city:{type:'number'}},required:['city'],additionalProperties:false};
      for(const retry of [false,true])for(const invalid of [['a'],['a','b']]){
        add(invalid,{dynamic,invalid:true,schema,retry});
      }
      add(['slow','fast','third'],{dynamic,releaseAfter:2});
      add(['slow','failed','third'],{dynamic,releaseAfter:2});
    }
  }
  await compare('agent-parts',cases,capture,project);
}

export async function testAgentPartErrors(compare){
  const cases=[];
  for(const [provider,id] of Object.entries(ids)){
    const frame={
      chat:{error:{message:'failure',type:'fatal',code:400}},
      compatible:{error:{message:'failure',type:'fatal',code:400}},
      responses:{type:'error',sequence_number:1,code:'invalid_request_error',message:'failure',param:null},
      gemini:{error:{code:400,status:'INVALID_ARGUMENT',message:'failure'}},
      anthropic:{type:'error',error:{type:'invalid_request_error',message:'failure'}},
    }[provider];
    const partial=provider==='responses'?responses(['seen']).slice(0,2):
      provider==='anthropic'?claude(['seen']).slice(0,3):
      provider==='gemini'?[{candidates:[{index:0,content:{role:'model',parts:[{text:'seen'}]}}]}]:
        [{choices:[{index:0,delta:{content:'seen'}}]}];
    const http=status=>({status,statusText:'Failure',headers:{'content-type':'text/plain'},body:'failure'});
    const ok=stream(provider,['ok']);
    const call=stream(provider,[{id:'a',args:['{"city":"Rome"}']}]);
    for(const failure of [http(401),http(503),events([frame]),events([...partial,frame]),events(partial)]){
      for(const follow of [false,true]){
        const add=(attempts,retry=false)=>cases.push({provider,id,retry,
          first:{attempts:follow?[call]:attempts},second:{attempts:follow?attempts:[]}});
        add([failure]);
        if(failure.status===503||failure.status===200){
          add([failure,ok],true);
          add([failure,failure],true);
        }
      }
    }
  }
  await compare('agent-parts',cases,capture,project);
}
