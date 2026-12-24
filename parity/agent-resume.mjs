import * as ai from 'ai';
import { ToolLoopAgent, tool, jsonSchema } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';

const ids = ['a','b','c'];
const answer = (id,approved,reason) => ({type:'tool-approval-response', approvalId:'request-'+id, approved, reason});

function messages({omit,answers}) {
  const calls = ids.filter(id=>id!==omit).map(toolCallId=>({ type:'tool-call',toolName:'work',toolCallId,input:{} }));
  const requests = ids.map(toolCallId=>({ type:'tool-approval-request',toolCallId,approvalId:'request-'+toolCallId }));
  return [{ role:'user', content:'hello' }, { role:'assistant', content:[...calls,...requests] }, {role:'tool',content:answers}];
}

function resumeAgent(model,veto) {
  return new ToolLoopAgent({
    model, maxOutputTokens:1024, maxRetries:0,
    tools:{ work:tool({inputSchema:jsonSchema({type:'object'}), execute:async (_input,{toolCallId})=>toolCallId}) },
    toolApproval:({toolCall})=>veto && toolCall.toolCallId==='b' ? {type:'denied',reason:'changed'} : 'user-approval',
  });
}

async function capture(input) {
  let request;
  const api = createOpenAI({apiKey:'fixture',fetch:async (_url,init)=>{
    request = JSON.parse(init.body);
    return Response.json({choices:[{index:0,message:{role:'assistant',content:'Done'},finish_reason:'stop'}]});
  }});
  try {
    await resumeAgent(api.chat('gpt-4.1-mini'),input.veto).generate({messages:messages(input)});
    return request;
  } catch (e) {
    if (!['AI_InvalidToolApprovalError','AI_ToolCallNotFoundForApprovalError','AI_MissingToolResultsError'].includes(e.name)) throw e;
    const {name,message,approvalId,toolCallId,toolCallIds} = e;
    return {name,message,approvalId,toolCallId,toolCallIds};
  }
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
}

export async function testResumeUI(cwd,runner) {
  const { MockLanguageModelV4 } = await import('ai/test');
  const { execFileSync } = await import('node:child_process');
  const assert = (await import('node:assert/strict')).default;
  for (let mask=0;mask<8;mask++) for (const veto of [false,true]) {
    const input={ veto, answers:[...ids].reverse().map((id,i)=>answer(id,!!(mask & (1<<i)),'user')) };
    const frames = execFileSync(runner,['resume-ui',JSON.stringify(input)],{cwd,encoding:'utf8',timeout:10000}).trim().split(/\r?\n\r?\n/);
    assert.equal(frames.pop(),'data: [DONE]');
    const actual = frames.map(frame=>JSON.parse(frame.slice(6)));
    const model = new MockLanguageModelV4({ doStream:async()=>({stream:ReadableStream.from([
      {type:'text-start',id:'t0'}, {type:'text-delta',id:'t0',delta:'Done'}, {type:'text-end',id:'t0'},
      {type:'finish',finishReason:{ unified:'stop',raw:'stop' },usage:{inputTokens:{},outputTokens:{}}},
    ])}) });
    const result = await resumeAgent(model,veto).stream({messages:messages(input)});
    const expected = [];
    for await (const chunk of result.toUIMessageStream({generateMessageId:()=> 'msg'})) expected.push(chunk);
    assert.deepEqual(actual,JSON.parse(JSON.stringify(expected)),JSON.stringify(input));
  }
  console.log('Resumed agent UI 16 matched');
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
