import assert from 'node:assert/strict';
import {capture,project} from './agent-parts.mjs';
import {events,run,project as projectUI} from './replay-agent.mjs';
import {ids} from './provider-http.mjs';

const model=ids.anthropic;
const usage={input_tokens:3,output_tokens:1};

function body(content,{stop='end_turn',extra={}}={}){
  return {status:200,headers:{'content-type':'application/json'},
    body:JSON.stringify({id:'msg',type:'message',role:'assistant',model,usage,
      stop_reason:stop,content,...extra})};
}
function frames(content,{stop='end_turn',error=null,omitStart=false,omitEnd=false,
  omitDelta=false,omitStops=false,usageStart=usage}={}){
  const out=[];
  if(!omitStart)out.push({type:'message_start',message:{id:'msg',type:'message',role:'assistant',
    model,content:[],stop_reason:null,stop_sequence:null,usage:usageStart}});
  let index=0;
  for(const block of content){
    if(block.type==='text'){
      out.push({type:'content_block_start',index,content_block:{type:'text',text:''}});
      if(block.text&&!omitDelta)out.push({type:'content_block_delta',index,delta:{type:'text_delta',text:block.text}});
      if(!omitStops)out.push({type:'content_block_stop',index});
    } else if(block.type==='server_tool_use'){
      const start={type:block.type,id:block.id,name:block.name};
      if('caller' in block)start.caller=block.caller;
      const inline=block.__inline===true, missing=block.__missing===true;
      if(!missing){
        if(inline)start.input=block.input;
        else if('__startInput' in block)start.input=block.__startInput;
        else start.input={};
      }
      const deltas=block.__deltas??(inline||missing?[]:[JSON.stringify(block.input)]);
      out.push({type:'content_block_start',index,content_block:start});
      if(deltas&&!omitDelta)for(const delta of deltas)out.push({type:'content_block_delta',index,
        delta:{type:'input_json_delta',partial_json:delta}});
      if(!omitStops)out.push({type:'content_block_stop',index});
    } else if(block.type==='tool_use'){
      out.push({type:'content_block_start',index,content_block:{...block,input:{}}});
      const input=JSON.stringify(block.input??{});
      if(input!=='{}'&&!omitDelta)out.push({type:'content_block_delta',index,
        delta:{type:'input_json_delta',partial_json:input}});
      if(!omitStops)out.push({type:'content_block_stop',index});
    } else {
      out.push({type:'content_block_start',index,content_block:block});
      if(!omitStops)out.push({type:'content_block_stop',index});
    }
    index++;
  }
  if(error)out.push(error);
  else if(!omitEnd){
    out.push({type:'message_delta',delta:{stop_reason:stop,stop_sequence:null},
      usage:{output_tokens:1}},{type:'message_stop'});
  }
  return out;
}

const err=(type='overloaded_error',message='Busy')=>({type:'error',error:{type,message}});

const webResult=(over={})=>({type:'web_search_result',url:'https://example.test/a',title:'A',
  encrypted_content:'enc',page_age:null,...over});
const webCall=(over={})=>({type:'server_tool_use',id:'ws_1',name:'web_search',
  input:{query:'blood'},...over});
const searchResult=(content,over={})=>({type:'web_search_tool_result',tool_use_id:'ws_1',
  content,...over});
const fetchCall=(over={})=>({type:'server_tool_use',id:'wf_1',name:'web_fetch',
  input:{url:'https://example.test/page'},...over});
const fetchContent=(over={})=>({type:'web_fetch_result',url:'https://example.test/page',
  retrieved_at:'2025-01-02T03:04:05Z',content:{type:'document',title:'Page',
    citations:{enabled:true},source:{type:'text',media_type:'text/plain',data:'Body text'},...over}});
const fetchResult=(content,over={})=>({type:'web_fetch_tool_result',tool_use_id:'wf_1',
  content,...over});
const pageCitation=(over={})=>({type:'page_location',cited_text:'cited',document_index:0,
  document_title:null,start_page_number:1,end_page_number:1,...over});
const webCitation=(over={})=>({type:'web_search_result_location',cited_text:'web',
  url:'https://example.test/cited',title:null,encrypted_index:'idx',...over});

const rows=[];
function add({content,streams,stop,secondContent,extra={}}){
  const reply=body(content,{stop});
  const list=(streams??[{content,stop}]).map(({content:items,stop:finish,options={}})=>
    events(frames(items,{stop:finish,...options})));
  rows.push({reply,streams:list,secondContent,extra});
}

