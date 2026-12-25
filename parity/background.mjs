import {project} from './replay-agent.mjs';
import assert from 'node:assert/strict';
import {experimental_createSteering,generateText,streamText,tool,jsonSchema,stepCountIs} from 'ai';
import {createAnthropic} from '@ai-sdk/anthropic';

const usage={input_tokens:1,output_tokens:1};
const final=[{type:'text',text:'done'}];
const message=(model,content=final,id='msg-1')=>({type:'message',role:'assistant',id,model,content,
  stop_reason:content.some(part=>part.type==='tool_use')?'tool_use':'end_turn',usage});

function declarations(provider,input,execute,convert) {
  const toModelOutput=input.mapped?convert:undefined;
  const work=tool({inputSchema:jsonSchema({type:'object'}),execute,toModelOutput,
    providerOptions:input.async?{anthropic:{async:true}}:undefined});
  const tools=input.omit?{work}:{work,wait:provider.tools.wait_20261101({maxWaitSeconds:input.maxWaitSeconds})};
  if(input.mixed) tools.local=tool({inputSchema:jsonSchema({type:'object'}),toModelOutput,
    execute:input.iterable?async function*(){yield 'starting';yield 'quick'}:async()=>'quick'});
  return tools;
}

async function wire(input) {
  const {model='claude-new',status,output}=input;
  let sent;
  const provider=createAnthropic({apiKey:'fixture',fetch:async(url,init)=>{
    sent={body:JSON.parse(init.body),beta:new Headers(init.headers).get('anthropic-beta')??undefined};
    return Response.json(message(model));
  }});
  const messages=[{role:'user',content:'Hi'}];
  if(output){
    const part={toolName:'work',toolCallId:'a'};
    messages.push({role:'assistant',content:[{type:'tool-call',...part,input:{}}]},
      {role:'tool',content:[{type:'tool-result',...part,output,providerOptions:status?{anthropic:{status}}:undefined}]});
  }
  try{
    await generateText({model:provider(model),tools:declarations(provider,input,async()=>42),
      messages,maxOutputTokens:1024,maxRetries:0,stopWhen:stepCountIs(1)});
  }catch(error){
    assert.equal(sent,undefined);
    assert.match(error.name,/InvalidArgumentError|TypeValidationError|UnsupportedFunctionalityError/);
    return false;
  }
  return sent;
}

export async function testBackground(compare) {
  const cases=[];
  for(const model of ['claude-new','claude-opus-4-7','claude-opus-4-8','claude-sonnet-4-6','claude-sonnet-4-5-20250929'])
    for(const maxWaitSeconds of [undefined,0,1,3,86400,86401]) for(const async of [true,false])
      cases.push({model,maxWaitSeconds,async});
  for(const output of [{type:'text',value:'text'},{type:'json',value:{n:2}},
      {type:'error-json',value:{error:3}},{type:'error-text',value:'failed'},
      {type:'content',value:[{type:'text',text:'answer'}]}])
    for(const status of [undefined,'running','completed','failed'])
      for(const async of [true,false]) for(const omit of [true,false])
        cases.push({output,status,async,omit});
  await compare('wait-wire',cases,wire);
  await compare('background',agentCases(),run);
  // The outputs of a step are converted when it ends: its own first, then those of earlier steps.
  const mapped=agentCases().map(item=>({...item,mapped:true}));
  await compare('background',mapped,run);
  await compare('background',mapped.filter(item=>!item.mixed||item.limit===1).map(item=>({...item,stream:true})),run,
    trace=>trace.filter(([kind])=>kind==='mapped'||kind==='body'));
  const streams=agentCases().map(item=>({...item,stream:true}));
  const concurrent=item=>item.mixed&&item.limit>1;
  await compare('background',streams.filter(x=>!concurrent(x)),run,project);
  await compare('background',streams.filter(concurrent),run,concurrentTrace);
}

