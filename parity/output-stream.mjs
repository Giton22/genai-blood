import {streamText} from 'ai';
import {outputModel} from './output-wire.mjs';
import {outputFixture} from './output.mjs';
import {specs,toolset} from './output-results.mjs';

const sse=rows=>rows.map(row=>'data: '+JSON.stringify(row)+'\n\n').join('');
function anthropicFrames(text,fallback){
  const block=(index,content,fragments)=>[
    {type:'content_block_start',index,content_block:content},
    ...fragments.map(fragment=>({type:'content_block_delta',index,delta:content.type==='text'?
      {type:'text_delta',text:fragment}:{type:'input_json_delta',partial_json:fragment}})),
    {type:'content_block_stop',index},
  ];
  return sse([
    {type:'message_start',message:{id:'r',model:'claude-3-haiku-20240307',role:'assistant',content:[],type:'message',
      stop_reason:null,usage:{input_tokens:1,output_tokens:0}}},
    ...block(0,{type:'text',text:''},[fallback?text:'Ignored']),
    ...fallback?[]:block(1,{type:'tool_use',id:'internal',name:'json',input:{}},[text.slice(0,4),text.slice(4)]),
    {type:'message_delta',delta:{stop_reason:fallback?'end_turn':'tool_use'},usage:{output_tokens:4}},
    {type:'message_stop'},
  ]);
}
async function capture(entry){
  const model=outputModel(entry,async()=>new Response(entry.frames,{headers:{'content-type':'text/event-stream'}}));
  const result=streamText({model,streamRetries:entry.replay?1:undefined,prompt:'hello',maxRetries:0,output:outputFixture(entry),tools:entry.collision?{...toolset,json:toolset.work,json_1:toolset.work}:entry.tool?toolset:undefined});
  const trace=['stream'];
  for await(const part of result.fullStream){
    if(part.type==='text-delta')trace.push(['delta',part.text]);
    if(part.type==='tool-call'||part.type==='tool-input-start')throw new Error('Synthetic tool leaked');
    if(part.type==='error')throw part.error;
  }
  if(entry.details){
    for await(const value of result.partialOutputStream)trace.push(['partial',value]);
    if(entry.kind==='array'){
      try{for await(const value of result.elementStream)trace.push(['element',value])}
      catch(e){trace.push(['element-error',{...e,message:e.message}])}
    }
  }
  trace.push(['text',await result.text],['finish',await result.finishReason]);
  try{trace.push(['output',await result.output])}
  catch({name,cause,text,finishReason}){trace.push(['error',{name,cause,text,finishReason}])}
  return trace;
}

export async function testOutputStream(compare){
  const cases=[];
  for(const [spec,valid] of specs.slice(3))for(const text of [valid,'{}','{"result":"cat"}','{"elements":[]}']){
    for(const low of [false,true]){
      for(const fallback of [false,true])cases.push({...spec,low,tool:true,key:'anthropic',id:'claude-3-haiku-20240307',
        frames:anthropicFrames(text,fallback)});
      cases.push({...spec,low,tool:true,key:'google',id:'gemini-2.5-flash',frames:sse([{candidates:[{index:0,finishReason:'STOP',
        content:{role:'model',parts:[{text:'ignored'},{functionCall:{id:'internal',name:'json',args:JSON.parse(text)}}]}}]}])});
    }
  }
  await compare('output-stream',cases,capture);
  // These are separately consumed public streams. Compare order within each.
  const streams=trace=>['delta','partial','element','element-error','text','finish','output','error']
    .map(name=>trace.filter(part=>part[0]===name));
  const slices=[];
  const samples=[
    ...specs,
    [{kind:'choice',options:['cat','catalog','dog']},'{"result":"cat"}'],
    [{kind:'json'},'{"data":[true,null,"💙",1]}'],
    [{kind:'array'},'{"elements":["abc",1,"d",null,"e"]}'],
    [{kind:'array',schema:{}},'{"elements":[null,{},[],0,"hi"]}'],
    [{kind:'array',schema:{}},' { "elements" : [ {"a":["a,b","c]"]}, [true,3], "a\\\"b" ] } '],
    [{kind:'array',schema:{}},'{"extra":true,"elements":[1,2,3]}'],
    [{kind:'array',maxItems:1},'{"elements":["a","b","c"]}'],
    [{kind:'array',minItems:2},'{"elements":["a"]}'],
    [{kind:'array'},'{"elements":["abc","bad'],
    [{kind:'array'},'{"elements":[]}'],
    [{kind:'object',schema:{}},'{"a":1,"b":{"c":"xyz"}}'],
  ];
  for(const [spec,text] of samples){
    const chars=[...text];
    const splits=[chars,[text],...chars.slice(1).map((_,i)=>[chars.slice(0,i+1).join(''),chars.slice(i+1).join('')])];
    for(const [index,chunks] of splits.entries()){
      const frames=sse(chunks.map((content,i)=>({choices:[{index:0,delta:{content},finish_reason:i===chunks.length-1?'stop':null}]})))+'data: [DONE]\n\n';
      slices.push({...spec,details:true,low:index%2===0,key:'chat',id:'gpt-4.1-mini',frames});
    }
  }
  for(const replay of [true,false])for(const collision of [false,true]){
    const name=collision?'json_2':'json';
    const frames=sse(['d','og'].map((stringValue,i)=>({candidates:[{index:0,finishReason:i?'STOP':undefined,
      content:{role:'model',parts:[{functionCall:{...i?{}:{id:'out',name},
        partialArgs:[{jsonPath:'$.result',stringValue,willContinue:!i}],willContinue:!i}}]}}]})));
    slices.push({kind:'choice',options:['cat','dog'],details:true,tool:true,collision,replay,key:'google',id:'gemini-2.5-flash',frames});
  }
  await compare('output-stream',slices,capture,streams);
}
