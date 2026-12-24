import {setTimeout as startTimer,clearTimeout as stopTimer} from 'node:timers';
import {MockLanguageModelV4} from 'ai/test';
import * as ai from 'ai';
import { ToolLoopAgent, tool, dynamicTool, jsonSchema } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';

const ids = ['a','b','c'];
const answer = (id,approved,reason) => ({type:'tool-approval-response', approvalId:'request-'+id, approved, reason});

function messages({omit,answers,sources,effect}) {
  const idsForRun=effect?[effect]:ids;
  const calls = idsForRun.filter(id=>id!==omit).map(toolCallId=>({ type:'tool-call',toolName:'work',toolCallId,input:{} }));
  const requests = idsForRun.map(toolCallId=>({ type:'tool-approval-request',toolCallId,approvalId:'request-'+toolCallId,
    ...(sources && Object.hasOwn(sources,toolCallId)?{inputSchemaInput:sources[toolCallId]}:{}) }));
  return [{ role:'user', content:'hello' }, { role:'assistant', content:[...calls,...requests] }, {role:'tool',content:answers}];
}

export function completionGate(remaining) {
  if(!remaining)return;
  let release;
  const gate=new Promise(resolve=>{release=resolve});
  return async id=>{
    if(id==='slow'){
      let timer;
      const timeout=new Promise((_,reject)=>{
        timer=startTimer(()=>reject(Error('Concurrent tool did not finish')),5000);
      });
      try {await Promise.race([gate,timeout])}
      finally {stopTimer(timer)}
    }else if(--remaining===0)setImmediate(release);
  };
}

export function resumeSettings({veto,dynamic,metadata,effect,releaseAfter,held}) {
  const wait=completionGate(releaseAfter);
  const factory=dynamic?dynamicTool:tool;
  return {
    tools:{work:factory({
      title:dynamic?'Review':undefined,metadata,
      inputSchema:jsonSchema({type:'object'},{validate:value=>
        value && typeof value==='object' && !Array.isArray(value)
          ? {success:true,value} : {success:false,error:new Error('object expected')}}),
      execute:held?undefined:effect?.startsWith('yield')?async function* (){
        if(effect==='yield-empty')return;
        yield 'starting';
        if(effect==='yield-failed')throw 'work failed';
        yield {done:true};
      }:async (_input,{toolCallId})=>{
        if(wait)await wait(toolCallId);
        if(effect==='failed'||toolCallId==='failed')throw 'work failed';
        if(effect==='mapped')return {data:'visible'};
        return toolCallId;
      },
      toModelOutput:effect==='mapped'?()=>({type:'text',value:'for model'}):undefined,
    })},
    experimental_refineToolInput:{work:async input=>{
      if(input.operation==='reject')throw new Error('refinement failed');
      return input.operation==='normalize'?{}:input;
    }},
    toolApproval:({toolCall})=>veto && toolCall.toolCallId==='b' ? {type:'denied',reason:'changed'} : 'user-approval',
  };
}

function resumeAgent(model,input) {
  return new ToolLoopAgent({model,maxOutputTokens:1024,maxRetries:0,...resumeSettings(input)});
}

async function capture(input) {
  let request;
  const api = createOpenAI({apiKey:'fixture',fetch:async (_url,init)=>{
    request = JSON.parse(init.body);
    return Response.json({choices:[{index:0,message:{role:'assistant',content:'Done'},finish_reason:'stop'}]});
  }});
  try {
    await resumeAgent(api.chat('gpt-4.1-mini'),input).generate({messages:messages(input)});
    return request;
  } catch (e) {
    if (!['AI_InvalidToolApprovalError','AI_ToolCallNotFoundForApprovalError','AI_MissingToolResultsError'].includes(e.name)) throw e;
    const {name,message,approvalId,toolCallId,toolCallIds} = e;
    return {name,message,approvalId,toolCallId,toolCallIds};
  }
}

function revalidationCases(){
  const changed={operation:'changed'},reject={operation:'reject'},ok={operation:'normalize'};
  const list=[];
  for(const sources of [{a:changed,b:ok,c:reject},{a:ok,b:reject,c:null},{a:[],b:1,c:ok},
      {a:reject,b:changed,c:false},{a:ok,b:{},c:ok},{a:changed},{b:reject},{c:'bad'}]){
    for(const dynamic of [true,false])for(const veto of [true,false])for(const mask of [1,3,5,6,7]){
      const answers=[...ids].reverse().map((id,i)=>answer(id,!!(mask&(1<<i)),'user'));
      list.push({sources,answers,dynamic,veto,...(dynamic?{metadata:{origin:'host'}}:{})});
    }
  }
  return list;
}

