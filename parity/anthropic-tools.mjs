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
      if(block.__stream&&!omitDelta)for(const citation of block.citations)out.push({type:'content_block_delta',index,
        delta:{type:'citations_delta',citation}});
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
    } else if(block.type==='compaction'){
      const {content:summary,__startContent=null,__deltas=[summary],...start}=block;
      out.push({type:'content_block_start',index,content_block:{...start,content:__startContent}});
      if(!omitDelta)for(const delta of __deltas)out.push({type:'content_block_delta',index,
        delta:{type:'compaction_delta',content:delta}});
      if(!omitStops)out.push({type:'content_block_stop',index});
    } else if(block.type==='tool_use'){
      out.push({type:'content_block_start',index,content_block:{...block,input:{}}});
      const input=JSON.stringify(block.input??{});
      if(block.__inline)out.at(-1).content_block={...block,__inline:undefined};
      else if(input!=='{}'&&!omitDelta)out.push({type:'content_block_delta',index,
        delta:{type:'input_json_delta',partial_json:input}});
      if(!omitStops)out.push({type:'content_block_stop',index});
    } else {
      out.push({type:'content_block_start',index,content_block:block});
      if(block.type==='thinking'&&block.__signed)out.push({type:'content_block_delta',index,
        delta:{type:'signature_delta',signature:block.signature}});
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

let rows=[];
function add({content,streams,stop,secondContent,extra={},streamOnly}){
  const reply=streamOnly?null:body(content,{stop});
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
// Code execution server calls, result variants and errors.
const codeCall=(over={})=>({type:'server_tool_use',id:'ce_1',name:'code_execution',
  input:{code:'print(1)'},...over});
const codeResult=(content,over={})=>({type:'code_execution_tool_result',tool_use_id:'ce_1',
  content,...over});
const codeOut=(over={})=>({type:'code_execution_result',stdout:'1',stderr:'',return_code:0,
  content:[{type:'code_execution_output',file_id:'f1'}],...over});
const bashCall=(over={})=>({type:'server_tool_use',id:'ce_2',name:'bash_code_execution',
  input:{command:'echo hi'},...over});
const bashResult=(content,over={})=>({type:'bash_code_execution_tool_result',tool_use_id:'ce_2',
  content,...over});
const bashOut=(over={})=>({type:'bash_code_execution_result',content:[
  {type:'bash_code_execution_output',file_id:'f2'}],stdout:'hi',stderr:'',return_code:0,...over});
const editorCall=(over={})=>({type:'server_tool_use',id:'ce_3',name:'text_editor_code_execution',
  input:{command:'view',path:'a.txt'},...over});
const editorResult=(content,over={})=>({type:'text_editor_code_execution_tool_result',
  tool_use_id:'ce_3',content,...over});
const viewOut=(over={})=>({type:'text_editor_code_execution_view_result',content:'hello',
  file_type:'text',num_lines:1,start_line:1,total_lines:1,...over});

add({content:[codeCall(),codeResult(codeOut())]});
add({content:[codeCall(),codeResult(codeOut({content:undefined}))]});
add({content:[codeCall(),codeResult({type:'encrypted_code_execution_result',
  encrypted_stdout:'enc',stderr:'err',return_code:2,content:[]})]});
add({content:[codeCall(),codeResult({type:'code_execution_tool_result_error',
  error_code:'execution_time_exceeded'})]});
add({content:[
  {type:'text',text:'before'},codeCall(),codeResult(codeOut()),
  {type:'text',text:'after'},
]});
// Inline input and programmatic-tool-call type are preserved or injected.
add({content:[
  codeCall({input:{type:'programmatic-tool-call',code:'print(2)'}}),
  codeResult(codeOut()),
]});
add({content:[
  codeCall({input:{code:'print(3)'}}),
  codeResult(codeOut()),
],streams:[
  {content:[
    codeCall({input:{code:'print(3)'},__inline:true}),
    codeResult(codeOut()),
  ]},
  {content:[
    codeCall({input:{code:'print(3)'},__deltas:['{"code":','"print(3)"}']}),
    codeResult(codeOut()),
  ]},
  {content:[
    codeCall({input:{code:'print(3)'},__deltas:['','{"code":"print(3)"}']}),
    codeResult(codeOut()),
  ]},
  {content:[
    codeCall({input:null,__startInput:null,__deltas:['{"code":"print(3)"}']}),
    codeResult(codeOut()),
  ]},
  {content:[
    codeCall({input:{},__startInput:{},__deltas:[]}),
    codeResult(codeOut()),
  ]},
]});
add({content:[bashCall(),bashResult(bashOut())]});
add({content:[bashCall(),bashResult(bashOut({content:[]}))]});
add({content:[bashCall(),bashResult({type:'bash_code_execution_tool_result_error',
  error_code:'invalid_tool_input'})]});
add({content:[
  bashCall({input:{command:'ls'}}),
  bashResult(bashOut()),
],streams:[
  {content:[bashCall({input:{command:'ls'},__inline:true}),bashResult(bashOut())]},
  {content:[bashCall({input:{command:'ls'},__deltas:['{"command":"ls"}']}),
    bashResult(bashOut())]},
  {content:[bashCall({input:null,__startInput:null,__deltas:['{"command":"ls"}']}),
    bashResult(bashOut())]},
  {content:[bashCall({input:{},__startInput:{},__deltas:[]}),bashResult(bashOut())]},
]});
add({content:[editorCall(),editorResult(viewOut())]});
add({content:[codeCall({input:null}),codeResult(codeOut())]});
add({content:[{type:'server_tool_use',id:'ce_1',name:'code_execution'},codeResult(codeOut())],
  streams:[{content:[codeCall({input:null,__startInput:null,__deltas:['{"code":"print(1)"}']}),
    codeResult(codeOut())]}]});
add({content:[bashCall({input:null}),bashResult(bashOut())]});
add({content:[{type:'server_tool_use',id:'ce_2',name:'bash_code_execution'},bashResult(bashOut())],
  streams:[{content:[bashCall({input:null,__startInput:null,__deltas:['{"command":"echo hi"}']}),
    bashResult(bashOut())]}]});
add({content:[
  bashCall({input:{command:'ls'}}),
  bashResult(bashOut()),
  {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}},
],streams:[
  {content:[bashCall({input:{command:'ls'},__inline:true}),bashResult(bashOut()),
    {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}}]},
],secondContent:[{type:'text',text:'ok'}]});
add({content:[
  editorCall({input:{command:'create',path:'a.txt',file_text:null}}),
  editorResult({type:'text_editor_code_execution_create_result',is_file_update:false}),
  {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}},
],streams:[
  {content:[
    editorCall({input:{command:'create',path:'a.txt',file_text:null},__inline:true}),
    editorResult({type:'text_editor_code_execution_create_result',is_file_update:false}),
    {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}},
  ]},
],secondContent:[{type:'text',text:'ok'}]});
add({content:[editorCall({input:{command:'create',path:'a.txt',file_text:'new'}}),
  editorResult({type:'text_editor_code_execution_create_result',is_file_update:true})]});