// web_search success with sources, mixed text and local tool call for a follow-up.
add({content:[
  {type:'text',text:'before'},
  webCall(),
  searchResult([webResult(),webResult({url:'https://example.test/b',title:null,page_age:'2024-01-01'})]),
  {type:'text',text:'after'},
]});
add({content:[
  webCall({input:{query:''},__deltas:['{"query":""}']}),
  searchResult([]),
]});
add({content:[
  webCall(),
  searchResult({type:'web_search_tool_result_error',error_code:'max_uses_exceeded'}),
  {type:'text',text:'unavailable'},
]});
add({content:[
  {type:'text',text:'before',citations:[webCitation()]},
  webCall(),
  searchResult([webResult({title:''})]),
]});
add({content:[
  webCall(),
  searchResult([webResult({url:'https://example.test/direct',title:'Direct',page_age:'2025-02-02T00:00:00Z'})]),
]});
// Initial input lives on content_block_start instead of deltas.
add({content:[webCall({input:{query:'inline'}}),searchResult([webResult()])],
  streams:[{content:[
    webCall({input:{query:'inline'},__inline:true}),
    searchResult([webResult()]),
  ]}],
});
add({content:[webCall({input:null}),searchResult([webResult()])],
  streams:[{content:[
    webCall({input:null,__startInput:null}),
    searchResult([webResult()]),
  ]}],
});
add({content:[{type:'server_tool_use',id:'ws_1',name:'web_search'},searchResult([webResult()])],
  streams:[{content:[
    {type:'server_tool_use',id:'ws_1',name:'web_search',__deltas:[],__missing:true},
    searchResult([webResult()]),
  ]}],
});
add({content:[webCall({input:{}}),searchResult([webResult()])],
  streams:[{content:[
    webCall({input:{},__startInput:{},__deltas:[]}),
    searchResult([webResult()]),
  ]}],
});
// web_fetch success and error variants, including citations to the fetched document.
add({content:[
  {type:'text',text:'before'},
  fetchCall(),
  fetchResult(fetchContent()),
  {type:'text',text:'after',citations:[pageCitation()]},
]});
add({content:[
  fetchCall(),
  fetchResult(fetchContent({title:null,retrieved_at:null,content:{type:'document',title:null,
    source:{type:'base64',media_type:'application/pdf',data:'AAE='}}})),
]});
add({content:[
  {type:'text',text:'before',citations:[pageCitation()]},
  fetchCall(),
  fetchResult(fetchContent()),
  {type:'text',text:'after',citations:[pageCitation({document_title:'Override'})]},
]});
add({content:[
  fetchCall(),
  fetchResult({type:'web_fetch_tool_result_error',error_code:'url_not_accessible'}),
]});
add({content:[
  fetchCall(),
  fetchResult({type:'web_fetch_tool_result_error',error_code:'unavailable'}),
  fetchCall({id:'wf_2'}),
  fetchResult(fetchContent({url:'https://example.test/two',content:{type:'document',
    title:'Two',source:{type:'text',media_type:'text/plain',data:'Second'}}}),{tool_use_id:'wf_2'}),
]});
// Multiple server calls and results across interleaved local tools.
add({content:[
  webCall(),
  searchResult([webResult()],{tool_use_id:'ws_1'}),
  fetchCall(),
  fetchResult(fetchContent()),
  {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}},
],secondContent:[{type:'text',text:'ok'}]});
add({content:[
  webCall(),
  searchResult([webResult()]),
  fetchCall(),
  fetchResult(fetchContent()),
  {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}},
],
streams:[
  {content:[webCall(),searchResult([webResult()]),fetchCall(),fetchResult(fetchContent()),
    {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}}]},
  // stream initial inputs for both calls.
  {content:[
    webCall({input:{query:'blood'},__inline:true}),
    searchResult([webResult()]),
    fetchCall({input:{url:'https://example.test/page'},__inline:true}),
    fetchResult(fetchContent()),
    {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}},
  ]},
],
secondContent:[{type:'text',text:'ok'}]});
// Caller metadata survives calls, results, messages and the next request.
add({content:[
  webCall({caller:{type:'direct'}}),
  searchResult([webResult()],{caller:{type:'direct'}}),
  {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}},
],
streams:[
  {content:[
    webCall({caller:{type:'direct'}}),
    searchResult([webResult()],{caller:{type:'direct'}}),
    {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}},
  ]},
],
secondContent:[{type:'text',text:'ok'}]});
add({content:[
  {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}},
],
secondContent:[{type:'text',text:'ok'}]});
// Next requests preserve empty titles, error results and code execution callers.
add({content:[
  webCall(),
  searchResult([webResult({url:'https://example.test/empty-title',title:'',page_age:null})]),
  {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}},
],secondContent:[{type:'text',text:'ok'}]});
add({content:[
  webCall(),
  searchResult({type:'web_search_tool_result_error',error_code:'unavailable'}),
  {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}},
],secondContent:[{type:'text',text:'ok'}]});
add({content:[
  fetchCall(),
  fetchResult({type:'web_fetch_tool_result_error',error_code:'url_not_accessible'}),
  {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}},
],secondContent:[{type:'text',text:'ok'}]});
add({content:[
  webCall({caller:{type:'code_execution_20250825',tool_id:'ce_1'}}),
  searchResult([webResult()],{caller:{type:'code_execution_20250825',tool_id:'ce_1'}}),
  {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}},
],streams:[
  {content:[
    webCall({caller:{type:'code_execution_20250825',tool_id:'ce_1'}}),
    searchResult([webResult()],{caller:{type:'code_execution_20250825',tool_id:'ce_1'}}),
    {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}},
  ]},
],
secondContent:[{type:'text',text:'ok'}]});
// Truncated and failed streams with server blocks.
add({content:[
  webCall(),
  searchResult([webResult()]),
],streams:[
  {content:[{type:'text',text:'before'},webCall()],options:{omitEnd:true}},
  {content:[{type:'text',text:'before'},webCall()],options:{omitEnd:true,omitStops:true}},
  {content:[webCall(),searchResult([webResult()])],options:{error:err()}},
  {content:[webCall(),searchResult([webResult()])],options:{omitEnd:true}},
],secondContent:[{type:'text',text:'ok'}]});

