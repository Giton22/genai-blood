import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createOpenAI } from '@ai-sdk/openai';
import { tool, dynamicTool, ToolLoopAgent, jsonSchema } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';

function agent(model,fixture) {
  const { dynamic,metadata,title,value,error,mapped } = fixture;
  const factory = dynamic ? dynamicTool : tool;
  const work = factory({
    metadata,title,inputSchema:fixture.repair ? jsonSchema({type:'object',properties:{x:{type:'integer',const:42}},required:['x']},{
      validate:input=>input?.x===42 ? {success:true,value:input} : {success:false,error:new Error('expected 42')},
    }) : jsonSchema({type:'object'}),
    execute:fixture.yields ? async function* (_input,{toolCallId}) {
      yield* fixture.yields;
      if(toolCallId!=='success') throw error;
    } : async (_input,{toolCallId})=>{
      if (fixture.repair) return 42;
      if (toolCallId!=='success') throw error;
      return value;
    },
    toModelOutput:mapped ? ({toolCallId,output})=>{
      assert.equal(toolCallId,'success');
      assert.deepEqual(output,value);
      return mapped;
    } : undefined,
  });
  const repairToolCall = async ({toolCall})=>{
    switch (fixture.repair) {
      case 'replace': return {...toolCall,toolName:'work',input:'{"x":42}'};
      case 'unknown': return {...toolCall,toolName:'missing'};
      case 'bad': return {...toolCall,toolName:'work',input:'{}'};
      case 'failed': throw new Error('no repair');
      default: return null;
    }
  };
  return new ToolLoopAgent({model,tools:{work},maxOutputTokens:1024,maxRetries:0,
    repairToolCall:fixture.repair ? repairToolCall : undefined});
}

const call = id=>({type:'function',id,function:{name:'work',arguments:'{"x":42}'}});
function reply(ids) {
  const message = {role:'assistant',content:null,tool_calls:ids.map(call)};
  return {choices:[{index:0,message,finish_reason:'tool_calls'}]};
}
async function capture(fixture) {
  const requests = [];
  const model = createOpenAI({apiKey:'fixture',fetch:async (_url,init)=>{
    requests.push(JSON.parse(init.body));
    return Response.json(requests.length===1 ? fixture.first :
      {choices:[{index:0,message:{role:'assistant',content:'Done'},finish_reason:'stop'}]});
  }}).chat('gpt-4.1-mini');
  const result = await agent(model,fixture).generate({prompt:'hello'});
  assert.equal(requests.length,2);
  return {parts:result.steps[0].content,request:requests[1]};
}

const styles = [{},{title:'Run',metadata:{origin:'host'}},{dynamic:true},{dynamic:true,title:'Try',metadata:{origin:'host'}}];
const outputs = [{value:'hello'},{value:null},{value:[1,2]},
  {value:{large:true},mapped:{type:'text',value:'summary'}},
  {value:false,mapped:{type:'json',value:{ok:true}}},
  {value:0,mapped:{type:'error-json',value:{code:409}}},
  {value:{id:5},mapped:{type:'content',value:[{type:'text',text:'Snapshot'},
    {type:'file',mediaType:'image/png',data:{type:'data',data:'iVBORw=='}}]}}];
const errors = ['unavailable',false,null,42,{code:'missing',retry:false}];

const generators=[[],[null],[false],['a','b'],[1,{answer:42}],['',0,[1,2],null]].map(yields=>({
  yields,value:yields.at(-1),error:'interrupted',
  ...(yields.length>=2?{mapped:{type:'text',value:'final only'}}:{}),
}));

export async function testExecution(compareAsync,cwd,runner) {
  const cases = [];
  for (const style of styles) for (const output of outputs) {
    for (const error of errors) for (const parallel of [false,true]) {
      cases.push({...style,...output,error,parallel,first:reply(parallel?['fail','success']:['success','fail'])});
    }
  }
  await compareAsync('execution',cases,capture);
  const iterable=[];
  for(const style of styles) for(const output of generators) for(const parallel of [false,true]) {
    for(const id of ['success','fail']) iterable.push({...style,...output,parallel,first:reply([id])});
  }
  await compareAsync('execution',iterable,capture);
  const invalidCases = [];
  for (const style of styles) for (const repair of ['none','unknown','bad','replace','failed']) {
    for (const [name,args] of [['work','{}'],['work','{"x":'],['work','{oops'],['work',' '],['work','42'],
      ['work','{"x":41}'],['work','{"__proto__":{}}'],['missing','{"x":1}'],['other','false'],['other','[]'],
      ['other','null'],['other','[1,2]'],['work',''],
      ['constructor','{}'],['work','{ "x" : 42 }']]) {
      const first=reply(['success','invalid']);
      first.choices[0].message.tool_calls[1].function = {name,arguments:args};
      invalidCases.push({...style,repair,first});
    }
  }
  await compareAsync('execution',invalidCases,capture);
  const streamed = ['success','fail'].map(id=>({id,toolName:'work',input:'{"x":42}'}));
  for (const repair of ['none','unknown','bad','replace','failed']) {
    for (const [toolName,input] of [['work','{}'],['other','{"x":1}'],['work','{oops']]) {
      streamed.push({id:'invalid',toolName,input,repair});
    }
  }
  for (const output of generators) for (const id of ['success','fail']) {
    streamed.push({id,toolName:'work',input:'{"x":42}',output});
  }
  for (const style of styles) for (const redact of [false,true]) for (const {id,toolName,input,repair,output} of streamed) {
    const source=output??{...outputs[3],error:errors.at(-1)};
    const fixture = repair ? {...style,redact,repair} : {...style,redact,...source};
    const delta = {index:0,...call(id),function:{name:toolName,arguments:input}};
    const first = {choices:[{delta:{tool_calls:[delta]},finish_reason:'tool_calls'}]};
    const frames = execFileSync(runner,['execution-ui',JSON.stringify({...fixture,first})],{cwd,encoding:'utf8',timeout:10000}).trim().split(/\r?\n\r?\n/);
    assert.equal(frames.pop(),'data: [DONE]');
    const actual = frames.map(frame=>JSON.parse(frame.slice(6)));
    let step = 0;
    const model = new MockLanguageModelV4({doStream:async()=>{
      const parts = step++===0 ? [{type:'tool-call',toolName,toolCallId:id,input}] :
        [{type:'text-start',id:'t0'},{type:'text-delta',id:'t0',delta:'Done'},{type:'text-end',id:'t0'}];
      parts.push({type:'finish',finishReason:step===1 ? {unified:'tool-calls',raw:'tool_calls'}:{unified:'stop',raw:'stop'},
        usage:{inputTokens:{},outputTokens:{}}});
      return {stream:ReadableStream.from(parts)};
    }});
    const result = await agent(model,fixture).stream({prompt:'hello'});
    const expected = [];
    for await (const chunk of result.toUIMessageStream({generateMessageId:()=> 'msg',redactToolErrors:redact})) expected.push(chunk);
    assert.deepEqual(actual,JSON.parse(JSON.stringify(expected)),JSON.stringify(fixture));
  }
  console.log('Tool execution UI',styles.length*2*streamed.length,'matched');
}