// Check the local completion order before comparing independent calls across
// runtimes. Only adjacent foreground outputs can race within a single step.
function concurrentTrace(trace){
  const {stream}=project(trace);
  const late=new Set(stream.flatMap(([kind,event])=>kind==='ui'?event.lateToolCallIds??[]:[]));
  const isOutput=([kind,event])=>kind==='ui'&&event.type.startsWith('tool-output-');
  const ids=rows=>rows.map(([,event])=>event.toolCallId);
  assert.deepEqual(ids(stream.filter(([kind])=>kind==='output')),
    ids(stream.filter(row=>isOutput(row)&&!row[1].preliminary)));
  const group=row=>row&&!late.has(row[1]?.toolCallId)&&(isOutput(row)||row[0]==='output')?row[0]:null;
  for(let i=0;i<stream.length;){
    const type=group(stream[i]);
    if(!type){i++;continue}
    let end=i+1;
    while(group(stream[end])===type) end++;
    const rows=stream.slice(i,end).sort((a,b)=>a[1].toolCallId.localeCompare(b[1].toolCallId));
    stream.splice(i,end-i,...rows);
    i=end;
  }
  return stream;
}

const call=(id,name,input={})=>({id,name,input,type:'tool_use'});
function agentCases(){
  const cases=[];
  for(const limit of [1,2]) for(const options of [{value:'ok'},{value:{temperature:12}},{error:true}]) {
    const work=call('a','work'),wait=call('b','wait'),poll=call('c','wait',{timeout_seconds:0});
    const base={async:true,limit,...options};
    for(const settings of [
      {sequence:[[work],[wait]]},
      {sequence:[[{...work,caller:{type:'direct'}}],[wait]]},
      {sequence:[[{...work,caller:{type:'code_execution_20250825',tool_id:'code'}}]],release:0},
      {sequence:[[{...work,caller:{type:'code_execution_20260120',tool_id:'code'}}]],release:0},
      {sequence:[[work],[]]},
      {sequence:[[work],[poll],[wait]],release:2},
      {sequence:[[work],final]},
      {sequence:[[work],[wait]],steps:2},
      {sequence:[[work]],steps:1,release:0},
      {sequence:[[work]],async:false,release:0},
      {sequence:[[wait]]},
      {sequence:[[work,wait],[call('d','wait')]]},
    ]) cases.push({...base,...settings});
  }
  for(const limit of [1,2]) for(const iterable of [false,true]) for(const options of [{value:'ok'},{error:true}]) {
    const work=call('a','work'),wait=call('b','wait'),local=call('x','local');
    const base={async:true,limit,mixed:true,iterable,...options};
    for(const settings of [
      {sequence:[[local,work],[wait]]},
      {sequence:[[wait,local,work],[call('d','wait')]]},
      {sequence:[[local,wait,work],[call('d','wait')]]},
      {sequence:[[work,local],[wait]],release:limit===1?0:1},
      {sequence:[[work],[local],[wait]],release:limit===1?1:2,steps:limit===1?2:4},
      {sequence:[[local],[work],[wait]],release:2},
      {sequence:[[work],[wait,local]],steps:2},
      {sequence:[[local,work]],steps:1,release:0},
    ]) cases.push({...base,...settings});
  }
  for(const limit of [1,2]) for(const options of [{value:'ok'},{value:{temperature:12}},{error:true}]) {
    const work=call('a','work'),another=call('z','work'),wait=call('b','wait'),later=call('d','wait');
    const poll=call('c','wait',{timeout_seconds:0}),local=call('x','local');
    const base={async:true,limit,steps:5,release:1,releaseSecond:2,...options};
    for(const settings of [
      {sequence:[[work,another],[wait],[later]]},
      {sequence:[[work,another],[],[]]},
      {sequence:[[work,another],[wait],[]]},
      {sequence:[[work,another],[],[later]]},
      {sequence:[[work,another],[poll],[wait],[later]],release:2,releaseSecond:3},
      {sequence:[[work],[another],[wait],[later]],release:2,releaseSecond:3},
      {sequence:[[local,work,another],[wait],[later]],mixed:true,iterable:true},
      {sequence:[[work,another],[wait],[later]],steps:3},
    ]) {
      const item={...base,...settings};
      cases.push(item);
      if(limit===2) cases.push({...item,release:item.releaseSecond,releaseSecond:item.release});
    }
  }
  for(const limit of [1,2]) for(const options of [{value:'ok'},{error:true}]) {
    const work=call('a','work'),wait=call('b','wait'),local=call('x','local');
    const base={async:true,limit,steps:5,mixed:true,...options};
    for(const active of [[],['wait'],['work'],['work','local'],['local'],['local','wait']]){
      cases.push({...base,sequence:[[work],active.length?[wait]:final],active});
      cases.push({...base,sequence:[[work],[wait]],active,changeAt:2});
      if(limit===2&&active.includes('local')){
        cases.push({...base,sequence:[[work],[local],[wait]],release:2,active});
      }
    }
  }
  for(const limit of [1,2]) for(const options of [{value:'ok'},{error:true}]) for(const steer of [['start over'],['first','second']]) {
    const work=call('a','work'),wait=call('b','wait'),later=call('d','wait');
    for(const turn of [[wait],[],final,[call('b','wait',{timeout_seconds:4})]]){
      cases.push({sequence:[[work],turn,[later]],async:true,steer,limit,release:2,...options});
    }
  }
  for(const turn of [[call('b','wait')],[],final,[call('b','wait',{timeout_seconds:4})]]){
    cases.push({sequence:[[call('a','work')],turn,[call('d','wait')]],async:true,
      steer:['arrived during wait'],delayed:true,limit:1,release:2,value:'ok'});
  }
  return cases;
}