add({content:[editorCall({input:{command:'str_replace',path:'a.txt',old_str:'a',new_str:'b'}}),
  editorResult({type:'text_editor_code_execution_str_replace_result',lines:['new'],
    new_lines:1,new_start:1,old_lines:1,old_start:1})]});
add({content:[editorCall(),editorResult({type:'text_editor_code_execution_tool_result_error',
  error_code:'file_not_found'})]});
add({content:[
  editorCall(),
  editorResult(viewOut()),
],streams:[
  {content:[editorCall({input:{command:'view',path:'a.txt'},__inline:true}),
    editorResult(viewOut())]},
  {content:[editorCall({input:{command:'view',path:'a.txt'},
    __deltas:['{"command":"view","path":"a.txt"}']}),editorResult(viewOut())]},
  {content:[editorCall({input:{command:'view',path:'a.txt'},
    __deltas:['{"command":','"view","path":"a.txt"}']}),editorResult(viewOut())]},
]});
// Code execution results and callers return in the next request.
for (const [call,result] of [
  [codeCall(),codeResult(codeOut())],
  [codeCall(),codeResult({type:'encrypted_code_execution_result',
    encrypted_stdout:'enc',stderr:'',return_code:0,content:[]})],
  [codeCall(),codeResult({type:'code_execution_tool_result_error',error_code:'unavailable'})],
  [bashCall(),bashResult(bashOut())],
  [bashCall(),bashResult({type:'bash_code_execution_tool_result_error',
    error_code:'too_many_requests'})],
  [editorCall(),editorResult(viewOut())],
  [editorCall({input:{command:'create',path:'a.txt'}}),
    editorResult({type:'text_editor_code_execution_create_result',is_file_update:false})],
  [editorCall({input:{command:'str_replace',path:'a.txt',old_str:'a',new_str:'b'}}),
    editorResult({type:'text_editor_code_execution_str_replace_result',lines:null,
      new_lines:null,new_start:null,old_lines:null,old_start:null})],
  [editorCall(),editorResult({type:'text_editor_code_execution_tool_result_error',
    error_code:'file_not_found'})],
]) {
  add({content:[call,result,{type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}}],
    secondContent:[{type:'text',text:'ok'}]});
}
add({content:[
  codeCall({caller:{type:'code_execution_20260120',tool_id:'ce_parent'}}),
  codeResult(codeOut()),
  {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}},
],streams:[{content:[
  codeCall({caller:{type:'code_execution_20260120',tool_id:'ce_parent'}}),
  codeResult(codeOut()),
  {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}},
]}],secondContent:[{type:'text',text:'ok'}]});
// Code execution blocks interleaved with local calls and failures.
add({content:[
  codeCall(),
  codeResult(codeOut()),
  bashCall(),
  bashResult(bashOut()),
  {type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}},
],secondContent:[{type:'text',text:'ok'}]});
add({content:[codeCall(),codeResult(codeOut())],streams:[
  {content:[{type:'text',text:'before'},codeCall()],options:{omitEnd:true}},
  {content:[codeCall(),codeResult(codeOut())],options:{error:err()}},
  {content:[codeCall(),codeResult(codeOut())],options:{omitEnd:true}},
],secondContent:[{type:'text',text:'ok'}]});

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

// Tool search, advisor and MCP calls, with and without a follow-up request.
const local={type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}};
const findCall=(over={})=>({type:'server_tool_use',id:'ts_1',name:'tool_search_tool_regex',
  input:{pattern:'weather',limit:2},...over});
const findResult=(content,over={})=>({type:'tool_search_tool_result',tool_use_id:'ts_1',content,...over});
const found=(...names)=>({type:'tool_search_tool_search_result',
  tool_references:names.map(tool_name=>({type:'tool_reference',tool_name}))});
const adviceCall=(over={})=>({type:'server_tool_use',id:'ad_1',name:'advisor',input:{},...over});
const adviceResult=(content,over={})=>({type:'advisor_tool_result',tool_use_id:'ad_1',content,...over});
const mcpCall=(over={})=>({type:'mcp_tool_use',id:'mcp_1',name:'echo',server_name:'tools',
  input:{message:'hi'},...over});