export async function testAgentResume(compareAsync) {
  const cases = [];
  for (const order of ['abc','bac','cba','bca','cab','acb']) {
    for (let mask=0;mask<8;mask++) {
      const answers = [...order].map((id,i)=>answer(id,!!(mask & (1<<i)), i%2?'user':undefined));
      cases.push({answers},{answers,veto:true},{answers:[...answers,answer(order[0],!answers[0].approved)]});
    }
    cases.push({ answers:[answer(order[0],true)] }, { answers:[answer(order[0],true),answer(order[1],false)] });
  }
  for (const id of ['absent','constructor','__proto__']) cases.push({answers:[answer(id,true)]});
  for (const omit of ids) cases.push({omit,answers:ids.map(id=>answer(id,true))});
  await compareAsync('agent-resume',cases,capture);
  await compareAsync('agent-resume',revalidationCases(),capture);
}

function resumeModel() {
  return new MockLanguageModelV4({ doStream:async()=>({stream:ReadableStream.from([
      {type:'text-start',id:'t0'}, {type:'text-delta',id:'t0',delta:'Done'}, {type:'text-end',id:'t0'},
      {type:'finish',finishReason:{ unified:'stop',raw:'stop' },usage:{inputTokens:{},outputTokens:{}}},
    ])}) });
}

export async function testResumeUI(cwd,runner) {
  const { execFileSync } = await import('node:child_process');
  const assert = (await import('node:assert/strict')).default;
  const cases=[];
  for (let mask=0;mask<8;mask++) for (const veto of [false,true]) {
    cases.push({veto,answers:[...ids].reverse().map((id,i)=>answer(id,!!(mask & (1<<i)),'user'))});
  }
  for(const entry of revalidationCases()) for(const redact of [true,false]) cases.push({...entry,redact});
  for(const input of cases){
    const frames = execFileSync(runner,['resume-ui',JSON.stringify(input)],{cwd,encoding:'utf8',timeout:10000}).trim().split(/\r?\n\r?\n/);
    assert.equal(frames.pop(),'data: [DONE]');
    const actual = frames.map(frame=>JSON.parse(frame.slice(6)));
    const model=resumeModel();
    const result = await resumeAgent(model,input).stream({messages:messages(input)});
    const expected = [];
    for await (const chunk of result.toUIMessageStream({generateMessageId:()=> 'msg',redactToolErrors:input.redact})) expected.push(chunk);
    assert.deepEqual(actual,JSON.parse(JSON.stringify(expected)),JSON.stringify(input));
  }
  console.log('Resumed agent UI',cases.length,'matched');
}

export function testApprovalErrors(compare) {
  const types = ['InvalidToolApprovalError','InvalidToolApprovalSignatureError','ToolCallNotFoundForApprovalError','MissingToolResultsError'];
  const ids = ['', 'plain', 'nested/id', 'constructor', '__proto__', 'quoted" \n💬'];
  const cases = [];
  for (const type of types.slice(0,3)) for (const a of ids) for (const c of ids) {
    for (const reason of type === 'InvalidToolApprovalSignatureError' ? ['missing call','duplicate call','missing signature','invalid signature','☀'] : ['']) {
      cases.push([type,a,c,reason]);
    }
  }
  for (let count=0;count<=ids.length;count++) cases.push([types[3],'','','',ids.slice(0,count)]);
  compare('approval-error',cases,([name,approvalId,toolCallId,reason,toolCallIds])=>{
    const error = new ai[name]({approvalId,toolCallId,reason,toolCallIds});
    const plain = { ...error, name:error.name, message:error.message };
    const checks = types.flatMap(key=>[ai[key].isInstance(error),ai[key].isInstance(JSON.parse(JSON.stringify(plain)))]);
    return { error:JSON.parse(JSON.stringify(plain)),checks };
  });
}

export async function testResumeStream(compare) {
  const cases=revalidationCases();
  for(let mask=0;mask<8;mask++)for(const veto of [false,true]){
    cases.push({veto,answers:[...ids].reverse().map((id,i)=>answer(id,!!(mask&(1<<i)),'user'))});
  }
  for(const effect of ['mapped','failed','yield-ok','yield-empty','yield-failed'])for(const dynamic of [true,false]){
    cases.push({effect,dynamic,answers:[answer(effect,true)]});
  }
  await compare('resume-stream',cases,async input=>{
    const model=resumeModel();
    const result=await new ToolLoopAgent({model,...resumeSettings(input),toolCallConcurrency:1}).stream({messages:messages(input)});
    const trace=['resume'];
    for await(const part of result.fullStream){
      if(part.type==='start')trace.push(['start',null]);
      if(['tool-result','tool-error','tool-output-denied'].includes(part.type))trace.push(['tool',part]);
      if(part.type==='error')throw part.error;
    }
    trace.push(['result',await result.text]);
    return trace;
  });
}