function streamBody(response) {
  const frames=[{type:'message_start',message:{...response,content:[],stop_reason:null,stop_sequence:null}}];
  for(const [index,part] of response.content.entries()){
    const text=part.type==='text';
    const content_block=text?{type:'text',text:''}:{...part,input:{}};
    const delta=text?{type:'text_delta',text:part.text}:{type:'input_json_delta',partial_json:JSON.stringify(part.input)};
    frames.push({type:'content_block_start',index,content_block},{type:'content_block_delta',index,delta},
      {type:'content_block_stop',index});
  }
  frames.push({type:'message_delta',delta:{stop_reason:response.stop_reason,stop_sequence:null},
    usage:{output_tokens:1}},{type:'message_stop'});
  return frames.map(frame=>'event: '+frame.type+'\ndata: '+JSON.stringify(frame)+'\n\n').join('');
}

async function run(input){
  const events=['background'];
  const steering=input.steer?experimental_createSteering():undefined;
  const deliveries=[];
  let release,releaseSecond;
  const gate=new Promise(resolve=>release=resolve);
  const second=new Promise(resolve=>releaseSecond=resolve);
  input.responses=[];
  const model='claude-new';
  const provider=createAnthropic({apiKey:'fixture',fetch:async(url,init)=>{
    const step=input.responses.length;
    events.push(['body',JSON.parse(init.body)]);
    if(step===1&&steering){
      const send=()=>input.steer.forEach((text,i)=>deliveries.push(steering.steer(text,{id:'s'+i})));
      if(input.delayed) setTimeout(send,25);
      else send();
    }
    if(step===(input.release??1)) release();
    if(step===input.releaseSecond) releaseSecond();
    const response=message(model,input.sequence[step],'msg-'+step);
    if(input.stream){
      const body=streamBody(response);
      input.responses.push(body);
      return new Response(body,{headers:{'Content-Type':'text/event-stream'}});
    }
    input.responses.push(response);
    return Response.json(response);
  }});
  const tools=declarations(provider,input,async(_args,{toolCallId})=>{
    if(toolCallId==='z'){
      await second;
      return 'second';
    }
    await gate;
    if(input.error) throw 'worker error';
    return input.value;
  },({toolCallId,output})=>{events.push(['mapped',{toolCallId,output}]);return {type:'text',value:'for '+toolCallId}});
  const result=await (input.stream?streamText:generateText)({model:provider(model),tools,prompt:'Hi',maxOutputTokens:1024,maxRetries:0,
    experimental_steering:steering,
    prepareStep:({stepNumber})=>input.active&&stepNumber>=(input.changeAt??1)?{activeTools:input.active}:undefined,
    toolCallConcurrency:input.limit,stopWhen:stepCountIs(input.steps??4)});
  if(input.stream){
    for await(const part of result.toUIMessageStream({generateMessageId:()=> 'r'})) events.push(['ui',part]);
    events.push(['done',null]);
  }
  for(const step of await result.steps){
    events.push(['text',step.text]);
    for(const call of step.toolCalls) events.push(['call',call]);
    for(const part of step.content) if(['tool-result','tool-error'].includes(part.type)) events.push(['output',part]);
  }
  for(const outcome of await Promise.all(deliveries))events.push(['delivery',outcome]);
  return events;
}