const mcpResult=(content,over={})=>({type:'mcp_tool_result',tool_use_id:'mcp_1',is_error:false,content,...over});
const compaction=(content,over={})=>({type:'compaction',content,...over});
const fallback=(over={})=>({type:'fallback',from:{model:'claude-a',extra:1},to:{model:'claude-b'},...over});
const direct={caller:{type:'direct'}};
const nested={caller:{type:'code_execution_20250825',tool_id:'ce_1'}};
for(const [call,result] of [
  [findCall(),findResult(found('lookup','other'))],
  [findCall({name:'tool_search_tool_bm25',input:{query:'weather'}}),findResult(found())],
  [findCall(direct),findResult({type:'tool_search_tool_result_error',error_code:'unavailable'})],
  [findCall(nested),findResult(found('lookup'),{caller:{type:'direct'}})],
  [adviceCall(),adviceResult({type:'advisor_result',text:'Use Rome',stop_reason:'end_turn'})],
  [adviceCall(direct),adviceResult({type:'advisor_result',text:'',stop_reason:null})],
  [adviceCall(),adviceResult({type:'advisor_redacted_result',encrypted_content:'enc',stop_reason:'max_tokens'})],
  [adviceCall(),adviceResult({type:'advisor_redacted_result',encrypted_content:'enc'})],
  [adviceCall(),adviceResult({type:'advisor_tool_result_error',error_code:'overloaded'})],
  [mcpCall(),mcpResult([{type:'text',text:'hi'}])],
  [mcpCall({input:{}}),mcpResult('plain')],
  [mcpCall({name:'lookup',input:{city:'Rome'}}),mcpResult(['a',{type:'text',text:'b',citations:null}])],
  [mcpCall(),mcpResult('broken',{is_error:true})],
  [mcpCall({server_name:''}),mcpResult([])],
  [mcpCall({input:null}),mcpResult([{type:'text',text:'x',citations:[{a:1}]}])],
  [mcpCall({input:[1]}),mcpResult('list')],
  [mcpCall({input:'text'}),mcpResult('text')],
  [mcpCall({input:{city:1},name:'lookup'}),mcpResult('invalid')],
]){
  add({content:[call,result]});
  add({content:[{type:'text',text:'before'},call,result,{type:'text',text:'after'}]});
  add({content:[call,result,local],secondContent:[{type:'text',text:'ok'}]});
  add({content:[local,call,result],secondContent:[{type:'text',text:'ok'}]});
}
// Streamed search input ignores the start block; advisor input starts as an object.
for(const deltas of [[],['{"pattern":"x"}'],['{"pat','tern":"x"}'],['']])add({
  content:[findCall(),findResult(found('lookup'))],streams:[findCall({__inline:true,__deltas:deltas}),
    findCall({__deltas:deltas}),findCall({__missing:true,__deltas:deltas})].map(call=>(
    {content:[call,findResult(found('lookup')),local]})),secondContent:[{type:'text',text:'ok'}]});
for(const deltas of [[],['{}'],['']])add({content:[adviceCall(),adviceResult({type:'advisor_result',text:'A'})],
  streams:[{content:[adviceCall({__deltas:deltas}),adviceResult({type:'advisor_result',text:'A'})]}]});
// Streamed results can arrive without a call. A buffered response is rejected.
add({content:[findResult(found('lookup'))],streamOnly:true});
add({content:[adviceResult({type:'advisor_result',text:'A'})],streamOnly:true});
add({content:[mcpCall(),mcpCall({id:'mcp_2',name:'other',server_name:'second'}),
  mcpResult('two',{tool_use_id:'mcp_2'}),mcpResult('one'),local],secondContent:[{type:'text',text:'ok'}]});
add({content:[findCall(),findCall({id:'ts_2',name:'tool_search_tool_bm25'}),
  findResult(found('b'),{tool_use_id:'ts_2'}),findResult(found('a')),local],secondContent:[{type:'text',text:'ok'}]});
// Calls that a later response answers, and unknown server tools.
for(const call of [mcpCall(),findCall(),adviceCall(),{type:'server_tool_use',id:'x',name:'future',input:{}}]){
  add({content:[call]});
  add({content:[call,local],secondContent:[{type:'text',text:'ok'}]});
  add({content:[{type:'text',text:'wait'},call],stop:'pause_turn'});
}
// Compacted context is text; model fallback and uploads are custom parts.
for(const block of [
  compaction('Summary'),compaction('Summary',{signature:'sig'}),compaction(''),compaction(null),
  compaction('',{signature:'sig'}),compaction('S',{signature:null}),fallback(),
]){
  add({content:[block]});
  add({content:[block,{type:'text',text:'after'}]});
  add({content:[{type:'thinking',thinking:'plan',signature:'s'},block,{type:'text',text:'after'},local],
    secondContent:[{type:'text',text:'ok'}]});
  add({content:[{type:'thinking',thinking:'plan',signature:'s',__signed:true},block,local],
    secondContent:[{type:'text',text:'ok'}]});
  add({content:[{type:'text',text:'before'},local,block],secondContent:[{type:'text',text:'ok'}]});
  add({content:[findCall(),findResult(found('lookup')),block,local],secondContent:[{type:'text',text:'ok'}]});
}
add({content:[compaction('Summary',{signature:'sig'})],streams:[
  {content:[compaction('',{signature:'sig',__startContent:'Whole',__deltas:[]})]},
  {content:[compaction('',{signature:'sig',__startContent:'Start',__deltas:[' and',null,' more']})]},
  {content:[compaction('',{__startContent:'Ignored',__deltas:['Kept']})]},
  {content:[compaction('',{__startContent:'Ignored',__deltas:[]}),local]},
],secondContent:[{type:'text',text:'ok'}]});
add({content:[{type:'container_upload',file_id:'file_1'}]});
add({content:[{type:'text',text:'made'},{type:'container_upload',file_id:'file_1'},local],
  secondContent:[{type:'text',text:'ok'}]});
// A continued message can open with results and calls.
for(const opening of [
  [searchResult([webResult()]),fetchResult(fetchContent())],
  [codeResult(codeOut()),{...local,caller:{type:'code_execution_20250825',tool_id:'ce_1'}}],
  [findResult(found('lookup')),adviceResult({type:'advisor_result',text:'A'}),local],
  [local,bashResult(bashOut()),editorResult(viewOut())],
]){
  const all=frames([{type:'text',text:'after'}]);
  all[0].message.content=opening;
  rows.push({reply:body([{type:'text',text:'after'}]),streams:[events(all)],extra:{}});
}

