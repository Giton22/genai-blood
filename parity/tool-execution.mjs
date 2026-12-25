import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createOpenAI } from '@ai-sdk/openai';
import { InvalidToolInputError, tool, dynamicTool, ToolLoopAgent, jsonSchema, toolSearch } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';

function agent(model,fixture) {
  const { dynamic,metadata,title,value,error,mapped } = fixture;
  const factory = dynamic ? dynamicTool : tool;
  const work = factory({
    metadata,title,needsApproval:fixture.ask,inputSchema:fixture.repair && fixture.refine!=='repairable' ? jsonSchema({type:'object',properties:{x:{type:'integer',const:42}},required:['x']},{
      validate:input=>input?.x===42 ? {success:true,value:input} : {success:false,error:new Error('expected 42')},
    }) : jsonSchema({type:'object'}),
    execute:fixture.yields ? async function* (_input,{toolCallId}) {
      yield* fixture.yields;
      if(toolCallId!=='success') throw error;
    } : async (_input,{toolCallId})=>{
      if (fixture.refine) return _input;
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
  const tools={work};
  if(fixture.searches){
    for(const name of ['alpha','beta','gamma']) tools[name]=tool({
      inputSchema:jsonSchema({type:'object'}),description:'find '+name,deferLoading:true,
    });
    const reversed=({tools})=>['unknown',...tools.reverse().flatMap(t=>[t.name,t.name])];
    for(const {name,maxResults,reverse,host} of fixture.searches) {
      const rank=async ({query,tools})=>{
        await Promise.resolve();
        if(query==='reject') throw 'ranking failed';
        if(query==='none') return [];
        return name==='ranked'?reversed({tools}):['unknown',query,query,'beta'];
      };
      tools[name]=toolSearch({maxResults,search:host?rank:reverse?reversed:undefined});
    }
  }
  return new ToolLoopAgent({model,tools,maxOutputTokens:1024,maxRetries:0,
    experimental_refineToolInput:fixture.refine ? {work:async input=>{
      if(fixture.refine==='reject')throw new Error('refinement failed');
      if(fixture.refine==='identity')return input;
      if(fixture.refine==='repairable'&&input.x===1){
        throw new InvalidToolInputError({toolName:'work',toolInput:JSON.stringify(input),message:'fix input'});
      }
      return {x:43,original:input};
    }} : undefined,
    _internal:{generateId:()=> 'approval-success'},
    toolCallConcurrency:Object.hasOwn(fixture,'toolCallConcurrency')?fixture.toolCallConcurrency:fixture.parallel?2:1,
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

function mixedCalls() {
  const cases=[];
  for(const maxResults of [1,3]) for(const toolCallConcurrency of [1,2,4]) {
    const searches=[{name:'discover',maxResults}];
    const query=(id,query)=>({id,type:'function',function:{name:'discover',arguments:JSON.stringify({query})}});
    const a=query('first','find'), b=query('second','beta'), c=query('last','missing');
    for(const calls of [[a,call('success')],[call('success'),b,a,call('fail')],[c,a,b],[a,b,c,call('success'),call('fail')]]) {
      cases.push({searches,calls,toolCallConcurrency});
    }
  }
  for(const toolCallConcurrency of [1,2,4]) {
    const searches=[{name:'discover',maxResults:1},{name:'reverse',maxResults:2,reverse:true}];
    const query=(id,name,query)=>({id,type:'function',function:{name,arguments:JSON.stringify({query})}});
    const a=query('first','discover','find'), b=query('second','reverse','unmatched');
    for(const calls of [[a,b],[b,call('success'),a],[a,call('fail'),b,call('success')],[b,call('success')]]) {
      cases.push({searches,calls,toolCallConcurrency});
    }
  }
  for(const toolCallConcurrency of [1,2,4]) {
    const searches=[{name:'ranked',maxResults:2,host:true},{name:'related',maxResults:1,host:true}];
    const query=(id,name,query)=>({id,type:'function',function:{name,arguments:JSON.stringify({query})}});
    const a=query('first','ranked','anything'), b=query('second','related','alpha');
    const c=query('third','ranked','reject'), d=query('last','related','none');
    for(const calls of [[a,b],[d,c],[c,call('fail'),a,b],[b,call('success'),c,d,a]]) {
      cases.push({searches,calls,toolCallConcurrency});
    }
  }
  for(const toolCallConcurrency of [1,2]) {
    const searches=[{name:'discover',maxResults:2}];
    const sample=(id,args)=>({id,type:'function',function:{name:'discover',arguments:JSON.stringify(args)}});
    for(const input of [{query:''},{query:'find',extra:1},{query:1},{query:false},{query:null},{},null,[],{query:[]}]) {
      cases.push({searches,calls:[sample('test',input),sample('next',{query:'beta'})],toolCallConcurrency,sdk:true});
    }
  }
  return cases;
}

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
    for(const ids of [['success'],['fail'],['success','fail']]) iterable.push({...style,...output,parallel,first:reply(ids)});
  }
  await compareAsync('execution',iterable,capture);
  const limits=[null,1,2,3,7,50,1e30];
  const limited=[];
  for(const toolCallConcurrency of limits) for(const style of styles) for(const output of generators) {
    limited.push({...style,...output,toolCallConcurrency,first:reply(['one','two','success','three','four'])});
  }
  await compareAsync('execution',limited,capture);
  await compareAsync('tool-limit',[...limits,0,-1,-0.5,1.25,{},[1],true,false,'1',''],async toolCallConcurrency=>{
    const model=new MockLanguageModelV4({doGenerate:async()=>({content:[{type:'text',text:'ok'}],
      finishReason:{unified:'stop',raw:'stop'},usage:{inputTokens:{},outputTokens:{}},warnings:[]})});
    try {
      await agent(model,{toolCallConcurrency}).generate({prompt:'hello'});
      return true;
    } catch(error) {
      return {...error,message:error.message};
    }
  });
  const mixed=[];
  for(const style of styles) for(const {calls,...settings} of mixedCalls()) {
    const first=reply([]);
    first.choices[0].message.tool_calls=calls;
    mixed.push({...style,...settings,...generators[4],first});
  }
  await compareAsync('execution',mixed,capture);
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
  const refinements=[];
  for(const refine of ['change','identity','reject','repairable']) {
    for(const repair of ['none','replace','failed']){
      for(const [name,args] of [['work','{"x":42}'],['work','{"x":1}'],['work','{"x":41}'],
          ['other','{}'],['work','{oops'],['work','{"x":42,"other":"🌏"}']]){
        const first=reply(['success','next']);
        first.choices[0].message.tool_calls[1].function={name,arguments:args};
        for(const style of styles)refinements.push({...style,refine,repair,first});
      }
    }
  }
  await compareAsync('execution',refinements,capture);
  const streamed = ['success','fail'].map(id=>({id,toolName:'work',input:'{"x":42}'}));
  for (const repair of ['none','unknown','bad','replace','failed']) {
    for (const [toolName,input] of [['work','{}'],['other','{"x":1}'],['work','{oops']]) {
      streamed.push({id:'invalid',toolName,input,repair});
    }
  }
  for (const output of generators) for (const id of ['success','fail']) {
    streamed.push({id,toolName:'work',input:'{"x":42}',output});
  }
  for (const output of generators) for(const parallel of [true,false]) {
    streamed.push({ids:['success','fail'],toolName:'work',input:'{"x":42}',output,parallel});
  }
  for (const output of generators) for(const toolCallConcurrency of [1,2,3]) {
    streamed.push({ids:['one','two','success','three','four'],toolName:'work',input:'{"x":42}',output,
      toolCallConcurrency,parallel:toolCallConcurrency===1});
  }
  for(const refine of ['change','identity','reject','repairable']){
    for(const ask of [true,false]){
      for(const [toolName,input] of [['work','{"x":42}'],['work','{"x":1}'],['other','{}']]){
        streamed.push({id:'success',refine,ask,toolName,input,repair:'replace'});
      }
    }
  }
  for(const options of mixedCalls()) streamed.push({...options,output:generators[4]});
  const run=promisify(execFile), jobs=[];
  for (const style of styles) for (const redact of [false,true]) for (const entry of streamed) jobs.push([style,redact,entry]);
  const one = async ([style,redact,entry]) => {
    const {id,ids=[id],toolName,input,repair,output,parallel,toolCallConcurrency}=entry;
    const source=output??{...outputs[3],error:errors.at(-1)};
    const fixture = repair ? {...style,redact,repair} : {...style,redact,...source,parallel};
    if(toolCallConcurrency!=null) fixture.toolCallConcurrency=toolCallConcurrency;
    if(entry.refine) Object.assign(fixture,{refine:entry.refine,ask:entry.ask});
    if(entry.searches) fixture.searches=entry.searches;
    if(entry.sdk) fixture.sdk=true;
    const calls=entry.calls??ids.map(key=>({...call(key),function:{name:toolName,arguments:input}}));
    const tool_calls=calls.map((item,index)=>({index,...item}));
    const first = {choices:[{index:0,delta:{tool_calls},finish_reason:'tool_calls'}]};
    const frames = (await run(runner,['execution-ui',JSON.stringify({...fixture,first})],{cwd,encoding:'utf8',timeout:10000})).stdout.trim().split(/\r?\n\r?\n/);
    assert.equal(frames.pop(),'data: [DONE]');
    const actual = frames.map(frame=>JSON.parse(frame.slice(6)));
    let step = 0;
    const model = new MockLanguageModelV4({doStream:async()=>{
      const parts = step++===0 ? calls.map(item=>({type:'tool-call',toolName:item.function.name,
        toolCallId:item.id,input:item.function.arguments})) :
        [{type:'text-start',id:'t0'},{type:'text-delta',id:'t0',delta:'Done'},{type:'text-end',id:'t0'}];
      parts.push({type:'finish',finishReason:step===1 ? {unified:'tool-calls',raw:'tool_calls'}:{unified:'stop',raw:'stop'},
        usage:{inputTokens:{},outputTokens:{}}});
      return {stream:ReadableStream.from(parts)};
    }});
    const provider=fixture.sdk?createOpenAI({apiKey:'fixture',fetch:async ()=>{
      const event=step++===0?first:{choices:[{index:0,delta:{content:'Done'},finish_reason:'stop'}]};
      return new Response('data: '+JSON.stringify(event)+'\n\ndata: [DONE]\n\n',
        {headers:{'content-type':'text/event-stream'}});
    }}).chat('gpt-4.1-mini'):model;
    const result = await agent(provider,fixture).stream({prompt:'hello'});
    const expected = [];
    for await (const chunk of result.toUIMessageStream({generateMessageId:()=> 'msg',redactToolErrors:redact})) expected.push(chunk);
    const ordered=frames=>{
      if(toolCallConcurrency!=null?toolCallConcurrency===1:!parallel) return frames;
      // The scheduler can interleave independent calls. Preserve each call's
      // complete sequence and require all outputs to precede finish-step.
      const outputs=frames.filter(frame=>frame.type.startsWith('tool-output-'));
      outputs.sort((a,b)=>a.toolCallId.localeCompare(b.toolCallId));
      return frames.map(frame=>frame.type.startsWith('tool-output-')?outputs.shift():frame);
    };
    assert.deepEqual(ordered(actual),ordered(JSON.parse(JSON.stringify(expected))),JSON.stringify(fixture));
  };
  // Four cases run at a time. The first failure ends the test.
  let next=0;
  await Promise.all(Array.from({length:4},async()=>{ while(next<jobs.length) await one(jobs[next++]); }));
  console.log('Tool execution UI',styles.length*2*streamed.length,'matched');
}
