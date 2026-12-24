import {createOpenAI} from '@ai-sdk/openai';
import {ToolLoopAgent,tool,dynamicTool,jsonSchema} from 'ai';

function inputCase(pattern){
  const calls=new Map();
  const frames=[];
  for(const [id,name,args] of pattern){
    const index=calls.has(id)?[...calls.keys()].indexOf(id):calls.size;
    const update={index,function:{arguments:args}};
    if(!calls.has(id)){
      Object.assign(update,{id,type:'function'});
      update.function.name=name;
      calls.set(id,{id,type:'function',function:{name,arguments:''}});
    }
    calls.get(id).function.arguments+=args;
    frames.push({choices:[{index:0,delta:{tool_calls:[update]},finish_reason:null}]});
  }
  frames.push({choices:[{index:0,delta:{},finish_reason:'tool_calls'}]});
  const first={choices:[{index:0,message:{role:'assistant',content:null,tool_calls:[...calls.values()]},finish_reason:'tool_calls'}]};
  return {first,frames:sse(frames)};
}

function sse(frames){
  return frames.map(frame=>'data: '+JSON.stringify(frame)+'\n\n').join('')+'data: [DONE]\n\n';
}

async function capture({first,frames,repair,change,stream,replay}){
  const trace=['inputs'];
  let step=0;
  const model=createOpenAI({apiKey:'fixture',fetch:async()=>{
    if(!stream)return Response.json(step++===0?first:{choices:[{index:0,message:{role:'assistant',content:'Done'},finish_reason:'stop'}]});
    const body=step++===0?frames:sse([{choices:[{index:0,delta:{content:'Done'},finish_reason:'stop'}]}]);
    return new Response(body,{headers:{'content-type':'text/event-stream'}});
  }}).chat('gpt-4.1-mini');
  const callbacks=name=>{
    const report=(kind,{toolCallId,messages,context},data=null)=>trace.push([kind,[name,toolCallId,messages.at(-1).content,data,context]]);
    return {
      inputSchema:jsonSchema({type:'object'}),
      onInputStart:async info=>{report('start',info)},
      onInputDelta:async info=>{report('delta',info,info.inputTextDelta)},
      onInputAvailable:async info=>{report('available',info,info.input)},
      execute:async (_,{toolCallId,context})=>{trace.push(['run',[toolCallId,context]]);return true},
    };
  };
  const agent=new ToolLoopAgent({
    model,toolCallConcurrency:1,maxRetries:0,streamRetries:replay?1:undefined,
    toolsContext:{work:'local-work',other:'local-other',missing:'unavailable'},
    tools:{work:tool(callbacks('work')),other:dynamicTool(callbacks('other'))},
    repairToolCall:repair?async ({toolCall})=>({...toolCall,toolName:'work',input:'{"fixed":true}'}):undefined,
    experimental_refineToolInput:change?{work:()=>({refined:true})}:undefined,
  });
  const result=stream?await agent.stream({prompt:'hello'}):await agent.generate({prompt:'hello'});
  if(stream)await result.consumeStream();
  return trace;
}

export async function testToolInputs(compareAsync){
  const a=['a','work','{}'],b=['b','other','{"x":2}'],c=['c','missing','{}'];
  const start=['a','work','{"x":'],end=['a',null,'1}'],bad=['b','other','{oops'];
  const cases=[];
  for(const pattern of [[a],[b],[c],[bad],[a,b],[b,a],[start,end],[start,b,end],[start,c,end],[c,b,a],
      [a,bad],[bad,a],[['a','work',''],end],[['a','work',''],['a',null,'{"text":"🌍"}']],
      [start,['b','other','{"text":"'],end,['b',null,'hello"}']]]){
    const fixture=inputCase(pattern);
    for(const repair of [true,false])for(const change of [true,false]){
      cases.push({...fixture,repair,change});
      for(const replay of [true,false])cases.push({...fixture,stream:true,replay,repair,change});
    }
  }
  await compareAsync('input-events',cases,capture);
}