// Cut or fail the stream after every event.
for(const content of [
  [{type:'text',text:'before'},webCall(),searchResult([webResult()]),{type:'text',text:'after'}],
  [codeCall(),codeResult(codeOut()),{type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}}],
  [{type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}},bashCall(),bashResult(bashOut())],
  [fetchCall(),fetchResult(fetchContent()),editorCall(),editorResult(viewOut())],
  [mcpCall(),mcpResult('one'),local],
  [local,mcpCall(),mcpResult('one'),{type:'text',text:'after'}],
  [findCall(),findResult(found('lookup')),adviceCall(),adviceResult({type:'advisor_result',text:'A'})],
  [compaction('Summary',{signature:'sig'}),{type:'text',text:'after'},local],
  [fallback(),local,compaction('Summary')],
]){
  const all=frames(content);
  const cuts=[];
  for(let i=1;i<all.length;i++)cuts.push(events(all.slice(0,i)),events([...all.slice(0,i),err()]));
  rows.push({reply:body(content),streams:cuts,extra:{}});
}
// The first character of a typed input is dropped even when it is not a brace.
add({content:[codeCall(),codeResult(codeOut())],streams:['é"code":"x"}','x','[1]',' {"code":"x"}'].map(delta=>(
  {content:[codeCall({__deltas:[delta]}),codeResult(codeOut())]}))});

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

// Older Claude models answer structured output requests with a JSON tool.
function answerRows(){
  const saved=rows;
  rows=[];
  const answer=(over={})=>({type:'tool_use',id:'json_1',name:'json',input:{city:'Rome'},...over});
  const text=(text,citations)=>({type:'text',text,...(citations&&{citations,__stream:true})});
  const think={type:'thinking',thinking:'plan',signature:'s',__signed:true};
  const again={secondContent:[answer({id:'json_2'})]};
  const search=[webCall(),searchResult([webResult()])];
  for(const stop of ['tool_use','end_turn','max_tokens','pause_turn','refusal']){
    add({content:[answer()],stop});
    add({content:[text('{"city":"Oslo"}')],stop});
    add({content:[text('before'),think,text('after')],stop});
    add({content:[text('{"city":'),think,text('"Oslo"}')],stop});
    add({content:[text('before'),...search,think,text('{"city":"Oslo"}')],stop});
    add({content:[text('before'),answer(),text('after')],stop});
    add({content:[text('before'),local,text('after')],stop,...again});
    add({content:[text('before'),...search,text('{"city":'),text('"Bergen"}')],stop});
  }
  add({content:[think,answer()],stop:'tool_use'});
  add({content:[answer(),answer({id:'json_2',input:{city:'Oslo'}})],stop:'tool_use'});
  add({content:[answer(),local],stop:'tool_use',...again});
  add({content:[local,answer()],stop:'tool_use',...again});
  add({content:[answer(),...search],stop:'tool_use'});
  add({content:[...search,answer()],stop:'tool_use'});
  add({content:[answer(),codeCall(),codeResult(codeOut())],stop:'tool_use'});
  for(const block of [compaction('Summary'),compaction('Summary',{signature:'sig'}),compaction(null),fallback(),mcpCall()]){
    add({content:[block,answer()],stop:'tool_use'});
    add({content:[text('one'),block,text('two')]});
    add({content:[text('one'),block]});
    add({content:[text('one'),block,text('{"city":"Oslo"}')]});
    add({content:[text('{"city":"Oslo"}'),block]});
  }
  // Citations of dropped text leave no source in a buffered step.
  const document=[fetchCall(),fetchResult(fetchContent())];
  add({content:[...document,text('cited',[pageCitation()])]});
  add({content:[...document,text('{"city":"Oslo"}',[pageCitation()])]});
  add({content:[text('web',[webCitation()]),...document,text('{"city":"Oslo"}',[pageCitation()])]});
  add({content:[...document,text('cited',[pageCitation()]),answer()],stop:'tool_use'});
  add({content:[...document,text('cited',[pageCitation()]),local],stop:'tool_use',...again});
  add({content:[text('web',[webCitation()])]});
  add({content:[text('{"city":"Oslo"}',[webCitation()])]});
  add({content:[text('web',[webCitation()]),answer()],stop:'tool_use'});
  add({content:[text(''),text('tail')]});
  add({content:[answer({input:{city:'Rome',extra:null}})],stop:'tool_use'});
  add({content:[answer({input:'text'})],stop:'tool_use',streams:[]});
  add({content:[text('partial')],stop:'schema_enforcement_failed'});
  for(const content of [[text('before'),answer()],[text('one'),local,answer()],[think,text('{"city":"Oslo"}')]]){
    const all=frames(content,{stop:'tool_use'}),cuts=[];
    for(let i=1;i<all.length;i++)cuts.push(events(all.slice(0,i)),events([...all.slice(0,i),err()]));
    rows.push({reply:body(content,{stop:'tool_use'}),streams:cuts,extra:{}});
  }
  // The SDK reads tool blocks inside message_start as ordinary calls.
  for(const stop of ['tool_use','end_turn'])for(const content of [[answer()],[answer(),text('{"city":"Oslo"}')],[local,answer()]]){
    const [start,...rest]=frames(content.slice(1),{stop});
    rows.push({streams:[events([{...start,message:{...start.message,content:content.slice(0,1)}},...rest])],extra:{}});
  }
  const added=rows;
  rows=saved;
  return added;
}