function normalize(trace){
  const ids=new Map(),announced=[];
  for(const [kind,event] of trace.slice(1)){
    if(kind!=='sources')continue;
    for(const source of event){
      assert.ok(source.id&&!ids.has(source.id),'duplicate or empty source ID');
      ids.set(source.id,'citation-'+ids.size);
      source.id=ids.get(source.id);
    }
  }
  const hasSources=trace.some(([kind])=>kind==='sources');
  if(!hasSources){for(const [kind,event] of trace){
    if(kind==='part'&&event?.type==='source'&&event.id&&!ids.has(event.id))ids.set(event.id,'citation-'+ids.size);
    if(kind==='ui'&&event?.type?.startsWith('source-')&&event.sourceId&&!ids.has(event.sourceId))ids.set(event.sourceId,'citation-'+ids.size);
  }}
  const retried=trace.findLastIndex(([kind])=>kind==='wait');
  let discarded=0;
  for(const [index,[kind,event]] of trace.entries()){
    if(index===0)continue;
    const key=kind==='part'&&event.type==='source'?'id':
      kind==='ui'&&event.type.startsWith('source-')?'sourceId':null;
    if(!key)continue;
    if(index<retried&&!ids.has(event[key])){
      assert.ok(event[key],'empty source ID');
      event[key]='discarded-'+discarded++;
      continue;
    }
    assert.ok(ids.has(event[key]),'source missing from the completed step');
    event[key]=ids.get(event[key]);
    announced.push(event[key]);
  }
  if(announced.length)assert.deepEqual(announced,[...ids.values()]);
  return trace;
}

async function check(compare,provider,rows,defaultSecond){
  const full=[],ui=[];
  const base={provider,id:ids[provider],inspectSources:true,inspectContent:true,inspectCitations:true};
  const okBody=body([{type:'text',text:'ok'}]);
  for(const {reply,streams,secondContent,extra} of rows){
    const secondBuffered=secondContent?body(secondContent):okBody;
    const secondStream=secondContent?events(frames(secondContent)):defaultSecond;
    for(const responseBody of [true,false]){
      full.push({...base,...extra,buffered:true,include:{responseBody},first:{attempts:[reply]},
        second:{attempts:[secondBuffered]}});
    }
    for(const stream of streams)for(const retry of [false,true]){
      const failed=stream.body.includes('"type":"error"');
      const attempts=retry&&failed?[stream,secondStream]:[stream];
      const item={...base,...extra,first:{attempts},second:{attempts:[secondStream]}};
      for(const rawChunks of [false,true])full.push({...item,retry,include:{rawChunks}});
      for(const sendSources of [false,true])ui.push({...item,noReplay:!retry,sendSources});
    }
  }
  for(let i=0;i<full.length;i+=40)await compare('agent-parts',full.slice(i,i+40),capture,t=>project(normalize(t)));
  for(let i=0;i<ui.length;i+=40)await compare('replay-agent',ui.slice(i,i+40),run,t=>projectUI(normalize(t)));
}

export async function testAnthropicTools(compare){
  const ok={id:'msg',model,usage,stop_reason:'end_turn',content:[{type:'text',text:'ok'}]};
  await check(compare,'anthropic',rows,events(frames([{type:'text',text:'ok'}])));
}