async function check(compare,provider,rows,defaultSecond){
  const full=[],ui=[];
  const base={provider,id:ids[provider],inspectSources:true,inspectContent:true,inspectCitations:true};
  const okBody=body([{type:'text',text:'ok'}]);
  for(const {reply,streams,secondContent,extra,early} of rows){
    const secondBuffered=secondContent?body(secondContent):okBody;
    const secondStream=secondContent?events(frames(secondContent)):defaultSecond;
    const betas=true;
    if(reply)for(const responseBody of [true,false]){
      full.push({...base,...extra,buffered:true,include:{responseBody},first:{attempts:[reply],betas},
        second:{attempts:[secondBuffered],betas}});
    }
    for(const stream of streams)for(const retry of [false,true]){
      // An early error is always retried, so it needs a second attempt.
      if(early&&!retry)continue;
      // Streams have no container upload block, so the SDK rejects the event.
      const failed=/"type":"(error|container_upload)"/.test(stream.body);
      const attempts=retry&&failed?[stream,secondStream]:[stream];
      const item={...base,...extra,first:{attempts,betas},second:{attempts:[secondStream],betas}};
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

/** Answers and history with declared provider tools, under Claude's names and under others. */
export async function testHostedNames(compare){
  const tool=(kind,args={})=>({id:'anthropic.'+kind,args});
  const sets=[{web_search:tool('web_search_20250305'),web_fetch:tool('web_fetch_20250910'),code_execution:tool('code_execution_20250825'),
      tool_search_tool_regex:tool('tool_search_regex_20251119'),advisor:tool('advisor_20260301',{model:'claude-opus-4-6'})},
    {finder:tool('web_search_20260209'),reader:tool('web_fetch_20260209')},
    {finder:tool('web_search_20250305'),runner:tool('code_execution_20250522'),lister:tool('tool_search_bm25_20251119'),helper:tool('advisor_20260301',{model:'claude-opus-4-6'})}];
  const second=events(frames([{type:'text',text:'ok'}]));
  for(const hosted of sets)await check(compare,'anthropic',rows.map(row=>({...row,extra:{...row.extra,hosted,limit:4}})),second);
}

/** Server results that arrive in a later response than their calls. */
export async function testLateResults(compare){
  const tool=(kind,args={})=>({id:'anthropic.'+kind,args});
  const sets=[{web_search:tool('web_search_20250305'),web_fetch:tool('web_fetch_20250910'),code_execution:tool('code_execution_20250825'),
      tool_search_tool_bm25:tool('tool_search_bm25_20251119'),advisor:tool('advisor_20260301',{model:'claude-opus-4-6'})},
    {finder:tool('web_search_20260318'),reader:tool('web_fetch_20260318'),runner:tool('code_execution_20260120'),
      lister:tool('tool_search_bm25_20251119'),helper:tool('advisor_20260301',{model:'claude-opus-4-6'})},
    {finder:tool('web_search_20260209'),old:tool('code_execution_20250522')},{one:tool('web_search_20250305'),two:tool('web_search_20260209')}];
  const text={type:'text',text:'ok'},local=(over={})=>({type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'},...over});
  const caller={caller:{type:'code_execution_20250825',tool_id:'ce_1'}};
  const search=searchResult([webResult()]),code=codeResult(codeOut());
  const fetchCall={type:'server_tool_use',id:'wf_9',name:'web_fetch',input:{url:'https://example.test/page'}};
  const fetched={type:'web_fetch_tool_result',tool_use_id:'wf_9',content:{type:'web_fetch_tool_result_error',error_code:'unavailable'}};
  const advise={type:'server_tool_use',id:'ad_9',name:'advisor',input:{}};
  const advice={type:'advisor_tool_result',tool_use_id:'ad_9',content:{type:'advisor_result',text:'Go'}};
  const find={type:'server_tool_use',id:'ts_9',name:'tool_search_tool_bm25',input:{query:'weather'}};
  const found={type:'tool_search_tool_result',tool_use_id:'ts_9',content:{type:'tool_search_tool_search_result',tool_references:[{type:'tool_reference',tool_name:'lookup'}]}};
  const mcp={type:'mcp_tool_use',id:'mc_9',name:'echo',server_name:'s',input:{}};
  // [first content, stop reason, later contents]
  const rows=[[[webCall()],'pause_turn',[search,text]],[[webCall()],'end_turn',[search],[text]],[[webCall()],'max_tokens',[search,text]],
    [[webCall()],'refusal',[search,text]],[[text,webCall(),text],'pause_turn',[text],[search,text]],[[webCall()],'pause_turn',[text],[text],[text],[text]],
    [[codeCall(),local(caller)],'tool_use',[code,text]],[[codeCall(),local(caller)],'tool_use',[local({id:'b',...caller})],[code,text]],
    [[local(),codeCall()],'tool_use',[text]],[[codeCall(),local(caller)],'max_tokens',[code,text]],
    [[codeCall(),webCall(caller)],'pause_turn',[search],[code,text]],[[codeCall(),webCall(caller)],'pause_turn',[code,text],[search,text]],
    [[webCall(),fetchCall],'pause_turn',[search],[fetched,text]],[[webCall(),fetchCall],'pause_turn',[fetched,search,text]],
    [[webCall(),search,fetchCall],'pause_turn',[fetched,text]],[[advise],'pause_turn',[advice,text]],[[find],'pause_turn',[found,text]],
    [[find,local()],'tool_use',[found,text]],[[bashCall()],'pause_turn',[bashResult(bashOut()),text]],
    [[webCall({input:{wrong:1}})],'pause_turn',[search,text]],[[webCall()],'pause_turn',[webCall({id:'ws_9'})],[search,text]],
    [[mcp],'end_turn',[text]],[[mcp,webCall()],'end_turn',[search,text]]];
  const loose=[[[search,text],'end_turn',[text]],[[code,text],'end_turn',[text]],[[found,text],'end_turn',[text]],[[fetched,text],'end_turn',[text]],
    [[advice],'end_turn',[text]],[[local(),search],'tool_use',[text]]];
  const full=[],ui=[],betas=true;
  for(const hosted of sets)for(const [first,stop,...later] of [...rows,...loose]){
    const base={provider:'anthropic',id:model,inspectSources:true,inspectContent:true,inspectCitations:true,hosted,limit:4};
    const buffered={first:{attempts:[body(first,{stop})],betas},second:{attempts:later.map(content=>body(content)),betas}};
    const stream={first:{attempts:[events(frames(first,{stop}))],betas},second:{attempts:later.map(content=>events(frames(content))),betas}};
    full.push({...base,buffered:true,include:{responseBody:false},...buffered});
    ui.push({...base,buffered:true,noReplay:true,...buffered});
    for(const retry of [false,true]){
      full.push({...base,retry,include:{rawChunks:retry},...stream});
      ui.push({...base,noReplay:!retry,sendSources:retry,...stream});
    }
  }
  for(let i=0;i<full.length;i+=30)await compare('agent-parts',full.slice(i,i+30),capture,t=>project(normalize(t)));
  for(let i=0;i<ui.length;i+=30)await compare('replay-agent',ui.slice(i,i+30),run,t=>projectUI(normalize(t)));
}

/** Tools that Claude defines and the host runs: the computer, a shell, an editor, memory and waiting. */
// For an unusable toolset call the SDK breaks the stream, which also drops parts
// that wait to be read. A native run reports the same error as its last part.
function brokenStream(key,trace){
  const thrown=trace[key].find(event=>event[0]==='failed'&&event[1]?.name)?.[1];
  const reported=key==='parts'?trace[key].find(event=>event.error?.name==='AI_InvalidResponseDataError')?.error:
    trace[key].find(event=>event[0]==='ui'&&event[1].type==='error');
  if(!thrown&&!reported)return trace;
  return {requests:trace.requests,broken:key==='parts'?thrown??reported:true};
}

// Zod's own list of issues is not reproduced. The rest of the message is compared.
const withoutIssues=value=>typeof value==='string'?value.replace(/(Type validation failed: Value: [^]*?\.\nError message: )[^]*$/,'$1'):
  Array.isArray(value)?value.map(withoutIssues):value&&typeof value==='object'?Object.fromEntries(Object.entries(value)
    .filter(([key])=>key!=='cause'||value.name!=='AI_TypeValidationError').map(([key,item])=>[key,withoutIssues(item)])):value;

export async function testClaudeClientTools(compare){
  const tool=(kind,args={})=>({id:'anthropic.'+kind,args}),screen={displayWidthPx:1024,displayHeightPx:768};
  const use=(name,input,over={})=>({type:'tool_use',id:'c1',name,input,...over}),member=(name,input,over)=>use(name,input,{toolset_name:'computer',...over});
  const text={type:'text',text:'ok'},local={type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'}};
  const nested={caller:{type:'code_execution_20250825',tool_id:'ce_1'}},direct={caller:{type:'direct'}};
  const members=[member('screenshot',{}),member('left_click',{coordinate:[1,2],text:'shift'}),member('zoom',{region:[1,2,3,4],other:1}),member('type',{text:'"é"\n'},nested),
    member('key',{action:'mine',text:'a',repeat:2},direct),member('left_click',{coordinate:[1]}),member('fly',{}),member('wait',{duration:1}),use('left_click',{coordinate:[1,2]}),
    use('zoom',{},{toolset_name:'other'}),member('screenshot',{},{toolset_name:null}),use('computer',{action:'screenshot'}),member('zoom',{region:[1,2,3,4]},{__inline:true,...nested}),use('lookup',{city:'Rome'},{__inline:true,...nested})];
  // [wire name, tools, calls]
  const kinds=[['computer',[tool('computer_toolset_20260801'),tool('computer_toolset_20260801',{configs:{zoom:{enabled:false},wait:{enabled:true}}})],members],
    ['computer',[tool('computer_20251124',screen),tool('computer_20250124',screen),tool('computer_20241022',screen)],[use('computer',{action:'left_click',coordinate:[1,2]}),use('computer',{action:'zoom',region:[1,2,3,4]}),member('screenshot',{})]],
    ['bash',[tool('bash_20250124')],[use('bash',{command:'ls',extra:1}),use('bash',{restart:true}),use('bash',{command:'ls'},nested)]],
    ['str_replace_based_edit_tool',[tool('text_editor_20250728',{maxCharacters:9})],[use('str_replace_based_edit_tool',{command:'view',path:'/a',view_range:[1,2]}),use('str_replace_based_edit_tool',{command:'undo_edit',path:'/a'})]],
    ['str_replace_editor',[tool('text_editor_20250124')],[use('str_replace_editor',{command:'undo_edit',path:'/a'})]],
    ['memory',[tool('memory_20250818')],[use('memory',{command:'view',path:'/memories'}),use('memory',{command:'rename',old_path:'a',new_path:'b'}),use('memory',{command:'none'})]]];
  const full=[],ui=[],betas=true;
  for(const [wire,tools,calls] of kinds)for(const declared of tools)for(const name of [wire,'mine'])for(const output of ['done',{a:[1]},undefined])for(const call of calls)
    for(const [first,...later] of [[[call],[text]],[[text,call,local],[text]],[[local,{...call,id:'c2'}],[{...call,id:'c3'}],[text]]]){
      const base={provider:'anthropic',id:model,inspectSources:true,inspectContent:true,inspectCitations:true,hosted:{[name]:declared},outputs:output===undefined?{}:{[name]:output},limit:4};
      const stop='tool_use',ends=content=>content[0]===text?{}:{stop};
      const buffered={first:{attempts:[body(first,{stop})],betas},second:{attempts:later.map(content=>body(content,ends(content))),betas}};
      const stream={first:{attempts:[events(frames(first,{stop}))],betas},second:{attempts:later.map(content=>events(frames(content,ends(content)))),betas}};
      full.push({...base,buffered:true,include:{responseBody:false},...buffered},{...base,include:{rawChunks:false},...stream});
      ui.push({...base,buffered:true,noReplay:true,...buffered},{...base,noReplay:true,...stream});
    }
  // Member inputs that arrive in pieces, that never end and that are not objects.
  const [head,...tail]=frames([]),finish=reason=>[{...tail[0],delta:{stop_reason:reason,stop_sequence:null}},tail[1]];
  const start=(index,block)=>({type:'content_block_start',index,content_block:{type:'tool_use',id:'c'+index,input:{},...block}});
  const pieces=(index,...list)=>list.map(partial_json=>({type:'content_block_delta',index,delta:{type:'input_json_delta',partial_json}}));
  const stop=index=>({type:'content_block_stop',index}),zoom={name:'zoom',toolset_name:'computer'},lookup={name:'lookup'};
  for(const name of ['computer','mine'])for(const input of [['{"region":','[1,2,3,4]}'],['','{}'],['{"region":[1'],['[1]'],['"x"'],['null'],['5'],['{'],[' '],
    ['{"action":"key","text":"a"}'],[]])
    for(const block of [zoom,{...zoom,name:'screenshot'},{...zoom,input:{region:[1,2,3,4]}}])for(const reason of ['tool_use','max_tokens','end_turn'])
      for(const ends of [[stop(0)],[],[start(1,lookup),...pieces(1,'{"city":"Rome"}'),stop(1),stop(0)],[stop(0),start(1,lookup),...pieces(1,'{"city":"Rome"}')]]){
        const first=events([head,start(0,block),...pieces(0,...input),...ends,...finish(reason)]);
        const row={provider:'anthropic',id:model,inspectSources:true,inspectContent:true,inspectCitations:true,hosted:{[name]:tool('computer_toolset_20260801')},
          outputs:{[name]:'done'},limit:4,first:{attempts:[first],betas},second:{attempts:[events(frames([text]))],betas}};
        full.push({...row,include:{rawChunks:false}});ui.push({...row,noReplay:true});
      }
  for(let i=0;i<full.length;i+=30)await compare('agent-parts',full.slice(i,i+30),capture,t=>withoutIssues(brokenStream('parts',project(normalize(t)))));
  for(let i=0;i<ui.length;i+=30)await compare('replay-agent',ui.slice(i,i+30),run,t=>withoutIssues(brokenStream('stream',projectUI(normalize(t)))));
}

export async function testAnswerTool(compare){
  const schema={type:'object',properties:{city:{type:'string'}},required:['city'],additionalProperties:false};
  const extra={id:'claude-3-haiku-20240307',output:{kind:'object',schema}};
  const second=events(frames([{type:'tool_use',id:'json_9',name:'json',input:{city:'Rome'}}],{stop:'tool_use'}));
  await check(compare,'anthropic',answerRows().map(row=>({...row,extra})),second);
}

// At the output limit Claude can leave out content_block_stop.
export async function testOutputLimit(compare){
  const rows=[];
  const open=(id,...deltas)=>[{type:'content_block_start',content_block:{type:'tool_use',id,name:'lookup',input:{}}},
    ...deltas.map(partial_json=>({type:'content_block_delta',delta:{type:'input_json_delta',partial_json}}))];
  const server=[{type:'content_block_start',content_block:{type:'server_tool_use',id:'ws',name:'web_search',input:{}}},
    {type:'content_block_delta',delta:{type:'input_json_delta',partial_json:'{"query":"x"'}}];
  const text=[{type:'content_block_start',content_block:{type:'text',text:''}},
    {type:'content_block_delta',delta:{type:'text_delta',text:'Looking'}}];
  const think=[{type:'content_block_start',content_block:{type:'thinking',thinking:''}},
    {type:'content_block_delta',delta:{type:'thinking_delta',thinking:'plan'}}];
  const stop=[{type:'content_block_stop'}];
  const whole=open('a','{"city":','"Rome"}'),partial=open('a','{"city":"Ro'),other=open('b','{"city":"Rome"}');
  const blocks=[[whole],[partial],[open('a')],[open('a','')],[text,whole],[[...text,...stop],whole],[think,partial],
    [[...whole,...stop],partial.map(event=>event.content_block?{...event,content_block:{...event.content_block,id:'c'}}:event)],
    [whole,other],[partial,other],[whole,[...other,...stop]],[server],[server,whole],[whole,server],[whole,text]];
  const [head,...tail]=frames([]);
  for(const list of blocks){
    const body=list.flatMap((block,index)=>block.map(event=>({...event,index})));
    for(const reason of ['max_tokens','tool_use','end_turn','pause_turn']){
      const [delta,end]=[{...tail[0],delta:{stop_reason:reason,stop_sequence:null}},tail[1]];
      const late=list.map((_,index)=>({type:'content_block_stop',index}));
      rows.push({streams:[events([head,...body,delta,end]),events([head,...body,delta]),
        events([head,...body,delta,err()]),events([head,...body,delta,...late,end]),
        events([head,...body,delta,delta,end])],extra:{}});
    }
  }
  const second=events(frames([{type:'text',text:'ok'}]));
  await check(compare,'anthropic',rows,second);
  const schema={type:'object',properties:{city:{type:'string'}},required:['city'],additionalProperties:false};
  await check(compare,'anthropic',rows.map(({streams})=>({streams:streams.slice(0,1),extra:{output:{kind:'object',schema}}})),
    events(frames([{type:'text',text:'{"city":"Rome"}'}])));
}

/** Models that enforce schemas report streamed calls only once the stop reason is known. */
export async function testStrictStreams(compare){
  const rows=[];
  const client=id=>[{type:'content_block_start',content_block:{type:'tool_use',id,name:'lookup',input:{}}},
    {type:'content_block_delta',delta:{type:'input_json_delta',partial_json:'{"city":"Rome"}'}},{type:'content_block_stop'}];
  const text=[{type:'content_block_start',content_block:{type:'text',text:''}},
    {type:'content_block_delta',delta:{type:'text_delta',text:'Looking'}},{type:'content_block_stop'}];
  const think=[{type:'content_block_start',content_block:{type:'thinking',thinking:''}},
    {type:'content_block_delta',delta:{type:'thinking_delta',thinking:'plan'}},
    {type:'content_block_delta',delta:{type:'signature_delta',signature:'s'}},{type:'content_block_stop'}];
  const server=[{type:'content_block_start',content_block:{type:'server_tool_use',id:'ws',name:'web_search',input:{}}},
    {type:'content_block_delta',delta:{type:'input_json_delta',partial_json:'{"query":"x"}'}},{type:'content_block_stop'},
    {type:'content_block_start',content_block:{type:'web_search_tool_result',tool_use_id:'ws',content:[{type:'web_search_result',
      url:'https://example.com/',title:'A',encrypted_content:'e',page_age:null}]}},{type:'content_block_stop'}];
  const blocks=[[client('a')],[client('a'),text],[text,client('a')],[client('a'),client('b')],[client('a'),server,client('b')],
    [server,client('a'),think],[think,client('a'),text,client('b')],[client('a').slice(0,2)],[client('a'),client('b').slice(0,2)],[server,text]];
  const [head,...tail]=frames([]);
  for(const list of blocks){
    let index=-1;
    const body=list.flat().map(event=>({...event,index:event.type==='content_block_start'?++index:index}));
    for(const reason of ['tool_use','max_tokens','end_turn','schema_enforcement_failed','model_context_window_exceeded']){
      const [delta,end]=[{...tail[0],delta:{stop_reason:reason,stop_sequence:null}},tail[1]];
      const whole=[head,...body,delta,end];
      rows.push(events(whole),events(whole.slice(0,-1)),events(whole.slice(0,-2)),events([...whole.slice(0,-1),err()]),
        events([...whole.slice(0,-2),err()]));
    }
  }
  const resumed={...head,message:{...head.message,content:[{type:'tool_use',id:'r',name:'lookup',input:{city:'Rome'}}]}};
  for(const reason of ['tool_use','end_turn'])rows.push(events([resumed,...text.map(event=>({...event,index:1})),
    {...tail[0],delta:{stop_reason:reason,stop_sequence:null}},tail[1]]));
  const second=events(frames([{type:'text',text:'ok'}])),id='claude-opus-5-6';
  await check(compare,'anthropic',rows.map(stream=>({streams:[stream],extra:{id,strict:true}})),second);
  await check(compare,'anthropic',rows.filter((_,i)=>i%5===0).flatMap(stream=>[{streams:[stream],extra:{id}},
    {streams:[stream],extra:{id:'claude-sonnet-4-5',strict:true}}]),second);
  const schema={type:'object',properties:{city:{type:'string'}},required:['city'],additionalProperties:false};
  const answer=events(frames([{type:'text',text:'{"city":"Rome"}'}]));
  await check(compare,'anthropic',rows.filter((_,i)=>i%5===0).flatMap(stream=>[undefined,'jsonTool'].map(structuredOutputMode=>({streams:[stream],
    extra:{id,output:{kind:'object',schema},providerOptions:{anthropic:{structuredOutputMode}}}}))),answer);
}

/** Pings are reported as they arrive, only on request. */
export async function testPings(compare){
  const ping={type:'ping'},rows=[];
  const tool={type:'content_block_start',index:0,content_block:{type:'tool_use',id:'a',name:'lookup',input:{}}};
  for(const base of [frames([{type:'text',text:'Hello'}]),
    [frames([])[0],tool,{type:'content_block_delta',index:0,delta:{type:'input_json_delta',partial_json:'{"city":"Rome"}'}},
      {type:'content_block_stop',index:0},{type:'content_block_start',index:1,content_block:{type:'text',text:''}},
      {type:'content_block_delta',index:1,delta:{type:'text_delta',text:'Look'}},{type:'content_block_stop',index:1},
      ...frames([],{stop:'tool_use'}).slice(1)]]){
    // Blood stops reading at message_stop.
    for(let i=0;i<base.length;i++){
      const list=[...base.slice(0,i),ping,...base.slice(i)];
      rows.push({streams:[events(list),events([...base.slice(0,i),ping])]},{streams:[events([...base.slice(0,i),ping,err()])],early:i===0});
    }
    rows.push({streams:[events(base.flatMap(event=>[ping,event]))]});
  }
  const second=events(frames([{type:'text',text:'ok'}]));
  for(const includePings of [true,false,undefined])
    await check(compare,'anthropic',rows.map(row=>({...row,extra:{providerOptions:{anthropic:{includePings}}}})),second);
}

/** Text and thinking between a server call and its result keep their place in the next request. */
export async function testPartOrder(compare){
  const text=value=>({type:'text',text:value}),local=(over={})=>({type:'tool_use',id:'a',name:'lookup',input:{city:'Rome'},...over});
  const search=searchResult([webResult()]),code=codeResult(codeOut()),plan={type:'thinking',thinking:'plan',signature:'s'};
  const lists=[[webCall(),text('a'),search,text('b'),local()],[text('a'),webCall(),text('b'),text('c'),search,local(),text('d')],[webCall(),plan,search,plan,local()],
    [webCall(),codeCall(),text('a'),code,text('b'),search,text('c'),local()],[webCall(),text('a'),local(),text('b'),search,text('c')],[webCall(),search,codeCall(),text('a'),code,local()],
    [local(),webCall(),text('a'),search,text('b'),local({id:'b'}),text('c')],[webCall(),text(''),search,local()]];
  await check(compare,'anthropic',lists.map(list=>({reply:body(list,{stop:'tool_use'}),streams:[events(frames(list,{stop:'tool_use'}))]})),events(frames([text('ok')])));
}
